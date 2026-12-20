# P19.15 — Permanent Cloudflare B2 Redirect Fix

**Date:** 2026-11-30  
**Project:** `shrabon-playworks-games`  
**Deployment ID:** `5cccc4a2-1586-432a-8eef-3fa63355e7bc`  
**Deployment URL:** `https://5cccc4a2.shrabon-playworks-games.pages.dev`  
**Production URL:** `https://shrabon-playworks-games.pages.dev`  
**Verified Asset:** `0ede7d71-02d9-4614-a8f8-33e9505037b5` (Game `a8fd62d2-f152-4286-953d-d7fe231f482e`, `draft`)  
**Safeguards:** No secrets, credentials, B2 permissions, Render, Neon, or frontend Worker modified; draft asset preserved unpublished; no commits or pushes made.

---

## 1. Root Cause & Permanent Code Fix

- **Root Cause:** Cloudflare's `workerd` runtime rejects `fetch(..., { redirect: "error" })` against `https://s3.eu-central-003.backblazeb2.com` (`TypeError: redirect_rejection`), even though Backblaze B2 returns `HTTP 200` with no redirect when `redirect: "manual"` is used.
- **Code Fix (`apps/game-origin/src/serve.ts:222-235`):**
  - Replaced `redirect: "error"` with `redirect: "manual"` in `createS3BucketReader`.
  - Explicitly rejected all `3xx` responses (`if (upstream.status >= 300 && upstream.status < 400)`), canceling the body and throwing so redirects are never followed and `Location` headers are never exposed to clients (returning `503` with `Cache-Control: private, no-store`).
  - Preserved `404` missing-object handling, `secretAccessKey.trim()`, SigV4 signing, `GET`/`HEAD` handling, CSP, and security headers.

---

## 2. QA Results — **PASS**

| Check | Command | Result |
|---|---|---|
| Lint | `npm run lint --workspace @playworks/game-origin` | **PASS** |
| Typecheck | `npm run typecheck --workspace @playworks/game-origin` | **PASS** |
| All Workspace Tests | `npm run test` | **PASS** (`39/39`: `@playworks/api` `17/17`, `@playworks/game-origin` `8/8`, `@playworks/web` `14/14`) |
| Production Build | `npm run build --workspace @playworks/game-origin` | **PASS** |

New unit test coverage in `apps/game-origin/test/serve.test.ts`:
- `HTTP 200` `GET` and `HEAD` with `redirect: "manual"`
- `HTTP 301` and `HTTP 307` redirect rejections (`503`, `Location` header stripped, redirect never followed)
- `HTTP 400` upstream error (`503`, `private, no-store`)

---

## 3. Production Verification (`0ede7d71-02d9-4614-a8f8-33e9505037b5`) — **PASS**

Verified against both `https://5cccc4a2.shrabon-playworks-games.pages.dev` and `https://shrabon-playworks-games.pages.dev` using a fresh Render-issued preview token:
- **`GET /preview-single/0ede7d71-02d9-4614-a8f8-33e9505037b5/<token>/index.html`:** **`HTTP 200`** (`408` bytes, `matchesHtml: true`)
- **`HEAD /preview-single/0ede7d71-02d9-4614-a8f8-33e9505037b5/<token>/index.html`:** **`HTTP 200`** (`0` bytes)
- **Verified Headers:**
  - `Content-Type: text/html; charset=utf-8`
  - `Cache-Control: private, no-store`
  - `Content-Security-Policy: default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors https://shrabon-playworks-web.otp-bridge.workers.dev`
  - `X-Content-Type-Options: nosniff`
  - `Referrer-Policy: no-referrer`
  - `Cross-Origin-Resource-Policy: cross-origin`
  - `Permissions-Policy: camera=(), microphone=(), geolocation=(), clipboard-read=(), clipboard-write=()`
