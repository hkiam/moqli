/**
 * Prototyp abspielen – reine Logik ohne DOM: Zustand (Varianten, Scrollpositionen) auf das Dokument
 * anwenden, Treffer im aktuellen Bildschirm bestimmen und Interaktionen auflösen.
 */
import { childrenOf, deviceProfile, multiply, parseVariantName, resolveTree, variantInfo, type DeviceSetting, type Matrix, type MoqliDocument, type Node, type NodeId, type PrototypeInteraction, type PrototypeTrigger, type ResolvedNode } from "@moqli/model";

export interface Rect { x: number; y: number; w: number; h: number }

export interface ProtoHit {
  address: string;
  node: Node;
  world: Matrix;
  bounds: Rect;
  /** Treffer der Elternkette (außen → innen), ohne diesen */
  parents: ProtoHit[];
}

export interface ProtoState {
  /** Instanz-Adresse → aktuell gezeigte Variante */
  variants: Map<string, NodeId>;
  /** Knoten-ID (kein Instanz-Inhalt) → Scrollversatz */
  scroll: Map<NodeId, { x: number; y: number }>;
}

interface DocView { doc: MoqliDocument; children: Map<NodeId, Node[]> }

export function aabb(m: Matrix, w: number, h: number): Rect {
  const xs = [m[4], m[0] * w + m[4], m[2] * h + m[4], m[0] * w + m[2] * h + m[4]];
  const ys = [m[5], m[1] * w + m[5], m[3] * h + m[5], m[1] * w + m[3] * h + m[5]];
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

/**
 * Dokument mit Prototyp-Zustand: gewechselte Varianten und verschobene Scroll-Inhalte.
 * Kopiert nur die betroffenen Knoten und Kinderlisten; der Rest wird geteilt.
 */
export function applyState<T extends DocView>(base: T, state: ProtoState): T {
  if (!state.variants.size && !state.scroll.size) return base;
  const patched = new Map<NodeId, Node>();
  const get = (id: NodeId) => patched.get(id) ?? base.doc.nodes[id];

  for (const [address, componentId] of state.variants) {
    const [anchor, sub] = address.split(";");
    const inst = anchor ? get(anchor) : undefined;
    const comp = base.doc.nodes[componentId];
    if (!inst || !comp) continue;
    if (!sub) {
      if (inst.type !== "instance" || !inst.component) continue;
      const derived = { ...(inst.derived ?? {}) };
      delete derived.instance; // berechnete Werte gehören zur alten Variante
      patched.set(inst.id, { ...inst, size: { ...comp.size }, component: { ...inst.component, componentId }, derived });
    } else {
      // verschachtelte Instanz: Austausch als Override an der äußersten Instanz
      if (!inst.component) continue;
      const path = sub.split("/");
      const key = path.join("/");
      const overrides = [...inst.component.overrides, { path, props: { swapComponentId: componentId, size: { ...comp.size } } }];
      const instance = (inst.derived?.instance ?? []).flatMap((o) => {
        const k = o.path.join("/");
        if (k.startsWith(`${key}/`)) return [];
        if (k === key) return o.props.transform ? [{ path: o.path, props: { transform: o.props.transform } }] : [];
        return [o];
      });
      patched.set(inst.id, { ...inst, component: { ...inst.component, overrides }, derived: { ...(inst.derived ?? {}), instance } });
    }
  }

  for (const [id, off] of state.scroll) {
    if (!off.x && !off.y) continue;
    for (const c of base.children.get(id) ?? []) {
      const n = get(c.id) ?? c;
      const t = n.transform;
      const behavior = n.prototype?.scrollBehavior;
      // fixiert: bleibt stehen; klebend: scrollt mit, bis es an den Rand stößt
      if (behavior === "fixed") continue;
      const x = behavior === "sticky" && t[4] >= 0 ? Math.max(0, t[4] - off.x) : t[4] - off.x;
      const y = behavior === "sticky" && t[5] >= 0 ? Math.max(0, t[5] - off.y) : t[5] - off.y;
      patched.set(c.id, { ...n, transform: [t[0], t[1], t[2], t[3], x, y] });
    }
  }

  if (!patched.size) return base;
  const nodes = { ...base.doc.nodes };
  const children = new Map(base.children);
  const copied = new Set<NodeId>();
  for (const [id, n] of patched) {
    nodes[id] = n;
    if (!n.parentId) continue;
    const list = children.get(n.parentId);
    if (!list) continue;
    const i = list.findIndex((x) => x.id === id);
    if (i < 0) continue;
    if (!copied.has(n.parentId)) { children.set(n.parentId, [...list]); copied.add(n.parentId); }
    children.get(n.parentId)![i] = n;
  }
  return { ...base, doc: { ...base.doc, nodes }, children };
}

/**
 * Bildschirme für den Player aufrecht stellen: Ein Bildschirm ist im Prototyp immer ein aufrechtes Gerät. Oberste
 * Frames mit Spiegelung oder Drehung behalten nur ihre Lage (linke obere Ecke ihres Umrisses); der Player rechnet
 * überall mit reiner Verschiebung (`transform[4]`, `transform[5]`), sonst läge der Inhalt außerhalb des Bilds.
 */
export function uprightScreens<T extends DocView>(view: T, pageId: NodeId): T {
  const patched: Node[] = [];
  for (const n of screensOf(view, pageId).frames) {
    const t = n.transform;
    if (t[0] === 1 && t[1] === 0 && t[2] === 0 && t[3] === 1) continue;
    const b = aabb(t, n.size.x, n.size.y);
    patched.push({ ...n, transform: [1, 0, 0, 1, b.x, b.y] });
  }
  if (!patched.length) return view;
  const nodes = { ...view.doc.nodes };
  const children = new Map(view.children);
  for (const n of patched) {
    nodes[n.id] = n;
    const list = n.parentId ? children.get(n.parentId) : undefined;
    if (list) children.set(n.parentId!, list.map((x) => (x.id === n.id ? n : x)));
  }
  return { ...view, doc: { ...view.doc, nodes }, children };
}

/** Alle sichtbaren Knoten eines Bildschirms mit Weltkoordinaten (Seitenkoordinaten), in Zeichenreihenfolge */
export function screenHits(view: DocView, frameId: NodeId): ProtoHit[] {
  const tree = resolveTree(view.doc, frameId, { children: view.children });
  const out: ProtoHit[] = [];
  if (!tree) return out;
  const walk = (r: ResolvedNode, parentWorld: Matrix, parents: ProtoHit[]) => {
    const world = multiply(parentWorld, r.node.transform);
    const hit: ProtoHit = { address: r.address, node: r.node, world, bounds: aabb(world, r.node.size.x, r.node.size.y), parents };
    out.push(hit);
    const next = [...parents, hit];
    const kids = r.node.autoLayout?.reverseZIndex && !r.children.some((c) => c.node.isMask) ? [...r.children].reverse() : r.children;
    for (const c of kids) walk(c, world, next);
  };
  walk(tree, [1, 0, 0, 1, 0, 0], []);
  return out;
}

const inside = (b: Rect, x: number, y: number) => x >= b.x && y >= b.y && x <= b.x + b.w && y <= b.y + b.h;

/**
 * Trefferkette an einem Punkt: der oberste (zuletzt gezeichnete) Knoten unter dem Punkt und seine Eltern,
 * innen → außen. Inhalte außerhalb beschneidender Eltern zählen nicht.
 */
export function chainAt(hits: ProtoHit[], x: number, y: number): ProtoHit[] {
  for (let i = hits.length - 1; i >= 0; i--) {
    const h = hits[i]!;
    if (!inside(h.bounds, x, y)) continue;
    if (h.parents.some((p) => p.node.clipsContent && !inside(p.bounds, x, y))) continue;
    return [h, ...[...h.parents].reverse()];
  }
  return [];
}

/** Interaktionen eines Knotens; Instanzen erben die ihrer Komponente (Variante), soweit sie keine eigenen für den Auslöser haben */
export function interactionsOf(doc: MoqliDocument, n: Node): PrototypeInteraction[] {
  const own = n.prototype?.interactions ?? [];
  if (n.type !== "instance" || !n.component) return own;
  // eigene Interaktionen ersetzen die der Komponente mit gleichem Auslöser
  const inherited = (doc.nodes[n.component.componentId]?.prototype?.interactions ?? []).filter((i) => !own.some((o) => o.trigger === i.trigger));
  return inherited.length ? [...own, ...inherited] : own;
}

/** Nächster Knoten der Kette mit einer Interaktion für den Auslöser */
export function findInteraction(doc: MoqliDocument, chain: ProtoHit[], trigger: PrototypeTrigger): { hit: ProtoHit; interaction: PrototypeInteraction; index: number } | undefined {
  for (let i = 0; i < chain.length; i++) {
    const interaction = interactionsOf(doc, chain[i]!.node).find((x) => x.trigger === trigger);
    if (interaction) return { hit: chain[i]!, interaction, index: i };
  }
  return undefined;
}

/**
 * Instanz, deren Variante „Wechseln zu“ ändern soll: die nächste Instanz in der Kette (ab dem auslösenden Knoten),
 * deren Komponente zum selben Komponentenset gehört wie das Ziel (sonst eine mit gleichnamigen Varianteneigenschaften).
 */
export function variantHost(doc: MoqliDocument, chain: ProtoHit[], target: NodeId): ProtoHit | undefined {
  const set = doc.nodes[target]?.parentId;
  for (const h of chain) {
    if (h.node.type !== "instance" || !h.node.component) continue;
    const comp = doc.nodes[h.node.component.componentId];
    if (comp && (comp.id === target || (set && comp.parentId === set && doc.nodes[set]?.type === "component-set"))) return h;
  }
  // Ziel aus einem anderen Set (Kopie des Sets, noch nicht übernommene Bibliotheksvariante): nächste Instanz, deren Set
  // eine Variante mit denselben Eigenschaften hat
  for (const h of chain) {
    const comp = h.node.type === "instance" && h.node.component ? doc.nodes[h.node.component.componentId] : undefined;
    if (comp?.parentId && doc.nodes[comp.parentId]?.type === "component-set" && variantTarget(doc, comp.id, target)) return h;
  }
  return undefined;
}

/**
 * Variante, in der eine Interaktion definiert ist: geerbte Interaktion einer Instanz → ihre Komponente;
 * Ebene in einer Instanz oder im Set → die Komponente darüber im Dokument. Eigene Interaktionen einer Instanz: keine.
 */
export function interactionSource(doc: MoqliDocument, hit: ProtoHit, interaction: PrototypeInteraction): NodeId | undefined {
  const n = hit.node;
  if (n.type === "instance") return n.component && !(n.prototype?.interactions ?? []).includes(interaction) ? n.component.componentId : undefined;
  for (let cur = doc.nodes[n.id]; cur; cur = cur.parentId ? doc.nodes[cur.parentId] : undefined) if (cur.type === "component") return cur.id;
  return undefined;
}

/**
 * Ziel-Variante über die Varianteneigenschaften auflösen (wie Figma): Es ändern sich nur die Eigenschaften, in denen sich
 * das Ziel von der Variante unterscheidet, in der die Interaktion definiert ist; die übrigen behält die Instanz.
 * Ohne bekannte Quelle gilt das Ziel selbst. Fehlt das Ziel in der Datei oder liegt es in einem anderen Set, zählt die
 * Variante des Instanz-Sets mit denselben Eigenschaften. Ergebnis ist immer eine vorhandene Variante (sonst undefined).
 */
export function variantTarget(doc: MoqliDocument, hostComponentId: NodeId, target: NodeId, source?: NodeId, children?: Map<NodeId, Node[]>): NodeId | undefined {
  const info = variantInfo(doc, hostComponentId, children, { withMissing: true });
  const exists = (id: NodeId) => doc.nodes[id]?.type === "component";
  if (!info) return target === hostComponentId && exists(target) ? target : undefined;
  const present = info.variants.filter((v) => exists(v.id));
  const inSet = present.some((v) => v.id === target);
  const want = info.variants.find((v) => v.id === target)?.props ?? parseVariantName(doc.nodes[target]?.name ?? "");
  if (!Object.keys(want).length) return inSet ? target : undefined;
  const cur = present.find((v) => v.id === hostComponentId)?.props ?? {};
  const src = source && source !== target ? present.find((v) => v.id === source)?.props : undefined;
  const goal = src ? { ...cur, ...Object.fromEntries(Object.entries(want).filter(([k, x]) => src[k] !== x)) } : want;
  const keys = Object.keys(goal);
  const hit = present.find((v) => keys.length === Object.keys(v.props).length && keys.every((k) => v.props[k] === goal[k]));
  if (hit) return hit.id;
  if (inSet) return target;
  // nächstliegende Variante: alle geänderten Eigenschaften, sonst möglichst viele gemeinsame
  const changed = Object.keys(want).filter((k) => !src || src[k] !== want[k]);
  let best: { id: NodeId; score: number } | undefined;
  for (const v of present) {
    if (!changed.every((k) => v.props[k] === want[k])) continue;
    const score = keys.filter((k) => v.props[k] === goal[k]).length;
    if (!best || score > best.score) best = { id: v.id, score };
  }
  return best?.id;
}

/**
 * Varianten für „Variante wechseln“ im Editor (wie Figma): an einer Instanz die Varianten ihrer Komponente; an einer
 * Variante im Komponentenset oder einer Ebene darin die Varianten dieses Sets. Eine Instanz innerhalb einer Variante
 * bekommt beide Gruppen (innen zuerst). Einzelne Komponenten ohne Set ergeben eine Gruppe mit nur sich selbst.
 */
export function variantChoices(doc: MoqliDocument, node: Node, children?: Map<NodeId, Node[]>): { set: NodeId; name: string; variants: Node[] }[] {
  const out: { set: NodeId; name: string; variants: Node[] }[] = [];
  const add = (comp: Node | undefined) => {
    if (!comp || comp.type !== "component") return;
    const set = comp.parentId ? doc.nodes[comp.parentId] : undefined;
    const id = set?.type === "component-set" ? set.id : comp.id;
    if (out.some((g) => g.set === id)) return;
    out.push(set?.type === "component-set"
      ? { set: set.id, name: set.name, variants: childrenOf(doc, set.id, children).filter((n) => n.type === "component") }
      : { set: comp.id, name: comp.name, variants: [comp] });
  };
  if (node.type === "instance" && node.component) add(doc.nodes[node.component.componentId]);
  // Variante selbst oder Ebene darin: nächste Komponente in einem Set über die Elternkette
  for (let cur: Node | undefined = node; cur; cur = cur.parentId ? doc.nodes[cur.parentId] : undefined) {
    if (cur.type === "component" && cur.parentId && doc.nodes[cur.parentId]?.type === "component-set") { add(cur); break; }
  }
  return out;
}

// ---------- Zeigergesten: Klick, Ziehen, Wischen ----------

/** Ab dieser Bewegung nach dem Drücken (Bildschirmpixel) beginnt „Ziehen“ (wie Figma: wenige Pixel) */
export const DRAG_THRESHOLD = 4;
/** Ab dieser Bewegung ist das Drücken kein Klick mehr, auch ohne „Ziehen“ (Scrollen, Wischen, Sheet) */
export const TAP_SLOP = 8;

export interface DragSituation {
  /** Bewegung seit dem Drücken in Bildschirmpixeln */
  dx: number; dy: number;
  /** schon entschiedene Geste (Rand, Sheet, Scrollen, Wischen, Ziehen) */
  mode?: string;
  /** Index (in der Trefferkette, innen = 0) der nächsten Ebene mit „Ziehen“, des nächsten Containers, der in
   *  Zugrichtung scrollt, und der nächsten Ebene mit Wischen in Zugrichtung */
  drag?: number; scroll?: number; swipe?: number;
}

/**
 * Beginnt jetzt „Ziehen“? Erst wenn sich der Zeiger nach dem Drücken über die Schwelle bewegt hat – ein Klick allein
 * löst es nie aus – und solange keine andere Geste läuft. Liegt ein scrollender Container oder eine Ebene mit Wischen
 * näher am Zeiger (oder ist es dieselbe Ebene), gewinnt diese Geste.
 */
export function startsDrag(s: DragSituation): boolean {
  if (s.drag === undefined || s.mode || Math.hypot(s.dx, s.dy) < DRAG_THRESHOLD) return false;
  if (s.scroll !== undefined && s.scroll <= s.drag) return false;
  if (s.swipe !== undefined && s.swipe <= s.drag) return false;
  return true;
}

/** Wischrichtung einer Bewegung beim Loslassen (mind. 40 px, deutlich in eine Richtung), sonst undefined */
export function swipeTrigger(dx: number, dy: number): PrototypeTrigger | undefined {
  const ax = Math.abs(dx), ay = Math.abs(dy);
  return ax > 40 && ax > ay * 1.3 ? (dx < 0 ? "swipe-left" : "swipe-right") : ay > 40 && ay > ax * 1.3 ? (dy < 0 ? "swipe-up" : "swipe-down") : undefined;
}

/** Wischrichtung, in die der Zeiger gerade überwiegend zieht (für die Abwägung gegen „Ziehen“) */
export function dragDirection(dx: number, dy: number): PrototypeTrigger {
  return Math.abs(dx) >= Math.abs(dy) ? (dx < 0 ? "swipe-left" : "swipe-right") : (dy < 0 ? "swipe-up" : "swipe-down");
}

/** Bleibt nach dem Loslassen der Klick aus? Nach „Ziehen“, langem Drücken oder einer Bewegung über die Klicktoleranz */
export function clickSuppressed(dx: number, dy: number, mode: string | undefined, consumed: boolean): boolean {
  return consumed || mode === "drag" || Math.hypot(dx, dy) > TAP_SLOP;
}

/** Wie weit sich der Inhalt eines Knotens verschieben lässt (Kinder über den Rahmen hinaus) */
export function scrollRange(view: DocView, id: NodeId, dir: "vertical" | "horizontal" | "both"): { x: number; y: number } {
  const n = view.doc.nodes[id];
  if (!n) return { x: 0, y: 0 };
  let maxX = 0, maxY = 0;
  for (const c of view.children.get(id) ?? []) {
    if (!c.visible) continue;
    const b = aabb(c.transform, c.size.x, c.size.y);
    maxX = Math.max(maxX, b.x + b.w);
    maxY = Math.max(maxY, b.y + b.h);
  }
  return {
    x: dir === "vertical" ? 0 : Math.max(0, Math.ceil(maxX - n.size.x)),
    y: dir === "horizontal" ? 0 : Math.max(0, Math.ceil(maxY - n.size.y)),
  };
}

/** Oberste Frames einer Seite und Startpunkte der Abläufe */
export function screensOf(view: DocView, pageId: NodeId): { frames: Node[]; flows: Node[] } {
  const frames: Node[] = [];
  const walk = (id: NodeId) => {
    for (const n of view.children.get(id) ?? []) {
      if (!n.visible) continue;
      if (n.type === "section") walk(n.id);
      else if (n.type === "frame" || n.type === "component" || n.type === "instance") frames.push(n);
    }
  };
  walk(pageId);
  return { frames, flows: frames.filter((n) => n.prototype?.start) };
}

/** Oberster Frame (direkt unter der Seite oder einem Abschnitt), in dem ein Knoten liegt */
export function topFrameOf(doc: MoqliDocument, id: NodeId): NodeId | undefined {
  let n = doc.nodes[id];
  while (n?.parentId) {
    const p = doc.nodes[n.parentId];
    if (!p) return undefined;
    if (p.type === "page" || p.type === "section") return n.type === "section" ? undefined : n.id;
    n = p;
  }
  return undefined;
}

/**
 * Ziel einer Navigation als Bildschirm (wie in Figma): ein oberster Frame bleibt Bildschirm; eine innere Ebene führt zu
 * ihrem obersten Frame und wird dort hingescrollt (`inner`); Abschnitte und Seiten zu ihrem ersten Bildschirm
 * (Startpunkt bevorzugt). Ohne passenden Bildschirm undefined – sonst zeigte der Player nur den Ausschnitt.
 */
export function navigationScreen(view: DocView, target: NodeId): { screen: NodeId; inner?: NodeId } | undefined {
  const n = view.doc.nodes[target];
  if (!n) return undefined;
  if (n.type === "page" || n.type === "section") {
    const { frames, flows } = screensOf(view, n.id);
    const pick = flows[0] ?? frames[0];
    return pick ? { screen: pick.id } : undefined;
  }
  const top = topFrameOf(view.doc, target);
  if (!top) return undefined;
  return top === target ? { screen: top } : { screen: top, inner: target };
}

export type DeviceKind = "phone" | "tablet" | "desktop" | "none";

/** Gerät für einen Bildschirm: ausdrücklich gewählt, sonst nach Breite (Telefon < 600, Tablet < 1100, sonst Desktop) */
export function deviceFor(choice: DeviceKind | "auto", width: number, setting?: DeviceSetting): DeviceKind {
  if (choice !== "auto") return choice;
  const prof = deviceProfile(setting?.profile);
  if (prof) return prof.group;
  return width < 600 ? "phone" : width < 1100 ? "tablet" : "desktop";
}

export interface DeviceFrame {
  kind: DeviceKind;
  /** Rahmen um den Bildschirm (in Bildschirm-Pixeln des Designs) */
  inset: { top: number; right: number; bottom: number; left: number };
  outerRadius: number;
  screenRadius: number;
  /** Geräteprofil des Bildschirms (Systemleisten, Aussparung, Plattform) */
  setting?: DeviceSetting;
  /** Fenster eines Desktop-Betriebssystems statt Browser */
  window?: "macos" | "windows";
}

/** Rahmenmaße relativ zur Bildschirmgröße (Design-Pixel); mit Geräteprofil nach dessen Bildschirmradius */
export function deviceFrame(kind: DeviceKind, w: number, h: number, setting?: DeviceSetting): DeviceFrame {
  const m = Math.min(w, h);
  const prof = deviceProfile(setting?.profile);
  const own = prof && (kind === "phone" || kind === "tablet") && prof.group === kind ? setting : undefined;
  switch (kind) {
    case "phone": {
      const b = Math.round(Math.max(10, m * 0.035));
      const sr = own ? prof!.screenRadius : Math.round(m * 0.14);
      // Geräte mit Home-Taste: breiter Rand oben und unten
      if (own && prof!.cutout === "none" && prof!.platform === "ios") { const t = Math.round(m * 0.24); return own.landscape ? { kind, inset: { top: b, right: t, bottom: b, left: t }, outerRadius: Math.round(m * 0.15), screenRadius: 0, setting: own } : { kind, inset: { top: t, right: b, bottom: t, left: b }, outerRadius: Math.round(m * 0.15), screenRadius: 0, setting: own }; }
      return { kind, inset: { top: b, right: b, bottom: b, left: b }, outerRadius: sr + b, screenRadius: sr, ...(own ? { setting: own } : {}) };
    }
    case "tablet": { const b = Math.round(Math.max(14, m * 0.03)); const sr = own ? prof!.screenRadius : Math.round(m * 0.045); return { kind, inset: { top: b, right: b, bottom: b, left: b }, outerRadius: sr + b, screenRadius: sr, ...(own ? { setting: own } : {}) }; }
    case "desktop": {
      const bar = Math.round(Math.max(28, Math.min(44, w * 0.025)));
      const win = prof?.platform === "macos" || prof?.platform === "windows" ? prof.platform : undefined;
      return { kind, inset: { top: bar, right: 1, bottom: 1, left: 1 }, outerRadius: win === "windows" ? 8 : 10, screenRadius: 0, ...(win ? { window: win } : {}) };
    }
    default: return { kind, inset: { top: 0, right: 0, bottom: 0, left: 0 }, outerRadius: 0, screenRadius: 0 };
  }
}

/** Link des getroffenen Texts (ganzes Textfeld oder – ohne Zeichenposition – der erste verlinkte Abschnitt) */
export function textLink(chain: ProtoHit[]): string | undefined {
  const t = chain[0]?.node.text;
  if (!t) return undefined;
  return t.style.link ?? t.runs?.find((r) => r.style?.link)?.style?.link;
}
