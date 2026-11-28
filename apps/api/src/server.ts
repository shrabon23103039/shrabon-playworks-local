import "./load-env.js";
import { createApiApp } from "./app.js";
import { closePool, getPool } from "./db.js";
import { readEnvironment } from "./env.js";
import { LocalGameAssetStorage, createS3GameAssetStorage } from "./game-storage.js";

const config = readEnvironment();
const pool = getPool();
const gameAssetStorage = config.GAME_STORAGE_DRIVER === "s3"
  ? createS3GameAssetStorage({
    endpoint: config.GAME_STORAGE_S3_ENDPOINT ?? "",
    region: config.GAME_STORAGE_S3_REGION,
    bucket: config.GAME_STORAGE_S3_BUCKET ?? "",
    accessKeyId: config.GAME_STORAGE_S3_ACCESS_KEY_ID ?? "",
    secretAccessKey: config.GAME_STORAGE_S3_SECRET_ACCESS_KEY ?? "",
  })
  : new LocalGameAssetStorage(config.GAME_ASSET_DIR);

let retentionHealthy = true;
const app = await createApiApp({
  config,
  pool,
  gameAssetStorage,
  isRetentionHealthy: () => retentionHealthy,
});

await pool.query("SELECT 1");
let retentionTimer: ReturnType<typeof setInterval> | undefined;
if (config.NODE_ENV === "production") {
  await pool.query(
    "DELETE FROM daily_analytics_aggregates WHERE event_date < (now() AT TIME ZONE 'UTC')::date - 365",
  );
  retentionTimer = setInterval(() => {
    void pool.query(
      "DELETE FROM daily_analytics_aggregates WHERE event_date < (now() AT TIME ZONE 'UTC')::date - 365",
    ).then(() => {
      retentionHealthy = true;
    }).catch((error: unknown) => {
      retentionHealthy = false;
      console.error(JSON.stringify({
        event: "analytics_retention_failure",
        code: error instanceof Error ? error.name : "UnknownError",
      }));
    });
  }, 24 * 60 * 60 * 1000);
  retentionTimer.unref();
}

const server = app.listen(config.API_PORT, () => {
  console.log(`Playworks API listening on port ${config.API_PORT}`);
});

async function shutdown(): Promise<void> {
  if (retentionTimer) clearInterval(retentionTimer);
  server.close(async () => {
    await closePool();
    process.exit(0);
  });
}

process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
