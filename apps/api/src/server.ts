import "./load-env.js";
import { performance } from "node:perf_hooks";
import { createApiApp } from "./app.js";
import { createAnalyticsRetentionCleanup, type AnalyticsRetentionStatus } from "./analytics-retention.js";
import { closePool, getPool } from "./db.js";
import { readEnvironment } from "./env.js";
import { LocalGameAssetStorage, createS3GameAssetStorage } from "./game-storage.js";

const startupStartedAt = performance.now();

function logStartupTiming(stage: string, durationMs: number): void {
  console.log(JSON.stringify({
    event: "api_startup_timing",
    stage,
    durationMs: Math.round(durationMs),
  }));
}

const config = readEnvironment();
logStartupTiming("configuration_complete", performance.now() - startupStartedAt);

const pool = getPool();
let retentionStatus: AnalyticsRetentionStatus = config.NODE_ENV === "production" ? "pending" : "disabled";
const gameAssetStorage = config.GAME_STORAGE_DRIVER === "s3"
  ? createS3GameAssetStorage({
    endpoint: config.GAME_STORAGE_S3_ENDPOINT ?? "",
    region: config.GAME_STORAGE_S3_REGION,
    bucket: config.GAME_STORAGE_S3_BUCKET ?? "",
    accessKeyId: config.GAME_STORAGE_S3_ACCESS_KEY_ID ?? "",
    secretAccessKey: config.GAME_STORAGE_S3_SECRET_ACCESS_KEY ?? "",
  })
  : new LocalGameAssetStorage(config.GAME_ASSET_DIR);

const appInitializationStartedAt = performance.now();
const app = await createApiApp({
  config,
  pool,
  gameAssetStorage,
  getRetentionStatus: () => retentionStatus,
});
logStartupTiming("application_initialization_complete", performance.now() - appInitializationStartedAt);

const postgresReadinessStartedAt = performance.now();
try {
  await pool.query("SELECT 1");
} catch (error: unknown) {
  logStartupTiming("postgres_readiness_probe_failed", performance.now() - postgresReadinessStartedAt);
  console.error(JSON.stringify({
    event: "postgres_readiness_probe_failure",
    code: error instanceof Error ? error.name : "UnknownError",
  }));
  throw new Error("Initial PostgreSQL readiness probe failed");
}
logStartupTiming("postgres_readiness_probe_complete", performance.now() - postgresReadinessStartedAt);

const runRetentionCleanup = createAnalyticsRetentionCleanup(
  pool,
  (status) => {
    retentionStatus = status;
  },
);
let retentionTimer: ReturnType<typeof setInterval> | undefined;
let retentionRetryTimer: ReturnType<typeof setTimeout> | undefined;
let retentionMaintenance: Promise<void> | undefined;
let shuttingDown = false;

async function maintainAnalyticsRetention(): Promise<void> {
  if (shuttingDown) return;
  const succeeded = await runRetentionCleanup();
  if (succeeded) {
    if (retentionRetryTimer) clearTimeout(retentionRetryTimer);
    retentionRetryTimer = undefined;
    return;
  }
  if (!retentionRetryTimer && !shuttingDown) {
    retentionRetryTimer = setTimeout(() => {
      retentionRetryTimer = undefined;
      startRetentionMaintenance();
    }, 60 * 60 * 1000);
    retentionRetryTimer.unref();
  }
}

function startRetentionMaintenance(): void {
  if (shuttingDown || retentionMaintenance) return;

  const task = maintainAnalyticsRetention().catch((error: unknown) => {
    retentionStatus = "degraded";
    if (!retentionRetryTimer && !shuttingDown) {
      retentionRetryTimer = setTimeout(() => {
        retentionRetryTimer = undefined;
        startRetentionMaintenance();
      }, 60 * 60 * 1000);
      retentionRetryTimer.unref();
    }
    console.error(JSON.stringify({
      event: "analytics_retention_scheduler_failure",
      code: error instanceof Error ? error.name : "UnknownError",
    }));
  });
  const trackedTask = task.finally(() => {
    if (retentionMaintenance === trackedTask) retentionMaintenance = undefined;
  });
  retentionMaintenance = trackedTask;
}

const listenerStartRequestedAt = performance.now();
const server = app.listen(config.API_PORT, () => {
  logStartupTiming("http_listener_started", performance.now() - listenerStartRequestedAt);
  console.log(JSON.stringify({
    event: "api_startup_complete",
    totalStartupDurationMs: Math.round(performance.now() - startupStartedAt),
  }));
  console.log(`Playworks API listening on port ${config.API_PORT}`);
  if (config.NODE_ENV === "production") {
    retentionTimer = setInterval(() => {
      startRetentionMaintenance();
    }, 24 * 60 * 60 * 1000);
    retentionTimer.unref();
    startRetentionMaintenance();
  }
});

async function shutdown(): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  if (retentionTimer) clearInterval(retentionTimer);
  if (retentionRetryTimer) clearTimeout(retentionRetryTimer);

  let shutdownError: unknown;
  try {
    await new Promise<void>((resolveClose, rejectClose) => {
      server.close((error) => error ? rejectClose(error) : resolveClose());
    });
  } catch (error: unknown) {
    shutdownError = error;
  }

  try {
    if (retentionMaintenance) await retentionMaintenance;
  } catch (error: unknown) {
    if (shutdownError === undefined) shutdownError = error;
  }

  try {
    await closePool();
  } catch (error: unknown) {
    if (shutdownError === undefined) shutdownError = error;
  }

  if (shutdownError !== undefined) {
    console.error(JSON.stringify({
      event: "api_shutdown_failure",
      code: shutdownError instanceof Error ? shutdownError.name : "UnknownError",
    }));
    process.exit(1);
  }
  process.exit(0);
}

process.on("SIGINT", () => {
  void shutdown();
});
process.on("SIGTERM", () => {
  void shutdown();
});
