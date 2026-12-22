/**
 * Filter der Annotationen nach Kategorie (Welle 14.1): gilt für die Liste im Inspektor und die Markierungen
 * auf der Fläche gleichermaßen; gemerkt im Browser. "" steht für Annotationen ohne Kategorie.
 */
import { useSyncExternalStore } from "react";

const KEY = "moqli.annotationFilter";
const listeners = new Set<() => void>();
let cache: { raw: string | null; hidden: ReadonlySet<string> } | undefined;

export function parseHidden(raw: string | null): ReadonlySet<string> {
  try { const v = raw ? JSON.parse(raw) as unknown : []; return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []); } catch { return new Set(); }
}

/** Kategorie-ID einer Annotation fürs Filtern ("" = ohne bzw. unbekannte Kategorie) */
export function categoryKey(a: { category?: { id: string } | null | undefined }, known?: ReadonlySet<string>): string {
  const id = a.category?.id ?? "";
  return id && (!known || known.has(id)) ? id : "";
}

/** Sichtbar, wenn ihre Kategorie nicht ausgeblendet ist */
export function annotationShown(a: { category?: { id: string } | null | undefined }, hidden: ReadonlySet<string>, known?: ReadonlySet<string>): boolean {
  return !hidden.has(categoryKey(a, known));
}

/** Kategorie ein- bzw. ausblenden; `only` blendet alle anderen aus (bzw. hebt das wieder auf) */
export function toggleHidden(hidden: ReadonlySet<string>, key: string, all: readonly string[], only = false): Set<string> {
  if (only) {
    const isOnly = !hidden.has(key) && all.every((k) => k === key || hidden.has(k));
    return isOnly ? new Set() : new Set(all.filter((k) => k !== key));
  }
  const next = new Set(hidden);
  if (next.has(key)) next.delete(key); else next.add(key);
  return next;
}

export function hiddenCategories(): ReadonlySet<string> {
  let raw: string | null = null;
  try { raw = localStorage.getItem(KEY); } catch { /* ohne Speicher */ }
  if (!cache || cache.raw !== raw) cache = { raw, hidden: parseHidden(raw) };
  return cache.hidden;
}

export function setHiddenCategories(next: ReadonlySet<string>) {
  const raw = next.size ? JSON.stringify([...next].sort()) : null;
  try { if (raw) localStorage.setItem(KEY, raw); else localStorage.removeItem(KEY); } catch { /* nur bis zum Neuladen */ }
  cache = { raw, hidden: new Set(next) };
  for (const l of listeners) l();
}

export function useHiddenCategories(): ReadonlySet<string> {
  return useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, hiddenCategories);
}
