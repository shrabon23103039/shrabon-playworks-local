# P20.1 — Frontend Production Environment Fix Report

**Date:** 2026-11-30  
**Target Worker:** `shrabon-playworks-web` (`https://shrabon-playworks-web.otp-bridge.workers.dev`)  
**Deployed Version ID:** `a549094c-26f3-4c3a-aaef-ee742aba427e`  
**Confirmed Production Origins:**
- `API_INTERNAL_ORIGIN=https://shrabon-playworks-api.onrender.com`
- `NEXT_PUBLIC_SITE_ORIGIN=https://shrabon-playworks-web.otp-bridge.workers.dev`
- `NEXT_PUBLIC_GAME_ORIGIN=https://shrabon-playworks-games.pages.dev`

---

## 1. Root Cause & Fix (`apps/web/next.config.ts`)

- **Cause:** `apps/web/next.config.ts:6-9` unconditionally called `dotenv.config({ path: "../../.env" })`, which loaded local development URLs (`localhost:4000`, `localhost:4002`, `localhost:3000`) into `process.env` during `opennextjs-cloudflare build`.
- **Fix (`apps/web/next.config.ts:7`):** Guarded `.env` loading with `if (process.env.NODE_ENV !== "production" && existsSync(localEnvPath))` so local `next dev` continues using `../../.env`, while production builds use the production origins passed at build time and configured in `apps/web/wrangler.jsonc`.
- **Artifact Scan (`.open-next/`):** Scanned `1,665` generated `.js`/`.mjs`/`.json`/`.html` files:
  - `apps/web/.open-next/middleware/handler.mjs` contains `https://shrabon-playworks-games.pages.dev` and **0** `localhost:4002` references.
  - Production origins matched in `12` (`pages.dev`) and `8` (`onrender.com`) artifact files; remaining `localhost` matches in `4` Next.js/handler files are only unused `?? "http://localhost:..."` fallback expressions.

---

## 2. QA & Deployment — **PASS**

| Check | Result | Details |
|---|---|---|
| `npm run lint` | **PASS** | All 4 workspaces (`0` errors) |
| `npm run typecheck` | **PASS** | All 4 workspaces (`tsc --noEmit`) |
| `npm run test` | **PASS** | `39/39` (`@playworks/api` `17/17`, `@playworks/game-origin` `8/8`, `@playworks/web` `14/14`) |
| `npm run build` | **PASS** | All 4 workspaces |
| `opennextjs-cloudflare build` + `wrangler deploy` | **PASS** | Deployed `a549094c-26f3-4c3a-aaef-ee742aba427e` (`17 ms` startup, `ASSETS`, `API_INTERNAL_ORIGIN`, `NEXT_PUBLIC_SITE_ORIGIN`, `NEXT_PUBLIC_GAME_ORIGIN`) |

---

## 3. Post-Deployment QA Results

| Check | Result | Observed Details |
|---|---|---|
| Homepage (`/` & `/?lang=bn`) | **PASS** | `5/5` consecutive requests to `/` returned `HTTP 200` with `frame-src 'self' https://shrabon-playworks-games.pages.dev`, `0` `localhost:4002` in CSP, `0` `localhost` in HTML, Bangla text rendered (`hasBangla: true`). |
| Catalog, Categories, Collections, Search, SEO (`/games`, `/category/arcade`, `/collections/made-in-bangladesh`, `/search`, `/robots.txt`, `/sitemap.xml`) | **PASS** | All return `HTTP 200`; `robots.txt` points to `https://shrabon-playworks-web.otp-bridge.workers.dev/sitemap.xml`. |
| API Proxy (`/api/v1/categories`, `/api/v1/games`, `/api/v1/collections`) | **PASS WITH NOTE** | `/api/v1/categories` (`200`), `/api/v1/games` (`200 {"games":[],"page":1,"limit":24}` with browser UA), `/api/v1/admin/session` (`200`), `/api/v1/admin/games` (`200`), and `/api/v1/admin/games/:id/preview` (`200`) all succeeded via Workers proxy. Note: non-browser Node.js `fetch()` intermittently receives Cloudflare WAF/Bot Fight Mode `403` HTML on public GET `/api/v1/games` & `/api/v1/collections` depending on edge challenge. |
| Admin Login, Dashboard & Game-Origin Iframe | **PASS** | `POST /api/v1/admin/session` (`200`), `GET /api/v1/admin/games` (`200`, `3` drafts, `0` published), `GET /api/v1/admin/games/a8fd62d2-f152-4286-953d-d7fe231f482e/preview` (`200`), and `GET https://shrabon-playworks-games.pages.dev/preview-single/0ede7d71-02d9-4614-a8f8-33e9505037b5/<token>/index.html` (`200`, `matchesHtml: true`, `frame-ancestors https://shrabon-playworks-web.otp-bridge.workers.dev`). |
| Draft Games Hidden | **PASS** | `0` published games; all 3 games (`production-origin-smoke-test-mx24di01`, `orbit-memory`, `meteor-dash`) remain `draft`. |
| Live Chrome Browser Console / Network Tab | **NOT VERIFIED** | Chrome DevTools (`localhost:9222`) was not running during this check; all checks above were verified via HTTP/SSR/API/header inspection. |
