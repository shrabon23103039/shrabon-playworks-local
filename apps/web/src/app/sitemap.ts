import type { MetadataRoute } from "next";

export const dynamic = "force-dynamic";

type SitemapGameItem = {
  slug?: unknown;
  publishedAt?: unknown;
};

type BuildSitemapOptions = {
  siteOrigin?: string;
  apiOrigin?: string;
  fetchImpl?: typeof fetch;
};

const STATIC_PATHS = [
  "",
  "/games",
  "/contact",
  "/privacy",
  "/terms",
  "/collections/made-in-bangladesh",
  "/collections/quick-play",
  "/collections/intense",
  "/collections/chill",
  "/collections/space-zone",
];

/**
 * Builds the public sitemap with static routes, collection pages, and
 * dynamically fetched published game pages. Falls back to static entries
 * if the API is temporarily unavailable.
 */
export async function buildSitemap(options: BuildSitemapOptions = {}): Promise<MetadataRoute.Sitemap> {
  const siteOrigin = (
    options.siteOrigin ??
    process.env.NEXT_PUBLIC_SITE_ORIGIN ??
    "https://shrabon-playworks-web.otp-bridge.workers.dev"
  ).replace(/\/+$/, "");
  const apiOrigin = (
    options.apiOrigin ??
    process.env.API_INTERNAL_ORIGIN ??
    "http://localhost:4000"
  ).replace(/\/+$/, "");
  const fetchImpl = options.fetchImpl ?? fetch;

  const entries: MetadataRoute.Sitemap = STATIC_PATHS.map((path) => ({
    url: `${siteOrigin}${path}`,
    changeFrequency: "weekly",
    priority: path === "" ? 1.0 : 0.7,
  }));

  const seenSlugs = new Set<string>();
  const pageSize = 48;
  try {
    for (let page = 1; page <= 20; page += 1) {
      const response = await fetchImpl(`${apiOrigin}/api/v1/games?page=${page}&limit=${pageSize}`, {
        cache: "no-store",
        signal: AbortSignal.timeout(3000),
      });
      if (!response.ok) break;
      const payload = (await response.json()) as { games?: SitemapGameItem[] };
      const games = Array.isArray(payload.games) ? payload.games : [];
      for (const game of games) {
        if (typeof game.slug !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(game.slug)) continue;
        if (seenSlugs.has(game.slug)) continue;
        seenSlugs.add(game.slug);
        const lastModified =
          typeof game.publishedAt === "string" && !Number.isNaN(Date.parse(game.publishedAt))
            ? new Date(game.publishedAt)
            : undefined;
        entries.push({
          url: `${siteOrigin}/games/${game.slug}`,
          ...(lastModified ? { lastModified } : {}),
          changeFrequency: "weekly",
          priority: 0.8,
        });
      }
      if (games.length < pageSize) break;
    }
  } catch {
    // Graceful fallback to static + collection routes when API is unreachable.
  }

  return entries;
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  return buildSitemap();
}
