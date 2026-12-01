# Shrabon Playworks — Final Production Readiness Review

**Review Date:** 2026-12-01  
**Branch:** `hosting-demo-prep` (uncommitted local workspace state; zero commits, pushes, deployments, or production mutations)  
**Target Stack:** Next.js `16.4.6` on Cloudflare Workers (`@opennextjs/cloudflare`) · Express API on Render (`shrabon-playworks-api`) · Isolated Game Origin on Cloudflare Pages (`shrabon-playworks-games`) · Neon PostgreSQL `18` (`shrabon-playworks-prod` / `production` / `br-small-dream-bitqmjc5`) · Backblaze B2 (`S3`-compatible)  

> ## Final Production Readiness Verdict: **READY FOR DEPLOYMENT SIGN-OFF (Draft Media Privacy & 15 MiB Cap Implemented Locally)**
>
> **Post-Review Implementation Update (2026-12-01):** Following owner approval of [`DRAFT_MEDIA_PRIVACY_IMPLEMENTATION_PLAN.md`](./DRAFT_MEDIA_PRIVACY_IMPLEMENTATION_PLAN.md), **both** architectural items below have been addressed cleanly without adding database migrations (verified in [`DRAFT_MEDIA_PRIVACY_IMPLEMENTATION_REPORT.md`](./DRAFT_MEDIA_PRIVACY_IMPLEMENTATION_REPORT.md)):
> 1. **Large Video Uploads Restricted to `15 MiB` (Direct-to-B2 Deferred):** Both Admin Studio (`apps/web/src/components/studio-pages.tsx`) and API (`apps/api/src/admin-studio-routes.ts`) enforce **`15 MiB`** max gameplay preview video uploads, and `apps/web/next.config.ts` sets `experimental.proxyClientMaxBodySize: "64mb"` so Next.js does not truncate `10–15 MiB` uploads through `/api/:path*`.
> 2. **Draft Media Kept Private Until Publication:** Non-published thumbnails and preview videos are staged strictly under `staging/<mediaId>/`, served only via authenticated `GET /api/v1/admin/games/:id/media/:mediaId/:filename` (`Cache-Control: private, no-store, max-age=0`), promoted on `publish`, demoted on `unpublish`/`archive`, and restored on `rollback`.
>
> **Updated Post-Implementation Verification:** `typecheck`: `0` errors; `lint`: `0` errors / `0` warnings; `test`: **`50/50` PASS** (`28/28` `@playworks/api`, `8/8` `@playworks/game-origin`, `14/14` `@playworks/web`); `build`: `4/4` PASS; authenticated Playwright E2E: **`24/24` PASS** (`0` console errors, `0` page errors, `0` `5xx`); Neon `004_preview_video.sql` intact with `3` untouched `draft` games.

---

## 1. Large Video Upload Path Investigation (`MP4` / `WebM` up to `100 MiB`)

### End-to-End Request Path Trace (Production Architecture)
1. **Browser Client ([`apps/web/src/components/studio-pages.tsx:1185-1197`](../apps/web/src/components/studio-pages.tsx#L1185-L1197), [`apps/web/src/lib/api.ts:22`](../apps/web/src/lib/api.ts#L22)):**
   - `handlePreviewVideoUpload(file)` reads the entire video into an in-memory `ArrayBuffer` (`await file.arrayBuffer()`), then sends `POST /api/v1/admin/games/${gameId}/preview-video` to the **same-origin Cloudflare Worker** (`shrabon-playworks-web`).
   - There is **no** `AbortController` timeout, **no** upload progress reporting (`XHR` / streams), **no** chunking, and **no** retry logic.
2. **Next.js Proxy & Middleware ([`apps/web/next.config.ts:17-24`](../apps/web/next.config.ts#L17-L24), [`apps/web/src/proxy.ts:36-46`](../apps/web/src/proxy.ts#L36-L46)):**
   - `next.config.ts` rewrites `/api/:path*` to `${API_INTERNAL_ORIGIN}/api/:path*` (`https://shrabon-playworks-api.onrender.com/api/:path*`).
   - `proxy.ts:39` explicitly excludes `/api` from Next.js middleware (`source: "/((?!api|_next/static|...).*"`), so Next's default 10 MB middleware body buffering limit does **not** run on `/api/v1/*`.
   - `next.config.ts` does **not** configure a `proxyClientMaxBodySize` override, relying on OpenNext Cloudflare rewrite proxying.
3. **Cloudflare Worker (`@opennextjs/cloudflare` via [`apps/web/wrangler.jsonc`](../apps/web/wrangler.jsonc)):**
   - Edge HTTP proxy allows up to `100 MiB` on Cloudflare Free/Pro, **but** Cloudflare Worker isolates are capped at **`128 MB` total memory** (per [`docs/P12_FREE_TIER_CONFIGURATION_PLAN.md`](./P12_FREE_TIER_CONFIGURATION_PLAN.md)) and strict CPU limits.
   - Any body buffering or cloning inside `@opennextjs/cloudflare`'s Node/Edge rewrite adapter on a `30–100 MiB` upload risks Worker isolate OOM (`1102`) or dropped connections before the request reaches Render.
4. **Render API Proxy & Express Parsers ([`apps/api/src/app.ts:138-143,169-180`](../apps/api/src/app.ts#L138-L143), [`apps/api/src/admin-studio-routes.ts:1069-1129`](../apps/api/src/admin-studio-routes.ts#L1069-L1129), [`apps/api/src/game-storage.ts:278-298`](../apps/api/src/game-storage.ts#L278-L298)):**
   - `app.ts:169-180` restricts `express.json` to `2 MiB` (only matching JSON requests; `video/mp4` and `video/webm` pass directly to `adminRouter`).
   - Route `POST /admin/games/:id/preview-video` enforces `gameUploadLimit` (`6` uploads/inspects per 15 min) and `express.raw({ type: ["video/mp4", "video/webm"], limit: "100mb" })`.
   - **Memory Amplification Risk on Render Free (`512 MB` RAM):**
     1. `express.raw({ limit: "100mb" })` allocates up to **`100 MiB`** in `request.body`.
     2. `admin-studio-routes.ts:1101` writes that buffer to a temp file (`writeFile(...)`).
     3. `S3GameAssetStorage.stagePackage()` (`game-storage.ts:283`) calls `await readFile(...)`, allocating a **second `100 MiB` `Buffer`** in Node memory while `request.body` is still referenced in route scope (`>= 200 MiB` peak buffers for one request, inside a `512 MB` container).
   - **Timeout Risk:** Render HTTP load balancer enforces request timeouts (~`100s` idle/response timeout) and Render Free spins down after 15 min idle (30–60s cold start). Uploading `50–100 MiB` over typical broadband/mobile links can exceed proxy request duration.
5. **Backblaze B2 Upload Limits (`S3GameAssetStorage`):**
   - `PutObjectCommand` and `CopyObjectCommand` support objects up to **`5 GB`** per single request, so `<= 100 MiB` is well within Backblaze B2's single-part API limit, though single-part `PutObject` cannot resume partial transfers.

### Conclusion on `>10 MiB` Uploads
- **Do uploads `>10 MiB` reliably work up to `100 MiB` in the deployed architecture?**
  - **NO — Not reliably.** Small/medium videos (`<= 10–20 MiB`) are realistic when Render is warm, whereas `30–100 MiB` uploads traverse both the `128 MB` Cloudflare Worker proxy (`workers.dev`) and double-buffered `express.raw` + `readFile` inside Render Free (`512 MB`), risking Worker memory failures, Render OOM (`SIGKILL`), or slow-link timeouts.
- **Short-Term Operational Guidance (Without Code Changes):** Keep uploaded gameplay preview videos **under `10–15 MiB`** (for context, existing static WebM previews in `apps/web/public/media/previews/` are `<= 266.2 KB`, well under 1 MiB).

### Recommended Direct-to-Object-Storage Upload Architecture (Future Approved Change)
1. **Upload Intent (`POST /api/v1/admin/games/:id/preview-video/intent`):**
   - Protected by `requireAdmin`, `requireCsrf`, and `gameUploadLimit`.
   - Validates `gameId`, `contentType` (`video/mp4` / `video/webm`), and declared `sizeBytes <= 104_857_600`.
   - Generates `videoId` (`UUIDv4`) and returns a short-lived (**60–120s**) S3 **Presigned `PUT` URL** (or presigned Multipart parts) scoped strictly to key `staging/preview-videos/${videoId}/preview.${ext}` with signed `Content-Type` and exact `Content-Length` conditions (and B2 bucket CORS restricted to `WEB_ORIGIN` `PUT` only).
2. **Direct Browser -> B2 Upload:**
   - Browser `XHR` / `fetch` uploads directly to Backblaze B2 (bypassing Cloudflare Workers and Render RAM completely), enabling native progress bars, timeouts, and retries without blocking SSR or API workers.
3. **Completion & Validation (`POST /api/v1/admin/games/:id/preview-video/complete`):**
   - API calls `HeadObject` on `staging/preview-videos/${videoId}/preview.${ext}` (verifies existence, size `1..100 MiB`, and `ContentType`), then fetches only **`Range: bytes=0-63`** via `GetObjectCommand` to run `hasValidVideoMagicBytes()` (MP4 `ftyp` / WebM EBML `0x1A45DFA3`) — **64 bytes in API RAM instead of `200 MiB`**.
   - On failure: immediately deletes the staged object and returns `400`.
   - On success: keeps or promotes object atomically, updates `games.preview_video_path`, records `admin_audit_events`, and returns `201`.
   - Schedule cleanup of abandoned `staging/preview-videos/` objects older than 24h (matching retention cron in `server.ts:30-46`).

---

## 2. Public Media Access Policy Audit

### Current Behavior (Verified in Code)
- **Thumbnails (`POST /admin/games/:id/thumbnail`, `GET /api/v1/thumbnails/:id/:filename` — [`admin-studio-routes.ts:1022-1045`](../apps/api/src/admin-studio-routes.ts#L1022-L1045), [`app.ts:1304-1323`](../apps/api/src/app.ts#L1304-L1323)):**
  - Uploading a thumbnail immediately calls `stagePackage(thumbId)` AND `publishPackage(thumbId)`, moving the file into `packages/<thumbId>/thumbnail.<ext>`.
  - `GET /api/v1/thumbnails/:id/:filename` serves directly from `packages/<thumbId>/` with `Cache-Control: public, max-age=31536000, immutable` and **no authentication or `games.status = 'published'` check**.
- **Preview Videos (`POST /admin/games/:id/preview-video`, `GET /api/v1/preview-videos/:id/:filename` — [`admin-studio-routes.ts:1097-1128`](../apps/api/src/admin-studio-routes.ts#L1097-L1128), [`app.ts:1348-1445`](../apps/api/src/app.ts#L1348-L1445)):**
  - Uploading a preview video immediately publishes to `packages/<videoId>/preview.<ext>` and serves via `GET`/`HEAD /api/v1/preview-videos/:id/:filename` with `Cache-Control: public, max-age=31536000, immutable` and **no draft status gate**.
- **Unpublished Game Packages (`staging/<assetId>/`):**
  - **Strictly private.** HTML/ZIP/JS game builds for drafts remain in `staging/` and require a valid 300s HMAC-SHA256 `previewToken` verified on `shrabon-playworks-games.pages.dev` (`apps/game-origin/src/serve.ts`). Public endpoints (`GET /api/v1/games*`) return only `status = 'published'` games (`app.ts:313`).

### Intent & Exposure Assessment
- **Is this intentional?** Yes — it appears intentional for UI simplicity: UUIDv4 `128-bit` capability paths are unguessable without directory listing, allowing `<img src>` and `<video src>` in Edit Game without token plumbing, while keeping unreleased playable game bundles (`staging/`) strictly protected.
- **Does it expose unpublished game code or admin secrets?** **No.** Neither playable builds (`staging/`) nor admin audit data/secrets are exposed.
- **What IS exposed?** If an unreleased draft's UUID thumbnail/video URL is shared, logged by a proxy, or cached externally before publication, that visual preview asset remains publicly fetchable by direct UUID URL even while the game itself is `draft`, `unpublished`, or `archived`. Additionally, replacing a thumbnail or preview video leaves the prior UUID object orphaned in B2 with no automatic deletion path (`canDeletePackage: false` in `admin-studio-routes.ts:886`).

### Recommended 3-Tier Access Policy (For Future Approval)
| Tier | Scope | Recommended Serving & Storage Behavior |
|---|---|---|
| **1. Public Portal Media** | Static bundled cover PNGs (`/media/covers/*.png`), static WebM previews (`/media/previews/*.webm`), UI icons | Keep served as static assets from Cloudflare Workers (`apps/web/public`) with `immutable` caching. |
| **2. Draft-Only Private Media** | Newly uploaded thumbnails and preview videos belonging to `draft` / `unpublished` games | Stage in `staging/` (not `packages/`), and serve exclusively via authenticated admin endpoints (e.g. `GET /api/v1/admin/draft-media/:id/:filename` with `Cache-Control: private, no-store`), deleting superseded staged files on replacement. |
| **3. Published Media** | Thumbnails & preview videos referenced by a `published` game | Promote to `packages/<id>/` only inside `POST /admin/games/:id/publish`, and serve publicly via `/api/v1/{thumbnails,preview-videos}/:id/:filename` with `immutable` caching (and optionally remove/private-gate on archive). |

---

## 3. Backblaze B2 (`S3GameAssetStorage`) Compatibility Verification

Verified against [`apps/api/src/game-storage.ts:272-467`](../apps/api/src/game-storage.ts#L272-L467) and [`apps/api/src/app.ts:1348-1445`](../apps/api/src/app.ts#L1348-L1445) via code inspection and an isolated scratch B2-emulating S3 HTTP harness (`verify_s3_b2_compat.mts`, `NODE_ENV=production`, `region: "eu-central-003"`, `forcePathStyle: true`, zero production bucket traffic):

| Check | Status | Observed Evidence |
|---|---|---|
| **`HeadObjectCommand` (`statPublishedObject`)** | **PASS** | Returns `{ contentType, size }` cleanly for published `packages/<id>/<file>`; catches S3 `404` (`$metadata.httpStatusCode === 404`) and returns `null` -> HTTP `404`. |
| **`GetObjectCommand` Range (`openPublishedObjectStream`)** | **PASS** | Sends `Range: bytes=start-end`; converts Web `ReadableStream` (`transformToWebStream()`) via `Readable.fromWeb(...)`; handles bounded, open-ended, and suffix ranges. |
| **HTTP `206`, `Content-Range`, `Content-Length`, `416`** | **PASS** | Returns `206 Partial Content` with exact `Content-Range: bytes start-end/total`, `Content-Length: end-start+1`, `Accept-Ranges: bytes`; `HEAD` returns `200` with `0` body bytes; out-of-bounds/malformed ranges return `416` with `Content-Range: bytes */total`. Full `262,152`-byte streamed GET matched source SHA-256 identically. |
| **Endpoint & Region Configuration (`createS3GameAssetStorage`)** | **PASS (with config requirement)** | Configured with `forcePathStyle: true`, matching B2 path-style URLs (`/${bucket}/packages/...`). **Note:** `env.ts:20` defaults `GAME_STORAGE_S3_REGION` to `"auto"`; Backblaze B2 production requires matching region (e.g., `eu-central-003`) for SigV4 verification. |
| **Credential Non-Exposure** | **PASS** | Simulated upstream B2 `403 AccessDenied` returned generic API `500 INTERNAL_ERROR` (`{ code, message, requestId }`) with zero exposure of `accessKeyId`, `secretAccessKey`, `bucket`, or `endpoint`. |
| **Streaming Resource Cleanup & S3 Call Efficiency** | **PASS WITH MINOR CAVEATS** | 1. **Double `HeadObject` per request:** `app.ts:1364` calls `statPublishedObject()` (`HeadObject #1`) and `openPublishedObjectStream()` (`game-storage.ts:377`) calls `statPublishedObject()` again (`HeadObject #2`) before `GetObject` (`2 HEAD + 1 GET` per video range request). <br>2. **Disconnect Listener:** `app.ts:1412,1436` binds `request.on("close", () => stream.destroy())` rather than `response.on("close", () => { if (!response.writableEnded) stream.destroy(); })` (`destroyedStreamsOnEarlyAbort: 0` observed on a `256 KiB` stream in Node 24). <br>3. **Unit Test Coverage Note:** Committed [`apps/api/test/game-storage-s3.test.ts`](../apps/api/test/game-storage-s3.test.ts) tests staging/publish/unpublish but does not yet test `statPublishedObject`/`openPublishedObjectStream`; verified here via isolated scratch test `verify_s3_b2_compat.mts`. |

---

## 4. Remaining Security Concerns & Operational Notes

1. **No High/Critical Security Gaps Found in Local App Code:** Admin auth (`requireAdmin`), Argon2id + timing-equal dummy hash, double-submit CSRF (`sp_csrf` / `X-CSRF-Token`), CORS allowlisting (`WEB_ORIGIN`), ZIP traversal/bomb limits, magic-byte validation (`single_html`, `PNG/JPEG/GIF/WebP/AVIF`, `MP4/WebM`), `sandbox` / CSP origin isolation, and zero client secret leakage are all verified.
2. **Draft Standalone UUID Media Availability:** As analyzed in Section 2, draft thumbnails and preview videos are served via unauthenticated immutable UUID URLs once uploaded and are not automatically pruned on replacement.
3. **Upload Rate Limit (`gameUploadLimit`):** `app.ts:138-143` caps `/inspect`, `/assets*`, `/import/packages`, `/thumbnail`, and `/preview-video` at **`6` requests per `15` minutes per IP**. Legitimate rapid Studio batch uploads from a single IP can hit `429 RATE_LIMITED`.
4. **Cloudflare Bot Fight Mode on Worker Proxy:** As documented in [`docs/P20_1_FRONTEND_ENVIRONMENT_FIX.md`](./P20_1_FRONTEND_ENVIRONMENT_FIX.md), automated non-browser clients calling public `/api/v1/*` on `workers.dev` may encounter Cloudflare edge `403` challenges depending on Cloudflare security settings.
5. **Cloudflare Pages Separate Read-Only Key & Production Secret Alignment:** Prior deployment report [`docs/P19_15_CLOUDFLARE_B2_REDIRECT_FIX.md`](./P19_15_CLOUDFLARE_B2_REDIRECT_FIX.md) verified production game-origin preview delivery for prior commits; ensure separate Read-Only (`readFiles` only) B2 credentials on `shrabon-playworks-games` and matching `GAME_PREVIEW_TOKEN_SECRET` / `PREVIEW_TOKEN_SECRET` remain preserved when deploying new builds.

---

## 5. Exact Files Inspected During This Review

- **Upload Client & Proxy:** `apps/web/src/components/studio-pages.tsx`, `apps/web/src/lib/api.ts`, `apps/web/next.config.ts`, `apps/web/src/proxy.ts`, `apps/web/wrangler.jsonc`, `apps/web/open-next.config.ts`
- **Portal & Studio Media Wiring:** `apps/web/src/lib/game-media.ts`, `apps/web/src/components/game-cover.tsx`, `apps/web/src/lib/types.ts`, `apps/web/src/components/studio-ui.tsx`
- **API & Storage Layer:** `apps/api/src/app.ts`, `apps/api/src/admin-studio-routes.ts`, `apps/api/src/admin-catalog-routes.ts`, `apps/api/src/game-storage.ts`, `apps/api/src/env.ts`, `apps/api/src/server.ts`
- **Environment & Tests:** `.env.example`, `apps/api/test/env.test.ts`, `apps/api/test/game-storage-s3.test.ts`, `apps/api/test/remediation-regressions.test.ts`, `apps/web/test/game-media.test.ts`
- **Audit & Historical Deployment Context:** `docs/FINAL_ADMIN_STUDIO_INTEGRATION_AUDIT.md`, `docs/ADMIN_STUDIO_REMEDIATION_REPORT.md`, `docs/P12_FREE_TIER_CONFIGURATION_PLAN.md`, `docs/P19_15_CLOUDFLARE_B2_REDIRECT_FIX.md`, `docs/P20_FRONTEND_WORKER_DEPLOYMENT.md`, `docs/P20_1_FRONTEND_ENVIRONMENT_FIX.md`, `docs/PRODUCTION_DEPLOYMENT_REPORT.md`

---

## 6. Verification & Tests Actually Run

| Check / Suite | Scope & Conditions | Outcome |
|---|---|---|
| `npm run typecheck` | All 4 workspaces (`@playworks/api`, `@playworks/games`, `@playworks/game-origin`, `@playworks/web`) | **PASS** (`0` errors) |
| `npm run lint` | All 4 workspaces (`eslint`) | **PASS** (`0` errors, `0` warnings) |
| `npm run test` | `@playworks/api` (`23/23`), `@playworks/game-origin` (`8/8`), `@playworks/web` (`14/14`) — local/mock fixtures | **45/45 PASS** |
| `npm run build` | `api` (`tsc`), `games` (`tsc`), `game-origin` (`wrangler pages functions build`), `web` (`next build`) | **ALL 4 PASS** |
| Isolated S3/B2 Compatibility Check (`scratch/verify_s3_b2_compat.mts`) | Real `createApiApp` + `S3GameAssetStorage` against local B2-emulating S3 HTTP server (`NODE_ENV=production`, `region=eu-central-003`, `forcePathStyle=true`) | **PASS** (`HeadObject`, `200`, `206`, `HEAD`, `416`, missing `404`, SHA-256 `262,152`B, `403` no-leak verified; observed `2` `HeadObject` calls/request) |
| Authenticated Playwright E2E (`scratch/e2e_admin_studio_part{1,2,3}.mjs`) | Chromium against isolated `@electric-sql/pglite` (`001–004`), temp `LocalGameAssetStorage`, `@playworks/games` (`:4002`), and Next.js (`:3000`) | **23/23 PASS** (`0` console errors, `0` page errors, `0` `5xx`) |
| Neon Read-Only SQL Check (Neon MCP) | `shrabon-playworks-prod` / `production` (`br-small-dream-bitqmjc5`) / `playworks` | **PASS** (`001–004` applied, `preview_video_path` nullable `text`, `3` untouched `draft` games) |

---

## 7. Recommended Production Deployment Sequence (Requires Explicit Owner Approval)

1. **Owner Git Approval:** Review `git status` and commit/push verified changes on `hosting-demo-prep` (ensuring `.env`, `.dev.vars`, `.neon`, and `apps/games/data/` remain excluded).
2. **Pre-Deploy Database Verification (Read-Only):** Confirm Neon `production` (`br-small-dream-bitqmjc5`) retains `004_preview_video.sql` and `pre-004-snapshot` backup (`br-restless-waterfall-binemb5a`) before deploying code. (Do **not** re-run migrations or modify seed/passwords unless explicitly approved.)
3. **Deploy API (`shrabon-playworks-api` on Render):**
   - Confirm env vars: `NODE_ENV=production`, `DATABASE_URL` (Neon pooled), `DB_SSL=true`, `WEB_ORIGIN=https://shrabon-playworks-web.otp-bridge.workers.dev`, `GAME_STORAGE_DRIVER=s3`, `GAME_STORAGE_S3_ENDPOINT=https://s3.<region>.backblazeb2.com`, `GAME_STORAGE_S3_REGION=<matching-region>`, RW B2 keys, `GAME_PREVIEW_TOKEN_SECRET`.
   - Deploy API and verify `/api/v1/healthz` returns `200 {"status":"ok"}`.
4. **Verify / Deploy Isolated Game Origin (`shrabon-playworks-games` on Cloudflare Pages):**
   - Confirm Pages secrets (`GAME_STORAGE_S3_*` **Read-Only** key and matching `PREVIEW_TOKEN_SECRET`) and `MAIN_SITE_ORIGIN=https://shrabon-playworks-web.otp-bridge.workers.dev` in `apps/game-origin/wrangler.toml`. Deploy if any `apps/game-origin` changes are included.
5. **Build & Deploy Frontend (`shrabon-playworks-web` on Cloudflare Workers):**
   - Run `@opennextjs/cloudflare` build with `NODE_ENV=production` and production origins (`API_INTERNAL_ORIGIN`, `NEXT_PUBLIC_SITE_ORIGIN`, `NEXT_PUBLIC_GAME_ORIGIN`) verified in `.open-next/middleware/handler.mjs` (zero `localhost` leakage), then `wrangler deploy`.
6. **Post-Deploy Read & Draft-Only Smoke QA (Keep Games Unpublished):**
   - Confirm public pages (`/`, `/games`, `/robots.txt`, `/sitemap.xml`) show `0` published games (`3` drafts remain draft), CSP header includes `frame-src 'self' https://shrabon-playworks-games.pages.dev`, admin login works, Admin Overview loads real data, and private preview works cleanly in-browser.
   - Until direct-to-B2 video upload is implemented, restrict uploaded preview videos in Admin Studio to **`<= 10–15 MiB`**.
