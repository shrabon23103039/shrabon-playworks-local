# P18.1 — Existing Production Configuration Audit

**Audit Date:** 2026-11-29  
**Scope:** Strictly read-only inspection of existing production deployments (`shrabon-playworks-web`, `shrabon-playworks-games`, `shrabon-playworks-api`), comparison of deployed commit `bfc579d` vs `ae1c84c`, and identification of reusable vs genuinely missing configuration. No secrets were revealed, created, rotated, or modified.

---

## 1. Live Deployment Inspection

### A. Cloudflare Worker — `shrabon-playworks-web`
- **Inspected Version:** `13e351d3-247e-4207-baa3-d4ab8dfe1e33` (`2026-11-28T07:11:20.316Z`) via `wrangler versions view`
- **Live Check:** `GET https://shrabon-playworks-web.otp-bridge.workers.dev/` → `HTTP 200`
- **Existing Bindings & Vars:**
  - `env.ASSETS` (`Assets`)
  - `env.API_INTERNAL_ORIGIN` (`https://shrabon-playworks-api.onrender.com`)
  - `env.NEXT_PUBLIC_GAME_ORIGIN` (`https://shrabon-playworks-games.pages.dev`)
  - `env.NEXT_PUBLIC_SITE_ORIGIN` (`https://shrabon-playworks-web.otp-bridge.workers.dev`)
  - **Secrets (`wrangler secret list`):** `[]` (none required)
- **Compatibility with `ae1c84c`:** **100% compatible.** `apps/web/wrangler.jsonc` at `ae1c84c` defines these exact same bindings and vars.

### B. Cloudflare Pages — `shrabon-playworks-games`
- **Inspected Deployment:** `6f832843-5cb6-476d-aae6-16a0bfcc92cc` (commit `bfc579d`, `Git Provider: No`)
- **Secrets (`wrangler pages secret list`):** **Empty (`0` secrets)**
- **Live Endpoint Checks:**
  - `GET /games/meteor-dash/index.html` → `HTTP 308` (static built-in game served)
  - `GET /packages/00000000-0000-0000-0000-000000000000/index.html` → **`HTTP 503`** (fails closed because neither R2 `GAME_ASSETS` nor B2 `GAME_STORAGE_S3_*` is configured)
  - `GET /single/00000000-0000-0000-0000-000000000000/index.html` → **`HTTP 404`** (`/single/*` and `/preview-single/*` routes were added after `bfc579d`, in `b4a6c2f`/`ae1c84c`)
- **Why Secrets Were Empty:** The prior Pages deployment (`bfc579d`) was a **built-in-games-only demo** with R2 disabled in `apps/game-origin/wrangler.toml` and no Backblaze B2 secrets ever added to Pages.

### C. Render API — `shrabon-playworks-api`
- **Live Endpoint Checks (`https://shrabon-playworks-api.onrender.com`):**
  - `GET /api/v1/healthz` → `200 {"status":"ok"}`
  - `GET /api/v1/categories` → `200` (returns all 8 P1/P3 categories)
  - `GET /api/v1/collections` → `200` (returns all 5 P1/P3 collections)
  - `GET /api/v1/games` → `200 {"games":[],"page":1,"limit":24}`
- **Inferred Configuration State (from `apps/api/src/env.ts` startup validation):**
  - `apps/api/src/env.ts:33-53` refuses to boot in `NODE_ENV=production` unless `GAME_STORAGE_DRIVER=s3`, `GAME_PREVIEW_TOKEN_SECRET` (≥ 32 chars), `DATABASE_URL`, `GAME_STORAGE_S3_ENDPOINT`, `GAME_STORAGE_S3_BUCKET`, `GAME_STORAGE_S3_ACCESS_KEY_ID`, and `GAME_STORAGE_S3_SECRET_ACCESS_KEY` are all set.
  - Because `shrabon-playworks-api` is running and serving P3 routes (`ae1c84c`), Render **already has** its production DB, S3/B2, and `GAME_PREVIEW_TOKEN_SECRET` configured.
  - **Not locally verifiable (no `RENDER_API_KEY`):** Exact `WEB_ORIGIN` value and whether Render's `GAME_PREVIEW_TOKEN_SECRET` matches `.env` or was generated independently in Render Dashboard.

---

## 2. Code & Storage Comparison (`bfc579d` vs `ae1c84c`)

- **`apps/api/src/env.ts` & `apps/api/src/game-storage.ts`:** **0 lines changed** between `bfc579d` and `ae1c84c`. No new API environment variables were introduced, and B2 object prefixes (`staging/<assetId>/<path>` and `packages/<assetId>/<path>`) are unchanged.
- **`apps/web/wrangler.jsonc`:** Replaced placeholder `.invalid` origins with the live `.workers.dev`, `.onrender.com`, and `.pages.dev` URLs already present on the deployed Worker.
- **`apps/game-origin/src/serve.ts`:** Already expected `GAME_STORAGE_S3_*`, `MAIN_SITE_ORIGIN`, and `PREVIEW_TOKEN_SECRET` in `bfc579d`. Commit `ae1c84c` added `/single/*` and `/preview-single/*` routes using those **exact same** environment variables (plus `MAIN_SITE_ORIGIN = "https://shrabon-playworks-web.otp-bridge.workers.dev"` in `apps/game-origin/wrangler.toml`).
- **B2 Key Permissions:** The `.env` B2 key has read access (`HeadBucket` + `ListObjectsV2` verified in P18), and technically any key with `readFiles` can serve Pages `GET`/`HEAD` requests. However, per P11/P12 least-privilege isolation, Cloudflare Pages should use a **separate Read-Only (`readFiles` only) B2 key** rather than reusing the API's Read/Write/Delete key.

---

## 3. Conclusions

### Existing Configuration That Can Be Reused
1. **Cloudflare Worker (`shrabon-playworks-web`):** All bindings and vars (`ASSETS`, `API_INTERNAL_ORIGIN`, `NEXT_PUBLIC_SITE_ORIGIN`, `NEXT_PUBLIC_GAME_ORIGIN`) are already configured identically to `apps/web/wrangler.jsonc`.
2. **Render API (`shrabon-playworks-api`):** Existing Neon `DATABASE_URL`, `GAME_STORAGE_DRIVER=s3`, B2 `shrabon-playworks-assets-2026` RW credentials, and `GAME_PREVIEW_TOKEN_SECRET` are already active and working.
3. **Backblaze B2 Bucket (`shrabon-playworks-assets-2026`):** Bucket, endpoint, region, and `staging/` + `packages/` key layout require zero changes.
4. **Cloudflare Pages (`shrabon-playworks-games`) Public Var:** `MAIN_SITE_ORIGIN` in `apps/game-origin/wrangler.toml` already matches the live Worker URL.

### Genuinely Missing Configuration
- **Cloudflare Pages (`shrabon-playworks-games`) Secrets (`0` currently configured):**
  - `GAME_STORAGE_S3_ENDPOINT`
  - `GAME_STORAGE_S3_REGION`
  - `GAME_STORAGE_S3_BUCKET`
  - `GAME_STORAGE_S3_ACCESS_KEY_ID` (Read-Only B2 key)
  - `GAME_STORAGE_S3_SECRET_ACCESS_KEY` (Read-Only B2 secret)
  - `PREVIEW_TOKEN_SECRET` (must match Render's `GAME_PREVIEW_TOKEN_SECRET`)

### Compatibility Problems
- **Built-in-games-only Pages state:** Until the 6 secrets above are added to `shrabon-playworks-games`, `/packages/*`, `/preview/*`, `/single/*`, and `/preview-single/*` will fail closed (`HTTP 503`), and if `PREVIEW_TOKEN_SECRET` does not match Render's `GAME_PREVIEW_TOKEN_SECRET`, private draft previews will return `404`.
- **Render Dashboard opacity:** Without `RENDER_API_KEY`, we cannot programmatically verify that Render's `GAME_PREVIEW_TOKEN_SECRET` equals the value you set on Pages—the owner must ensure they match.

### Minimum Changes Needed for the New Deployment
1. **Render API:** No new deploy or env var additions required (already live on `ae1c84c` + Neon `003`); just confirm `GAME_PREVIEW_TOKEN_SECRET` and `WEB_ORIGIN=https://shrabon-playworks-web.otp-bridge.workers.dev` in Render Dashboard.
2. **Cloudflare Pages (`shrabon-playworks-games`):** Add the 6 B2/preview secrets above (using a Read-Only B2 key for `shrabon-playworks-assets-2026` and the same `PREVIEW_TOKEN_SECRET` as Render), then deploy `apps/game-origin` at `ae1c84c`.
3. **Cloudflare Worker (`shrabon-playworks-web`):** Reuse existing config/vars and deploy `apps/web` at `ae1c84c` via OpenNext/Wrangler.
