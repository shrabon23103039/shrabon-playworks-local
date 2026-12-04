# P19.4 — B2 Read Fix, QA, and Production Redeployment Report

**Date:** 2026-11-29  
**Project:** `shrabon-playworks-games` (`https://shrabon-playworks-games.pages.dev`)  
**Deployment ID:** `57ef4e4f-f1cf-43e9-ac7d-2b5137a98a44`  
**Deployment URL:** `https://57ef4e4f.shrabon-playworks-games.pages.dev`  
**Test Asset:** Game `a8fd62d2-f152-4286-953d-d7fe231f482e` (`production-origin-smoke-test-mx24di01`), Asset `0ede7d71-02d9-4614-a8f8-33e9505037b5`  
**Safety Compliance:** Two-key B2 architecture preserved; no secrets, cookies, or tokens exposed; no games published; no `.env`, B2 permissions, or Cloudflare secrets modified; no commits or pushes made.

---

## 1. Code Changes (`apps/game-origin/src/serve.ts`)

1. **Line 113:** Normalized `secretAccessKey` via `secretAccessKey.trim()` inside `parseS3Config` before SigV4 signing.
2. **Line 233:** Added sanitized `console.error(\`S3 upstream error: \${upstream.status}\`);` when B2 returns a non-404, non-2xx HTTP status (no credentials, URLs, headers, cookies, or tokens logged).
3. Preserved all existing error responses (`503 "Game assets are temporarily unavailable"`), CSP, and security headers.

---

## 2. Local Verification (`@playworks/game-origin`) — **PASS**

| Check | Command | Result |
|---|---|---|
| Lint | `npm run lint --workspace @playworks/game-origin` | **PASS** (`0` errors) |
| Typecheck | `npm run typecheck --workspace @playworks/game-origin` | **PASS** (`tsc --noEmit`) |
| Unit Tests | `npm run test --workspace @playworks/game-origin` | **PASS** (`7/7` passed, `0` failed, `0` skipped) |
| Production Build | `npm run build --workspace @playworks/game-origin` | **PASS** (`wrangler pages functions build` succeeded) |

---

## 3. Production Deployment (`shrabon-playworks-games`) — **PASS**

- Executed `npm run deploy --workspace @playworks/game-origin`.
- Deployed `57ef4e4f-f1cf-43e9-ac7d-2b5137a98a44` (`https://57ef4e4f.shrabon-playworks-games.pages.dev`) to `Production`.
- Neither the frontend Worker (`shrabon-playworks-web`) nor Render API (`shrabon-playworks-api`) was deployed or modified.

---

## 4. Production Retest & Runtime Tail Diagnostics

| Check | Result | Observed Details |
|---|---|---|
| Render Preview Token (`GET /api/v1/admin/games/:id/preview`) | **PASS** | `gameStatus: "draft"`, `tokenIssued: true`. |
| Pages Preview `GET` (`57ef4e4f` & `shrabon-playworks-games.pages.dev`) | **FAIL (`503`)** | `HTTP 503`, body `"Game assets are temporarily unavailable"` (`39` bytes). |
| Pages Preview `HEAD` (`57ef4e4f` & `shrabon-playworks-games.pages.dev`) | **FAIL (`503`)** | `HTTP 503`, empty body (`0` bytes). |
| Security Headers & CSP | **PASS** | `Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Cross-Origin-Resource-Policy: cross-origin`, `Permissions-Policy`, `Content-Security-Policy` with `frame-ancestors https://shrabon-playworks-web.otp-bridge.workers.dev`. |
| Draft & Existing Games Preservation | **PASS** | `production-origin-smoke-test-mx24di01`, `orbit-memory`, and `meteor-dash` are all `draft`; public `GET /api/v1/games` returns `0` published games. |

### Sanitized Runtime Tail Capture (`wrangler pages deployment tail`)
Live `wrangler pages deployment tail` on `https://57ef4e4f.shrabon-playworks-games.pages.dev` during a `503` preview request recorded:
- `outcome: "ok"`, `response.status: 503`
- **`wallTime: 4` ms**, **`cpuTime: 3` ms**
- **`logs: []`** (empty — `console.error("S3 upstream error: ...")` inside `if (!upstream.ok)` was **not** reached!)
- **`exceptions: []`**

**Crucial Diagnostic Insight:**
Because `if (!upstream.ok)` was never reached and the entire edge execution finished in **`4 ms`**, the failure occurred **before receiving any HTTP response from Backblaze B2** (i.e., `signS3GetRequest(...)` or `fetchImpl(signed.url)` threw an exception at the Cloudflare edge—such as an unresolvable/invalid `GAME_STORAGE_S3_ENDPOINT` hostname, invalid `GAME_STORAGE_S3_REGION`/`GAME_STORAGE_S3_BUCKET` URL character, or Workers `fetch()` rejection—which was caught by the `try/catch` at `apps/game-origin/src/serve.ts:488-490`).

---

## 5. Remaining Blocker & Recommended Next Step

- **Blocker:** `catch` at `apps/game-origin/src/serve.ts:488-490` does not log the caught `Error.name` / sanitized error type, so `wrangler pages deployment tail` showed `logs: []` on the `4 ms` exception.
- **Recommended Next Step (Awaiting Owner Approval):**
  1. Verify `GAME_STORAGE_S3_ENDPOINT` on `shrabon-playworks-games` is strictly `https://s3.<region>.backblazeb2.com` (for example, check there is no typo in the hostname or missing `s3.` prefix).
  2. If needed, add a sanitized `console.error("Game origin storage exception:", error instanceof Error ? error.name : "Unknown")` at `apps/game-origin/src/serve.ts:488` (never logging URLs, secrets, or headers) to pinpoint whether `signS3GetRequest` or `fetchImpl` threw in those `4 ms`.
