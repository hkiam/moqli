/**
 * Ebenen-Befehle für Kontextmenü und Tastatur: gruppieren bzw. in einen Frame packen, Gruppierung aufheben,
 * Reihenfolge ändern, aus- und einblenden, sperren. Reine Funktionen über Dokument und Weltmatrizen.
 */
import { between, betweenN, childrenOf, multiply, type Effect, type Matrix, type MoqliDocument, type Node, type NodeId } from "@moqli/model";
import { invert, newId } from "./editing.ts";

export interface LayerEdit { created: Node[]; updated: Record<NodeId, Partial<Node>>; deleted: NodeId[]; select: NodeId[] }

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

/** Ebenen eines gemeinsamen Elternknotens (sonst die des ersten), in Zeichenreihenfolge */
function siblings(doc: MoqliDocument, ids: NodeId[], children?: Map<NodeId, Node[]>): { parent: Node; list: Node[] } | undefined {
  const first = doc.nodes[ids[0]!];
  const parent = first?.parentId ? doc.nodes[first.parentId] : undefined;
  if (!first || !parent) return undefined;
  const set = new Set(ids);
  const list = childrenOf(doc, parent.id, children).filter((n) => set.has(n.id));
  return list.length ? { parent, list } : undefined;
}

/**
 * Auswahl in einen neuen Container packen: „group“ = unsichtbarer Rahmen ohne Füllung und Beschnitt (Gruppe),
 * „frame“ = Frame mit weißer Fläche. Liegt an der Stelle der obersten gewählten Ebene, so groß wie alle zusammen.
 * `bounds` in Seitenkoordinaten; `world` = Weltmatrix (Seite = Einheitsmatrix).
 */
export function wrapSelection(doc: MoqliDocument, ids: NodeId[], children: Map<NodeId, Node[]> | undefined, kind: "group" | "frame" | "section",
  world: (id: NodeId) => Matrix | undefined, bounds: (id: NodeId) => { x: number; y: number; w: number; h: number } | undefined): LayerEdit | string {
  const s = siblings(doc, ids, children);
  if (!s) return "Nichts zum Gruppieren ausgewählt.";
  if (s.list.length !== ids.length) return "Nur Ebenen mit demselben Elternrahmen lassen sich zusammenfassen.";
  if (s.parent.type === "instance" || s.list.some((n) => n.locked)) return "Gesperrte Ebenen und Inhalte von Instanzen lassen sich nicht zusammenfassen.";
  const boxes = s.list.map((n) => bounds(n.id)).filter((b): b is NonNullable<typeof b> => !!b);
  if (!boxes.length) return "Die Ebenen sind nicht sichtbar.";
  const x0 = Math.min(...boxes.map((b) => b.x)), y0 = Math.min(...boxes.map((b) => b.y));
  const x1 = Math.max(...boxes.map((b) => b.x + b.w)), y1 = Math.max(...boxes.map((b) => b.y + b.h));
  const pw = s.parent.type === "page" ? IDENTITY : world(s.parent.id) ?? IDENTITY;
  const local = multiply(invert(pw), [1, 0, 0, 1, x0, y0]);
  const t: Matrix = [1, 0, 0, 1, Math.round(local[4] * 100) / 100, Math.round(local[5] * 100) / 100];
  if (kind === "section") { t[4] -= 40; t[5] -= 40; }
  const fw = multiply(pw, t);
  const inv = invert(fw);
  const top = s.list[s.list.length - 1]!;
  const base = kind === "group" ? "Gruppe" : kind === "section" ? "Section" : "Frame";
  const n = childrenOf(doc, s.parent.id, children).filter((c) => c.name.startsWith(base)).length + 1;
  // Section: mit Rand um die Inhalte (wie Figma), hellgraue Fläche
  const m = kind === "section" ? 40 : 0;
  const frame: Node = {
    id: newId(), type: kind === "section" ? "section" : "frame", name: `${base} ${n}`, parentId: s.parent.id, position: top.position,
    visible: true, locked: false, opacity: 1, blendMode: "normal", transform: t, size: { x: Math.max(1, x1 - x0 + 2 * m), y: Math.max(1, y1 - y0 + 2 * m) },
    fills: kind === "frame" ? [{ type: "solid", color: { r: 1, g: 1, b: 1, a: 1 }, opacity: 1, visible: true, blendMode: "normal" }]
      : kind === "section" ? [{ type: "solid", color: { r: 0.96, g: 0.96, b: 0.96, a: 1 }, opacity: 1, visible: true, blendMode: "normal" }] : [],
    effects: [], clipsContent: kind === "frame", isMask: false,
  };
  const updated: LayerEdit["updated"] = {};
  const keys = betweenN(null, null, s.list.length);
  s.list.forEach((c, i) => {
    const cw = world(c.id) ?? multiply(pw, c.transform);
    // im Auto Layout liegen die Kinder danach frei im neuen Container
    updated[c.id] = { parentId: frame.id, position: keys[i]!, transform: multiply(inv, cw), ...(c.layoutChild?.absolute ? {} : c.layoutChild ? { layoutChild: { ...c.layoutChild, grow: 0, alignSelf: "auto" } } : {}) };
  });
  // Container nimmt die Stelle der obersten Ebene ein; deren eigener Schlüssel wird frei – also knapp darunter einordnen
  const all = childrenOf(doc, s.parent.id, children);
  const at = all.findIndex((c) => c.id === top.id);
  const below = all.slice(0, at).filter((c) => !updated[c.id]).pop();
  frame.position = between(below?.position ?? null, top.position);
  return { created: [frame], updated, deleted: [], select: [frame.id] };
}

/** Gruppen und Frames auflösen: Kinder kommen an ihre Stelle im Elternknoten (Lage bleibt) */
export function ungroup(doc: MoqliDocument, ids: NodeId[], children: Map<NodeId, Node[]> | undefined, world: (id: NodeId) => Matrix | undefined): LayerEdit | string {
  const targets = ids.map((id) => doc.nodes[id]).filter((n): n is Node => !!n && (n.type === "group" || n.type === "frame" || n.type === "section") && !n.locked);
  if (!targets.length) return "Gruppierung aufheben geht für Gruppen und Frames.";
  const updated: LayerEdit["updated"] = {}, deleted: NodeId[] = [], select: NodeId[] = [];
  for (const g of targets) {
    const parent = g.parentId ? doc.nodes[g.parentId] : undefined;
    if (!parent || parent.type === "instance") continue;
    const kids = childrenOf(doc, g.id, children);
    const pw = parent.type === "page" ? IDENTITY : world(parent.id) ?? IDENTITY;
    const gw = world(g.id) ?? multiply(pw, g.transform);
    const inv = invert(pw);
    const sib = childrenOf(doc, parent.id, children);
    const i = sib.findIndex((c) => c.id === g.id);
    const keys = betweenN(sib[i - 1]?.position ?? null, sib[i + 1]?.position ?? null, kids.length);
    kids.forEach((k, j) => {
      updated[k.id] = { parentId: parent.id, position: keys[j]!, transform: multiply(inv, multiply(gw, k.transform)) };
      select.push(k.id);
    });
    deleted.push(g.id);
  }
  if (!deleted.length) return "Inhalte von Instanzen lassen sich nicht auflösen.";
  return { created: [], updated, deleted, select };
}

export type OrderMove = "front" | "forward" | "backward" | "back";

/** Reihenfolge ändern (je Elternknoten); vorn = zuletzt gezeichnet */
export function reorder(doc: MoqliDocument, ids: NodeId[], children: Map<NodeId, Node[]> | undefined, move: OrderMove): Record<NodeId, Partial<Node>> {
  const byParent = new Map<NodeId, NodeId[]>();
  for (const id of ids) { const n = doc.nodes[id]; if (n?.parentId && !n.locked) byParent.set(n.parentId, [...(byParent.get(n.parentId) ?? []), id]); }
  const out: Record<NodeId, Partial<Node>> = {};
  for (const [pid, list] of byParent) {
    if (doc.nodes[pid]?.type === "instance") continue;
    const sib = childrenOf(doc, pid, children);
    const chosen = new Set(list);
    const moving = sib.filter((n) => chosen.has(n.id));
    const rest = sib.filter((n) => !chosen.has(n.id));
    let order: Node[];
    if (move === "front") order = [...rest, ...moving];
    else if (move === "back") order = [...moving, ...rest];
    else {
      order = [...sib];
      const step = move === "forward" ? 1 : -1;
      const idx = (move === "forward" ? [...moving].reverse() : moving).map((n) => order.indexOf(n));
      for (const i of idx) {
        const j = i + step;
        if (j < 0 || j >= order.length || chosen.has(order[j]!.id)) continue;
        [order[i], order[j]] = [order[j]!, order[i]!];
      }
    }
    if (order.every((n, i) => n === sib[i])) continue;
    // nur die bewegten Ebenen bekommen neue Schlüssel zwischen ihren neuen Nachbarn
    order.forEach((n, i) => {
      if (!chosen.has(n.id)) return;
      const prev = order.slice(0, i).reverse().find((x) => !chosen.has(x.id) || out[x.id]);
      const next = order.slice(i + 1).find((x) => !chosen.has(x.id));
      const lo = prev ? out[prev.id]?.position ?? prev.position : null;
      const hi = next ? next.position : null;
      out[n.id] = { position: between(lo, hi) };
    });
  }
  return out;
}

/** Sichtbarkeit umschalten: sind alle sichtbar, werden alle ausgeblendet, sonst alle eingeblendet */
export function toggleVisible(doc: MoqliDocument, ids: NodeId[]): Record<NodeId, Partial<Node>> {
  const list = ids.map((id) => doc.nodes[id]).filter((n): n is Node => !!n);
  const show = list.some((n) => !n.visible);
  return Object.fromEntries(list.map((n) => [n.id, { visible: show }]));
}

/** Sperren umschalten (wie Sichtbarkeit) */
export function toggleLocked(doc: MoqliDocument, ids: NodeId[]): Record<NodeId, Partial<Node>> {
  const list = ids.map((id) => doc.nodes[id]).filter((n): n is Node => !!n);
  const lock = list.some((n) => !n.locked);
  return Object.fromEntries(list.map((n) => [n.id, { locked: lock }]));
}

export type TreeDrop = "above" | "below" | "inside";

/**
 * Ebenen in der Ebenenliste verschieben: über bzw. unter eine Ebene (die Liste zeigt die oberste zuerst) oder in einen
 * Container hinein (zuoberst). Die Lage auf der Fläche bleibt gleich; Reihenfolge der Bewegten bleibt erhalten. Ebenen
 * lassen sich nicht in sich selbst, in Instanzen oder in Varianten-Sets (außer Komponenten) legen.
 */
export function moveInTree(doc: MoqliDocument, ids: NodeId[], targetId: NodeId, where: TreeDrop, children: Map<NodeId, Node[]> | undefined, world: (id: NodeId) => Matrix | undefined): Record<NodeId, Partial<Node>> {
  const target = doc.nodes[targetId];
  if (!target) return {};
  const parentId = where === "inside" ? target.id : target.parentId;
  const parent = parentId ? doc.nodes[parentId] : undefined;
  if (!parent || parent.type === "instance" || (where === "inside" && !["frame", "component", "section", "group", "page"].includes(parent.type))) return {};
  const within = (id: NodeId, anc: NodeId) => { for (let n = doc.nodes[id], k = 0; n && k < 500; n = n.parentId ? doc.nodes[n.parentId] : undefined, k++) if (n.id === anc) return true; return false; };
  const moving = ids.map((id) => doc.nodes[id]).filter((n): n is Node => !!n && n.id !== targetId && !!n.parentId && !within(parent.id, n.id) && !n.locked
    && (parent.type !== "component-set" || n.type === "component"));
  if (!moving.length) return {};
  // Zeichenreihenfolge der Bewegten: Seite → Tiefe, sonst nach Position (stabil genug für Geschwister)
  moving.sort((a, b) => (a.parentId === b.parentId ? (a.position < b.position ? -1 : 1) : 0));
  const chosen = new Set(moving.map((n) => n.id));
  const sibs = childrenOf(doc, parent.id, children).filter((n) => !chosen.has(n.id));
  let lo: string | null, hi: string | null;
  if (where === "inside") { lo = sibs[sibs.length - 1]?.position ?? null; hi = null; }
  else {
    const i = sibs.findIndex((n) => n.id === target.id);
    // „über“ in der Liste = weiter vorn gezeichnet = nach dem Ziel
    if (where === "above") { lo = target.position; hi = sibs[i + 1]?.position ?? null; }
    else { lo = sibs[i - 1]?.position ?? null; hi = target.position; }
  }
  const keys = betweenN(lo, hi, moving.length);
  const P = parent.type === "page" ? IDENTITY : world(parent.id) ?? IDENTITY;
  const out: Record<NodeId, Partial<Node>> = {};
  moving.forEach((n, k) => {
    const patch: Partial<Node> = { position: keys[k]! };
    if (n.parentId !== parent.id) {
      const W = world(n.id);
      patch.parentId = parent.id;
      if (W) patch.transform = parent.type === "page" ? W : multiply(invert(P), W);
    }
    out[n.id] = patch;
  });
  return out;
}

/**
 * Spiegeln (⇧H waagerecht, ⇧V senkrecht) um die Mitte der gesamten Auswahl: Weltmatrix W' = S·W, zurück in die
 * Elternebene mit inv(P)·W'. Gesperrte Ebenen und Inhalte von Instanzen bleiben, wie sie sind.
 */
export function flipNodes(doc: MoqliDocument, ids: NodeId[], axis: "horizontal" | "vertical", world: (id: NodeId) => Matrix | undefined): Record<NodeId, Partial<Node>> {
  const list = ids.map((id) => doc.nodes[id]).filter((n): n is Node => !!n && !n.locked && !!n.parentId && n.type !== "page");
  const items = list.map((n) => ({ n, W: world(n.id) })).filter((x): x is { n: Node; W: Matrix } => !!x.W);
  if (!items.length) return {};
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const { n, W } of items) {
    for (const [u, v] of [[0, 0], [n.size.x, 0], [0, n.size.y], [n.size.x, n.size.y]] as const) {
      const x = W[0] * u + W[2] * v + W[4], y = W[1] * u + W[3] * v + W[5];
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
  }
  const S: Matrix = axis === "horizontal" ? [-1, 0, 0, 1, x0 + x1, 0] : [1, 0, 0, -1, 0, y0 + y1];
  const out: Record<NodeId, Partial<Node>> = {};
  for (const { n, W } of items) {
    const parent = doc.nodes[n.parentId!];
    const P = !parent || parent.type === "page" ? IDENTITY : world(parent.id) ?? IDENTITY;
    const t = multiply(invert(P), multiply(S, W));
    out[n.id] = { transform: t.map((v) => Math.round(v * 1e6) / 1e6) as unknown as Matrix };
  }
  return out;
}

/**
 * Größe an den Inhalt anpassen (Figma „Resize to fit“): Frames, Komponenten und Sections umschließen danach genau ihre
 * sichtbaren Kinder; die Kinder bleiben an ihrer Stelle auf der Seite. Auto Layout bekommt „Inhalt umschließen“.
 */
export function resizeToFit(doc: MoqliDocument, ids: NodeId[], children?: Map<NodeId, Node[]>): Record<NodeId, Partial<Node>> | string {
  const out: Record<NodeId, Partial<Node>> = {};
  for (const id of ids) {
    const f = doc.nodes[id];
    if (!f || f.locked || !(f.type === "frame" || f.type === "component" || f.type === "section")) continue;
    if (f.autoLayout) { out[id] = { autoLayout: { ...f.autoLayout, primarySizing: "hug", counterSizing: "hug" } }; continue; }
    const kids = childrenOf(doc, id, children).filter((c) => c.visible);
    if (!kids.length) continue;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const c of kids) for (const [u, v] of [[0, 0], [c.size.x, 0], [0, c.size.y], [c.size.x, c.size.y]] as const) {
      const T = c.transform, x = T[0] * u + T[2] * v + T[4], y = T[1] * u + T[3] * v + T[5];
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    const r = (v: number) => Math.round(v * 100) / 100;
    out[id] = { transform: multiply(f.transform, [1, 0, 0, 1, x0, y0]).map(r) as unknown as Matrix, size: { x: r(x1 - x0), y: r(y1 - y0) } };
    for (const c of childrenOf(doc, id, children)) out[c.id] = { transform: [c.transform[0], c.transform[1], c.transform[2], c.transform[3], r(c.transform[4] - x0), r(c.transform[5] - y0)] };
  }
  return Object.keys(out).length ? out : "Größe anpassen geht für Frames, Komponenten und Sections mit Inhalt.";
}

/**
 * Proportional skalieren (Figma Skalier-Werkzeug K): Größe, Lage der Kinder, Konturen, Radien, Effekte, Auto-Layout-Abstände
 * und Schriftgrößen wachsen mit. Texte liefert die Funktion getrennt (sie brauchen einen Neusatz).
 * Die gewählten Ebenen bleiben oben links verankert.
 */
export function scaleNodes(doc: MoqliDocument, ids: NodeId[], f: number, children?: Map<NodeId, Node[]>): { updated: Record<NodeId, Partial<Node>>; texts: { id: NodeId; style: Partial<NonNullable<Node["text"]>["style"]>; size: { x: number; y: number } }[] } {
  const updated: Record<NodeId, Partial<Node>> = {};
  const texts: { id: NodeId; style: Partial<NonNullable<Node["text"]>["style"]>; size: { x: number; y: number } }[] = [];
  const r = (v: number) => Math.round(v * 100) / 100;
  const visit = (n: Node, root: boolean) => {
    // Vektoren und boolesche Formen haben feste Pfade: sie wachsen über die Matrix (Kontur inklusive)
    if (n.type === "vector" || n.type === "boolean") {
      const T = n.transform;
      updated[n.id] = { transform: [T[0] * f, T[1] * f, T[2] * f, T[3] * f, root ? T[4] : r(T[4] * f), root ? T[5] : r(T[5] * f)] };
      return;
    }
    const p: Partial<Node> = { size: { x: r(n.size.x * f), y: r(n.size.y * f) } };
    if (!root) p.transform = [n.transform[0], n.transform[1], n.transform[2], n.transform[3], r(n.transform[4] * f), r(n.transform[5] * f)];
    if (n.stroke) p.stroke = { ...n.stroke, weight: r(n.stroke.weight * f) };
    if (n.cornerRadius !== undefined) p.cornerRadius = Array.isArray(n.cornerRadius) ? n.cornerRadius.map((v) => r(v * f)) as [number, number, number, number] : r(n.cornerRadius * f);
    if (n.effects.length) p.effects = n.effects.map((e) => e.type === "drop-shadow" || e.type === "inner-shadow"
      ? { ...e, radius: r(e.radius * f), spread: r(e.spread * f), offset: { x: r(e.offset.x * f), y: r(e.offset.y * f) } }
      : e.type === "noise" ? { ...e, size: r(e.size * f) }
      : e.type === "glass" ? { ...e, frost: r(e.frost * f), depth: r(e.depth * f) }
      : scaleBlur(e as Extract<Effect, { type: "layer-blur" | "background-blur" }>, r, f));
    if (n.autoLayout) {
      const a = n.autoLayout, pd = a.padding;
      p.autoLayout = { ...a, spacing: r(a.spacing * f), padding: { top: r(pd.top * f), right: r(pd.right * f), bottom: r(pd.bottom * f), left: r(pd.left * f) }, ...(a.counterSpacing !== undefined ? { counterSpacing: r(a.counterSpacing * f) } : {}) };
    }
    if (n.type === "text" && n.text) {
      const st = n.text.style;
      texts.push({ id: n.id, size: p.size!, style: {
        fontSize: r(st.fontSize * f),
        ...(st.lineHeight.unit === "px" ? { lineHeight: { ...st.lineHeight, value: r(st.lineHeight.value * f) } } : {}),
        ...(st.letterSpacing.unit === "px" ? { letterSpacing: { ...st.letterSpacing, value: r(st.letterSpacing.value * f) } } : {}),
      } });
    }
    updated[n.id] = p;
    // Inhalte von Instanzen gehören der Komponente; Vektoren skalieren über ihre Größe
    if (n.type !== "instance") for (const c of childrenOf(doc, n.id, children)) visit(c, false);
  };
  for (const id of ids) { const n = doc.nodes[id]; if (n && !n.locked && n.type !== "page") visit(n, true); }
  return { updated, texts };
}

function scaleBlur(e: Extract<Effect, { type: "layer-blur" | "background-blur" }>, r: (v: number) => number, f: number): Effect {
  const p = e.progressive;
  return { ...e, radius: r(e.radius * f), ...(p ? { progressive: { ...p, startRadius: r(p.startRadius * f) } } : {}) };
}
