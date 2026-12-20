import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Router, raw, json } from "express";
import type { Request, Response } from "express";
import type { Pool } from "pg";
import { z } from "zod";
import {
  discardStagedGamePackage,
  GamePackageError,
  inspectGameZipArchive,
  MAX_EXPANDED_BYTES,
  MAX_FILE_BYTES,
  MAX_FILES,
  MAX_GAME_ARCHIVE_BYTES,
  MAX_SINGLE_HTML_BYTES,
  SAFE_EXTENSIONS,
  stageGameFiles,
  stageGamePackageFromZip,
} from "./game-assets.js";
import type { GameAssetStorage } from "./game-storage.js";
import {
  buildDraftMediaUrl,
  buildPublicMediaUrl,
  cleanupSupersededMedia,
  MAX_PREVIEW_VIDEO_BYTES,
  MAX_THUMBNAIL_BYTES,
  parseMediaReference,
  PREVIEW_VIDEO_FILENAME_REGEX,
  serveStorageMedia,
  THUMBNAIL_FILENAME_REGEX,
} from "./media-lifecycle.js";

type AdminIdentity = {
  id: string;
  email: string;
  displayName: string;
};

type SendErrorFn = (response: Response, status: number, code: string, message: string) => void;
type AuditFn = (
  admin: AdminIdentity,
  action: string,
  targetType: string,
  targetId: string | null,
  metadata: Record<string, string | number | boolean>,
) => Promise<unknown>;

export type AdminStudioDependencies = {
  adminRouter: Router;
  pool: Pool;
  gameAssetStorage: GameAssetStorage;
  gameUploadLimit: ReturnType<typeof import("express-rate-limit").default>;
  config: {
    NODE_ENV: string;
    GAME_STORAGE_DRIVER: string;
    GAME_PREVIEW_TOKEN_SECRET?: string | undefined;
    SESSION_TTL_HOURS: number;
    WEB_ORIGIN: string;
  };
  sendError: SendErrorFn;
  audit: AuditFn;
};

const LocalizedInput = z.object({
  en: z.string().trim().min(1).max(4000),
  bn: z.string().trim().max(4000).optional(),
});

const FilesUploadSchema = z.object({
  files: z
    .array(
      z.object({
        path: z.string().min(1).max(240),
        dataBase64: z.string().min(0),
      }),
    )
    .min(1)
    .max(MAX_FILES),
});

const BulkPackageItemSchema = z.object({
  rootPath: z.string().max(240),
  slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(80),
  title: LocalizedInput,
  shortDescription: LocalizedInput,
  description: LocalizedInput,
  instructions: z
    .object({
      en: z.string().trim().max(4000).optional(),
      bn: z.string().trim().max(4000).optional(),
    })
    .optional(),
  categorySlug: z.string().min(1).max(64),
  tags: z.array(z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)).max(16).default([]),
  thumbnailPath: z.string().max(240).nullable().optional(),
  onDuplicate: z.enum(["skip", "update", "error"]).default("skip"),
});

function parseDaysParam(rawDays: unknown): number {
  const n = Number(rawDays);
  if (!Number.isFinite(n) || n < 1) return 30;
  return Math.min(Math.floor(n), 365);
}

function classifyMediaKind(filePath: string): "thumbnail" | "gif" | "video" | "screenshot" | "asset" {
  const lower = filePath.toLowerCase();
  if (/\.(mp4|webm)$/.test(lower)) return "video";
  if (/\.gif$/.test(lower)) return "gif";
  if (/\.(png|jpe?g|webp|avif)$/.test(lower)) {
    if (/(screenshot|screen|snap)/i.test(lower)) return "screenshot";
    if (/(thumb|cover|icon|poster|banner)/i.test(lower)) return "thumbnail";
    return "screenshot";
  }
  return "asset";
}

export function registerAdminStudioRoutes(deps: AdminStudioDependencies): void {
  const { adminRouter, pool, gameAssetStorage, gameUploadLimit, config, sendError, audit } = deps;

  adminRouter.get("/config", async (_request: Request, response: Response) => {
    response.json({
      limits: {
        maxArchiveBytes: MAX_GAME_ARCHIVE_BYTES,
        maxSingleHtmlBytes: MAX_SINGLE_HTML_BYTES,
        maxExpandedBytes: MAX_EXPANDED_BYTES,
        maxFiles: MAX_FILES,
        maxFileBytes: MAX_FILE_BYTES,
        maxThumbnailBytes: MAX_THUMBNAIL_BYTES,
        maxPreviewVideoBytes: MAX_PREVIEW_VIDEO_BYTES,
      },
      allowedExtensions: Array.from(SAFE_EXTENSIONS).sort(),
      storageDriver: config.GAME_STORAGE_DRIVER,
      previewConfigured: Boolean(config.GAME_PREVIEW_TOKEN_SECRET),
      sessionTtlHours: config.SESSION_TTL_HOURS,
    });
  });

  adminRouter.get("/settings", async (_request: Request, response: Response) => {
    response.json({
      environment: config.NODE_ENV,
      storageDriver: config.GAME_STORAGE_DRIVER,
      previewConfigured: Boolean(config.GAME_PREVIEW_TOKEN_SECRET),
      sessionTtlHours: config.SESSION_TTL_HOURS,
      webOrigin: config.WEB_ORIGIN,
      limits: {
        maxArchiveBytes: MAX_GAME_ARCHIVE_BYTES,
        maxSingleHtmlBytes: MAX_SINGLE_HTML_BYTES,
        maxExpandedBytes: MAX_EXPANDED_BYTES,
        maxFiles: MAX_FILES,
        maxFileBytes: MAX_FILE_BYTES,
        maxThumbnailBytes: MAX_THUMBNAIL_BYTES,
        maxPreviewVideoBytes: MAX_PREVIEW_VIDEO_BYTES,
      },
      allowedExtensions: Array.from(SAFE_EXTENSIONS).sort(),
    });
  });

  adminRouter.get("/overview", async (_request: Request, response: Response) => {
    const [countsRes, storageRes, recentUploadsRes, recentGamesRes, auditRes, categoriesRes] =
      await Promise.all([
        pool.query<{
          total: number;
          published: number;
          draft: number;
          unpublished: number;
          archived: number;
        }>(
          `SELECT
             COUNT(*)::int AS total,
             COUNT(*) FILTER (WHERE status = 'published')::int AS published,
             COUNT(*) FILTER (WHERE status = 'draft')::int AS draft,
             COUNT(*) FILTER (WHERE status = 'unpublished')::int AS unpublished,
             COUNT(*) FILTER (WHERE status = 'archived')::int AS archived
           FROM games`,
        ),
        pool.query<{
          assetCount: number;
          totalCompressedBytes: string;
          totalExpandedBytes: string;
        }>(
          `SELECT
             COUNT(*)::int AS "assetCount",
             COALESCE(SUM(compressed_size), 0)::bigint::text AS "totalCompressedBytes",
             COALESCE(SUM(expanded_size), 0)::bigint::text AS "totalExpandedBytes"
           FROM game_assets`,
        ),
        pool.query(
          `SELECT a.id, a.game_id AS "gameId", g.slug AS "gameSlug", g.title AS "gameTitle",
                  a.package_type AS "packageType", a.compressed_size AS "compressedSize",
                  a.expanded_size AS "expandedSize", a.file_count AS "fileCount",
                  a.status, a.created_at AS "createdAt"
           FROM game_assets a
           JOIN games g ON g.id = a.game_id
           ORDER BY a.created_at DESC
           LIMIT 8`,
        ),
        pool.query(
          `SELECT g.id, g.slug, g.title, g.status, g.package_type AS "packageType",
                  g.updated_at AS "updatedAt", g.published_at AS "publishedAt",
                  c.slug AS "categorySlug", c.name AS "categoryName"
           FROM games g
           JOIN categories c ON c.id = g.category_id
           ORDER BY g.updated_at DESC
           LIMIT 8`,
        ),
        pool.query(
          `SELECT e.id, e.action, e.target_type AS "targetType", e.target_id AS "targetId",
                  e.metadata, e.created_at AS "createdAt",
                  u.display_name AS "adminDisplayName"
           FROM admin_audit_events e
           LEFT JOIN admin_users u ON u.id = e.admin_user_id
           ORDER BY e.created_at DESC
           LIMIT 8`,
        ),
        pool.query(
          `SELECT c.slug, c.name, COUNT(g.id)::int AS count
           FROM categories c
           LEFT JOIN games g ON g.category_id = c.id
           GROUP BY c.id
           ORDER BY count DESC, c.slug`,
        ),
      ]);

    const counts = countsRes.rows[0] ?? {
      total: 0,
      published: 0,
      draft: 0,
      unpublished: 0,
      archived: 0,
    };
    const storage = storageRes.rows[0] ?? {
      assetCount: 0,
      totalCompressedBytes: "0",
      totalExpandedBytes: "0",
    };

    response.json({
      counts,
      storage: {
        assetCount: storage.assetCount,
        totalCompressedBytes: Number(storage.totalCompressedBytes),
        totalExpandedBytes: Number(storage.totalExpandedBytes),
      },
      recentUploads: recentUploadsRes.rows,
      recentlyModifiedGames: recentGamesRes.rows,
      latestAuditEvents: auditRes.rows,
      categoryDistribution: categoriesRes.rows,
    });
  });

  adminRouter.get("/analytics", async (request: Request, response: Response) => {
    const days = parseDaysParam(request.query.days);

    const [activityRes, topGamesRes, categoryRes, uploadsRes, publishesRes] = await Promise.all([
      pool.query<{
        date: string;
        eventType: string;
        count: string;
      }>(
        `SELECT event_date::text AS date, event_type AS "eventType",
                SUM(event_count)::bigint::text AS count
         FROM daily_analytics_aggregates
         WHERE event_date >= (CURRENT_DATE - ($1::int - 1))
         GROUP BY event_date, event_type
         ORDER BY event_date ASC`,
        [days],
      ),
      pool.query<{
        slug: string;
        title: Record<string, string> | null;
        launches: string;
        views: string;
        favorites: string;
      }>(
        `SELECT d.game_slug AS slug,
                g.title,
                COALESCE(SUM(d.event_count) FILTER (WHERE d.event_type = 'game_launch'), 0)::bigint::text AS launches,
                COALESCE(SUM(d.event_count) FILTER (WHERE d.event_type = 'game_view'), 0)::bigint::text AS views,
                COALESCE(SUM(d.event_count) FILTER (WHERE d.event_type = 'favorite'), 0)::bigint::text AS favorites
         FROM daily_analytics_aggregates d
         LEFT JOIN games g ON g.slug = d.game_slug
         WHERE d.event_date >= (CURRENT_DATE - ($1::int - 1)) AND d.game_slug <> ''
         GROUP BY d.game_slug, g.title
         ORDER BY COALESCE(SUM(d.event_count) FILTER (WHERE d.event_type = 'game_launch'), 0) DESC,
                  COALESCE(SUM(d.event_count) FILTER (WHERE d.event_type = 'game_view'), 0) DESC
         LIMIT 10`,
        [days],
      ),
      pool.query<{
        slug: string;
        name: Record<string, string>;
        gameCount: number;
        publishedCount: number;
      }>(
        `SELECT c.slug, c.name,
                COUNT(g.id)::int AS "gameCount",
                COUNT(g.id) FILTER (WHERE g.status = 'published')::int AS "publishedCount"
         FROM categories c
         LEFT JOIN games g ON g.category_id = c.id
         GROUP BY c.id
         ORDER BY "gameCount" DESC, c.slug`,
      ),
      pool.query<{ date: string; count: number }>(
        `SELECT created_at::date::text AS date, COUNT(*)::int AS count
         FROM game_assets
         WHERE created_at >= (CURRENT_DATE - ($1::int - 1))
         GROUP BY created_at::date
         ORDER BY date ASC`,
        [days],
      ),
      pool.query<{ date: string; count: number }>(
        `SELECT created_at::date::text AS date, COUNT(*)::int AS count
         FROM game_revisions
         WHERE created_at >= (CURRENT_DATE - ($1::int - 1))
         GROUP BY created_at::date
         ORDER BY date ASC`,
        [days],
      ),
    ]);

    const byDate = new Map<string, { date: string; views: number; launches: number; favorites: number }>();
    for (const row of activityRes.rows) {
      const bucket = byDate.get(row.date) ?? { date: row.date, views: 0, launches: 0, favorites: 0 };
      const val = Number(row.count);
      if (row.eventType === "game_view") bucket.views = val;
      if (row.eventType === "game_launch") bucket.launches = val;
      if (row.eventType === "favorite") bucket.favorites = val;
      byDate.set(row.date, bucket);
    }

    const timeSeries = Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
    const totals = timeSeries.reduce(
      (acc, row) => ({
        views: acc.views + row.views,
        launches: acc.launches + row.launches,
        favorites: acc.favorites + row.favorites,
      }),
      { views: 0, launches: 0, favorites: 0 },
    );

    response.json({
      days,
      totals,
      timeSeries,
      mostPlayedGames: topGamesRes.rows.map((row) => ({
        slug: row.slug,
        title: row.title,
        launches: Number(row.launches),
        views: Number(row.views),
        favorites: Number(row.favorites),
      })),
      categoryDistribution: categoryRes.rows,
      uploadActivity: uploadsRes.rows,
      publishActivity: publishesRes.rows,
    });
  });

  adminRouter.post(
    "/uploads/inspect",
    gameUploadLimit,
    raw({
      type: ["application/zip", "application/x-zip-compressed", "application/octet-stream"],
      limit: MAX_GAME_ARCHIVE_BYTES,
    }),
    async (request: Request, response: Response) => {
      if (!Buffer.isBuffer(request.body)) {
        sendError(response, 400, "INVALID_GAME_PACKAGE", "Upload a valid ZIP archive to inspect.");
        return;
      }
      try {
        const inspection = await inspectGameZipArchive(request.body);
        response.json({
          ...inspection,
          mode: inspection.games.length > 1 ? "multiple" : "single",
          totalEntries: inspection.totalFiles,
          candidates: inspection.games.map((game) => ({
            ...game,
            hasThumbnail: game.thumbnailCandidates.length > 0,
          })),
        });
      } catch (error) {
        if (error instanceof GamePackageError) {
          sendError(response, 400, "INVALID_GAME_PACKAGE", error.message);
          return;
        }
        throw error;
      }
    },
  );

  adminRouter.post(
    "/games/:id/assets/zip-root",
    gameUploadLimit,
    raw({
      type: ["application/zip", "application/x-zip-compressed", "application/octet-stream"],
      limit: MAX_GAME_ARCHIVE_BYTES,
    }),
    async (request: Request, response: Response) => {
      const gameId = z.string().uuid().safeParse(request.params.id);
      if (!gameId.success) {
        sendError(response, 400, "INVALID_GAME_ID", "Choose a valid game.");
        return;
      }
      if (!config.GAME_PREVIEW_TOKEN_SECRET) {
        sendError(response, 503, "GAME_UPLOAD_UNAVAILABLE", "Game package upload is not configured.");
        return;
      }
      if (!Buffer.isBuffer(request.body)) {
        sendError(response, 400, "INVALID_GAME_PACKAGE", "Upload a ZIP package.");
        return;
      }
      const game = await pool.query(
        "SELECT 1 FROM games WHERE id = $1 AND status <> 'archived'",
        [gameId.data],
      );
      if (!game.rowCount) {
        sendError(response, 404, "NOT_FOUND", "The game is not available.");
        return;
      }

      const rootPath = typeof request.query.rootPath === "string" ? request.query.rootPath : "";
      const allowMissingManifest = request.query.allowMissingManifest !== "0";

      let staged;
      try {
        staged = await stageGamePackageFromZip(request.body, gameAssetStorage, {
          rootPath,
          allowMissingManifest,
        });
      } catch (error) {
        if (error instanceof GamePackageError) {
          sendError(response, 400, "INVALID_GAME_PACKAGE", error.message);
          return;
        }
        throw error;
      }

      const admin = response.locals.adminUser as AdminIdentity;
      try {
        await pool.query(
          `INSERT INTO game_assets
            (id, game_id, object_key, entry_path, content_hash, compressed_size,
             expanded_size, file_count, asset_manifest, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10)`,
          [
            staged.id,
            gameId.data,
            `packages/${staged.id}`,
            staged.entryPath,
            staged.contentHash,
            staged.compressedSize,
            staged.expandedSize,
            staged.manifest.files.length,
            JSON.stringify(staged.manifest),
            admin.id,
          ],
        );
      } catch (error) {
        await discardStagedGamePackage(gameAssetStorage, staged.id);
        throw error;
      }

      await audit(admin, "game.asset_staged", "game", gameId.data, {
        assetId: staged.id,
        rootPath: rootPath || "/",
        contentHash: staged.contentHash,
        expandedSize: staged.expandedSize,
        fileCount: staged.manifest.files.length,
      });

      response.status(201).json({
        assetId: staged.id,
        entryPath: staged.entryPath,
        fileCount: staged.manifest.files.length,
        expandedSize: staged.expandedSize,
      });
    },
  );

  adminRouter.post(
    "/games/:id/assets/files",
    gameUploadLimit,
    json({ limit: "30mb", strict: true }),
    async (request: Request, response: Response) => {
      const gameId = z.string().uuid().safeParse(request.params.id);
      if (!gameId.success) {
        sendError(response, 400, "INVALID_GAME_ID", "Choose a valid game.");
        return;
      }
      if (!config.GAME_PREVIEW_TOKEN_SECRET) {
        sendError(response, 503, "GAME_UPLOAD_UNAVAILABLE", "Game package upload is not configured.");
        return;
      }
      const parsed = FilesUploadSchema.safeParse(request.body);
      if (!parsed.success) {
        sendError(response, 400, "INVALID_GAME_PACKAGE", "Provide a valid list of game files.");
        return;
      }
      const game = await pool.query(
        "SELECT 1 FROM games WHERE id = $1 AND status <> 'archived'",
        [gameId.data],
      );
      if (!game.rowCount) {
        sendError(response, 404, "NOT_FOUND", "The game is not available.");
        return;
      }

      const decodedFiles = parsed.data.files.map((item) => ({
        path: item.path,
        data: Buffer.from(item.dataBase64, "base64"),
      }));

      let staged;
      try {
        staged = await stageGameFiles(decodedFiles, gameAssetStorage);
      } catch (error) {
        if (error instanceof GamePackageError) {
          sendError(response, 400, "INVALID_GAME_PACKAGE", error.message);
          return;
        }
        throw error;
      }

      const admin = response.locals.adminUser as AdminIdentity;
      try {
        await pool.query(
          `INSERT INTO game_assets
            (id, game_id, object_key, entry_path, content_hash, compressed_size,
             expanded_size, file_count, asset_manifest, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10)`,
          [
            staged.id,
            gameId.data,
            `packages/${staged.id}`,
            staged.entryPath,
            staged.contentHash,
            staged.compressedSize,
            staged.expandedSize,
            staged.manifest.files.length,
            JSON.stringify(staged.manifest),
            admin.id,
          ],
        );
      } catch (error) {
        await discardStagedGamePackage(gameAssetStorage, staged.id);
        throw error;
      }

      await audit(admin, "game.files_staged", "game", gameId.data, {
        assetId: staged.id,
        contentHash: staged.contentHash,
        expandedSize: staged.expandedSize,
        fileCount: staged.manifest.files.length,
      });

      response.status(201).json({
        assetId: staged.id,
        entryPath: staged.entryPath,
        fileCount: staged.manifest.files.length,
        expandedSize: staged.expandedSize,
      });
    },
  );

  adminRouter.post(
    "/import/packages",
    gameUploadLimit,
    raw({
      type: ["application/zip", "application/x-zip-compressed"],
      limit: MAX_GAME_ARCHIVE_BYTES,
    }),
    async (request: Request, response: Response) => {
      if (!config.GAME_PREVIEW_TOKEN_SECRET) {
        sendError(response, 503, "GAME_UPLOAD_UNAVAILABLE", "Game package upload is not configured.");
        return;
      }
      if (!Buffer.isBuffer(request.body)) {
        sendError(response, 400, "INVALID_GAME_PACKAGE", "Upload a ZIP archive.");
        return;
      }
      const rawManifestHeader = request.headers["x-import-manifest"];
      if (typeof rawManifestHeader !== "string" || !rawManifestHeader.trim()) {
        sendError(response, 400, "VALIDATION_FAILED", "Missing X-Import-Manifest header.");
        return;
      }
      let manifestJson: unknown;
      try {
        manifestJson = JSON.parse(decodeURIComponent(rawManifestHeader));
      } catch {
        sendError(response, 400, "VALIDATION_FAILED", "Invalid import manifest JSON.");
        return;
      }

      const parsedItems = z.array(BulkPackageItemSchema).min(1).max(25).safeParse(manifestJson);
      if (!parsedItems.success) {
        sendError(response, 400, "VALIDATION_FAILED", "Check the selected import games and try again.");
        return;
      }

      const categoryRows = await pool.query<{ id: string; slug: string }>("SELECT id, slug FROM categories");
      const categoryBySlug = new Map(categoryRows.rows.map((r) => [r.slug, r.id]));
      const existingRows = await pool.query<{ id: string; slug: string }>("SELECT id, slug FROM games");
      const existingBySlug = new Map(existingRows.rows.map((r) => [r.slug, r.id]));
      const admin = response.locals.adminUser as AdminIdentity;

      const report: Array<{
        slug: string;
        rootPath: string;
        status: "created" | "updated" | "skipped" | "failed";
        gameId?: string;
        assetId?: string;
        entryPath?: string;
        message?: string;
      }> = [];

      // Safe partial imports: process each selected game independently
      for (const item of parsedItems.data) {
        const categoryId = categoryBySlug.get(item.categorySlug);
        if (!categoryId) {
          report.push({
            slug: item.slug,
            rootPath: item.rootPath,
            status: "failed",
            message: `Unknown category "${item.categorySlug}".`,
          });
          continue;
        }

        const existingId = existingBySlug.get(item.slug);
        if (existingId && item.onDuplicate === "skip") {
          report.push({
            slug: item.slug,
            rootPath: item.rootPath,
            status: "skipped",
            gameId: existingId,
            message: "Skipped existing game slug.",
          });
          continue;
        }
        if (existingId && item.onDuplicate === "error") {
          report.push({
            slug: item.slug,
            rootPath: item.rootPath,
            status: "failed",
            gameId: existingId,
            message: `Game slug "${item.slug}" already exists.`,
          });
          continue;
        }

        let staged;
        try {
          staged = await stageGamePackageFromZip(request.body, gameAssetStorage, {
            rootPath: item.rootPath,
            allowMissingManifest: true,
          });
        } catch (error) {
          report.push({
            slug: item.slug,
            rootPath: item.rootPath,
            status: "failed",
            message: error instanceof GamePackageError ? error.message : "Failed to stage package.",
          });
          continue;
        }

        const client = await pool.connect();
        try {
          await client.query("BEGIN");
          let gameId = existingId;
          if (gameId) {
            await client.query(
              `UPDATE games
               SET title = $2::jsonb, short_description = $3::jsonb, description = $4::jsonb,
                   instructions = $5::jsonb, tags = $6::jsonb, category_id = $7,
                   entry_path = $8, package_type = 'zip_bundle', thumbnail_path = COALESCE($9, thumbnail_path),
                   validated_at = NULL
               WHERE id = $1`,
              [
                gameId,
                JSON.stringify(item.title),
                JSON.stringify(item.shortDescription),
                JSON.stringify(item.description),
                JSON.stringify(item.instructions ?? {}),
                JSON.stringify(item.tags),
                categoryId,
                staged.entryPath,
                item.thumbnailPath ?? null,
              ],
            );
          } else {
            const inserted = await client.query<{ id: string }>(
              `INSERT INTO games
                (slug, title, short_description, description, instructions, tags, category_id,
                 entry_path, status, package_type, thumbnail_path)
               VALUES ($1, $2::jsonb, $3::jsonb, $4::jsonb, $5::jsonb, $6::jsonb, $7, $8,
                       'draft', 'zip_bundle', $9)
               RETURNING id`,
              [
                item.slug,
                JSON.stringify(item.title),
                JSON.stringify(item.shortDescription),
                JSON.stringify(item.description),
                JSON.stringify(item.instructions ?? {}),
                JSON.stringify(item.tags),
                categoryId,
                staged.entryPath,
                item.thumbnailPath ?? null,
              ],
            );
            gameId = inserted.rows[0]!.id;
            existingBySlug.set(item.slug, gameId);
          }

          await client.query(
            `INSERT INTO game_assets
              (id, game_id, object_key, entry_path, content_hash, compressed_size,
               expanded_size, file_count, asset_manifest, created_by)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10)`,
            [
              staged.id,
              gameId,
              `packages/${staged.id}`,
              staged.entryPath,
              staged.contentHash,
              staged.compressedSize,
              staged.expandedSize,
              staged.manifest.files.length,
              JSON.stringify(staged.manifest),
              admin.id,
            ],
          );
          await client.query("COMMIT");

          report.push({
            slug: item.slug,
            rootPath: item.rootPath,
            status: existingId ? "updated" : "created",
            gameId,
            assetId: staged.id,
            entryPath: staged.entryPath,
          });
        } catch (error) {
          await client.query("ROLLBACK");
          await discardStagedGamePackage(gameAssetStorage, staged.id).catch(() => {});
          report.push({
            slug: item.slug,
            rootPath: item.rootPath,
            status: "failed",
            message: error instanceof Error ? error.message : "Database error while saving draft.",
          });
        } finally {
          client.release();
        }
      }

      const summary = {
        created: report.filter((r) => r.status === "created").length,
        updated: report.filter((r) => r.status === "updated").length,
        skipped: report.filter((r) => r.status === "skipped").length,
        failed: report.filter((r) => r.status === "failed").length,
      };

      await audit(admin, "game.bulk_zip_imported", "batch", null, summary);
      response.status(summary.created + summary.updated > 0 ? 201 : 400).json({ summary, report });
    },
  );

  adminRouter.get("/media", async (request: Request, response: Response) => {
    const q = typeof request.query.q === "string" ? request.query.q.trim().toLowerCase() : "";
    const mediaType = typeof request.query.type === "string" ? request.query.type.trim() : "all";
    const gameIdFilter = typeof request.query.gameId === "string" ? request.query.gameId.trim() : "";

    const assetsRes = await pool.query<{
      assetId: string;
      gameId: string;
      gameSlug: string;
      gameTitle: Record<string, string>;
      gameStatus: string;
      assetStatus: "staged" | "published";
      packageType: "single_html" | "zip_bundle";
      thumbnailPath: string | null;
      assetManifest: { files?: Array<{ path: string; size: number; sha256?: string }> };
      createdAt: string;
      inActiveRevision: boolean;
    }>(
      `SELECT a.id AS "assetId", a.game_id AS "gameId", g.slug AS "gameSlug",
              g.title AS "gameTitle", g.status AS "gameStatus", a.status AS "assetStatus",
              a.package_type AS "packageType", g.thumbnail_path AS "thumbnailPath",
              a.asset_manifest AS "assetManifest", a.created_at AS "createdAt",
              EXISTS (
                SELECT 1 FROM game_revisions r
                WHERE r.asset_id = a.id OR r.id = g.active_revision_id AND g.entry_path = a.entry_path
              ) AS "inActiveRevision"
       FROM game_assets a
       JOIN games g ON g.id = a.game_id
       ORDER BY a.created_at DESC
       LIMIT 200`,
    );

    const items: Array<{
      id: string;
      assetId: string;
      gameId: string;
      gameSlug: string;
      gameTitle: Record<string, string>;
      gameStatus: string;
      assetStatus: "staged" | "published";
      kind: "thumbnail" | "gif" | "video" | "screenshot" | "asset";
      path: string;
      size: number;
      createdAt: string;
      canDeletePackage: boolean;
    }> = [];

    for (const row of assetsRes.rows) {
      if (gameIdFilter && row.gameId !== gameIdFilter) continue;
      const files = Array.isArray(row.assetManifest?.files) ? row.assetManifest.files : [];
      for (const file of files) {
        const kind = classifyMediaKind(file.path);
        if (mediaType !== "all" && kind !== mediaType) continue;
        if (
          q &&
          !file.path.toLowerCase().includes(q) &&
          !row.gameSlug.toLowerCase().includes(q) &&
          !(row.gameTitle?.en ?? "").toLowerCase().includes(q)
        ) {
          continue;
        }
        items.push({
          id: `${row.assetId}:${file.path}`,
          assetId: row.assetId,
          gameId: row.gameId,
          gameSlug: row.gameSlug,
          gameTitle: row.gameTitle,
          gameStatus: row.gameStatus,
          assetStatus: row.assetStatus,
          kind,
          path: file.path,
          size: file.size,
          createdAt: row.createdAt,
          canDeletePackage:
            row.assetStatus === "staged" &&
            row.gameStatus !== "published" &&
            !row.inActiveRevision,
        });
      }
    }

    // Include standalone gameplay preview videos recorded via admin_audit_events
    if (mediaType === "all" || mediaType === "video") {
      const videoRes = await pool.query<{
        eventId: string;
        gameId: string;
        gameSlug: string;
        gameTitle: Record<string, string>;
        gameStatus: string;
        currentVideoPath: string | null;
        referencedByRevision?: boolean;
        metadata: {
          videoId?: string;
          filename?: string;
          previewVideoPath?: string;
          bytes?: number;
        };
        createdAt: string;
      }>(
        `SELECT e.id AS "eventId", g.id AS "gameId", g.slug AS "gameSlug",
                g.title AS "gameTitle", g.status AS "gameStatus",
                g.preview_video_path AS "currentVideoPath",
                EXISTS (
                  SELECT 1 FROM game_revisions r
                  WHERE r.game_id = g.id
                    AND r.metadata_snapshot ->> 'previewVideoPath' LIKE '%/' || (e.metadata ->> 'videoId') || '/%'
                ) AS "referencedByRevision",
                e.metadata, e.created_at AS "createdAt"
         FROM admin_audit_events e
         JOIN games g ON g.id = e.target_id
         WHERE e.target_type = 'game'
           AND e.action = 'game.preview_video_uploaded'
           AND (
             g.preview_video_path LIKE '%/' || (e.metadata ->> 'videoId') || '/%'
             OR EXISTS (
               SELECT 1 FROM game_revisions r
               WHERE r.game_id = g.id
                 AND r.metadata_snapshot ->> 'previewVideoPath' LIKE '%/' || (e.metadata ->> 'videoId') || '/%'
             )
           )
         ORDER BY e.created_at DESC
         LIMIT 100`,
      );
      for (const row of videoRes.rows) {
        if (gameIdFilter && row.gameId !== gameIdFilter) continue;
        const filename = row.metadata?.filename ?? "preview.mp4";
        const videoId = row.metadata?.videoId;
        const currentRef = parseMediaReference(row.currentVideoPath);
        const isCurrentVideo = Boolean(videoId && currentRef?.mediaId === videoId);
        if (!isCurrentVideo && !row.referencedByRevision) continue;
        const isCurrentPublic =
          row.gameStatus === "published" &&
          currentRef?.visibility === "public" &&
          isCurrentVideo;
        const fallbackDraftPath = videoId
          ? buildDraftMediaUrl(row.gameId, videoId, filename)
          : (row.metadata?.previewVideoPath ?? filename);
        const videoPath = isCurrentPublic
          ? (row.currentVideoPath ?? row.metadata?.previewVideoPath ?? filename)
          : (currentRef?.mediaId === videoId && row.currentVideoPath ? row.currentVideoPath : fallbackDraftPath);
        if (
          q &&
          !videoPath.toLowerCase().includes(q) &&
          !row.gameSlug.toLowerCase().includes(q) &&
          !(row.gameTitle?.en ?? "").toLowerCase().includes(q)
        ) {
          continue;
        }
        items.push({
          id: `video:${videoId ?? row.eventId}`,
          assetId: videoId ?? row.eventId,
          gameId: row.gameId,
          gameSlug: row.gameSlug,
          gameTitle: row.gameTitle,
          gameStatus: row.gameStatus,
          assetStatus: isCurrentPublic ? "published" : "staged",
          kind: "video",
          path: videoPath,
          size: Number(row.metadata?.bytes ?? 0),
          createdAt: row.createdAt,
          canDeletePackage: false,
        });
      }
    }

    response.json({
      items: items.slice(0, 200),
      total: items.length,
    });
  });

  adminRouter.delete("/media/:assetId", async (request: Request, response: Response) => {
    const assetId = z.string().uuid().safeParse(request.params.assetId);
    if (!assetId.success) {
      sendError(response, 400, "INVALID_ASSET_ID", "Choose a valid asset package.");
      return;
    }

    const rowRes = await pool.query<{
      id: string;
      gameId: string;
      status: string;
      gameStatus: string;
      referencedByRevision: boolean;
    }>(
      `SELECT a.id, a.game_id AS "gameId", a.status, g.status AS "gameStatus",
              EXISTS (SELECT 1 FROM game_revisions r WHERE r.asset_id = a.id) AS "referencedByRevision"
       FROM game_assets a
       JOIN games g ON g.id = a.game_id
       WHERE a.id = $1`,
      [assetId.data],
    );
    const asset = rowRes.rows[0];
    if (!asset) {
      sendError(response, 404, "NOT_FOUND", "The staged asset package was not found.");
      return;
    }
    if (asset.status === "published" || asset.gameStatus === "published" || asset.referencedByRevision) {
      sendError(
        response,
        409,
        "ASSET_IN_USE",
        "Published or revision-referenced packages cannot be deleted.",
      );
      return;
    }

    await pool.query("DELETE FROM game_assets WHERE id = $1 AND status = 'staged'", [assetId.data]);
    await discardStagedGamePackage(gameAssetStorage, assetId.data).catch(() => {});
    await audit(response.locals.adminUser as AdminIdentity, "game.staged_asset_deleted", "game", asset.gameId, {
      assetId: assetId.data,
    });
    response.status(204).end();
  });

  const THUMBNAIL_EXTENSIONS: Readonly<Record<string, "png" | "jpg" | "webp" | "avif" | "gif">> = {
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/webp": "webp",
    "image/avif": "avif",
    "image/gif": "gif",
  };

  function hasValidThumbnailMagicBytes(
    ext: "png" | "jpg" | "webp" | "avif" | "gif",
    body: Buffer,
  ): boolean {
    if (ext === "png") {
      return (
        body.length >= 8 &&
        body[0] === 0x89 &&
        body[1] === 0x50 &&
        body[2] === 0x4e &&
        body[3] === 0x47 &&
        body[4] === 0x0d &&
        body[5] === 0x0a &&
        body[6] === 0x1a &&
        body[7] === 0x0a
      );
    }
    if (ext === "jpg") {
      return body.length >= 3 && body[0] === 0xff && body[1] === 0xd8 && body[2] === 0xff;
    }
    if (ext === "gif") {
      if (body.length < 6) return false;
      const sig = body.subarray(0, 6).toString("ascii");
      return sig === "GIF87a" || sig === "GIF89a";
    }
    if (ext === "webp") {
      return (
        body.length >= 12 &&
        body.subarray(0, 4).toString("ascii") === "RIFF" &&
        body.subarray(8, 12).toString("ascii") === "WEBP"
      );
    }
    // AVIF uses ISO Base Media File Format ftyp box with avif/avis/mif1 compatible brands
    if (body.length < 12 || body.subarray(4, 8).toString("ascii") !== "ftyp") {
      return false;
    }
    const majorBrand = body.subarray(8, 12).toString("ascii");
    if (majorBrand === "avif" || majorBrand === "avis") return true;
    for (let offset = 16; offset + 4 <= Math.min(body.length, 64); offset += 4) {
      const brand = body.subarray(offset, offset + 4).toString("ascii");
      if (brand === "avif" || brand === "avis") return true;
    }
    return false;
  }

  adminRouter.post(
    "/games/:id/thumbnail",
    gameUploadLimit,
    raw({
      type: ["image/png", "image/jpeg", "image/webp", "image/avif", "image/gif"],
      limit: MAX_THUMBNAIL_BYTES,
    }),
    async (request: Request, response: Response) => {
      const gameId = z.string().uuid().safeParse(request.params.id);
      if (!gameId.success) {
        sendError(response, 400, "INVALID_GAME_ID", "Choose a valid game.");
        return;
      }
      const contentTypeHeader = String(request.headers["content-type"] ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
      const ext = THUMBNAIL_EXTENSIONS[contentTypeHeader];
      if (!ext || !Buffer.isBuffer(request.body) || request.body.length === 0 || !hasValidThumbnailMagicBytes(ext, request.body)) {
        sendError(response, 400, "INVALID_THUMBNAIL", "Upload a PNG, JPEG, WebP, AVIF, or GIF image up to 5 MiB.");
        return;
      }
      const gameRes = await pool.query<{
        slug: string;
        status: string;
        thumbnailPath: string | null;
      }>(
        `SELECT slug, status, thumbnail_path AS "thumbnailPath"
         FROM games WHERE id = $1 AND status <> 'archived'`,
        [gameId.data],
      );
      const gameRow = gameRes.rows[0];
      if (!gameRow) {
        sendError(response, 404, "NOT_FOUND", "The game is not available.");
        return;
      }

      const thumbId = randomUUID();
      const filename = `thumbnail.${ext}`;
      const isPublished = gameRow.status === "published";
      const tempDir = await mkdtemp(join(tmpdir(), "playworks-thumb-"));
      let stagedCreated = false;
      let publishedCreated = false;
      try {
        await writeFile(join(tempDir, filename), request.body);
        await gameAssetStorage.stagePackage(thumbId, tempDir, [
          { path: filename, size: request.body.length },
        ]);
        stagedCreated = true;
        if (isPublished) {
          await gameAssetStorage.publishPackage(thumbId);
          publishedCreated = true;
        }
      } finally {
        await rm(tempDir, { recursive: true, force: true }).catch(() => {});
      }

      const thumbnailPath = isPublished
        ? buildPublicMediaUrl("thumbnail", thumbId, filename)
        : buildDraftMediaUrl(gameId.data, thumbId, filename);
      try {
        await pool.query(
          "UPDATE games SET thumbnail_path = $2 WHERE id = $1",
          [gameId.data, thumbnailPath],
        );
      } catch (err) {
        if (publishedCreated) await gameAssetStorage.unpublishPackage(thumbId).catch(() => {});
        if (stagedCreated) await gameAssetStorage.discardStagedPackage(thumbId).catch(() => {});
        throw err;
      }
      if (gameRow.thumbnailPath && gameRow.thumbnailPath !== thumbnailPath) {
        await cleanupSupersededMedia(pool, gameAssetStorage, gameId.data, gameRow.thumbnailPath);
      }
      await audit(response.locals.adminUser as AdminIdentity, "game.thumbnail_uploaded", "game", gameId.data, {
        thumbId,
        filename,
        thumbnailPath,
        visibility: isPublished ? "published" : "staged",
        bytes: request.body.length,
      });
      response.status(201).json({ thumbnailPath });
    },
  );

  const PREVIEW_VIDEO_EXTENSIONS: Readonly<Record<string, "mp4" | "webm">> = {
    "video/mp4": "mp4",
    "video/webm": "webm",
  };

  function hasValidVideoMagicBytes(ext: "mp4" | "webm", body: Buffer): boolean {
    if (ext === "mp4") {
      // ISO Base Media File Format (MP4) has 'ftyp' box type at bytes 4..7
      return body.length >= 12 && body.subarray(4, 8).toString("ascii") === "ftyp";
    }
    // WebM (Matroska / EBML) starts with 0x1A 0x45 0xDF 0xA3
    return (
      body.length >= 4 &&
      body[0] === 0x1a &&
      body[1] === 0x45 &&
      body[2] === 0xdf &&
      body[3] === 0xa3
    );
  }

  adminRouter.post(
    "/games/:id/preview-video",
    gameUploadLimit,
    raw({
      type: ["video/mp4", "video/webm"],
      limit: MAX_PREVIEW_VIDEO_BYTES,
    }),
    async (request: Request, response: Response) => {
      const gameId = z.string().uuid().safeParse(request.params.id);
      if (!gameId.success) {
        sendError(response, 400, "INVALID_GAME_ID", "Choose a valid game.");
        return;
      }
      const contentTypeHeader = String(request.headers["content-type"] ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
      const ext = PREVIEW_VIDEO_EXTENSIONS[contentTypeHeader];
      if (!ext || !Buffer.isBuffer(request.body) || request.body.length === 0 || !hasValidVideoMagicBytes(ext, request.body)) {
        sendError(response, 400, "INVALID_PREVIEW_VIDEO", "Upload a valid MP4 or WebM gameplay preview video up to 15 MiB.");
        return;
      }
      const gameRes = await pool.query<{
        slug: string;
        status: string;
        previewVideoPath: string | null;
      }>(
        `SELECT slug, status, preview_video_path AS "previewVideoPath"
         FROM games WHERE id = $1 AND status <> 'archived'`,
        [gameId.data],
      );
      const gameRow = gameRes.rows[0];
      if (!gameRow) {
        sendError(response, 404, "NOT_FOUND", "The game is not available.");
        return;
      }

      const videoId = randomUUID();
      const filename = `preview.${ext}`;
      const isPublished = gameRow.status === "published";
      const tempDir = await mkdtemp(join(tmpdir(), "playworks-video-"));
      let stagedCreated = false;
      let publishedCreated = false;
      try {
        await writeFile(join(tempDir, filename), request.body);
        await gameAssetStorage.stagePackage(videoId, tempDir, [
          { path: filename, size: request.body.length },
        ]);
        stagedCreated = true;
        if (isPublished) {
          await gameAssetStorage.publishPackage(videoId);
          publishedCreated = true;
        }
      } finally {
        await rm(tempDir, { recursive: true, force: true }).catch(() => {});
      }

      const previewVideoPath = isPublished
        ? buildPublicMediaUrl("preview-video", videoId, filename)
        : buildDraftMediaUrl(gameId.data, videoId, filename);
      try {
        await pool.query(
          "UPDATE games SET preview_video_path = $2 WHERE id = $1",
          [gameId.data, previewVideoPath],
        );
      } catch (err) {
        // Allow running against databases before 004_preview_video.sql is applied
        const pgCode = (err as { code?: string })?.code;
        if (pgCode !== "42703") {
          if (publishedCreated) await gameAssetStorage.unpublishPackage(videoId).catch(() => {});
          if (stagedCreated) await gameAssetStorage.discardStagedPackage(videoId).catch(() => {});
          throw err;
        }
      }
      if (gameRow.previewVideoPath && gameRow.previewVideoPath !== previewVideoPath) {
        await cleanupSupersededMedia(pool, gameAssetStorage, gameId.data, gameRow.previewVideoPath);
      }
      await audit(response.locals.adminUser as AdminIdentity, "game.preview_video_uploaded", "game", gameId.data, {
        videoId,
        filename,
        previewVideoPath,
        visibility: isPublished ? "published" : "staged",
        mimeType: contentTypeHeader,
        bytes: request.body.length,
      });
      response.status(201).json({ previewVideoPath });
    },
  );

  adminRouter.get("/games/:id/media/:mediaId/:filename", async (request: Request, response: Response) => {
    const gameId = z.string().uuid().safeParse(request.params.id);
    const mediaId = z.string().uuid().safeParse(request.params.mediaId);
    const rawFilename = String(request.params.filename ?? "");
    const isThumb = THUMBNAIL_FILENAME_REGEX.test(rawFilename);
    const isVideo = PREVIEW_VIDEO_FILENAME_REGEX.test(rawFilename);
    if (!gameId.success || !mediaId.success || (!isThumb && !isVideo)) {
      response.status(404).end();
      return;
    }

    const gameRes = await pool.query<{
      id: string;
      status: string;
      thumbnailPath: string | null;
      previewVideoPath: string | null;
    }>(
      `SELECT id, status, thumbnail_path AS "thumbnailPath", preview_video_path AS "previewVideoPath"
       FROM games WHERE id = $1`,
      [gameId.data],
    );
    const gameRow = gameRes.rows[0];
    if (!gameRow) {
      response.status(404).end();
      return;
    }

    const currentThumbRef = parseMediaReference(gameRow.thumbnailPath);
    const currentVideoRef = parseMediaReference(gameRow.previewVideoPath);
    let ownedByGame =
      currentThumbRef?.mediaId === mediaId.data.toLowerCase() ||
      currentVideoRef?.mediaId === mediaId.data.toLowerCase();

    if (!ownedByGame) {
      const pattern = `%/${mediaId.data.toLowerCase()}/%`;
      const revMatch = await pool.query(
        `SELECT 1 FROM game_revisions
         WHERE game_id = $1
           AND (
             metadata_snapshot ->> 'thumbnailPath' LIKE $2
             OR metadata_snapshot ->> 'previewVideoPath' LIKE $2
           )
         LIMIT 1`,
        [gameId.data, pattern],
      );
      ownedByGame = Boolean(revMatch.rowCount && revMatch.rowCount > 0);
    }

    if (!ownedByGame) {
      response.status(404).end();
      return;
    }

    await serveStorageMedia({
      request,
      response,
      storage: gameAssetStorage,
      scope: "staged",
      id: mediaId.data,
      filename: rawFilename,
      cacheControl: "private, no-store, max-age=0",
      pragmaNoCache: true,
      crossOriginResourcePolicy: "same-origin",
    });
  });
}
