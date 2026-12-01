import {
  CopyObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { createReadStream } from "node:fs";
import { cp, mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { extname, join, relative, resolve, sep } from "node:path";
import { Readable } from "node:stream";

const PACKAGE_ID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const MIME_TYPES: Readonly<Record<string, string>> = {
  ".avif": "image/avif",
  ".css": "text/css; charset=utf-8",
  ".gif": "image/gif",
  ".html": "text/html; charset=utf-8",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".m4a": "audio/mp4",
  ".mp3": "audio/mpeg",
  ".mp4": "video/mp4",
  ".ogg": "audio/ogg",
  ".png": "image/png",
  ".ttf": "font/ttf",
  ".wav": "audio/wav",
  ".webm": "video/webm",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

export type GameStorageFile = { path: string; size: number };
export type StoredGameObject = { body: Buffer; contentType: string };
export type ByteRangeRequest = { start: number; end: number };
export type StoredGameObjectStream = {
  contentType: string;
  totalSize: number;
  range?: ByteRangeRequest;
  stream?: Readable;
  body?: Buffer;
};

export interface GameAssetStorage {
  stagePackage(id: string, sourceDirectory: string, files: GameStorageFile[]): Promise<void>;
  publishPackage(id: string): Promise<boolean>;
  unpublishPackage(id: string): Promise<void>;
  discardStagedPackage(id: string): Promise<void>;
  getStagedObject(id: string, path: string): Promise<StoredGameObject | null>;
  getPublishedObject(id: string, path: string): Promise<StoredGameObject | null>;
  statStagedObject?(id: string, path: string): Promise<{ contentType: string; size: number } | null>;
  openStagedObjectStream?(
    id: string,
    path: string,
    range?: ByteRangeRequest,
    knownInfo?: { contentType: string; size: number },
  ): Promise<StoredGameObjectStream | null>;
  statPublishedObject?(id: string, path: string): Promise<{ contentType: string; size: number } | null>;
  openPublishedObjectStream?(
    id: string,
    path: string,
    range?: ByteRangeRequest,
    knownInfo?: { contentType: string; size: number },
  ): Promise<StoredGameObjectStream | null>;
  ensureStagedFromPublished?(id: string, path: string): Promise<boolean>;
}

function assertPackageId(id: string): void {
  if (!PACKAGE_ID.test(id)) throw new Error("Invalid game package id");
}

function safeRelativePath(value: string): string {
  const segments = value.split("/");
  if (
    !value ||
    value.includes("\\") ||
    value.includes("\0") ||
    value !== value.normalize("NFC") ||
    segments.some((segment) =>
      !segment ||
      segment === "." ||
      segment === ".." ||
      segment.startsWith(".") ||
      segment.endsWith(".") ||
      segment.endsWith(" ") ||
      segment.includes(":"),
    )
  ) {
    throw new Error("Invalid game package object path");
  }
  return segments.join("/");
}

export function gameAssetContentType(path: string): string {
  const contentType = MIME_TYPES[extname(path).toLowerCase()];
  if (!contentType) throw new Error("Unsupported game package content type");
  return contentType;
}

async function listLocalFiles(root: string): Promise<string[]> {
  const files: string[] = [];
  async function visit(directory: string): Promise<void> {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) await visit(path);
      else if (entry.isFile()) files.push(relative(root, path).split(sep).join("/"));
      else throw new Error("Unsupported file in staged game package");
    }
  }
  await visit(root);
  return files;
}

function isMissingFile(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}

function isMissingObject(error: unknown): boolean {
  return typeof error === "object" &&
    error !== null &&
    "$metadata" in error &&
    typeof error.$metadata === "object" &&
    error.$metadata !== null &&
    "httpStatusCode" in error.$metadata &&
    error.$metadata.httpStatusCode === 404;
}

export class LocalGameAssetStorage implements GameAssetStorage {
  private readonly root: string;

  constructor(root: string) {
    this.root = resolve(root);
  }

  private stagedPath(id: string): string {
    assertPackageId(id);
    return resolve(this.root, "staging", id);
  }

  private publishedPath(id: string): string {
    assertPackageId(id);
    return resolve(this.root, "public", "packages", id);
  }

  private objectPath(root: string, path: string): string {
    const safePath = safeRelativePath(path);
    const candidate = resolve(root, ...safePath.split("/"));
    if (!candidate.startsWith(`${root}${sep}`)) throw new Error("Invalid game package object path");
    return candidate;
  }

  async stagePackage(id: string, sourceDirectory: string, files: GameStorageFile[]): Promise<void> {
    const target = this.stagedPath(id);
    await mkdir(resolve(target, ".."), { recursive: true });
    await mkdir(target, { recursive: false });
    try {
      for (const file of files) {
        const path = this.objectPath(target, file.path);
        await mkdir(resolve(path, ".."), { recursive: true });
        const body = await readFile(this.objectPath(sourceDirectory, file.path));
        if (body.length !== file.size) throw new Error("Staged game file size changed during storage");
        await writeFile(path, body, { flag: "wx" });
      }
    } catch (error) {
      await rm(target, { recursive: true, force: true });
      throw error;
    }
  }

  async publishPackage(id: string): Promise<boolean> {
    const staged = this.stagedPath(id);
    const published = this.publishedPath(id);
    const files = (await listLocalFiles(staged)).filter((path) => path !== "playworks.json");
    if (files.length === 0) throw new Error("Staged game package is empty");
    try {
      await stat(published);
      return false;
    } catch (error) {
      if (!isMissingFile(error)) throw error;
    }

    await mkdir(resolve(published, ".."), { recursive: true });
    try {
      await mkdir(published, { recursive: false });
      for (const file of files) {
        const source = this.objectPath(staged, file);
        const destination = this.objectPath(published, file);
        await mkdir(resolve(destination, ".."), { recursive: true });
        await cp(source, destination, { errorOnExist: true, force: false });
      }
      return true;
    } catch (error) {
      await rm(published, { recursive: true, force: true });
      throw error;
    }
  }

  async unpublishPackage(id: string): Promise<void> {
    await rm(this.publishedPath(id), { recursive: true, force: true });
  }

  async discardStagedPackage(id: string): Promise<void> {
    await rm(this.stagedPath(id), { recursive: true, force: true });
  }

  async getStagedObject(id: string, path: string): Promise<StoredGameObject | null> {
    return this.readObject(this.stagedPath(id), path);
  }

  async getPublishedObject(id: string, path: string): Promise<StoredGameObject | null> {
    return this.readObject(this.publishedPath(id), path);
  }

  async statStagedObject(
    id: string,
    path: string,
  ): Promise<{ contentType: string; size: number } | null> {
    return this.statAtRoot(this.stagedPath(id), path);
  }

  async openStagedObjectStream(
    id: string,
    path: string,
    range?: ByteRangeRequest,
  ): Promise<StoredGameObjectStream | null> {
    return this.openStreamAtRoot(this.stagedPath(id), path, range);
  }

  async statPublishedObject(
    id: string,
    path: string,
  ): Promise<{ contentType: string; size: number } | null> {
    return this.statAtRoot(this.publishedPath(id), path);
  }

  async openPublishedObjectStream(
    id: string,
    path: string,
    range?: ByteRangeRequest,
  ): Promise<StoredGameObjectStream | null> {
    return this.openStreamAtRoot(this.publishedPath(id), path, range);
  }

  async ensureStagedFromPublished(id: string, path: string): Promise<boolean> {
    const safePath = safeRelativePath(path);
    const stagedFile = this.objectPath(this.stagedPath(id), safePath);
    try {
      const existing = await stat(stagedFile);
      if (existing.isFile()) return true;
    } catch (error) {
      if (!isMissingFile(error)) throw error;
    }
    const publishedFile = this.objectPath(this.publishedPath(id), safePath);
    try {
      const info = await stat(publishedFile);
      if (!info.isFile()) return false;
      await mkdir(resolve(stagedFile, ".."), { recursive: true });
      await cp(publishedFile, stagedFile, { errorOnExist: false, force: true });
      return true;
    } catch (error) {
      if (isMissingFile(error)) return false;
      throw error;
    }
  }

  private async statAtRoot(
    root: string,
    path: string,
  ): Promise<{ contentType: string; size: number } | null> {
    const safePath = safeRelativePath(path);
    const fullPath = this.objectPath(root, safePath);
    try {
      const info = await stat(fullPath);
      if (!info.isFile()) return null;
      return { contentType: gameAssetContentType(safePath), size: info.size };
    } catch (error) {
      if (isMissingFile(error)) return null;
      throw error;
    }
  }

  private async openStreamAtRoot(
    root: string,
    path: string,
    range?: ByteRangeRequest,
  ): Promise<StoredGameObjectStream | null> {
    const safePath = safeRelativePath(path);
    const fullPath = this.objectPath(root, safePath);
    try {
      const info = await stat(fullPath);
      if (!info.isFile()) return null;
      const contentType = gameAssetContentType(safePath);
      const stream = range
        ? createReadStream(fullPath, { start: range.start, end: range.end })
        : createReadStream(fullPath);
      return {
        contentType,
        totalSize: info.size,
        ...(range ? { range } : {}),
        stream,
      };
    } catch (error) {
      if (isMissingFile(error)) return null;
      throw error;
    }
  }

  private async readObject(root: string, path: string): Promise<StoredGameObject | null> {
    const safePath = safeRelativePath(path);
    try {
      const body = await readFile(this.objectPath(root, safePath));
      return { body, contentType: gameAssetContentType(safePath) };
    } catch (error) {
      if (isMissingFile(error)) return null;
      throw error;
    }
  }
}

export type S3GameAssetStorageConfig = {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
};

export class S3GameAssetStorage implements GameAssetStorage {
  constructor(
    private readonly client: S3Client,
    private readonly bucket: string,
  ) {}

  async stagePackage(id: string, sourceDirectory: string, files: GameStorageFile[]): Promise<void> {
    assertPackageId(id);
    try {
      for (const file of files) {
        const path = safeRelativePath(file.path);
        const body = await readFile(resolve(sourceDirectory, ...path.split("/")));
        if (body.length !== file.size) throw new Error("Staged game file size changed during storage");
        await this.client.send(new PutObjectCommand({
          Bucket: this.bucket,
          Key: `staging/${id}/${path}`,
          Body: body,
          ContentLength: body.length,
          ContentType: gameAssetContentType(path),
          CacheControl: "private, no-store",
        }));
      }
    } catch (error) {
      await this.deletePrefix(`staging/${id}/`);
      throw error;
    }
  }

  async publishPackage(id: string): Promise<boolean> {
    assertPackageId(id);
    const stagedKeys = (await this.listKeys(`staging/${id}/`))
      .filter((key) => !key.endsWith("/playworks.json"));
    if (stagedKeys.length === 0) throw new Error("Staged game package is empty");
    const packagePrefix = `packages/${id}/`;
    const packageKeys = stagedKeys.map((key) => `${packagePrefix}${key.slice(`staging/${id}/`.length)}`);
    const existingKeys = await this.listKeys(packagePrefix);
    if (
      existingKeys.length === packageKeys.length &&
      packageKeys.every((key) => existingKeys.includes(key))
    ) return false;
    if (existingKeys.length > 0) await this.deleteKeys(existingKeys);

    try {
      for (const sourceKey of stagedKeys) {
        const relativePath = sourceKey.slice(`staging/${id}/`.length);
        const destinationKey = `${packagePrefix}${relativePath}`;
        await this.client.send(new CopyObjectCommand({
          Bucket: this.bucket,
          Key: destinationKey,
          CopySource: `/${encodeURIComponent(this.bucket)}/${sourceKey.split("/").map(encodeURIComponent).join("/")}`,
          MetadataDirective: "COPY",
        }));
      }
      return true;
    } catch (error) {
      await this.deletePrefix(`packages/${id}/`);
      throw error;
    }
  }

  async unpublishPackage(id: string): Promise<void> {
    assertPackageId(id);
    await this.deletePrefix(`packages/${id}/`);
  }

  async discardStagedPackage(id: string): Promise<void> {
    assertPackageId(id);
    await this.deletePrefix(`staging/${id}/`);
  }

  async getStagedObject(id: string, path: string): Promise<StoredGameObject | null> {
    return this.getObject(`staging/${id}/${safeRelativePath(path)}`, path);
  }

  async getPublishedObject(id: string, path: string): Promise<StoredGameObject | null> {
    return this.getObject(`packages/${id}/${safeRelativePath(path)}`, path);
  }

  async statStagedObject(
    id: string,
    path: string,
  ): Promise<{ contentType: string; size: number } | null> {
    const safePath = safeRelativePath(path);
    assertPackageId(id);
    return this.statKey(`staging/${id}/${safePath}`, safePath);
  }

  async openStagedObjectStream(
    id: string,
    path: string,
    range?: ByteRangeRequest,
    knownInfo?: { contentType: string; size: number },
  ): Promise<StoredGameObjectStream | null> {
    const safePath = safeRelativePath(path);
    assertPackageId(id);
    return this.openKeyStream(`staging/${id}/${safePath}`, safePath, range, knownInfo);
  }

  async statPublishedObject(
    id: string,
    path: string,
  ): Promise<{ contentType: string; size: number } | null> {
    const safePath = safeRelativePath(path);
    assertPackageId(id);
    return this.statKey(`packages/${id}/${safePath}`, safePath);
  }

  async openPublishedObjectStream(
    id: string,
    path: string,
    range?: ByteRangeRequest,
    knownInfo?: { contentType: string; size: number },
  ): Promise<StoredGameObjectStream | null> {
    const safePath = safeRelativePath(path);
    assertPackageId(id);
    return this.openKeyStream(`packages/${id}/${safePath}`, safePath, range, knownInfo);
  }

  async ensureStagedFromPublished(id: string, path: string): Promise<boolean> {
    const safePath = safeRelativePath(path);
    assertPackageId(id);
    const stagedKey = `staging/${id}/${safePath}`;
    const existing = await this.statKey(stagedKey, safePath);
    if (existing) return true;
    const publishedKey = `packages/${id}/${safePath}`;
    const published = await this.statKey(publishedKey, safePath);
    if (!published) return false;
    await this.client.send(new CopyObjectCommand({
      Bucket: this.bucket,
      Key: stagedKey,
      CopySource: `/${encodeURIComponent(this.bucket)}/${publishedKey.split("/").map(encodeURIComponent).join("/")}`,
      MetadataDirective: "COPY",
      CacheControl: "private, no-store",
    }));
    return true;
  }

  private async statKey(
    key: string,
    safePath: string,
  ): Promise<{ contentType: string; size: number } | null> {
    try {
      const head = await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      return {
        contentType: head.ContentType ?? gameAssetContentType(safePath),
        size: Number(head.ContentLength ?? 0),
      };
    } catch (error) {
      if (isMissingObject(error)) return null;
      throw error;
    }
  }

  private async openKeyStream(
    key: string,
    safePath: string,
    range?: ByteRangeRequest,
    knownInfo?: { contentType: string; size: number },
  ): Promise<StoredGameObjectStream | null> {
    const info = knownInfo ?? await this.statKey(key, safePath);
    if (!info) return null;
    try {
      const result = await this.client.send(new GetObjectCommand({
        Bucket: this.bucket,
        Key: key,
        ...(range ? { Range: `bytes=${range.start}-${range.end}` } : {}),
      }));
      if (!result.Body) throw new Error("Object storage returned an empty game asset");
      const stream = result.Body instanceof Readable
        ? result.Body
        : typeof (result.Body as { transformToWebStream?: unknown }).transformToWebStream === "function"
          ? Readable.fromWeb((result.Body as { transformToWebStream: () => Parameters<typeof Readable.fromWeb>[0] }).transformToWebStream())
          : Readable.from(Buffer.from(await result.Body.transformToByteArray()));
      return {
        contentType: result.ContentType ?? info.contentType,
        totalSize: info.size,
        ...(range ? { range } : {}),
        stream,
      };
    } catch (error) {
      if (isMissingObject(error)) return null;
      throw error;
    }
  }

  private async getObject(key: string, path: string): Promise<StoredGameObject | null> {
    assertPackageId(key.split("/")[1] ?? "");
    try {
      const result = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
      if (!result.Body) throw new Error("Object storage returned an empty game asset");
      return {
        body: Buffer.from(await result.Body.transformToByteArray()),
        contentType: result.ContentType ?? gameAssetContentType(path),
      };
    } catch (error) {
      if (isMissingObject(error)) return null;
      throw error;
    }
  }

  private async listKeys(prefix: string): Promise<string[]> {
    const keys: string[] = [];
    let continuationToken: string | undefined;
    do {
      const page = await this.client.send(new ListObjectsV2Command({
        Bucket: this.bucket,
        Prefix: prefix,
        ContinuationToken: continuationToken,
      }));
      keys.push(...(page.Contents ?? []).flatMap((object) => object.Key ? [object.Key] : []));
      continuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
      if (page.IsTruncated && !continuationToken) {
        throw new Error("Object storage returned an invalid continuation token");
      }
    } while (continuationToken);
    return keys;
  }

  private async deletePrefix(prefix: string): Promise<void> {
    await this.deleteKeys(await this.listKeys(prefix));
  }

  private async deleteKeys(keys: string[]): Promise<void> {
    for (let offset = 0; offset < keys.length; offset += 1000) {
      const result = await this.client.send(new DeleteObjectsCommand({
        Bucket: this.bucket,
        Delete: {
          Quiet: true,
          Objects: keys.slice(offset, offset + 1000).map((Key) => ({ Key })),
        },
      }));
      if ((result.Errors ?? []).length > 0) throw new Error("Object storage could not remove every game asset");
    }
  }
}

export function createS3GameAssetStorage(config: S3GameAssetStorageConfig): S3GameAssetStorage {
  return new S3GameAssetStorage(
    new S3Client({
      endpoint: config.endpoint,
      region: config.region,
      forcePathStyle: true,
      credentials: {
        accessKeyId: config.accessKeyId,
        secretAccessKey: config.secretAccessKey,
      },
    }),
    config.bucket,
  );
}
