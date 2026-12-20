# Game Origin UI and Routing Audit

**Audit Date:** 2026-11-30  
**Production URL:** `https://shrabon-playworks-games.pages.dev/` (`5cccc4a2-1586-432a-8eef-3fa63355e7bc`)  
**Scope:** Strictly read-only audit of `apps/game-origin` routes, static assets, B2 retrieval, CSP/security headers, and error handling. No code, secrets, B2 permissions, or deployments were modified.

---

## 1. Existing Routes & Live Verification

| Route / Pattern | Handler / Source | Intended Purpose | Live Status & Observed Behavior |
|---|---|---|---|
| `GET /` & `HEAD /` | Static `apps/game-origin/public/` (no `index.html`, falls back to `404.html`) | No root index currently exists | **`HTTP 404`** (`text/html; charset=utf-8`, `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, no CSP header on `404.html`). |
| `/games/<slug>/` | Static `apps/game-origin/public/games/*` + `_headers` | Built-in HTML5 games (`meteor-dash`, `orbit-memory`) | **`HTTP 200`** (`GET`/`HEAD`; `308` from `/games/<slug>/index.html`), `Cache-Control: public, max-age=3600`, strict `'self'` CSP with `frame-ancestors https://shrabon-playworks-web.otp-bridge.workers.dev`. |
| `/packages/<uuid>/<path>` | `apps/game-origin/functions/packages/[[path]].ts` → `serveGameAsset(..., "published")` | Published ZIP-bundle game assets from B2 `packages/<uuid>/` | Missing/non-existent objects return **`HTTP 404`** (`"Not found"`, `private, no-store`, strict `'self'` CSP). |
| `/preview/<uuid>/<token>/<path>` | `apps/game-origin/functions/preview/[[path]].ts` → `serveGameAsset(..., "preview")` | Admin-only staged ZIP-bundle previews from B2 `staging/<uuid>/` | Invalid/expired/tampered tokens return **`HTTP 404`** (`private, no-store`). |
| `/single/<uuid>/index.html` | `apps/game-origin/functions/single/[[path]].ts` → `serveGameAsset(..., "single_published")` | Published single-HTML games from B2 `packages/<uuid>/index.html` | Invalid UUID, non-`index.html` path (`/other.js`), and missing objects all return **`HTTP 404`** (`private, no-store`). |
| `/preview-single/<uuid>/<token>/index.html` | `apps/game-origin/functions/preview-single/[[path]].ts` → `serveGameAsset(..., "single_preview")` | Admin-only staged single-HTML previews from B2 `staging/<uuid>/index.html` | Valid Render token + existing B2 object (`0ede7d71-02d9-4614-a8f8-33e9505037b5`) returns **`HTTP 200`** (`GET` `408` bytes, `HEAD` `0` bytes, `single_html` CSP); invalid/expired/tampered tokens return **`HTTP 404`**. |
| `/api/v1/admin/games` (or unknown paths) | Falls back to `public/404.html` | Not an API or DB host | **`HTTP 404`** — zero admin APIs, database connections, or credentials exist on `game-origin`. |

---

## 2. Security & Isolation Verification — **PASS**

- **CSP (`apps/game-origin/src/serve.ts:290-325` & `public/_headers`):**
  - Built-in & ZIP bundles (`/games/*`, `/packages/*`, `/preview/*`): `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; media-src 'self'; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors https://shrabon-playworks-web.otp-bridge.workers.dev`.
  - Single-HTML (`/single/*`, `/preview-single/*`): `default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors https://shrabon-playworks-web.otp-bridge.workers.dev`.
- **Other Headers:** `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Cross-Origin-Resource-Policy: cross-origin`, `Permissions-Policy: camera=(), microphone=(), geolocation=(), clipboard-read=(), clipboard-write=()`.
- **Error Safety:** Invalid UUIDs, traversal attempts, `playworks.json`, missing files, expired tokens, tampered tokens, and cross-asset tokens all return generic `404 "Not found"` (`private, no-store`) with zero secret or B2 path leakage.

---

## 3. Root `/` Finding & Proposed Branded Landing Page

- **Is Root `404` Intentional?** Yes — `apps/game-origin/public/` intentionally omitted `index.html` (shipping only `404.html`) because `shrabon-playworks-games.pages.dev` is a dedicated, isolated iframe origin rather than a second portal.
- **Proposed Improvement (Awaiting Owner Approval):**
  1. Add a lightweight, self-contained static `apps/game-origin/public/index.html` using the **Neon Night** palette (`#070a12` dark background, purple `#8b5cf6` / `#a78bfa` accents, responsive centered card):
     - Shrabon Playworks branding/emblem + **"Game Hosting Service"** title
     - Operational status badge (`Operational — Isolated HTML5 Runtime`)
     - Brief explanation that this domain serves sandboxed HTML5 game content for Shrabon Playworks (with a safe link to the main portal `https://shrabon-playworks-web.otp-bridge.workers.dev`, no catalog/drafts/game URLs).
  2. Add strict security headers for `/` and `/index.html` in `apps/game-origin/public/_headers` (`Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Cache-Control: public, max-age=300`).
  3. Keep `404.html` for unknown paths and leave `/games/*`, `/packages/*`, `/preview/*`, `/single/*`, and `/preview-single/*` completely unchanged.
