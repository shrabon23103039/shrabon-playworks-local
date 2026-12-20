import type express from "express";
import type { Pool, PoolClient } from "pg";
import { z } from "zod";
import {
  discardStagedGamePackage,
  stageSingleHtmlPackage,
  validateSingleHtml,
  type SingleHtmlValidationReport,
} from "./game-assets.js";
import type { GameAssetStorage } from "./game-storage.js";
import { transitionGameToNonPublished } from "./media-lifecycle.js";

export type AdminIdentity = { id: string; email: string; displayName: string };

type Queryable = Pick<Pool, "query"> | Pick<PoolClient, "query">;

const SlugSchema = z.string().trim().min(2).max(64).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);

const BULK_IMPORT_CATEGORY_ALIASES: Readonly<Record<string, string>> = {
  timing: "skill",
  memory: "casual",
  physics: "sports",
  runner: "action",
};

/** Normalizes legacy/raw manifest category names (e.g. Timing -> skill) during bulk import. */
export function normalizeBulkImportCategorySlug(raw: string): string {
  const normalized = raw.trim().toLowerCase();
  return BULK_IMPORT_CATEGORY_ALIASES[normalized] ?? normalized;
}
const LocalizedNameSchema = z.object({
  en: z.string().trim().min(1).max(120),
  bn: z.string().trim().max(120).optional(),
}).strict();
const LocalizedDescriptionSchema = z.object({
  en: z.string().trim().max(1000).optional(),
  bn: z.string().trim().max(1000).optional(),
}).strict();

const CategoryCreateSchema = z.object({
  slug: SlugSchema,
  name: LocalizedNameSchema,
  description: LocalizedDescriptionSchema.optional(),
  icon: z.string().trim().min(1).max(40).regex(/^[a-z0-9-]+$/).default("gamepad-2"),
  sortOrder: z.number().int().min(0).max(9999).default(0),
  isActive: z.boolean().default(true),
}).strict();

const CategoryUpdateSchema = CategoryCreateSchema.partial().refine(
  (value) => Object.keys(value).length > 0,
  "Provide at least one field to update.",
);

const TagCreateSchema = z.object({
  slug: SlugSchema,
  label: LocalizedNameSchema,
}).strict();

const TagUpdateSchema = TagCreateSchema.partial().refine(
  (value) => Object.keys(value).length > 0,
  "Provide at least one field to update.",
);

const GameTagsAssignSchema = z.object({
  tags: z.array(SlugSchema).max(12),
}).strict();

const CollectionCreateSchema = z.object({
  slug: SlugSchema,
  title: LocalizedNameSchema,
  description: LocalizedDescriptionSchema.optional(),
  type: z.enum(["manual", "rule"]),
  ruleTagSlug: SlugSchema.nullable().optional(),
  sortOrder: z.number().int().min(0).max(9999).default(0),
  isActive: z.boolean().default(true),
}).strict().superRefine((value, context) => {
  if (value.type === "rule" && !value.ruleTagSlug) {
    context.addIssue({
      code: "custom",
      path: ["ruleTagSlug"],
      message: "Rule-based collections require ruleTagSlug.",
    });
  }
  if (value.type === "manual" && value.ruleTagSlug) {
    context.addIssue({
      code: "custom",
      path: ["ruleTagSlug"],
      message: "Manual collections cannot set ruleTagSlug.",
    });
  }
});

const CollectionUpdateSchema = z.object({
  slug: SlugSchema.optional(),
  title: LocalizedNameSchema.optional(),
  description: LocalizedDescriptionSchema.optional(),
  type: z.enum(["manual", "rule"]).optional(),
  ruleTagSlug: SlugSchema.nullable().optional(),
  sortOrder: z.number().int().min(0).max(9999).optional(),
  isActive: z.boolean().optional(),
}).strict().refine((value) => Object.keys(value).length > 0, "Provide at least one field to update.");

const CollectionMembersSchema = z.object({
  gameIds: z.array(z.string().uuid()).max(100),
}).strict();

const GameStatusPatchSchema = z.object({
  status: z.enum(["draft", "unpublished", "archived"]),
}).strict();

const GameFeaturedPatchSchema = z.object({
  featured: z.boolean(),
  featuredOrder: z.number().int().min(0).max(9999).optional(),
}).strict();

const BulkImportItemSchema = z.object({
  slug: SlugSchema,
  title: LocalizedNameSchema,
  shortDescription: z.object({
    en: z.string().trim().min(1).max(240),
    bn: z.string().trim().max(240).optional(),
  }).strict(),
  description: z.object({
    en: z.string().trim().min(1).max(4000),
    bn: z.string().trim().max(4000).optional(),
  }).strict(),
  instructions: z.object({
    en: z.string().trim().max(2000).optional(),
    bn: z.string().trim().max(2000).optional(),
  }).strict().optional(),
  categorySlug: z.preprocess(
    (value) => (typeof value === "string" ? normalizeBulkImportCategorySlug(value) : value),
    SlugSchema,
  ),
  tags: z.array(SlugSchema).max(12).default([]),
  difficulty: z.enum(["easy", "medium", "hard"]).optional(),
  avgSessionMinutes: z.number().int().min(1).max(120).optional(),
  html: z.string().min(1),
}).strict();

const BulkImportSchema = z.object({
  dryRun: z.boolean().default(true),
  items: z.array(BulkImportItemSchema).min(1).max(50),
}).strict();

function parsePagination(query: express.Request["query"], defaultLimit = 24): {
  page: number;
  limit: number;
  offset: number;
} {
  const pageRaw = Number(query.page ?? 1);
  const limitRaw = Number(query.limit ?? defaultLimit);
  const page = Number.isFinite(pageRaw) ? Math.max(1, Math.floor(pageRaw)) : 1;
  const limit = Number.isFinite(limitRaw) ? Math.min(100, Math.max(1, Math.floor(limitRaw))) : defaultLimit;
  return { page, limit, offset: (page - 1) * limit };
}

export async function syncGameTags(db: Queryable, gameId: string, tagSlugs: string[]): Promise<void> {
  const uniqueSlugs = [...new Set(tagSlugs.map((slug) => slug.trim().toLowerCase()).filter(Boolean))];
  await db.query("DELETE FROM game_tags WHERE game_id = $1", [gameId]);
  for (const slug of uniqueSlugs) {
    await db.query(
      `INSERT INTO tags (slug, label)
       VALUES ($1, $2::jsonb)
       ON CONFLICT (slug) DO NOTHING`,
      [slug, JSON.stringify({ en: slug, bn: slug })],
    );
  }
  if (uniqueSlugs.length > 0) {
    await db.query(
      `INSERT INTO game_tags (game_id, tag_id)
       SELECT $1, id FROM tags WHERE slug = ANY($2::text[])
       ON CONFLICT (game_id, tag_id) DO NOTHING`,
      [gameId, uniqueSlugs],
    );
  }
  await db.query("UPDATE games SET tags = $2::jsonb WHERE id = $1", [gameId, JSON.stringify(uniqueSlugs)]);
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "23505";
}

export function registerAdminCatalogRoutes(deps: {
  adminRouter: express.Router;
  pool: Pool;
  gameAssetStorage: GameAssetStorage;
  sendError: (response: express.Response, status: number, code: string, message: string) => void;
  audit: (
    admin: AdminIdentity,
    action: string,
    targetType: string,
    targetId: string | null,
    metadata: Record<string, string | number | boolean>,
  ) => Promise<unknown>;
}): void {
  const { adminRouter, pool, gameAssetStorage, sendError, audit } = deps;

  // --- Extended Game Management ---
  adminRouter.get("/games/:id", async (request, response) => {
    const gameId = z.string().uuid().safeParse(request.params.id);
    if (!gameId.success) {
      sendError(response, 400, "INVALID_GAME_ID", "Choose a valid game.");
      return;
    }
    const result = await pool.query(
      `SELECT g.id, g.slug, g.title, g.short_description AS "shortDescription",
              g.description, g.instructions, g.tags, g.category_id AS "categoryId",
              g.entry_path AS "entryPath", g.status, g.validated_at AS "validatedAt",
              g.updated_at AS "updatedAt", g.created_at AS "createdAt",
              g.published_at AS "publishedAt", g.active_revision_id AS "activeRevisionId",
              g.package_type AS "packageType", g.aspect_ratio AS "aspectRatio",
              g.orientation, g.inputs, g.languages, g.difficulty,
              g.avg_session_minutes AS "avgSessionMinutes",
              g.featured, g.featured_order AS "featuredOrder",
              g.thumbnail_path AS "thumbnailPath",
              g.preview_video_path AS "previewVideoPath",
              c.slug AS "categorySlug", c.name AS "categoryName"
       FROM games g
       JOIN categories c ON c.id = g.category_id
       WHERE g.id = $1`,
      [gameId.data],
    );
    const game = result.rows[0];
    if (!game) {
      sendError(response, 404, "NOT_FOUND", "The game is not available.");
      return;
    }
    response.json({ game });
  });

  adminRouter.patch("/games/:id/status", async (request, response) => {
    const gameId = z.string().uuid().safeParse(request.params.id);
    if (!gameId.success) {
      sendError(response, 400, "INVALID_GAME_ID", "Choose a valid game.");
      return;
    }
    const parsed = GameStatusPatchSchema.safeParse(request.body);
    if (!parsed.success) {
      sendError(response, 400, "VALIDATION_FAILED", "Choose a valid game status.");
      return;
    }
    const admin = response.locals.adminUser as AdminIdentity;
    const transition = await transitionGameToNonPublished({
      pool,
      storage: gameAssetStorage,
      gameId: gameId.data,
      targetStatus: parsed.data.status,
      auditAction: "game.status_changed",
      adminUserId: admin.id,
    });
    if (transition.outcome !== "ok") {
      sendError(response, 404, "NOT_FOUND", "The game is not available.");
      return;
    }
    response.json({ updated: true, status: transition.status });
  });

  adminRouter.patch("/games/:id/featured", async (request, response) => {
    const gameId = z.string().uuid().safeParse(request.params.id);
    if (!gameId.success) {
      sendError(response, 400, "INVALID_GAME_ID", "Choose a valid game.");
      return;
    }
    const parsed = GameFeaturedPatchSchema.safeParse(request.body);
    if (!parsed.success) {
      sendError(response, 400, "VALIDATION_FAILED", "Check featured settings and try again.");
      return;
    }
    const result = await pool.query<{ id: string; slug: string; featured: boolean; featured_order: number }>(
      `UPDATE games
       SET featured = $2,
           featured_order = COALESCE($3, featured_order)
       WHERE id = $1
       RETURNING id, slug, featured, featured_order`,
      [gameId.data, parsed.data.featured, parsed.data.featuredOrder ?? null],
    );
    const game = result.rows[0];
    if (!game) {
      sendError(response, 404, "NOT_FOUND", "The game is not available.");
      return;
    }
    await audit(response.locals.adminUser as AdminIdentity, "game.featured_updated", "game", game.id, {
      slug: game.slug,
      featured: game.featured,
      featuredOrder: game.featured_order,
    });
    response.json({ featured: game.featured, featuredOrder: game.featured_order });
  });

  // --- Categories CRUD ---
  adminRouter.post("/categories", async (request, response) => {
    const parsed = CategoryCreateSchema.safeParse(request.body);
    if (!parsed.success) {
      sendError(response, 400, "VALIDATION_FAILED", "Check the category details and try again.");
      return;
    }
    const data = parsed.data;
    try {
      const result = await pool.query<{ id: string }>(
        `INSERT INTO categories (slug, name, description, icon, sort_order, is_active)
         VALUES ($1, $2::jsonb, $3::jsonb, $4, $5, $6)
         RETURNING id`,
        [
          data.slug,
          JSON.stringify(data.name),
          JSON.stringify(data.description ?? {}),
          data.icon,
          data.sortOrder,
          data.isActive,
        ],
      );
      const id = result.rows[0]!.id;
      await audit(response.locals.adminUser as AdminIdentity, "category.created", "category", id, { slug: data.slug });
      response.status(201).json({ id, slug: data.slug });
    } catch (error) {
      if (isUniqueViolation(error)) {
        sendError(response, 409, "SLUG_EXISTS", "A category with this slug already exists.");
        return;
      }
      throw error;
    }
  });

  adminRouter.patch("/categories/:id", async (request, response) => {
    const categoryId = z.string().uuid().safeParse(request.params.id);
    if (!categoryId.success) {
      sendError(response, 400, "INVALID_CATEGORY_ID", "Choose a valid category.");
      return;
    }
    const parsed = CategoryUpdateSchema.safeParse(request.body);
    if (!parsed.success) {
      sendError(response, 400, "VALIDATION_FAILED", "Check the category details and try again.");
      return;
    }
    const data = parsed.data;
    try {
      const result = await pool.query<{ id: string; slug: string }>(
        `UPDATE categories
         SET slug = COALESCE($2, slug),
             name = COALESCE($3::jsonb, name),
             description = COALESCE($4::jsonb, description),
             icon = COALESCE($5, icon),
             sort_order = COALESCE($6, sort_order),
             is_active = COALESCE($7, is_active)
         WHERE id = $1
         RETURNING id, slug`,
        [
          categoryId.data,
          data.slug ?? null,
          data.name ? JSON.stringify(data.name) : null,
          data.description ? JSON.stringify(data.description) : null,
          data.icon ?? null,
          data.sortOrder ?? null,
          data.isActive ?? null,
        ],
      );
      const category = result.rows[0];
      if (!category) {
        sendError(response, 404, "NOT_FOUND", "Category not found.");
        return;
      }
      await audit(response.locals.adminUser as AdminIdentity, "category.updated", "category", category.id, { slug: category.slug });
      response.json({ updated: true });
    } catch (error) {
      if (isUniqueViolation(error)) {
        sendError(response, 409, "SLUG_EXISTS", "A category with this slug already exists.");
        return;
      }
      throw error;
    }
  });

  // --- Tags CRUD & Game Tag Associations ---
  adminRouter.get("/tags", async (request, response) => {
    const search = typeof request.query.q === "string" ? request.query.q.normalize("NFC").trim() : "";
    const { limit } = parsePagination(request.query, 50);
    const values: unknown[] = [];
    let sql = `
      SELECT t.id, t.slug, t.label, t.created_at AS "createdAt",
             COUNT(gt.game_id)::int AS "gameCount"
      FROM tags t
      LEFT JOIN game_tags gt ON gt.tag_id = t.id
    `;
    if (search) {
      values.push(`%${search}%`);
      sql += " WHERE t.slug ILIKE $1 OR t.label::text ILIKE $1";
    }
    values.push(limit);
    sql += ` GROUP BY t.id ORDER BY t.slug LIMIT $${values.length}`;
    const result = await pool.query(sql, values);
    response.json({ tags: result.rows });
  });

  adminRouter.post("/tags", async (request, response) => {
    const parsed = TagCreateSchema.safeParse(request.body);
    if (!parsed.success) {
      sendError(response, 400, "VALIDATION_FAILED", "Check the tag details and try again.");
      return;
    }
    try {
      const result = await pool.query<{ id: string }>(
        "INSERT INTO tags (slug, label) VALUES ($1, $2::jsonb) RETURNING id",
        [parsed.data.slug, JSON.stringify(parsed.data.label)],
      );
      const id = result.rows[0]!.id;
      await audit(response.locals.adminUser as AdminIdentity, "tag.created", "tag", id, { slug: parsed.data.slug });
      response.status(201).json({ id, slug: parsed.data.slug });
    } catch (error) {
      if (isUniqueViolation(error)) {
        sendError(response, 409, "SLUG_EXISTS", "A tag with this slug already exists.");
        return;
      }
      throw error;
    }
  });

  adminRouter.patch("/tags/:id", async (request, response) => {
    const tagId = z.string().uuid().safeParse(request.params.id);
    if (!tagId.success) {
      sendError(response, 400, "INVALID_TAG_ID", "Choose a valid tag.");
      return;
    }
    const parsed = TagUpdateSchema.safeParse(request.body);
    if (!parsed.success) {
      sendError(response, 400, "VALIDATION_FAILED", "Check the tag details and try again.");
      return;
    }
    try {
      const result = await pool.query<{ id: string; slug: string }>(
        `UPDATE tags
         SET slug = COALESCE($2, slug),
             label = COALESCE($3::jsonb, label)
         WHERE id = $1
         RETURNING id, slug`,
        [
          tagId.data,
          parsed.data.slug ?? null,
          parsed.data.label ? JSON.stringify(parsed.data.label) : null,
        ],
      );
      const tag = result.rows[0];
      if (!tag) {
        sendError(response, 404, "NOT_FOUND", "Tag not found.");
        return;
      }
      await audit(response.locals.adminUser as AdminIdentity, "tag.updated", "tag", tag.id, { slug: tag.slug });
      response.json({ updated: true });
    } catch (error) {
      if (isUniqueViolation(error)) {
        sendError(response, 409, "SLUG_EXISTS", "A tag with this slug already exists.");
        return;
      }
      throw error;
    }
  });

  adminRouter.put("/games/:id/tags", async (request, response) => {
    const gameId = z.string().uuid().safeParse(request.params.id);
    if (!gameId.success) {
      sendError(response, 400, "INVALID_GAME_ID", "Choose a valid game.");
      return;
    }
    const parsed = GameTagsAssignSchema.safeParse(request.body);
    if (!parsed.success) {
      sendError(response, 400, "VALIDATION_FAILED", "Provide valid tag slugs.");
      return;
    }
    const exists = await pool.query("SELECT 1 FROM games WHERE id = $1", [gameId.data]);
    if (!exists.rowCount) {
      sendError(response, 404, "NOT_FOUND", "The game is not available.");
      return;
    }
    await syncGameTags(pool, gameId.data, parsed.data.tags);
    await audit(response.locals.adminUser as AdminIdentity, "game.tags_updated", "game", gameId.data, {
      count: parsed.data.tags.length,
    });
    response.json({ updated: true, tags: [...new Set(parsed.data.tags)] });
  });

  adminRouter.delete("/games/:id/tags/:tagId", async (request, response) => {
    const gameId = z.string().uuid().safeParse(request.params.id);
    const tagId = z.string().uuid().safeParse(request.params.tagId);
    if (!gameId.success || !tagId.success) {
      sendError(response, 400, "VALIDATION_FAILED", "Invalid game or tag identifier.");
      return;
    }
    await pool.query("DELETE FROM game_tags WHERE game_id = $1 AND tag_id = $2", [gameId.data, tagId.data]);
    await pool.query(
      `UPDATE games SET tags = COALESCE(
        (SELECT jsonb_agg(t.slug ORDER BY t.slug) FROM game_tags gt JOIN tags t ON t.id = gt.tag_id WHERE gt.game_id = $1),
        '[]'::jsonb
      ) WHERE id = $1`,
      [gameId.data],
    );
    await audit(response.locals.adminUser as AdminIdentity, "game.tag_removed", "game", gameId.data, { tagId: tagId.data });
    response.json({ removed: true });
  });

  // --- Collections CRUD & Manual Members ---
  adminRouter.get("/collections", async (_request, response) => {
    const result = await pool.query(
      `SELECT c.id, c.slug, c.title, c.description, c.type, c.rule_tag_slug AS "ruleTagSlug",
              c.sort_order AS "sortOrder", c.is_active AS "isActive", c.created_at AS "createdAt",
              COUNT(cg.game_id)::int AS "manualMemberCount"
       FROM collections c
       LEFT JOIN collection_games cg ON cg.collection_id = c.id
       GROUP BY c.id
       ORDER BY c.sort_order, c.slug`,
    );
    response.json({ collections: result.rows });
  });

  adminRouter.post("/collections", async (request, response) => {
    const parsed = CollectionCreateSchema.safeParse(request.body);
    if (!parsed.success) {
      sendError(response, 400, "VALIDATION_FAILED", "Check the collection details and rules.");
      return;
    }
    const data = parsed.data;
    try {
      const result = await pool.query<{ id: string }>(
        `INSERT INTO collections (slug, title, description, type, rule_tag_slug, sort_order, is_active)
         VALUES ($1, $2::jsonb, $3::jsonb, $4, $5, $6, $7)
         RETURNING id`,
        [
          data.slug,
          JSON.stringify(data.title),
          JSON.stringify(data.description ?? {}),
          data.type,
          data.type === "rule" ? (data.ruleTagSlug ?? null) : null,
          data.sortOrder,
          data.isActive,
        ],
      );
      const id = result.rows[0]!.id;
      await audit(response.locals.adminUser as AdminIdentity, "collection.created", "collection", id, { slug: data.slug });
      response.status(201).json({ id, slug: data.slug });
    } catch (error) {
      if (isUniqueViolation(error)) {
        sendError(response, 409, "SLUG_EXISTS", "A collection with this slug already exists.");
        return;
      }
      throw error;
    }
  });

  adminRouter.patch("/collections/:id", async (request, response) => {
    const collectionId = z.string().uuid().safeParse(request.params.id);
    if (!collectionId.success) {
      sendError(response, 400, "INVALID_COLLECTION_ID", "Choose a valid collection.");
      return;
    }
    const parsed = CollectionUpdateSchema.safeParse(request.body);
    if (!parsed.success) {
      sendError(response, 400, "VALIDATION_FAILED", "Check the collection details and try again.");
      return;
    }
    const data = parsed.data;
    if (data.type === "rule" && data.ruleTagSlug === null) {
      sendError(response, 400, "VALIDATION_FAILED", "Rule-based collections require ruleTagSlug.");
      return;
    }
    try {
      const result = await pool.query<{ id: string; slug: string }>(
        `UPDATE collections
         SET slug = COALESCE($2, slug),
             title = COALESCE($3::jsonb, title),
             description = COALESCE($4::jsonb, description),
             type = COALESCE($5, type),
             rule_tag_slug = CASE
               WHEN COALESCE($5, type) = 'manual' THEN NULL
               ELSE COALESCE($6, rule_tag_slug)
             END,
             sort_order = COALESCE($7, sort_order),
             is_active = COALESCE($8, is_active)
         WHERE id = $1
         RETURNING id, slug`,
        [
          collectionId.data,
          data.slug ?? null,
          data.title ? JSON.stringify(data.title) : null,
          data.description ? JSON.stringify(data.description) : null,
          data.type ?? null,
          data.ruleTagSlug ?? null,
          data.sortOrder ?? null,
          data.isActive ?? null,
        ],
      );
      const collection = result.rows[0];
      if (!collection) {
        sendError(response, 404, "NOT_FOUND", "Collection not found.");
        return;
      }
      await audit(response.locals.adminUser as AdminIdentity, "collection.updated", "collection", collection.id, { slug: collection.slug });
      response.json({ updated: true });
    } catch (error) {
      if (isUniqueViolation(error)) {
        sendError(response, 409, "SLUG_EXISTS", "A collection with this slug already exists.");
        return;
      }
      throw error;
    }
  });

  adminRouter.get("/collections/:id/games", async (request, response) => {
    const collectionId = z.string().uuid().safeParse(request.params.id);
    if (!collectionId.success) {
      sendError(response, 400, "INVALID_COLLECTION_ID", "Choose a valid collection.");
      return;
    }
    const colResult = await pool.query<{ id: string }>(
      "SELECT id FROM collections WHERE id = $1",
      [collectionId.data],
    );
    if (!colResult.rowCount) {
      sendError(response, 404, "NOT_FOUND", "Collection not found.");
      return;
    }
    const result = await pool.query(
      `SELECT g.id, g.slug, g.title, g.status, g.category_id AS "categoryId",
              c.slug AS "categorySlug", c.name AS "categoryName",
              cg.position
       FROM collection_games cg
       JOIN games g ON g.id = cg.game_id
       JOIN categories c ON c.id = g.category_id
       WHERE cg.collection_id = $1
       ORDER BY cg.position ASC, g.slug ASC`,
      [collectionId.data],
    );
    response.json({ games: result.rows });
  });

  adminRouter.put("/collections/:id/games", async (request, response) => {
    const collectionId = z.string().uuid().safeParse(request.params.id);
    if (!collectionId.success) {
      sendError(response, 400, "INVALID_COLLECTION_ID", "Choose a valid collection.");
      return;
    }
    const parsed = CollectionMembersSchema.safeParse(request.body);
    if (!parsed.success) {
      sendError(response, 400, "VALIDATION_FAILED", "Provide valid game IDs.");
      return;
    }
    const colResult = await pool.query<{ id: string; type: string; slug: string }>(
      "SELECT id, type, slug FROM collections WHERE id = $1",
      [collectionId.data],
    );
    const collection = colResult.rows[0];
    if (!collection) {
      sendError(response, 404, "NOT_FOUND", "Collection not found.");
      return;
    }
    if (collection.type !== "manual") {
      sendError(response, 409, "COLLECTION_IS_RULE_BASED", "Members can only be manually ordered on manual collections.");
      return;
    }
    const uniqueGameIds = [...new Set(parsed.data.gameIds)];
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("DELETE FROM collection_games WHERE collection_id = $1", [collection.id]);
      for (const [index, gameId] of uniqueGameIds.entries()) {
        await client.query(
          "INSERT INTO collection_games (collection_id, game_id, position) VALUES ($1, $2, $3)",
          [collection.id, gameId, index + 1],
        );
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    await audit(response.locals.adminUser as AdminIdentity, "collection.members_updated", "collection", collection.id, {
      slug: collection.slug,
      count: uniqueGameIds.length,
    });
    response.json({ updated: true, count: uniqueGameIds.length });
  });

  // --- Bulk Import Foundation (Dry-Run & All-or-Nothing Draft Creation) ---
  adminRouter.post("/import/games", async (request, response) => {
    const parsed = BulkImportSchema.safeParse(request.body);
    if (!parsed.success) {
      sendError(response, 400, "VALIDATION_FAILED", "Check the bulk import manifest and try again.");
      return;
    }

    const { dryRun, items } = parsed.data;
    const categoryRows = await pool.query<{ id: string; slug: string }>("SELECT id, slug FROM categories");
    const categoryBySlug = new Map(categoryRows.rows.map((row) => [row.slug, row.id]));
    const existingRows = await pool.query<{ id: string; slug: string }>("SELECT id, slug FROM games");
    const existingBySlug = new Map(existingRows.rows.map((row) => [row.slug, row.id]));

    const seenSlugs = new Set<string>();
    const results: Array<{
      slug: string;
      action: "create" | "update" | "invalid";
      errors: string[];
      warnings: string[];
      report?: SingleHtmlValidationReport;
    }> = [];

    for (const item of items) {
      const errors: string[] = [];
      if (seenSlugs.has(item.slug)) {
        errors.push(`Duplicate slug "${item.slug}" in import batch.`);
      }
      seenSlugs.add(item.slug);
      if (!categoryBySlug.has(item.categorySlug)) {
        errors.push(`Unknown category "${item.categorySlug}".`);
      }
      const report = stageValidationOnly(item.html);
      errors.push(...report.errors);

      const action = errors.length > 0 ? "invalid" : existingBySlug.has(item.slug) ? "update" : "create";
      results.push({ slug: item.slug, action, errors, warnings: report.warnings, report });
    }

    const valid = results.every((row) => row.action !== "invalid");
    const summary = {
      create: results.filter((row) => row.action === "create").length,
      update: results.filter((row) => row.action === "update").length,
      invalid: results.filter((row) => row.action === "invalid").length,
    };

    if (dryRun || !valid) {
      response.status(valid ? 200 : 400).json({ dryRun, valid, summary, results });
      return;
    }

    const admin = response.locals.adminUser as AdminIdentity;
    const stagedIds: string[] = [];
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      for (const item of items) {
        const categoryId = categoryBySlug.get(item.categorySlug)!;
        const htmlBytes = Buffer.from(item.html, "utf8");
        const staged = await stageSingleHtmlPackage(htmlBytes, gameAssetStorage);
        stagedIds.push(staged.id);

        const existingId = existingBySlug.get(item.slug);
        let gameId: string;
        if (existingId) {
          await client.query(
            `UPDATE games
             SET title = $2::jsonb, short_description = $3::jsonb, description = $4::jsonb,
                 instructions = $5::jsonb, category_id = $6, entry_path = $7,
                 package_type = 'single_html', aspect_ratio = '3:4', orientation = 'portrait',
                 difficulty = $8, avg_session_minutes = $9, validated_at = NULL
             WHERE id = $1`,
            [
              existingId,
              JSON.stringify(item.title),
              JSON.stringify(item.shortDescription),
              JSON.stringify(item.description),
              JSON.stringify(item.instructions ?? {}),
              categoryId,
              staged.entryPath,
              item.difficulty ?? null,
              item.avgSessionMinutes ?? null,
            ],
          );
          gameId = existingId;
        } else {
          const inserted = await client.query<{ id: string }>(
            `INSERT INTO games
              (slug, title, short_description, description, instructions, tags, category_id,
               entry_path, status, package_type, aspect_ratio, orientation, difficulty, avg_session_minutes)
             VALUES ($1, $2::jsonb, $3::jsonb, $4::jsonb, $5::jsonb, $6::jsonb, $7, $8,
                     'draft', 'single_html', '3:4', 'portrait', $9, $10)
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
              item.difficulty ?? null,
              item.avgSessionMinutes ?? null,
            ],
          );
          gameId = inserted.rows[0]!.id;
        }

        await client.query(
          `INSERT INTO game_assets
            (id, game_id, object_key, entry_path, content_hash, compressed_size,
             expanded_size, file_count, asset_manifest, package_type, validation_report, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, 1, $8::jsonb, 'single_html', $9::jsonb, $10)`,
          [
            staged.id,
            gameId,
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
        await syncGameTags(client, gameId, item.tags);
      }

      await client.query(
        `INSERT INTO admin_audit_events (admin_user_id, action, target_type, target_id, metadata)
         VALUES ($1, 'game.bulk_imported', 'batch', NULL, $2::jsonb)`,
        [admin.id, JSON.stringify({ count: items.length, create: summary.create, update: summary.update })],
      );
      await client.query("COMMIT");
      response.status(201).json({ dryRun: false, valid: true, summary, results });
    } catch (error) {
      await client.query("ROLLBACK");
      for (const stagedId of stagedIds) {
        await discardStagedGamePackage(gameAssetStorage, stagedId).catch(() => {});
      }
      throw error;
    } finally {
      client.release();
    }
  });

  // --- Revision Detail & Audit Events ---
  adminRouter.get("/games/:id/revisions/:revisionId", async (request, response) => {
    const gameId = z.string().uuid().safeParse(request.params.id);
    const revisionId = z.string().uuid().safeParse(request.params.revisionId);
    if (!gameId.success || !revisionId.success) {
      sendError(response, 400, "VALIDATION_FAILED", "Invalid game or revision identifier.");
      return;
    }
    const result = await pool.query(
      `SELECT id, game_id AS "gameId", revision_number AS "revisionNumber",
              metadata_snapshot AS "metadataSnapshot", entry_path AS "entryPath",
              content_hash AS "contentHash", asset_id AS "assetId",
              created_by AS "createdBy", created_at AS "createdAt"
       FROM game_revisions
       WHERE game_id = $1 AND id = $2`,
      [gameId.data, revisionId.data],
    );
    const revision = result.rows[0];
    if (!revision) {
      sendError(response, 404, "REVISION_NOT_FOUND", "That revision does not belong to this game.");
      return;
    }
    response.json({ revision });
  });

  adminRouter.get("/audit-events", async (request, response) => {
    const { page, limit, offset } = parsePagination(request.query, 25);
    const action = typeof request.query.action === "string" ? request.query.action.trim() : "";
    const targetType = typeof request.query.targetType === "string" ? request.query.targetType.trim() : "";
    const values: unknown[] = [];
    const clauses: string[] = [];

    if (action) {
      values.push(action);
      clauses.push(`e.action = $${values.length}`);
    }
    if (targetType) {
      values.push(targetType);
      clauses.push(`e.target_type = $${values.length}`);
    }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";

    const countResult = await pool.query<{ total: number }>(
      `SELECT COUNT(*)::int AS total FROM admin_audit_events e ${where}`,
      values,
    );
    values.push(limit, offset);
    const rowsResult = await pool.query(
      `SELECT e.id, e.action, e.target_type AS "targetType", e.target_id AS "targetId",
              e.metadata, e.created_at AS "createdAt",
              u.email AS "adminEmail", u.display_name AS "adminDisplayName"
       FROM admin_audit_events e
       LEFT JOIN admin_users u ON u.id = e.admin_user_id
       ${where}
       ORDER BY e.created_at DESC
       LIMIT $${values.length - 1} OFFSET $${values.length}`,
      values,
    );
    response.json({
      events: rowsResult.rows,
      total: countResult.rows[0]?.total ?? 0,
      page,
      limit,
    });
  });
}

function stageValidationOnly(html: string): SingleHtmlValidationReport {
  return validateSingleHtml(Buffer.from(html, "utf8"));
}
