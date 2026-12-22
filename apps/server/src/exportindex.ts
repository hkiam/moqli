/**
 * Export über alle Seiten großer Dateien (docs/19, Strang M): Der Browser kennt seitenweise nur die geladenen Seiten.
 * Diese Abfrage nennt die markierten Ebenen (Export-Einstellungen, Slices) aller sichtbaren Seiten aus dem
 * gespeicherten Stand – Seite für Seite gelesen wie die anderen dateiweiten Abfragen (fileindex.ts). Gerendert wird
 * im Browser: Er lädt beim Export die Seitenpakete der gewählten, nicht geladenen Seiten einzeln nach.
 *
 *   GET /api/files/:id/index/exports  → { version, pages: [{ id, name, marks: [{ address, name, type, settings, w, h }] }], total, truncated }
 */
import { pageExportMarks, type ExportMark, type NodeId } from "@moqli/model";
import { stateOf } from "./fileindex.ts";
import type { Services } from "./services.ts";

export interface ExportIndex {
  version: number;
  pages: { id: NodeId; name: string; marks: ExportMark[] }[];
  total: number;
  truncated: boolean;
}

/** Höchstzahl gelieferter Ebenen (die Liste im Dialog bleibt bedienbar) */
export const EXPORT_INDEX_MAX = 5000;

const cache = new Map<string, Promise<ExportIndex>>();

/** Merkspeicher leeren (Tests) */
export function clearExportIndex() { cache.clear(); }

export async function exportIndex(s: Services, fileId: string): Promise<ExportIndex> {
  const st = await stateOf(s, fileId);
  const key = `${fileId}@${st.version}`;
  let p = cache.get(key);
  if (p) { cache.delete(key); cache.set(key, p); return p; }
  p = (async () => {
    const pages: ExportIndex["pages"] = [];
    let total = 0, kept = 0;
    for await (const { page, src } of st.sources(st.visible)) {
      const marks = pageExportMarks(src.doc, src.children, page.id);
      total += marks.length;
      const room = Math.max(0, EXPORT_INDEX_MAX - kept);
      if (marks.length) pages.push({ id: page.id, name: page.name, marks: marks.slice(0, room) });
      kept += Math.min(room, marks.length);
    }
    return { version: st.version, pages, total, truncated: total > kept };
  })();
  p.catch(() => { if (cache.get(key) === p) cache.delete(key); });
  cache.set(key, p);
  while (cache.size > 16) cache.delete(cache.keys().next().value!);
  return p;
}
