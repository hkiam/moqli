/**
 * Objektspeicher für große Daten (Quelldateien, Bilder, Vorschaubilder, später Snapshots und Backups).
 * Lokal im Dateisystem oder in einem S3-kompatiblen Speicher (SeaweedFS, MinIO, Garage, AWS, Azure über Gateway).
 */
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { dirname, join, normalize, relative, sep } from "node:path";
import { DeleteObjectsCommand, GetObjectCommand, HeadBucketCommand, CreateBucketCommand, ListObjectsV2Command, PutObjectCommand, S3Client, NoSuchKey } from "@aws-sdk/client-s3";

export interface BlobStore {
  kind: "fs" | "s3";
  put(key: string, bytes: Uint8Array, contentType?: string): Promise<void>;
  get(key: string): Promise<Uint8Array | undefined>;
  /** Löscht alle Objekte unter einem Präfix (z. B. "files/<id>/"). */
  removePrefix(prefix: string): Promise<void>;
  /** Alle Schlüssel unter einem Präfix (für Backups). */
  list(prefix: string): AsyncIterable<string>;
  /** Schlüssel mit Größe in Bytes (für die Speicherübersicht). */
  sizes(prefix: string): AsyncIterable<{ key: string; size: number }>;
}

const KEY = /^[a-z0-9][a-z0-9/._-]*$/i;
/** temporäre Dateien atomarer Schreibvorgänge (FsBlobStore.put) */
const TMP = /\.\d+\.[0-9a-f]{12}\.tmp$/;
function checkKey(key: string) {
  if (!KEY.test(key) || key.includes("..")) throw new Error(`Ungültiger Objektschlüssel: ${key}`);
}

export class FsBlobStore implements BlobStore {
  readonly kind = "fs";
  constructor(private readonly root: string) {}
  private path(key: string) { checkKey(key); return normalize(join(this.root, key)); }
  async put(key: string, bytes: Uint8Array) {
    const p = this.path(key);
    await mkdir(dirname(p), { recursive: true });
    // atomar: erst in eine temporäre Datei, dann umbenennen – sonst lesen gleichzeitige Leser halb geschriebene Objekte
    // („unexpected end of file“ beim Entpacken, z. B. das bei jedem Speichern überschriebene Manifest der Ablage v2)
    const tmp = `${p}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
    try {
      await writeFile(tmp, bytes);
      await rename(tmp, p);
    } catch (e) {
      await rm(tmp, { force: true }).catch(() => {});
      throw e;
    }
  }
  async get(key: string) {
    const p = this.path(key);
    return existsSync(p) ? new Uint8Array(await readFile(p)) : undefined;
  }
  async removePrefix(prefix: string) {
    await rm(this.path(prefix), { recursive: true, force: true });
  }
  async *list(prefix: string): AsyncIterable<string> {
    const dir = this.path(prefix);
    if (!existsSync(dir)) return;
    const entries = await readdir(dir, { recursive: true, withFileTypes: true });
    const keys = entries.filter((e) => e.isFile() && !TMP.test(e.name)).map((e) => relative(this.root, join(e.parentPath, e.name)).split(sep).join("/"));
    yield* keys.sort();
  }
  async *sizes(prefix: string): AsyncIterable<{ key: string; size: number }> {
    for await (const key of this.list(prefix)) {
      const st = await stat(this.path(key)).catch(() => undefined);
      if (st) yield { key, size: st.size };
    }
  }
}

export interface S3Options { endpoint?: string; region: string; bucket: string; accessKeyId?: string; secretAccessKey?: string; forcePathStyle: boolean }

export class S3BlobStore implements BlobStore {
  readonly kind = "s3";
  private readonly s3: S3Client;
  constructor(private readonly opts: S3Options) {
    this.s3 = new S3Client({
      region: opts.region,
      forcePathStyle: opts.forcePathStyle,
      ...(opts.endpoint ? { endpoint: opts.endpoint } : {}),
      ...(opts.accessKeyId && opts.secretAccessKey ? { credentials: { accessKeyId: opts.accessKeyId, secretAccessKey: opts.secretAccessKey } } : {}),
    });
  }
  /** Legt den Bucket an, falls er fehlt (praktisch für Docker Compose). */
  async ensureBucket() {
    try { await this.s3.send(new HeadBucketCommand({ Bucket: this.opts.bucket })); }
    catch { await this.s3.send(new CreateBucketCommand({ Bucket: this.opts.bucket })); }
  }
  async put(key: string, bytes: Uint8Array, contentType?: string) {
    checkKey(key);
    await this.s3.send(new PutObjectCommand({ Bucket: this.opts.bucket, Key: key, Body: bytes, ...(contentType ? { ContentType: contentType } : {}) }));
  }
  async get(key: string) {
    checkKey(key);
    try {
      const r = await this.s3.send(new GetObjectCommand({ Bucket: this.opts.bucket, Key: key }));
      return r.Body ? await r.Body.transformToByteArray() : undefined;
    } catch (e) {
      if (e instanceof NoSuchKey || (e as { name?: string }).name === "NoSuchKey") return undefined;
      throw e;
    }
  }
  async removePrefix(prefix: string) {
    checkKey(prefix);
    let token: string | undefined;
    do {
      const list = await this.s3.send(new ListObjectsV2Command({ Bucket: this.opts.bucket, Prefix: prefix, ContinuationToken: token }));
      const keys = (list.Contents ?? []).flatMap((o) => (o.Key ? [{ Key: o.Key }] : []));
      if (keys.length) await this.s3.send(new DeleteObjectsCommand({ Bucket: this.opts.bucket, Delete: { Objects: keys } }));
      token = list.IsTruncated ? list.NextContinuationToken : undefined;
    } while (token);
  }
  async *list(prefix: string): AsyncIterable<string> {
    checkKey(prefix);
    let token: string | undefined;
    do {
      const list = await this.s3.send(new ListObjectsV2Command({ Bucket: this.opts.bucket, Prefix: prefix, ContinuationToken: token }));
      for (const o of list.Contents ?? []) if (o.Key) yield o.Key;
      token = list.IsTruncated ? list.NextContinuationToken : undefined;
    } while (token);
  }
  async *sizes(prefix: string): AsyncIterable<{ key: string; size: number }> {
    checkKey(prefix);
    let token: string | undefined;
    do {
      const list = await this.s3.send(new ListObjectsV2Command({ Bucket: this.opts.bucket, Prefix: prefix, ContinuationToken: token }));
      for (const o of list.Contents ?? []) if (o.Key) yield { key: o.Key, size: o.Size ?? 0 };
      token = list.IsTruncated ? list.NextContinuationToken : undefined;
    } while (token);
  }
}

/** Öffnet den konfigurierten Objektspeicher (S3 oder <dataDir>/blobs). */
export async function openBlobStore(s3: S3Options | undefined, dataDir: string): Promise<BlobStore> {
  if (!s3) return new FsBlobStore(join(dataDir, "blobs"));
  const store = new S3BlobStore(s3);
  await store.ensureBucket();
  return store;
}
