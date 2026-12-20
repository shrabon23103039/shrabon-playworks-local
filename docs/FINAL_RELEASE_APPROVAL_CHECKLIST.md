# Shrabon Playworks — Final Release Approval Checklist

**Date:** 2026-12-01  
**Readiness Verdict:** **READY WITH DOCUMENTED RISKS** *(safe for owner-approved Git commit and gated deployment; zero production mutations performed)*

---

## 1. Exact Git Branch & Current Working-Tree State

- **Active Branch:** `hosting-demo-prep`
- **HEAD Commit:** `ae1c84c docs: add P11-P13 release audits and 20-game draft archive`
- **Diff Hygiene (`git diff --check`):** Clean (`0` whitespace/conflict errors).
- **Dependency Diff (`package.json`, `apps/*/package.json`):** Zero unexpected dependency changes.
- **Secret / Private Data Exclusion Check:** Zero `.env`, `.dev.vars`, `.neon`, or `apps/games/data/` files tracked or staged; temporary E2E directories and background daemons removed.

---

## 2. Complete Inventory of Changed & Untracked Files

### Modified Tracked Files (`33` files)
- **Root:** `.env.example`
- **API (`apps/api`):** `src/admin-catalog-routes.ts`, `src/app.ts`, `src/game-assets.ts`, `src/game-storage.ts`, `test/game-storage-s3.test.ts`
- **Game Origin (`apps/game-origin`):** `public/_headers`, `src/serve.ts`, `test/serve.test.ts`
- **Web (`apps/web`):** `next.config.ts`, `src/proxy.ts`, `src/lib/admin-routes.ts`, `src/lib/game-media.ts`, `src/lib/messages.ts`, `src/lib/types.ts`, `src/components/game-cover.tsx`, `src/components/game-detail-page.tsx`, `src/components/game-grid.tsx`, `src/components/home-page.tsx`, `test/admin-route.test.ts`, `test/game-media.test.ts`, plus `12` Studio route pages under `src/app/studio-db7264f5d3881b46/{page.tsx,audit,categories,collections,games,games/[id]/{edit,preview,revisions},games/new,import,tags,upload}/page.tsx`

### New / Untracked Files
- **API:** `apps/api/migrations/004_preview_video.sql` *(already applied to Neon)*, `apps/api/src/admin-studio-routes.ts`, `apps/api/src/media-lifecycle.ts`, `apps/api/test/admin-studio-routes.test.ts`, `apps/api/test/draft-media-privacy.test.ts`, `apps/api/test/remediation-regressions.test.ts`
- **Game Origin:** `apps/game-origin/public/index.html`
- **Web:** `apps/web/src/app/studio-db7264f5d3881b46/{analytics,media,settings}/page.tsx`, `apps/web/src/components/studio-pages.tsx`, `apps/web/src/components/studio-ui.tsx`
- **Docs (`docs/`):** `ADMIN_STUDIO_IMPLEMENTATION.md`, `ADMIN_STUDIO_REMEDIATION_REPORT.md`, `DRAFT_MEDIA_PRIVACY_IMPLEMENTATION_PLAN.md`, `DRAFT_MEDIA_PRIVACY_IMPLEMENTATION_REPORT.md`, `FINAL_ADMIN_STUDIO_INTEGRATION_AUDIT.md`, `FINAL_DEPLOYMENT_READINESS_REPORT.md`, `FINAL_DEPLOYMENT_RUNBOOK.md`, `FINAL_PRODUCTION_READINESS_REVIEW.md`, `FINAL_RELEASE_APPROVAL_CHECKLIST.md`, `FINAL_SECURITY_AUDIT.md`, `GAME_ORIGIN_LANDING_PAGE_DEPLOYMENT.md`, `GAME_ORIGIN_LANDING_PAGE_IMPLEMENTATION.md`, `GAME_ORIGIN_UI_AUDIT.md`, `P14`–`P20` historical deployment docs, `PRODUCTION_DEPLOYMENT_REPORT.md`, `PRODUCTION_READINESS_AUDIT.md`

---

## 3. Actual Test & Build Results (Executed Post-Final-Edit)

| Check / Suite | Command / Target | Result |
|---|---|---|
| `npm run typecheck` | All 4 packages (`@playworks/api`, `@playworks/games`, `@playworks/game-origin`, `@playworks/web`) | **PASS** (`0` errors) |
| `npm run lint` | ESLint across all 4 packages | **PASS** (`0` errors, `0` warnings) |
| `npm run test` | `@playworks/api` (`29/29`), `@playworks/game-origin` (`8/8`), `@playworks/web` (`14/14`) | **51/51 PASS** |
| `npm run build` | `api` (`tsc`), `games` (`tsc`), `game-origin` (`wrangler pages functions build`), `web` (`next build` with `proxyClientMaxBodySize: "64mb"`) | **4/4 PASS** |
| Playwright E2E (`Part 1`, `Part 2`, `Part 3`) | Chromium against isolated PGlite (`001–004`), temp `LocalGameAssetStorage`, `@playworks/games` (`:4002`), `next start` (`:3000`); fresh API restart between parts for `gameUploadLimit` | **24/24 PASS** (`15` + `4` + `5`; `0` console errors, `0` page errors, `0` `5xx`) |
| Neon Read-Only Check | `shrabon-playworks-prod` / `production` (`br-small-dream-bitqmjc5`) / `playworks` | **PASS** (`001`–`004` present, no `005`, `3` `draft` games untouched) |

---

## 4. Remaining Accepted Risks (L3) & Monitoring

- **Worker `128 MB` Memory & Render Free `512 MB` RAM:** Preview videos are capped at `15 MiB` (ZIPs `15 MiB` compressed / `50 MiB` expanded) with in-memory buffering bounded by `gameUploadLimit` (`6` uploads / `15 min` per IP). Direct-to-B2 presigned `PUT` uploads remain deferred.
- **In-Memory Rate Limiters:** Counters live in single-instance Render RAM (reset on restarts/cold starts).
- **Render Free Cold Starts (`30–60s` after `15m` idle)** & **Cloudflare Bot Fight Mode on `workers.dev`** (`403` for non-browser automation).
- **Monitoring:** Watch Render Memory/5xx logs, Cloudflare Worker CPU/`1102` errors, B2 daily Class B/C requests, and Neon quota metrics during initial launch.

---

## 5. Required Production Environment Variable Names (Values Never Printed)

- **Render API (`shrabon-playworks-api`):** `NODE_ENV`, `API_PORT` (Render `PORT`), `WEB_ORIGIN`, `DATABASE_URL`, `DB_SSL`, `DB_POOL_MAX`, `GAME_STORAGE_DRIVER`, `GAME_STORAGE_S3_ENDPOINT`, `GAME_STORAGE_S3_REGION` *(explicit B2 region, not `"auto"`)*, `GAME_STORAGE_S3_BUCKET`, `GAME_STORAGE_S3_ACCESS_KEY_ID`, `GAME_STORAGE_S3_SECRET_ACCESS_KEY`, `GAME_PREVIEW_TOKEN_SECRET`, `SESSION_TTL_HOURS`, optional `RESEND_API_KEY`, `CONTACT_FROM`, `CONTACT_TO`.
- **Cloudflare Pages (`shrabon-playworks-games`):** `MAIN_SITE_ORIGIN` (`apps/game-origin/wrangler.toml`), plus secrets `GAME_STORAGE_S3_ENDPOINT`, `GAME_STORAGE_S3_REGION`, `GAME_STORAGE_S3_BUCKET`, `GAME_STORAGE_S3_ACCESS_KEY_ID` (**Read-Only**), `GAME_STORAGE_S3_SECRET_ACCESS_KEY` (**Read-Only**), `PREVIEW_TOKEN_SECRET` *(matching Render `GAME_PREVIEW_TOKEN_SECRET`)*.
- **Cloudflare Workers (`shrabon-playworks-web`):** `NODE_ENV`, `API_INTERNAL_ORIGIN`, `NEXT_PUBLIC_SITE_ORIGIN`, `NEXT_PUBLIC_GAME_ORIGIN` *(supplied both at OpenNext build time and in `wrangler.jsonc` `vars`)*.

---

## 6. Render Deployment Sequence (`shrabon-playworks-api` — Deploy First)

1. Confirm Render env vars match Section 5 (`DB_SSL=true`, `GAME_STORAGE_DRIVER=s3`, matching B2 region).
2. Trigger deploy (`npm ci && npm run build --workspace @playworks/api`, start `npm run start --workspace @playworks/api`).
3. Smoke-check `GET /api/v1/healthz` (`200 {"status":"ok"}`), `GET /api/v1/games` (`[]`), anonymous `GET /api/v1/admin/overview` (`401`), and anonymous `GET /api/v1/admin/games/:id/media/...` (`401`).

---

## 7. Cloudflare Pages Deployment Sequence (`shrabon-playworks-games`)

1. Verify `npx wrangler pages secret list --project-name shrabon-playworks-games` has all 6 secrets including Read-Only B2 key and matching `PREVIEW_TOKEN_SECRET`.
2. Build (`npm run build --workspace @playworks/game-origin`) and deploy (`npm run deploy --workspace @playworks/game-origin` inside `apps/game-origin`).
3. Smoke-check `GET /` (`200`), unpublished `/single/<id>/index.html` (`404`), and forged `/preview-single/...` (`404`).

---

## 8. Cloudflare Workers Deployment Sequence (`shrabon-playworks-web`)

1. In `apps/web`, set `NODE_ENV="production"`, `API_INTERNAL_ORIGIN`, `NEXT_PUBLIC_SITE_ORIGIN`, `NEXT_PUBLIC_GAME_ORIGIN`, and run `npx opennextjs-cloudflare build`.
2. Scan `.open-next/middleware/handler.mjs` and `.open-next/server-functions` to verify production URLs are baked in with **zero** `localhost` strings.
3. Run `npx wrangler deploy` inside `apps/web`.
4. Verify homepage CSP (`frame-src 'self' https://shrabon-playworks-games.pages.dev`), `/robots.txt`, `/sitemap.xml`, `/admin` (`404`), Studio login, Settings (`Max Preview Video: 15.00 MiB`), and draft isolated preview.

---

## 9. Neon & Backblaze B2 Verification

- **Neon (`shrabon-playworks-prod` / `br-small-dream-bitqmjc5` / `playworks`):** Migrations `001`–`004` applied (`2026-12-01T06:02:52.581Z`), `005` absent, recovery branch `pre-004-snapshot` (`br-restless-waterfall-binemb5a`) intact, and all `3` games (`meteor-dash`, `orbit-memory`, `production-origin-smoke-test-mx24di01`) remain `draft`.
- **Backblaze B2 (`shrabon-playworks-assets-2026`):** Confirm bucket ACL is Private (`not allPublic`), RW key on Render vs Read-Only key on Pages, and no unintended test objects under `packages/`.

---

## 10. Rollback Steps

- **Render API:** Render Dashboard -> `shrabon-playworks-api` -> **Deploys** -> **Rollback** to prior healthy build.
- **Cloudflare Pages:** Cloudflare Dashboard -> `shrabon-playworks-games` -> **Deployments** -> re-promote `5cccc4a2`.
- **Cloudflare Workers:** Run `npx wrangler rollback` inside `apps/web` or promote prior version in Dashboard.
- **Neon Database:** Restore/promote from `pre-004-snapshot` (`br-restless-waterfall-binemb5a`) if ever needed (`001`–`004` require no rollback).

---

## 11. Explicit Owner Approval Gates

- [ ] **Gate 1 (Git):** Owner reviews `git status --short` and approves commit & push on `hosting-demo-prep`.
- [ ] **Gate 2 (Pre-Flight):** Owner confirms Neon read-only baseline and B2 Read-Only/RW key + region settings.
- [ ] **Gate 3 (Render API):** Owner approves deploying `shrabon-playworks-api`.
- [ ] **Gate 4 (Cloudflare Pages):** Owner approves verifying/deploying `shrabon-playworks-games`.
- [ ] **Gate 5 (Cloudflare Workers):** Owner approves building and deploying `shrabon-playworks-web`.
- [ ] **Gate 6 (Post-Deploy QA & Publishing):** Owner approves browser smoke QA while keeping all `3` existing games `draft` (separate explicit owner approval required before publishing any game).
