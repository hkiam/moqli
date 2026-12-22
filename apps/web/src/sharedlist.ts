/**
 * „Mit mir geteilt“ (Welle 17.2): Sortieren, Filtern und Suchen in der Liste der Freigaben. Reine Logik ohne React.
 */
import { ROLE_LABEL, type Role, type SharedItem } from "./api.ts";

export type SharedSort = "name" | "sharedBy" | "sharedAt" | "role";
export type SharedKind = "all" | "file" | "project";
export interface SharedPrefs { sort: SharedSort; dir: "asc" | "desc"; kind: SharedKind }

export const SHARED_SORT_LABEL: Record<SharedSort, string> = { name: "Name", sharedBy: "Geteilt von", sharedAt: "Geteilt am", role: "Rolle" };
export const SHARED_KIND_LABEL: Record<SharedKind, string> = { all: "Alles", file: "Dateien", project: "Projekte" };

const RANK: Record<Role, number> = { viewer: 1, commenter: 2, developer: 3, editor: 4, admin: 5, owner: 6 };

/** Standardrichtung wie im Dateibrowser: Namen A–Z, Zeitpunkte und Rollen absteigend */
export const sharedDefaultDir = (k: SharedSort): "asc" | "desc" => (k === "name" || k === "sharedBy" ? "asc" : "desc");

export function parseSharedPrefs(raw: string | null): SharedPrefs {
  const d: SharedPrefs = { sort: "sharedAt", dir: "desc", kind: "all" };
  try {
    const p = JSON.parse(raw ?? "{}") as Partial<SharedPrefs>;
    return {
      sort: p.sort && p.sort in SHARED_SORT_LABEL ? p.sort : d.sort,
      dir: p.dir === "asc" || p.dir === "desc" ? p.dir : d.dir,
      kind: p.kind && p.kind in SHARED_KIND_LABEL ? p.kind : d.kind,
    };
  } catch { return d; }
}

/** Wer geteilt hat, als Text (Team in Klammern) */
export function sharedByText(i: SharedItem): string {
  const by = i.sharedBy?.name ?? "Unbekannt";
  return i.team ? `${by} (Team ${i.team})` : by;
}

const norm = (s: string) => s.toLocaleLowerCase("de-DE").normalize("NFD").replace(/\p{M}/gu, "");

/** Suche über Name, Projekt, Organisation, Teilende und Team; alle Wörter müssen vorkommen */
export function searchShared(items: SharedItem[], q: string): SharedItem[] {
  const words = norm(q).split(/\s+/).filter(Boolean);
  if (!words.length) return items;
  return items.filter((i) => {
    const hay = norm([i.name, i.project, i.orgName, i.sharedBy?.name ?? "", i.team ?? "", ROLE_LABEL[i.role]].join(" "));
    return words.every((w) => hay.includes(w));
  });
}

/** Filter nach Art, dann sortieren; bei Gleichstand nach Name. Ohne Datum („geteilt am“ unbekannt) immer zuletzt. */
export function sortShared(items: SharedItem[], p: Pick<SharedPrefs, "sort" | "dir" | "kind">): SharedItem[] {
  const list = p.kind === "all" ? [...items] : items.filter((i) => i.kind === p.kind);
  const sign = p.dir === "asc" ? 1 : -1;
  const byName = (a: SharedItem, b: SharedItem) => a.name.localeCompare(b.name, "de-DE", { numeric: true, sensitivity: "base" });
  return list.sort((a, b) => {
    let c = 0;
    if (p.sort === "sharedAt") {
      if (!a.sharedAt || !b.sharedAt) { if (a.sharedAt !== b.sharedAt) return a.sharedAt ? -1 : 1; }
      else c = Date.parse(a.sharedAt) - Date.parse(b.sharedAt);
    } else if (p.sort === "role") c = RANK[a.role] - RANK[b.role];
    else if (p.sort === "sharedBy") c = sharedByText(a).localeCompare(sharedByText(b), "de-DE", { sensitivity: "base" });
    else c = byName(a, b);
    return c * sign || byName(a, b);
  });
}
