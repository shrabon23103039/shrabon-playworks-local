# P19.6 — Endpoint Reverification Report

**Date:** 2026-11-30  
**Project:** `shrabon-playworks-games`  
**Deployment ID:** `a8e8af1d-187f-4a47-922a-ea003cadd3e1`  
**Deployment URL:** `https://a8e8af1d.shrabon-playworks-games.pages.dev`  
**Production URL:** `https://shrabon-playworks-games.pages.dev`  
**Test Asset:** `0ede7d71-02d9-4614-a8f8-33e9505037b5` (Game `a8fd62d2-f152-4286-953d-d7fe231f482e`, `draft`)  
**Safeguards:** No other secrets changed, no B2 permissions modified, no other services deployed, no code modified, test asset preserved as `draft`.

---

## 1. Local QA Results (`@playworks/game-origin`) — **PASS**

| Check | Command | Result |
|---|---|---|
| Secrets Presence | `wrangler pages secret list --project-name shrabon-playworks-games` | **PASS** (all 6 encrypted secrets registered) |
| Lint | `npm run lint --workspace @playworks/game-origin` | **PASS** |
| Typecheck | `npm run typecheck --workspace @playworks/game-origin` | **PASS** |
| Tests | `npm run test --workspace @playworks/game-origin` | **PASS** (`7/7` passed) |
| Production Build | `npm run build --workspace @playworks/game-origin` | **PASS** |

---

## 2. Production Deployment & Preview Retest

- **Deployed:** `a8e8af1d-187f-4a47-922a-ea003cadd3e1` (`https://a8e8af1d.shrabon-playworks-games.pages.dev`)
- **Preview `GET` (`a8e8af1d` & `shrabon-playworks-games.pages.dev`):** **`HTTP 503`** (`"Game assets are temporarily unavailable"`, `39` bytes)
- **Preview `HEAD` (`a8e8af1d` & `shrabon-playworks-games.pages.dev`):** **`HTTP 503`** (`0` bytes)
- **CSP & Security Headers:** Present (`Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Cross-Origin-Resource-Policy: cross-origin`, `frame-ancestors https://shrabon-playworks-web.otp-bridge.workers.dev`).

---

## 3. Sanitized Runtime Tail Logs (`wrangler pages deployment tail`)

- `wallTime`: `6` ms (`cpuTime`: `6` ms)
- `outcome`: `"ok"`, `response.status`: `503`
- `logs`:
  ```text
  S3 storage failure: category=fetch_rejection name=TypeError code=none
  Game origin unavailable: name=TypeError
  ```

---

## 4. Conclusion

- Re-entering `GAME_STORAGE_S3_ENDPOINT` and redeploying (`a8e8af1d-187f-4a47-922a-ea003cadd3e1`) **did not** resolve the `fetch()` rejection: Cloudflare Pages' `fetchImpl(signed.url, ...)` still throws `TypeError` (`category=fetch_rejection`) in `6 ms` before receiving any HTTP response from Backblaze B2.
- **Why this remains unresolved without further code/runtime inspection:** Because `TypeError.message` is suppressed to avoid leaking URLs, we cannot tell from `name=TypeError` alone whether `workerd`'s `fetch()` is rejecting the URL/DNS/TLS of `GAME_STORAGE_S3_ENDPOINT` or rejecting a `RequestInit` / header / `redirect: "error"` parameter in Cloudflare's runtime.
- **Recommended Next Step (Awaiting Owner Approval):** Authorize logging a sanitized host-free `TypeError` diagnostic (e.g., redacting any URL/IP/hostname from `error.message` and/or checking `GAME_STORAGE_S3_ENDPOINT` hostname format against `s3.<region>.backblazeb2.com`) or testing `fetchImpl` in `wrangler pages dev --remote` / `a8e8af1d` to see the exact `workerd` `TypeError` reason.
