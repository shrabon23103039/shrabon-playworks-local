import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { test } from "node:test";
import type { Pool } from "pg";
import { createApiApp, type ApiConfig } from "../src/app.js";
import {
  inspectGameZipArchive,
  stageGameFiles,
  stageGamePackageFromZip,
} from "../src/game-assets.js";
import { LocalGameAssetStorage } from "../src/game-storage.js";
import { sha256 } from "../src/security.js";

const ADMIN_ID = "00000000-0000-4000-8000-000000000011";
const SESSION_ID = "00000000-0000-4000-8000-000000000012";
const GAME_ID = "00000000-0000-4000-8000-000000000013";

const SESSION_TOKEN = "studio-session-token";
const CSRF_TOKEN = "studio-csrf-token";

type ZipEntry = { name: string; content: Buffer | string };

function crc32(content: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of content) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function createZip(entries: ZipEntry[]): Buffer {
  const localRecords: Buffer[] = [];
  const directoryRecords: Buffer[] = [];
  let offset = 0;
  for (const item of entries) {
    const name = Buffer.from(item.name, "utf8");
    const content = Buffer.isBuffer(item.content) ? item.content : Buffer.from(item.content, "utf8");
    const checksum = crc32(content);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(content.length, 18);
    local.writeUInt32LE(content.length, 22);
    local.writeUInt16LE(name.length, 26);
    localRecords.push(local, name, content);

    const directory = Buffer.alloc(46);
    directory.writeUInt32LE(0x02014b50, 0);
    directory.writeUInt16LE(0x0314, 4);
    directory.writeUInt16LE(20, 6);
    directory.writeUInt32LE(checksum, 16);
    directory.writeUInt32LE(content.length, 20);
    directory.writeUInt32LE(content.length, 24);
    directory.writeUInt16LE(name.length, 28);
    directory.writeUInt32LE(offset, 42);
    directoryRecords.push(directory, name);
    offset += local.length + name.length + content.length;
  }

  const centralDirectory = Buffer.concat(directoryRecords);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralDirectory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...localRecords, centralDirectory, end]);
}

function createStudioMockPool() {
  let thumbnailPath: string | null = null;
  let previewVideoMeta: Record<string, unknown> | null = null;
  const stagedAssets = new Map<string, { id: string; entryPath: string }>();
  const collectionMembers = new Map<string, string[]>();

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

    if (normalized.startsWith("UPDATE admin_sessions SET last_seen_at")) {
      return { rowCount: 1, rows: [] };
    }

    if (normalized.startsWith("INSERT INTO admin_audit_events") || normalized.startsWith("INSERT INTO audit_logs")) {
      if (params[1] === "game.preview_video_uploaded" && typeof params[4] === "string") {
        previewVideoMeta = JSON.parse(params[4]) as Record<string, unknown>;
      }
      return { rowCount: 1, rows: [] };
    }

    if (normalized.includes("SELECT 1 FROM games WHERE id = $1 AND status <> 'archived'")) {
      return params[0] === GAME_ID ? { rowCount: 1, rows: [{ "?column?": 1 }] } : { rowCount: 0, rows: [] };
    }

    if (normalized.includes("FROM games WHERE id = $1 AND status <> 'archived'")) {
      return params[0] === GAME_ID
        ? { rowCount: 1, rows: [{ slug: "studio-test-game", status: "draft", thumbnailPath, previewVideoPath: null }] }
        : { rowCount: 0, rows: [] };
    }

    if (normalized.includes("SELECT id, status, thumbnail_path AS \"thumbnailPath\", preview_video_path AS \"previewVideoPath\" FROM games WHERE id = $1")) {
      return params[0] === GAME_ID
        ? {
          rowCount: 1,
          rows: [{
            id: GAME_ID,
            status: "draft",
            thumbnailPath,
            previewVideoPath: typeof previewVideoMeta?.previewVideoPath === "string" ? previewVideoMeta.previewVideoPath : null,
          }],
        }
        : { rowCount: 0, rows: [] };
    }

    if (normalized.startsWith("UPDATE games SET thumbnail_path = $2")) {
      thumbnailPath = String(params[1]);
      return { rowCount: 1, rows: [] };
    }

    if (normalized.startsWith("UPDATE games SET preview_video_path = $2")) {
      return { rowCount: 1, rows: [] };
    }

    if (normalized.includes("FROM admin_audit_events e JOIN games g") && normalized.includes("game.preview_video_uploaded")) {
      if (!previewVideoMeta) return { rowCount: 0, rows: [] };
      return {
        rowCount: 1,
        rows: [{
          eventId: "00000000-0000-4000-8000-000000000099",
          gameId: GAME_ID,
          gameSlug: "studio-test-game",
          gameTitle: { en: "Studio Test Game" },
          gameStatus: "draft",
          currentVideoPath: typeof previewVideoMeta?.previewVideoPath === "string" ? previewVideoMeta.previewVideoPath : null,
          metadata: previewVideoMeta,
          createdAt: "2026-12-01T00:00:00.000Z",
        }],
      };
    }

    if (normalized === "SELECT id FROM collections WHERE id = $1") {
      return { rowCount: 1, rows: [{ id: String(params[0]) }] };
    }

    if (normalized.includes("FROM collection_games cg JOIN games g")) {
      const ids = collectionMembers.get(String(params[0])) ?? [];
      return {
        rowCount: ids.length,
        rows: ids.map((id, idx) => ({
          id,
          slug: "studio-test-game",
          title: { en: "Studio Test Game" },
          status: "draft",
          categoryId: "00000000-0000-4000-8000-000000000020",
          categorySlug: "arcade",
          categoryName: { en: "Arcade" },
          position: idx + 1,
        })),
      };
    }

    if (normalized === "SELECT id, type, slug FROM collections WHERE id = $1") {
      return { rowCount: 1, rows: [{ id: String(params[0]), type: "manual", slug: "featured-picks" }] };
    }

    if (normalized.startsWith("INSERT INTO game_assets")) {
      stagedAssets.set(String(params[0]), { id: String(params[0]), entryPath: String(params[3]) });
      return { rowCount: 1, rows: [] };
    }

    if (normalized === "SELECT id, slug FROM categories") {
      return {
        rowCount: 1,
        rows: [{ id: "00000000-0000-4000-8000-000000000020", slug: "arcade" }],
      };
    }

    if (normalized === "SELECT id, slug FROM games") {
      return {
        rowCount: 1,
        rows: [{ id: GAME_ID, slug: "studio-test-game" }],
      };
    }

    if (normalized.startsWith("INSERT INTO games")) {
      const slug = String(params[0]);
      if (["ghuri-war", "nakshi-kantha-match", "sundarbans-river-run"].includes(slug)) {
        throw Object.assign(new Error('duplicate key value violates unique constraint "games_slug_key"'), {
          code: "23505",
        });
      }
      return {
        rowCount: 1,
        rows: [{ id: "00000000-0000-4000-8000-000000000099" }],
      };
    }

    if (normalized.startsWith("UPDATE games SET slug = $2")) {
      const id = String(params[0]);
      const slug = String(params[1]);
      if (slug === "ghuri-war" && id !== "902d8402-5992-4ebe-80e9-f2e4a9dbae1a") {
        throw Object.assign(new Error('duplicate key value violates unique constraint "games_slug_key"'), {
          code: "23505",
        });
      }
      return { rowCount: 1, rows: [{ id }] };
    }

    if (normalized.includes("FROM daily_analytics_aggregates") && normalized.includes("GROUP BY event_date")) {
      return { rowCount: 1, rows: [{ date: "2026-11-30", eventType: "game_launch", count: "12" }] };
    }

    if (normalized.includes("FROM daily_analytics_aggregates d")) {
      return {
        rowCount: 1,
        rows: [{ slug: "meteor-dash", title: { en: "Meteor Dash" }, launches: "12", views: "25", favorites: "3" }],
      };
    }

    if (normalized.includes("FROM categories c")) {
      return {
        rowCount: 1,
        rows: [{ slug: "arcade", name: { en: "Arcade" }, gameCount: 4, publishedCount: 2 }],
      };
    }

    if (normalized.includes("FROM game_assets WHERE created_at")) {
      return { rowCount: 1, rows: [{ date: "2026-11-30", count: 2 }] };
    }

    if (normalized.includes("FROM game_revisions WHERE created_at")) {
      return { rowCount: 1, rows: [{ date: "2026-11-30", count: 1 }] };
    }

    return { rowCount: 0, rows: [] };
  };

  return {
    pool: {
      query,
      connect: async () => ({
        query: async (sql: string, params: unknown[] = []) => {
          const normalized = sql.replace(/\s+/g, " ").trim();
          if (normalized.startsWith("DELETE FROM collection_games")) {
            collectionMembers.set(String(params[0]), []);
            return { rowCount: 0, rows: [] };
          }
          if (normalized.startsWith("INSERT INTO collection_games")) {
            const list = collectionMembers.get(String(params[0])) ?? [];
            list.push(String(params[1]));
            collectionMembers.set(String(params[0]), list);
            return { rowCount: 1, rows: [] };
          }
          return query(sql, params);
        },
        release: () => {},
      }),
    } as unknown as Pool,
    getThumbnailPath: () => thumbnailPath,
    getStagedCount: () => stagedAssets.size,
  };
}

test("inspectGameZipArchive detects single-game and multi-game ZIPs and rejects traversal", async () => {
  const singleZip = createZip([
    { name: "playworks.json", content: JSON.stringify({ version: 1, entry: "index.html", title: "Neon Dodge" }) },
    { name: "index.html", content: "<!doctype html><title>Neon Dodge</title><body></body>" },
    { name: "thumb.png", content: Buffer.from([0x89, 0x50, 0x4e, 0x47]) },
  ]);
  const singleResult = await inspectGameZipArchive(singleZip);
  assert.equal(singleResult.games.length, 1);
  assert.equal(singleResult.games[0]?.suggestedSlug, "neon-dodge");
  assert.equal(singleResult.games[0]?.entryHtml, "index.html");
  assert.equal(singleResult.games[0]?.hasManifest, true);

  const multiZip = createZip([
    { name: "space-dodge/index.html", content: "<!doctype html><title>Space Dodge</title><body></body>" },
    { name: "space-dodge/game.js", content: "console.log('space');" },
    { name: "tile-flip/index.html", content: "<!doctype html><title>Tile Flip</title><body></body>" },
    { name: "tile-flip/style.css", content: "body{margin:0}" },
  ]);
  const multiResult = await inspectGameZipArchive(multiZip);
  assert.equal(multiResult.games.length, 2);
  const slugs = multiResult.games.map((c) => c.suggestedSlug).sort();
  assert.deepEqual(slugs, ["space-dodge", "tile-flip"]);

  const traversalZip = createZip([
    { name: "../evil.html", content: "<!doctype html><title>Bad</title>" },
  ]);
  await assert.rejects(() => inspectGameZipArchive(traversalZip), /invalid or unreadable entry|invalid relative path/i);
});

test("stageGameFiles and stageGamePackageFromZip stage multiple files and subfolder ZIPs cleanly", async () => {
  const storageRoot = await mkdtemp(resolve(tmpdir(), "playworks-studio-files-"));
  const storage = new LocalGameAssetStorage(storageRoot);
  try {
    const stagedFiles = await stageGameFiles(
      [
        { path: "index.html", data: Buffer.from("<!doctype html><title>Folder Game</title>", "utf8") },
        { path: "app.js", data: Buffer.from("window.ok = true;", "utf8") },
      ],
      storage,
    );
    assert.match(stagedFiles.entryPath, /^\/packages\/[0-9a-f-]{36}\/index\.html$/);
    const saved = await storage.getStagedObject(stagedFiles.id, "app.js");
    assert.ok(saved);
    assert.equal(saved.body.toString("utf8"), "window.ok = true;");

    const multiZip = createZip([
      { name: "alpha/index.html", content: "<!doctype html><title>Alpha</title>" },
      { name: "beta/index.html", content: "<!doctype html><title>Beta</title>" },
    ]);
    const stagedZipRoot = await stageGamePackageFromZip(multiZip, storage, {
      rootPath: "beta",
      allowMissingManifest: true,
    });
    assert.match(stagedZipRoot.entryPath, /^\/packages\/[0-9a-f-]{36}\/index\.html$/);
    const betaHtml = await storage.getStagedObject(stagedZipRoot.id, "index.html");
    assert.ok(betaHtml);
    assert.match(betaHtml.body.toString("utf8"), /Beta/);
  } finally {
    await rm(storageRoot, { recursive: true, force: true });
  }
});

test("Studio HTTP routes handle inspect, files upload, thumbnail upload/serve, analytics, and settings", async () => {
  const storageRoot = await mkdtemp(resolve(tmpdir(), "playworks-studio-http-"));
  const storage = new LocalGameAssetStorage(storageRoot);
  const { pool, getThumbnailPath, getStagedCount } = createStudioMockPool();
  const config: ApiConfig = {
    NODE_ENV: "test",
    API_PORT: 0,
    DATABASE_URL: "postgresql://postgres:postgres@127.0.0.1:5432/playworks",
    WEB_ORIGIN: "http://127.0.0.1:3000",
    GAME_STORAGE_DRIVER: "local",
    GAME_ASSET_DIR: storageRoot,
    GAME_STORAGE_S3_REGION: "eu-central-003",
    GAME_PREVIEW_TOKEN_SECRET: "studio-preview-secret-1234567890",
    SESSION_TTL_HOURS: 12,
    CONTACT_FROM: "",
    CONTACT_TO: "",
  };

  const app = await createApiApp({ config, pool, gameAssetStorage: storage });
  const server = app.listen(0, "127.0.0.1");
  try {
    await new Promise<void>((resolveReady) => server.once("listening", resolveReady));
    const { port } = server.address() as AddressInfo;
    const base = `http://127.0.0.1:${port}/api/v1`;
    const authHeaders = {
      cookie: `sp_session=${SESSION_TOKEN}; sp_csrf=${CSRF_TOKEN}`,
      "x-csrf-token": CSRF_TOKEN,
    };

    // 1. CSRF required on inspect
    const noCsrf = await fetch(`${base}/admin/uploads/inspect`, {
      method: "POST",
      headers: { cookie: `sp_session=${SESSION_TOKEN}`, "content-type": "application/zip" },
      body: Buffer.from([]),
    });
    assert.equal(noCsrf.status, 403);

    // 2. Inspect multi-game ZIP with application/octet-stream
    const multiZip = createZip([
      { name: "g1/index.html", content: "<!doctype html><title>Game One</title>" },
      { name: "g2/index.html", content: "<!doctype html><title>Game Two</title>" },
    ]);
    const inspectRes = await fetch(`${base}/admin/uploads/inspect`, {
      method: "POST",
      headers: { ...authHeaders, "content-type": "application/octet-stream" },
      body: new Uint8Array(multiZip),
    });
    assert.equal(inspectRes.status, 200);
    const inspected = await inspectRes.json() as { mode: string; candidates: Array<{ rootPath: string }> };
    assert.equal(inspected.mode, "multiple");
    assert.equal(inspected.candidates.length, 2);

    // 3. Stage files upload
    const filesRes = await fetch(`${base}/admin/games/${GAME_ID}/assets/files`, {
      method: "POST",
      headers: { ...authHeaders, "content-type": "application/json" },
      body: JSON.stringify({
        files: [
          { path: "index.html", dataBase64: Buffer.from("<!doctype html><title>Files</title>").toString("base64") },
        ],
      }),
    });
    assert.equal(filesRes.status, 201);
    assert.equal(getStagedCount(), 1);

    // 4. Standalone thumbnail upload -> kept private in staging while draft
    const fakePng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const thumbRes = await fetch(`${base}/admin/games/${GAME_ID}/thumbnail`, {
      method: "POST",
      headers: { ...authHeaders, "content-type": "image/png" },
      body: new Uint8Array(fakePng),
    });
    assert.equal(thumbRes.status, 201);
    const thumbBody = await thumbRes.json() as { thumbnailPath: string };
    assert.match(thumbBody.thumbnailPath, new RegExp(`^/api/v1/admin/games/${GAME_ID}/media/[0-9a-f-]{36}/thumbnail\\.png$`));
    assert.equal(getThumbnailPath(), thumbBody.thumbnailPath);

    // Anonymous fetch of draft thumbnail fails closed (401), authenticated succeeds with private, no-store
    const anonThumb = await fetch(`http://127.0.0.1:${port}${thumbBody.thumbnailPath}`);
    assert.equal(anonThumb.status, 401);

    const serveThumb = await fetch(`http://127.0.0.1:${port}${thumbBody.thumbnailPath}`, {
      headers: { cookie: authHeaders.cookie },
    });
    assert.equal(serveThumb.status, 200);
    assert.equal(serveThumb.headers.get("content-type"), "image/png");
    assert.equal(serveThumb.headers.get("cache-control"), "private, no-store, max-age=0");
    const servedBytes = Buffer.from(await serveThumb.arrayBuffer());
    assert.deepEqual(servedBytes, fakePng);

    // 5. Analytics & Settings responses (including 15 MiB preview video limit)
    const analyticsRes = await fetch(`${base}/admin/analytics?days=7`, { headers: { cookie: authHeaders.cookie } });
    assert.equal(analyticsRes.status, 200);
    const analytics = await analyticsRes.json() as {
      totals: { launches: number };
      mostPlayedGames: Array<{ slug: string }>;
      categoryDistribution: Array<{ slug: string }>;
    };
    assert.equal(analytics.totals.launches, 12);
    assert.equal(analytics.mostPlayedGames[0]?.slug, "meteor-dash");
    assert.equal(analytics.categoryDistribution[0]?.slug, "arcade");

    const settingsRes = await fetch(`${base}/admin/settings`, { headers: { cookie: authHeaders.cookie } });
    assert.equal(settingsRes.status, 200);
    const settings = await settingsRes.json() as {
      storageDriver: string;
      previewConfigured: boolean;
      limits: { maxArchiveBytes: number; maxPreviewVideoBytes: number };
    };
    assert.equal(settings.storageDriver, "local");
    assert.equal(settings.previewConfigured, true);
    assert.ok(settings.limits.maxArchiveBytes > 0);
    assert.equal(settings.limits.maxPreviewVideoBytes, 15 * 1024 * 1024);

    // 6. Standalone gameplay preview video upload (validation + private draft serving + media library)
    const invalidVideoRes = await fetch(`${base}/admin/games/${GAME_ID}/preview-video`, {
      method: "POST",
      headers: { ...authHeaders, "content-type": "video/mp4" },
      body: new Uint8Array(Buffer.from("not-an-mp4-file")),
    });
    assert.equal(invalidVideoRes.status, 400);

    const fakeMp4 = Buffer.from([
      0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, // ....ftyp
      0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x02, 0x00,
    ]);
    const videoRes = await fetch(`${base}/admin/games/${GAME_ID}/preview-video`, {
      method: "POST",
      headers: { ...authHeaders, "content-type": "video/mp4" },
      body: new Uint8Array(fakeMp4),
    });
    assert.equal(videoRes.status, 201);
    const videoBody = await videoRes.json() as { previewVideoPath: string };
    assert.match(videoBody.previewVideoPath, new RegExp(`^/api/v1/admin/games/${GAME_ID}/media/[0-9a-f-]{36}/preview\\.mp4$`));

    const serveVideo = await fetch(`http://127.0.0.1:${port}${videoBody.previewVideoPath}`, {
      headers: { cookie: authHeaders.cookie },
    });
    assert.equal(serveVideo.status, 200);
    assert.equal(serveVideo.headers.get("content-type"), "video/mp4");
    assert.equal(serveVideo.headers.get("cache-control"), "private, no-store, max-age=0");
    assert.deepEqual(Buffer.from(await serveVideo.arrayBuffer()), fakeMp4);

    const mediaVideoRes = await fetch(`${base}/admin/media?type=video`, {
      headers: { cookie: authHeaders.cookie },
    });
    assert.equal(mediaVideoRes.status, 200);
    const mediaVideoBody = await mediaVideoRes.json() as { items: Array<{ kind: string; path: string; assetStatus: string }> };
    assert.equal(mediaVideoBody.items[0]?.kind, "video");
    assert.equal(mediaVideoBody.items[0]?.assetStatus, "staged");
    assert.equal(mediaVideoBody.items[0]?.path, videoBody.previewVideoPath);

    // 7. Manual collection member picker endpoints (PUT + GET)
    const colId = "00000000-0000-4000-8000-000000000055";
    const putMembersRes = await fetch(`${base}/admin/collections/${colId}/games`, {
      method: "PUT",
      headers: { ...authHeaders, "content-type": "application/json" },
      body: JSON.stringify({ gameIds: [GAME_ID] }),
    });
    assert.equal(putMembersRes.status, 200);

    const getMembersRes = await fetch(`${base}/admin/collections/${colId}/games`, {
      headers: { cookie: authHeaders.cookie },
    });
    assert.equal(getMembersRes.status, 200);
    const membersBody = await getMembersRes.json() as { games: Array<{ id: string }> };
    assert.equal(membersBody.games.length, 1);
    assert.equal(membersBody.games[0]?.id, GAME_ID);
  } finally {
    await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
    await rm(storageRoot, { recursive: true, force: true });
  }
});

test("ZIP inspect, single-game upload, and bulk import ignore .md/.txt docs while rejecting unknown extensions with exact filename", async () => {
  const storageRoot = await mkdtemp(resolve(tmpdir(), "playworks-studio-docs-"));
  const storage = new LocalGameAssetStorage(storageRoot);
  const { pool } = createStudioMockPool();
  const config: ApiConfig = {
    NODE_ENV: "test",
    API_PORT: 0,
    DATABASE_URL: "postgresql://postgres:postgres@127.0.0.1:5432/playworks",
    WEB_ORIGIN: "http://127.0.0.1:3000",
    GAME_STORAGE_DRIVER: "local",
    GAME_ASSET_DIR: storageRoot,
    GAME_STORAGE_S3_REGION: "eu-central-003",
    GAME_PREVIEW_TOKEN_SECRET: "studio-preview-secret-1234567890",
    SESSION_TTL_HOURS: 12,
    CONTACT_FROM: "",
    CONTACT_TO: "",
  };
  const app = await createApiApp({ pool, config, gameAssetStorage: storage });
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolveReady) => server.once("listening", resolveReady));
  const { port } = server.address() as AddressInfo;
  const base = `http://127.0.0.1:${port}/api/v1`;
  const authHeaders = {
    cookie: `sp_session=${SESSION_TOKEN}; sp_csrf=${CSRF_TOKEN}`,
    "x-csrf-token": CSRF_TOKEN,
  };

  try {
    // 1. Single-game ZIP with root index.html + README.md + V2-AUDIT.md + assets/README.txt
    const singleZipWithDocs = createZip([
      { name: "README.md", content: "# Game Bundle" },
      { name: "V2-AUDIT.md", content: "# Audit Notes" },
      { name: "index.html", content: "<!doctype html><html><title>Neon Runner</title></html>" },
      { name: "main.js", content: "console.log('run');" },
      { name: "assets/README.txt", content: "Asset credits" },
      { name: "assets/icon.png", content: Buffer.from([0x89, 0x50, 0x4e, 0x47]) },
    ]);

    const inspectSingleRes = await fetch(`${base}/admin/uploads/inspect`, {
      method: "POST",
      headers: { ...authHeaders, "content-type": "application/octet-stream" },
      body: new Uint8Array(singleZipWithDocs),
    });
    assert.equal(inspectSingleRes.status, 200);
    const inspectSingleBody = await inspectSingleRes.json() as {
      mode: string;
      totalFiles: number;
      candidates: Array<{ rootPath: string; fileCount: number }>;
    };
    assert.equal(inspectSingleBody.mode, "single");
    assert.equal(inspectSingleBody.totalFiles, 3);
    assert.equal(inspectSingleBody.candidates[0]?.rootPath, "");

    const stageSingleRes = await fetch(`${base}/admin/games/${GAME_ID}/assets/zip-root?allowMissingManifest=1`, {
      method: "POST",
      headers: { ...authHeaders, "content-type": "application/zip" },
      body: new Uint8Array(singleZipWithDocs),
    });
    assert.equal(stageSingleRes.status, 201);
    const stageSingleBody = await stageSingleRes.json() as { assetId: string; entryPath: string; fileCount: number };
    assert.match(stageSingleBody.entryPath, /^\/packages\/[0-9a-f-]{36}\/index\.html$/);
    // index.html, main.js, assets/icon.png (no .md or .txt staged)
    assert.equal(stageSingleBody.fileCount, 3);
    assert.equal(await storage.getStagedObject(stageSingleBody.assetId, "README.md"), null);
    assert.equal(await storage.getStagedObject(stageSingleBody.assetId, "V2-AUDIT.md"), null);
    assert.equal(await storage.getStagedObject(stageSingleBody.assetId, "assets/README.txt"), null);
    assert.notEqual(await storage.getStagedObject(stageSingleBody.assetId, "index.html"), null);

    // 2. Multi-game bundle ZIP with root README.md, V2-AUDIT.md, and per-game assets/README.txt
    const multiBundleZip = createZip([
      { name: "README.md", content: "# Multi-Game Bundle" },
      { name: "V2-AUDIT.md", content: "# Audit" },
      { name: "alpha/index.html", content: "<html><title>Alpha</title></html>" },
      { name: "alpha/app.js", content: "console.log('alpha');" },
      { name: "alpha/assets/README.txt", content: "Alpha credits" },
      { name: "beta/index.html", content: "<html><title>Beta</title></html>" },
      { name: "beta/app.js", content: "console.log('beta');" },
      { name: "beta/assets/README.txt", content: "Beta credits" },
    ]);

    const inspectMultiRes = await fetch(`${base}/admin/uploads/inspect`, {
      method: "POST",
      headers: { ...authHeaders, "content-type": "application/octet-stream" },
      body: new Uint8Array(multiBundleZip),
    });
    assert.equal(inspectMultiRes.status, 200);
    const inspectMultiBody = await inspectMultiRes.json() as {
      mode: string;
      candidates: Array<{ rootPath: string }>;
    };
    assert.equal(inspectMultiBody.mode, "multiple");
    assert.deepEqual(inspectMultiBody.candidates.map((c) => c.rootPath), ["alpha", "beta"]);

    const manifest = [
      {
        rootPath: "alpha",
        slug: "alpha-bundle",
        title: { en: "Alpha" },
        shortDescription: { en: "Alpha short" },
        description: { en: "Alpha desc" },
        categorySlug: "arcade",
        tags: [],
        onDuplicate: "skip",
      },
      {
        rootPath: "beta",
        slug: "beta-bundle",
        title: { en: "Beta" },
        shortDescription: { en: "Beta short" },
        description: { en: "Beta desc" },
        categorySlug: "arcade",
        tags: [],
        onDuplicate: "skip",
      },
    ];
    const importRes = await fetch(`${base}/admin/import/packages`, {
      method: "POST",
      headers: {
        ...authHeaders,
        "content-type": "application/zip",
        "x-import-manifest": encodeURIComponent(JSON.stringify(manifest)),
      },
      body: new Uint8Array(multiBundleZip),
    });
    assert.equal(importRes.status, 201);
    const importBody = await importRes.json() as {
      summary: { created: number; failed: number };
      report: Array<{ slug: string; status: string; assetId?: string }>;
    };
    assert.equal(importBody.summary.created, 2);
    assert.equal(importBody.summary.failed, 0);
    assert.equal(await storage.getStagedObject(importBody.report[0]!.assetId!, "assets/README.txt"), null);

    // 3. Disallowed extension still fails closed and identifies exact filename + extension
    const disallowedZip = createZip([
      { name: "index.html", content: "<html></html>" },
      { name: "assets/payload.exe", content: "MZ" },
    ]);
    const disallowedRes = await fetch(`${base}/admin/uploads/inspect`, {
      method: "POST",
      headers: { ...authHeaders, "content-type": "application/octet-stream" },
      body: new Uint8Array(disallowedZip),
    });
    assert.equal(disallowedRes.status, 400);
    const disallowedBody = await disallowedRes.json() as { code: string; message: string };
    assert.equal(disallowedBody.code, "INVALID_GAME_PACKAGE");
    assert.equal(disallowedBody.message, 'Unsupported file "assets/payload.exe" (.exe).');

    // 4. Traversal in a .md filename still fails closed
    const traversalDocZip = createZip([
      { name: "../README.md", content: "bad" },
      { name: "index.html", content: "<html></html>" },
    ]);
    const traversalRes = await fetch(`${base}/admin/uploads/inspect`, {
      method: "POST",
      headers: { ...authHeaders, "content-type": "application/octet-stream" },
      body: new Uint8Array(traversalDocZip),
    });
    assert.equal(traversalRes.status, 400);
  } finally {
    await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
    await rm(storageRoot, { recursive: true, force: true });
  }
});

test("duplicate slug returns 409 DUPLICATE_SLUG across POST/PATCH and Sundarbans ZIP stages with /packages/<uuid>/index.html", async () => {
  const storageRoot = await mkdtemp(resolve(tmpdir(), "playworks-studio-slug-"));
  const storage = new LocalGameAssetStorage(storageRoot);
  const { pool } = createStudioMockPool();
  const config: ApiConfig = {
    NODE_ENV: "test",
    API_PORT: 0,
    DATABASE_URL: "postgresql://postgres:postgres@127.0.0.1:5432/playworks",
    WEB_ORIGIN: "http://127.0.0.1:3000",
    GAME_STORAGE_DRIVER: "local",
    GAME_ASSET_DIR: storageRoot,
    GAME_STORAGE_S3_REGION: "eu-central-003",
    GAME_PREVIEW_TOKEN_SECRET: "studio-preview-secret-1234567890",
    SESSION_TTL_HOURS: 12,
    CONTACT_FROM: "",
    CONTACT_TO: "",
  };
  const app = await createApiApp({ pool, config, gameAssetStorage: storage });
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolveReady) => server.once("listening", resolveReady));
  const { port } = server.address() as AddressInfo;
  const base = `http://127.0.0.1:${port}/api/v1`;
  const authHeaders = {
    cookie: `sp_session=${SESSION_TOKEN}; sp_csrf=${CSRF_TOKEN}`,
    "x-csrf-token": CSRF_TOKEN,
  };

  try {
    // 5. Duplicate slug on POST /admin/games (published, draft, and archived) returns 409 DUPLICATE_SLUG
    const baseGamePayload = {
      title: { en: "Sundarbans River Run" },
      shortDescription: { en: "Sundarbans River Run HTML5 browser game." },
      description: { en: "Play Sundarbans River Run directly in your browser." },
      instructions: {},
      tags: [],
      categoryId: "00000000-0000-4000-8000-000000000020",
      entryPath: "/games/meteor-dash/index.html",
      packageType: "zip_bundle",
    };

    for (const collidingSlug of ["ghuri-war", "nakshi-kantha-match", "sundarbans-river-run"]) {
      const dupRes = await fetch(`${base}/admin/games`, {
        method: "POST",
        headers: { ...authHeaders, "content-type": "application/json" },
        body: JSON.stringify({ ...baseGamePayload, slug: collidingSlug }),
      });
      assert.equal(dupRes.status, 409);
      const dupBody = await dupRes.json() as { code: string; message: string };
      assert.equal(dupBody.code, "DUPLICATE_SLUG");
      assert.match(dupBody.message, new RegExp(collidingSlug, "i"));
    }

    // 6. Unused slug + Sundarbans River Run ZIP (index.html, js/, css/) stages to /packages/<uuid>/index.html and PATCH updates entryPath
    const createOkRes = await fetch(`${base}/admin/games`, {
      method: "POST",
      headers: { ...authHeaders, "content-type": "application/json" },
      body: JSON.stringify({ ...baseGamePayload, slug: "sundarbans-river-run-2" }),
    });
    assert.equal(createOkRes.status, 201);
    const createdGame = await createOkRes.json() as { id: string; status: string };
    assert.equal(createdGame.status, "draft");

    const sundarbansZip = createZip([
      { name: "index.html", content: "<!doctype html><html><title>Sundarbans River Run</title><link rel='stylesheet' href='css/sundarbans-river-run.css'><script src='js/sundarbans-river-run.js'></script></html>" },
      { name: "js/sundarbans-river-run.js", content: "console.log('sundarbans');" },
      { name: "css/sundarbans-river-run.css", content: "body{background:#0b132b;}" },
    ]);
    const stageSundarbansRes = await fetch(`${base}/admin/games/${GAME_ID}/assets/zip-root?allowMissingManifest=1`, {
      method: "POST",
      headers: { ...authHeaders, "content-type": "application/octet-stream" },
      body: new Uint8Array(sundarbansZip),
    });
    assert.equal(stageSundarbansRes.status, 201);
    const stagedSundarbans = await stageSundarbansRes.json() as { assetId: string; entryPath: string; fileCount: number };
    assert.equal(stagedSundarbans.fileCount, 3);
    assert.match(stagedSundarbans.entryPath, /^\/packages\/[0-9a-f-]{36}\/index\.html$/);
    assert.notEqual(stagedSundarbans.entryPath, "/games/meteor-dash/index.html");

    // PATCH keeping existing slug succeeds (200)
    const patchKeepSlugRes = await fetch(`${base}/admin/games/${GAME_ID}`, {
      method: "PATCH",
      headers: { ...authHeaders, "content-type": "application/json" },
      body: JSON.stringify({
        ...baseGamePayload,
        slug: "sundarbans-river-run-2",
        entryPath: stagedSundarbans.entryPath,
      }),
    });
    assert.equal(patchKeepSlugRes.status, 200);

    // PATCH colliding with another game's slug returns 409 DUPLICATE_SLUG
    const patchDupRes = await fetch(`${base}/admin/games/${GAME_ID}`, {
      method: "PATCH",
      headers: { ...authHeaders, "content-type": "application/json" },
      body: JSON.stringify({
        ...baseGamePayload,
        slug: "ghuri-war",
        entryPath: stagedSundarbans.entryPath,
      }),
    });
    assert.equal(patchDupRes.status, 409);
    const patchDupBody = await patchDupRes.json() as { code: string; message: string };
    assert.equal(patchDupBody.code, "DUPLICATE_SLUG");
  } finally {
    await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
    await rm(storageRoot, { recursive: true, force: true });
  }
});
