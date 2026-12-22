/**
 * Versionsverlauf (Welle 13.1): reine Logik für das Panel und die schreibgeschützte Ansicht – welche Versionen
 * sichtbar sind, wie sie heißen und Gruppen nach Tag (wie Figma).
 */
export interface VersionLike { number: number; label: string | null; createdAt: string; auto?: boolean | undefined }

/** Automatische Stände ausblenden – außer der aktuellen und der gerade angesehenen Version */
export function visibleVersions<T extends VersionLike>(list: T[], o: { showAuto: boolean; current: number; viewing?: number | undefined }): T[] {
  return o.showAuto ? list : list.filter((v) => !v.auto || v.number === o.current || v.number === o.viewing);
}

/** Titel einer Version: Bezeichnung oder Art */
export function versionTitle(v: VersionLike, current?: number): string {
  if (v.label) return v.label;
  if (v.number === current) return "Aktueller Stand";
  if (v.auto) return "Automatisch gespeichert";
  return v.number === 1 ? "Erste Version" : "Version";
}

/** „v3 – Bezeichnung“ für Auswahllisten und Leisten */
export function versionLabel(v: VersionLike): string {
  return `v${v.number}${v.label ? ` – ${v.label}` : v.auto ? " (automatisch)" : ""}`;
}

const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;

/** Gruppen nach Tag in der gegebenen Reihenfolge: „Heute“, „Gestern“, sonst Datum */
export function groupByDay<T extends VersionLike>(list: T[], now = new Date()): { title: string; items: T[] }[] {
  const today = dayKey(now);
  const yesterday = dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));
  const out: { key: string; title: string; items: T[] }[] = [];
  for (const v of list) {
    const d = new Date(v.createdAt);
    const key = dayKey(d);
    let g = out[out.length - 1];
    if (!g || g.key !== key) {
      const title = key === today ? "Heute" : key === yesterday ? "Gestern"
        : d.toLocaleDateString("de-DE", { day: "numeric", month: "long", ...(d.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}) });
      g = { key, title, items: [] };
      out.push(g);
    }
    g.items.push(v);
  }
  return out.map(({ title, items }) => ({ title, items }));
}
