import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { test } from "node:test";
import {
  GamePackageError,
  MAX_SINGLE_HTML_BYTES,
  publishGamePackage,
  stageGamePackage,
  stageSingleHtmlPackage,
  unpublishGamePackage,
  validateSingleHtml,
} from "../src/game-assets.js";
import { LocalGameAssetStorage, type GameAssetStorage } from "../src/game-storage.js";

type ZipEntry = { name: string; content: string; mode?: number };

function crc32(content: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of content) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function createZip(entries: ZipEntry[]): Buffer {
  const localRecords: Buffer[] = [];
  const directoryRecords: Buffer[] = [];
  let offset = 0;
  for (const item of entries) {
    const name = Buffer.from(item.name, "utf8");
    const content = Buffer.from(item.content, "utf8");
    const checksum = crc32(content);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(content.length, 18);
    local.writeUInt32LE(content.length, 22);
    local.writeUInt16LE(name.length, 26);
    localRecords.push(local, name, content);

    const directory = Buffer.alloc(46);
    directory.writeUInt32LE(0x02014b50, 0);
    directory.writeUInt16LE(0x0314, 4);
    directory.writeUInt16LE(20, 6);
    directory.writeUInt32LE(checksum, 16);
    directory.writeUInt32LE(content.length, 20);
    directory.writeUInt32LE(content.length, 24);
    directory.writeUInt16LE(name.length, 28);
    directory.writeUInt32LE(((item.mode ?? 0) * 0x10000) >>> 0, 38);
    directory.writeUInt32LE(offset, 42);
    directoryRecords.push(directory, name);
    offset += local.length + name.length + content.length;
  }

  const centralDirectory = Buffer.concat(directoryRecords);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralDirectory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...localRecords, centralDirectory, end]);
}

function validEntries(): ZipEntry[] {
  return [
    { name: "playworks.json", content: JSON.stringify({ version: 1, entry: "index.html" }) },
    { name: "index.html", content: "<!doctype html><title>Game</title>" },
    { name: "game.js", content: "document.title = 'Game';" },
  ];
}

test("valid game packages stay staged until publish and never expose the manifest", async () => {
  const storageRoot = await mkdtemp(resolve(tmpdir(), "playworks-assets-"));
  const storage = new LocalGameAssetStorage(storageRoot);
  try {
    const staged = await stageGamePackage(createZip(validEntries()), storage);
    assert.match(staged.id, /^[0-9a-f-]{36}$/);
    assert.equal(staged.entryPath, `/packages/${staged.id}/index.html`);
    assert.equal(staged.manifest.files.length, 3);
    assert.equal(staged.contentHash.length, 64);
    await assert.rejects(readFile(resolve(storageRoot, "public", "packages", staged.id, "index.html")));

    await publishGamePackage(storage, staged.id);
    assert.equal(
      await readFile(resolve(storageRoot, "public", "packages", staged.id, "index.html"), "utf8"),
      "<!doctype html><title>Game</title>",
    );
    await assert.rejects(readFile(resolve(storageRoot, "public", "packages", staged.id, "playworks.json")));

    await unpublishGamePackage(storage, staged.id);
    assert.equal(
      await readFile(resolve(storageRoot, "staging", staged.id, "index.html"), "utf8"),
      "<!doctype html><title>Game</title>",
    );
  } finally {
    await rm(storageRoot, { recursive: true, force: true });
  }
});

test("game package validation rejects traversal, symlinks, and malformed manifests", async () => {
  const storageRoot = await mkdtemp(resolve(tmpdir(), "playworks-assets-"));
  const storage = new LocalGameAssetStorage(storageRoot);
  try {
    await assert.rejects(
      stageGamePackage(createZip([...validEntries(), { name: "../escape.js", content: "x" }]), storage),
      GamePackageError,
    );
    await assert.rejects(
      stageGamePackage(
        createZip(validEntries().map((entry) =>
          entry.name === "index.html" ? { ...entry, mode: 0o120777 } : entry,
        )),
        storage,
      ),
      GamePackageError,
    );
    await assert.rejects(
      stageGamePackage(
        createZip([{ name: "playworks.json", content: '{"version":2,"entry":"index.html"}' }, ...validEntries().slice(1)]),
        storage,
      ),
      GamePackageError,
    );
    await assert.rejects(readdir(resolve(storageRoot, "staging")));
  } finally {
    await rm(storageRoot, { recursive: true, force: true });
  }
});

test("storage failures remain operational errors and do not become validation errors", async () => {
  const error = new Error("storage unavailable");
  const storage: GameAssetStorage = {
    stagePackage: async () => { throw error; },
    publishPackage: async () => false,
    unpublishPackage: async () => {},
    discardStagedPackage: async () => {},
    getStagedObject: async () => null,
    getPublishedObject: async () => null,
  };
  await assert.rejects(
    stageGamePackage(createZip(validEntries()), storage),
    (actual: unknown) => actual === error,
  );
});

const validSingleHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Test Game</title>
  <style>body{margin:0;}</style>
</head>
<body>
  <canvas width="360" height="480"></canvas>
  <script>
    const lang = new URLSearchParams(location.search).get("lang") || "en";
    try { localStorage.setItem("pw_test", "1"); } catch {}
  </script>
</body>
</html>`;

test("valid single_html stages, publishes, and unpublishes cleanly", async () => {
  const storageRoot = await mkdtemp(resolve(tmpdir(), "playworks-single-"));
  const storage = new LocalGameAssetStorage(storageRoot);
  try {
    const staged = await stageSingleHtmlPackage(Buffer.from(validSingleHtml, "utf8"), storage);
    assert.match(staged.id, /^[0-9a-f-]{36}$/);
    assert.equal(staged.entryPath, `/single/${staged.id}/index.html`);
    assert.equal(staged.report.valid, true);
    assert.deepEqual(staged.report.errors, []);
    assert.deepEqual(staged.report.warnings, []);
    await assert.rejects(readFile(resolve(storageRoot, "public", "packages", staged.id, "index.html")));

    await publishGamePackage(storage, staged.id);
    assert.equal(
      await readFile(resolve(storageRoot, "public", "packages", staged.id, "index.html"), "utf8"),
      validSingleHtml,
    );

    await unpublishGamePackage(storage, staged.id);
    await assert.rejects(readFile(resolve(storageRoot, "public", "packages", staged.id, "index.html")));
    assert.equal(
      await readFile(resolve(storageRoot, "staging", staged.id, "index.html"), "utf8"),
      validSingleHtml,
    );
  } finally {
    await rm(storageRoot, { recursive: true, force: true });
  }
});

test("single_html validator rejects invalid UTF-8, oversized files, external resources, network APIs, and dangerous JS", async () => {
  const invalidUtf8 = validateSingleHtml(Buffer.from([0xff, 0xfe, 0x00]));
  assert.equal(invalidUtf8.valid, false);
  assert.equal(invalidUtf8.checks.utf8, false);

  const oversized = validateSingleHtml(Buffer.alloc(MAX_SINGLE_HTML_BYTES + 1, 0x20));
  assert.equal(oversized.valid, false);
  assert.equal(oversized.checks.sizeOk, false);

  const badCases = [
    validSingleHtml.replace("</head>", '<script src="https://evil.example/x.js"></script></head>'),
    validSingleHtml.replace("</head>", '<link rel="stylesheet" href="https://evil.example/x.css"></head>'),
    validSingleHtml.replace("margin:0;", "background:url(https://evil.example/a.png);"),
    validSingleHtml.replace("</script>", "fetch('/api/steal');</script>"),
    validSingleHtml.replace("</script>", "new XMLHttpRequest();</script>"),
    validSingleHtml.replace("</script>", "new WebSocket('wss://evil.example');</script>"),
    validSingleHtml.replace("</script>", "navigator.sendBeacon('/x');</script>"),
    validSingleHtml.replace("</script>", "eval('alert(1)');</script>"),
    validSingleHtml.replace("</script>", "new Function('return 1')();</script>"),
    validSingleHtml.replace("</script>", "console.log(document.cookie);</script>"),
    validSingleHtml.replace("</script>", "window.top.location='https://evil.example';</script>"),
    validSingleHtml.replace("</script>", "window.parent.postMessage('x','*');</script>"),
    validSingleHtml.replace("</body>", '<iframe src="x"></iframe></body>'),
    validSingleHtml.replace("</body>", '<object data="x"></object></body>'),
    validSingleHtml.replace("</body>", '<embed src="x"></body>'),
    validSingleHtml.replace("</head>", '<script src=https://evil.example/unquoted.js></script></head>'),
    validSingleHtml.replace("</head>", '<link rel=stylesheet href=https://evil.example/unquoted.css></head>'),
    validSingleHtml.replace("</head>", '<meta http-equiv="refresh" content="0;url=https://evil.example"></head>'),
    validSingleHtml.replace("</script>", 'window["fetch"]("/steal");</script>'),
    validSingleHtml.replace("</script>", 'globalThis["eval"]("1");</script>'),
    validSingleHtml.replace("</script>", 'document["cookie"];</script>'),
  ];

  const storageRoot = await mkdtemp(resolve(tmpdir(), "playworks-single-bad-"));
  const storage = new LocalGameAssetStorage(storageRoot);
  try {
    for (const html of badCases) {
      const report = validateSingleHtml(Buffer.from(html, "utf8"));
      assert.equal(report.valid, false);
      assert.ok(report.errors.length > 0);
      await assert.rejects(
        stageSingleHtmlPackage(Buffer.from(html, "utf8"), storage),
        (error: unknown) => error instanceof GamePackageError && error.report?.valid === false,
      );
    }
  } finally {
    await rm(storageRoot, { recursive: true, force: true });
  }
});
