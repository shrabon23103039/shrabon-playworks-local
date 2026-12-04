# P19.9 — Production Runtime Endpoint & Redirect Verification

**Date:** 2026-11-30  
**Diagnostic Deployment ID:** `dcbb33f9-bf8e-43ce-9ae4-6a667ae5a343` (`https://dcbb33f9.shrabon-playworks-games.pages.dev`)  
**Staged Asset Tested:** `0ede7d71-02d9-4614-a8f8-33e9505037b5` (Game `a8fd62d2-f152-4286-953d-d7fe231f482e`, `draft`)  
**Confirmed B2 Details:** `shrabon-playworks-assets-2026` / `eu-central-003` / `https://s3.eu-central-003.backblazeb2.com`

---

## 1. Captured Runtime Diagnostic (`redirect: "manual"`)

During `GET` and `HEAD` against `https://dcbb33f9.shrabon-playworks-games.pages.dev/preview-single/0ede7d71-02d9-4614-a8f8-33e9505037b5/<token>/index.html`:
- **`GET` & `HEAD` response:** `HTTP 503`
- **`wallTime`:** `524 ms` (upstream B2 round-trip completed)
- **Sanitized Runtime Tail Log:**
  ```text
  S3 diagnostic: status=400 hasLocation=false locationHost=none endpointMatches=true regionMatches=true bucketMatches=true pathMatches=true
  S3 upstream error: 400
  Game origin unavailable: name=Error
  ```

---

## 2. Verified Facts

1. **`endpointMatches=true`** — `GAME_STORAGE_S3_ENDPOINT` matches `https://s3.eu-central-003.backblazeb2.com`.
2. **`regionMatches=true`** — `GAME_STORAGE_S3_REGION` matches `eu-central-003`.
3. **`bucketMatches=true`** — `GAME_STORAGE_S3_BUCKET` matches `shrabon-playworks-assets-2026`.
4. **`pathMatches=true`** — Request path matches `/shrabon-playworks-assets-2026/staging/0ede7d71-02d9-4614-a8f8-33e9505037b5/index.html`.
5. **No Redirect (`hasLocation=false`, `locationHost=none`):** With `redirect: "manual"`, the request reached Backblaze B2 (`524 ms`) and B2 returned **`HTTP 400`** (`Bad Request`), **not** a `3xx` redirect!
   - *(Why `redirect: "error"` previously threw `TypeError` in Cloudflare Workers: either `dcbb33f9` picked up the freshly updated endpoint secret or `redirect: "error"` in `workerd` interacted differently before `dcbb33f9`, whereas with `redirect: "manual"` B2 cleanly returned `400` with `endpointMatches=true`, `regionMatches=true`, `bucketMatches=true`, `pathMatches=true`.)*

---

## 3. Root Cause & Smallest Permanent Fix

Because `endpoint`, `region`, `bucket`, `path`, and `signS3GetRequest` are all **verified exact** (and the exact same `serve.ts` code returns **`HTTP 200`** from Node.js against this exact staged object), an upstream **`HTTP 400`** from Backblaze B2 (`s3.eu-central-003.backblazeb2.com`) on a `GetObject`/`HeadObject` request means **`GAME_STORAGE_S3_ACCESS_KEY_ID` or `GAME_STORAGE_S3_SECRET_ACCESS_KEY` on `shrabon-playworks-games` is malformed/invalid for B2 S3 SigV4** (for example, `GAME_STORAGE_S3_ACCESS_KEY_ID` contains a non-keyId string, keyName instead of `keyID`, or invalid characters in the `Credential=<accessKeyId>/...` header, which B2 S3 rejects with `400 InvalidArgument` / `400 AuthorizationHeaderMalformed`).

### Smallest Safe Permanent Action (Awaiting Owner Approval)
1. In **Backblaze B2 Console → App Keys**, confirm the **exact `keyID`** (25-char hex/alphanumeric ID, **not** the human-readable `keyName`!) and **`applicationKey`** for your dedicated `readFiles`-only key scoped to `shrabon-playworks-assets-2026`.
2. Re-enter `GAME_STORAGE_S3_ACCESS_KEY_ID` (exact `keyID`) and `GAME_STORAGE_S3_SECRET_ACCESS_KEY` (exact `applicationKey`) on `shrabon-playworks-games`:
   ```powershell
   npx --no-install wrangler pages secret put GAME_STORAGE_S3_ACCESS_KEY_ID --project-name shrabon-playworks-games
   npx --no-install wrangler pages secret put GAME_STORAGE_S3_SECRET_ACCESS_KEY --project-name shrabon-playworks-games
   ```
3. Deploy `shrabon-playworks-games` (now restored to `redirect: "error"`) and re-test `0ede7d71-02d9-4614-a8f8-33e9505037b5`.

---

## 4. Restoration & QA Verification (`redirect: "error"` Restored)

- Restored `redirect: "error"` and removed the temporary `S3 diagnostic:` log in `apps/game-origin/src/serve.ts`.
- `npm run lint --workspace @playworks/game-origin`: **PASS**
- `npm run typecheck --workspace @playworks/game-origin`: **PASS**
- `npm run test --workspace @playworks/game-origin`: **PASS** (`7/7`)
- `npm run build --workspace @playworks/game-origin`: **PASS**
