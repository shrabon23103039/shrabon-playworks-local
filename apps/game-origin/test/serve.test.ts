import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { test } from "node:test";
import { serveGameAsset, signS3GetRequest, type GameOriginEnvironment, type R2BucketLike } from "../src/serve.ts";

const ASSET_ID = "123e4567-e89b-42d3-a456-426614174000";
const SECRET = "a-test-preview-secret-that-is-at-least-thirty-two-characters";
const SITE_ORIGIN = "https://shrabon-playworks.pages.dev";

function previewToken(assetId = ASSET_ID, seconds = 300): string {
  const expiresAt = Math.floor(Date.now() / 1000) + seconds;
  const signature = createHmac("sha256", SECRET)
    .update(`${assetId}.${expiresAt}`)
    .digest("base64url");
  return `${expiresAt}.${signature}`;
}

function bucket(objects: Map<string, Uint8Array>, failure?: Error): R2BucketLike {
  return {
    async get(key) {
      if (failure) throw failure;
      const body = objects.get(key);
      return body
        ? { body: new ReadableStream({ start(controller) { controller.enqueue(body); controller.close(); } }) }
        : null;
    },
  };
}

function environment(objects: Map<string, Uint8Array>, failure?: Error): GameOriginEnvironment {
  return { GAME_ASSETS: bucket(objects, failure), MAIN_SITE_ORIGIN: SITE_ORIGIN, PREVIEW_TOKEN_SECRET: SECRET };
}

test("published packages serve correct MIME, cache, isolation headers, and no manifest", async () => {
  const objects = new Map([
    [`packages/${ASSET_ID}/index.html`, new TextEncoder().encode("<!doctype html><title>Published</title>")],
    [`staging/${ASSET_ID}/index.html`, new TextEncoder().encode("<!doctype html><title>Draft</title>")],
  ]);
  const env = environment(objects);

  const response = await serveGameAsset(
    new Request(`https://games.pages.dev/packages/${ASSET_ID}/index.html`),
    env,
    "published",
  );
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html/);
  assert.equal(response.headers.get("cache-control"), "public, max-age=31536000, immutable");
  assert.equal(response.headers.get("content-security-policy")?.includes(`frame-ancestors ${SITE_ORIGIN}`), true);
  assert.equal(response.headers.get("cross-origin-resource-policy"), "cross-origin");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(response.headers.get("access-control-allow-origin"), null);
  assert.match(await response.text(), /Published/);

  const draft = await serveGameAsset(
    new Request(`https://games.pages.dev/packages/${ASSET_ID}/index.html`),
    environment(new Map([[`staging/${ASSET_ID}/index.html`, objects.get(`staging/${ASSET_ID}/index.html`)!]])),
    "published",
  );
  assert.equal(draft.status, 404);
  const manifest = await serveGameAsset(
    new Request(`https://games.pages.dev/packages/${ASSET_ID}/playworks.json`),
    env,
    "published",
  );
  assert.equal(manifest.status, 404);
});

test("staged assets require a valid scoped preview token and are never cacheable", async () => {
  const objects = new Map([[`staging/${ASSET_ID}/index.html`, new TextEncoder().encode("<title>Draft</title>")]]);
  const env = environment(objects);
  const invalid = await serveGameAsset(
    new Request(`https://games.pages.dev/preview/${ASSET_ID}/invalid/index.html`),
    env,
    "preview",
  );
  assert.equal(invalid.status, 404);

  const token = previewToken();
  const preview = await serveGameAsset(
    new Request(`https://games.pages.dev/preview/${ASSET_ID}/${token}/index.html`),
    env,
    "preview",
  );
  assert.equal(preview.status, 200);
  assert.equal(preview.headers.get("cache-control"), "private, no-store");
  assert.match(await preview.text(), /Draft/);

  const expired = await serveGameAsset(
    new Request(`https://games.pages.dev/preview/${ASSET_ID}/${previewToken(ASSET_ID, -1)}/index.html`),
    env,
    "preview",
  );
  assert.equal(expired.status, 404);
});

test("unsafe paths, wrong methods, and storage failures are handled explicitly", async () => {
  const env = environment(new Map());
  for (const path of [
    `packages/${ASSET_ID}/%2e%2e/index.html`,
    `packages/${ASSET_ID}/%2fetc/passwd`,
    `packages/${ASSET_ID}/missing.exe`,
    `packages/${ASSET_ID}/.hidden.js`,
  ]) {
    assert.equal(
      (await serveGameAsset(new Request(`https://games.pages.dev/${path}`), env, "published")).status,
      404,
    );
  }

  assert.equal(
    (await serveGameAsset(
      new Request(`https://games.pages.dev/packages/${ASSET_ID}/index.html`, { method: "POST" }),
      env,
      "published",
    )).status,
    405,
  );

  const failed = await serveGameAsset(
    new Request(`https://games.pages.dev/packages/${ASSET_ID}/index.html`),
    environment(new Map(), new Error("storage offline")),
    "published",
  );
  assert.equal(failed.status, 503);
  assert.equal(failed.headers.get("cache-control"), "private, no-store");
});

const S3_ENV: GameOriginEnvironment = {
  GAME_STORAGE_S3_ENDPOINT: "https://s3.us-west-004.backblazeb2.com",
  GAME_STORAGE_S3_REGION: "us-west-004",
  GAME_STORAGE_S3_BUCKET: "playworks-test-bucket",
  GAME_STORAGE_S3_ACCESS_KEY_ID: "test-key-id-0001",
  GAME_STORAGE_S3_SECRET_ACCESS_KEY: "test-secret-access-key-never-leak",
  MAIN_SITE_ORIGIN: SITE_ORIGIN,
  PREVIEW_TOKEN_SECRET: SECRET,
};

function referenceSigV4Signature(
  secret: string,
  dateStamp: string,
  region: string,
  amzDate: string,
  host: string,
  canonicalUri: string,
): string {
  const emptyHash = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
  const canonicalHeaders = `host:${host}\nx-amz-content-sha256:${emptyHash}\nx-amz-date:${amzDate}\n`;
  const canonicalRequest = `GET\n${canonicalUri}\n\n${canonicalHeaders}\nhost;x-amz-content-sha256;x-amz-date\n${emptyHash}`;
  const scope = `${dateStamp}/${region}/s3/aws4_request`;
  const reqHash = createHash("sha256").update(canonicalRequest).digest("hex");
  const stringToSign = `AWS4-HMAC-SHA256\n${amzDate}\n${scope}\n${reqHash}`;
  const kDate = createHmac("sha256", `AWS4${secret}`).update(dateStamp).digest();
  const kRegion = createHmac("sha256", kDate).update(region).digest();
  const kService = createHmac("sha256", kRegion).update("s3").digest();
  const kSigning = createHmac("sha256", kService).update("aws4_request").digest();
  return createHmac("sha256", kSigning).update(stringToSign).digest("hex");
}

test("SigV4 signer produces exact AWS4-HMAC-SHA256 signatures and rejects tampering", async () => {
  const fixedNow = new Date("2026-11-28T08:30:00.000Z");
  const signed = await signS3GetRequest(
    {
      endpoint: new URL(S3_ENV.GAME_STORAGE_S3_ENDPOINT!),
      region: S3_ENV.GAME_STORAGE_S3_REGION!,
      bucket: S3_ENV.GAME_STORAGE_S3_BUCKET!,
      accessKeyId: S3_ENV.GAME_STORAGE_S3_ACCESS_KEY_ID!,
      secretAccessKey: S3_ENV.GAME_STORAGE_S3_SECRET_ACCESS_KEY!,
    },
    `packages/${ASSET_ID}/assets/main (1).js`,
    "GET",
    fixedNow,
  );
  assert.equal(
    signed.url,
    `https://s3.us-west-004.backblazeb2.com/playworks-test-bucket/packages/${ASSET_ID}/assets/main%20%281%29.js`,
  );
  const auth = signed.headers.get("authorization") ?? "";
  const expectedSig = referenceSigV4Signature(
    S3_ENV.GAME_STORAGE_S3_SECRET_ACCESS_KEY!,
    "20261128",
    "us-west-004",
    "20261128T083000Z",
    "s3.us-west-004.backblazeb2.com",
    `/playworks-test-bucket/packages/${ASSET_ID}/assets/main%20%281%29.js`,
  );
  assert.equal(
    auth,
    `AWS4-HMAC-SHA256 Credential=test-key-id-0001/20261128/us-west-004/s3/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=${expectedSig}`,
  );

  const wrongSecret = await signS3GetRequest(
    {
      endpoint: new URL(S3_ENV.GAME_STORAGE_S3_ENDPOINT!),
      region: S3_ENV.GAME_STORAGE_S3_REGION!,
      bucket: S3_ENV.GAME_STORAGE_S3_BUCKET!,
      accessKeyId: S3_ENV.GAME_STORAGE_S3_ACCESS_KEY_ID!,
      secretAccessKey: "wrong-secret",
    },
    `packages/${ASSET_ID}/assets/main (1).js`,
    "GET",
    fixedNow,
  );
  assert.notEqual(wrongSecret.headers.get("authorization"), auth);
});

test("missing or invalid B2 configuration fails closed with 503", async () => {
  const missingCases: GameOriginEnvironment[] = [
    { MAIN_SITE_ORIGIN: SITE_ORIGIN, PREVIEW_TOKEN_SECRET: SECRET },
    { ...S3_ENV, GAME_STORAGE_S3_ENDPOINT: "" },
    { ...S3_ENV, GAME_STORAGE_S3_ENDPOINT: "http://insecure.backblazeb2.com" },
    { ...S3_ENV, GAME_STORAGE_S3_ENDPOINT: "https://user:pass@s3.us-west-004.backblazeb2.com" },
    { ...S3_ENV, GAME_STORAGE_S3_REGION: "" },
    { ...S3_ENV, GAME_STORAGE_S3_BUCKET: "bad/bucket" },
    { ...S3_ENV, GAME_STORAGE_S3_ACCESS_KEY_ID: "" },
    { ...S3_ENV, GAME_STORAGE_S3_SECRET_ACCESS_KEY: "" },
  ];

  for (const env of missingCases) {
    const res = await serveGameAsset(
      new Request(`https://games.pages.dev/packages/${ASSET_ID}/index.html`),
      env,
      "published",
      async () => {
        throw new Error("fetch should not be called when unconfigured");
      },
    );
    assert.equal(res.status, 503);
    assert.equal(res.headers.get("cache-control"), "private, no-store");
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  }
});

test("B2 S3 reader enforces staging vs published separation, MIME, CSP, and fails closed on upstream errors", async () => {
  const calls: Array<{ url: string; auth: string | null }> = [];
  const fakeFetch: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const headers = new Headers(init?.headers);
    calls.push({ url, auth: headers.get("authorization") });

    if (url.endsWith(`/packages/${ASSET_ID}/app.js`)) {
      return new Response("console.log('ok');", { status: 200 });
    }
    if (url.endsWith(`/staging/${ASSET_ID}/index.html`)) {
      return new Response("<!doctype html><title>Staged</title>", { status: 200 });
    }
    if (url.endsWith(`/packages/${ASSET_ID}/bad-sig.js`)) {
      return new Response("<Error><Code>SignatureDoesNotMatch</Code></Error>", { status: 403 });
    }
    if (url.endsWith(`/packages/${ASSET_ID}/boom.js`)) {
      throw new Error("network reset");
    }
    return new Response("Not Found", { status: 404 });
  };

  // Published JS asset
  const pubRes = await serveGameAsset(
    new Request(`https://games.pages.dev/packages/${ASSET_ID}/app.js`),
    S3_ENV,
    "published",
    fakeFetch,
  );
  assert.equal(pubRes.status, 200);
  assert.equal(pubRes.headers.get("content-type"), "text/javascript; charset=utf-8");
  assert.equal(pubRes.headers.get("cache-control"), "public, max-age=31536000, immutable");
  assert.equal(pubRes.headers.get("x-content-type-options"), "nosniff");
  assert.match(pubRes.headers.get("content-security-policy") ?? "", /connect-src 'none'/);
  assert.match(calls[0]!.auth ?? "", /^AWS4-HMAC-SHA256 Credential=test-key-id-0001\//);

  // Published route cannot read staging object
  const crossRes = await serveGameAsset(
    new Request(`https://games.pages.dev/packages/${ASSET_ID}/index.html`),
    S3_ENV,
    "published",
    fakeFetch,
  );
  assert.equal(crossRes.status, 404);

  // Preview route reads staging object with valid token and no-store
  const token = previewToken();
  const prevRes = await serveGameAsset(
    new Request(`https://games.pages.dev/preview/${ASSET_ID}/${token}/index.html`),
    S3_ENV,
    "preview",
    fakeFetch,
  );
  assert.equal(prevRes.status, 200);
  assert.equal(prevRes.headers.get("cache-control"), "private, no-store");
  assert.match(await prevRes.text(), /Staged/);

  // Upstream 403 (bad signature/credentials) fails closed as 503 without leaking secrets
  const sigFail = await serveGameAsset(
    new Request(`https://games.pages.dev/packages/${ASSET_ID}/bad-sig.js`),
    S3_ENV,
    "published",
    fakeFetch,
  );
  assert.equal(sigFail.status, 503);
  const sigFailBody = await sigFail.text();
  assert.equal(sigFailBody.includes(S3_ENV.GAME_STORAGE_S3_SECRET_ACCESS_KEY!), false);
  assert.equal(sigFailBody.includes(S3_ENV.GAME_STORAGE_S3_ACCESS_KEY_ID!), false);

  // Upstream network failure fails closed as 503
  const netFail = await serveGameAsset(
    new Request(`https://games.pages.dev/packages/${ASSET_ID}/boom.js`),
    S3_ENV,
    "published",
    fakeFetch,
  );
  assert.equal(netFail.status, 503);
  assert.equal(netFail.headers.get("cache-control"), "private, no-store");

  // HEAD request sends upstream HEAD (does not download body)
  const headMethods: string[] = [];
  const headRes = await serveGameAsset(
    new Request(`https://games.pages.dev/packages/${ASSET_ID}/app.js`, { method: "HEAD" }),
    S3_ENV,
    "published",
    async (_input, init) => {
      headMethods.push(init?.method ?? "GET");
      return new Response(null, { status: 200 });
    },
  );
  assert.equal(headRes.status, 200);
  assert.deepEqual(headMethods, ["HEAD"]);
  assert.equal(headRes.headers.get("content-type"), "text/javascript; charset=utf-8");
});

test("single_html routes enforce inline CSP, preview tokens, strict index.html path, and keep ZIP CSP unchanged", async () => {
  const fakeFetch: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.endsWith(`/packages/${ASSET_ID}/index.html`)) {
      return new Response(init?.method === "HEAD" ? null : "<!doctype html><title>Single</title>", { status: 200 });
    }
    if (url.endsWith(`/staging/${ASSET_ID}/index.html`)) {
      return new Response(init?.method === "HEAD" ? null : "<!doctype html><title>Draft Single</title>", { status: 200 });
    }
    return new Response("Not Found", { status: 404 });
  };

  // Published /single/<uuid>/index.html gets single_html CSP
  const singlePub = await serveGameAsset(
    new Request(`https://games.pages.dev/single/${ASSET_ID}/index.html`),
    S3_ENV,
    "single_published",
    fakeFetch,
  );
  assert.equal(singlePub.status, 200);
  assert.equal(singlePub.headers.get("cache-control"), "public, max-age=31536000, immutable");
  assert.equal(singlePub.headers.get("x-content-type-options"), "nosniff");
  const singleCsp = singlePub.headers.get("content-security-policy") ?? "";
  assert.match(singleCsp, /default-src 'none'/);
  assert.match(singleCsp, /script-src 'unsafe-inline'/);
  assert.match(singleCsp, /style-src 'unsafe-inline'/);
  assert.match(singleCsp, /img-src data:/);
  assert.match(singleCsp, /connect-src 'none'/);
  assert.match(singleCsp, /object-src 'none'/);
  assert.match(singleCsp, /base-uri 'none'/);
  assert.match(singleCsp, /form-action 'none'/);
  assert.match(singleCsp, new RegExp(`frame-ancestors ${SITE_ORIGIN}`));

  // ZIP /packages/<uuid>/index.html keeps strict 'self' CSP (no unsafe-inline)
  const zipPub = await serveGameAsset(
    new Request(`https://games.pages.dev/packages/${ASSET_ID}/index.html`),
    S3_ENV,
    "published",
    fakeFetch,
  );
  assert.equal(zipPub.status, 200);
  const zipCsp = zipPub.headers.get("content-security-policy") ?? "";
  assert.match(zipCsp, /script-src 'self'/);
  assert.equal(zipCsp.includes("unsafe-inline"), false);

  // /single/* rejects non-index.html paths, invalid UUIDs, and traversal
  for (const badPath of [
    `/single/${ASSET_ID}/other.js`,
    `/single/not-a-uuid/index.html`,
    `/single/${ASSET_ID}/%2e%2e/index.html`,
  ]) {
    assert.equal(
      (await serveGameAsset(new Request(`https://games.pages.dev${badPath}`), S3_ENV, "single_published", fakeFetch)).status,
      404,
    );
  }

  // /preview-single/* requires valid token and sets private, no-store
  const token = previewToken();
  const singlePrev = await serveGameAsset(
    new Request(`https://games.pages.dev/preview-single/${ASSET_ID}/${token}/index.html`),
    S3_ENV,
    "single_preview",
    fakeFetch,
  );
  assert.equal(singlePrev.status, 200);
  assert.equal(singlePrev.headers.get("cache-control"), "private, no-store");
  assert.match(singlePrev.headers.get("content-security-policy") ?? "", /script-src 'unsafe-inline'/);

  // Expired, tampered, and wrong-asset preview tokens are rejected
  assert.equal(
    (await serveGameAsset(
      new Request(`https://games.pages.dev/preview-single/${ASSET_ID}/${previewToken(ASSET_ID, -5)}/index.html`),
      S3_ENV,
      "single_preview",
      fakeFetch,
    )).status,
    404,
  );
  const tampered = `${token.slice(0, -4)}${token.at(-4) === "A" ? "B" : "A"}${token.slice(-3)}`;
  assert.equal(
    (await serveGameAsset(
      new Request(`https://games.pages.dev/preview-single/${ASSET_ID}/${tampered}/index.html`),
      S3_ENV,
      "single_preview",
      fakeFetch,
    )).status,
    404,
  );
  assert.equal(
    (await serveGameAsset(
      new Request(`https://games.pages.dev/preview-single/223e4567-e89b-42d3-a456-426614174000/${token}/index.html`),
      S3_ENV,
      "single_preview",
      fakeFetch,
    )).status,
    404,
  );

  // HEAD on /single/* sends upstream HEAD
  const headMethods: string[] = [];
  const headSingle = await serveGameAsset(
    new Request(`https://games.pages.dev/single/${ASSET_ID}/index.html`, { method: "HEAD" }),
    S3_ENV,
    "single_published",
    async (_input, init) => {
      headMethods.push(init?.method ?? "GET");
      return new Response(null, { status: 200 });
    },
  );
  assert.equal(headSingle.status, 200);
  assert.deepEqual(headMethods, ["HEAD"]);
});

test("S3 fetch uses redirect: manual, rejects 301/307 without exposing Location, and handles 200/400", async () => {
  const token = previewToken();

  // 200 GET and 200 HEAD pass with redirect: "manual"
  for (const method of ["GET", "HEAD"] as const) {
    const seenRedirects: Array<RequestRedirect | undefined> = [];
    const okRes = await serveGameAsset(
      new Request(`https://games.pages.dev/preview-single/${ASSET_ID}/${token}/index.html`, { method }),
      S3_ENV,
      "single_preview",
      async (_input, init) => {
        seenRedirects.push(init?.redirect);
        return new Response(method === "HEAD" ? null : "<!doctype html><title>OK</title>", { status: 200 });
      },
    );
    assert.equal(okRes.status, 200);
    assert.deepEqual(seenRedirects, ["manual"]);
    if (method === "GET") {
      assert.match(await okRes.text(), /OK/);
    }
  }

  // 301 and 307 redirects are rejected as 503, never followed, and Location is never exposed
  for (const redirectStatus of [301, 307]) {
    let fetchCalls = 0;
    const redirRes = await serveGameAsset(
      new Request(`https://games.pages.dev/preview-single/${ASSET_ID}/${token}/index.html`),
      S3_ENV,
      "single_preview",
      async () => {
        fetchCalls += 1;
        return new Response(null, {
          status: redirectStatus,
          headers: { Location: "https://internal.example.invalid/secret-target" },
        });
      },
    );
    assert.equal(fetchCalls, 1);
    assert.equal(redirRes.status, 503);
    assert.equal(redirRes.headers.get("location"), null);
    assert.equal(redirRes.headers.get("cache-control"), "private, no-store");
  }

  // 400 upstream error fails closed as 503
  const badReqRes = await serveGameAsset(
    new Request(`https://games.pages.dev/preview-single/${ASSET_ID}/${token}/index.html`),
    S3_ENV,
    "single_preview",
    async () => new Response("<Error><Code>InvalidRequest</Code></Error>", { status: 400 }),
  );
  assert.equal(badReqRes.status, 503);
  assert.equal(badReqRes.headers.get("cache-control"), "private, no-store");
});
