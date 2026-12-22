/**
 * Seitenpakete für den Browser (ADR 0006, docs/19 Phase 2.3): Kopf, Seite(n) und nachgeladene Teilbäume samt
 * Abhängigkeitshülle aus dem gespeicherten Stand – dieselbe Quelle wie `/api/files/:id/document`.
 *
 *   GET  /api/files/:id/package?pages=<id>[,<id>…]&packed=1
 *   POST /api/files/:id/package   { pages?: string[], nodes?: string[], packed?: boolean }
 *
 * Quelle ist bei Ablage v2 (docs/19 Phase 2.2, storagev2.ts) das Manifest plus genau die Seitenteile, die Seite und
 * Hülle brauchen – das Volldokument wird dann nicht gelesen. Ohne v2: das bereits geladene Server-Dokument (falls
 * `DocumentService` es für diesen Stand hält), sonst das gespeicherte Client-Dokument, einmal je Stand eingelesen.
 * Kindindizes werden je Dokument gemerkt, Manifeste, entpackte Seiten-Blobs und geparste Teile (unveränderlich, je
 * Prüfsumme) sowie fertige Pakete (gzip) liegen in nach Bytes begrenzten LRU-Caches.
 */
import { createHash } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import type { FastifyReply, FastifyRequest } from "fastify";
import { buildChildIndex, packGlyphs, pagePackage, unpackGlyphs, type MoqliDocument, type Node, type NodeId, type PackageOptions, type PartialDocument } from "@moqli/model";
import { clientDocument } from "./documents.ts";
import { httpError } from "./access.ts";
import type { Services } from "./services.ts";
import type { FileStore } from "./storage.ts";
import { packageSource, type ManifestV2, type PageBlob, type V2PartData } from "./storagev2.ts";

/** Höchstzahl der IDs (Seiten plus Knoten) je Anfrage */
export const PACKAGE_MAX_IDS = 2000;

export interface PackageRequest { pages: string[]; nodes: string[]; packed: boolean }

/** Kindindex je Dokumentstand (Dokumentobjekte sind unveränderlich) */
const childIndexes = new WeakMap<MoqliDocument, Map<NodeId, Node[]>>();
function childrenOf(doc: MoqliDocument, known?: Map<NodeId, Node[]>): Map<NodeId, Node[]> {
  let c = childIndexes.get(doc);
  if (!c) { c = known ?? buildChildIndex(doc); childIndexes.set(doc, c); }
  return c;
}

export interface Source { doc: MoqliDocument; children: Map<NodeId, Node[]>; /** Knotenzahlen je Seite, wenn `doc` nur Teile enthält (v2) */ nodeCounts?: Record<NodeId, number> }

/** Kleiner LRU nach geschätzten Bytes */
class ByteLru<V> {
  private map = new Map<string, { v: V; bytes: number }>();
  private total = 0;
  constructor(private readonly budget: number) {}
  get(k: string): V | undefined {
    const e = this.map.get(k);
    if (e) { this.map.delete(k); this.map.set(k, e); }
    return e?.v;
  }
  set(k: string, v: V, bytes: number) {
    if (bytes > this.budget / 2) return;
    const old = this.map.get(k);
    if (old) { this.map.delete(k); this.total -= old.bytes; }
    this.map.set(k, { v, bytes });
    this.total += bytes;
    while (this.total > this.budget) {
      const [key, e] = this.map.entries().next().value!;
      this.map.delete(key);
      this.total -= e.bytes;
    }
  }
  clear() { this.map.clear(); this.total = 0; }
  get bytes() { return this.total; }
}

/** v2: Manifeste je (Datei, Version) */
const manifests = new Map<string, Promise<ManifestV2 | undefined>>();
const MANIFESTS_MAX = 8;
/** v2: entpackte Seiten-Blobs (außerhalb des JS-Heaps) und geparste Teile – je Prüfsumme unveränderlich */
const pageBlobs = new ByteLru<Promise<PageBlob>>(256 * 1024 * 1024);
const parts = new ByteLru<V2PartData>(256 * 1024 * 1024);

/** Manifest des aktuellen Stands je (Datei, Version), gemerkt (auch für livepages.ts) */
export function manifestFor(files: Pick<FileStore, "readManifest">, fileId: string, version: number): Promise<ManifestV2 | undefined> {
  const key = `${fileId}@${version}`;
  let p = manifests.get(key);
  if (p) { manifests.delete(key); manifests.set(key, p); return p; }
  p = files.readManifest(fileId);
  p.catch(() => manifests.delete(key));
  for (const k of [...manifests.keys()]) if (k.startsWith(`${fileId}@`)) manifests.delete(k);
  manifests.set(key, p);
  while (manifests.size > MANIFESTS_MAX) manifests.delete(manifests.keys().next().value!);
  return p;
}

/** Teil `qi` der Seite `pi` eines Manifests, gemerkt je Prüfsumme (auch für livepages.ts; Knoten nie verändern) */
export async function loadPart(files: Pick<FileStore, "readV2Page">, fileId: string, m: ManifestV2, pi: number, qi: number): Promise<V2PartData> {
  const sha = m.pages[pi]!.sha;
  const key = `${fileId}/${sha}:${qi}`;
  const hit = parts.get(key);
  if (hit) return hit;
  const bk = `${fileId}/${sha}`;
  let blob = pageBlobs.get(bk);
  if (!blob) {
    blob = files.readV2Page(fileId, sha);
    blob.catch(() => undefined);
    // Größe erst nach dem Laden bekannt: vorläufig klein eintragen, dann mit echter Größe
    pageBlobs.set(bk, blob, 1);
    void blob.then((b) => pageBlobs.set(bk, blob!, b.raw.length), () => undefined);
  }
  const b = await blob;
  const part = b.part(qi);
  parts.set(key, part, b.partBytes(qi));
  return part;
}

/** Quelle aus Ablage v2 (nur die nötigen Teile); undefined, wenn die Datei (noch) kein v2 hat */
export async function v2SourceFor(files: FileStore, fileId: string, version: number, r: Pick<PackageRequest, "pages" | "nodes">, opts: PackageOptions = {}): Promise<Source | undefined> {
  const m = await manifestFor(files, fileId, version);
  if (!m) return undefined;
  const { doc, nodeCounts } = await packageSource(m, (pi, qi) => loadPart(files, fileId, m, pi, qi), r.pages, r.nodes, opts);
  return { doc, children: buildChildIndex(doc), nodeCounts };
}

/** Eingelesene Client-Dokumente je (Datei, Version) – bewusst klein, große Dateien kosten Hunderte MB */
const PARSED_MAX = 2;
const parsed = new Map<string, Promise<MoqliDocument>>();

/** Gespeicherter Stand als ganzes Dokument samt Kindindex – geteilt mit den dateiweiten Abfragen (fileindex.ts) */
export async function sourceFor(s: Services, fileId: string, version: number): Promise<Source> {
  // schon geladen (Editor-Abfragen, MCP): keine zweite Kopie anlegen
  const loaded = await s.docs.peek(fileId)?.catch(() => undefined);
  if (loaded && loaded.meta.version === version) return { doc: loaded.document, children: childrenOf(loaded.document, loaded.children) };
  const key = `${fileId}@${version}`;
  let p = parsed.get(key);
  if (p) { parsed.delete(key); parsed.set(key, p); } else {
    p = (async () => {
      const gz = await s.files.readClientDocument(fileId);
      if (!gz) throw httpError(500, "Dokument fehlt im Speicher");
      // gepackte Glyphen auflösen (gleiche Folgen teilen sich ein Array); das Paket wird danach neu gepackt
      return unpackGlyphs(JSON.parse(gunzipSync(gz).toString("utf8")) as MoqliDocument);
    })();
    p.catch(() => parsed.delete(key));
    // ältere Stände derselben Datei sofort verwerfen
    for (const k of [...parsed.keys()]) if (k.startsWith(`${fileId}@`)) parsed.delete(k);
    parsed.set(key, p);
    while (parsed.size > PARSED_MAX) parsed.delete(parsed.keys().next().value!);
  }
  const doc = await p;
  return { doc, children: childrenOf(doc) };
}

/** Fertige Pakete (gzip) nach Bytes begrenzt */
const PACKAGE_CACHE_BYTES = 64 * 1024 * 1024;
const packages = new Map<string, Buffer>();
let packageBytes = 0;
function remember(key: string, gz: Buffer) {
  if (gz.length > PACKAGE_CACHE_BYTES / 4) return;
  const old = packages.get(key);
  if (old) { packages.delete(key); packageBytes -= old.length; }
  packages.set(key, gz);
  packageBytes += gz.length;
  while (packageBytes > PACKAGE_CACHE_BYTES) {
    const [k, v] = packages.entries().next().value!;
    packages.delete(k);
    packageBytes -= v.length;
  }
}
function recall(key: string): Buffer | undefined {
  const v = packages.get(key);
  if (v) { packages.delete(key); packages.set(key, v); }
  return v;
}

/** Caches leeren (Tests) */
export function clearPackageCaches() { parsed.clear(); packages.clear(); packageBytes = 0; manifests.clear(); pageBlobs.clear(); parts.clear(); }

const uniqSorted = (xs: string[]) => [...new Set(xs.filter(Boolean))].sort();

/** Anfrage prüfen: höchstens PACKAGE_MAX_IDS IDs */
export function packageRequest(pages: string[] | undefined, nodes: string[] | undefined, packed: boolean): PackageRequest {
  const p = uniqSorted(pages ?? []), n = uniqSorted(nodes ?? []);
  if (p.length + n.length > PACKAGE_MAX_IDS) throw httpError(400, `Zu viele IDs: höchstens ${PACKAGE_MAX_IDS} Seiten und Knoten je Anfrage (angefragt: ${p.length + n.length}).`);
  return { pages: p, nodes: n, packed };
}

/** Paket als gzip-JSON erzeugen (ohne Cache) */
export function buildPackage(src: Source, r: PackageRequest): Buffer {
  const { doc, children } = src;
  // nur echte Seiten (direkte Kinder der Wurzel); Unbekanntes wird ignoriert
  const pages = r.pages.filter((id) => { const n = doc.nodes[id]; return n?.type === "page" && n.parentId === doc.rootId; });
  const nodes = r.nodes.filter((id) => doc.nodes[id]);
  const pkg: PartialDocument = clientDocument(pagePackage(doc, children, pages, nodes));
  if (src.nodeCounts && pkg.partial) pkg.partial = { ...pkg.partial, nodeCounts: src.nodeCounts };
  return gzipSync(JSON.stringify(r.packed ? packGlyphs(pkg) : pkg));
}

/** Seitenpaket senden – Zugriff vorher prüfen (wie bei `sendClientDocument`) */
export async function sendPackage(s: Services, fileId: string, r: PackageRequest, req: FastifyRequest, reply: FastifyReply) {
  const meta = await s.files.get(fileId);
  const version = meta?.version ?? 0;
  const ids = createHash("sha1").update(JSON.stringify([r.pages, r.nodes])).digest("hex").slice(0, 16);
  const etag = `"pkg-${fileId}-${version}-${r.packed ? "p" : "u"}-${ids}"`;
  reply.header("etag", etag).header("cache-control", "private, no-cache");
  if (req.headers["if-none-match"] === etag) return reply.status(304).send();
  const key = `${fileId}@${version}|${r.packed ? "p" : "u"}|${r.pages.join(",")}|${r.nodes.join(",")}`;
  let gz = recall(key);
  if (!gz) {
    gz = buildPackage((await v2SourceFor(s.files, fileId, version, r)) ?? (await sourceFor(s, fileId, version)), r);
    remember(key, gz);
  }
  reply.header("vary", "Origin").header("content-type", "application/json").header("content-encoding", "gzip");
  return reply.send(gz);
}
