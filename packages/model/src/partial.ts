/**
 * Seitenweise Dokumente (ADR 0006, docs/19): Abhängigkeitshülle und Seitenpakete.
 *
 * Ein Seitenpaket ist ein gültiges MoqliDocument mit Wurzel, allen Seitenknoten (flach), dem Teilbaum der geladenen
 * Seiten und ihrer Abhängigkeitshülle: transitiv referenzierte Hauptkomponenten (Varianten einzeln, ihr Set flach als Vorfahre),
 * Swap-Ziele, Slot-Rahmen und Ersatzkomponenten samt Teilbaum und Vorfahren. Pfade und Bilder sind auf
 * das Benutzte gefiltert, Variablen, Stile und übrige Tabellen vollständig (klein und seitenübergreifend).
 *
 * Dieselben Funktionen nutzen der Browser (Worker) und der Server – das Paket aus `pagePackage` muss die Seite exakt so
 * darstellen wie das Volldokument (Orakeltest in test/partial.test.ts).
 */
import { buildChildIndex, type MoqliDocument, type Node, type NodeId } from "./index.ts";

/** Kennzeichen eines Teil-Dokuments: welche Seiten vollständig geladen sind */
export interface PartialInfo {
  /** vollständig geladene Seiten (ihre Teilbäume samt Hülle sind vorhanden) */
  pages: NodeId[];
  /** Knotenzahl je Seite im vollständigen Dokument (für Anzeige und Budget) */
  nodeCounts?: Record<NodeId, number>;
}

export type PartialDocument = MoqliDocument & { partial?: PartialInfo };

/** Ist das Dokument nur teilweise geladen? */
export function isPartial(doc: MoqliDocument): doc is PartialDocument & { partial: PartialInfo } {
  return !!(doc as PartialDocument).partial;
}

/** Knoten-IDs, auf die ein Knoten für die Darstellung verweist (Komponenten, Swap-Ziele, Slot-Rahmen, Ersatz, Musterquellen) */
export function nodeRefs(n: Node, out: NodeId[] = []): NodeId[] {
  const c = n.component;
  if (c) {
    out.push(c.componentId);
    for (const v of Object.values(c.props ?? {})) if (typeof v === "string" && v) out.push(v);
    for (const o of c.overrides) {
      if (o.props.swapComponentId) out.push(o.props.swapComponentId);
      for (const v of Object.values(o.props.componentProps ?? {})) if (typeof v === "string" && v) out.push(v);
    }
  }
  if (n.deprecated?.replacement) out.push(n.deprecated.replacement);
  // Musterquellen (Strang U): die Füllung zeichnet die Quelle samt Teilbaum – auch von einer anderen Seite
  for (const p of n.fills ?? []) if (p.type === "pattern") out.push(p.sourceId);
  for (const p of n.stroke?.paints ?? []) if (p.type === "pattern") out.push(p.sourceId);
  for (const d of n.componentProps ?? []) {
    if (typeof d.default === "string" && d.default) out.push(d.default);
    if (d.type === "instance-swap") out.push(...(d.preferred ?? []));
  }
  return out;
}

const subtreeInto = (id: NodeId, children: Map<NodeId, Node[]>, out: Set<NodeId>, queue?: NodeId[]) => {
  const stack = [id];
  while (stack.length) {
    const x = stack.pop()!;
    if (out.has(x)) continue;
    out.add(x);
    queue?.push(x);
    for (const c of children.get(x) ?? []) stack.push(c.id);
  }
};

/** Zuschnitt eines Seitenpakets */
export interface PackageOptions {
  /**
   * Benutzte Komponenten in Sets mit dem ganzen Set (alle Varianten samt deren Hülle) statt nur der benutzten Variante –
   * für Funktionen, die alle Varianten brauchen (Code erzeugen, Code Connect, Komponenten-Dateien). Größer; nur für
   * einzelne Abfragen, nicht für den Browser.
   */
  fullSets?: boolean;
}

/**
 * Abhängigkeitshülle: alle Knoten, die zum Darstellen der Teilbäume unter `roots` nötig sind (ohne die Teilbäume selbst
 * und ohne Vorfahren).
 */
export function dependencyClosure(doc: MoqliDocument, children: Map<NodeId, Node[]>, roots: Iterable<NodeId>, opts: PackageOptions = {}): Set<NodeId> {
  const own = new Set<NodeId>();
  const queue: NodeId[] = [];
  for (const r of roots) subtreeInto(r, children, own, queue);
  const need = new Set<NodeId>();
  const seen = new Set<NodeId>();
  const refs: NodeId[] = [];
  while (queue.length) {
    const n = doc.nodes[queue.pop()!];
    if (!n) continue;
    refs.length = 0;
    for (const ref of nodeRefs(n, refs)) {
      if (seen.has(ref)) continue;
      seen.add(ref);
      const target = doc.nodes[ref];
      if (!target) continue; // Text-Werte von Eigenschaften oder nicht übernommene Bibliothekskomponenten
      // Komponenten in Sets: nur die benutzte Variante; das Set selbst kommt flach als Vorfahre dazu (pagePackage).
      // Ganze Sets würden transitiv fast die ganze Bibliothek nachziehen (Designsystem: 45k statt 7k Knoten); die Variantenwahl
      // lädt das Set bei Bedarf nach.
      // `fullSets`: das ganze Set samt aller Varianten (Code-Erzeugung, Code Connect – Strang V)
      const parent = opts.fullSets && target.parentId ? doc.nodes[target.parentId] : undefined;
      const root = parent?.type === "component-set" ? parent.id : ref;
      if (own.has(root) || need.has(root)) continue;
      const before = need.size;
      const fresh: NodeId[] = [];
      subtreeInto(root, children, need, fresh);
      if (need.size > before) for (const x of fresh) if (!own.has(x)) queue.push(x);
    }
  }
  for (const x of own) need.delete(x);
  return need;
}

const scanInto = (value: unknown, paths: Set<string>, images: Set<string>) => {
  if (!value || typeof value !== "object") return;
  if (Array.isArray(value)) { for (const v of value) scanInto(v, paths, images); return; }
  for (const [k, v] of Object.entries(value)) {
    if (k === "pathId" && typeof v === "string") paths.add(v);
    else if (k === "imageHash" && typeof v === "string") images.add(v);
    else if (v && typeof v === "object") scanInto(v, paths, images);
  }
};

/** Pfad-IDs (`pathId`) und Bild-Hashes (`imageHash`) in einem Wert sammeln – dieselbe Suche wie für Seitenpakete (Ablage v2) */
export function collectPathsAndImages(value: unknown, paths: Set<string>, images: Set<string>): void { scanInto(value, paths, images); }

/** Knotenzahl je Seite (Teilbaum ohne Seitenknoten) */
export function pageNodeCounts(doc: MoqliDocument, children = buildChildIndex(doc)): Record<NodeId, number> {
  const out: Record<NodeId, number> = {};
  for (const p of children.get(doc.rootId) ?? []) {
    const s = new Set<NodeId>();
    subtreeInto(p.id, children, s);
    out[p.id] = s.size - 1;
  }
  return out;
}

/**
 * Seitenpaket für `pageIds` (siehe Dateikopf). `extraRoots` lädt zusätzliche Teilbäume samt Hülle (z. B. einzelne
 * nachgeladene Knoten). Das Ergebnis teilt Knotenobjekte mit `doc` (nicht verändern).
 */
export function pagePackage(doc: MoqliDocument, children: Map<NodeId, Node[]>, pageIds: NodeId[], extraRoots: NodeId[] = [], opts: PackageOptions = {}): PartialDocument {
  const roots = [...pageIds.filter((p) => doc.nodes[p]), ...extraRoots.filter((x) => doc.nodes[x])];
  const keep = new Set<NodeId>();
  for (const r of roots) subtreeInto(r, children, keep);
  for (const x of dependencyClosure(doc, children, roots, opts)) keep.add(x);
  // Vorfahren (flach) und alle Seiten (flach)
  for (const x of [...keep]) {
    let p = doc.nodes[x]?.parentId;
    while (p && !keep.has(p)) { keep.add(p); p = doc.nodes[p]?.parentId ?? null; }
  }
  keep.add(doc.rootId);
  for (const p of children.get(doc.rootId) ?? []) keep.add(p.id);
  const nodes: Record<NodeId, Node> = {};
  const paths = new Set<string>(), images = new Set<string>();
  for (const x of keep) { const n = doc.nodes[x]; if (!n) continue; nodes[x] = n; scanInto(n, paths, images); }
  for (const s of Object.values(doc.styles ?? {})) scanInto(s, paths, images);
  const pickedPaths: Record<string, string> = {};
  for (const id of paths) if (doc.paths[id] !== undefined) pickedPaths[id] = doc.paths[id]!;
  const assets: MoqliDocument["assets"] = {};
  for (const h of images) if (doc.assets[h]) assets[h] = doc.assets[h]!;
  // Bewegtbild-Assets (Video/Lottie) hängen am Standbild; ihre Einträge sind klein – alle mitnehmen, die nicht Bild sind
  for (const [h, a] of Object.entries(doc.assets)) if (!assets[h] && !a.mime.startsWith("image/")) assets[h] = a;
  return {
    ...doc, nodes, paths: pickedPaths, assets,
    partial: { pages: pageIds.filter((p) => doc.nodes[p]), nodeCounts: pageNodeCounts(doc, children) },
  };
}

/**
 * Paket in ein Teil-Dokument einmischen (neue Seiten, nachgeladene Knoten). Liefert ein neues Dokument; vorhandene
 * Knoten bleiben erhalten (sie können lokal neuer sein), Tabellen werden ergänzt.
 */
export function mergePackage(into: PartialDocument, pkg: PartialDocument): PartialDocument {
  const nodes = { ...pkg.nodes, ...into.nodes };
  const pages = [...new Set([...(into.partial?.pages ?? []), ...(pkg.partial?.pages ?? [])])];
  return {
    ...into, nodes,
    paths: { ...pkg.paths, ...into.paths },
    assets: { ...pkg.assets, ...into.assets },
    partial: { pages, nodeCounts: { ...into.partial?.nodeCounts, ...pkg.partial?.nodeCounts } },
  };
}

/** Ist eine Seite im (Teil-)Dokument vollständig vorhanden? */
export function hasPage(doc: MoqliDocument, pageId: NodeId): boolean {
  const p = (doc as PartialDocument).partial;
  return !p || p.pages.includes(pageId);
}

/** Meldet Knoten, die beim Auflösen eines Teil-Dokuments fehlten (Komponente einer Instanz nicht geladen) */
export type MissingNodeListener = (doc: PartialDocument, id: NodeId) => void;
const missingListeners = new Set<MissingNodeListener>();

/** Auf fehlende Knoten in Teil-Dokumenten hören (z. B. um sie nachzuladen); liefert die Abmeldung */
export function onMissingNode(fn: MissingNodeListener): () => void {
  missingListeners.add(fn);
  return () => { missingListeners.delete(fn); };
}

/** Vom Auflöser aufgerufen: fehlender Knoten `id` in `doc`; kostet nichts bei vollständigen Dokumenten */
export function reportMissingNode(doc: MoqliDocument, id: NodeId): void {
  if (!missingListeners.size || !(doc as PartialDocument).partial) return;
  for (const l of missingListeners) l(doc as PartialDocument, id);
}
