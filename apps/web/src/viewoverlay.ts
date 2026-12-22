/**
 * Mode- und Sprachansicht als Überlagerung statt Dokumentkopie (docs/19 „Stand Strang AA“).
 *
 * Bisher baute der Viewer bei gewählten Variablen-Modes je Änderung eine neue Knotentabelle (`applyModes`: alle
 * Knoten kopiert, bei 100k ≈ 100.000 Einträge) und kopierte für die Sprachansicht alle Pfade des Dokuments in die
 * Pfadtabelle des Text-Hooks. Alte Render-Closures (siehe forgethistory.ts) hielten diese Kopien fest. Jetzt liest die
 * Ansicht durch eine Überlagerung: Knoten werden erst beim Zugriff umgefärbt (gemerkt je Knotenobjekt), Pfade des
 * Hooks liegen über denen des Dokuments. Die Überlagerung hält nur die geteilte Tabelle und die tatsächlich
 * umgefärbten Knoten.
 *
 * Für Worker (Export) taugt eine Überlagerung nicht (Proxy lässt sich nicht klonen): `plainDocument` macht daraus
 * einfache Tabellen.
 */
import { modePainter, type ModeSelection, type MoqliDocument, type Node, type NodeId } from "@moqli/model";

const overlays = new WeakSet<object>();
/** Grundtabelle je Knoten-Überlagerung */
const tables = new WeakMap<object, Record<string, Node>>();
/** Umfärben je Mode-Ansicht (für den Kindindex der Ansicht) */
const painters = new WeakMap<MoqliDocument, { base: MoqliDocument; paint: (n: Node) => Node }>();

/** Dokument unter einer Mode-Auswahl: gleiche Tabellen, gebundene Farben beim Lesen ersetzt; ohne Auswahl `doc` selbst */
export function modeView(doc: MoqliDocument, modes: ModeSelection): MoqliDocument {
  if (!Object.keys(modes).length) return doc;
  const paint = modePainter(doc, modes);
  const memo = new WeakMap<Node, Node>();
  const nodes = new Proxy(doc.nodes, {
    get(t, k) {
      const n = Reflect.get(t, k) as unknown;
      if (typeof k !== "string" || !n || typeof n !== "object") return n;
      let m = memo.get(n as Node);
      if (!m) { m = paint(n as Node) ?? (n as Node); memo.set(n as Node, m); }
      return m;
    },
    set() { return false; },
    deleteProperty() { return false; },
  });
  overlays.add(nodes);
  tables.set(nodes, nodeTable(doc));
  const view = { ...doc, nodes };
  painters.set(view, { base: doc, paint: (n) => { let m = memo.get(n); if (!m) { m = paint(n) ?? n; memo.set(n, m); } return m; } });
  return view;
}

/**
 * Kindindex einer Mode-Ansicht über dem Index des Grunddokuments: Listen werden erst beim Lesen umgefärbt (gemerkt je
 * Liste); unveränderte Listen bleiben dieselben Arrays. Nur lesen – Schreiben gilt für die Ansicht allein.
 */
class ModeChildren extends Map<NodeId, Node[]> {
  readonly #base: Map<NodeId, Node[]>;
  readonly #paint: (n: Node) => Node;
  readonly #memo = new WeakMap<Node[], Node[]>();
  readonly #own = new Map<NodeId, Node[] | undefined>();
  constructor(base: Map<NodeId, Node[]>, paint: (n: Node) => Node) { super(); this.#base = base; this.#paint = paint; }
  #list(l: Node[]): Node[] {
    let m = this.#memo.get(l);
    if (!m) {
      const p = l.map(this.#paint);
      m = p.some((n, i) => n !== l[i]) ? p : l;
      this.#memo.set(l, m);
    }
    return m;
  }
  override get(k: NodeId): Node[] | undefined {
    if (this.#own.has(k)) return this.#own.get(k);
    const l = this.#base.get(k);
    return l && this.#list(l);
  }
  override has(k: NodeId): boolean { return this.#own.has(k) ? this.#own.get(k) !== undefined : this.#base.has(k); }
  override set(k: NodeId, v: Node[]): this { this.#own.set(k, v); return this; }
  override delete(k: NodeId): boolean { const had = this.has(k); this.#own.set(k, undefined); return had; }
  override *entries(): MapIterator<[NodeId, Node[]]> {
    for (const k of this.keys()) { const v = this.get(k); if (v) yield [k, v]; }
  }
  override *keys(): MapIterator<NodeId> {
    for (const k of this.#base.keys()) if (!this.#own.has(k) || this.#own.get(k)) yield k;
    for (const [k, v] of this.#own) if (v && !this.#base.has(k)) yield k;
  }
  override *values(): MapIterator<Node[]> { for (const [, v] of this.entries()) yield v; }
  override forEach(fn: (value: Node[], key: NodeId, map: Map<NodeId, Node[]>) => void, thisArg?: unknown): void {
    for (const [k, v] of this.entries()) fn.call(thisArg, v, k, this);
  }
  override [Symbol.iterator](): MapIterator<[NodeId, Node[]]> { return this.entries(); }
  sizeOf(): number { let n = 0; for (const _ of this.keys()) n++; return n; }
}
Object.defineProperty(ModeChildren.prototype, "size", { get(this: ModeChildren) { return this.sizeOf(); }, configurable: true });

/**
 * Kindindex für eine Ansicht: Ist `doc` eine Mode-Ansicht von `current`, eine Überlagerung über `base` (der Index von
 * `current`) statt eines neu aufgebauten Index; sonst `undefined`.
 */
export function viewChildren(doc: MoqliDocument, current: MoqliDocument, base: Map<NodeId, Node[]> | undefined): Map<NodeId, Node[]> | undefined {
  const p = painters.get(doc);
  return p && base && p.base === current ? new ModeChildren(base, p.paint) : undefined;
}

/** Knotentabelle hinter einer Ansicht (bei Überlagerungen die geteilte Grundtabelle) */
export function nodeTable(doc: MoqliDocument): Record<string, Node> {
  return tables.get(doc.nodes) ?? doc.nodes;
}

/**
 * Pfadtabelle mit eigenen Einträgen über einer Grundtabelle: Lesen zuerst eigene, dann `base`; Schreiben nur in die
 * eigenen (z. B. neue Glyphen der Sprachansicht).
 */
export function layeredPaths(base: Record<string, string>, own: Record<string, string> = {}): Record<string, string> {
  const has = (k: PropertyKey) => typeof k === "string" && Object.prototype.hasOwnProperty.call(base, k);
  const p = new Proxy(own, {
    get: (t, k) => (k in t ? Reflect.get(t, k) : typeof k === "string" ? base[k] : undefined),
    has: (t, k) => k in t || has(k),
    ownKeys: (t) => [...new Set([...Reflect.ownKeys(t), ...Object.keys(base)])],
    getOwnPropertyDescriptor: (t, k) => Reflect.getOwnPropertyDescriptor(t, k)
      ?? (has(k) ? { value: base[k as string], writable: true, enumerable: true, configurable: true } : undefined),
  });
  overlays.add(p);
  return p;
}

/** einfache Tabellen statt Überlagerungen (zum Übergeben an einen Worker); ohne Überlagerung `doc` selbst */
export function plainDocument(doc: MoqliDocument): MoqliDocument {
  const nodes = overlays.has(doc.nodes) ? { ...doc.nodes } : doc.nodes;
  const paths = overlays.has(doc.paths) ? { ...doc.paths } : doc.paths;
  return nodes === doc.nodes && paths === doc.paths ? doc : { ...doc, nodes, paths };
}
