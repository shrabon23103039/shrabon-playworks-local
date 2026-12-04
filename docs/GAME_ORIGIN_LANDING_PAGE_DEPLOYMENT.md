# Game Origin Landing Page Deployment Report

**Date:** 2026-11-30  
**Project:** `shrabon-playworks-games`  
**Deployment URL:** `https://5be3b5e7.shrabon-playworks-games.pages.dev`  
**Production URL:** `https://shrabon-playworks-games.pages.dev`  

## Scope & Safeguards

- Deployed only `shrabon-playworks-games` (`npm run deploy --workspace @playworks/game-origin`).
- Included only the approved [`apps/game-origin/public/index.html`](../apps/game-origin/public/index.html), [`apps/game-origin/public/_headers`](../apps/game-origin/public/_headers), and documentation changes, while preserving all existing uncommitted workspace changes and existing game-serving/preview routes.
- Did not deploy the frontend Worker (`shrabon-playworks-web`) or Render API.
- Did not modify secrets, B2 permissions, Render, Neon, or `404.html`.
- Did not publish games, commit, or push.

## Pre-Deployment Checks (`@playworks/game-origin`)

- `npm run lint --workspace @playworks/game-origin` — **PASS** (exit `0`)
- `npm run typecheck --workspace @playworks/game-origin` — **PASS** (exit `0`)
- `npm run test --workspace @playworks/game-origin` — **PASS** (`8/8` passed, `0` failed, `0` skipped)
- `npm run build --workspace @playworks/game-origin` — **PASS** (`wrangler pages functions build` compiled successfully, exit `0`)

## Post-Deployment Production Verification (`https://shrabon-playworks-games.pages.dev`)

| Check | Method & Path | Status | Observed Result |
| --- | --- | --- | --- |
| Root landing page | `GET /` | `200` | `text/html; charset=utf-8` (`5646` bytes); contains **Shrabon Playworks**, **Game Hosting Service**, **Operational**, and `https://shrabon-playworks-web.otp-bridge.workers.dev`; no private game info exposed |
| Root HEAD | `HEAD /` | `200` | `0`-byte body with identical strict security headers |
| Root security headers | `GET /` & `HEAD /` | `200` | `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Permissions-Policy: camera=(), microphone=(), geolocation=(), clipboard-read=(), clipboard-write=()`, `Cache-Control: public, max-age=300`, `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'` |
| Canonical `/index.html` | `GET /index.html` | `308` | Redirects to `/` (`Location: /`) with the `/index.html` strict security headers |
| Built-in game route | `GET /games/meteor-dash/` | `200` | `1447` bytes; preserved game CSP (`frame-ancestors https://shrabon-playworks-web.otp-bridge.workers.dev`, `Cache-Control: public, max-age=3600`) |
| Missing route | `GET /nonexistent-route` | `404` | Preserved `404.html` (`193` bytes, `Cache-Control: no-store`) |
| B2 preview GET | `GET /preview-single/0ede7d71-02d9-4614-a8f8-33e9505037b5/<token>/index.html` | `200` | `408` bytes, `text/html; charset=utf-8`, `Cache-Control: private, no-store`, `single_html` CSP |
| B2 preview HEAD | `HEAD /preview-single/0ede7d71-02d9-4614-a8f8-33e9505037b5/<token>/index.html` | `200` | `0` bytes, `text/html; charset=utf-8`, `Cache-Control: private, no-store` |
| Invalid asset ID | `GET /single/invalid-id` | `404` | `Not found` (`9` bytes, `Cache-Control: private, no-store`) |
| Missing preview token | `GET /preview-single/0ede7d71-02d9-4614-a8f8-33e9505037b5` | `404` | `Not found` (`9` bytes, `Cache-Control: private, no-store`) |
| Invalid preview token | `GET /preview-single/0ede7d71-02d9-4614-a8f8-33e9505037b5/invalid.token/index.html` | `404` | `Not found` (`9` bytes, `Cache-Control: private, no-store`) |
| Expired preview token | `GET /preview-single/0ede7d71-02d9-4614-a8f8-33e9505037b5/1700000000.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/index.html` | `404` | `Not found` (`9` bytes, `Cache-Control: private, no-store`) |
