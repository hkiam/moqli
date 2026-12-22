/**
 * Ausdrücke ohne Abhängigkeiten: Werte, Rechnen, Vergleichen, Verknüpfen, Text. Gemeinsam genutzt von der
 * Prototyp-Logik (`protovars.ts`) und berechneten Variablenwerten (`computed.ts`).
 */
import type { Color, Variable } from "./index.ts";

export type ProtoValue = string | number | boolean | Color;
export type ProtoOp = "+" | "-" | "*" | "/" | "==" | "!=" | "<" | "<=" | ">" | ">=" | "&&" | "||" | "!" | "neg";
export type ProtoExpr =
  | { lit: ProtoValue }
  | { var: string }
  | { op: ProtoOp; args: ProtoExpr[] };

export const isColor = (v: unknown): v is Color => !!v && typeof v === "object" && "r" in v && "g" in v && "b" in v;
export const num = (v: ProtoValue | undefined): number => (typeof v === "number" ? v : typeof v === "boolean" ? Number(v) : typeof v === "string" ? (Number(v.replace(",", ".")) || 0) : 0);
export const truthy = (v: ProtoValue | undefined): boolean => (typeof v === "string" ? v !== "" && v !== "false" && v !== "0" : typeof v === "number" ? v !== 0 : !!v);

/** Wert als Text (für gebundene Texte): Zahlen ohne überflüssige Nachkommastellen */
export function valueText(v: ProtoValue | undefined): string {
  if (v === undefined) return "";
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : String(Math.round(v * 100) / 100);
  if (typeof v === "boolean") return v ? "true" : "false";
  if (isColor(v)) return `#${[v.r, v.g, v.b].map((x) => Math.round(x * 255).toString(16).padStart(2, "0")).join("")}`;
  return v;
}

export const equal = (a: ProtoValue | undefined, b: ProtoValue | undefined): boolean => {
  if (isColor(a) && isColor(b)) return Math.abs(a.r - b.r) < 1e-3 && Math.abs(a.g - b.g) < 1e-3 && Math.abs(a.b - b.b) < 1e-3 && Math.abs(a.a - b.a) < 1e-3;
  if (typeof a === "number" || typeof b === "number") {
    if (typeof a === typeof b) return a === b;
    const s = typeof a === "number" ? b : a;
    return typeof s === "string" && s.trim() !== "" && Number.isFinite(Number(s.replace(",", "."))) && num(a) === num(b);
  }
  if (typeof a === "boolean" || typeof b === "boolean") return truthy(a) === truthy(b);
  return a === b;
};

/** Ausdruck auswerten; `get` liefert den aktuellen Wert einer Variable */
export function evalExpr(e: ProtoExpr, get: (variableId: string) => ProtoValue | undefined): ProtoValue {
  if ("lit" in e) return e.lit;
  if ("var" in e) return get(e.var) ?? "";
  const a = e.args.map((x) => () => evalExpr(x, get));
  switch (e.op) {
    case "+": {
      const x = a[0]!(), y = a[1]!();
      return typeof x === "string" || typeof y === "string" ? valueText(x) + valueText(y) : num(x) + num(y);
    }
    case "-": return num(a[0]!()) - num(a[1]!());
    case "*": return num(a[0]!()) * num(a[1]!());
    case "/": { const d = num(a[1]!()); return d === 0 ? 0 : num(a[0]!()) / d; }
    case "==": return equal(a[0]!(), a[1]!());
    case "!=": return !equal(a[0]!(), a[1]!());
    case "<": return num(a[0]!()) < num(a[1]!());
    case "<=": return num(a[0]!()) <= num(a[1]!());
    case ">": return num(a[0]!()) > num(a[1]!());
    case ">=": return num(a[0]!()) >= num(a[1]!());
    case "&&": return truthy(a[0]!()) && truthy(a[1]!());
    case "||": return truthy(a[0]!()) || truthy(a[1]!());
    case "!": return !truthy(a[0]!());
    case "neg": return -num(a[0]!());
  }
}

/** Variablen, auf die ein Ausdruck verweist */
export function exprVariables(e: ProtoExpr | undefined, out = new Set<string>()): Set<string> {
  if (!e) return out;
  if ("var" in e) out.add(e.var);
  else if ("op" in e) for (const x of e.args) exprVariables(x, out);
  return out;
}

/** Wert passend zum Typ der Variable (z. B. Text „3“ für eine Zahl → 3) */
export function coerceToVariable(v: Variable, value: ProtoValue): ProtoValue {
  if (v.type === "number" || v.type === "timing") return num(value);
  if (v.type === "boolean") return truthy(value);
  if (v.type === "string") return valueText(value);
  return isColor(value) ? value : value;
}


/** Variablen-IDs in einem Ausdruck ersetzen (z. B. beim Übernehmen aus einer Bibliothek) */
export function mapExprVariables(e: ProtoExpr, f: (id: string) => string): ProtoExpr {
  if ("lit" in e) return e;
  if ("var" in e) return { var: f(e.var) };
  return { op: e.op, args: e.args.map((x) => mapExprVariables(x, f)) };
}
