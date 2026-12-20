# P17 — Read-Only Automatic Deployment Verification

**Inspection Date:** 2026-11-29  
**Pushed Branch & Commit:** `hosting-demo-prep` → `ae1c84ccca264c30ea3f6e5967d6abd22b99bad8` (`ae1c84c`)  
**Scope:** Strictly read-only inspection using local configuration/documentation, `wrangler` read-only queries, and read-only GitHub Actions API listing. No workflows were triggered, no deployments were executed, and no Neon, Backblaze B2, Render, or Cloudflare settings were modified.

---

## 1. Executive Summary

- **Has `ae1c84c` been automatically deployed?**
  - **GitHub Actions:** **No** — only `.github/workflows/db-backup.yml` exists (`schedule` and `workflow_dispatch` only; no `push` trigger, no deployment workflow), and GitHub Actions API shows `0` runs for `hosting-demo-prep` / `ae1c84c`.
  - **Cloudflare Workers (`shrabon-playworks-web`):** **No** — deployed via manual Wrangler CLI upload (`2026-11-28T07:11:22.386Z`, prior to `ae1c84c`).
  - **Cloudflare Pages (`shrabon-playworks-games`):** **No** — `Git Provider: No` (no Git integration); latest production deployment is manual upload `6f832843-5cb6-476d-aae6-16a0bfcc92cc` at commit `bfc579d` (`15 hours ago`).
  - **Render API (`shrabon-playworks-api`):** **Unknown** from local configuration/documentation alone (`render.yaml` does not exist; dashboard settings and live deployed commit are not inspectable locally). `docs/FREE_HOSTING_DEPLOYMENT_PLAN.md` documents connecting `main`, which would mean pushing `hosting-demo-prep` did **not** trigger Render either unless Render was manually pointed to `hosting-demo-prep`.

---

## 2. Service-by-Service Verification

### A. GitHub Actions (`db-backup.yml`)
- **Verified Facts:**
  - Workflow files present: `.github/workflows/db-backup.yml` only.
  - Triggers configured: `schedule` (`15 20 * * *`) and `workflow_dispatch` (`.github/workflows/db-backup.yml:3-7`). No `on: push` deployment workflow exists.
  - Read-only GitHub API (`GET /repos/shrabon23103039/shrabon-playworks-local/actions/runs?per_page=10`) returned `3` total historical runs (`backup-test` and `copilot/fix-dump-and-validate-neon-postgresql`), with **zero runs** on `hosting-demo-prep` or `ae1c84c`.
- **Automatic deployment:** Disabled (no deployment workflow exists).
- **Required next action:** Merge `hosting-demo-prep` into the repository default branch (`main`) and configure `DATABASE_URL_UNPOOLED` in GitHub Actions secrets when ready for scheduled daily backups.

### B. Cloudflare Workers — Web Portal (`apps/web` / `shrabon-playworks-web`)
- **Verified Facts:**
  - Local config (`apps/web/wrangler.jsonc`, `apps/web/open-next.config.ts`): OpenNext Cloudflare Worker named `shrabon-playworks-web`.
  - Existing public URL: `https://shrabon-playworks-web.otp-bridge.workers.dev` (from `apps/web/wrangler.jsonc:13`).
  - `wrangler deployments list --name shrabon-playworks-web`:
    - Latest deployment: `2026-11-28T07:11:22.386Z`, Version `13e351d3-247e-4207-baa3-d4ab8dfe1e33`, Author `sness2547@gmail.com` (`Source: Unknown (deployment)`).
    - Previous deployment: `2026-11-28T06:24:22.475Z`, Version `c61fc8a8-11e6-4b85-b6db-df95450aa611`, `Source: Upload` (`Automatic deployment on upload.`).
- **Configured deployment branch:** None (direct CLI upload via OpenNext + Wrangler; not Git-connected).
- **Automatic deployment:** Disabled (manual deployment required).
- **Latest deployed commit:** **Unknown** (Workers deployments list does not store Git commit SHA), but timestamp `2026-11-28T07:11:22.386Z` predates `ae1c84c` (`2026-11-29`).
- **Current deployment status:** **Not updated to `ae1c84c`** (serving `2026-11-28` upload).
- **Required next action:** Manual build and deploy via OpenNext/Wrangler when authorized by the owner (after verifying `API_INTERNAL_ORIGIN`, `NEXT_PUBLIC_SITE_ORIGIN`, and `NEXT_PUBLIC_GAME_ORIGIN`).

### C. Cloudflare Pages — Isolated Game Origin (`apps/game-origin` / `shrabon-playworks-games`)
- **Verified Facts:**
  - Local config (`apps/game-origin/wrangler.toml`): Pages project `shrabon-playworks-games`, `pages_build_output_dir = "./public"`, `MAIN_SITE_ORIGIN = "https://shrabon-playworks-web.otp-bridge.workers.dev"`.
  - Existing public URL: `https://shrabon-playworks-games.pages.dev` (from `wrangler pages project list` and `apps/web/wrangler.jsonc:14`).
  - `wrangler pages project list`: **`Git Provider: No`** (no GitHub repository integration attached).
  - `wrangler pages deployment list --project-name shrabon-playworks-games`:
    - Latest deployment: `6f832843-5cb6-476d-aae6-16a0bfcc92cc`, Environment `Production`, Branch `hosting-demo-prep`, Source **`bfc579d`**, Status `15 hours ago` (`https://6f832843.shrabon-playworks-games.pages.dev`).
    - Earlier deployment: `34014e18-725b-4186-ab65-9ce807273833`, Source `bfc579d`, Status `Failure`.
- **Configured deployment branch:** None via Git (`Git Provider: No`); manual CLI uploads tag `hosting-demo-prep`.
- **Automatic deployment:** Disabled (manual Wrangler deployment required).
- **Latest deployed commit:** **`bfc579d`** (verified via `wrangler pages deployment list`).
- **Current deployment status:** **Not updated to `ae1c84c`** (serving commit `bfc579d`).
- **Required next action:** Configure production B2 read-only secrets + `PREVIEW_TOKEN_SECRET` on Pages and run a manual Wrangler Pages deployment when authorized by the owner.

### D. Render — Express API (`apps/api` / `shrabon-playworks-api`)
- **Verified Facts (from local configuration & documentation only):**
  - No `render.yaml` or Render IaC file exists in the repository.
  - Existing public URL: `https://shrabon-playworks-api.onrender.com` (referenced in `apps/web/wrangler.jsonc:12` as `API_INTERNAL_ORIGIN`).
  - `docs/FREE_HOSTING_DEPLOYMENT_PLAN.md` (line 100) documents connecting `shrabon23103039/shrabon-playworks-local` (`main` branch) to Render.
  - `docs/P12_FREE_TIER_CONFIGURATION_PLAN.md` (line 66) documents manual Render Web Service setup (`npm run build --workspace @playworks/api`, `npm run start --workspace @playworks/api`, Health Check Path `/api/v1/healthz`).
- **Unknowns (cannot be verified from local files alone):**
  - **Configured deployment branch (live Render dashboard):** **Unknown** (documented as `main`, not locally verifiable).
  - **Automatic deployment:** **Unknown** (Render dashboard Auto-Deploy setting is not stored in the repo).
  - **Latest deployed commit:** **Unknown** (not verifiable from local config/docs alone).
  - **Current deployment status:** **Unknown** (cannot verify without accessing Render dashboard/API).
- **Required next action:** Owner checks Render Dashboard for `shrabon-playworks-api` to verify the connected branch, Auto-Deploy setting, production env vars (`NODE_ENV=production`, `GAME_STORAGE_DRIVER=s3`, B2 RW keys, `DATABASE_URL`, `DB_SSL=true`, `GAME_PREVIEW_TOKEN_SECRET`, `WEB_ORIGIN`), and triggers a manual deploy after Neon `003` migration/seed if `ae1c84c` is not live.

---

## 3. Summary Table

| Service | Configured Branch | Auto-Deploy | Latest Deployed Commit | Status for `ae1c84c` | Public URL | Required Next Action |
|---|---|---|---|---|---|---|
| **GitHub Actions** (`db-backup.yml`) | `schedule` / `workflow_dispatch` | Disabled for push/deploy | N/A | Not triggered (`0` runs) | N/A | Merge to `main` & set `DATABASE_URL_UNPOOLED` secret |
| **Cloudflare Workers** (`shrabon-playworks-web`) | None (CLI upload) | Disabled (Manual) | Unknown (uploaded `2026-11-28T07:11:22Z`) | **Not deployed** | `https://shrabon-playworks-web.otp-bridge.workers.dev` | Manual OpenNext/Wrangler deploy when authorized |
| **Cloudflare Pages** (`shrabon-playworks-games`) | None (`Git Provider: No`) | Disabled (Manual) | `bfc579d` | **Not deployed** | `https://shrabon-playworks-games.pages.dev` | Set Pages secrets & manual Wrangler deploy when authorized |
| **Render API** (`shrabon-playworks-api`) | Documented `main` (live: Unknown) | Unknown | Unknown | **Unknown** (verify in Render) | `https://shrabon-playworks-api.onrender.com` | Verify Render branch/env/deploy status in Dashboard |
