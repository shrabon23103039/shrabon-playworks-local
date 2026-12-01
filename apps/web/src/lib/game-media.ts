const COVER_SLUGS = new Set([
  "aam-storm",
  "bazaar-stack",
  "bengal-tiger-run",
  "boli-blast",
  "boli-khela-brawl",
  "carrom-challenge",
  "chai-chaos",
  "chand-putt",
  "firefly-trail",
  "ghuri-sky",
  "gully-cricket",
  "kabaddi-dash",
  "lathi-khela",
  "meteor-dash",
  "monsoon-net",
  "neon-rickshaw-rush",
  "nouka-baich",
  "nouka-drift",
  "orbit-memory",
  "orbit-pulse",
  "star-blaster",
  "truck-art-rush",
]);

const PREVIEW_VIDEO_SLUGS = new Set([
  "aam-storm",
  "bazaar-stack",
  "bengal-tiger-run",
  "boli-blast",
  "boli-khela-brawl",
  "carrom-challenge",
  "chai-chaos",
  "chand-putt",
  "firefly-trail",
  "ghuri-sky",
  "gully-cricket",
  "kabaddi-dash",
  "lathi-khela",
  "monsoon-net",
  "neon-rickshaw-rush",
  "nouka-baich",
  "nouka-drift",
  "orbit-pulse",
  "star-blaster",
  "truck-art-rush",
]);

/** Returns the static cover image path for a game slug when available locally. */
export function getGameCoverPath(slug: string, thumbnailPath?: string | null): string | null {
  if (thumbnailPath && thumbnailPath.startsWith("/") && !thumbnailPath.startsWith("//")) return thumbnailPath;
  return COVER_SLUGS.has(slug) ? `/media/covers/${slug}.png` : null;
}

/** Returns the muted MP4/WebM gameplay preview path from DB upload or static slug map. */
export function getGamePreviewVideoPath(
  slug: string,
  previewVideoPath?: string | null,
): string | null {
  if (previewVideoPath && previewVideoPath.startsWith("/") && !previewVideoPath.startsWith("//")) return previewVideoPath;
  return PREVIEW_VIDEO_SLUGS.has(slug) ? `/media/previews/${slug}.webm` : null;
}
