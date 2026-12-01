# P19.8 — Backblaze B2 Redirect Target Audit

**Date:** 2026-11-30  
**Target:** `shrabon-playworks-games` (`993dd9ca-c904-4880-82f9-34740c142a91`)  
**Staged Asset:** `0ede7d71-02d9-4614-a8f8-33e9505037b5` (`staging/0ede7d71-02d9-4614-a8f8-33e9505037b5/index.html`)  
**Scope:** Strictly read-only inspection and `redirect: "manual"` diagnostic. No code, secret, B2 permission, DB, or deployment changes made.

---

## 1. URL & Path Construction Inspection (`apps/game-origin/src/serve.ts`)

- `parseS3Config` (`lines 73-118`) requires `https:` protocol, no userinfo/query/hash/pathname on `GAME_STORAGE_S3_ENDPOINT`, and non-empty `region`, `bucket`, `accessKeyId`, `secretAccessKey`.
- `signS3GetRequest` (`lines 174-216`) builds path-style S3 URLs:
  - `canonicalUri`: `/${encodeRfc3986(config.bucket)}/${objectKey.split("/").map(encodeRfc3986).join("/")}`
  - `url`: `${config.endpoint.origin}${canonicalUri}`
  - For `0ede7d71-02d9-4614-a8f8-33e9505037b5`: `/shrabon-playworks-assets-2026/staging/0ede7d71-02d9-4614-a8f8-33e9505037b5/index.html`.
- **Conclusion:** Bucket and object path construction in `serve.ts` is **100% valid** for Backblaze B2 S3-compatible API.

---

## 2. Diagnostic `redirect: "manual"` Results

| Target Tested | Region | Result (`redirect: "manual"`) | Redirect? |
|---|---|---|---|
| `https://s3.eu-central-003.backblazeb2.com` (`.env` endpoint) | `eu-central-003` | **`HTTP 200`** | `hasLocation: false` |
| `https://shrabon-playworks-assets-2026.s3.eu-central-003.backblazeb2.com` (vhost style) | `eu-central-003` | `HTTP 404` | `hasLocation: false` |
| `https://s3.us-west-004.backblazeb2.com` (wrong region) | `us-west-004` | `HTTP 403` | `hasLocation: false` |
| `https://s3.backblazeb2.com` (generic S3) | `eu-central-003` | `TypeError` (connection/DNS) | N/A |

- Local `.env` comparison confirmed:
  - `GAME_STORAGE_S3_ENDPOINT` = `https://s3.eu-central-003.backblazeb2.com` (`endpointMatchesRecorded: true`)
  - `GAME_STORAGE_S3_REGION` = `eu-central-003` (`regionMatchesEuCentral003: true`)
  - `GAME_STORAGE_S3_BUCKET` = `shrabon-playworks-assets-2026` (`bucketMatches: true`)

---

## 3. Root Cause & Safest Corrective Action

1. **Cause:** `https://s3.eu-central-003.backblazeb2.com` does **not** return a `3xx` redirect. Therefore, the `redirect_rejection` on Cloudflare Pages (`993dd9ca`) indicates that the encrypted `GAME_STORAGE_S3_ENDPOINT` secret currently stored on `shrabon-playworks-games` points to a redirecting URL (such as a B2 Friendly/Download URL or `backblazeb2.com` domain rather than `https://s3.eu-central-003.backblazeb2.com`).
2. **How to Compare with Backblaze B2 Console:**
   - Open **Backblaze B2 → Buckets → `shrabon-playworks-assets-2026`**.
   - Check the **Endpoint** field (must be `s3.eu-central-003.backblazeb2.com` — **not** the Friendly URL `f003.backblazeb2.com`).
3. **Safest Corrective Action (Awaiting Owner Approval):**
   - Because `GAME_STORAGE_S3_ENDPOINT`, `GAME_STORAGE_S3_REGION`, and `GAME_STORAGE_S3_BUCKET` are non-secret configuration values, either:
     - Re-enter `GAME_STORAGE_S3_ENDPOINT` on `shrabon-playworks-games` as `https://s3.eu-central-003.backblazeb2.com` (and verify `GAME_STORAGE_S3_REGION` = `eu-central-003`, `GAME_STORAGE_S3_BUCKET` = `shrabon-playworks-assets-2026`), **OR**
     - Place those three non-secret values under `[vars]` in `apps/game-origin/wrangler.toml` (and remove them from Pages secrets) so they are visible and guaranteed exact.
   - Keep the dedicated `readFiles`-only B2 key (`GAME_STORAGE_S3_ACCESS_KEY_ID` / `GAME_STORAGE_S3_SECRET_ACCESS_KEY`) and `PREVIEW_TOKEN_SECRET` untouched, then redeploy `shrabon-playworks-games` and re-test `0ede7d71-02d9-4614-a8f8-33e9505037b5`.
