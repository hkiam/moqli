/**
 * Bibliotheks-Updates gezielt prüfen (Welle 9.3): welche verwendeten Komponenten, Stile und Variablen eine neuere
 * Version ändert (Review mit Häkchen), was beim Übernehmen ausgelassen wird, und „Später“ je Nutzer und Datei.
 * Reine Logik ohne React, damit sie testbar ist.
 */
import { booleanBindingChanges, colorBindingChanges, diffLibraries, libraryPrefix, numberBindingChanges, valueReferences, type LibraryRefreshSkip, type LibrarySnapshot, type MoqliDocument, type Variable } from "@moqli/model";

export type UpdateKind = "component" | "style" | "variable";

export interface UpdateEntry {
  /** eindeutige ID im Review („kind:key“) */
  id: string;
  kind: UpdateKind;
  /** Komponenten: Schlüssel; Stile und Variablen: ID in der Bibliothek */
  key: string;
  /** lokale Kopie in der Datei */
  localId: string;
  name: string;
  /** geändert bzw. in der neuen Version entfernt (bleibt als Kopie, bekommt keine Updates) */
  change: "changed" | "removed";
  /** übernommene Version in der Datei */
  from: number;
  /** Nutzer müssen etwas anpassen (entfallene Varianten, Eigenschaften, Umbenennung) */
  breaking?: string;
  /** neu als veraltet markiert (Hinweis) */
  deprecated?: string;
}

/**
 * Geänderte Einträge, die die Datei aus der Bibliothek verwendet. `prev` ist der Schnappschuss der in der Datei
 * übernommenen (ältesten) Version; fehlt er, gelten alle älter übernommenen Einträge als geändert.
 */
export function updateEntries(doc: MoqliDocument, next: LibrarySnapshot, prev?: LibrarySnapshot): UpdateEntry[] {
  const pre = libraryPrefix(next.libraryId);
  const strip = (id: string) => (id.startsWith(pre) ? id.slice(pre.length) : id);
  const diff = prev ? diffLibraries(prev, next) : undefined;
  const changed = new Map((diff?.changes ?? []).filter((c) => c.change !== "added").map((c) => [`${c.kind}:${c.key}`, c]));
  const shown = new Set(next.components.filter((c) => !c.hidden).map((c) => c.key));
  const prevShown = new Set((prev?.components ?? []).filter((c) => !c.hidden).map((c) => c.key));
  const nextKeys = new Set(next.components.map((c) => c.key));
  const nextStyles = new Set(next.styles.map((s) => s.id));
  const nextVars = new Set(next.variables.map((v) => v.id));
  const out: UpdateEntry[] = [];
  const push = (kind: UpdateKind, key: string, localId: string, name: string, version: number, exists: boolean) => {
    if (version >= next.version) return;
    const id = `${kind}:${key}`;
    const c = changed.get(id);
    if (!exists) { out.push({ id, kind, key, localId, name, change: "removed", from: version, breaking: "entfernt" }); return; }
    if (diff && !c) return;
    out.push({ id, kind, key, localId, name: c?.name ?? name, change: "changed", from: version, ...(c?.breaking ? { breaking: c.breaking } : {}), ...(c?.deprecated !== undefined ? { deprecated: c.deprecated } : {}) });
  };
  for (const n of Object.values(doc.nodes)) {
    const r = n.library;
    if (r?.id !== next.libraryId || (n.type !== "component" && n.type !== "component-set")) continue;
    // versteckte Abhängigkeiten (Namen mit „_“/„.“) kommen mit den Komponenten, die sie brauchen
    if (nextKeys.has(r.key) ? !shown.has(r.key) : prev && !prevShown.has(r.key)) continue;
    push("component", r.key, n.id, n.name, r.version, nextKeys.has(r.key));
  }
  for (const s of Object.values(doc.styles ?? {})) if (s.library?.id === next.libraryId) push("style", strip(s.id), s.id, s.name, s.library.version, nextStyles.has(strip(s.id)));
  for (const v of Object.values(doc.variables)) if (v.library?.id === next.libraryId) push("variable", strip(v.id), v.id, v.name, v.library.version, nextVars.has(strip(v.id)));
  const order: Record<UpdateKind, number> = { component: 0, style: 1, variable: 2 };
  return out.sort((a, b) => order[a.kind] - order[b.kind] || Number(a.change === "removed") - Number(b.change === "removed") || a.name.localeCompare(b.name));
}

/** Ausgelassene Einträge (ohne Häkchen) für `refreshFromLibrary({ skip })`; entfernte lassen sich nicht übernehmen */
export function skipFor(entries: UpdateEntry[], checked: ReadonlySet<string>): LibraryRefreshSkip {
  const out = { components: [] as string[], styles: [] as string[], variables: [] as string[] };
  for (const e of entries) {
    if (e.change === "removed" || checked.has(e.id)) continue;
    (e.kind === "component" ? out.components : e.kind === "style" ? out.styles : out.variables).push(e.key);
  }
  return out;
}

/**
 * Ausgelassene Einträge, die trotzdem kommen, weil eine übernommene Komponente sie braucht (Abhängigkeit) –
 * im Review als Hinweis, damit niemand überrascht ist.
 */
export function forcedEntries(entries: UpdateEntry[], skip: LibraryRefreshSkip, result: { nodes: { id: string }[]; styles: Record<string, unknown>; variables: Record<string, unknown> }): UpdateEntry[] {
  const nodes = new Set(result.nodes.map((n) => n.id));
  const skipped = new Set([...(skip.components ?? []).map((k) => `component:${k}`), ...(skip.styles ?? []).map((k) => `style:${k}`), ...(skip.variables ?? []).map((k) => `variable:${k}`)]);
  return entries.filter((e) => skipped.has(e.id) && (e.kind === "component" ? nodes.has(e.localId) : e.kind === "style" ? e.localId in result.styles : e.localId in result.variables));
}

/**
 * Gebundene Werte (Farben, Zahlen, Sichtbarkeit) an die Variablen angleichen – für die Nachher-Vorschau, damit
 * Miniaturen die neuen Variablenwerte zeigen (im Editor erledigt das der Abgleich nach der Übernahme).
 */
export function withBoundValues(doc: MoqliDocument): MoqliDocument {
  const changes = colorBindingChanges(doc);
  for (const [id, p] of Object.entries(numberBindingChanges(doc))) changes[id] = { ...changes[id], ...p };
  for (const [id, p] of Object.entries(booleanBindingChanges(doc))) changes[id] = { ...changes[id], ...p };
  if (!Object.keys(changes).length) return doc;
  const nodes = { ...doc.nodes };
  for (const [id, p] of Object.entries(changes)) if (nodes[id]) nodes[id] = { ...nodes[id]!, ...p };
  return { ...doc, nodes };
}

// ---------- „Später“: übersprungene Version je Nutzer, Datei und Bibliothek ----------

/**
 * Ablage: Es gibt serverseitig keine Einstellungen je Nutzer – daher localStorage (je Browser), mit try/catch,
 * damit privater Modus oder gesperrter Speicher den Editor nicht stören.
 */
const LATER_KEY = "moqli.libupdates.later";

type LaterStore = Record<string, number>;
const laterId = (userId: string | undefined, fileId: string, libraryId: string) => `${userId ?? "-"}|${fileId}|${libraryId}`;

function readLater(storage: Pick<Storage, "getItem"> | undefined): LaterStore {
  try {
    const v = JSON.parse(storage?.getItem(LATER_KEY) ?? "{}") as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as LaterStore) : {};
  } catch { return {}; }
}

const defaultStorage = (): Storage | undefined => { try { return globalThis.localStorage; } catch { return undefined; } };

/** zurückgestellte Version (Hinweis erst bei einer noch neueren Version wieder) */
export function laterVersion(userId: string | undefined, fileId: string, libraryId: string, storage: Pick<Storage, "getItem"> | undefined = defaultStorage()): number | undefined {
  return readLater(storage)[laterId(userId, fileId, libraryId)];
}

export function rememberLater(userId: string | undefined, fileId: string, libraryId: string, version: number, storage: Pick<Storage, "getItem" | "setItem"> | undefined = defaultStorage()) {
  try {
    const all = readLater(storage);
    all[laterId(userId, fileId, libraryId)] = version;
    // nicht endlos wachsen lassen: die ältesten Einträge zuerst weg
    const keys = Object.keys(all);
    for (const k of keys.slice(0, Math.max(0, keys.length - 500))) delete all[k];
    storage?.setItem(LATER_KEY, JSON.stringify(all));
  } catch { /* ohne Speicher: Hinweis kommt beim nächsten Öffnen wieder */ }
}

/** Hinweis zeigen? Nur, wenn die verfügbare Version neuer ist als die zurückgestellte */
export const showUpdateHint = (available: number, later: number | undefined) => later === undefined || available > later;

// ---------- Anzeige von Werten (Vorher/Nachher) ----------

export interface ModeValue { mode: string; text: string; color?: string }

const hex2 = (x: number) => Math.round(Math.max(0, Math.min(1, x)) * 255).toString(16).padStart(2, "0");
export const cssColor = (c: { r: number; g: number; b: number; a?: number }) => `#${hex2(c.r)}${hex2(c.g)}${hex2(c.b)}${c.a !== undefined && c.a < 1 ? hex2(c.a) : ""}`;
const isColor = (v: unknown): v is { r: number; g: number; b: number; a?: number } => !!v && typeof v === "object" && typeof (v as { r?: unknown }).r === "number" && typeof (v as { g?: unknown }).g === "number";

/** Wert einer Variable je Mode lesbar (Farbe als Hex mit Farbfeld, Alias als Name des Ziels) */
export function variableValues(doc: MoqliDocument, v: Variable): ModeValue[] {
  const col = doc.variableCollections[v.collectionId];
  const modes = col?.modes ?? Object.keys(v.valuesByMode).map((id) => ({ id, name: id }));
  return modes.filter((m) => m.id in v.valuesByMode).map((m) => {
    const val = v.valuesByMode[m.id];
    const refs = valueReferences(val);
    if (refs.length && val && typeof val === "object" && "alias" in val) return { mode: m.name, text: `→ ${doc.variables[refs[0]!]?.name ?? "fehlt"}` };
    if (isColor(val)) return { mode: m.name, text: cssColor(val).toUpperCase(), color: cssColor(val) };
    if (refs.length) return { mode: m.name, text: `= ${refs.map((r) => doc.variables[r]?.name ?? "?").join(", ")}` };
    return { mode: m.name, text: typeof val === "object" ? JSON.stringify(val) : String(val) };
  });
}
