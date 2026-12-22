/**
 * Auflösung von Instanzen: Eine Instanz zeigt die Kinder ihrer Komponente, verändert durch
 * Overrides (vom Nutzer gesetzt) und abgeleitete Daten (berechnete Größen, Positionen, Geometrie).
 *
 * Adressierung: Knoten innerhalb von Instanzen werden über einen Pfad aus Override-Schlüsseln
 * angesprochen (ab der äußersten Instanz). Äußere Instanzen haben Vorrang vor inneren.
 *
 * Wird von Renderer, Inspect, Code-Erzeugung und MCP gemeinsam genutzt.
 */
import type { ComponentPropDef, ComponentPropValue, InstanceOverride, MoqliDocument, Node, NodeId } from "./index.ts";
import { buildChildIndex } from "./index.ts";
import { reportMissingNode } from "./partial.ts";

/** Ein Rahmen pro umschließender Instanz; Pfade sind relativ zu `base`. */
export interface InstanceFrame {
  base: string[];
  overrides: Map<string, InstanceOverride["props"]>;
  derived: Map<string, InstanceOverride["props"]>;
  /** Werte der Komponenten-Eigenschaften dieser Instanz (Standard, darüber die gesetzten) */
  props?: Map<string, ComponentPropValue>;
  /** Slot-Inhalte der Instanz (echte Kinder mit `slotOf`) und der Zustand außerhalb der Instanz, in dem sie liegen */
  slots?: Map<string, Node[]>;
  outer?: TraversalState;
  /**
   * Getauschte Instanz: Override-Schlüssel der neuen Komponente → Schlüssel der entsprechenden Ebene der ursprünglichen
   * (gleicher Name und Typ). Overrides äußerer Instanzen an der alten Ebene (z. B. die Farbe eines Symbols) gelten
   * dann weiter – wie Figma Overrides beim Tausch über passende Ebenennamen erhält.
   */
  alias?: Map<string, string>;
}

/**
 * Eigenschaften einer Komponente; Varianten erben sie vom Komponentenset. Figma-Importe tragen an Varianten zum
 * Teil Kopien der Set-Definitionen mit eigenen IDs, die Ebenen binden aber an die IDs des Sets – maßgeblich ist
 * daher das Set; Kopien gleichen Namens fallen weg, nur eigene Eigenschaften der Variante kommen hinzu.
 */
export function componentPropDefs(doc: MoqliDocument, componentId: NodeId): ComponentPropDef[] {
  const c = doc.nodes[componentId];
  if (!c) return [];
  const p = c.parentId ? doc.nodes[c.parentId] : undefined;
  const set = p?.type === "component-set" ? (p.componentProps ?? []) : [];
  const own = c.componentProps ?? [];
  if (!set.length) return own;
  if (!own.length) return set;
  return [...set, ...own.filter((d) => !set.some((s) => s.id === d.id || s.name === d.name))];
}

/** Kopien von Set-Eigenschaften an einer Variante: ID der Kopie → ID am Set */
function variantAliases(doc: MoqliDocument, componentId: NodeId): Map<string, string> | undefined {
  const c = doc.nodes[componentId];
  const p = c?.parentId ? doc.nodes[c.parentId] : undefined;
  if (!c?.componentProps?.length || p?.type !== "component-set" || !p.componentProps?.length) return undefined;
  const m = new Map<string, string>();
  for (const d of c.componentProps) {
    const s = p.componentProps.find((x) => x.name === d.name && x.type === d.type);
    if (s && s.id !== d.id) m.set(d.id, s.id);
  }
  return m.size ? m : undefined;
}

/** Wirksame Eigenschaftswerte einer Instanz der Komponente */
export function componentPropValues(doc: MoqliDocument, componentId: NodeId, assigned?: Record<string, ComponentPropValue>): Map<string, ComponentPropValue> {
  const m = new Map<string, ComponentPropValue>();
  for (const d of componentPropDefs(doc, componentId)) m.set(d.id, d.default);
  // gesetzte Werte auch ohne Definition (z. B. Komponente aus einer Bibliothek, deren Definitionen fehlen)
  const alias = variantAliases(doc, componentId);
  const entries = Object.entries(assigned ?? {});
  // unter der ID einer Varianten-Kopie gespeichert: gilt für die Set-Eigenschaft, sofern diese nicht selbst gesetzt ist
  for (const [k, v] of entries) { const to = alias?.get(k); if (to && !(to in (assigned ?? {}))) m.set(to, v); }
  for (const [k, v] of entries) m.set(k, v);
  return m;
}

export interface TraversalState { path: string[]; stack: InstanceFrame[] }
export const ROOT_STATE: TraversalState = { path: [], stack: [] };

export function overrideKey(node: Node): string {
  return String(node.ext?.figma?.["overrideKey"] ?? node.id);
}

const toMap = (list: InstanceOverride[] | undefined) => {
  const m = new Map<string, InstanceOverride["props"]>();
  for (const o of list ?? []) {
    const k = o.path.join("/");
    m.set(k, { ...(m.get(k) ?? {}), ...o.props });
  }
  return m;
};

/** Pfad des Knotens im aktuellen Zustand (nur innerhalb von Instanzen nicht leer). */
export function pathFor(node: Node, state: TraversalState): string[] {
  return state.stack.length ? [...state.path, overrideKey(node)] : state.path;
}

/** Wurzelfelder, die beim Tausch der Komponente der neuen folgen, sofern die Instanz sie nicht selbst geändert hat */
/** Grundformen, deren Umriss der Renderer aus Größe und Ecken erzeugt (Vektoren behalten ihre Geometrie) */
const RESHAPED = new Set<Node["type"]>(["frame", "rectangle", "ellipse", "component", "component-set", "section", "instance"]);
const SWAP_ROOT_FIELDS = ["opacity", "blendMode", "fills", "stroke", "effects", "clipsContent", "cornerRadius", "autoLayout", "grid"] as const satisfies readonly (keyof Node)[];

/**
 * Effektive Eigenschaften eines Knotens innerhalb von Instanzen. Mit `doc` übernehmen getauschte Instanzen
 * (Override oder Eigenschaft) die Wurzelfelder der neuen Komponente – wie in Figma.
 */
/**
 * Text einer Instanz ersetzen: der Übersetzungsschlüssel der Komponente gilt nur, solange der Text gleich bleibt –
 * ein eigener Text der Instanz braucht einen eigenen Schlüssel (am Override).
 */
function keepKey(text: NonNullable<Node["text"]>, characters: string, key?: string): NonNullable<Node["text"]> {
  const { key: own, ...rest } = text;
  const k = key ?? (characters === text.characters ? own : undefined);
  return { ...rest, characters, ...(k ? { key: k } : {}) };
}

/** Pfad mit den Schlüsseln der ursprünglichen Komponente, wo Instanzen getauscht sind (undefined = keine Abweichung) */
function aliasPath(path: string[], stack: InstanceFrame[]): string[] | undefined {
  let out: string[] | undefined;
  for (let k = 0; k < stack.length; k++) {
    const alias = stack[k]!.alias;
    if (!alias?.size) continue;
    // Segmente der Komponente dieses Rahmens: bis einschließlich der nächsten Instanz (deren eigener Schlüssel)
    const end = k + 1 < stack.length ? stack[k + 1]!.base.length : path.length;
    for (let j = stack[k]!.base.length; j < end; j++) {
      const old = alias.get(path[j]!);
      if (old !== undefined) (out ??= [...path])[j] = old;
    }
  }
  return out;
}

/** Overrides, die über einen Tausch hinweg an der entsprechenden Ebene erhalten bleiben (Aussehen und Inhalt, nicht Größe oder Aufbau) */
function keptAcrossSwap(ov: InstanceOverride["props"]): InstanceOverride["props"] | undefined {
  const { visible, locked, opacity, blendMode, fills, effects, stroke, bindings, visibleVariable, text, textStyle, textProps } = ov;
  const out = Object.fromEntries(Object.entries({ visible, locked, opacity, blendMode, fills, effects, stroke, bindings, visibleVariable, text, textStyle, textProps }).filter(([, v]) => v !== undefined));
  return Object.keys(out).length ? (out as InstanceOverride["props"]) : undefined;
}

export function resolveNode(node: Node, path: string[], stack: InstanceFrame[], doc?: MoqliDocument): Node {
  if (stack.length === 0) return node;
  let n = node;
  const alt = aliasPath(path, stack);
  const set = new Set<string>();
  // an Eigenschaften gebundene Felder: Werte der Instanz, deren Komponente die Ebene enthält (innerster Rahmen)
  const refs = node.propRefs, values = stack[stack.length - 1]!.props;
  if (refs && values?.size) {
    n = { ...n };
    const vis = refs.visible !== undefined ? values.get(refs.visible) : undefined;
    if (typeof vis === "boolean") n.visible = vis;
    const chars = refs.characters !== undefined ? values.get(refs.characters) : undefined;
    if (typeof chars === "string" && n.text) n.text = keepKey(n.text, chars);
    const swap = refs.swap !== undefined ? values.get(refs.swap) : undefined;
    // Ziel fehlt (z. B. nicht übernommene Bibliothekskomponente): Komponente bleibt, statt einer leeren Instanz
    if (typeof swap === "string" && swap && n.component && (!doc || doc.nodes[swap])) n.component = { ...n.component, componentId: swap };
  }
  // innen → außen anwenden, damit äußere Werte zuletzt schreiben
  for (let i = stack.length - 1; i >= 0; i--) {
    const f = stack[i]!;
    const rel = path.slice(f.base.length).join("/");
    let ov = f.overrides.get(rel);
    let dv = f.derived.get(rel);
    // getauscht: Override an der entsprechenden Ebene der ursprünglichen Komponente
    if (!ov && alt) {
      const altRel = alt.slice(f.base.length).join("/");
      const a = f.overrides.get(altRel);
      if (a) ov = keptAcrossSwap(a);
      // übernommener Text: auch sein Glyphensatz, sonst zeichnet die neue Ebene ihren eigenen Standardtext
      const glyphs = ov?.text ? f.derived.get(altRel)?.derived?.text : undefined;
      if (glyphs && !dv?.derived?.text) dv = { ...dv, derived: { ...dv?.derived, text: glyphs } };
    }
    if (!ov && !dv) continue;
    n = { ...n };
    if (ov) {
      if (ov.visible !== undefined) n.visible = ov.visible;
      if (ov.locked !== undefined) n.locked = ov.locked;
      if (ov.opacity !== undefined) { n.opacity = ov.opacity; set.add("opacity"); }
      if (ov.fills) { n.fills = ov.fills; set.add("fills"); }
      if (ov.blendMode) { n.blendMode = ov.blendMode; set.add("blendMode"); }
      if (ov.effects) { n.effects = ov.effects; set.add("effects"); }
      if (ov.stroke) { n.stroke = { ...(n.stroke ?? ov.stroke), paints: ov.stroke.paints }; set.add("stroke"); }
      if (ov.size) { n.size = ov.size; set.add("size"); }
      if (ov.name !== undefined) n.name = ov.name;
      if (ov.text && n.text) n.text = keepKey(n.text, ov.text.characters, ov.text.key);
      if (ov.textStyle && n.text) {
        const keys = Object.keys(ov.textStyle);
        const runs = n.text.runs?.map((r) => {
          if (!r.style) return r;
          const style = Object.fromEntries(Object.entries(r.style).filter(([k]) => !keys.includes(k)));
          return Object.keys(style).length ? { ...r, style } : { start: r.start, end: r.end, ...(r.fills ? { fills: r.fills } : {}) };
        });
        n.text = { ...n.text, style: { ...n.text.style, ...ov.textStyle }, ...(runs ? { runs } : {}) };
      }
      if (ov.textProps && n.text) n.text = { ...n.text, ...ov.textProps };
      // Tausch nur auf vorhandene Komponenten (ältere Figma-Importe enthalten Figmas Platzhalter „keine“)
      if (ov.swapComponentId && n.component && (!doc || doc.nodes[ov.swapComponentId])) n.component = { ...n.component, componentId: ov.swapComponentId };
      if (ov.componentProps && n.component) n.component = { ...n.component, props: { ...n.component.props, ...ov.componentProps } };
      if (ov.layoutChild) n.layoutChild = { grow: 0, alignSelf: "auto", absolute: false, ...n.layoutChild, ...ov.layoutChild };
      if (ov.sizing || ov.autoLayout) set.add("autoLayout");
      if (ov.sizing && n.autoLayout) n.autoLayout = { ...n.autoLayout, ...(ov.sizing.primary ? { primarySizing: ov.sizing.primary } : {}), ...(ov.sizing.counter ? { counterSizing: ov.sizing.counter } : {}) };
      if (ov.autoLayout && n.autoLayout) n.autoLayout = { ...n.autoLayout, ...ov.autoLayout, padding: { ...n.autoLayout.padding, ...ov.autoLayout.padding } };
      if (ov.strokeProps && n.stroke) n.stroke = { ...n.stroke, ...ov.strokeProps };
      if (ov.cornerRadius !== undefined) n.cornerRadius = ov.cornerRadius;
      if (ov.clipsContent !== undefined) { n.clipsContent = ov.clipsContent; set.add("clipsContent"); }
      if (ov.bindings) {
        const base = { ...n.bindings };
        // gemeinsamer Radius ersetzt die Ecken und umgekehrt
        if (ov.bindings.radius) for (const k of ["radiusTopLeft", "radiusTopRight", "radiusBottomRight", "radiusBottomLeft"] as const) delete base[k];
        if (ov.bindings.radiusTopLeft || ov.bindings.radiusTopRight || ov.bindings.radiusBottomRight || ov.bindings.radiusBottomLeft) delete base.radius;
        n.bindings = { ...base, ...ov.bindings };
      }
      if (ov.visibleVariable) n.visibleVariable = ov.visibleVariable;
      if (ov.cornerSmoothing !== undefined) n.cornerSmoothing = ov.cornerSmoothing;
      // Prototyp-Override: ersetzt die geerbten Interaktionen (äußere Instanzen schreiben zuletzt)
      if (ov.prototype) {
        const proto = { ...n.prototype, interactions: ov.prototype.interactions };
        if (!proto.interactions.length) delete (proto as { interactions?: unknown }).interactions;
        n.prototype = Object.keys(proto).length ? proto : undefined;
        if (!n.prototype) delete n.prototype;
      }
      // Vorberechnete Figma-Geometrie passt nicht mehr zu geänderter Form bzw. Kontur
      if ((ov.cornerRadius !== undefined || ov.cornerSmoothing !== undefined || ov.size || ov.strokeProps) && n.derived && (n.derived.fillGeometry || n.derived.strokeGeometry)) {
        const { fillGeometry, strokeGeometry, ...rest } = n.derived;
        n.derived = { ...rest, ...(ov.strokeProps && !ov.size && ov.cornerRadius === undefined && ov.cornerSmoothing === undefined && fillGeometry ? { fillGeometry } : {}) };
      }
    }
    if (dv) {
      if (dv.transform) n.transform = dv.transform;
      // Vom Layout neu bemessen: vorberechnete Form der Komponente passt nicht mehr (der Renderer erzeugt sie aus
      // der Größe); bringt der Eintrag eigene Geometrie mit (Figma), gilt diese unten
      if (dv.size && n.derived && (n.derived.fillGeometry || n.derived.strokeGeometry) && RESHAPED.has(n.type)
        && (Math.abs(dv.size.x - n.size.x) > 0.01 || Math.abs(dv.size.y - n.size.y) > 0.01)) {
        const { fillGeometry: _f, strokeGeometry: _s, ...rest } = n.derived;
        n.derived = rest;
      }
      if (dv.size) { n.size = dv.size; set.add("size"); }
      if (dv.effects) n.effects = dv.effects;
      if (dv.derived) n.derived = { ...(n.derived ?? {}), ...dv.derived };
    }
  }
  const from = node.component?.componentId, to = n.component?.componentId;
  if (doc && from && to && from !== to) {
    const oldComp = doc.nodes[from], next = doc.nodes[to];
    if (next) {
      const out = (n === node ? { ...n } : n) as unknown as Record<string, unknown>;
      for (const k of SWAP_ROOT_FIELDS) {
        if (set.has(k)) continue;
        // eigene Änderung der Instanz (weicht von der alten Komponente ab) bleibt
        if (oldComp && JSON.stringify(node[k]) !== JSON.stringify(oldComp[k])) continue;
        out[k] = next[k];
      }
      // Größe wie in Figma: die der neuen Komponente, solange die Instanz die alte Größe hatte und keine gesetzt ist
      const same = (p: Node["size"], q: Node["size"]) => Math.abs(p.x - q.x) < 0.5 && Math.abs(p.y - q.y) < 0.5;
      if (!set.has("size") && oldComp && same(node.size, oldComp.size)) out.size = { ...next.size };
      n = out as unknown as Node;
    }
  }
  return n;
}

/**
 * Kinder eines (bereits aufgelösten) Knotens. Für Instanzen die Kinder der Komponente mit neuem
 * Instanz-Rahmen. `raw` ist der unaufgelöste Knoten – seine eigenen Overrides gelten für die Instanz.
 */
export function expandChildren(
  doc: MoqliDocument, children: Map<NodeId, Node[]>, node: Node, raw: Node, state: TraversalState,
): { list: Node[]; state: TraversalState; missingComponent?: true } {
  const path = pathFor(raw, state);
  if (node.type === "instance" && node.component) {
    const comp = doc.nodes[node.component.componentId];
    if (!comp) {
      // Teil-Dokument (seitenweises Laden): melden, damit der Browser nachlädt statt still falsch zu zeichnen
      reportMissingNode(doc, node.component.componentId);
      return { list: [], state: { path, stack: state.stack }, missingComponent: true };
    }
    const frame: InstanceFrame = { base: path, overrides: toMap(raw.component?.overrides), derived: toMap(raw.derived?.instance), props: componentPropValues(doc, comp.id, node.component.props) };
    const original = raw.component?.componentId;
    if (original && original !== comp.id && doc.nodes[original]) {
      const alias = swapAlias(doc, children, comp.id, original);
      if (alias.size) frame.alias = alias;
    }
    // Slot-Inhalte: echte Kinder der Instanz; sie liegen im Zustand außerhalb der Instanz (auch wenn diese selbst in einer Komponente steckt)
    const own = children.get(raw.id)?.filter((c) => c.slotOf);
    if (own?.length) {
      frame.slots = new Map();
      for (const c of own) { const l = frame.slots.get(c.slotOf!); if (l) l.push(c); else frame.slots.set(c.slotOf!, [c]); }
      frame.outer = state;
    }
    return { list: children.get(comp.id) ?? [], state: { path, stack: [...state.stack, frame] } };
  }
  // Slot-Rahmen der Komponente: Inhalt der Instanz statt des Standardinhalts
  const top = state.stack[state.stack.length - 1];
  const slotId = node.propRefs?.slot;
  // Slot-Inhalt als eigener Rahmen (Figma, auch von äußeren Instanzen gesetzt): Wert der Eigenschaft = Rahmen-ID
  const holder = slotId !== undefined ? top?.props?.get(slotId) : undefined;
  if (typeof holder === "string" && holder && doc.nodes[holder]) return { list: children.get(holder) ?? [], state: ROOT_STATE };
  // Slot einer verschachtelten Instanz, von einer äußeren Instanz gefüllt („pfad|slot“, äußere haben Vorrang)
  if (slotId !== undefined && top) {
    for (const f of state.stack) {
      if (f === top || !f.slots || !f.outer) continue;
      const l = f.slots.get(`${top.base.slice(f.base.length).join("/")}|${slotId}`);
      if (l?.length) return { list: l, state: f.outer };
    }
  }
  const slot = slotId !== undefined ? top?.slots?.get(slotId) : undefined;
  if (slot?.length && top?.outer) return { list: slot, state: top.outer };
  return { list: children.get(node.id) ?? [], state: { path, stack: state.stack } };
}

const aliasCache = new WeakMap<Map<NodeId, Node[]>, Map<string, Map<string, string>>>();

/**
 * Zuordnung der Ebenen einer getauschten Komponente zur ursprünglichen: gleicher Name und Typ in derselben Ebene
 * (in Reihenfolge); haben beide Seiten genau eine Ebene desselben Typs, gehören sie auch bei anderem Namen zusammen
 * (Symbol „Shape“ ↔ „Vector“). In verschachtelte Instanzen wird nicht abgestiegen – deren Ebenen gehören zu ihrer Komponente.
 */
export function swapAlias(doc: MoqliDocument, children: Map<NodeId, Node[]>, next: NodeId, original: NodeId): Map<string, string> {
  let cache = aliasCache.get(children);
  if (!cache) aliasCache.set(children, (cache = new Map()));
  const id = `${next}|${original}`;
  const hit = cache.get(id);
  if (hit) return hit;
  const alias = new Map<string, string>();
  const match = (a: NodeId, b: NodeId, depth: number) => {
    const na = children.get(a) ?? [], nb = children.get(b) ?? [];
    const used = new Set<Node>();
    for (const c of na) {
      let o = nb.find((x) => !used.has(x) && x.type === c.type && x.name === c.name);
      if (!o && na.length === 1 && nb.length === 1 && nb[0]!.type === c.type) o = nb[0];
      if (!o) continue;
      used.add(o);
      const kc = overrideKey(c), ko = overrideKey(o);
      if (kc !== ko) alias.set(kc, ko);
      if (c.type !== "instance" && o.type !== "instance" && depth < 32) match(c.id, o.id, depth + 1);
    }
  };
  match(next, original, 0);
  cache.set(id, alias);
  return alias;
}

/** Aufgelöster Teilbaum – für Inspect, Code-Erzeugung und MCP. */
export interface ResolvedNode {
  node: Node;
  /** Stabile Adresse: Knoten-ID, innerhalb von Instanzen "instanzId;key/key/…". */
  address: string;
  children: ResolvedNode[];
}

export function resolveTree(
  doc: MoqliDocument, nodeId: NodeId,
  opts: {
    maxDepth?: number; children?: Map<NodeId, Node[]>; includeHidden?: boolean; /** ausgeblendete Ebenen mit Sichtbarkeits-Variable behalten (Code je Breakpoint) */ includeBoundHidden?: boolean;
    /** Ausgangsknoten statt `doc.nodes[nodeId]` (abgewandelte Fassung, ohne die ganze Knotentabelle zu kopieren) */
    root?: Node;
  } = {},
): ResolvedNode | undefined {
  const root = opts.root ?? doc.nodes[nodeId];
  if (!root) return undefined;
  const children = opts.children ?? buildChildIndex(doc);
  const maxDepth = opts.maxDepth ?? 64;

  const walk = (raw: Node, state: TraversalState, depth: number, anchor: string): ResolvedNode | undefined => {
    const path = pathFor(raw, state);
    const node = resolveNode(raw, path, state.stack, doc);
    // gebundene Sichtbarkeit: Variable (Code je Breakpoint) oder – außerhalb von Instanzen – Boolean-Eigenschaft der Komponente
    if (!node.visible && !opts.includeHidden && !(opts.includeBoundHidden && (node.visibleVariable || (!state.stack.length && node.propRefs?.visible)))) return undefined;
    const address = state.stack.length ? `${anchor};${path.join("/")}` : node.id;
    const result: ResolvedNode = { node, address, children: [] };
    if (depth < maxDepth) {
      const kids = expandChildren(doc, children, node, raw, state);
      const nextAnchor = state.stack.length ? anchor : node.id;
      for (const k of kids.list) {
        const r = walk(k, kids.state, depth + 1, nextAnchor);
        if (r) result.children.push(r);
      }
    }
    return result;
  };
  return walk(root, ROOT_STATE, 0, root.id);
}

/** Findet einen Knoten über seine Adresse (siehe ResolvedNode.address). */
export function findByAddress(doc: MoqliDocument, address: string, children?: Map<NodeId, Node[]>, depth = 0): ResolvedNode | undefined {
  const [anchor, sub] = address.split(";");
  if (!anchor) return undefined;
  // depth: so viele Ebenen unterhalb des gefundenen Knotens mit auflösen (get_node); Adressen in Instanzen brauchen den Weg dorthin
  const tree = resolveTree(doc, anchor, { includeHidden: true, ...(children ? { children } : {}), maxDepth: sub ? 64 : depth });
  if (!sub || !tree) return tree;
  const stack: ResolvedNode[] = [tree];
  while (stack.length) {
    const r = stack.pop()!;
    if (r.address === address) return r;
    stack.push(...r.children);
  }
  return undefined;
}

/** Seite, auf der ein Knoten liegt. */
export function pageOf(doc: MoqliDocument, nodeId: NodeId): NodeId | undefined {
  let cur = doc.nodes[nodeId];
  for (let i = 0; cur && i < 1000; i++) {
    if (cur.type === "page") return cur.id;
    cur = cur.parentId ? doc.nodes[cur.parentId] : undefined;
  }
  return undefined;
}

/** Weltmatrix (Seitenkoordinaten) eines echten Knotens. */
export function worldTransform(doc: MoqliDocument, nodeId: NodeId): [number, number, number, number, number, number] {
  let m: [number, number, number, number, number, number] = [1, 0, 0, 1, 0, 0];
  let cur = doc.nodes[nodeId];
  while (cur && cur.type !== "page" && cur.type !== "document") {
    const t = cur.transform;
    m = [
      t[0] * m[0] + t[2] * m[1], t[1] * m[0] + t[3] * m[1],
      t[0] * m[2] + t[2] * m[3], t[1] * m[2] + t[3] * m[3],
      t[0] * m[4] + t[2] * m[5] + t[4], t[1] * m[4] + t[3] * m[5] + t[5],
    ];
    cur = cur.parentId ? doc.nodes[cur.parentId] : undefined;
  }
  return m;
}
