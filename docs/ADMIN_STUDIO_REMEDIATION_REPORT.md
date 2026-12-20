# Shrabon Playworks — Admin Studio Remediation Report

**Date:** 2026-12-01  
**Branch:** `hosting-demo-prep`  
**Audit Reference:** [`FINAL_ADMIN_STUDIO_INTEGRATION_AUDIT.md`](./FINAL_ADMIN_STUDIO_INTEGRATION_AUDIT.md)  
**Scope:** Local remediation, unit/HTTP regression tests, and authenticated browser end-to-end verification against an isolated local stack. Zero production mutations, deployments, or git history changes were performed.

---

## 1. Executive Summary

All **P0**, **P1**, and **P2** findings from [`FINAL_ADMIN_STUDIO_INTEGRATION_AUDIT.md`](./FINAL_ADMIN_STUDIO_INTEGRATION_AUDIT.md) — plus two additional defects surfaced during authenticated Playwright E2E execution (Chromium HTML5 `v`-mode regex error on `[a-z0-9-]+` and multi-game ZIP inspection advancing directly past the root picker) — have been fixed locally and verified:

- **TypeScript (`typecheck`):** `0` errors across `@playworks/api`, `@playworks/games`, `@playworks/game-origin`, and `@playworks/web`.
- **ESLint (`lint`):** `0` errors and `0` warnings across all 4 workspaces.
- **Automated Tests (`test`):** **45/45 PASS** (`23/23` `@playworks/api`, `8/8` `@playworks/game-origin`, `14/14` `@playworks/web`).
- **Production Builds (`build`):** All 4 workspace builds succeeded (`tsc`, `wrangler pages functions build`, and Next.js `16.4.6` Turbopack).
- **Authenticated Playwright E2E Suite (Chromium):** **23/23 checks PASS** across 3 parts (`01–14`, `15–18`, `19a–19d`) against an isolated local `@electric-sql/pglite` database (`migrations 001–004`), `LocalGameAssetStorage` temp store, isolated `@playworks/games` origin (`localhost:4002`), and Next.js production server (`localhost:3000`), with `0` console errors, `0` page errors, and `0` HTTP `5xx` responses.
- **Production Safety Check (Read-Only):** Neon `shrabon-playworks-prod` (`production` / `br-small-dream-bitqmjc5` / `playworks`) remains untouched (`004_preview_video.sql` recorded, `games.preview_video_path` nullable `text`, all 3 existing games in `draft` status with `preview_video_path = null`).

---

## 2. Remediated Findings & Changed Files

### Backend API & Storage (`apps/api`)
1. **[`apps/api/src/app.ts`](../apps/api/src/app.ts)**
   - **Canonical `previewVideoPath` (`P1 #8`):** Added `previewVideoPath` (`preview_video_path`) across `GameInput`, `GameRow`, `publicGameSelect`, `publicGame()`, `GET /admin/games`, `POST /admin/games`, and `PATCH /admin/games/:id`.
   - **JSON Limit Scoping (`P1 #9`):** Exempted `POST /api/v1/admin/games/:id/assets/files` from the global 2 MiB `express.json` parser so the route-level 30 MiB parser executes for multi-file uploads while all other JSON endpoints retain the 2 MiB cap.
   - **Preview Video Streaming & HTTP Range (`P2 #13`):** Upgraded `GET` and `HEAD /api/v1/preview-videos/:id/:filename` to parse HTTP `Range` headers (`bytes=start-end`, `bytes=start-`, `bytes=-suffix`) and serve streaming `200 OK`, `206 Partial Content` (`Content-Range`, `Content-Length`, `Accept-Ranges: bytes`), and `416 Range Not Satisfiable`.
2. **[`apps/api/src/admin-catalog-routes.ts`](../apps/api/src/admin-catalog-routes.ts)**
   - **`GET /admin/games/:id` (`P1 #8`):** Reads canonical `g.preview_video_path AS "previewVideoPath"` directly from `games` rather than querying `admin_audit_events`.
3. **[`apps/api/src/admin-studio-routes.ts`](../apps/api/src/admin-studio-routes.ts)**
   - **Thumbnail Magic-Byte Validation (`P2 #12`):** Added `hasValidThumbnailMagicBytes()` to validate PNG, JPEG, GIF87a/89a, WebP (`RIFF...WEBP`), and AVIF (`ftyp`) signatures on `POST /api/v1/admin/games/:id/thumbnail`, rejecting spoofed payloads with `400`.
4. **[`apps/api/src/game-storage.ts`](../apps/api/src/game-storage.ts)**
   - **Byte-Range Object Reads (`P2 #13`):** Added `ByteRangeRequest`, `StoredGameObjectStream`, `statPublishedObject`, and `openPublishedObjectStream` on `GameAssetStorage`, implemented in both `LocalGameAssetStorage` (`createReadStream`) and `S3GameAssetStorage` (`HeadObjectCommand` / `GetObjectCommand` with `Range`).

### Frontend Studio & Portal (`apps/web`)
5. **[`apps/web/src/lib/types.ts`](../apps/web/src/lib/types.ts), [`apps/web/src/lib/game-media.ts`](../apps/web/src/lib/game-media.ts), [`apps/web/src/components/game-cover.tsx`](../apps/web/src/components/game-cover.tsx), [`apps/web/src/components/game-grid.tsx`](../apps/web/src/components/game-grid.tsx), [`apps/web/src/components/home-page.tsx`](../apps/web/src/components/home-page.tsx), [`apps/web/src/components/game-detail-page.tsx`](../apps/web/src/components/game-detail-page.tsx)**
   - Added `previewVideoPath?: string | null` to `Game` and wired `getGamePreviewVideoPath(slug, previewVideoPath)` through `GameCover` and portal views (`P1 #8`).
6. **[`apps/web/src/components/studio-ui.tsx`](../apps/web/src/components/studio-ui.tsx)**
   - Enforced `referrerPolicy="no-referrer"` on `GamePreview` iframe elements (`P0 #5`).
7. **[`apps/web/src/app/studio-db7264f5d3881b46/games/[id]/{edit,preview,revisions}/page.tsx`](../apps/web/src/app/studio-db7264f5d3881b46/games)**
   - Updated Next.js 16 dynamic route pages to unwrap `params: Promise<{ id: string }>` via `await params`.
8. **[`apps/web/src/components/studio-pages.tsx`](../apps/web/src/components/studio-pages.tsx)**
   - **`OverviewContent` (`P0 #4`):** Mapped `storage.totalExpandedBytes`, `recentUploads[].gameTitle`/`createdAt`, `recentlyModifiedGames`, and `latestAuditEvents`.
   - **`CatalogContent` (`P0 #3`):** Fixed `page=` pagination, added explicit `Validate` flow before `Publish`, and switched Archive to `PATCH /admin/games/:id/status`.
   - **`NewGameContent` (`P0 #1, #2` + E2E fixes):** Sent required `description`/`instructions`/`entryPath` to `POST /admin/games`, read `res.id`, wired `/assets/single`, `/assets/files`, `/assets/zip-root`, `/assets`, patched `entryPath` after staging, surfaced `ValidationSummary` without false success on failure, kept multi-game ZIP root selection visible (`candidates.length > 1`) with Bulk Import link and `Continue with Selected Root`, and fixed `<input pattern="[a-z0-9]+(?:-[a-z0-9]+)*">` for Chromium `v`-flag regex compatibility.
   - **`EditGameContent` (`P0 #2`):** Enforced required English short/full descriptions, added `Validate Draft` before enabling `Publish`, switched Archive to `PATCH /admin/games/:id/status`, fixed replacement uploads on `/assets/single`, `/assets/zip-root`, `/assets` with follow-up `PATCH` for `entryPath`.
   - **`PreviewContent` (`P0 #5`):** Read `previewToken` cleanly and delegated rendering to `GamePreview` using `NEXT_PUBLIC_GAME_ORIGIN`.
   - **`RevisionsContent` (`P0 #7`):** Aligned with snake_case DB fields (`revision_number`, `entry_path`, `content_hash`, `created_at`) and added `POST /admin/games/:id/rollback`.
   - **`BulkImportContent` (`P0 #6`):** Added required `categorySlug`, `shortDescription`, `description`, `onDuplicate`, URI-encoded `x-import-manifest`, and parsed `{ summary, report }`.
   - **`CategoriesContent`, `TagsContent`, `CollectionsContent` (`P1 #10`):** Replaced calls to non-existent `DELETE` endpoints with supported `PATCH` controls (`isActive` toggles for categories/collections, inline label editing for tags) and verified Collection Member Picker.
   - **`MediaContent` (`P2 #11`):** Replaced `isOrphaned` checks with backend `canDeletePackage` and status badges (`staged (deletable)` / `published`).
   - **`AuditLogContent` (`P0 #7`):** Switched query to `/admin/audit-events?page=...&limit=...`.

### Regression Tests Added
9. **[`apps/api/test/remediation-regressions.test.ts`](../apps/api/test/remediation-regressions.test.ts)** — Added 3 API/HTTP regression test suites covering thumbnail magic-byte validation, canonical `previewVideoPath` + HTTP `200`/`206`/`HEAD`/`416` byte-range streaming, `/assets/files` > 2 MiB JSON limit exemption while preserving global 2 MiB `413` enforcement, protected vs staged media deletion (`409` vs `204`), and category/tag `PATCH`.
10. **[`apps/web/test/game-media.test.ts`](../apps/web/test/game-media.test.ts)** — Extended preview video resolution unit tests to verify uploaded `/preview-videos/...` `.mp4`/`.webm` paths and `null` fallbacks.

---

## 3. Verification Results

### Workspace Checks (Run After Final Code Edit)
| Check | Scope | Result |
|---|---|---|
| `npm run typecheck` | All 4 workspaces | **PASS** (0 errors) |
| `npm run lint` | All 4 workspaces | **PASS** (0 errors, 0 warnings) |
| `npm run test` | `@playworks/api` (`23/23`), `@playworks/game-origin` (`8/8`), `@playworks/web` (`14/14`) | **45/45 PASS** |
| `npm run build` | `api` (`tsc`), `games` (`tsc`), `game-origin` (`wrangler pages functions build`), `web` (`next build`) | **ALL 4 PASS** |

### Authenticated Playwright E2E Suite (Isolated Local Stack)
- **Setup:** Temporary `@electric-sql/pglite` database (`001–004` + seed + local `e2e-admin@local.test`), temp `LocalGameAssetStorage`, isolated `@playworks/games` (`localhost:4002`), and production `@playworks/web` (`localhost:3000`). Temporary daemons and asset directories were terminated and deleted after verification.
- **Part 1 (`01–14`, 15 checks):** **PASS** (`0` console errors, `0` page errors, `0` `5xx`) — Unauthenticated redirect (`401`), login & Overview real data, Catalog search/filter, New Game (`single_html`), unvalidated publish gate (UI disabled + API `409`) & `Validate Draft`, Thumbnail PNG + Preview WebM upload & reload persistence + HTTP `206` range check, isolated port-`4002` iframe preview execution (`referrerPolicy="no-referrer"`), Publish -> public game page render (zero admin route leak) -> Unpublish -> Archive, Revisions & Rollback, Categories/Tags/Collections + Member Picker, Media Library, Analytics/Audit Log/Settings/`/upload` redirect, EN/BN switch, and `375px` mobile layout (`scrollWidth <= innerWidth`).
- **Part 2 (`15–18`, 4 checks):** **PASS** (`0` console errors, `0` page errors, `0` `5xx`) — Single-game ZIP inspect/staging & port-`4002` preview with `sandbox="allow-scripts"` (no `allow-same-origin` and external `./app.js` under strict `script-src 'self'` CSP), multi-game ZIP candidate root picker, multi-file folder upload via `/assets/files`, and Multi-Game Bulk ZIP Import (`/import`) creating 2 draft games.
- **Part 3 (`19a–19d`, 4 checks):** **PASS** (`0` console errors, `0` page errors, `0` `5xx`) — Security regressions blocking invalid HTML (`Asset Validation Failed`, zero false draft creation), rejecting spoofed PNG SVG uploads (`400`), rejecting missing `X-CSRF-Token` (`403`), and rejecting forged preview tokens on game-origin (`404`).

---

## 4. Production Read-Only Neon Confirmation

Verified via Neon MCP read-only `run_sql` against `shrabon-playworks-prod` / `production` (`br-small-dream-bitqmjc5`) / `playworks`:
- `schema_migrations`: `001_initial.sql`, `002_game_assets.sql`, `003_portal_catalog_and_single_html.sql`, `004_preview_video.sql`.
- `games.preview_video_path`: nullable `text`.
- Existing 3 games (`meteor-dash`, `orbit-memory`, `production-origin-smoke-test-mx24di01`): all remain in `draft` status with `preview_video_path = null`.
