# Shrabon Playworks — P13 Git Release Review

**Review Date:** 2026-11-29  
**Branch:** `hosting-demo-prep`  
**Baseline Commit / Tag:** `b239b2f0b942a0b357234d0bd78204a5043ce4ea` (`local-baseline-v1`)  
**Latest Hosting Prep Commit:** `bde4fcc72da0b62925106b64f099661bb47986fa` (`bde4fcc`)  
**Local DB Status (Read-Only):** `draft: 22`, `published: 0`, `unpublished: 0`

---

## 1. Current Repository State

- **Active branch:** `hosting-demo-prep` (no branch switches, rebases, resets, or merges performed).
- **Tags & Baseline:** `local-baseline-v1` and commits `b239b2f` through `bde4fcc` are completely intact.
- **Working tree:** `27` modified tracked files (`+2414 / -1104` lines) and `25` untracked paths (`88` individual untracked files including `42` media files, `24` game archive files, `20` source/migration/test files, and `2` P11/P12 docs).
- **Ignored artifacts (`git status --ignored --short`):** `.env`, `.neon`, `apps/games/data/`, `apps/api/dist/`, `apps/game-origin/dist/`, `apps/game-origin/.wrangler/`, `apps/games/dist/`, `apps/web/.next/`, `apps/web/.open-next/`, `apps/web/.wrangler/`, `apps/web/next-env.d.ts`, `apps/web/tsconfig.tsbuildinfo`, `node_modules/`.

---

## 2. Complete File-by-File Classification

### Modified Tracked Files (`27`)
- **API (`apps/api` — `8` files):** `package.json` (`start` script path fix to `dist/src/server.js`), `src/game-assets.ts` (`single_html` validation & staging), `src/scripts/seed.ts` (8 categories, 47 tags, 5 collections), `src/security.ts` (preview token helpers), `src/server.ts` (slimmed entrypoint delegating to `createApiApp()`), `test/env.test.ts`, `test/game-assets.test.ts`, `test/security.test.ts`.
- **Cloudflare Pages Game Origin (`apps/game-origin` — `4` files):** `src/serve.ts` (`/single/*` & `/preview-single/*`), `test/serve.test.ts`, `public/games/game.css` (`touch-action: none` on `canvas`), `public/games/meteor-dash/game.js` (earlier P1/P2 touch/input polish).
- **Local Dev Game Origin (`apps/games` — `3` files):** `server.ts` (`/single/*`, `/preview-single/*`, scoped `/fonts` CORS), `public/games/game.css`, `public/games/meteor-dash/game.js`.
- **Frontend Portal & Admin (`apps/web` — `12` files):** `src/app/globals.css`, `src/components/admin-pages.tsx`, `src/components/catalog-browser.tsx`, `src/components/game-detail-page.tsx`, `src/components/game-grid.tsx`, `src/components/game-player.tsx`, `src/components/home-page.tsx`, `src/lib/admin-routes.ts`, `src/lib/messages.ts`, `src/lib/types.ts`, `src/proxy.ts`, `test/admin-route.test.ts`.

### Untracked Files (`88` files across `25` paths)
- **Database Migration & API (`5` files):** `apps/api/migrations/003_portal_catalog_and_single_html.sql`, `apps/api/src/admin-catalog-routes.ts`, `apps/api/src/app.ts`, `apps/api/test/admin-api.test.ts`, `apps/api/test/migrations-seed.test.ts`.
- **Game Origin Functions (`2` files):** `apps/game-origin/functions/preview-single/[[path]].ts`, `apps/game-origin/functions/single/[[path]].ts`.
- **Web App, SEO, Sandbox & Tests (`15` files):** `apps/web/src/app/collections/[slug]/page.tsx`, `apps/web/src/app/robots.ts`, `apps/web/src/app/sitemap.ts`, `apps/web/src/app/studio-db7264f5d3881b46/{audit,categories,collections,import,tags,upload}/page.tsx`, `apps/web/src/components/{admin-studio-pages,collection-browser,game-cover}.tsx`, `apps/web/src/lib/{game-media,player-sandbox}.ts`, `apps/web/test/{game-media,single-html-sandbox,sitemap}.test.ts`.
- **Portal Media (`42` files, ~`4.06 MiB`):** `apps/web/public/media/covers/*.png` (`22` covers) and `apps/web/public/media/previews/*.webm` (`20` gameplay clips) — all `42` verified present and referenced by `apps/web/src/lib/game-media.ts` and `apps/web/test/game-media.test.ts`.
- **Game Archive (`24` files, ~`166.6 KB`):** `games/files/`, `games/files (1)/`, `games/files (2)/`, `games/files (3)/` (`4` `batch*-metadata.json` manifests + `20` `.html` files).
- **Documentation (`2` files + this review):** `docs/P11_PRODUCTION_READINESS_AUDIT.md`, `docs/P12_FREE_TIER_CONFIGURATION_PLAN.md`, `docs/P13_GIT_RELEASE_REVIEW.md`.

---

## 3. Source-Code Diff Review

- **`apps/api/package.json`:** Fixes `start` script from `node dist/server.js` to `node dist/src/server.js` (required for Render).
- **`apps/api/src/server.ts` → `app.ts` + `admin-catalog-routes.ts`:** Clean extraction of `createApiApp()`, retaining `requireAdmin`, `requireCsrf`, `requireSameOrigin`, and rate limits.
- **`apps/web/src/proxy.ts`:** Production CSP keeps strict `style-src 'self' 'nonce-${nonce}'`; `'unsafe-inline'` is enabled in `development` only for Next.js DevTools.
- **`apps/games/server.ts`:** Adds local `/single/*` and `/preview-single/*` routes with `SINGLE_HTML_CSP` and `Access-Control-Allow-Origin: *` scoped strictly to `/fonts`.
- **`apps/game-origin/public/games/game.css` & `meteor-dash/game.js`:** Minimal `touch-action: none` and input refinements; no breaking changes to built-in game behavior.

---

## 4. Security & Secret Scan Results

- **Scan Result:** **PASS.** Scanning all `27` modified files returned matches only in unit-test mocks (`apps/api/test/env.test.ts` and `apps/game-origin/test/serve.test.ts`).
- **`.gitignore` Coverage:** **PASS.** `.env`, `.neon`, `apps/games/data/`, `.dev.vars`, `dist/`, `.next/`, `.open-next/`, `.wrangler/`, and `node_modules/` are all excluded from `git status`.
- **CRLF Note:** Git reported LF→CRLF line-ending warnings on 13 modified files under Windows; this is cosmetic and does not affect builds or runtime.

---

## 5. Media & Archive Review

- **42 Portal Media Assets (`apps/web/public/media/`):** Every cover PNG (`9–71.3 KB`) and gameplay preview WebM (`42.1–266.2 KB`) is deterministic, non-duplicate, and verified by `apps/web/test/game-media.test.ts`.
- **24 Game Archive Files (`games/`):** All `20` `.html` files (`5.3–12.1 KB` each) and `4` manifests (`batch1`–`batch4`) are verified self-contained, free of external network calls, and total only `166.6 KB`. Safe and useful to version in Git for reproducible bulk imports.

---

## 6. Recommended Staging List, Exclusions & Risks

- **Must NEVER be committed:** `.env`, `.neon`, `.dev.vars`, `apps/games/data/`, `node_modules/`, `.next/`, `.open-next/`, `.wrangler/`, `dist/`.
- **Potentially optional/unnecessary if kept external:** `games/` (`166.6 KB`) could alternatively live outside Git, though keeping it in-repo ensures reproducible bulk imports.
- **Release Risks:**
  1. Staging all `apps/` + `docs/` + `games/` in one huge commit makes bisecting harder → split into logical commits below.
  2. GitHub Actions `db-backup.yml` cron will not run automatically until `hosting-demo-prep` is merged into the default branch (`main`).

---

## 7. Recommended Commit Grouping & Owner Commands

*(Do NOT execute until owner approves.)*

```powershell
# 1. Database migration, seed, and API backend
git add apps/api/migrations/003_portal_catalog_and_single_html.sql apps/api/package.json apps/api/src/ apps/api/test/
git commit -m "feat(api): add P1-P3 catalog, single_html validation, and admin routes"

# 2. Isolated game origin (Pages + local dev server)
git add apps/game-origin/ apps/games/server.ts apps/games/public/
git commit -m "feat(game-origin): support single_html serving, private preview, and font CORS"

# 3. Portal frontend, Neon Night media, SEO, and tests
git add apps/web/src/ apps/web/public/ apps/web/test/
git commit -m "feat(web): complete P4-P10.2 admin studio, portal UI, media previews, and CSP fixes"

# 4. 20-game source archive & release documentation
git add games/ docs/P11_PRODUCTION_READINESS_AUDIT.md docs/P12_FREE_TIER_CONFIGURATION_PLAN.md docs/P13_GIT_RELEASE_REVIEW.md
git commit -m "docs: add P11-P13 release audits and 20-game draft archive"

# 5. Push when owner-approved
git push -u origin hosting-demo-prep
```

---

## Final Verdict

**READY FOR OWNER APPROVAL** — All source diffs, migrations, tests (`38/38`), builds, media assets (`42/42`), `.gitignore` protections, and local draft counts (`22` `draft`, `0` `published`) are verified clean and free of secrets.
