/**
 * Komponenten im Editor: anlegen, als Varianten kombinieren, Instanzen erzeugen, ablösen und tauschen,
 * Varianten-Eigenschaften lesen und passende Variante finden.
 *
 * Alle Funktionen sind rein: sie liefern die Änderungen, die der Aufrufer (Editor, MCP) ins Dokument schreibt.
 */
import type { AutoLayout, ComponentPropDef, ComponentPropValue, InstanceOverride, LibraryRef, Matrix, MoqliDocument, Node, NodeId } from "./index.ts";
import { childrenOf } from "./index.ts";
import { between } from "./order.ts";
import { OVERRIDE_GROUPS, type OverrideGroupId } from "./overrides.ts";
import { componentPropDefs, findByAddress, pageOf, resolveTree, worldTransform, type ResolvedNode } from "./resolve.ts";

export interface ComponentEdit {
  created: Node[];
  updated: Record<NodeId, Partial<Node>>;
  deleted: NodeId[];
  /** danach auszuwählen */
  select: NodeId[];
}

const VARIANT_GAP = 20;

/** Box eines Knotens im Elternraum */
function boxOf(n: Node) {
  const t = n.transform, s = n.size;
  const xs = [t[4], t[0] * s.x + t[4], t[2] * s.y + t[4], t[0] * s.x + t[2] * s.y + t[4]];
  const ys = [t[5], t[1] * s.x + t[5], t[3] * s.y + t[5], t[1] * s.x + t[3] * s.y + t[5]];
  return { x: Math.min(...xs), y: Math.min(...ys), r: Math.max(...xs), b: Math.max(...ys) };
}

function union(nodes: Node[]) {
  const bs = nodes.map(boxOf);
  return { x: Math.min(...bs.map((b) => b.x)), y: Math.min(...bs.map((b) => b.y)), r: Math.max(...bs.map((b) => b.r)), b: Math.max(...bs.map((b) => b.b)) };
}

const shifted = (t: Matrix, dx: number, dy: number): Matrix => [t[0], t[1], t[2], t[3], t[4] - dx, t[5] - dy];

function blank(id: NodeId, type: Node["type"], name: string, parentId: NodeId, position: string, transform: Matrix, size: Node["size"]): Node {
  return { id, type, name, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal", transform, size, fills: [], effects: [], clipsContent: false, isMask: false };
}

/** Liegt der Knoten in einer Komponente, einem Komponentenset oder einer Instanz? */
function insideComponent(doc: MoqliDocument, n: Node): boolean {
  let p = n.parentId ? doc.nodes[n.parentId] : undefined;
  for (let i = 0; p && i < 1000; i++) {
    if (p.type === "component" || p.type === "component-set" || p.type === "instance") return true;
    p = p.parentId ? doc.nodes[p.parentId] : undefined;
  }
  return false;
}

/**
 * Komponente erstellen (⌥⌘K): ein einzelner Frame wird selbst zur Komponente, sonst werden die Ebenen
 * (gleicher Elternknoten) in eine neue Komponente gelegt.
 */
export function createComponent(doc: MoqliDocument, ids: NodeId[], children: Map<NodeId, Node[]>, newId: () => NodeId): ComponentEdit | string {
  const nodes = ids.map((id) => doc.nodes[id]).filter((n): n is Node => !!n);
  if (!nodes.length) return "Nichts ausgewählt.";
  if (nodes.some((n) => n.type === "component" || n.type === "component-set")) return "Die Auswahl enthält schon eine Komponente.";
  if (nodes.some((n) => n.type === "page" || n.type === "document" || n.type === "section")) return "Seiten und Abschnitte können keine Komponente werden.";
  if (nodes.some((n) => insideComponent(doc, n))) return "Komponenten lassen sich nicht in Komponenten anlegen.";
  const parentId = nodes[0]!.parentId!;
  if (nodes.some((n) => n.parentId !== parentId)) return "Die Ebenen müssen im selben Rahmen liegen.";
  const one = nodes.length === 1 ? nodes[0]! : undefined;
  if (one?.type === "frame") return { created: [], updated: { [one.id]: { type: "component" } }, deleted: [], select: [one.id] };

  const sorted = childrenOf(doc, parentId, children).filter((c) => ids.includes(c.id));
  const top = sorted[sorted.length - 1]!;
  const box = union(sorted);
  const comp = blank(newId(), "component", one?.name ?? "Komponente", parentId, top.position, [1, 0, 0, 1, box.x, box.y], { x: box.r - box.x, y: box.b - box.y });
  if (one?.layoutChild) comp.layoutChild = one.layoutChild;
  const updated: Record<NodeId, Partial<Node>> = {};
  // gleiche Reihenfolge, neue Schlüssel unter der Komponente
  let pos: string | null = null;
  for (const n of sorted) {
    pos = between(pos, null);
    updated[n.id] = { parentId: comp.id, position: pos, transform: shifted(n.transform, box.x, box.y), layoutChild: undefined };
  }
  return { created: [comp], updated, deleted: [], select: [comp.id] };
}

// ---------- Varianten ----------

/** „Größe=L, Zustand=Hover“ → { Größe: "L", Zustand: "Hover" } (leer, wenn der Name keine Varianten-Angabe ist) */
export function parseVariantName(name: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of name.split(",")) {
    const i = part.indexOf("=");
    if (i < 0) return {};
    const k = part.slice(0, i).trim(), v = part.slice(i + 1).trim();
    if (!k) return {};
    out[k] = v;
  }
  return out;
}

export const variantName = (props: Record<string, string>) => Object.entries(props).map(([k, v]) => `${k}=${v}`).join(", ");

export interface VariantInfo {
  setId: NodeId;
  setName: string;
  /** Eigenschaften in Reihenfolge des ersten Auftretens, Werte ebenso */
  props: { name: string; values: string[] }[];
  /** Variante → Eigenschaften */
  variants: { id: NodeId; props: Record<string, string> }[];
}

/**
 * Varianten des Sets, zu dem die Komponente gehört (oder des Sets selbst).
 * `withMissing`: bei einer Teil-Übernahme aus einer Bibliothek auch die noch nicht übernommenen Varianten
 * (ihre IDs fehlen dann in der Datei und werden beim Wechsel nachgeholt).
 */
export function variantInfo(doc: MoqliDocument, componentOrSetId: NodeId, children?: Map<NodeId, Node[]>, opts?: { withMissing?: boolean }): VariantInfo | undefined {
  const n = doc.nodes[componentOrSetId];
  const set = n?.type === "component-set" ? n : n?.parentId ? doc.nodes[n.parentId] : undefined;
  if (set?.type !== "component-set") return undefined;
  const variants = childrenOf(doc, set.id, children).filter((c) => c.type === "component").map((c) => ({ id: c.id, props: parseVariantName(c.name) }));
  if (opts?.withMissing) for (const v of set.library?.variants ?? []) if (!doc.nodes[v.id]) variants.push({ id: v.id, props: parseVariantName(v.name) });
  const props: VariantInfo["props"] = [];
  for (const v of variants) for (const [k, val] of Object.entries(v.props)) {
    let p = props.find((x) => x.name === k);
    if (!p) props.push((p = { name: k, values: [] }));
    if (!p.values.includes(val)) p.values.push(val);
  }
  return { setId: set.id, setName: set.name, props, variants };
}

/**
 * Standardvariante eines Sets wie in Figma: die Variante oben links auf der Fläche (kleinstes y, dann x),
 * nicht die erste Ebene – Figma-Sets ordnen Ebenen oft anders (Designsystem-Button: erste Ebene „Disabled/Large“).
 */
export function defaultVariantOf(doc: MoqliDocument, setId: NodeId, children?: Map<NodeId, Node[]>): Node | undefined {
  let best: Node | undefined;
  for (const c of childrenOf(doc, setId, children)) {
    if (c.type !== "component") continue;
    const dy = best ? c.transform[5] - best.transform[5] : -1;
    if (!best || dy < -0.5 || (Math.abs(dy) <= 0.5 && c.transform[4] < best.transform[4])) best = c;
  }
  return best;
}

/**
 * Variante mit `prop` = `value`, die sonst möglichst viele Eigenschaften mit `current` teilt
 * (wie Figma: gibt es die genaue Kombination nicht, die nächstliegende).
 */
export function findVariant(info: VariantInfo, current: Record<string, string>, prop: string, value: string): NodeId | undefined {
  let best: { id: NodeId; score: number } | undefined;
  for (const v of info.variants) {
    if (v.props[prop] !== value) continue;
    const score = Object.entries(current).filter(([k, x]) => k !== prop && v.props[k] === x).length;
    if (!best || score > best.score) best = { id: v.id, score };
  }
  return best?.id;
}

/**
 * Als Varianten kombinieren: Komponenten (gleicher Elternknoten) in ein neues Komponentenset legen.
 * Namen ohne Varianten-Angabe werden zu „Eigenschaft 1=<Name>“.
 */
export function combineAsVariants(doc: MoqliDocument, ids: NodeId[], children: Map<NodeId, Node[]>, newId: () => NodeId): ComponentEdit | string {
  const nodes = ids.map((id) => doc.nodes[id]).filter((n): n is Node => !!n);
  if (!nodes.length || nodes.some((n) => n.type !== "component")) return "Nur Komponenten lassen sich als Varianten kombinieren.";
  const parentId = nodes[0]!.parentId!;
  if (nodes.some((n) => n.parentId !== parentId)) return "Die Komponenten müssen im selben Rahmen liegen.";
  if (doc.nodes[parentId]?.type === "component-set") return "Die Komponenten sind schon Varianten.";
  const sorted = childrenOf(doc, parentId, children).filter((c) => ids.includes(c.id));
  const box = union(sorted);
  const pad = VARIANT_GAP;
  const named = sorted.every((n) => Object.keys(parseVariantName(n.name)).length > 0);
  const setName = named ? "Komponente" : sorted[0]!.name.split("/").pop()!.trim() || "Komponente";
  const set = blank(newId(), "component-set", setName, parentId, sorted[sorted.length - 1]!.position, [1, 0, 0, 1, box.x - pad, box.y - pad], { x: box.r - box.x + 2 * pad, y: box.b - box.y + 2 * pad });
  set.stroke = { paints: [{ type: "solid", color: { r: 0.59, g: 0.28, b: 1, a: 1 }, opacity: 1, visible: true, blendMode: "normal" }], weight: 1, align: "inside", join: "miter", cap: "none", dashes: [10, 5] };
  set.cornerRadius = 5;
  const updated: Record<NodeId, Partial<Node>> = {};
  const used = new Set<string>();
  let pos: string | null = null;
  for (const n of sorted) {
    pos = between(pos, null);
    let name = n.name;
    if (!named) {
      const base = n.name.split("/").pop()!.trim() || "Standard";
      let v = base;
      for (let i = 2; used.has(v); i++) v = `${base} ${i}`;
      used.add(v);
      name = variantName({ "Eigenschaft 1": v });
    }
    updated[n.id] = { parentId: set.id, position: pos, transform: shifted(n.transform, box.x - pad, box.y - pad), layoutChild: undefined, ...(name !== n.name ? { name } : {}) };
  }
  return { created: [set], updated, deleted: [], select: [set.id] };
}

/**
 * Komponentenset an seine Varianten anpassen (wie in Figma): ragt eine Variante über den Rand, wächst das Set
 * dort bis 20 px dahinter; links/oben verschiebt es sich und die Varianten rücken gegenläufig, damit sie auf der Seite
 * stehen bleiben. Geschrumpft wird nicht von selbst. Sets mit Auto Layout oder Grid legt das Layout.
 */
export function fitVariantSet(doc: MoqliDocument, setId: NodeId, children?: Map<NodeId, Node[]>): Record<NodeId, Partial<Node>> {
  const set = doc.nodes[setId];
  if (set?.type !== "component-set" || set.autoLayout || set.grid) return {};
  const kids = (children?.get(setId) ?? Object.values(doc.nodes).filter((n) => n.parentId === setId)).filter((n) => n.visible);
  if (!kids.length) return {};
  const box = union(kids);
  const pad = VARIANT_GAP;
  // nur wo eine Variante wirklich hinausragt (Figma-Sets haben oft kleinere Ränder – die bleiben)
  const dx = box.x < -0.01 ? box.x - pad : 0, dy = box.y < -0.01 ? box.y - pad : 0;
  const w = (box.r > set.size.x + 0.01 ? box.r + pad : set.size.x) - dx, h = (box.b > set.size.y + 0.01 ? box.b + pad : set.size.y) - dy;
  if (dx === 0 && dy === 0 && Math.abs(w - set.size.x) < 0.01 && Math.abs(h - set.size.y) < 0.01) return {};
  const t = set.transform;
  const out: Record<NodeId, Partial<Node>> = { [setId]: { size: { x: w, y: h }, ...(dx || dy ? { transform: [t[0], t[1], t[2], t[3], t[4] + t[0] * dx + t[2] * dy, t[5] + t[1] * dx + t[3] * dy] as Matrix } : {}) } };
  if (dx || dy) for (const k of children?.get(setId) ?? Object.values(doc.nodes).filter((n) => n.parentId === setId)) out[k.id] = { transform: shifted(k.transform, dx, dy) };
  return out;
}

// ---------- Instanzen ----------

/**
 * Felder des Wurzelknotens, die eine Instanz von ihrer Komponente übernimmt: Die Auflösung zeichnet den
 * Instanzknoten selbst (Füllung, Kontur, Radius, Auto Layout …), die Kinder kommen aus der Komponente.
 */
export const INSTANCE_ROOT_FIELDS = ["opacity", "blendMode", "fills", "stroke", "effects", "clipsContent", "cornerRadius", "autoLayout", "grid", "styleRefs", "bindings"] as const satisfies readonly (keyof Node)[];

/** Wurzelfelder einer neuen Instanz aus der Komponente (Variante) */
export function instanceRootFields(comp: Node): Partial<Node> {
  const out: Partial<Node> = {};
  for (const k of INSTANCE_ROOT_FIELDS) if (comp[k] !== undefined) (out as Record<string, unknown>)[k] = structuredClone(comp[k]);
  return out;
}

/** Wurzelfelder, die eine Instanz übertragen bzw. zurücksetzen kann (Stile und Bindungen ausgenommen) */
const ROOT_OVERRIDE_FIELDS = INSTANCE_ROOT_FIELDS.filter((k) => k !== "styleRefs" && k !== "bindings");

/** Wurzelfelder, die die Instanz selbst anders hat als ihre Hauptkomponente (Overrides an der Instanz-Wurzel) */
export function rootOverrideFields(doc: MoqliDocument, inst: Node): (keyof Node)[] {
  const comp = inst.type === "instance" && inst.component ? doc.nodes[inst.component.componentId] : undefined;
  if (!comp) return [];
  return ROOT_OVERRIDE_FIELDS.filter((k) => inst[k] !== undefined && JSON.stringify(inst[k]) !== JSON.stringify(comp[k] ?? null));
}

/** Überschriebene Eigenschaften an der Instanz-Wurzel, gruppiert wie die Overrides an Ebenen (zum Markieren und Zurücksetzen) */
export function rootOverrideGroups(doc: MoqliDocument, inst: Node): { id: OverrideGroupId; label: string }[] {
  const own = new Set<string>(rootOverrideFields(doc, inst));
  return OVERRIDE_GROUPS.filter((g) => g.keys.some((k) => own.has(k))).map((g) => ({ id: g.id, label: g.label }));
}

/** Änderung, die Gruppen an der Instanz-Wurzel wieder auf die Werte der Hauptkomponente setzt */
export function resetRootOverrideGroups(doc: MoqliDocument, inst: Node, groups: OverrideGroupId[]): Partial<Node> {
  const comp = inst.type === "instance" && inst.component ? doc.nodes[inst.component.componentId] : undefined;
  if (!comp) return {};
  const own = new Set<string>(rootOverrideFields(doc, inst));
  const out: Partial<Node> = {};
  for (const g of OVERRIDE_GROUPS) {
    if (!groups.includes(g.id)) continue;
    for (const k of g.keys as readonly string[]) {
      if (!own.has(k)) continue;
      const v = comp[k as keyof Node];
      (out as Record<string, unknown>)[k] = v === undefined ? undefined : structuredClone(v);
    }
  }
  return out;
}

/**
 * Wurzelfelder beim Wechsel der Komponente (Variante, Tausch): Felder, die die Instanz nicht selbst verändert hat
 * (gleich der alten Komponente), folgen der neuen; eigene Änderungen bleiben.
 */
export function switchedRootFields(inst: Node, oldComp: Node | undefined, next: Node): Partial<Node> {
  const out: Partial<Node> = {};
  for (const k of INSTANCE_ROOT_FIELDS) {
    if (oldComp && JSON.stringify(inst[k]) !== JSON.stringify(oldComp[k])) continue;
    if (JSON.stringify(inst[k]) === JSON.stringify(next[k])) continue;
    (out as Record<string, unknown>)[k] = next[k] === undefined ? undefined : structuredClone(next[k]);
  }
  return out;
}

/**
 * Hauptkomponente geändert: Instanzen folgen bei allen Wurzelfeldern, die sie nicht selbst verändert haben (wie
 * in Figma). Auto Layout feldweise – eine Instanz mit eigenem Größenverhalten übernimmt trotzdem neue Abstände.
 * Die Größe folgt, solange die Instanz die alte Größe der Komponente hatte.
 */
export function followComponent(inst: Node, oldComp: Node, comp: Node): Partial<Node> {
  const out = switchedRootFields(inst, oldComp, comp);
  const a = oldComp.autoLayout, b = comp.autoLayout, own = inst.autoLayout;
  if (!("autoLayout" in out) && a && b && own && JSON.stringify(a) !== JSON.stringify(b)) {
    const next = { ...own } as Record<string, unknown>;
    for (const k of Object.keys(b) as (keyof AutoLayout)[]) if (JSON.stringify(own[k]) === JSON.stringify(a[k])) next[k] = structuredClone(b[k]);
    if (JSON.stringify(next) !== JSON.stringify(own)) out.autoLayout = next as unknown as AutoLayout;
  }
  const same = (p: Node["size"], q: Node["size"]) => Math.abs(p.x - q.x) < 0.01 && Math.abs(p.y - q.y) < 0.01;
  if (!same(oldComp.size, comp.size) && same(inst.size, oldComp.size)) out.size = { ...comp.size };
  return out;
}

/** Instanz einer Komponente (beim Set: der Standardvariante oben links) anlegen – auf der Seite, rechts neben dem obersten umgebenden Element */
export function createInstance(doc: MoqliDocument, componentOrSetId: NodeId, children: Map<NodeId, Node[]>, newId: () => NodeId): ComponentEdit | string {
  const n = doc.nodes[componentOrSetId];
  if (!n || (n.type !== "component" && n.type !== "component-set")) return "Bitte eine Komponente auswählen.";
  const comp = n.type === "component-set" ? defaultVariantOf(doc, n.id, children) : n;
  if (!comp) return "Das Set enthält keine Varianten.";
  // auf der Seite rechts neben das oberste Element, das die Komponente (bzw. ihr Set) enthält, auf ihrer Höhe
  const anchor = n.type === "component" && doc.nodes[n.parentId!]?.type === "component-set" ? doc.nodes[n.parentId!]! : n;
  let top = anchor;
  for (let i = 0; i < 1000; i++) { const p = top.parentId ? doc.nodes[top.parentId] : undefined; if (!p || p.type === "page") break; top = p; }
  const pageId = top.parentId!;
  const b = boxOf(top);
  const y = worldTransform(doc, anchor.id)[5];
  const siblings = childrenOf(doc, pageId, children);
  // freien Platz suchen: liegt dort schon etwas (z. B. eine frühere Instanz), weiter nach rechts
  let x = b.r + 40;
  for (let i = 0; i < 1000; i++) {
    const hit = siblings.find((o) => { const q = boxOf(o); return q.x < x + comp.size.x && q.r > x && q.y < y + comp.size.y && q.b > y; });
    if (!hit) break;
    x = boxOf(hit).r + 40;
  }
  const inst = blank(newId(), "instance", comp.name, pageId, between(siblings[siblings.length - 1]?.position ?? null, null), [1, 0, 0, 1, Math.round(x), Math.round(y)], { ...comp.size });
  Object.assign(inst, instanceRootFields(comp));
  inst.component = { componentId: comp.id, overrides: [] };
  if (variantInfo(doc, comp.id, children)) inst.name = doc.nodes[comp.parentId!]!.name;
  return { created: [inst], updated: {}, deleted: [], select: [inst.id] };
}

/**
 * Instanz genau an der Stelle der Hauptkomponente (gleicher Elternknoten, gleiche Lage, direkt über ihr) – für
 * ⌥-Ziehen einer Hauptkomponente: wie in Figma entsteht dabei eine Instanz statt einer zweiten Hauptkomponente.
 * undefined für Varianten im Set (deren ⌥-Ziehen kopiert die Variante) und Komponenten in Instanzen.
 */
export function instanceInPlace(doc: MoqliDocument, componentId: NodeId, children: Map<NodeId, Node[]>, id: NodeId): Node | undefined {
  const comp = doc.nodes[componentId];
  const parent = comp?.parentId ? doc.nodes[comp.parentId] : undefined;
  if (comp?.type !== "component" || !parent || parent.type === "component-set" || parent.type === "instance") return undefined;
  const siblings = childrenOf(doc, parent.id, children);
  const next = siblings[siblings.findIndex((k) => k.id === comp.id) + 1];
  const inst = blank(id, "instance", comp.name, parent.id, between(comp.position, next?.position ?? null), [...comp.transform] as Matrix, { ...comp.size });
  Object.assign(inst, instanceRootFields(comp));
  inst.component = { componentId: comp.id, overrides: [] };
  if (comp.layoutChild) inst.layoutChild = structuredClone(comp.layoutChild);
  if (comp.constraints) inst.constraints = structuredClone(comp.constraints);
  return inst;
}

/**
 * Auto Layout: vor welches Kind im Fluss gehört ein neues Element am Punkt `p` (Koordinaten des Rahmens)?
 * Entlang der Hauptachse, bei Umbruch zeilenweise; `undefined` = ans Ende (oder kein Auto Layout).
 */
export function flowInsertBefore(parent: Node, siblings: Node[], p: { x: number; y: number }): Node | undefined {
  const al = parent.autoLayout;
  if (!al || parent.grid) return undefined;
  const main = al.direction === "horizontal" ? "x" : "y", cross = main === "x" ? "y" : "x";
  return siblings.filter((c) => c.visible && !c.layoutChild?.absolute).find((c) => {
    const b = boxOf(c);
    const lo = { x: b.x, y: b.y }, hi = { x: b.r, y: b.b };
    if (al.wrap) {
      if (p[cross] < lo[cross]) return true; // Zeile unterhalb des Punkts
      if (p[cross] > hi[cross]) return false; // Zeile oberhalb
    }
    return p[main] < (lo[main] + hi[main]) / 2;
  });
}

/**
 * Instanz an einer Stelle einfügen (Assets-Panel: Klick oder Ziehen). `x`/`y` sind Weltkoordinaten der
 * Mitte der neuen Instanz. In einem Auto-Layout-Rahmen kommt sie an die Stelle im Fluss, die dem Punkt
 * entlang der Hauptachse entspricht (bei Umbruch zeilenweise); in einem Grid ans Ende des Flusses.
 */
export function instanceAt(doc: MoqliDocument, componentOrSetId: NodeId, children: Map<NodeId, Node[]>, newId: () => NodeId, at: { parentId: NodeId; x: number; y: number }): ComponentEdit | string {
  const n = doc.nodes[componentOrSetId];
  if (!n || (n.type !== "component" && n.type !== "component-set")) return "Bitte eine Komponente auswählen.";
  const comp = n.type === "component-set" ? defaultVariantOf(doc, n.id, children) : n;
  if (!comp) return "Das Set enthält keine Varianten.";
  const parent = doc.nodes[at.parentId];
  if (!parent) return "Ziel nicht gefunden.";
  const set = doc.nodes[comp.parentId!]?.type === "component-set" ? comp.parentId! : undefined;
  for (let p: Node | undefined = parent, i = 0; p && i < 1000; p = p.parentId ? doc.nodes[p.parentId] : undefined, i++) {
    if (p.id === comp.id || p.id === set) return "Eine Komponente kann sich nicht selbst enthalten.";
    if (p.type === "instance") return "In Instanzen lassen sich keine Ebenen einfügen.";
  }
  // Weltpunkt → Koordinaten des Elternknotens (Seite: Welt)
  const local = (wx: number, wy: number) => {
    if (parent.type === "page") return { x: wx, y: wy };
    const m = worldTransform(doc, parent.id);
    const det = m[0] * m[3] - m[1] * m[2] || 1;
    const dx = wx - m[4], dy = wy - m[5];
    return { x: (m[3] * dx - m[2] * dy) / det, y: (m[0] * dy - m[1] * dx) / det };
  };
  const p = local(at.x, at.y);
  const siblings = childrenOf(doc, parent.id, children);
  let position = between(siblings[siblings.length - 1]?.position ?? null, null);
  const before = flowInsertBefore(parent, siblings, p);
  if (before) {
    const i = siblings.indexOf(before);
    position = between(siblings[i - 1]?.position ?? null, before.position);
  }
  const t: Matrix = [1, 0, 0, 1, Math.round(p.x - comp.size.x / 2), Math.round(p.y - comp.size.y / 2)];
  const inst = blank(newId(), "instance", comp.name, parent.id, position, t, { ...comp.size });
  Object.assign(inst, instanceRootFields(comp));
  inst.component = { componentId: comp.id, overrides: [] };
  if (set) inst.name = doc.nodes[set]!.name;
  // in Auto Layout das Größenverhalten der Hauptkomponente übernehmen (Füllen bleibt Füllen, wie in Figma)
  if (parent.autoLayout && comp.layoutChild && !comp.layoutChild.absolute) inst.layoutChild = { ...comp.layoutChild };
  return { created: [inst], updated: {}, deleted: [], select: [inst.id] };
}

const withoutInstanceDerived =(d: Node["derived"]): Node["derived"] => {
  if (!d?.instance) return d;
  const { instance: _i, ...rest } = d;
  return Object.keys(rest).length ? rest : undefined;
};

/** Herkunft einer abgelösten Instanz einer Bibliothekskomponente (für die Bibliotheksanalyse); sonst undefined */
function detachedOrigin(doc: MoqliDocument, componentId: NodeId): Node["detachedFrom"] {
  const c = doc.nodes[componentId];
  const set = c?.parentId ? doc.nodes[c.parentId] : undefined;
  const root = set?.type === "component-set" ? set : c;
  const lib = root?.library;
  return lib ? { componentId, name: root.name, library: { id: lib.id, key: lib.key }, at: new Date().toISOString() } : undefined;
}

const detachedField = (doc: MoqliDocument, componentId: NodeId): Partial<Node> => { const d = detachedOrigin(doc, componentId); return d ? { detachedFrom: d } : {}; };

/**
 * Instanz ablösen (⌥⌘B): sie wird zum Frame mit Kopien ihrer Ebenen (Overrides eingerechnet). Verschachtelte
 * Instanzen bleiben Instanzen; Overrides, die die äußere Instanz an ihnen gesetzt hatte, wandern mit.
 */
export function detachInstance(doc: MoqliDocument, instanceId: NodeId, children: Map<NodeId, Node[]>, newId: () => NodeId): ComponentEdit | string {
  const raw = doc.nodes[instanceId];
  if (raw?.type !== "instance" || !raw.component) return "Bitte eine Instanz auswählen.";
  if (!doc.nodes[raw.component.componentId]) return "Die Komponente dieser Instanz fehlt in der Datei.";
  const tree = resolveTree(doc, instanceId, { children, includeHidden: true });
  if (!tree) return "Instanz nicht gefunden.";
  const outerOv = raw.component.overrides, outerDv = raw.derived?.instance ?? [];
  /** Overrides der äußeren Instanz unterhalb von `rel`, relativ dazu */
  const rebase = (list: InstanceOverride[], rel: string[]) =>
    list.filter((o) => o.path.length > rel.length && rel.every((k, i) => o.path[i] === k)).map((o) => ({ path: o.path.slice(rel.length), props: o.props }));

  const created: Node[] = [];
  const moved: Record<NodeId, Partial<Node>> = {};
  const walk = (r: ResolvedNode, parentId: NodeId) => {
    let pos: string | null = null;
    for (const c of r.children) {
      pos = between(pos, null);
      // Slot-Inhalt (echter Knoten): wandert in die Kopie des Slot-Rahmens
      if (!c.address.includes(";")) { moved[c.node.id] = { parentId, position: pos, slotOf: undefined }; continue; }
      const rel = c.address.split(";")[1]!.split("/");
      // Bindungen an Eigenschaften sind schon eingerechnet und gelten außerhalb der Komponente nicht
      const { component, propRefs: _r, ...rest } = c.node;
      const n: Node = { ...rest, id: newId(), parentId, position: pos };
      if (c.node.type === "instance" && component) {
        // eigene Overrides zuerst, die der äußeren Instanz gewinnen; Eigenschaftswerte samt den von außen gesetzten
        n.component = { componentId: component.componentId, overrides: [...component.overrides, ...rebase(outerOv, rel)], ...(component.props ? { props: component.props } : {}) };
        const dv = [...(c.node.derived?.instance ?? []), ...rebase(outerDv, rel)];
        n.derived = { ...withoutInstanceDerived(c.node.derived), ...(dv.length ? { instance: dv } : {}) };
        if (!Object.keys(n.derived).length) n.derived = undefined;
        created.push(n);
        continue;
      }
      if (n.ext?.figma?.["overrideKey"] !== undefined) {
        const { overrideKey: _k, ...figma } = n.ext.figma;
        n.ext = { ...n.ext, figma };
      }
      created.push(n);
      walk(c, n.id);
    }
  };
  walk(tree, instanceId);
  // Slot-Inhalte, die nicht sichtbar waren (Slot fehlt in der Komponente), gehen mit der Instanz
  const deleted: NodeId[] = [];
  const queue = (children.get(instanceId) ?? []).filter((c) => c.slotOf && !moved[c.id]).map((c) => c.id);
  for (let i = 0; i < queue.length; i++) { deleted.push(queue[i]!); for (const k of children.get(queue[i]!) ?? []) queue.push(k.id); }
  return {
    created,
    updated: { ...moved, [instanceId]: { type: "frame", component: undefined, derived: withoutInstanceDerived(raw.derived), ...detachedField(doc, raw.component.componentId) } },
    deleted,
    select: [instanceId],
  };
}

/**
 * Instanz tauschen (auch verschachtelt, Adresse „instanz;pfad“): Änderung am äußersten echten Knoten.
 * Die Größe folgt der neuen Komponente, außer die Instanz war von Hand verändert.
 */
export function swapInstance(doc: MoqliDocument, address: string, componentId: NodeId, children?: Map<NodeId, Node[]>): { id: NodeId; patch: Partial<Node> } | string {
  const comp = doc.nodes[componentId];
  if (comp?.type !== "component") return "Ziel ist keine Komponente.";
  const [anchor, sub] = address.split(";");
  const inst = anchor ? doc.nodes[anchor] : undefined;
  if (!inst) return "Instanz nicht gefunden.";
  if (!sub) {
    if (inst.type !== "instance" || !inst.component) return "Bitte eine Instanz auswählen.";
    if (componentId === inst.id) return "Eine Instanz kann nicht sich selbst enthalten.";
    const old = doc.nodes[inst.component.componentId];
    const resized = old && (Math.abs(old.size.x - inst.size.x) > 0.5 || Math.abs(old.size.y - inst.size.y) > 0.5);
    return { id: inst.id, patch: { ...switchedRootFields(inst, old, comp), component: { ...inst.component, componentId }, size: resized ? inst.size : { ...comp.size }, derived: withoutInstanceDerived(inst.derived) } };
  }
  if (!inst.component) return "Instanz nicht gefunden.";
  const path = sub.split("/");
  const key = path.join("/");
  // die verschachtelte Instanz in ihrer aufgelösten Form (für die bisherige Größe)
  const tree = resolveTree(doc, anchor!, { includeHidden: true, ...(children ? { children } : {}) });
  let cur: ResolvedNode | undefined;
  const stack = tree ? [tree] : [];
  while (stack.length) { const r = stack.pop()!; if (r.address === address) { cur = r; break; } stack.push(...r.children); }
  if (cur?.node.type !== "instance" || !cur.node.component) return "Bitte eine Instanz auswählen.";
  const old = doc.nodes[cur.node.component.componentId];
  const resized = old && (Math.abs(old.size.x - cur.node.size.x) > 0.5 || Math.abs(old.size.y - cur.node.size.y) > 0.5);
  // bisherigen Tausch und Größe an dieser Stelle ersetzen, andere Overrides behalten
  const overrides = inst.component.overrides.flatMap((o): InstanceOverride[] => {
    if (o.path.join("/") !== key) return [o];
    const { swapComponentId: _s, size: _z, ...props } = o.props;
    return Object.keys(props).length ? [{ path: o.path, props }] : [];
  });
  overrides.push({ path, props: { swapComponentId: componentId, size: resized ? cur.node.size : { ...comp.size } } });
  // berechnete Werte unterhalb gehören zur alten Komponente – außer dem Glyphensatz eines eigenen Texts: der Text-Override
  // gilt nach dem Tausch an der entsprechenden Ebene weiter (resolveNode) und braucht seine Glyphen mit
  const texts = new Set(overrides.filter((o) => o.props.text).map((o) => o.path.join("/")));
  const instance = (inst.derived?.instance ?? []).flatMap((o) => {
    const k = o.path.join("/");
    if (k.startsWith(`${key}/`)) return texts.has(k) && o.props.derived?.text ? [{ path: o.path, props: { derived: { text: o.props.derived.text } } }] : [];
    if (k === key) return o.props.transform ? [{ path: o.path, props: { transform: o.props.transform } }] : [];
    return [o];
  });
  return { id: inst.id, patch: { component: { ...inst.component, overrides }, derived: { ...(inst.derived ?? {}), instance } } };
}

/** Alle Komponenten der Datei für die Tausch-Auswahl: Name (bei Varianten „Set / Variante“), Seite */
export function componentList(doc: MoqliDocument): { id: NodeId; name: string; page: string; setId?: NodeId }[] {
  const out: { id: NodeId; name: string; page: string; setId?: NodeId }[] = [];
  for (const n of Object.values(doc.nodes)) {
    if (n.type !== "component") continue;
    const p = n.parentId ? doc.nodes[n.parentId] : undefined;
    const pid = pageOf(doc, n.id);
    const page = (pid && doc.nodes[pid]?.name) ?? "";
    out.push(p?.type === "component-set" ? { id: n.id, name: `${p.name} / ${n.name}`, page, setId: p.id } : { id: n.id, name: n.name, page });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

// ---------- Komponenten-Eigenschaften ----------

/** Nächste umgebende Komponente einer Ebene und der Knoten, der die Eigenschaften trägt (Set bei Varianten) */
export function propHolder(doc: MoqliDocument, nodeId: NodeId): { component: Node; holder: Node } | undefined {
  let cur = doc.nodes[nodeId];
  for (let i = 0; cur && i < 1000; i++) {
    if (cur.type === "component") {
      const p = cur.parentId ? doc.nodes[cur.parentId] : undefined;
      return { component: cur, holder: p?.type === "component-set" ? p : cur };
    }
    if (cur.type === "component-set") return { component: cur, holder: cur };
    if (cur.type === "instance" && cur.id !== nodeId) return undefined;
    cur = cur.parentId ? doc.nodes[cur.parentId] : undefined;
  }
  return undefined;
}

/**
 * Entsprechende Ebenen in den anderen Varianten eines Sets (gleicher Namenspfad ab der Variante, gleicher Typ) –
 * Eigenschaften gelten für das ganze Set, Bindungen deshalb für alle Varianten.
 */
export function variantCounterparts(doc: MoqliDocument, layerId: NodeId, children?: Map<NodeId, Node[]>, skip?: Set<NodeId>): Node[] {
  const layer = doc.nodes[layerId];
  const h = layer ? propHolder(doc, layerId) : undefined;
  if (!layer || !h || h.holder.type !== "component-set" || h.component.id === layerId) return [];
  const names: string[] = [];
  for (let n: Node | undefined = layer; n && n.id !== h.component.id; n = n.parentId ? doc.nodes[n.parentId] : undefined) names.unshift(n.name);
  const out: Node[] = [];
  for (const v of childrenOf(doc, h.holder.id, children)) {
    if (v.id === h.component.id || v.type !== "component" || skip?.has(v.id)) continue;
    let cur: Node | undefined = v;
    for (const name of names) cur = cur ? childrenOf(doc, cur.id, children).find((c) => c.name === name && !skip?.has(c.id)) : undefined;
    if (cur && cur.type === layer.type) out.push(cur);
  }
  return out;
}

/**
 * Der einzige noch ungebundene Text einer Komponente (ohne verschachtelte Instanzen); bei Sets je Variante –
 * gebunden wird dann in allen, sofern jede Variante genau einen hat.
 */
export function soleUnboundTexts(doc: MoqliDocument, holder: Node, children?: Map<NodeId, Node[]>): Node[] {
  const one = (comp: Node): Node | undefined => {
    const found: Node[] = [];
    const walk = (id: NodeId) => {
      for (const n of childrenOf(doc, id, children)) {
        if (n.type === "text") found.push(n);
        else if (n.type !== "instance") walk(n.id);
      }
    };
    walk(comp.id);
    return found.length === 1 && !found[0]!.propRefs?.characters ? found[0] : undefined;
  };
  if (holder.type === "component") { const t = one(holder); return t ? [t] : []; }
  if (holder.type !== "component-set") return [];
  const variants = childrenOf(doc, holder.id, children).filter((v) => v.type === "component");
  const texts = variants.map(one);
  return variants.length && texts.every(Boolean) ? (texts as Node[]) : [];
}

const PROP_NAME: Record<ComponentPropDef["type"], string> = { boolean: "Anzeigen", text: "Text", "instance-swap": "Instanz", slot: "Slot" };

/** Neue Eigenschaft am Träger; Standardwert aus der Ebene, an die sie gleich gebunden wird */
export function newPropDef(holder: Node, type: ComponentPropDef["type"], id: string, from?: Node): ComponentPropDef {
  const used = new Set((holder.componentProps ?? []).map((d) => d.name));
  // automatisch benannte Texte heißen wie ihr Inhalt – der taugt nicht als Eigenschaftsname
  const own = from?.name && type !== "instance-swap" && !(from.text && from.name === from.text.characters) ? from.name : undefined;
  let name = own ?? PROP_NAME[type];
  for (let i = 2; used.has(name); i++) name = `${own ?? PROP_NAME[type]} ${i}`;
  const def: ComponentPropValue = type === "boolean" ? (from?.visible ?? true) : type === "text" ? (from?.text?.characters ?? "Text") : (from?.component?.componentId ?? "");
  return { id, name, type, default: def };
}

/**
 * Eigenschaft entfernen: aus den Definitionen und aus allen Bindungen unter dem Träger (bei Sets in allen
 * Varianten). Werte an Instanzen bleiben liegen und wirken nicht mehr.
 */
export function removePropDef(doc: MoqliDocument, holderId: NodeId, propId: string, children: Map<NodeId, Node[]>): Record<NodeId, Partial<Node>> {
  const holder = doc.nodes[holderId];
  if (!holder) return {};
  const out: Record<NodeId, Partial<Node>> = { [holderId]: { componentProps: (holder.componentProps ?? []).filter((d) => d.id !== propId) } };
  const walk = (id: NodeId) => {
    for (const c of children.get(id) ?? []) {
      if (c.propRefs && Object.values(c.propRefs).includes(propId)) {
        const refs = Object.fromEntries(Object.entries(c.propRefs).filter(([, v]) => v !== propId));
        out[c.id] = { propRefs: Object.keys(refs).length ? refs : undefined };
      }
      if (c.type !== "instance") walk(c.id);
    }
  };
  walk(holderId);
  if (!out[holderId]!.componentProps!.length) out[holderId] = { componentProps: undefined };
  return out;
}

/**
 * Wert einer Eigenschaft an einer Instanz setzen (`undefined` = Standard); verschachtelte Instanzen
 * (Adresse „instanz;pfad“) bekommen ihn als Override der äußersten Instanz.
 */
export function setInstanceProp(doc: MoqliDocument, address: string, propId: string, value: ComponentPropValue | undefined): { id: NodeId; patch: Partial<Node> } | undefined {
  const [anchor, sub] = address.split(";");
  const inst = anchor ? doc.nodes[anchor] : undefined;
  if (!inst?.component) return undefined;
  const put = (m: Record<string, ComponentPropValue> | undefined) => {
    const next = { ...(m ?? {}) };
    if (value === undefined) delete next[propId]; else next[propId] = value;
    return Object.keys(next).length ? next : undefined;
  };
  if (!sub) return { id: inst.id, patch: { component: { ...inst.component, props: put(inst.component.props) } } };
  const path = sub.split("/");
  const key = path.join("/");
  const merged: InstanceOverride["props"] = {};
  for (const o of inst.component.overrides) if (o.path.join("/") === key) Object.assign(merged, o.props);
  const cp = put(merged.componentProps);
  if (cp) merged.componentProps = cp; else delete merged.componentProps;
  const overrides = inst.component.overrides.filter((o) => o.path.join("/") !== key);
  if (Object.keys(merged).length) overrides.push({ path, props: merged });
  return { id: inst.id, patch: { component: { ...inst.component, overrides } } };
}

/** Adressen der Texte, die in der Instanz `address` an die Eigenschaft gebunden sind (für den neuen Textsatz) */
export function boundTextAddresses(doc: MoqliDocument, address: string, propId: string, children?: Map<NodeId, Node[]>): string[] {
  const [anchor] = address.split(";");
  const tree = anchor ? resolveTree(doc, anchor, { includeHidden: true, ...(children ? { children } : {}) }) : undefined;
  let target: ResolvedNode | undefined;
  const stack = tree ? [tree] : [];
  while (stack.length) { const r = stack.pop()!; if (r.address === address) { target = r; break; } stack.push(...r.children); }
  const out: string[] = [];
  const walk = (r: ResolvedNode) => {
    for (const c of r.children) {
      if (c.node.text && c.node.propRefs?.characters === propId) out.push(c.address);
      if (c.node.type !== "instance") walk(c);
    }
  };
  if (target) walk(target);
  return out;
}

/** Komponenten der Datei (auch aus Bibliotheken) als kompakter Katalog – für KI und Agenten (ohne versteckte „_“, „.“) */
/** `maxValues`: höchstens so viele Werte je Varianten-Eigenschaft (Standard 12, 0 = alle) */
export function componentCatalog(doc: MoqliDocument, children?: Map<NodeId, Node[]>, max = 160, opts: { maxValues?: number } = {}): { id: string; name: string; size: string; variants?: Record<string, string[]>; defaultVariant?: Record<string, string>; props?: Record<string, string>; description?: string }[] {
  const pageOf = (n: Node) => { let p: Node | undefined = n; for (let i = 0; p && i < 1000; i++) { if (p.type === "page") return p; p = p.parentId ? doc.nodes[p.parentId] : undefined; } return undefined; };
  const list = Object.values(doc.nodes).filter((n) => {
    if (n.type !== "component-set" && !(n.type === "component" && doc.nodes[n.parentId ?? ""]?.type !== "component-set")) return false;
    if (n.name.startsWith("_") || n.name.startsWith(".")) return false;
    const page = pageOf(n);
    return !!page && (!page.internal || !!n.library);
  }).sort((a, b) => Number(!!a.library) - Number(!!b.library) || a.name.localeCompare(b.name));
  return list.slice(0, max).map((n) => {
    const info = n.type === "component-set" ? variantInfo(doc, n.id, children) : undefined;
    const first = info ? defaultVariantOf(doc, n.id, children) : n;
    const defs = n.type === "component-set" ? (n.componentProps ?? []) : componentPropDefs(doc, n.id);
    // Instance-Swap: Standard-Komponente (Set-Name) und bevorzugte Werte, damit Agenten passende Symbole wählen
    const compName = (id: unknown) => {
      const c = typeof id === "string" ? doc.nodes[id] : undefined;
      if (!c) return typeof id === "string" ? `${id} (fehlt)` : "";
      const set = c.parentId ? doc.nodes[c.parentId] : undefined;
      return (set?.type === "component-set" ? set.name : c.name).replace(/^[._]+/, "");
    };
    const shown = (d: ComponentPropDef) => d.type !== "instance-swap" ? `${d.type}=${String(d.default).slice(0, 40)}`
      : `instance-swap=${compName(d.default)}${d.preferred?.length ? ` (z. B. ${[...new Set(d.preferred.map(compName))].slice(0, 6).join(", ")})` : ""}`;
    const props = Object.fromEntries(defs.map((d) => [d.name, d.type === "slot" ? "slot (Inhalt: parent = Instanz, slot = Name)" : shown(d)]));
    const desc = n.docs?.description ?? n.ext?.figma?.["description"];
    return {
      id: n.id, name: n.name, size: first ? `${Math.round(first.size.x)}x${Math.round(first.size.y)}` : "",
      ...(info?.props.length ? { variants: Object.fromEntries(info.props.map((p) => [p.name, (opts.maxValues === 0 ? p.values : p.values.slice(0, opts.maxValues ?? 12))])) } : {}),
      ...(info?.props.length && first ? { defaultVariant: parseVariantName(first.name) } : {}),
      ...(Object.keys(props).length ? { props } : {}),
      ...(typeof desc === "string" && desc.trim() ? { description: desc.trim().slice(0, 140) } : {}),
    };
  });
}

// ---------- Overrides in die Hauptkomponente ----------

/**
 * Änderungen einer Instanz in die Hauptkomponente übertragen (wie Figma „Push changes to main component“):
 * Overrides an Ebenen der Komponente (nicht in verschachtelten Instanzen) und geänderte Wurzelfelder werden in die
 * Komponente geschrieben und an der Instanz entfernt. Overrides in verschachtelten Instanzen bleiben stehen.
 */
/**
 * Bibliotheksherkunft einer Hauptkomponente: an der Komponente selbst oder – bei Varianten – am umgebenden Set
 * (die Übernahme trägt `library` nur an der Wurzel des Sets).
 */
export function componentLibrary(doc: MoqliDocument, comp: Node | undefined): LibraryRef | undefined {
  if (!comp) return undefined;
  if (comp.library) return comp.library;
  const set = comp.type === "component" && comp.parentId ? doc.nodes[comp.parentId] : undefined;
  return set?.type === "component-set" ? set.library : undefined;
}

export function pushOverridesToMain(doc: MoqliDocument, instanceId: NodeId, children?: Map<NodeId, Node[]>): { updated: Record<NodeId, Partial<Node>>; pushed: number; kept: number } | string {
  const inst = doc.nodes[instanceId];
  if (inst?.type !== "instance" || !inst.component) return "Keine Instanz ausgewählt";
  const comp = doc.nodes[inst.component.componentId];
  if (!comp) return "Die Hauptkomponente fehlt in dieser Datei";
  if (componentLibrary(doc, comp)) return "Die Hauptkomponente stammt aus einer Bibliothek – dort ändern";
  /** liegt direkt in der Komponente (ohne Instanz dazwischen)? */
  const ownedBy = (id: NodeId) => {
    for (let n = doc.nodes[id], k = 0; n && k < 500; n = n.parentId ? doc.nodes[n.parentId] : undefined, k++) {
      if (n.id === comp.id) return true;
      if (n.type === "instance" && n.id !== id) return false;
    }
    return false;
  };
  const updated: Record<NodeId, Partial<Node>> = {};
  const patch = (id: NodeId, p: Partial<Node>) => { updated[id] = { ...updated[id], ...p }; };
  const keep: InstanceOverride[] = [];
  let pushed = 0;
  for (const o of inst.component.overrides) {
    const r = findByAddress(doc, `${inst.id};${o.path.join("/")}`, children);
    const src = r ? doc.nodes[r.node.id] : undefined;
    if (!src || !ownedBy(src.id)) { keep.push(o); continue; }
    // die Sperre ist eine Arbeitshilfe dieser Instanz: sie bleibt hier, statt alle Instanzen zu sperren
    const { swapComponentId, componentProps, layoutChild, sizing, derived, locked, ...plain } = o.props;
    if (locked !== undefined) keep.push({ path: o.path, props: { locked } });
    if (!Object.keys(o.props).some((k) => k !== "locked")) continue;
    const p: Partial<Node> = { ...(plain as Partial<Node>) };
    if (derived) p.derived = { ...src.derived, ...derived };
    if (layoutChild) p.layoutChild = { ...src.layoutChild, ...layoutChild } as Node["layoutChild"];
    if (sizing && src.autoLayout) p.autoLayout = { ...src.autoLayout, ...(sizing.primary ? { primarySizing: sizing.primary } : {}), ...(sizing.counter ? { counterSizing: sizing.counter } : {}) } as AutoLayout;
    if (src.type === "instance" && src.component && (swapComponentId || componentProps)) {
      p.component = { ...src.component, ...(swapComponentId ? { componentId: swapComponentId } : {}), ...(componentProps ? { props: { ...src.component.props, ...componentProps } } : {}) };
    }
    patch(src.id, p);
    pushed += Object.keys(o.props).filter((k) => k !== "derived" && k !== "locked").length;
  }
  // Wurzel: Felder, die die Instanz anders hat als die Komponente
  for (const k of rootOverrideFields(doc, inst)) { patch(comp.id, { [k]: structuredClone(inst[k]) } as Partial<Node>); pushed++; }
  if (!pushed) return "Die Instanz hat keine Änderungen, die sich übertragen lassen";
  updated[inst.id] = { ...updated[inst.id], component: { ...inst.component, overrides: keep } };
  return { updated, pushed, kept: keep.length };
}

// ---------- Varianteneigenschaften bearbeiten ----------

/** Eigenschaft in allen Varianten umbenennen (`to` leer = entfernen) bzw. einen Wert umbenennen */
export function renameVariantProp(doc: MoqliDocument, setId: NodeId, prop: string, to: { name?: string; value?: { from: string; to: string } }, children?: Map<NodeId, Node[]>): Record<NodeId, Partial<Node>> | string {
  const info = variantInfo(doc, setId, children);
  if (!info) return "Kein Komponentenset";
  const newName = to.name?.trim();
  if (newName !== undefined && newName && newName !== prop && info.props.some((p) => p.name === newName)) return `Eigenschaft „${newName}“ gibt es schon`;
  if (newName !== undefined && /[=,]/.test(newName)) return "Namen ohne „=“ und „,“";
  if (to.value && /[=,]/.test(to.value.to)) return "Werte ohne „=“ und „,“";
  const out: Record<NodeId, Partial<Node>> = {};
  for (const v of info.variants) {
    if (!(prop in v.props)) continue;
    const props: Record<string, string> = {};
    for (const [k, x] of Object.entries(v.props)) {
      if (k !== prop) { props[k] = x; continue; }
      if (newName === "") continue;
      props[newName ?? k] = to.value && x === to.value.from ? to.value.to.trim() : x;
    }
    const name = variantName(props);
    if (name !== doc.nodes[v.id]!.name) out[v.id] = { name };
  }
  const names = new Set<string>();
  for (const v of info.variants) { const n = out[v.id]?.name ?? doc.nodes[v.id]!.name; if (names.has(n)) return "Danach gäbe es zwei gleiche Varianten"; names.add(n); }
  return out;
}

/** Neue Eigenschaft mit einem Wert für alle Varianten */
export function addVariantProp(doc: MoqliDocument, setId: NodeId, name: string, value: string, children?: Map<NodeId, Node[]>): Record<NodeId, Partial<Node>> | string {
  const info = variantInfo(doc, setId, children);
  if (!info) return "Kein Komponentenset";
  const k = name.trim(), x = value.trim();
  if (!k || !x || /[=,]/.test(k + x)) return "Name und Wert angeben (ohne „=“ und „,“)";
  if (info.props.some((p) => p.name === k)) return `Eigenschaft „${k}“ gibt es schon`;
  return Object.fromEntries(info.variants.map((v) => [v.id, { name: variantName({ ...v.props, [k]: x }) }]));
}

/** Name für eine neue Variante nach `baseId`: erste freie Kombination, sonst ein neuer Wert der ersten Eigenschaft */
export function nextVariantName(doc: MoqliDocument, baseId: NodeId, children?: Map<NodeId, Node[]>): string | undefined {
  const info = variantInfo(doc, baseId, children);
  const base = info?.variants.find((v) => v.id === baseId) ?? info?.variants[0];
  if (!info || !base) return undefined;
  const taken = new Set(info.variants.map((v) => variantName(v.props)));
  for (const p of info.props) for (const val of p.values) {
    const name = variantName({ ...base.props, [p.name]: val });
    if (!taken.has(name)) return name;
  }
  const first = info.props[0];
  if (!first) return undefined;
  for (let i = 2; i < 1000; i++) {
    const name = variantName({ ...base.props, [first.name]: `${base.props[first.name] ?? "Variante"} ${i}` });
    if (!taken.has(name)) return name;
  }
  return undefined;
}

// ---------- Welle 9.5: Variante aus dem Eigenschaftsmenü, mehrere Komponenten ----------

/**
 * „+“ → „Variante“ in den Eigenschaften (wie Figma): Eine einzelne Komponente wird zum Komponentenset mit sich selbst
 * als Variante „Eigenschaft 1=Standard“ (ihre Eigenschaften und Beschreibung wandern ans Set). Ist sie schon
 * Variante bzw. ein Set, kommt eine neue Varianteneigenschaft „Eigenschaft N“ mit dem Wert „Standard“ hinzu.
 */
export function addVariantFromMenu(doc: MoqliDocument, nodeId: NodeId, children: Map<NodeId, Node[]>, newId: () => NodeId): ComponentEdit | string {
  const n = doc.nodes[nodeId];
  if (n?.type !== "component" && n?.type !== "component-set") return "Bitte eine Komponente auswählen.";
  const parent = n.parentId ? doc.nodes[n.parentId] : undefined;
  const set = n.type === "component-set" ? n : parent?.type === "component-set" ? parent : undefined;
  if (set) {
    const info = variantInfo(doc, set.id, children);
    const used = new Set(info?.props.map((p) => p.name));
    let name = "Eigenschaft 1";
    for (let i = 2; used.has(name); i++) name = `Eigenschaft ${i}`;
    const r = addVariantProp(doc, set.id, name, "Standard", children);
    if (typeof r === "string") return r;
    return { created: [], updated: r, deleted: [], select: [nodeId] };
  }
  if (insideComponent(doc, n)) return "Komponenten in Komponenten können keine Varianten bekommen.";
  const r = combineAsVariants(doc, [n.id], children, newId);
  if (typeof r === "string") return r;
  const s = r.created[0]!;
  s.name = n.name.split("/").pop()!.trim() || "Komponente";
  if (n.componentProps?.length) s.componentProps = n.componentProps;
  if (n.docs) s.docs = n.docs;
  const own = parseVariantName(n.name);
  r.updated[n.id] = { ...r.updated[n.id], ...(Object.keys(own).length ? {} : { name: variantName({ "Eigenschaft 1": "Standard" }) }), componentProps: undefined, docs: undefined };
  return r;
}

/**
 * „Mehrere Komponenten erstellen“ (Figma „Create multiple components“): jede gewählte Ebene wird für sich zur
 * Komponente. Ebenen, die das nicht können (schon Komponente, in einer Komponente …), bleiben unverändert.
 */
export function createMultipleComponents(doc: MoqliDocument, ids: NodeId[], children: Map<NodeId, Node[]>, newId: () => NodeId): ComponentEdit & { skipped: number } | string {
  const out: ComponentEdit & { skipped: number } = { created: [], updated: {}, deleted: [], select: [], skipped: 0 };
  let firstError: string | undefined;
  for (const id of ids) {
    const r = createComponent(doc, [id], children, newId);
    if (typeof r === "string") { out.skipped++; firstError ??= r; continue; }
    out.created.push(...r.created);
    Object.assign(out.updated, r.updated);
    out.select.push(...r.select);
  }
  if (!out.select.length) return firstError ?? "Nichts ausgewählt.";
  return out;
}

/** Werte, die eine Varianteneigenschaft als Schalter zeigen (Figma: Varianten mit true/false erscheinen als Boolean) */
const BOOL_PAIRS: [string, string][] = [["true", "false"], ["ja", "nein"], ["an", "aus"], ["on", "off"], ["yes", "no"], ["wahr", "falsch"]];

/** Ist die Varianteneigenschaft ein Schalter? Liefert die Werte für an und aus (in der Schreibweise des Sets) */
export function booleanVariantValues(values: string[]): { on: string; off: string } | undefined {
  if (values.length !== 2) return undefined;
  const lower = values.map((v) => v.trim().toLowerCase());
  for (const [on, off] of BOOL_PAIRS) {
    const i = lower.indexOf(on), j = lower.indexOf(off);
    if (i >= 0 && j >= 0) return { on: values[i]!, off: values[j]! };
  }
  return undefined;
}
