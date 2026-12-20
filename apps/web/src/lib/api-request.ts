export class ApiRequestTimeoutError extends Error {
  constructor() {
    super("API request timed out");
    this.name = "ApiRequestTimeoutError";
  }
}

type GetRequestPolicy = {
  timeoutMs: number;
  maxRetries: number;
  retryBaseDelayMs: number;
  maxRetryAfterMs: number;
  fetchImpl: typeof fetch;
  now: () => number;
  random: () => number;
};

type GetRequestPolicyOverrides = Partial<GetRequestPolicy>;

const DEFAULT_POLICY: Omit<GetRequestPolicy, "fetchImpl"> = {
  timeoutMs: 12_000,
  maxRetries: 1,
  retryBaseDelayMs: 200,
  maxRetryAfterMs: 3_000,
  now: Date.now,
  random: Math.random,
};

const RETRYABLE_STATUS_CODES = new Set([408, 429, 500, 502, 503, 504]);

export async function fetchGetWithRetry(
  input: RequestInfo | URL,
  init: RequestInit,
  overrides: GetRequestPolicyOverrides = {},
): Promise<Response> {
  if ((init.method ?? "GET").toUpperCase() !== "GET") {
    throw new TypeError("fetchGetWithRetry only supports GET requests");
  }

  const policy = {
    timeoutMs: boundedNumber(overrides.timeoutMs, DEFAULT_POLICY.timeoutMs, 1, DEFAULT_POLICY.timeoutMs),
    maxRetries: boundedNumber(overrides.maxRetries, DEFAULT_POLICY.maxRetries, 0, DEFAULT_POLICY.maxRetries),
    retryBaseDelayMs: boundedNumber(
      overrides.retryBaseDelayMs,
      DEFAULT_POLICY.retryBaseDelayMs,
      0,
      DEFAULT_POLICY.retryBaseDelayMs,
    ),
    maxRetryAfterMs: boundedNumber(
      overrides.maxRetryAfterMs,
      DEFAULT_POLICY.maxRetryAfterMs,
      0,
      DEFAULT_POLICY.maxRetryAfterMs,
    ),
    fetchImpl: overrides.fetchImpl ?? fetch,
    now: overrides.now ?? DEFAULT_POLICY.now,
    random: overrides.random ?? DEFAULT_POLICY.random,
  };
  const callerSignal = init.signal ?? undefined;

  for (let attempt = 0; ; attempt += 1) {
    if (callerSignal?.aborted) throw getAbortError(callerSignal);

    let response: Response;
    try {
      response = await fetchAttempt(input, init, policy, callerSignal);
    } catch (error: unknown) {
      if (callerSignal?.aborted) throw error;
      if (attempt >= policy.maxRetries) {
        throw error;
      }

      const delayMs = retryDelay(policy, attempt);
      await waitForRetry(delayMs, callerSignal);
      continue;
    }

    if (attempt >= policy.maxRetries || !RETRYABLE_STATUS_CODES.has(response.status)) {
      return response;
    }

    const retryAfterMs = getRetryAfterDelayMs(response, policy);
    if (response.status === 429 && retryAfterMs === undefined) return response;
    if (retryAfterMs === null) return response;

    await waitForRetry(retryAfterMs ?? retryDelay(policy, attempt), callerSignal);
  }
}

function boundedNumber(value: number | undefined, fallback: number, minimum: number, maximum: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.min(maximum, Math.max(minimum, Math.floor(value)));
}

async function fetchAttempt(
  input: RequestInfo | URL,
  init: RequestInit,
  policy: Pick<GetRequestPolicy, "timeoutMs" | "fetchImpl">,
  callerSignal?: AbortSignal,
): Promise<Response> {
  const controller = new AbortController();
  let timedOut = false;
  let rejectCallerAbort: ((reason: Error) => void) | undefined;
  const callerAbortPromise = callerSignal
    ? new Promise<never>((_resolve, reject) => {
        rejectCallerAbort = reject;
      })
    : undefined;
  const abortFromCaller = () => {
    controller.abort(callerSignal?.reason);
    if (callerSignal) rejectCallerAbort?.(getAbortError(callerSignal));
  };
  callerSignal?.addEventListener("abort", abortFromCaller, { once: true });
  if (callerSignal?.aborted) {
    callerSignal.removeEventListener("abort", abortFromCaller);
    throw getAbortError(callerSignal);
  }

  let timeout: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timeout = setTimeout(() => {
      timedOut = true;
      controller.abort();
      reject(new ApiRequestTimeoutError());
    }, policy.timeoutMs);
  });

  const fetchAndReadBody = async (): Promise<Response> => {
    const response = await policy.fetchImpl(input, {
      ...init,
      method: "GET",
      signal: controller.signal,
    });
    const body = response.body === null ? null : await response.arrayBuffer();
    return new Response(body, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    });
  };

  try {
    const pending = [fetchAndReadBody(), timeoutPromise];
    if (callerAbortPromise) pending.push(callerAbortPromise);
    return await Promise.race(pending);
  } catch (error: unknown) {
    if (callerSignal?.aborted) throw getAbortError(callerSignal);
    if (timedOut) throw new ApiRequestTimeoutError();
    throw error;
  } finally {
    if (timeout) clearTimeout(timeout);
    callerSignal?.removeEventListener("abort", abortFromCaller);
  }
}

function getRetryAfterDelayMs(
  response: Response,
  policy: Pick<GetRequestPolicy, "now" | "maxRetryAfterMs">,
): number | null | undefined {
  const retryAfter = response.headers.get("Retry-After");
  if (!retryAfter) return undefined;

  const value = retryAfter.trim();
  if (!value) return undefined;
  const seconds = /^\d+$/.test(value) ? Number(value) : undefined;
  if (seconds !== undefined && (!Number.isFinite(seconds) || seconds > policy.maxRetryAfterMs / 1000)) {
    return null;
  }
  const delayMs = seconds !== undefined ? seconds * 1000 : Date.parse(value) - policy.now();
  if (!Number.isFinite(delayMs)) return undefined;

  const boundedDelayMs = Math.max(0, delayMs);
  return boundedDelayMs > policy.maxRetryAfterMs ? null : boundedDelayMs;
}

function retryDelay(policy: Pick<GetRequestPolicy, "retryBaseDelayMs" | "random">, attempt: number): number {
  const randomValue = Math.max(0, Math.min(0.999999, policy.random()));
  return Math.round(policy.retryBaseDelayMs * (2 ** attempt) * (0.5 + randomValue));
}

function waitForRetry(delayMs: number, signal?: AbortSignal): Promise<void> {
  if (!signal) return new Promise((resolve) => setTimeout(resolve, delayMs));
  if (signal.aborted) return Promise.reject(getAbortError(signal));

  return new Promise((resolve, reject) => {
    const finish = () => {
      signal.removeEventListener("abort", abort);
      resolve();
    };
    const timer = setTimeout(finish, delayMs);
    const abort = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      reject(getAbortError(signal));
    };
    signal.addEventListener("abort", abort, { once: true });
  });
}

function getAbortError(signal: AbortSignal): Error {
  return signal.reason instanceof Error
    ? signal.reason
    : new DOMException("The operation was aborted", "AbortError");
}
