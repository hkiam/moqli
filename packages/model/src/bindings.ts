/**
 * Zahlen-Variablen an Eigenschaften binden (Radius, Abstände, Innenabstände, Größen, Konturstärke, Deckkraft, Text):
 * `Node.bindings` hält je Feld die Variable, der Wert steht weiter aufgelöst am Knoten – Renderer und Export brauchen
 * keine Variablenauflösung. Ändert sich eine Variable, ziehen `numberBindingChanges` die Werte nach (Auto Layout
 * fließt danach neu); eine Änderung von Hand löst die Bindung (`detachEditedBindings`).
 *
 * Deckkraft-Variablen sind wie in Figma Prozentwerte (8 = 8 %).
 */
import type { Color, Effect, MoqliDocument, Node, NodeId, Paint, VariableScope } from "./index.ts";
import { mapTransitionVariables, transitionVariableIds } from "./motionvars.ts";
import { defaultModes } from "./variables.ts";
import { modeValue } from "./extended.ts";
import { computedValue, isExprValue } from "./computed.ts";
import type { ModeSelection } from "./modes.ts";
import type { VariableFilter } from "./affectedvars.ts";

export type NumberField =
  | "radius" | "radiusTopLeft" | "radiusTopRight" | "radiusBottomRight" | "radiusBottomLeft"
  | "spacing" | "counterSpacing" | "paddingTop" | "paddingRight" | "paddingBottom" | "paddingLeft"
  | "width" | "height" | "minWidth" | "maxWidth" | "minHeight" | "maxHeight"
  | "strokeWeight" | "strokeTop" | "strokeRight" | "strokeBottom" | "strokeLeft"
  | "opacity" | "fontSize" | "lineHeight" | "letterSpacing" | "paragraphSpacing";

/** Schrift an Text-Variablen (Figma FONT_FAMILY / FONT_STYLE): Familie bzw. Schnitt wie „Semibold“ */
export type FontField = "fontFamily" | "fontStyle";
export const FONT_FIELDS: FontField[] = ["fontFamily", "fontStyle"];
export const FONT_FIELD_SCOPE: Record<FontField, VariableScope> = { fontFamily: "FONT_FAMILY", fontStyle: "FONT_STYLE" };
export const FONT_FIELD_LABEL: Record<FontField, string> = { fontFamily: "Schrift", fontStyle: "Schnitt" };
export const isFontField = (f: string): f is FontField => f === "fontFamily" || f === "fontStyle";

/** Gewicht aus einem Schnittnamen („Semi Bold“, „SemiBold Italic“ → 600) */
export function styleWeight(style: string): number {
  const s = style.toLowerCase().replace(/[\s_-]+/g, "");
  for (const [re, w] of [[/thin|hairline/, 100], [/(extra|ultra)light/, 200], [/light/, 300], [/medium/, 500], [/(semi|demi)bold/, 600], [/(extra|ultra)bold/, 800], [/black|heavy/, 900], [/bold/, 700]] as [RegExp, number][]) if (re.test(s)) return w;
  return 400;
}

/** Textstil-Änderung für gebundene Schriftwerte (beim Schnitt zieht das Gewicht mit) */
export function fontStylePatch(values: Partial<Record<FontField, string>>): { fontFamily?: string; fontStyle?: string; fontWeight?: number } {
  return { ...values, ...(values.fontStyle ? { fontWeight: styleWeight(values.fontStyle) } : {}) };
}

/** Gebundene Variablen je Feld: Zahlen-Felder und Schrift (Text-Variablen) */
export type NumberBindings = Partial<Record<NumberField | FontField, string>>;

export const NUMBER_FIELDS: NumberField[] = [
  "radius", "radiusTopLeft", "radiusTopRight", "radiusBottomRight", "radiusBottomLeft",
  "spacing", "counterSpacing", "paddingTop", "paddingRight", "paddingBottom", "paddingLeft",
  "width", "height", "minWidth", "maxWidth", "minHeight", "maxHeight",
  "strokeWeight", "strokeTop", "strokeRight", "strokeBottom", "strokeLeft", "opacity", "fontSize", "lineHeight", "letterSpacing", "paragraphSpacing",
];

/** Figma-Scope, in dem eine Variable für das Feld angeboten wird */
export const FIELD_SCOPE: Record<NumberField, VariableScope> = {
  radius: "CORNER_RADIUS", radiusTopLeft: "CORNER_RADIUS", radiusTopRight: "CORNER_RADIUS", radiusBottomRight: "CORNER_RADIUS", radiusBottomLeft: "CORNER_RADIUS",
  spacing: "GAP", counterSpacing: "GAP", paddingTop: "GAP", paddingRight: "GAP", paddingBottom: "GAP", paddingLeft: "GAP",
  width: "WIDTH_HEIGHT", height: "WIDTH_HEIGHT", minWidth: "WIDTH_HEIGHT", maxWidth: "WIDTH_HEIGHT", minHeight: "WIDTH_HEIGHT", maxHeight: "WIDTH_HEIGHT",
  strokeWeight: "STROKE_FLOAT", strokeTop: "STROKE_FLOAT", strokeRight: "STROKE_FLOAT", strokeBottom: "STROKE_FLOAT", strokeLeft: "STROKE_FLOAT", opacity: "OPACITY", fontSize: "FONT_SIZE", lineHeight: "LINE_HEIGHT", letterSpacing: "LETTER_SPACING", paragraphSpacing: "PARAGRAPH_SPACING",
};

export const FIELD_LABEL: Record<NumberField, string> = {
  radius: "Radius", radiusTopLeft: "Radius oben links", radiusTopRight: "Radius oben rechts", radiusBottomRight: "Radius unten rechts", radiusBottomLeft: "Radius unten links",
  spacing: "Abstand", counterSpacing: "Zeilenabstand", paddingTop: "Innenabstand oben", paddingRight: "Innenabstand rechts", paddingBottom: "Innenabstand unten", paddingLeft: "Innenabstand links",
  width: "Breite", height: "Höhe", minWidth: "Min. Breite", maxWidth: "Max. Breite", minHeight: "Min. Höhe", maxHeight: "Max. Höhe",
  strokeWeight: "Konturstärke", strokeTop: "Kontur oben", strokeRight: "Kontur rechts", strokeBottom: "Kontur unten", strokeLeft: "Kontur links", opacity: "Deckkraft", fontSize: "Schriftgröße", lineHeight: "Zeilenhöhe", letterSpacing: "Laufweite", paragraphSpacing: "Absatzabstand",
};

/** Felder, deren Wert Moqli bei Variablenänderungen selbst nachzieht (Text-Felder brauchen einen Neusatz) */
const GEOMETRY = new Set<NumberField>(["radius", "radiusTopLeft", "radiusTopRight", "radiusBottomRight", "radiusBottomLeft", "spacing", "counterSpacing", "paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "width", "height", "minWidth", "maxWidth", "minHeight", "maxHeight", "strokeWeight", "strokeTop", "strokeRight", "strokeBottom", "strokeLeft", "opacity"]);
const LIMIT = new Set<NumberField>(["minWidth", "maxWidth", "minHeight", "maxHeight"]);
const CORNER: Partial<Record<NumberField, number>> = { radiusTopLeft: 0, radiusTopRight: 1, radiusBottomRight: 2, radiusBottomLeft: 3 };
const SIDE: Partial<Record<NumberField, "top" | "right" | "bottom" | "left">> = { strokeTop: "top", strokeRight: "right", strokeBottom: "bottom", strokeLeft: "left" };
const PAD: Partial<Record<NumberField, "top" | "right" | "bottom" | "left">> = { paddingTop: "top", paddingRight: "right", paddingBottom: "bottom", paddingLeft: "left" };

const corners = (n: Node): [number, number, number, number] => { const r = n.cornerRadius ?? 0; return typeof r === "number" ? [r, r, r, r] : [...r]; };

/** Aktueller Wert eines Felds am Knoten (Deckkraft in Prozent wie die Variable) */
export function numberFieldValue(n: Node, field: NumberField): number | undefined {
  if (field === "radius") return typeof n.cornerRadius === "number" ? n.cornerRadius : n.cornerRadius?.[0] ?? 0;
  if (field in CORNER) return corners(n)[CORNER[field]!];
  if (field === "spacing") return n.autoLayout?.spacing;
  if (field === "counterSpacing") return n.autoLayout ? n.autoLayout.counterSpacing ?? n.autoLayout.spacing : undefined;
  if (field in PAD) return n.autoLayout?.padding[PAD[field]!];
  if (field === "width") return n.size.x;
  if (field === "height") return n.size.y;
  if (LIMIT.has(field)) return n.sizeLimits?.[field as keyof NonNullable<Node["sizeLimits"]>];
  if (field === "strokeWeight") return n.stroke?.weight;
  if (field in SIDE) return n.stroke ? n.stroke.sides?.[SIDE[field]!] ?? n.stroke.weight : undefined;
  if (field === "opacity") return Math.round(n.opacity * 10000) / 100;
  const t = n.text?.style;
  if (field === "fontSize") return t?.fontSize;
  if (field === "lineHeight") return t && t.lineHeight.unit !== "auto" ? t.lineHeight.value : undefined;
  if (field === "letterSpacing") return t?.letterSpacing.value;
  if (field === "paragraphSpacing") return n.text ? n.text.paragraphSpacing ?? 0 : undefined;
  return undefined;
}

/** Änderung, die das Feld auf `value` setzt (nur Geometrie-Felder; sonst undefined) */
export function numberFieldPatch(n: Node, field: NumberField, value: number): Partial<Node> | undefined {
  if (!GEOMETRY.has(field) || !Number.isFinite(value)) return undefined;
  if (field === "radius") return { cornerRadius: Math.max(0, value) };
  if (field in CORNER) { const c = corners(n); c[CORNER[field]!] = Math.max(0, value); return { cornerRadius: c.every((x) => x === c[0]) ? c[0] : c }; }
  if (field === "spacing") return n.autoLayout ? { autoLayout: { ...n.autoLayout, spacing: value } } : undefined;
  if (field === "counterSpacing") return n.autoLayout ? { autoLayout: { ...n.autoLayout, counterSpacing: value } } : undefined;
  if (field in PAD) return n.autoLayout ? { autoLayout: { ...n.autoLayout, padding: { ...n.autoLayout.padding, [PAD[field]!]: Math.max(0, value) } } } : undefined;
  if (field === "width") return { size: { ...n.size, x: Math.max(0.01, value) } };
  if (field === "height") return { size: { ...n.size, y: Math.max(0.01, value) } };
  if (LIMIT.has(field)) return { sizeLimits: { ...n.sizeLimits, [field]: Math.max(0, value) } };
  if (field === "strokeWeight") return n.stroke ? { stroke: { ...n.stroke, weight: Math.max(0, value) } } : undefined;
  if (field in SIDE) {
    if (!n.stroke) return undefined;
    const w = n.stroke.weight;
    const sides = { ...(n.stroke.sides ?? { top: w, right: w, bottom: w, left: w }), [SIDE[field]!]: Math.max(0, value) };
    return { stroke: { ...n.stroke, weight: Math.max(sides.top, sides.right, sides.bottom, sides.left), sides } };
  }
  if (field === "opacity") return { opacity: Math.min(1, Math.max(0, value / 100)) };
  return undefined;
}

/** Zahlenwert einer Variable (Alias-Ketten aufgelöst; bestimmte Modes, sonst die Standard-Modes) */
export function resolveVariableNumber(doc: MoqliDocument, variableId: string, modes: ModeSelection = defaultModes(doc)): number | undefined {
  let v = doc.variables[variableId];
  for (let i = 0; v && i < 32; i++) {
    const chosen = modes[v.collectionId];
    const picked = chosen !== undefined ? modeValue(doc, v, chosen) : undefined;
    const m = doc.variableCollections[v.collectionId]?.defaultModeId ?? Object.keys(v.valuesByMode)[0];
    const val = picked !== undefined ? picked : m !== undefined ? v.valuesByMode[m] ?? Object.values(v.valuesByMode)[0] : undefined;
    if (val && typeof val === "object" && "alias" in val) { v = doc.variables[String((val as { alias: unknown }).alias)]; continue; }
    const out = isExprValue(val) ? computedValue(doc, v, val, modes) : val;
    return typeof out === "number" ? out : undefined;
  }
  return undefined;
}

/** Textwert einer Variable (Alias-Ketten aufgelöst; bestimmte Modes, sonst die Standard-Modes) */
export function resolveVariableString(doc: MoqliDocument, variableId: string, modes: ModeSelection = defaultModes(doc)): string | undefined {
  let v = doc.variables[variableId];
  for (let i = 0; v && i < 32; i++) {
    const chosen = modes[v.collectionId];
    const picked = chosen !== undefined ? modeValue(doc, v, chosen) : undefined;
    const m = doc.variableCollections[v.collectionId]?.defaultModeId ?? Object.keys(v.valuesByMode)[0];
    const val = picked !== undefined ? picked : m !== undefined ? v.valuesByMode[m] ?? Object.values(v.valuesByMode)[0] : undefined;
    if (val && typeof val === "object" && "alias" in val) { v = doc.variables[String((val as { alias: unknown }).alias)]; continue; }
    const out = isExprValue(val) ? computedValue(doc, v, val, modes) : val;
    return typeof out === "string" && out.trim() ? out : undefined;
  }
  return undefined;
}

/** Schriftwerte gebundener Textebenen, die vom aktuellen Textstil abweichen (Standard-Modes bzw. `modes`); brauchen einen Neusatz */
export function fontBindingChanges(doc: MoqliDocument, modes?: ModeSelection, vars?: VariableFilter): Record<NodeId, Partial<Record<FontField, string>>> {
  const sel = modes ?? defaultModes(doc);
  const out: Record<NodeId, Partial<Record<FontField, string>>> = {};
  for (const n of Object.values(doc.nodes)) {
    if (!n.text || !n.bindings) continue;
    for (const f of FONT_FIELDS) {
      const id = n.bindings[f];
      const v = id && (!vars || vars(id)) ? resolveVariableString(doc, id, sel) : undefined;
      if (v !== undefined && v !== n.text.style[f]) out[n.id] = { ...out[n.id], [f]: v };
    }
  }
  return out;
}

/** Schrift an eine Text-Variable binden bzw. lösen (`undefined`): nur die Bindung – den Wert setzt der Aufrufer per Neusatz */
export function bindFont(n: Node, field: FontField, variableId: string | undefined): Partial<Node> {
  const rest: NumberBindings = { ...(n.bindings ?? {}) };
  delete rest[field];
  const bindings = variableId ? { ...rest, [field]: variableId } : rest;
  return { bindings: Object.keys(bindings).length ? bindings : undefined };
}

const same = (a: number | undefined, b: number) => a !== undefined && Math.abs(a - b) < 1e-6;

/** Feld an eine Variable binden (Wert wird übernommen) bzw. mit `undefined` lösen */
export function bindNumber(doc: MoqliDocument, nodeId: NodeId, field: NumberField, variableId: string | undefined): Partial<Node> | undefined {
  const n = doc.nodes[nodeId];
  if (!n) return undefined;
  const rest: NumberBindings = { ...(n.bindings ?? {}) };
  delete rest[field];
  // ein gemeinsamer Radius ersetzt die Ecken und umgekehrt
  if (field === "radius") for (const k of Object.keys(CORNER)) delete rest[k as NumberField];
  if (field in CORNER) delete rest.radius;
  const bindings = variableId ? { ...rest, [field]: variableId } : rest;
  const patch: Partial<Node> = { bindings: Object.keys(bindings).length ? bindings : undefined };
  if (variableId) {
    const v = resolveVariableNumber(doc, variableId);
    const p = v === undefined ? undefined : numberFieldPatch(n, field, v);
    if (p) Object.assign(patch, p);
  }
  return patch;
}

/**
 * Knotenänderungen, damit gebundene Zahlen dem aktuellen Wert der Variablen entsprechen (Standard-Modes bzw.
 * `modes`). Text-Felder (Schriftgröße …) bleiben außen vor – sie brauchen einen Neusatz. `vars`: nur Bindungen an
 * diese Variablen (betroffene, `affectedFilter`), sonst alle.
 */
export function numberBindingChanges(doc: MoqliDocument, modes?: ModeSelection, vars?: VariableFilter): Record<NodeId, Partial<Node>> {
  const sel = modes ?? defaultModes(doc);
  const cache = new Map<string, number | undefined>();
  const value = (id: string) => { if (!cache.has(id)) cache.set(id, vars && !vars(id) ? undefined : resolveVariableNumber(doc, id, sel)); return cache.get(id); };
  const out: Record<NodeId, Partial<Node>> = {};
  for (const n of Object.values(doc.nodes)) {
    if (!n.bindings) continue;
    let cur: Node = n;
    let patch: Partial<Node> | undefined;
    for (const [f, id] of Object.entries(n.bindings) as [NumberField, string][]) {
      if (!GEOMETRY.has(f)) continue;
      const v = value(id);
      if (v === undefined || same(numberFieldValue(cur, f), v)) continue;
      const p = numberFieldPatch(cur, f, v);
      if (!p) continue;
      patch = { ...patch, ...p };
      cur = { ...cur, ...p };
    }
    if (patch) out[n.id] = patch;
  }
  return out;
}

/** Bindungen der Felder lösen, die `patch` von Hand auf einen anderen Wert setzt */
export function detachEditedBindings(n: Node, patch: Partial<Node>): Partial<Node> {
  // Sichtbarkeit von Hand umgeschaltet: Bindung an die Boolean-Variable lösen
  if (n.visibleVariable && patch.visible !== undefined && patch.visible !== n.visible && !("visibleVariable" in patch)) patch = { ...patch, visibleVariable: undefined };
  if (!n.bindings || patch.bindings !== undefined) return patch;
  const after: Node = { ...n, ...patch };
  const keep: NumberBindings = {};
  let changed = false;
  for (const [f, id] of Object.entries(n.bindings) as [NumberField | FontField, string][]) {
    // Schrift von Hand geändert: Bindung an die Text-Variable lösen
    if (isFontField(f)) { if (n.text && after.text && n.text.style[f] !== after.text.style[f]) { changed = true; continue; } keep[f] = id; continue; }
    const a = numberFieldValue(n, f), b = numberFieldValue(after, f);
    if (a !== undefined && b !== undefined && !same(a, b)) { changed = true; continue; }
    keep[f] = id;
  }
  return changed ? { ...patch, bindings: Object.keys(keep).length ? keep : undefined } : patch;
}

/** Wie oft eine Variable als Zahl gebunden ist */
export function numberBindingUses(doc: MoqliDocument, variableId: string): number {
  let k = 0;
  for (const n of Object.values(doc.nodes)) for (const id of Object.values(n.bindings ?? {})) if (id === variableId) k++;
  return k;
}

// ---- Effekte (Figma `Effect.colorVar`, `radiusVar`, `spreadVar`, `xVar`, `yVar`) ----

/** Bindbare Felder eines Effekts: Schattenfarbe, Unschärfe, Ausbreitung, Versatz X/Y (Unschärfe-Effekte: nur `radius`) */
export type EffectField = "color" | "radius" | "spread" | "offsetX" | "offsetY";
export type EffectBindings = Partial<Record<EffectField, string>>;
export const EFFECT_FIELD_SCOPE: Record<EffectField, VariableScope> = { color: "EFFECT_COLOR", radius: "EFFECT_FLOAT", spread: "EFFECT_FLOAT", offsetX: "EFFECT_FLOAT", offsetY: "EFFECT_FLOAT" };
export const EFFECT_FIELD_LABEL: Record<EffectField, string> = { color: "Schattenfarbe", radius: "Unschärfe", spread: "Ausbreitung", offsetX: "Versatz X", offsetY: "Versatz Y" };

type Bindable = Extract<Effect, { bindings?: EffectBindings }>;
const isShadow = (e: Effect): e is Extract<Effect, { type: "drop-shadow" | "inner-shadow" }> => e.type === "drop-shadow" || e.type === "inner-shadow";
const isBlur = (e: Effect): e is Extract<Effect, { type: "layer-blur" | "background-blur" }> => e.type === "layer-blur" || e.type === "background-blur";

/** Felder, die der Effekt überhaupt hat */
export function effectFields(e: Effect): EffectField[] {
  if (isShadow(e)) return ["color", "radius", "spread", "offsetX", "offsetY"];
  if (isBlur(e)) return ["radius"];
  return [];
}

/** Zahl eines bindbaren Effektfelds (Schatten: Unschärfe, Ausbreitung, Versatz; Unschärfe-Effekte: Radius) */
export function effectNumber(e: Effect, field: EffectField): number | undefined {
  if (isShadow(e)) return field === "radius" ? e.radius : field === "spread" ? e.spread : field === "offsetX" ? e.offset.x : field === "offsetY" ? e.offset.y : undefined;
  if (isBlur(e)) return field === "radius" ? e.radius : undefined;
  return undefined;
}

/** Effekt mit neuem Wert im Feld (Unschärfe nicht negativ); unpassende Felder ändern nichts */
export function withEffectNumber(e: Effect, field: EffectField, value: number): Effect {
  if (!Number.isFinite(value)) return e;
  if (isShadow(e)) {
    if (field === "radius") return { ...e, radius: Math.max(0, value) };
    if (field === "spread") return { ...e, spread: value };
    if (field === "offsetX") return { ...e, offset: { ...e.offset, x: value } };
    if (field === "offsetY") return { ...e, offset: { ...e.offset, y: value } };
    return e;
  }
  if (isBlur(e) && field === "radius") return { ...e, radius: Math.max(0, value) };
  return e;
}

/**
 * Effektfeld an eine Variable binden (`value` = aufgelöster Wert, wird übernommen) bzw. mit `undefined` lösen; der
 * Wert bleibt dann stehen. Effekte ohne dieses Feld (Rauschen, Glas) bleiben unverändert.
 */
export function bindEffect(e: Effect, field: EffectField, variableId: string | undefined, value?: number | Color): Effect {
  if (!effectFields(e).includes(field)) return e;
  const x = e as Bindable;
  const rest: EffectBindings = { ...(x.bindings ?? {}) };
  delete rest[field];
  const bindings: EffectBindings = variableId ? { ...rest, [field]: variableId } : rest;
  let next: Effect = { ...x };
  if (Object.keys(bindings).length) (next as Bindable).bindings = bindings; else delete (next as Bindable).bindings;
  if (variableId && value !== undefined) {
    if (field === "color" && typeof value === "object" && isShadow(next)) next = { ...next, color: value };
    else if (typeof value === "number") next = withEffectNumber(next, field, value);
  }
  return next;
}

const sameColor = (a: Color, b: Color) => Math.abs(a.r - b.r) < 1e-6 && Math.abs(a.g - b.g) < 1e-6 && Math.abs(a.b - b.b) < 1e-6 && Math.abs(a.a - b.a) < 1e-6;

/**
 * Von Hand bearbeiteter Effekt: Bindungen der Felder lösen, deren Wert sich geändert hat (wie `detachEditedBindings`).
 * Hat sich die Bindung selbst geändert (Binden, Lösen) oder die Art des Effekts, bleibt `after` unverändert.
 */
export function detachEditedEffect(before: Effect | undefined, after: Effect): Effect {
  if (!before || before.type !== after.type) return after;
  const b0 = (before as Bindable).bindings, b1 = (after as Bindable).bindings;
  if (!b0 || !b1 || JSON.stringify(b0) !== JSON.stringify(b1)) return after;
  const keep: EffectBindings = {};
  let changed = false;
  for (const [f, id] of Object.entries(b1) as [EffectField, string][]) {
    let edited: boolean;
    if (f === "color") edited = isShadow(before) && isShadow(after) && !sameColor(before.color, after.color);
    else { const a = effectNumber(before, f), b = effectNumber(after, f); edited = a !== undefined && b !== undefined && Math.abs(a - b) > 1e-6; }
    if (edited) changed = true; else keep[f] = id;
  }
  if (!changed) return after;
  const next = { ...after } as Bindable;
  if (Object.keys(keep).length) next.bindings = keep; else delete next.bindings;
  return next;
}

/** Variablen in Effekt-Bindungen und an Farbstopps von Verläufen */
function effectVariableIds(list: Effect[] | undefined, out: string[]) { for (const e of list ?? []) for (const id of Object.values((e as Bindable).bindings ?? {})) if (id) out.push(id); }
function stopVariableIds(list: Paint[] | undefined, out: string[]) { for (const p of list ?? []) if ("stops" in p) for (const s of p.stops) if (s.variable) out.push(s.variable.variableId); }
function mapEffects(list: Effect[] | undefined, map: (id: string) => string): Effect[] | undefined {
  if (!list?.some((e) => (e as Bindable).bindings)) return undefined;
  return list.map((e) => {
    const b = (e as Bindable).bindings;
    return b ? { ...e, bindings: Object.fromEntries(Object.entries(b).map(([k, v]) => [k, v ? map(v) : v])) } as Effect : e;
  });
}
function mapStops(list: Paint[] | undefined, map: (id: string) => string): Paint[] | undefined {
  if (!list?.some((p) => "stops" in p && p.stops.some((s) => s.variable))) return undefined;
  return list.map((p) => ("stops" in p && p.stops.some((s) => s.variable) ? { ...p, stops: p.stops.map((s) => (s.variable ? { ...s, variable: { variableId: map(s.variable.variableId) } } : s)) } : p));
}

/**
 * Variablen, an die eine Ebene außerhalb flächiger Paints gebunden ist (Felder, Sichtbarkeit, Text, Effekte, Farbstopps
 * von Verläufen, auch in Instanz-Overrides)
 */
export function boundVariableIds(n: Node): string[] {
  const out: string[] = [];
  for (const id of Object.values(n.bindings ?? {})) if (id) out.push(id);
  if (n.visibleVariable) out.push(n.visibleVariable);
  if (n.textVariable) out.push(n.textVariable);
  effectVariableIds(n.effects, out);
  stopVariableIds(n.fills, out);
  stopVariableIds(n.stroke?.paints, out);
  transitionVariableIds(n, out);
  for (const o of n.component?.overrides ?? []) {
    for (const id of Object.values(o.props.bindings ?? {})) if (id) out.push(id);
    if (o.props.visibleVariable) out.push(o.props.visibleVariable);
    effectVariableIds(o.props.effects, out);
    stopVariableIds(o.props.fills, out);
    stopVariableIds(o.props.stroke?.paints, out);
  }
  return out;
}

/** Diese Verweise über `map` umschreiben (Bibliothek übernehmen, verknüpfen, Ersatz); flächige Paints bleiben dem Aufrufer */
export function mapBoundVariables(n: Node, map: (id: string) => string): Partial<Node> {
  const p: Partial<Node> = {};
  const mb = (b: NumberBindings): NumberBindings => Object.fromEntries(Object.entries(b).map(([k, v]) => [k, v ? map(v) : v]));
  if (n.bindings) p.bindings = mb(n.bindings);
  if (n.visibleVariable) p.visibleVariable = map(n.visibleVariable);
  if (n.textVariable) p.textVariable = map(n.textVariable);
  const fx = mapEffects(n.effects, map);
  if (fx) p.effects = fx;
  const fills = mapStops(n.fills, map), strokePaints = mapStops(n.stroke?.paints, map);
  if (fills) p.fills = fills;
  if (strokePaints && n.stroke) p.stroke = { ...n.stroke, paints: strokePaints };
  const proto = mapTransitionVariables(n, map);
  if (proto) Object.assign(p, proto);
  type Ov = NonNullable<Node["component"]>["overrides"][number];
  const touches = (o: Ov) => !!(o.props.bindings || o.props.visibleVariable || o.props.effects?.some((e) => (e as Bindable).bindings)
    || [o.props.fills, o.props.stroke?.paints].some((l) => l?.some((x) => "stops" in x && x.stops.some((s) => s.variable))));
  if (n.component?.overrides.some(touches)) {
    p.component = {
      ...n.component,
      overrides: n.component.overrides.map((o) => {
        if (!touches(o)) return o;
        const oe = mapEffects(o.props.effects, map), of = mapStops(o.props.fills, map), os = mapStops(o.props.stroke?.paints, map);
        return {
          ...o, props: {
            ...o.props, ...(o.props.bindings ? { bindings: mb(o.props.bindings) } : {}), ...(o.props.visibleVariable ? { visibleVariable: map(o.props.visibleVariable) } : {}),
            ...(oe ? { effects: oe } : {}), ...(of ? { fills: of } : {}), ...(os && o.props.stroke ? { stroke: { ...o.props.stroke, paints: os } } : {}),
          },
        };
      }),
    };
  }
  return p;
}
