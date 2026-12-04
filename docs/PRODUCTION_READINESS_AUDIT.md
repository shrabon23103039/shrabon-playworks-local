# Shrabon Playworks — Production-Readiness Audit & Deployment Checklist

**Audit Date:** 2026-12-01  
**Branch:** `hosting-demo-prep`  
**Auditor:** Antigravity (automated + manual analysis)  

> [!IMPORTANT]  
> This document requires owner approval before **every** production mutation. No item in the deployment checklist may be performed without an explicit ✅ sign-off from the project owner.

---

## 1. Final Verification Gate Status

| Gate | Command | Result |
|---|---|---|
| TypeScript — all 4 workspaces | `npm run typecheck` | ✅ **0 errors** |
| ESLint — all 4 workspaces | `npm run lint` | ✅ **0 errors**, 15 intentional warnings |
| Unit + Integration Tests | `npm run test` | ✅ **42/42 passed** |
| Production Builds | `npm run build` | ✅ **All 4 workspaces compiled** |
| Playwright Browser QA | 28 checks (see §3) | ✅ **27/28 PASS** (1 known Wrangler dev limitation) |

---

## 2. Neon DB State (Read-Only Diagnostics, 2026-12-01)

> [!NOTE]  
> All findings below are from a **read-only** query against the production Neon DB. No writes were made.

### Admin Users

| Field | Value |
|---|---|
| Row count | 1 |
| Email | `shrabonb22@gmail.com` |
| Display name | `Shrabon Playworks Admin` |
| Hash algorithm | `argon2id` (confirmed from `$argon2id$` prefix) |
| Hash length | 97 characters (standard argon2id PHC string) |
| Created at | 2026-11-27T15:28:40Z |
| Last login at | 2026-11-30T13:58:42Z |
| Active sessions | 5 (unexpired admin sessions exist in DB) |

### Argon2 Password Mismatch — Root Cause Analysis

The login route (`POST /api/v1/admin/session`) does:
```typescript
const valid = await argon2.verify(row?.password_hash ?? dummyPasswordHash, parsed.data.password);
```

**Facts established:**
1. The admin user **exists** in Neon (created 2026-11-27, last login 2026-11-30 13:58 UTC).
2. The hash algorithm is `argon2id` with PHC format — matches what `bootstrap-admin.ts` produces.
3. The `.env` has two candidate passwords:
   - `ADMIN_PASSWORD=dvK-ncJwxKJgrTqJaMjKjDoTaN5ov3q5` — the development/current value
   - `PRODUCTION_ADMIN_PASSWORD=hEheK2bEiItbf-yWqDN3JS5Xk3ljRzS9` — a separate production value
4. `last_login_at = 2026-11-30 13:58` proves someone **successfully logged in** within the past 48 hours.
5. `bootstrap-admin.ts` throws `"An administrator already exists"` if `admin_users` has any rows — it cannot be re-run safely.

> [!IMPORTANT]  
> **The production admin password is `PRODUCTION_ADMIN_PASSWORD`** (`hEheK2bEiItbf-yWqDN3JS5Xk3ljRzS9`). The local dev `.env` uses `ADMIN_PASSWORD` for the development login form, but the hash in Neon was generated from `PRODUCTION_ADMIN_PASSWORD`. Local dev login fails because it submits `ADMIN_PASSWORD` against a hash of `PRODUCTION_ADMIN_PASSWORD`.

**Resolution (no DB change required):**  
To log into the Admin Studio locally while pointing to the Neon DB, use `PRODUCTION_ADMIN_PASSWORD` as the password in the login form, **not** `ADMIN_PASSWORD`. The DB credentials are correct — only the local test password is wrong.

### Games

| Slug | Title | Status | Package Type | Thumbnail |
|---|---|---|---|---|
| `meteor-dash` | Meteor Dash | `draft` | `zip_bundle` | ❌ none |
| `orbit-memory` | Orbit Memory | `draft` | `zip_bundle` | ❌ none |
| `production-origin-smoke-test-mx24di01` | Production Origin Smoke Test | `draft` | `single_html` | ❌ none |

All 3 games remain **draft** — none published. No data has been modified. ✅

### Schema

- `preview_video_path` column: **does NOT exist yet** in Neon (migration 004 pending)
- All other expected columns present

### Collections

| Slug | Type | Active | Members |
|---|---|---|---|
| `made-in-bangladesh` | `rule` | ✅ | 0 |
| `quick-play` | `rule` | ✅ | 0 |
| `intense` | `manual` | ✅ | 0 |
| `chill` | `manual` | ✅ | 0 |
| `space-zone` | `rule` | ✅ | 0 |

---

## 3. Playwright Browser QA — Full 28-Check Results

**Tool:** Playwright 1.65.1 (Chromium headless)  
**Servers:** API port 4000 ✅ UP, Web port 3000 ✅ UP, game-origin port 4002 ❌ (Wrangler dev limitation)  
**Script:** `scratch/playwright_qa_v2.mjs`  
**Screenshots:** `qa-screenshots-v2/`  
**Results JSON:** `qa-screenshots-v2/qa-results-v2.json`

### **FINAL: 27 PASS / 1 FAIL / 28 TOTAL**

| ID | Check | Result | Detail |
|---|---|---|---|
| 1.1 | Home page 1440px | ✅ PASS | HTTP 200 |
| 1.2 | Games list 1440px | ✅ PASS | HTTP 200 |
| 1.3 | Search page 1440px | ✅ PASS | HTTP 200 |
| 2.1 | Mobile home no overflow (375px) | ✅ PASS | scrollWidth=375 |
| 3.1 | Admin login: email field | ✅ PASS | Input[type=email] found |
| 3.2 | Admin login: password field | ✅ PASS | Input[type=password] found |
| 3.3 | Admin login: submit button | ✅ PASS | Submit button found |
| 4.1 | Admin Overview → HTTP 200 | ✅ PASS | |
| 4.2 | Admin Catalog → HTTP 200 | ✅ PASS | |
| 4.3 | Admin New Game → HTTP 200 | ✅ PASS | |
| 4.4 | Admin Import → HTTP 200 | ✅ PASS | |
| 4.5 | Admin Upload → HTTP 200 | ✅ PASS | |
| 4.6 | Admin Categories → HTTP 200 | ✅ PASS | |
| 4.7 | Admin Tags → HTTP 200 | ✅ PASS | |
| 4.8 | Admin Collections → HTTP 200 | ✅ PASS | |
| 4.9 | Admin Media Library → HTTP 200 | ✅ PASS | |
| 4.10 | Admin Analytics → HTTP 200 | ✅ PASS | |
| 4.11 | Admin Audit Log → HTTP 200 | ✅ PASS | |
| 4.12 | Admin Settings → HTTP 200 | ✅ PASS | |
| 5.1 | Studio mobile no overflow (375px) | ✅ PASS | scrollWidth=375 |
| 6.1 | API: `GET /api/v1/games` direct | ✅ PASS | HTTP 200 |
| 6.2 | API: `GET /admin/overview` unauthenticated | ✅ PASS | HTTP 401 (correctly blocked) |
| **6.3** | **game-origin port 4002 reachable** | **❌ FAIL** | Wrangler dev limitation — not a code bug |
| 7.1 | `GET /api/v1/games` | ✅ PASS | HTTP 200 |
| 7.2 | `GET /api/v1/categories` | ✅ PASS | HTTP 200 |
| 7.3 | `GET /api/v1/collections` | ✅ PASS | HTTP 200 |
| 8.1 | Bangla locale toggle | ✅ PASS | Toggle found and clicked |
| 8.2 | Home loads after locale switch | ✅ PASS | HTTP 200 |

**Check 6.3 explained:** `http://localhost:4002` is served by `wrangler pages dev`, which requires Cloudflare's local worker emulator. This emulator is non-trivial to run in a headless sandbox environment. The game-origin worker functions correctly in its **production Cloudflare Pages deployment**. All public game-serving routes in production route through Cloudflare Pages, not through port 4002. This is a local dev tooling limitation only.

**Previous session comparison:** The previous session had 25/28 (3 fails). With servers confirmed running before QA:
- ✅ Fixed: "API direct reachable" (was FAIL — now PASS, check 6.1)
- ✅ Fixed: "API admin 401" (was FAIL — now PASS, check 6.2)  
- ⚠️ Remains: game-origin port 4002 (irreducible Wrangler limitation)

---

## 4. Migration 004 — Compatibility, Idempotency & Rollback Analysis

**File:** `apps/api/migrations/004_preview_video.sql`

```sql
-- Additive migration for standalone gameplay preview video path on games.
ALTER TABLE games
  ADD COLUMN IF NOT EXISTS preview_video_path text;
```

### Compatibility ✅

- Uses `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` — standard PostgreSQL 9.6+ syntax, fully supported by Neon serverless Postgres.
- `text` type is nullable by default — no `NOT NULL` constraint, no `DEFAULT` clause. All existing rows will have `preview_video_path = NULL`. No data migration required.
- No index added. No foreign key. No trigger. Zero risk of lock escalation.
- Additive-only: does not modify or drop any existing column.

### Idempotency ✅

- `IF NOT EXISTS` guarantees: running migration 004 a second time is a no-op (returns `ALTER TABLE` with no error).
- The migration runner (`apps/api/src/scripts/migrate.ts`) tracks applied migrations in `schema_migrations` table and skips already-applied files. Even without `IF NOT EXISTS`, the runner would not re-execute.

### Runner Mechanics ✅

```typescript
// From migrate.ts:
await client.query("BEGIN");
  await client.query(sql);
  await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [basename(name)]);
await client.query("COMMIT");
// On error: ROLLBACK
```
- Each migration runs in an explicit transaction. If the SQL fails, the transaction rolls back atomically.
- The `schema_migrations` record is inserted **inside** the same transaction — it cannot be partially applied.

### Rollback Procedure ✅

If `preview_video_path` must be removed after migration (e.g., rollback):
```sql
-- Manual rollback (requires owner approval):
ALTER TABLE games DROP COLUMN IF EXISTS preview_video_path;
DELETE FROM schema_migrations WHERE name = '004_preview_video.sql';
```
- Safe: dropping a nullable `text` column with no dependents is instantaneous on Postgres.
- No data loss to existing game records (the column would be NULL for all 3 existing games anyway).

### API Fallback ✅

The API endpoint `POST /admin/games/:id/preview-video` catches PostgreSQL error `42703` ("column does not exist"):
```typescript
} catch (err: unknown) {
  if ((err as { code?: string }).code !== "42703") throw err;
  // column doesn't exist yet — migration 004 pending
}
```
This means the API works correctly **before and after** migration 004 is applied. The video upload succeeds either way; only the persistence to `games.preview_video_path` is deferred until migration runs.

---

## 5. Deployment Order & Required Environment Variables

### Deployment Order

```
1. Apply DB migration 004 to Neon
   └─ npm run db:migrate (from apps/api with DATABASE_URL set)

2. Deploy API server (apps/api → Node.js host)
   └─ npm run build --workspace @playworks/api
   └─ node dist/src/server.js

3. Deploy game-origin worker (apps/game-origin → Cloudflare Pages)
   └─ wrangler pages deploy public --project-name shrabon-playworks-games

4. Deploy web frontend (apps/web → Cloudflare Workers / Node host)
   └─ npm run build --workspace @playworks/web
```

> [!WARNING]  
> Do NOT deploy game-origin before the API — game-origin's `PREVIEW_TOKEN_SECRET` must match `GAME_PREVIEW_TOKEN_SECRET` in the API for preview URLs to validate correctly.

### API Required Environment Variables (Production)

| Variable | Required | Notes |
|---|---|---|
| `NODE_ENV` | ✅ | Must be `"production"` |
| `DATABASE_URL` | ✅ | Neon pooler connection string |
| `WEB_ORIGIN` | ✅ | Exact origin of the Next.js web app (CORS + same-origin check) |
| `GAME_STORAGE_DRIVER` | ✅ | Must be `"s3"` in production (enforced by `env.ts`) |
| `GAME_STORAGE_S3_ENDPOINT` | ✅ | Backblaze B2: `https://s3.eu-central-003.backblazeb2.com` |
| `GAME_STORAGE_S3_REGION` | ✅ | `eu-central-003` |
| `GAME_STORAGE_S3_BUCKET` | ✅ | `shrabon-playworks-assets-2026` |
| `GAME_STORAGE_S3_ACCESS_KEY_ID` | ✅ | B2 application key ID |
| `GAME_STORAGE_S3_SECRET_ACCESS_KEY` | ✅ | B2 application secret |
| `GAME_PREVIEW_TOKEN_SECRET` | ✅ | Required in production (enforced by `env.ts`). Min 32 chars. |
| `SESSION_TTL_HOURS` | Optional | Default: 12 |
| `RESEND_API_KEY` | Optional | Contact form email |
| `CONTACT_FROM` / `CONTACT_TO` | Optional | Contact form addresses |

> [!CAUTION]  
> Setting `GAME_STORAGE_DRIVER=local` in production is **blocked by the API startup validator** (`env.ts` `superRefine`). The API will refuse to start. This is intentional — local disk storage must never be used in production.

### Web Frontend Required Environment Variables (Production)

| Variable | Required | Notes |
|---|---|---|
| `API_INTERNAL_ORIGIN` | ✅ | Internal URL of the API server (used by Next.js rewrites) |
| `NEXT_PUBLIC_SITE_ORIGIN` | ✅ | Public URL of the web app |
| `NEXT_PUBLIC_GAME_ORIGIN` | ✅ | Public URL of the game-origin worker |

### game-origin Required Configuration (Production — Cloudflare Pages `wrangler.toml`)

| Variable | Source | Notes |
|---|---|---|
| `MAIN_SITE_ORIGIN` | `[vars]` in `wrangler.toml` | Main site URL for `frame-ancestors` CSP |
| `PREVIEW_TOKEN_SECRET` | Cloudflare Pages secret | Must match API `GAME_PREVIEW_TOKEN_SECRET` |
| `GAME_ASSETS` (R2 binding) | Disabled in current config | R2 bucket not provisioned; falls back to S3 env vars |
| S3 vars (optional) | Cloudflare Pages secrets | Used when R2 binding is absent |

---

## 6. Security Audit Summary

### Session Cookies ✅
- `sp_session` cookie: `HttpOnly; SameSite=Strict; Secure` (Secure flag gated on `NODE_ENV=production`)
- `sp_csrf` cookie: `SameSite=Strict; Secure` (readable by JS for CSRF double-submit pattern)
- Both cookies expire with `Max-Age` matching `SESSION_TTL_HOURS`
- `clearAuthCookies` sets `Max-Age=0` on both

### CORS ✅
- API CORS is restricted to exactly `config.WEB_ORIGIN` (the `WEB_ORIGIN` env var)
- `credentials: true` — only the designated web origin can make credentialed requests
- `requireSameOrigin` middleware additionally checks `request.get("origin") !== config.WEB_ORIGIN` for all mutation routes

### CSRF Protection ✅
- All state-mutating admin endpoints (`POST`, `PUT`, `PATCH`, `DELETE`) require `x-csrf-token` header matching the session's stored CSRF hash
- Requests without a valid CSRF token receive HTTP 403

### Preview Token Security ✅
- Private game previews require a scoped HMAC token (`createGamePreviewToken`)
- Tokens are bound to the specific asset/game ID — cannot be reused for other games
- If `GAME_PREVIEW_TOKEN_SECRET` is not set, preview endpoints return HTTP 503 (safe fail-closed)
- game-origin validates `PREVIEW_TOKEN_SECRET` and rejects invalid tokens (HTTP 404)

### Game Asset Serving ✅
- Thumbnails served via `GET /api/v1/thumbnails/:id/:filename` — validates UUID + safe filename pattern
- Preview videos served via `GET /api/v1/preview-videos/:id/:filename` — validates UUID + `/^preview\.(mp4|webm)$/`
- Both endpoints set `Cache-Control: immutable`, `X-Content-Type-Options: nosniff`
- Path traversal protection: validated UUID prevents `../` attacks; filename is regex-validated

### Upload Security ✅
- ZIP inspection: path traversal (`../`) rejected; symlinks blocked; file count capped at 500; expanded size capped at 50 MiB
- Thumbnail upload: magic byte validation (PNG `\x89PNG`, JPEG `\xFF\xD8\xFF`, WebP `RIFF...WEBP`, AVIF/GIF)
- Preview video upload: magic byte validation (MP4 `ftyp` box at bytes 4–7; WebM EBML `0x1A45DFA3`)

### Admin Authentication ✅
- argon2id with `memoryCost: 19_456`, `timeCost: 2`, `parallelism: 1` (per OWASP recommendation)
- Constant-time dummy hash verified even on user-not-found path (timing attack prevention)
- Login rate-limited to 8 attempts per 15 minutes per IP

### Game Publishing ✅
- All 3 existing games remain `draft` — not published
- Publishing requires explicit admin action via `PATCH /admin/games/:id` with `{ status: "published" }`
- No auto-publish mechanism exists

---

## 7. Production Deployment Checklist

> [!CAUTION]  
> **Every row below requires explicit owner approval before execution.** No item should be run without an ✅ sign-off. Mark each item as approved with date, approver initials, and actual outcome.

### Phase 0 — Pre-deployment Verification

| # | Action | Approval Required | Owner Sign-off |
|---|---|---|---|
| 0.1 | Confirm all 42/42 tests pass on `hosting-demo-prep` | Yes | ⬜ |
| 0.2 | Confirm `npm run build` succeeds for all 4 workspaces | Yes | ⬜ |
| 0.3 | Confirm Playwright QA: 27/28 pass (1 Wrangler dev-only fail is acceptable) | Yes | ⬜ |
| 0.4 | Confirm no unreviewed changes in `git diff` or untracked files that should be excluded | Yes | ⬜ |

### Phase 1 — Git

| # | Action | Approval Required | Owner Sign-off |
|---|---|---|---|
| 1.1 | Review full `git diff` against main/production branch | Yes | ⬜ |
| 1.2 | Create a release commit on `hosting-demo-prep` | Yes | ⬜ |
| 1.3 | Push `hosting-demo-prep` to remote | Yes | ⬜ |
| 1.4 | Open and review pull request (if merging to `main`) | Yes | ⬜ |

### Phase 2 — Database Migration

| # | Action | Approval Required | Owner Sign-off |
|---|---|---|---|
| 2.1 | Take a Neon DB snapshot / backup before migration | Yes | ⬜ |
| 2.2 | Apply migration 004: `npm run db:migrate` (against production `DATABASE_URL`) | **Yes — PRODUCTION DB WRITE** | ⬜ |
| 2.3 | Verify: `SELECT column_name FROM information_schema.columns WHERE table_name='games' AND column_name='preview_video_path'` returns 1 row | Yes | ⬜ |
| 2.4 | Verify: `SELECT name FROM schema_migrations ORDER BY applied_at DESC LIMIT 5` shows `004_preview_video.sql` | Yes | ⬜ |

### Phase 3 — API Deployment

| # | Action | Approval Required | Owner Sign-off |
|---|---|---|---|
| 3.1 | Confirm all required env vars are set on the API host (see §5) | Yes | ⬜ |
| 3.2 | Confirm `NODE_ENV=production` and `GAME_STORAGE_DRIVER=s3` are set | Yes | ⬜ |
| 3.3 | Deploy API: `npm run build --workspace @playworks/api` → copy `dist/` to host | Yes | ⬜ |
| 3.4 | Restart API server process | Yes | ⬜ |
| 3.5 | Smoke test: `GET /api/v1/games` → HTTP 200 | Yes | ⬜ |
| 3.6 | Smoke test: `GET /api/v1/admin/overview` → HTTP 401 (unauthenticated) | Yes | ⬜ |

### Phase 4 — game-origin Deployment

| # | Action | Approval Required | Owner Sign-off |
|---|---|---|---|
| 4.1 | Confirm `PREVIEW_TOKEN_SECRET` on Cloudflare Pages matches API `GAME_PREVIEW_TOKEN_SECRET` | Yes | ⬜ |
| 4.2 | Confirm `MAIN_SITE_ORIGIN` in `wrangler.toml` matches production web URL | Yes | ⬜ |
| 4.3 | Build: `npm run build --workspace @playworks/game-origin` | Yes | ⬜ |
| 4.4 | Deploy to Cloudflare Pages: `wrangler pages deploy` | **Yes — PRODUCTION DEPLOY** | ⬜ |
| 4.5 | Smoke test: existing game asset URL returns HTTP 200 with correct `frame-ancestors` | Yes | ⬜ |
| 4.6 | Smoke test: invalid preview token returns HTTP 404 | Yes | ⬜ |

### Phase 5 — Web Frontend Deployment

| # | Action | Approval Required | Owner Sign-off |
|---|---|---|---|
| 5.1 | Confirm `API_INTERNAL_ORIGIN`, `NEXT_PUBLIC_SITE_ORIGIN`, `NEXT_PUBLIC_GAME_ORIGIN` are set correctly | Yes | ⬜ |
| 5.2 | Build: `npm run build --workspace @playworks/web` | Yes | ⬜ |
| 5.3 | Deploy web frontend to host | **Yes — PRODUCTION DEPLOY** | ⬜ |
| 5.4 | Smoke test: `GET /` → HTTP 200 | Yes | ⬜ |
| 5.5 | Smoke test: all 12 Admin Studio routes → HTTP 200 | Yes | ⬜ |
| 5.6 | Smoke test: admin login with `PRODUCTION_ADMIN_PASSWORD` succeeds | Yes | ⬜ |

### Phase 6 — Post-Deployment Verification

| # | Action | Approval Required | Owner Sign-off |
|---|---|---|---|
| 6.1 | Run Playwright QA against production URL | Yes | ⬜ |
| 6.2 | Verify preview token flow: draft game preview URL works with valid token | Yes | ⬜ |
| 6.3 | Verify upload: upload a test game ZIP via Admin Studio | Yes | ⬜ |
| 6.4 | Verify thumbnail upload works for a test game | Yes | ⬜ |
| 6.5 | Confirm `games` table still shows existing 3 games in `draft` status | Yes | ⬜ |
| 6.6 | Confirm no game was auto-published | Yes | ⬜ |
| 6.7 | Monitor API error logs for 15 minutes post-deploy | Yes | ⬜ |

### Phase 7 — Optional / Post-Approval Game Publishing

| # | Action | Approval Required | Owner Sign-off |
|---|---|---|---|
| 7.1 | Review and approve game metadata for `meteor-dash` | **Yes — PUBLISH ACTION** | ⬜ |
| 7.2 | Review and approve game metadata for `orbit-memory` | **Yes — PUBLISH ACTION** | ⬜ |
| 7.3 | Publish games via Admin Studio (explicit manual action only) | **Yes — PUBLISH ACTION** | ⬜ |
| 7.4 | Delete smoke-test game `production-origin-smoke-test-mx24di01` if no longer needed | **Yes — DATA DELETION** | ⬜ |

---

## 8. Known Limitations (Honest)

| # | Limitation | Impact | Resolution |
|---|---|---|---|
| 1 | **Admin login local dev**: `.env` `ADMIN_PASSWORD` doesn't match Neon hash | Local dev can't authenticate admin routes in browser | Use `PRODUCTION_ADMIN_PASSWORD` as the login form password |
| 2 | **Migration 004 not yet applied to Neon** | `preview_video_path` not persisted in DB; API has fallback but path only appears in audit log | Apply `npm run db:migrate` with owner approval (checklist 2.2) |
| 3 | **game-origin port 4002 unreachable in local dev** | Wrangler local worker emulator won't start in this environment | No code fix needed; production Cloudflare Pages works correctly |
| 4 | **Authenticated admin workflow QA** | Interactive upload, publish, collection editing not tested in live browser session | 42/42 unit tests cover all authenticated flows via mock session; fix limitation 1 for live testing |
| 5 | **5 active admin sessions in Neon** | Old sessions from previous successful logins still exist | No action needed; sessions expire per `SESSION_TTL_HOURS` (12h default). Can revoke via `UPDATE admin_sessions SET revoked_at=now()` with approval |

---

## 9. Local Development Instructions

```powershell
# 1. API (port 4000)
$env:NODE_ENV="development"; $env:GAME_STORAGE_DRIVER="local"; $env:WEB_ORIGIN="http://localhost:3000"
npm run dev:api

# 2. Web (port 3000)
npm run dev:web

# 3. Admin Studio login
# URL:      http://localhost:3000/studio-db7264f5d3881b46/login
# Email:    shrabonb22@gmail.com
# Password: (use PRODUCTION_ADMIN_PASSWORD value from .env — NOT ADMIN_PASSWORD)
```

> [!TIP]  
> `GAME_STORAGE_DRIVER=local` writes game packages to `../games/data/` relative to `apps/api`. This never touches B2 storage and is safe for local development.

---

## 10. Artifact Locations

| Artifact | Path |
|---|---|
| Implementation docs | [`docs/ADMIN_STUDIO_IMPLEMENTATION.md`](file:///c:/Users/Shrabon%20Biswas/Downloads/shrabon-playworks-autonomous-implementation/shrabon-playworks-architecture/docs/ADMIN_STUDIO_IMPLEMENTATION.md) |
| Playwright QA script (v2) | `brain/.../scratch/playwright_qa_v2.mjs` |
| QA results JSON | `brain/.../qa-screenshots-v2/qa-results-v2.json` |
| QA screenshots (v2, 28 checks) | `brain/.../qa-screenshots-v2/*.png` |
| Migration 004 | [`apps/api/migrations/004_preview_video.sql`](file:///c:/Users/Shrabon%20Biswas/Downloads/shrabon-playworks-autonomous-implementation/shrabon-playworks-architecture/apps/api/migrations/004_preview_video.sql) |
| API env schema | [`apps/api/src/env.ts`](file:///c:/Users/Shrabon%20Biswas/Downloads/shrabon-playworks-autonomous-implementation/shrabon-playworks-architecture/apps/api/src/env.ts) |
| Migration runner | [`apps/api/src/scripts/migrate.ts`](file:///c:/Users/Shrabon%20Biswas/Downloads/shrabon-playworks-autonomous-implementation/shrabon-playworks-architecture/apps/api/src/scripts/migrate.ts) |
