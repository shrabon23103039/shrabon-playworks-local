import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { getGameCoverPath, getGamePreviewVideoPath } from "../src/lib/game-media";

const webPublicDir = resolve(import.meta.dirname, "../public");

test("getGameCoverPath resolves local static cover assets for all 20 imported games and built-ins", () => {
  const expectedSlugs = [
    "neon-rickshaw-rush",
    "ghuri-sky",
    "nouka-drift",
    "orbit-pulse",
    "firefly-trail",
    "gully-cricket",
    "carrom-challenge",
    "kabaddi-dash",
    "chand-putt",
    "bazaar-stack",
    "star-blaster",
    "monsoon-net",
    "chai-chaos",
    "boli-blast",
    "aam-storm",
    "boli-khela-brawl",
    "truck-art-rush",
    "bengal-tiger-run",
    "lathi-khela",
    "nouka-baich",
    "meteor-dash",
    "orbit-memory",
  ];

  for (const slug of expectedSlugs) {
    const coverPath = getGameCoverPath(slug);
    assert.equal(coverPath, `/media/covers/${slug}.png`);
    assert.equal(existsSync(resolve(webPublicDir, coverPath.slice(1))), true, `Missing cover for ${slug}`);
  }
  assert.equal(getGameCoverPath("unknown-slug"), null);
  assert.equal(getGameCoverPath("unknown-slug", "/custom/thumb.png"), "/custom/thumb.png");
});

test("getGamePreviewVideoPath resolves recorded WebM previews for all 20 imported games", () => {
  const previewSlugs = [
    "neon-rickshaw-rush",
    "ghuri-sky",
    "nouka-drift",
    "orbit-pulse",
    "firefly-trail",
    "gully-cricket",
    "carrom-challenge",
    "kabaddi-dash",
    "chand-putt",
    "bazaar-stack",
    "star-blaster",
    "monsoon-net",
    "chai-chaos",
    "boli-blast",
    "aam-storm",
    "boli-khela-brawl",
    "truck-art-rush",
    "bengal-tiger-run",
    "lathi-khela",
    "nouka-baich",
  ];

  for (const slug of previewSlugs) {
    const previewPath = getGamePreviewVideoPath(slug);
    assert.equal(previewPath, `/media/previews/${slug}.webm`);
    assert.equal(existsSync(resolve(webPublicDir, previewPath.slice(1))), true, `Missing preview video for ${slug}`);
  }
  assert.equal(getGamePreviewVideoPath("unknown-slug"), null);
  assert.equal(getGamePreviewVideoPath("unknown-slug", null), null);
  assert.equal(getGamePreviewVideoPath("unknown-slug", ""), null);
  assert.equal(
    getGamePreviewVideoPath("unknown-slug", "/preview-videos/abc/preview.mp4"),
    "/preview-videos/abc/preview.mp4",
  );
  assert.equal(
    getGamePreviewVideoPath("neon-rickshaw-rush", "/preview-videos/abc/custom.webm"),
    "/preview-videos/abc/custom.webm",
  );
  assert.equal(
    getGamePreviewVideoPath("neon-rickshaw-rush", null),
    "/media/previews/neon-rickshaw-rush.webm",
  );
  assert.equal(getGameCoverPath("unknown-slug", "//evil.example/cover.png"), null);
  assert.equal(getGamePreviewVideoPath("unknown-slug", "//evil.example/video.webm"), null);
  assert.equal(getGameCoverPath("neon-rickshaw-rush", "//evil.example/cover.png"), "/media/covers/neon-rickshaw-rush.png");
});
