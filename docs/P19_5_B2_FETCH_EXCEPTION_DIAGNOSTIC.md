# P19.5 — Cloudflare Pages B2 Fetch Exception Diagnostic

**Date:** 2026-11-29  
**Project:** `shrabon-playworks-games`  
**Deployment ID:** `42186c0d-d6c3-4eb8-be85-9a7aae6a5b58`  
**Deployment URL:** `https://42186c0d.shrabon-playworks-games.pages.dev`  
**Test Asset:** Game `a8fd62d2-f152-4286-953d-d7fe231f482e` (`production-origin-smoke-test-mx24di01`), Asset `0ede7d71-02d9-4614-a8f8-33e9505037b5`  
**Safety Compliance:** Two-key B2 architecture preserved; no secrets, URLs, headers, cookies, or tokens logged; no games published; no test assets deleted; no secrets rotated or permissions expanded.

---

## 1. Code Change & Local QA

- **Edited `apps/game-origin/src/serve.ts`:**
  - Wrapped `signS3GetRequest` (`signing_error`) and `fetchImpl` (`fetch_rejection` for `TypeError`, `network_or_tls_error` otherwise) in `createS3BucketReader` (`lines 220-245`), logging only `category`, `name`, and `code`.
  - Added sanitized `Game origin unavailable: name=${errName}` in `serveGameAsset`'s `catch` (`lines 508-510`).
- **QA Results (`@playworks/game-origin`):**
  - `lint`: **PASS**
  - `typecheck`: **PASS**
  - `test`: **PASS** (`7/7`)
  - `build`: **PASS**

---

## 2. Production Retest & Captured Runtime Tail Log

- **Preview `GET` (`42186c0d.shrabon-playworks-games.pages.dev/preview-single/0ede7d71-02d9-4614-a8f8-33e9505037b5/<token>/index.html`):** `HTTP 503`
- **Preview `HEAD`:** `HTTP 503`
- **Captured `wrangler pages deployment tail` Output (`wallTime: 2 ms`, `cpuTime: 1 ms`):**
  ```text
  S3 storage failure: category=fetch_rejection name=TypeError code=none
  Game origin unavailable: name=TypeError
  ```

---

## 3. Exact Root Cause Analysis

1. **`signS3GetRequest` SUCCEEDED** (no `signing_error`).
2. **`fetchImpl(signed.url, { method, headers: signed.headers, redirect: "error" })` threw `TypeError` (`category=fetch_rejection`) in `2 ms` inside Cloudflare's edge runtime** — before any upstream HTTP response was received from Backblaze B2.
3. In Cloudflare Workers / Pages (`workerd`), `fetch()` throwing `TypeError` immediately (2 ms) indicates **either**:
   - **`GAME_STORAGE_S3_ENDPOINT` on `shrabon-playworks-games` is not a valid/fetchable Backblaze B2 S3 URL** (for example: a typo in the hostname, missing `s3.` prefix, `https://s3...` with an invalid host/port, or an unresolvable/blocked host), **OR**
   - **`fetch()` rejected a request init/header option** (note `signed.headers` already passed `new Headers(...)` in `signS3GetRequest`, so `GAME_STORAGE_S3_ENDPOINT` URL/host rejection is the primary suspect).

---

## 4. Safest Next Action (No Secret Rotation / No Permission Expansion)

1. **Owner checks/re-enters `GAME_STORAGE_S3_ENDPOINT` (and verifies `GAME_STORAGE_S3_REGION` / `GAME_STORAGE_S3_BUCKET`) on `shrabon-playworks-games`:**
   - Ensure `GAME_STORAGE_S3_ENDPOINT` is strictly `https://s3.<region>.backblazeb2.com` (matching the exact B2 bucket endpoint in Backblaze B2 Console, with `https://` and no trailing slash/path or extra characters).
   - Keep the existing dedicated Read-Only (`readFiles`) B2 application key untouched unless its key ID/secret itself later returns `403`.
   ```powershell
   npx --no-install wrangler pages secret put GAME_STORAGE_S3_ENDPOINT --project-name shrabon-playworks-games
   ```
2. **Re-deploy `shrabon-playworks-games`** (`npm run deploy --workspace @playworks/game-origin`) and re-test `GET`/`HEAD` on `0ede7d71-02d9-4614-a8f8-33e9505037b5`.
