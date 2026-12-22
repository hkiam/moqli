/**
 * Responsives Design: Breakpoints als Mode „Breite“. Eine Variablen-Collection mit `breakpoints` ordnet jedem Mode
 * eine Mindestbreite zu (Mobil 0, Tablet 768, Desktop 1280 …). Felder, die an Variablen dieser Collection gebunden
 * sind (Zahlen, Sichtbarkeit, Farben), nehmen je Breite den Wert des passenden Modes an – in der Breakpoint-Ansicht
 * und im erzeugten Code (Media bzw. Container Queries).
 *
 * Am Knoten steht wie bei allen Bindungen der Wert des Standard-Modes; die Breakpoint-Ansicht wendet die Modes
 * je Breite auf ihre Kopien an.
 */
import type { Color, MoqliDocument, Node, NodeId, Variable, VariableCollection } from "./index.ts";
import { FIELD_LABEL, FIELD_SCOPE, fontStylePatch, isFontField, numberFieldPatch, numberFieldValue, resolveVariableNumber, resolveVariableString, type FontField, type NumberBindings, type NumberField } from "./bindings.ts";
import { modeValue } from "./extended.ts";
import { computedValue, isExprValue } from "./computed.ts";
import { effectsWithVariables, paintsWithVariables, resolveVariableColor, type ModeSelection } from "./modes.ts";
import { defaultModes } from "./variables.ts";
import type { VariableFilter } from "./affectedvars.ts";
import { buildChildIndex } from "./index.ts";
import { ROOT_STATE, expandChildren, overrideKey, pathFor, resolveNode } from "./resolve.ts";
import { instancePatch, overridesAt, setOverride, type OverrideProps } from "./overrides.ts";

/** Feld, das sich je Breakpoint unterscheiden kann */
export type ResponsiveField = NumberField | "visible";

export const RESPONSIVE_FIELDS: ResponsiveField[] = ["visible", "fontSize", "lineHeight", "letterSpacing", "spacing", "counterSpacing", "paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "width", "height", "radius", "opacity"];

export const RESPONSIVE_LABEL: Record<ResponsiveField, string> = { ...FIELD_LABEL, visible: "Sichtbar" };

export interface Breakpoint { modeId: string; name: string; minWidth: number }

/** Collections, die Breakpoints festlegen */
export function breakpointCollections(doc: MoqliDocument): VariableCollection[] {
  return Object.values(doc.variableCollections).filter((c) => c.breakpoints && Object.keys(c.breakpoints).length && !c.library);
}

/** Breakpoints einer Collection, aufsteigend nach Mindestbreite */
export function breakpointList(c: VariableCollection): Breakpoint[] {
  return c.modes.filter((m) => c.breakpoints?.[m.id] !== undefined).map((m) => ({ modeId: m.id, name: m.name, minWidth: c.breakpoints![m.id]! })).sort((a, b) => a.minWidth - b.minWidth);
}

/** Mode für eine Breite: größte Mindestbreite ≤ Breite (sonst der kleinste) */
export function modeForWidth(c: VariableCollection, width: number): string | undefined {
  const list = breakpointList(c);
  let out = list[0]?.modeId;
  for (const b of list) if (b.minWidth <= width + 0.01) out = b.modeId;
  return out;
}

/** Mode-Auswahl für eine Breite: Standard-Modes, Breakpoint-Collections nach Breite */
export function breakpointModes(doc: MoqliDocument, width: number): ModeSelection {
  const out = defaultModes(doc);
  for (const c of breakpointCollections(doc)) { const m = modeForWidth(c, width); if (m) out[c.id] = m; }
  return out;
}

/** Wahrheitswert einer Variable (Alias-Ketten aufgelöst) */
export function resolveVariableBoolean(doc: MoqliDocument, variableId: string, modes: ModeSelection = defaultModes(doc)): boolean | undefined {
  let v: Variable | undefined = doc.variables[variableId];
  for (let i = 0; v && i < 32; i++) {
    const chosen = modes[v.collectionId];
    const picked = chosen !== undefined ? modeValue(doc, v, chosen) : undefined;
    const m = doc.variableCollections[v.collectionId]?.defaultModeId ?? Object.keys(v.valuesByMode)[0];
    const val = picked !== undefined ? picked : m !== undefined ? v.valuesByMode[m] : undefined;
    if (val && typeof val === "object" && "alias" in val) { v = doc.variables[String((val as { alias: unknown }).alias)]; continue; }
    const out = isExprValue(val) ? computedValue(doc, v, val, modes) : val;
    return typeof out === "boolean" ? out : undefined;
  }
  return undefined;
}

/** Sichtbarkeit an den Wert gebundener Boolean-Variablen anpassen (Standard-Modes bzw. `modes`; `vars`: nur diese Variablen) */
export function booleanBindingChanges(doc: MoqliDocument, modes?: ModeSelection, vars?: VariableFilter): Record<NodeId, Partial<Node>> {
  const out: Record<NodeId, Partial<Node>> = {};
  for (const n of Object.values(doc.nodes)) {
    if (!n.visibleVariable || (vars && !vars(n.visibleVariable))) continue;
    const v = resolveVariableBoolean(doc, n.visibleVariable, modes);
    if (v !== undefined && v !== n.visible) out[n.id] = { visible: v };
  }
  return out;
}

/** Textfeld setzen (Schriftgröße, Zeilenhöhe, Laufweite, Absatzabstand); Runs mit gleichem Wert ziehen mit */
function textFieldPatch(n: Node, field: NumberField, value: number): Partial<Node> | undefined {
  const t = n.text;
  if (!t || !Number.isFinite(value)) return undefined;
  const s = t.style;
  if (field === "fontSize") {
    const old = s.fontSize;
    const runs = t.runs?.map((r) => (r.style && (r.style.fontSize === undefined || r.style.fontSize === old) ? { ...r, style: { ...r.style, fontSize: value } } : r));
    return { text: { ...t, style: { ...s, fontSize: Math.max(1, value) }, ...(runs ? { runs } : {}) } };
  }
  if (field === "lineHeight") return { text: { ...t, style: { ...s, lineHeight: { value, unit: s.lineHeight.unit === "auto" ? "px" : s.lineHeight.unit } } } };
  if (field === "letterSpacing") return { text: { ...t, style: { ...s, letterSpacing: { ...s.letterSpacing, value } } } };
  if (field === "paragraphSpacing") return { text: { ...t, paragraphSpacing: Math.max(0, value) } };
  return undefined;
}

const TEXT_FIELDS = new Set<NumberField>(["fontSize", "lineHeight", "letterSpacing", "paragraphSpacing"]);

/** Feld (auch Text) auf einen Wert setzen */
export function fieldPatch(n: Node, field: NumberField, value: number): Partial<Node> | undefined {
  if (TEXT_FIELDS.has(field)) return textFieldPatch(n, field, value);
  return numberFieldPatch(n, field, value);
}

/** Wert eines Felds am Knoten */
export function fieldValue(n: Node, field: ResponsiveField): number | boolean | undefined {
  if (field === "visible") return n.visible;
  if (field === "paragraphSpacing") return n.text?.paragraphSpacing;
  return numberFieldValue(n, field);
}

export interface ResponsivePatch {
  patch: Partial<Node>;
  /** Text muss neu gesetzt werden */
  text: boolean;
  /** Größe oder Abstände geändert (Layout nachziehen) */
  layout: boolean;
}

/** Werte eines Knotens unter einer Mode-Auswahl (Zahlen inkl. Text, Sichtbarkeit, Farben); `vars`: nur Bindungen an diese Variablen */
export function responsivePatch(doc: MoqliDocument, n: Node, modes: ModeSelection, vars?: VariableFilter): ResponsivePatch | undefined {
  let cur = n;
  const use = (id: string) => !vars || vars(id);
  let patch: Partial<Node> = {};
  let text = false, layout = false;
  const put = (p: Partial<Node> | undefined) => { if (p) { patch = { ...patch, ...p }; cur = { ...cur, ...p }; } };
  for (const [f, id] of Object.entries(n.bindings ?? {}) as [NumberField | FontField, string][]) {
    if (!use(id)) continue;
    if (isFontField(f)) {
      const v = cur.text ? resolveVariableString(doc, id, modes) : undefined;
      if (v !== undefined && cur.text && cur.text.style[f] !== v) { put({ text: { ...cur.text, style: { ...cur.text.style, ...fontStylePatch({ [f]: v }) } } }); text = true; }
      continue;
    }
    const v = resolveVariableNumber(doc, id, modes);
    if (v === undefined) continue;
    const before = fieldValue(cur, f);
    if (typeof before === "number" && Math.abs(before - v) < 1e-6) continue;
    const p = fieldPatch(cur, f, v);
    if (!p) continue;
    put(p);
    if (TEXT_FIELDS.has(f)) text = true; else if (f !== "opacity" && !f.startsWith("stroke") && !f.startsWith("radius")) layout = true;
  }
  if (n.visibleVariable && use(n.visibleVariable)) {
    const v = resolveVariableBoolean(doc, n.visibleVariable, modes);
    if (v !== undefined && v !== cur.visible) { put({ visible: v }); layout = true; }
  }
  const color = (id: string): Color | undefined => (use(id) ? resolveVariableColor(doc, id, modes) : undefined);
  const f = paintsWithVariables(n.fills, color), s = paintsWithVariables(n.stroke?.paints, color);
  if (f) put({ fills: f });
  if (s && cur.stroke) put({ stroke: { ...cur.stroke, paints: s } });
  const fx = effectsWithVariables(n.effects, color, (id) => (use(id) ? resolveVariableNumber(doc, id, modes) : undefined));
  if (fx) put({ effects: fx });
  return Object.keys(patch).length ? { patch, text, layout } : undefined;
}

/** Ebene einer Komponente unter einem Override-Pfad (Instanzen auf dem Weg öffnen ihre Komponente) */
export function overrideTarget(doc: MoqliDocument, children: Map<NodeId, Node[]>, instance: Node, path: string[]): { raw: Node; node: Node } | undefined {
  // wie beim Zeichnen auflösen: getauschte Instanzen (Override, Eigenschaft), Slots und Overrides verschachtelter Instanzen
  let raw = instance;
  let state = ROOT_STATE;
  let node = instance;
  for (const key of path) {
    const kids = expandChildren(doc, children, node, raw, state);
    const next = kids.list.find((c) => overrideKey(c) === key);
    if (!next) return undefined;
    raw = next;
    state = kids.state;
    node = resolveNode(raw, pathFor(raw, state), state.stack, doc);
  }
  return path.length ? { raw, node } : undefined;
}

/** Felder, die Instanzen nicht überschreiben können (Mindest- und Höchstmaße) – dort nicht bindbar */
export const NOT_IN_INSTANCE = new Set<NumberField>(["minWidth", "maxWidth", "minHeight", "maxHeight"]);

/**
 * Zahl an einer Ebene in einer Instanz binden bzw. mit `undefined` lösen – als Override wie in Figma: `resolved` ist
 * die aufgelöste Ebene, `existing` ihr bisheriger Override. Ergebnis sind die neuen Override-Felder: der Wert der
 * Variable (Standard-Mode) und `bindings` mit den eigenen Bindungen der Instanz. Lösen lässt den Wert stehen.
 * Felder, die Instanzen nicht überschreiben können (`NOT_IN_INSTANCE`), ergeben keine Änderung.
 */
export function bindOverrideNumber(doc: MoqliDocument, resolved: Node, existing: OverrideProps, field: NumberField, variableId: string | undefined): OverrideProps {
  if (NOT_IN_INSTANCE.has(field)) return {};
  const own: NumberBindings = { ...(existing.bindings ?? {}) };
  delete own[field];
  // ein gemeinsamer Radius ersetzt die Ecken und umgekehrt
  if (field === "radius") for (const k of ["radiusTopLeft", "radiusTopRight", "radiusBottomRight", "radiusBottomLeft"] as const) delete own[k];
  if (field.startsWith("radius") && field !== "radius") delete own.radius;
  if (variableId) own[field] = variableId;
  let props: OverrideProps = {};
  const v = variableId ? resolveVariableNumber(doc, variableId) : undefined;
  const p = v === undefined ? undefined : fieldPatch(resolved, field, v);
  if (p) { props = instancePatch(resolved, p, existing); delete props.text; }
  return { ...props, bindings: Object.keys(own).length ? own : undefined };
}

export interface OverrideBindingSync {
  /** Instanzen mit nachgezogenen Override-Werten */
  nodes: Record<NodeId, Partial<Node>>;
  /** Adressen von Texten in Instanzen, die neu gesetzt werden müssen */
  texts: string[];
  /** Größe, Abstände oder Sichtbarkeit geändert (Layout nachziehen) */
  layout: boolean;
}

/**
 * Bindungen in Instanz-Overrides (`props.bindings`, `props.visibleVariable`) auf den Wert der Variablen bringen
 * (Standard-Modes bzw. `modes`): die Werte landen als Override-Felder, Farben bleiben außen vor (die ziehen die
 * Paints mit Variable selbst nach). `vars`: nur Bindungen an diese Variablen.
 */
export function overrideBindingChanges(doc: MoqliDocument, modes: ModeSelection = defaultModes(doc), children: Map<NodeId, Node[]> = buildChildIndex(doc), vars?: VariableFilter): OverrideBindingSync {
  const out: OverrideBindingSync = { nodes: {}, texts: [], layout: false };
  for (const n of Object.values(doc.nodes)) {
    const r = overrideBindingPatch(doc, n, modes, children, vars);
    if (!r) continue;
    out.nodes[n.id] = r.patch;
    out.texts.push(...r.texts);
    if (r.layout) out.layout = true;
  }
  return out;
}

/** Hat die Instanz Overrides mit Zahlen- bzw. Sichtbarkeitsbindungen? */
export const hasOverrideBindings = (n: Node): boolean => !!n.component?.overrides?.some((o) => o.props.bindings || o.props.visibleVariable);

/**
 * `overrideBindingChanges` für eine Instanz: neue Overrides (`component`) samt neu zu setzender Texte – undefined, wenn
 * alle Override-Bindungen schon zum Wert ihrer Variable passen (auch Prüfregel `stale-binding`).
 */
export function overrideBindingPatch(doc: MoqliDocument, n: Node, modes: ModeSelection, children: Map<NodeId, Node[]>, vars?: VariableFilter): { patch: Partial<Node>; texts: string[]; layout: boolean } | undefined {
  const list = n.component?.overrides;
  if (!n.component || !list || !hasOverrideBindings(n)) return undefined;
  const texts: string[] = [];
  let layout = false;
  let next = list;
  for (const o of list) {
    if (!o.props.bindings && !o.props.visibleVariable) continue;
    if (vars && !Object.values(o.props.bindings ?? {}).some((id) => !!id && vars(id)) && !(o.props.visibleVariable && vars(o.props.visibleVariable))) continue;
    const target = overrideTarget(doc, children, n, o.path);
    if (!target) continue;
    const own = overridesAt(next, o.path);
    const resolved = target.node;
    const probe: Node = { ...resolved, bindings: own.bindings, visibleVariable: own.visibleVariable };
    if (!own.bindings) delete probe.bindings;
    if (!own.visibleVariable) delete probe.visibleVariable;
    const r = responsivePatch(doc, probe, modes, vars);
    if (!r) continue;
    const patch = { ...r.patch };
    // Farben und Effekte mit Variablen ziehen colorBindingChanges nach (auch in Overrides)
    delete patch.fills;
    delete patch.effects;
    if (patch.stroke && resolved.stroke) patch.stroke = { ...patch.stroke, paints: resolved.stroke.paints };
    const props = instancePatch(resolved, patch, own);
    delete props.fills;
    delete props.effects;
    if (!Object.keys(props).length) continue;
    next = setOverride(next, o.path, props);
    if (r.text) texts.push(`${n.id};${o.path.join("/")}`);
    if (r.layout || props.size || props.autoLayout || props.strokeProps) layout = true;
  }
  return next !== list ? { patch: { component: { ...n.component, overrides: next } }, texts, layout } : undefined;
}

/**
 * Adressen von Texten in Instanzen, deren vorberechnete Glyphen (`derived.instance`) von einer der Ebenen `ids`
 * stammen – nach einer Änderung an diesen Ebenen (Schrift, Größe …) müssen sie neu gesetzt werden.
 */
export function instanceTextAddresses(doc: MoqliDocument, ids: Set<NodeId>, children: Map<NodeId, Node[]> = buildChildIndex(doc)): string[] {
  if (!ids.size) return [];
  const out: string[] = [];
  for (const n of Object.values(doc.nodes)) {
    if (!n.component || !n.derived?.instance) continue;
    for (const d of n.derived.instance) {
      if (!d.props.derived?.text) continue;
      const t = overrideTarget(doc, children, n, d.path);
      if (t && ids.has(t.raw.id)) out.push(`${n.id};${d.path.join("/")}`);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Bearbeiten

export interface BreakpointEdit {
  collections?: Record<string, VariableCollection>;
  variables?: Record<string, Variable>;
  /** Änderung am Knoten (Bindung, Wert des Standard-Modes) */
  node?: Partial<Node>;
}

/** Collection „Breite“ mit Breakpoints anlegen; Standard ist der Mode, der zur Breite `designWidth` passt */
export function createBreakpointCollection(points: { name: string; minWidth: number }[], newId: () => string, opts: { name?: string; designWidth?: number } = {}): VariableCollection {
  const sorted = [...points].sort((a, b) => a.minWidth - b.minWidth);
  const modes = sorted.map((p) => ({ id: newId(), name: p.name }));
  const breakpoints = Object.fromEntries(modes.map((m, i) => [m.id, Math.max(0, Math.round(sorted[i]!.minWidth))]));
  const c: VariableCollection = { id: newId(), name: opts.name ?? "Breite", modes, breakpoints };
  if (opts.designWidth !== undefined) c.defaultModeId = modeForWidth(c, opts.designWidth);
  return c;
}

/** Variable, mit der das Feld des Knotens in der Breakpoint-Collection gebunden ist */
export function responsiveVariable(doc: MoqliDocument, n: Node, field: ResponsiveField, collectionId: string): Variable | undefined {
  const id = field === "visible" ? n.visibleVariable : n.bindings?.[field];
  const v = id ? doc.variables[id] : undefined;
  return v?.collectionId === collectionId ? v : undefined;
}

const VAR_NAME: Partial<Record<ResponsiveField, string>> = { visible: "sichtbar", fontSize: "schriftgroesse", lineHeight: "zeilenhoehe", letterSpacing: "laufweite", spacing: "abstand", counterSpacing: "zeilenabstand", paddingTop: "innen-oben", paddingRight: "innen-rechts", paddingBottom: "innen-unten", paddingLeft: "innen-links", width: "breite", height: "hoehe", minWidth: "min-breite", maxWidth: "max-breite", radius: "radius", opacity: "deckkraft" };
const nameSlug = (s: string) => s.replace(/ß/g, "ss").normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, "").toLowerCase() || "ebene";

/**
 * Wert eines Felds für einen Breakpoint setzen: Ist das Feld noch nicht an die Breakpoint-Collection gebunden, wird
 * eine Variable `<ebene>/<feld>` mit dem bisherigen Wert in allen Breakpoints angelegt und gebunden; dann gilt
 * `value` nur im Mode `modeId`. Gilt der Mode als Standard, ändert sich auch der Wert am Knoten.
 */
export function setBreakpointValue(doc: MoqliDocument, nodeId: NodeId, field: ResponsiveField, collectionId: string, modeId: string, value: number | boolean, newId: () => string): BreakpointEdit | string {
  const n = doc.nodes[nodeId];
  const c = doc.variableCollections[collectionId];
  if (!n) return "Ebene nicht gefunden";
  if (!c?.breakpoints) return "Keine Breakpoint-Collection";
  if (!c.modes.some((m) => m.id === modeId)) return "Breakpoint nicht gefunden";
  if (field === "visible" ? typeof value !== "boolean" : typeof value !== "number" || !Number.isFinite(value)) return "Ungültiger Wert";
  const cur = fieldValue(n, field);
  if (cur === undefined) return `${RESPONSIVE_LABEL[field]} gibt es an dieser Ebene nicht`;
  let v = responsiveVariable(doc, n, field, collectionId);
  const out: BreakpointEdit = {};
  if (!v) {
    // Name eindeutig machen
    const base = `${nameSlug(n.name)}/${VAR_NAME[field] ?? field}`;
    const taken = new Set(Object.values(doc.variables).filter((x) => x.collectionId === collectionId).map((x) => x.name));
    let name = base;
    for (let i = 2; taken.has(name); i++) name = `${base}-${i}`;
    // bisheriger Wert (auch aus einer anderen gebundenen Variable) in allen Breakpoints
    const start = field === "visible" ? cur : (n.bindings?.[field] ? resolveVariableNumber(doc, n.bindings[field]!) ?? cur : cur);
    v = {
      id: newId(), name, collectionId, type: field === "visible" ? "boolean" : "number",
      valuesByMode: Object.fromEntries(c.modes.map((m) => [m.id, start])),
      ...(field === "visible" ? {} : { scopes: [FIELD_SCOPE[field as NumberField] ?? "ALL_SCOPES"] }),
    };
    out.node = field === "visible" ? { visibleVariable: v.id } : { bindings: { ...(n.bindings ?? {}), [field]: v.id } };
  }
  v = { ...v, valuesByMode: { ...v.valuesByMode, [modeId]: value } };
  out.variables = { [v.id]: v };
  const def = c.defaultModeId ?? c.modes[0]?.id;
  if (def === modeId) {
    const p = field === "visible" ? { visible: value as boolean } : fieldPatch({ ...n, ...out.node }, field, value as number);
    if (p) out.node = { ...out.node, ...p };
  }
  return out;
}

/** Feld wieder für alle Breiten gleich: Bindung lösen (die Variable bleibt; der Wert am Knoten ist der Standard) */
export function clearBreakpointValue(doc: MoqliDocument, nodeId: NodeId, field: ResponsiveField, collectionId: string): BreakpointEdit | string {
  const n = doc.nodes[nodeId];
  if (!n) return "Ebene nicht gefunden";
  const v = responsiveVariable(doc, n, field, collectionId);
  if (!v) return {};
  if (field === "visible") return { node: { visibleVariable: undefined } };
  const rest = { ...(n.bindings ?? {}) };
  delete rest[field];
  return { node: { bindings: Object.keys(rest).length ? rest : undefined } };
}

/** Felder eines Knotens, die je Breakpoint unterschiedlich sind: Wert je Mode */
export function responsiveValues(doc: MoqliDocument, n: Node, collectionId: string): { field: ResponsiveField; variableId: string; values: Record<string, number | boolean | undefined> }[] {
  const c = doc.variableCollections[collectionId];
  if (!c) return [];
  const out: ReturnType<typeof responsiveValues> = [];
  for (const field of RESPONSIVE_FIELDS) {
    const v = responsiveVariable(doc, n, field, collectionId);
    if (!v) continue;
    const values: Record<string, number | boolean | undefined> = {};
    for (const m of c.modes) {
      const sel = { ...defaultModes(doc), [collectionId]: m.id };
      values[m.id] = field === "visible" ? resolveVariableBoolean(doc, v.id, sel) : resolveVariableNumber(doc, v.id, sel);
    }
    out.push({ field, variableId: v.id, values });
  }
  return out;
}
