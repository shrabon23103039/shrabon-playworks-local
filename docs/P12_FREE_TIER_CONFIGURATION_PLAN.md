# Shrabon Playworks — P12 Free-Tier Production Configuration Plan

**Prepared:** 2026-11-29  
**Branch:** `hosting-demo-prep`  
**Target Budget:** **৳0** (strictly free-tier only; no credit cards, billing activation, or paid upgrades)  
**Scope:** Configuration preparation only — no deployments, no Neon/B2/Render/Cloudflare connections, no Git commits/pushes, and all `22` local games remain `draft`.

---

## 1. Git Release Review & Staging Proposal

### Categorized Uncommitted Inventory (`hosting-demo-prep`)
- **Application Source & Tests (`apps/api`, `apps/game-origin`, `apps/games`, `apps/web`):**
  - `27` modified files (API `package.json`, `game-assets.ts`, `seed.ts`, `security.ts`, `server.ts`, tests; Game Origin `serve.ts`, `game.css`, `meteor-dash/game.js`, `serve.test.ts`; Local Games `server.ts`, `game.css`, `meteor-dash/game.js`; Web `globals.css`, `proxy.ts`, `admin-routes.ts`, `messages.ts`, `types.ts`, components, `admin-route.test.ts`).
  - `22` new source/migration/test files (`003_portal_catalog_and_single_html.sql`, `admin-catalog-routes.ts`, `app.ts`, `functions/single/[[path]].ts`, `functions/preview-single/[[path]].ts`, `robots.ts`, `sitemap.ts`, `collections/[slug]/page.tsx`, `studio-db7264f5d3881b46/*`, `game-cover.tsx`, `game-media.ts`, `player-sandbox.ts`, `admin-api.test.ts`, `migrations-seed.test.ts`, `game-media.test.ts`, `single-html-sandbox.test.ts`, `sitemap.test.ts`).
- **Portal Media Assets (`apps/web/public/media/` — `42` files, `4,260,473` bytes / ~`4.06 MiB`):**
  - `22` cover PNGs (`covers/*.png`) and `20` gameplay preview WebMs (`previews/*.webm`).
- **Game Source Packages (`games/` — `24` files, `170,587` bytes / ~`166.6 KB`):**
  - `4` metadata manifests (`batch1-metadata.json` – `batch4-metadata.json`) and `20` self-contained `.html` files across `games/files/`, `games/files (1)/`, `games/files (2)/`, `games/files (3)/`.
- **Documentation (`docs/`):**
  - `docs/P11_PRODUCTION_READINESS_AUDIT.md`, `docs/P12_FREE_TIER_CONFIGURATION_PLAN.md`.
- **Must NOT Be Committed (already ignored by `.gitignore`):**
  - `.env`, `.env.*`, `.dev.vars`, `.neon`, `apps/games/data/`, `node_modules/`, `.next/`, `.open-next/`, `.wrangler/`, `dist/`.

### Safe Proposed Staging List (Owner Executes When Ready)
1. Stage application code, migrations, tests, and docs:
   `git add apps/ docs/`
2. Stage the 20-game source archive (optional if keeping source HTMLs in repo for bulk import):
   `git add games/`
3. Verify `git diff --cached --name-only` contains **no** `.env`, `.dev.vars`, `.neon`, `apps/games/data/`, or credentials before committing.

---

## 2. Provider-by-Provider Configuration & Secret Ownership Matrix

### Environment Variable Matrix (Names Only)

| Variable Name | Service(s) | Public / Secret | Where Configured | Verification (No Value Exposure) |
|---|---|---|---|---|
| `NODE_ENV` | Render (`apps/api`) | Public | Render Environment | Check `/api/v1/healthz` returns `200` |
| `API_PORT` | Render (`apps/api`) | Public | Render (uses `PORT` automatically) | Check Render service listen log |
| `WEB_ORIGIN` | Render (`apps/api`) | Public | Render Environment (Workers URL) | Verify `Access-Control-Allow-Origin` on `OPTIONS` |
| `DATABASE_URL` | Render (`apps/api`) | **Secret** (Server-only) | Render Secret Env Var (Neon pooled URI) | `/api/v1/healthz` runs `SELECT 1` |
| `DB_SSL` | Render (`apps/api`) | Public | Render Environment (`"true"`) | Verified by Neon TLS handshake |
| `DB_POOL_MAX`, `DB_CONNECT_TIMEOUT_MS` | Render (`apps/api`) | Public | Render Environment (`5`, `10000`) | Startup health check |
| `GAME_STORAGE_DRIVER` | Render (`apps/api`) | Public | Render Environment (`"s3"`) | Startup Zod validation in `env.ts` |
| `GAME_STORAGE_S3_ENDPOINT` | Render & Pages | Public / Config | Render Env & Pages Env | Admin upload/preview smoke check |
| `GAME_STORAGE_S3_REGION` | Render & Pages | Public / Config | Render Env & Pages Env | Admin upload/preview smoke check |
| `GAME_STORAGE_S3_BUCKET` | Render & Pages | Public / Config | Render Env & Pages Env | Admin upload/preview smoke check |
| `GAME_STORAGE_S3_ACCESS_KEY_ID` | Render (RW) & Pages (RO) | **Secret** (Server-only) | Render Secret & Pages Secret (`wrangler pages secret`) | API stages; Pages serves `200` |
| `GAME_STORAGE_S3_SECRET_ACCESS_KEY` | Render (RW) & Pages (RO) | **Secret** (Server-only) | Render Secret & Pages Secret (`wrangler pages secret`) | API stages; Pages serves `200` |
| `GAME_PREVIEW_TOKEN_SECRET` | Render (`apps/api`) | **Secret** (Server-only) | Render Secret (min 32 chars) | Must match Pages `PREVIEW_TOKEN_SECRET` |
| `PREVIEW_TOKEN_SECRET` | Pages (`apps/game-origin`) | **Secret** (Server-only) | Cloudflare Pages Secret (`wrangler pages secret`) | Private preview returns `200` (`404` if mismatched) |
| `MAIN_SITE_ORIGIN` | Pages (`apps/game-origin`) | Public | `apps/game-origin/wrangler.toml` | Inspect `Content-Security-Policy: frame-ancestors` |
| `API_INTERNAL_ORIGIN` | Workers (`apps/web`) | Public / Config | `apps/web/wrangler.jsonc` | SSR `/games` & `/sitemap.xml` succeed |
| `NEXT_PUBLIC_SITE_ORIGIN` | Workers (`apps/web`) | Public | `apps/web/wrangler.jsonc` | Inspect `<link rel="canonical">` / `sitemap.xml` |
| `NEXT_PUBLIC_GAME_ORIGIN` | Workers (`apps/web`) | Public | `apps/web/wrangler.jsonc` | Inspect `<iframe src>` in GamePlayer |
| `SESSION_TTL_HOURS` | Render (`apps/api`) | Public | Render Environment (`12`) | Admin cookie `Max-Age` |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | One-time CLI | **Secret** (Local CLI only) | Local shell during `admin:bootstrap` only | Admin login returns `200` |
| `DATABASE_URL_UNPOOLED` | GitHub Actions | **Secret** (CI-only) | GitHub Repo Secrets → Actions | `db-backup.yml` `workflow_dispatch` succeeds |
| `RESEND_API_KEY`, `CONTACT_FROM`, `CONTACT_TO` | Render (`apps/api`) | **Secret** / Config | Render (leave blank if email disabled) | `/contact` behavior |

### Provider Checklists
- **Cloudflare Workers (`apps/web`):** Confirm `wrangler.jsonc` `API_INTERNAL_ORIGIN`, `NEXT_PUBLIC_SITE_ORIGIN`, `NEXT_PUBLIC_GAME_ORIGIN`; no database or B2 secrets placed on Workers.
- **Cloudflare Pages (`apps/game-origin`):** Set `MAIN_SITE_ORIGIN` in `wrangler.toml`; configure **read-only** B2 keys (`GAME_STORAGE_S3_*`) and `PREVIEW_TOKEN_SECRET` via Pages Secrets (`wrangler pages secret put`).
- **Render (`apps/api`):** Configure Web Service (Node 24, `npm run build --workspace @playworks/api`, `npm run start --workspace @playworks/api`, Health Check Path `/api/v1/healthz`), `NODE_ENV=production`, `GAME_STORAGE_DRIVER=s3`, RW B2 keys, `DATABASE_URL`, `DB_SSL=true`, `GAME_PREVIEW_TOKEN_SECRET`.
- **Neon PostgreSQL:** Use pooled connection string for Render `DATABASE_URL` and unpooled connection string for `db:migrate` / GitHub Actions `DATABASE_URL_UNPOOLED`.
- **Backblaze B2:** Private bucket (not `allPublic`); issue two separate Application Keys (API RW key vs Pages RO key).
- **GitHub Actions:** Merge `hosting-demo-prep` to default branch (`main`) for daily `20:15 UTC` cron; add `DATABASE_URL_UNPOOLED` secret.

---

## 3. Neon Migration Preparation Checklist

1. **Create Pre-Release Branch Snapshot:** In Neon Console (`shrabon-playworks-prod`), create a branch (e.g., `pre-p12-snapshot`) from `production` before running any SQL.
2. **Verify Migration & Seed Commands (Using Unpooled `DATABASE_URL`):**
   ```powershell
   npm run db:migrate
   npm run db:seed
   # Run admin:bootstrap ONLY if admin_users is empty:
   # npm run admin:bootstrap
   ```
   - `db:migrate` applies `001_initial.sql`, `002_game_assets.sql`, `003_portal_catalog_and_single_html.sql` inside per-file transactions.
   - `db:seed` idempotently seeds 8 categories, 47 tags, 5 collections, and preserves `meteor-dash` / `orbit-memory` as `draft`.
3. **Forward-Only Recovery & Rollback Strategy:** `migrate.ts` has no `down` scripts. If migration fails mid-file, its transaction rolls back automatically; if post-migration rollback is required, restore `production` from the `pre-p12-snapshot` Neon branch (or `pg_restore` from `db-backup.yml` artifact into a fresh branch).

---

## 4. Backblaze B2 Permission Checklist

- **Bucket Configuration:** Private bucket, S3-compatible endpoint (`https://s3.<region>.backblazeb2.com`), `forcePathStyle: true`.
- **Key 1 — Render API (`apps/api`, Read/Write/Delete):**
  - Capabilities: `listBuckets`, `listFiles`, `readFiles`, `writeFiles`, `deleteFiles` scoped to the single game-assets bucket.
  - Paths managed: `staging/<assetId>/index.html` (`private, no-store`) and `packages/<assetId>/index.html` (`public, max-age=31536000, immutable`).
- **Key 2 — Cloudflare Pages (`apps/game-origin`, Read-Only):**
  - Capabilities: `readFiles` ONLY, scoped to the single game-assets bucket.
  - Cannot list, upload, overwrite, or delete any object.
- **Safe Verification Steps (Post-Deploy):**
  1. Stage 1 draft via Studio Upload / Bulk Import (`dryRun: true` then `false`).
  2. Verify `GET /single/<stagedAssetId>/index.html` returns `404` (staging not exposed publicly).
  3. Verify Studio Private Preview (`/preview-single/<assetId>/<token>/index.html`) returns `200` with `SINGLE_HTML_CSP`.
  4. Verify unpublishing/deleting cleans up `packages/<assetId>/` without errors.

---

## 5. Free-Tier Compliance & Payment-Trap Guardrails (৳0)

- **Backblaze B2:** Keep total bucket usage `< 10 GB` (20 games + assets are `< 5 MB`, well under `10 GB` always-free cap, no credit card required). Keep egress `< 3×` stored data/month (or serve through Cloudflare Pages).
- **Neon Free:** `1 GB` storage/project, `100 CU-hours/month`, `5 GB` egress/month; `DB_POOL_MAX=5` prevents connection exhaustion; auto-scales to zero after 5 min idle.
- **Cloudflare Workers & Pages Free:** `100,000` SSR/Function req/day (`10 ms` CPU limit), unlimited static asset requests/bandwidth (`25 MiB` max file — largest preview WebM is `266.2 KB`, total `apps/web/public` is `4.06 MiB`).
- **Render Free:** `750` instance hours/month (run only 1 free service per workspace), `512 MB` RAM, spins down after 15 min idle (30–60s cold starts). Do not attach persistent disks or paid add-ons.
- **Zero-Charge Rule:** Never enable paid overages, auto-scaling beyond free caps, or enter billing/card details on any provider.

---

## 6. Required Owner Approvals Before Production Execution

Explicit owner sign-off is required before each of the following P12+ production gates:
1. **Git Commit & Push:** Approve staging/committing `hosting-demo-prep` and pushing to GitHub.
2. **Production Secrets & Env Config:** Owner configures/confirms Neon, B2 (RW & RO keys), Render, Cloudflare Pages, Cloudflare Workers, and GitHub `DATABASE_URL_UNPOOLED` secrets.
3. **Neon Migration & Seed:** Approve running `db:migrate` and `db:seed` against Neon after branch snapshot.
4. **Deployments:** Approve deploying Render API, Cloudflare Pages (`game-origin`), and Cloudflare Workers (`web`).
5. **20-Game Import & Publish:** Approve `dryRun: true` → `dryRun: false` (draft import), then separate explicit approval before publishing any game.
