import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { test } from "node:test";
import type { Pool } from "pg";
import { createApiApp, type ApiConfig } from "../src/app.js";
import { LocalGameAssetStorage } from "../src/game-storage.js";
import { sha256 } from "../src/security.js";

const ADMIN_ID = "00000000-0000-4000-8000-000000000011";
const SESSION_ID = "00000000-0000-4000-8000-000000000012";
const GAME_ID = "00000000-0000-4000-8000-000000000013";
const CATEGORY_ID = "00000000-0000-4000-8000-000000000014";
const TAG_ID = "00000000-0000-4000-8000-000000000015";
const PUBLISHED_ASSET_ID = "00000000-0000-4000-8000-000000000016";

const SESSION_TOKEN = "remediation-session-token";
const CSRF_TOKEN = "remediation-csrf-token";

const VALID_PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);
const VALID_JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
const VALID_GIF = Buffer.from("GIF89a\x01\x00\x01\x00\x00\x00\x00;", "binary");
const VALID_WEBP = Buffer.concat([Buffer.from("RIFF"), Buffer.from([0x10, 0x00, 0x00, 0x00]), Buffer.from("WEBP"), Buffer.from("VP8 ")]);
const VALID_AVIF = Buffer.concat([Buffer.from([0x00, 0x00, 0x00, 0x18]), Buffer.from("ftypavif"), Buffer.from("0123456789ab")]);

const VALID_WEBM = Buffer.from([
  0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81,
  0x01, 0x42, 0xf7, 0x81, 0x01, 0x42, 0xf2, 0x81,
  0x04, 0x42, 0xf3, 0x81,
]);
const VALID_MP4 = Buffer.concat([Buffer.from([0x00, 0x00, 0x00, 0x18]), Buffer.from("ftypmp42"), Buffer.from("01234567")]);

const TEST_CONFIG: ApiConfig = {
  NODE_ENV: "test",
  API_PORT: 0,
  WEB_ORIGIN: "http://localhost:3000",
  DATABASE_URL: "postgres://unused:unused@127.0.0.1:5432/unused",
  GAME_STORAGE_DRIVER: "local",
  GAME_ASSET_DIR: "./tmp-unused",
  GAME_STORAGE_S3_REGION: "eu-central-003",
  GAME_PREVIEW_TOKEN_SECRET: "a-test-preview-secret-that-is-at-least-thirty-two-characters",
  SESSION_TTL_HOURS: 12,
};

function createStatefulMockPool() {
  let thumbnailPath: string | null = null;
  let previewVideoPath: string | null = null;
  const entryPath = "/games/meteor-dash/index.html";
  const currentAssetId: string | null = PUBLISHED_ASSET_ID;
  let categoryActive = true;
  let tagLabelEn = "Arcade";
  const stagedAssets = new Map<string, { id: string; status: string; packageRoot: string; gameId: string }>();

  stagedAssets.set(PUBLISHED_ASSET_ID, {
    id: PUBLISHED_ASSET_ID,
    status: "published",
    packageRoot: "pkg-published",
    gameId: GAME_ID,
  });

  const makeGameRow = () => ({
    id: GAME_ID,
    slug: "test-remediation-game",
    title: { en: "Test Remediation Game" },
    shortDescription: { en: "Short summary" },
    description: { en: "Full description" },
    instructions: { en: "Press Space" },
    controls: { keyboard: ["Space"], touch: [] },
    entryPath,
    thumbnailPath,
    previewVideoPath,
    status: "published",
    featured: false,
    playCount: 5,
    publishedAt: "2026-01-01T00:00:00.000Z",
    validatedAt: "2026-01-01T00:00:00.000Z",
    categorySlug: "arcade",
    categoryId: CATEGORY_ID,
    categoryName: { en: "Arcade" },
    assetStatus: currentAssetId ? (stagedAssets.get(currentAssetId)?.status ?? "published") : null,
    assetKind: "zip",
    validationReport: null,
    currentAssetId,
    tags: [{ id: TAG_ID, slug: "arcade", label: { en: tagLabelEn } }],
    collections: [],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  });

  const query = async (sql: string, params: unknown[] = []) => {
    const normalized = sql.replace(/\s+/g, " ").trim();

    if (normalized.includes("FROM admin_sessions s JOIN admin_users u")) {
      if (params[0] === sha256(SESSION_TOKEN)) {
        return {
          rowCount: 1,
          rows: [{
            id: ADMIN_ID,
            email: "admin@example.test",
            display_name: "Admin",
            session_id: SESSION_ID,
            csrf_hash: sha256(CSRF_TOKEN),
          }],
        };
      }
      return { rowCount: 0, rows: [] };
    }

    if (normalized.startsWith("SELECT ") && normalized.includes(" FROM games WHERE id = $1")) {
      if (params[0] === GAME_ID) {
        return {
          rowCount: 1,
          rows: [{
            id: GAME_ID,
            slug: "test-remediation-game",
            title: { en: "Test Remediation Game" },
            status: "published",
            thumbnailPath,
            thumbnail_path: thumbnailPath,
            previewVideoPath,
            preview_video_path: previewVideoPath,
            currentAssetId,
            current_asset_id: currentAssetId,
          }],
        };
      }
      return { rowCount: 0, rows: [] };
    }

    if (normalized.startsWith("UPDATE games SET thumbnail_path = $2")) {
      thumbnailPath = String(params[1]);
      return { rowCount: 1, rows: [{ id: GAME_ID, thumbnailPath }] };
    }

    if (normalized.startsWith("UPDATE games SET preview_video_path = $2")) {
      previewVideoPath = String(params[1]);
      return { rowCount: 1, rows: [{ id: GAME_ID, previewVideoPath }] };
    }

    if (normalized.startsWith("INSERT INTO game_assets (")) {
      const id = String(params[0]);
      stagedAssets.set(id, { id, status: "staged", packageRoot: String(params[2] ?? ""), gameId: String(params[1]) });
      return { rowCount: 1, rows: [{ id, status: "staged" }] };
    }

    if (normalized.includes("FROM game_assets") && normalized.includes("WHERE ") && normalized.includes("= $1")) {
      const asset = stagedAssets.get(String(params[0]));
      if (!asset) return { rowCount: 0, rows: [] };
      return {
        rowCount: 1,
        rows: [{
          id: asset.id,
          gameId: asset.gameId,
          game_id: asset.gameId,
          status: asset.status,
          objectKey: asset.packageRoot,
          object_key: asset.packageRoot,
          packageRoot: asset.packageRoot,
          package_root: asset.packageRoot,
          currentAssetId,
          current_asset_id: currentAssetId,
        }],
      };
    }

    if (normalized.startsWith("DELETE FROM game_assets WHERE id = $1")) {
      const id = String(params[0]);
      stagedAssets.delete(id);
      return { rowCount: 1, rows: [{ id }] };
    }

    if (normalized.includes("FROM games g") && normalized.includes("WHERE g.id = $1")) {
      if (params[0] !== GAME_ID) return { rowCount: 0, rows: [] };
      return { rowCount: 1, rows: [makeGameRow()] };
    }

    if (normalized.includes("FROM games g") && normalized.includes("g.slug = $1")) {
      if (params[0] !== "test-remediation-game") return { rowCount: 0, rows: [] };
      return {
        rowCount: 1,
        rows: [{
          id: GAME_ID,
          slug: "test-remediation-game",
          metadata: {
            title: { en: "Test Remediation Game" },
            shortDescription: { en: "Short summary" },
            description: { en: "Full description" },
            instructions: { en: "Press Space" },
            tags: ["arcade"],
            categoryId: CATEGORY_ID,
            controls: { keyboard: ["Space"], touch: [] },
          },
          entry_path: entryPath,
          category_name: { en: "Arcade" },
          category_slug: "arcade",
          published_at: "2026-01-01T00:00:00.000Z",
          aspect_ratio: "16:9",
          orientation: "landscape",
          package_type: "zip_bundle",
          difficulty: "medium",
          avg_session_minutes: 3,
          featured: false,
          thumbnail_path: thumbnailPath,
          preview_video_path: previewVideoPath,
        }],
      };
    }

    if (normalized.includes("FROM games g") && normalized.includes("ORDER BY")) {
      return { rowCount: 1, rows: [makeGameRow()] };
    }

    if (normalized.startsWith("SELECT COUNT(*)::int AS total FROM games")) {
      return { rowCount: 1, rows: [{ total: 1 }] };
    }

    if (normalized.startsWith("UPDATE categories SET")) {
      if (params[0] !== CATEGORY_ID) return { rowCount: 0, rows: [] };
      categoryActive = typeof params[3] === "boolean" ? params[3] : !categoryActive;
      return { rowCount: 1, rows: [{ id: CATEGORY_ID, slug: "arcade", name: { en: "Arcade" }, isActive: categoryActive }] };
    }

    if (normalized.startsWith("UPDATE tags SET")) {
      if (params[0] !== TAG_ID) return { rowCount: 0, rows: [] };
      tagLabelEn = "Retro";
      return { rowCount: 1, rows: [{ id: TAG_ID, slug: "arcade", label: { en: tagLabelEn } }] };
    }

    if (normalized === "BEGIN" || normalized === "COMMIT" || normalized === "ROLLBACK" || normalized.startsWith("INSERT INTO admin_audit_events")) {
      return { rowCount: 0, rows: [] };
    }

    return { rowCount: 0, rows: [] };
  };

  const pool = {
    query,
    connect: async () => ({ query, release: () => {} }),
  } as unknown as Pool;

  return { pool };
}

async function withTestServer(fn: (base: string, storageRoot: string) => Promise<void>) {
  const storageRoot = await mkdtemp(resolve(tmpdir(), "playworks-rem-reg-"));
  const storage = new LocalGameAssetStorage(storageRoot);
  const { pool } = createStatefulMockPool();
  const app = await createApiApp({ config: TEST_CONFIG, pool, gameAssetStorage: storage });
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolveListen, rejectListen) => {
    server.once("listening", () => resolveListen());
    server.once("error", rejectListen);
  });

  try {
    const port = (server.address() as AddressInfo).port;
    const origin = `http://127.0.0.1:${port}`;
    await fn(`${origin}/api/v1`, origin);
  } finally {
    await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
    await rm(storageRoot, { recursive: true, force: true });
  }
}

async function withTestServerOrigin(fn: (base: string, origin: string) => Promise<void>) {
  return withTestServer(fn);
}

const authCookie = `sp_session=${SESSION_TOKEN}; sp_csrf=${CSRF_TOKEN}`;
const csrfHeaders = { Cookie: authCookie, "X-CSRF-Token": CSRF_TOKEN };

test("Thumbnail upload enforces magic-byte validation for spoofed and supported image formats", async () => {
  await withTestServer(async (base) => {
    const spoofedPng = await fetch(`${base}/admin/games/${GAME_ID}/thumbnail`, {
      method: "POST",
      headers: { ...csrfHeaders, "Content-Type": "image/png" },
      body: "<svg onload=alert(1)></svg>",
    });
    assert.equal(spoofedPng.status, 400);

    const badMime = await fetch(`${base}/admin/games/${GAME_ID}/thumbnail`, {
      method: "POST",
      headers: { ...csrfHeaders, "Content-Type": "image/svg+xml" },
      body: "<svg></svg>",
    });
    assert.equal(badMime.status, 400);

    for (const [contentType, payload] of [
      ["image/jpeg", VALID_JPEG],
      ["image/gif", VALID_GIF],
      ["image/webp", VALID_WEBP],
      ["image/avif", VALID_AVIF],
    ] as const) {
      const okThumb = await fetch(`${base}/admin/games/${GAME_ID}/thumbnail`, {
        method: "POST",
        headers: { ...csrfHeaders, "Content-Type": contentType },
        body: payload,
      });
      assert.equal(okThumb.status, 201, `Expected ${contentType} thumbnail upload to succeed`);
    }
  });

  await withTestServer(async (base) => {
    const okPng = await fetch(`${base}/admin/games/${GAME_ID}/thumbnail`, {
      method: "POST",
      headers: { ...csrfHeaders, "Content-Type": "image/png" },
      body: VALID_PNG,
    });
    assert.equal(okPng.status, 201);
  });
});

test("Preview video upload persists canonical previewVideoPath and supports HTTP 200, 206, HEAD, and 416", async () => {
  await withTestServerOrigin(async (base, origin) => {
    const spoofedVideo = await fetch(`${base}/admin/games/${GAME_ID}/preview-video`, {
      method: "POST",
      headers: { ...csrfHeaders, "Content-Type": "video/mp4" },
      body: Buffer.from("not-an-mp4-stream"),
    });
    assert.equal(spoofedVideo.status, 400);

    const mp4Upload = await fetch(`${base}/admin/games/${GAME_ID}/preview-video`, {
      method: "POST",
      headers: { ...csrfHeaders, "Content-Type": "video/mp4" },
      body: VALID_MP4,
    });
    assert.equal(mp4Upload.status, 201);
    const mp4Json = await mp4Upload.json() as { previewVideoPath: string };
    assert.ok(mp4Json.previewVideoPath.startsWith("/api/v1/preview-videos/"));
    assert.ok(mp4Json.previewVideoPath.endsWith(".mp4"));

    const webmUpload = await fetch(`${base}/admin/games/${GAME_ID}/preview-video`, {
      method: "POST",
      headers: { ...csrfHeaders, "Content-Type": "video/webm" },
      body: VALID_WEBM,
    });
    assert.equal(webmUpload.status, 201);
    const webmJson = await webmUpload.json() as { previewVideoPath: string };
    assert.ok(webmJson.previewVideoPath.startsWith("/api/v1/preview-videos/"));
    assert.ok(webmJson.previewVideoPath.endsWith(".webm"));

    const adminDetail = await fetch(`${base}/admin/games/${GAME_ID}`, {
      headers: { Cookie: authCookie },
    });
    assert.equal(adminDetail.status, 200);
    const adminDetailJson = await adminDetail.json() as { game?: { previewVideoPath?: string | null }; previewVideoPath?: string | null };
    assert.equal(adminDetailJson.game?.previewVideoPath, webmJson.previewVideoPath);

    const publicDetail = await fetch(`${base}/games/test-remediation-game`);
    assert.equal(publicDetail.status, 200);
    const publicDetailJson = await publicDetail.json() as { game?: { previewVideoPath?: string | null }; previewVideoPath?: string | null };
    assert.equal(publicDetailJson.game?.previewVideoPath, webmJson.previewVideoPath);

    const videoUrl = `${origin}${webmJson.previewVideoPath}`;
    const headRes = await fetch(videoUrl, { method: "HEAD" });
    assert.equal(headRes.status, 200);
    assert.equal(headRes.headers.get("accept-ranges"), "bytes");
    assert.equal(headRes.headers.get("content-length"), String(VALID_WEBM.length));

    const fullGet = await fetch(videoUrl);
    assert.equal(fullGet.status, 200);
    assert.equal(fullGet.headers.get("accept-ranges"), "bytes");
    assert.deepEqual(Buffer.from(await fullGet.arrayBuffer()), VALID_WEBM);

    const sliceRes = await fetch(videoUrl, { headers: { Range: "bytes=0-3" } });
    assert.equal(sliceRes.status, 206);
    assert.equal(sliceRes.headers.get("content-range"), `bytes 0-3/${VALID_WEBM.length}`);
    assert.equal(sliceRes.headers.get("content-length"), "4");
    assert.deepEqual(Buffer.from(await sliceRes.arrayBuffer()), VALID_WEBM.subarray(0, 4));

    const openEndRes = await fetch(videoUrl, { headers: { Range: "bytes=8-" } });
    assert.equal(openEndRes.status, 206);
    assert.equal(openEndRes.headers.get("content-range"), `bytes 8-${VALID_WEBM.length - 1}/${VALID_WEBM.length}`);
    assert.deepEqual(Buffer.from(await openEndRes.arrayBuffer()), VALID_WEBM.subarray(8));

    const suffixRes = await fetch(videoUrl, { headers: { Range: "bytes=-4" } });
    assert.equal(suffixRes.status, 206);
    assert.equal(
      suffixRes.headers.get("content-range"),
      `bytes ${VALID_WEBM.length - 4}-${VALID_WEBM.length - 1}/${VALID_WEBM.length}`,
    );
    assert.deepEqual(Buffer.from(await suffixRes.arrayBuffer()), VALID_WEBM.subarray(-4));

    const outOfBoundsRes = await fetch(videoUrl, { headers: { Range: "bytes=999-1200" } });
    assert.equal(outOfBoundsRes.status, 416);
    assert.equal(outOfBoundsRes.headers.get("content-range"), `bytes */${VALID_WEBM.length}`);
  });
});

test("Assets files route accepts >2 MiB JSON while global 2 MiB JSON cap stays enforced, and media/catalog guards hold", async () => {
  await withTestServer(async (base) => {
    const largeFiller = "x".repeat(2_200_000);
    const largeFilesPayload = JSON.stringify({
      files: [
        {
          path: "index.html",
          dataBase64: Buffer.from("<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>T</title></head><body><canvas></canvas></body></html>").toString("base64"),
        },
        {
          path: "data.json",
          dataBase64: Buffer.from(JSON.stringify({ blob: largeFiller })).toString("base64"),
        },
      ],
    });
    assert.ok(Buffer.byteLength(largeFilesPayload) > 2 * 1024 * 1024);

    const filesUpload = await fetch(`${base}/admin/games/${GAME_ID}/assets/files`, {
      method: "POST",
      headers: { ...csrfHeaders, "Content-Type": "application/json" },
      body: largeFilesPayload,
    });
    assert.equal(filesUpload.status, 201);
    const filesJson = await filesUpload.json() as { assetId: string };

    const oversizedCreate = await fetch(`${base}/admin/games`, {
      method: "POST",
      headers: { ...csrfHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({ slug: "too-big", description: { en: largeFiller } }),
    });
    assert.equal(oversizedCreate.status, 413);

    const deletePublished = await fetch(`${base}/admin/media/${PUBLISHED_ASSET_ID}`, {
      method: "DELETE",
      headers: csrfHeaders,
    });
    assert.equal(deletePublished.status, 409);

    const deleteStaged = await fetch(`${base}/admin/media/${filesJson.assetId}`, {
      method: "DELETE",
      headers: csrfHeaders,
    });
    assert.equal(deleteStaged.status, 204);

    const catPatch = await fetch(`${base}/admin/categories/${CATEGORY_ID}`, {
      method: "PATCH",
      headers: { ...csrfHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({ isActive: false }),
    });
    assert.equal(catPatch.status, 200);

    const tagPatch = await fetch(`${base}/admin/tags/${TAG_ID}`, {
      method: "PATCH",
      headers: { ...csrfHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({ label: { en: "Retro" } }),
    });
    assert.equal(tagPatch.status, 200);
  });
});
