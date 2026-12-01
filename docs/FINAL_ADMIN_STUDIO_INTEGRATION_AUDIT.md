# Shrabon Playworks — Final Admin Studio Integration Audit

**Audit Date:** 2026-12-01  
**Branch:** `hosting-demo-prep`  
**Scope:** Strictly read-only integration audit of the Admin Studio implementation following application of `004_preview_video.sql` to Neon `shrabon-playworks-prod` (`production` / `br-small-dream-bitqmjc5` / `playworks`).  

> ## Final Readiness Verdict: **READY FOR DEPLOYMENT REVIEW (ALL P0, P1, AND P2 FINDINGS REMEDIATED)**
>
> All P0 critical blockers, P1 feature gaps, and P2 hardening/testing findings identified in the initial audit have been remediated and verified locally. TypeScript checks (`0` errors), ESLint (`0` errors, `0` warnings), all `45` automated unit/integration tests, all `4` production builds, and `23` authenticated Playwright E2E workflow and security checks (against an isolated `@electric-sql/pglite` PostgreSQL 16 + `LocalGameAssetStorage` + `@playworks/games` + Next.js stack) passed cleanly. Production Neon (`br-small-dream-bitqmjc5`) remains strictly untouched since `004_preview_video.sql`.

---

## 1. Executive Summary

- **Database & Migration 004 (`004_preview_video.sql`):** **PASS** on Neon `production` (`br-small-dream-bitqmjc5`); column `games.preview_video_path` exists as nullable `text`, `schema_migrations` records `004_preview_video.sql`, recovery branch `pre-004-snapshot` is intact, and all 3 existing games remain untouched in `draft` status.
- **Migration 004 Application Integration:** **PASS (Remediated)** — `GET /admin/games/:id` now selects canonical `g.preview_video_path AS "previewVideoPath"`, `GET /api/v1/games*`, `GET /api/v1/admin/games`, `POST /admin/games`, and `PATCH /admin/games/:id` include `previewVideoPath`, `GET /HEAD /api/v1/preview-videos/:id/:filename` supports HTTP `200`, `206 Partial Content` streaming, and `416 Range Not Satisfiable`, and the portal (`Game`, `GameCover`, `getGamePreviewVideoPath`) plays uploaded MP4/WebM previews while preserving static `/media/previews/<slug>.webm` fallback.
- **Admin Studio Upload & Operations UI (`studio-pages.tsx`):** **PASS (Remediated)** — All P0/P1/P2 mismatches in [`studio-pages.tsx`](../apps/web/src/components/studio-pages.tsx) and the Next.js 16 dynamic `params` route wrappers (`edit`, `preview`, `revisions`) are resolved and verified via authenticated Playwright E2E checks across Overview, Catalog, New Game (Single HTML, ZIP Bundle, Multi-game ZIP root selection, Game Folder/Files), Bulk ZIP Import, Edit Game (Validation gate, Thumbnail, Preview Video, Publish/Unpublish/Archive), Isolated Preview (`GamePreview` on game-origin + `referrerPolicy="no-referrer"`), Revisions + Rollback, Categories, Tags, Collections + Member Picker, Media Library (`canDeletePackage`), Analytics, Audit Log (`/admin/audit-events`), Settings, and EN/BN responsiveness.
- **Security Core & Hardening:** **PASS (Remediated)** — Auth (`401`), double-submit CSRF (`403`), ZIP path/extension/symlink guards, scoped HMAC preview tokens, CSP isolation (`allow-scripts` only for ZIP bundles; inline CSP for `single_html`), magic-byte image validation on `/thumbnail`, and isolated 30 MiB JSON parsing for `/assets/files` (retaining global 2 MiB JSON cap elsewhere) are verified via unit and browser security regression tests. See [`ADMIN_STUDIO_REMEDIATION_REPORT.md`](./ADMIN_STUDIO_REMEDIATION_REPORT.md) for complete remediation details.

---

## 2. Git Working-Tree Status and Preserved Changes

- **Status:** **PASS** (all existing uncommitted changes preserved; no commits, pushes, resets, or production mutations performed).
- **Current Branch:** `hosting-demo-prep`
- **Modified Tracked Files (31 files across API, Game-Origin, and Web):**
  - API: `apps/api/src/admin-catalog-routes.ts`, `apps/api/src/app.ts`, `apps/api/src/game-assets.ts`, `apps/api/src/game-storage.ts`
  - Game-Origin: `apps/game-origin/public/_headers`, `apps/game-origin/src/serve.ts`, `apps/game-origin/test/serve.test.ts`
  - Web: `apps/web/next.config.ts`, `apps/web/src/lib/admin-routes.ts`, `apps/web/src/lib/game-media.ts`, `apps/web/src/lib/messages.ts`, `apps/web/src/lib/types.ts`, `apps/web/src/proxy.ts`, `apps/web/src/components/{game-cover,game-detail-page,game-grid,home-page}.tsx`, `apps/web/test/{admin-route,game-media}.test.ts`, and 12 Studio route files under `apps/web/src/app/studio-db7264f5d3881b46/**/page.tsx`
- **Untracked Source, Test, & Migration Files Preserved:**
  - `apps/api/migrations/004_preview_video.sql`
  - `apps/api/src/admin-studio-routes.ts`
  - `apps/api/test/admin-studio-routes.test.ts`, `apps/api/test/remediation-regressions.test.ts`
  - `apps/game-origin/public/index.html`
  - `apps/web/src/app/studio-db7264f5d3881b46/{analytics,media,settings}/page.tsx`
  - `apps/web/src/components/studio-pages.tsx`, `apps/web/src/components/studio-ui.tsx`
  - `docs/*.md` audit, remediation, and deployment reports

---

## 3. Migration 004 Integration Findings (`games.preview_video_path`)

| # | Check | Status | Severity (Pre-Fix) | Files | Historical Finding & Post-Remediation State | Verification |
|---|---|---|---|---|---|---|
| M4.1 | Column write on video upload | **PASS** | — | `apps/api/src/admin-studio-routes.ts` (`POST /games/:id/preview-video`) | Executes `UPDATE games SET preview_video_path = $2 WHERE id = $1` (with `42703` fallback) and audits `game.preview_video_uploaded`. | Automated regression + E2E (`06_07`). |
| M4.2 | Admin game detail read (`GET /admin/games/:id`) | **REMEDIATED (was FAIL)** | High | `apps/api/src/admin-catalog-routes.ts:217` | Previously read from `admin_audit_events` subquery; **remediated** to select canonical `g.preview_video_path AS "previewVideoPath"`. | Tested in `remediation-regressions.test.ts` & E2E. |
| M4.3 | Public API & admin list `preview_video_path` support | **REMEDIATED (was FAIL)** | High | `apps/api/src/app.ts` (`GameInput`, `publicGameSelect`, `publicGame()`, `GET /admin/games`, `POST /admin/games`, `PATCH /admin/games/:id`) | Previously omitted `preview_video_path`; **remediated** across public detail/list, admin list, and create/patch validation. | Tested in `remediation-regressions.test.ts`. |
| M4.4 | Public portal cards/details `previewVideoPath` rendering | **REMEDIATED (was FAIL)** | High | `apps/web/src/lib/types.ts`, `apps/web/src/lib/game-media.ts:56-62`, `apps/web/src/components/game-cover.tsx:45,64` | Previously ignored DB-uploaded paths; **remediated** so `getGamePreviewVideoPath(slug, previewVideoPath)` prefers uploaded `/...` paths and falls back to static `PREVIEW_VIDEO_SLUGS`. | Extended `game-media.test.ts`. |
| M4.5 | Null-safety & existing games compatibility | **PASS** | — | `apps/web/src/components/studio-pages.tsx`, `apps/web/src/components/game-cover.tsx` | Existing games with `preview_video_path = null` render without errors on Studio and portal pages. | Tested across unit & E2E runs. |
| M4.6 | MP4 and WebM handling consistency | **PASS** | — | `apps/api/src/admin-studio-routes.ts:1049-1129`, `apps/api/src/app.ts:1348-1445` | Both `.mp4` (`video/mp4`, `ftyp`) and `.webm` (`video/webm`, EBML `0x1A45DFA3`) share staging, URL pattern (`/api/v1/preview-videos/:id/preview.<ext>`), MIME headers, and `<video>` rendering. | Tested in `remediation-regressions.test.ts` & E2E. |

---

## 4. Admin Studio Upload & Lifecycle Workflow Findings

| # | Workflow Step | Status | Severity (Pre-Fix) | Files | Historical Finding & Post-Remediation State | Verification |
|---|---|---|---|---|---|---|
| U1 | Create Draft & Stage Asset (`NewGameContent`) | **REMEDIATED (was FAIL)** | Critical | `apps/web/src/components/studio-pages.tsx`, `apps/api/src/app.ts` | Previously omitted required fields, read `createRes.game.id`, and skipped `PATCH` `entryPath`; **remediated** to align with `GameInput`, read `res.id`, stage assets, and patch `entryPath`/`packageType`. | Playwright E2E (`04`, `15`, `17`). |
| U2 | Single Self-Contained HTML Upload | **REMEDIATED (was FAIL)** | Critical | `apps/web/src/components/studio-pages.tsx`, `apps/api/src/app.ts:844-915` | Previously called missing `/assets/single-html`; **remediated** to use `/assets/single`, display `ValidationSummary`, and prevent false success on `400` failures. | Playwright E2E (`04`, `19a`). |
| U3 | Multiple-File & Folder Upload | **REMEDIATED (was FAIL)** | High | `apps/web/src/components/studio-pages.tsx`, `apps/api/src/app.ts:169-180`, `apps/api/src/admin-studio-routes.ts` | Exempted `/api/v1/admin/games/*/assets/files` from the global 2 MiB `express.json` parser so its 30 MiB parser executes; frontend patches returned `entryPath`. | `remediation-regressions.test.ts` (>2 MiB upload + global 2 MiB `413`) & E2E (`17`). |
| U4 | Single ZIP Upload (Wizard & Edit Replace) | **REMEDIATED (was FAIL)** | Critical | `apps/web/src/components/studio-pages.tsx`, `apps/api/src/app.ts:767` | Previously posted to missing `/assets/zip`; **remediated** to call `/assets` and `/assets/zip-root`, plus patch `entryPath` & `packageType` on draft updates. | Playwright E2E (`15`). |
| U5 | ZIP Inspection & Multi-Game Detection | **REMEDIATED & ENHANCED (was PASS)** | — | `apps/api/src/game-assets.ts`, `apps/web/src/components/studio-pages.tsx:622-635,853-880` | Backend inspection passed initially; E2E uncovered that `NewGameContent` auto-advanced past the multi-root picker when `candidates.length > 1` and used `[a-z0-9-]+` regex rejected by Chromium HTML5 `v`-flag validation. **Fixed** both in `studio-pages.tsx`. | Playwright E2E (`16`, `0` console errors). |
| U6 | Multi-Game Bulk ZIP Import (`BulkImportContent`) | **REMEDIATED (was FAIL)** | Critical | `apps/web/src/components/studio-pages.tsx`, `apps/api/src/admin-studio-routes.ts` | Previously missed required metadata, sent unencoded header JSON, and misread responses; **remediated** to supply `categorySlug`/`shortDescription`/`description`/`onDuplicate`, `encodeURIComponent(JSON.stringify(...))`, and parse `{ summary, report }`. | Playwright E2E (`18`). |
| U7 | Overview Dashboard (`OverviewContent`) | **REMEDIATED (was FAIL)** | Critical | `apps/web/src/components/studio-pages.tsx`, `apps/api/src/admin-studio-routes.ts` | Previously read wrong keys (`storageUsedBytes`, `recentlyModified`, etc.); **remediated** to consume `storage.totalExpandedBytes`, `recentlyModifiedGames`, `latestAuditEvents`, and `recentUploads[].{gameTitle,createdAt}`. | Playwright E2E (`02`). |
| U8 | Metadata Editing (`EditGameContent`) | **REMEDIATED (was PARTIAL PASS)** | Medium | `apps/web/src/components/studio-pages.tsx` | Marked English `Short Description` and `Description` inputs `required` to match `GameInput` `.min(1)`. | Playwright E2E (`05`, `09`). |
| U9 | Thumbnail Upload (`EditGameContent`) | **PASS** | — | `apps/web/src/components/studio-pages.tsx:1158-1183`, `apps/api/src/admin-studio-routes.ts:994-1047` | Uploads PNG/JPEG/WebP/AVIF/GIF up to 5 MiB, updates `games.thumbnail_path`, returns `/api/v1/thumbnails/:id/thumbnail.<ext>`. See security note `S4` below regarding magic bytes. | Playwright E2E (`06_07`). |
| U10 | Gameplay Preview Video Upload | **PASS (with architectural hosting note)** | Low | `apps/web/src/components/studio-pages.tsx:1185-1205`, `apps/api/src/admin-studio-routes.ts:1069-1130` | Works locally up to 100 MiB (magic-byte check + DB update). **Deployment limitation:** proxied uploads >10 MiB through the Next.js Cloudflare Worker + Render Free `512 MB` instance require evaluation; see `FINAL_PRODUCTION_READINESS_REVIEW.md` Section 1. | Playwright E2E (`06_07`). |
| U11 | Media Library & Deletion safety | **REMEDIATED (was PARTIAL FAIL)** | Medium | `apps/web/src/components/studio-pages.tsx`, `apps/api/src/admin-studio-routes.ts:788-939` | Switched UI check from undefined `isOrphaned` to `canDeletePackage` and added status badges; `DELETE /media/:assetId` rejects protected/published packages (`409`) and deletes staged packages (`204`). | `remediation-regressions.test.ts` & E2E (`12`). |
| U12 | Admin-Only Isolated Preview (`PreviewContent`) | **REMEDIATED (was FAIL)** | Critical | `apps/web/src/components/studio-pages.tsx`, `apps/web/src/components/studio-ui.tsx` | Previously dropped `previewToken` & `NEXT_PUBLIC_GAME_ORIGIN` and lacked `referrerPolicy`; **remediated** via `GamePreview` on `NEXT_PUBLIC_GAME_ORIGIN` with `referrerPolicy="no-referrer"` + Next.js 16 async `params`. | Playwright E2E (`08`, `15`). |
| U13 | Publishing, Archive, Revisions, Audit Log & Taxonomy | **REMEDIATED (was FAIL)** | Critical | `apps/web/src/components/studio-pages.tsx`, `apps/api/src/app.ts` | Added `Validate Draft` before `Publish`, switched Archive to `PATCH /status`, aligned `RevisionsContent` + Rollback, fixed `AuditLogContent` (`/admin/audit-events?page=...`), and replaced missing `DELETE` taxonomy calls with supported `PATCH` controls. | Playwright E2E (`05`, `09`, `10`, `11a–c`, `13`). |

---

## 5. Security Audit Findings

| # | Area | Status | Severity (Pre-Fix) | Files | Evidence & Post-Remediation State | Verification |
|---|---|---|---|---|---|---|
| S1 | Admin Authentication & Unauthenticated Access | **PASS** | — | `apps/api/src/app.ts`, `apps/api/src/security.ts` | All `/api/v1/admin/*` routes enforce `requireAdmin`; Argon2id + dummy hash (`dummyPasswordHashPromise`); login rate limit (`8/15m`); `HttpOnly; SameSite=Strict` cookies. | E2E (`01`) & unit tests. |
| S2 | CSRF & Origin Enforcement | **PASS** | — | `apps/api/src/app.ts:162-168` | Double-submit CSRF (`sp_csrf` cookie == `x-csrf-token`) enforced on all admin mutations; CORS locked to `config.WEB_ORIGIN`. | `admin-api.test.ts` & E2E (`19c`). |
| S3 | ZIP & Path Traversal Protection | **PASS** | — | `apps/api/src/game-assets.ts`, `apps/api/src/game-storage.ts`, `apps/game-origin/src/serve.ts` | Path sanitization, symlink/encryption rejection, 500-file / 15 MiB ZIP / 50 MiB expanded / 200x compression bounds, extension allowlists, and `playworks.json` block on game-origin. | Unit tests (`game-assets.test.ts`). |
| S4 | Upload Validation (MIME & Magic Bytes) | **REMEDIATED (was PARTIAL PASS)** | Medium | `apps/api/src/admin-studio-routes.ts:949-1012` | Added `hasValidThumbnailMagicBytes()` (PNG, JPEG, GIF87a/89a, WebP, AVIF) alongside existing HTML AST and MP4/WebM magic-byte checks. | `remediation-regressions.test.ts` & E2E (`19b`). |
| S5 | Preview Token Authorization | **REMEDIATED (was UI FAIL)** | Critical | `apps/api/src/security.ts`, `apps/web/src/components/studio-pages.tsx`, `apps/web/src/components/studio-ui.tsx` | Backend/origin HMAC-SHA256 preview tokens (`300s` TTL) already passed; Studio UI wiring (`PreviewContent` / `GamePreview`) is now aligned. | Playwright E2E (`08`, `15`, `19d`). |
| S6 | Game-Origin Isolation & CSP | **PASS** | — | `apps/game-origin/src/serve.ts`, `apps/web/src/proxy.ts:10-34`, `apps/web/next.config.ts` | Game-origin enforces `frame-ancestors ${MAIN_SITE_ORIGIN}`, `connect-src 'none'`, `Referrer-Policy: no-referrer`, `nosniff`, and inline CSP for `single_html` vs external-script `script-src 'self'` for ZIP bundles. | `@playworks/game-origin` (`8/8`) & E2E (`08`, `15`). |
| S7 | Public vs Private Media Access & Range Serving | **PASS (policy caveat documented)** | Medium | `apps/api/src/app.ts:1304-1445`, `apps/api/src/game-storage.ts` | `/preview-videos/:id/:filename` now streams via `openPublishedObjectStream()` and supports `HEAD`, `200`, `206 Partial Content`, and `416`. Standalone thumbnails/preview videos remain immediately published under public UUID paths upon upload; see policy analysis in `FINAL_PRODUCTION_READINESS_REVIEW.md`. | `remediation-regressions.test.ts` & isolated S3/B2 verification. |
| S8 | Secrets Exposure in Frontend / Logs | **PASS** | — | `apps/web/src/**`, `apps/api/src/**` | Zero DB URLs, admin passwords, S3/B2 keys, or HMAC secrets exposed in `apps/web/src` or API error responses (`{ code, message, requestId }`). | Static scan + isolated S3 `403` error test. |

---

## 6. Automated & E2E Verification Results (Post-Remediation)

| Suite / Check | Command / Harness | Result | Notes |
|---|---|---|---|
| TypeScript (`api`, `games`, `game-origin`, `web`) | `npm run typecheck` | **PASS (`0` errors)** | Verified across all 4 workspaces. |
| ESLint (`api`, `games`, `game-origin`, `web`) | `npm run lint` | **PASS (`0` errors, `0` warnings)** | Pre-remediation `15` unused-var warnings removed. |
| API Tests (`@playworks/api`) | `npm run test --workspace @playworks/api` | **23/23 PASS** | Includes new `remediation-regressions.test.ts` (`3` suites). |
| Game-Origin Tests (`@playworks/game-origin`) | `npm run test --workspace @playworks/game-origin` | **8/8 PASS** | CSP, preview tokens, S3 SigV4, fail-closed `404`/`503`. |
| Web Tests (`@playworks/web`) | `npm run test --workspace @playworks/web` | **14/14 PASS** | Includes updated `getGamePreviewVideoPath` tests in `game-media.test.ts`. |
| **Total Workspace Automated Tests** | `npm run test` | **45/45 PASS** | Supersedes pre-remediation `42/42` baseline. |
| Authenticated Playwright E2E (Chromium) | `e2e_admin_studio_part{1,2,3}.mjs` | **23/23 PASS** | Ran against isolated `@electric-sql/pglite` (`001–004`), temp `LocalGameAssetStorage`, `@playworks/games` (`:4002`), and `next start` (`:3000`); `0` console errors, `0` page errors, `0` `5xx`. |

*(Historical note: Pre-remediation baseline had `42/42` workspace unit tests with `15` lint warnings and an unauthenticated smoke QA check at `27/28 PASS, 1 FAIL` due to `localhost:4002` not running and `StudioGuard` redirecting unauthenticated routes.)*

---

## 7. Production Build Results

| Workspace | Command | Result | Output Summary |
|---|---|---|---|
| `@playworks/api` | `tsc -p tsconfig.json` | **PASS** | Compiled cleanly. |
| `@playworks/games` | `tsc -p tsconfig.json` | **PASS** | Compiled cleanly. |
| `@playworks/game-origin` | `wrangler pages functions build functions --outdir=dist` | **PASS** | `Compiled Worker successfully` (Wrangler `4.160.0`). |
| `@playworks/web` | `next build` | **PASS** | Next.js `16.4.6` (Turbopack); 25 routes compiled cleanly. |

---

## 8. Production Read-Only Verification (Neon `shrabon-playworks-prod`, 2026-12-01)

Executed strictly read-only via Neon MCP (`run_sql`) with zero credentials printed and zero mutations:

- **Target Branch:** `production` (`br-small-dream-bitqmjc5`, database `playworks`).
- **Recovery Branch:** `pre-004-snapshot` (`br-restless-waterfall-binemb5a`) intact.
- **`schema_migrations`:** `001_initial.sql`, `002_game_assets.sql`, `003_portal_catalog_and_single_html.sql`, `004_preview_video.sql` (`2026-12-01T06:02:52.581Z`).
- **`games.preview_video_path`:** Exists as `data_type: text`, `is_nullable: YES`.
- **Existing Games (Unchanged, 3 total, all `draft`, `preview_video_path = null`):**
  1. `1b1f2707-c67c-48b1-b11e-e08a6f6b3d31` — `meteor-dash` (`draft`, `zip_bundle`)
  2. `cd62ef25-8c37-4cdb-91ae-76dca0e87b99` — `orbit-memory` (`draft`, `zip_bundle`)
  3. `a8fd62d2-f152-4286-953d-d7fe231f482e` — `production-origin-smoke-test-mx24di01` (`draft`, `single_html`)

---

## 9. Known Limitations & Deployment Readiness Notes

1. **Hosted Large Video Uploads (`>10 MiB` up to `100 MiB`):** Proxying binary video bodies through the Cloudflare Worker frontend rewrite + buffering inside Render Free (`512 MB` RAM, double-copying buffers) is unsuitable for reliable uploads near `100 MiB`. See [`FINAL_PRODUCTION_READINESS_REVIEW.md`](./FINAL_PRODUCTION_READINESS_REVIEW.md) Section 1 for detailed limits and direct-upload remediation design.
2. **Draft Standalone Media Exposure Model:** Uploaded standalone thumbnails/videos are immediately copied to `packages/<uuid>/` and served publicly via unguessable UUID paths prior to game publication. See [`FINAL_PRODUCTION_READINESS_REVIEW.md`](./FINAL_PRODUCTION_READINESS_REVIEW.md) Section 2.
3. **Production Deployment Pending Owner Approval:** Remediated application code is verified locally only and has **not** been committed, pushed, or deployed to Render / Cloudflare. Remaining B2/API efficiency observations (`2` `HeadObject` calls per range request) are documented in [`FINAL_PRODUCTION_READINESS_REVIEW.md`](./FINAL_PRODUCTION_READINESS_REVIEW.md).

---

## 10. Remediation Disposition Status

All 14 prioritized items (`#1–#14` across P0, P1, and P2) from the initial integration audit are now **RESOLVED** locally and documented in [`ADMIN_STUDIO_REMEDIATION_REPORT.md`](./ADMIN_STUDIO_REMEDIATION_REPORT.md):
- **P0 (#1–#7):** Fixed `NewGameContent`, `EditGameContent`, `CatalogContent`, `OverviewContent`, `PreviewContent`, `BulkImportContent`, `AuditLogContent`, `RevisionsContent`, and Next.js 16 async `params` wrappers. Plus fixed Chromium `<input pattern>` `v`-flag regex compatibility and multi-game ZIP candidate selection UX discovered during real Playwright E2E runs.
- **P1 (#8–#10):** Completed `preview_video_path` canonical API/portal integration, exempted `/assets/files` from the 2 MiB global parser while retaining global 2 MiB enforcement, and aligned Categories/Tags/Collections UI controls with existing `PATCH` endpoints (no unimplemented `DELETE` calls).
- **P2 (#11–#14):** Fixed Media Library `canDeletePackage` handling, added strict magic-byte validation on `/thumbnail`, added HTTP `206` byte-range streaming on `/preview-videos/:id/:filename`, and expanded unit/HTTP regression tests + executed an authenticated Playwright E2E suite.

**Remaining Operational Notes (Unchanged Architecture Boundaries):**
1. **Upload Rate Limit:** `gameUploadLimit` (`app.ts:138`) enforces `6` upload/inspect requests per 15 minutes per IP in `createApiApp`.
2. **Next.js Proxy / Edge Upload Body Limits:** Large video uploads (>10 MiB) in hosted deployments depend on hosting proxy limits or direct API origin routing when configured.
3. **Production Deployment Pending Owner Approval:** Code fixes are local only; production deployment, secrets, and DB/media state remain untouched.
