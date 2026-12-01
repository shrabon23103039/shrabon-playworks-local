import argon2 from "argon2";
import cors from "cors";
import express, { type ErrorRequestHandler } from "express";
import rateLimit from "express-rate-limit";
import helmet from "helmet";
import { randomBytes, randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { z } from "zod";
import { registerAdminCatalogRoutes, syncGameTags, type AdminIdentity } from "./admin-catalog-routes.js";
import { registerAdminStudioRoutes } from "./admin-studio-routes.js";
import type { readEnvironment } from "./env.js";
import {
  discardStagedGamePackage,
  GamePackageError,
  MAX_GAME_ARCHIVE_BYTES,
  MAX_SINGLE_HTML_BYTES,
  publishGamePackage,
  stageGamePackage,
  stageSingleHtmlPackage,
  unpublishGamePackage,
} from "./game-assets.js";
import type { GameAssetStorage } from "./game-storage.js";
import {
  filterPublicMediaPath,
  isSafeMediaPath,
  parseMediaReference,
  PREVIEW_VIDEO_FILENAME_REGEX,
  promoteMediaForPublish,
  serveStorageMedia,
  THUMBNAIL_FILENAME_REGEX,
  transitionGameToNonPublished,
} from "./media-lifecycle.js";
import {
  clearAuthCookies,
  createGamePreviewToken,
  createOpaqueToken,
  getCookie,
  getGamePackageId,
  isSingleHtmlEntryPath,
  isValidGameEntryPath,
  setAuthCookies,
  sha256,
} from "./security.js";

export type ApiConfig = ReturnType<typeof readEnvironment>;

export type CreateApiAppOptions = {
  config: ApiConfig;
  pool: Pool;
  gameAssetStorage: GameAssetStorage;
  isRetentionHealthy?: () => boolean;
};

const locales = z.object({
  en: z.string().trim().min(1).max(4000),
  bn: z.string().trim().max(4000).optional(),
});

const GameInput = z.object({
  slug: z.string().trim().min(2).max(64).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  title: locales,
  shortDescription: z.object({
    en: z.string().trim().min(1).max(240),
    bn: z.string().trim().max(240).optional(),
  }),
  description: locales,
  instructions: z.object({
    en: z.string().trim().max(2000).optional(),
    bn: z.string().trim().max(2000).optional(),
  }),
  tags: z.array(z.string().trim().min(1).max(24)).max(12),
  categoryId: z.string().uuid(),
  entryPath: z.string().refine(isValidGameEntryPath),
  packageType: z.enum(["single_html", "zip_bundle"]).optional(),
  aspectRatio: z.string().trim().min(1).max(16).optional(),
  orientation: z.enum(["portrait", "landscape", "any"]).optional(),
  inputs: z.array(z.string().trim().min(1).max(24)).max(8).optional(),
  languages: z.array(z.enum(["en", "bn"])).min(1).max(4).optional(),
  difficulty: z.enum(["easy", "medium", "hard"]).nullable().optional(),
  avgSessionMinutes: z.number().int().min(1).max(120).nullable().optional(),
  featured: z.boolean().optional(),
  featuredOrder: z.number().int().min(0).max(9999).optional(),
  thumbnailPath: z.string().trim().max(300).refine((v) => isSafeMediaPath("thumbnail", v)).nullable().optional(),
  previewVideoPath: z.string().trim().max(300).refine((v) => isSafeMediaPath("preview-video", v)).nullable().optional(),
}).strict();

const AdminLogin = z.object({
  email: z.string().trim().email().max(254).transform((value) => value.toLowerCase()),
  password: z.string().min(1).max(256),
}).strict();

const ContactInput = z.object({
  name: z.string().trim().min(1).max(100),
  email: z.string().trim().email().max(254),
  message: z.string().trim().min(10).max(4000),
}).strict();

const AnalyticsInput = z.object({
  eventType: z.enum(["game_view", "game_launch", "favorite"]),
  gameSlug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(64).optional(),
}).strict();

type GameRow = {
  id: string;
  slug: string;
  metadata: Record<string, unknown>;
  entry_path: string;
  category_name: Record<string, string>;
  category_slug: string;
  published_at: Date | null;
  aspect_ratio?: string;
  orientation?: string;
  package_type?: string;
  difficulty?: string | null;
  avg_session_minutes?: number | null;
  featured?: boolean;
  thumbnail_path?: string | null;
  preview_video_path?: string | null;
};

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "23505";
}

const dummyPasswordHashPromise = argon2.hash(randomBytes(32).toString("hex"), {
  type: argon2.argon2id,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
});

export async function createApiApp(options: CreateApiAppOptions): Promise<express.Express> {
  const { config, pool, gameAssetStorage, isRetentionHealthy = () => true } = options;
  const dummyPasswordHash = await dummyPasswordHashPromise;
  const app = express();
  const api = express.Router();

  const adminLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 8,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { code: "RATE_LIMITED", message: "Too many sign-in attempts. Try again later." },
  });
  const contactLimit = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: 5,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { code: "RATE_LIMITED", message: "Please wait before sending another message." },
  });
  const gameUploadLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 6,
    standardHeaders: "draft-8",
    legacyHeaders: false,
  });

  app.disable("x-powered-by");
  app.set("trust proxy", config.NODE_ENV === "production" ? 1 : false);
  app.use((_request, response, next) => {
    response.locals.requestId = randomUUID();
    next();
  });
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'none'"],
        frameAncestors: ["'none'"],
        baseUri: ["'none'"],
        formAction: ["'none'"],
      },
    },
    crossOriginEmbedderPolicy: false,
  }));
  app.use(cors({
    origin: config.WEB_ORIGIN,
    credentials: true,
    methods: ["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "X-CSRF-Token"],
    maxAge: 600,
  }));
  const defaultJsonParser = express.json({ limit: "2mb", strict: true });
  app.use((request, response, next) => {
    // Allow /admin/games/:id/assets/files to apply its dedicated 30 MiB JSON parser
    if (
      request.path.startsWith("/api/v1/admin/games/") &&
      request.path.endsWith("/assets/files")
    ) {
      next();
      return;
    }
    defaultJsonParser(request, response, next);
  });
  app.use("/api", rateLimit({
    windowMs: 60_000,
    limit: 180,
    standardHeaders: "draft-8",
    legacyHeaders: false,
  }));

  function sendError(
    response: express.Response,
    status: number,
    code: string,
    message: string,
  ): void {
    response.status(status).json({
      code,
      message,
      requestId: response.locals.requestId,
    });
  }

  function requireSameOrigin(
    request: express.Request,
    response: express.Response,
    next: express.NextFunction,
  ): void {
    if (request.get("origin") !== config.WEB_ORIGIN) {
      sendError(response, 403, "ORIGIN_REJECTED", "Request origin is not allowed.");
      return;
    }
    next();
  }

  async function requireAdmin(
    request: express.Request,
    response: express.Response,
    next: express.NextFunction,
  ): Promise<void> {
    const token = getCookie(request, "sp_session");
    if (!token) {
      sendError(response, 401, "UNAUTHORIZED", "Administrator sign-in is required.");
      return;
    }
    try {
      const result = await pool.query<{
        id: string;
        email: string;
        display_name: string;
        session_id: string;
        csrf_hash: string;
      }>(
        `SELECT u.id, u.email, u.display_name, s.id AS session_id, s.csrf_hash
         FROM admin_sessions s
         JOIN admin_users u ON u.id = s.admin_user_id
         WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now()`,
        [sha256(token)],
      );
      const row = result.rows[0];
      if (!row) {
        clearAuthCookies(response);
        sendError(response, 401, "UNAUTHORIZED", "Administrator sign-in is required.");
        return;
      }

      response.locals.adminUser = {
        id: row.id,
        email: row.email,
        displayName: row.display_name,
      } satisfies AdminIdentity;
      response.locals.adminSession = { id: row.session_id, csrfHash: row.csrf_hash };
      next();
    } catch (error) {
      next(error);
    }
  }

  function requireCsrf(
    request: express.Request,
    response: express.Response,
    next: express.NextFunction,
  ): void {
    const cookie = getCookie(request, "sp_csrf");
    const header = request.get("x-csrf-token");
    const session = response.locals.adminSession as { csrfHash: string } | undefined;
    if (!cookie || !header || cookie !== header || !session || sha256(cookie) !== session.csrfHash) {
      sendError(response, 403, "CSRF_REJECTED", "The request could not be verified.");
      return;
    }
    next();
  }

  function audit(
    admin: AdminIdentity,
    action: string,
    targetType: string,
    targetId: string | null,
    metadata: Record<string, string | number | boolean>,
  ): Promise<unknown> {
    return pool.query(
      `INSERT INTO admin_audit_events (admin_user_id, action, target_type, target_id, metadata)
       VALUES ($1, $2, $3, $4, $5::jsonb)`,
      [admin.id, action, targetType, targetId, JSON.stringify(metadata)],
    );
  }

  function publicGame(row: GameRow) {
    const metadata = row.metadata && typeof row.metadata === "object"
      ? (row.metadata as Record<string, unknown>)
      : {};
    return {
      slug: row.slug,
      ...metadata,
      entryPath: row.entry_path,
      category: row.category_name,
      categorySlug: row.category_slug,
      publishedAt: row.published_at,
      aspectRatio: row.aspect_ratio ?? "16:9",
      orientation: row.orientation ?? "landscape",
      packageType: row.package_type ?? "zip_bundle",
      difficulty: row.difficulty ?? null,
      avgSessionMinutes: row.avg_session_minutes ?? null,
      featured: row.featured ?? false,
      thumbnailPath: filterPublicMediaPath(row.thumbnail_path),
      previewVideoPath: filterPublicMediaPath(row.preview_video_path),
    };
  }

  const publicGameSelect = `
    SELECT g.id, g.slug, r.metadata_snapshot AS metadata, r.entry_path,
           c.name AS category_name, c.slug AS category_slug, g.published_at,
           g.aspect_ratio, g.orientation, g.package_type, g.difficulty,
           g.avg_session_minutes, g.featured, g.thumbnail_path, g.preview_video_path
    FROM games g
    JOIN game_revisions r ON r.id = g.active_revision_id AND r.game_id = g.id
    JOIN categories c ON c.id = (r.metadata_snapshot ->> 'categoryId')::uuid
    WHERE g.status = 'published' AND c.is_active = true
  `;

  api.get("/healthz", async (_request, response) => {
    await pool.query("SELECT 1");
    if (!isRetentionHealthy()) {
      sendError(response, 503, "RETENTION_UNHEALTHY", "A required data-retention task is not healthy.");
      return;
    }
    response.json({ status: "ok" });
  });

  api.get("/categories", async (_request, response) => {
    const result = await pool.query(
      `SELECT c.slug, c.name, c.description, c.icon,
              COUNT(g.id)::int AS "gameCount"
       FROM categories c
       LEFT JOIN games g ON g.category_id = c.id AND g.status = 'published'
       WHERE c.is_active = true
       GROUP BY c.id
       ORDER BY c.sort_order, c.slug`,
    );
    response.setHeader("Cache-Control", "public, max-age=60, stale-while-revalidate=120");
    response.json({ categories: result.rows });
  });

  api.get("/tags", async (_request, response) => {
    const result = await pool.query(
      `SELECT t.slug, t.label, COUNT(DISTINCT g.id)::int AS "gameCount"
       FROM tags t
       JOIN game_tags gt ON gt.tag_id = t.id
       JOIN games g ON g.id = gt.game_id AND g.status = 'published'
       GROUP BY t.id
       ORDER BY "gameCount" DESC, t.slug`,
    );
    response.setHeader("Cache-Control", "public, max-age=60, stale-while-revalidate=120");
    response.json({ tags: result.rows });
  });

  api.get("/collections", async (request, response) => {
    const withGames = request.query.withGames === "true";
    const cols = await pool.query<{
      id: string;
      slug: string;
      title: Record<string, string>;
      description: Record<string, string>;
      type: "manual" | "rule";
      rule_tag_slug: string | null;
    }>(
      `SELECT id, slug, title, description, type, rule_tag_slug
       FROM collections
       WHERE is_active = true
       ORDER BY sort_order, slug`,
    );

    if (!withGames) {
      response.setHeader("Cache-Control", "public, max-age=60, stale-while-revalidate=120");
      response.json({
        collections: cols.rows.map((col) => ({
          slug: col.slug,
          title: col.title,
          description: col.description,
          type: col.type,
          ruleTagSlug: col.rule_tag_slug,
        })),
      });
      return;
    }

    const enriched = await Promise.all(
      cols.rows.map(async (col) => {
        const gamesResult = col.type === "rule" && col.rule_tag_slug
          ? await pool.query<GameRow>(
            `${publicGameSelect}
             AND EXISTS (
               SELECT 1 FROM game_tags gt
               JOIN tags t ON t.id = gt.tag_id
               WHERE gt.game_id = g.id AND t.slug = $1
             )
             ORDER BY g.featured DESC, g.published_at DESC NULLS LAST, g.slug
             LIMIT 12`,
            [col.rule_tag_slug],
          )
          : await pool.query<GameRow>(
            `${publicGameSelect}
             AND EXISTS (
               SELECT 1 FROM collection_games cg
               WHERE cg.collection_id = $1 AND cg.game_id = g.id
             )
             ORDER BY (
               SELECT cg.position FROM collection_games cg
               WHERE cg.collection_id = $1 AND cg.game_id = g.id
               LIMIT 1
             ) ASC, g.slug`,
            [col.id],
          );
        return {
          slug: col.slug,
          title: col.title,
          description: col.description,
          type: col.type,
          ruleTagSlug: col.rule_tag_slug,
          games: gamesResult.rows.map(publicGame),
        };
      }),
    );

    response.setHeader("Cache-Control", "public, max-age=60, stale-while-revalidate=120");
    response.json({ collections: enriched });
  });

  api.get("/collections/:slug", async (request, response) => {
    const colResult = await pool.query<{
      id: string;
      slug: string;
      title: Record<string, string>;
      description: Record<string, string>;
      type: "manual" | "rule";
      rule_tag_slug: string | null;
    }>(
      `SELECT id, slug, title, description, type, rule_tag_slug
       FROM collections
       WHERE slug = $1 AND is_active = true
       LIMIT 1`,
      [request.params.slug],
    );
    const col = colResult.rows[0];
    if (!col) {
      sendError(response, 404, "NOT_FOUND", "Collection not found.");
      return;
    }

    const gamesResult = col.type === "rule" && col.rule_tag_slug
      ? await pool.query<GameRow>(
        `${publicGameSelect}
         AND EXISTS (
           SELECT 1 FROM game_tags gt
           JOIN tags t ON t.id = gt.tag_id
           WHERE gt.game_id = g.id AND t.slug = $1
         )
         ORDER BY g.featured DESC, g.published_at DESC NULLS LAST, g.slug
         LIMIT 48`,
        [col.rule_tag_slug],
      )
      : await pool.query<GameRow>(
        `${publicGameSelect}
         AND EXISTS (
           SELECT 1 FROM collection_games cg
           WHERE cg.collection_id = $1 AND cg.game_id = g.id
         )
         ORDER BY (
           SELECT cg.position FROM collection_games cg
           WHERE cg.collection_id = $1 AND cg.game_id = g.id
           LIMIT 1
         ) ASC, g.slug`,
        [col.id],
      );

    response.setHeader("Cache-Control", "public, max-age=60, stale-while-revalidate=120");
    response.json({
      collection: {
        slug: col.slug,
        title: col.title,
        description: col.description,
        type: col.type,
        ruleTagSlug: col.rule_tag_slug,
      },
      games: gamesResult.rows.map(publicGame),
    });
  });

  api.get("/games", async (request, response) => {
    const search = typeof request.query.q === "string" ? request.query.q.normalize("NFC").trim() : "";
    const category = typeof request.query.category === "string" ? request.query.category : undefined;
    const tag = typeof request.query.tag === "string" ? request.query.tag : undefined;
    const featured = request.query.featured === "true";
    const exclude = typeof request.query.exclude === "string" ? request.query.exclude : undefined;
    const sort = typeof request.query.sort === "string" ? request.query.sort : "newest";
    const pageInput = Number(request.query.page ?? 1);
    const page = Number.isFinite(pageInput) ? Math.max(1, Math.floor(pageInput)) : 1;
    const limitInput = Number(request.query.limit ?? 24);
    const limit = Number.isFinite(limitInput) ? Math.min(48, Math.max(1, Math.floor(limitInput))) : 24;
    const offset = (page - 1) * limit;

    const values: unknown[] = [];
    let where = publicGameSelect;
    if (search) {
      values.push(`%${search}%`);
      const index = values.length;
      where += ` AND (g.slug ILIKE $${index} OR r.metadata_snapshot::text ILIKE $${index})`;
    }
    if (category) {
      values.push(category);
      where += ` AND c.slug = $${values.length}`;
    }
    if (tag) {
      values.push(tag);
      where += ` AND EXISTS (SELECT 1 FROM game_tags gt JOIN tags t ON t.id = gt.tag_id WHERE gt.game_id = g.id AND t.slug = $${values.length})`;
    }
    if (featured) {
      where += " AND g.featured = true";
    }
    if (exclude) {
      values.push(exclude);
      where += ` AND g.slug <> $${values.length}`;
    }

    const orderClause = sort === "az"
      ? "ORDER BY COALESCE(r.metadata_snapshot -> 'title' ->> 'en', g.slug) ASC"
      : sort === "featured"
        ? "ORDER BY g.featured DESC, g.featured_order ASC, g.published_at DESC NULLS LAST, g.slug"
        : "ORDER BY g.published_at DESC NULLS LAST, g.slug";

    values.push(limit, offset);
    const result = await pool.query<GameRow>(
      `${where} ${orderClause} LIMIT $${values.length - 1} OFFSET $${values.length}`,
      values,
    );
    response.setHeader("Cache-Control", "public, max-age=60, stale-while-revalidate=120");
    response.json({
      games: result.rows.map(publicGame),
      page,
      limit,
    });
  });

  api.get("/games/:slug", async (request, response) => {
    const result = await pool.query<GameRow>(
      `${publicGameSelect} AND g.slug = $1 LIMIT 1`,
      [request.params.slug],
    );
    const row = result.rows[0];
    if (!row) {
      sendError(response, 404, "NOT_FOUND", "This game is not available.");
      return;
    }
    response.setHeader("Cache-Control", "public, max-age=60, stale-while-revalidate=120");
    response.json({ game: publicGame(row) });
  });

  api.post("/contact", requireSameOrigin, contactLimit, async (request, response) => {
    const parsed = ContactInput.safeParse(request.body);
    if (!parsed.success) {
      sendError(response, 400, "VALIDATION_FAILED", "Check the form fields and try again.");
      return;
    }
    if (!config.RESEND_API_KEY || !config.CONTACT_FROM || !config.CONTACT_TO) {
      sendError(response, 503, "CONTACT_UNAVAILABLE", "Contact delivery is temporarily unavailable.");
      return;
    }

    const { name, email, message } = parsed.data;
    const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (character) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      "\"": "&quot;",
      "'": "&#39;",
    })[character] ?? character);
    const abort = new AbortController();
    const timeout = setTimeout(() => abort.abort(), 8_000);
    try {
      const delivery = await fetch("https://api.resend.com/emails", {
        method: "POST",
        signal: abort.signal,
        headers: {
          Authorization: `Bearer ${config.RESEND_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: config.CONTACT_FROM,
          to: [config.CONTACT_TO],
          reply_to: email,
          subject: "Shrabon Playworks contact message",
          text: `From: ${name}\nReply email: ${email}\n\n${message}`,
          html: `<p>From: ${escapeHtml(name)}</p><p>Reply email: ${escapeHtml(email)}</p><p>${escapeHtml(message).replace(/\n/g, "<br>")}</p>`,
        }),
      });
      if (!delivery.ok) {
        sendError(response, 502, "CONTACT_DELIVERY_FAILED", "The message could not be delivered. Please try again later.");
        return;
      }
      response.status(202).json({ sent: true });
    } catch {
      sendError(response, 502, "CONTACT_DELIVERY_FAILED", "The message could not be delivered. Please try again later.");
    } finally {
      clearTimeout(timeout);
    }
  });

  api.post("/analytics", requireSameOrigin, async (request, response) => {
    const parsed = AnalyticsInput.safeParse(request.body);
    if (!parsed.success) {
      sendError(response, 400, "VALIDATION_FAILED", "The analytics event is not supported.");
      return;
    }
    const slug = parsed.data.gameSlug ?? "";
    if (slug) {
      const published = await pool.query(
        "SELECT 1 FROM games WHERE slug = $1 AND status = 'published' AND active_revision_id IS NOT NULL",
        [slug],
      );
      if (!published.rowCount) {
        sendError(response, 404, "NOT_FOUND", "This game is not available.");
        return;
      }
    }
    await pool.query(
      `INSERT INTO daily_analytics_aggregates (event_date, event_type, game_slug, event_count)
       VALUES ((now() AT TIME ZONE 'UTC')::date, $1, $2, 1)
       ON CONFLICT (event_date, event_type, game_slug)
       DO UPDATE SET event_count = daily_analytics_aggregates.event_count + 1`,
      [parsed.data.eventType, slug],
    );
    response.status(202).json({ accepted: true });
  });

  api.post("/admin/session", requireSameOrigin, adminLimit, async (request, response) => {
    const parsed = AdminLogin.safeParse(request.body);
    if (!parsed.success) {
      sendError(response, 400, "VALIDATION_FAILED", "Enter a valid email and password.");
      return;
    }
    const account = await pool.query<{
      id: string;
      email: string;
      password_hash: string;
      display_name: string;
    }>(
      "SELECT id, email, password_hash, display_name FROM admin_users WHERE email = $1",
      [parsed.data.email],
    );
    const row = account.rows[0];
    const valid = await argon2.verify(row?.password_hash ?? dummyPasswordHash, parsed.data.password);
    if (!row || !valid) {
      sendError(response, 401, "INVALID_CREDENTIALS", "Email or password is incorrect.");
      return;
    }

    const sessionToken = createOpaqueToken();
    const csrfToken = createOpaqueToken();
    const maxAge = config.SESSION_TTL_HOURS * 60 * 60;
    await pool.query(
      `INSERT INTO admin_sessions (admin_user_id, token_hash, csrf_hash, expires_at)
       VALUES ($1, $2, $3, now() + ($4 * interval '1 second'))`,
      [row.id, sha256(sessionToken), sha256(csrfToken), maxAge],
    );
    await pool.query("UPDATE admin_users SET last_login_at = now() WHERE id = $1", [row.id]);
    setAuthCookies(response, sessionToken, csrfToken, maxAge);
    response.json({ admin: { id: row.id, email: row.email, displayName: row.display_name } });
  });

  api.get("/admin/session", requireAdmin, async (_request, response) => {
    response.setHeader("Cache-Control", "no-store");
    response.json({ admin: response.locals.adminUser });
  });

  const adminRouter = express.Router();
  adminRouter.use(requireAdmin);
  adminRouter.use((request, response, next) => {
    if (["POST", "PUT", "PATCH", "DELETE"].includes(request.method)) {
      requireCsrf(request, response, next);
      return;
    }
    next();
  });
  adminRouter.use((_request, response, next) => {
    response.setHeader("Cache-Control", "no-store");
    next();
  });

  adminRouter.delete("/session", async (_request, response) => {
    const session = response.locals.adminSession as { id: string };
    await pool.query("UPDATE admin_sessions SET revoked_at = now() WHERE id = $1", [session.id]);
    clearAuthCookies(response);
    response.status(204).end();
  });

  adminRouter.get("/categories", async (_request, response) => {
    const result = await pool.query(
      `SELECT c.id, c.slug, c.name, c.description, c.icon,
              c.sort_order AS "sortOrder", c.is_active AS "isActive",
              COUNT(g.id)::int AS "gameCount"
       FROM categories c
       LEFT JOIN games g ON g.category_id = c.id
       GROUP BY c.id
       ORDER BY c.sort_order, c.slug`,
    );
    response.json({ categories: result.rows });
  });

  adminRouter.get("/games", async (request, response) => {
    const search = typeof request.query.q === "string" ? request.query.q.normalize("NFC").trim() : "";
    const category = typeof request.query.category === "string" ? request.query.category.trim() : "";
    const status = typeof request.query.status === "string" ? request.query.status.trim() : "";
    const packageType = typeof request.query.packageType === "string" ? request.query.packageType.trim() : "";
    const tag = typeof request.query.tag === "string" ? request.query.tag.trim() : "";
    const pageRaw = Number(request.query.page ?? 1);
    const limitRaw = Number(request.query.limit ?? 50);
    const page = Number.isFinite(pageRaw) ? Math.max(1, Math.floor(pageRaw)) : 1;
    const limit = Number.isFinite(limitRaw) ? Math.min(100, Math.max(1, Math.floor(limitRaw))) : 50;
    const offset = (page - 1) * limit;

    const values: unknown[] = [];
    const clauses: string[] = [];
    if (search) {
      values.push(`%${search}%`);
      clauses.push(`(g.slug ILIKE $${values.length} OR g.title::text ILIKE $${values.length})`);
    }
    if (category) {
      values.push(category);
      clauses.push(`c.slug = $${values.length}`);
    }
    if (status) {
      values.push(status);
      clauses.push(`g.status = $${values.length}`);
    }
    if (packageType) {
      values.push(packageType);
      clauses.push(`g.package_type = $${values.length}`);
    }
    if (tag) {
      values.push(tag);
      clauses.push(`EXISTS (SELECT 1 FROM game_tags gt JOIN tags t ON t.id = gt.tag_id WHERE gt.game_id = g.id AND t.slug = $${values.length})`);
    }
    const where = clauses.length ? ` WHERE ${clauses.join(" AND ")}` : "";

    const countResult = await pool.query<{ total: number }>(
      `SELECT COUNT(*)::int AS total FROM games g JOIN categories c ON c.id = g.category_id${where}`,
      values,
    );
    values.push(limit, offset);
    const sql = `
      SELECT g.id, g.slug, g.title, g.short_description AS "shortDescription",
             g.description, g.instructions, g.tags, g.category_id AS "categoryId",
             g.entry_path AS "entryPath", g.status, g.validated_at AS "validatedAt",
             g.updated_at AS "updatedAt", g.active_revision_id AS "activeRevisionId",
             g.package_type AS "packageType", g.featured, g.featured_order AS "featuredOrder",
             g.difficulty, g.avg_session_minutes AS "avgSessionMinutes",
             g.thumbnail_path AS "thumbnailPath", g.preview_video_path AS "previewVideoPath",
             c.slug AS "categorySlug", c.name AS "categoryName"
      FROM games g JOIN categories c ON c.id = g.category_id
      ${where}
      ORDER BY g.updated_at DESC, g.slug
      LIMIT $${values.length - 1} OFFSET $${values.length}
    `;
    const result = await pool.query(sql, values);
    response.json({
      games: result.rows,
      total: countResult.rows[0]?.total ?? 0,
      page,
      limit,
    });
  });

  adminRouter.post(
    "/games/:id/assets",
    gameUploadLimit,
    express.raw({
      type: ["application/zip", "application/x-zip-compressed"],
      limit: MAX_GAME_ARCHIVE_BYTES,
    }),
    async (request, response) => {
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

      let staged;
      try {
        staged = await stageGamePackage(request.body, gameAssetStorage);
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
        contentHash: staged.contentHash,
        expandedSize: staged.expandedSize,
        fileCount: staged.manifest.files.length,
      });
      response.status(201).json({
        assetId: staged.id,
        entryPath: staged.entryPath,
      });
    },
  );

  adminRouter.post(
    "/games/:id/assets/single",
    gameUploadLimit,
    express.raw({
      type: ["text/html", "application/xhtml+xml"],
      limit: MAX_SINGLE_HTML_BYTES,
    }),
    async (request, response) => {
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
        sendError(response, 400, "INVALID_GAME_PACKAGE", "Upload a single HTML5 game file.");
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

      let staged;
      try {
        staged = await stageSingleHtmlPackage(request.body, gameAssetStorage);
      } catch (error) {
        if (error instanceof GamePackageError) {
          response.status(400).json({
            code: "INVALID_GAME_PACKAGE",
            message: error.message,
            requestId: response.locals.requestId,
            ...(error.report ? { validationReport: error.report } : {}),
          });
          return;
        }
        throw error;
      }
      const admin = response.locals.adminUser as AdminIdentity;
      try {
        await pool.query(
          `INSERT INTO game_assets
            (id, game_id, object_key, entry_path, content_hash, compressed_size,
             expanded_size, file_count, asset_manifest, package_type, validation_report, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, 1, $8::jsonb, 'single_html', $9::jsonb, $10)`,
          [
            staged.id,
            gameId.data,
            `packages/${staged.id}`,
            staged.entryPath,
            staged.contentHash,
            staged.size,
            staged.size,
            JSON.stringify({ version: 1, entry: "index.html", files: [{ path: "index.html", size: staged.size, sha256: staged.contentHash }] }),
            JSON.stringify(staged.report),
            admin.id,
          ],
        );
      } catch (error) {
        await discardStagedGamePackage(gameAssetStorage, staged.id);
        throw error;
      }
      await audit(admin, "game.single_html_staged", "game", gameId.data, {
        assetId: staged.id,
        contentHash: staged.contentHash,
        size: staged.size,
      });
      response.status(201).json({
        assetId: staged.id,
        entryPath: staged.entryPath,
        validationReport: staged.report,
      });
    },
  );

  adminRouter.post("/games", async (request, response) => {
    const parsed = GameInput.safeParse(request.body);
    if (!parsed.success) {
      sendError(response, 400, "VALIDATION_FAILED", "Check the game details and try again.");
      return;
    }
    const game = parsed.data;
    for (const candidatePath of [game.thumbnailPath, game.previewVideoPath]) {
      const parsedRef = parseMediaReference(candidatePath);
      if (parsedRef?.visibility === "draft") {
        sendError(response, 400, "VALIDATION_FAILED", "Draft media must belong to an existing game.");
        return;
      }
    }
    const admin = response.locals.adminUser as AdminIdentity;
    const packageType = game.packageType ?? (isSingleHtmlEntryPath(game.entryPath) ? "single_html" : "zip_bundle");
    let result;
    try {
      result = await pool.query<{ id: string }>(
        `INSERT INTO games
          (slug, title, short_description, description, instructions, tags, category_id, entry_path,
           package_type, aspect_ratio, orientation, inputs, languages, difficulty,
           avg_session_minutes, featured, featured_order, thumbnail_path, preview_video_path)
         VALUES ($1, $2::jsonb, $3::jsonb, $4::jsonb, $5::jsonb, $6::jsonb, $7, $8,
                 $9, $10, $11, $12::jsonb, $13::jsonb, $14, $15, $16, $17, $18, $19)
         RETURNING id`,
        [
          game.slug,
          JSON.stringify(game.title),
          JSON.stringify(game.shortDescription),
          JSON.stringify(game.description),
          JSON.stringify(game.instructions),
          JSON.stringify(game.tags),
          game.categoryId,
          game.entryPath,
          packageType,
          game.aspectRatio ?? (packageType === "single_html" ? "3:4" : "16:9"),
          game.orientation ?? (packageType === "single_html" ? "portrait" : "landscape"),
          JSON.stringify(game.inputs ?? ["keyboard", "mouse", "touch"]),
          JSON.stringify(game.languages ?? ["en", "bn"]),
          game.difficulty ?? null,
          game.avgSessionMinutes ?? null,
          game.featured ?? false,
          game.featuredOrder ?? 0,
          game.thumbnailPath ?? null,
          game.previewVideoPath ?? null,
        ],
      );
    } catch (error) {
      if (isUniqueViolation(error)) {
        sendError(
          response,
          409,
          "DUPLICATE_SLUG",
          `A game with slug "${game.slug}" already exists. Choose a different slug or edit the existing game.`,
        );
        return;
      }
      throw error;
    }
    const id = result.rows[0]?.id;
    if (!id) throw new Error("Game creation returned no id");
    await syncGameTags(pool, id, game.tags);
    await audit(admin, "game.created", "game", id, { slug: game.slug });
    response.status(201).json({ id, status: "draft" });
  });

  adminRouter.get("/games/:id/preview", async (request, response) => {
    const result = await pool.query(
      `SELECT g.id, g.slug, g.title, g.short_description AS "shortDescription",
              g.description, g.instructions, g.tags, g.entry_path AS "entryPath",
              g.thumbnail_path AS "thumbnailPath", g.preview_video_path AS "previewVideoPath",
              g.status, c.name AS category
       FROM games g JOIN categories c ON c.id = g.category_id WHERE g.id = $1`,
      [request.params.id],
    );
    const game = result.rows[0];
    if (!game) {
      sendError(response, 404, "NOT_FOUND", "The draft is not available.");
      return;
    }
    const assetId = getGamePackageId(game.entryPath);
    if (!assetId) {
      response.json({ game });
      return;
    }
    if (!config.GAME_PREVIEW_TOKEN_SECRET) {
      sendError(response, 503, "GAME_PREVIEW_UNAVAILABLE", "Private game preview is not configured.");
      return;
    }
    const asset = await pool.query(
      "SELECT 1 FROM game_assets WHERE id = $1 AND game_id = $2",
      [assetId, game.id],
    );
    if (!asset.rowCount) {
      sendError(response, 404, "NOT_FOUND", "The draft asset is not available.");
      return;
    }
    response.json({
      game,
      previewToken: createGamePreviewToken(assetId, config.GAME_PREVIEW_TOKEN_SECRET),
    });
  });

  adminRouter.patch("/games/:id", async (request, response) => {
    const parsed = GameInput.safeParse(request.body);
    if (!parsed.success) {
      sendError(response, 400, "VALIDATION_FAILED", "Check the game details and try again.");
      return;
    }
    const game = parsed.data;
    let hasOwnDraftMedia = false;
    for (const candidatePath of [game.thumbnailPath, game.previewVideoPath]) {
      const parsedRef = parseMediaReference(candidatePath);
      if (parsedRef?.visibility === "draft") {
        if (parsedRef.gameId !== request.params.id) {
          sendError(response, 400, "VALIDATION_FAILED", "Draft media must belong to this game.");
          return;
        }
        hasOwnDraftMedia = true;
      }
    }
    if (hasOwnDraftMedia) {
      const statusCheck = await pool.query<{ status: string }>(
        "SELECT status FROM games WHERE id = $1 AND status <> 'archived'",
        [request.params.id],
      );
      if (statusCheck.rows[0]?.status === "published") {
        sendError(response, 400, "VALIDATION_FAILED", "Published games cannot reference private draft media paths.");
        return;
      }
    }
    const admin = response.locals.adminUser as AdminIdentity;
    const packageType = game.packageType ?? (isSingleHtmlEntryPath(game.entryPath) ? "single_html" : "zip_bundle");
    let result;
    try {
      result = await pool.query(
        `UPDATE games
         SET slug = $2, title = $3::jsonb, short_description = $4::jsonb,
             description = $5::jsonb, instructions = $6::jsonb, tags = $7::jsonb,
             category_id = $8, entry_path = $9, package_type = $10,
             aspect_ratio = COALESCE($11, aspect_ratio),
             orientation = COALESCE($12, orientation),
             inputs = COALESCE($13::jsonb, inputs),
             languages = COALESCE($14::jsonb, languages),
             difficulty = COALESCE($15, difficulty),
             avg_session_minutes = COALESCE($16, avg_session_minutes),
             featured = COALESCE($17, featured),
             featured_order = COALESCE($18, featured_order),
             thumbnail_path = COALESCE($19, thumbnail_path),
             preview_video_path = COALESCE($20, preview_video_path),
             validated_at = NULL
         WHERE id = $1 AND status <> 'archived'
         RETURNING id`,
        [
          request.params.id,
          game.slug,
          JSON.stringify(game.title),
          JSON.stringify(game.shortDescription),
          JSON.stringify(game.description),
          JSON.stringify(game.instructions),
          JSON.stringify(game.tags),
          game.categoryId,
          game.entryPath,
          packageType,
          game.aspectRatio ?? null,
          game.orientation ?? null,
          game.inputs ? JSON.stringify(game.inputs) : null,
          game.languages ? JSON.stringify(game.languages) : null,
          game.difficulty ?? null,
          game.avgSessionMinutes ?? null,
          game.featured ?? null,
          game.featuredOrder ?? null,
          game.thumbnailPath ?? null,
          game.previewVideoPath ?? null,
        ],
      );
    } catch (error) {
      if (isUniqueViolation(error)) {
        sendError(
          response,
          409,
          "DUPLICATE_SLUG",
          `A game with slug "${game.slug}" already exists. Choose a different slug or edit the existing game.`,
        );
        return;
      }
      throw error;
    }
    if (!result.rowCount) {
      sendError(response, 404, "NOT_FOUND", "The game is not available.");
      return;
    }
    await syncGameTags(pool, request.params.id!, game.tags);
    await audit(admin, "game.updated", "game", request.params.id!, { slug: game.slug });
    response.json({ updated: true });
  });

  adminRouter.post("/games/:id/validate", async (request, response) => {
    const result = await pool.query<{
      id: string;
      slug: string;
      title: unknown;
      short_description: unknown;
      description: unknown;
      instructions: unknown;
      tags: unknown;
      category_id: string;
      entry_path: string;
    }>("SELECT * FROM games WHERE id = $1 AND status <> 'archived'", [request.params.id]);
    const game = result.rows[0];
    if (!game) {
      sendError(response, 404, "NOT_FOUND", "The game is not available.");
      return;
    }
    const parsed = GameInput.safeParse({
      slug: game.slug,
      title: game.title,
      shortDescription: game.short_description,
      description: game.description,
      instructions: game.instructions,
      tags: game.tags,
      categoryId: game.category_id,
      entryPath: game.entry_path,
    });
    const category = await pool.query("SELECT 1 FROM categories WHERE id = $1 AND is_active = true", [game.category_id]);
    const assetId = getGamePackageId(game.entry_path);
    const asset = assetId
      ? await pool.query(
        "SELECT 1 FROM game_assets WHERE id = $1 AND game_id = $2",
        [assetId, game.id],
      )
      : null;
    if (
      !parsed.success ||
      !category.rowCount ||
      !isValidGameEntryPath(game.entry_path) ||
      (assetId !== null && !asset?.rowCount)
    ) {
      sendError(response, 422, "GAME_NOT_READY", "This game needs valid metadata and a supported game build.");
      return;
    }
    await pool.query("UPDATE games SET validated_at = now() WHERE id = $1", [game.id]);
    await audit(response.locals.adminUser as AdminIdentity, "game.validated", "game", game.id, { slug: game.slug });
    response.json({ valid: true });
  });

  adminRouter.post("/games/:id/publish", async (request, response) => {
    const client = await pool.connect();
    const admin = response.locals.adminUser as AdminIdentity;
    let newlyPublishedAssetId: string | undefined;
    let newlyPublishedMediaIds: string[] = [];
    try {
      await client.query("BEGIN");
      const result = await client.query<{
        id: string;
        slug: string;
        title: unknown;
        short_description: unknown;
        description: unknown;
        instructions: unknown;
        tags: unknown;
        category_id: string;
        entry_path: string;
        thumbnail_path: string | null;
        preview_video_path: string | null;
        validated_at: Date | null;
      }>("SELECT * FROM games WHERE id = $1 FOR UPDATE", [request.params.id]);
      const game = result.rows[0];
      if (!game || !game.validated_at || !isValidGameEntryPath(game.entry_path)) {
        await client.query("ROLLBACK");
        sendError(response, 409, "GAME_NOT_VALIDATED", "Validate this game before publishing.");
        return;
      }
      const assetId = getGamePackageId(game.entry_path);
      if (assetId) {
        const asset = await client.query(
          `SELECT 1 FROM game_assets
           WHERE id = $1 AND game_id = $2 AND status IN ('staged', 'published')
           FOR UPDATE`,
          [assetId, game.id],
        );
        if (!asset.rowCount) {
          await client.query("ROLLBACK");
          sendError(response, 409, "GAME_ASSET_NOT_STAGED", "Upload and validate this game's package before publishing.");
          return;
        }
        if (await publishGamePackage(gameAssetStorage, assetId)) {
          newlyPublishedAssetId = assetId;
        }
      }
      const mediaPromotion = await promoteMediaForPublish(
        gameAssetStorage,
        game.thumbnail_path,
        game.preview_video_path,
      );
      newlyPublishedMediaIds = mediaPromotion.newlyPublishedMediaIds;
      const max = await client.query<{ next_revision: number }>(
        "SELECT COALESCE(max(revision_number), 0) + 1 AS next_revision FROM game_revisions WHERE game_id = $1",
        [game.id],
      );
      const snapshot = {
        title: game.title,
        shortDescription: game.short_description,
        description: game.description,
        instructions: game.instructions,
        tags: game.tags,
        categoryId: game.category_id,
        thumbnailPath: mediaPromotion.nextThumbnailPath,
        previewVideoPath: mediaPromotion.nextPreviewVideoPath,
      };
      const contentHash = sha256(JSON.stringify({ snapshot, entryPath: game.entry_path }));
      const revision = await client.query<{ id: string }>(
        `INSERT INTO game_revisions
          (game_id, revision_number, metadata_snapshot, entry_path, content_hash, created_by, asset_id)
         VALUES ($1, $2, $3::jsonb, $4, $5, $6, $7) RETURNING id`,
        [game.id, max.rows[0]?.next_revision ?? 1, JSON.stringify(snapshot), game.entry_path, contentHash, admin.id, assetId],
      );
      const revisionId = revision.rows[0]?.id;
      if (!revisionId) throw new Error("Revision creation returned no id");
      await client.query(
        `UPDATE games SET active_revision_id = $2, status = 'published',
          thumbnail_path = $3,
          preview_video_path = $4,
          published_at = COALESCE(published_at, now()) WHERE id = $1`,
        [game.id, revisionId, mediaPromotion.nextThumbnailPath, mediaPromotion.nextPreviewVideoPath],
      );
      if (assetId) {
        await client.query("UPDATE game_assets SET status = 'published' WHERE id = $1", [assetId]);
      }
      await client.query(
        `INSERT INTO admin_audit_events (admin_user_id, action, target_type, target_id, metadata)
         VALUES ($1, 'game.published', 'game', $2, $3::jsonb)`,
        [admin.id, game.id, JSON.stringify({ slug: game.slug, revisionId })],
      );
      await client.query("COMMIT");
      response.json({ published: true, revisionId });
    } catch (error) {
      await client.query("ROLLBACK");
      if (newlyPublishedAssetId) {
        try {
          await unpublishGamePackage(gameAssetStorage, newlyPublishedAssetId);
        } catch {
          console.error(JSON.stringify({
            event: "game_asset_publish_cleanup_failure",
            assetId: newlyPublishedAssetId,
          }));
        }
      }
      for (const mediaId of newlyPublishedMediaIds) {
        try {
          await gameAssetStorage.unpublishPackage(mediaId);
        } catch {
          console.error(JSON.stringify({
            event: "game_media_publish_cleanup_failure",
            mediaId,
          }));
        }
      }
      throw error;
    } finally {
      client.release();
    }
  });

  adminRouter.post("/games/:id/unpublish", async (request, response) => {
    const admin = response.locals.adminUser as AdminIdentity;
    const transition = await transitionGameToNonPublished({
      pool,
      storage: gameAssetStorage,
      gameId: request.params.id!,
      targetStatus: "unpublished",
      requireCurrentlyPublished: true,
      auditAction: "game.unpublished",
      adminUserId: admin.id,
      auditMetadata: (slug) => ({ slug }),
    });
    if (transition.outcome !== "ok") {
      sendError(response, 409, "NOT_PUBLISHED", "This game is not currently published.");
      return;
    }
    response.json({ unpublished: true });
  });

  adminRouter.get("/games/:id/revisions", async (request, response) => {
    const result = await pool.query(
      `SELECT id, revision_number, entry_path, content_hash, created_at
       FROM game_revisions WHERE game_id = $1 ORDER BY revision_number DESC`,
      [request.params.id],
    );
    response.json({ revisions: result.rows });
  });

  adminRouter.post("/games/:id/rollback", async (request, response) => {
    const body = z.object({ revisionId: z.string().uuid() }).safeParse(request.body);
    if (!body.success) {
      sendError(response, 400, "VALIDATION_FAILED", "Choose a valid revision.");
      return;
    }
    const admin = response.locals.adminUser as AdminIdentity;
    const client = await pool.connect();
    let newlyPublishedAssetId: string | undefined;
    let newlyPublishedMediaIds: string[] = [];
    let committed = false;

    try {
      await client.query("BEGIN");
      const currentGameRes = await client.query<{
        id: string;
        thumbnail_path: string | null;
        preview_video_path: string | null;
      }>(
        "SELECT id, thumbnail_path, preview_video_path FROM games WHERE id = $1 FOR UPDATE",
        [request.params.id],
      );
      const currentGame = currentGameRes.rows[0];
      const revision = await client.query<{
        id: string;
        asset_id: string | null;
        metadata_snapshot: Record<string, unknown> | null;
      }>(
        "SELECT id, asset_id, metadata_snapshot FROM game_revisions WHERE game_id = $1 AND id = $2",
        [request.params.id, body.data.revisionId],
      );
      const targetRevision = revision.rows[0];
      if (!currentGame || !targetRevision) {
        await client.query("ROLLBACK");
        sendError(response, 404, "REVISION_NOT_FOUND", "That revision does not belong to this game.");
        return;
      }

      const snapshot = targetRevision.metadata_snapshot ?? {};
      const hasSnapThumb = Object.prototype.hasOwnProperty.call(snapshot, "thumbnailPath");
      const hasSnapVideo = Object.prototype.hasOwnProperty.call(snapshot, "previewVideoPath");
      const candidateThumb = hasSnapThumb
        ? (typeof snapshot.thumbnailPath === "string" ? snapshot.thumbnailPath : null)
        : currentGame.thumbnail_path;
      const candidateVideo = hasSnapVideo
        ? (typeof snapshot.previewVideoPath === "string" ? snapshot.previewVideoPath : null)
        : currentGame.preview_video_path;

      if (targetRevision.asset_id) {
        const asset = await client.query(
          "SELECT 1 FROM game_assets WHERE id = $1 AND game_id = $2 FOR UPDATE",
          [targetRevision.asset_id, request.params.id],
        );
        if (!asset.rowCount) {
          await client.query("ROLLBACK");
          sendError(response, 409, "REVISION_ASSET_MISSING", "This revision's game package is unavailable.");
          return;
        }
        if (await publishGamePackage(gameAssetStorage, targetRevision.asset_id)) {
          newlyPublishedAssetId = targetRevision.asset_id;
        }
        await client.query("UPDATE game_assets SET status = 'published' WHERE id = $1", [targetRevision.asset_id]);
      }

      const mediaPromotion = await promoteMediaForPublish(gameAssetStorage, candidateThumb, candidateVideo);
      newlyPublishedMediaIds = mediaPromotion.newlyPublishedMediaIds;
      const result = await client.query<{ slug: string }>(
        `UPDATE games
         SET active_revision_id = $2,
             status = 'published',
             thumbnail_path = $3,
             preview_video_path = $4
         WHERE id = $1 RETURNING slug`,
        [request.params.id, targetRevision.id, mediaPromotion.nextThumbnailPath, mediaPromotion.nextPreviewVideoPath],
      );
      const game = result.rows[0];
      if (!game) {
        throw new Error("Rollback target game disappeared during locked transaction");
      }
      await client.query(
        `INSERT INTO admin_audit_events (admin_user_id, action, target_type, target_id, metadata)
         VALUES ($1, 'game.rolled_back', 'game', $2, $3::jsonb)`,
        [admin.id, request.params.id!, JSON.stringify({ slug: game.slug })],
      );
      await client.query("COMMIT");
      committed = true;
      response.json({ rolledBack: true, revisionId: body.data.revisionId });
    } catch (error) {
      if (!committed) {
        await client.query("ROLLBACK").catch(() => {});
        if (newlyPublishedAssetId) {
          await unpublishGamePackage(gameAssetStorage, newlyPublishedAssetId).catch(() => {});
        }
        for (const mediaId of newlyPublishedMediaIds) {
          await gameAssetStorage.unpublishPackage(mediaId).catch(() => {});
        }
      }
      throw error;
    } finally {
      client.release();
    }
  });

  registerAdminCatalogRoutes({
    adminRouter,
    pool,
    gameAssetStorage,
    sendError,
    audit,
  });

  registerAdminStudioRoutes({
    adminRouter,
    pool,
    gameAssetStorage,
    gameUploadLimit,
    config,
    sendError,
    audit,
  });

  api.get("/thumbnails/:id/:filename", async (request, response) => {
    const id = z.string().uuid().safeParse(request.params.id);
    const filename = z.string().regex(THUMBNAIL_FILENAME_REGEX).safeParse(request.params.filename);
    if (!id.success || !filename.success) {
      response.status(404).end();
      return;
    }
    await serveStorageMedia({
      request,
      response,
      storage: gameAssetStorage,
      scope: "published",
      id: id.data,
      filename: filename.data,
      cacheControl: "public, max-age=31536000, immutable",
    });
  });

  api.get("/preview-videos/:id/:filename", async (request, response) => {
    const id = z.string().uuid().safeParse(request.params.id);
    const filename = z.string().regex(PREVIEW_VIDEO_FILENAME_REGEX).safeParse(request.params.filename);
    if (!id.success || !filename.success) {
      response.status(404).end();
      return;
    }
    await serveStorageMedia({
      request,
      response,
      storage: gameAssetStorage,
      scope: "published",
      id: id.data,
      filename: filename.data,
      cacheControl: "public, max-age=31536000, immutable",
    });
  });

  api.use("/admin", adminRouter);
  app.use("/api/v1", api);

  const errorHandler: ErrorRequestHandler = (error, _request, response, _next) => {
    void _next;
    const requestId = response.locals.requestId;
    const code = error instanceof Error ? error.name : "UnknownError";
    console.error(JSON.stringify({ event: "api_error", requestId, code }));
    if (typeof error === "object" && error !== null && "status" in error) {
      if (error.status === 413) {
        sendError(response, 413, "REQUEST_TOO_LARGE", "The request exceeds the allowed size.");
        return;
      }
      if (error.status === 400) {
        sendError(response, 400, "INVALID_REQUEST_BODY", "The request body is not valid.");
        return;
      }
    }
    sendError(response, 500, "INTERNAL_ERROR", "The request could not be completed.");
  };
  app.use(errorHandler);

  return app;
}
