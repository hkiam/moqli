/**
 * Verwendung von Variablen (Aufräumen unbenutzter Variablen): alle Stellen, an denen Knoten, Stile und andere
 * Variablen auf eine Variable verweisen, und daraus die Variablen, die nirgends – auch nicht über Aliase oder
 * Ausdrücke einer benutzten Variable – gebraucht werden. Reine Rechnung; der Server zählt Seite für Seite und
 * ergänzt bei Bibliotheken die Nutzung in den nutzenden Dateien.
 */
import type { Effect, MoqliDocument, Node, Paint, PrototypeAction, PrototypeInteraction, Style } from "./index.ts";
import { boundVariableIds } from "./bindings.ts";
import { exprVariables, type ProtoExpr } from "./expr.ts";

const solidVars = (ps: Paint[] | undefined, out: string[]) => { for (const p of ps ?? []) if (p.type === "solid" && p.variable) out.push(p.variable.variableId); };
const stopVars = (ps: Paint[] | undefined, out: string[]) => { for (const p of ps ?? []) if ("stops" in p) for (const s of p.stops) if (s.variable) out.push(s.variable.variableId); };
const effectVars = (es: Effect[] | undefined, out: string[]) => { for (const e of es ?? []) for (const id of Object.values((e as { bindings?: Record<string, string | undefined> }).bindings ?? {})) if (id) out.push(id); };

function actionVars(list: PrototypeAction[] | undefined, out: string[]) {
  for (const a of list ?? []) {
    if (a.variableId) out.push(a.variableId);
    for (const id of exprVariables(a.value as ProtoExpr | undefined)) out.push(id);
    for (const b of a.branches ?? []) { for (const id of exprVariables(b.condition as ProtoExpr | undefined)) out.push(id); actionVars(b.actions, out); }
  }
}
const interactionVars = (list: PrototypeInteraction[] | undefined, out: string[]) => { for (const i of list ?? []) actionVars(i.actions, out); };

/**
 * Alle Variablen, auf die ein Knoten verweist (mit Wiederholungen): gebundene Felder, Farbfüllungen und Konturen, Farben
 * in Textabschnitten, Verläufe und Effekte, Prototyp-Aktionen (Variable setzen, Bedingungen) – auch in Overrides.
 */
export function nodeVariableUses(n: Node): string[] {
  const out = boundVariableIds(n);
  solidVars(n.fills, out); solidVars(n.stroke?.paints, out);
  for (const r of n.text?.runs ?? []) { solidVars(r.fills, out); stopVars(r.fills, out); }
  interactionVars(n.prototype?.interactions, out);
  for (const o of n.component?.overrides ?? []) {
    solidVars(o.props.fills, out); solidVars(o.props.stroke?.paints, out);
    for (const r of o.props.text?.runs ?? []) { solidVars(r.fills, out); stopVars(r.fills, out); }
    interactionVars(o.props.prototype?.interactions, out);
  }
  return out;
}

/** Variablen, auf die ein Stil verweist (Farben, Verläufe, Effekte) */
export function styleVariableRefs(s: Style): string[] {
  const out: string[] = [];
  solidVars(s.paints, out); stopVars(s.paints, out); effectVars(s.effects, out);
  return out;
}

/** Variablen, auf die eine Variable in ihren Werten verweist (Alias, Ausdruck) bzw. die sie als Ersatz nennt */
export function variableValueRefs(v: MoqliDocument["variables"][string]): string[] {
  const out: string[] = [];
  for (const val of Object.values(v.valuesByMode)) {
    if (!val || typeof val !== "object") continue;
    if ("alias" in val && typeof (val as { alias: unknown }).alias === "string") out.push((val as { alias: string }).alias);
    if ("expr" in val) for (const id of exprVariables((val as { expr: ProtoExpr }).expr)) out.push(id);
  }
  return out;
}

/** Zählung je Variable */
export interface VariableUseCounts {
  /** Ebenen (Knoten), die die Variable verwenden – je Ebene einmal */
  nodes: number;
  /** Stile, die sie verwenden (IDs) */
  styles: string[];
  /** Variablen, die per Alias oder Ausdruck auf sie verweisen (IDs) */
  referencedBy: string[];
  /** Variablen, die sie als Ersatz nennen (veraltet → Ersatz) */
  replacementFor: string[];
}

/** Knoten zählen: je Variable die Zahl der Ebenen, die sie verwenden (je Ebene einmal) */
export function countNodeVariableUses(nodes: Iterable<Node>, into: Record<string, number> = {}): Record<string, number> {
  for (const n of nodes) for (const id of new Set(nodeVariableUses(n))) into[id] = (into[id] ?? 0) + 1;
  return into;
}

/** Verwendung aller Variablen des Kopfs aus den Knotenzählungen (`countNodeVariableUses`) plus Stilen und Variablen */
export function variableUsage(head: Pick<MoqliDocument, "variables" | "styles">, nodeCounts: Record<string, number>): Map<string, VariableUseCounts> {
  const out = new Map<string, VariableUseCounts>();
  const get = (id: string) => { let e = out.get(id); if (!e) out.set(id, (e = { nodes: 0, styles: [], referencedBy: [], replacementFor: [] })); return e; };
  for (const id of Object.keys(head.variables)) get(id).nodes = nodeCounts[id] ?? 0;
  for (const s of Object.values(head.styles ?? {})) for (const id of new Set(styleVariableRefs(s))) if (head.variables[id]) get(id).styles.push(s.id);
  for (const v of Object.values(head.variables)) {
    for (const id of new Set(variableValueRefs(v))) if (head.variables[id] && id !== v.id) get(id).referencedBy.push(v.id);
    const r = v.deprecated?.replacement;
    if (r && head.variables[r] && r !== v.id) get(r).replacementFor.push(v.id);
  }
  return out;
}

/**
 * Unbenutzte Variablen: weder von Ebenen noch Stilen noch außerhalb (`external`, z. B. nutzende Dateien einer Bibliothek)
 * verwendet und auch nicht über Alias oder Ausdruck einer benutzten Variable erreichbar. Ersatzangaben veralteter
 * Variablen halten ihr Ziel nur, solange die veraltete Variable selbst benutzt ist.
 */
export function unusedVariables(head: Pick<MoqliDocument, "variables">, usage: Map<string, VariableUseCounts>, external: Record<string, number> = {}): Set<string> {
  const used = new Set<string>();
  const stack: string[] = [];
  const mark = (id: string) => { if (!used.has(id) && head.variables[id]) { used.add(id); stack.push(id); } };
  for (const [id, u] of usage) if (u.nodes > 0 || u.styles.length > 0 || (external[id] ?? 0) > 0) mark(id);
  while (stack.length) {
    const v = head.variables[stack.pop()!]!;
    for (const id of variableValueRefs(v)) mark(id);
    if (v.deprecated?.replacement) mark(v.deprecated.replacement);
  }
  return new Set(Object.keys(head.variables).filter((id) => !used.has(id)));
}
