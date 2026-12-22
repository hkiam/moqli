/**
 * Schlankes Abbild geänderter Seiten (docs/19 Phase 5, Strang T): Knoten einer Seite wie in der Ablage v2 – Teile je
 * direktem Kind der Seite, einzeln lesbar –, aber für einen Live-Stand (Basisstand + Updates eines Seiten-Docs).
 *
 * Seiten, die seit der gespeicherten Version geändert wurden und deren Seiten-Doc nicht geladen ist (ruhend, verdrängt,
 * nach einem Neustart), lasen die Lesepfade (livepages.ts: Paket, Hülle, ganzes Dokument, Index) bisher einmal ganz als
 * Y.Doc (Bibliotheksseite 100k: ≈ 1,2 GB, 1–3 s im Hauptthread). Mit dem Abbild werden sie wie unveränderte Seiten
 * gelesen: nur die nötigen Teile, ohne Y.Doc.
 *
 *   files/<id>/live/abbild-<base64url(seite)>.ndjson.gz
 *
 * Inhalt (NDJSON, gzip, eine Zeile je JSON-Wert): Zeile 0 Kopf `SnapshotHeader`, dann `indexLines` Zeilen mit den
 * Einträgen des Komponenten-Index (je höchstens `INDEX_CHUNK` Knoten), dann je Teil `{ nodes, paths }`. Knoten sind
 * genau die von `readPageNodes`, die Pfade zusammen genau `pathsMap` des Seiten-Docs (unbenutzte im letzten Teil).
 *
 * **Gültigkeit:** Der Kopf nennt die Revision, aus der das Abbild entstand: Prüfsumme des abgelegten Basisstands plus
 * Anzahl und höchste Nummer der Updates (`live_updates.seq`, steigt immer). Jedes neue Update, Verdichten oder
 * Festschreiben ändert sie; ein Abbild wird nur benutzt, wenn seine Revision der aktuellen gleicht. Es gilt damit genau
 * für den Stand, aus dem es entstand – bis zum nächsten Update der Seite.
 *
 * **Erzeugt** wird es im Worker (`DormantTask` „abbild“: Y.Doc aus Basisstand + Updates, Knoten lesen, zerlegen,
 * packen), beim Ruhen und Verdrängen einer geänderten Seite (vorab) bzw. beim ersten Lesen (dann wartet nur der Lesende).
 * Kleine Seiten (`minBytes`) lesen weiter direkt aus dem Y.Doc – das ist dort billiger als Ablage und Prüfsumme.
 */
import { promisify } from "node:util";
import { gunzip as gunzipCb, gzipSync } from "node:zlib";
import {
  buildChildIndex, collectPathsAndImages, ComponentUsageIndex, pathsMap, readPageNodes, Y,
  type MoqliDocument, type Node, type NodeId, type UsageEntry,
} from "@moqli/model";
import type { BlobStore } from "./blobs.ts";
import type { Sql } from "./db.ts";
import { docBlobKey, liveDir, pageDocId } from "./livepaged.ts";
import type { V2Part, V2PartData } from "./storagev2.ts";

const gunzip = promisify(gunzipCb);

/**
 * Ab so vielen Bytes (Basisstand gepackt + Updates) bekommt eine Seite ein Abbild (MOQLI_ABBILD_MIN_KB, Standard 16).
 * Gepackt ist der Stand klein gegen das Y.Doc: Seiten mit ≈ 200 KB kosten als Y.Doc ≈ 13 MB – bei 256 KB las das
 * Nachholen des Index nach Responsive (100k, ≈ 45 geänderte Seiten) diese noch als Y.Doc (Spitze +330 MB statt +93 MB).
 */
export const ABBILD_MIN_BYTES_DEFAULT = 16 * 1024;
const envMin = process.env["MOQLI_ABBILD_MIN_KB"];
/** Einstellung (Tests setzen `minBytes` auf 0, damit auch kleine Seiten über das Abbild laufen) */
export const abbildConfig = { minBytes: envMin !== undefined && envMin !== "" && Number.isFinite(Number(envMin)) ? Number(envMin) * 1024 : ABBILD_MIN_BYTES_DEFAULT };

/** Zähler für Tests und Messungen */
export const abbildStats = { built: 0, reused: 0, stale: 0, small: 0, failed: 0, dropped: 0 };

export const abbildBlobKey = (fileId: string, pageId: NodeId) => `${liveDir(fileId)}abbild-${Buffer.from(pageId, "utf8").toString("base64url")}.ndjson.gz`;

/** Knoten je Zeile des Index-Teils */
const INDEX_CHUNK = 5000;

export interface SnapshotHeader {
  /** 2: letzte Zeile nennt die Knoten in der Reihenfolge des Seiten-Docs (1: ohne, ältere Abbilder) */
  v: 1 | 2;
  /** Revision des Live-Stands der Seite (siehe Dateikopf) */
  key: string;
  pageId: NodeId;
  /** sichtbare Knoten der Seite (ohne Seitenknoten) */
  nodeCount: number;
  /** Teile: Teilbäume der direkten Kinder der Seite, zuletzt ein Rest (verwaiste Knoten, unbenutzte Pfade) */
  parts: V2Part[];
  indexLines: number;
}

const enc = new TextEncoder();

/**
 * Abbild aus Knoten und Pfaden einer Seite (wie `readPageNodes`/`pathsMap`) bauen. Liefert den ungepackten Inhalt.
 * Läuft im Worker bzw. in Tests im Hauptthread.
 */
export function encodeSnapshot(pageId: NodeId, key: string, nodes: Record<NodeId, Node>, paths: Record<string, string>): { raw: Uint8Array; header: SnapshotHeader } {
  const children = buildChildIndex({ nodes } as unknown as MoqliDocument);
  const seen = new Set<NodeId>();
  const parts: V2Part[] = [];
  const lines: string[] = [];
  const usedPaths = new Set<string>();
  const part = (id: NodeId, ids: NodeId[]) => {
    const pn: Record<NodeId, Node> = {};
    const ps = new Set<string>(), images = new Set<string>();
    for (const x of ids) { pn[x] = nodes[x]!; collectPathsAndImages(nodes[x], ps, images); }
    const pp: Record<string, string> = {};
    for (const k of ps) if (paths[k] !== undefined) { pp[k] = paths[k]!; usedPaths.add(k); }
    parts.push({ id, ids });
    lines.push(JSON.stringify({ nodes: pn, paths: pp }));
  };
  for (const top of children.get(pageId) ?? []) {
    if (seen.has(top.id)) continue;
    const ids: NodeId[] = [];
    const stack = [top];
    while (stack.length) {
      const n = stack.pop()!;
      if (seen.has(n.id)) continue;
      seen.add(n.id);
      ids.push(n.id);
      const kids = children.get(n.id);
      if (kids) for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]!);
    }
    part(top.id, ids);
  }
  // Rest: Knoten ohne Weg zur Seite (Seiten-Docs können sie enthalten) und Pfade, die kein Knoten benutzt
  const rest = Object.keys(nodes).filter((id) => !seen.has(id));
  const unused = Object.keys(paths).filter((k) => !usedPaths.has(k));
  if (rest.length || unused.length) {
    part(pageId, rest);
    const last = JSON.parse(lines[lines.length - 1]!) as { nodes: Record<NodeId, Node>; paths: Record<string, string> };
    for (const k of unused) last.paths[k] = paths[k]!;
    lines[lines.length - 1] = JSON.stringify(last);
  }
  const ix = new ComponentUsageIndex();
  ix.setPageNodes(pageId, Object.values(nodes));
  const entries = Object.entries(ix.pageEntries(pageId));
  const indexLines: string[] = [];
  for (let i = 0; i < entries.length; i += INDEX_CHUNK) indexLines.push(JSON.stringify(Object.fromEntries(entries.slice(i, i + INDEX_CHUNK))));
  const header: SnapshotHeader = { v: 2, key, pageId, nodeCount: Object.keys(nodes).length, parts, indexLines: indexLines.length };
  // Reihenfolge des Seiten-Docs (`readPageNodes`): `readAll` liefert sie wie das Lesen aus dem Doc. Abfragen über
  // `Object.values(doc.nodes)` mit Grenze (get_prototype) hängen daran; die Teile selbst sind nach Teilbäumen geordnet.
  return { raw: enc.encode([JSON.stringify(header), ...indexLines, ...lines, JSON.stringify(Object.keys(nodes))].join("\n")), header };
}

/** Worker-Auftrag: Basisstand (gzip, schon entpackt) + Updates → Abbild (ungepackt und gepackt) */
export function buildSnapshot(state: Uint8Array, pageId: NodeId, key: string): { raw: Uint8Array; gz: Uint8Array; nodeCount: number } {
  const yd = new Y.Doc();
  try {
    Y.applyUpdate(yd, state);
    const { raw, header } = encodeSnapshot(pageId, key, readPageNodes(yd), pathsMap(yd).toJSON() as Record<string, string>);
    return { raw, gz: new Uint8Array(gzipSync(raw)), nodeCount: header.nodeCount };
  } finally { yd.destroy(); }
}

/** Entpacktes Abbild: Zeilen werden erst beim Zugriff geparst (wie `PageBlob`) */
export class SnapshotBlob {
  readonly header: SnapshotHeader;
  private readonly ends: number[] = [];
  constructor(readonly raw: Buffer) {
    let i = -1;
    while ((i = raw.indexOf(10, i + 1)) !== -1) this.ends.push(i);
    this.ends.push(raw.length);
    this.header = JSON.parse(raw.toString("utf8", 0, this.ends[0]!)) as SnapshotHeader;
    const lines = 1 + this.header.indexLines + this.header.parts.length + (this.header.v === 2 ? 1 : 0);
    if ((this.header.v !== 1 && this.header.v !== 2) || this.ends.length !== lines) throw new Error("Abbild unlesbar");
  }
  private line(i: number) { return this.raw.toString("utf8", this.ends[i - 1]! + 1, this.ends[i]!); }
  get key() { return this.header.key; }
  get bytes() { return this.raw.length; }
  /** Teil `i` (0-basiert) */
  part(i: number): V2PartData {
    const l = JSON.parse(this.line(1 + this.header.indexLines + i)) as { nodes: Record<NodeId, Node>; paths: Record<string, string> };
    return { nodes: Object.values(l.nodes), paths: l.paths };
  }
  /** Index-Einträge, Abschnitt `i` */
  indexChunk(i: number): Record<NodeId, UsageEntry> { return JSON.parse(this.line(1 + i)) as Record<NodeId, UsageEntry>; }

  /** Ganze Seite (wie `readPageNodes`/`pathsMap`); zwischen den Teilen Abgabe an die Ereignisschleife */
  async readAll(): Promise<{ nodes: Record<NodeId, Node>; paths: Record<string, string> }> {
    const nodes: Record<NodeId, Node> = {};
    const paths: Record<string, string> = {};
    let t = performance.now();
    for (let i = 0; i < this.header.parts.length; i++) {
      const p = this.part(i);
      for (const n of p.nodes) nodes[n.id] = n;
      Object.assign(paths, p.paths);
      if (performance.now() - t > 15) { await yieldLoop(); t = performance.now(); }
    }
    if (this.header.v !== 2) return { nodes, paths };
    const ordered: Record<NodeId, Node> = {};
    for (const id of JSON.parse(this.line(this.ends.length - 1)) as NodeId[]) if (nodes[id]) ordered[id] = nodes[id]!;
    return { nodes: ordered, paths };
  }
}

/** Abgabe an die Ereignisschleife (andere Anfragen kommen dazwischen) */
export const yieldLoop = () => new Promise<void>((res) => setImmediate(res));

/** Rechenschritt im Worker bzw. Hauptthread (livedormant.ts) */
export type SnapshotRun = (task: { op: "abbild"; gz?: Uint8Array | undefined; updates: Uint8Array[]; pageId: NodeId; key: string }) => Promise<{ raw: Uint8Array; gz: Uint8Array; nodeCount: number }>;

/**
 * Revision des abgelegten Live-Stands einer Seite: Basisstand + Updates (undefined: Seite hat keinen Stand). `base` nur,
 * wenn der Basisstand dafür gelesen wurde (sonst aus der gemerkten Prüfsumme `hash`).
 */
interface PageRevision { key: string; size: number; hash: string | undefined; base: Uint8Array | undefined; count: number; maxSeq: number }

/** Höchstens so viele gemerkte Prüfsummen von Basisständen */
const MAX_BASE_HASHES = 4096;

const sha256Hex = async (b: Uint8Array) => Buffer.from(await crypto.subtle.digest("SHA-256", b as Uint8Array<ArrayBuffer>)).toString("hex");

/**
 * Abbilder der Seiten aller Live-Stände: prüfen, aus der Ablage lesen, im Worker erzeugen. Unabhängig vom geladenen
 * Live-Stand (liest nur Ablage und Datenbank), daher auch nach dem Entladen nutzbar. Gemerkt werden die zuletzt
 * benutzten entpackten Abbilder (außerhalb des JS-Heaps, nach Bytes begrenzt).
 */
export class PageSnapshots {
  private readonly cache = new Map<string, { key: string; blob: SnapshotBlob }>();
  private cacheBytes = 0;
  private readonly building = new Map<string, Promise<SnapshotBlob | undefined>>();
  private readonly background = new Set<Promise<unknown>>();
  /**
   * Prüfsummen der abgelegten Basisstände (Schlüssel der Ablage → sha256, Länge), damit nicht jeder Zugriff den ganzen
   * Basisstand liest und prüft (Bibliotheksseite 100k: ≈ 20 MB; Review-Befund 8). Ungültig bei jedem Schreiben über
   * `LiveDocs` (`baseChanged`); `epoch` verhindert, dass eine währenddessen berechnete Prüfsumme gemerkt wird.
   */
  private readonly baseHashes = new Map<string, { hash: string; size: number }>();
  private epoch = 0;

  constructor(private readonly d: { sql: Sql; blobs: BlobStore; run: SnapshotRun; log?: ((msg: string, err?: unknown) => void) | undefined; cacheBudget?: number }) {}

  /** Ein Basisstand (Schlüssel bzw. alle unter einem Präfix) wurde geschrieben oder entfernt: gemerkte Prüfsummen verwerfen */
  baseChanged(keyOrPrefix: string) {
    this.epoch++;
    for (const k of this.baseHashes.keys()) if (k.startsWith(keyOrPrefix)) this.baseHashes.delete(k);
  }

  /** Revision der Seite aus Ablage und Datenbank */
  private async revision(fileId: string, pageId: NodeId): Promise<PageRevision | undefined> {
    const docId = pageDocId(pageId);
    const key = docBlobKey(fileId, docId);
    const r = await this.d.sql.one<{ n: number; m: string | number | null; b: string | number | null }>(
      "select count(*)::int as n, max(seq) as m, coalesce(sum(length(data)), 0) as b from live_updates where file_id = $1 and doc_id = $2", [fileId, docId]);
    let memo = this.baseHashes.get(key);
    let base: Uint8Array | undefined;
    if (!memo) {
      const epoch = this.epoch;
      base = await this.d.blobs.get(key);
      if (base) {
        memo = { hash: await sha256Hex(base), size: base.length };
        if (epoch === this.epoch) {
          this.baseHashes.set(key, memo);
          if (this.baseHashes.size > MAX_BASE_HASHES) this.baseHashes.delete(this.baseHashes.keys().next().value!);
        }
      }
    }
    const count = r?.n ?? 0;
    if (!memo && !count) return undefined;
    const maxSeq = Number(r?.m ?? 0);
    return { key: `${memo ? memo.hash : "-"}:${count}:${maxSeq}`, size: (memo?.size ?? 0) + Number(r?.b ?? 0), hash: memo?.hash, base, count, maxSeq };
  }

  private remember(id: string, key: string, blob: SnapshotBlob) {
    const old = this.cache.get(id);
    if (old) { this.cache.delete(id); this.cacheBytes -= old.blob.bytes; }
    const budget = this.d.cacheBudget ?? 256 * 1024 * 1024;
    if (blob.bytes > budget / 2) return;
    this.cache.set(id, { key, blob });
    this.cacheBytes += blob.bytes;
    while (this.cacheBytes > budget) {
      const [k, e] = this.cache.entries().next().value!;
      this.cache.delete(k);
      this.cacheBytes -= e.blob.bytes;
    }
  }

  /**
   * Gültiges Abbild der Seite (gleich ihrem abgelegten Stand); undefined: Seite klein bzw. ohne Stand, Erzeugen
   * gescheitert oder (ohne `create`) noch keins vorhanden. Aufrufer lesen dann wie bisher das Y.Doc.
   */
  async get(fileId: string, pageId: NodeId, opts: { create?: boolean } = {}): Promise<SnapshotBlob | undefined> {
    // Stand des Aufräumens vor dem Lesen der Revision merken: ein `drop` währenddessen verhindert das Ablegen (Review 28.11.)
    const gen = this.gen(fileId, pageId);
    const rev = await this.revision(fileId, pageId);
    if (!rev) return undefined;
    if (rev.size < abbildConfig.minBytes) { abbildStats.small++; return undefined; }
    const id = `${fileId}\u0001${pageId}`;
    const hit = this.cache.get(id);
    if (hit?.key === rev.key) { this.cache.delete(id); this.cache.set(id, hit); abbildStats.reused++; return hit.blob; }
    const bk = `${id}\u0001${rev.key}`;
    const running = this.building.get(bk);
    if (running) return running;
    const p = (async () => {
      const gz = await this.d.blobs.get(abbildBlobKey(fileId, pageId));
      if (gz) {
        const blob = await readSnapshot(gz).catch(() => undefined);
        // ältere Abbilder (v1) ohne Reihenfolge neu erzeugen
        if (blob?.key === rev.key && blob.header.v === 2) { this.remember(id, rev.key, blob); abbildStats.reused++; return blob; }
        abbildStats.stale++;
      }
      if (!opts.create) return undefined;
      // Updates genau bis zur geprüften Revision (neuere gehören nicht dazu); fehlen welche, wurde inzwischen verdichtet
      const rows = await this.d.sql.query<{ data: Uint8Array }>("select data from live_updates where file_id = $1 and doc_id = $2 and seq <= $3 order by seq", [fileId, pageDocId(pageId), rev.maxSeq]);
      if (rows.length !== rev.count) return undefined;
      // Basisstand aus der gemerkten Prüfsumme: jetzt lesen und prüfen, dass er noch zur Revision gehört
      let base = rev.base;
      if (!base && rev.hash) {
        base = await this.d.blobs.get(docBlobKey(fileId, pageDocId(pageId)));
        if (!base || await sha256Hex(base) !== rev.hash) return undefined;
      }
      const r = await this.d.run({ op: "abbild", gz: base, updates: rows.map((x) => x.data), pageId, key: rev.key });
      // inzwischen aufgeräumt (`drop`): Abbild gehört zu einem überholten Stand – nicht ablegen, nicht merken
      const kept = await this.locked(fileId, async () => {
        if (this.gen(fileId, pageId) !== gen) return false;
        await this.d.blobs.put(abbildBlobKey(fileId, pageId), r.gz, "application/gzip");
        return true;
      });
      const blob = new SnapshotBlob(Buffer.from(r.raw.buffer, r.raw.byteOffset, r.raw.byteLength));
      if (kept) this.remember(id, rev.key, blob);
      abbildStats.built++;
      return blob;
    })().catch((err: unknown) => {
      abbildStats.failed++;
      this.d.log?.(`Abbild der Seite nicht erzeugt (${fileId} ${pageId})`, err);
      return undefined;
    }).finally(() => this.building.delete(bk));
    this.building.set(bk, p);
    return p;
  }

  // ---------- Aufräumen (Strang AC) ----------

  /** Zähler je Datei bzw. Seite: steigt mit jedem Aufräumen; ein danach fertiges Abbild eines früheren Stands entfällt */
  private readonly gens = new Map<string, number>();
  private gen(fileId: string, pageId: NodeId): string {
    return `${this.gens.get(fileId) ?? 0}:${this.gens.get(`${fileId}\u0001${pageId}`) ?? 0}`;
  }
  /** Ablegen und Entfernen von Abbildern einer Datei nacheinander (kein Abbild landet nach seinem Aufräumen) */
  private readonly locks = new Map<string, Promise<unknown>>();
  private locked<T>(fileId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(fileId) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    const tail = next.catch(() => undefined);
    this.locks.set(fileId, tail);
    void tail.then(() => { if (this.locks.get(fileId) === tail) this.locks.delete(fileId); });
    return next;
  }
  private forget(fileId: string, pageId?: NodeId) {
    const prefix = pageId === undefined ? `${fileId}\u0001` : `${fileId}\u0001${pageId}`;
    for (const [k, e] of this.cache) if (pageId === undefined ? k.startsWith(prefix) : k === prefix) { this.cache.delete(k); this.cacheBytes -= e.blob.bytes; }
  }

  /**
   * Abbild einer Seite verwerfen, weil es nicht mehr gebraucht wird: Die Seite ist geladen und wurde geändert (ihr
   * Abbild gehört zu einem überholten Stand; beim nächsten Ruhen entsteht ein neues) oder sie wurde gelöscht. Ohne
   * Wettlauf mit Lesern: Wer das Abbild schon gelesen hat, behält es im Speicher (es gilt weiter für seinen Stand);
   * spätere Leser finden keins und lesen wie bisher (Abbild neu erzeugen bzw. Y.Doc). Ein gerade entstehendes Abbild
   * eines früheren Stands wird danach nicht mehr abgelegt.
   */
  async drop(fileId: string, pageId: NodeId): Promise<void> {
    await this.locked(fileId, async () => {
      const k = `${fileId}\u0001${pageId}`;
      this.gens.set(k, (this.gens.get(k) ?? 0) + 1);
      this.forget(fileId, pageId);
      await this.d.blobs.removePrefix(abbildBlobKey(fileId, pageId));
      abbildStats.dropped++;
    });
  }

  /** Alle Abbilder einer Datei verwerfen (nach dem Festschreiben sind alle Seiten unverändert) */
  async dropAll(fileId: string): Promise<void> {
    await this.locked(fileId, async () => {
      this.gens.set(fileId, (this.gens.get(fileId) ?? 0) + 1);
      // Zähler der Seiten werden mit dem neuen Zähler der Datei hinfällig (Vergleich als Paar)
      for (const k of [...this.gens.keys()]) if (k.startsWith(`${fileId}\u0001`)) this.gens.delete(k);
      this.forget(fileId);
      const prefix = `${liveDir(fileId)}abbild-`;
      const keys: string[] = [];
      for await (const key of this.d.blobs.list(liveDir(fileId))) if (key.startsWith(prefix)) keys.push(key);
      for (const key of keys) { await this.d.blobs.removePrefix(key); abbildStats.dropped++; }
    });
  }

  /** Abbild im Hintergrund erzeugen (beim Ruhen bzw. Verdrängen einer geänderten Seite) */
  later(fileId: string, pageId: NodeId) {
    const p = this.get(fileId, pageId, { create: true }).catch(() => undefined);
    this.background.add(p);
    void p.finally(() => this.background.delete(p));
  }

  /** Laufende Erzeugung im Hintergrund abwarten (Tests, Messungen) */
  async settled() { while (this.background.size) await Promise.all([...this.background]); }

  /** Merkspeicher leeren (Tests) */
  clear() { this.cache.clear(); this.cacheBytes = 0; }
}

/** Abgelegtes Abbild entpacken (im Thread-Pool) */
export async function readSnapshot(gz: Uint8Array): Promise<SnapshotBlob> {
  return new SnapshotBlob(await gunzip(gz));
}
