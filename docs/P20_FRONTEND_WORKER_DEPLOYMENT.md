# P20 — Frontend Worker Production Deployment Report

**Date:** 2026-11-30  
**Target Worker:** `shrabon-playworks-web` (`https://shrabon-playworks-web.otp-bridge.workers.dev`)  
**Deployed Version ID:** `1341a481-a158-4ee5-a7f9-0e5e6263d6bb`  
**Build Tool:** `@opennextjs/cloudflare` `1.20.19` + `wrangler` `4.160.0`  
**Overall QA Status:** **DEPLOYED WITH CRITICAL RUNTIME ISSUE (BUILD-TIME `.env` OVERRIDE)**

---

## 1. Pre-Deployment Verification — **PASS**

- **Working Tree:** Preserved all uncommitted `docs/` reports and P19.15 `apps/game-origin` changes.
- **Configured `apps/web/wrangler.jsonc` Vars:**
  - `API_INTERNAL_ORIGIN`: `https://shrabon-playworks-api.onrender.com`
  - `NEXT_PUBLIC_SITE_ORIGIN`: `https://shrabon-playworks-web.otp-bridge.workers.dev`
  - `NEXT_PUBLIC_GAME_ORIGIN`: `https://shrabon-playworks-games.pages.dev`
- **Workspace QA:**
  - `npm run lint`: **PASS** (`@playworks/api`, `@playworks/games`, `@playworks/game-origin`, `@playworks/web`)
  - `npm run typecheck`: **PASS** (all 4 workspaces)
  - `npm run test`: **PASS** (`39/39`: `17` API, `8` game-origin, `14` web)
  - `npm run build`: **PASS** (all 4 workspaces)

---

## 2. Deployment Result — **PASS**

- Deployed `shrabon-playworks-web` (`1341a481-a158-4ee5-a7f9-0e5e6263d6bb`) to `https://shrabon-playworks-web.otp-bridge.workers.dev` (`53` new/modified assets uploaded, `18 ms` startup time).
- Verified live Worker bindings include `ASSETS`, `API_INTERNAL_ORIGIN`, `NEXT_PUBLIC_SITE_ORIGIN`, and `NEXT_PUBLIC_GAME_ORIGIN`.
- Did not deploy Render API or `shrabon-playworks-games`, did not publish any games, and did not modify OTP Bridge, Neon, B2, or secrets.

---

## 3. Post-Deployment QA Results

| Check | Result | Observed Details |
|---|---|---|
| Homepage (`/` & `/?lang=bn`) | **PASS** | `HTTP 200` (`18,844` / `18,860` bytes), Bangla text present (`hasBangla: true`), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`. |
| Public Routes (`/games`, `/category/arcade`, `/collections/made-in-bangladesh`, `/search`, `/studio-db7264f5d3881b46/login`, `/robots.txt`, `/sitemap.xml`) | **PASS** | All return `HTTP 200`. |
| **CSP `frame-src` (`proxy.ts`)** | **FAIL (CRITICAL)** | Live response header contains `frame-src 'self' http://localhost:4002` instead of `https://shrabon-playworks-games.pages.dev`! |
| **Game Catalog & Admin API via Worker (`/api/v1/*`)** | **FAIL (CRITICAL)** | `GET /api/v1/games`, `/api/v1/categories`, `/api/v1/collections` via `shrabon-playworks-web.otp-bridge.workers.dev` returned `HTTP 403` HTML. |

---

## 4. Root Cause of the Critical Issues

During `opennextjs-cloudflare build`, **`apps/web/next.config.ts:6-11`** automatically loads the root **`.env`** file:

```ts
const localEnvPath = resolve(process.cwd(), "../../.env");
if (existsSync(localEnvPath)) {
  dotenv.config({ path: localEnvPath });
}
const apiOrigin = process.env.API_INTERNAL_ORIGIN ?? "http://localhost:4000";
```

Because the root `.env` contains local development URLs (`API_INTERNAL_ORIGIN=http://localhost:4000`, `NEXT_PUBLIC_GAME_ORIGIN=http://localhost:4002`, `NEXT_PUBLIC_SITE_ORIGIN=http://localhost:3000`):
1. **`next build` / Turbopack inlined `http://localhost:4002`** into `proxy.ts`'s `frame-src` CSP (and client `NEXT_PUBLIC_GAME_ORIGIN` references), ignoring `apps/web/wrangler.jsonc`'s `NEXT_PUBLIC_GAME_ORIGIN`.
2. **`next.config.ts` baked `http://localhost:4000`** into the Next.js `/api/:path*` rewrite routes at build time, ignoring `apps/web/wrangler.jsonc`'s `API_INTERNAL_ORIGIN` (`https://shrabon-playworks-api.onrender.com`).

---

## 5. Recommended Next Step (Awaiting Owner Approval)

1. Either:
   - Pass the production `wrangler.jsonc` origin env vars (`API_INTERNAL_ORIGIN=https://shrabon-playworks-api.onrender.com`, `NEXT_PUBLIC_SITE_ORIGIN=https://shrabon-playworks-web.otp-bridge.workers.dev`, `NEXT_PUBLIC_GAME_ORIGIN=https://shrabon-playworks-games.pages.dev`) explicitly in the shell **before** `opennextjs-cloudflare build` (`dotenv.config()` does not overwrite already-set `process.env` vars!), **OR**
   - Guard `apps/web/next.config.ts` so `../../.env` is only loaded in `development` (not during `production` builds).
2. Rebuild and redeploy `shrabon-playworks-web`, then re-run full post-deployment QA (including Admin login, iframe preview from `https://shrabon-playworks-games.pages.dev`, and browser console/network check).
