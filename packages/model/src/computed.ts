/**
 * Berechnete Variablenwerte: Statt eines festen Werts oder Alias steht im Mode ein Ausdruck `{ expr }`, z. B.
 * `{Abstand/Basis} * 2`, `{Vorname} + " " + {Nachname}` oder `{Anzahl} > 0`. Ausgewertet wird in denselben Modes
 * wie die Variable selbst; das Ergebnis wird an den Typ der Variable angepasst. Zirkelbezüge ergeben keinen Wert.
 */
import type { MoqliDocument, Variable } from "./index.ts";
import { modeValue } from "./extended.ts";
import { coerceToVariable, evalExpr, exprVariables, isColor, mapExprVariables, type ProtoExpr, type ProtoValue } from "./expr.ts";

export interface ExprValue { expr: ProtoExpr }
export const isExprValue = (v: unknown): v is ExprValue => !!v && typeof v === "object" && "expr" in v;

/** Gerade ausgewertete Variablen (Schutz vor Zirkelbezügen) */
const computing = new Set<string>();

/** Ausdruck einer Variable auswerten; `get` löst die Variablen im Ausdruck auf */
export function computeVariable(v: Variable, e: ProtoExpr, get: (variableId: string) => ProtoValue | undefined): ProtoValue | undefined {
  if (computing.has(v.id)) return undefined;
  computing.add(v.id);
  try {
    let missing = false;
    const value = evalExpr(e, (id) => { const x = get(id); if (x === undefined) missing = true; return x; });
    return missing ? undefined : coerceToVariable(v, value);
  } finally {
    computing.delete(v.id);
  }
}

/** Gewählter Wert einer Variable (Mode aus `modes`, sonst Standard-Mode der Collection) */
function rawValue(doc: MoqliDocument, v: Variable, modes: Record<string, string>): unknown {
  const chosen = modes[v.collectionId];
  const picked = chosen !== undefined ? modeValue(doc, v, chosen) : undefined;
  const m = doc.variableCollections[v.collectionId]?.defaultModeId ?? Object.keys(v.valuesByMode)[0];
  return picked !== undefined ? picked : m !== undefined ? v.valuesByMode[m] : undefined;
}

/** Wert einer Variable (beliebiger Typ) in den gewählten Modes: Alias-Ketten aufgelöst, Ausdrücke berechnet */
export function resolveAny(doc: MoqliDocument, variableId: string, modes: Record<string, string>): ProtoValue | undefined {
  let v: Variable | undefined = doc.variables[variableId];
  for (let i = 0; v && i < 32; i++) {
    const val = rawValue(doc, v, modes);
    if (val && typeof val === "object" && "alias" in val) { v = doc.variables[String((val as { alias: unknown }).alias)]; continue; }
    if (isExprValue(val)) return computeVariable(v, val.expr, (id) => resolveAny(doc, id, modes));
    return typeof val === "string" || typeof val === "number" || typeof val === "boolean" || isColor(val) ? val : undefined;
  }
  return undefined;
}

/** Wert eines berechneten Modes (für Resolver, die Alias-Ketten selbst gehen) */
export function computedValue(doc: MoqliDocument, v: Variable, val: ExprValue, modes: Record<string, string>): ProtoValue | undefined {
  return computeVariable(v, val.expr, (id) => resolveAny(doc, id, modes));
}

/** Variablen, von denen ein Wert abhängt (direkt im Ausdruck) */
export function exprDependencies(val: unknown): Set<string> {
  return isExprValue(val) ? exprVariables(val.expr) : new Set();
}

/** Würde der Ausdruck einen Zirkelbezug erzeugen (Variable hängt über Ausdrücke oder Aliase von sich selbst ab)? */
export function createsCycle(doc: MoqliDocument, variableId: string, e: ProtoExpr): boolean {
  const seen = new Set<string>();
  const stack = [...exprVariables(e)];
  while (stack.length) {
    const id = stack.pop()!;
    if (id === variableId) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    const v = doc.variables[id];
    if (!v) continue;
    for (const val of Object.values(v.valuesByMode)) {
      if (val && typeof val === "object" && "alias" in val) stack.push(String((val as { alias: unknown }).alias));
      for (const d of exprDependencies(val)) stack.push(d);
    }
  }
  return false;
}

/** Variablen eines Werts abbilden: Alias-Ziel bzw. alle Variablen im Ausdruck; sonst unverändert */
export function mapValueVariables(val: unknown, f: (id: string) => string): unknown {
  if (val && typeof val === "object" && "alias" in val) return { alias: f(String((val as { alias: unknown }).alias)) };
  if (isExprValue(val)) return { expr: mapExprVariables(val.expr, f) };
  return val;
}

/** Variablen, auf die ein Wert verweist (Alias-Ziel oder Variablen im Ausdruck) */
export function valueReferences(val: unknown): string[] {
  if (val && typeof val === "object" && "alias" in val) return [String((val as { alias: unknown }).alias)];
  return [...exprDependencies(val)];
}
