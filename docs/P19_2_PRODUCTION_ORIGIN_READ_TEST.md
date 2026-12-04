# P19.2 — Controlled Production Game-Origin Read Test

**Date:** 2026-11-29  
**Test Method:** Direct authenticated production Admin API flow (`https://shrabon-playworks-web.otp-bridge.workers.dev/api/v1/admin/*`) + live Cloudflare Pages request (`https://shrabon-playworks-games.pages.dev`).  
**Safety Compliance:** No secrets, passwords, cookies, or tokens printed; no existing games modified or published; no B2 permissions, secrets, or deployments changed; temporary test asset preserved as `draft` pending separate cleanup approval.

---

## 1. Test Asset & Draft Status

- **Game ID:** `a8fd62d2-f152-4286-953d-d7fe231f482e`
- **Slug:** `production-origin-smoke-test-mx24di01`
- **Asset ID:** `0ede7d71-02d9-4614-a8f8-33e9505037b5`
- **Entry Path:** `/single/0ede7d71-02d9-4614-a8f8-33e9505037b5/index.html`
- **B2 Staging Key:** `staging/0ede7d71-02d9-4614-a8f8-33e9505037b5/index.html`
- **Validation Report:** `valid: true` (`408` bytes, `text/html;charset=utf-8`)
- **Database Status:** `draft` (verified via `GET /api/v1/admin/games`; public `GET /api/v1/games` returns `0` published games; existing `orbit-memory` and `meteor-dash` remain `draft`)

---

## 2. Step-by-Step Results

| Step | Result | Observed Details |
|---|---|---|
| Admin Login (`POST /api/v1/admin/session`) | **PASS** | Authenticated with `Origin` + `sp_session`/`sp_csrf` cookies (`HTTP 200`). |
| Admin Draft Creation & Single-HTML Upload | **PASS** | `POST /api/v1/admin/games` (`201`), `POST /api/v1/admin/games/:id/assets/single` (`201`), `PATCH /api/v1/admin/games/:id` (`200`). |
| B2 Staging Object Verification | **PASS** | `HeadObject` on `shrabon-playworks-assets-2026` key `staging/0ede7d71-02d9-4614-a8f8-33e9505037b5/index.html` returned `HTTP 200` (`408` bytes). |
| Production API Preview Token (`GET /api/v1/admin/games/:id/preview`) | **PASS** | Returned `gameStatus: "draft"` and a 54-character `previewToken`. |
| Pages Token Compatibility (`PREVIEW_TOKEN_SECRET` vs Render) | **PASS** | Valid Render token passed Pages signature/expiry verification (reached B2 storage call, returning `503`), whereas a tampered token returned `404` (`Not found`). Render and Pages preview secrets **match**. |
| Pages Preview `GET /preview-single/<assetId>/<token>/index.html` | **FAIL (`503`)** | Returned `HTTP 503` (`"Game assets are temporarily unavailable"`). |
| Pages Preview `HEAD /preview-single/<assetId>/<token>/index.html` | **FAIL (`503`)** | Returned `HTTP 503` with empty body (`bodyLength: 0`). |
| Pages Unpublished Public Route (`/single/<assetId>/index.html`) | **PASS (Blocked)** | Returned `HTTP 503` (not publicly exposed). |
| Security Headers & CSP (on Pages response) | **PASS** | `Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Cross-Origin-Resource-Policy: cross-origin`, `Permissions-Policy: camera=(), microphone=(), geolocation=(), clipboard-read=(), clipboard-write=()`, `Content-Security-Policy` includes `frame-ancestors https://shrabon-playworks-web.otp-bridge.workers.dev`. |

---

## 3. Root Cause Diagnosis

Because `staging/0ede7d71-02d9-4614-a8f8-33e9505037b5/index.html` **is confirmed present** in Backblaze B2 (`HTTP 200`, `408` bytes) and `PREVIEW_TOKEN_SECRET` on Pages **already matches** Render's `GAME_PREVIEW_TOKEN_SECRET`, the `HTTP 503` (`"Game assets are temporarily unavailable"`) on Cloudflare Pages proves that **Pages' S3 request to Backblaze B2 failed with a non-200, non-404 status** (e.g., `403`, `401`, `400`, or network/endpoint error).

Specifically, at least one of the 5 `GAME_STORAGE_S3_*` secrets set on `shrabon-playworks-games` is incorrect or unauthorized:
1. `GAME_STORAGE_S3_ACCESS_KEY_ID` / `GAME_STORAGE_S3_SECRET_ACCESS_KEY` (e.g., key lacks `readFiles` on `shrabon-playworks-assets-2026`, has a typo/trailing whitespace, or key/secret mismatch).
2. `GAME_STORAGE_S3_ENDPOINT` (must be `https://s3.<region>.backblazeb2.com` with `https://` and no trailing path).
3. `GAME_STORAGE_S3_REGION` (must match the B2 bucket region, e.g. `us-west-004` / `eu-central-003`).
4. `GAME_STORAGE_S3_BUCKET` (must be `shrabon-playworks-assets-2026`).

---

## 4. Safest Next Step & Cleanup Option

1. **Fix Pages S3 Secret(s):** Re-enter/verify the 5 `GAME_STORAGE_S3_*` secrets on `shrabon-playworks-games` using `npx --no-install wrangler pages secret put <KEY> --project-name shrabon-playworks-games` (ensure `GAME_STORAGE_S3_ENDPOINT` includes `https://` with no trailing slash/path, `GAME_STORAGE_S3_REGION` matches the B2 endpoint region, `GAME_STORAGE_S3_BUCKET` is `shrabon-playworks-assets-2026`, and the B2 Read-Only key has `readFiles` on that bucket), then re-deploy `shrabon-playworks-games` so the updated secrets take effect.
2. **Re-test Existing Draft Preview:** Once re-deployed, request `GET /api/v1/admin/games/a8fd62d2-f152-4286-953d-d7fe231f482e/preview` and verify `GET`/`HEAD` on `https://shrabon-playworks-games.pages.dev/preview-single/0ede7d71-02d9-4614-a8f8-33e9505037b5/<token>/index.html` returns **`HTTP 200`**.
3. **Optional Cleanup (Requires Separate Owner Approval):** After verification succeeds, delete the temporary game `a8fd62d2-f152-4286-953d-d7fe231f482e` (`production-origin-smoke-test-mx24di01`) and its B2 staging object `staging/0ede7d71-02d9-4614-a8f8-33e9505037b5/index.html`.
