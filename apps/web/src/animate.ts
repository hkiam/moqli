/**
 * Übergänge im Prototyp: Verlaufskurven, Umkehrung für „Zurück“ und Smart Animate.
 *
 * Smart Animate (wie Figma): Ebenen in Ausgangs- und Zielzustand werden einander zugeordnet – zuerst über den
 * gleichen Namenspfad, dann über den gleichen Namen unter zugeordneten Eltern, zuletzt über die Herkunft aus
 * derselben Komponente bzw. gleichen Typ und gleiche Größe. Lage, Größe, Deckkraft, Füllungen, Eckenradius,
 * Konturen (Farbe, Stärke), Effekte (Schatten, Unschärfe) und Texte (Farbe, Größe) gehen fließend über; ändert sich
 * der Textinhalt, wird überblendet. Ebenen, die nur im Ziel vorkommen, blenden ein, solche nur im Ausgang blenden
 * aus. Instanzen werden dafür aufgelöst, damit auch der Wechsel zwischen Varianten überblendet.
 */
import { buildChildIndex, materializeTree, multiply, resolveTree, type Color, type Effect, type Matrix, type MoqliDocument, type Node, type NodeId, type Paint, type PrototypeTransition, type ResolvedNode, type Stroke } from "@moqli/model";

export const DEFAULT_EASING: [number, number, number, number] = [0, 0, 0.58, 1];

/** cubic-bezier(x1, y1, x2, y2) als Funktion von 0…1 (Newton, dann Bisektion) */
export function bezier([x1, y1, x2, y2]: [number, number, number, number]): (t: number) => number {
  const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
  const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
  const sx = (t: number) => ((ax * t + bx) * t + cx) * t;
  const sy = (t: number) => ((ay * t + by) * t + cy) * t;
  const dx = (t: number) => (3 * ax * t + 2 * bx) * t + cx;
  return (x: number) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let t = x;
    for (let i = 0; i < 8; i++) {
      const e = sx(t) - x, d = dx(t);
      if (Math.abs(e) < 1e-5) return sy(t);
      if (Math.abs(d) < 1e-6) break;
      t -= e / d;
    }
    let lo = 0, hi = 1;
    t = x;
    for (let i = 0; i < 30; i++) { const v = sx(t); if (Math.abs(v - x) < 1e-5) break; if (v < x) lo = t; else hi = t; t = (lo + hi) / 2; }
    return sy(t);
  };
}

const OPPOSITE = { left: "right", right: "left", top: "bottom", bottom: "top" } as const;

/** Übergang für „Zurück“: was hereinkam, geht in dieselbe Richtung wieder hinaus */
export function reverseTransition(t: PrototypeTransition): PrototypeTransition {
  const d = t.direction;
  switch (t.type) {
    case "move-in": return { ...t, type: "move-out", direction: d ?? "right" };
    case "move-out": return { ...t, type: "move-in", direction: d ?? "left" };
    case "slide-in": return { ...t, type: "slide-out", direction: d ?? "right" };
    case "slide-out": return { ...t, type: "slide-in", direction: d ?? "left" };
    case "push": return { ...t, direction: OPPOSITE[d ?? "right"] };
    default: return t;
  }
}

/** Seite als Einheitsvektor (wohin die Seite zeigt) */
export const sideVector = (d: PrototypeTransition["direction"]): [number, number] =>
  d === "left" ? [-1, 0] : d === "right" ? [1, 0] : d === "top" ? [0, -1] : [0, 1];

/** screen: anderer Bildschirm; open/close: Overlay kommt hinzu bzw. geht; state: Varianten oder Scrollstand */
export type TransitionKind = "screen" | "open" | "close" | "state";

/** Art des Wechsels aus den gezeigten Ebenen vorher und nachher (Bildschirm, dann Overlays) */
export function transitionKind(from: NodeId[], to: NodeId[]): TransitionKind {
  if (from[0] !== to[0]) return "screen";
  if (to.length > from.length || (to.length > 1 && to.length === from.length && to.at(-1) !== from.at(-1))) return "open";
  return to.length < from.length ? "close" : "state";
}

// ---------- Smart Animate ----------

export interface Snapshot {
  doc: MoqliDocument; children: Map<NodeId, Node[]>; rootId: NodeId;
  /** Herkunft aufgelöster Instanzen: Ebene → Komponentenset (bei Varianten) bzw. Komponente */
  origins?: Map<NodeId, NodeId>;
}

/** Bildschirm bzw. Overlay als aufgelöster Baum (eigenes Dokument, gleiche Pfade und Bilder) */
export function snapshot(doc: MoqliDocument, rootId: NodeId, children?: Map<NodeId, Node[]>): Snapshot {
  const nodes = materializeTree(doc, rootId, children ? { children } : {});
  const d: MoqliDocument = { ...doc, nodes };
  // Instanzen verlieren beim Auflösen ihre Komponente – Herkunft für die Zuordnung merken
  const origins = new Map<NodeId, NodeId>();
  const tree = resolveTree(doc, rootId, { children: children ?? buildChildIndex(doc), includeHidden: true });
  const walk = (r: ResolvedNode) => {
    const c = r.node.component?.componentId;
    if (c) { const comp = doc.nodes[c], set = comp?.parentId ? doc.nodes[comp.parentId] : undefined; origins.set(r.address, set?.type === "component-set" ? set.id : c); }
    r.children.forEach(walk);
  };
  if (tree) walk(tree);
  return { doc: d, children: buildChildIndex(d), rootId, origins };
}

/** Namenspfade: „/Header#0/Titel#0“ (gleiche Namen unter einem Eltern werden durchgezählt) */
function namePaths(s: Snapshot): Map<string, NodeId> {
  const out = new Map<string, NodeId>();
  const walk = (id: NodeId, key: string) => {
    out.set(key, id);
    const seen = new Map<string, number>();
    for (const c of s.children.get(id) ?? []) {
      const i = seen.get(c.name) ?? 0;
      seen.set(c.name, i + 1);
      walk(c.id, `${key}/${c.name}#${i}`);
    }
  };
  walk(s.rootId, "");
  return out;
}

const sameSize = (a: Node, b: Node) => Math.abs(a.size.x - b.size.x) < 0.5 && Math.abs(a.size.y - b.size.y) < 0.5;

/**
 * Zuordnung Ziel-Ebene → Ausgangs-Ebene, toleranter als nur der Namenspfad:
 * 1. gleicher Namenspfad, 2. gleicher Name unter dem zugeordneten Eltern (auch nach Umbenennen weiter oben),
 * 3. gleiche Komponenten-Herkunft unter dem zugeordneten Eltern, 4. gleicher Typ und gleiche Größe dort (nur eindeutig).
 * Jede Ausgangs-Ebene wird höchstens einmal vergeben.
 */
export function matchLayers(from: Snapshot, to: Snapshot): Map<NodeId, NodeId> {
  const a = namePaths(from), out = new Map<NodeId, NodeId>(), used = new Set<NodeId>();
  for (const [k, id] of namePaths(to)) { const m = a.get(k); if (m) { out.set(id, m); used.add(m); } }
  // von oben nach unten: Kinder zugeordneter Eltern, die noch frei sind
  const walk = (id: NodeId) => {
    const kids = to.children.get(id) ?? [];
    const m = out.get(id);
    if (m) {
      const pool = () => (from.children.get(m) ?? []).filter((c) => !used.has(c.id));
      const rules: ((b: Node, c: Node) => boolean)[] = [
        (b, c) => b.name === c.name && b.type === c.type,
        (b, c) => b.name === c.name,
        (b, c) => { const o = to.origins?.get(b.id); return !!o && o === from.origins?.get(c.id); },
      ];
      for (const rule of rules) {
        for (const b of kids) {
          if (out.has(b.id)) continue;
          const c = pool().find((x) => rule(b, x));
          if (c) { out.set(b.id, c.id); used.add(c.id); }
        }
      }
      // Typ und Größe nur, wenn das Paar eindeutig ist (sonst lieber ein- und ausblenden)
      const like = (b: Node, c: Node) => b.type === c.type && sameSize(b, c);
      for (const b of kids) {
        if (out.has(b.id)) continue;
        const cs = pool().filter((x) => like(b, x));
        if (cs.length === 1 && kids.filter((x) => !out.has(x.id) && like(x, cs[0]!)).length === 1) { out.set(b.id, cs[0]!.id); used.add(cs[0]!.id); }
      }
    }
    for (const c of kids) walk(c.id);
  };
  walk(to.rootId);
  return out;
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const lerpColor = (a: Color, b: Color, t: number): Color => ({ r: lerp(a.r, b.r, t), g: lerp(a.g, b.g, t), b: lerp(a.b, b.b, t), a: lerp(a.a, b.a, t) });
const SHAPES = new Set<Node["type"]>(["frame", "rectangle", "ellipse", "component", "component-set", "section"]);

/** Füllungen überblenden, wenn beide gleich aufgebaut sind (sonst Ziel) */
function lerpFills(a: Paint[], b: Paint[], t: number): Paint[] {
  if (a.length !== b.length) return b;
  return b.map((p, i) => {
    const q = a[i]!;
    if (p.type === "solid" && q.type === "solid") return { ...p, color: lerpColor(q.color, p.color, t), opacity: lerp(q.opacity, p.opacity, t) };
    if (p.type !== "solid" && q.type === p.type && "stops" in p && "stops" in q && p.stops.length === q.stops.length) {
      return { ...p, stops: p.stops.map((s, k) => ({ position: lerp(q.stops[k]!.position, s.position, t), color: lerpColor(q.stops[k]!.color, s.color, t) })) } as Paint;
    }
    return p;
  });
}

const visibleOpacity = (n: Node) => (n.visible ? n.opacity : 0);
const transparent = (c: Color): Color => ({ ...c, a: 0 });

/** Kontur überblenden: Farbe und Stärke; kommt sie neu hinzu bzw. fällt weg, wächst bzw. schrumpft die Stärke */
export function lerpStroke(a: Stroke | undefined, b: Stroke | undefined, t: number): Stroke | undefined {
  if (!a && !b) return undefined;
  if (!a) return { ...b!, weight: lerp(0, b!.weight, t), ...(b!.sides ? { sides: lerpSides(undefined, b!.sides, t) } : {}) };
  if (!b) return t >= 1 ? undefined : { ...a, weight: lerp(a.weight, 0, t), ...(a.sides ? { sides: lerpSides(a.sides, undefined, t) } : {}) };
  const sides = a.sides || b.sides ? lerpSides(a.sides ?? all(a.weight), b.sides ?? all(b.weight), t) : undefined;
  return { ...b, weight: lerp(a.weight, b.weight, t), paints: lerpFills(a.paints, b.paints, t), ...(sides ? { sides } : {}) };
}
const all = (w: number) => ({ top: w, right: w, bottom: w, left: w });
function lerpSides(a: Stroke["sides"], b: Stroke["sides"], t: number): NonNullable<Stroke["sides"]> {
  const x = a ?? all(0), y = b ?? all(0);
  return { top: lerp(x.top, y.top, t), right: lerp(x.right, y.right, t), bottom: lerp(x.bottom, y.bottom, t), left: lerp(x.left, y.left, t) };
}

/** „Nichts“ zu einem Effekt: Schatten transparent ohne Versatz, Unschärfe 0 */
function zeroEffect(e: Effect): Effect {
  if (e.type === "drop-shadow" || e.type === "inner-shadow") return { ...e, color: transparent(e.color), offset: { x: 0, y: 0 }, radius: 0, spread: 0 };
  if (e.type === "layer-blur" || e.type === "background-blur") { const { progressive: _p, ...rest } = e; return { ...rest, radius: 0 }; }
  return e;
}
function lerpEffect(a: Effect, b: Effect, t: number): Effect {
  if ((a.type === "drop-shadow" || a.type === "inner-shadow") && a.type === b.type) {
    return { ...b, color: lerpColor(a.color, b.color, t), offset: { x: lerp(a.offset.x, b.offset.x, t), y: lerp(a.offset.y, b.offset.y, t) }, radius: lerp(a.radius, b.radius, t), spread: lerp(a.spread, b.spread, t) };
  }
  if ((a.type === "layer-blur" || a.type === "background-blur") && a.type === b.type) return { ...b, radius: lerp(a.radius, b.radius, t) };
  return t < 0.5 ? a : b;
}

/**
 * Effekte überblenden: gleiche Art an gleicher Stelle geht fließend über; kommen Effekte hinzu oder fallen weg,
 * wachsen sie aus dem Nichts bzw. vergehen dorthin. Sonst springt es zur Mitte um.
 */
export function lerpEffects(a: Effect[], b: Effect[], t: number): Effect[] {
  const same = (x: Effect[], y: Effect[]) => x.every((e, i) => !y[i] || y[i]!.type === e.type);
  if (!same(a, b)) return t < 0.5 ? a : b;
  const n = Math.max(a.length, b.length), out: Effect[] = [];
  for (let i = 0; i < n; i++) {
    const x = a[i], y = b[i];
    if (x && y) out.push(lerpEffect(x, y, t));
    else if (y) out.push(lerpEffect(zeroEffect(y), y, t));
    else if (x && t < 1) out.push(lerpEffect(x, zeroEffect(x), t));
  }
  return out;
}

/** Text: Schriftgröße überblenden, indem der vorberechnete Glyphensatz des Ziels skaliert wird */
function lerpText(a: Node, b: Node, n: Node, t: number) {
  if (!a.text || !b.text || a.text.style.fontSize === b.text.style.fontSize) return;
  const size = lerp(a.text.style.fontSize, b.text.style.fontSize, t);
  n.text = { ...b.text, style: { ...b.text.style, fontSize: size } };
  const g = b.derived?.text;
  if (!g || !b.text.style.fontSize) return;
  const f = size / b.text.style.fontSize;
  n.derived = { ...n.derived, text: { layoutSize: { x: g.layoutSize.x * f, y: g.layoutSize.y * f }, glyphs: g.glyphs.map((x) => ({ ...x, x: x.x * f, y: x.y * f, fontSize: x.fontSize * f })) } };
}

/** Textinhalt geändert: Ausgang wird ausgeblendet, Ziel eingeblendet (statt Buchstaben zu verschieben) */
export const textChanged = (a: Node, b: Node) => !!a.text && !!b.text && a.text.characters !== b.text.characters;

/** Eine Ebene auf dem Weg von `a` nach `b` */
function between(a: Node, b: Node, t: number): Node {
  const tr = b.transform.map((v, i) => lerp(a.transform[i]!, v, t)) as Matrix;
  const size = { x: lerp(a.size.x, b.size.x, t), y: lerp(a.size.y, b.size.y, t) };
  const opacity = lerp(visibleOpacity(a), visibleOpacity(b), t) * (textChanged(a, b) ? t : 1);
  const n: Node = { ...b, transform: tr, size, opacity, visible: opacity > 0.001, fills: lerpFills(a.fills, b.fills, t), effects: lerpEffects(a.effects, b.effects, t) };
  const stroke = lerpStroke(a.stroke, b.stroke, t);
  if (stroke) n.stroke = stroke; else delete n.stroke;
  if (typeof a.cornerRadius === "number" && typeof b.cornerRadius === "number") n.cornerRadius = lerp(a.cornerRadius, b.cornerRadius, t);
  // Größe ändert sich: Formen aus der Größe zeichnen statt aus fester Geometrie
  const resized = Math.abs(size.x - b.size.x) > 0.01 || Math.abs(size.y - b.size.y) > 0.01;
  if (resized && SHAPES.has(b.type) && b.derived && (b.derived.fillGeometry || b.derived.strokeGeometry)) {
    const { fillGeometry: _f, strokeGeometry: _s, ...rest } = b.derived;
    n.derived = Object.keys(rest).length ? rest : undefined;
  }
  if (!textChanged(a, b)) lerpText(a, b, n, t);
  return n;
}

export interface Tween {
  /** Zielzustand mit überblendeten Werten */
  doc: MoqliDocument;
  children: Map<NodeId, Node[]>;
  rootId: NodeId;
  /** nur im Ausgang vorhandene Ebenen: Lage des Elternknotens relativ zum Bildschirm-Ursprung, Ebene mit abnehmender Deckkraft */
  leaving: { world: Matrix; node: Node }[];
}

/** Zwischenstand bei Fortschritt t (0…1, schon mit Verlaufskurve) */
export function tween(from: Snapshot, to: Snapshot, match: Map<NodeId, NodeId>, t: number): Tween {
  const nodes: Record<NodeId, Node> = { ...to.doc.nodes };
  const matchedFrom = new Set(match.values());
  for (const [id, n] of Object.entries(to.doc.nodes)) {
    const m = match.get(id);
    if (m) { nodes[id] = between(from.doc.nodes[m]!, n, t); continue; }
    // neu: nur die oberste nicht zugeordnete Ebene blendet ein (Kinder erben die Deckkraft)
    if (n.parentId && (match.has(n.parentId) || n.parentId === to.rootId)) nodes[id] = { ...n, opacity: n.opacity * t };
  }
  const leaving: Tween["leaving"] = [];
  const walk = (id: NodeId, world: Matrix) => {
    for (const c of from.children.get(id) ?? []) {
      if (matchedFrom.has(c.id)) { walk(c.id, multiply(world, c.transform)); continue; }
      if (c.visible) leaving.push({ world, node: { ...c, opacity: c.opacity * (1 - t) } });
    }
  };
  walk(from.rootId, [1, 0, 0, 1, 0, 0]);
  // geänderte Texte: der alte Inhalt blendet an der wandernden Stelle aus (Lage des überblendeten Eltern)
  const worldOf = (id: NodeId | null): Matrix => {
    const n = id ? nodes[id] : undefined;
    return !n || id === to.rootId ? [1, 0, 0, 1, 0, 0] : multiply(worldOf(n.parentId), n.transform);
  };
  for (const [id, m] of match) {
    const a = from.doc.nodes[m], b = nodes[id];
    if (a && b && a.visible && textChanged(a, to.doc.nodes[id]!)) leaving.push({ world: worldOf(b.parentId), node: { ...a, transform: b.transform, size: b.size, opacity: a.opacity * (1 - t) } });
  }
  const doc: MoqliDocument = { ...to.doc, nodes };
  // Kinderlisten mit den überblendeten Knoten (der Renderer liest die Kinder aus dem Index)
  const children = new Map<NodeId, Node[]>();
  for (const [k, list] of to.children) children.set(k, list.map((c) => nodes[c.id]!));
  return { doc, children, rootId: to.rootId, leaving };
}
