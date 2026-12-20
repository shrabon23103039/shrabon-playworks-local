import type { ApiErrorBody } from "./types";
import { ApiRequestTimeoutError, fetchGetWithRetry } from "./api-request";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const request: RequestInit = {
    ...options,
    headers,
    credentials: "same-origin",
    cache: "no-store",
  };
  let response: Response;
  if ((options.method ?? "GET").toUpperCase() === "GET") {
    try {
      response = await fetchGetWithRetry(`/api/v1${path}`, request);
    } catch (error: unknown) {
      if (error instanceof ApiRequestTimeoutError) {
        throw new ApiError("Request timed out. Please try again.", 0, "REQUEST_TIMEOUT");
      }
      throw error;
    }
  } else {
    response = await fetch(`/api/v1${path}`, request);
  }
  if (!response.ok) {
    let detail: ApiErrorBody | undefined;
    try {
      detail = await response.json() as ApiErrorBody;
    } catch {
      detail = undefined;
    }
    throw new ApiError(detail?.message ?? "Request failed", response.status, detail?.code);
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

export function csrfToken(): string | undefined {
  if (typeof document === "undefined") return undefined;
  const value = document.cookie.split("; ").find((cookie) => cookie.startsWith("sp_csrf="));
  if (!value) return undefined;
  try {
    return decodeURIComponent(value.slice("sp_csrf=".length));
  } catch {
    return undefined;
  }
}

export function adminMutationHeaders(): HeadersInit {
  const token = csrfToken();
  return token ? { "X-CSRF-Token": token } : {};
}

export function trackEvent(eventType: "game_view" | "game_launch" | "favorite", gameSlug: string): void {
  void apiRequest("/analytics", {
    method: "POST",
    body: JSON.stringify({ eventType, gameSlug }),
  }).catch((error: unknown) => {
    const code = error instanceof ApiError ? error.code ?? "API_ERROR" : "NETWORK_ERROR";
    console.warn("Privacy-safe aggregate event was not recorded:", code);
  });
}
