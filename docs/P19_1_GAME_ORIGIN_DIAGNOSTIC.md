# P19.1 — Production Game-Origin Diagnostic & Token Synchronization

**Date:** 2026-11-29  
**Target Deployment:** `https://02b918b7.shrabon-playworks-games.pages.dev` (`shrabon-playworks-games` at `ae1c84c`)  
**Scope:** Read-only code and live-diagnostic analysis. No Worker deployment, no game publication, no DB modifications, no credential rotation, and no test objects created.

---

## A. Preview Token Diagnostic

### 1. Exact Token Contract (`API` vs `Game Origin`)
- **Generation (`apps/api/src/security.ts:68-79`, `createGamePreviewToken`):**
  - Requires `secret.length >= 32`.
  - Computes `expiresAt = Math.floor(now / 1000) + 300` (5-minute TTL, 10-digit Unix seconds).
  - Signs `${assetId}.${expiresAt}` using `HMAC-SHA256` with `GAME_PREVIEW_TOKEN_SECRET`, encoded as `base64url` (43 chars).
  - Returns `${expiresAt}.${signature}`.
  - Served to authenticated admins by `GET /api/v1/admin/games/:id/preview` (`apps/api/src/app.ts:955-985`).
- **Verification (`apps/game-origin/src/serve.ts:352-383`, `isValidPreviewToken`):**
  - Validates regex `/^(\d{10})\.([A-Za-z0-9_-]{43})$/`.
  - Enforces `expiresAt > now && expiresAt <= now + 300`.
  - Verifies `HMAC-SHA256` over `${assetId}.${expiresAt}` using `PREVIEW_TOKEN_SECRET`.
  - **Order of checks (`apps/game-origin/src/serve.ts:427-455`):** Token verification executes **before** calling `storage.get(...)` / `storage.head(...)`. Any invalid, expired, tampered, cross-asset, or differently-signed token returns `404 "Not found"` with `Cache-Control: private, no-store` without touching B2.

### 2. Why the P19 Test Token Returned `404`
- In P19, the smoke-test token was signed using local `.env`'s `GAME_PREVIEW_TOKEN_SECRET`, and `GET /preview-single/<uuid>/<token>/index.html` returned `404 "Not found"` instead of reaching B2 (`503`).
- This proves `PREVIEW_TOKEN_SECRET` on Cloudflare Pages (`shrabon-playworks-games`) does **not** equal local `.env`'s `GAME_PREVIEW_TOKEN_SECRET`.
- **Important:** Do **not** assume Render's `GAME_PREVIEW_TOKEN_SECRET` equals local `.env`. If Render and Pages were both configured with the same secret in their respective dashboards, they may already match each other; if not, they must be synchronized.

### 3. Safe Synchronization Instructions (If Render and Pages Do Not Match)
Only if a real Render-issued preview token fails on Pages (returns `404`):
1. Generate one new random secret locally (never print or commit it, e.g. 48 bytes hex/base64url in a secure password manager or pipe directly without echoing):
   ```powershell
   # Generate in-memory or in your password manager (min 32 chars; e.g. 64 hex chars)
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```
   *(Run interactively in a private local terminal and clear history, or generate inside your password manager so it is never logged.)*
2. Set `GAME_PREVIEW_TOKEN_SECRET` in **Render Dashboard → `shrabon-playworks-api` → Environment** and save/redeploy.
3. Set the exact same value as `PREVIEW_TOKEN_SECRET` in **Cloudflare Pages**:
   ```powershell
   npx --no-install wrangler pages secret put PREVIEW_TOKEN_SECRET --project-name shrabon-playworks-games
   ```
4. Re-deploy `shrabon-playworks-games` only if Pages requires a new deployment to pick up updated secrets (Wrangler Pages secrets take effect on the next deployment or immediately depending on environment — re-running `npm run deploy --workspace @playworks/game-origin` guarantees pickup).

---

## B. Backblaze B2 Diagnostics (`503` on Missing Keys)

### 1. S3 Reader Behavior (`apps/game-origin/src/serve.ts:219-254, 466-490`)
- `createS3BucketReader` signs AWS4-HMAC-SHA256 `GET` and `HEAD` requests directly against `GAME_STORAGE_S3_ENDPOINT` (`forcePathStyle: true` URI: `/${bucket}/${objectKey}`).
- If B2 responds `404`: `requestObject` returns `null` → `serveGameAsset` returns `404 "Not found"`.
- If B2 responds with **any other non-2xx status** (such as `403 Forbidden`, `401 Unauthorized`, `400 Bad Request`, or `5xx`): `requestObject` throws `Error("Upstream object storage returned ${upstream.status}")` → caught at line 488 → returns **`503 "Game assets are temporarily unavailable"`**.

### 2. Why `readFiles`-Only Keys Return `403` → `503` on Non-Existent Objects
- In S3-compatible object storage (including Backblaze B2), when an Application Key has **`readFiles` only (without `listFiles`)**, requesting `GetObject` or `HeadObject` for a key that **does not exist** returns **`403 Forbidden` (`AccessDenied`)** rather than `404 NoSuchKey` (S3/B2 intentionally hides key existence when list permission is absent).
- When requesting a key that **actually exists**, a valid `readFiles`-only key returns **`200 OK`**.
- **How to distinguish missing-key `403` from invalid credentials/wrong bucket/region:**
  - Invalid credentials, wrong `GAME_STORAGE_S3_ENDPOINT`, wrong `GAME_STORAGE_S3_REGION`, or wrong `GAME_STORAGE_S3_BUCKET` return `403`/`400`/`5xx` on **every** key (even existing ones).
  - A valid `readFiles`-only key returns `403` (surfaced as `503`) on missing keys, and **`200 OK`** on an existing key.
- **Permission Recommendation:** Do **not** add `listFiles`, `writeFiles`, or `deleteFiles` to the Pages key. Keep `readFiles` only, and test against one real staged draft object first.

---

## C. Controlled Test Asset Proposal (Owner Approval Required)

Because `shrabon-playworks-assets-2026` currently contains `0` objects, testing against **one temporary, harmless `draft` single-HTML test asset** via the existing Admin API (`POST /api/v1/admin/games` + `POST /api/v1/admin/games/:id/assets/single-html` + `GET /api/v1/admin/games/:id/preview`) will simultaneously verify:
1. Render API's B2 Read/Write upload to `staging/<assetId>/index.html`.
2. Whether Render's `GAME_PREVIEW_TOKEN_SECRET` already matches Cloudflare Pages' `PREVIEW_TOKEN_SECRET`.
3. Whether Cloudflare Pages' `readFiles`-only B2 key returns **`200 OK`** (or `503`, which would prove a credential/endpoint/region/bucket mismatch on Pages).
4. Zero impact on public visitors (the game stays `draft`, `/single/<assetId>/index.html` remains `404`/`503`, and the test draft can be left unpublished or cleaned up after verification).

**Status:** **AWAITING OWNER APPROVAL** — no production database row or B2 test object has been created.

---

## D. Safe Verification Commands (Once Approved / After Sync)

```powershell
# 1. Confirm Pages secret names (names only)
npx --no-install wrangler pages secret list --project-name shrabon-playworks-games

# 2. Verify Render API health (read-only)
Invoke-WebRequest -Uri "https://shrabon-playworks-api.onrender.com/api/v1/healthz" -UseBasicParsing

# 3. After owner approves creating 1 temporary draft test asset via Admin API:
#    - Stage 1 harmless draft single_html via Admin Studio / API
#    - Fetch signed preview URL from GET /api/v1/admin/games/:id/preview
#    - Verify GET & HEAD on https://shrabon-playworks-games.pages.dev/preview-single/<assetId>/<token>/index.html -> 200 OK
#    - Verify expired/tampered/cross-asset tokens -> 404 Not found
#    - Verify /single/<assetId>/index.html (unpublished) is NOT 200
```
