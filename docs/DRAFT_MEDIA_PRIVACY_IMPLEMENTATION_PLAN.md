# Shrabon Playworks — Draft Media Privacy & 15 MiB Video Restriction Implementation Plan

**Date:** 2026-12-01  
**Branch:** `hosting-demo-prep`  
**Phase:** **IMPLEMENTED LOCALLY — Verified (Pending Owner Git Commit/Push & Deployment Approval)**  
**Strict Scope:** Implemented locally with zero production database writes/migrations, zero B2 uploads/deletions, zero deployments, and zero git commits/pushes.

---

## 1. Approved Product & Security Requirements

1. **Private Draft Media:** Draft (`draft`, `unpublished`, `archived`) game thumbnails and gameplay preview videos must remain private and must never be exposed via public immutable URLs (`/api/v1/thumbnails/...` or `/api/v1/preview-videos/...`).
2. **Public Published Media:** Published game thumbnails and preview videos may be served publicly with long-lived caching.
3. **Authorized Admin Studio Preview Access:** Draft media may only be accessed by authenticated administrators inside Admin Studio (`/studio-db7264f5d3881b46/...`).
4. **15 MiB Preview Video Cap:** Limit gameplay preview video uploads (`video/mp4`, `video/webm`) to **`15 MiB`** maximum across frontend and backend; keep existing `HTTP 200`/`206`/`HEAD`/`416` streaming behavior intact; defer direct-to-B2 100 MiB uploads.
5. **Backward Compatibility & Schema Conservatism:** Prefer zero schema migrations while preserving all existing games (`meteor-dash`, `orbit-memory`, `production-origin-smoke-test-mx24di01`), static `/media/covers/*.png` + `/media/previews/*.webm` fallback assets, and any pre-existing published game media.

---

## 2. Draft Media Privacy Architecture

### 2.1 High-Level Flow & Storage Separation

```mermaid
flowchart LR
  subgraph Upload ["Upload (POST /admin/games/:id/{thumbnail,preview-video})"]
    U1["Status != 'published' (draft/unpublished/archived)"] -->|"stagePackage(mediaId) ONLY"| ST["Storage: staging/{mediaId}/{filename}"]
    U1 -->|"Store admin URL in games.{thumbnail,preview_video}_path"| DB1["/api/v1/admin/games/{gameId}/media/{mediaId}/{filename}"]
  end

  subgraph DraftServe ["Admin Studio Serving (RequireAdmin)"]
    DB1 -->|"Same-origin Cookie sp_session"| R1["GET /api/v1/admin/games/:id/media/:mediaId/:filename"]
    R1 -->|"Auth + Ownership Check + HTTP 206 Range"| ST
    R1 -->|"Cache-Control: private, no-store, max-age=0"| BR1["Admin Edit / Preview / Media UI"]
  end

  subgraph PublishFlow ["Publish Promotion (POST /admin/games/:id/publish)"]
    ST -->|"publishPackage(mediaId) copy"| PUB["Storage: packages/{mediaId}/{filename}"]
    PUB -->|"Rewrite DB URLs atomically in TX"| DB2["/api/v1/{thumbnails,preview-videos}/{mediaId}/{filename}"]
    PUB -->|"Record snapshot in game_revisions.metadata_snapshot"| REV["Immutable Revision History"]
  end

  subgraph PublicServe ["Public Portal Serving (Published Games Only)"]
    DB2 -->|"Anonymous HTTP GET/HEAD + Range"| R2["GET /api/v1/{thumbnails,preview-videos}/:id/:filename"]
    R2 -->|"Cache-Control: public, max-age=31536000, immutable"| PUB
  end

  subgraph UnpublishArchive ["Unpublish / Archive"]
    PUB -->|"unpublishPackage(mediaId) delete packages/* (staging kept)"| DELPUB["Public URL returns 404"]
    DB2 -->|"Rewrite DB URL back to /admin/games/:id/media/..."| DB1
  end
```

### 2.2 Detailed Lifecycle Design

#### A. Storage & Path Convention (Zero Schema Migration)
- **Staged storage key (`LocalGameAssetStorage` & `S3GameAssetStorage`):** `staging/<mediaId>/<filename>` where `<filename>` is strictly validated as `thumbnail.(png|jpg|jpeg|webp|avif|gif)` or `preview.(mp4|webm)`.
- **Published storage key:** `packages/<mediaId>/<filename>` (only created on promotion).
- **Database path convention (`games.thumbnail_path`, `games.preview_video_path`):**
  - **Private / Draft path:** `/api/v1/admin/games/<gameId>/media/<mediaId>/<filename>`
  - **Public / Published path:** `/api/v1/thumbnails/<mediaId>/<filename>` or `/api/v1/preview-videos/<mediaId>/<filename>`

> **Important Existing Storage Property Verified in [`apps/api/src/game-storage.ts:166-192,300-330`](../apps/api/src/game-storage.ts#L166-L192):**  
> Neither `LocalGameAssetStorage.publishPackage()` nor `S3GameAssetStorage.publishPackage()` deletes `staging/<id>/` when promoting to `packages/<id>/`. That means `staging/<mediaId>/` naturally stays available as the immutable backup source for unpublish and revision rollback — mirroring the existing `game_assets` package design.

#### B. Upload Behavior (`POST /admin/games/:id/thumbnail` & `POST /admin/games/:id/preview-video`)
1. Query `SELECT id, slug, status, thumbnail_path AS "thumbnailPath", preview_video_path AS "previewVideoPath" FROM games WHERE id = $1 AND status <> 'archived'`.
2. **When `game.status !== 'published'` (`draft` or `unpublished`):**
   - Call `gameAssetStorage.stagePackage(mediaId, tempDir, ...)` **ONLY** (remove the current `publishPackage(mediaId)` call in `admin-studio-routes.ts:1030,1105`).
   - Save `/api/v1/admin/games/${gameId.data}/media/${mediaId}/${filename}` to `games.thumbnail_path` or `games.preview_video_path`.
   - Record audit event (`game.thumbnail_uploaded` or `game.preview_video_uploaded`) with `mediaId`, `filename`, `path`, `visibility: "staged"`, `bytes`.
   - **Cleanup of replaced draft media:** Extract prior `oldMediaId` if the previous `thumbnail_path` / `preview_video_path` was `/api/v1/admin/games/${gameId}/media/<oldMediaId>/...`. Check `SELECT 1 FROM game_revisions WHERE game_id = $1 AND (metadata_snapshot ->> 'thumbnailPath' LIKE $2 OR metadata_snapshot ->> 'previewVideoPath' LIKE $2) LIMIT 1`; if unreferenced by any revision, call `gameAssetStorage.discardStagedPackage(oldMediaId)`.
3. **When `game.status === 'published'` (Live Game Edited Without Unpublishing):**
   - Because the live portal actively reads `games.thumbnail_path` and `games.preview_video_path` (`app.ts:308`), overwriting a `published` game's path with an `/api/v1/admin/...` URL would break images/videos (`401`) for anonymous storefront visitors.
   - **Recommended Policy without Schema Migration:** While `game.status === 'published'`, keep the uploaded file promoted immediately (`stagePackage` + `publishPackage`, storing the public `/api/v1/{thumbnails,preview-videos}/...` path) **and** surface a clear note in the UI (*"Live game: uploaded media becomes public immediately unless the game is unpublished first"*), OR clean up replaced `oldMediaId` (`unpublishPackage` + `discardStagedPackage`) ONLY when not referenced by any `game_revisions` snapshot. *(See Section 4 for an optional future migration if private staged previews of replacement artwork on already-published games are ever required.)*

#### C. Authenticated Draft Media Serving Route (`GET` & `HEAD /api/v1/admin/games/:id/media/:mediaId/:filename`)
- Mounted on `adminRouter` in [`apps/api/src/app.ts`](../apps/api/src/app.ts) or [`apps/api/src/admin-studio-routes.ts`](../apps/api/src/admin-studio-routes.ts), which inherits **`requireAdmin`** (`sp_session` HMAC/SHA-256 DB lookup + expiry + revocation check):
  - Anonymous/expired/invalid sessions automatically receive `401 UNAUTHORIZED`.
- **Ownership & Binding Authorization Checks:**
  1. Parse `:id` (`UUID`), `:mediaId` (`UUID`), and `:filename` (`/^thumbnail\.(png|jpg|jpeg|webp|avif|gif)$/` or `/^preview\.(mp4|webm)$/`). Reject invalid params with `404`.
  2. Query `SELECT id, status, thumbnail_path AS "thumbnailPath", preview_video_path AS "previewVideoPath" FROM games WHERE id = $1`. Return `404` if game does not exist.
  3. Verify `mediaId` belongs to **this** game `:id` (either matching `thumbnailPath`/`previewVideoPath` on the game row, OR recorded on an audit event / revision belonging to `target_id = :id`) — preventing horizontal access across unrelated UUIDs or games.
- **Storage Read & HTTP Range Support:**
  - Add `statStagedObject(id, path)` and `openStagedObjectStream(id, path, range?)` to `GameAssetStorage` (`LocalGameAssetStorage` & `S3GameAssetStorage`) mirroring the existing `statPublishedObject` / `openPublishedObjectStream` helpers and sharing `parseByteRange()` from `app.ts:1325` so draft HTML5 `<video>` scrubbing works identically via HTTP `206 Partial Content` and `HEAD`.
  - Reads **only** from `staging/<mediaId>/<filename>`.
- **Private Browser & Proxy Caching Headers:**
  - `Cache-Control: private, no-store, max-age=0`
  - `Pragma: no-cache`
  - `X-Content-Type-Options: nosniff`
  - `Cross-Origin-Resource-Policy: same-origin`
  - For videos: `Accept-Ranges: bytes`, `Content-Range` (`206`), and `Content-Length`.

#### D. Promotion During Publishing (`POST /api/v1/admin/games/:id/publish`)
Inside the existing transaction (`client.query("BEGIN")` ... `COMMIT`) in [`apps/api/src/app.ts:1116-1209`](../apps/api/src/app.ts#L1116-L1209):
1. Select `thumbnail_path, preview_video_path` from `SELECT * FROM games WHERE id = $1 FOR UPDATE`.
2. Inspect `thumbnail_path` and `preview_video_path`:
   - If matching `/api/v1/admin/games/<gameId>/media/<thumbId>/<filename>`, call `publishPackage(thumbId)` (track `newlyPublishedMediaIds` for compensating rollback cleanup just like `newlyPublishedAssetId`) and compute promoted path `/api/v1/thumbnails/${thumbId}/${filename}`.
   - If matching `/api/v1/admin/games/<gameId>/media/<videoId>/<filename>`, call `publishPackage(videoId)` (track for rollback) and compute promoted path `/api/v1/preview-videos/${videoId}/${filename}`.
   - If already `/api/v1/{thumbnails,preview-videos}/<mediaId>/<filename>` (backward-compatibility or re-publish after published edit), call `publishPackage(mediaId)` idempotently in case it was previously unpublished.
3. Include `thumbnailPath` and `previewVideoPath` in `game_revisions.metadata_snapshot` (additive JSON field, no DDL migration).
4. Update `games.thumbnail_path` and `games.preview_video_path` alongside `active_revision_id = $2, status = 'published'`.
5. In `catch`: if SQL transaction fails after media promotion, execute `unpublishPackage(mediaId)` for every entry in `newlyPublishedMediaIds` before rethrowing.

#### E. Unpublish, Archive & Rollback Behavior
- **Unpublish (`POST /admin/games/:id/unpublish`) & Archive / Unpublish Status (`PATCH /admin/games/:id/status` when `status IN ('unpublished', 'archived')`):**
  1. For `thumbnail_path` and `preview_video_path` matching `/api/v1/{thumbnails,preview-videos}/<mediaId>/<filename>`:
     - Verify `staging/<mediaId>/<filename>` exists (`statStagedObject`). *Backward-compatibility safeguard:* if a legacy pre-change object somehow existed only under `packages/<mediaId>/` and not `staging/<mediaId>/`, copy it back to `staging/` before removing `packages/<mediaId>/` so unpublish never destroys the admin's only copy.
     - Check whether any *other* `published` game references the same UUID path (defensive guard against shared copied URLs); if none, call `gameAssetStorage.unpublishPackage(mediaId)` so the public URL immediately returns `404`.
     - Rewrite `games.thumbnail_path` -> `/api/v1/admin/games/${game.id}/media/${mediaId}/${filename}` and `games.preview_video_path` -> `/api/v1/admin/games/${game.id}/media/${mediaId}/${filename}`.
- **Rollback (`POST /admin/games/:id/rollback` in [`apps/api/src/app.ts:1245-1284`](../apps/api/src/app.ts#L1245-L1284)):**
  - Read `thumbnailPath` and `previewVideoPath` from `targetRevision.metadata_snapshot` (falling back to current `games.thumbnail_path` / `games.preview_video_path` for historical pre-change revisions).
  - Ensure any extracted `mediaId` is promoted via `publishPackage(mediaId)` and normalize DB paths to public `/api/v1/{thumbnails,preview-videos}/...` because rollback sets `status = 'published'`.

#### F. Defense-in-Depth Guards & Admin Studio UI Wiring
1. **Public Read Guard (`app.ts` `publicGame()`):** Never emit `/api/v1/admin/` URLs in public responses (`if (path?.startsWith("/api/v1/admin/")) return null` as safety guard in `publicGame()` and `game-media.ts`).
2. **Public Media Routes (`GET /thumbnails/:id/:filename`, `GET /preview-videos/:id/:filename`):**
   - Because unpublish/archive delete `packages/<mediaId>/` and draft uploads only stage in `staging/<mediaId>/`, unpromoted or unpublished media strictly returns `404` on public endpoints without adding DB queries to every `206` byte-range chunk.
   - *(Optional extra strictness for `GET /thumbnails` & initial `HEAD`)*: DB existence check `EXISTS (SELECT 1 FROM games WHERE status = 'published' AND ...)` can be added if an orphaned `packages/` object ever survived a failed cleanup.
3. **Admin Studio UI (`apps/web/src/components/studio-pages.tsx` & `apps/web/src/components/studio-ui.tsx`):**
   - `EditGameContent` uses the `thumbnailPath` / `previewVideoPath` returned by upload (`POST .../thumbnail`, `POST .../preview-video`) directly; when rendered under `<StudioGuard>` on `WEB_ORIGIN`, `<img src="/api/v1/admin/games/:id/media/...">` and `<video src="/api/v1/admin/games/:id/media/...">` automatically authenticate via the same-origin `HttpOnly` `sp_session` cookie.
   - `PreviewContent` (`/studio-db7264f5d3881b46/games/[id]/preview`) displays a small **Draft Media Preview** strip (draft thumbnail + draft `<video>` player if present) above the isolated port-4002/Pages `<GamePreview>` iframe so admins verify cover artwork, preview clip, and gameplay bundle together in one authorized studio screen.
   - `MediaContent` (`GET /admin/media` in `admin-studio-routes.ts:838-888`): Update standalone thumbnail/video rows to check whether the URL is `/api/v1/admin/games/...` (`assetStatus: "staged"`) vs `/api/v1/{thumbnails,preview-videos}/...` (`assetStatus: "published"`), and allow deleting orphaned staged standalone media (`canDeletePackage: true` when not referenced by current game row or any revision).

---

## 3. Gameplay Preview Video Upload Restriction (`15 MiB` Maximum)

### Exact Changes Planned
| Layer | File | Current State | Planned Change |
|---|---|---|---|
| **Backend Constant & Config** | `apps/api/src/admin-studio-routes.ts` | Inline `limit: "100mb"` (`:1074`), `up to 100 MiB` message (`:1085`), `limits` omits video limit (`:113,134`) | Export `MAX_PREVIEW_VIDEO_BYTES = 15 * 1024 * 1024`; export `MAX_THUMBNAIL_BYTES = 5 * 1024 * 1024`; include `maxPreviewVideoBytes` and `maxThumbnailBytes` in `/admin/config` & `/admin/settings`. |
| **Backend Route Parser & Validation** | `apps/api/src/admin-studio-routes.ts` (`POST /games/:id/preview-video`) | `raw({ type: ["video/mp4", "video/webm"], limit: "100mb" })`; error mentions `100 MiB` | Change `raw` limit to `MAX_PREVIEW_VIDEO_BYTES` (`15 * 1024 * 1024`); keep MIME allowlist (`video/mp4`, `video/webm`) and `hasValidVideoMagicBytes()` (`ftyp` for MP4, EBML `0x1A45DFA3` for WebM); reject empty or invalid payloads with `400 INVALID_PREVIEW_VIDEO` (`"Upload a valid MP4 or WebM gameplay preview video up to 15 MiB."`); keep Express `413 REQUEST_TOO_LARGE` (`app.ts:1456`) when payload exceeds `15 MiB`. |
| **Video Streaming Endpoint** | `apps/api/src/app.ts:1348-1445` | Streams `/api/v1/preview-videos/:id/:filename` with HTTP `200`/`206`/`HEAD`/`416` | **Keep unchanged** (only extract `parseByteRange` & stream helper so the new `/admin/games/:id/media/:mediaId/:filename` draft endpoint shares the exact same streaming code without duplication). |
| **Frontend Pre-Check & UI Copy** | `apps/web/src/components/studio-pages.tsx` | Reads full `arrayBuffer()` without size check (`:1185`); subtitle says `"Max 100 MiB..."` (`:1393`); `SettingsContent` omits video cap (`:3101`) | In `handlePreviewVideoUpload(file)`: validate extension/MIME (`.mp4`/`.webm`) and `file.size > 0 && file.size <= 15 * 1024 * 1024` **before** calling `file.arrayBuffer()`; reject oversized files locally with clear toast `"Preview video must be 15 MiB or smaller."`; translate `413` `ApiError` cleanly; update UploadDropzone subtitle to `"Max 15 MiB (MP4 or WebM). Kept private while draft; published with the game."`; add `Max Preview Video` (`formatBytes(data.limits.maxPreviewVideoBytes)`) to `SettingsContent`. |

---

## 4. Database & Migration Impact Analysis

### Decision: **No New Migration Needed (Use Existing Schema)**
- **Existing Schema Already Covers Required State:**
  - `games.status` (`draft | published | unpublished | archived`)
  - `games.thumbnail_path` (`text`)
  - `games.preview_video_path` (`text`, added in `004_preview_video.sql`, already applied cleanly to Neon `production`)
  - `game_revisions.metadata_snapshot` (`jsonb`)
- **Why No Migration Is Preferred:**
  - Zero schema risk to Neon `shrabon-playworks-prod`.
  - No downtime or data backfill needed for existing 3 draft games (all have `thumbnail_path = null`, `preview_video_path = null`).
  - Both pre-change published media paths (`/api/v1/thumbnails/...`, `/api/v1/preview-videos/...`) and new draft-scoped paths (`/api/v1/admin/games/:id/media/...`) fit comfortably inside `text` DB columns and existing `GameInput` `.max(300)` validation (`app.ts:73-74`; longest admin path is ~104 chars).

### Optional Future Proposal (Deferred — Only If Private Draft Previews of Replacement Artwork on Live Published Games Become Required)
If the owner later requests editing a *currently published* game's thumbnail/preview video privately without changing the live storefront until re-publish, an additive migration (`005_draft_media_paths.sql`) would be proposed (not applied now):
```sql
-- PROPOSAL ONLY — DO NOT APPLY WITHOUT SEPARATE FEATURE SCOPE
ALTER TABLE games
  ADD COLUMN IF NOT EXISTS draft_thumbnail_path text,
  ADD COLUMN IF NOT EXISTS draft_preview_video_path text;
```

---

## 5. File-Level Implementation Scope (Next Implementation Phase)

1. **`apps/api/src/game-storage.ts`**: Add optional/concrete `statStagedObject(id, path)` and `openStagedObjectStream(id, path, range?)` on `GameAssetStorage`, `LocalGameAssetStorage`, and `S3GameAssetStorage` (extracting shared local/S3 `statObject`/`openObjectStream` helpers to avoid code duplication).
2. **`apps/api/src/admin-studio-routes.ts`**: Export `MAX_PREVIEW_VIDEO_BYTES = 15 * 1024 * 1024`, update `POST /games/:id/thumbnail` & `POST /games/:id/preview-video` to stage-only on non-published games + store `/api/v1/admin/games/:id/media/...` + discard unreferenced replaced staged objects; add `GET`/`HEAD` `/games/:id/media/:mediaId/:filename` with strict ownership/game check & `Cache-Control: private, no-store, max-age=0` + range streaming; update `/config`, `/settings`, `/media`, and `DELETE /media/:assetId`.
3. **`apps/api/src/app.ts`**: Add draft-media promotion in `POST /admin/games/:id/publish` (with rollback cleanup in `catch`), unpublish media demotion in `POST /admin/games/:id/unpublish` & `POST /admin/games/:id/rollback`, defense-in-depth filtering of `/api/v1/admin/` URLs in `publicGame()`, and share range/stream response helper between public and admin video routes.
4. **`apps/api/src/admin-catalog-routes.ts`**: Update `PATCH /admin/games/:id/status` (`unpublished`/`archived`) to unpublish/demote `thumbnail_path` and `preview_video_path` alongside `game_assets`.
5. **`apps/web/src/components/studio-pages.tsx`**: Enforce client-side `15 MiB` guard + `413` message in `handlePreviewVideoUpload`, update dropzone copy (`15 MiB`) and `SettingsContent` (`maxPreviewVideoBytes`), render draft thumbnail/video inside `PreviewContent`, and support staged vs published standalone media actions in `MediaContent`.
6. **`apps/web/src/lib/game-media.ts`**: Optionally guard against non-studio usage (public fallback remains untouched).
7. **Tests (`apps/api/test/*.test.ts`, Playwright scratch/E2E suite)**: Implement the test matrix in Section 6.

---

## 6. Comprehensive Test Strategy Matrix

### A. Unit & API Integration Tests (`apps/api/test/remediation-regressions.test.ts` + `game-storage-s3.test.ts`)
| Case | Verification Target | Expected Result |
|---|---|---|
| 1. Anonymous Draft Media Rejection | Unauthenticated `GET`/`HEAD` `/api/v1/admin/games/:id/media/:mediaId/{thumbnail.png,preview.webm}` and anonymous public `GET /api/v1/{thumbnails,preview-videos}/:mediaId/...` for draft upload | `401 UNAUTHORIZED` on admin endpoint; `404` on public endpoint (nothing copied to `packages/`). |
| 2. Cross-Game IDOR Protection | Authenticated admin requests `/api/v1/admin/games/:otherGameId/media/:mediaId/...` | `404` (media must belong to `:id`). |
| 3. Authenticated Admin Draft Media Access & Headers | Authenticated admin `GET`/`HEAD` (including `Range: bytes=0-3`) on `/api/v1/admin/games/:id/media/:mediaId/...` | `200`/`206`, `Cache-Control: private, no-store, max-age=0`, `X-Content-Type-Options: nosniff`, `Cross-Origin-Resource-Policy: same-origin`. |
| 4. Publish Promotion | `POST /admin/games/:id/validate` -> `POST /admin/games/:id/publish` on draft game with staged thumbnail + video | `staging/<mediaId>/` copied to `packages/<mediaId>/`; DB paths become `/api/v1/{thumbnails,preview-videos}/:mediaId/...`; public `GET`/`Range` returns `200`/`206` with `public, immutable`. |
| 5. Publish Rollback on Failure | DB failure during `publish` transaction after media promotion | Compensating `unpublishPackage` removes `packages/<mediaId>/`; public URL returns `404`. |
| 6. Unpublish & Archive Media Demotion | `POST /admin/games/:id/unpublish` and `PATCH /admin/games/:id/status` (`"archived"`) on published game | `packages/<mediaId>/` deleted; public `/thumbnails/` & `/preview-videos/` return `404`; DB paths revert to `/api/v1/admin/games/:id/media/...` reading from `staging/`. |
| 7. Revision Rollback | `POST /admin/games/:id/rollback` to an earlier revision snapshot | Target revision's media promoted to `packages/` and restored on `games`. |
| 8. Replaced Media Cleanup | Upload `T1` then `T2` on a `draft` game | `staging/T1/` deleted cleanly via `discardStagedPackage`; `T1` returns `404` on admin endpoint. |
| 9. `15 MiB` Video Cap & Magic Bytes | `15 MiB + 1 byte` MP4/WebM `POST /preview-video` (`413`); `<= 15 MiB` valid MP4/WebM (`201`); spoofed magic bytes (`400`) | Enforced strictly at `15 MiB` while keeping HTTP `200`/`206`/`HEAD`/`416` intact. |
| 10. Existing Games Compatibility | Existing draft games with `null` media & static `/media/covers/*.png`, `/media/previews/*.webm` | Public/Admin responses handle `null` safely and static fallbacks continue resolving cleanly. |
| 11. `S3GameAssetStorage` Range & Staged Streaming | `game-storage-s3.test.ts` testing `statPublishedObject`, `openPublishedObjectStream`, `statStagedObject`, `openStagedObjectStream` against mock S3 | Pass `HeadObject`, `206` `Range`, `404`, stream cleanup, zero credential leaks. |

### B. Authenticated Playwright E2E Verification
- Upload PNG thumbnail + WebM preview video (`<= 15 MiB`) to a new draft -> verify `EditGameContent` & `PreviewContent` render both images/videos (`naturalWidth > 0`, `<video>` playable) via `/api/v1/admin/games/:id/media/...` in an authenticated context.
- Open the returned draft media URLs in a **fresh unauthenticated incognito browser context** -> assert `401` on admin draft URL and `404` if manually requesting `/api/v1/thumbnails/<id>/...` or `/api/v1/preview-videos/<id>/...`.
- Attempt uploading a `15.5 MiB` dummy `.mp4` in browser UI -> assert immediate client-side rejection toast without network payload upload.
- Publish the draft -> verify anonymous incognito browser sees the promoted public thumbnail & video on `/games` and `/games/:slug`.
- Unpublish/archive -> verify anonymous incognito context immediately receives `404` on `/games/:slug` and on the previously public media URLs.

---

## 7. Risks & Mitigations Before Implementation Approval

1. **Pre-existing Legacy Media Missing `staging/` Copy:** Verify via `statStagedObject` before rewriting path on unpublish; if an object exists only in `packages/` (unexpected since `publishPackage` preserves `staging/`), copy it back to `staging/` before removing `packages/`.
2. **Double `HeadObject` Round-Trip on S3 Video Streaming:** Existing `statPublishedObject` + `openPublishedObjectStream` calls `HeadObject` twice per range GET (`app.ts:1364` + `game-storage.ts:377`); keeping or optimizing this when adding `openStagedObjectStream` saves 1 B2 Class B/C call per chunk.
3. **`gameUploadLimit` Rate Ceiling (`6/15m`):** Remains unchanged unless separately adjusted; plan E2E test suites accordingly.

---

## 8. Implementation Notes (2026-12-01)

- Implemented across `apps/api/src/{game-storage.ts,media-lifecycle.ts,admin-studio-routes.ts,admin-catalog-routes.ts,app.ts}`, `apps/web/src/components/studio-pages.tsx`, and `apps/web/next.config.ts`; verified by `apps/api/test/draft-media-privacy.test.ts` + updated `admin-studio-routes.test.ts` + `game-storage-s3.test.ts` + Playwright E2E.
- **Additional real integration fixes surfaced and resolved during verification:**
  1. `GET /api/v1/admin/games/:id/preview` in `apps/api/src/app.ts` now selects `g.thumbnail_path AS "thumbnailPath"` and `g.preview_video_path AS "previewVideoPath"` so Admin Studio `PreviewContent` renders private draft cover and gameplay video previews cleanly.
  2. `apps/web/next.config.ts` now sets `experimental.proxyClientMaxBodySize: "64mb"` so Next.js 16 does not truncate `10–15 MiB` video uploads (or `50 MiB` game archives) at its default `10 MB` proxy limit when forwarding `/api/:path*`.
  3. Both `openStagedObjectStream` and `openPublishedObjectStream` accept pre-stat `knownInfo` from `statStagedObject`/`statPublishedObject` so range GET streaming issues only **1** `HeadObject` round-trip per chunk on S3/B2.
- Full verification details are recorded in [`DRAFT_MEDIA_PRIVACY_IMPLEMENTATION_REPORT.md`](./DRAFT_MEDIA_PRIVACY_IMPLEMENTATION_REPORT.md).
