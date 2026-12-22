/**
 * Variablentypen für Bewegung (Prototyp, später Motion): **Timing** (Dauer in ms) und **Easing** (Kurve als
 * cubic-bezier [x1, y1, x2, y2]). Übergänge im Prototyp binden Dauer und Kurve über `transition.bindings`; die Werte
 * stehen wie bei anderen Bindungen aufgelöst daneben (`duration` in Sekunden, `easing`), damit Player und Export
 * keine Variablenauflösung brauchen. `transitionBindingChanges` zieht sie nach, wenn sich Variablen ändern.
 */
import type { MoqliDocument, Node, NodeId, PrototypeAction, PrototypeTransition, Variable } from "./index.ts";
import { modeValue } from "./extended.ts";
import { computedValue, isExprValue } from "./computed.ts";
import { defaultModes } from "./variables.ts";
import type { ModeSelection } from "./modes.ts";
import type { VariableFilter } from "./affectedvars.ts";

export type Bezier = [number, number, number, number];

/** Standardkurven (CSS-Namen) mit deutscher Bezeichnung, in der Reihenfolge der Auswahl */
export const EASING_CURVES: { key: string; label: string; value: Bezier }[] = [
  { key: "linear", label: "Linear", value: [0, 0, 1, 1] },
  { key: "ease", label: "Sanft", value: [0.25, 0.1, 0.25, 1] },
  { key: "ease-in", label: "Beschleunigen", value: [0.42, 0, 1, 1] },
  { key: "ease-out", label: "Abbremsen", value: [0, 0, 0.58, 1] },
  { key: "ease-in-out", label: "Beschleunigen und abbremsen", value: [0.42, 0, 0.58, 1] },
];

/** Ist der Wert eine Kurve (vier Zahlen, x-Werte zwischen 0 und 1)? */
export function isBezier(v: unknown): v is Bezier {
  return Array.isArray(v) && v.length === 4 && v.every((x) => typeof x === "number" && Number.isFinite(x)) && v[0] >= 0 && v[0] <= 1 && v[2] >= 0 && v[2] <= 1;
}

const near = (a: Bezier, b: Bezier) => a.every((x, i) => Math.abs(x - b[i]!) < 1e-4);
const round = (x: number) => Math.round(x * 1000) / 1000;

/** Standardkurve zu einem Wert (oder undefined) */
export function easingCurve(b: Bezier): (typeof EASING_CURVES)[number] | undefined {
  return EASING_CURVES.find((c) => near(c.value, b));
}

/** Kurve als Text: Name einer Standardkurve, sonst `cubic-bezier(x1, y1, x2, y2)` */
export function formatEasing(b: Bezier): string {
  return easingCurve(b)?.key ?? `cubic-bezier(${b.map(round).join(", ")})`;
}

/** Kurve lesbar (deutscher Name der Standardkurve oder die vier Zahlen) */
export function easingLabel(b: Bezier): string {
  return easingCurve(b)?.label ?? b.map(round).join(", ");
}

/**
 * Kurve aus Text oder Token-Wert: CSS-Name („ease-out“), deutscher Name, `cubic-bezier(…)`, vier Zahlen mit Komma
 * oder Leerzeichen, ein Array oder ein Objekt `{ x1, y1, x2, y2 }`
 */
export function parseEasing(input: unknown): Bezier | undefined {
  if (isBezier(input)) return [...input] as Bezier;
  if (input && typeof input === "object" && !Array.isArray(input)) {
    const o = input as Record<string, unknown>;
    const arr = [o["x1"], o["y1"], o["x2"], o["y2"]];
    return isBezier(arr) ? (arr as Bezier) : undefined;
  }
  if (typeof input !== "string") return undefined;
  const s = input.trim().toLowerCase();
  const named = EASING_CURVES.find((c) => c.key === s || c.label.toLowerCase() === s);
  if (named) return [...named.value] as Bezier;
  const body = /^cubic-bezier\(([^)]*)\)$/.exec(s)?.[1] ?? s.replace(/^\[|\]$/g, "");
  const parts = body.split(/[\s,;]+/).filter(Boolean).map((x) => Number(x.replace(",", ".")));
  return parts.length === 4 && isBezier(parts) ? (parts as Bezier) : undefined;
}

/** Dauer aus Text oder Token-Wert in ms: „300“, „300ms“, „0.3s“, `{ value, unit }` */
export function parseTiming(input: unknown): number | undefined {
  if (typeof input === "number") return Number.isFinite(input) && input >= 0 ? input : undefined;
  if (input && typeof input === "object" && typeof (input as { value?: unknown }).value === "number") {
    const o = input as { value: number; unit?: unknown };
    const ms = o.unit === "s" ? o.value * 1000 : o.value;
    return ms >= 0 ? ms : undefined;
  }
  if (typeof input !== "string") return undefined;
  const m = /^(\d*[.,]?\d+)\s*(ms|s)?$/i.exec(input.trim());
  if (!m) return undefined;
  const n = Number(m[1]!.replace(",", "."));
  return m[2]?.toLowerCase() === "s" ? Math.round(n * 1000 * 1000) / 1000 : n;
}

/** Dauer lesbar („300 ms“) */
export const formatTiming = (ms: number) => `${round(ms)} ms`;

/** Rohwert einer Variable in den gewählten Modes (Alias-Ketten aufgelöst, Ausdrücke berechnet) */
function resolveRaw(doc: MoqliDocument, variableId: string, modes: ModeSelection): { v: Variable; value: unknown } | undefined {
  let v = doc.variables[variableId];
  for (let i = 0; v && i < 32; i++) {
    const chosen = modes[v.collectionId];
    const picked = chosen !== undefined ? modeValue(doc, v, chosen) : undefined;
    const m = doc.variableCollections[v.collectionId]?.defaultModeId ?? Object.keys(v.valuesByMode)[0];
    const val = picked !== undefined ? picked : m !== undefined ? v.valuesByMode[m] ?? Object.values(v.valuesByMode)[0] : undefined;
    if (val && typeof val === "object" && "alias" in val) { v = doc.variables[String((val as { alias: unknown }).alias)]; continue; }
    return { v, value: isExprValue(val) ? computedValue(doc, v, val, modes) : val };
  }
  return undefined;
}

/** Dauer einer Timing-Variable in ms (auch Zahlen-Variablen werden als ms gelesen) */
export function resolveVariableTiming(doc: MoqliDocument, variableId: string, modes: ModeSelection = defaultModes(doc)): number | undefined {
  const r = resolveRaw(doc, variableId, modes);
  return r && typeof r.value === "number" && Number.isFinite(r.value) ? Math.max(0, r.value) : undefined;
}

/** Kurve einer Easing-Variable */
export function resolveVariableEasing(doc: MoqliDocument, variableId: string, modes: ModeSelection = defaultModes(doc)): Bezier | undefined {
  const r = resolveRaw(doc, variableId, modes);
  return r && isBezier(r.value) ? r.value : undefined;
}

// ---- Übergänge im Prototyp ----

export type TransitionField = "duration" | "easing";

/**
 * Feld eines Übergangs an eine Variable binden (Wert wird übernommen) bzw. mit `undefined` lösen. Eine gebundene Kurve
 * ersetzt eine Feder.
 */
export function bindTransition(doc: MoqliDocument, t: PrototypeTransition, field: TransitionField, variableId: string | undefined): PrototypeTransition {
  const { bindings: old, ...rest } = t;
  const bindings = { ...(old ?? {}) };
  if (variableId) bindings[field] = variableId; else delete bindings[field];
  const next: PrototypeTransition = { ...rest, ...(Object.keys(bindings).length ? { bindings } : {}) };
  if (!variableId) return next;
  if (field === "duration") {
    const ms = resolveVariableTiming(doc, variableId);
    if (ms !== undefined) next.duration = ms / 1000;
  } else {
    const e = resolveVariableEasing(doc, variableId);
    if (e) { next.easing = e; delete next.spring; }
  }
  return next;
}

/** Übergang mit den aktuellen Werten seiner Variablen; `undefined`, wenn sich nichts ändert */
function syncTransition(t: PrototypeTransition, timing: (id: string) => number | undefined, easing: (id: string) => Bezier | undefined): PrototypeTransition | undefined {
  const b = t.bindings;
  if (!b) return undefined;
  let next: PrototypeTransition | undefined;
  if (b.duration) {
    const ms = timing(b.duration);
    if (ms !== undefined && Math.abs(ms / 1000 - t.duration) > 1e-9) next = { ...t, duration: ms / 1000 };
  }
  if (b.easing) {
    const e = easing(b.easing);
    if (e && (!t.easing || !near(e, t.easing) || t.spring)) { const { spring: _s, ...rest } = next ?? t; next = { ...rest, easing: e }; }
  }
  return next;
}

/** Aktionen (auch in Wenn/Sonst-Zweigen) mit geänderten Übergängen; `undefined`, wenn sich nichts ändert */
function mapActions(list: PrototypeAction[], f: (t: PrototypeTransition) => PrototypeTransition | undefined): PrototypeAction[] | undefined {
  let changed = false;
  const out = list.map((a) => {
    let next = a;
    const t = a.transition ? f(a.transition) : undefined;
    if (t) next = { ...next, transition: t };
    if (a.branches) {
      let any = false;
      const branches = a.branches.map((b) => { const acts = mapActions(b.actions, f); if (acts) { any = true; return { ...b, actions: acts }; } return b; });
      if (any) next = { ...next, branches };
    }
    if (next !== a) changed = true;
    return next;
  });
  return changed ? out : undefined;
}

/** Interaktionen eines Knotens mit geänderten Übergängen als Patch; `undefined`, wenn sich nichts ändert */
export function mapNodeTransitions(n: Node, f: (t: PrototypeTransition) => PrototypeTransition | undefined): Partial<Node> | undefined {
  const list = n.prototype?.interactions;
  if (!list?.length) return undefined;
  let changed = false;
  const interactions = list.map((i) => { const acts = mapActions(i.actions, f); if (acts) { changed = true; return { ...i, actions: acts }; } return i; });
  return changed ? { prototype: { ...n.prototype, interactions } } : undefined;
}

/** Knotenänderungen, damit gebundene Dauern und Kurven der Übergänge den aktuellen Variablenwerten (Standard-Modes) entsprechen; `vars`: nur diese Variablen */
export function transitionBindingChanges(doc: MoqliDocument, vars?: VariableFilter): Record<NodeId, Partial<Node>> {
  const modes = defaultModes(doc);
  const tc = new Map<string, number | undefined>(), ec = new Map<string, Bezier | undefined>();
  const timing = (id: string) => { if (!tc.has(id)) tc.set(id, vars && !vars(id) ? undefined : resolveVariableTiming(doc, id, modes)); return tc.get(id); };
  const easing = (id: string) => { if (!ec.has(id)) ec.set(id, vars && !vars(id) ? undefined : resolveVariableEasing(doc, id, modes)); return ec.get(id); };
  const out: Record<NodeId, Partial<Node>> = {};
  for (const n of Object.values(doc.nodes)) {
    const p = mapNodeTransitions(n, (t) => syncTransition(t, timing, easing));
    if (p) out[n.id] = p;
  }
  return out;
}

/** Variablen, an die Übergänge des Knotens gebunden sind */
export function transitionVariableIds(n: Node, out: string[] = []): string[] {
  const walk = (list: PrototypeAction[]) => {
    for (const a of list) {
      const b = a.transition?.bindings;
      if (b?.duration) out.push(b.duration);
      if (b?.easing) out.push(b.easing);
      for (const br of a.branches ?? []) walk(br.actions);
    }
  };
  for (const i of n.prototype?.interactions ?? []) walk(i.actions);
  return out;
}

/** Variablen in Übergangs-Bindungen umschreiben (Bibliothek, Ersatz); `undefined`, wenn keine gebunden sind */
export function mapTransitionVariables(n: Node, map: (id: string) => string): Partial<Node> | undefined {
  return mapNodeTransitions(n, (t) => {
    const b = t.bindings;
    if (!b) return undefined;
    return { ...t, bindings: { ...(b.duration ? { duration: map(b.duration) } : {}), ...(b.easing ? { easing: map(b.easing) } : {}) } };
  });
}
