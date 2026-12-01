import { createHash, randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { extname, isAbsolute, join, resolve, sep } from "node:path";
import { tmpdir } from "node:os";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { z } from "zod";
import yauzl from "yauzl";
import type { GameAssetStorage, GameStorageFile } from "./game-storage.js";

export const MAX_GAME_ARCHIVE_BYTES = 15 * 1024 * 1024;
export const MAX_SINGLE_HTML_BYTES = 1024 * 1024;
export const MAX_EXPANDED_BYTES = 50 * 1024 * 1024;
export const MAX_FILES = 500;
export const MAX_FILE_BYTES = 25 * 1024 * 1024;
const MAX_COMPRESSION_RATIO = 200;
const MIN_RATIO_BASE_BYTES = 1024 * 1024;
export const SAFE_EXTENSIONS = new Set([
  ".avif", ".css", ".gif", ".html", ".jpeg", ".jpg", ".js", ".json",
  ".m4a", ".mp3", ".mp4", ".ogg", ".png", ".ttf", ".wav", ".webm",
  ".webp", ".woff", ".woff2",
]);
export const IGNORED_DOCUMENTATION_EXTENSIONS = new Set([".md", ".txt"]);
const PackageManifest = z.object({
  version: z.literal(1),
  entry: z.literal("index.html"),
}).strict();

export class GamePackageError extends Error {
  constructor(
    message: string,
    readonly report?: SingleHtmlValidationReport,
  ) {
    super(message);
    this.name = "GamePackageError";
  }
}

export type SingleHtmlValidationReport = {
  valid: boolean;
  errors: string[];
  warnings: string[];
  bytes: number;
  sha256: string;
  checks: {
    utf8: boolean;
    sizeOk: boolean;
    doctypeOrHtml: boolean;
    viewport: boolean;
    zeroExternalNetwork: boolean;
    safeApis: boolean;
    hasLangHandling: boolean;
    hasLocalStorageTryCatch: boolean;
    hasCanvas: boolean;
  };
};

export type StagedSingleHtmlPackage = {
  id: string;
  entryPath: string;
  contentHash: string;
  size: number;
  report: SingleHtmlValidationReport;
};

export type StagedGamePackage = {
  id: string;
  entryPath: string;
  contentHash: string;
  compressedSize: number;
  expandedSize: number;
  manifest: {
    version: 1;
    entry: "index.html";
    files: Array<{ path: string; size: number; sha256: string }>;
  };
};

function checkedArchivePath(fileName: string): { path: string; directory: boolean; ignoredDoc: boolean } {
  const directory = fileName.endsWith("/");
  const candidate = directory ? fileName.slice(0, -1) : fileName;
  const segments = candidate.split("/");
  if (
    !candidate ||
    candidate.length > 240 ||
    candidate.includes("\\") ||
    candidate.includes(":") ||
    candidate.includes("\0") ||
    /[\u0000-\u001f\u007f]/.test(candidate) ||
    candidate.startsWith("/") ||
    /^[a-zA-Z]:/.test(candidate) ||
    isAbsolute(candidate) ||
    candidate !== candidate.normalize("NFC") ||
    segments.some((segment) =>
      !segment ||
      segment === "." ||
      segment === ".." ||
      segment.startsWith(".") ||
      segment.endsWith(".") ||
      segment.endsWith(" ") ||
      segment.length > 100 ||
      /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(segment),
    )
  ) {
    throw new GamePackageError("The archive contains an unsafe path.");
  }
  const normalized = segments.join("/");
  if (normalized !== candidate) {
    throw new GamePackageError("The archive contains an unsupported file path.");
  }
  if (!directory) {
    const ext = extname(candidate).toLowerCase();
    if (IGNORED_DOCUMENTATION_EXTENSIONS.has(ext)) {
      return { path: normalized, directory, ignoredDoc: true };
    }
    if (!SAFE_EXTENSIONS.has(ext)) {
      throw new GamePackageError(`Unsupported file "${candidate}" (${ext || "no extension"}).`);
    }
  }
  return { path: normalized, directory, ignoredDoc: false };
}

function ensureWithin(root: string, candidate: string): void {
  const relative = candidate.slice(root.length);
  if (candidate !== root && !relative.startsWith(sep)) {
    throw new GamePackageError("The archive contains an unsafe path.");
  }
}

export async function stageGamePackage(
  archive: Buffer,
  storage: GameAssetStorage,
): Promise<StagedGamePackage> {
  if (!archive.length || archive.length > MAX_GAME_ARCHIVE_BYTES) {
    throw new GamePackageError("The ZIP package must be between 1 byte and 15 MiB.");
  }

  const temporaryDirectory = await mkdtemp(join(tmpdir(), "playworks-incoming-"));
  const id = randomUUID();
  const extractedFiles: Array<GameStorageFile & { sha256: string }> = [];
  const seenPaths = new Set<string>();
  let expandedSize = 0;
  let entriesSeen = 0;
  let staged: StagedGamePackage;

  try {
    const zip = await yauzl.fromBufferPromise(archive, {
      lazyEntries: true,
      decodeStrings: true,
      strictFileNames: true,
      validateEntrySizes: true,
    });
    try {
      for await (const entry of zip.eachEntry()) {
        entriesSeen += 1;
        if (entriesSeen > MAX_FILES * 2) {
          throw new GamePackageError("The ZIP package contains too many entries.");
        }
        const { path, directory, ignoredDoc } = checkedArchivePath(entry.fileName);
        const foldedPath = path.toLowerCase();
        if (seenPaths.has(foldedPath)) {
          throw new GamePackageError("The ZIP package contains duplicate paths.");
        }
        seenPaths.add(foldedPath);
        const fileType = (entry.externalFileAttributes >>> 16) & 0xf000;
        if (
          entry.isEncrypted() ||
          (fileType !== 0 && fileType !== 0x8000 && fileType !== 0x4000) ||
          (fileType === 0x4000 && !directory) ||
          (fileType === 0x8000 && directory)
        ) {
          throw new GamePackageError("The ZIP package contains an unsupported entry.");
        }

        const outputPath = resolve(temporaryDirectory, ...path.split("/"));
        ensureWithin(temporaryDirectory, outputPath);
        if (directory) {
          await mkdir(outputPath, { recursive: true });
          continue;
        }
        if (extractedFiles.length >= MAX_FILES) {
          throw new GamePackageError("The ZIP package contains too many files.");
        }

        if (
          !Number.isSafeInteger(entry.uncompressedSize) ||
          entry.uncompressedSize < 0 ||
          entry.uncompressedSize > MAX_FILE_BYTES ||
          !Number.isSafeInteger(entry.compressedSize) ||
          entry.compressedSize < 0
        ) {
          throw new GamePackageError("The ZIP package contains an invalid or oversized file.");
        }
        expandedSize += entry.uncompressedSize;
        if (expandedSize > MAX_EXPANDED_BYTES) {
          throw new GamePackageError("The expanded ZIP package exceeds 50 MiB.");
        }
        if (
          entry.uncompressedSize >
          Math.max(MIN_RATIO_BASE_BYTES, entry.compressedSize * MAX_COMPRESSION_RATIO)
        ) {
          throw new GamePackageError("The ZIP package exceeds the allowed compression ratio.");
        }
        if (ignoredDoc) continue;

        await mkdir(resolve(outputPath, ".."), { recursive: true });
        const fileHash = createHash("sha256");
        let actualSize = 0;
        const sizeGuard = new Transform({
          transform(chunk: Buffer, _encoding, callback) {
            actualSize += chunk.length;
            if (actualSize > entry.uncompressedSize || actualSize > MAX_FILE_BYTES) {
              callback(new GamePackageError("The ZIP package file exceeds its declared size."));
              return;
            }
            fileHash.update(chunk);
            callback(null, chunk);
          },
        });
        const source = await zip.openReadStreamPromise(entry);
        await pipeline(source, sizeGuard, createWriteStream(outputPath, { flags: "wx" }));
        if (actualSize !== entry.uncompressedSize) {
          throw new GamePackageError("The ZIP package file size does not match its directory.");
        }
        extractedFiles.push({ path, size: actualSize, sha256: fileHash.digest("hex") });
      }
    } finally {
      zip.close();
    }

    if (!extractedFiles.some((file) => file.path === "index.html")) {
      throw new GamePackageError("The ZIP package must contain a root index.html entry.");
    }
    const manifestBytes = await readFile(resolve(temporaryDirectory, "playworks.json"));
    if (manifestBytes.length > 4096) {
      throw new GamePackageError("The game manifest is too large.");
    }
    let manifestInput: unknown;
    try {
      manifestInput = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(manifestBytes));
    } catch {
      throw new GamePackageError("The game manifest is malformed.");
    }
    const parsedManifest = PackageManifest.safeParse(manifestInput);
    if (!parsedManifest.success) {
      throw new GamePackageError("The game manifest must declare version 1 and index.html.");
    }
    const entry = await stat(resolve(temporaryDirectory, parsedManifest.data.entry));
    if (!entry.isFile()) {
      throw new GamePackageError("The game manifest entry must be a regular file.");
    }

    staged = {
      id,
      entryPath: `/packages/${id}/index.html`,
      contentHash: createHash("sha256").update(archive).digest("hex"),
      compressedSize: archive.length,
      expandedSize,
      manifest: {
        ...parsedManifest.data,
        files: extractedFiles.sort((left, right) => left.path.localeCompare(right.path)),
      },
    };
  } catch (error) {
    await rm(temporaryDirectory, { recursive: true, force: true });
    if (error instanceof GamePackageError) throw error;
    throw new GamePackageError("The ZIP package could not be validated.");
  }

  try {
    await storage.stagePackage(id, temporaryDirectory, extractedFiles);
    return staged;
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
}

export async function publishGamePackage(storage: GameAssetStorage, id: string): Promise<boolean> {
  return storage.publishPackage(id);
}

export async function unpublishGamePackage(storage: GameAssetStorage, id: string): Promise<void> {
  await storage.unpublishPackage(id);
}

export async function discardStagedGamePackage(storage: GameAssetStorage, id: string): Promise<void> {
  await storage.discardStagedPackage(id);
}

const SINGLE_HTML_EXTERNAL_PATTERNS: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /\bsrc\s*=\s*(?:["']\s*(?:https?:|\/\/)|(?:https?:|\/\/))/i, label: "External src URL is not allowed." },
  { pattern: /\bhref\s*=\s*(?:["']\s*(?:https?:|\/\/)|(?:https?:|\/\/))/i, label: "External href URL is not allowed." },
  { pattern: /url\(\s*["']?\s*(?:https?:|\/\/)/i, label: "External CSS url() is not allowed." },
  { pattern: /@import\b/i, label: "CSS @import is not allowed." },
  { pattern: /<meta[^>]+http-equiv\s*=\s*["']?\s*refresh\b/i, label: "Meta refresh redirect is not allowed." },
  { pattern: /\bfetch\s*\(/, label: "fetch() is not allowed." },
  { pattern: /\bXMLHttpRequest\b/, label: "XMLHttpRequest is not allowed." },
  { pattern: /\bWebSocket\b/, label: "WebSocket is not allowed." },
  { pattern: /navigator\.sendBeacon\b/, label: "navigator.sendBeacon is not allowed." },
  { pattern: /\bimport\s*\(/, label: "Dynamic import() is not allowed." },
  {
    pattern: /(?:window|globalThis|self|top|parent)\s*\[\s*["'`](?:fetch|XMLHttpRequest|WebSocket|sendBeacon)["'`]\s*\]/,
    label: "Computed network API access is not allowed.",
  },
];

const SINGLE_HTML_DANGEROUS_PATTERNS: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /<iframe\b/i, label: "Nested <iframe> elements are not allowed." },
  { pattern: /<object\b/i, label: "<object> elements are not allowed." },
  { pattern: /<embed\b/i, label: "<embed> elements are not allowed." },
  { pattern: /<form\b/i, label: "<form> elements are not allowed." },
  { pattern: /\beval\s*\(/, label: "eval() is not allowed." },
  { pattern: /new\s+Function\s*\(/, label: "new Function() is not allowed." },
  { pattern: /document\.cookie\b/, label: "document.cookie access is not allowed." },
  { pattern: /window\.top\b/, label: "window.top access is not allowed." },
  { pattern: /window\.parent\b/, label: "window.parent access is not allowed." },
  { pattern: /parent\.postMessage\b/, label: "parent.postMessage is not allowed." },
  {
    pattern: /(?:window|globalThis|self|top|parent)\s*\[\s*["'`](?:eval|Function|top|parent|document)["'`]\s*\]/,
    label: "Computed dangerous API access is not allowed.",
  },
  {
    pattern: /document\s*\[\s*["'`]cookie["'`]\s*\]/,
    label: "Computed document.cookie access is not allowed.",
  },
];

export function validateSingleHtml(htmlBytes: Buffer): SingleHtmlValidationReport {
  const bytes = htmlBytes.length;
  const sha256 = createHash("sha256").update(htmlBytes).digest("hex");
  const errors: string[] = [];
  const warnings: string[] = [];

  const sizeOk = bytes >= 1 && bytes <= MAX_SINGLE_HTML_BYTES;
  if (!sizeOk) {
    errors.push("The HTML game file must be between 1 byte and 1 MiB.");
  }

  let utf8 = true;
  let text = "";
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(htmlBytes);
    if (text.includes("\0")) {
      utf8 = false;
      errors.push("The HTML game file contains null bytes.");
    }
  } catch {
    utf8 = false;
    errors.push("The HTML game file must be valid UTF-8.");
  }

  const doctypeOrHtml = utf8 && /^\s*(<!doctype\s+html\b|<html\b)/i.test(text);
  if (utf8 && !doctypeOrHtml) {
    errors.push("The HTML game file must begin with <!doctype html> or <html>.");
  }

  const viewport = utf8 && /<meta[^>]+name\s*=\s*["']viewport["']/i.test(text);
  if (utf8 && !viewport) {
    errors.push("The HTML game file must include a <meta name=\"viewport\"> tag.");
  }

  let zeroExternalNetwork = true;
  let safeApis = true;
  if (utf8) {
    for (const rule of SINGLE_HTML_EXTERNAL_PATTERNS) {
      if (rule.pattern.test(text)) {
        zeroExternalNetwork = false;
        errors.push(rule.label);
      }
    }
    for (const rule of SINGLE_HTML_DANGEROUS_PATTERNS) {
      if (rule.pattern.test(text)) {
        safeApis = false;
        errors.push(rule.label);
      }
    }
  }

  const hasLangHandling = utf8 && (/URLSearchParams/i.test(text) || /\blang\b/i.test(text));
  if (utf8 && !hasLangHandling) {
    warnings.push("No ?lang parameter handling detected.");
  }

  const hasLocalStorageTryCatch = utf8 && /try\s*\{[\s\S]*?localStorage[\s\S]*?\}\s*catch/i.test(text);
  if (utf8 && !hasLocalStorageTryCatch) {
    warnings.push("No try/catch around localStorage detected.");
  }

  const hasCanvas = utf8 && /<canvas\b/i.test(text);
  if (utf8 && !hasCanvas) {
    warnings.push("No <canvas> element detected.");
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    bytes,
    sha256,
    checks: {
      utf8,
      sizeOk,
      doctypeOrHtml,
      viewport,
      zeroExternalNetwork,
      safeApis,
      hasLangHandling,
      hasLocalStorageTryCatch,
      hasCanvas,
    },
  };
}

export async function stageSingleHtmlPackage(
  htmlBytes: Buffer,
  storage: GameAssetStorage,
): Promise<StagedSingleHtmlPackage> {
  const report = validateSingleHtml(htmlBytes);
  if (!report.valid) {
    throw new GamePackageError(report.errors[0] ?? "The HTML game file failed validation.", report);
  }

  const id = randomUUID();
  const temporaryDirectory = await mkdtemp(join(tmpdir(), "playworks-single-"));
  try {
    await writeFile(resolve(temporaryDirectory, "index.html"), htmlBytes, { flag: "wx" });
    await storage.stagePackage(id, temporaryDirectory, [{ path: "index.html", size: htmlBytes.length }]);
    return {
      id,
      entryPath: `/single/${id}/index.html`,
      contentHash: report.sha256,
      size: htmlBytes.length,
      report,
    };
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
}

export type DetectedGameCandidate = {
  rootPath: string;
  suggestedSlug: string;
  suggestedTitle: string;
  entryHtml: string;
  hasManifest: boolean;
  manifestMetadata: Record<string, unknown> | null;
  fileCount: number;
  totalSize: number;
  jsFiles: string[];
  cssFiles: string[];
  assetFiles: string[];
  thumbnailCandidates: string[];
  gifPreviewCandidates: string[];
  videoPreviewCandidates: string[];
  errors: string[];
  warnings: string[];
  valid: boolean;
};

export type ZipInspectionResult = {
  archiveSize: number;
  estimatedExpandedSize: number;
  totalFiles: number;
  ambiguousStructure: boolean;
  allHtmlPaths: string[];
  candidateRoots: string[];
  games: DetectedGameCandidate[];
  warnings: string[];
};

function slugifyCandidate(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64) || "untitled-game";
}

function titleFromSlugOrPath(value: string): string {
  const leaf = value.split("/").filter(Boolean).pop() ?? value;
  const cleaned = leaf.replace(/[-_]+/g, " ").trim();
  if (!cleaned) return "Untitled Game";
  return cleaned.replace(/\b\w/g, (ch) => ch.toUpperCase());
}

async function readStreamCapped(source: NodeJS.ReadableStream, maxBytes: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of source) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      throw new GamePackageError("Archive entry exceeds inspection limit.");
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

export async function inspectGameZipArchive(archive: Buffer): Promise<ZipInspectionResult> {
  if (!archive.length || archive.length > MAX_GAME_ARCHIVE_BYTES) {
    throw new GamePackageError("The ZIP package must be between 1 byte and 15 MiB.");
  }

  const entries: Array<{ path: string; size: number }> = [];
  const seenPaths = new Set<string>();
  const manifests = new Map<string, Record<string, unknown>>();
  const htmlTitles = new Map<string, string>();
  let estimatedExpandedSize = 0;
  let entriesSeen = 0;

  let zip: yauzl.ZipFile;
  try {
    zip = await yauzl.fromBufferPromise(archive, {
      lazyEntries: true,
      decodeStrings: true,
      strictFileNames: true,
      validateEntrySizes: true,
    });
  } catch {
    throw new GamePackageError("The uploaded file is not a valid ZIP archive.");
  }

  try {
    for await (const entry of zip.eachEntry()) {
      entriesSeen += 1;
      if (entriesSeen > MAX_FILES * 2) {
        throw new GamePackageError("The ZIP package contains too many entries.");
      }
      const { path, directory, ignoredDoc } = checkedArchivePath(entry.fileName);
      const folded = path.toLowerCase();
      if (seenPaths.has(folded)) {
        throw new GamePackageError("The ZIP package contains duplicate paths.");
      }
      seenPaths.add(folded);

      const fileType = (entry.externalFileAttributes >>> 16) & 0xf000;
      if (
        entry.isEncrypted() ||
        (fileType !== 0 && fileType !== 0x8000 && fileType !== 0x4000) ||
        (fileType === 0x4000 && !directory) ||
        (fileType === 0x8000 && directory)
      ) {
        throw new GamePackageError("The ZIP package contains an unsupported entry.");
      }
      if (directory) continue;
      if (entries.length >= MAX_FILES) {
        throw new GamePackageError("The ZIP package contains too many files.");
      }
      if (
        !Number.isSafeInteger(entry.uncompressedSize) ||
        entry.uncompressedSize < 0 ||
        entry.uncompressedSize > MAX_FILE_BYTES ||
        !Number.isSafeInteger(entry.compressedSize) ||
        entry.compressedSize < 0
      ) {
        throw new GamePackageError("The ZIP package contains an invalid or oversized file.");
      }
      estimatedExpandedSize += entry.uncompressedSize;
      if (estimatedExpandedSize > MAX_EXPANDED_BYTES) {
        throw new GamePackageError("The expanded ZIP package exceeds 50 MiB.");
      }
      if (
        entry.uncompressedSize >
        Math.max(MIN_RATIO_BASE_BYTES, entry.compressedSize * MAX_COMPRESSION_RATIO)
      ) {
        throw new GamePackageError("The ZIP package exceeds the allowed compression ratio.");
      }
      if (ignoredDoc) continue;

      entries.push({ path, size: entry.uncompressedSize });

      const lower = path.toLowerCase();
      if (lower === "playworks.json" || lower.endsWith("/playworks.json")) {
        if (entry.uncompressedSize <= 8192) {
          try {
            const stream = await zip.openReadStreamPromise(entry);
            const buf = await readStreamCapped(stream, 8192);
            const parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(buf));
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
              manifests.set(path, parsed as Record<string, unknown>);
            }
          } catch {
            // Malformed manifest will be flagged per-game below
          }
        }
      } else if (lower === "index.html" || lower.endsWith("/index.html")) {
        if (entry.uncompressedSize <= 65536) {
          try {
            const stream = await zip.openReadStreamPromise(entry);
            const buf = await readStreamCapped(stream, 65536);
            const html = new TextDecoder("utf-8", { fatal: false }).decode(buf);
            const titleMatch = /<title[^>]*>([^<]{1,120})<\/title>/i.exec(html);
            if (titleMatch?.[1]) {
              htmlTitles.set(path, titleMatch[1].trim());
            }
          } catch {
            // Ignore title extraction error
          }
        }
      }
    }
  } catch (error) {
    if (error instanceof GamePackageError) throw error;
    throw new GamePackageError("The ZIP package contains an invalid or unreadable entry.");
  } finally {
    zip.close();
  }

  const allHtmlPaths = entries
    .filter((item) => item.path.toLowerCase().endsWith(".html"))
    .map((item) => item.path);

  const indexPaths = entries
    .filter((item) => item.path.toLowerCase() === "index.html" || item.path.toLowerCase().endsWith("/index.html"))
    .map((item) => item.path);

  const rawRoots = indexPaths.map((p) => {
    const idx = p.lastIndexOf("/");
    return idx === -1 ? "" : p.slice(0, idx);
  });

  // If root "" has an index.html AND playworks.json, treat "" as the sole game root
  // unless there are multiple sibling folders without a root index.html.
  const hasRootIndex = rawRoots.includes("");
  const nestedRoots = rawRoots.filter((r) => r !== "");
  let selectedRoots = rawRoots;
  let ambiguousStructure = false;

  if (hasRootIndex && nestedRoots.length > 0) {
    // Could be a single game with nested sub-pages OR ambiguous
    selectedRoots = [""];
    ambiguousStructure = true;
  } else if (rawRoots.length === 0) {
    ambiguousStructure = allHtmlPaths.length > 0;
  }

  const candidateRoots = Array.from(
    new Set([
      ...rawRoots,
      ...allHtmlPaths.map((p) => {
        const idx = p.lastIndexOf("/");
        return idx === -1 ? "" : p.slice(0, idx);
      }),
    ]),
  );

  const games: DetectedGameCandidate[] = selectedRoots.map((rootPath) => {
    const prefix = rootPath ? `${rootPath}/` : "";
    const gameFiles = entries
      .filter((item) => (rootPath === "" ? true : item.path.startsWith(prefix)))
      .map((item) => ({
        path: rootPath === "" ? item.path : item.path.slice(prefix.length),
        size: item.size,
      }));

    const manifestFullPath = `${prefix}playworks.json`;
    const manifestMetadata = manifests.get(manifestFullPath) ?? null;
    const indexFullPath = `${prefix}index.html`;
    const htmlTitle = htmlTitles.get(indexFullPath);

    const jsFiles = gameFiles.filter((f) => f.path.toLowerCase().endsWith(".js")).map((f) => f.path);
    const cssFiles = gameFiles.filter((f) => f.path.toLowerCase().endsWith(".css")).map((f) => f.path);
    const assetFiles = gameFiles
      .filter((f) => !/\.(html|js|css)$/i.test(f.path))
      .map((f) => f.path);

    const thumbnailCandidates = gameFiles
      .filter((f) => /\.(png|jpe?g|webp|avif)$/i.test(f.path))
      .map((f) => f.path)
      .sort((a, b) => {
        const score = (name: string) =>
          /(thumb|cover|icon|poster|banner|preview)/i.test(name) ? 0 : 1;
        return score(a) - score(b) || a.localeCompare(b);
      });
    const gifPreviewCandidates = gameFiles
      .filter((f) => /\.gif$/i.test(f.path))
      .map((f) => f.path);
    const videoPreviewCandidates = gameFiles
      .filter((f) => /\.(mp4|webm)$/i.test(f.path))
      .map((f) => f.path);

    const errors: string[] = [];
    const warnings: string[] = [];
    if (!gameFiles.some((f) => f.path === "index.html")) {
      errors.push("Missing index.html entry file.");
    }
    if (!manifestMetadata) {
      warnings.push("No playworks.json manifest found; a v1 manifest will be generated on import.");
    }
    if (thumbnailCandidates.length === 0) {
      warnings.push("No thumbnail image candidate detected.");
    }

    const metaTitle =
      typeof manifestMetadata?.title === "string"
        ? manifestMetadata.title
        : manifestMetadata?.title &&
            typeof manifestMetadata.title === "object" &&
            typeof (manifestMetadata.title as Record<string, unknown>).en === "string"
          ? ((manifestMetadata.title as Record<string, unknown>).en as string)
          : undefined;

    const metaSlug =
      typeof manifestMetadata?.slug === "string" ? manifestMetadata.slug : undefined;

    const suggestedTitle = metaTitle || htmlTitle || titleFromSlugOrPath(rootPath || "game");
    const suggestedSlug = slugifyCandidate(metaSlug || rootPath || suggestedTitle);

    return {
      rootPath,
      suggestedSlug,
      suggestedTitle,
      entryHtml: "index.html",
      hasManifest: manifestMetadata !== null,
      manifestMetadata,
      fileCount: gameFiles.length,
      totalSize: gameFiles.reduce((sum, f) => sum + f.size, 0),
      jsFiles,
      cssFiles,
      assetFiles,
      thumbnailCandidates,
      gifPreviewCandidates,
      videoPreviewCandidates,
      errors,
      warnings,
      valid: errors.length === 0,
    };
  });

  const warnings: string[] = [];
  if (games.length === 0) {
    warnings.push("No index.html entry point was automatically detected in this archive.");
  }
  if (ambiguousStructure) {
    warnings.push("Nested index.html files were found. Confirm the game root folder before importing.");
  }

  return {
    archiveSize: archive.length,
    estimatedExpandedSize,
    totalFiles: entries.length,
    ambiguousStructure,
    allHtmlPaths,
    candidateRoots,
    games,
    warnings,
  };
}

export async function stageGamePackageFromZip(
  archive: Buffer,
  storage: GameAssetStorage,
  options: { rootPath?: string; allowMissingManifest?: boolean } = {},
): Promise<StagedGamePackage> {
  if (!archive.length || archive.length > MAX_GAME_ARCHIVE_BYTES) {
    throw new GamePackageError("The ZIP package must be between 1 byte and 15 MiB.");
  }

  const rootPath = (options.rootPath ?? "").replace(/^\/+|\/+$/g, "");
  const prefix = rootPath ? `${rootPath}/` : "";
  const temporaryDirectory = await mkdtemp(join(tmpdir(), "playworks-incoming-"));
  const id = randomUUID();
  const extractedFiles: Array<GameStorageFile & { sha256: string }> = [];
  const seenPaths = new Set<string>();
  let expandedSize = 0;
  let entriesSeen = 0;
  let staged: StagedGamePackage;

  try {
    const zip = await yauzl.fromBufferPromise(archive, {
      lazyEntries: true,
      decodeStrings: true,
      strictFileNames: true,
      validateEntrySizes: true,
    });
    try {
      for await (const entry of zip.eachEntry()) {
        entriesSeen += 1;
        if (entriesSeen > MAX_FILES * 2) {
          throw new GamePackageError("The ZIP package contains too many entries.");
        }
        const { path: rawPath, directory, ignoredDoc } = checkedArchivePath(entry.fileName);
        if (prefix && !rawPath.startsWith(prefix)) {
          if (directory && rawPath === rootPath) continue;
          continue;
        }
        const path = prefix ? rawPath.slice(prefix.length) : rawPath;
        if (!path) continue;

        const foldedPath = path.toLowerCase();
        if (seenPaths.has(foldedPath)) {
          throw new GamePackageError("The ZIP package contains duplicate paths.");
        }
        seenPaths.add(foldedPath);
        const fileType = (entry.externalFileAttributes >>> 16) & 0xf000;
        if (
          entry.isEncrypted() ||
          (fileType !== 0 && fileType !== 0x8000 && fileType !== 0x4000) ||
          (fileType === 0x4000 && !directory) ||
          (fileType === 0x8000 && directory)
        ) {
          throw new GamePackageError("The ZIP package contains an unsupported entry.");
        }

        const outputPath = resolve(temporaryDirectory, ...path.split("/"));
        ensureWithin(temporaryDirectory, outputPath);
        if (directory) {
          await mkdir(outputPath, { recursive: true });
          continue;
        }
        if (extractedFiles.length >= MAX_FILES) {
          throw new GamePackageError("The ZIP package contains too many files.");
        }
        if (
          !Number.isSafeInteger(entry.uncompressedSize) ||
          entry.uncompressedSize < 0 ||
          entry.uncompressedSize > MAX_FILE_BYTES ||
          !Number.isSafeInteger(entry.compressedSize) ||
          entry.compressedSize < 0
        ) {
          throw new GamePackageError("The ZIP package contains an invalid or oversized file.");
        }
        expandedSize += entry.uncompressedSize;
        if (expandedSize > MAX_EXPANDED_BYTES) {
          throw new GamePackageError("The expanded ZIP package exceeds 50 MiB.");
        }
        if (
          entry.uncompressedSize >
          Math.max(MIN_RATIO_BASE_BYTES, entry.compressedSize * MAX_COMPRESSION_RATIO)
        ) {
          throw new GamePackageError("The ZIP package exceeds the allowed compression ratio.");
        }
        if (ignoredDoc) continue;

        await mkdir(resolve(outputPath, ".."), { recursive: true });
        const fileHash = createHash("sha256");
        let actualSize = 0;
        const sizeGuard = new Transform({
          transform(chunk: Buffer, _encoding, callback) {
            actualSize += chunk.length;
            if (actualSize > entry.uncompressedSize || actualSize > MAX_FILE_BYTES) {
              callback(new GamePackageError("The ZIP package file exceeds its declared size."));
              return;
            }
            fileHash.update(chunk);
            callback(null, chunk);
          },
        });
        const source = await zip.openReadStreamPromise(entry);
        await pipeline(source, sizeGuard, createWriteStream(outputPath, { flags: "wx" }));
        if (actualSize !== entry.uncompressedSize) {
          throw new GamePackageError("The ZIP package file size does not match its directory.");
        }
        extractedFiles.push({ path, size: actualSize, sha256: fileHash.digest("hex") });
      }
    } finally {
      zip.close();
    }

    if (!extractedFiles.some((file) => file.path === "index.html")) {
      throw new GamePackageError("The selected game folder must contain an index.html entry.");
    }

    let manifestData: { version: 1; entry: "index.html" } = { version: 1, entry: "index.html" };
    if (extractedFiles.some((file) => file.path === "playworks.json")) {
      const manifestBytes = await readFile(resolve(temporaryDirectory, "playworks.json"));
      if (manifestBytes.length > 4096) {
        throw new GamePackageError("The game manifest is too large.");
      }
      let manifestInput: unknown;
      try {
        manifestInput = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(manifestBytes));
      } catch {
        throw new GamePackageError("The game manifest is malformed.");
      }
      const parsedManifest = PackageManifest.safeParse(manifestInput);
      if (parsedManifest.success) {
        manifestData = parsedManifest.data;
      } else if (!options.allowMissingManifest) {
        throw new GamePackageError("The game manifest must declare version 1 and index.html.");
      }
    } else if (!options.allowMissingManifest) {
      throw new GamePackageError("The ZIP package must include a valid playworks.json manifest.");
    }

    const entryStat = await stat(resolve(temporaryDirectory, manifestData.entry));
    if (!entryStat.isFile()) {
      throw new GamePackageError("The game manifest entry must be a regular file.");
    }

    staged = {
      id,
      entryPath: `/packages/${id}/index.html`,
      contentHash: createHash("sha256").update(archive).digest("hex"),
      compressedSize: archive.length,
      expandedSize,
      manifest: {
        ...manifestData,
        files: extractedFiles.sort((left, right) => left.path.localeCompare(right.path)),
      },
    };
  } catch (error) {
    await rm(temporaryDirectory, { recursive: true, force: true });
    if (error instanceof GamePackageError) throw error;
    throw new GamePackageError("The ZIP package could not be validated.");
  }

  try {
    await storage.stagePackage(id, temporaryDirectory, extractedFiles);
    return staged;
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
}

export async function stageGameFiles(
  files: Array<{ path: string; data: Buffer }>,
  storage: GameAssetStorage,
): Promise<StagedGamePackage> {
  if (!files.length || files.length > MAX_FILES) {
    throw new GamePackageError("Upload between 1 and 500 game files.");
  }

  const temporaryDirectory = await mkdtemp(join(tmpdir(), "playworks-files-"));
  const id = randomUUID();
  const stagedFiles: Array<GameStorageFile & { sha256: string }> = [];
  const seenPaths = new Set<string>();
  const bundleHash = createHash("sha256");
  let expandedSize = 0;

  try {
    for (const item of files) {
      const { path, directory, ignoredDoc } = checkedArchivePath(item.path);
      if (directory) {
        throw new GamePackageError("Directories cannot be uploaded as file entries.");
      }
      if (ignoredDoc) continue;
      const folded = path.toLowerCase();
      if (seenPaths.has(folded)) {
        throw new GamePackageError("Duplicate file paths were provided.");
      }
      seenPaths.add(folded);
      if (item.data.length > MAX_FILE_BYTES) {
        throw new GamePackageError("A file exceeds the maximum allowed file size.");
      }
      expandedSize += item.data.length;
      if (expandedSize > MAX_EXPANDED_BYTES) {
        throw new GamePackageError("The total uploaded game size exceeds 50 MiB.");
      }

      const outputPath = resolve(temporaryDirectory, ...path.split("/"));
      ensureWithin(temporaryDirectory, outputPath);
      await mkdir(resolve(outputPath, ".."), { recursive: true });
      await writeFile(outputPath, item.data, { flag: "wx" });

      const sha256 = createHash("sha256").update(item.data).digest("hex");
      bundleHash.update(path);
      bundleHash.update(sha256);
      stagedFiles.push({ path, size: item.data.length, sha256 });
    }

    if (!stagedFiles.some((file) => file.path === "index.html")) {
      throw new GamePackageError("The uploaded game must contain a root index.html entry.");
    }

    const manifestFile = stagedFiles.some((file) => file.path === "playworks.json")
      ? null
      : Buffer.from(JSON.stringify({ version: 1, entry: "index.html" }, null, 2));
    if (manifestFile) {
      await writeFile(resolve(temporaryDirectory, "playworks.json"), manifestFile, { flag: "wx" });
      stagedFiles.push({
        path: "playworks.json",
        size: manifestFile.length,
        sha256: createHash("sha256").update(manifestFile).digest("hex"),
      });
    }

    const compressedSize = Math.min(expandedSize, MAX_GAME_ARCHIVE_BYTES);
    const staged: StagedGamePackage = {
      id,
      entryPath: `/packages/${id}/index.html`,
      contentHash: bundleHash.digest("hex"),
      compressedSize,
      expandedSize,
      manifest: {
        version: 1,
        entry: "index.html",
        files: stagedFiles.sort((left, right) => left.path.localeCompare(right.path)),
      },
    };

    await storage.stagePackage(id, temporaryDirectory, stagedFiles);
    return staged;
  } catch (error) {
    if (error instanceof GamePackageError) throw error;
    throw new GamePackageError("The uploaded game files could not be validated.");
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
}
