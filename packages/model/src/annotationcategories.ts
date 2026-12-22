/**
 * Kategorien für Dev-Mode-Annotationen (Welle 14.1), wie in Figma: Entwicklung, Interaktion, Barrierefreiheit,
 * Inhalt und eigene – jede mit Farbe. Ohne Eintrag im Dokument gelten die eingebauten Kategorien (ältere
 * Dateien bleiben unverändert); sobald jemand die Liste bearbeitet, steht sie vollständig in der Tabelle
 * `annotationCategories` (ID → Name, Farbe, Reihenfolge).
 */
import type { MoqliDocument } from "./index.ts";

export interface AnnotationCategory { id: string; name: string; /** #rrggbb */ color: string }
/** Eintrag in der Tabelle des Dokuments */
export interface StoredAnnotationCategory { name: string; color: string; order: number }

export const BUILTIN_ANNOTATION_CATEGORIES: readonly AnnotationCategory[] = [
  { id: "development", name: "Entwicklung", color: "#0d99ff" },
  { id: "interaction", name: "Interaktion", color: "#9747ff" },
  { id: "accessibility", name: "Barrierefreiheit", color: "#14ae5c" },
  { id: "content", name: "Inhalt", color: "#f24822" },
];

/** Farbvorschläge für eigene Kategorien (Figma-Palette) */
export const ANNOTATION_CATEGORY_COLORS = ["#0d99ff", "#9747ff", "#14ae5c", "#f24822", "#ffa629", "#ff24bd", "#667799", "#1bc4c4"] as const;

const HEX = /^#[0-9a-f]{6}$/i;

/** Kategorien der Datei in ihrer Reihenfolge (ohne eigene Liste: die eingebauten). */
export function annotationCategories(doc: Pick<MoqliDocument, "annotationCategories">): AnnotationCategory[] {
  const t = doc.annotationCategories;
  if (!t || !Object.keys(t).length) return BUILTIN_ANNOTATION_CATEGORIES.map((c) => ({ ...c }));
  return Object.entries(t)
    .filter(([, c]) => c && typeof c.name === "string" && c.name.trim())
    .sort(([a, x], [b, y]) => (x.order ?? 0) - (y.order ?? 0) || a.localeCompare(b))
    .map(([id, c]) => ({ id, name: c.name, color: HEX.test(c.color) ? c.color.toLowerCase() : "#667799" }));
}

/** Kategorie zu einer ID (unbekannte bzw. gelöschte Kategorie: undefined) */
export function annotationCategory(doc: Pick<MoqliDocument, "annotationCategories">, id: string | null | undefined): AnnotationCategory | undefined {
  return id ? annotationCategories(doc).find((c) => c.id === id) : undefined;
}

/** Liste → Tabelle fürs Dokument (Reihenfolge aus der Position) */
export function categoryTable(list: readonly AnnotationCategory[]): Record<string, StoredAnnotationCategory> {
  return Object.fromEntries(list.map((c, i) => [c.id, { name: c.name.trim(), color: HEX.test(c.color) ? c.color.toLowerCase() : "#667799", order: i }]));
}

/** Neue eigene Kategorie mit freier ID; der Name wird gekürzt, eine noch ungenutzte Farbe vorgeschlagen. */
export function newAnnotationCategory(list: readonly AnnotationCategory[], name: string, color?: string): AnnotationCategory {
  const base = name.trim().toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 32) || "kategorie";
  let id = base, i = 2;
  while (list.some((c) => c.id === id)) id = `${base}-${i++}`;
  const free = ANNOTATION_CATEGORY_COLORS.find((c) => !list.some((x) => x.color.toLowerCase() === c)) ?? ANNOTATION_CATEGORY_COLORS[list.length % ANNOTATION_CATEGORY_COLORS.length]!;
  return { id, name: name.trim().slice(0, 40), color: color && HEX.test(color) ? color.toLowerCase() : free };
}

/**
 * Änderung der Tabelle für `setTableEntries`: neue bzw. geänderte Einträge, entfernte als `undefined`.
 * Aus der Standardliste heraus werden alle Einträge geschrieben (dann gilt die eigene Liste).
 */
export function categoryEntries(doc: Pick<MoqliDocument, "annotationCategories">, next: readonly AnnotationCategory[]): Record<string, StoredAnnotationCategory | undefined> {
  const out: Record<string, StoredAnnotationCategory | undefined> = { ...categoryTable(next) };
  for (const id of Object.keys(doc.annotationCategories ?? {})) if (!(id in out)) out[id] = undefined;
  return out;
}
