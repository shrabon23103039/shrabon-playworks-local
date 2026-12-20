import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiError, apiRequest } from "../src/lib/api";
import { ApiRequestTimeoutError, fetchGetWithRetry } from "../src/lib/api-request";

test("retries a transient GET response once", async () => {
  let calls = 0;
  const fetchImpl: typeof fetch = async () => {
    calls += 1;
    return calls === 1
      ? new Response(null, { status: 503 })
      : new Response("ok", { status: 200 });
  };

  const response = await fetchGetWithRetry("https://example.test/api", { method: "GET" }, {
    fetchImpl,
    retryBaseDelayMs: 0,
    random: () => 0,
  });

  assert.equal(response.status, 200);
  assert.equal(calls, 2);
});

test("does not retry after a Retry-After value beyond the bounded wait", async () => {
  let calls = 0;
  const fetchImpl: typeof fetch = async () => {
    calls += 1;
    return new Response(null, {
      status: 429,
      headers: { "Retry-After": "4" },
    });
  };

  const response = await fetchGetWithRetry("https://example.test/api", { method: "GET" }, {
    fetchImpl,
    maxRetryAfterMs: 1_000,
  });

  assert.equal(response.status, 429);
  assert.equal(calls, 1);
});

test("does not retry a rate-limited GET without Retry-After", async () => {
  let calls = 0;
  const fetchImpl: typeof fetch = async () => {
    calls += 1;
    return new Response(null, { status: 429 });
  };

  const response = await fetchGetWithRetry("https://example.test/api", { method: "GET" }, { fetchImpl });

  assert.equal(response.status, 429);
  assert.equal(calls, 1);
});

test("retries a short Retry-After and caps retry count overrides", async () => {
  let calls = 0;
  const fetchImpl: typeof fetch = async () => {
    calls += 1;
    return calls === 1
      ? new Response(null, { status: 429, headers: { "Retry-After": "0" } })
      : new Response("ok", { status: 200 });
  };

  const response = await fetchGetWithRetry("https://example.test/api", { method: "GET" }, {
    fetchImpl,
    maxRetries: 100,
    retryBaseDelayMs: 0,
  });

  assert.equal(response.status, 200);
  assert.equal(calls, 2);
});

test("accepts an HTTP-date Retry-After value", async () => {
  let calls = 0;
  const retryAfter = new Date(Date.now() - 1_000).toUTCString();
  const fetchImpl: typeof fetch = async () => {
    calls += 1;
    return calls === 1
      ? new Response(null, { status: 429, headers: { "Retry-After": retryAfter } })
      : new Response("ok", { status: 200 });
  };

  const response = await fetchGetWithRetry("https://example.test/api", { method: "GET" }, {
    fetchImpl,
    maxRetries: 1,
  });

  assert.equal(response.status, 200);
  assert.equal(calls, 2);
});

test("retries after an attempt timeout and reports a final timeout", async () => {
  let calls = 0;
  const fetchImpl: typeof fetch = async (_input, init) => {
    calls += 1;
    if (calls > 1) return new Response("ok", { status: 200 });
    const signal = init?.signal;
    return new Promise<Response>((_resolve, reject) => {
      signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
    });
  };

  const response = await fetchGetWithRetry("https://example.test/api", { method: "GET" }, {
    fetchImpl,
    timeoutMs: 5,
    retryBaseDelayMs: 0,
    random: () => 0,
  });
  assert.equal(response.status, 200);
  assert.equal(calls, 2);

  const timeoutFetch: typeof fetch = async (_input, init) => new Promise<Response>((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true });
  });
  await assert.rejects(
    fetchGetWithRetry("https://example.test/api", { method: "GET" }, {
      fetchImpl: timeoutFetch,
      timeoutMs: 5,
      maxRetries: 0,
    }),
    ApiRequestTimeoutError,
  );
});

test("attempt timeout also bounds a response body that stalls after headers", async () => {
  let calls = 0;
  const fetchImpl: typeof fetch = async () => {
    calls += 1;
    return new Response(new ReadableStream<Uint8Array>({
      pull: () => new Promise<void>(() => {}),
    }));
  };

  await assert.rejects(
    fetchGetWithRetry("https://example.test/api", { method: "GET" }, {
      fetchImpl,
      timeoutMs: 5,
      maxRetries: 0,
    }),
    ApiRequestTimeoutError,
  );
  assert.equal(calls, 1);
});

test("caller cancellation aborts a stalled response body", async () => {
  let calls = 0;
  const controller = new AbortController();
  const fetchImpl: typeof fetch = async () => {
    calls += 1;
    return new Response(new ReadableStream<Uint8Array>({
      pull: () => new Promise<void>(() => {}),
    }));
  };

  const request = fetchGetWithRetry("https://example.test/api", {
    method: "GET",
    signal: controller.signal,
  }, { fetchImpl, timeoutMs: 1_000 });
  controller.abort();

  await assert.rejects(request, (error: unknown) =>
    error instanceof DOMException && error.name === "AbortError");
  assert.equal(calls, 1);
});

test("caller cancellation clears a pending retry delay", async () => {
  let calls = 0;
  const controller = new AbortController();
  const fetchImpl: typeof fetch = async () => {
    calls += 1;
    return new Response(null, { status: 503 });
  };

  const request = fetchGetWithRetry("https://example.test/api", {
    method: "GET",
    signal: controller.signal,
  }, { fetchImpl, retryBaseDelayMs: 1_000, random: () => 1 });
  setTimeout(() => controller.abort(), 5);

  await assert.rejects(request, (error: unknown) =>
    error instanceof DOMException && error.name === "AbortError");
  assert.equal(calls, 1);
});

test("caller cancellation is not retried", async () => {
  let calls = 0;
  const controller = new AbortController();
  const fetchImpl: typeof fetch = async (_input, init) => {
    calls += 1;
    return new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true });
    });
  };

  const request = fetchGetWithRetry("https://example.test/api", {
    method: "GET",
    signal: controller.signal,
  }, { fetchImpl, timeoutMs: 100, maxRetries: 1 });
  controller.abort();

  await assert.rejects(request);
  assert.equal(calls, 1);
});

test("apiRequest retries GET responses but never retries mutations", async () => {
  const originalFetch = globalThis.fetch;
  let getCalls = 0;
  globalThis.fetch = async (input, init) => {
    assert.equal(String(input), "/api/v1/games");
    assert.equal(init?.credentials, "same-origin");
    assert.equal(init?.cache, "no-store");
    getCalls += 1;
    return getCalls === 1
      ? new Response(null, { status: 503 })
      : new Response(JSON.stringify({ games: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
  };

  try {
    const result = await apiRequest<{ games: unknown[] }>("/games");
    assert.deepEqual(result, { games: [] });
    assert.equal(getCalls, 2);

    let postCalls = 0;
    globalThis.fetch = async () => {
      postCalls += 1;
      return new Response(JSON.stringify({ code: "UNAVAILABLE", message: "Unavailable" }), {
        status: 503,
        headers: { "Content-Type": "application/json" },
      });
    };

    await assert.rejects(
      apiRequest("/analytics", { method: "POST", body: JSON.stringify({ eventType: "game_view" }) }),
      (error: unknown) => error instanceof ApiError && error.status === 503,
    );
    assert.equal(postCalls, 1);

    for (const method of ["PUT", "PATCH", "DELETE"]) {
      let mutationCalls = 0;
      globalThis.fetch = async () => {
        mutationCalls += 1;
        return new Response(JSON.stringify({ code: "UNAVAILABLE", message: "Unavailable" }), {
          status: 503,
          headers: { "Content-Type": "application/json" },
        });
      };
      await assert.rejects(
        apiRequest("/admin/resource", { method }),
        (error: unknown) => error instanceof ApiError && error.status === 503,
      );
      assert.equal(mutationCalls, 1, `${method} must not be retried`);
    }

    let malformedErrorCalls = 0;
    globalThis.fetch = async () => {
      malformedErrorCalls += 1;
      return new Response("{", { status: 502 });
    };
    await assert.rejects(
      apiRequest("/games"),
      (error: unknown) => error instanceof ApiError && error.status === 502 && error.message === "Request failed",
    );
    assert.equal(malformedErrorCalls, 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
