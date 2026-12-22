/** Verwendung von Bibliothekskomponenten in einer Datei (Sprung aus der Bibliotheksanalyse, `?usage=<Schlüssel>`) */
import { libraryPrefix, pageOf, type MoqliDocument } from "@moqli/model";

/**
 * Instanzen einer Bibliothekskomponente (Schlüssel `<Bibliothek>:<ID>` bzw. Figma-Schlüssel; bei Sets auch die Varianten),
 * ohne die Kopien auf internen Seiten
 */
export function libraryInstances(d: MoqliDocument, key: string): { ids: string[]; name?: string } {
  const comps = new Set<string>();
  let name: string | undefined;
  for (const n of Object.values(d.nodes)) if ((n.type === "component" || n.type === "component-set") && n.library?.key === key) { comps.add(n.id); name ??= n.name; }
  // seitenweise geöffnet: Die Kopien liegen auf einer internen, ggf. nicht geladenen Seite – Moqli-Schlüssel
  // `<Bibliothek>:<ID>` ergeben die lokale ID der Kopie direkt
  const m = /^([0-9a-f-]{36}):(.+)$/.exec(key);
  if (m) comps.add(`${libraryPrefix(m[1]!)}${m[2]}`);
  for (const n of Object.values(d.nodes)) if (n.type === "component" && n.parentId && comps.has(n.parentId)) comps.add(n.id);
  const inSet = (id: string) => { const c = d.nodes[id]; return !!c?.parentId && comps.has(c.parentId); };
  const ids = Object.values(d.nodes).filter((n) => n.type === "instance" && !!n.component && (comps.has(n.component.componentId) || inSet(n.component.componentId)) && !d.nodes[pageOf(d, n.id) ?? ""]?.internal).map((n) => n.id);
  name ??= ids.length ? d.nodes[ids[0]!]?.name : undefined;
  return { ids, ...(name ? { name } : {}) };
}
