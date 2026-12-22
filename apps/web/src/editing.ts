/**
 * Hilfen für den Editor: welche obersten Frames nach einer Änderung neu gezeichnet werden müssen,
 * Kinderindex schrittweise nachführen, Verschieben in Elternkoordinaten.
 */
import { componentRefs, onlyUnseenChange, topsUsingComponents } from "./componentrefs.ts";
import { between, buildChildIndex, childrenOf, derivedValue, multiply, VersionedMap, type Matrix, type MoqliDocument, type Node, type NodeId, type Paint } from "@moqli/model";

/**
 * Oberste Knoten einer Seite, die von Änderungen betroffen sind: die obersten Knoten der geänderten Ebenen und – bei
 * Änderungen in einer Komponente – die obersten Knoten mit Instanzen davon (auch verschachtelt, `componentrefs.ts`).
 * Ändert sich an einer Komponente nur, was Instanzen nicht zeigen (Name, Sperre …), bleiben deren Instanzen stehen.
 * „all“, wenn sich die Quelle einer Musterfüllung oder der Variablen-Mode der Seite geändert hat.
 */
export function dirtyTops(prev: MoqliDocument, next: MoqliDocument, changed: Iterable<NodeId>, pageId: string, children?: Map<NodeId, Node[]>): Set<NodeId> | "all" {
  const out = new Set<NodeId>();
  const sources = new Set([...patternSourcesOf(prev), ...patternSourcesOf(next)]);
  const components = [new Set<NodeId>(), new Set<NodeId>()];
  for (const id of changed) {
    // Variablen-Mode der Seite gilt für alle Ebenen darauf
    if (id === pageId && JSON.stringify(prev.nodes[id]?.variableModes) !== JSON.stringify(next.nodes[id]?.variableModes)) return "all";
    const unseen = onlyUnseenChange(prev.nodes[id], next.nodes[id]);
    [prev, next].forEach((d, i) => {
      let cur = d.nodes[id];
      for (let k = 0; cur && k < 10_000; k++) {
        // Komponenten darüber sehen anders aus; ein Set nur, wenn es selbst geändert ist (Eigenschaften aller Varianten)
        if (!unseen && (cur.type === "component" || (cur.type === "component-set" && cur.id === id))) components[i]!.add(cur.id);
        if (sources.has(cur.id)) { out.add(ALL); break; }
        if (cur.parentId === pageId) { out.add(cur.id); break; }
        if (cur.type === "page") break;
        cur = cur.parentId ? d.nodes[cur.parentId] : undefined;
      }
    });
    if (out.has(ALL)) return "all";
  }
  for (const [i, d] of [prev, next].entries()) {
    if (!components[i]!.size) continue;
    // Kindindex (des neuen Stands) auch für den Vorstand: Varianten eines Sets, die es nur vorher gab, sind selbst
    // geändert und oben schon erfasst – sonst lief die Suche nach Varianten über alle Knoten der Datei
    const tops = topsUsingComponents(d, componentRefs(d), components[i]!, pageId, { children, stop: (id) => sources.has(id) });
    if (tops === "all") return "all";
    for (const t of tops) out.add(t);
  }
  return out;
}
const ALL = "\u0000all";

/** Quellen aller Musterfüllungen eines Dokuments (gemerkt je Dokumentstand, über Änderungen ohne Muster hinweg wiederverwendet) */
const sourceCache = new WeakMap<MoqliDocument, Set<NodeId>>();
const hasPattern = (n: Node | undefined) => !!n && (n.fills.some((p) => p.type === "pattern") || !!n.stroke?.paints.some((p) => p.type === "pattern"));
export function patternSourcesOf(doc: MoqliDocument): Set<NodeId> {
  return derivedValue(sourceCache, doc, (d) => {
    const s = new Set<NodeId>();
    for (const n of Object.values(d.nodes)) {
      for (const p of n.fills) if (p.type === "pattern") s.add(p.sourceId);
      for (const p of n.stroke?.paints ?? []) if (p.type === "pattern") s.add(p.sourceId);
    }
    return s;
  }, { relevant: (a, b) => hasPattern(a) || hasPattern(b) });
}

const byPosition = (a: Node, b: Node) => (a.position < b.position ? -1 : a.position > b.position ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * Kinderindex nach Änderungen: nur betroffene Elternlisten werden neu gebaut. Ist `index` der neueste Stand einer
 * `VersionedMap`, entsteht der neue Index ohne Kopie der ganzen Map (neue Identität, `index` behält seinen Inhalt);
 * sonst wird einmal kopiert und das Ergebnis ist ab dann fortschreibbar.
 */
export function patchChildIndex(index: Map<NodeId, Node[]>, prev: MoqliDocument, next: MoqliDocument, changed: Set<NodeId>): Map<NodeId, Node[]> {
  if (changed.size > 2000) return VersionedMap.of(buildChildIndex(next));
  const parents = new Set<NodeId>();
  for (const id of changed) {
    const a = prev.nodes[id]?.parentId, b = next.nodes[id]?.parentId;
    if (a) parents.add(a);
    if (b) parents.add(b);
  }
  const updates: [NodeId, Node[] | undefined][] = [];
  for (const p of parents) {
    const list = (index.get(p) ?? []).filter((n) => !changed.has(n.id));
    for (const id of changed) { const n = next.nodes[id]; if (n && n.parentId === p) list.push(n); }
    list.sort(byPosition);
    updates.push([p, list.length ? list : undefined]);
  }
  if (index instanceof VersionedMap && index.canAdvance) return index.next(updates);
  const out = new Map(index);
  for (const [p, list] of updates) { if (list) out.set(p, list); else out.delete(p); }
  return VersionedMap.of(out);
}

/** Kinderindex eines Dokuments, schrittweise fortschreibbar (`patchChildIndex`) */
export function liveChildIndex(doc: MoqliDocument): Map<NodeId, Node[]> {
  return VersionedMap.of(buildChildIndex(doc));
}

/**
 * Ab dieser Knotenzahl startet das Bearbeiten nicht mehr von selbst (Live-Stand mit ungespeicherten Änderungen):
 * Bearbeiten lädt den ganzen Yjs-Stand zusätzlich, bei großen Dateien soll das eine bewusste Entscheidung sein
 * (docs/19, Phase 0.5).
 */
export const AUTO_EDIT_MAX_NODES = 20_000;

/** Knotenzahl einer Datei laut Metadaten (Statistik bzw. Summe der Seiten, die größere Angabe) */
export function fileNodeCount(meta: { stats?: { nodes?: number }; pages?: { nodeCount?: number }[] }): number {
  const pages = (meta.pages ?? []).reduce((k, p) => k + (p.nodeCount ?? 0), 0);
  return Math.max(meta.stats?.nodes ?? 0, pages);
}

/** Soll eine Datei mit ungespeicherten Live-Änderungen das Bearbeiten selbst starten? */
export const autoEditAllowed = (meta: Parameters<typeof fileNodeCount>[0]) => fileNodeCount(meta) < AUTO_EDIT_MAX_NODES;

/** Verschiebung (Seitenkoordinaten) in die Translation des Knotens umrechnen, auf ganze Pixel gerundet. */
export function movedTransform(t: Matrix, world: Matrix, dx: number, dy: number): Matrix {
  // Elternwelt = Welt × T⁻¹; nur der lineare Teil zählt für die Richtung
  const [a, b, c, d] = parentLinear(world, t);
  const det = a * d - b * c || 1;
  const lx = (d * dx - c * dy) / det, ly = (-b * dx + a * dy) / det;
  return [t[0], t[1], t[2], t[3], Math.round(t[4] + lx), Math.round(t[5] + ly)];
}

function parentLinear(world: Matrix, t: Matrix): [number, number, number, number] {
  // Welt = P × T  →  P = Welt × T⁻¹ (linearer Anteil)
  const det = t[0] * t[3] - t[1] * t[2] || 1;
  const i0 = t[3] / det, i1 = -t[1] / det, i2 = -t[2] / det, i3 = t[0] / det;
  return [world[0] * i0 + world[2] * i1, world[1] * i0 + world[3] * i1, world[0] * i2 + world[2] * i3, world[1] * i2 + world[3] * i3];
}

/**
 * Knotentypen mit Größengriffen und B/H-Feldern: Formen, die der Renderer ohne Figma-Geometrie selbst zeichnet,
 * dazu Instanzen (Ebenen der Komponente folgen ihren Constraints bzw. dem Auto Layout), Gruppen und boolesche
 * Formen (Kinder skalieren mit)
 */
export const RESIZABLE = new Set<Node["type"]>(["frame", "component", "component-set", "section", "rectangle", "ellipse", "polygon", "star", "line", "instance", "group", "boolean", "slice", "spec"]);

/**
 * Größe von Hand geändert (Griffe, B/H): Wie in Figma wird die geänderte Achse fest – „Hug“ des eigenen Auto Layouts
 * und „Fill“ im Auto Layout des Elternknotens würden die neue Größe sonst gleich wieder überschreiben.
 */
export function fixedAfterResize(n: Node, size: { x: number; y: number }, parent?: Node): Partial<Node> {
  const changed = { x: Math.abs(size.x - n.size.x) > 1e-3, y: Math.abs(size.y - n.size.y) > 1e-3 };
  const out: Partial<Node> = {};
  const al = n.autoLayout;
  if (al) {
    const main = al.direction === "horizontal" ? "x" : "y", cross = main === "x" ? "y" : "x";
    const primary = changed[main] && al.primarySizing === "hug", counter = changed[cross] && al.counterSizing === "hug";
    if (primary || counter) out.autoLayout = { ...al, ...(primary ? { primarySizing: "fixed" as const } : {}), ...(counter ? { counterSizing: "fixed" as const } : {}) };
  }
  const lc = n.layoutChild, pal = parent?.autoLayout;
  if (lc && pal && !lc.absolute) {
    const pMain = pal.direction === "horizontal" ? "x" : "y", pCross = pMain === "x" ? "y" : "x";
    const grow = changed[pMain] && lc.grow > 0, stretch = changed[pCross] && lc.alignSelf === "stretch";
    if (grow || stretch) out.layoutChild = { ...lc, ...(grow ? { grow: 0 } : {}), ...(stretch ? { alignSelf: "auto" as const } : {}) };
  }
  return out;
}

/**
 * Änderung aus dem Inspektor in Knotenfelder übersetzen. Ändern sich Form oder Kontur, ist die von
 * Figma abgeleitete Geometrie veraltet und wird verworfen (der Renderer zeichnet dann selbst).
 */
export function editFields(n: Node, patch: Partial<Node>): Partial<Node> {
  const out: Partial<Node> = { ...patch };
  const shape = ("size" in patch && !sameJson(patch.size, n.size)) || ("cornerRadius" in patch && !sameJson(patch.cornerRadius, n.cornerRadius))
    || ("cornerSmoothing" in patch && (patch.cornerSmoothing ?? 0) !== (n.cornerSmoothing ?? 0))
    || ("polygon" in patch && !sameJson(patch.polygon, n.polygon)) || ("arc" in patch && !sameJson(patch.arc, n.arc));
  const stroke = "stroke" in patch && (patch.stroke?.weight !== n.stroke?.weight || patch.stroke?.align !== n.stroke?.align
    || !sameJson(patch.stroke?.dashes, n.stroke?.dashes) || !sameJson(patch.stroke?.ends, n.stroke?.ends) || patch.stroke?.cap !== n.stroke?.cap || patch.stroke?.join !== n.stroke?.join
    || !sameJson(patch.stroke?.sides, n.stroke?.sides));
  if ((shape || stroke) && n.derived && (n.derived.fillGeometry || n.derived.strokeGeometry)) {
    const { fillGeometry, strokeGeometry, ...rest } = n.derived;
    const keep = { ...rest, ...(shape ? {} : fillGeometry ? { fillGeometry } : {}) };
    out.derived = Object.keys(keep).length ? keep : undefined;
  }
  // Bearbeitete Kontur ersetzt seitenweise Stärken aus den Figma-Rohdaten (sie stehen dann ggf. in `stroke.sides`)
  const figma = n.ext?.figma;
  if (stroke && figma?.["borderStrokeWeightsIndependent"]) out.ext = { ...n.ext, figma: { ...figma, borderStrokeWeightsIndependent: false } };
  return out;
}

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** #rrggbb ↔ Farbe (0..1) */
export function hexToColor(hex: string, a = 1) {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return undefined;
  const d = m[1]!.length === 3 ? m[1]!.replace(/./g, "$&$&") : m[1]!;
  const v = parseInt(d, 16);
  return { r: ((v >> 16) & 255) / 255, g: ((v >> 8) & 255) / 255, b: (v & 255) / 255, a };
}
export function colorToHex(c: { r: number; g: number; b: number }) {
  const h = (x: number) => Math.round(Math.max(0, Math.min(1, x)) * 255).toString(16).padStart(2, "0");
  return `#${h(c.r)}${h(c.g)}${h(c.b)}`;
}

// ---------- Neue Ebenen ----------

export type ShapeTool = "rectangle" | "ellipse" | "frame" | "polygon" | "star" | "line" | "arrow" | "section" | "slice";
export type DrawTool = ShapeTool | "text";
/** Alle Werkzeuge der Fläche: Hand schwenkt, Skalieren (K) zieht die Griffe proportional mit Inhalt (Welle 8.3) */
export type CanvasTool = "select" | "comment" | DrawTool | "pen" | "pencil" | "hand" | "scale";
export const SHAPE_NAME: Record<ShapeTool, string> = { rectangle: "Rechteck", ellipse: "Ellipse", frame: "Frame", polygon: "Polygon", star: "Stern", line: "Linie", arrow: "Pfeil", section: "Section", slice: "Slice" };
/** Werkzeuge, die eine Strecke statt eines Rechtecks aufziehen */
export const isLineTool = (t: string): t is "line" | "arrow" => t === "line" || t === "arrow";

const solid = (r: number, g: number, b: number): Paint => ({ type: "solid", color: { r, g, b, a: 1 }, opacity: 1, visible: true, blendMode: "normal" });

/** Neue ID, die nicht mit importierten Figma-IDs („1:23“) kollidiert */
export function newId(): NodeId {
  const r = crypto.getRandomValues(new Uint32Array(2));
  return `m${r[0]!.toString(36)}${r[1]!.toString(36)}`;
}

/** Inverse einer affinen Matrix */
export function invert(m: Matrix): Matrix {
  const det = m[0] * m[3] - m[1] * m[2] || 1;
  const a = m[3] / det, b = -m[1] / det, c = -m[2] / det, d = m[0] / det;
  return [a, b, c, d, -(a * m[4] + c * m[5]), -(b * m[4] + d * m[5])];
}

/** Schlüssel hinter dem letzten Kind (oberste Ebene) */
export function lastPosition(doc: MoqliDocument, parentId: NodeId, children?: Map<NodeId, Node[]>): string {
  const list = childrenOf(doc, parentId, children);
  return between(list[list.length - 1]?.position ?? null, null);
}

/**
 * Neue Form im Elternknoten anlegen; `rect` in Seitenkoordinaten, `parentWorld` = Weltmatrix des Elternknotens
 * (Einheitsmatrix für die Seite). Lage wird auf ganze Pixel gerundet.
 */
export function newShape(kind: ShapeTool, parentId: NodeId, position: string, parentWorld: Matrix, rect: { x: number; y: number; w: number; h: number }, n: number): Node {
  if (isLineTool(kind)) return newLine(kind, parentId, position, parentWorld, { x: rect.x, y: rect.y }, { x: rect.x + rect.w, y: rect.y }, n);
  const inv = invert(parentWorld);
  const t = multiply(inv, [1, 0, 0, 1, rect.x, rect.y]);
  const transform: Matrix = [t[0], t[1], t[2], t[3], Math.round(t[4]), Math.round(t[5])];
  return {
    id: newId(), type: kind, name: `${SHAPE_NAME[kind]} ${n}`, parentId, position,
    ...(kind === "polygon" ? { polygon: { points: 3 } } : kind === "star" ? { polygon: { points: 5, innerRadius: 0.382 } } : {}),
    visible: true, locked: false, opacity: 1, blendMode: "normal", transform,
    size: { x: Math.max(1, Math.round(rect.w)), y: Math.max(1, Math.round(rect.h)) },
    // Section hellgrau wie beim Umschließen (layerops), Slice ohne Füllung (unsichtbar, nur für den Export)
    fills: kind === "slice" ? [] : [kind === "frame" ? solid(1, 1, 1) : kind === "section" ? solid(0.96, 0.96, 0.96) : solid(0.85, 0.85, 0.85)],
    ...(kind === "slice" ? { exportSettings: [{ format: "png" as const, suffix: "", constraint: { type: "scale" as const, value: 1 } }] } : {}),
    effects: [], clipsContent: kind === "frame", isMask: false,
  };
}

/** Linie bzw. Pfeil von a nach b (Weltkoordinaten): Länge als Breite, Richtung als Drehung, Kontur 1 px schwarz */
export function newLine(kind: "line" | "arrow", parentId: NodeId, position: string, parentWorld: Matrix, a: { x: number; y: number }, b: { x: number; y: number }, n: number): Node {
  const dx = b.x - a.x, dy = b.y - a.y, len = Math.max(1, Math.round(Math.hypot(dx, dy)));
  const ang = Math.atan2(dy, dx), c = Math.cos(ang), s = Math.sin(ang);
  const f = (v: number) => Math.round(v * 1e6) / 1e6;
  const t = multiply(invert(parentWorld), [f(c), f(s), f(-s), f(c), a.x, a.y]);
  return {
    id: newId(), type: "line", name: `${SHAPE_NAME[kind]} ${n}`, parentId, position,
    visible: true, locked: false, opacity: 1, blendMode: "normal", transform: [t[0], t[1], t[2], t[3], Math.round(t[4]), Math.round(t[5])],
    size: { x: len, y: 0 }, fills: [],
    stroke: { paints: [solid(0, 0, 0)], weight: kind === "arrow" ? 2 : 1, align: "center", join: "miter", cap: "none", ...(kind === "arrow" ? { ends: { end: "arrow-lines" as const } } : {}) },
    effects: [], clipsContent: false, isMask: false,
  };
}

/** Strecke mit ⇧ auf 45°-Schritte einrasten */
export function snapAngle(a: { x: number; y: number }, b: { x: number; y: number }): { x: number; y: number } {
  const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy);
  const ang = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
  return { x: a.x + Math.cos(ang) * len, y: a.y + Math.sin(ang) * len };
}

/** Rechteck aus zwei Punkten; ⇧ = Quadrat, ⌥ = vom Mittelpunkt aus */
export function dragRect(x0: number, y0: number, x1: number, y1: number, square: boolean, fromCenter: boolean) {
  let w = x1 - x0, h = y1 - y0;
  if (square) { const m = Math.max(Math.abs(w), Math.abs(h)); w = Math.sign(w || 1) * m; h = Math.sign(h || 1) * m; }
  if (fromCenter) return { x: x0 - Math.abs(w), y: y0 - Math.abs(h), w: 2 * Math.abs(w), h: 2 * Math.abs(h) };
  return { x: Math.min(x0, x0 + w), y: Math.min(y0, y0 + h), w: Math.abs(w), h: Math.abs(h) };
}

/** Container, die neue Ebenen aufnehmen */
export const CONTAINER = new Set<Node["type"]>(["frame", "component", "section"]);

// ---------- Skalieren über Griffe ----------

export type Handle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";
export const HANDLES: Handle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
/** Lage eines Griffs in Knotenkoordinaten (0..1) */
export const HANDLE_POS: Record<Handle, [number, number]> = { nw: [0, 0], n: [0.5, 0], ne: [1, 0], e: [1, 0.5], se: [1, 1], s: [0.5, 1], sw: [0, 1], w: [0, 0.5] };

/**
 * Neue Lage und Größe beim Ziehen eines Griffs. `dx/dy` in Seitenkoordinaten, `world` = Weltmatrix beim Start.
 * ⇧ hält das Seitenverhältnis (Ecken), ⌥ skaliert um den Mittelpunkt. Über den Rand gezogen wird gespiegelt
 * in der Lage (nicht in der Matrix): Breite/Höhe bleiben positiv.
 */
export function resized(t: Matrix, size: { x: number; y: number }, world: Matrix, handle: Handle, dx: number, dy: number, keepRatio: boolean, fromCenter: boolean): { transform: Matrix; size: { x: number; y: number } } {
  // Seitenverschiebung → Knotenkoordinaten (linearer Anteil der Welt-Inversen)
  const inv = invert(world);
  const lx = inv[0] * dx + inv[2] * dy, ly = inv[1] * dx + inv[3] * dy;
  const [hx, hy] = HANDLE_POS[handle];
  let x0 = 0, y0 = 0, x1 = size.x, y1 = size.y;
  if (hx === 0) x0 += lx; else if (hx === 1) x1 += lx;
  if (hy === 0) y0 += ly; else if (hy === 1) y1 += ly;
  if (fromCenter) {
    if (hx === 0) x1 -= lx; else if (hx === 1) x0 -= lx;
    if (hy === 0) y1 -= ly; else if (hy === 1) y0 -= ly;
  }
  if (keepRatio && size.x > 0 && size.y > 0) {
    const ratio = size.x / size.y;
    let w = Math.abs(x1 - x0), h = Math.abs(y1 - y0);
    if (hx === 0.5) w = h * ratio; else if (hy === 0.5) h = w / ratio;
    else if (w / ratio > h) h = w / ratio; else w = h * ratio;
    const fx = Math.sign(x1 - x0) || 1, fy = Math.sign(y1 - y0) || 1;
    // feste Kante bzw. Mitte bleibt stehen
    if (fromCenter || hx === 0.5) { x0 = size.x / 2 - w / 2; x1 = size.x / 2 + w / 2; }
    else if (hx === 0) { x1 = size.x; x0 = x1 - fx * w; }
    else { x0 = 0; x1 = fx * w; }
    if (fromCenter || hy === 0.5) { y0 = size.y / 2 - h / 2; y1 = size.y / 2 + h / 2; }
    else if (hy === 0) { y1 = size.y; y0 = y1 - fy * h; }
    else { y0 = 0; y1 = fy * h; }
  }
  const nx = Math.min(x0, x1), ny = Math.min(y0, y1);
  const w = Math.max(1, Math.round(Math.abs(x1 - x0))), h = Math.max(1, Math.round(Math.abs(y1 - y0)));
  // Ursprung um (nx, ny) in Knotenkoordinaten verschieben → Elternkoordinaten über den linearen Anteil von t
  const ox = t[0] * nx + t[2] * ny, oy = t[1] * nx + t[3] * ny;
  return { transform: [t[0], t[1], t[2], t[3], Math.round(t[4] + ox), Math.round(t[5] + oy)], size: { x: w, y: h } };
}

// ---------- Duplizieren ----------

/**
 * Knoten samt Nachfahren kopieren (neue IDs), direkt über dem Original eingeordnet.
 * Liefert die neuen Knoten und die IDs der Kopien der Ausgangsknoten.
 */
/** Typen oberster Ebenen, deren Duplikat wie in Figma rechts neben das Original kommt */
const BESIDE = new Set<Node["type"]>(["frame", "component", "component-set", "section"]);

/**
 * Versatz für ⌘D oberster Frames: rechts neben die Auswahl an die nächste freie Stelle (40 px Abstand), auf gleicher
 * Höhe. undefined, wenn nicht alles oberste Frames derselben Seite sind (dann deckungsgleich wie bisher).
 */
export function beside(doc: MoqliDocument, ids: NodeId[], children: Map<NodeId, Node[]>, gap = 40): { x: number; y: number } | undefined {
  const ns = ids.map((id) => doc.nodes[id]);
  const pageId = ns[0]?.parentId;
  if (!pageId || doc.nodes[pageId]?.type !== "page" || ns.some((n) => !n || n.parentId !== pageId || !BESIDE.has(n.type))) return undefined;
  const box = (n: Node) => {
    const m = n.transform, xs = [0, m[0] * n.size.x, m[2] * n.size.y, m[0] * n.size.x + m[2] * n.size.y], ys = [0, m[1] * n.size.x, m[3] * n.size.y, m[1] * n.size.x + m[3] * n.size.y];
    return { x: m[4] + Math.min(...xs), y: m[5] + Math.min(...ys), r: m[4] + Math.max(...xs), b: m[5] + Math.max(...ys) };
  };
  const bs = ns.map((n) => box(n!));
  const u = { x: Math.min(...bs.map((b) => b.x)), y: Math.min(...bs.map((b) => b.y)), r: Math.max(...bs.map((b) => b.r)), b: Math.max(...bs.map((b) => b.b)) };
  const w = u.r - u.x;
  const others = (children.get(pageId) ?? []).filter((o) => !ids.includes(o.id) && o.visible).map(box);
  let x = u.r + gap;
  for (let i = 0; i < 1000; i++) {
    const hit = others.find((q) => q.x < x + w && q.r > x && q.y < u.b && q.b > u.y);
    if (!hit) break;
    x = hit.r + gap;
  }
  return { x: Math.round(x - u.x), y: 0 };
}

export function duplicate(doc: MoqliDocument, ids: NodeId[], children: Map<NodeId, Node[]>, offset = { x: 0, y: 0 }): { nodes: Node[]; roots: NodeId[] } {
  const nodes: Node[] = [];
  const roots: NodeId[] = [];
  // Ausgangsknoten ohne solche, deren Vorfahr ebenfalls kopiert wird
  const set = new Set(ids);
  const top = ids.filter((id) => { let p = doc.nodes[id]?.parentId; while (p) { if (set.has(p)) return false; p = doc.nodes[p]?.parentId ?? null; } return !!doc.nodes[id]; });
  for (const id of top) {
    const n = doc.nodes[id]!;
    const sibs = childrenOf(doc, n.parentId!, children);
    const i = sibs.findIndex((s) => s.id === id);
    const next = sibs[i + 1]?.position ?? null;
    const pos = next !== null && !(n.position < next) ? between(n.position, null) : between(n.position, next);
    const copy = (src: Node, parentId: NodeId, position: string, root: boolean): NodeId => {
      const nid = newId();
      const t = src.transform;
      nodes.push({ ...structuredClone(src), id: nid, parentId, position, ...(root ? { transform: [t[0], t[1], t[2], t[3], t[4] + offset.x, t[5] + offset.y] as Matrix } : {}) });
      for (const c of childrenOf(doc, src.id, children)) copy(c, nid, c.position, false);
      return nid;
    };
    roots.push(copy(n, n.parentId!, pos, true));
  }
  return { nodes, roots };
}

// ---------- Drehen ----------

const clean = (v: number) => (Math.abs(v - Math.round(v)) < 1e-9 ? Math.round(v) : Math.round(v * 1e9) / 1e9);

/** Befehle „Um 90° nach links/rechts drehen“ und „Um 180° drehen“ mit ihrer Änderung der Figma-Drehung (gegen den Uhrzeigersinn positiv) */
export const ROTATE_COMMANDS = [["arrange.rotate90", 90], ["arrange.rotate90cw", -90], ["arrange.rotate180", 180]] as const;
/** Der Drehknopf im Inspektor dreht wie in Figma („Rotate 90° right“) im Uhrzeigersinn, passend zum Symbol (Nachlese) */
export const INSPECTOR_ROTATE_COMMAND = "arrange.rotate90cw";

/** Drehung in Grad wie in Figma: gegen den Uhrzeigersinn positiv, −180 < r ≤ 180 */
export function rotationOf(t: Matrix): number {
  const r = -Math.atan2(t[1], t[0]) * 180 / Math.PI;
  const v = Math.round(r * 100) / 100;
  return v === -180 ? 180 : v === 0 ? 0 : v;
}

/** Knoten um seinen Mittelpunkt auf die Drehung `deg` (Figma-Richtung) bringen; Spiegelung bleibt erhalten. */
export function withRotation(t: Matrix, size: { x: number; y: number }, deg: number): Matrix {
  const current = Math.atan2(t[1], t[0]);
  const delta = -deg * Math.PI / 180 - current;
  const c = clean(Math.cos(delta)), s = clean(Math.sin(delta));
  const w = size.x / 2, h = size.y / 2;
  const cx = t[0] * w + t[2] * h + t[4], cy = t[1] * w + t[3] * h + t[5];
  const a = clean(c * t[0] - s * t[1]), b = clean(s * t[0] + c * t[1]), cc = clean(c * t[2] - s * t[3]), d = clean(s * t[2] + c * t[3]);
  const round = (v: number) => Math.round(v * 100) / 100;
  return [a, b, cc, d, round(cx - (a * w + cc * h)), round(cy - (b * w + d * h))];
}

/** Drehrichtung der Elternwelt: −1, wenn sie gespiegelt ist (dann dreht eine Bildschirmdrehung andersherum) */
export function parentHandedness(world: Matrix, t: Matrix): 1 | -1 {
  const [a, b, c, d] = parentLinear(world, t);
  return a * d - b * c < 0 ? -1 : 1;
}

/** Winkel auf −180 < d ≤ 180 bringen */
export function normalizeDeg(d: number): number {
  const r = ((d % 360) + 540) % 360 - 180;
  return r === -180 ? 180 : r === 0 ? 0 : r;
}

/** Felder, die bei Mehrfachauswahl nicht auf die anderen Ebenen übertragen werden (Identität, Inhalt, Struktur) */
const MULTI_SKIP = new Set(["id", "type", "name", "parentId", "position", "vector", "text", "componentId", "overrides", "propRefs", "componentProperties", "prototype", "code", "codeChat"]);
const isPlain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Mehrfachauswahl im Inspektor (wie in Figma): Die Änderung an der Hauptebene (`before` → `patch`) wird auf eine
 * andere Ebene übertragen. Nur was sich wirklich geändert hat: bei Objekten (Kontur, Auto Layout, Bindungen …) die
 * geänderten Unterfelder, bei Position und Größe die geänderte Achse; Listen (Füllungen, Effekte) ganz.
 * Drehung und Inhalte bleiben je Ebene. `undefined`, wenn nichts zu übertragen ist.
 */
export function multiEditPatch(before: Node, patch: Partial<Node>, other: Node): Partial<Node> | undefined {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(patch) as [string, unknown][]) {
    if (MULTI_SKIP.has(k)) continue;
    const old = (before as unknown as Record<string, unknown>)[k];
    if (same(old, v)) continue;
    const cur = (other as unknown as Record<string, unknown>)[k];
    if (k === "transform") {
      const o = old as Matrix, n = v as Matrix, t = [...(cur as Matrix)] as Matrix;
      if (o[4] !== n[4]) t[4] = n[4];
      if (o[5] !== n[5]) t[5] = n[5];
      if (t[4] !== (cur as Matrix)[4] || t[5] !== (cur as Matrix)[5]) out[k] = t;
    } else if (k === "size") {
      const o = old as { x: number; y: number }, n = v as { x: number; y: number }, c = cur as { x: number; y: number };
      const s = { x: o.x !== n.x ? n.x : c.x, y: o.y !== n.y ? n.y : c.y };
      if (s.x !== c.x || s.y !== c.y) out[k] = s;
    } else if (isPlain(old) && cur === undefined) {
      // die andere Ebene hat das gar nicht (z. B. kein Auto Layout): ein geänderter Unterwert schaltet es nicht ein
      continue;
    } else if (isPlain(v) && isPlain(old) && isPlain(cur)) {
      // nur geänderte Unterfelder; entfernte Unterfelder auch bei der anderen Ebene entfernen
      const merged: Record<string, unknown> = { ...cur };
      for (const sk of new Set([...Object.keys(old), ...Object.keys(v)])) {
        if (same(old[sk], v[sk])) continue;
        if (v[sk] === undefined) delete merged[sk]; else merged[sk] = v[sk];
      }
      if (!same(merged, cur)) out[k] = merged;
    } else out[k] = v;
  }
  return Object.keys(out).length ? (out as Partial<Node>) : undefined;
}

/** Werte, die sich in der Mehrfachauswahl unterscheiden (Anzeige „Gemischt“ im Inspektor) */
export type MixedKey = "x" | "y" | "width" | "height" | "rotation" | "radius" | "opacity" | "visible" | "locked" | "blendMode" | "fills" | "stroke" | "effects";
export function mixedKeys(nodes: Node[]): Set<MixedKey> {
  const out = new Set<MixedKey>();
  const [first, ...rest] = nodes;
  if (!first || !rest.length) return out;
  const get: Record<MixedKey, (n: Node) => unknown> = {
    x: (n) => n.transform[4], y: (n) => n.transform[5], width: (n) => n.size.x, height: (n) => n.size.y,
    rotation: (n) => Math.round(rotationOf(n.transform) * 100) / 100, radius: (n) => JSON.stringify(n.cornerRadius ?? 0),
    opacity: (n) => n.opacity, visible: (n) => n.visible, locked: (n) => n.locked, blendMode: (n) => n.blendMode,
    fills: (n) => JSON.stringify(n.fills), stroke: (n) => JSON.stringify(n.stroke ?? null), effects: (n) => JSON.stringify(n.effects),
  };
  for (const k of Object.keys(get) as MixedKey[]) {
    const v = get[k](first);
    if (rest.some((n) => get[k](n) !== v)) out.add(k);
  }
  return out;
}
