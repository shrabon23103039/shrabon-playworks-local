# Shrabon Playworks — Draft Media Privacy & 15 MiB Upload Implementation Report

**Date:** 2026-12-01  
**Branch:** `hosting-demo-prep` (local workspace; zero commits, zero pushes, zero deployments)  
**Plan Implemented:** [`DRAFT_MEDIA_PRIVACY_IMPLEMENTATION_PLAN.md`](./DRAFT_MEDIA_PRIVACY_IMPLEMENTATION_PLAN.md)  
**Strict Production Safety Compliance:**
- Zero production Neon database writes or migrations (`001_initial.sql` through `004_preview_video.sql` unchanged; `3` existing `draft` games untouched).
- Zero production Backblaze B2 uploads, deletions, or modifications.
- Zero deployments to Render, Cloudflare Workers, or Cloudflare Pages.
- Zero secret rotations, environment modifications, billing changes, or game publications.
- Zero git commits or pushes; all pre-existing uncommitted owner edits preserved.

---

## 1. Summary of Implemented Architecture

### 1.1 Zero-Migration Draft Media Privacy Lifecycle
1. **Staged Private Storage Separation (`apps/api/src/game-storage.ts`, `apps/api/src/media-lifecycle.ts`):**
   - Extended `GameAssetStorage`, `LocalGameAssetStorage`, and `S3GameAssetStorage` with `statStagedObject`, `openStagedObjectStream`, and `ensureStagedFromPublished`, plus pre-stat `knownInfo` reuse on both `openStagedObjectStream` and `openPublishedObjectStream` (eliminating duplicate `HeadObject` round-trips per range GET on B2/S3).
   - Non-published games (`draft`, `unpublished`, `archived`) now stage uploaded thumbnails (`<= 5 MiB`) and gameplay preview videos (`<= 15 MiB`) exclusively under `staging/<mediaId>/` (`staging/<mediaId>/thumbnail.<ext>` or `preview.<ext>`) without copying to `packages/<mediaId>/`.
   - Stored database URLs while non-published follow the authenticated canonical format:
     `/api/v1/admin/games/:gameId/media/:mediaId/:filename`
2. **Authenticated Draft Media Streaming (`apps/api/src/admin-studio-routes.ts`):**
   - Added `GET` (and Express automatic `HEAD`) handler `/api/v1/admin/games/:id/media/:mediaId/:filename` behind `requireAdmin`.
   - Validates `:id` (`UUID`), `:mediaId` (`UUID`), and filename regex (`thumbnail.<ext>` / `preview.<ext>`), verifies ownership against `games.{thumbnail_path,preview_video_path}` or `game_revisions.metadata_snapshot` (returning `404` for cross-game IDOR lookups), and streams from `"staged"` (falling back defensively to `"published"` only if an unmigrated live object is requested).
   - Sends private security headers (`Cache-Control: private, no-store, max-age=0`, `Pragma: no-cache`, `X-Content-Type-Options: nosniff`, `Cross-Origin-Resource-Policy: same-origin`), full `HTTP 200`/`206`/`HEAD`/`416` byte-range support, and `response.on("close", ...)` stream teardown on client aborts.
   - Updated `GET /api/v1/admin/games/:id/preview` (`apps/api/src/app.ts`) to include `thumbnailPath` and `previewVideoPath` so Admin Studio `PreviewContent` displays authenticated private draft cover and gameplay video previews cleanly.
3. **Atomic Promotion, Demotion, Rollback, and Cleanup (`apps/api/src/media-lifecycle.ts`, `apps/api/src/app.ts`, `apps/api/src/admin-catalog-routes.ts`):**
   - `POST /api/v1/admin/games/:id/publish`: promotes staged media to `packages/<mediaId>/` via `promoteMediaForPublish`, rewrites URLs to `/api/v1/thumbnails/:mediaId/:filename` and `/api/v1/preview-videos/:mediaId/:filename`, persists them into `game_revisions.metadata_snapshot`, and rolls back newly published public media (`unpublishPackage`) if the DB transaction fails.
   - `POST /api/v1/admin/games/:id/unpublish` & `PATCH /api/v1/admin/games/:id/status` (`"unpublished"` / `"archived"`): calls `demoteMediaForNonPublished` to ensure `staging/<mediaId>/` exists (via `ensureStagedFromPublished` for legacy published-only assets), deletes `packages/<mediaId>/` (unless referenced by another published game), and rewrites DB paths back to `/api/v1/admin/games/:id/media/...`.
   - `POST /api/v1/admin/games/:id/rollback`: restores `thumbnailPath` and `previewVideoPath` from the target revision's `metadata_snapshot` (with backward-compatible fallback when older snapshots omit media keys) and re-promotes them cleanly.
   - `cleanupSupersededMedia`: discards unreferenced replaced draft media (`staging/<oldMediaId>/`) when overwritten, while preserving any media referenced by `game_revisions.metadata_snapshot` or another published game.
   - Defense-in-depth in `apps/api/src/app.ts`: `publicGame()` strips any `/api/v1/admin/` path via `filterPublicMediaPath()`; `POST /api/v1/admin/games` and `PATCH /api/v1/admin/games/:id` reject cross-game or private draft media path injection (`400`).

### 1.2 `15 MiB` Gameplay Preview Video Restriction & Proxy Alignment
- **Backend (`apps/api/src/media-lifecycle.ts`, `apps/api/src/admin-studio-routes.ts`):**
  - Enforces `MAX_PREVIEW_VIDEO_BYTES = 15 * 1024 * 1024` (`15 MiB`) in `raw({ type: ["video/mp4", "video/webm"], limit: MAX_PREVIEW_VIDEO_BYTES })`, returning `413` above `15 MiB` and preserving MP4/WebM magic-byte checks (`400` on spoofed payloads) plus `200`/`206`/`HEAD`/`416` streaming.
  - Exposes `limits.maxThumbnailBytes` (`5 MiB`) and `limits.maxPreviewVideoBytes` (`15 MiB`) in `/api/v1/admin/config` and `/api/v1/admin/settings`.
- **Frontend & Proxy (`apps/web/src/components/studio-pages.tsx`, `apps/web/next.config.ts`):**
  - `EditGameContent` validates thumbnail size (`<= 5 MiB`), video MIME/extension (`.mp4`/`.webm`), and video size (`<= 15 MiB`) **before** `file.arrayBuffer()`, showing `"Preview video must be 15 MiB or smaller."` immediately cleanly and mapping HTTP `413` responses clearly.
  - `SettingsContent` displays both `Max Thumbnail` (`5.00 MiB`) and `Max Preview Video` (`15.00 MiB`).
  - `apps/web/next.config.ts` adds `experimental: { proxyClientMaxBodySize: "64mb" }` after Playwright E2E surfaced Next.js 16's default `10 MB` request-body proxy truncation warning (`Request body exceeded 10MB...`) on `>10 MiB` `/api/v1/...` video uploads.

---

## 2. Files Created & Modified in This Implementation

### Modified Source & Config Files
- `apps/api/src/game-storage.ts` — staged stat/stream & legacy backup (`statStagedObject`, `openStagedObjectStream`, `ensureStagedFromPublished`, single-`HeadObject` `knownInfo`).
- `apps/api/src/admin-studio-routes.ts` — `15 MiB` limit, private draft staging/URL assignment, cleanup on replacement/failure, authenticated `GET /admin/games/:id/media/:mediaId/:filename`, `/admin/media` staged status reporting, `/config` & `/settings` limits.
- `apps/api/src/admin-catalog-routes.ts` — media demotion when setting `unpublished`/`archived`.
- `apps/api/src/app.ts` — `publicGame()` `/api/v1/admin/` filter, `POST`/`PATCH` draft media guards, atomic publish promotion + rollback cleanup, `unpublish` demotion, `rollback` media restoration, `/games/:id/preview` returning `thumbnailPath`/`previewVideoPath`, `serveStorageMedia` public range streaming.
- `apps/web/src/components/studio-pages.tsx` — pre-read `5 MiB` / `15 MiB` validation, `413` handling, draft vs published messaging, `PreviewContent` Cover & Video Preview cards, `SettingsContent` `Max Thumbnail` & `Max Preview Video`.
- `apps/web/next.config.ts` — `experimental.proxyClientMaxBodySize: "64mb"`.

### Created Source & Test Files
- `apps/api/src/media-lifecycle.ts` — shared media limits, URL builders/parsers, promotion/demotion/cleanup helpers, and range-streaming responder.
- `apps/api/test/draft-media-privacy.test.ts` — comprehensive 4-group integration suite covering anonymous `401`/`404`, IDOR `404`/`400`, private headers & `200`/`206`/`HEAD`/`416`, `/preview` media fields, publish promotion, publish failure compensating cleanup, unpublish/archive demotion (including legacy published-only backup), revision rollback, superseded draft cleanup & revision retention, `publicGame()` leak filter, exact `15 MiB` accept, `15 MiB + 1` byte `413`, and magic-byte `400`.
- Updated `apps/api/test/admin-studio-routes.test.ts` and `apps/api/test/game-storage-s3.test.ts` — private draft upload/serving assertions, `15 MiB` settings check, and S3 mock `Range`/`HeadObject` staged + published + legacy backup tests.

### Updated Documentation
- `docs/DRAFT_MEDIA_PRIVACY_IMPLEMENTATION_PLAN.md`
- `docs/FINAL_PRODUCTION_READINESS_REVIEW.md`
- `docs/FINAL_DEPLOYMENT_RUNBOOK.md`
- `docs/DRAFT_MEDIA_PRIVACY_IMPLEMENTATION_REPORT.md` (this report)

---

## 3. Verification Results (Observed After Final Code Edits)

| Check / Suite | Command / Target | Result |
|---|---|---|
| Workspace `typecheck` | `npm run typecheck` (`api`, `games`, `game-origin`, `web`) | **PASS** (`0` errors) |
| Workspace `lint` | `npm run lint` (`eslint` across all 4 workspaces) | **PASS** (`0` errors, `0` warnings) |
| Workspace `test` | `npm run test` (`api`: `28/28`, `game-origin`: `8/8`, `web`: `14/14`) | **50/50 PASS** |
| Workspace `build` | `npm run build` (`tsc`, `wrangler pages functions build`, `next build` with `proxyClientMaxBodySize: "64mb"`) | **4/4 PASS** |
| Playwright E2E Part 1 (`scratch/e2e_admin_studio_part1.mjs`) | Authenticated Chromium against `@electric-sql/pglite` (`001–004`), temp `LocalGameAssetStorage`, `@playworks/games` (`:4002`), `next start` (`:3000`); includes private draft upload (`401` incognito, `404` public, `206` auth range, `private, no-store, max-age=0`), `PreviewContent` draft Cover & Video, Publish public promotion (`200` incognito), Unpublish demotion (`404` public) | **15/15 PASS** (`0` console errors, `0` page errors, `0` `5xx`) |
| Playwright E2E Part 2 (`scratch/e2e_admin_studio_part2.mjs`) | Single ZIP, Multi-Game ZIP root picker, Multi-file `/assets/files`, Bulk ZIP Import UI | **4/4 PASS** (`0` console errors, `0` page errors, `0` `5xx`) |
| Playwright E2E Part 3 (`scratch/e2e_admin_studio_part3.mjs`) | Invalid HTML validation, spoofed PNG `400`, missing CSRF `403`, forged preview token `404`, `15.00 MiB` Settings row, **`12 MiB` proxy upload without truncation (`201` + full `Content-Length`)**, client `>15 MiB` rejection toast, and direct API `15 MiB + 1 byte` `413` | **5/5 PASS** (`0` console errors, `0` page errors, `0` `5xx`) |
| Neon Read-Only Check (Neon MCP) | `shrabon-playworks-prod` / `production` (`br-small-dream-bitqmjc5`) / `playworks` | **PASS** — `schema_migrations` (`001`–`004`), `games.preview_video_path` (`text`, `YES`), all `3` existing games (`meteor-dash`, `orbit-memory`, `production-origin-smoke-test-mx24di01`) untouched as `draft` |

> **E2E Operational Note:** Part 1, Part 2, and Part 3 Playwright suites ran sequentially against fresh local API daemon instances between parts (sharing the same PGlite DB & storage directories) because `app.ts` enforces `gameUploadLimit` at `6` uploads/inspects per `15` minutes in production security posture. All E2E background daemons and temp directories were cleaned up after completion.

---

## 4. Remaining Risks & Pre-Deployment Prerequisites

1. **Git Commit & Review (`hosting-demo-prep`):** Workspace contains the Studio, media privacy, and doc changes cleanly ready for owner review and commit/push (ensure `.env`, `.dev.vars`, `.neon`, `apps/games/data/`, `.next/`, `.open-next/`, and `dist/` stay excluded).
2. **Cloudflare Worker Proxy Body Limits in Production:** While `apps/web/next.config.ts` raises Next.js's internal `proxyClientMaxBodySize` to `"64mb"`, `@opennextjs/cloudflare` still runs Next.js rewrites inside Cloudflare Worker memory limits (`128 MB`), which makes keeping preview videos capped at **`<= 15 MiB`** essential until a future direct-to-B2 presigned upload flow is adopted.
3. **Production Deployment Order (Requires Explicit Owner Approval):**
   1. Deploy updated **API (`shrabon-playworks-api` on Render)** first and verify `/api/v1/healthz`.
   2. Verify/deploy **Isolated Game Origin (`shrabon-playworks-games` on Cloudflare Pages)** if releasing `apps/game-origin` updates alongside Studio.
   3. Build & deploy **Frontend (`shrabon-playworks-web` on Cloudflare Workers)** with production origins verified (`.open-next/middleware/handler.mjs` clean of `localhost`).
   4. Perform read-only & draft-only post-deploy smoke verification while keeping all `3` existing games unpublished unless the owner explicitly authorizes publishing.
