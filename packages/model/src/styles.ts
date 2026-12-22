/**
 * Stile (Figma „Styles“): Farb-, Text- und Effektstile in `doc.styles`, an Knoten über `styleRefs` verknüpft.
 * Die Werte stehen zusätzlich aufgelöst am Knoten (wie bei Variablen), damit Renderer, Export und ältere Clients
 * ohne Stilauflösung auskommen. Ändert sich ein Stil, werden die verknüpften Knoten nachgezogen; ändert man den
 * Wert am Knoten von Hand, wird die Verknüpfung gelöst.
 */
import type { MoqliDocument, Node, NodeId, Paint, Stroke, Style, StyleKind, TextStyle } from "./index.ts";

/** Welche Stilart zu welcher Verknüpfung passt */
export const styleTypeOf = (kind: StyleKind): Style["type"] => (kind === "text" ? "text" : kind === "effect" ? "effect" : kind === "grid" ? "grid" : "paint");

export const STYLE_KIND_LABEL: Record<StyleKind, string> = { fill: "Füllung", stroke: "Kontur", text: "Text", effect: "Effekte", grid: "Raster" };

const DEFAULT_STROKE: Stroke = { paints: [], weight: 1, align: "inside", join: "miter", cap: "none" };

/** Textstil ohne Ausrichtung und Link (die gehören zum Textfeld, nicht zum Stil) */
export function textStyleValues(t: TextStyle): Partial<TextStyle> {
  const { textAlign: _a, verticalAlign: _v, link: _l, ...rest } = t;
  return rest;
}

/** Werte eines Stils für einen Knoten (ohne Text-Neusatz: Textstile liefern nur `text.style`) */
export function styleValuePatch(node: Node, kind: StyleKind, style: Style): Partial<Node> {
  switch (kind) {
    case "fill": return style.paints ? { fills: style.paints } : {};
    case "stroke": return style.paints ? { stroke: { ...(node.stroke ?? DEFAULT_STROKE), paints: style.paints } } : {};
    case "effect": return style.effects ? { effects: style.effects } : {};
    case "grid": return style.grids ? { layoutGrids: style.grids.length ? style.grids : undefined } : {};
    case "text": {
      if (!style.text || !node.text) return {};
      const text = { ...node.text, style: { ...node.text.style, ...textStyleValues(style.text), textCase: style.text.textCase, textDecoration: style.text.textDecoration } };
      // Absatzabstand: nur wenn der Stil ihn festlegt (0 = ohne Feld)
      if (style.paragraphSpacing !== undefined) { if (style.paragraphSpacing) text.paragraphSpacing = style.paragraphSpacing; else delete text.paragraphSpacing; }
      return { text };
    }
  }
}

/** Absatzabstand, den ein Textstil an der Ebene setzt (`undefined` = keiner, auch 0 wird zu `undefined`) – oder gar nichts */
export function styleParagraphSpacing(style: Style): { paragraphSpacing: number | undefined } | undefined {
  return style.type === "text" && style.paragraphSpacing !== undefined ? { paragraphSpacing: style.paragraphSpacing || undefined } : undefined;
}

/** Haben zwei Stände eines Stils dieselben Werte? (Name, Beschreibung, Position zählen nicht – dann bleiben Ebenen unberührt) */
export function sameStyleValues(a: Style | undefined, b: Style | undefined): boolean {
  if (!a || !b) return a === b;
  const v = (s: Style) => JSON.stringify([s.type, s.paints, s.text, s.paragraphSpacing, s.effects, s.grids]);
  return v(a) === v(b);
}

const withRef = (node: Node, kind: StyleKind, styleId: string | undefined): Node["styleRefs"] => {
  const refs = { ...(node.styleRefs ?? {}) };
  if (styleId) refs[kind] = styleId; else delete refs[kind];
  return Object.keys(refs).length ? refs : undefined;
};

/**
 * Stil über ID, vollen Namen („Heading/H1“), Namen ohne Groß-/Kleinschreibung oder eindeutigen letzten Namensteil
 * („H1“) finden – oder ein Fehlertext, der sagt, warum nicht (unbekannt mit Vorschlägen, mehrdeutig mit IDs).
 */
export function styleOrError(doc: Pick<MoqliDocument, "styles">, key: string, type: Style["type"]): { style: Style } | { error: string } {
  const all = Object.values(doc.styles ?? {}).filter((s) => s.type === type);
  const label = type === "text" ? "Textstil" : type === "paint" ? "Farbstil" : "Stil";
  const byId = all.find((s) => s.id === key);
  if (byId) return { style: byId };
  const k = key.trim().toLowerCase();
  for (const hits of [all.filter((s) => s.name === key), all.filter((s) => s.name.toLowerCase() === k), all.filter((s) => s.name.split("/").pop()!.trim().toLowerCase() === k)]) {
    if (hits.length === 1) return { style: hits[0]! };
    if (hits.length > 1) {
      // Gleichwertige Doppel (z. B. derselbe Stil zweimal aus Figma übernommen) sind kein echter Konflikt:
      // nicht veraltete bevorzugen; bleiben nur Stile mit identischen Werten, gilt der erste
      const live = hits.filter((s) => !s.deprecated);
      const pool = live.length ? live : hits;
      if (pool.length === 1) return { style: pool[0]! };
      const sig = (s: Style) => JSON.stringify([s.paints, s.text, s.effects, s.grids]);
      if (pool.every((s) => sig(s) === sig(pool[0]!))) return { style: pool[0]! };
      return { error: `${label} ${key} ist mehrdeutig (${hits.slice(0, 5).map((s) => `${s.name} = ${s.id}`).join(", ")}) – bitte vollen Namen oder ID angeben` };
    }
  }
  // ähnlich: Teil des Namens oder gleiche Gruppe („Heading/H9“ → Heading/…)
  const group = k.includes("/") ? k.slice(0, k.lastIndexOf("/") + 1) : undefined;
  const near = all.filter((s) => s.name.toLowerCase().includes(k) || (group && s.name.toLowerCase().startsWith(group))).slice(0, 5).map((s) => s.name);
  return { error: `${label} ${key} nicht gefunden${near.length ? ` (ähnlich: ${near.join(", ")})` : all.length ? ` (vorhanden z. B.: ${all.slice(0, 5).map((s) => s.name).join(", ")})` : " – die Datei hat keine"}` };
}

/**
 * Stil an einem Knoten setzen bzw. lösen (`styleId` undefined): Verknüpfung und Werte.
 * Für Textstile kommt `text.style` mit; den Neusatz (Glyphen, Größe) übernimmt der Aufrufer.
 */
export function applyStyle(doc: MoqliDocument, nodeId: NodeId, kind: StyleKind, styleId: string | undefined): Partial<Node> | undefined {
  const node = doc.nodes[nodeId];
  if (!node) return undefined;
  if (!styleId) return { styleRefs: withRef(node, kind, undefined) };
  const style = doc.styles?.[styleId];
  if (!style || style.type !== styleTypeOf(kind)) return undefined;
  return { ...styleValuePatch(node, kind, style), styleRefs: withRef(node, kind, styleId) };
}

const noVar = (x: unknown) => JSON.stringify(x ?? null, (k, v) => (k === "variable" ? undefined : v));

/** Entsprechen die Werte am Knoten dem Stil? (Variablenbindungen und Textausrichtung zählen nicht) */
export function styleMatches(node: Node, kind: StyleKind, style: Style): boolean {
  if (style.type !== styleTypeOf(kind)) return false;
  switch (kind) {
    case "fill": return noVar(node.fills) === noVar(style.paints);
    case "stroke": return !!node.stroke && noVar(node.stroke.paints) === noVar(style.paints);
    case "effect": return noVar(node.effects) === noVar(style.effects);
    case "grid": return noVar(node.layoutGrids ?? []) === noVar(style.grids ?? []);
    case "text": {
      if (!node.text || !style.text) return false;
      const a = textStyleValues(node.text.style), b = { ...a, ...textStyleValues(style.text) };
      if (style.paragraphSpacing !== undefined && (node.text.paragraphSpacing ?? 0) !== style.paragraphSpacing) return false;
      return noVar(a) === noVar(b);
    }
  }
}

/** Stil aus den Werten eines Knotens */
export function styleFromNode(node: Node, kind: StyleKind, id: string, name: string): Style | undefined {
  const base = { id, name, type: styleTypeOf(kind) };
  switch (kind) {
    case "fill": return { ...base, paints: node.fills };
    case "stroke": return node.stroke ? { ...base, paints: node.stroke.paints } : undefined;
    case "effect": return { ...base, effects: node.effects };
    case "grid": return node.layoutGrids?.length ? { ...base, grids: node.layoutGrids } : undefined;
    case "text": return node.text ? { ...base, text: { ...textStyleValues(node.text.style) } as TextStyle, paragraphSpacing: node.text.paragraphSpacing ?? 0 } : undefined;
  }
}

/** Knoten, die einen Stil verwenden (mit Art der Verknüpfung) */
export function styleUses(doc: MoqliDocument, styleId: string): { id: NodeId; kind: StyleKind }[] {
  const out: { id: NodeId; kind: StyleKind }[] = [];
  for (const n of Object.values(doc.nodes)) for (const [k, s] of Object.entries(n.styleRefs ?? {})) if (s === styleId) out.push({ id: n.id, kind: k as StyleKind });
  return out;
}

/**
 * Knotenänderungen, damit verknüpfte Knoten einem (geänderten) Stil folgen. Textknoten werden nur aufgezählt
 * (`texts`): sie brauchen einen Neusatz mit der Textengine.
 */
export function styleChanges(doc: MoqliDocument, styleId: string): { updates: Record<NodeId, Partial<Node>>; texts: NodeId[] } {
  const style = doc.styles?.[styleId];
  const updates: Record<NodeId, Partial<Node>> = {};
  const texts: NodeId[] = [];
  if (!style) return { updates, texts };
  for (const u of styleUses(doc, styleId)) {
    const n = doc.nodes[u.id]!;
    if (u.kind === "text") { texts.push(n.id); continue; }
    const p = styleValuePatch(n, u.kind, style);
    if (Object.keys(p).length) updates[n.id] = { ...updates[n.id], ...p };
  }
  return { updates, texts };
}

/** Verknüpfungen eines gelöschten Stils lösen (Werte bleiben) */
export function unlinkStyle(doc: MoqliDocument, styleId: string): Record<NodeId, Partial<Node>> {
  const out: Record<NodeId, Partial<Node>> = {};
  for (const u of styleUses(doc, styleId)) {
    const n = doc.nodes[u.id]!;
    out[n.id] = { styleRefs: withRef({ ...n, ...out[n.id] } as Node, u.kind, undefined) };
  }
  return out;
}

const samePaints = (a: Paint[] | undefined, b: Paint[] | undefined) => JSON.stringify(a ?? []) === JSON.stringify(b ?? []);

/**
 * Bearbeitung von Hand: Verknüpfungen lösen, deren Werte der Patch ändert. Patches, die selbst `styleRefs`
 * setzen (Stil anwenden), bleiben unverändert.
 */
export function detachEditedStyles(node: Node, patch: Partial<Node>): Partial<Node> {
  const refs = node.styleRefs;
  if (!refs || "styleRefs" in patch) return patch;
  let next = refs;
  const drop = (k: StyleKind) => { if (next[k]) { next = { ...next }; delete next[k]; } };
  if (patch.fills && !samePaints(patch.fills, node.fills)) drop("fill");
  if (patch.stroke && !samePaints(patch.stroke.paints, node.stroke?.paints)) drop("stroke");
  if (patch.effects && JSON.stringify(patch.effects) !== JSON.stringify(node.effects)) drop("effect");
  if ("layoutGrids" in patch && JSON.stringify(patch.layoutGrids ?? []) !== JSON.stringify(node.layoutGrids ?? [])) drop("grid");
  if (patch.text && node.text && JSON.stringify(textStyleValues(patch.text.style)) !== JSON.stringify(textStyleValues(node.text.style))) drop("text");
  if (next === refs) return patch;
  return { ...patch, styleRefs: Object.keys(next).length ? next : undefined };
}

/** Stile einer Art, nach Position bzw. Name sortiert */
export function stylesOfType(doc: MoqliDocument, type: Style["type"]): Style[] {
  return Object.values(doc.styles ?? {}).filter((s) => s.type === type)
    .sort((a, b) => { const p = a.position ?? "", q = b.position ?? ""; return (p < q ? -1 : p > q ? 1 : 0) || a.name.localeCompare(b.name); });
}
