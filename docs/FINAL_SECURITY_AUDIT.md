# Shrabon Playworks — Final Independent Security Audit

**Audit Date:** 2026-12-01  
**Branch:** `hosting-demo-prep` (uncommitted local workspace; zero commits, zero pushes, zero deployments)  
**Verdict:** **READY WITH DOCUMENTED RISKS** *(all Critical/High/Medium code findings remediated locally; operational risks documented below)*

---

## 1. Executive Summary & Scope

An independent code-level security and lifecycle audit was performed across the Shrabon Playworks API (`@playworks/api`), isolated game origin (`@playworks/game-origin`, `@playworks/games`), and Next.js Admin Studio / Portal (`@playworks/web`) following the Draft Media Privacy and `15 MiB` gameplay preview video implementation.

All automated checks (`typecheck`, `lint`, `51/51` unit/integration tests, `4/4` production builds), authenticated Playwright E2E suites (`24/24` checks across Parts 1–3), and read-only Neon production database verification (`shrabon-playworks-prod` / `br-small-dream-bitqmjc5` / `playworks`) were independently executed after the final code edit.

---

## 2. Findings by Severity

### Critical Findings
- **None found.** Authentication (`requireAdmin`), double-submit CSRF (`sp_csrf` / `X-CSRF-Token`), isolated game-origin CSP (`sandbox="allow-scripts"` for ZIP, inline CSP for `single_html`, `Referrer-Policy: no-referrer`), HMAC preview tokens (`300s` TTL), and draft-vs-published media separation all enforce fail-closed boundaries.

### High Findings (Remediated Locally)
1. **H1 — Missing Row-Level `FOR UPDATE` Locking & Compensating Cleanup in Unpublish / Archive / Rollback (`REMEDIATED`):**
   - **Files:** `apps/api/src/app.ts` (`POST /admin/games/:id/unpublish`, `POST /admin/games/:id/rollback`), `apps/api/src/admin-catalog-routes.ts` (`PATCH /admin/games/:id/status`), `apps/api/src/media-lifecycle.ts`.
   - **Issue:** Unlike `POST /publish`, `unpublish`, `PATCH /status`, and `rollback` previously ran without `BEGIN ... SELECT ... FOR UPDATE ... COMMIT`. Additionally, `unpublish` and `PATCH /status` deleted `packages/<mediaId>/` before rewriting `games.{thumbnail_path,preview_video_path}`, and `rollback` lacked compensating `unpublishPackage` cleanup on SQL failure. Concurrent `publish` + `unpublish` or mid-operation DB failures could leave `games` pointing to deleted `404` media or leave orphaned public objects in `packages/`.
   - **Local Remediation:** Extracted `transitionGameToNonPublished()` and `prepareDemoteMediaToDraft()` / `finalizeUnpublishMedia()` in `apps/api/src/media-lifecycle.ts` so `unpublish` and `PATCH /status` run inside `FOR UPDATE` transactions, ensure `staging/` backups exist before DB commit, and delete `packages/` only after `COMMIT`. Wrapped `POST /rollback` in `BEGIN ... FOR UPDATE ... COMMIT` with compensating `unpublishGamePackage` / `unpublishPackage` cleanup on failure.
   - **Regression Test:** Added rollback DB-failure compensating cleanup assertion in `apps/api/test/draft-media-privacy.test.ts`.

### Medium Findings (Remediated Locally)
2. **M1 — Unconstrained `thumbnailPath` / `previewVideoPath` Strings in `GameInput` & Protocol-Relative UI Paths (`REMEDIATED`):**
   - **Files:** `apps/api/src/app.ts` (`GameInput`, `PATCH /admin/games/:id`), `apps/api/src/media-lifecycle.ts` (`isSafeMediaPath`, `filterPublicMediaPath`), `apps/web/src/lib/game-media.ts` (`getGameCoverPath`, `getGamePreviewVideoPath`).
   - **Issue:** `GameInput` previously accepted any string up to `300` characters (`https://...`, `//...`, `javascript:...`, `../...`), and `PATCH /games/:id` did not block assigning a private `/api/v1/admin/` path onto an already-`published` game. Frontend `getGameCoverPath`/`getGamePreviewVideoPath` checked only `.startsWith("/")`, which allowed protocol-relative `//...` paths.
   - **Local Remediation:** Added strict `isSafeMediaPath()` validation to `GameInput`, tightened `filterPublicMediaPath()` and `getGameCoverPath()`/`getGamePreviewVideoPath()` to reject `//` protocol-relative paths, and blocked `PATCH /games/:id` from assigning `/api/v1/admin/` paths when `status === 'published'`.
   - **Regression Tests:** Added scheme/traversal/`//`/published-draft-injection tests in `apps/api/test/draft-media-privacy.test.ts` and `apps/web/test/game-media.test.ts`.

### Low / Informational Findings (Documented)
3. **L1 — Duplicated `DATABASE_URL=` Prefix in `.env.example` (`REMEDIATED`):**
   - Fixed `.env.example:5` (`DATABASE_URL=DATABASE_URL=...` -> `DATABASE_URL=...`).
4. **L2 — Stale Deleted Standalone Video Entries in `GET /admin/media` (`REMEDIATED`):**
   - **Files:** `apps/api/src/admin-studio-routes.ts`, `apps/api/test/draft-media-privacy.test.ts`, `apps/api/test/admin-studio-routes.test.ts`.
   - **Local Remediation:** `GET /api/v1/admin/media` now filters `game.preview_video_uploaded` audit rows to videos currently referenced on `games.preview_video_path` or in `game_revisions.metadata_snapshot`, keeping historical `admin_audit_events` intact while preventing deleted draft `404` links from appearing in the Media Library.
5. **L3 — In-Memory Rate Limiters & Single-Process Buffering (`OPEN — Free-Tier Operational Constraint`):**
   - `rateLimit` stores in `apps/api/src/app.ts` (`adminLimit`, `contactLimit`, `gameUploadLimit`, `/api` limiter) use in-memory state (appropriate for single-instance Render Free, not shared across multi-instance horizontal scaling).
   - Media/ZIP uploads use `express.raw` / `readFile` in memory (capped at `15 MiB` for preview video and `15 MiB` compressed / `50 MiB` expanded for ZIPs). Concurrent multi-admin uploads on Render Free (`512 MB` RAM) are bounded by `gameUploadLimit` (`6` requests / `15 min` per IP). See [`FINAL_DEPLOYMENT_READINESS_REPORT.md`](./FINAL_DEPLOYMENT_READINESS_REPORT.md) Section 3 for the initial-launch monitoring plan and future improvements.

---

## 3. Area-by-Area Audit Summary

| Audit Domain | Controls Verified | Status |
|---|---|---|
| **Draft Media Authorization** | `requireAdmin` on all `/api/v1/admin/*` routes (`401` anonymous), cross-game ownership check against `games` + `game_revisions` (`404` IDOR), UUID + strict lowercase regex filename checks, `Cache-Control: private, no-store, max-age=0`, `Pragma: no-cache`, `X-Content-Type-Options: nosniff`, `Cross-Origin-Resource-Policy: same-origin`, `publicGame()` strips `/api/v1/admin/` paths, `GET /admin/games/:id/preview` includes media paths | **PASS** |
| **Media Lifecycle** | Non-published uploads stage only in `staging/<mediaId>/`, `publish` promotes inside `FOR UPDATE` TX with compensating cleanup, `unpublish`/`archive` ensure `staging/` backup (`ensureStagedFromPublished`) and delete `packages/` post-`COMMIT`, `rollback` restores snapshot media inside `FOR UPDATE` TX with compensating cleanup, `cleanupSupersededMedia` preserves revision-referenced & shared media | **PASS** |
| **Storage Security (`Local` & `S3`/`B2`)** | Strict `staging/<uuid>/` vs `packages/<uuid>/` key separation, `assertPackageId` UUID check + `safeRelativePath` traversal block, `stat*` + single-`HeadObject` `knownInfo` range streaming (`200`/`206`/`HEAD`/`416`/`404`), `response.on("close", ...)` stream destroy on client disconnect, opaque `500` without leaking B2 credentials | **PASS** |
| **Upload Security** | Exact `15 MiB` (`15 * 1024 * 1024`) enforcement client-side (pre-`arrayBuffer()`), Express `raw` limit (`413` above `15 MiB`), `next.config.ts` `experimental.proxyClientMaxBodySize: "64mb"` preventing `10 MB` proxy truncation, MP4 (`ftyp`) & WebM (`0x1A45DFA3`) + image magic-byte checks (`400`), `gameUploadLimit` (`6/15m`) | **PASS** |
| **Publishing Security** | `GameInput` rejects unsafe schemes/paths, `POST /games` rejects draft paths (`400`), `PATCH /games/:id` rejects cross-game draft paths & draft paths on `published` games (`400`), `POST /publish` requires prior `validated_at` (`409`) and `requireAdmin` + `requireCsrf` (`401`/`403`) | **PASS** |

---

## 4. Files & Functions Inspected

- **API Core & Lifecycle:** `apps/api/src/app.ts` (`createApiApp`, `GameInput`, `publicGame`, `publish`, `unpublish`, `rollback`, `preview`, `/thumbnails/*`, `/preview-videos/*`), `apps/api/src/media-lifecycle.ts`, `apps/api/src/admin-studio-routes.ts`, `apps/api/src/admin-catalog-routes.ts`, `apps/api/src/game-storage.ts` (`LocalGameAssetStorage`, `S3GameAssetStorage`), `apps/api/src/security.ts`, `apps/api/src/env.ts`, `apps/api/src/db.ts`, `apps/api/src/server.ts`.
- **Frontend & Proxy:** `apps/web/src/components/studio-pages.tsx` (`EditGameContent`, `PreviewContent`, `SettingsContent`), `apps/web/src/lib/game-media.ts`, `apps/web/src/components/game-cover.tsx`, `apps/web/src/lib/api.ts`, `apps/web/next.config.ts`, `apps/web/src/proxy.ts`.
- **Game Origin & Configs:** `apps/game-origin/src/serve.ts`, `apps/game-origin/wrangler.toml`, `apps/web/wrangler.jsonc`, `apps/web/open-next.config.ts`, `package.json`, `.env.example`.

---

## 5. Independent Verification Executed (Post-Final-Edit)

| Check | Exact Scope & Result |
|---|---|
| `npm run typecheck` | All 4 packages (`@playworks/api`, `@playworks/games`, `@playworks/game-origin`, `@playworks/web`) — **PASS (`0` errors)** |
| `npm run lint` | All 4 packages (`eslint`) — **PASS (`0` errors, `0` warnings)** |
| `npm run test` | `@playworks/api` (`29/29`), `@playworks/game-origin` (`8/8`), `@playworks/web` (`14/14`) — **51/51 PASS** (local FS & mock S3/DB fixtures) |
| `npm run build` | `api` (`tsc`), `games` (`tsc`), `game-origin` (`wrangler pages functions build`), `web` (`next build` with `proxyClientMaxBodySize: "64mb"`) — **4/4 PASS** |
| Playwright E2E (`Part 1`, `Part 2`, `Part 3`) | Chromium against isolated PGlite (`001–004`), temp `LocalGameAssetStorage`, `@playworks/games` (`:4002`), `next start` (`:3000`); fresh API restart between parts for `gameUploadLimit` — **24/24 PASS** (`15` + `4` + `5`; `0` console errors, `0` page errors, `0` `5xx`) |
| Neon Read-Only Check (Neon MCP) | `shrabon-playworks-prod` (`nameless-surf-05990723`) / `production` (`br-small-dream-bitqmjc5`) / `playworks` — **PASS** (`001`–`004` applied, no `005`, `3` games `meteor-dash`, `orbit-memory`, `production-origin-smoke-test-mx24di01` untouched as `draft`) |
