import type { LibraryGraph } from "./api.ts";

/**
 * Ausschnitt für ein Projekt: seine Dateien, alles, worauf sie (indirekt) aufbauen, und alles, was die Bibliotheken
 * des Projekts (indirekt) verwendet. Kreise bleiben, soweit sie im Ausschnitt liegen.
 */
export function projectGraph(g: LibraryGraph, projectId: string): LibraryGraph {
  const own = new Set(g.nodes.filter((n) => n.projectId === projectId).map((n) => n.id));
  const keep = new Set(own);
  // je Richtung getrennt: Grundlagen der eigenen Dateien und Nutzer der eigenen Bibliotheken – nicht die übrigen Nutzer der Grundlagen
  const reach = (dir: "up" | "down") => {
    const seen = new Set(own), todo = [...own];
    while (todo.length) {
      const id = todo.pop()!;
      for (const e of g.edges) {
        const o = dir === "up" ? (e.from === id ? e.to : undefined) : (e.to === id ? e.from : undefined);
        if (o && !seen.has(o)) { seen.add(o); keep.add(o); todo.push(o); }
      }
    }
  };
  reach("up"); reach("down");
  return {
    nodes: g.nodes.filter((n) => keep.has(n.id)),
    edges: g.edges.filter((e) => keep.has(e.from) && keep.has(e.to)),
    cycles: g.cycles.filter((c) => c.every((id) => keep.has(id))),
  };
}

/** Knotengröße und Abstände des Graphen */
export const GRAPH_BOX = { W: 200, H: 48 };
const { W, H } = GRAPH_BOX, GX = 90, GY = 18;

/** `vertical`: Grundlagen oben, Nutzer darunter (schmale Panels); sonst Grundlagen links */
export function layoutGraph(g: LibraryGraph, vertical = false) {
  const out = new Map<string, string[]>();
  for (const e of g.edges) out.set(e.from, [...(out.get(e.from) ?? []), e.to]);
  const depth = new Map<string, number>();
  const visit = (id: string, stack: Set<string>): number => {
    if (depth.has(id)) return depth.get(id)!;
    if (stack.has(id)) return 0; // Kreis: abbrechen
    stack.add(id);
    const d = Math.max(-1, ...(out.get(id) ?? []).map((t) => visit(t, stack))) + 1;
    stack.delete(id);
    depth.set(id, d);
    return d;
  };
  for (const n of g.nodes) visit(n.id, new Set());
  const cols: (typeof g.nodes)[] = [];
  for (const n of [...g.nodes].sort((a, b) => a.project.localeCompare(b.project) || a.name.localeCompare(b.name))) (cols[depth.get(n.id) ?? 0] ??= []).push(n);
  const pos = new Map<string, { x: number; y: number }>();
  if (vertical) {
    // Ebenen untereinander, je Ebene nebeneinander; Platz zwischen den Ebenen für Kantenbeschriftungen
    const VX = 16, VY = 44;
    cols.forEach((col, c) => col.forEach((n, r) => pos.set(n.id, { x: r * (W + VX), y: c * (H + VY) })));
    const width = Math.max(1, ...cols.map((c) => c.length)) * (W + VX) - VX;
    const height = Math.max(1, cols.length) * (H + VY) - VY;
    return { pos, width, height };
  }
  cols.forEach((col, c) => col.forEach((n, r) => pos.set(n.id, { x: c * (W + GX), y: r * (H + GY) })));
  const width = Math.max(1, cols.length) * (W + GX) - GX;
  const height = Math.max(1, ...cols.map((c) => c.length)) * (H + GY) - GY;
  return { pos, width, height };
}
