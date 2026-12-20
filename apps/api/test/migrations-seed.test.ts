import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const testDir = dirname(fileURLToPath(import.meta.url));
const migration003 = readFileSync(
  resolve(testDir, "../migrations/003_portal_catalog_and_single_html.sql"),
  "utf8",
);
const seedScript = readFileSync(
  resolve(testDir, "../src/scripts/seed.ts"),
  "utf8",
);

test("migration 003 extends catalog, single_html, and preserves existing constraints", () => {
  assert.match(migration003, /ALTER TABLE categories/i);
  assert.match(migration003, /CREATE TABLE IF NOT EXISTS tags/i);
  assert.match(migration003, /CREATE TABLE IF NOT EXISTS game_tags/i);
  assert.match(migration003, /CREATE TABLE IF NOT EXISTS collections/i);
  assert.match(migration003, /CREATE TABLE IF NOT EXISTS collection_games/i);
  assert.match(migration003, /ALTER TABLE games[\s\S]*package_type/i);
  assert.match(migration003, /ALTER TABLE game_assets[\s\S]*validation_report/i);
  assert.match(migration003, /CHECK \(file_count BETWEEN 1 AND 500\)/i);
  assert.equal(/DROP TABLE|TRUNCATE/i.test(migration003), false);
});

test("seed script defines 8 categories, 5 collections, and preserves built-in drafts", () => {
  for (const slug of ["action", "arcade", "racing", "sports", "puzzle", "casual", "skill", "board"]) {
    assert.match(seedScript, new RegExp(`slug:\\s*"${slug}"`));
  }
  for (const col of ["made-in-bangladesh", "quick-play", "intense", "chill", "space-zone"]) {
    assert.match(seedScript, new RegExp(`slug:\\s*"${col}"`));
  }
  assert.match(seedScript, /meteor-dash/);
  assert.match(seedScript, /orbit-memory/);
  assert.match(seedScript, /ON CONFLICT \(slug\) DO NOTHING/);
  assert.equal(/status\s*=\s*'published'/.test(seedScript), false);
});
