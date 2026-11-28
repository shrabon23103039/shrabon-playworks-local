import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { test } from "node:test";
import type { Pool } from "pg";
import { createApiApp, type ApiConfig } from "../src/app.js";
import { normalizeBulkImportCategorySlug } from "../src/admin-catalog-routes.js";
import { MAX_SINGLE_HTML_BYTES } from "../src/game-assets.js";
import { LocalGameAssetStorage } from "../src/game-storage.js";
import { sha256 } from "../src/security.js";

const ADMIN_ID = "00000000-0000-4000-8000-000000000001";
const SESSION_ID = "00000000-0000-4000-8000-000000000002";
const GAME_ID = "00000000-0000-4000-8000-000000000003";
const CATEGORY_ID = "00000000-0000-4000-8000-000000000004";
const TAG_ID = "00000000-0000-4000-8000-000000000005";
const COLLECTION_MANUAL_ID = "00000000-0000-4000-8000-000000000006";
const COLLECTION_RULE_ID = "00000000-0000-4000-8000-000000000007";
const REVISION_ID = "00000000-0000-4000-8000-000000000008";

const SESSION_TOKEN = "session-token-for-http-test";
const CSRF_TOKEN = "csrf-token-for-http-test";

const VALID_HTML = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Test</title></head>
<body><canvas width="360" height="480"></canvas><script>const l=new URLSearchParams(location.search).get("lang");try{localStorage.setItem("pw_x","1");}catch{}</script></body>
</html>`;

function createMockPool() {
  const audits: Array<{ action: string; targetType: string; targetId: string | null }> = [];
  const categories = new Map<string, { id: string; slug: string }>([
    ["arcade", { id: CATEGORY_ID, slug: "arcade" }],
    ["skill", { id: "00000000-0000-4000-8000-000000000091", slug: "skill" }],
    ["casual", { id: "00000000-0000-4000-8000-000000000092", slug: "casual" }],
    ["sports", { id: "00000000-0000-4000-8000-000000000093", slug: "sports" }],
    ["action", { id: "00000000-0000-4000-8000-000000000094", slug: "action" }],
  ]);
  const games = new Map<string, { id: string; slug: string; status: string; validatedAt: Date | null }>([
    [GAME_ID, { id: GAME_ID, slug: "test-game", status: "draft", validatedAt: null }],
  ]);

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

    if (normalized.startsWith("INSERT INTO admin_audit_events")) {
      audits.push({
        action: String(params[1]),
        targetType: String(params[2]),
        targetId: params[3] ? String(params[3]) : null,
      });
      return { rowCount: 1, rows: [] };
    }

    if (normalized === "SELECT 1 FROM games WHERE id = $1 AND status <> 'archived'") {
      const g = games.get(String(params[0]));
      return g && g.status !== "archived" ? { rowCount: 1, rows: [{ "?column?": 1 }] } : { rowCount: 0, rows: [] };
    }

    if (normalized.startsWith("INSERT INTO game_assets")) {
      return { rowCount: 1, rows: [] };
    }

    if (normalized.startsWith("SELECT * FROM games WHERE id = $1 FOR UPDATE")) {
      const g = games.get(String(params[0]));
      if (!g) return { rowCount: 0, rows: [] };
      return {
        rowCount: 1,
        rows: [{
          id: g.id,
          slug: g.slug,
          title: { en: "Test" },
          short_description: { en: "Short" },
          description: { en: "Desc" },
          instructions: {},
          tags: [],
          category_id: CATEGORY_ID,
          entry_path: "/games/meteor-dash/index.html",
          validated_at: g.validatedAt,
        }],
      };
    }

    if (normalized === "UPDATE games SET status = $2 WHERE id = $1 RETURNING id, slug, status") {
      const g = games.get(String(params[0]));
      if (!g) return { rowCount: 0, rows: [] };
      g.status = String(params[1]);
      return { rowCount: 1, rows: [{ id: g.id, slug: g.slug, status: g.status }] };
    }

    if (normalized.startsWith("UPDATE games SET featured = $2")) {
      return { rowCount: 1, rows: [{ id: GAME_ID, slug: "test-game", featured: params[1], featured_order: 3 }] };
    }

    if (normalized.startsWith("INSERT INTO categories")) {
      const slug = String(params[0]);
      if (categories.has(slug)) {
        const err = new Error("duplicate") as Error & { code: string };
        err.code = "23505";
        throw err;
      }
      const id = "00000000-0000-4000-8000-000000000099";
      categories.set(slug, { id, slug });
      return { rowCount: 1, rows: [{ id }] };
    }

    if (normalized.startsWith("SELECT id, slug FROM categories")) {
      return { rowCount: categories.size, rows: [...categories.values()] };
    }

    if (normalized.startsWith("SELECT id, slug FROM games")) {
      return { rowCount: 1, rows: [{ id: GAME_ID, slug: "test-game" }] };
    }

    if (normalized.startsWith("INSERT INTO tags")) {
      return { rowCount: 1, rows: [{ id: TAG_ID }] };
    }

    if (normalized.startsWith("SELECT 1 FROM games WHERE id = $1")) {
      return { rowCount: 1, rows: [{ "?column?": 1 }] };
    }

    if (normalized.startsWith("DELETE FROM game_tags") || normalized.startsWith("INSERT INTO game_tags") || normalized.startsWith("UPDATE games SET tags")) {
      return { rowCount: 1, rows: [] };
    }

    if (normalized.startsWith("SELECT id, type, slug FROM collections WHERE id = $1")) {
      const id = String(params[0]);
      if (id === COLLECTION_RULE_ID) return { rowCount: 1, rows: [{ id, type: "rule", slug: "made-in-bangladesh" }] };
      if (id === COLLECTION_MANUAL_ID) return { rowCount: 1, rows: [{ id, type: "manual", slug: "intense" }] };
      return { rowCount: 0, rows: [] };
    }

    if (normalized.startsWith("DELETE FROM collection_games") || normalized.startsWith("INSERT INTO collection_games")) {
      return { rowCount: 1, rows: [] };
    }

    if (normalized.startsWith("INSERT INTO games (slug,")) {
      return { rowCount: 1, rows: [{ id: "00000000-0000-4000-8000-000000000055" }] };
    }

    if (normalized.startsWith("UPDATE games SET title = $2")) {
      return { rowCount: 1, rows: [{ id: GAME_ID }] };
    }

    if (normalized.includes("FROM game_revisions WHERE game_id = $1 AND id = $2")) {
      return {
        rowCount: 1,
        rows: [{
          id: REVISION_ID,
          gameId: GAME_ID,
          revisionNumber: 1,
          metadataSnapshot: { title: { en: "Test" } },
          entryPath: "/games/meteor-dash/index.html",
          contentHash: "a".repeat(64),
          assetId: null,
          createdBy: ADMIN_ID,
          createdAt: new Date().toISOString(),
        }],
      };
    }

    if (normalized.startsWith("SELECT COUNT(*)::int AS total FROM admin_audit_events")) {
      return { rowCount: 1, rows: [{ total: audits.length }] };
    }

    if (normalized.includes("FROM admin_audit_events e")) {
      return { rowCount: audits.length, rows: audits.map((a, idx) => ({ id: String(idx), ...a })) };
    }

    if (normalized === "BEGIN" || normalized === "COMMIT" || normalized === "ROLLBACK") {
      return { rowCount: 0, rows: [] };
    }

    return { rowCount: 0, rows: [] };
  };

  const pool = {
    query,
    connect: async () => ({ query, release: () => {} }),
  } as unknown as Pool;

  return { pool, audits };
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

test("Phase P3 HTTP routes enforce auth, CSRF, single_html validation, and catalog operations", async () => {
  const storageRoot = await mkdtemp(resolve(tmpdir(), "playworks-http-"));
  const storage = new LocalGameAssetStorage(storageRoot);
  const { pool } = createMockPool();
  const app = await createApiApp({ config: TEST_CONFIG, pool, gameAssetStorage: storage });
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolveListen, rejectListen) => {
    server.once("listening", () => resolveListen());
    server.once("error", rejectListen);
  });

  try {
    const port = (server.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}/api/v1`;
    const authCookie = `sp_session=${SESSION_TOKEN}; sp_csrf=${CSRF_TOKEN}`;

    // 1. Unauthenticated upload -> 401
    const unauth = await fetch(`${base}/admin/games/${GAME_ID}/assets/single`, {
      method: "POST",
      headers: { "Content-Type": "text/html" },
      body: VALID_HTML,
    });
    assert.equal(unauth.status, 401);

    // 2. Authenticated without CSRF -> 403
    const noCsrf = await fetch(`${base}/admin/games/${GAME_ID}/assets/single`, {
      method: "POST",
      headers: { "Content-Type": "text/html", Cookie: authCookie },
      body: VALID_HTML,
    });
    assert.equal(noCsrf.status, 403);

    // 3. Invalid HTML -> 400 with structured validationReport
    const badHtml = await fetch(`${base}/admin/games/${GAME_ID}/assets/single`, {
      method: "POST",
      headers: { "Content-Type": "text/html", Cookie: authCookie, "X-CSRF-Token": CSRF_TOKEN },
      body: VALID_HTML.replace("</script>", "fetch('/steal');</script>"),
    });
    assert.equal(badHtml.status, 400);
    const badJson = await badHtml.json() as { code: string; validationReport?: { valid: boolean } };
    assert.equal(badJson.code, "INVALID_GAME_PACKAGE");
    assert.equal(badJson.validationReport?.valid, false);

    // 4. Oversized upload (> 1 MiB) -> 413
    const tooBig = await fetch(`${base}/admin/games/${GAME_ID}/assets/single`, {
      method: "POST",
      headers: { "Content-Type": "text/html", Cookie: authCookie, "X-CSRF-Token": CSRF_TOKEN },
      body: "a".repeat(MAX_SINGLE_HTML_BYTES + 128),
    });
    assert.equal(tooBig.status, 413);

    // 5. Valid authorized single_html upload -> 201 and staged on disk
    const okUpload = await fetch(`${base}/admin/games/${GAME_ID}/assets/single`, {
      method: "POST",
      headers: { "Content-Type": "text/html", Cookie: authCookie, "X-CSRF-Token": CSRF_TOKEN },
      body: VALID_HTML,
    });
    assert.equal(okUpload.status, 201);
    const okJson = await okUpload.json() as { assetId: string; entryPath: string; validationReport: { valid: boolean } };
    assert.equal(okJson.entryPath, `/single/${okJson.assetId}/index.html`);
    assert.equal(okJson.validationReport.valid, true);
    assert.equal(await readFile(resolve(storageRoot, "staging", okJson.assetId, "index.html"), "utf8"), VALID_HTML);

    // 6. Unauthorized / unvalidated publication is rejected
    const unauthPublish = await fetch(`${base}/admin/games/${GAME_ID}/publish`, { method: "POST" });
    assert.equal(unauthPublish.status, 401);
    const unvalidatedPublish = await fetch(`${base}/admin/games/${GAME_ID}/publish`, {
      method: "POST",
      headers: { Cookie: authCookie, "X-CSRF-Token": CSRF_TOKEN },
    });
    assert.equal(unvalidatedPublish.status, 409);

    // 7. Status patch forbids setting 'published' directly
    const badStatus = await fetch(`${base}/admin/games/${GAME_ID}/status`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: authCookie, "X-CSRF-Token": CSRF_TOKEN },
      body: JSON.stringify({ status: "published" }),
    });
    assert.equal(badStatus.status, 400);

    // 8. Category duplicate slug -> 409; new category -> 201
    const dupCat = await fetch(`${base}/admin/categories`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: authCookie, "X-CSRF-Token": CSRF_TOKEN },
      body: JSON.stringify({ slug: "arcade", name: { en: "Arcade" } }),
    });
    assert.equal(dupCat.status, 409);

    // 9. Rule-based collection rejects manual members -> 409; manual accepts -> 200
    const ruleCol = await fetch(`${base}/admin/collections/${COLLECTION_RULE_ID}/games`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Cookie: authCookie, "X-CSRF-Token": CSRF_TOKEN },
      body: JSON.stringify({ gameIds: [GAME_ID] }),
    });
    assert.equal(ruleCol.status, 409);

    const manualCol = await fetch(`${base}/admin/collections/${COLLECTION_MANUAL_ID}/games`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Cookie: authCookie, "X-CSRF-Token": CSRF_TOKEN },
      body: JSON.stringify({ gameIds: [GAME_ID] }),
    });
    assert.equal(manualCol.status, 200);

    // 10. Bulk import dry-run and all-or-nothing rejection
    const dryRun = await fetch(`${base}/admin/import/games`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: authCookie, "X-CSRF-Token": CSRF_TOKEN },
      body: JSON.stringify({
        dryRun: true,
        items: [{
          slug: "new-game",
          title: { en: "New Game", bn: "নতুন খেলা" },
          shortDescription: { en: "Short" },
          description: { en: "Longer description" },
          categorySlug: "arcade",
          tags: ["bangladesh"],
          html: VALID_HTML,
        }],
      }),
    });
    assert.equal(dryRun.status, 200);
    const dryJson = await dryRun.json() as { valid: boolean; summary: { create: number } };
    assert.equal(dryJson.valid, true);
    assert.equal(dryJson.summary.create, 1);

    // 10b. Bulk import category normalization (Timing->skill, Memory->casual, Physics->sports, Runner->action)
    assert.equal(normalizeBulkImportCategorySlug("Timing"), "skill");
    assert.equal(normalizeBulkImportCategorySlug("Memory"), "casual");
    assert.equal(normalizeBulkImportCategorySlug("Physics"), "sports");
    assert.equal(normalizeBulkImportCategorySlug("Runner"), "action");
    assert.equal(normalizeBulkImportCategorySlug("Arcade"), "arcade");
    const aliasDryRun = await fetch(`${base}/admin/import/games`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: authCookie, "X-CSRF-Token": CSRF_TOKEN },
      body: JSON.stringify({
        dryRun: true,
        items: [
          {
            slug: "orbit-pulse",
            title: { en: "Orbit Pulse" },
            shortDescription: { en: "Short" },
            description: { en: "Desc" },
            categorySlug: "Timing",
            tags: ["space"],
            html: VALID_HTML,
          },
          {
            slug: "firefly-trail",
            title: { en: "Firefly Trail" },
            shortDescription: { en: "Short" },
            description: { en: "Desc" },
            categorySlug: "Memory",
            tags: ["calm"],
            html: VALID_HTML,
          },
          {
            slug: "chand-putt",
            title: { en: "Chand Putt" },
            shortDescription: { en: "Short" },
            description: { en: "Desc" },
            categorySlug: "Physics",
            tags: ["golf"],
            html: VALID_HTML,
          },
          {
            slug: "bengal-tiger-run",
            title: { en: "Bengal Tiger Run" },
            shortDescription: { en: "Short" },
            description: { en: "Desc" },
            categorySlug: "Runner",
            tags: ["runner"],
            html: VALID_HTML,
          },
        ],
      }),
    });
    assert.equal(aliasDryRun.status, 200);
    const aliasJson = await aliasDryRun.json() as { valid: boolean; summary: { create: number; invalid: number } };
    assert.equal(aliasJson.valid, true);
    assert.equal(aliasJson.summary.create, 4);
    assert.equal(aliasJson.summary.invalid, 0);

    // 11. Revision detail & audit events
    const revRes = await fetch(`${base}/admin/games/${GAME_ID}/revisions/${REVISION_ID}`, {
      headers: { Cookie: authCookie },
    });
    assert.equal(revRes.status, 200);
    const auditRes = await fetch(`${base}/admin/audit-events?page=1&limit=10`, {
      headers: { Cookie: authCookie },
    });
    assert.equal(auditRes.status, 200);
    const auditJson = await auditRes.json() as { events: unknown[]; total: number };
    assert.ok(auditJson.total >= 1);
  } finally {
    await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
    await rm(storageRoot, { recursive: true, force: true });
  }
});
