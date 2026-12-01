# P19.12 — Runtime B2 Credential Configuration Verification

**Date:** 2026-11-30  
**Scope:** Strictly read-only inspection (`serve.ts` + Cloudflare Pages metadata + P19.11 evidence). No code, secrets, credentials, permissions, or deployments were modified.

---

## 1. Observability Limitation (Cloudflare Pages Encrypted Secrets)

- `wrangler pages secret list --project-name shrabon-playworks-games` shows all 6 secrets as `Value Encrypted` (write-only).
- Cloudflare Pages does not expose secret values via CLI or API, and P19.12 prohibits modifying code or deploying.
- Therefore, the following runtime checks on the live `playworks-pages-readonly` secrets inside Cloudflare Pages are **NOT VERIFIED** without an authorized runtime boolean/format diagnostic deployment:
  - Whether `accessKeyId` matches the exact `playworks-pages-readonly` `keyID`: **NOT VERIFIED**
  - Whether `accessKeyId` contains only permitted alphanumeric characters (`/^[A-Za-z0-9]+$/`): **NOT VERIFIED**
  - Exact runtime `accessKeyId` length: **NOT VERIFIED**
  - Whether `secretAccessKey` is non-empty at runtime: **VERIFIED (`true`)** — `parseS3Config` (`apps/game-origin/src/serve.ts:81, 92`) returns `null` (`"Game origin is not configured"`) if `secretAccessKey.trim()` is empty; runtime reached B2 (`542 ms`), proving both `accessKeyId.trim()` and `secretAccessKey.trim()` are non-empty.
  - Whether `accessKeyId` and `secretAccessKey` appear swapped: **NOT VERIFIED**

---

## 2. `parseS3Config` & `Authorization` Construction (`apps/game-origin/src/serve.ts`)

1. **`parseS3Config` (`lines 73-118`):**
   - Validates `region` and `bucket` against `/[\s/?#]/`.
   - Checks `!accessKeyId.trim()` and `!secretAccessKey.trim()` (`lines 91-92`), and trims both (`lines 112-113`), but performs **no character-set or length validation** on `accessKeyId`.
2. **Credential Scope & `Authorization` Construction (`lines 193, 208`):**
   - `scope = ${dateStamp}/${config.region}/s3/aws4_request` (`<YYYYMMDD>/eu-central-003/s3/aws4_request`).
   - `Authorization = AWS4-HMAC-SHA256 Credential=${config.accessKeyId}/${scope}, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=${signature}`.
3. **Node.js vs Cloudflare Workers Canonical Input Comparison:**
   - Identical inputs in `serve.ts`: `method` (`GET`/`HEAD`), `canonicalUri` (`/shrabon-playworks-assets-2026/staging/0ede7d71-02d9-4614-a8f8-33e9505037b5/index.html`), `canonicalHeaders` (`host`, `x-amz-content-sha256`, `x-amz-date`), `signedHeaders` (`host;x-amz-content-sha256;x-amz-date`), and `EMPTY_PAYLOAD_SHA256`.
   - Node.js with `.env` credentials returns `HTTP 200`.
   - In Node.js against `s3.eu-central-003.backblazeb2.com`, wrong/malformed `keyID` strings return `403 InvalidAccessKeyId`, whereas a `/` inside `accessKeyId` returns `400 InvalidRequest` (matching the `status=400 code=InvalidRequest` captured on `406196fb`).
   - **Additional unexplained runtime discrepancy:** With `redirect: "error"` (`7aa925f6`), `workerd`'s `fetch()` threw `TypeError` (`redirect_rejection`) in `3 ms` before hitting B2, whereas with `redirect: "manual"` (`406196fb`), `workerd` completed the `542 ms` B2 round-trip and received `400 InvalidRequest`.

---

## 3. Conclusion

- Under read-only constraints, we cannot inspect the encrypted `GAME_STORAGE_S3_ACCESS_KEY_ID` / `GAME_STORAGE_S3_SECRET_ACCESS_KEY` values inside Cloudflare Pages.
- If you want to verify the live Pages runtime values without exposing them, we can run a single authorized runtime check logging **only** `keyIdLen`, `keyIdIsAlnum`, `keyIdStartsWith003`, `keyIdStartsWithK`, `secretLen`, and `secretStartsWithK` (never printing any characters or secrets).
