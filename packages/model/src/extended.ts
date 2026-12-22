/**
 * Erweiterte Collections (Mehrmarken): Eine Erweiterung erbt Variablen und Modes ihrer Eltern-Collection und
 * überschreibt einzelne Werte, z. B. „Marke B“ über „Semantik“. Ebenen binden weiter an die Variablen der Eltern;
 * wer einen Mode der Erweiterung wählt (Mode-Auswahl unter der ID der obersten Collection), bekommt deren Werte.
 * Ketten sind erlaubt (Marke → Untermarke); was nicht überschrieben ist, kommt aus dem geerbten Mode.
 */
import type { MoqliDocument, Variable, VariableCollection } from "./index.ts";

type Collections = MoqliDocument["variableCollections"];

const ownerCache = new WeakMap<Collections, Map<string, VariableCollection>>();

/** Collection, zu der ein Mode gehört */
export function collectionOfMode(doc: Pick<MoqliDocument, "variableCollections">, modeId: string): VariableCollection | undefined {
  let m = ownerCache.get(doc.variableCollections);
  if (!m) {
    m = new Map();
    for (const c of Object.values(doc.variableCollections)) for (const x of c.modes) m.set(x.id, c);
    ownerCache.set(doc.variableCollections, m);
  }
  return m.get(modeId);
}

/** Oberste Collection einer Erweiterungskette (bei einer normalen Collection sie selbst) */
export function rootCollectionId(doc: Pick<MoqliDocument, "variableCollections">, collectionId: string): string {
  let id = collectionId;
  for (let i = 0; i < 16; i++) {
    const p = doc.variableCollections[id]?.extends;
    if (!p || !doc.variableCollections[p]) return id;
    id = p;
  }
  return id;
}

/** Direkte Erweiterungen einer Collection */
export function extensionsOf(doc: Pick<MoqliDocument, "variableCollections">, collectionId: string): VariableCollection[] {
  return Object.values(doc.variableCollections).filter((c) => c.extends === collectionId).sort((a, b) => a.name.localeCompare(b.name));
}

/** Die Collection und alle Erweiterungen darunter (zum Löschen) */
export function collectionFamily(doc: Pick<MoqliDocument, "variableCollections">, collectionId: string): string[] {
  const out = [collectionId];
  for (let i = 0; i < out.length; i++) for (const c of extensionsOf(doc, out[i]!)) if (!out.includes(c.id)) out.push(c.id);
  return out;
}

/**
 * Wert einer Variable in einem Mode – auch in einem Mode einer Erweiterung ihrer Collection (Überschreibung,
 * sonst geerbter Wert). undefined, wenn der Mode weder zur Collection noch zu einer Erweiterung gehört.
 */
export function modeValue(doc: Pick<MoqliDocument, "variableCollections">, v: Variable, modeId: string): unknown {
  let mode: string | undefined = modeId;
  for (let i = 0; mode && i < 16; i++) {
    if (mode in v.valuesByMode) return v.valuesByMode[mode];
    const c = collectionOfMode(doc, mode);
    if (!c?.extends) return undefined;
    const o = c.overrides?.[v.id];
    if (o && mode in o) return o[mode];
    mode = c.modes.find((m) => m.id === mode)?.parentModeId;
  }
  return undefined;
}

/** Ob der Wert im Mode einer Erweiterung überschrieben ist */
export function isOverridden(c: VariableCollection, variableId: string, modeId: string): boolean {
  return !!c.overrides?.[variableId] && modeId in c.overrides[variableId]!;
}

/** Wählbare Modes für die Mode-Auswahl einer Collection: eigene und die aller Erweiterungen („Marke B / Hell“) */
export function selectableModes(doc: Pick<MoqliDocument, "variableCollections">, collectionId: string): { id: string; name: string; collectionId: string }[] {
  const c = doc.variableCollections[collectionId];
  if (!c) return [];
  const out = c.modes.map((m) => ({ id: m.id, name: m.name, collectionId: c.id }));
  const walk = (parentId: string, prefix: string, depth: number) => {
    if (depth > 8) return;
    for (const e of extensionsOf(doc, parentId)) {
      const p = prefix ? `${prefix} / ${e.name}` : e.name;
      for (const m of e.modes) out.push({ id: m.id, name: `${p} / ${m.name}`, collectionId: e.id });
      walk(e.id, p, depth + 1);
    }
  };
  walk(c.id, "", 0);
  return out;
}

/** Modes einer Erweiterung an die Eltern angleichen (neue Modes erben, entfernte verschwinden, Namen folgen) */
export function syncExtensionModes(parent: VariableCollection, ext: VariableCollection, newId: () => string): VariableCollection {
  const modes = parent.modes.map((pm) => {
    const own = ext.modes.find((m) => m.parentModeId === pm.id);
    return { id: own?.id ?? newId(), name: pm.name, parentModeId: pm.id };
  });
  const ids = new Set(modes.map((m) => m.id));
  const overrides = ext.overrides ? Object.fromEntries(Object.entries(ext.overrides).map(([vid, o]) => [vid, Object.fromEntries(Object.entries(o).filter(([m]) => ids.has(m)))]).filter(([, o]) => Object.keys(o as object).length)) : undefined;
  const parentDefault = parent.defaultModeId ?? parent.modes[0]?.id;
  const defaultModeId = modes.find((m) => m.parentModeId === parentDefault)?.id ?? modes[0]?.id;
  const { overrides: _o, defaultModeId: _d, ...rest } = ext;
  return { ...rest, modes, ...(defaultModeId ? { defaultModeId } : {}), ...(overrides && Object.keys(overrides).length ? { overrides } : {}) };
}

/** Neue Erweiterung einer Collection anlegen (noch ohne Überschreibungen) */
export function extendCollection(parent: VariableCollection, id: string, name: string, newId: () => string): VariableCollection {
  return syncExtensionModes(parent, { id, name, modes: [], extends: parent.id }, newId);
}

/** Wert in einer Erweiterung überschreiben bzw. mit `undefined` wieder erben */
export function setVariableOverride(ext: VariableCollection, variableId: string, modeId: string, value: unknown): VariableCollection {
  const all = { ...(ext.overrides ?? {}) };
  const one = { ...(all[variableId] ?? {}) };
  if (value === undefined) delete one[modeId]; else one[modeId] = value;
  if (Object.keys(one).length) all[variableId] = one; else delete all[variableId];
  const { overrides: _o, ...rest } = ext;
  return Object.keys(all).length ? { ...rest, overrides: all } : rest;
}

/** Anzahl überschriebener Werte */
export function variableOverrideCount(ext: VariableCollection): number {
  return Object.values(ext.overrides ?? {}).reduce((k, o) => k + Object.keys(o).length, 0);
}
