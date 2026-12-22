/**
 * Daten für den Inspektor ohne Auswahl (wie Figma UI3): Seitenhintergrund, lokale Variablen und Stile, Export der Seite.
 */
import { type MoqliDocument, type Node, type NodeId, type Style } from "@moqli/model";
import { aabb } from "./prototype.ts";

type Rect = { x: number; y: number; w: number; h: number };

/** Umriss aller sichtbaren obersten Ebenen der Seite (Seitenkoordinaten); undefined bei leerer Seite */
export function pageBounds(doc: MoqliDocument, pageId: NodeId, children?: Map<NodeId, Node[]>): Rect | undefined {
  let box: Rect | undefined;
  // mit Kindindex nur die obersten Ebenen statt aller Knoten der Datei (100k Knoten: ≈ 30 ms je Änderung)
  for (const n of children ? children.get(pageId) ?? [] : Object.values(doc.nodes)) {
    if (n.parentId !== pageId || !n.visible) continue;
    const b = aabb(n.transform, n.size.x, n.size.y);
    if (!box) { box = { ...b }; continue; }
    const x = Math.min(box.x, b.x), y = Math.min(box.y, b.y);
    box = { x, y, w: Math.max(box.x + box.w, b.x + b.w) - x, h: Math.max(box.y + box.h, b.y + b.h) - y };
  }
  return box;
}

export interface CollectionSummary { id: string; name: string; count: number; modes: number }

/** Lokale Variablen je Collection (ohne Kopien aus Bibliotheken), nach Name */
export function localCollections(doc: MoqliDocument): CollectionSummary[] {
  const count = new Map<string, number>();
  for (const v of Object.values(doc.variables)) if (!v.library) count.set(v.collectionId, (count.get(v.collectionId) ?? 0) + 1);
  return Object.values(doc.variableCollections)
    .filter((c) => count.has(c.id))
    .map((c) => ({ id: c.id, name: c.name, count: count.get(c.id)!, modes: c.modes.length }))
    .sort((a, b) => a.name.localeCompare(b.name, "de"));
}

export const STYLE_GROUPS: [Style["type"], string][] = [["paint", "Farbstile"], ["text", "Textstile"], ["effect", "Effektstile"], ["grid", "Rasterstile"]];

/** Lokale Stile nach Art gruppiert (Reihenfolge wie in Figma), innerhalb nach Position bzw. Name */
export function localStyleGroups(doc: MoqliDocument): { type: Style["type"]; label: string; styles: Style[] }[] {
  const all = Object.values(doc.styles ?? {}).filter((s) => !s.library);
  return STYLE_GROUPS.flatMap(([type, label]) => {
    const styles = all.filter((s) => s.type === type)
      .sort((a, b) => (a.position && b.position && a.position !== b.position ? (a.position < b.position ? -1 : 1) : a.name.localeCompare(b.name, "de")));
    return styles.length ? [{ type, label, styles }] : [];
  });
}
