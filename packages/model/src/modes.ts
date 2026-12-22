/**
 * Variablen-Modes umschalten: Farben, die an eine Variable gebunden sind, werden mit dem Wert des
 * gewählten Modes ersetzt (auch über Alias-Ketten zwischen Collections, z. B. Semantik → Primitive).
 * Ergebnis ist ein neues Dokument; nur betroffene Knoten werden kopiert.
 */
import type { Color, Effect, MoqliDocument, Node, Paint, Variable } from "./index.ts";
import { effectNumber, withEffectNumber, type EffectField } from "./bindings.ts";
import { modeValue, selectableModes } from "./extended.ts";
import { derivedValue } from "./lineage.ts";
import { computedValue, isExprValue } from "./computed.ts";

/** Gewählter Mode je Collection-ID */
export type ModeSelection = Record<string, string>;

const isColor = (v: unknown): v is Color => !!v && typeof v === "object" && "r" in v && "g" in v && "b" in v;

/** Farbwert einer Variable unter der Auswahl; undefined, wenn keine gewählte Collection beteiligt ist. */
export function resolveVariableColor(doc: MoqliDocument, variableId: string, modes: ModeSelection): Color | undefined {
  let touched = false;
  let v: Variable | undefined = doc.variables[variableId];
  for (let i = 0; v && i < 32; i++) {
    const c = doc.variableCollections[v.collectionId];
    const chosen = modes[v.collectionId];
    if (chosen) touched = true;
    // gewählter Mode (auch einer erweiterten Collection), sonst Standard-Mode
    const picked = chosen ? modeValue(doc, v, chosen) : undefined;
    const modeId = c?.defaultModeId ?? c?.modes[0]?.id ?? Object.keys(v.valuesByMode)[0];
    const val = picked !== undefined ? picked : modeId ? v.valuesByMode[modeId] : undefined;
    if (val && typeof val === "object" && "alias" in val) { v = doc.variables[String((val as { alias: unknown }).alias)]; continue; }
    const out = isExprValue(val) ? computedValue(doc, v, val, modes) : val;
    return touched && isColor(out) ? out : undefined;
  }
  return undefined;
}

export function applyModes(doc: MoqliDocument, modes: ModeSelection): MoqliDocument {
  if (!Object.keys(modes).length) return doc;
  const props = modePainter(doc, modes);
  const nodes: Record<string, Node> = {};
  let any = false;
  for (const [id, n] of Object.entries(doc.nodes)) {
    const m = props(n);
    if (m) any = true;
    nodes[id] = m ?? n;
  }
  return any ? { ...doc, nodes } : doc;
}

/**
 * Gebundene Farben eines Knotens (Füllungen, Kontur, Overrides) unter einer Mode-Auswahl; undefined, wenn sich
 * nichts ändert. Die Auswahl wird einmal je Aufruf von `modePainter` zwischengespeichert.
 */
export function modePainter(doc: MoqliDocument, modes: ModeSelection): (n: Node) => Node | undefined {
  const cache = new Map<string, Color | undefined>();
  const color = (id: string) => { if (!cache.has(id)) cache.set(id, resolveVariableColor(doc, id, modes)); return cache.get(id); };
  const props = <T extends { fills?: Paint[]; stroke?: Node["stroke"]; effects?: Effect[] }>(o: T): T | undefined => {
    const f = paintsWithVariables(o.fills, color), s = paintsWithVariables(o.stroke?.paints, color), e = effectsWithVariables(o.effects, color);
    if (!f && !s && !e) return undefined;
    return { ...o, ...(f ? { fills: f } : {}), ...(s && o.stroke ? { stroke: { ...o.stroke, paints: s } } : {}), ...(e ? { effects: e } : {}) };
  };
  return (n: Node) => {
    let m: Node | undefined = props(n);
    const ov = n.component?.overrides;
    if (ov?.some((o) => o.props.fills || o.props.stroke || o.props.effects)) {
      const next = ov.map((o) => { const p = props(o.props); return p ? { ...o, props: p } : o; });
      if (next.some((o, i) => o !== ov[i])) m = { ...(m ?? n), component: { ...n.component!, overrides: next } };
    }
    return m;
  };
}

const sameColor = (a: Color, b: Color) => Math.abs(a.r - b.r) < 1e-6 && Math.abs(a.g - b.g) < 1e-6 && Math.abs(a.b - b.b) < 1e-6 && Math.abs(a.a - b.a) < 1e-6;

/**
 * An Variablen gebundene Farben in Paints neu auflösen – Flächen (`variable`) und Farbstopps von Verläufen
 * (`stops[].variable`); `color` liefert den Wert oder undefined (dann bleibt die Farbe). undefined: nichts geändert.
 */
export function paintsWithVariables(list: Paint[] | undefined, color: (id: string) => Color | undefined): Paint[] | undefined {
  if (!list) return undefined;
  let changed = false;
  const out = list.map((p): Paint => {
    if (p.type === "solid") {
      if (!p.variable) return p;
      const c = color(p.variable.variableId);
      if (!c || sameColor(c, p.color)) return p;
      changed = true;
      return { ...p, color: c };
    }
    if (!("stops" in p) || !p.stops.some((s) => s.variable)) return p;
    let any = false;
    const stops = p.stops.map((s) => {
      if (!s.variable) return s;
      const c = color(s.variable.variableId);
      if (!c || sameColor(c, s.color)) return s;
      any = true;
      return { ...s, color: c };
    });
    if (!any) return p;
    changed = true;
    return { ...p, stops };
  });
  return changed ? out : undefined;
}

/**
 * Gebundene Effektwerte neu auflösen: Schattenfarbe über `color`, Zahlen (Unschärfe, Ausbreitung, Versatz) über
 * `number` – ohne `number` nur die Farben (Mode-Wechsel an Ebenen). undefined: nichts geändert.
 */
export function effectsWithVariables(list: Effect[] | undefined, color: (id: string) => Color | undefined, number?: (id: string) => number | undefined): Effect[] | undefined {
  if (!list?.some((e) => "bindings" in e && e.bindings)) return undefined;
  let changed = false;
  const out = list.map((e) => {
    if (!("bindings" in e) || !e.bindings) return e;
    let next: Effect = e;
    for (const [f, id] of Object.entries(e.bindings) as [EffectField, string][]) {
      if (!id) continue;
      if (f === "color") {
        if (next.type !== "drop-shadow" && next.type !== "inner-shadow") continue;
        const c = color(id);
        if (c && !sameColor(c, next.color)) next = { ...next, color: c };
        continue;
      }
      const v = number?.(id);
      const cur = effectNumber(next, f);
      if (v === undefined || cur === undefined || Math.abs(cur - v) < 1e-6) continue;
      next = withEffectNumber(next, f, v);
    }
    if (next !== e) changed = true;
    return next;
  });
  return changed ? out : undefined;
}

/** Modes, die an einem Knoten gelten: die eigenen und die seiner Vorfahren (der nächste gewinnt), auch von der Seite */
export function inheritedModes(doc: MoqliDocument, id: string | null | undefined): ModeSelection {
  const chain: ModeSelection[] = [];
  for (let n = id ? doc.nodes[id] : undefined, i = 0; n && i < 256; n = n.parentId ? doc.nodes[n.parentId] : undefined, i++) if (n.variableModes) chain.push(n.variableModes);
  if (!chain.length) return NO_MODES;
  return Object.assign({}, ...chain.reverse()) as ModeSelection;
}
export const NO_MODES: ModeSelection = Object.freeze({}) as ModeSelection;

/** Mode-Auswahl eines Knotens bereinigen: nur vorhandene Collections und Modes; leer = undefined */
export function cleanVariableModes(doc: MoqliDocument, modes: ModeSelection | undefined): ModeSelection | undefined {
  if (!modes) return undefined;
  const out: ModeSelection = {};
  for (const [c, m] of Object.entries(modes)) if (selectableModes(doc, c).some((x) => x.id === m)) out[c] = m;
  return Object.keys(out).length ? out : undefined;
}

/** Collections mit mehreren Modes, die gebundene Farben in der Datei tatsächlich steuern (inkl. Alias-Ketten). */
const modeCollectionCache = new WeakMap<MoqliDocument, string[]>();
const boundPaint = (list: Paint[] | undefined) => !!list?.some((p) => (p.type === "solid" ? !!p.variable : "stops" in p && p.stops.some((s) => s.variable)));
const boundEffect = (list: Effect[] | undefined) => !!list?.some((e) => "bindings" in e && !!e.bindings?.color);
const usesColorVariable = (n: Node | undefined) => !!n && (boundPaint(n.fills) || boundPaint(n.stroke?.paints) || boundEffect(n.effects) || !!n.component?.overrides.some((o) => boundPaint(o.props.fills) || boundPaint(o.props.stroke?.paints) || boundEffect(o.props.effects)));
/** gebundene Farbvariablen eines Knotens (Reihenfolge egal) – nur deren Änderung zählt für den Wert */
function colorVariableIds(n: Node | undefined): string {
  if (!usesColorVariable(n)) return "";
  const ids: string[] = [];
  const paints = (list: Paint[] | undefined) => { for (const p of list ?? []) { if (p.type === "solid") { if (p.variable) ids.push(p.variable.variableId); } else if ("stops" in p) for (const st of p.stops) if (st.variable) ids.push(st.variable.variableId); } };
  const effects = (list: Effect[] | undefined) => { for (const e of list ?? []) if ("bindings" in e && e.bindings?.color) ids.push(e.bindings.color); };
  paints(n!.fills); paints(n!.stroke?.paints); effects(n!.effects);
  for (const o of n!.component?.overrides ?? []) { paints(o.props.fills); paints(o.props.stroke?.paints); effects(o.props.effects); }
  return ids.sort().join("\n");
}

/**
 * Collections mit mehreren Modes, deren Farben in der Datei verwendet werden. Durchsucht alle Knoten – im Editor je
 * Stand gemerkt und über Änderungen hinweg wiederverwendet, die die gebundenen Farbvariablen nicht ändern (siehe lineage.ts;
 * z. B. Umbenennen oder Verschieben einer Ebene mit gebundener Farbe).
 * Ergebnis nicht verändern.
 */
export function colorModeCollections(doc: MoqliDocument): string[] {
  return derivedValue(modeCollectionCache, doc, scanColorModeCollections, { tables: ["variables", "variableCollections"], relevant: (a, b) => colorVariableIds(a) !== colorVariableIds(b) });
}

function scanColorModeCollections(doc: MoqliDocument): string[] {
  const used = new Set<string>();
  const seen = new Set<string>();
  const visit = (id: string) => {
    for (let i = 0, v = doc.variables[id]; v && i < 32; i++) {
      if (seen.has(v.id)) return;
      seen.add(v.id);
      used.add(v.collectionId);
      const next = Object.values(v.valuesByMode).map((x) => (x && typeof x === "object" && "alias" in x ? String((x as { alias: unknown }).alias) : undefined)).filter((x): x is string => !!x);
      for (const n of next.slice(1)) visit(n);
      v = next[0] ? doc.variables[next[0]] : undefined;
    }
  };
  const scan = (list: Paint[] | undefined) => {
    for (const p of list ?? []) {
      if (p.type === "solid") { if (p.variable) visit(p.variable.variableId); }
      else if ("stops" in p) for (const s of p.stops) if (s.variable) visit(s.variable.variableId);
    }
  };
  const scanEffects = (list: Effect[] | undefined) => { for (const e of list ?? []) if ("bindings" in e && e.bindings?.color) visit(e.bindings.color); };
  for (const n of Object.values(doc.nodes)) {
    scan(n.fills); scan(n.stroke?.paints); scanEffects(n.effects);
    for (const o of n.component?.overrides ?? []) { scan(o.props.fills); scan(o.props.stroke?.paints); scanEffects(o.props.effects); }
  }
  return [...used].filter((c) => selectableModes(doc, c).length > 1);
}
