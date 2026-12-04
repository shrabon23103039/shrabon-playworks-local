# P19.3 — Cloudflare Pages to Backblaze B2 Read Failure Diagnostic

**Date:** 2026-11-29  
**Target Deployment:** `https://shrabon-playworks-games.pages.dev` (`02b918b7`, `ae1c84c`)  
**Verified Existing B2 Object:** `staging/0ede7d71-02d9-4614-a8f8-33e9505037b5/index.html` (`shrabon-playworks-assets-2026`, `HTTP 200`, `408` bytes)  
**Scope:** Strictly read-only code and runtime diagnostic. No secrets rotated or modified, no B2 permissions broadened, no deployments executed, and all games remain `draft`.

---

## 1. Exact Identified Failure Category

- **Category:** **Upstream S3/B2 request failure on Cloudflare Pages (`GAME_STORAGE_S3_*` credential, permission scope, endpoint, or region mismatch)** — **NOT** a SigV4 signing bug in `serve.ts`, **NOT** a missing object in B2, and **NOT** a `PREVIEW_TOKEN_SECRET` mismatch.
- **Sanitized Upstream Status/Error Observed:**
  - Cloudflare Pages returned **`HTTP 503`** with body **`"Game assets are temporarily unavailable"`** (`39` bytes) on both `GET` and `HEAD` for `/preview-single/0ede7d71-02d9-4614-a8f8-33e9505037b5/<token>/index.html`.
  - Meanwhile, running the **exact same `serveGameAsset` code** (`apps/game-origin/src/serve.ts`) locally against `staging/0ede7d71-02d9-4614-a8f8-33e9505037b5/index.html` using `.env`'s B2 credentials returned:
    - `GET`: **`HTTP 200`** (`upstreamStatus: 200`, `408` bytes)
    - `HEAD`: **`HTTP 200`** (`upstreamStatus: 200`)

---

## 2. Configuration Presence & Code Path Verification

### A. Production Pages Secret Presence (`wrangler pages secret list`)
All 6 expected bindings are registered (`Value Encrypted`) on `shrabon-playworks-games`:
- `GAME_STORAGE_S3_ENDPOINT`
- `GAME_STORAGE_S3_REGION`
- `GAME_STORAGE_S3_BUCKET`
- `GAME_STORAGE_S3_ACCESS_KEY_ID`
- `GAME_STORAGE_S3_SECRET_ACCESS_KEY`
- `PREVIEW_TOKEN_SECRET`

### B. Relevant Code Locations (`apps/game-origin/src/serve.ts`)
1. **`parseS3Config` (`lines 73-118`):**
   - Validates non-empty endpoint (`https:`, no path/query/hash/userinfo), region, bucket, `accessKeyId`, and `secretAccessKey`.
   - If `parseS3Config` fails, `serveGameAsset` returns `503 "Game origin is not configured"` (`lines 394-399`). Because Pages returned `"Game assets are temporarily unavailable"` (`line 489`), `parseS3Config` **passed**.
   - **Subtle detail (`lines 112-113`):** `accessKeyId` is `.trim()`med, whereas `secretAccessKey` is **not** `.trim()`med — any trailing newline or whitespace pasted into `GAME_STORAGE_S3_SECRET_ACCESS_KEY` will cause B2 `403 SignatureDoesNotMatch`.
2. **`signS3GetRequest` (`lines 161-217`):**
   - Uses `forcePathStyle` path `/${bucket}/${objectKey}`, `AWS4-HMAC-SHA256`, `EMPTY_PAYLOAD_SHA256`, `SignedHeaders=host;x-amz-content-sha256;x-amz-date`.
   - Verified locally against live Backblaze B2 (`200 OK` for both `GET` and `HEAD` on `staging/0ede7d71-02d9-4614-a8f8-33e9505037b5/index.html`).
3. **`createS3BucketReader` (`lines 219-254`) & Error Mapping (`lines 466-490`):**
   - `upstream.status === 404` → returns `null` → `404 "Not found"`.
   - Any other non-2xx status (`400`, `401`, `403`, `5xx`) or `fetchImpl` network/DNS/TLS error → throws → caught at `line 488` → returns **`503 "Game assets are temporarily unavailable"`** without logging `upstream.status`.
   - Therefore, the runtime intentionally collapses `403` (auth/permission/signature), `400` (malformed region/request), `5xx`, and network/TLS errors into `503`.

---

## 3. Safest Minimal Fix

**Is a secret change or deployment necessary?**
- **Secret verification/re-entry on Pages is necessary** (no B2 permission expansion is needed — keep `readFiles` only, do **not** add `listFiles`, `writeFiles`, or `deleteFiles`).
- **A Pages redeployment is necessary** after updating Pages secrets so the active deployment picks up the corrected secret values.
- **No code change is strictly required**, though trimming `secretAccessKey` (`serve.ts:113`) and logging sanitized `upstream.status` (`serve.ts:233`) can be considered separately if desired.

### Owner Action Plan (After Approval)
1. In **Backblaze B2**, verify the Pages Read-Only Application Key:
   - Scoped to bucket `shrabon-playworks-assets-2026`.
   - Has `readFiles` capability (no `listFiles`/`writeFiles`/`deleteFiles` needed).
   - Confirm exact S3 Endpoint (`https://s3.<region>.backblazeb2.com`) and Region (`<region>`).
2. Re-enter the 5 `GAME_STORAGE_S3_*` secrets on `shrabon-playworks-games` cleanly (no trailing whitespace/newlines, especially on `GAME_STORAGE_S3_SECRET_ACCESS_KEY`):
   ```powershell
   npx --no-install wrangler pages secret put GAME_STORAGE_S3_ENDPOINT --project-name shrabon-playworks-games
   npx --no-install wrangler pages secret put GAME_STORAGE_S3_REGION --project-name shrabon-playworks-games
   npx --no-install wrangler pages secret put GAME_STORAGE_S3_BUCKET --project-name shrabon-playworks-games
   npx --no-install wrangler pages secret put GAME_STORAGE_S3_ACCESS_KEY_ID --project-name shrabon-playworks-games
   npx --no-install wrangler pages secret put GAME_STORAGE_S3_SECRET_ACCESS_KEY --project-name shrabon-playworks-games
   ```
3. Re-deploy `shrabon-playworks-games` (`npm run deploy --workspace @playworks/game-origin`) and re-test `GET`/`HEAD` on `/preview-single/0ede7d71-02d9-4614-a8f8-33e9505037b5/<token>/index.html` to confirm `HTTP 200`.
