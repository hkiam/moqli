/**
 * Reine Logik der Variablen-Vollbildansicht (VariablesDialog.tsx): Typen und Startwerte, „Variable anlegen“ samt
 * Collection bei Bedarf (B9), Gruppen aus Namen mit „/“ (anlegen, umbenennen, verschieben, auflösen), Duplizieren,
 * Sortieren per Ziehen mit Bruchindex (`position`), Modes umsortieren, Mehrfachauswahl (⇧/⌘-Klick) und Suche über
 * alle Collections. Alle Funktionen liefern nur die zu schreibenden Einträge; geschrieben wird in einem Schritt.
 */
import { between, betweenN, compareByPosition, groupedVariables, type MoqliDocument, type Variable, type VariableCollection } from "@moqli/model";
import { foldSearch } from "./bindpick.ts";

export type VarType = Variable["type"];

export const TYPE_LABEL: Record<VarType, string> = { color: "Farbe", number: "Zahl", string: "Text", boolean: "Wahrheitswert", timing: "Timing", easing: "Easing" };
/** Reihenfolge im Menü „Variable anlegen“ */
export const TYPE_ORDER: VarType[] = ["color", "number", "string", "boolean", "timing", "easing"];
export const DEFAULT_VALUE: Record<VarType, unknown> = { color: { r: 0, g: 0, b: 0, a: 1 }, number: 0, string: "", boolean: false, timing: 300, easing: [0, 0, 0.58, 1] };
/** Vorschlag für den Namen neuer Variablen (ohne Nummer) */
const NAME_STEM: Record<VarType, string> = { color: "farbe", number: "zahl", string: "text", boolean: "schalter", timing: "dauer", easing: "kurve" };

export interface VarWrite {
  variables?: Record<string, Variable | undefined>;
  collections?: Record<string, VariableCollection | undefined>;
}

/** Letzter Teil eines Namens (ohne Gruppen) */
export const leafOf = (name: string) => name.slice(name.lastIndexOf("/") + 1);
/** Gruppenpfad eines Namens („a/b/c“ → „a/b“) */
export const groupOf = (name: string) => { const i = name.lastIndexOf("/"); return i < 0 ? "" : name.slice(0, i); };
const join = (group: string, leaf: string) => (group ? `${group}/${leaf}` : leaf);
const inGroup = (name: string, group: string) => !group || name === group || name.startsWith(`${group}/`);

/** Variablen einer Collection in Tabellen-Reihenfolge (ohne Gruppe zuerst, dann je Gruppe) */
export function collectionVariables(doc: MoqliDocument, collectionId: string): Variable[] {
  return groupedVariables(Object.values(doc.variables).filter((v) => v.collectionId === collectionId).sort(compareByPosition));
}

/** Freier Name in der Collection: „name“, sonst „name 2“, „name 3“ … (Groß-/Kleinschreibung egal) */
export function uniqueName(taken: Iterable<string>, wanted: string): string {
  const set = new Set([...taken].map((n) => n.toLowerCase()));
  if (!set.has(wanted.toLowerCase())) return wanted;
  const m = /^(.*?)(?: (\d+))?$/.exec(wanted)!;
  for (let i = Number(m[2] ?? 1) + 1; ; i++) { const n = `${m[1]} ${i}`; if (!set.has(n.toLowerCase())) return n; }
}

/** Eigene, bearbeitbare Collection (keine Bibliothek, keine Kopie, keine Erweiterung) */
export const ownCollection = (c: VariableCollection | undefined) => !!c && !c.library && !c.sourceLibrary && !c.extends;

/**
 * „Variable anlegen“: in der gewählten Collection (und Gruppe), sonst in der ersten eigenen; gibt es keine, wird
 * „Collection 1“ mit einem Mode angelegt (B9). Neue Variablen kommen ans Ende ihrer Gruppe.
 */
export function createVariable(doc: MoqliDocument, type: VarType, opts: { collectionId?: string | undefined; group?: string | undefined; newId(): string }): { write: VarWrite; id: string; collectionId: string } {
  const write: VarWrite = {};
  let col = opts.collectionId && ownCollection(doc.variableCollections[opts.collectionId]) ? doc.variableCollections[opts.collectionId] : undefined;
  col ??= Object.values(doc.variableCollections).filter(ownCollection).sort(compareByPosition)[0];
  if (!col) {
    const id = `vc:${opts.newId()}`, mode = `vm:${opts.newId()}`;
    col = { id, name: uniqueName(Object.values(doc.variableCollections).map((c) => c.name), "Collection 1"), modes: [{ id: mode, name: "Mode 1" }], defaultModeId: mode };
    write.collections = { [id]: col };
  }
  const list = collectionVariables(doc, col.id);
  const group = col.id === opts.collectionId ? opts.group ?? "" : "";
  const name = uniqueName(list.map((v) => v.name), join(group, `${NAME_STEM[type]}-${list.filter((v) => v.type === type).length + 1}`));
  // ans Ende der Gruppe: hinter die letzte Variable der Gruppe (bzw. ans Ende der Collection)
  const inG = list.filter((v) => groupOf(v.name) === group);
  const after = inG.at(-1) ?? list.at(-1);
  const ordered = Object.values(doc.variables).filter((v) => v.collectionId === col.id).sort(compareByPosition);
  const write2 = positionsFor(ordered, after ? ordered.indexOf(after) + 1 : ordered.length, 1);
  const id = `v:${opts.newId()}`;
  const v: Variable = { id, name, collectionId: col.id, type, valuesByMode: Object.fromEntries(col.modes.map((m) => [m.id, structuredClone(DEFAULT_VALUE[type])])), position: write2.keys[0]! };
  write.variables = { ...write2.fixed, [id]: v };
  return { write, id, collectionId: col.id };
}

/**
 * `n` neue Positionen an Index `at` einer nach Position sortierten Liste. Fehlen Positionen (Import ohne Figma-Folge),
 * bekommt die ganze Liste zuerst fortlaufende Schlüssel (`fixed`).
 */
export function positionsFor(ordered: Variable[], at: number, n: number): { keys: string[]; fixed: Record<string, Variable> } {
  const fixed: Record<string, Variable> = {};
  let list = ordered;
  const sorted = ordered.every((v, i) => v.position !== undefined && (i === 0 || ordered[i - 1]!.position! < v.position));
  if (!sorted) {
    const keys = betweenN(null, null, ordered.length);
    list = ordered.map((v, i) => { const nv = { ...v, position: keys[i]! }; fixed[v.id] = nv; return nv; });
  }
  const before = at > 0 ? list[at - 1]!.position! : null, next = at < list.length ? list[at]!.position! : null;
  return { keys: betweenN(before, next, n), fixed };
}

/**
 * Variablen verschieben (Ziehen): `ids` kommen vor `beforeId` (null = ans Ende von `group`) und in dessen Gruppe
 * (Name wird angepasst, falls sie aus einer anderen Gruppe kommen). Reihenfolge der gezogenen bleibt erhalten.
 */
export function moveVariables(doc: MoqliDocument, ids: string[], target: { beforeId: string | null; group?: string }): Record<string, Variable> {
  const first = doc.variables[ids[0] ?? ""];
  if (!first) return {};
  const colId = first.collectionId;
  const table = collectionVariables(doc, colId);
  const moving = table.filter((v) => ids.includes(v.id));
  if (!moving.length) return {};
  const before = target.beforeId ? doc.variables[target.beforeId] : undefined;
  if (before && ids.includes(before.id)) return {};
  const group = before ? groupOf(before.name) : target.group ?? "";
  // Ziel in Positionsreihenfolge (ohne die gezogenen): vor `before` bzw. hinter die letzte der Gruppe
  const rest = Object.values(doc.variables).filter((v) => v.collectionId === colId && !ids.includes(v.id)).sort(compareByPosition);
  let at: number;
  if (before) at = rest.findIndex((v) => v.id === before.id);
  else {
    const last = table.filter((v) => !ids.includes(v.id) && groupOf(v.name) === group).at(-1);
    at = last ? rest.findIndex((v) => v.id === last.id) + 1 : rest.length;
  }
  const { keys, fixed } = positionsFor(rest, at, moving.length);
  const out: Record<string, Variable> = { ...fixed };
  const names = new Set(table.filter((v) => !ids.includes(v.id)).map((v) => v.name));
  moving.forEach((v, i) => {
    const name = groupOf(v.name) === group ? v.name : uniqueName(names, join(group, leafOf(v.name)));
    names.add(name);
    out[v.id] = { ...v, name, position: keys[i]! };
  });
  return out;
}

/** Variablen in eine Gruppe verschieben („In Gruppe verschieben“); Reihenfolge bleibt, Namen werden eindeutig */
export function moveToGroup(doc: MoqliDocument, ids: string[], group: string): Record<string, Variable> {
  const out: Record<string, Variable> = {};
  const byCol = new Map<string, Variable[]>();
  for (const id of ids) { const v = doc.variables[id]; if (v) byCol.set(v.collectionId, [...(byCol.get(v.collectionId) ?? []), v]); }
  for (const [colId, list] of byCol) {
    const names = new Set(Object.values(doc.variables).filter((v) => v.collectionId === colId && !ids.includes(v.id)).map((v) => v.name));
    for (const v of list) {
      const name = groupOf(v.name) === group ? v.name : uniqueName(names, join(group, leafOf(v.name)));
      names.add(name);
      if (name !== v.name) out[v.id] = { ...v, name };
    }
  }
  return out;
}

/**
 * Gruppe umbenennen bzw. verschieben: Pfad `from` wird zu `to` (z. B. „Farbe/Alt“ → „Farbe/Neu“ oder „Basis/Alt“).
 * Leeres `to` löst die Gruppe auf (die Variablen rücken eine Ebene nach oben).
 */
export function renameGroup(doc: MoqliDocument, collectionId: string, from: string, to: string): Record<string, Variable> {
  const target = to.split("/").map((s) => s.trim()).filter(Boolean).join("/");
  if (target === from || (target && inGroup(target, from))) return {};
  const out: Record<string, Variable> = {};
  const all = Object.values(doc.variables).filter((v) => v.collectionId === collectionId);
  const moving = all.filter((v) => v.name.startsWith(`${from}/`));
  const names = new Set(all.filter((v) => !moving.includes(v)).map((v) => v.name));
  const parent = groupOf(from);
  for (const v of moving) {
    const rest = v.name.slice(from.length + 1);
    const name = uniqueName(names, target ? join(target, rest) : join(parent, rest));
    names.add(name);
    out[v.id] = { ...v, name };
  }
  return out;
}

/** Neue Gruppe mit den gewählten Variablen (in deren gemeinsamer Elterngruppe); gibt den Pfad zurück */
export function groupSelection(doc: MoqliDocument, ids: string[], name = "Neue Gruppe"): { path: string; variables: Record<string, Variable> } {
  const list = ids.map((id) => doc.variables[id]).filter((v): v is Variable => !!v);
  if (!list.length) return { path: "", variables: {} };
  // gemeinsamer Gruppenpfad
  let common = groupOf(list[0]!.name);
  for (const v of list) while (common && !inGroup(groupOf(v.name), common)) common = groupOf(common);
  const colId = list[0]!.collectionId;
  const groups = new Set(Object.values(doc.variables).filter((v) => v.collectionId === colId).flatMap((v) => { const parts = v.name.split("/"); return parts.slice(0, -1).map((_, i) => parts.slice(0, i + 1).join("/")); }));
  const path = uniqueName(groups, join(common, name));
  const out: Record<string, Variable> = {};
  for (const v of list) out[v.id] = { ...v, name: join(path, v.name.slice(common ? common.length + 1 : 0)) };
  return { path, variables: out };
}

/** Kopien der Variablen direkt hinter dem jeweiligen Original („… Kopie“), Werte und Aliase übernommen */
export function duplicateVariables(doc: MoqliDocument, ids: string[], newId: () => string): { variables: Record<string, Variable>; created: string[] } {
  const out: Record<string, Variable> = {};
  const created: string[] = [];
  const byCol = new Map<string, Variable[]>();
  for (const id of ids) { const v = doc.variables[id]; if (v && !v.library) byCol.set(v.collectionId, [...(byCol.get(v.collectionId) ?? []), v]); }
  for (const [colId, list] of byCol) {
    let ordered = Object.values(doc.variables).filter((v) => v.collectionId === colId).sort(compareByPosition);
    const names = new Set(ordered.map((v) => v.name));
    // Positionen vereinheitlichen, falls nötig, dann je Original einen Schlüssel dahinter
    const { fixed } = positionsFor(ordered, 0, 0);
    Object.assign(out, fixed);
    ordered = ordered.map((v) => fixed[v.id] ?? v);
    for (const v of list) {
      const i = ordered.findIndex((x) => x.id === v.id);
      const pos = between(ordered[i]!.position!, ordered[i + 1]?.position ?? null);
      const id = `v:${newId()}`;
      const { key: _k, sourceId: _s, sourceLibrary: _l, ...rest } = ordered[i]!;
      const copy: Variable = { ...structuredClone(rest), id, name: uniqueName(names, `${v.name} Kopie`), position: pos };
      names.add(copy.name);
      ordered.splice(i + 1, 0, copy);
      out[id] = copy;
      created.push(id);
    }
  }
  return { variables: out, created };
}

/** Mode `modeId` vor `beforeId` (null = ans Ende) schieben */
export function reorderModes(c: VariableCollection, modeId: string, beforeId: string | null): VariableCollection {
  const m = c.modes.find((x) => x.id === modeId);
  if (!m || modeId === beforeId) return c;
  const rest = c.modes.filter((x) => x.id !== modeId);
  const at = beforeId ? rest.findIndex((x) => x.id === beforeId) : rest.length;
  const modes = [...rest.slice(0, at < 0 ? rest.length : at), m, ...rest.slice(at < 0 ? rest.length : at)];
  return modes.every((x, i) => x.id === c.modes[i]!.id) ? c : { ...c, modes };
}

/** Mode duplizieren: neuer Mode direkt dahinter mit denselben Werten */
export function duplicateMode(doc: MoqliDocument, c: VariableCollection, modeId: string, newModeId: string): VarWrite {
  const i = c.modes.findIndex((m) => m.id === modeId);
  if (i < 0) return {};
  const name = uniqueName(c.modes.map((m) => m.name), `${c.modes[i]!.name} Kopie`);
  const modes = [...c.modes.slice(0, i + 1), { id: newModeId, name }, ...c.modes.slice(i + 1)];
  const variables: Record<string, Variable> = {};
  for (const v of Object.values(doc.variables)) if (v.collectionId === c.id && v.valuesByMode[modeId] !== undefined) variables[v.id] = { ...v, valuesByMode: { ...v.valuesByMode, [newModeId]: structuredClone(v.valuesByMode[modeId]) } };
  return { collections: { [c.id]: { ...c, modes } }, variables };
}

// ---- Auswahl ----

export interface Selection { ids: string[]; anchor?: string | undefined }

/**
 * Klick auf eine Zeile: ohne Taste nur diese, ⌘/Strg schaltet um, ⇧ wählt vom Anker bis hier (in `order`, der
 * sichtbaren Reihenfolge). Der Anker bleibt bei ⇧ stehen.
 */
export function clickSelect(sel: Selection, id: string, order: string[], mods: { shift?: boolean; toggle?: boolean }): Selection {
  if (mods.shift && sel.anchor && order.includes(sel.anchor)) {
    const a = order.indexOf(sel.anchor), b = order.indexOf(id);
    const range = order.slice(Math.min(a, b), Math.max(a, b) + 1);
    return { ids: mods.toggle ? [...new Set([...sel.ids, ...range])] : range, anchor: sel.anchor };
  }
  if (mods.toggle) return sel.ids.includes(id) ? { ids: sel.ids.filter((x) => x !== id), anchor: id } : { ids: [...sel.ids, id], anchor: id };
  return { ids: [id], anchor: id };
}

// ---- Suche über alle Collections ----

/** Passt die Variable zur Suche? Jedes Wort muss in Name, Collection oder Beschreibung vorkommen (Umlaute egal) */
export function matchesVariable(doc: MoqliDocument, v: Variable, query: string): boolean {
  const q = foldSearch(query);
  if (!q) return true;
  const hay = foldSearch(`${doc.variableCollections[v.collectionId]?.name ?? ""} ${v.name} ${v.description ?? ""} ${TYPE_LABEL[v.type]}`);
  return q.split(" ").every((w) => hay.includes(w));
}

/** Treffer je Collection (Reihenfolge der Collections und Tabellen-Reihenfolge darin); leere Collections fehlen */
export function searchVariables(doc: MoqliDocument, query: string, collectionIds: string[]): { collectionId: string; vars: Variable[] }[] {
  return collectionIds.map((cid) => ({ collectionId: cid, vars: collectionVariables(doc, cid).filter((v) => matchesVariable(doc, v, query)) })).filter((x) => x.vars.length);
}

/** Variablen einer Gruppe (samt Untergruppen); "" = alle */
export const variablesInGroup = (vars: Variable[], group: string) => (group ? vars.filter((v) => v.name.startsWith(`${group}/`)) : vars);

/**
 * Würde ein Alias von `fromId` auf `toId` einen Kreis bilden (Ziel verweist über Aliase in irgendeinem Mode zurück)?
 */
export function aliasCreatesCycle(doc: MoqliDocument, fromId: string, toId: string): boolean {
  const seen = new Set<string>();
  const stack = [toId];
  while (stack.length) {
    const id = stack.pop()!;
    if (id === fromId) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const val of Object.values(doc.variables[id]?.valuesByMode ?? {})) if (val && typeof val === "object" && "alias" in val) stack.push(String((val as { alias: unknown }).alias));
  }
  return false;
}

/** Gruppe duplizieren: Kopien aller Variablen darin unter „Gruppe Kopie“ (gleiche Struktur darunter) */
export function duplicateGroup(doc: MoqliDocument, collectionId: string, group: string, newId: () => string): { path: string; variables: Record<string, Variable> } {
  const ids = Object.values(doc.variables).filter((v) => v.collectionId === collectionId && v.name.startsWith(`${group}/`)).map((v) => v.id);
  if (!ids.length) return { path: "", variables: {} };
  const groups = new Set(Object.values(doc.variables).filter((v) => v.collectionId === collectionId).flatMap((v) => { const parts = v.name.split("/"); return parts.slice(0, -1).map((_, i) => parts.slice(0, i + 1).join("/")); }));
  const path = uniqueName(groups, `${group} Kopie`);
  const { variables, created } = duplicateVariables(doc, ids, newId);
  // Kopien tragen die Namen der Originale (statt „… Kopie“) in der neuen Gruppe
  created.forEach((id, i) => { const orig = doc.variables[ids[i]!]!; variables[id] = { ...variables[id]!, name: `${path}/${orig.name.slice(group.length + 1)}` }; });
  return { path, variables };
}
