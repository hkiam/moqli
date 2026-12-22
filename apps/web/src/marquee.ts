/**
 * Auswahlrahmen wie in Figma: Auf der freien Fläche gewählt werden oberste Ebenen, die ganz im Rahmen liegen; von
 * obersten Frames (und Sections, Variantensets), die er nur anschneidet, die berührten Kinder. Beginnt der Rahmen auf
 * dem Hintergrund eines nicht gewählten obersten Frames, wählt er dessen berührte Kinder.
 */
import type { Node } from "@moqli/model";
import type { Hit } from "./scene.ts";

type Rect = { x: number; y: number; w: number; h: number };

/** Container, auf deren Hintergrund ein Ziehen den Auswahlrahmen beginnt (Komponenten und Instanzen verschieben) */
export const MARQUEE_CONTAINERS = new Set<Node["type"]>(["frame", "section", "component-set"]);

const inside = (b: Rect, box: Rect) => b.x >= box.x && b.y >= box.y && b.x + b.w <= box.x + box.w && b.y + b.h <= box.y + box.h;
const touches = (b: Rect, box: Rect) => b.x <= box.x + box.w && b.x + b.w >= box.x && b.y <= box.y + box.h && b.y + b.h >= box.y;

/** Startet ein Ziehen auf diesem Treffer einen Auswahlrahmen in ihm (statt ihn zu verschieben)? */
export function startsMarquee(hit: Hit, hits: readonly Hit[], selection: readonly string[]): boolean {
  if (hit.depth !== 0 || !MARQUEE_CONTAINERS.has(hit.node.type) || hit.node.locked || selection.includes(hit.address)) return false;
  return hits.some((h) => h.depth === 1 && h.parent?.id === hit.node.id);
}

/** Adressen, die der Rahmen wählt; `parent`: Adresse des Frames, in dem er begann */
export function marqueeSelection(hits: readonly Hit[], box: Rect, parent?: string): string[] {
  const kids = (p: Hit) => hits.filter((h) => h.depth === p.depth + 1 && h.parent?.id === p.node.id && !h.node.locked && touches(h.bounds, box)).map((h) => h.address);
  if (parent) {
    const p = hits.find((h) => h.address === parent);
    return p ? kids(p) : [];
  }
  const out: string[] = [];
  for (const h of hits) {
    if (h.depth !== 0 || h.node.locked) continue;
    if (inside(h.bounds, box)) out.push(h.address);
    else if (MARQUEE_CONTAINERS.has(h.node.type) && touches(h.bounds, box)) out.push(...kids(h));
  }
  return out;
}
