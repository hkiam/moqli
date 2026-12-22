/**
 * Prototyp-Logik: Ausdrücke (Rechnen, Vergleichen, Verknüpfen, Text), Variablen setzen, Bedingungen, Modewechsel
 * und Federn als Verlauf. Zur Laufzeit hält der Player eigene Variablenwerte und Modes; `prototypeVariableDoc`
 * leitet daraus das gezeigte Dokument ab (gebundene Farben, Zahlen, Sichtbarkeit und Texte nachgezogen).
 *
 * Ausdrücke als Text: `{Zähler} + 1`, `{Warenkorb/Anzahl} > 0 && !{angemeldet}`, `"Hallo " + {Name}`.
 * Variablen stehen in geschweiften Klammern (Name, bei Mehrdeutigkeit „Collection/Name“).
 */
import type { Color, MoqliDocument, Node, NodeId, PrototypeAction, Variable } from "./index.ts";
import { defaultModes } from "./variables.ts";
import { modeValue } from "./extended.ts";
import { applyModes, type ModeSelection } from "./modes.ts";
import { numberBindingChanges } from "./bindings.ts";
import { booleanBindingChanges } from "./responsive.ts";
import { coerceToVariable, equal, evalExpr, isColor, num, truthy, valueText, type ProtoExpr, type ProtoOp, type ProtoValue } from "./expr.ts";
import { resolveAny } from "./computed.ts";
export { coerceToVariable, evalExpr, exprVariables, truthy, valueText, type ProtoExpr, type ProtoOp, type ProtoValue } from "./expr.ts";

// ---------- Federn ----------

export interface Spring { mass: number; stiffness: number; damping: number }

/** Feder aus Antwortzeit (s) und Dämpfungsverhältnis wie SwiftUI (`response`, `dampingFraction`) */
export function springFromResponse(response: number, dampingFraction: number, mass = 1): Spring {
  const k = Math.pow((2 * Math.PI) / Math.max(0.01, response), 2) * mass;
  return { mass, stiffness: Math.round(k * 10) / 10, damping: Math.round(4 * Math.PI * dampingFraction * mass / Math.max(0.01, response) * 100) / 100 };
}

/** Feder aus Steifigkeit und Dämpfungsverhältnis wie Material 3 / Jetpack Compose (`stiffness`, `dampingRatio`) */
export function springFromRatio(stiffness: number, dampingRatio: number, mass = 1): Spring {
  return { mass, stiffness, damping: Math.round(2 * dampingRatio * Math.sqrt(stiffness * mass) * 100) / 100 };
}

/** Feder-Voreinstellungen wie in Figma, dazu iOS (SwiftUI .smooth/.snappy/.bouncy) und Material 3 (Motion-Physik) */
export const SPRING_PRESETS = {
  gentle: { mass: 1, stiffness: 100, damping: 15 },
  quick: { mass: 1, stiffness: 300, damping: 20 },
  bouncy: { mass: 1, stiffness: 600, damping: 15 },
  slow: { mass: 1, stiffness: 80, damping: 20 },
  "ios-smooth": springFromResponse(0.5, 1),
  "ios-snappy": springFromResponse(0.5, 0.85),
  "ios-bouncy": springFromResponse(0.5, 0.7),
  "material-standard": springFromRatio(700, 0.9),
  "material-fast": springFromRatio(1400, 0.9),
  "material-expressive": springFromRatio(380, 0.8),
} satisfies Record<string, Spring>;

/** Verlaufskurven der Plattformen (cubic-bezier) */
export const EASING_PRESETS = {
  "ios-default": [0.25, 0.1, 0.25, 1],
  "material-standard": [0.2, 0, 0, 1],
  "material-emphasized-decelerate": [0.05, 0.7, 0.1, 1],
  "material-emphasized-accelerate": [0.3, 0, 0.8, 0.15],
} satisfies Record<string, [number, number, number, number]>;

/** Rastpunkte für Sheets wie iOS (.medium, .large) */
export const SHEET_DETENTS = { medium: 0.5, large: 0.92 } as const;

/** Verlauf einer Feder von 0 nach 1 (Fortschritt über die Zeit, überschwingt bei geringer Dämpfung) und ihre Dauer */
export function springEasing(s: Spring): { ease: (t: number) => number; duration: number } {
  const m = Math.max(0.1, s.mass), k = Math.max(1, s.stiffness), c = Math.max(0, s.damping);
  const w0 = Math.sqrt(k / m), zeta = c / (2 * Math.sqrt(k * m));
  const x = (t: number): number => {
    if (zeta < 1) {
      const wd = w0 * Math.sqrt(1 - zeta * zeta);
      return 1 - Math.exp(-zeta * w0 * t) * (Math.cos(wd * t) + ((zeta * w0) / wd) * Math.sin(wd * t));
    }
    if (zeta === 1) return 1 - Math.exp(-w0 * t) * (1 + w0 * t);
    const r1 = -w0 * (zeta - Math.sqrt(zeta * zeta - 1)), r2 = -w0 * (zeta + Math.sqrt(zeta * zeta - 1));
    return 1 - (r2 * Math.exp(r1 * t) - r1 * Math.exp(r2 * t)) / (r2 - r1);
  };
  // Dauer: bis die Auslenkung dauerhaft unter 0,1 % bleibt (höchstens 10 s)
  let duration = 10;
  const step = 1 / 120;
  let settled = 0;
  for (let t = 0; t < 10; t += step) {
    if (Math.abs(1 - x(t)) < 0.001) { if (!settled) settled = t; } else settled = 0;
    if (settled && t - settled > 0.1) { duration = settled; break; }
  }
  duration = Math.max(0.05, Math.round(duration * 1000) / 1000);
  return { ease: (p: number) => (p <= 0 ? 0 : p >= 1 ? 1 : x(p * duration)), duration };
}

// ---------- Ausdrücke ----------

export class ExprError extends Error {}

const PREC: Record<string, number> = { "||": 1, "&&": 2, "==": 3, "!=": 3, "<": 4, "<=": 4, ">": 4, ">=": 4, "+": 5, "-": 5, "*": 6, "/": 6 };

/** Variable über Namen finden (Name oder „Collection/Name“, ohne Groß-/Kleinschreibung) */
export function findVariableByName(doc: Pick<MoqliDocument, "variables" | "variableCollections">, name: string): Variable | undefined {
  const want = name.trim().toLowerCase();
  const all = Object.values(doc.variables);
  const full = (v: Variable) => `${doc.variableCollections[v.collectionId]?.name ?? ""}/${v.name}`.toLowerCase();
  return all.find((v) => v.id === name) ?? all.find((v) => full(v) === want) ?? all.find((v) => v.name.toLowerCase() === want);
}

/**
 * Ausdruck aus Text lesen. Erlaubt: Zahlen (auch „1,5“), Texte in "…" oder '…', true/false (wahr/falsch),
 * {Variable}, + - * /, Vergleiche, && || ! (auch „und“, „oder“, „nicht“) und Klammern.
 */
export function parseExpr(text: string, doc: Pick<MoqliDocument, "variables" | "variableCollections">): ProtoExpr {
  type Tok = { t: "num"; v: number } | { t: "str"; v: string } | { t: "var"; v: string } | { t: "op"; v: string } | { t: "bool"; v: boolean };
  const toks: Tok[] = [];
  let i = 0;
  while (i < text.length) {
    const c = text[i]!;
    if (/\s/.test(c)) { i++; continue; }
    if (/\d/.test(c) || (c === "." && /\d/.test(text[i + 1] ?? ""))) {
      const m = /^\d*(?:[.,]\d+)?/.exec(text.slice(i))![0];
      toks.push({ t: "num", v: Number(m.replace(",", ".")) });
      i += m.length;
      continue;
    }
    if (c === '"' || c === "'" || c === "„" || c === "“") {
      const close = c === "„" ? "“" : c;
      const j = text.indexOf(close, i + 1);
      if (j < 0) throw new ExprError("Text ohne schließendes Anführungszeichen");
      toks.push({ t: "str", v: text.slice(i + 1, j) });
      i = j + 1;
      continue;
    }
    if (c === "{") {
      const j = text.indexOf("}", i);
      if (j < 0) throw new ExprError("Variable ohne schließende Klammer }");
      const name = text.slice(i + 1, j);
      const v = findVariableByName(doc, name);
      if (!v) throw new ExprError(`Variable „${name}“ gibt es nicht`);
      toks.push({ t: "var", v: v.id });
      i = j + 1;
      continue;
    }
    const two = text.slice(i, i + 2);
    if (["==", "!=", "<=", ">=", "&&", "||"].includes(two)) { toks.push({ t: "op", v: two }); i += 2; continue; }
    if ("+-*/<>!()".includes(c)) { toks.push({ t: "op", v: c }); i++; continue; }
    if (c === "=") { toks.push({ t: "op", v: "==" }); i++; continue; }
    const word = /^[A-Za-zÄÖÜäöüß]+/.exec(text.slice(i))?.[0];
    if (word) {
      const w = word.toLowerCase();
      if (w === "true" || w === "wahr") toks.push({ t: "bool", v: true });
      else if (w === "false" || w === "falsch") toks.push({ t: "bool", v: false });
      else if (w === "und" || w === "and") toks.push({ t: "op", v: "&&" });
      else if (w === "oder" || w === "or") toks.push({ t: "op", v: "||" });
      else if (w === "nicht" || w === "not") toks.push({ t: "op", v: "!" });
      else throw new ExprError(`Unbekanntes Wort „${word}“ – Variablen in {…} schreiben, Texte in "…"`);
      i += word.length;
      continue;
    }
    throw new ExprError(`Unerwartetes Zeichen „${c}“`);
  }
  let p = 0;
  const peek = () => toks[p];
  const primary = (): ProtoExpr => {
    const t = toks[p++];
    if (!t) throw new ExprError("Ausdruck unvollständig");
    if (t.t === "num" || t.t === "str" || t.t === "bool") return { lit: t.v };
    if (t.t === "var") return { var: t.v };
    if (t.v === "(") { const e = binary(0); if (toks[p]?.v !== ")") throw new ExprError("Klammer ) fehlt"); p++; return e; }
    if (t.v === "!") return { op: "!", args: [primary()] };
    if (t.v === "-") { const e = primary(); return "lit" in e && typeof e.lit === "number" ? { lit: -e.lit } : { op: "neg", args: [e] }; }
    throw new ExprError(`Unerwartet: „${t.v}“`);
  };
  const binary = (min: number): ProtoExpr => {
    let left = primary();
    for (;;) {
      const t = peek();
      if (!t || t.t !== "op" || PREC[t.v] === undefined || PREC[t.v]! < min) break;
      p++;
      const right = binary(PREC[t.v]! + 1);
      left = { op: t.v as ProtoOp, args: [left, right] };
    }
    return left;
  };
  if (!toks.length) throw new ExprError("Ausdruck ist leer");
  const e = binary(0);
  if (p < toks.length) {
    const t = toks[p]!;
    const what = t.t === "var" ? `{${doc.variables[t.v]?.name ?? t.v}}` : t.t === "str" ? `"${t.v}"` : String(t.v);
    throw new ExprError(`Unerwartet: „${what}“ – fehlt ein Operator?`);
  }
  return e;
}

/** Ausdruck als Text (Gegenstück zu `parseExpr`) */
export function formatExpr(e: ProtoExpr, doc: Pick<MoqliDocument, "variables" | "variableCollections">, outer = 0): string {
  if ("lit" in e) return typeof e.lit === "string" ? JSON.stringify(e.lit) : isColor(e.lit) ? JSON.stringify(valueText(e.lit)) : String(e.lit);
  if ("var" in e) {
    const v = doc.variables[e.var];
    if (!v) return `{${e.var}}`;
    const dup = Object.values(doc.variables).filter((x) => x.name === v.name).length > 1;
    return `{${dup ? `${doc.variableCollections[v.collectionId]?.name ?? ""}/` : ""}${v.name}}`;
  }
  if (e.op === "!") return `!${formatExpr(e.args[0]!, doc, 9)}`;
  if (e.op === "neg") return `-${formatExpr(e.args[0]!, doc, 9)}`;
  const pr = PREC[e.op]!;
  const s = `${formatExpr(e.args[0]!, doc, pr)} ${e.op} ${formatExpr(e.args[1]!, doc, pr + 1)}`;
  return pr < outer ? `(${s})` : s;
}

// ---------- Laufzeit ----------

/** Wert einer Variable (beliebiger Typ) in den gewählten Modes, Alias-Ketten aufgelöst, berechnete Werte ausgewertet */
export function resolveVariableAny(doc: MoqliDocument, variableId: string, modes: ModeSelection = defaultModes(doc)): ProtoValue | undefined {
  return resolveAny(doc, variableId, modes);
}

/** Texte an Variablen gebundener Textebenen (`textVariable`), die vom aktuellen Inhalt abweichen */
export function textVariableChanges(doc: MoqliDocument, modes?: ModeSelection): Record<NodeId, string> {
  const out: Record<NodeId, string> = {};
  for (const n of Object.values(doc.nodes)) {
    if (!n.textVariable || !n.text) continue;
    const v = resolveVariableAny(doc, n.textVariable, modes);
    if (v === undefined) continue;
    const t = valueText(v);
    if (t !== n.text.characters) out[n.id] = t;
  }
  return out;
}

/**
 * Dokument mit Laufzeitwerten: Variablen bekommen ihren gesetzten Wert in allen Modes, gewählte Modes gelten;
 * gebundene Farben, Zahlen und Sichtbarkeit werden nachgezogen. Geänderte Texte kommen zurück (der Aufrufer setzt sie
 * neu; ohne Satz bleiben die alten Glyphen).
 */
export function prototypeVariableDoc(doc: MoqliDocument, values: ReadonlyMap<string, ProtoValue>, modes: ModeSelection): { doc: MoqliDocument; texts: Record<NodeId, string> } {
  if (!values.size && !Object.keys(modes).length) {
    // auch ohne gesetzte Werte: gebundene Texte zeigen den Wert der Variable
    const texts = textVariableChanges(doc);
    return { doc, texts };
  }
  let variables = doc.variables;
  if (values.size) {
    variables = { ...doc.variables };
    for (const [id, val] of values) {
      const v = variables[id];
      if (!v) continue;
      const coll = doc.variableCollections[v.collectionId];
      const ids = new Set([...(coll?.modes.map((m) => m.id) ?? []), ...Object.keys(v.valuesByMode)]);
      variables[id] = { ...v, valuesByMode: Object.fromEntries([...ids].map((m) => [m, val])) };
    }
  }
  const sel: ModeSelection = { ...defaultModes(doc), ...modes };
  let d: MoqliDocument = { ...doc, variables };
  d = applyModes(d, sel);
  const patches: Record<NodeId, Partial<Node>> = {};
  for (const [id, p] of Object.entries(numberBindingChanges(d, sel))) patches[id] = { ...patches[id], ...p };
  for (const [id, p] of Object.entries(booleanBindingChanges(d, sel))) patches[id] = { ...patches[id], ...p };
  if (Object.keys(patches).length) {
    const nodes = { ...d.nodes };
    for (const [id, p] of Object.entries(patches)) if (nodes[id]) nodes[id] = { ...nodes[id]!, ...p };
    d = { ...d, nodes };
  }
  return { doc: d, texts: textVariableChanges(d, sel) };
}

/**
 * Aktionen der Reihe nach auflösen: Bedingungen entscheiden mit den Werten zu diesem Zeitpunkt, „Variable setzen“
 * wirkt sofort auf die folgenden Bedingungen. Ergebnis: Aktionen ohne Bedingungen, Variablenwerte ausgerechnet.
 */
export function planActions(
  actions: PrototypeAction[], doc: Pick<MoqliDocument, "variables">,
  get: (variableId: string) => ProtoValue | undefined, depth = 0,
): { actions: PrototypeAction[]; values: Map<string, ProtoValue> } {
  const values = new Map<string, ProtoValue>();
  const read = (id: string) => (values.has(id) ? values.get(id) : get(id));
  const out: PrototypeAction[] = [];
  for (const a of actions) {
    if (a.type === "conditional") {
      if (depth > 8) continue;
      const branch = (a.branches ?? []).find((b) => !b.condition || truthy(evalExpr(b.condition, read)));
      if (!branch) continue;
      const sub = planActions(branch.actions, doc, read, depth + 1);
      for (const [k, v] of sub.values) values.set(k, v);
      out.push(...sub.actions);
    } else if (a.type === "set-variable") {
      const v = a.variableId ? doc.variables[a.variableId] : undefined;
      if (!v || !a.value) continue;
      const val = coerceToVariable(v, evalExpr(a.value, read));
      values.set(v.id, val);
      out.push({ ...a, value: { lit: val } });
    } else out.push(a);
  }
  return { actions: out, values };
}
