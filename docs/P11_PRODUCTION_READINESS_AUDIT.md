# Shrabon Playworks — P11 Production Readiness Audit

**Audit Date:** 2026-11-29  
**Branch:** `hosting-demo-prep` (uncommitted P1–P10.2 local work preserved)  
**Scope:** Read-only DevOps, Security, and Release Readiness Audit (no Neon, B2, Render, Cloudflare, or GitHub changes executed; all 22 local games remain `draft`).

---

## 1. Executive Summary

| Audit Domain | Status | Summary |
|---|---|---|
| 1. Repository & Release State | **PASS WITH CONDITIONS** | Build scripts and `.gitignore` protect secrets; 27 modified and 23 untracked paths remain uncommitted on `hosting-demo-prep`. |
| 2. Environment Configuration | **PASS WITH CONDITIONS** | Variable names are consistent across workspaces; `GAME_PREVIEW_TOKEN_SECRET` (API) must match `PREVIEW_TOKEN_SECRET` (Pages), and `API_INTERNAL_ORIGIN` / `WEB_ORIGIN` must match live hosts. |
| 3. Database Readiness | **PASS WITH CONDITIONS** | Migrations `001`–`003` are transactional and additive; `migrate.ts` is forward-only and Neon `003` migration/seed have not been executed yet. |
| 4. Backblaze B2 Readiness | **PASS WITH CONDITIONS** | S3-compatible staging/publishing/HEAD/GET/deletion flows and SigV4 signing are verified in tests; live B2 credentials and bucket CORS/lifecycle are not verified against production. |
| 5. Security Controls | **PASS** | Argon2id auth, CSRF/Same-Origin, strict CSPs, iframe sandbox boundaries, HMAC preview tokens, single-HTML validation, and rate limits all pass. |
| 6. Free-Tier Hosting Feasibility (৳0) | **PASS WITH CONDITIONS** | All 4 providers support ৳0 tiers without credit card surprises, subject to Render 15-min spin-down (30–60s cold starts), Cloudflare 100k req/day, Neon 100 CU-hrs & 1 GB storage, and B2 10 GB / 3× egress. |
| 7. Backup & Recovery | **PASS WITH CONDITIONS** | `.github/workflows/db-backup.yml` and `docs/DATABASE_BACKUPS.md` are in place; scheduled cron requires merging to default branch and `DATABASE_URL_UNPOOLED` GitHub secret; B2 bucket backup is manual. |
| 8. Local Verification & DB State | **PASS** | `lint`, `typecheck`, `test` (`38/38`), and `build` all passed; local DB verified `draft: 22` (`0` published, `0` unpublished). |

**Ready for P12 (Controlled Production Rollout)?** **YES — CONDITIONAL** on committing/pushing `hosting-demo-prep` (or deploying from the verified workspace), configuring production secrets on Render/Cloudflare/GitHub, running `db:migrate` + `db:seed` on a branched Neon snapshot, and explicit owner sign-off before importing/publishing games.

---

## 2. Architecture Diagram

```mermaid
flowchart LR
  User["Visitor / Admin Browser"] -->|"HTTPS"| Web["Cloudflare Workers (OpenNext)<br/>apps/web"]
  Web -->|"API Proxy / SSR<br/>API_INTERNAL_ORIGIN"| Api["Render Free Web Service<br/>apps/api (Express)"]
  Api -->|"Pooled TLS (DB_SSL=true)"| Neon["Neon PostgreSQL<br/>(001-003)"]
  Api -->|"S3 Read/Write/Delete<br/>staging/ & packages/"| B2["Backblaze B2 Bucket"]
  User -->|"Sandboxed iframe<br/>NEXT_PUBLIC_GAME_ORIGIN"| Pages["Cloudflare Pages Functions<br/>apps/game-origin"]
  Pages -->|"SigV4 Read-Only GET/HEAD"| B2
  GHA["GitHub Actions<br/>db-backup.yml"] -->|"Unpooled pg_dump"| Neon
```

---

## 3. Repository & Release State — **PASS WITH CONDITIONS**

- **Branch & Recent Commits:** `hosting-demo-prep`; latest commits: `bde4fcc`, `246e534`, `641df3a`, `597d2c2`, `bfc579d`.
- **Uncommitted Changes:** `27` modified files and `23` untracked paths/files (including `apps/api/migrations/003_portal_catalog_and_single_html.sql`, `apps/api/src/admin-catalog-routes.ts`, `apps/api/src/app.ts`, `apps/game-origin/functions/single/`, `apps/game-origin/functions/preview-single/`, `apps/web/public/media/`, `apps/web/src/app/sitemap.ts`, `apps/web/src/app/robots.ts`, `games/`).
- **Secret & Artifact Hygiene ([`.gitignore`](file:///c:/Users/Shrabon%20Biswas/Downloads/shrabon-playworks-autonomous-implementation/shrabon-playworks-architecture/.gitignore#L1-L23)):**
  - `.env`, `.env.*` (except `!.env.example`), `.dev.vars`, `.neon`, `node_modules/`, `.next/`, `.open-next/`, `.wrangler/`, `dist/`, and `apps/games/data/` are ignored.
  - **Finding (Low):** Uncommitted `games/` (20 source HTML files + 4 manifests) and `apps/web/public/media/` (22 cover PNGs + 20 preview WebMs, ~4.2 MB total) must be reviewed before commit so only intended release assets enter Git.

---

## 4. Environment Variable Matrix (Names Only) — **PASS WITH CONDITIONS**

| Variable Name | Service | Server-Only? | Notes / Compatibility |
|---|---|---|---|
| `NODE_ENV` | `apps/api` | Yes | Must be `production` on Render (`apps/api/src/env.ts:10`). |
| `API_PORT` | `apps/api` | Yes | Defaults to `process.env.PORT \|\| 4000` (`apps/api/src/env.ts:11-13`). |
| `WEB_ORIGIN` | `apps/api` | Yes | Must match exact Workers URL for CORS & `requireSameOrigin` (`apps/api/src/app.ts:160,192`). |
| `DATABASE_URL` | `apps/api` | Yes (Secret) | Pooled Neon URI (`apps/api/src/db.ts:6`). |
| `DATABASE_URL_UNPOOLED` | GitHub Actions / CLI | Yes (Secret) | Unpooled Neon URI for `pg_dump` (`.github/workflows/db-backup.yml:39`). |
| `DB_SSL` | `apps/api` | Yes | Must be `"true"` for Neon TLS (`apps/api/src/db.ts:16`). |
| `DB_POOL_MAX`, `DB_CONNECT_TIMEOUT_MS` | `apps/api` | Yes | Defaults `5` and `10000` (`apps/api/src/db.ts:13-15`). |
| `GAME_STORAGE_DRIVER` | `apps/api` | Yes | Required to be `"s3"` when `NODE_ENV=production` (`apps/api/src/env.ts:33`). |
| `GAME_STORAGE_S3_ENDPOINT` | `apps/api`, `apps/game-origin` | Yes | HTTPS B2 S3 endpoint (`apps/api/src/env.ts:19`, `apps/game-origin/src/serve.ts:35`). |
| `GAME_STORAGE_S3_REGION` | `apps/api`, `apps/game-origin` | Yes | B2 region (e.g., `us-west-004`). |
| `GAME_STORAGE_S3_BUCKET` | `apps/api`, `apps/game-origin` | Yes | B2 bucket name. |
| `GAME_STORAGE_S3_ACCESS_KEY_ID` | `apps/api`, `apps/game-origin` | Yes (Secret) | Separate RW key for API, RO key for Pages. |
| `GAME_STORAGE_S3_SECRET_ACCESS_KEY` | `apps/api`, `apps/game-origin` | Yes (Secret) | Separate RW secret for API, RO secret for Pages. |
| `GAME_PREVIEW_TOKEN_SECRET` | `apps/api` | Yes (Secret) | Min 32 chars; **must match** `PREVIEW_TOKEN_SECRET` on Pages (`apps/api/src/env.ts:24-27,40`). |
| `PREVIEW_TOKEN_SECRET` | `apps/game-origin` | Yes (Secret) | Min 32 chars; **must match** `GAME_PREVIEW_TOKEN_SECRET` (`apps/game-origin/src/serve.ts:41,431`). |
| `MAIN_SITE_ORIGIN` | `apps/game-origin` | Public Var | Set in `apps/game-origin/wrangler.toml:12` for `frame-ancestors`. |
| `API_INTERNAL_ORIGIN` | `apps/web` | Yes | Set in `apps/web/wrangler.jsonc:12` for SSR/API proxy. |
| `NEXT_PUBLIC_SITE_ORIGIN` | `apps/web` | Public Var | Set in `apps/web/wrangler.jsonc:13`. |
| `NEXT_PUBLIC_GAME_ORIGIN` | `apps/web` | Public Var | Set in `apps/web/wrangler.jsonc:14`. |
| `SESSION_TTL_HOURS` | `apps/api` | Yes | Integer `1..24`, default `12` (`apps/api/src/env.ts:28`). |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | `admin:bootstrap` | Yes (Secret) | Used only during one-time `bootstrap-admin.ts`. |
| `RESEND_API_KEY`, `CONTACT_FROM`, `CONTACT_TO` | `apps/api` | Yes (Secret) | Optional; blank leaves contact email disabled (`apps/api/src/env.ts:29-31`). |

- **Condition:** Ensure `.env.example` documents `DB_SSL`, `DB_POOL_MAX`, `GAME_STORAGE_DRIVER`, and `GAME_STORAGE_S3_*` for operator clarity, and verify `GAME_PREVIEW_TOKEN_SECRET` (Render) === `PREVIEW_TOKEN_SECRET` (Pages).

---

## 5. Database Readiness — **PASS WITH CONDITIONS**

- **Migrations ([`001_initial.sql`](file:///c:/Users/Shrabon%20Biswas/Downloads/shrabon-playworks-autonomous-implementation/shrabon-playworks-architecture/apps/api/migrations/001_initial.sql), [`002_game_assets.sql`](file:///c:/Users/Shrabon%20Biswas/Downloads/shrabon-playworks-autonomous-implementation/shrabon-playworks-architecture/apps/api/migrations/002_game_assets.sql), [`003_portal_catalog_and_single_html.sql`](file:///c:/Users/Shrabon%20Biswas/Downloads/shrabon-playworks-autonomous-implementation/shrabon-playworks-architecture/apps/api/migrations/003_portal_catalog_and_single_html.sql)):**
  - `migrate.ts` (`apps/api/src/scripts/migrate.ts:11-29`) runs each `.sql` file in lexical order inside `BEGIN`/`COMMIT` and records it in `schema_migrations`.
  - `003` is additive (`ADD COLUMN IF NOT EXISTS`, `CREATE TABLE IF NOT EXISTS`), preserves `game_revisions_immutable` (`001_initial.sql:93-102`), adds indexes (`games_featured_idx`, `games_status_category_published_idx`, `game_tags_tag_idx`, `collections_active_order_idx`), and updates `game_assets_file_count_check` to `BETWEEN 1 AND 500` (`003:76-79`).
- **Seed ([`seed.ts`](file:///c:/Users/Shrabon%20Biswas/Downloads/shrabon-playworks-autonomous-implementation/shrabon-playworks-architecture/apps/api/src/scripts/seed.ts)):** Idempotent (`ON CONFLICT ... DO UPDATE`), seeds 8 categories, 47 tags, 5 collections, and preserves `meteor-dash` and `orbit-memory` as drafts.
- **Conditions:** `migrate.ts` has no automated `down` rollback; a pre-migration Neon branch snapshot is required before running `db:migrate` + `db:seed` on production.

---

## 6. Backblaze B2 Readiness — **PASS WITH CONDITIONS**

- **API S3 Adapter ([`game-storage.ts`](file:///c:/Users/Shrabon%20Biswas/Downloads/shrabon-playworks-autonomous-implementation/shrabon-playworks-architecture/apps/api/src/game-storage.ts#L213-L355)):**
  - Uses `forcePathStyle: true` (`line 347`).
  - Stages under `staging/<assetId>/<path>` (`CacheControl: private, no-store`); publishes by copying to `packages/<assetId>/<path>` (excluding `playworks.json`) and cleans up partial prefixes on error (`lines 267-270`).
  - Unpublish deletes `packages/<assetId>/` in 1,000-key batches (`lines 273-276, 328-339`).
- **Pages S3 Reader ([`serve.ts`](file:///c:/Users/Shrabon%20Biswas/Downloads/shrabon-playworks-autonomous-implementation/shrabon-playworks-architecture/apps/game-origin/src/serve.ts#L170-L254)):**
  - Signs `GET` and `HEAD` with AWS4-HMAC-SHA256 (`signS3GetRequest`), `redirect: "error"`, failing closed (`503`) if config is invalid.
- **Permission Separation:** Render API requires `writeFiles`/`deleteFiles`/`readFiles`/`listFiles`; Cloudflare Pages requires **read-only** (`readFiles`) B2 application key.
- **Condition:** Live B2 bucket credentials, region/endpoint connectivity, and bucket privacy (non-public bucket) are **NOT VERIFIED** against production in this read-only audit.

---

## 7. Security Findings — **PASS**

| Severity | Area | Finding & Reference |
|---|---|---|
| **PASS** | Auth & CSRF | Argon2id + constant-time dummy hash (`apps/api/src/app.ts:108-113,630`), `sp_session`/`sp_csrf`, `requireSameOrigin` (`line 187`), `requireCsrf` (`line 242`). |
| **PASS** | Admin Route Obscurity | Randomized `/studio-db7264f5d3881b46` (`apps/web/src/lib/admin-routes.ts`), excluded from `robots.ts` and `sitemap.ts`. |
| **PASS** | CSP & Iframe Sandbox | Production `proxy.ts:13` enforces `style-src 'self' 'nonce-...'`; `single_html` serves `default-src 'none'; script-src 'unsafe-inline'; connect-src 'none'; frame-ancestors <MAIN_SITE_ORIGIN>` (`apps/game-origin/src/serve.ts:290-301`); `allow-same-origin` restricted to `/single/<uuid>/index.html` (`apps/web/src/lib/player-sandbox.ts:19-21`). |
| **PASS** | Preview Tokens & Validation | HMAC-SHA256 bound to `assetId` + `expiresAt` (`<= 300s`); single-HTML validator rejects external URLs, `fetch`, `XHR`, `WebSocket`, `window.parent`, `document.cookie`, `eval` (`apps/api/src/game-assets.ts`). |
| **Low** | Rate Limiting | `express-rate-limit` (`apps/api/src/app.ts:121-140,167-172`) uses in-memory store, which resets on Render free-tier spin-downs. |
| **Low** | Local Dev Font CORS | `Access-Control-Allow-Origin: *` added strictly to static `/fonts` in `apps/games/server.ts:182-184`; Cloudflare Pages production `_headers` uses `font-src 'self'` without `/fonts` CORS (built-in games fall back to system fonts if font fetch is blocked). |

---

## 8. Free-Tier Hosting Feasibility (৳0) — **PASS WITH CONDITIONS**

Verified against current published provider terms:
- **Cloudflare Workers & Pages (Free):** `100,000` Worker/Functions requests/day, `10 ms` CPU/invocation, `128 MB` RAM, unlimited static asset requests/bandwidth on Pages (`25 MiB` max file, `500` builds/month).
- **Render (Free Web Service):** `512 MB` RAM, `0.1` CPU, `750` instance hours/month, **spins down after 15 minutes of inactivity** causing **30–60s cold starts**; no persistent disk (safe because `GAME_STORAGE_DRIVER=s3` uses B2).
- **Neon PostgreSQL (Free):** `100` CU-hours/month/project, scales to zero after 5 min idle, `1 GB` storage/project, `5 GB` public egress/month, `10` branches.
- **Backblaze B2 (Free):** First `10 GB` storage always free (no credit card required), free egress up to `3×` average monthly stored data (and unlimited free egress via Cloudflare/partner CDN).

---

## 9. Backup & Recovery Readiness — **PASS WITH CONDITIONS**

- **Database Backups:** [`.github/workflows/db-backup.yml`](file:///c:/Users/Shrabon%20Biswas/Downloads/shrabon-playworks-autonomous-implementation/shrabon-playworks-architecture/.github/workflows/db-backup.yml) runs `pg_dump --format=custom --compress=9` daily at `20:15 UTC` using `DATABASE_URL_UNPOOLED` (`PGSSLMODE=require` via `0600` temp file) and stores artifacts for 7 days.
- **Restore Docs:** [`docs/DATABASE_BACKUPS.md`](file:///c:/Users/Shrabon%20Biswas/Downloads/shrabon-playworks-autonomous-implementation/shrabon-playworks-architecture/docs/DATABASE_BACKUPS.md) documents `pg_restore` into an isolated test branch/DB.
- **Asset & Game Recovery:** `game_revisions` is immutable; Admin Studio supports one-click unpublish (`packages/<id>/` cleanup) and revision rollback.
- **Conditions / Gaps:**
  1. GitHub Actions `schedule:` only executes from the repository's **default branch** (`main`) once merged/pushed and requires `DATABASE_URL_UNPOOLED` configured in GitHub Secrets.
  2. No automated B2-to-B2 asset replication script exists (re-upload from Git/local `games/` archive is the recovery path).

---

## 10. Local Verification Results — **PASS**

Executed read-only against local workspace and `playworks-local-db` (`127.0.0.1:5432`):
- **Local DB Game Counts:** `draft: 22`, `published: 0`, `unpublished: 0`.
- **`npm run lint`:** Passed across all 4 workspaces (`0` errors, `0` warnings).
- **`npm run typecheck`:** Passed across all 4 workspaces (`tsc --noEmit`).
- **`npm test`:** **38/38 passed** (`0` failed, `0` skipped: `@playworks/api` `17/17`, `@playworks/game-origin` `7/7`, `@playworks/web` `14/14`).
- **`npm run build`:** Passed across all 4 workspaces (`tsc`, `wrangler pages functions build`, `next build` generating 22 routes).

---

## 11. Blockers & Step-by-Step P12 Recommendations

### Blockers Before Production Go-Live
1. **Uncommitted Release Code:** `hosting-demo-prep` has uncommitted P1–P10.2 changes required for Workers/Pages/Render deployment.
2. **Unconfigured Production Secrets/Vars:** Render, Cloudflare Pages, Cloudflare Workers, and GitHub Actions `DATABASE_URL_UNPOOLED` secrets/vars must be verified/set.
3. **Production DB Migration & Seed:** Migrations `001`–`003` and `db:seed` have not been run against Neon production.
4. **Live B2 Verification:** Production B2 bucket keys (RW for API, RO for Pages) have not been tested end-to-end.

### Recommended P12 Rollout Sequence
1. **Owner Review & Git:** Review uncommitted files (`git status`), exclude any temporary local files, commit and push `hosting-demo-prep` (and merge to default branch for `db-backup.yml` cron).
2. **Neon Snapshot & Migrate:** Create a pre-release Neon branch snapshot, then run `npm run db:migrate` and `npm run db:seed` against Neon (`DB_SSL=true`). Run `admin:bootstrap` only if no admin exists yet.
3. **Deploy Render API (`apps/api`):** Configure production env vars (`NODE_ENV=production`, `GAME_STORAGE_DRIVER=s3`, B2 RW keys, `GAME_PREVIEW_TOKEN_SECRET`, `WEB_ORIGIN`) and verify `/api/v1/healthz`.
4. **Deploy Cloudflare Pages (`apps/game-origin`):** Set read-only B2 keys + matching `PREVIEW_TOKEN_SECRET` + `MAIN_SITE_ORIGIN` and deploy.
5. **Deploy Cloudflare Workers (`apps/web`):** Deploy via `@opennextjs/cloudflare` with `API_INTERNAL_ORIGIN`, `NEXT_PUBLIC_SITE_ORIGIN`, `NEXT_PUBLIC_GAME_ORIGIN`.
6. **Controlled Draft Import & Verification:** Run bulk-import `dryRun: true` then `dryRun: false` (all 20 imported as `draft`), verify private previews in production Admin Studio, and publish only upon explicit owner approval.
