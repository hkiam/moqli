/**
 * Dateibrowser-Ansicht (Welle 11.3) ohne React: Sortierung, Filter nach Typ, Mehrfachauswahl wie im Finder bzw.
 * in Figma (Klick, ⌘-Klick, ⇧-Klick), Ersatzbild für leere Vorschauen und die gemerkte Ansicht.
 */

export interface BrowserFile {
  id: string; name: string; createdAt: string; updatedAt: string;
  pages: { id: string; name: string; internal: boolean; nodeCount: number }[];
  source?: { format?: string };
  library?: boolean;
}

export type SortKey = "name" | "updated" | "created";
export type SortDir = "asc" | "desc";
export type TypeFilter = "all" | "design" | "library" | "imported";
export type ViewMode = "grid" | "list";

export const SORT_LABEL: Record<SortKey, string> = { name: "Name", updated: "Zuletzt geändert", created: "Erstellt" };
export const TYPE_LABEL: Record<TypeFilter, string> = { all: "Alle Dateien", design: "Design-Dateien", library: "Bibliotheken", imported: "Importiert (Figma, Sketch, Penpot)" };

export interface BrowserPrefs { view: ViewMode; sort: SortKey; dir: SortDir; type: TypeFilter }
export const DEFAULT_PREFS: BrowserPrefs = { view: "grid", sort: "updated", dir: "desc", type: "all" };

/** Natürliche Richtung je Sortierung: Name A–Z, Daten neueste zuerst */
export const defaultDir = (k: SortKey): SortDir => (k === "name" ? "asc" : "desc");

export function sortFiles<T extends BrowserFile>(files: T[], key: SortKey, dir: SortDir): T[] {
  const sign = dir === "asc" ? 1 : -1;
  const by = (a: T, b: T) => key === "name" ? a.name.localeCompare(b.name, "de", { numeric: true, sensitivity: "base" })
    : key === "created" ? a.createdAt.localeCompare(b.createdAt) : a.updatedAt.localeCompare(b.updatedAt);
  return [...files].sort((a, b) => sign * by(a, b) || a.name.localeCompare(b.name, "de") || a.id.localeCompare(b.id));
}

export function fileType(f: BrowserFile): Exclude<TypeFilter, "all"> {
  if (f.library) return "library";
  const fmt = f.source?.format;
  return fmt === "figma" || fmt === "sketch" || fmt === "penpot" ? "imported" : "design";
}

/** Filter nach Typ: „Design-Dateien“ sind alle außer Bibliotheken (auch importierte) */
export function filterFiles<T extends BrowserFile>(files: T[], type: TypeFilter): T[] {
  if (type === "all") return files;
  if (type === "design") return files.filter((f) => !f.library);
  return files.filter((f) => fileType(f) === type);
}

/**
 * Auswahl nach einem Klick: ohne Taste nur diese Datei, ⌘/Strg schaltet sie um, ⇧ wählt den Bereich ab dem Anker
 * (in der angezeigten Reihenfolge `order`). Liefert neue Auswahl und Anker.
 */
export function clickSelect(sel: ReadonlySet<string>, anchor: string | undefined, id: string, order: string[], mods: { meta?: boolean; shift?: boolean }): { sel: Set<string>; anchor: string } {
  if (mods.shift && anchor && order.includes(anchor)) {
    const a = order.indexOf(anchor), b = order.indexOf(id);
    const range = order.slice(Math.min(a, b), Math.max(a, b) + 1);
    const next = mods.meta ? new Set(sel) : new Set<string>();
    for (const x of range) next.add(x);
    return { sel: next, anchor };
  }
  if (mods.meta) {
    const next = new Set(sel);
    if (next.has(id)) next.delete(id); else next.add(id);
    return { sel: next, anchor: id };
  }
  return { sel: new Set([id]), anchor: id };
}

/** Auswahl auf noch vorhandene Dateien beschränken (nach Neuladen, Filter) */
export function pruneSelection(sel: ReadonlySet<string>, ids: string[]): Set<string> {
  const have = new Set(ids);
  return new Set([...sel].filter((x) => have.has(x)));
}

/** Gezogene Dateien: die Auswahl, wenn die Karte dazugehört, sonst nur diese Karte */
export const dragIds = (sel: ReadonlySet<string>, id: string): string[] => (sel.has(id) ? [...sel] : [id]);

/** Datentyp beim Ziehen von Dateikarten (auf ein Projekt in der Seitenleiste) */
export const DRAG_TYPE = "application/x-moqli-files";

/** Ersatz für eine leere Vorschau: der Name der ersten sichtbaren Seite */
export function previewLabel(f: Pick<BrowserFile, "pages">): string {
  return f.pages.find((p) => !p.internal)?.name ?? "Leere Datei";
}

/** Sicher leer (keine Seite mit Inhalt) – dann gar nicht erst ein Vorschaubild anfragen */
export const knownEmpty = (f: Pick<BrowserFile, "pages">) => f.pages.filter((p) => !p.internal).every((p) => p.nodeCount === 0);

/** Gemerkte Ansicht lesen (ungültige Werte fallen auf den Standard zurück) */
export function parsePrefs(raw: string | null | undefined): BrowserPrefs {
  let v: Partial<BrowserPrefs> = {};
  try { v = raw ? (JSON.parse(raw) as Partial<BrowserPrefs>) : {}; } catch { v = {}; }
  const pick = <K extends keyof BrowserPrefs>(k: K, ok: readonly BrowserPrefs[K][]) => (ok.includes(v[k] as BrowserPrefs[K]) ? v[k] as BrowserPrefs[K] : DEFAULT_PREFS[k]);
  return { view: pick("view", ["grid", "list"]), sort: pick("sort", ["name", "updated", "created"]), dir: pick("dir", ["asc", "desc"]), type: pick("type", ["all", "design", "library", "imported"]) };
}

/** Vorlagen im Dialog „Neue Datei“ (Welle 11.4): erst die eigenen, dann die der Organisation; leere Gruppen fallen weg */
export function templateGroups<T extends { scope: "user" | "org"; name: string }>(list: T[]): { scope: "user" | "org"; title: string; items: T[] }[] {
  const by = (scope: "user" | "org") => list.filter((t) => t.scope === scope).sort((a, b) => a.name.localeCompare(b.name, "de", { numeric: true }));
  return ([["user", "Meine Vorlagen"], ["org", "Vorlagen der Organisation"]] as const)
    .map(([scope, title]) => ({ scope, title, items: by(scope) }))
    .filter((g) => g.items.length > 0);
}
