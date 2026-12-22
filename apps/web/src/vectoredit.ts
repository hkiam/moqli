/**
 * Stift-Werkzeug: bearbeitbaren Pfad in Knotenfelder übersetzen. Der Knoten wird auf die genaue Begrenzung des
 * Pfads gelegt (Ursprung oben links), der Pfad als Geometrie gespeichert – so zeichnen Renderer, Export und
 * Inspektor ihn wie importierte Vektoren.
 */
import { deleteAndHeal, joinPoints, mapVector, offsetVector, pathHash, simplifyVector, subpathsOf, vectorBounds, vectorToSvg, type PointRef, type Matrix, type Node, type NodeId, type Paint, type VectorAnchor, type VectorPath } from "@moqli/model";
import { invert, newId } from "./editing.ts";

const round = (v: number) => Math.round(v * 100) / 100;

/** Pfad (Knotenkoordinaten von `t`) normalisieren → transform, size, vector, Geometrie und neue Pfaddaten */
export function vectorFields(t: Matrix, v: VectorPath, derived?: Node["derived"]): { fields: Partial<Node>; paths: Record<string, string> } {
  const b = vectorBounds(v);
  const local = mapVector(v, (p) => ({ x: round(p.x - b.x), y: round(p.y - b.y) }));
  const d = vectorToSvg(local);
  const pathId = `v:${pathHash(d)}`;
  return {
    fields: {
      transform: [t[0], t[1], t[2], t[3], round(t[4] + t[0] * b.x + t[2] * b.y), round(t[5] + t[1] * b.x + t[3] * b.y)],
      size: { x: round(b.w), y: round(b.h) },
      vector: local,
      derived: { ...derived, fillGeometry: [{ pathId, windingRule: derived?.fillGeometry?.[0]?.windingRule ?? "nonzero" }] },
    },
    paths: { [pathId]: d },
  };
}

/** Pfad auf eine neue Größe skalieren (Griffe am Rahmen) */
export function scaledVector(n: Node, size: { x: number; y: number }): VectorPath | undefined {
  if (!n.vector) return undefined;
  const sx = n.size.x > 0 ? size.x / n.size.x : 1, sy = n.size.y > 0 ? size.y / n.size.y : 1;
  return mapVector(n.vector, (p) => ({ x: p.x * sx, y: p.y * sy }));
}

const BLACK: Paint = { type: "solid", color: { r: 0, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: "normal" };

/** Neuer Vektor aus Ankerpunkten in Seitenkoordinaten (wie in Figma: schwarze 1-px-Kontur, keine Füllung) */
export function newVector(parentId: NodeId, position: string, parentWorld: Matrix, anchors: VectorAnchor[], closed: boolean, n: number): { node: Node; paths: Record<string, string> } {
  const inv = invert(parentWorld);
  const toLocal = (p: { x: number; y: number }) => ({ x: inv[0] * p.x + inv[2] * p.y + inv[4], y: inv[1] * p.x + inv[3] * p.y + inv[5] });
  const v = mapVector({ anchors, closed }, toLocal);
  const base: Node = {
    id: newId(), type: "vector", name: `Vektor ${n}`, parentId, position,
    visible: true, locked: false, opacity: 1, blendMode: "normal", transform: [1, 0, 0, 1, 0, 0], size: { x: 0, y: 0 },
    fills: [], stroke: { paints: [BLACK], weight: 1, align: "center", join: "miter", cap: "none" },
    effects: [], clipsContent: false, isMask: false,
  };
  const r = vectorFields(base.transform, v);
  return { node: { ...base, ...r.fields }, paths: r.paths };
}

/**
 * Befehle der Vektor-Leiste (Welle 8.4) auf den bearbeiteten Pfad anwenden. Liefert den neuen Pfad samt neuer
 * Punktauswahl oder eine Meldung, warum es nicht geht.
 */
export function runVectorOp(v: VectorPath, points: PointRef[], op: "join" | "heal" | "simplify" | "offset", arg?: number): { path: VectorPath; select: PointRef[]; message?: string } | string {
  if (op === "join") return joinPoints(v, points);
  if (op === "heal") {
    if (!points.length) return "Erst Punkte wählen (Klick, ⇧-Klick oder Rahmen).";
    const path = deleteAndHeal(v, points);
    return path ? { path, select: [] } : "So bliebe vom Pfad nichts übrig.";
  }
  if (op === "simplify") {
    const path = simplifyVector(v, arg ?? 0.5);
    const before = subpathsOf(v).reduce((n, s) => n + s.anchors.length, 0), after = subpathsOf(path).reduce((n, s) => n + s.anchors.length, 0);
    if (after === before) return "Der Pfad ist schon so einfach wie möglich.";
    return { path, select: [], message: `${before - after} von ${before} Punkten entfernt.` };
  }
  if (!arg) return "Versatz 0 ändert nichts.";
  return { path: offsetVector(v, arg), select: [] };
}
