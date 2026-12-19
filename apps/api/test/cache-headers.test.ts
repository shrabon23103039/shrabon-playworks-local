import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { test } from "node:test";
import type { Pool } from "pg";
import type { AnalyticsRetentionStatus } from "../src/analytics-retention.js";
import { createApiApp, type ApiConfig } from "../src/app.js";
import { LocalGameAssetStorage } from "../src/game-storage.js";
import { sha256 } from "../src/security.js";

const ADMIN_ID = "00000000-0000-4000-8000-000000000001";
const SESSION_ID = "00000000-0000-4000-8000-000000000002";
const SESSION_TOKEN = "cache-header-session-token";
const CSRF_TOKEN = "cache-header-csrf-token";

const TEST_CONFIG: ApiConfig = {
  NODE_ENV: "test",
  API_PORT: 0,
  WEB_ORIGIN: "http://localhost:3000",
  DATABASE_URL: "postgres://unused:unused@127.0.0.1:5432/unused",
  GAME_STORAGE_DRIVER: "local",
  GAME_ASSET_DIR: "./tmp-unused",
  GAME_STORAGE_S3_REGION: "eu-central-003",
  GAME_PREVIEW_TOKEN_SECRET: "a-test-preview-secret-that-is-at-least-thirty-two-characters",
  SESSION_TTL_HOURS: 12,
};

function createMockPool(options: {
  failOnSql?: string;
  onFailure?: () => void;
} = {}): Pool {
  const query = async (sql: string, values: unknown[] = []) => {
    const normalized = sql.replace(/\s+/g, " ").trim();
    if (normalized.includes("FROM admin_sessions s JOIN admin_users u")) {
      if (values[0] !== sha256(SESSION_TOKEN)) return { rowCount: 0, rows: [] };
      return {
        rowCount: 1,
        rows: [{
          id: ADMIN_ID,
          email: "admin@example.test",
          display_name: "Admin",
          session_id: SESSION_ID,
          csrf_hash: sha256(CSRF_TOKEN),
        }],
      };
    }
    if (options.failOnSql && normalized.includes(options.failOnSql)) {
      options.onFailure?.();
      throw new Error("TEST_DATABASE_FAILURE_DETAIL");
    }
    return { rowCount: 0, rows: [] };
  };

  return {
    query,
    connect: async () => ({ query, release: () => {} }),
  } as unknown as Pool;
}

test("public catalog and admin responses have protected cache headers", async () => {
  const storageRoot = await mkdtemp(resolve(tmpdir(), "playworks-cache-headers-"));
  let retentionStatus: AnalyticsRetentionStatus = "pending";
  const app = await createApiApp({
    config: TEST_CONFIG,
    pool: createMockPool(),
    gameAssetStorage: new LocalGameAssetStorage(storageRoot),
    getRetentionStatus: () => retentionStatus,
  });
  const server = app.listen(0, "127.0.0.1");

  await new Promise<void>((resolveListen, rejectListen) => {
    server.once("listening", resolveListen);
    server.once("error", rejectListen);
  });

  try {
    const port = (server.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}/api/v1`;
    const health = await fetch(`${base}/healthz`);
    assert.equal(health.status, 200);
    assert.equal(health.headers.get("cache-control"), "no-store");
    assert.equal(health.headers.get("x-analytics-retention"), "pending");
    assert.deepEqual(await health.json(), { status: "ok" });

    retentionStatus = "degraded";
    const degradedRetention = await fetch(`${base}/healthz`);
    assert.equal(degradedRetention.status, 200);
    assert.equal(degradedRetention.headers.get("cache-control"), "no-store");
    assert.equal(degradedRetention.headers.get("x-analytics-retention"), "degraded");
    assert.deepEqual(await degradedRetention.json(), { status: "ok" });

    const catalogCases: Array<[string, number]> = [
      ["/categories", 200],
      ["/tags", 200],
      ["/collections", 200],
      ["/collections?withGames=true", 200],
      ["/collections/not-found", 404],
      ["/games", 200],
      ["/games/not-found", 404],
    ];

    for (const [path, expectedStatus] of catalogCases) {
      const response = await fetch(`${base}${path}`);
      assert.equal(response.status, expectedStatus, path);
      assert.equal(response.headers.get("cache-control"), "no-store", path);
    }

    const unauthorizedSession = await fetch(`${base}/admin/session`);
    assert.equal(unauthorizedSession.status, 401);
    assert.equal(unauthorizedSession.headers.get("cache-control"), "private, no-store");

    const invalidSession = await fetch(`${base}/admin/session`, {
      headers: { Cookie: "sp_session=invalid-token" },
    });
    assert.equal(invalidSession.status, 401);
    assert.equal(invalidSession.headers.get("cache-control"), "private, no-store");

    const unauthorizedAdminRoute = await fetch(`${base}/admin/games`);
    assert.equal(unauthorizedAdminRoute.status, 401);
    assert.equal(unauthorizedAdminRoute.headers.get("cache-control"), "private, no-store");

    const csrfRejected = await fetch(`${base}/admin/games`, {
      method: "POST",
      headers: { Cookie: `sp_session=${SESSION_TOKEN}; sp_csrf=${CSRF_TOKEN}` },
    });
    assert.equal(csrfRejected.status, 403);
    assert.equal(csrfRejected.headers.get("cache-control"), "private, no-store");

    const invalidLogin = await fetch(`${base}/admin/session`, {
      method: "POST",
      headers: {
        Origin: TEST_CONFIG.WEB_ORIGIN,
        "Content-Type": "application/json",
      },
      body: "{}",
    });
    assert.equal(invalidLogin.status, 400);
    assert.equal(invalidLogin.headers.get("cache-control"), "private, no-store");

    const authorizedSession = await fetch(`${base}/admin/session`, {
      headers: { Cookie: `sp_session=${SESSION_TOKEN}; sp_csrf=${CSRF_TOKEN}` },
    });
    assert.equal(authorizedSession.status, 200);
    assert.equal(authorizedSession.headers.get("cache-control"), "private, no-store");
  } finally {
    await new Promise<void>((resolveClose, rejectClose) => {
      server.close((error) => error ? rejectClose(error) : resolveClose());
    });
    await rm(storageRoot, { recursive: true, force: true });
  }
});

test("health check remains unready when the PostgreSQL probe fails", async () => {
  const storageRoot = await mkdtemp(resolve(tmpdir(), "playworks-health-check-"));
  const app = await createApiApp({
    config: TEST_CONFIG,
    pool: createMockPool({ failOnSql: "SELECT 1" }),
    gameAssetStorage: new LocalGameAssetStorage(storageRoot),
    getRetentionStatus: () => "healthy",
  });
  const server = app.listen(0, "127.0.0.1");

  await new Promise<void>((resolveListen, rejectListen) => {
    server.once("listening", resolveListen);
    server.once("error", rejectListen);
  });

  try {
    const port = (server.address() as AddressInfo).port;
    const response = await fetch(`http://127.0.0.1:${port}/api/v1/healthz`);
    assert.equal(response.status, 500);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("x-analytics-retention"), null);
    assert.doesNotMatch(await response.text(), /TEST_DATABASE_FAILURE_DETAIL/);
  } finally {
    await new Promise<void>((resolveClose, rejectClose) => {
      server.close((error) => error ? rejectClose(error) : resolveClose());
    });
    await rm(storageRoot, { recursive: true, force: true });
  }
});

test("admin internal errors retain private no-store headers and hide database details", async () => {
  const storageRoot = await mkdtemp(resolve(tmpdir(), "playworks-admin-500-"));
  let databaseFailureTriggered = false;
  const app = await createApiApp({
    config: TEST_CONFIG,
    pool: createMockPool({
      failOnSql: "SELECT COUNT(*)::int AS total FROM games g",
      onFailure: () => {
        databaseFailureTriggered = true;
      },
    }),
    gameAssetStorage: new LocalGameAssetStorage(storageRoot),
  });
  const server = app.listen(0, "127.0.0.1");

  await new Promise<void>((resolveListen, rejectListen) => {
    server.once("listening", resolveListen);
    server.once("error", rejectListen);
  });

  try {
    const port = (server.address() as AddressInfo).port;
    const response = await fetch(`http://127.0.0.1:${port}/api/v1/admin/games`, {
      headers: {
        Cookie: `sp_session=${SESSION_TOKEN}; sp_csrf=${CSRF_TOKEN}`,
        "X-CSRF-Token": CSRF_TOKEN,
      },
    });

    assert.equal(databaseFailureTriggered, true);
    assert.equal(response.status, 500);
    assert.equal(response.headers.get("cache-control"), "private, no-store");

    const responseText = await response.text();
    assert.doesNotMatch(responseText, /TEST_DATABASE_FAILURE_DETAIL/);
    const body = JSON.parse(responseText) as {
      code: string;
      message: string;
      requestId: string;
    };
    assert.deepEqual(body, {
      code: "INTERNAL_ERROR",
      message: "The request could not be completed.",
      requestId: body.requestId,
    });
    assert.equal(typeof body.requestId, "string");
  } finally {
    await new Promise<void>((resolveClose, rejectClose) => {
      server.close((error) => error ? rejectClose(error) : resolveClose());
    });
    await rm(storageRoot, { recursive: true, force: true });
  }
});
