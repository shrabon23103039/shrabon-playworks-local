import type { Request, Response } from "express";
import type { Pool, PoolClient } from "pg";
import type { GameAssetStorage } from "./game-storage.js";

export const MAX_THUMBNAIL_BYTES = 5 * 1024 * 1024;
export const MAX_PREVIEW_VIDEO_BYTES = 15 * 1024 * 1024;

export const THUMBNAIL_FILENAME_REGEX = /^thumbnail\.(png|jpg|jpeg|webp|avif|gif)$/;
export const PREVIEW_VIDEO_FILENAME_REGEX = /^preview\.(mp4|webm)$/;

const DRAFT_MEDIA_REGEX =
  /^\/api\/v1\/admin\/games\/([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\/media\/([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\/((?:thumbnail\.(?:png|jpg|jpeg|webp|avif|gif))|(?:preview\.(?:mp4|webm)))$/i;
const PUBLIC_THUMBNAIL_REGEX =
  /^\/api\/v1\/thumbnails\/([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\/(thumbnail\.(?:png|jpg|jpeg|webp|avif|gif))$/i;
const PUBLIC_VIDEO_REGEX =
  /^\/api\/v1\/preview-videos\/([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\/(preview\.(?:mp4|webm))$/i;

export type MediaKind = "thumbnail" | "preview-video";

export type ParsedMediaReference = {
  visibility: "draft" | "public";
  kind: MediaKind;
  gameId?: string;
  mediaId: string;
  filename: string;
};

type Queryable = Pick<Pool, "query"> | Pick<PoolClient, "query">;

export function buildDraftMediaUrl(gameId: string, mediaId: string, filename: string): string {
  return `/api/v1/admin/games/${gameId}/media/${mediaId}/${filename}`;
}

export function buildPublicMediaUrl(kind: MediaKind, mediaId: string, filename: string): string {
  return kind === "thumbnail"
    ? `/api/v1/thumbnails/${mediaId}/${filename}`
    : `/api/v1/preview-videos/${mediaId}/${filename}`;
}

export function parseMediaReference(url: string | null | undefined): ParsedMediaReference | null {
  if (!url) return null;
  const draftMatch = DRAFT_MEDIA_REGEX.exec(url);
  if (draftMatch) {
    const filename = draftMatch[3]!.toLowerCase();
    return {
      visibility: "draft",
      kind: filename.startsWith("thumbnail.") ? "thumbnail" : "preview-video",
      gameId: draftMatch[1]!.toLowerCase(),
      mediaId: draftMatch[2]!.toLowerCase(),
      filename,
    };
  }
  const publicThumbMatch = PUBLIC_THUMBNAIL_REGEX.exec(url);
  if (publicThumbMatch) {
    return {
      visibility: "public",
      kind: "thumbnail",
      mediaId: publicThumbMatch[1]!.toLowerCase(),
      filename: publicThumbMatch[2]!.toLowerCase(),
    };
  }
  const publicVideoMatch = PUBLIC_VIDEO_REGEX.exec(url);
  if (publicVideoMatch) {
    return {
      visibility: "public",
      kind: "preview-video",
      mediaId: publicVideoMatch[1]!.toLowerCase(),
      filename: publicVideoMatch[2]!.toLowerCase(),
    };
  }
  return null;
}

const STATIC_THUMBNAIL_PATH_REGEX = /^\/(?:media|games)\/[a-z0-9/_-]+\.(?:png|jpg|jpeg|webp|avif|gif)$/i;
const STATIC_VIDEO_PATH_REGEX = /^\/(?:media|games)\/[a-z0-9/_-]+\.(?:mp4|webm)$/i;

export function isSafeMediaPath(kind: MediaKind, url: string | null | undefined): boolean {
  if (url === null || url === undefined) return true;
  if (!url.startsWith("/") || url.startsWith("//") || url.includes("..")) return false;
  if (parseMediaReference(url) !== null) return true;
  return kind === "thumbnail"
    ? STATIC_THUMBNAIL_PATH_REGEX.test(url)
    : STATIC_VIDEO_PATH_REGEX.test(url);
}

export function filterPublicMediaPath(url: string | null | undefined): string | null {
  if (!url || url.startsWith("/api/v1/admin/") || !url.startsWith("/") || url.startsWith("//")) {
    return null;
  }
  return url;
}

export async function isMediaReferencedByRevisions(
  db: Queryable,
  gameId: string,
  mediaId: string,
): Promise<boolean> {
  const pattern = `%/${mediaId}/%`;
  const res = await db.query(
    `SELECT 1
     FROM game_revisions
     WHERE game_id = $1
       AND (
         metadata_snapshot ->> 'thumbnailPath' LIKE $2
         OR metadata_snapshot ->> 'previewVideoPath' LIKE $2
       )
     LIMIT 1`,
    [gameId, pattern],
  );
  return Boolean(res.rowCount && res.rowCount > 0);
}

export async function isMediaReferencedByOtherPublishedGame(
  db: Queryable,
  gameId: string,
  mediaId: string,
): Promise<boolean> {
  const pattern = `%/${mediaId}/%`;
  const res = await db.query(
    `SELECT 1
     FROM games
     WHERE id <> $1
       AND status = 'published'
       AND (
         thumbnail_path LIKE $2
         OR preview_video_path LIKE $2
       )
     LIMIT 1`,
    [gameId, pattern],
  );
  return Boolean(res.rowCount && res.rowCount > 0);
}

export async function cleanupSupersededMedia(
  db: Queryable,
  storage: GameAssetStorage,
  gameId: string,
  oldUrl: string | null | undefined,
): Promise<void> {
  const parsed = parseMediaReference(oldUrl);
  if (!parsed) return;
  const inRevisions = await isMediaReferencedByRevisions(db, gameId, parsed.mediaId);
  if (inRevisions) return;
  const inOtherPublished = await isMediaReferencedByOtherPublishedGame(db, gameId, parsed.mediaId);
  if (inOtherPublished) return;
  await storage.discardStagedPackage(parsed.mediaId).catch(() => {});
  if (parsed.visibility === "public") {
    await storage.unpublishPackage(parsed.mediaId).catch(() => {});
  }
}

export async function promoteMediaForPublish(
  storage: GameAssetStorage,
  thumbnailPath: string | null | undefined,
  previewVideoPath: string | null | undefined,
): Promise<{
  nextThumbnailPath: string | null;
  nextPreviewVideoPath: string | null;
  newlyPublishedMediaIds: string[];
}> {
  const newlyPublishedMediaIds: string[] = [];

  const promoteOne = async (rawPath: string | null | undefined): Promise<string | null> => {
    if (!rawPath) return null;
    const parsed = parseMediaReference(rawPath);
    if (!parsed) return rawPath;
    if (await storage.publishPackage(parsed.mediaId)) {
      newlyPublishedMediaIds.push(parsed.mediaId);
    }
    return buildPublicMediaUrl(parsed.kind, parsed.mediaId, parsed.filename);
  };

  const nextThumbnailPath = await promoteOne(thumbnailPath);
  const nextPreviewVideoPath = await promoteOne(previewVideoPath);
  return { nextThumbnailPath, nextPreviewVideoPath, newlyPublishedMediaIds };
}

export async function demoteMediaForNonPublished(
  db: Queryable,
  storage: GameAssetStorage,
  gameId: string,
  thumbnailPath: string | null | undefined,
  previewVideoPath: string | null | undefined,
): Promise<{
  nextThumbnailPath: string | null;
  nextPreviewVideoPath: string | null;
}> {
  const prepared = await prepareDemoteMediaToDraft(
    storage,
    gameId,
    thumbnailPath,
    previewVideoPath,
  );
  await finalizeUnpublishMedia(db, storage, gameId, prepared.demotableMediaIds);
  return {
    nextThumbnailPath: prepared.nextThumbnailPath,
    nextPreviewVideoPath: prepared.nextPreviewVideoPath,
  };
}

/** Ensures staging backups exist and computes private draft URLs before committing non-published status in DB. */
export async function prepareDemoteMediaToDraft(
  storage: GameAssetStorage,
  gameId: string,
  thumbnailPath: string | null | undefined,
  previewVideoPath: string | null | undefined,
): Promise<{
  nextThumbnailPath: string | null;
  nextPreviewVideoPath: string | null;
  demotableMediaIds: string[];
}> {
  const demotableMediaIds: string[] = [];

  const prepareOne = async (rawPath: string | null | undefined): Promise<string | null> => {
    if (!rawPath) return null;
    const parsed = parseMediaReference(rawPath);
    if (!parsed) return rawPath;
    if (parsed.visibility === "draft") {
      return buildDraftMediaUrl(gameId, parsed.mediaId, parsed.filename);
    }
    const stagedAvailable = storage.ensureStagedFromPublished
      ? await storage.ensureStagedFromPublished(parsed.mediaId, parsed.filename)
      : Boolean(await storage.getStagedObject(parsed.mediaId, parsed.filename));
    if (!stagedAvailable) {
      // Preserve path if storage unexpectedly has neither staged nor published backup.
      return rawPath;
    }
    demotableMediaIds.push(parsed.mediaId);
    return buildDraftMediaUrl(gameId, parsed.mediaId, parsed.filename);
  };

  const nextThumbnailPath = await prepareOne(thumbnailPath);
  const nextPreviewVideoPath = await prepareOne(previewVideoPath);
  return { nextThumbnailPath, nextPreviewVideoPath, demotableMediaIds };
}

/** Removes public copies of demoted media after DB state commits as non-published. */
export async function finalizeUnpublishMedia(
  db: Queryable,
  storage: GameAssetStorage,
  gameId: string,
  mediaIds: string[],
): Promise<void> {
  for (const mediaId of mediaIds) {
    const sharedElsewhere = await isMediaReferencedByOtherPublishedGame(db, gameId, mediaId);
    if (!sharedElsewhere) {
      await storage.unpublishPackage(mediaId);
    }
  }
}

/**
 * Transitions a game to a non-published status (`draft`, `unpublished`, or `archived`) inside
 * a row-locked DB transaction and cleans up published storage only after DB commit succeeds.
 */
export async function transitionGameToNonPublished(options: {
  pool: Pool;
  storage: GameAssetStorage;
  gameId: string;
  targetStatus: "draft" | "unpublished" | "archived";
  requireCurrentlyPublished?: boolean;
  auditAction: string;
  adminUserId: string;
  auditMetadata?: (slug: string, status: string) => Record<string, string | number | boolean>;
}): Promise<{ outcome: "ok"; slug: string; status: string } | { outcome: "not_found" } | { outcome: "not_published" }> {
  const {
    pool,
    storage,
    gameId,
    targetStatus,
    requireCurrentlyPublished = false,
    auditAction,
    adminUserId,
    auditMetadata,
  } = options;
  const client = await pool.connect();
  let publishedAssetIds: string[] = [];
  let demotableMediaIds: string[] = [];
  let gameSlug = "";
  let resultingStatus: string = targetStatus;
  let committed = false;

  try {
    await client.query("BEGIN");
    const gameRes = await client.query<{
      id: string;
      slug: string;
      status: string;
      thumbnail_path: string | null;
      preview_video_path: string | null;
    }>(
      `SELECT id, slug, status, thumbnail_path, preview_video_path
       FROM games
       WHERE id = $1
       FOR UPDATE`,
      [gameId],
    );
    const game = gameRes.rows[0];
    if (!game) {
      await client.query("ROLLBACK");
      return { outcome: "not_found" };
    }
    if (requireCurrentlyPublished && game.status !== "published") {
      await client.query("ROLLBACK");
      return { outcome: "not_published" };
    }
    gameSlug = game.slug;

    let nextThumbnailPath = game.thumbnail_path;
    let nextPreviewVideoPath = game.preview_video_path;

    if (targetStatus === "unpublished" || targetStatus === "archived") {
      const assets = await client.query<{ id: string }>(
        "SELECT id FROM game_assets WHERE game_id = $1 AND status = 'published' FOR UPDATE",
        [game.id],
      );
      publishedAssetIds = assets.rows.map((row) => row.id);
      if (publishedAssetIds.length > 0) {
        await client.query(
          "UPDATE game_assets SET status = 'staged' WHERE game_id = $1 AND status = 'published'",
          [game.id],
        );
      }
      const prepared = await prepareDemoteMediaToDraft(
        storage,
        game.id,
        game.thumbnail_path,
        game.preview_video_path,
      );
      nextThumbnailPath = prepared.nextThumbnailPath;
      nextPreviewVideoPath = prepared.nextPreviewVideoPath;
      demotableMediaIds = prepared.demotableMediaIds;
    }

    const updateRes = await client.query<{ status: string }>(
      `UPDATE games
       SET status = $2,
           thumbnail_path = $3,
           preview_video_path = $4
       WHERE id = $1
       RETURNING status`,
      [game.id, targetStatus, nextThumbnailPath, nextPreviewVideoPath],
    );
    resultingStatus = updateRes.rows[0]?.status ?? targetStatus;

    const meta = auditMetadata
      ? auditMetadata(game.slug, resultingStatus)
      : { slug: game.slug, status: resultingStatus };
    await client.query(
      `INSERT INTO admin_audit_events (admin_user_id, action, target_type, target_id, metadata)
       VALUES ($1, $2, 'game', $3, $4::jsonb)`,
      [adminUserId, auditAction, game.id, JSON.stringify(meta)],
    );

    await client.query("COMMIT");
    committed = true;
  } catch (error) {
    if (!committed) {
      await client.query("ROLLBACK").catch(() => {});
    }
    throw error;
  } finally {
    client.release();
  }

  for (const assetId of publishedAssetIds) {
    try {
      await storage.unpublishPackage(assetId);
    } catch {
      console.error(JSON.stringify({
        event: "game_asset_unpublish_cleanup_failure",
        gameId,
        assetId,
      }));
    }
  }
  try {
    await finalizeUnpublishMedia(pool, storage, gameId, demotableMediaIds);
  } catch {
    console.error(JSON.stringify({
      event: "game_media_unpublish_cleanup_failure",
      gameId,
      mediaIds: demotableMediaIds,
    }));
  }

  return { outcome: "ok", slug: gameSlug, status: resultingStatus };
}

export function parseByteRange(
  rangeHeader: string,
  totalSize: number,
): { ok: true; start: number; end: number } | { ok: false } {
  const trimmed = rangeHeader.trim();
  if (!/^bytes=\d*-\d*$/i.test(trimmed) || totalSize <= 0) return { ok: false };
  const [rawStart, rawEnd] = trimmed.slice("bytes=".length).split("-");
  if (!rawStart && !rawEnd) return { ok: false };
  if (!rawStart) {
    const suffixLength = Number(rawEnd);
    if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) return { ok: false };
    return { ok: true, start: Math.max(0, totalSize - suffixLength), end: totalSize - 1 };
  }
  const start = Number(rawStart);
  const parsedEnd = rawEnd ? Number(rawEnd) : totalSize - 1;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(parsedEnd) || start < 0 || start >= totalSize) {
    return { ok: false };
  }
  const end = Math.min(parsedEnd, totalSize - 1);
  if (start > end) return { ok: false };
  return { ok: true, start, end };
}

export async function serveStorageMedia(options: {
  request: Request;
  response: Response;
  storage: GameAssetStorage;
  scope: "staged" | "published";
  id: string;
  filename: string;
  cacheControl: string;
  pragmaNoCache?: boolean;
  crossOriginResourcePolicy?: string;
}): Promise<void> {
  const {
    request,
    response,
    storage,
    scope,
    id,
    filename,
    cacheControl,
    pragmaNoCache = false,
    crossOriginResourcePolicy,
  } = options;

  const statFn = scope === "staged" ? storage.statStagedObject?.bind(storage) : storage.statPublishedObject?.bind(storage);
  const streamFn = scope === "staged"
    ? storage.openStagedObjectStream?.bind(storage)
    : storage.openPublishedObjectStream?.bind(storage);

  let contentType: string;
  let totalSize: number;
  let knownInfo: { contentType: string; size: number } | undefined;
  let fallbackBody: Buffer | undefined;

  if (statFn && streamFn) {
    const info = await statFn(id, filename);
    if (!info) {
      response.status(404).end();
      return;
    }
    contentType = info.contentType;
    totalSize = info.size;
    knownInfo = info;
  } else {
    const stored = scope === "staged"
      ? await storage.getStagedObject(id, filename)
      : await storage.getPublishedObject(id, filename);
    if (!stored) {
      response.status(404).end();
      return;
    }
    contentType = stored.contentType;
    totalSize = stored.body.length;
    fallbackBody = stored.body;
  }

  response.setHeader("content-type", contentType);
  response.setHeader("cache-control", cacheControl);
  if (pragmaNoCache) response.setHeader("pragma", "no-cache");
  response.setHeader("x-content-type-options", "nosniff");
  if (crossOriginResourcePolicy) response.setHeader("cross-origin-resource-policy", crossOriginResourcePolicy);
  response.setHeader("accept-ranges", "bytes");

  const rangeHeader = request.headers.range;
  if (typeof rangeHeader === "string" && rangeHeader.trim() !== "") {
    const parsed = parseByteRange(rangeHeader, totalSize);
    if (!parsed.ok) {
      response.status(416);
      response.setHeader("content-range", `bytes */${totalSize}`);
      response.end();
      return;
    }
    const { start, end } = parsed;
    response.status(206);
    response.setHeader("content-range", `bytes ${start}-${end}/${totalSize}`);
    response.setHeader("content-length", String(end - start + 1));
    if (request.method === "HEAD") {
      response.end();
      return;
    }
    if (streamFn) {
      const opened = await streamFn(id, filename, { start, end }, knownInfo);
      if (!opened || !opened.stream) {
        response.status(404).end();
        return;
      }
      const stream = opened.stream;
      response.on("close", () => {
        if (!response.writableEnded) stream.destroy();
      });
      stream.on("error", () => {
        if (!response.headersSent) response.status(500).end();
        else response.destroy();
      });
      stream.pipe(response);
      return;
    }
    response.send(fallbackBody!.subarray(start, end + 1));
    return;
  }

  response.setHeader("content-length", String(totalSize));
  if (request.method === "HEAD") {
    response.status(200).end();
    return;
  }
  if (streamFn) {
    const opened = await streamFn(id, filename, undefined, knownInfo);
    if (!opened || !opened.stream) {
      response.status(404).end();
      return;
    }
    const stream = opened.stream;
    response.on("close", () => {
      if (!response.writableEnded) stream.destroy();
    });
    stream.on("error", () => {
      if (!response.headersSent) response.status(500).end();
      else response.destroy();
    });
    stream.pipe(response);
    return;
  }
  response.send(fallbackBody);
}
