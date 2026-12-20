# Shrabon Playworks — Final Production Deployment Runbook

**Date:** 2026-12-01  
**Branch:** `hosting-demo-prep`  
**Phase:** **READY FOR OWNER DEPLOYMENT APPROVAL — Release Package Complete ([`FINAL_RELEASE_APPROVAL_CHECKLIST.md`](./FINAL_RELEASE_APPROVAL_CHECKLIST.md), [`FINAL_SECURITY_AUDIT.md`](./FINAL_SECURITY_AUDIT.md), [`FINAL_DEPLOYMENT_READINESS_REPORT.md`](./FINAL_DEPLOYMENT_READINESS_REPORT.md))**  
**Strict Restrictions:** Do not execute any step in this runbook until uncommitted workspace changes are reviewed/committed/pushed on owner sign-off, and each production deployment gate is explicitly authorized.

---

## 0. Pre-Deployment Gate & Baseline Verification

Before any production rollout starts, the owner must confirm:
1. **Implementation & Local Gate Complete:** Draft media privacy + `15 MiB` video limit implemented per [`DRAFT_MEDIA_PRIVACY_IMPLEMENTATION_PLAN.md`](./DRAFT_MEDIA_PRIVACY_IMPLEMENTATION_PLAN.md), with `npm run typecheck`, `npm run lint`, `npm run test`, `npm run build`, and authenticated Playwright E2E passing after the final edit.
2. **Clean Git Commit & Push (`hosting-demo-prep`):**
   - Inspect `git status` and ensure `.env`, `.env.*`, `.dev.vars`, `.neon`, `apps/games/data/`, `node_modules/`, `.next/`, `.open-next/`, and `dist/` are excluded.
   - Commit and push only approved source, test, and doc files.
3. **Budget & Security Policy:** Maintain **৳0** free-tier configuration across Neon, Backblaze B2, Render, and Cloudflare Workers/Pages; never print or log credentials.

---

## 1. Phase A — Neon PostgreSQL & Backblaze B2 Verification (Read-Only Pre-Flight)

### A.1 Neon PostgreSQL (`shrabon-playworks-prod` / `production` / `br-small-dream-bitqmjc5`)
1. Confirm **no new migration is needed** for the zero-migration draft media privacy design (`001_initial.sql` through `004_preview_video.sql` remain the complete applied set).
2. Read-only SQL verification (`database_name: playworks`):
   - Confirm `schema_migrations` lists `001_initial.sql`, `002_game_assets.sql`, `003_portal_catalog_and_single_html.sql`, and `004_preview_video.sql`.
   - Confirm `games.preview_video_path` exists (`text`, `is_nullable = YES`).
   - Confirm existing games remain `draft`:
     - `meteor-dash` (`draft`)
     - `orbit-memory` (`draft`)
     - `production-origin-smoke-test-mx24di01` (`draft`)
3. Confirm recovery branch `pre-004-snapshot` (`br-restless-waterfall-binemb5a`) is intact (or create a fresh free Neon branch snapshot before any future write test).

### A.2 Backblaze B2 Bucket (`shrabon-playworks-assets-2026`)
1. Confirm bucket ACL is **Private** (`not allPublic`).
2. Confirm endpoint & region match across Render API and Cloudflare Pages:
   - `GAME_STORAGE_S3_ENDPOINT=https://s3.<region>.backblazeb2.com`
   - `GAME_STORAGE_S3_REGION=<region>` (must match the B2 endpoint subdomain, e.g., `eu-central-003`; do **not** leave as `"auto"` for B2).
3. Confirm key separation:
   - **Render API Key:** Read/Write/Delete scoped only to `shrabon-playworks-assets-2026`.
   - **Cloudflare Pages Key:** Read-Only (`readFiles` only) scoped only to `shrabon-playworks-assets-2026`.
4. Pre-deploy B2 check (`HeadBucket` / `ListObjectsV2` read-only via secure local operator shell) — ensure no unintended test objects reside under `packages/` for unpublished drafts.

---

## 2. Phase B — Deploy Render API (`shrabon-playworks-api`)

Deploy order puts **API first** so the Cloudflare Worker frontend proxy only calls updated backend routes.

### B.1 Verify Render Environment Variables (Names Only)
| Variable | Expected Configuration |
|---|---|
| `NODE_ENV` | `production` |
| `API_PORT` | Render-managed `PORT` |
| `WEB_ORIGIN` | `https://shrabon-playworks-web.otp-bridge.workers.dev` |
| `DATABASE_URL` | Neon pooled URI (`secret`) |
| `DB_SSL` | `true` |
| `DB_POOL_MAX` | `5` |
| `GAME_STORAGE_DRIVER` | `s3` |
| `GAME_STORAGE_S3_ENDPOINT` | `https://s3.<region>.backblazeb2.com` |
| `GAME_STORAGE_S3_REGION` | Matching B2 region (e.g., `eu-central-003`) |
| `GAME_STORAGE_S3_BUCKET` | `shrabon-playworks-assets-2026` |
| `GAME_STORAGE_S3_ACCESS_KEY_ID` | Render RW B2 Application Key ID (`secret`) |
| `GAME_STORAGE_S3_SECRET_ACCESS_KEY` | Render RW B2 Application Key (`secret`) |
| `GAME_PREVIEW_TOKEN_SECRET` | 32+ char secret matching Pages `PREVIEW_TOKEN_SECRET` (`secret`) |
| `SESSION_TTL_HOURS` | `12` |
| `RESEND_API_KEY`, `CONTACT_FROM`, `CONTACT_TO` | Configured or intentionally blank (`env.ts` allows blank) |

### B.2 Deploy & Verify
1. Trigger Render build & deploy on `shrabon-playworks-api`:
   - Build command: `npm ci && npm run build --workspace @playworks/api` (preserving `argon2` native build allowlist in `package.json:31-34`).
   - Start command: `npm run start --workspace @playworks/api` (`node dist/src/server.js`).
2. Wait for Render cold-start/deploy health green (`Health Check Path: /api/v1/healthz`).
3. Verify live read endpoints cleanly:
   - `GET https://shrabon-playworks-api.onrender.com/api/v1/healthz` -> `200 {"status":"ok"}`.
   - `GET https://shrabon-playworks-api.onrender.com/api/v1/games` -> `200 {"games":[],"page":1,"limit":24}` (`0` published games).
   - Anonymous `GET https://shrabon-playworks-api.onrender.com/api/v1/admin/overview` -> `401`.
   - Confirm private draft media route fails closed anonymously:
     `GET /api/v1/admin/games/1b1f2707-c67c-48b1-b11e-e08a6f6b3d31/media/00000000-0000-4000-8000-000000000001/thumbnail.png` -> `401`.

### B.3 Render API Rollback Procedure
- If `/api/v1/healthz` fails or regression occurs:
  1. In Render Dashboard -> `shrabon-playworks-api` -> **Deploys**, click **Rollback** to the prior verified healthy deploy.
  2. No database rollback is needed because schema migrations remain backward-compatible (`001`–`004`).

---

## 3. Phase C — Verify / Deploy Cloudflare Pages Game Origin (`shrabon-playworks-games`)

*Note: If no files under `apps/game-origin/` were modified in the implementation phase, verify secrets and retain the active Pages deployment (`5cccc4a2`, per [`docs/P19_15_CLOUDFLARE_B2_REDIRECT_FIX.md`](./P19_15_CLOUDFLARE_B2_REDIRECT_FIX.md)). Deploy only if `apps/game-origin/` changed.*

### C.1 Verify Pages Configuration & Secrets
1. Check [`apps/game-origin/wrangler.toml`](../apps/game-origin/wrangler.toml):
   - `name = "shrabon-playworks-games"`
   - `MAIN_SITE_ORIGIN = "https://shrabon-playworks-web.otp-bridge.workers.dev"`
2. Verify Pages Secrets via `npx wrangler pages secret list --project-name shrabon-playworks-games`:
   - `GAME_STORAGE_S3_ENDPOINT`, `GAME_STORAGE_S3_REGION`, `GAME_STORAGE_S3_BUCKET`
   - `GAME_STORAGE_S3_ACCESS_KEY_ID` (**Read-Only** B2 key), `GAME_STORAGE_S3_SECRET_ACCESS_KEY` (**Read-Only** B2 key)
   - `PREVIEW_TOKEN_SECRET` (must match Render's `GAME_PREVIEW_TOKEN_SECRET`)

### C.2 Build, Deploy (If Changed), & Verify
1. Build worker functions: `npm run build --workspace @playworks/game-origin` (`wrangler pages functions build functions --outdir=dist`).
2. Deploy Pages project (if changed): `npm run deploy --workspace @playworks/game-origin` (runs `wrangler pages deploy public --project-name=shrabon-playworks-games` from `apps/game-origin`).
3. Smoke verification:
   - `GET https://shrabon-playworks-games.pages.dev/` -> `200`.
   - `GET https://shrabon-playworks-games.pages.dev/single/0ede7d71-02d9-4614-a8f8-33e9505037b5/index.html` -> `404` (staged draft package remains hidden publicly).
   - Tampered preview token `GET /preview-single/0ede7d71-02d9-4614-a8f8-33e9505037b5/9999999999.invalid/index.html` -> `404`.

### C.3 Cloudflare Pages Rollback Procedure
- In Cloudflare Dashboard -> Workers & Pages -> `shrabon-playworks-games` -> **Deployments**, re-promote the previous verified production deployment (`5cccc4a2`).

---

## 4. Phase D — Build & Deploy Cloudflare Workers Frontend (`shrabon-playworks-web`)

### D.1 Verify [`apps/web/wrangler.jsonc`](../apps/web/wrangler.jsonc) & Build-Time Env Safety
Per [`docs/P20_1_FRONTEND_ENVIRONMENT_FIX.md`](./P20_1_FRONTEND_ENVIRONMENT_FIX.md), ensure production env vars are supplied at build time and `NODE_ENV=production` prevents `apps/web/next.config.ts:7` from loading local `.env`:
- `NODE_ENV=production`
- `API_INTERNAL_ORIGIN=https://shrabon-playworks-api.onrender.com`
- `NEXT_PUBLIC_SITE_ORIGIN=https://shrabon-playworks-web.otp-bridge.workers.dev`
- `NEXT_PUBLIC_GAME_ORIGIN=https://shrabon-playworks-games.pages.dev`

### D.2 Build, Scan Artifacts, & Deploy
1. Build OpenNext Cloudflare Worker from `apps/web` with the production vars set explicitly:
   ```powershell
   $env:NODE_ENV="production"
   $env:API_INTERNAL_ORIGIN="https://shrabon-playworks-api.onrender.com"
   $env:NEXT_PUBLIC_SITE_ORIGIN="https://shrabon-playworks-web.otp-bridge.workers.dev"
   $env:NEXT_PUBLIC_GAME_ORIGIN="https://shrabon-playworks-games.pages.dev"
   npx opennextjs-cloudflare build
   ```
2. **Mandatory Pre-Deploy Artifact Check:** Scan `.open-next/middleware/handler.mjs` and `.open-next/server-functions` to confirm `https://shrabon-playworks-games.pages.dev` and `https://shrabon-playworks-api.onrender.com` are baked in and **zero** active `http://localhost:4000` / `http://localhost:4002` origins are emitted in headers/rewrites.
3. Deploy Worker:
   `npx wrangler deploy` (within `apps/web`).

### D.3 Cloudflare Workers Rollback Procedure
- Run `npx wrangler rollback` inside `apps/web` (or promote the prior healthy version ID in Cloudflare Workers Dashboard -> Deployments).

---

## 5. Post-Deployment Smoke Verification Checklist (All Games Kept `draft`)

| # | Check | Target | Expected Result |
|---|---|---|---|
| 1 | Public Homepage & CSP | `GET https://shrabon-playworks-web.otp-bridge.workers.dev/` | `200`, `Content-Security-Policy` contains `frame-src 'self' https://shrabon-playworks-games.pages.dev` (zero `localhost`), `0` published games shown. |
| 2 | Public SEO & Admin Stealth | `GET /robots.txt`, `GET /sitemap.xml`, `GET /admin` | `robots.txt` & `sitemap.xml` contain no `/studio-db7264f5d3881b46`; legacy `/admin` returns `404`. |
| 3 | Studio Auth Gate | `GET /studio-db7264f5d3881b46` (unauthenticated) | Redirects to `/studio-db7264f5d3881b46/login`; `/api/v1/admin/overview` returns `401`. |
| 4 | Authenticated Admin Studio Check | Owner logs into `/studio-db7264f5d3881b46/login` | Overview loads `3` draft games, real storage metrics, and audit log (`/admin/audit-events`). |
| 5 | Settings 15 MiB Cap Display | Navigate to `/studio-db7264f5d3881b46/settings` | Shows `Max Preview Video: 15.00 MiB` and `Storage Driver: s3`. |
| 6 | Isolated Draft Preview | Open existing draft `production-origin-smoke-test-mx24di01` -> Preview | Loads `https://shrabon-playworks-games.pages.dev/preview-single/...` iframe (`200`), `referrerPolicy="no-referrer"`. |
| 7 | Draft Media Privacy (Disposable Test or Existing Draft) | If owner approves a staging test draft upload: verify anonymous `GET` to `/api/v1/admin/games/:id/media/...` and public `/thumbnails/` + `/preview-videos/` | Authenticated Studio displays draft cover/clip (`Cache-Control: private, no-store`); anonymous browser receives `401` on admin route and `404` on public route. |
| 8 | 15 MiB Guard Check | Attempt `> 15 MiB` video selection in Studio Edit UI | Rejected client-side immediately (`Preview video must be 15 MiB or smaller`); API rejects direct `> 15 MiB` raw payload with `413`. |
| 9 | Production Draft Preservation | Read Neon `games` table | Existing games remain `draft`; `0` games published unintentionally. |

---

## 6. Remaining Operational Risks & Post-Deploy Watchpoints

1. **Render Free Cold Starts & `10–15 MiB` Video Upload Duration:** Render Free spins down after 15 min idle (30–60s cold start). Keep first admin login retry-tolerant after idle periods, and enforce `<= 15 MiB` (ideally `<= 5–10 MiB` compressed WebM/MP4) to stay well within Render request timeouts and Worker `128 MB` memory limits.
2. **Cloudflare Bot Fight Mode on Non-Browser Requests:** Automated scripts hitting `workers.dev` without browser headers may hit edge `403` challenges (`docs/P20_1`). Verify live interactive QA in a real browser.
3. **Upload Rate Limit (`6` uploads / `15 min`):** Admins performing rapid consecutive uploads from one IP may encounter `429 RATE_LIMITED`.
4. **Future Scope (Deferred):** Direct-to-B2 presigned `PUT` uploads (for `>15 MiB` / `100 MiB` videos) and optional `005_draft_media_paths.sql` (if editing media privately on an already `published` live game without unpublishing becomes required).
