import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { test } from "node:test";
import type { Pool } from "pg";
import { createApiApp, type ApiConfig } from "../src/app.js";
import { LocalGameAssetStorage } from "../src/game-storage.js";
import { MAX_PREVIEW_VIDEO_BYTES, parseMediaReference } from "../src/media-lifecycle.js";
import { sha256 } from "../src/security.js";

const ADMIN_ID = "00000000-0000-4000-8000-000000000101";
const SESSION_ID = "00000000-0000-4000-8000-000000000102";
const CATEGORY_ID = "00000000-0000-4000-8000-000000000103";
const GAME_A_ID = "00000000-0000-4000-8000-000000000104";
const GAME_B_ID = "00000000-0000-4000-8000-000000000105";
const ASSET_A_ID = "00000000-0000-4000-8000-000000000106";

const SESSION_TOKEN = "draft-privacy-session-token";
const CSRF_TOKEN = "draft-privacy-csrf-token";

const VALID_PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);
const VALID_PNG_2 = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x53,
]);
const VALID_WEBM = Buffer.from([
  0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81,
  0x01, 0x42, 0xf7, 0x81, 0x01, 0x42, 0xf2, 0x81,
  0x04, 0x42, 0xf3, 0x81,
]);
const VALID_MP4_PREFIX = Buffer.concat([
  Buffer.from([0x00, 0x00, 0x00, 0x18]),
  Buffer.from("ftypmp42"),
  Buffer.from("01234567"),
]);

interface GameRecord {
  id: string;
  slug: string;
  title: { en: string; bn?: string };
  shortDescription: { en: string; bn?: string };
  description: { en: string; bn?: string };
  instructions: { en: string; bn?: string };
  tags: string[];
  categoryId: string;
  entryPath: string;
  packageType: "zip" | "single_html";
  aspectRatio: string;
  orientation: string;
  inputs: string[];
  languages: string[];
  difficulty: string | null;
  avgSessionMinutes: number | null;
  featured: boolean;
  featuredOrder: number;
  status: string;
  thumbnailPath: string | null;
  previewVideoPath: string | null;
  currentAssetId: string | null;
  activeRevisionId: string | null;
  validatedAt: string | null;
  publishedAt: string | null;
}

interface RevisionRecord {
  id: string;
  gameId: string;
  revisionNumber: number;
  metadataSnapshot: Record<string, unknown>;
  entryPath: string;
  contentHash: string;
  assetId: string | null;
  createdBy: string;
  createdAt: string;
}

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

function createStatefulMediaPool(options: { failPublishUpdate?: boolean } = {}) {
  const games = new Map<string, GameRecord>();
  const assets = new Map<string, { id: string; gameId: string; status: string; packageRoot: string; entryPath: string; contentHash: string }>();
  const revisions = new Map<string, RevisionRecord>();
  const auditEvents: Array<{
    id: string;
    action: string;
    targetType: string;
    targetId: string;
    metadata: Record<string, unknown>;
    createdAt: string;
  }> = [];

  games.set(GAME_A_ID, {
    id: GAME_A_ID,
    slug: "draft-privacy-alpha",
    title: { en: "Draft Privacy Alpha" },
    shortDescription: { en: "Alpha summary" },
    description: { en: "Alpha full description" },
    instructions: { en: "Press Space" },
    tags: ["arcade"],
    categoryId: CATEGORY_ID,
    entryPath: `/packages/${ASSET_A_ID}/index.html`,
    packageType: "zip",
    aspectRatio: "16:9",
    orientation: "landscape",
    inputs: ["keyboard"],
    languages: ["en"],
    difficulty: "medium",
    avgSessionMinutes: 5,
    featured: false,
    featuredOrder: 0,
    status: "draft",
    thumbnailPath: null,
    previewVideoPath: null,
    currentAssetId: ASSET_A_ID,
    activeRevisionId: null,
    validatedAt: "2026-01-01T00:00:00.000Z",
    publishedAt: null,
  });

  games.set(GAME_B_ID, {
    id: GAME_B_ID,
    slug: "draft-privacy-beta",
    title: { en: "Draft Privacy Beta" },
    shortDescription: { en: "Beta summary" },
    description: { en: "Beta full description" },
    instructions: { en: "Press Enter" },
    tags: ["puzzle"],
    categoryId: CATEGORY_ID,
    entryPath: "/games/meteor-dash/index.html",
    packageType: "zip",
    aspectRatio: "16:9",
    orientation: "landscape",
    inputs: ["keyboard"],
    languages: ["en"],
    difficulty: "easy",
    avgSessionMinutes: 3,
    featured: false,
    featuredOrder: 0,
    status: "draft",
    thumbnailPath: null,
    previewVideoPath: null,
    currentAssetId: null,
    activeRevisionId: null,
    validatedAt: "2026-01-01T00:00:00.000Z",
    publishedAt: null,
  });

  assets.set(ASSET_A_ID, {
    id: ASSET_A_ID,
    gameId: GAME_A_ID,
    status: "staged",
    packageRoot: ASSET_A_ID,
    entryPath: `/packages/${ASSET_A_ID}/index.html`,
    contentHash: "a".repeat(64),
  });

  const makeGameSelectRow = (g: GameRecord) => ({
    id: g.id,
    slug: g.slug,
    title: g.title,
    short_description: g.shortDescription,
    description: g.description,
    instructions: g.instructions,
    tags: g.tags,
    category_id: g.categoryId,
    entry_path: g.entryPath,
    package_type: g.packageType,
    aspect_ratio: g.aspectRatio,
    orientation: g.orientation,
    inputs: g.inputs,
    languages: g.languages,
    difficulty: g.difficulty,
    avg_session_minutes: g.avgSessionMinutes,
    featured: g.featured,
    featured_order: g.featuredOrder,
    status: g.status,
    thumbnail_path: g.thumbnailPath,
    thumbnailPath: g.thumbnailPath,
    preview_video_path: g.previewVideoPath,
    previewVideoPath: g.previewVideoPath,
    current_asset_id: g.currentAssetId,
    currentAssetId: g.currentAssetId,
    active_revision_id: g.activeRevisionId,
    validated_at: g.validatedAt,
    published_at: g.publishedAt,
  });

  const query = async (sql: string, params: unknown[] = []) => {
    const normalized = sql.replace(/\s+/g, " ").trim();

    if (normalized === "BEGIN" || normalized === "COMMIT" || normalized === "ROLLBACK") {
      return { rowCount: 0, rows: [] };
    }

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

    if (normalized.includes("FROM game_revisions") && normalized.includes("LIKE $2")) {
      const gameId = String(params[0]);
      const likePattern = String(params[1]);
      const needle = likePattern.replace(/%/g, "");
      const matched = [...revisions.values()].some((rev) => {
        if (rev.gameId !== gameId) return false;
        const thumb = typeof rev.metadataSnapshot.thumbnailPath === "string" ? rev.metadataSnapshot.thumbnailPath : "";
        const video = typeof rev.metadataSnapshot.previewVideoPath === "string" ? rev.metadataSnapshot.previewVideoPath : "";
        return thumb.includes(needle) || video.includes(needle);
      });
      return matched ? { rowCount: 1, rows: [{ "?column?": 1 }] } : { rowCount: 0, rows: [] };
    }

    if (normalized.includes("FROM games WHERE id <> $1 AND status = 'published'") && normalized.includes("LIKE $2")) {
      const excludeId = String(params[0]);
      const needle = String(params[1]).replace(/%/g, "");
      const matched = [...games.values()].some((g) => (
        g.id !== excludeId
        && g.status === "published"
        && ((g.thumbnailPath ?? "").includes(needle) || (g.previewVideoPath ?? "").includes(needle))
      ));
      return matched ? { rowCount: 1, rows: [{ "?column?": 1 }] } : { rowCount: 0, rows: [] };
    }

    if (normalized.startsWith("SELECT 1 FROM games WHERE id = $1") && normalized.includes("LIKE $2")) {
      const g = games.get(String(params[0]));
      const needle = String(params[1]).replace(/%/g, "");
      const inCurrent = Boolean(g && ((g.thumbnailPath ?? "").includes(needle) || (g.previewVideoPath ?? "").includes(needle)));
      const inRev = [...revisions.values()].some((rev) => {
        if (rev.gameId !== String(params[0])) return false;
        const thumb = typeof rev.metadataSnapshot.thumbnailPath === "string" ? rev.metadataSnapshot.thumbnailPath : "";
        const video = typeof rev.metadataSnapshot.previewVideoPath === "string" ? rev.metadataSnapshot.previewVideoPath : "";
        return thumb.includes(needle) || video.includes(needle);
      });
      return (inCurrent || inRev) ? { rowCount: 1, rows: [{ "?column?": 1 }] } : { rowCount: 0, rows: [] };
    }

    if (normalized.startsWith("SELECT thumbnail_path, preview_video_path FROM games WHERE id = $1")) {
      const g = games.get(String(params[0]));
      if (!g) return { rowCount: 0, rows: [] };
      return { rowCount: 1, rows: [{ thumbnail_path: g.thumbnailPath, preview_video_path: g.previewVideoPath }] };
    }

    if (normalized.includes("FROM games g JOIN categories c ON c.id = g.category_id WHERE g.id = $1")) {
      const g = games.get(String(params[0]));
      if (!g) return { rowCount: 0, rows: [] };
      return {
        rowCount: 1,
        rows: [{
          id: g.id,
          slug: g.slug,
          title: g.title,
          shortDescription: g.shortDescription,
          description: g.description,
          instructions: g.instructions,
          tags: g.tags,
          entryPath: g.entryPath,
          thumbnailPath: g.thumbnailPath,
          previewVideoPath: g.previewVideoPath,
          status: g.status,
          category: { en: "Arcade" },
        }],
      };
    }

    if (normalized.startsWith("SELECT ") && normalized.includes(" FROM games WHERE id = $1")) {
      const g = games.get(String(params[0]));
      if (!g) return { rowCount: 0, rows: [] };
      if (normalized.includes("status <> 'archived'") && g.status === "archived") {
        return { rowCount: 0, rows: [] };
      }
      return { rowCount: 1, rows: [makeGameSelectRow(g)] };
    }

    if (normalized.startsWith("SELECT 1 FROM categories WHERE id = $1")) {
      return params[0] === CATEGORY_ID ? { rowCount: 1, rows: [{ "?column?": 1 }] } : { rowCount: 0, rows: [] };
    }

    if (normalized.startsWith("UPDATE games SET validated_at = now()")) {
      const g = games.get(String(params[0]));
      if (!g) return { rowCount: 0, rows: [] };
      g.validatedAt = new Date().toISOString();
      return { rowCount: 1, rows: [] };
    }

    if (normalized.startsWith("SELECT 1 FROM game_assets WHERE id = $1 AND game_id = $2")) {
      const asset = assets.get(String(params[0]));
      return asset && asset.gameId === String(params[1]) ? { rowCount: 1, rows: [{ "?column?": 1 }] } : { rowCount: 0, rows: [] };
    }

    if (normalized.startsWith("SELECT COALESCE(max(revision_number), 0) + 1 AS next_revision FROM game_revisions")) {
      const gameId = String(params[0]);
      let maxRev = 0;
      for (const rev of revisions.values()) {
        if (rev.gameId === gameId && rev.revisionNumber > maxRev) maxRev = rev.revisionNumber;
      }
      return { rowCount: 1, rows: [{ next_revision: maxRev + 1 }] };
    }

    if (normalized.startsWith("INSERT INTO game_revisions")) {
      const revId = randomUUID();
      const rev: RevisionRecord = {
        id: revId,
        gameId: String(params[0]),
        revisionNumber: Number(params[1]),
        metadataSnapshot: JSON.parse(String(params[2])) as Record<string, unknown>,
        entryPath: String(params[3]),
        contentHash: String(params[4]),
        createdBy: String(params[5]),
        assetId: (params[6] as string | null) ?? null,
        createdAt: new Date().toISOString(),
      };
      revisions.set(revId, rev);
      return { rowCount: 1, rows: [{ id: revId }] };
    }

    if (normalized.startsWith("UPDATE games SET active_revision_id = $2, status = 'published', thumbnail_path = $3, preview_video_path = $4 WHERE id = $1 RETURNING slug")) {
      if (options.failPublishUpdate) {
        throw new Error("Simulated rollback DB update failure");
      }
      const g = games.get(String(params[0]));
      if (!g) return { rowCount: 0, rows: [] };
      g.activeRevisionId = String(params[1]);
      g.status = "published";
      g.thumbnailPath = (params[2] as string | null) ?? null;
      g.previewVideoPath = (params[3] as string | null) ?? null;
      return { rowCount: 1, rows: [{ slug: g.slug }] };
    }

    if (normalized.startsWith("UPDATE games SET active_revision_id = $2, status = 'published', thumbnail_path = $3, preview_video_path = $4")) {
      if (options.failPublishUpdate) {
        throw new Error("Simulated publish DB update failure");
      }
      const g = games.get(String(params[0]));
      if (!g) return { rowCount: 0, rows: [] };
      g.activeRevisionId = String(params[1]);
      g.status = "published";
      g.thumbnailPath = (params[2] as string | null) ?? null;
      g.previewVideoPath = (params[3] as string | null) ?? null;
      g.publishedAt ??= new Date().toISOString();
      return { rowCount: 1, rows: [] };
    }

    if (normalized.startsWith("UPDATE game_assets SET status = 'published' WHERE id = $1")) {
      const asset = assets.get(String(params[0]));
      if (asset) asset.status = "published";
      return { rowCount: 1, rows: [] };
    }

    if (normalized.startsWith("UPDATE games SET status = 'unpublished' WHERE id = $1 AND status = 'published'")) {
      const g = games.get(String(params[0]));
      if (!g || g.status !== "published") return { rowCount: 0, rows: [] };
      g.status = "unpublished";
      return {
        rowCount: 1,
        rows: [{
          id: g.id,
          slug: g.slug,
          thumbnail_path: g.thumbnailPath,
          preview_video_path: g.previewVideoPath,
        }],
      };
    }

    if (normalized.startsWith("SELECT id FROM game_assets WHERE game_id = $1 AND status = 'published'")) {
      const rows = [...assets.values()]
        .filter((a) => a.gameId === String(params[0]) && a.status === "published")
        .map((a) => ({ id: a.id }));
      return { rowCount: rows.length, rows };
    }

    if (normalized.startsWith("UPDATE game_assets SET status = 'staged' WHERE game_id = $1")) {
      for (const asset of assets.values()) {
        if (asset.gameId === String(params[0]) && asset.status === "published") {
          asset.status = "staged";
        }
      }
      return { rowCount: 1, rows: [] };
    }

    if (normalized.startsWith("UPDATE games SET status = $2, thumbnail_path = $3, preview_video_path = $4 WHERE id = $1 RETURNING status")) {
      const g = games.get(String(params[0]));
      if (!g) return { rowCount: 0, rows: [] };
      g.status = String(params[1]);
      g.thumbnailPath = (params[2] as string | null) ?? null;
      g.previewVideoPath = (params[3] as string | null) ?? null;
      return { rowCount: 1, rows: [{ status: g.status }] };
    }

    if (normalized.startsWith("UPDATE games SET status = $2 WHERE id = $1 RETURNING id, slug, status, thumbnail_path, preview_video_path")) {
      const g = games.get(String(params[0]));
      if (!g) return { rowCount: 0, rows: [] };
      g.status = String(params[1]);
      return {
        rowCount: 1,
        rows: [{
          id: g.id,
          slug: g.slug,
          status: g.status,
          thumbnail_path: g.thumbnailPath,
          preview_video_path: g.previewVideoPath,
        }],
      };
    }

    if (normalized.startsWith("UPDATE games SET thumbnail_path = $2, preview_video_path = $3 WHERE id = $1")) {
      const g = games.get(String(params[0]));
      if (!g) return { rowCount: 0, rows: [] };
      g.thumbnailPath = (params[1] as string | null) ?? null;
      g.previewVideoPath = (params[2] as string | null) ?? null;
      return { rowCount: 1, rows: [] };
    }

    if (normalized.startsWith("UPDATE games SET thumbnail_path = $2")) {
      const g = games.get(String(params[0]));
      if (!g) return { rowCount: 0, rows: [] };
      g.thumbnailPath = (params[1] as string | null) ?? null;
      return { rowCount: 1, rows: [{ id: g.id, thumbnailPath: g.thumbnailPath }] };
    }

    if (normalized.startsWith("UPDATE games SET preview_video_path = $2")) {
      const g = games.get(String(params[0]));
      if (!g) return { rowCount: 0, rows: [] };
      g.previewVideoPath = (params[1] as string | null) ?? null;
      return { rowCount: 1, rows: [{ id: g.id, previewVideoPath: g.previewVideoPath }] };
    }

    if (normalized.includes("FROM game_revisions WHERE game_id = $1 AND id = $2")) {
      const rev = revisions.get(String(params[1]));
      if (!rev || rev.gameId !== String(params[0])) return { rowCount: 0, rows: [] };
      return {
        rowCount: 1,
        rows: [{
          id: rev.id,
          asset_id: rev.assetId,
          metadata_snapshot: rev.metadataSnapshot,
        }],
      };
    }

    if (normalized.startsWith("INSERT INTO games (slug,")) {
      const id = randomUUID();
      const newGame: GameRecord = {
        id,
        slug: String(params[0]),
        title: JSON.parse(String(params[1])) as { en: string },
        shortDescription: JSON.parse(String(params[2])) as { en: string },
        description: JSON.parse(String(params[3])) as { en: string },
        instructions: JSON.parse(String(params[4])) as { en: string },
        tags: JSON.parse(String(params[5])) as string[],
        categoryId: String(params[6]),
        entryPath: String(params[7]),
        packageType: (params[8] as "zip" | "single_html") ?? "zip",
        aspectRatio: String(params[9] ?? "16:9"),
        orientation: String(params[10] ?? "landscape"),
        inputs: JSON.parse(String(params[11])) as string[],
        languages: JSON.parse(String(params[12])) as string[],
        difficulty: (params[13] as string | null) ?? null,
        avgSessionMinutes: (params[14] as number | null) ?? null,
        featured: Boolean(params[15]),
        featuredOrder: Number(params[16] ?? 0),
        status: "draft",
        thumbnailPath: (params[17] as string | null) ?? null,
        previewVideoPath: (params[18] as string | null) ?? null,
        currentAssetId: null,
        activeRevisionId: null,
        validatedAt: null,
        publishedAt: null,
      };
      games.set(id, newGame);
      return { rowCount: 1, rows: [{ id }] };
    }

    if (normalized.startsWith("SELECT 1 FROM games WHERE id = $1")) {
      return games.has(String(params[0])) ? { rowCount: 1, rows: [{ "?column?": 1 }] } : { rowCount: 0, rows: [] };
    }

    if (normalized.includes("FROM games g JOIN game_revisions r ON r.id = g.active_revision_id")) {
      const slugParam = normalized.includes("g.slug = $1") ? String(params[0]) : null;
      const published = [...games.values()].filter((g) => (
        g.status === "published" && (!slugParam || g.slug === slugParam)
      ));
      const rows = published.map((g) => {
        const rev = g.activeRevisionId ? revisions.get(g.activeRevisionId) : undefined;
        return {
          id: g.id,
          slug: g.slug,
          metadata: rev?.metadataSnapshot ?? {
            title: g.title,
            shortDescription: g.shortDescription,
            description: g.description,
            instructions: g.instructions,
            tags: g.tags,
            categoryId: g.categoryId,
            inputs: g.inputs,
            languages: g.languages,
          },
          entry_path: g.entryPath,
          category_name: { en: "Arcade" },
          category_slug: "arcade",
          published_at: g.publishedAt ?? "2026-01-01T00:00:00.000Z",
          aspect_ratio: g.aspectRatio,
          orientation: g.orientation,
          package_type: g.packageType,
          difficulty: g.difficulty,
          avg_session_minutes: g.avgSessionMinutes,
          featured: g.featured,
          thumbnail_path: g.thumbnailPath,
          preview_video_path: g.previewVideoPath,
        };
      });
      return { rowCount: rows.length, rows };
    }

    if (normalized.startsWith("INSERT INTO admin_audit_events")) {
      auditEvents.push({
        id: randomUUID(),
        action: normalized.includes("'game.published'")
          ? "game.published"
          : normalized.includes("'game.rolled_back'")
            ? "game.rolled_back"
            : String(params[1] ?? "unknown"),
        targetType: normalized.includes("'game'") ? "game" : String(params[2] ?? "game"),
        targetId: String(normalized.includes("'game'") ? params[1] : (params[3] ?? "")),
        metadata: JSON.parse(String(params[params.length - 1] ?? "{}")) as Record<string, unknown>,
        createdAt: new Date().toISOString(),
      });
      return { rowCount: 1, rows: [] };
    }

    if (normalized.includes("FROM admin_audit_events e JOIN games g")) {
      const rows = auditEvents
        .filter((e) => e.targetType === "game" && e.action === "game.preview_video_uploaded")
        .flatMap((e) => {
          const g = games.get(e.targetId);
          if (!g) return [];
          const videoId = typeof e.metadata.videoId === "string" ? e.metadata.videoId : "";
          const needle = `/${videoId}/`;
          const isCurrent = Boolean(videoId && g.previewVideoPath?.includes(needle));
          const referencedByRevision = Boolean(
            videoId &&
            [...revisions.values()].some((rev) => (
              rev.gameId === g.id &&
              typeof rev.metadataSnapshot.previewVideoPath === "string" &&
              rev.metadataSnapshot.previewVideoPath.includes(needle)
            )),
          );
          if (!isCurrent && !referencedByRevision) return [];
          return [{
            eventId: e.id,
            gameId: g.id,
            gameSlug: g.slug,
            gameTitle: g.title,
            gameStatus: g.status,
            currentVideoPath: g.previewVideoPath,
            referencedByRevision,
            metadata: e.metadata,
            createdAt: e.createdAt,
          }];
        });
      return { rowCount: rows.length, rows };
    }

    if (
      normalized.startsWith("INSERT INTO tags")
      || normalized.startsWith("DELETE FROM game_tags")
      || normalized.startsWith("INSERT INTO game_tags")
      || normalized.startsWith("UPDATE games SET tags")
    ) {
      return { rowCount: 1, rows: [] };
    }

    return { rowCount: 0, rows: [] };
  };

  const pool = {
    query,
    connect: async () => ({ query, release: () => {} }),
  } as unknown as Pool;

  return { pool, games, assets, revisions, auditEvents };
}

async function stageSingleFile(
  storage: LocalGameAssetStorage,
  rootDir: string,
  id: string,
  fileName: string,
  contents: Buffer,
) {
  const srcDir = resolve(rootDir, `tmp-stage-${id}`);
  await mkdir(srcDir, { recursive: true });
  await writeFile(resolve(srcDir, fileName), contents);
  await storage.stagePackage(id, srcDir, [{ path: fileName, size: contents.length }]);
  await rm(srcDir, { recursive: true, force: true });
}

async function withMediaPrivacyServer(
  options: { failPublishUpdate?: boolean } | ((ctx: {
    baseUrl: string;
    storage: LocalGameAssetStorage;
    games: Map<string, GameRecord>;
    revisions: Map<string, RevisionRecord>;
    auditEvents: Array<{ id: string; action: string; targetType: string; targetId: string; metadata: Record<string, unknown>; createdAt: string }>;
  }) => Promise<void>),
  maybeRun?: (ctx: {
    baseUrl: string;
    storage: LocalGameAssetStorage;
    games: Map<string, GameRecord>;
    revisions: Map<string, RevisionRecord>;
    auditEvents: Array<{ id: string; action: string; targetType: string; targetId: string; metadata: Record<string, unknown>; createdAt: string }>;
  }) => Promise<void>,
) {
  const opts = typeof options === "function" ? {} : options;
  const run = typeof options === "function" ? options : maybeRun!;
  const rootDir = await mkdtemp(resolve(tmpdir(), "playworks-draft-media-"));
  const storage = new LocalGameAssetStorage(rootDir);
  const { pool, games, revisions, auditEvents } = createStatefulMediaPool(opts);

  // Stage Game A package so publish validation succeeds
  await stageSingleFile(
    storage,
    rootDir,
    ASSET_A_ID,
    "index.html",
    Buffer.from("<!doctype html><html><body>OK</body></html>"),
  );

  const app = await createApiApp({
    config: { ...TEST_CONFIG, GAME_ASSET_DIR: rootDir },
    pool,
    gameAssetStorage: storage,
  });

  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolveReady) => server.once("listening", resolveReady));
  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}/api/v1`;

  try {
    await run({ baseUrl, storage, games, revisions, auditEvents });
  } finally {
    await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
    await rm(rootDir, { recursive: true, force: true });
  }
}

const adminHeaders = {
  cookie: `sp_session=${SESSION_TOKEN}; sp_csrf=${CSRF_TOKEN}`,
  "x-csrf-token": CSRF_TOKEN,
};

test("draft media stays private, rejects anonymous and cross-game IDOR, and streams with private headers and range support", async () => {
  await withMediaPrivacyServer(async ({ baseUrl, games }) => {
    const thumbRes = await fetch(`${baseUrl}/admin/games/${GAME_A_ID}/thumbnail`, {
      method: "POST",
      headers: { ...adminHeaders, "content-type": "image/png" },
      body: VALID_PNG,
    });
    assert.equal(thumbRes.status, 201);
    const thumbJson = (await thumbRes.json()) as { thumbnailPath: string };
    const thumbRef = parseMediaReference(thumbJson.thumbnailPath);
    assert.ok(thumbRef && thumbRef.visibility === "draft" && thumbRef.kind === "thumbnail");
    assert.equal(thumbJson.thumbnailPath, `/api/v1/admin/games/${GAME_A_ID}/media/${thumbRef.mediaId}/thumbnail.png`);

    const videoRes = await fetch(`${baseUrl}/admin/games/${GAME_A_ID}/preview-video`, {
      method: "POST",
      headers: { ...adminHeaders, "content-type": "video/webm" },
      body: VALID_WEBM,
    });
    assert.equal(videoRes.status, 201);
    const videoJson = (await videoRes.json()) as { previewVideoPath: string };
    const videoRef = parseMediaReference(videoJson.previewVideoPath);
    assert.ok(videoRef && videoRef.visibility === "draft" && videoRef.kind === "preview-video");
    assert.equal(videoJson.previewVideoPath, `/api/v1/admin/games/${GAME_A_ID}/media/${videoRef.mediaId}/preview.webm`);

    const origin = baseUrl.replace("/api/v1", "");

    // Anonymous requests to private draft media URL fail with 401
    const anonPrivate = await fetch(`${origin}${thumbJson.thumbnailPath}`);
    assert.equal(anonPrivate.status, 401);

    // Public endpoints return 404 while draft
    assert.equal((await fetch(`${baseUrl}/thumbnails/${thumbRef.mediaId}/thumbnail.png`)).status, 404);
    assert.equal((await fetch(`${baseUrl}/preview-videos/${videoRef.mediaId}/preview.webm`)).status, 404);

    // Cross-game IDOR check returns 404
    const idorGet = await fetch(
      `${baseUrl}/admin/games/${GAME_B_ID}/media/${thumbRef.mediaId}/thumbnail.png`,
      { headers: { cookie: adminHeaders.cookie } },
    );
    assert.equal(idorGet.status, 404);

    // Cross-game draft URL injection via PATCH /games/:id fails with 400
    const gameB = games.get(GAME_B_ID)!;
    const idorPatch = await fetch(`${baseUrl}/admin/games/${GAME_B_ID}`, {
      method: "PATCH",
      headers: { ...adminHeaders, "content-type": "application/json" },
      body: JSON.stringify({
        slug: gameB.slug,
        title: gameB.title,
        shortDescription: gameB.shortDescription,
        description: gameB.description,
        instructions: gameB.instructions,
        tags: gameB.tags,
        categoryId: gameB.categoryId,
        entryPath: gameB.entryPath,
        thumbnailPath: thumbJson.thumbnailPath,
      }),
    });
    assert.equal(idorPatch.status, 400);

    // POST /games rejects /api/v1/admin/ paths and unsafe schemes/protocol-relative URLs
    for (const badPath of [
      thumbJson.thumbnailPath,
      "https://evil.example/cover.png",
      "//evil.example/cover.png",
      "javascript:alert(1)",
      "../secret.png",
    ]) {
      const createWithBadMedia = await fetch(`${baseUrl}/admin/games`, {
        method: "POST",
        headers: { ...adminHeaders, "content-type": "application/json" },
        body: JSON.stringify({
          slug: "new-with-bad-media",
          title: { en: "New With Bad Media" },
          shortDescription: { en: "Summary" },
          description: { en: "Description" },
          instructions: { en: "Play" },
          tags: ["arcade"],
          categoryId: CATEGORY_ID,
          entryPath: "/games/meteor-dash/index.html",
          thumbnailPath: badPath,
        }),
      });
      assert.equal(createWithBadMedia.status, 400, `Expected POST /games to reject ${badPath}`);
    }

    // PATCH /games/:id rejects assigning private draft media onto an already-published game
    const gameA = games.get(GAME_A_ID)!;
    const prevStatus = gameA.status;
    gameA.status = "published";
    const patchDraftOnPublished = await fetch(`${baseUrl}/admin/games/${GAME_A_ID}`, {
      method: "PATCH",
      headers: { ...adminHeaders, "content-type": "application/json" },
      body: JSON.stringify({
        slug: gameA.slug,
        title: gameA.title,
        shortDescription: gameA.shortDescription,
        description: gameA.description,
        instructions: gameA.instructions,
        tags: gameA.tags,
        categoryId: gameA.categoryId,
        entryPath: gameA.entryPath,
        thumbnailPath: thumbJson.thumbnailPath,
      }),
    });
    assert.equal(patchDraftOnPublished.status, 400);
    gameA.status = prevStatus;

    // Authenticated GET, HEAD, and Range requests succeed with private cache headers
    const authThumb = await fetch(`${origin}${thumbJson.thumbnailPath}`, {
      headers: { cookie: adminHeaders.cookie },
    });
    assert.equal(authThumb.status, 200);
    assert.equal(authThumb.headers.get("cache-control"), "private, no-store, max-age=0");
    assert.equal(authThumb.headers.get("pragma"), "no-cache");
    assert.equal(authThumb.headers.get("x-content-type-options"), "nosniff");
    assert.equal(authThumb.headers.get("cross-origin-resource-policy"), "same-origin");
    assert.deepEqual(Buffer.from(await authThumb.arrayBuffer()), VALID_PNG);

    const headVideo = await fetch(`${origin}${videoJson.previewVideoPath}`, {
      method: "HEAD",
      headers: { cookie: adminHeaders.cookie },
    });
    assert.equal(headVideo.status, 200);
    assert.equal(headVideo.headers.get("accept-ranges"), "bytes");
    assert.equal(headVideo.headers.get("content-length"), String(VALID_WEBM.length));

    const rangeVideo = await fetch(`${origin}${videoJson.previewVideoPath}`, {
      headers: { cookie: adminHeaders.cookie, range: "bytes=0-3" },
    });
    assert.equal(rangeVideo.status, 206);
    assert.equal(rangeVideo.headers.get("content-range"), `bytes 0-3/${VALID_WEBM.length}`);
    assert.deepEqual(Buffer.from(await rangeVideo.arrayBuffer()), VALID_WEBM.subarray(0, 4));

    const outOfRange = await fetch(`${origin}${videoJson.previewVideoPath}`, {
      headers: { cookie: adminHeaders.cookie, range: "bytes=999999-" },
    });
    assert.equal(outOfRange.status, 416);

    const previewMeta = await fetch(`${baseUrl}/admin/games/${GAME_A_ID}/preview`, {
      headers: { cookie: adminHeaders.cookie },
    });
    assert.equal(previewMeta.status, 200);
    const previewJson = (await previewMeta.json()) as {
      game?: { thumbnailPath?: string | null; previewVideoPath?: string | null };
      previewToken?: string;
    };
    assert.equal(previewJson.game?.thumbnailPath, thumbJson.thumbnailPath);
    assert.equal(previewJson.game?.previewVideoPath, videoJson.previewVideoPath);
    assert.ok(previewJson.previewToken);
  });
});

test("publish promotes draft media publicly, unpublish and archive demote back to private, and rollback restores revision media", async () => {
  await withMediaPrivacyServer(async ({ baseUrl, games, storage }) => {
    const legacyTmpDir = await mkdtemp(resolve(tmpdir(), "playworks-legacy-stage-"));
    const thumbRes1 = await fetch(`${baseUrl}/admin/games/${GAME_A_ID}/thumbnail`, {
      method: "POST",
      headers: { ...adminHeaders, "content-type": "image/png" },
      body: VALID_PNG,
    });
    assert.equal(thumbRes1.status, 201);
    const t1Json = (await thumbRes1.json()) as { thumbnailPath: string };
    const t1 = parseMediaReference(t1Json.thumbnailPath)!;

    const vidRes1 = await fetch(`${baseUrl}/admin/games/${GAME_A_ID}/preview-video`, {
      method: "POST",
      headers: { ...adminHeaders, "content-type": "video/webm" },
      body: VALID_WEBM,
    });
    assert.equal(vidRes1.status, 201);
    const v1Json = (await vidRes1.json()) as { previewVideoPath: string };
    const v1 = parseMediaReference(v1Json.previewVideoPath)!;

    assert.equal((await fetch(`${baseUrl}/admin/games/${GAME_A_ID}/validate`, { method: "POST", headers: adminHeaders })).status, 200);
    const pub1 = await fetch(`${baseUrl}/admin/games/${GAME_A_ID}/publish`, { method: "POST", headers: adminHeaders });
    assert.equal(pub1.status, 200);
    const pub1Json = (await pub1.json()) as { revisionId: string };

    // Public catalog & media endpoints now expose promoted public URLs
    assert.equal(games.get(GAME_A_ID)?.thumbnailPath, `/api/v1/thumbnails/${t1.mediaId}/thumbnail.png`);
    assert.equal(games.get(GAME_A_ID)?.previewVideoPath, `/api/v1/preview-videos/${v1.mediaId}/preview.webm`);
    const pubThumbFetch = await fetch(`${baseUrl}/thumbnails/${t1.mediaId}/thumbnail.png`);
    assert.equal(pubThumbFetch.status, 200);
    assert.equal(pubThumbFetch.headers.get("cache-control"), "public, max-age=31536000, immutable");
    const pubVidFetch = await fetch(`${baseUrl}/preview-videos/${v1.mediaId}/preview.webm`, {
      headers: { range: "bytes=0-3" },
    });
    assert.equal(pubVidFetch.status, 206);

    const catalogRes = await fetch(`${baseUrl}/games`);
    assert.equal(catalogRes.status, 200);
    const catalogJson = (await catalogRes.json()) as { games: Array<{ slug: string; thumbnailPath: string | null; previewVideoPath: string | null }> };
    const listed = catalogJson.games.find((item) => item.slug === "draft-privacy-alpha");
    assert.equal(listed?.thumbnailPath, `/api/v1/thumbnails/${t1.mediaId}/thumbnail.png`);
    assert.equal(listed?.previewVideoPath, `/api/v1/preview-videos/${v1.mediaId}/preview.webm`);

    // Unpublish removes public copies and reverts DB to private draft paths
    const unpub = await fetch(`${baseUrl}/admin/games/${GAME_A_ID}/unpublish`, { method: "POST", headers: adminHeaders });
    assert.equal(unpub.status, 200);
    assert.equal(games.get(GAME_A_ID)?.thumbnailPath, `/api/v1/admin/games/${GAME_A_ID}/media/${t1.mediaId}/thumbnail.png`);
    assert.equal(games.get(GAME_A_ID)?.previewVideoPath, `/api/v1/admin/games/${GAME_A_ID}/media/${v1.mediaId}/preview.webm`);
    assert.equal((await fetch(`${baseUrl}/thumbnails/${t1.mediaId}/thumbnail.png`)).status, 404);
    assert.equal((await fetch(`${baseUrl}/preview-videos/${v1.mediaId}/preview.webm`)).status, 404);

    // Legacy published-only object without staging/ copy gets backed up to staging before demotion on archive
    const legacyId = randomUUID();
    try {
      await stageSingleFile(storage, legacyTmpDir, legacyId, "thumbnail.png", VALID_PNG_2);
    } finally {
      await rm(legacyTmpDir, { recursive: true, force: true });
    }
    await storage.publishPackage(legacyId);
    await storage.discardStagedPackage(legacyId);
    games.get(GAME_A_ID)!.status = "published";
    games.get(GAME_A_ID)!.thumbnailPath = `/api/v1/thumbnails/${legacyId}/thumbnail.png`;

    const archiveRes = await fetch(`${baseUrl}/admin/games/${GAME_A_ID}/status`, {
      method: "PATCH",
      headers: { ...adminHeaders, "content-type": "application/json" },
      body: JSON.stringify({ status: "archived" }),
    });
    assert.equal(archiveRes.status, 200);
    assert.equal(games.get(GAME_A_ID)?.thumbnailPath, `/api/v1/admin/games/${GAME_A_ID}/media/${legacyId}/thumbnail.png`);
    assert.equal((await fetch(`${baseUrl}/thumbnails/${legacyId}/thumbnail.png`)).status, 404);
    assert.equal(
      (await fetch(`${baseUrl}/admin/games/${GAME_A_ID}/media/${legacyId}/thumbnail.png`, { headers: { cookie: adminHeaders.cookie } })).status,
      200,
    );

    // Replace thumbnail while draft, re-publish Rev 2, then roll back to Rev 1 (restoring t1)
    games.get(GAME_A_ID)!.status = "unpublished";
    const thumbRes2 = await fetch(`${baseUrl}/admin/games/${GAME_A_ID}/thumbnail`, {
      method: "POST",
      headers: { ...adminHeaders, "content-type": "image/png" },
      body: VALID_PNG_2,
    });
    assert.equal(thumbRes2.status, 201);
    const t2Json = (await thumbRes2.json()) as { thumbnailPath: string };
    const t2 = parseMediaReference(t2Json.thumbnailPath)!;
    assert.equal((await fetch(`${baseUrl}/admin/games/${GAME_A_ID}/publish`, { method: "POST", headers: adminHeaders })).status, 200);
    assert.equal((await fetch(`${baseUrl}/thumbnails/${t2.mediaId}/thumbnail.png`)).status, 200);

    const rollbackRes = await fetch(`${baseUrl}/admin/games/${GAME_A_ID}/rollback`, {
      method: "POST",
      headers: { ...adminHeaders, "content-type": "application/json" },
      body: JSON.stringify({ revisionId: pub1Json.revisionId }),
    });
    assert.equal(rollbackRes.status, 200);
    assert.equal(games.get(GAME_A_ID)?.thumbnailPath, `/api/v1/thumbnails/${t1.mediaId}/thumbnail.png`);
    assert.equal((await fetch(`${baseUrl}/thumbnails/${t1.mediaId}/thumbnail.png`)).status, 200);
    const afterRbCatalog = (await (await fetch(`${baseUrl}/games`)).json()) as {
      games: Array<{ slug: string; thumbnailPath: string | null }>;
    };
    assert.equal(
      afterRbCatalog.games.find((i) => i.slug === "draft-privacy-alpha")?.thumbnailPath,
      `/api/v1/thumbnails/${t1.mediaId}/thumbnail.png`,
    );
  });
});

test("publish DB failure cleans up promoted media, replaced draft cleanup respects revision retention, and publicGame strips leaked admin paths", async () => {
  // Part A: Publish & Rollback DB failures clean up promoted public packages
  await withMediaPrivacyServer({ failPublishUpdate: true }, async ({ baseUrl, revisions }) => {
    const thumbRes = await fetch(`${baseUrl}/admin/games/${GAME_A_ID}/thumbnail`, {
      method: "POST",
      headers: { ...adminHeaders, "content-type": "image/png" },
      body: VALID_PNG,
    });
    assert.equal(thumbRes.status, 201);
    const tJson = (await thumbRes.json()) as { thumbnailPath: string };
    const t = parseMediaReference(tJson.thumbnailPath)!;

    const pubFail = await fetch(`${baseUrl}/admin/games/${GAME_A_ID}/publish`, { method: "POST", headers: adminHeaders });
    assert.equal(pubFail.status, 500);
    assert.equal((await fetch(`${baseUrl}/thumbnails/${t.mediaId}/thumbnail.png`)).status, 404);

    // Rollback DB failure also cleans up promoted media
    const revFailId = randomUUID();
    revisions.set(revFailId, {
      id: revFailId,
      gameId: GAME_A_ID,
      revisionNumber: 99,
      metadataSnapshot: { title: { en: "Fail" }, thumbnailPath: tJson.thumbnailPath, previewVideoPath: null },
      entryPath: `/packages/${ASSET_A_ID}/index.html`,
      contentHash: "a".repeat(64),
      assetId: ASSET_A_ID,
      createdBy: ADMIN_ID,
      createdAt: "2026-01-01T00:00:00.000Z",
    });
    const rbFail = await fetch(`${baseUrl}/admin/games/${GAME_A_ID}/rollback`, {
      method: "POST",
      headers: { ...adminHeaders, "content-type": "application/json" },
      body: JSON.stringify({ revisionId: revFailId }),
    });
    assert.equal(rbFail.status, 500);
    assert.equal((await fetch(`${baseUrl}/thumbnails/${t.mediaId}/thumbnail.png`)).status, 404);
  });

  // Part B: Superseded draft cleanup deletes unreferenced draft media but keeps revision-referenced media; publicGame strips leaked /api/v1/admin/ URLs
  await withMediaPrivacyServer(async ({ baseUrl, games, revisions }) => {
    const t1Res = await fetch(`${baseUrl}/admin/games/${GAME_A_ID}/thumbnail`, {
      method: "POST",
      headers: { ...adminHeaders, "content-type": "image/png" },
      body: VALID_PNG,
    });
    const t1Json = (await t1Res.json()) as { thumbnailPath: string };
    const t1 = parseMediaReference(t1Json.thumbnailPath)!;

    const t2Res = await fetch(`${baseUrl}/admin/games/${GAME_A_ID}/thumbnail`, {
      method: "POST",
      headers: { ...adminHeaders, "content-type": "image/png" },
      body: VALID_PNG_2,
    });
    assert.equal(t2Res.status, 201);
    const t2Json = (await t2Res.json()) as { thumbnailPath: string };
    const t2 = parseMediaReference(t2Json.thumbnailPath)!;

    // Unreferenced draft T1 should be deleted from staging
    assert.equal(
      (await fetch(`${baseUrl}/admin/games/${GAME_A_ID}/media/${t1.mediaId}/thumbnail.png`, { headers: { cookie: adminHeaders.cookie } })).status,
      404,
    );

    // Publish T2 so it enters game_revisions, then unpublish and replace with T3
    await fetch(`${baseUrl}/admin/games/${GAME_A_ID}/publish`, { method: "POST", headers: adminHeaders });
    await fetch(`${baseUrl}/admin/games/${GAME_A_ID}/unpublish`, { method: "POST", headers: adminHeaders });
    await fetch(`${baseUrl}/admin/games/${GAME_A_ID}/thumbnail`, {
      method: "POST",
      headers: { ...adminHeaders, "content-type": "image/png" },
      body: VALID_PNG,
    });

    // T2 is referenced by published revision history so staging object stays intact
    assert.equal(
      (await fetch(`${baseUrl}/admin/games/${GAME_A_ID}/media/${t2.mediaId}/thumbnail.png`, { headers: { cookie: adminHeaders.cookie } })).status,
      200,
    );

    // Defense-in-depth: if a published DB row somehow carried /api/v1/admin/, public catalog strips it to null
    const leakedId = randomUUID();
    games.get(GAME_A_ID)!.status = "published";
    games.get(GAME_A_ID)!.thumbnailPath = `/api/v1/admin/games/${GAME_A_ID}/media/${leakedId}/thumbnail.png`;
    games.get(GAME_A_ID)!.previewVideoPath = `/api/v1/admin/games/${GAME_A_ID}/media/${leakedId}/preview.webm`;
    const listRes = await fetch(`${baseUrl}/games`);
    const listJson = (await listRes.json()) as { games: Array<{ slug: string; thumbnailPath: string | null; previewVideoPath: string | null }> };
    const leakedGame = listJson.games.find((i) => i.slug === "draft-privacy-alpha");
    assert.equal(leakedGame?.thumbnailPath, null);
    assert.equal(leakedGame?.previewVideoPath, null);

    // Revision rollback with explicit null media paths succeeds and clears leaked path
    const revZeroId = randomUUID();
    revisions.set(revZeroId, {
      id: revZeroId,
      gameId: GAME_A_ID,
      revisionNumber: 0,
      metadataSnapshot: { title: { en: "Legacy" }, thumbnailPath: null, previewVideoPath: null },
      entryPath: `/packages/${ASSET_A_ID}/index.html`,
      contentHash: "a".repeat(64),
      assetId: ASSET_A_ID,
      createdBy: ADMIN_ID,
      createdAt: "2025-01-01T00:00:00.000Z",
    });
    const rbNull = await fetch(`${baseUrl}/admin/games/${GAME_A_ID}/rollback`, {
      method: "POST",
      headers: { ...adminHeaders, "content-type": "application/json" },
      body: JSON.stringify({ revisionId: revZeroId }),
    });
    assert.equal(rbNull.status, 200);
    assert.equal(games.get(GAME_A_ID)?.thumbnailPath, null);
  });
});

test("preview video enforces 15 MiB limit (accepts exact 15 MiB, rejects 15 MiB + 1 byte and spoofed magic bytes)", async () => {
  await withMediaPrivacyServer(async ({ baseUrl }) => {
    const exact15MiB = Buffer.alloc(MAX_PREVIEW_VIDEO_BYTES, 0);
    VALID_MP4_PREFIX.copy(exact15MiB, 0);

    const exactRes = await fetch(`${baseUrl}/admin/games/${GAME_A_ID}/preview-video`, {
      method: "POST",
      headers: { ...adminHeaders, "content-type": "video/mp4" },
      body: exact15MiB,
    });
    assert.equal(exactRes.status, 201);

    const over15MiB = Buffer.alloc(MAX_PREVIEW_VIDEO_BYTES + 1, 0);
    VALID_MP4_PREFIX.copy(over15MiB, 0);

    const overRes = await fetch(`${baseUrl}/admin/games/${GAME_A_ID}/preview-video`, {
      method: "POST",
      headers: { ...adminHeaders, "content-type": "video/mp4" },
      body: over15MiB,
    });
    assert.equal(overRes.status, 413);

    const spoofedRes = await fetch(`${baseUrl}/admin/games/${GAME_A_ID}/preview-video`, {
      method: "POST",
      headers: { ...adminHeaders, "content-type": "video/mp4" },
      body: Buffer.from("not-an-mp4-stream"),
    });
    assert.equal(spoofedRes.status, 400);
  });
});

test("GET /admin/media hides deleted superseded draft videos while keeping audit history intact", async () => {
  await withMediaPrivacyServer(async ({ baseUrl, auditEvents }) => {
    const v1Res = await fetch(`${baseUrl}/admin/games/${GAME_A_ID}/preview-video`, {
      method: "POST",
      headers: { ...adminHeaders, "content-type": "video/webm" },
      body: VALID_WEBM,
    });
    assert.equal(v1Res.status, 201);
    const v1Json = (await v1Res.json()) as { previewVideoPath: string };
    const v1 = parseMediaReference(v1Json.previewVideoPath)!;

    const v2Res = await fetch(`${baseUrl}/admin/games/${GAME_A_ID}/preview-video`, {
      method: "POST",
      headers: { ...adminHeaders, "content-type": "video/webm" },
      body: VALID_WEBM,
    });
    assert.equal(v2Res.status, 201);
    const v2Json = (await v2Res.json()) as { previewVideoPath: string };
    const v2 = parseMediaReference(v2Json.previewVideoPath)!;

    // Historical audit records remain completely intact
    const videoAudits = auditEvents.filter((e) => e.action === "game.preview_video_uploaded");
    assert.equal(videoAudits.length, 2);

    // Media Library excludes deleted V1 and serves only active V2
    const mediaRes = await fetch(`${baseUrl}/admin/media?type=video`, {
      headers: { cookie: adminHeaders.cookie },
    });
    assert.equal(mediaRes.status, 200);
    const mediaJson = (await mediaRes.json()) as { items: Array<{ assetId: string; path: string }> };
    assert.equal(mediaJson.items.some((item) => item.assetId === v1.mediaId), false);
    assert.equal(mediaJson.items.some((item) => item.assetId === v2.mediaId && item.path === v2Json.previewVideoPath), true);
  });
});
