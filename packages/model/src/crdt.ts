/**
 * Live-Dokument als Yjs-CRDT (ADR 0004): flache Knotentabelle, je Knoten eine Y.Map mit den
 * Feldern des Knotens (Werte als JSON, letzter Schreiber gewinnt je Feld). Variablen, Collections,
 * Pfade und Assets als Y.Maps mit JSON-Werten. Die Baumstruktur steckt in `parentId` und `position`.
 *
 *   meta        name, rootId, modelVersion, source, colorProfile
 *   nodes       id → Y.Map(Feld → Wert)
 *   paths, variables, variableCollections, styles, assets   id → Wert
 *   languages     Sprachcode → Sprache;  translations   Schlüssel → { Sprachcode → Nachricht }
 *   dataSources   ID → Datenquelle (Felder und Datensätze)
 *   annotationCategories   ID → Kategorie der Dev-Mode-Annotationen (Name, Farbe, Reihenfolge)
 *
 * Gleichzeitiges Verschieben kann Zyklen erzeugen; `repairCycles` löst sie auf allen Replikaten gleich auf.
 */
import * as Y from "yjs";
import type { MoqliDocument, Node, NodeId } from "./index.ts";
import { MODEL_VERSION, migrateDocument } from "./migrate.ts";
import { cutLineage, recordLineage } from "./lineage.ts";
import { recordBacking, snapshotRecord, VersionedStore } from "./versioned.ts";
import { isCompactNodeMap, nodeField, nodeYMapFor, readCompactYNode, setNodeField } from "./compactnodes.ts";

export { Y };

export const YDOC_TABLES = ["paths", "variables", "variableCollections", "styles", "assets", "languages", "translations", "dataSources", "annotationCategories"] as const;
const TABLES = YDOC_TABLES;
export type YDocTable = (typeof TABLES)[number];
type Table = YDocTable;

const nodesOf = (yd: Y.Doc) => yd.getMap<Y.Map<unknown>>("nodes");

function nodeMap(n: Node): Y.Map<unknown> {
  const m = new Y.Map<unknown>();
  for (const [k, v] of Object.entries(n)) if (v !== undefined) m.set(k, v);
  return m;
}

/** Füllt ein leeres Y.Doc mit einem Dokument (eine Transaktion). */
export function populateYDoc(yd: Y.Doc, doc: MoqliDocument, origin: unknown = "import") {
  yd.transact(() => {
    const meta = yd.getMap<unknown>("meta");
    meta.set("name", doc.name); meta.set("rootId", doc.rootId); meta.set("modelVersion", doc.modelVersion);
    if (doc.source) meta.set("source", doc.source);
    if (doc.colorProfile && doc.colorProfile !== "srgb") meta.set("colorProfile", doc.colorProfile);
    const nodes = nodesOf(yd);
    for (const n of Object.values(doc.nodes)) nodes.set(n.id, nodeMap(n));
    for (const t of TABLES) {
      const m = yd.getMap<unknown>(t);
      for (const [k, v] of Object.entries((doc[t] ?? {}) as Record<string, unknown>)) m.set(k, v);
    }
  }, origin);
}

export function toYDoc(doc: MoqliDocument): Y.Doc {
  const yd = new Y.Doc();
  populateYDoc(yd, doc);
  return yd;
}

/**
 * Pflichtlisten eines Knotens. Fehlen sie im Live-Dokument (älterer Stand, fremder Client, Teilschreibung),
 * gelten sie als leer – sonst bricht jeder Leser ab, der über `fills`/`effects` iteriert.
 */
const REQUIRED_LISTS = ["fills", "effects"] as const;
export const readYNode = (m: Y.Map<unknown>) => {
  // kompaktes Seiten-Doc (Strang R, Schalter): eigene Lesefunktion
  if (isCompactNodeMap(m)) return readCompactYNode(m);
  const n = m.toJSON() as Node;
  for (const k of REQUIRED_LISTS) if (!Array.isArray(n[k])) (n as unknown as Record<string, unknown>)[k] = [];
  return n;
};

/**
 * Bibliotheksversionen, die ein Y.Doc verwendet (wie libraryUsage, aber ohne das ganze Dokument umzuwandeln).
 * Liest nur das Feld library an Knoten, Stilen und Variablen; für große Dateien (Graph, Updates).
 */
export function libraryVersionsOfYDoc(yd: Y.Doc): Map<string, { version: number }> {
  const out = new Map<string, { version: number }>();
  const at = (r: unknown) => {
    const ref = r as { id?: string; version?: number } | undefined;
    if (!ref?.id || typeof ref.version !== "number") return;
    const e = out.get(ref.id);
    if (!e) out.set(ref.id, { version: ref.version });
    else e.version = Math.min(e.version, ref.version);
  };
  const field = (v: unknown) => (v instanceof Y.Map ? v.get("library") : (v as { library?: unknown } | undefined)?.library);
  nodesOf(yd).forEach((m) => { if (m.get("type") !== "page") at(nodeField(m, "library")); });
  for (const t of ["styles", "variables"]) yd.getMap<unknown>(t).forEach((v) => at(field(v)));
  return out;
}

const OPTIONAL_TABLES = ["styles", "languages", "translations", "dataSources", "annotationCategories"] as const;

/** Tabellen eines Y.Doc wie in fromYDoc (optionale leere Tabellen fehlen); `only` liest nur diese */
export function tablesOfYDoc(yd: Y.Doc, only: readonly Table[] = TABLES): Partial<Pick<MoqliDocument, Table>> {
  const tables = Object.fromEntries(only.map((t) => [t, yd.getMap<unknown>(t).toJSON()])) as Partial<Pick<MoqliDocument, Table>>;
  // Stile sind optional: leere Tabelle weglassen (ältere Dokumente bleiben gleich)
  for (const t of OPTIONAL_TABLES) if (t in tables && !Object.keys(tables[t] ?? {}).length) delete tables[t];
  return tables;
}

/** Zahl der Vollumwandlungen seit Prozessstart (Messgröße für Tests und Leistungsmessungen, siehe docs/19) */
export const fromYDocCalls = { count: 0 };

export function fromYDoc(yd: Y.Doc): MoqliDocument {
  fromYDocCalls.count++;
  const meta = yd.getMap<unknown>("meta");
  const nodes: Record<NodeId, Node> = {};
  nodesOf(yd).forEach((m, id) => { nodes[id] = readYNode(m); });
  const tables = tablesOfYDoc(yd) as Pick<MoqliDocument, Table>;
  const source = meta.get("source") as MoqliDocument["source"] | undefined;
  const colorProfile = meta.get("colorProfile") as MoqliDocument["colorProfile"] | undefined;
  return {
    modelVersion: (meta.get("modelVersion") as number | undefined) ?? 0,
    name: (meta.get("name") as string | undefined) ?? "",
    rootId: (meta.get("rootId") as string | undefined) ?? "",
    nodes, ...tables,
    ...(source ? { source } : {}),
    ...(colorProfile && colorProfile !== "srgb" ? { colorProfile } : {}),
  };
}

// ---------- Zyklen ----------

/** Knoten, die (über ihre Eltern) in einem Zyklus hängen; je Zyklus deterministisch sortiert. */
export function findCycles(yd: Y.Doc, candidates?: Iterable<NodeId>): NodeId[][] {
  const nodes = nodesOf(yd);
  const parent = (id: string) => (nodes.get(id)?.get("parentId") as string | null | undefined) ?? null;
  const done = new Set<string>();
  const cycles: NodeId[][] = [];
  for (const start of candidates ?? nodes.keys()) {
    if (done.has(start)) continue;
    const path: string[] = [];
    const onPath = new Map<string, number>();
    for (let cur: string | null = start; cur && !done.has(cur); cur = parent(cur)) {
      const at = onPath.get(cur);
      if (at !== undefined) { cycles.push(path.slice(at).sort()); break; }
      onPath.set(cur, path.length);
      path.push(cur);
    }
    for (const p of path) done.add(p);
  }
  return cycles;
}

/**
 * Löst Zyklen auf: Der Knoten mit der kleinsten ID kommt an das Ende der ersten Seite.
 * Jedes Replikat kommt zum selben Ergebnis; doppelt geschriebene Werte sind identisch.
 */
export function repairCycles(yd: Y.Doc, candidates?: Iterable<NodeId>): number {
  const cycles = findCycles(yd, candidates);
  if (!cycles.length) return 0;
  const nodes = nodesOf(yd);
  const rootId = yd.getMap<unknown>("meta").get("rootId") as string;
  const pages: { id: string; position: string }[] = [];
  nodes.forEach((m, id) => { if (m.get("parentId") === rootId && m.get("type") === "page") pages.push({ id, position: m.get("position") as string }); });
  pages.sort((a, b) => (a.position < b.position ? -1 : a.position > b.position ? 1 : a.id < b.id ? -1 : 1));
  const page = pages[0]?.id ?? rootId;
  yd.transact(() => {
    for (const c of cycles) {
      const m = nodes.get(c[0]!)!;
      m.set("parentId", page);
      m.set("position", `~cycle:${c[0]}`);
    }
  }, "repair");
  return cycles.length;
}

// ---------- Spiegel ----------

/**
 * Hält ein `MoqliDocument` synchron zum Y.Doc. Bei jeder Änderung entsteht ein neues Dokumentobjekt (neue Identität für
 * React-Memos und Caches), in dem nur die geänderten Knoten neu sind.
 *
 * Die Knotentabelle wird dabei **nicht** kopiert (früher O(N) je Tastendruck): Der neueste Stand verwendet eine einzige,
 * fortgeschriebene Tabelle; ältere Stände bekommen beim Fortschreiben eine eingefrorene Sicht (`versioned.ts`), lesen
 * also weiter ihre alten Knoten (`prev.nodes[id]` in dirtyTops, Kindindex, Herkunft). Folge: `doc.nodes` behält über
 * Stände hinweg dieselbe Identität, solange sich nur Knoten ändern – Abhängigkeiten von React-Hooks und Caches müssen
 * am Dokument (`doc`) hängen, nicht an `doc.nodes`. Eigene Kopien eines Stands (`{ ...doc, x }`) teilen die Tabelle
 * und sehen spätere Änderungen; für vorher/nachher-Vergleiche den Stand des Spiegels selbst halten.
 */
export class DocMirror {
  doc: MoqliDocument;
  private listeners = new Set<(doc: MoqliDocument, changed: Set<NodeId>, origin: unknown) => void>();
  private readonly onNodes: (events: Y.YEvent<Y.AbstractType<unknown>>[], tr: Y.Transaction) => void;
  private readonly onTables: (events: Y.YEvent<Y.AbstractType<unknown>>[], tr: Y.Transaction) => void;
  /** Stände, die noch die fortgeschriebene Tabelle tragen (werden beim nächsten Fortschreiben eingefroren) */
  private onLive: WeakRef<MoqliDocument>[];
  /**
   * Schreibgeschützte Knoten außerhalb des Y.Doc (seitenweise: Hülle anderer Seiten als einfache Objekte, Strang F).
   * Knoten im Y.Doc haben Vorrang; fehlt ein Knoten dort, gilt der Stand hier.
   */
  private readonly overlay = new Map<NodeId, Node>();
  private readonly commitNodes: (changed: Set<NodeId>) => void;
  private readonly store: VersionedStore<NodeId, Node>;

  constructor(readonly ydoc: Y.Doc) {
    this.doc = fromYDoc(ydoc);
    this.onLive = [new WeakRef(this.doc)];
    const table = this.doc.nodes;
    const store = new VersionedStore<NodeId, Node>(recordBacking(table), Object.keys(table).length);
    this.store = store;
    const nodes = nodesOf(ydoc);
    this.commitNodes = (changed) => {
      const frozen = snapshotRecord(store.commit([...changed].map((id) => { const m = nodes.get(id); return [id, m ? readYNode(m) : this.overlay.get(id)] as const; })));
      for (const ref of this.onLive) { const d = ref.deref(); if (d?.nodes === table) (d as { nodes: Record<NodeId, Node> }).nodes = frozen; }
      const prev = this.doc;
      this.doc = { ...prev, nodes: table };
      this.onLive = [new WeakRef(this.doc)];
      recordLineage(this.doc, prev, changed);
    };
    this.onNodes = (events, tr) => {
      const changed = new Set<NodeId>();
      for (const e of events) {
        if (e.target === nodes) for (const k of (e as Y.YMapEvent<unknown>).keysChanged) changed.add(k);
        else { const id = e.path[0]; if (typeof id === "string") changed.add(id); }
      }
      // Knoten, die bisher aus der Überlagerung kamen und jetzt mit gleichem Inhalt im Y.Doc liegen (angesehene Seite
      // wird zum Bearbeiten angehängt, Strang W): keine Änderung melden – sonst zeichnete die Szene die ganze Seite neu
      // auf. Das Objekt still gegen das aus dem Y.Doc tauschen: Es teilt seine Listen und Unterobjekte mit dem Y.Doc,
      // die Kopie aus der Ansicht wird frei (sonst hielte der Browser die Seite nach dem Anhängen doppelt).
      let swapped: Map<Node, Node> | undefined;
      if (this.overlay.size) {
        const shown = this.doc.nodes;
        for (const id of changed) {
          const o = this.overlay.get(id);
          if (!o || shown[id] !== o) continue;
          const m = nodes.get(id);
          // umgekehrt (Strang AH, Seite wird wieder nur angesehen): aus dem Y.Doc entfernt, die Überlagerung hält genau das
          // gezeigte Objekt – keine Änderung
          if (!m) { changed.delete(id); continue; }
          const y = readYNode(m);
          if (sameJsonValue(y, o)) { changed.delete(id); this.store.live.set(id, y); (swapped ??= new Map()).set(o, y); }
        }
        if (swapped) for (const l of this.swapListeners) l(swapped);
      }
      if (!changed.size) return;
      this.commitNodes(changed);
      // Zyklen nach fremden Änderungen sofort reparieren (eigene verhindert der Editor)
      if (!tr.local && repairCycles(ydoc, changed)) return;
      this.emit(changed, tr.origin);
    };
    // Tabellen schrittweise nachführen (nur geänderte Schlüssel), Metadaten komplett
    this.onTables = (events, tr) => {
      let next = this.doc;
      for (const e of events) {
        const t = TABLES.find((x) => e.target === ydoc.getMap(x));
        if (t && e instanceof Y.YMapEvent) {
          const map = ydoc.getMap<unknown>(t);
          const table = { ...(next[t] as Record<string, unknown>) };
          for (const k of e.keysChanged) { const v = map.get(k); if (v === undefined) delete table[k]; else table[k] = v; }
          next = { ...next, [t]: table };
        } else {
          const d = fromYDoc(ydoc);
          next = { ...next, ...Object.fromEntries(TABLES.map((x) => [x, d[x]])), name: d.name };
          if (d.colorProfile) next.colorProfile = d.colorProfile; else delete next.colorProfile;
          break;
        }
      }
      recordLineage(next, this.doc, new Set());
      this.doc = next;
      if (this.onLive.length > 64) this.onLive = this.onLive.filter((r) => r.deref());
      this.onLive.push(new WeakRef(next));
      this.emit(new Set(), tr.origin);
    };
    nodes.observeDeep(this.onNodes);
    for (const t of TABLES) ydoc.getMap(t).observeDeep(this.onTables);
    ydoc.getMap("meta").observeDeep(this.onTables);
  }

  private readonly swapListeners = new Set<(swapped: Map<Node, Node>) => void>();
  /**
   * Still getauschte Knotenobjekte (gleicher Inhalt, alt → neu; Strang W, Anhängen einer angesehenen Seite): Wer Knoten
   * festhält (Szene, Trefferliste), bindet sie um, damit die alten Objekte frei werden. Kein neuer Dokumentstand.
   */
  onSwap(fn: (swapped: Map<Node, Node>) => void): () => void {
    this.swapListeners.add(fn);
    return () => { this.swapListeners.delete(fn); };
  }

  private emit(changed: Set<NodeId>, origin: unknown) { for (const l of this.listeners) l(this.doc, changed, origin); }

  /**
   * Schreibgeschützte Knoten außerhalb des Y.Doc ergänzen bzw. entfernen (seitenweise: Hülle, Strang F). Ein neuer Stand
   * entsteht nur, wenn sich ein Knoten ändert, der nicht im Y.Doc liegt; Herkunft der Meldung wie beim Schreiben der
   * Hülle ins Y.Doc („closure“).
   */
  setOverlay(upsert: Iterable<Node>, remove: Iterable<NodeId> = [], origin: unknown = "closure") {
    const changed = new Set<NodeId>();
    const live = nodesOf(this.ydoc);
    for (const id of remove) if (this.overlay.delete(id) && !live.has(id)) changed.add(id);
    for (const n of upsert) {
      if (this.overlay.get(n.id) === n) continue;
      this.overlay.set(n.id, n);
      if (!live.has(n.id)) changed.add(n.id);
    }
    if (!changed.size) return;
    this.commitNodes(changed);
    this.emit(changed, origin);
  }

  /** Knoten aus der Überlagerung (Hülle), unabhängig davon, ob er gerade im Y.Doc liegt */
  overlayNode(id: NodeId): Node | undefined { return this.overlay.get(id); }

  /**
   * Frühere Stände vergessen (Strang U): Sie lesen ab jetzt den neuesten Stand, ihre Rückwärtsänderungen werden frei.
   * Der Viewer ruft das nach dem Freigeben oder Laden einer großen Seite, sobald niemand mehr einen alten Stand für
   * einen vorher/nachher-Vergleich braucht – alte Render-Closures behielten sonst alle Knoten der freigegebenen Seite.
   */
  forgetHistory(): void {
    this.store.forget();
    cutLineage();
  }

  subscribe(fn: (doc: MoqliDocument, changed: Set<NodeId>, origin: unknown) => void): () => void {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }

  destroy() {
    nodesOf(this.ydoc).unobserveDeep(this.onNodes);
    for (const t of TABLES) this.ydoc.getMap(t).unobserveDeep(this.onTables);
    this.ydoc.getMap("meta").unobserveDeep(this.onTables);
    this.listeners.clear();
  }
}

/** Tiefer Vergleich von JSON-Werten (fehlende und undefinierte Felder gelten als gleich) */
export function sameJsonValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  const aa = Array.isArray(a), ba = Array.isArray(b);
  if (aa !== ba) return false;
  if (aa) {
    const x = a as unknown[], y = b as unknown[];
    if (x.length !== y.length) return false;
    for (let i = 0; i < x.length; i++) if (!sameJsonValue(x[i], y[i])) return false;
    return true;
  }
  const x = a as Record<string, unknown>, y = b as Record<string, unknown>;
  let n = 0;
  for (const k in x) {
    if (x[k] === undefined) continue;
    n++;
    if (!sameJsonValue(x[k], y[k])) return false;
  }
  for (const k in y) if (y[k] !== undefined) n--;
  return n === 0;
}

// ---------- Bearbeiten ----------

/** Ist `ancestor` ein Vorfahr von `id` (oder gleich)? */
export function isAncestor(doc: MoqliDocument, ancestor: NodeId, id: NodeId): boolean {
  for (let cur: NodeId | null = id, i = 0; cur && i < 10_000; i++) {
    if (cur === ancestor) return true;
    cur = doc.nodes[cur]?.parentId ?? null;
  }
  return false;
}

/**
 * Quelle für Knoten, die nicht im Y.Doc liegen, aber angezeigt werden (seitenweise: schreibgeschützte Hülle als einfache
 * Objekte, Strang F). `setNodeFields` legt einen solchen Knoten beim Schreiben erst im Y.Doc an (in derselben
 * Transaktion) – wer das Y.Doc beobachtet (`PageDocBridge`), sieht dann einen Schreibversuch und kann ihn zurücknehmen
 * bzw. die zuständige Seite laden. Ohne Quelle bleibt es beim Fehler „gibt es nicht“.
 */
const missingNodeSources = new WeakMap<Y.Doc, (id: NodeId) => Node | undefined>();
export function setMissingNodeSource(yd: Y.Doc, source: ((id: NodeId) => Node | undefined) | undefined) {
  if (source) missingNodeSources.set(yd, source); else missingNodeSources.delete(yd);
}

/** Felder eines Knotens setzen (undefined löscht ein Feld). */
export function setNodeFields(yd: Y.Doc, id: NodeId, fields: Partial<Node>, origin: unknown = "local") {
  const m = nodesOf(yd).get(id);
  if (!m) {
    const n = missingNodeSources.get(yd)?.(id);
    if (!n) throw new Error(`Knoten ${id} gibt es nicht`);
    yd.transact(() => { nodesOf(yd).set(id, nodeYMapFor(yd, n)); setNodeFields(yd, id, fields, origin); }, origin);
    return;
  }
  const compact = isCompactNodeMap(m);
  yd.transact(() => {
    for (const [k, v] of Object.entries(fields)) {
      // Pflichtlisten nie löschen, sondern leeren
      const val = v === undefined && (REQUIRED_LISTS as readonly string[]).includes(k) ? [] : v;
      if (compact) setNodeField(m, k, val);
      else if (val === undefined) m.delete(k);
      else if (JSON.stringify(m.get(k)) !== JSON.stringify(val)) m.set(k, val);
    }
  }, origin);
}

/** Knoten nach `setNodeFields` als Objekt, ohne Y.Doc (undefined entfernt das Feld, Pflichtlisten werden leer) */
export function withNodeFields(n: Node, fields: Partial<Node>): Node {
  const out = { ...n } as Record<string, unknown>;
  for (const [k, v] of Object.entries(fields)) {
    const val = v === undefined && (REQUIRED_LISTS as readonly string[]).includes(k) ? [] : v;
    if (val === undefined) delete out[k]; else out[k] = val;
  }
  return out as unknown as Node;
}

/** Tabelle nach `setTableEntries` als Objekt, ohne Y.Doc (undefined entfernt den Eintrag) */
export function withTableEntries<T>(table: Record<string, T> | undefined, entries: Record<string, T | undefined>): Record<string, T> {
  const out = { ...table };
  for (const [k, v] of Object.entries(entries)) { if (v === undefined) delete out[k]; else out[k] = v; }
  return out;
}

/** Mehrere Knoten in einer Transaktion ändern (ein Undo-Schritt). */
export function updateNodes(yd: Y.Doc, changes: Record<NodeId, Partial<Node>>, origin: unknown = "local") {
  yd.transact(() => { for (const [id, f] of Object.entries(changes)) setNodeFields(yd, id, f, origin); }, origin);
}

/**
 * Live-Dokument auf die aktuelle Modellversion heben (geänderte Felder als normale Yjs-Änderungen,
 * damit verbundene Replikate sie per Sync erhalten). Liefert true, wenn etwas geändert wurde.
 */
export function migrateYDoc(yd: Y.Doc, origin: unknown = "migration"): boolean {
  const meta = yd.getMap<unknown>("meta");
  if (((meta.get("modelVersion") as number | undefined) ?? 0) >= MODEL_VERSION) return false;
  const before = fromYDoc(yd);
  const after = migrateDocument(before);
  yd.transact(() => {
    const nodes = nodesOf(yd);
    for (const [id, n] of Object.entries(after.nodes)) {
      const old = before.nodes[id];
      const m = nodes.get(id);
      if (!m || n === old) continue;
      for (const k of ["text", "component", "derived"] as const) if (n[k] !== old?.[k]) m.set(k, n[k]);
    }
    // neue Pfade (3 → 4: Geometrie aus Vektornetzen)
    if (after.paths !== before.paths) {
      const pm = yd.getMap<unknown>("paths");
      for (const [k, v] of Object.entries(after.paths)) if (!pm.has(k)) pm.set(k, v);
    }
    meta.set("modelVersion", MODEL_VERSION);
  }, origin);
  return true;
}

/** Geometrie nachtragen (siehe `geometryFromFull`): Pfade ergänzen, `derived` der Knoten ersetzen */
export function setDerivedGeometry(yd: Y.Doc, patch: { derived: Record<string, NonNullable<Node["derived"]>>; paths: Record<string, string> }, origin: unknown = "migration") {
  const nodes = nodesOf(yd);
  const pm = yd.getMap<unknown>("paths");
  yd.transact(() => {
    for (const [k, v] of Object.entries(patch.paths)) if (!pm.has(k)) pm.set(k, v);
    for (const [id, d] of Object.entries(patch.derived)) nodes.get(id)?.set("derived", d);
  }, origin);
}

/** Gemeinsame Pfade (z. B. Glyphen der Textengine) ergänzen; vorhandene bleiben unverändert. */
/** Farbprofil der Datei setzen (sRGB ist der Standard und wird nicht gespeichert) */
export function setColorProfile(yd: Y.Doc, profile: import("./index.ts").ColorProfile, origin: unknown = "local") {
  const meta = yd.getMap<unknown>("meta");
  if (profile === "srgb") meta.delete("colorProfile"); else meta.set("colorProfile", profile);
}

export function addPaths(yd: Y.Doc, paths: Record<string, string>, origin: unknown = "local") {
  const m = yd.getMap<unknown>("paths");
  const fresh = Object.entries(paths).filter(([k]) => !m.has(k));
  if (fresh.length) yd.transact(() => { for (const [k, v] of fresh) m.set(k, v); }, origin);
}

/** Einträge einer Tabelle (Variablen, Collections, …) setzen; `undefined` löscht */
export function setTableEntries(yd: Y.Doc, table: "variables" | "variableCollections" | "styles" | "assets" | "languages" | "translations" | "dataSources" | "annotationCategories", entries: Record<string, unknown>, origin: unknown = "local") {
  const m = yd.getMap<unknown>(table);
  yd.transact(() => {
    for (const [k, v] of Object.entries(entries)) {
      // Pflichtlisten nie löschen, sondern leeren
      const val = v === undefined && (REQUIRED_LISTS as readonly string[]).includes(k) ? [] : v;
      if (val === undefined) m.delete(k);
      else if (JSON.stringify(m.get(k)) !== JSON.stringify(val)) m.set(k, val);
    }
  }, origin);
}

export function insertNodes(yd: Y.Doc, list: Node[], origin: unknown = "local") {
  const nodes = nodesOf(yd);
  yd.transact(() => { for (const n of list) nodes.set(n.id, nodeYMapFor(yd, n)); }, origin);
}

/**
 * Knoten einfügen bzw. ersetzen, dabei bei vorhandenen nur die geänderten Felder schreiben (fehlende löschen) –
 * hält Updates klein, wenn viele große Knoten nur in einem Feld abweichen (z. B. Bibliothek verknüpfen).
 */
export function upsertNodes(yd: Y.Doc, list: Node[], origin: unknown = "local") {
  const nodes = nodesOf(yd);
  yd.transact(() => {
    for (const n of list) {
      const m = nodes.get(n.id);
      if (!m) { nodes.set(n.id, nodeYMapFor(yd, n)); continue; }
      if (isCompactNodeMap(m)) {
        // kompakt: fehlende Felder löschen, übrige über das Format (Standardwerte entfallen)
        for (const k of [...m.keys()]) if ((n as unknown as Record<string, unknown>)[k] === undefined) m.delete(k);
        for (const [k, v] of Object.entries(n)) setNodeField(m, k, v);
        continue;
      }
      for (const k of [...m.keys()]) if ((n as unknown as Record<string, unknown>)[k] === undefined) m.delete(k);
      for (const [k, v] of Object.entries(n)) if (v !== undefined && JSON.stringify(m.get(k)) !== JSON.stringify(v)) m.set(k, v);
    }
  }, origin);
}

/** Knoten samt Nachfahren löschen. */
export function deleteNodes(yd: Y.Doc, doc: MoqliDocument, ids: NodeId[], origin: unknown = "local") {
  const nodes = nodesOf(yd);
  const all = new Set<NodeId>();
  const kids = new Map<NodeId, NodeId[]>();
  for (const n of Object.values(doc.nodes)) if (n.parentId) kids.set(n.parentId, [...(kids.get(n.parentId) ?? []), n.id]);
  // Kinder nach dem Stand von `doc`, aber nur, wenn sie im Live-Dokument noch dort hängen: wer im selben Zug
  // herausgeschoben wurde (move, dann delete des alten Elternteils), bleibt erhalten
  const stillUnder = (c: NodeId, id: NodeId) => { const y = nodes.get(c); return !y || y.get("parentId") === undefined || y.get("parentId") === id; };
  const walk = (id: NodeId) => { if (all.has(id)) return; all.add(id); for (const c of kids.get(id) ?? []) if (stillUnder(c, id)) walk(c); };
  for (const id of ids) walk(id);
  // Knoten außerhalb des Y.Doc (seitenweise: angesehene Seite, Strang W): kurz anlegen und löschen, damit die Brücke den
  // Löschversuch sieht (wie `setNodeFields`)
  const source = missingNodeSources.get(yd);
  yd.transact(() => {
    for (const id of all) {
      if (nodes.has(id)) { nodes.delete(id); continue; }
      const n = source?.(id);
      // leere Map genügt: Die Brücke sieht nur Anlegen und Löschen des Schlüssels
      if (n) { nodes.set(id, new Y.Map()); nodes.delete(id); }
    }
  }, origin);
  return all;
}

/** Update als Base64 (für JSON-Transport) */
export const encodeUpdate = (u: Uint8Array) => {
  let s = "";
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
};
export const decodeUpdate = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
