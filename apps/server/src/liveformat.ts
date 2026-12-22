/**
 * Formatwechsel seitenweiser Live-Stände ohne Datenverlust (Strang Z, ADR 0007 angenommen).
 *
 * Wechselt das Knotenformat der Seiten-Docs (kompakt ↔ bisher) oder die Modellversion, setzt der Server Kopf und Seiten
 * zusammen und teilt sie mit einem neuen Seed neu auf (`LiveDocs.loadPaged`). Damit passen Stände offener Tabs nicht
 * mehr: Ihre noch nicht gesendeten Updates verweisen auf Einträge, die es im neuen Stand nicht gibt, und würden in
 * Yjs für immer „ausstehend“ bleiben – die Änderung wäre still verloren.
 *
 * Deshalb hebt der Server beim Wechsel den **Vorstand** auf (Basisstand und Updates jedes Docs vor dem Wechsel, unter
 * `live/vorher/`, höchstens `KEEP_DAYS` Tage). Kommt danach ein Update, das Einträge braucht, die der neue Stand nicht
 * kennt (`isStaleUpdate`), wendet er es auf den Vorstand an, liest die geänderten Knoten und Tabelleneinträge dort ab
 * und schreibt sie feldweise in den neuen Stand (`applyTranslated`) – wie eine gewöhnliche Änderung dieses Clients
 * (letzter Schreiber gewinnt je Feld). Das Update wird an den Vorstand angehängt, damit weitere Updates desselben Tabs
 * ebenfalls passen. Fragt ein solcher Tab danach Stände ab (Zustandsvektor mit Clients des Vorstands), bekommt er 409
 * mit `FORMAT_CHANGED` und lädt neu.
 */
import { createHash } from "node:crypto";
import { nodesMap, nodeYMapFor, readYNode, setNodeField, Y, type Node, type NodeId } from "@moqli/model";
import { httpError } from "./access.ts";
import type { BlobStore } from "./blobs.ts";
import { liveDir, type DocId } from "./livepaged.ts";
import type { RawDoc } from "./pagesplit.ts";

/** Meldung und Code für Clients, deren Stand nach einem Formatwechsel nicht mehr passt (Browser zeigt sie an) */
export const FORMAT_CHANGED_MESSAGE = "Diese Datei wurde auf ein neues Speicherformat umgestellt – bitte die Seite neu laden.";
export const FORMAT_CHANGED_CODE = "format-changed";
export const formatChanged = () => Object.assign(httpError(409, FORMAT_CHANGED_MESSAGE), { code: FORMAT_CHANGED_CODE });

/** Vorstand so lange aufheben (offene Tabs, die ihre Änderungen nach einem Neustart nachsenden) */
const KEEP_DAYS = 14;
/** Geladene Vorstände so lange im Speicher halten (unter Speicherdruck früher verworfen, `LiveDocs.evict`) */
const CACHE_MS = 120_000;
/** Höchstens so viele Dateien mit gemerkter Vorstands-Angabe (meist „keiner“; Review-Befund 12) */
const MAX_INFOS = 1024;
/** Unter Speicherdruck frühestens so lange nach dem letzten Zugriff freigeben (laufende Übersetzung) */
const RELEASE_AFTER_MS = 1_000;

const beforeDir = (fileId: string) => `${liveDir(fileId)}vorher/`;
const docKey = (fileId: string, docId: DocId, part: "base" | "upd") => `${beforeDir(fileId)}${Buffer.from(docId).toString("base64url")}.${part}`;
const infoKey = (fileId: string) => `${beforeDir(fileId)}info.json`;

interface BeforeInfo { at: number; tag: string; docs: DocId[] }

/** Kurzer Kennwert eines Stands (für den Seed: jeder Wechsel bekommt einen eigenen, auch hin und zurück) */
export function stateTag(yd: Y.Doc): string {
  return createHash("sha1").update(Y.encodeStateVector(yd)).digest("hex").slice(0, 10);
}

/**
 * Braucht das Update Einträge, die das Doc nicht hat? (Verweise `origin`/`rightOrigin`/`parent` und Löschungen auf
 * unbekannte Clients bzw. Lücken vor dem ersten eigenen Eintrag.) Solche Updates kommen nur von Clients mit einem
 * Stand vor einem Neu-Aufteilen.
 */
export function isStaleUpdate(yd: Y.Doc, update: Uint8Array): boolean {
  const sv = Y.decodeStateVector(Y.encodeStateVector(yd));
  const { structs, ds } = Y.decodeUpdate(update);
  const range = new Map<number, [number, number]>();
  for (const s of structs) {
    if (s instanceof Y.Skip) continue;
    const r = range.get(s.id.client);
    const end = s.id.clock + s.length;
    if (!r) range.set(s.id.client, [s.id.clock, end]);
    else { if (s.id.clock < r[0]) r[0] = s.id.clock; if (end > r[1]) r[1] = end; }
  }
  for (const [c, [from]] of range) if (from > (sv.get(c) ?? 0)) return true;
  const known = (id: { client: number; clock: number } | null | undefined) => {
    if (!id) return true;
    if (id.clock < (sv.get(id.client) ?? 0)) return true;
    const r = range.get(id.client);
    return !!r && id.clock >= r[0] && id.clock < r[1];
  };
  for (const s of structs) {
    if (!(s instanceof Y.Item)) continue;
    if (!known(s.origin) || !known(s.rightOrigin)) return true;
    const p = s.parent as unknown;
    if (p && typeof p === "object" && "client" in p && !known(p as Y.ID)) return true;
  }
  for (const c of ds.clients.keys()) if (!sv.has(c) && !range.has(c)) return true;
  return false;
}

/** Meta-Schlüssel, die das Format beschreiben – nie aus einem Vorstand übernehmen */
const FORMAT_META = new Set(["compact", "compactPages", "paged", "kind", "pageId", "modelVersion"]);
/** Wurzel-Maps, deren Änderungen übertragen werden (außer `nodes`): Pfade, Kopf-Tabellen, Seitenzähler, Meta */
const ROOT_MAPS = ["paths", "meta", "pageStats", "variables", "variableCollections", "styles", "assets", "languages", "translations", "dataSources", "annotationCategories"];

/**
 * Update auf den Vorstand `old` anwenden und die Wirkung feldweise in `target` schreiben (in einer Transaktion mit
 * `origin`). Liefert false, wenn das Update auch im Vorstand nicht vollständig passt (dann wurde nichts geschrieben).
 */
export function applyTranslated(old: Y.Doc, target: Y.Doc, update: Uint8Array, origin: unknown): boolean {
  const nodes = nodesMap(old);
  const whole = new Set<NodeId>();
  const fields = new Map<NodeId, Set<string>>();
  const tables = new Map<string, Set<string>>();
  const onNodes = (events: Y.YEvent<Y.AbstractType<unknown>>[]) => {
    for (const e of events) {
      if (e.target === nodes) { for (const k of (e as Y.YMapEvent<unknown>).keysChanged) whole.add(k); continue; }
      const id = e.path[0];
      if (typeof id !== "string" || !(e instanceof Y.YMapEvent)) continue;
      const s = fields.get(id) ?? new Set<string>();
      for (const k of e.keysChanged) s.add(k);
      fields.set(id, s);
    }
  };
  const offs: (() => void)[] = [];
  nodes.observeDeep(onNodes);
  offs.push(() => nodes.unobserveDeep(onNodes));
  for (const name of ROOT_MAPS) {
    const m = old.getMap<unknown>(name);
    const h = (e: Y.YMapEvent<unknown>) => { const s = tables.get(name) ?? new Set<string>(); for (const k of e.keysChanged) s.add(k); tables.set(name, s); };
    m.observe(h);
    offs.push(() => m.unobserve(h));
  }
  // vor dem Anwenden prüfen, ob es passt (sonst bliebe der Vorstand mit ausstehenden Einträgen zurück)
  if (isStaleUpdate(old, update)) { for (const off of offs) off(); return false; }
  try { Y.applyUpdate(old, update, "remote"); } finally { for (const off of offs) off(); }
  const tn = nodesMap(target);
  target.transact(() => {
    for (const id of new Set([...whole, ...fields.keys()])) {
      const om = nodes.get(id);
      const tm = tn.get(id);
      if (!om) { if (tm) tn.delete(id); continue; }
      const node = readYNode(om) as unknown as Record<string, unknown>;
      if (!tm || whole.has(id)) { tn.set(id, nodeYMapFor(target, node as unknown as Node)); continue; }
      for (const k of fields.get(id) ?? []) if (k !== "id") setNodeField(tm, k, node[k]);
    }
    for (const [name, keys] of tables) {
      const om = old.getMap<unknown>(name), tm = target.getMap<unknown>(name);
      for (const k of keys) {
        if (name === "meta" && FORMAT_META.has(k)) continue;
        const v = om.get(k);
        if (v === undefined) tm.delete(k);
        else tm.set(k, v instanceof Y.AbstractType ? v.toJSON() : v);
      }
    }
  }, origin);
  return true;
}

/**
 * Vorstände je Datei: ablegen beim Wechsel, laden bei einem veralteten Update (gemerkt `CACHE_MS`), Updates anhängen.
 * `build` baut ein Y.Doc aus Basisstand und Updates (große Stände im Worker, wie `LiveDocs.readDoc`).
 */
export class BeforeStore {
  private infos = new Map<string, BeforeInfo | null>();
  /** geladene Vorstände; `bytes`: geschätzter Heap des Y.Doc (gesetzt, sobald es aufgebaut ist), `used`: letzter Zugriff */
  private docs = new Map<string, { doc: Promise<Y.Doc | undefined>; timer?: ReturnType<typeof setTimeout>; bytes?: number; used: number }>();

  constructor(private readonly d: {
    blobs: BlobStore;
    /** Y.Doc aus Basisstand und Updates; `bytes`: geschätzter Heap (Speicherbudget der Live-Dokumente) */
    build: (fileId: string, docId: DocId, base: Uint8Array | undefined, updates: Uint8Array[]) => Promise<{ ydoc: Y.Doc; bytes: number }>;
    log?: ((msg: string, err?: unknown) => void) | undefined;
  }) {}

  /** Geschätzter Heap der geladenen Vorstände (zählt zum Speicherbudget der Live-Dokumente) */
  bytes(): number {
    let n = 0;
    for (const v of this.docs.values()) n += v.bytes ?? 0;
    return n;
  }

  /**
   * Geladene Vorstände freigeben (Speicherdruck; Review-Befund 3): Bibliotheksseite 100k ≈ 0,9 GB als Y.Doc. Sie sind
   * nur gemerkt – ein weiteres veraltetes Update baut den Vorstand aus der Ablage neu auf. Liefert die freigegebenen Bytes.
   */
  release(now = Date.now()): number {
    let freed = 0;
    for (const [k, v] of this.docs) {
      // wird gerade aufgebaut bzw. eben benutzt (die Übersetzung läuft nach `prepare` noch auf diesem Y.Doc)
      if (v.bytes === undefined || now - v.used < RELEASE_AFTER_MS) continue;
      freed += v.bytes;
      if (v.timer) clearTimeout(v.timer);
      this.docs.delete(k);
      void v.doc.then((d) => d?.destroy()).catch(() => {});
    }
    return freed;
  }

  private setInfo(fileId: string, i: BeforeInfo | null) {
    this.infos.delete(fileId);
    this.infos.set(fileId, i);
    // begrenzen: zuerst die ältesten Einträge „kein Vorstand“ (werden bei Bedarf erneut aus der Ablage gelesen)
    if (this.infos.size > MAX_INFOS) {
      for (const [k, v] of this.infos) {
        if (this.infos.size <= MAX_INFOS) break;
        if (v === null && k !== fileId) this.infos.delete(k);
      }
    }
  }

  /** Vorstand aller Docs ablegen (vor dem Neu-Aufteilen; ersetzt einen früheren) */
  async keep(fileId: string, tag: string, docs: { docId: DocId; raw: RawDoc | undefined }[]): Promise<void> {
    await this.drop(fileId);
    for (const { docId, raw } of docs) {
      if (!raw) continue;
      if (raw.base) await this.d.blobs.put(docKey(fileId, docId, "base"), raw.base, "application/gzip");
      if (raw.updates.length) await this.d.blobs.put(docKey(fileId, docId, "upd"), Y.mergeUpdates(raw.updates), "application/octet-stream");
    }
    const info: BeforeInfo = { at: Date.now(), tag, docs: docs.filter((x) => x.raw).map((x) => x.docId) };
    await this.d.blobs.put(infoKey(fileId), Buffer.from(JSON.stringify(info)), "application/json");
    this.setInfo(fileId, info);
  }

  /** Vorstand verwerfen (neuer Wechsel, neue Version, Zurücksetzen) */
  async drop(fileId: string): Promise<void> {
    for (const [k, v] of this.docs) if (k.startsWith(`${fileId}\u0001`)) { if (v.timer) clearTimeout(v.timer); this.docs.delete(k); void v.doc.then((d) => d?.destroy()).catch(() => {}); }
    this.setInfo(fileId, null);
    await this.d.blobs.removePrefix(beforeDir(fileId));
  }

  /** Nur im Speicher vergessen (Live-Stand wurde verworfen und neu angelegt) */
  forget(fileId: string) { this.infos.delete(fileId); }

  async info(fileId: string): Promise<BeforeInfo | undefined> {
    let i = this.infos.get(fileId);
    if (i === undefined) {
      const b = await this.d.blobs.get(infoKey(fileId));
      try { i = b ? JSON.parse(Buffer.from(b).toString("utf8")) as BeforeInfo : null; } catch { i = null; }
      this.setInfo(fileId, i);
    }
    if (i && Date.now() - i.at > KEEP_DAYS * 86_400_000) { await this.drop(fileId).catch(() => {}); return undefined; }
    return i ?? undefined;
  }

  /**
   * Stand eines Clients von vor dem Wechsel? Jedes Doc enthält Einträge seines Seeds; ein Client, der das Doc seit dem
   * Wechsel abgeglichen hat, kennt also mindestens einen Client des Docs. Kennt sein (nicht leerer) Zustandsvektor
   * keinen davon, stammt sein Stand aus dem Vorstand. Nur für Docs, die es vor dem Wechsel gab.
   */
  async staleStateVector(fileId: string, docId: DocId, current: Uint8Array, sv: Uint8Array): Promise<boolean> {
    const info = await this.info(fileId);
    if (!info?.docs.includes(docId)) return false;
    const theirs = Y.decodeStateVector(sv);
    if (!theirs.size) return false;
    const cur = Y.decodeStateVector(current);
    for (const c of theirs.keys()) if (cur.has(c)) return false;
    return true;
  }

  /**
   * Veraltetes Update übersetzen: Vorstand des Docs laden, anwenden, Wirkung in `target` schreiben, Update anhängen.
   * undefined = kein Vorstand für dieses Doc (Aufrufer verfährt wie bisher); false = passt auch zum Vorstand nicht.
   */
  async prepare(fileId: string, docId: DocId, update: Uint8Array): Promise<((target: Y.Doc, origin: unknown) => boolean) | undefined> {
    const info = await this.info(fileId);
    if (!info || !info.docs.includes(docId)) return undefined;
    const key = `${fileId}\u0001${docId}`;
    let c = this.docs.get(key);
    if (!c) {
      const fresh: { doc: Promise<Y.Doc | undefined>; timer?: ReturnType<typeof setTimeout>; bytes?: number; used: number } = { doc: Promise.resolve(undefined), used: Date.now() };
      fresh.doc = (async () => {
        const base = await this.d.blobs.get(docKey(fileId, docId, "base"));
        const upd = await this.d.blobs.get(docKey(fileId, docId, "upd"));
        const r = await this.d.build(fileId, docId, base ?? undefined, upd ? [upd] : []);
        fresh.bytes = r.bytes;
        return r.ydoc;
      })();
      c = fresh;
      this.docs.set(key, fresh);
      fresh.doc.catch(() => { if (this.docs.get(key) === fresh) this.docs.delete(key); });
    }
    if (c.timer) clearTimeout(c.timer);
    c.used = Date.now();
    const entry = c;
    // `catch`: scheitert das Aufbauen erst nach Ablauf der Merkzeit, wäre die Ablehnung sonst unbehandelt (Prozessende)
    entry.timer = setTimeout(() => { if (this.docs.get(key) === entry) { this.docs.delete(key); void entry.doc.then((d) => d?.destroy()).catch(() => {}); } }, CACHE_MS);
    (entry.timer as { unref?: () => void }).unref?.();
    const old = await c.doc;
    if (!old) return undefined;
    return (target, origin) => {
      if (!applyTranslated(old, target, update, origin)) return false;
      // anhängen, damit weitere Updates desselben Tabs auch nach einem Neustart passen
      void this.append(fileId, docId, update).catch((e) => this.d.log?.(`Vorstand nicht fortgeschrieben (${fileId} ${docId})`, e));
      return true;
    };
  }

  private appending = Promise.resolve();
  private append(fileId: string, docId: DocId, update: Uint8Array): Promise<void> {
    const next = this.appending.then(async () => {
      const k = docKey(fileId, docId, "upd");
      const prev = await this.d.blobs.get(k);
      await this.d.blobs.put(k, prev ? Y.mergeUpdates([prev, update]) : update, "application/octet-stream");
    });
    this.appending = next.catch(() => {});
    return next;
  }
}
