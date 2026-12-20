import { performance } from "node:perf_hooks";
import type { Pool } from "pg";

export type AnalyticsRetentionStatus = "pending" | "healthy" | "degraded" | "disabled";

const RETENTION_CLEANUP_SQL =
  "DELETE FROM daily_analytics_aggregates WHERE event_date < (now() AT TIME ZONE 'UTC')::date - 365";

export function createAnalyticsRetentionCleanup(
  pool: Pick<Pool, "query">,
  onStatusChange: (status: AnalyticsRetentionStatus) => void,
  logger: Pick<Console, "log" | "error"> = console,
): () => Promise<boolean> {
  let inFlight: Promise<boolean> | undefined;

  return () => {
    if (inFlight) return inFlight;

    const cleanupRun = Promise.resolve().then(async () => {
      const startedAt = performance.now();
      try {
        await pool.query(RETENTION_CLEANUP_SQL);
      } catch (error: unknown) {
        onStatusChange("degraded");
        logger.error(JSON.stringify({
          event: "analytics_retention_failure",
          code: error instanceof Error ? error.name : "UnknownError",
        }));
        return false;
      }

      onStatusChange("healthy");
      logger.log(JSON.stringify({
        event: "analytics_retention_cleanup_complete",
        durationMs: Math.round(performance.now() - startedAt),
      }));
      return true;
    }).finally(() => {
      if (inFlight === cleanupRun) inFlight = undefined;
    });

    inFlight = cleanupRun;
    return cleanupRun;
  };
}
