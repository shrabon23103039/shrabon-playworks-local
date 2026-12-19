import assert from "node:assert/strict";
import { test } from "node:test";
import type { Pool } from "pg";
import { createAnalyticsRetentionCleanup } from "../src/analytics-retention.js";

test("daily aggregate cleanup preserves the 365-day cutoff and shares concurrent runs", async () => {
  let resolveQuery: (() => void) | undefined;
  const queries: string[] = [];
  const pool = {
    query: async (sql: string) => {
      queries.push(sql);
      return new Promise<void>((resolve) => {
        resolveQuery = resolve;
      });
    },
  } as unknown as Pick<Pool, "query">;
  const statuses: string[] = [];
  const cleanup = createAnalyticsRetentionCleanup(pool, (status) => statuses.push(status), {
    log: () => {},
    error: () => {},
  });

  const firstRun = cleanup();
  const concurrentRun = cleanup();
  assert.equal(firstRun, concurrentRun);
  await Promise.resolve();
  assert.equal(queries.length, 1);
  assert.match(queries[0] ?? "", /daily_analytics_aggregates/);
  assert.match(queries[0] ?? "", /event_date < .* - 365/);

  resolveQuery?.();
  assert.equal(await firstRun, true);
  assert.deepEqual(statuses, ["healthy"]);
});

test("cleanup failures are reported without exposing database error details", async () => {
  const errors: string[] = [];
  const statuses: string[] = [];
  const pool = {
    query: async () => {
      throw new Error("sensitive database failure detail");
    },
  } as unknown as Pick<Pool, "query">;
  const cleanup = createAnalyticsRetentionCleanup(pool, (status) => statuses.push(status), {
    log: () => {},
    error: (message?: unknown) => errors.push(String(message)),
  });

  assert.equal(await cleanup(), false);
  assert.deepEqual(statuses, ["degraded"]);
  assert.equal(errors.length, 1);
  assert.match(errors[0] ?? "", /analytics_retention_failure/);
  assert.doesNotMatch(errors[0] ?? "", /sensitive database failure detail/);
});
