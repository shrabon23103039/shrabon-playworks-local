import assert from "node:assert/strict";
import { test } from "node:test";
import { buildSitemap } from "../src/app/sitemap";

test("buildSitemap includes static routes and dynamically fetched published games only", async () => {
  const requests: string[] = [];
  const fakeFetch: typeof fetch = async (input) => {
    const url = String(input);
    requests.push(url);
    return new Response(
      JSON.stringify({
        games: [
          { slug: "meteor-dash", publishedAt: "2026-11-28T10:00:00.000Z" },
          { slug: "carrom-challenge", publishedAt: "2026-11-28T11:00:00.000Z" },
          { slug: "../invalid-slug" },
        ],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };

  const entries = await buildSitemap({
    siteOrigin: "https://example.workers.dev",
    apiOrigin: "https://api.example.com",
    fetchImpl: fakeFetch,
  });

  assert.equal(requests.length, 1);
  assert.equal(requests[0], "https://api.example.com/api/v1/games?page=1&limit=48");
  const urls = entries.map((entry) => entry.url);
  assert.equal(urls.includes("https://example.workers.dev"), true);
  assert.equal(urls.includes("https://example.workers.dev/games"), true);
  assert.equal(urls.includes("https://example.workers.dev/collections/space-zone"), true);
  assert.equal(urls.includes("https://example.workers.dev/games/meteor-dash"), true);
  assert.equal(urls.includes("https://example.workers.dev/games/carrom-challenge"), true);
  assert.equal(urls.some((url) => url.includes("invalid-slug") || url.includes("/studio-")), false);
});

test("buildSitemap falls back cleanly to static routes when API fetch fails", async () => {
  const failingFetch: typeof fetch = async () => {
    throw new Error("Network unavailable");
  };

  const entries = await buildSitemap({
    siteOrigin: "https://example.workers.dev",
    apiOrigin: "https://api.example.com",
    fetchImpl: failingFetch,
  });

  assert.equal(entries.length, 10);
  assert.equal(entries[0]?.url, "https://example.workers.dev");
});
