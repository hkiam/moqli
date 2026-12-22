/**
 * Neue Datei aus dem Live-Stand einer anderen, Seite für Seite (docs/19 Phase 4, Strang X): Branch anlegen und Ableitung
 * anlegen luden über `DocumentService.createFromDocument` das ganze gespeicherte Dokument samt Figma-Rohdaten als
 * Objekte (bei 100k Knoten ≈ 300 MB), serialisierten alles mehrfach und zerlegten es erneut. Liegt die Quelle in der
 * Ablage v2 (mit Vollform), entsteht die neue Datei hier stattdessen Seite für Seite:
 *
 *   - Seiten, die dem gespeicherten Stand gleichen (`LiveDocs.storedState`), werden nicht serialisiert: Ihr Seiten- und
 *     ext-Blob wird gepackt übernommen (inhaltsadressiert, dieselbe Prüfsumme), nur Index und benutzte Komponenten
 *     werden neu durchlaufen (`splitPages` mit `reuse`).
 *   - Geänderte Seiten werden zerlegt; ihre Figma-Rohdaten (`ext`) kommen wie bisher aus dem gespeicherten Stand der
 *     Quelle – gelesen nur aus den ext-Blobs der Seiten, auf denen die Knoten dort lagen.
 *   - Mit v1-Rückfall (`MOQLI_STORAGE_V1_COMPAT`) werden `document.json.gz`/`document.client.json.gz` gestreamt
 *     geschrieben (Knoten für Knoten in gzip, ext-Blobs nacheinander) bzw. unverändert übernommen, wenn sich nichts
 *     geändert hat.
 *
 * Ergebnis wie `createFromDocument` (Manifest, Blobs und v1-Objekte inhaltsgleich, Test `branch-x.test.ts`).
 * Ohne Ablage v2 bzw. ohne Vollform der Quelle (reine Figma-Datei) bleibt es beim bisherigen Weg.
 */
import { createGzip } from "node:zlib";
import { gzipSync } from "node:zlib";
import { glyphPacker, MODEL_VERSION, type MoqliDocument, type Node, type NodeId } from "@moqli/model";
import { computeDigest } from "./changes.ts";
import type { LiveDocs } from "./livedoc.ts";
import type { FileStore } from "./storage.ts";
import { clientNode, locationIndex, sha256, splitPages, type ManifestV2, type V2Page } from "./storagev2.ts";

/** Live-Stand samt unveränderten Seiten (gegenüber dem gespeicherten Stand) */
export interface LiveSnapshot { doc: MoqliDocument; clean?: { m: ManifestV2; pages: Set<NodeId> } }

/** Zähler für Tests und Messungen */
export const liveCopyStats = { copies: 0, pagesReused: 0, pagesWritten: 0, v1Streamed: 0, v1Copied: 0, fallbacks: 0 };

/** Dokument und unveränderte Seiten aus demselben Stand (gleiche Standmarke), sonst ohne Seitenangabe */
export async function liveSnapshot(live: Pick<LiveDocs, "document" | "storedState">, fileId: string): Promise<LiveSnapshot> {
  for (let i = 0; i < 3; i++) {
    const d = await live.document(fileId);
    const st = await live.storedState(fileId);
    if (!st) return { doc: d.doc };
    if (st.rev === d.rev && st.key === d.key) return { doc: d.doc, clean: { m: st.m, pages: st.clean } };
  }
  return { doc: (await live.document(fileId)).doc };
}

/** gzip mit Gegendruck: Text in Portionen hinein, gepackte Bytes am Ende */
class GzipSink {
  private readonly z = createGzip();
  private readonly out: Buffer[] = [];
  private buf: string[] = [];
  private len = 0;
  private readonly done: Promise<Buffer>;
  constructor() {
    this.z.on("data", (c: Buffer) => this.out.push(c));
    this.done = new Promise((resolve, reject) => { this.z.on("end", () => resolve(Buffer.concat(this.out))); this.z.on("error", reject); });
  }
  async write(s: string) {
    this.buf.push(s);
    this.len += s.length;
    if (this.len >= 1 << 20) await this.flush();
  }
  private async flush() {
    if (!this.len) return;
    const chunk = this.buf.join("");
    this.buf = []; this.len = 0;
    if (!this.z.write(chunk)) await new Promise<void>((r) => this.z.once("drain", () => r()));
  }
  async end(): Promise<Buffer> { await this.flush(); this.z.end(); return this.done; }
}

/** Figma-Rohdaten der Quelle je Knoten, gelesen aus den ext-Blobs ihrer gespeicherten Seiten (wenige zugleich gemerkt) */
class SavedExt {
  private readonly pageIdx: Map<NodeId, number>;
  private readonly loc: Map<NodeId, [number, number]>;
  private readonly cache = new Map<number, Record<NodeId, unknown>>();
  /**
   * Rohdaten der Seitenknoten selbst, gemerkt beim Lesen ihres Blobs: Seitenknoten stehen im Dokument vor allen
   * Seiteninhalten (Kopf) – ohne sie würde `streamV1` jeden Seiten-Blob für den Seitenknoten ein weiteres Mal lesen.
   */
  private readonly pageNodes = new Map<number, Node["ext"] | undefined>();
  constructor(private readonly files: FileStore, private readonly fromId: string, private readonly m: ManifestV2) {
    this.pageIdx = new Map(m.pages.map((p, i) => [p.id, i]));
    this.loc = locationIndex(m);
  }
  private async blob(pi: number): Promise<Record<NodeId, unknown>> {
    const hit = this.cache.get(pi);
    if (hit) { this.cache.delete(pi); this.cache.set(pi, hit); return hit; }
    const sha = pi < 0 ? this.m.ext : this.m.pages[pi]?.ext;
    const v = sha ? await this.files.readV2Ext(this.fromId, sha) : {};
    this.cache.set(pi, v);
    const page = this.m.pages[pi];
    if (page) this.pageNodes.set(pi, v[page.id] as Node["ext"] | undefined);
    while (this.cache.size > 3) this.cache.delete(this.cache.keys().next().value!);
    return v;
  }
  /** `ext.figma` des Knotens im gespeicherten Stand (wie `base.document.nodes[id]?.ext?.figma`) */
  async figma(id: NodeId): Promise<Record<string, unknown> | undefined> {
    const own = this.pageIdx.get(id);
    if (own !== undefined && this.pageNodes.has(own) && !this.cache.has(own)) {
      const e = this.pageNodes.get(own);
      if (e !== undefined) return e.figma;
    }
    const pi = own ?? this.loc.get(id)?.[0] ?? -1;
    let e = (await this.blob(pi))[id] as Node["ext"] | undefined;
    if (e === undefined && pi >= 0) e = (await this.blob(-1))[id] as Node["ext"] | undefined;
    return e?.figma;
  }
  /** Vollform des Knotens wie `createFromDocument`: Figma-Rohdaten der Quelle, darüber die des Live-Stands */
  async full(n: Node): Promise<Node> {
    const old = await this.figma(n.id);
    return old ? { ...n, ext: { ...n.ext, figma: { ...old, ...n.ext?.figma } } } : n;
  }
}

/**
 * Inhalt eines Manifests ohne die Schlüsselreihenfolge des Dokuments und ohne leere Kopf-Tabellen (der Live-Stand
 * setzt den Kopf in anderer Reihenfolge zusammen und lässt leere Tabellen weg – inhaltlich derselbe Stand)
 */
function manifestContent(m: ManifestV2): string {
  const { v1: _v1, keys: _k, head, ...rest } = m;
  const empty = (v: unknown) => !!v && typeof v === "object" && !Array.isArray(v) && !Object.keys(v).length;
  const h = Object.fromEntries(Object.entries(head).filter(([, v]) => v !== undefined && !empty(v)).sort(([a], [b]) => (a < b ? -1 : 1)));
  return JSON.stringify({ ...rest, head: h });
}

/**
 * Blobs der neuen Datei `toId` schreiben (Seiten, ext) und Manifest, Fingerabdruck und ggf. v1-Objekte liefern;
 * undefined, wenn die Quelle keine Ablage v2 mit Vollform hat (dann bisheriger Weg). `edited` ist der Live-Stand.
 */
export async function copyLiveDocument(files: FileStore, fromId: string, toId: string, snap: LiveSnapshot): Promise<{
  manifest: ManifestV2; digestGz: Uint8Array; v1?: { clientGz: Uint8Array; fullGz: Uint8Array }; document: MoqliDocument;
} | undefined> {
  if (!files.v2) { liveCopyStats.fallbacks++; return undefined; }
  const m0 = snap.clean?.m ?? (await files.readManifest(fromId));
  if (!m0 || !m0.native) { liveCopyStats.fallbacks++; return undefined; }
  const edited = snap.doc;
  // wie createFromDocument: Knoten in gleicher Reihenfolge, Modellversion aktuell
  const document: MoqliDocument = { ...edited, nodes: edited.nodes, modelVersion: MODEL_VERSION };
  const ext = new SavedExt(files, fromId, m0);
  const savedById = new Map(m0.pages.map((p) => [p.id, p]));
  const savedPages = new Set(m0.pages.map((p) => p.sha));
  const savedExts = new Set([...m0.pages.flatMap((p) => (p.ext ? [p.ext] : [])), ...(m0.ext ? [m0.ext] : [])]);
  const written = new Set<string>();
  const put = async (kind: "pages" | "ext", sha: string, bytes: () => Uint8Array) => {
    const k = `${kind}/${sha}`;
    if (written.has(k)) return;
    written.add(k);
    if ((kind === "pages" ? savedPages : savedExts).has(sha) && (await files.copyV2Gz(fromId, toId, kind, sha))) return;
    await files.putV2Gz(toId, kind, sha, gzipSync(bytes()));
  };
  /** ext-Datensatz in derselben Reihenfolge wie `splitDocument` mit Vollform */
  const extRecord = async (ids: NodeId[]) => {
    const rec: Record<NodeId, unknown> = {};
    for (const id of ids) {
      const n = document.nodes[id];
      if (!n) continue;
      const f = await ext.full(n);
      if (f.ext !== undefined) rec[id] = f.ext;
    }
    if (!Object.keys(rec).length) return undefined;
    const bytes = new TextEncoder().encode(JSON.stringify(rec));
    return { sha: sha256(bytes), bytes };
  };

  const clean = snap.clean?.pages;
  const it = splitPages(document, { ext: false }, (top) => (clean?.has(top.id) ? savedById.get(top.id) : undefined));
  let allReused = true;
  let r = it.next();
  while (!r.done) {
    const { page, blob, reused } = r.value;
    const saved = savedById.get(page.id);
    if (reused) {
      liveCopyStats.pagesReused++;
      await put("pages", page.sha, () => { throw new Error(`Seite ${page.id} fehlt in der Quelle`); });
      if (saved?.ext) { page.ext = saved.ext; await put("ext", saved.ext, () => { throw new Error(`Rohdaten der Seite ${page.id} fehlen in der Quelle`); }); }
    } else {
      allReused = false;
      liveCopyStats.pagesWritten++;
      await put("pages", page.sha, () => blob!.bytes);
      if (saved && saved.sha === page.sha) {
        // inhaltsgleich mit der gespeicherten Seite: dieselben Rohdaten
        if (saved.ext) { page.ext = saved.ext; await put("ext", saved.ext, () => { throw new Error(`Rohdaten der Seite ${page.id} fehlen in der Quelle`); }); }
      } else {
        const e = await extRecord([page.id, ...page.parts.flatMap((p) => p.ids)]);
        if (e) { page.ext = e.sha; await put("ext", e.sha, () => e.bytes); }
      }
    }
    r = it.next();
  }
  const manifest = r.value.manifest;
  manifest.native = true;
  const headExt = await extRecord([manifest.root.id, ...manifest.loose.map((n) => n.id)]);
  if (headExt) { manifest.ext = headExt.sha; await put("ext", headExt.sha, () => headExt.bytes); }

  // nichts geändert: genau der gespeicherte Stand der Quelle (Manifest, Fingerabdruck und v1-Objekte übernehmen)
  const unchanged = allReused && manifestContent(manifest) === manifestContent(m0);
  const { v1: _v1, ...clone } = m0;
  const out = unchanged ? clone : manifest;
  const savedDigest = unchanged ? await files.readRaw(fromId, "digest.json.gz") : undefined;
  const digestGz = savedDigest ?? gzipSync(JSON.stringify(computeDigest(document)));
  liveCopyStats.copies++;
  if (!files.v1Compat) return { manifest: out, digestGz, document };
  // v1-Rückfall: unverändert übernehmen, sonst gestreamt schreiben
  if (unchanged && m0.v1?.client && m0.v1.full) {
    const [c, f] = await Promise.all([files.readRaw(fromId, "document.client.json.gz"), files.readRaw(fromId, "document.json.gz")]);
    if (c && f && sha256(c) === m0.v1.client && sha256(f) === m0.v1.full) { liveCopyStats.v1Copied++; return { manifest: out, digestGz, v1: { clientGz: c, fullGz: f }, document }; }
  }
  liveCopyStats.v1Streamed++;
  return { manifest: out, digestGz, v1: await streamV1(document, ext), document };
}

/**
 * `document.json.gz` (Vollform) und `document.client.json.gz` (Client-Form, Glyphen gepackt) wie
 * `JSON.stringify(document)` bzw. `clientDocumentGz(document)`, aber Knoten für Knoten in gzip geschrieben.
 */
async function streamV1(document: MoqliDocument, ext: SavedExt): Promise<{ clientGz: Uint8Array; fullGz: Uint8Array }> {
  const nodes = document.nodes;
  // erster Durchlauf: Glyphenfolgen sammeln (Rohdaten ändern keine Glyphen)
  const packer = glyphPacker();
  for (const n of Object.values(nodes)) packer.pack(n);
  const full = new GzipSink(), client = new GzipSink();
  const keys = Object.keys(document);
  const head = async (sink: GzipSink, first: boolean, k: string): Promise<boolean> => {
    const v = (document as unknown as Record<string, unknown>)[k];
    if (v === undefined || typeof v === "function" || typeof v === "symbol") return first;
    await sink.write(`${first ? "" : ","}${JSON.stringify(k)}:${k === "nodes" ? "{" : JSON.stringify(v)}`);
    return false;
  };
  let ff = true, cf = true;
  if (packer.any) { await client.write(`{"glyphRuns":${JSON.stringify(packer.runs)}`); cf = false; } else await client.write("{");
  await full.write("{");
  for (const k of keys) {
    ff = await head(full, ff, k);
    cf = await head(client, cf, k);
    if (k !== "nodes") continue;
    let firstNode = true;
    for (const [id, n] of Object.entries(nodes)) {
      const f = await ext.full(n);
      const { ext: _e, ...rest } = f;
      const c = packer.pack(f.ext ? clientNode(f) : rest);
      const sep = firstNode ? "" : ",";
      firstNode = false;
      await full.write(`${sep}${JSON.stringify(id)}:${JSON.stringify(f)}`);
      await client.write(`${sep}${JSON.stringify(id)}:${JSON.stringify(c)}`);
    }
    await full.write("}");
    await client.write("}");
  }
  await full.write("}");
  await client.write("}");
  return { fullGz: await full.end(), clientGz: await client.end() };
}

/** `gzipSync(JSON.stringify(doc))`, aber Knoten für Knoten (ohne den ganzen JSON-Text im Speicher) */
export async function gzipDocument(doc: MoqliDocument): Promise<Buffer> {
  const sink = new GzipSink();
  let first = true;
  await sink.write("{");
  for (const [k, v] of Object.entries(doc)) {
    if (v === undefined || typeof v === "function" || typeof v === "symbol") continue;
    if (k !== "nodes") { await sink.write(`${first ? "" : ","}${JSON.stringify(k)}:${JSON.stringify(v)}`); first = false; continue; }
    await sink.write(`${first ? "" : ","}"nodes":{`);
    first = false;
    let fn = true;
    for (const [id, n] of Object.entries(doc.nodes)) { await sink.write(`${fn ? "" : ","}${JSON.stringify(id)}:${JSON.stringify(n)}`); fn = false; }
    await sink.write("}");
  }
  await sink.write("}");
  return sink.end();
}
