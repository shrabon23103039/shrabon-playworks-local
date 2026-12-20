import assert from "node:assert/strict";
import { test } from "node:test";
import { loadHomePageCatalog } from "../src/lib/home-page-catalog";

test("homepage renders primary catalog results independently and defers collections", async () => {
  const originalFetch = globalThis.fetch;
  const calls: string[] = [];
  const pending = new Map<string, (response: Response) => void>();
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    calls.push(url);
    return new Promise<Response>((resolve, reject) => {
      pending.set(url, resolve);
      init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true });
    });
  };

  const controller = new AbortController();
  const updates: string[] = [];
  try {
    const loading = loadHomePageCatalog(controller.signal, {
      gamesLoaded: () => updates.push("games"),
      gamesFailed: () => updates.push("games-error"),
      categoriesLoaded: () => updates.push("categories"),
      categoriesFailed: () => updates.push("categories-error"),
      collectionsLoaded: () => updates.push("collections"),
      collectionsFailed: () => updates.push("collections-error"),
    });

    assert.deepEqual(calls, ["/api/v1/games?limit=24", "/api/v1/categories"]);
    pending.get("/api/v1/games?limit=24")?.(Response.json({ games: [] }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(updates, ["games"]);
    assert.equal(calls.includes("/api/v1/collections?withGames=true"), false);

    pending.get("/api/v1/categories")?.(Response.json({ categories: [] }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(calls.includes("/api/v1/collections?withGames=true"), true);

    pending.get("/api/v1/collections?withGames=true")?.(Response.json({ collections: [] }));
    await loading;
    assert.deepEqual(updates, ["games", "categories", "collections"]);
    assert.equal(calls.length, 3);
  } finally {
    controller.abort();
    globalThis.fetch = originalFetch;
  }
});

test("homepage preserves partial results and reports failed sections independently", async () => {
  const originalFetch = globalThis.fetch;
  const calls: string[] = [];
  globalThis.fetch = async (input) => {
    const url = String(input);
    calls.push(url);
    if (url === "/api/v1/categories") return Response.json({ categories: [] });
    return new Response(JSON.stringify({ code: "UNAVAILABLE", message: "Unavailable" }), {
      status: url === "/api/v1/games?limit=24" ? 404 : 500,
      headers: { "Content-Type": "application/json" },
    });
  };

  const updates: string[] = [];
  try {
    await loadHomePageCatalog(new AbortController().signal, {
      gamesLoaded: () => updates.push("games"),
      gamesFailed: () => updates.push("games-error"),
      categoriesLoaded: () => updates.push("categories"),
      categoriesFailed: () => updates.push("categories-error"),
      collectionsLoaded: () => updates.push("collections"),
      collectionsFailed: () => updates.push("collections-error"),
    });

    assert.deepEqual(updates.slice().sort(), ["categories", "collections-error", "games-error"]);
    assert.equal(calls.includes("/api/v1/collections?withGames=true"), true);
    assert.ok(updates.indexOf("collections-error") > updates.indexOf("games-error"));
    assert.ok(updates.indexOf("collections-error") > updates.indexOf("categories"));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("homepage retries each catalog GET at most once and does not multiply requests", async () => {
  const originalFetch = globalThis.fetch;
  const calls = new Map<string, number>();
  globalThis.fetch = async (input) => {
    const url = String(input);
    calls.set(url, (calls.get(url) ?? 0) + 1);
    return new Response(null, { status: 503 });
  };

  try {
    await loadHomePageCatalog(new AbortController().signal, {
      gamesLoaded: () => {},
      gamesFailed: () => {},
      categoriesLoaded: () => {},
      categoriesFailed: () => {},
      collectionsLoaded: () => {},
      collectionsFailed: () => {},
    });

    assert.deepEqual([...calls.entries()].sort(), [
      ["/api/v1/categories", 2],
      ["/api/v1/collections?withGames=true", 2],
      ["/api/v1/games?limit=24", 2],
    ]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("homepage abort prevents stale callbacks and deferred collections", async () => {
  const originalFetch = globalThis.fetch;
  const calls: string[] = [];
  globalThis.fetch = async (input, init) => {
    calls.push(String(input));
    return new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true });
    });
  };

  const controller = new AbortController();
  const updates: string[] = [];
  const loading = loadHomePageCatalog(controller.signal, {
    gamesLoaded: () => updates.push("games"),
    gamesFailed: () => updates.push("games-error"),
    categoriesLoaded: () => updates.push("categories"),
    categoriesFailed: () => updates.push("categories-error"),
    collectionsLoaded: () => updates.push("collections"),
    collectionsFailed: () => updates.push("collections-error"),
  });

  try {
    controller.abort();
    await loading;
    assert.deepEqual(calls, ["/api/v1/games?limit=24", "/api/v1/categories"]);
    assert.deepEqual(updates, []);
  } finally {
    controller.abort();
    globalThis.fetch = originalFetch;
  }
});
