/**
 * Adaptive Komponenten und verknüpfte Gerätefassungen.
 *
 * Größenklassen: Kompakt (< 600 px, Telefon hochkant), Regulär (600–1023 px, Tablet, Telefon quer), Breit (ab 1024 px,
 * Laptop, Desktop) – angelehnt an iOS-Size-Classes und Material-Window-Size-Classes. Eine Instanz kann je Klasse eine
 * Variante ihres Sets festlegen (`adaptive`), z. B. Tab-Leiste → Seitenleiste auf dem iPad → Rail auf dem Desktop.
 * Maßgeblich ist die Breite des Bildschirms (oberster Rahmen), in dem die Instanz liegt; der Editor tauscht die Variante,
 * wenn sich die Breite ändert, die Mehrbreiten-Ansicht je Breite, der React-Export per Media Query.
 *
 * Gerätefassungen: oberste Rahmen mit derselben `versionGroup` sind Fassungen eines Bildschirms (iPhone, iPad, Desktop).
 * Inhalte – Texte und Bilder – gelten für alle Fassungen, das Layout bleibt je Fassung. Gegenstücke werden über den
 * Pfad aus Ebenennamen (bei gleichen Namen mit laufender Nummer) gefunden.
 */
import type { MoqliDocument, Node, NodeId, Paint, PrototypeAction } from "./index.ts";
import { buildChildIndex } from "./index.ts";
import { swapInstance } from "./components.ts";
import { componentPropDefs } from "./resolve.ts";

export type SizeClass = "compact" | "regular" | "wide";

export const SIZE_CLASSES: { id: SizeClass; name: string; minWidth: number; hint: string }[] = [
  { id: "compact", name: "Kompakt", minWidth: 0, hint: "Telefon hochkant" },
  { id: "regular", name: "Regulär", minWidth: 600, hint: "Tablet, Telefon quer" },
  { id: "wide", name: "Breit", minWidth: 1024, hint: "Laptop, Desktop" },
];

export function sizeClassFor(width: number): SizeClass {
  return width >= 1024 ? "wide" : width >= 600 ? "regular" : "compact";
}

/** Varianten je Größenklasse (fehlende Klasse: nächstkleinere festgelegte, sonst nächstgrößere) */
export type AdaptiveVariants = Partial<Record<SizeClass, NodeId>>;

export function adaptiveTarget(a: AdaptiveVariants | undefined, cls: SizeClass): NodeId | undefined {
  if (!a) return undefined;
  const order: SizeClass[] = ["compact", "regular", "wide"];
  const i = order.indexOf(cls);
  for (let k = i; k >= 0; k--) { const v = a[order[k]!]; if (v) return v; }
  for (let k = i + 1; k < order.length; k++) { const v = a[order[k]!]; if (v) return v; }
  return undefined;
}

/** Bildschirm (oberster Rahmen auf einer Seite), in dem der Knoten liegt – der Knoten selbst, wenn er einer ist */
export function screenOf(doc: MoqliDocument, id: NodeId): Node | undefined {
  let n = doc.nodes[id];
  for (let i = 0; n && i < 256; i++) {
    const p = n.parentId ? doc.nodes[n.parentId] : undefined;
    if (p?.type === "page") return ["frame", "component", "instance"].includes(n.type) ? n : undefined;
    n = p;
  }
  return undefined;
}

/**
 * Variantentausch für adaptive Instanzen: je Instanz die Variante der Größenklasse ihres Bildschirms. `screens`
 * begrenzt auf diese Bildschirme; `widthOf` setzt eine andere Breite ein (Mehrbreiten-Ansicht).
 */
export function adaptiveChanges(doc: MoqliDocument, opts: { screens?: Iterable<NodeId>; widthOf?: (screen: Node) => number; children?: Map<NodeId, Node[]> } = {}): Record<NodeId, Partial<Node>> {
  const only = opts.screens ? new Set(opts.screens) : undefined;
  const out: Record<NodeId, Partial<Node>> = {};
  for (const n of Object.values(doc.nodes)) {
    if (n.type !== "instance" || !n.adaptive || !n.component) continue;
    const screen = screenOf(doc, n.id);
    if (!screen || (only && !only.has(screen.id))) continue;
    const target = adaptiveTarget(n.adaptive, sizeClassFor(opts.widthOf ? opts.widthOf(screen) : screen.size.x));
    if (!target || target === n.component.componentId || doc.nodes[target]?.type !== "component") continue;
    const r = swapInstance(doc, n.id, target, opts.children);
    if (typeof r !== "string") out[r.id] = { ...out[r.id], ...r.patch };
  }
  return out;
}

/** Dokument mit getauschten Varianten für eine Breite des Bildschirms (Mehrbreiten-Ansicht, Export je Klasse) */
export function adaptiveDocument(doc: MoqliDocument, screenId: NodeId, width: number, children?: Map<NodeId, Node[]>): MoqliDocument {
  const ch = adaptiveChanges(doc, { screens: [screenId], widthOf: () => width, ...(children ? { children } : {}) });
  if (!Object.keys(ch).length) return doc;
  const nodes = { ...doc.nodes };
  for (const [id, p] of Object.entries(ch)) nodes[id] = { ...nodes[id]!, ...p };
  return { ...doc, nodes };
}

/** Varianten eines Sets zur Auswahl (für die Instanz) */
export function adaptiveOptions(doc: MoqliDocument, instanceId: NodeId): { id: NodeId; name: string }[] {
  const inst = doc.nodes[instanceId];
  const comp = inst?.component ? doc.nodes[inst.component.componentId] : undefined;
  const set = comp?.parentId ? doc.nodes[comp.parentId] : undefined;
  if (!comp) return [];
  if (set?.type !== "component-set") return [{ id: comp.id, name: comp.name }];
  return Object.values(doc.nodes).filter((n) => n.parentId === set.id && n.type === "component").sort((a, b) => (a.position < b.position ? -1 : 1)).map((n) => ({ id: n.id, name: n.name }));
}

// ---------- Gerätefassungen ----------

/** Fassungen desselben Bildschirms (ohne ihn selbst) */
export function screenVersions(doc: MoqliDocument, screenId: NodeId): Node[] {
  const s = doc.nodes[screenId];
  if (!s?.versionGroup) return [];
  return Object.values(doc.nodes).filter((n) => n.id !== s.id && n.versionGroup === s.versionGroup && screenOf(doc, n.id)?.id === n.id);
}

/** Pfad vom Bildschirm zum Knoten aus Namen (gleichnamige Geschwister mit laufender Nummer) */
function namePath(doc: MoqliDocument, id: NodeId, screenId: NodeId, children: Map<NodeId, Node[]>): string[] | undefined {
  const path: string[] = [];
  let n = doc.nodes[id];
  while (n && n.id !== screenId) {
    const p = n.parentId;
    if (!p) return undefined;
    const sibs = (children.get(p) ?? []).filter((c) => c.name === n!.name);
    path.unshift(`${n.name}#${sibs.findIndex((c) => c.id === n!.id)}`);
    n = doc.nodes[p];
  }
  return n ? path : undefined;
}

function byPath(start: NodeId, path: string[], children: Map<NodeId, Node[]>): Node | undefined {
  let cur: Node | undefined;
  let id = start;
  for (const seg of path) {
    const i = seg.lastIndexOf("#");
    const name = seg.slice(0, i), idx = Number(seg.slice(i + 1));
    cur = (children.get(id) ?? []).filter((c) => c.name === name)[idx];
    if (!cur) return undefined;
    id = cur.id;
  }
  return cur;
}

/** Gegenstücke eines Knotens in den anderen Fassungen seines Bildschirms */
export function versionCounterparts(doc: MoqliDocument, id: NodeId, children: Map<NodeId, Node[]> = buildChildIndex(doc)): Node[] {
  const screen = screenOf(doc, id);
  if (!screen?.versionGroup || screen.id === id) return [];
  const path = namePath(doc, id, screen.id, children);
  if (!path) return [];
  return screenVersions(doc, screen.id).flatMap((v) => { const c = byPath(v.id, path, children); return c && c.type === doc.nodes[id]!.type ? [c] : []; });
}

const imageFills = (fills: Paint[] | undefined) => (fills ?? []).filter((p) => p.type === "image");

/** Texte einer Instanz: Text-Overrides (Pfad → Zeichen) und Text-Eigenschaften */
function instanceTexts(n: Node | undefined): string {
  if (n?.type !== "instance" || !n.component) return "";
  return JSON.stringify([n.component.overrides.filter((o) => o.props.text).map((o) => [o.path, o.props.text!.characters]), Object.entries(n.component.props ?? {}).filter(([, v]) => typeof v === "string")]);
}

/** Inhalt hat sich geändert: Text (Zeichen, auch Texte in Instanzen) oder Bildfüllungen */
export function contentChanged(a: Node | undefined, b: Node | undefined): { text: boolean; images: boolean } {
  if (!a || !b) return { text: false, images: false };
  return {
    text: (!!b.text && a.text?.characters !== b.text.characters) || instanceTexts(a) !== instanceTexts(b),
    images: JSON.stringify(imageFills(a.fills)) !== JSON.stringify(imageFills(b.fills)),
  };
}

/**
 * Texte einer Instanz für die Gegenstück-Instanz: Text-Overrides, deren Zeichen abweichen (Pfad und Zeichen – der
 * Editor setzt sie samt Textsatz), und ein Patch für abweichende Text-Eigenschaften.
 */
export function instanceTextsFrom(doc: MoqliDocument, target: Node, source: Node): { texts: { path: string[]; characters: string }[]; patch?: Partial<Node> } {
  const out: { texts: { path: string[]; characters: string }[]; patch?: Partial<Node> } = { texts: [] };
  if (target.type !== "instance" || source.type !== "instance" || !target.component || !source.component) return out;
  for (const so of source.component.overrides) {
    if (!so.props.text) continue;
    const key = so.path.join("/");
    const to = target.component.overrides.find((o) => o.path.join("/") === key);
    if (to?.props.text?.characters !== so.props.text.characters) out.texts.push({ path: so.path, characters: so.props.text.characters });
  }
  const defs = new Map((doc.nodes[target.component.componentId] ? componentPropDefs(doc, target.component.componentId) : []).map((d) => [d.id, d]));
  const props = { ...(target.component.props ?? {}) };
  let changed = false;
  for (const [k, v] of Object.entries(source.component.props ?? {})) {
    if (defs.get(k)?.type !== "text" || props[k] === v) continue;
    props[k] = v; changed = true;
  }
  if (changed) out.patch = { component: { ...target.component, props } };
  return out;
}

/** Bildfüllungen der Quelle in die Füllungen des Ziels übernehmen (n-te Bildfüllung ersetzt die n-te) */
export function withImagesFrom(target: Node, source: Node): Paint[] | undefined {
  const src = imageFills(source.fills);
  const fills = [...(target.fills ?? [])];
  let k = 0;
  for (let i = 0; i < fills.length && k < src.length; i++) if (fills[i]!.type === "image") fills[i] = src[k++]!;
  while (k < src.length) fills.push(src[k++]!);
  // Bilder, die es in der Quelle nicht mehr gibt, entfallen
  let seen = 0;
  const out = fills.filter((p) => p.type !== "image" || seen++ < src.length);
  return JSON.stringify(out) === JSON.stringify(target.fills ?? []) ? undefined : out;
}

/**
 * Overlay je Größenklasse: Ziel-Frame und Sheet für einen Bildschirm der Breite `screenWidth`. Reihenfolge: Frame aus
 * `adaptive` (fehlende Klasse wie bei Instanzen: nächstkleinere, sonst nächstgrößere), sonst – ohne `adaptive` – die
 * Gerätefassung des Ziels (gleiche `versionGroup`) in derselben Klasse, sonst das Ziel selbst. Das Sheet gilt nur in
 * den Klassen aus `sheetOn`.
 */
export function overlayFor(doc: MoqliDocument, a: Pick<PrototypeAction, "target" | "adaptive" | "sheet" | "sheetOn">, screenWidth: number): { target: NodeId | undefined; sheet: PrototypeAction["sheet"]; sizeClass: SizeClass } {
  const cls = sizeClassFor(screenWidth);
  let target = a.adaptive && Object.keys(a.adaptive).length ? adaptiveTarget(a.adaptive, cls) ?? a.target : a.target;
  if (target && target === a.target && !a.adaptive) {
    const t = doc.nodes[target];
    if (t?.versionGroup && sizeClassFor(t.size.x) !== cls) {
      const twin = Object.values(doc.nodes).find((n) => n.versionGroup === t.versionGroup && n.id !== t.id && sizeClassFor(n.size.x) === cls);
      if (twin) target = twin.id;
    }
  }
  if (target && !doc.nodes[target]) target = a.target;
  const sheet = a.sheet && (!a.sheetOn?.length || a.sheetOn.includes(cls)) ? a.sheet : undefined;
  return { target, sheet, sizeClass: cls };
}
