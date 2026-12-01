# Shrabon Playworks — Final Deployment Readiness Report

**Report Date:** 2026-12-01  
**Branch:** `hosting-demo-prep` (local uncommitted workspace; zero commits, pushes, or deployments performed)  
**Verdict:** **READY WITH DOCUMENTED RISKS** *(safe for owner-approved git commit and gated deployment following [`FINAL_DEPLOYMENT_RUNBOOK.md`](./FINAL_DEPLOYMENT_RUNBOOK.md))*

---

## 1. Deployment Architecture & Readiness Assessment

| Component | Target Host | Configuration Status | Verified Readiness Notes |
|---|---|---|---|
| **Database** | Neon PostgreSQL `18` (`shrabon-playworks-prod` / `br-small-dream-bitqmjc5` / `playworks`) | **READY** | Migrations `001_initial.sql`–`004_preview_video.sql` verified; no `005` needed; `pre-004-snapshot` backup branch exists; `3` existing games remain untouched `draft`. |
| **Object Storage** | Backblaze B2 (`shrabon-playworks-assets-2026`) | **VERIFY BEFORE DEPLOY** | Code uses S3 path-style (`forcePathStyle: true`) and strict `staging/` vs `packages/` separation. Operator must confirm matching `GAME_STORAGE_S3_ENDPOINT`, `GAME_STORAGE_S3_REGION` (not `"auto"`), private bucket ACL, RW key on Render, and Read-Only key on Pages. |
| **Backend API** | Render (`shrabon-playworks-api`) | **READY (Deploy First)** | Builds cleanly (`tsc`), `DB_SSL=true`, `trust proxy = 1` in `production`, `15 MiB` raw video cap, `2 MiB` global JSON cap (exempting `/assets/files` at `30 MiB`), Argon2id + `sp_session`/`sp_csrf` (`SameSite=Strict; Secure`). |
| **Isolated Game Origin** | Cloudflare Pages (`shrabon-playworks-games`) | **READY (Verify Secrets)** | `wrangler.toml` `MAIN_SITE_ORIGIN` matches `NEXT_PUBLIC_SITE_ORIGIN`; `wrangler pages functions build` passed; `PREVIEW_TOKEN_SECRET` must match Render `GAME_PREVIEW_TOKEN_SECRET`. |
| **Frontend & Proxy** | Cloudflare Workers (`shrabon-playworks-web`, `@opennextjs/cloudflare`) | **READY WITH BUILD REQUIREMENT** | `wrangler.jsonc` runtime `vars` match production URLs. Must build with `NODE_ENV=production` and explicit `API_INTERNAL_ORIGIN`, `NEXT_PUBLIC_SITE_ORIGIN`, `NEXT_PUBLIC_GAME_ORIGIN`, and scan `.open-next/` for zero `localhost` leakage before `wrangler deploy`. |

---

## 2. Production Environment Variable Matrix (Names Only)

### Render API (`shrabon-playworks-api`)
- Required: `NODE_ENV=production`, `API_PORT` (Render `PORT`), `WEB_ORIGIN`, `DATABASE_URL`, `DB_SSL=true`, `DB_POOL_MAX=5`, `GAME_STORAGE_DRIVER=s3`, `GAME_STORAGE_S3_ENDPOINT`, `GAME_STORAGE_S3_REGION` (must match B2 region, e.g., `eu-central-003`), `GAME_STORAGE_S3_BUCKET`, `GAME_STORAGE_S3_ACCESS_KEY_ID` (RW), `GAME_STORAGE_S3_SECRET_ACCESS_KEY` (RW), `GAME_PREVIEW_TOKEN_SECRET` (32+ chars), `SESSION_TTL_HOURS=12`.
- Optional: `RESEND_API_KEY`, `CONTACT_FROM`, `CONTACT_TO`.

### Cloudflare Pages (`shrabon-playworks-games`)
- `MAIN_SITE_ORIGIN` (`apps/game-origin/wrangler.toml`)
- Secrets: `GAME_STORAGE_S3_ENDPOINT`, `GAME_STORAGE_S3_REGION`, `GAME_STORAGE_S3_BUCKET`, `GAME_STORAGE_S3_ACCESS_KEY_ID` (Read-Only), `GAME_STORAGE_S3_SECRET_ACCESS_KEY` (Read-Only), `PREVIEW_TOKEN_SECRET` (must match Render `GAME_PREVIEW_TOKEN_SECRET`).

### Cloudflare Workers (`shrabon-playworks-web`)
- Build & Runtime: `NODE_ENV=production`, `API_INTERNAL_ORIGIN`, `NEXT_PUBLIC_SITE_ORIGIN`, `NEXT_PUBLIC_GAME_ORIGIN`.

---

## 3. Remaining Technical & Operational Risks (`L3`) & Monitoring Plan

### Accepted Free-Tier Constraints
1. **Cloudflare Worker Proxy Memory (`128 MB`) & `15 MiB` Video / `15 MiB` ZIP Buffering on Render Free (`512 MB` RAM):**
   - `apps/web/next.config.ts` sets `experimental.proxyClientMaxBodySize: "64mb"`, and backend/frontend enforce `15 MiB` max preview videos (`15 MiB` compressed / `50 MiB` expanded max ZIP).
   - Both video uploads and ZIP staging buffer in Node memory (`express.raw` + `stagePackage` `readFile`). Simultaneous `15 MiB` uploads from multiple admins are bounded by `gameUploadLimit` (`6` requests / `15 min` per IP).
2. **In-Memory Rate Limiting (`express-rate-limit` Default Store):**
   - `adminLimit` (`8/15m`), `contactLimit` (`5/1h`), `gameUploadLimit` (`6/15m`), and `/api` (`180/1m`) counters live in Render single-process memory and reset on service restarts/cold starts.
3. **Render Free Cold Starts (`15 min` Idle Spin-Down):** First API request after idle takes `30–60s`.
4. **Cloudflare Bot Fight Mode (`workers.dev`):** Non-browser HTTP clients may hit edge `403` challenges; smoke-verify Studio flows in a real browser.
5. **Untested Live B2/Render Production Network Call During Audit:** By design (strict no-production-mutation rule), S3/B2 compatibility was verified against local/mock S3 fixtures rather than live production B2 writes.

### Practical Initial-Launch Monitoring Plan (Zero Paid Services)
- **Render Dashboard (Metrics & Logs):** Watch `Memory Usage` during admin uploads (alert manually if sustained > `400 MB` of `512 MB`), monitor `HTTP 5xx` / `OOM` restarts, and check structured `api_error` / `PayloadTooLargeError` / `unpublish_cleanup_failure` logs.
- **Cloudflare Workers & Pages Dashboards:** Monitor Worker `Errors` / `CPU Time` / `1102` memory exceptions when uploading `10–15 MiB` clips, and Pages Functions error rates for `shrabon-playworks-games`.
- **Backblaze B2 Cap Alerts:** Monitor daily Class B/C `HeadObject`/`GetObject` transaction counts and bucket size (`shrabon-playworks-assets-2026`).
- **Neon Console:** Confirm storage & compute active-time stay within free-tier quotas.

### Future Architecture Improvements (Deferred)
- **Direct-to-B2 Presigned `PUT` Uploads:** Eliminates Worker/Render RAM buffering for `>15 MiB` (`100 MiB`) preview videos (`intent` -> presigned B2 `PUT` -> `complete` `HeadObject` + 64-byte magic-byte range read).
- **Distributed Rate-Limit Store:** Add Redis/Upstash `rate-limit` store only if scaling Render API beyond a single instance.
- **Private Draft Replacement Media on Live Published Games:** Optional additive `005_draft_media_paths.sql` if editing artwork privately on live published games without unpublishing becomes required.

---

## 4. Rollback Plan

- **Render API (`shrabon-playworks-api`):** Render Dashboard -> **Deploys** -> **Rollback** to prior verified deployment. No DB rollback required (`001`–`004` remain forward/backward compatible).
- **Cloudflare Pages (`shrabon-playworks-games`):** Cloudflare Dashboard -> Pages `shrabon-playworks-games` -> **Deployments** -> re-promote prior verified deployment (`5cccc4a2`).
- **Cloudflare Workers (`shrabon-playworks-web`):** Run `npx wrangler rollback` inside `apps/web` or promote prior healthy version in Cloudflare Workers Dashboard.
- **Neon Database:** Recovery branch `pre-004-snapshot` (`br-restless-waterfall-binemb5a`) remains intact.

---

## 5. Deployment Checklist & Explicit Owner Approval Gates

1. **Gate 1 — Owner Git Commit & Push Approval:** Review `git status --short`, stage approved source/test/doc files (excluding `.env`, `.dev.vars`, `.neon`, `apps/games/data/`, `.next/`, `.open-next/`, `dist/`), commit on `hosting-demo-prep`, and push.
2. **Gate 2 — Owner Neon & B2 Pre-Flight Approval:** Confirm read-only Neon check (`001`–`004`, `3` `draft` games) and read-only B2 key/region check (`not auto`).
3. **Gate 3 — Owner Render API Deploy Approval:** Deploy `shrabon-playworks-api`, verify `/api/v1/healthz` -> `200`, `/api/v1/games` -> `[]`, anonymous `/api/v1/admin/overview` -> `401`, anonymous `/api/v1/admin/games/:id/media/...` -> `401`.
4. **Gate 4 — Owner Cloudflare Pages Verify/Deploy Approval:** Verify Pages secrets (`PREVIEW_TOKEN_SECRET`, Read-Only B2 key) and deploy `shrabon-playworks-games` if releasing `apps/game-origin` updates.
5. **Gate 5 — Owner Cloudflare Workers Frontend Build & Deploy Approval:** Run `opennextjs-cloudflare build` with `NODE_ENV=production` + production URLs, scan `.open-next/` for zero `localhost` strings, and run `wrangler deploy`.
6. **Gate 6 — Post-Deploy Read & Draft-Only Smoke QA:** Verify homepage CSP (`frame-src` -> `shrabon-playworks-games.pages.dev`), `/studio-db7264f5d3881b46` login, Settings (`Max Preview Video: 15.00 MiB`), isolated draft preview, and confirm all `3` existing games stay `draft`. *(Publishing any game requires a separate explicit owner decision.)*
