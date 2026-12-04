import assert from "node:assert/strict";
import { test } from "node:test";
import {
  isSupportedEntryPath,
  resolveAdminPreviewPath,
  sandboxAttributesForEntry,
} from "../src/lib/player-sandbox";

const UUID = "123e4567-e89b-42d3-a456-426614174000";

test("sandboxAttributesForEntry grants allow-same-origin only for single_html entries", () => {
  assert.equal(sandboxAttributesForEntry(`/single/${UUID}/index.html`), "allow-scripts allow-same-origin");
  assert.equal(sandboxAttributesForEntry(`/packages/${UUID}/index.html`), "allow-scripts");
  assert.equal(sandboxAttributesForEntry("/games/meteor-dash/index.html"), "allow-scripts");
  assert.equal(sandboxAttributesForEntry("/games/orbit-memory/index.html"), "allow-scripts");
  assert.equal(sandboxAttributesForEntry("https://evil.example/index.html"), "allow-scripts");
});

test("isSupportedEntryPath accepts built-ins, packages, and single_html only", () => {
  assert.equal(isSupportedEntryPath("/games/meteor-dash/index.html"), true);
  assert.equal(isSupportedEntryPath("/games/orbit-memory/index.html"), true);
  assert.equal(isSupportedEntryPath(`/packages/${UUID}/index.html`), true);
  assert.equal(isSupportedEntryPath(`/single/${UUID}/index.html`), true);
  assert.equal(isSupportedEntryPath(`/single/${UUID}/other.js`), false);
  assert.equal(isSupportedEntryPath("../../admin/index.html"), false);
});

test("resolveAdminPreviewPath maps ZIP and single_html entries to scoped preview routes", () => {
  assert.equal(
    resolveAdminPreviewPath(`/packages/${UUID}/index.html`, "tok.sig"),
    `/preview/${UUID}/tok.sig/index.html`,
  );
  assert.equal(
    resolveAdminPreviewPath(`/single/${UUID}/index.html`, "tok.sig"),
    `/preview-single/${UUID}/tok.sig/index.html`,
  );
  assert.equal(resolveAdminPreviewPath(`/single/${UUID}/index.html`), undefined);
  assert.equal(resolveAdminPreviewPath("/games/meteor-dash/index.html"), "/games/meteor-dash/index.html");
});
