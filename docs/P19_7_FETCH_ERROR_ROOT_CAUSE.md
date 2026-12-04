# P19.7 — Sanitized Cloudflare Fetch-Rejection Root Cause

**Date:** 2026-11-30  
**Project:** `shrabon-playworks-games`  
**Deployment ID:** `993dd9ca-c904-4880-82f9-34740c142a91`  
**Deployment URL:** `https://993dd9ca.shrabon-playworks-games.pages.dev`  
**Test Asset:** `0ede7d71-02d9-4614-a8f8-33e9505037b5` (Game `a8fd62d2-f152-4286-953d-d7fe231f482e`, `draft`)  
**Safeguards:** Allowlisted enum-only classification (zero raw error/cause messages, URLs, hostnames, IPs, headers, or secrets logged); no secrets or B2 permissions modified; no other services deployed.

---

## 1. Exact Sanitized Rejection Classification

Captured from `wrangler pages deployment tail` on `https://993dd9ca.shrabon-playworks-games.pages.dev` during both `GET` and `HEAD` requests:

```text
S3 storage failure: category=redirect_rejection name=TypeError cause=none code=none
Game origin unavailable: name=TypeError
```

- **Classification:** **`redirect_rejection`**
- **Where the failure occurs:** **Not** during URL validation, **not** during SigV4 signing, **not** during DNS or TLS, and **not** during `RequestInit`/header validation. The `TypeError` is thrown by `workerd`'s `fetch(..., { redirect: "error" })` (`apps/game-origin/src/serve.ts:261-265`) because **the upstream request to `GAME_STORAGE_S3_ENDPOINT` received an HTTP `3xx` redirect**, which `redirect: "error"` intentionally rejects!

---

## 2. QA, Deployment, and Retest Results

| Check | Result | Details |
|---|---|---|
| `npm run lint --workspace @playworks/game-origin` | **PASS** | `0` errors |
| `npm run typecheck --workspace @playworks/game-origin` | **PASS** | `tsc --noEmit` |
| `npm run test --workspace @playworks/game-origin` | **PASS** | `7/7` passed, `0` failed, `0` skipped |
| `npm run build --workspace @playworks/game-origin` | **PASS** | Wrangler Pages Functions bundle succeeded |
| Pages Deployment | **PASS** | `993dd9ca-c904-4880-82f9-34740c142a91` (`https://993dd9ca.shrabon-playworks-games.pages.dev`) |
| Preview `GET` (`0ede7d71-02d9-4614-a8f8-33e9505037b5`) | `HTTP 503` | Logged `category=redirect_rejection name=TypeError cause=none code=none` |
| Preview `HEAD` (`0ede7d71-02d9-4614-a8f8-33e9505037b5`) | `HTTP 503` | Logged `category=redirect_rejection name=TypeError cause=none code=none` |

---

## 3. Recommended Permanent Fix (Not Applied Automatically)

1. **Fix `GAME_STORAGE_S3_ENDPOINT` on `shrabon-playworks-games` to the exact non-redirecting B2 regional S3 endpoint:**
   - When `GAME_STORAGE_S3_ENDPOINT` points to a non-regional or mismatched B2 host (or an HTTP/alias host that redirects to `https://s3.<bucket-region>.backblazeb2.com`), Backblaze B2 responds with a `301`/`307` redirect, which `redirect: "error"` rejects as `TypeError` (`redirect_rejection`).
   - Verify in Backblaze B2 Console (**Buckets → `shrabon-playworks-assets-2026` → Endpoint**) the exact S3 Endpoint (`https://s3.<region>.backblazeb2.com`) and Region (`<region>`) — identical to the non-redirecting endpoint used in local `.env` — and set `GAME_STORAGE_S3_ENDPOINT` (and `GAME_STORAGE_S3_REGION` if mismatched) on `shrabon-playworks-games`.
2. **Preserve `redirect: "error"` in `apps/game-origin/src/serve.ts`:**
   - Do **not** switch `redirect: "error"` to `"follow"` (following redirects with SigV4-signed requests is unsafe and cross-origin redirects strip `Authorization`).
   - Once verified `200 OK`, remove the temporary `classifyFetchRejection` diagnostic helper if desired.
