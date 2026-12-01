const PACKAGE_ID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const MIME_TYPES: Readonly<Record<string, string>> = {
  avif: "image/avif",
  css: "text/css; charset=utf-8",
  gif: "image/gif",
  html: "text/html; charset=utf-8",
  jpeg: "image/jpeg",
  jpg: "image/jpeg",
  js: "text/javascript; charset=utf-8",
  json: "application/json; charset=utf-8",
  m4a: "audio/mp4",
  mp3: "audio/mpeg",
  mp4: "video/mp4",
  ogg: "audio/ogg",
  png: "image/png",
  ttf: "font/ttf",
  wav: "audio/wav",
  webm: "video/webm",
  webp: "image/webp",
  woff: "font/woff",
  woff2: "font/woff2",
};

export type R2ObjectLike = {
  body: ReadableStream<Uint8Array>;
};

export type R2BucketLike = {
  get(key: string): Promise<R2ObjectLike | null>;
  head?(key: string): Promise<boolean>;
};

export type GameOriginEnvironment = {
  GAME_ASSETS?: R2BucketLike;
  GAME_STORAGE_S3_ENDPOINT?: string;
  GAME_STORAGE_S3_REGION?: string;
  GAME_STORAGE_S3_BUCKET?: string;
  GAME_STORAGE_S3_ACCESS_KEY_ID?: string;
  GAME_STORAGE_S3_SECRET_ACCESS_KEY?: string;
  MAIN_SITE_ORIGIN?: string;
  PREVIEW_TOKEN_SECRET?: string;
};

type S3StorageConfig = {
  endpoint: URL;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
};

type OriginMode = "published" | "preview" | "single_published" | "single_preview";

const EMPTY_PAYLOAD_SHA256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
const textEncoder = new TextEncoder();

function parseSiteOrigin(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.origin !== value ||
      url.username ||
      url.password
    ) return null;
    return url.origin;
  } catch {
    return null;
  }
}

function parseS3Config(environment: GameOriginEnvironment): S3StorageConfig | null {
  const {
    GAME_STORAGE_S3_ENDPOINT: rawEndpoint,
    GAME_STORAGE_S3_REGION: rawRegion,
    GAME_STORAGE_S3_BUCKET: rawBucket,
    GAME_STORAGE_S3_ACCESS_KEY_ID: accessKeyId,
    GAME_STORAGE_S3_SECRET_ACCESS_KEY: secretAccessKey,
  } = environment;
  if (!rawEndpoint || !rawRegion || !rawBucket || !accessKeyId || !secretAccessKey) {
    return null;
  }
  const region = rawRegion.trim();
  const bucket = rawBucket.trim();
  if (
    !region ||
    /[\s/?#]/.test(region) ||
    !bucket ||
    /[\s/?#\\]/.test(bucket) ||
    !accessKeyId.trim() ||
    !secretAccessKey.trim()
  ) {
    return null;
  }
  try {
    const endpoint = new URL(rawEndpoint);
    if (
      endpoint.protocol !== "https:" ||
      endpoint.username ||
      endpoint.password ||
      endpoint.search ||
      endpoint.hash ||
      (endpoint.pathname !== "/" && endpoint.pathname !== "")
    ) {
      return null;
    }
    return {
      endpoint,
      region,
      bucket,
      accessKeyId: accessKeyId.trim(),
      secretAccessKey: secretAccessKey.trim(),
    };
  } catch {
    return null;
  }
}

function encodeRfc3986(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function toHex(bytes: ArrayBuffer | Uint8Array): string {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let output = "";
  for (const byte of view) {
    output += byte.toString(16).padStart(2, "0");
  }
  return output;
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", textEncoder.encode(value));
  return toHex(digest);
}

async function hmacSha256(key: ArrayBuffer | Uint8Array, message: string): Promise<ArrayBuffer> {
  const rawKey = key instanceof Uint8Array ? new Uint8Array(key).buffer : key;
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    rawKey,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return crypto.subtle.sign("HMAC", cryptoKey, textEncoder.encode(message));
}

function formatAmzDate(now: Date): { amzDate: string; dateStamp: string } {
  const iso = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  return {
    amzDate: iso,
    dateStamp: iso.slice(0, 8),
  };
}

export async function signS3GetRequest(
  config: {
    endpoint: URL;
    region: string;
    bucket: string;
    accessKeyId: string;
    secretAccessKey: string;
  },
  objectKey: string,
  method: "GET" | "HEAD" = "GET",
  now = new Date(),
): Promise<{ url: string; headers: Headers }> {
  const { amzDate, dateStamp } = formatAmzDate(now);
  const canonicalUri = `/${encodeRfc3986(config.bucket)}/${objectKey
    .split("/")
    .map(encodeRfc3986)
    .join("/")}`;
  const host = config.endpoint.host;
  const canonicalHeaders =
    `host:${host}\n` +
    `x-amz-content-sha256:${EMPTY_PAYLOAD_SHA256}\n` +
    `x-amz-date:${amzDate}\n`;
  const signedHeaders = "host;x-amz-content-sha256;x-amz-date";
  const canonicalRequest = [
    method,
    canonicalUri,
    "",
    canonicalHeaders,
    signedHeaders,
    EMPTY_PAYLOAD_SHA256,
  ].join("\n");

  const scope = `${dateStamp}/${config.region}/s3/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    scope,
    await sha256Hex(canonicalRequest),
  ].join("\n");

  const kDate = await hmacSha256(textEncoder.encode(`AWS4${config.secretAccessKey}`), dateStamp);
  const kRegion = await hmacSha256(kDate, config.region);
  const kService = await hmacSha256(kRegion, "s3");
  const kSigning = await hmacSha256(kService, "aws4_request");
  const signature = toHex(await hmacSha256(kSigning, stringToSign));

  const headers = new Headers({
    Authorization: `AWS4-HMAC-SHA256 Credential=${config.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    "x-amz-content-sha256": EMPTY_PAYLOAD_SHA256,
    "x-amz-date": amzDate,
  });

  return {
    url: `${config.endpoint.origin}${canonicalUri}`,
    headers,
  };
}

function createS3BucketReader(config: S3StorageConfig, fetchImpl: typeof fetch): R2BucketLike {
  async function requestObject(key: string, method: "GET" | "HEAD"): Promise<Response | null> {
    const signed = await signS3GetRequest(config, key, method);
    const upstream = await fetchImpl(signed.url, {
      method,
      headers: signed.headers,
      redirect: "manual",
    });
    if (upstream.status >= 300 && upstream.status < 400) {
      await upstream.body?.cancel();
      console.error(`S3 upstream redirect rejected: ${upstream.status}`);
      throw new Error(`Upstream object storage redirected (${upstream.status})`);
    }
    if (upstream.status === 404) {
      await upstream.body?.cancel();
      return null;
    }
    if (!upstream.ok) {
      await upstream.body?.cancel();
      console.error(`S3 upstream error: ${upstream.status}`);
      throw new Error(`Upstream object storage returned ${upstream.status}`);
    }
    return upstream;
  }

  return {
    async get(key: string): Promise<R2ObjectLike | null> {
      const upstream = await requestObject(key, "GET");
      if (!upstream) return null;
      if (!upstream.body) {
        throw new Error("Upstream object storage returned an empty body");
      }
      return { body: upstream.body };
    },
    async head(key: string): Promise<boolean> {
      const upstream = await requestObject(key, "HEAD");
      if (!upstream) return false;
      await upstream.body?.cancel();
      return true;
    },
  };
}

function parseObjectPath(path: string): string | null {
  try {
    const segments = path.split("/").map((segment) => decodeURIComponent(segment));
    if (
      !segments.length ||
      segments.some((segment) =>
        !segment ||
        segment === "." ||
        segment === ".." ||
        segment.startsWith(".") ||
        segment.includes("/") ||
        segment.includes("\\") ||
        segment.includes("\0") ||
        /[\u0000-\u001f\u007f]/.test(segment),
      ) ||
      segments.at(-1) === "playworks.json"
    ) return null;
    return segments.join("/");
  } catch {
    return null;
  }
}

function contentType(path: string): string | null {
  const extension = path.split(".").at(-1)?.toLowerCase();
  return extension ? MIME_TYPES[extension] ?? null : null;
}

function responseHeaders(
  siteOrigin: string,
  cacheControl: string,
  mimeType?: string,
  singleHtml = false,
): Headers {
  const csp = singleHtml
    ? [
      "default-src 'none'",
      "script-src 'unsafe-inline'",
      "style-src 'unsafe-inline'",
      "img-src data:",
      "connect-src 'none'",
      "object-src 'none'",
      "base-uri 'none'",
      "form-action 'none'",
      `frame-ancestors ${siteOrigin}`,
    ]
    : [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self'",
      "img-src 'self' data:",
      "font-src 'self'",
      "media-src 'self'",
      "connect-src 'none'",
      "object-src 'none'",
      "base-uri 'none'",
      "form-action 'none'",
      `frame-ancestors ${siteOrigin}`,
    ];
  const headers = new Headers({
    "Cache-Control": cacheControl,
    "Content-Security-Policy": csp.join("; "),
    "Cross-Origin-Resource-Policy": "cross-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), clipboard-read=(), clipboard-write=()",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
  });
  if (mimeType) headers.set("Content-Type", mimeType);
  return headers;
}

function notFound(siteOrigin: string): Response {
  return new Response("Not found", {
    status: 404,
    headers: responseHeaders(siteOrigin, "private, no-store", "text/plain; charset=utf-8"),
  });
}

function unavailable(siteOrigin: string): Response {
  return new Response("Game assets are temporarily unavailable", {
    status: 503,
    headers: responseHeaders(siteOrigin, "private, no-store", "text/plain; charset=utf-8"),
  });
}

function decodeBase64Url(value: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return null;
  try {
    const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
    const binary = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "="));
    return Uint8Array.from(binary, (character) => character.charCodeAt(0));
  } catch {
    return null;
  }
}

async function isValidPreviewToken(
  assetId: string,
  token: string,
  secret: string,
): Promise<boolean> {
  const match = /^(\d{10})\.([A-Za-z0-9_-]{43})$/.exec(token);
  if (!match) return false;
  const expiresAt = Number(match[1]);
  const now = Math.floor(Date.now() / 1000);
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= now || expiresAt > now + 300) return false;
  const signature = decodeBase64Url(match[2]!);
  if (!signature || signature.length !== 32) return false;
  const signatureBuffer = new ArrayBuffer(signature.length);
  new Uint8Array(signatureBuffer).set(signature);
  try {
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["verify"],
    );
    return await crypto.subtle.verify(
      "HMAC",
      key,
      signatureBuffer,
      new TextEncoder().encode(`${assetId}.${expiresAt}`),
    );
  } catch {
    return false;
  }
}

export async function serveGameAsset(
  request: Request,
  environment: GameOriginEnvironment,
  mode: OriginMode,
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  const siteOrigin = parseSiteOrigin(environment.MAIN_SITE_ORIGIN);
  const s3Config = environment.GAME_ASSETS ? null : parseS3Config(environment);
  const storage = environment.GAME_ASSETS ?? (s3Config ? createS3BucketReader(s3Config, fetchImpl) : null);
  if (!siteOrigin || !storage) {
    return new Response("Game origin is not configured", {
      status: 503,
      headers: { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
    });
  }
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method not allowed", {
      status: 405,
      headers: {
        ...Object.fromEntries(responseHeaders(siteOrigin, "private, no-store")),
        Allow: "GET, HEAD",
      },
    });
  }

  const segments = new URL(request.url).pathname.split("/").filter(Boolean);
  let assetId: string | undefined;
  let relativePath: string | null = null;
  let keyPrefix = "";
  let cacheControl = "";

  const isSingle = mode === "single_published" || mode === "single_preview";

  if (mode === "published" && segments[0] === "packages") {
    assetId = segments[1];
    relativePath = parseObjectPath(segments.slice(2).join("/"));
    keyPrefix = "packages";
    cacheControl = "public, max-age=31536000, immutable";
  } else if (mode === "preview" && segments[0] === "preview") {
    assetId = segments[1];
    const token = segments[2];
    relativePath = parseObjectPath(segments.slice(3).join("/"));
    if (
      !assetId ||
      !PACKAGE_ID.test(assetId) ||
      !token ||
      !environment.PREVIEW_TOKEN_SECRET ||
      environment.PREVIEW_TOKEN_SECRET.length < 32 ||
      !(await isValidPreviewToken(assetId, token, environment.PREVIEW_TOKEN_SECRET))
    ) return notFound(siteOrigin);
    keyPrefix = "staging";
    cacheControl = "private, no-store";
  } else if (mode === "single_published" && segments[0] === "single") {
    assetId = segments[1];
    const parsed = parseObjectPath(segments.slice(2).join("/"));
    relativePath = parsed === "index.html" ? parsed : null;
    keyPrefix = "packages";
    cacheControl = "public, max-age=31536000, immutable";
  } else if (mode === "single_preview" && segments[0] === "preview-single") {
    assetId = segments[1];
    const token = segments[2];
    const parsed = parseObjectPath(segments.slice(3).join("/"));
    relativePath = parsed === "index.html" ? parsed : null;
    if (
      !assetId ||
      !PACKAGE_ID.test(assetId) ||
      !token ||
      !environment.PREVIEW_TOKEN_SECRET ||
      environment.PREVIEW_TOKEN_SECRET.length < 32 ||
      !(await isValidPreviewToken(assetId, token, environment.PREVIEW_TOKEN_SECRET))
    ) return notFound(siteOrigin);
    keyPrefix = "staging";
    cacheControl = "private, no-store";
  } else {
    return notFound(siteOrigin);
  }

  if (!assetId || !PACKAGE_ID.test(assetId) || !relativePath) return notFound(siteOrigin);
  const mimeType = contentType(relativePath);
  if (!mimeType) return notFound(siteOrigin);

  try {
    const objectKey = `${keyPrefix}/${assetId}/${relativePath}`;
    if (request.method === "HEAD") {
      if (storage.head) {
        const exists = await storage.head(objectKey);
        if (!exists) return notFound(siteOrigin);
      } else {
        const object = await storage.get(objectKey);
        if (!object) return notFound(siteOrigin);
        await object.body.cancel();
      }
      return new Response(null, {
        status: 200,
        headers: responseHeaders(siteOrigin, cacheControl, mimeType, isSingle),
      });
    }
    const object = await storage.get(objectKey);
    if (!object) return notFound(siteOrigin);
    return new Response(object.body, {
      status: 200,
      headers: responseHeaders(siteOrigin, cacheControl, mimeType, isSingle),
    });
  } catch {
    return unavailable(siteOrigin);
  }
}
