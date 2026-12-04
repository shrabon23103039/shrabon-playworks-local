import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { ADMIN_BASE_PATH, adminRoutes } from "../src/lib/admin-routes";

const webRoot = resolve(import.meta.dirname, "..");

test("private admin route uses a non-default randomized prefix", () => {
  assert.notEqual(ADMIN_BASE_PATH, "/admin");
  assert.match(ADMIN_BASE_PATH, /^\/studio-[0-9a-f]{16}$/);
  assert.equal(adminRoutes.dashboard(), ADMIN_BASE_PATH);
  assert.equal(adminRoutes.login(), `${ADMIN_BASE_PATH}/login`);
  assert.equal(adminRoutes.games(), `${ADMIN_BASE_PATH}/games`);
  assert.equal(adminRoutes.newGame(), `${ADMIN_BASE_PATH}/games/new`);
  assert.equal(adminRoutes.editGame("abc"), `${ADMIN_BASE_PATH}/games/abc/edit`);
  assert.equal(adminRoutes.previewGame("abc"), `${ADMIN_BASE_PATH}/games/abc/preview`);
  assert.equal(adminRoutes.revisions("abc"), `${ADMIN_BASE_PATH}/games/abc/revisions`);
  assert.equal(adminRoutes.uploadWizard(), `${ADMIN_BASE_PATH}/upload`);
  assert.equal(adminRoutes.bulkImport(), `${ADMIN_BASE_PATH}/import`);
  assert.equal(adminRoutes.categories(), `${ADMIN_BASE_PATH}/categories`);
  assert.equal(adminRoutes.tags(), `${ADMIN_BASE_PATH}/tags`);
  assert.equal(adminRoutes.collections(), `${ADMIN_BASE_PATH}/collections`);
  assert.equal(adminRoutes.auditLog(), `${ADMIN_BASE_PATH}/audit`);
  assert.equal(adminRoutes.media(), `${ADMIN_BASE_PATH}/media`);
  assert.equal(adminRoutes.analytics(), `${ADMIN_BASE_PATH}/analytics`);
  assert.equal(adminRoutes.settings(), `${ADMIN_BASE_PATH}/settings`);
});

test("legacy /admin app routes are removed so Next.js returns 404 and new routes exist", () => {
  assert.equal(existsSync(resolve(webRoot, "src/app/admin")), false);
  const baseDir = resolve(webRoot, `src/app${ADMIN_BASE_PATH}`);
  for (const file of [
    "layout.tsx",
    "page.tsx",
    "login/page.tsx",
    "games/page.tsx",
    "games/new/page.tsx",
    "games/[id]/edit/page.tsx",
    "games/[id]/preview/page.tsx",
    "games/[id]/revisions/page.tsx",
    "upload/page.tsx",
    "import/page.tsx",
    "categories/page.tsx",
    "tags/page.tsx",
    "collections/page.tsx",
    "audit/page.tsx",
    "media/page.tsx",
    "analytics/page.tsx",
    "settings/page.tsx",
  ]) {
    assert.equal(existsSync(resolve(baseDir, file)), true, `Missing ${file}`);
  }
});

test("public navigation and SEO files do not expose the private admin route", () => {
  const siteShell = readFileSync(resolve(webRoot, "src/components/site-shell.tsx"), "utf8");
  assert.equal(siteShell.includes(ADMIN_BASE_PATH), false);
  assert.equal(siteShell.includes("/admin"), false);
  assert.equal(existsSync(resolve(webRoot, "public/robots.txt")), false);
  const robotsTs = readFileSync(resolve(webRoot, "src/app/robots.ts"), "utf8");
  const sitemapTs = readFileSync(resolve(webRoot, "src/app/sitemap.ts"), "utf8");
  assert.equal(robotsTs.includes(ADMIN_BASE_PATH), false);
  assert.equal(robotsTs.includes("/admin"), false);
  assert.equal(sitemapTs.includes(ADMIN_BASE_PATH), false);
  assert.equal(sitemapTs.includes("/admin"), false);
});

test("API server continues enforcing requireAdmin and requireCsrf on /api/v1/admin", () => {
  const apiApp = readFileSync(resolve(webRoot, "../api/src/app.ts"), "utf8");
  assert.equal(apiApp.includes("adminRouter.use(requireAdmin)"), true);
  assert.equal(apiApp.includes("requireCsrf(request, response, next)"), true);
  assert.equal(apiApp.includes('api.use("/admin", adminRouter)'), true);
});
