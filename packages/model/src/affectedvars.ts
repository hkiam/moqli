/**
 * Bindungs-Folgen nur für betroffene Variablen (docs/19, Strang Y; Entscheidung 27.11.2026). Moqli speichert an
 * Variablen gebundene Werte aufgelöst am Knoten. Ändert sich eine Variable, ziehen nur die Knoten nach, die an eine
 * tatsächlich geänderte Variable gebunden sind – wie in Figma. Abweichende Werte anderer Bindungen (Altbestand) bleiben
 * unangetastet; dafür gibt es den ausdrücklichen Abgleich „Gebundene Werte abgleichen“ (`staleBindings`).
 *
 * Betroffen ist eine Variable, wenn
 *   - ihr Wert sich geändert hat (Werte je Mode, Typ, Collection) bzw. sie angelegt oder gelöscht wurde,
 *   - sich ihre Collection so geändert hat, dass Werte anders aufgelöst werden (Modes, Standard-Mode, Erweiterung samt
 *     überschriebener Werte; auch eine Erweiterung betrifft die Variablen ihrer Eltern-Collection),
 *   - sie (über Aliase oder berechnete Werte, transitiv) auf eine betroffene Variable verweist.
 * Namen, Beschreibungen, Scopes, Code-Syntax, Reihenfolge und Breakpoints ändern keine aufgelösten Werte.
 */
import type { MoqliDocument, Node, Paint, Variable, VariableCollection } from "./index.ts";
import { boundVariableIds } from "./bindings.ts";
import { valueReferences } from "./computed.ts";

/** Nur diese Variablen nachziehen; fehlt der Filter, gelten alle (ausdrücklicher Abgleich) */
export type VariableFilter = (variableId: string) => boolean;

type Tables = Pick<MoqliDocument, "variables" | "variableCollections">;

export interface VariableChange {
  /** geänderte, neue bzw. gelöschte Variablen */
  variables?: Iterable<string>;
  /** geänderte, neue bzw. gelöschte Collections */
  collections?: Iterable<string>;
}

const valueKey = (v: Variable | undefined) => (v ? JSON.stringify([v.type, v.collectionId, v.valuesByMode]) : "");
const collectionKey = (c: VariableCollection | undefined) =>
  (c ? JSON.stringify([c.modes.map((m) => [m.id, m.parentModeId ?? null]), c.defaultModeId ?? null, c.extends ?? null, c.overrides ?? null]) : "");

/**
 * Welche Variablen und Collections sich zwischen zwei Ständen so geändert haben, dass sich aufgelöste Werte ändern
 * können (nur die Kandidaten `ids`, sonst alle Einträge beider Stände).
 */
export function changedVariableEntries(before: Tables, after: Tables, ids: VariableChange = {}): { variables: string[]; collections: string[] } {
  const vIds = ids.variables ? new Set(ids.variables) : new Set([...Object.keys(before.variables), ...Object.keys(after.variables)]);
  const cIds = ids.collections ? new Set(ids.collections) : new Set([...Object.keys(before.variableCollections), ...Object.keys(after.variableCollections)]);
  return {
    variables: [...vIds].filter((id) => valueKey(before.variables[id]) !== valueKey(after.variables[id])),
    collections: [...cIds].filter((id) => collectionKey(before.variableCollections[id]) !== collectionKey(after.variableCollections[id])),
  };
}

/** Betroffene Variablen (siehe Dateikopf) im Stand `doc` nach der Änderung */
export function affectedVariables(doc: Tables, changed: VariableChange): Set<string> {
  const out = new Set<string>(changed.variables ?? []);
  const cols = new Set<string>();
  for (const id of changed.collections ?? []) {
    // Erweiterungen überschreiben Werte der Eltern: deren Variablen sind mit betroffen
    for (let c: string | undefined = id, i = 0; c && !cols.has(c) && i < 16; i++) { cols.add(c); c = doc.variableCollections[c]?.extends; }
  }
  if (cols.size) for (const v of Object.values(doc.variables)) if (cols.has(v.collectionId)) out.add(v.id);
  if (!out.size) return out;
  // Rückwärtsverweise: wer verweist (Alias, Ausdruck; auch in Werten von Erweiterungen) auf wen
  const users = new Map<string, string[]>();
  const add = (from: string, val: unknown) => { for (const to of valueReferences(val)) { const l = users.get(to); if (l) l.push(from); else users.set(to, [from]); } };
  for (const v of Object.values(doc.variables)) for (const val of Object.values(v.valuesByMode)) add(v.id, val);
  for (const c of Object.values(doc.variableCollections)) for (const [vid, byMode] of Object.entries(c.overrides ?? {})) for (const val of Object.values(byMode ?? {})) add(vid, val);
  const stack = [...out];
  while (stack.length) {
    const id = stack.pop()!;
    for (const u of users.get(id) ?? []) if (!out.has(u)) { out.add(u); stack.push(u); }
  }
  return out;
}

/** Filter für die Bindungs-Folgen einer Änderung (`affectedVariables`) */
export function affectedFilter(doc: Tables, changed: VariableChange): VariableFilter {
  const set = affectedVariables(doc, changed);
  return (id) => set.has(id);
}

/** Filter der Bindungs-Folgen zwischen zwei Ständen (Kandidaten `ids`, sonst alle Einträge) */
export function variableChangeFilter(before: Tables, after: Tables, ids: VariableChange = {}): VariableFilter {
  return affectedFilter(after, changedVariableEntries(before, after, ids));
}

const solidVariables = (list: Paint[] | undefined, out: string[]) => { for (const p of list ?? []) if (p.type === "solid" && p.variable) out.push(p.variable.variableId); };

/**
 * Alle Variablen, an die ein Knoten gebunden ist: Felder, Sichtbarkeit, Text, Effekte, Übergänge, Farben (flächig
 * und Verläufe) – auch in Overrides von Instanzen
 */
export function nodeVariableRefs(n: Node): string[] {
  const out = boundVariableIds(n);
  solidVariables(n.fills, out);
  solidVariables(n.stroke?.paints, out);
  for (const o of n.component?.overrides ?? []) { solidVariables(o.props.fills, out); solidVariables(o.props.stroke?.paints, out); }
  return out;
}

/** Ist der Knoten an eine der Variablen gebunden? Ohne Filter: an irgendeine */
export function boundToVariables(n: Node, vars?: VariableFilter): boolean {
  const refs = nodeVariableRefs(n);
  return vars ? refs.some(vars) : refs.length > 0;
}
