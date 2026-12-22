/**
 * Text auf Pfad im Editor (Welle 17.4): Ziel für das Textwerkzeug (Pfad, Ellipse, Linie … unter dem Zeiger),
 * Startpunkt-Griff und Umrechnung zwischen Seite und Pfad. Reine Logik ohne React, damit sie testbar ist.
 */
import {
  pathFrame, shapeToVector, svgToVector, textOnPathFrom, textPathFrame, vectorBounds, type Matrix, type Node, type TextOnPath, type Vec2, type VectorPath,
} from "@moqli/model";

/** Treffer der Szene (Ausschnitt von `Hit`) */
export interface PathHit { address: string; node: Node; world: Matrix; bounds: { x: number; y: number; w: number; h: number } }

/** Ziel für Text auf Pfad: Form unter dem Zeiger, ihr Pfad (Knotenkoordinaten) mit Startpunkt an der Stelle */
export interface TextPathTarget { address: string; node: Node; world: Matrix; textPath: TextOnPath; point: Vec2 }

/** Ebenentypen, auf deren Umriss Text laufen kann (wie in Figma: Pfade, Formen, Linien) */
const PATH_TYPES = new Set<Node["type"]>(["vector", "ellipse", "line", "rectangle", "polygon", "star"]);

/** Abstand zum Pfad, ab dem das Textwerkzeug ihn trifft (Bildschirmpunkte) */
export const TEXT_PATH_TOLERANCE = 8;

const apply = (m: Matrix, p: Vec2): Vec2 => ({ x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] });
const invert = (m: Matrix): Matrix => {
  const [a, b, c, d, e, f] = m;
  const det = a * d - b * c || 1;
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
};

/** Pfad einer Form in Knotenkoordinaten (erster Teilpfad); undefined: keine Form mit Umriss */
export function shapeCurve(n: Node, paths: Record<string, string>): VectorPath | undefined {
  if (!PATH_TYPES.has(n.type)) return undefined;
  if (n.vector?.anchors.length) return { anchors: n.vector.anchors, closed: n.vector.closed };
  const own = shapeToVector(n);
  if (own) return own;
  const geo = n.derived?.fillGeometry?.[0] ?? n.derived?.strokeGeometry?.[0];
  const d = geo ? paths[geo.pathId] : undefined;
  const v = d ? svgToVector(d) : undefined;
  return v && v.anchors.length > 1 ? { anchors: v.anchors, closed: v.closed } : undefined;
}

/**
 * Form, deren Umriss nahe am Punkt (Seitenkoordinaten) liegt – die oberste zuerst. Texte, Rahmen und Ebenen in
 * Instanzen zählen nicht; gesperrte und ausgeblendete auch nicht.
 */
export function textPathTarget(hits: PathHit[], x: number, y: number, zoom: number, paths: Record<string, string>): TextPathTarget | undefined {
  const tol = TEXT_PATH_TOLERANCE / Math.max(zoom, 1e-6);
  // oberste Form zuerst (später gezeichnet = weiter oben)
  for (let i = hits.length - 1; i >= 0; i--) {
    const h = hits[i]!;
    const b = h.bounds;
    if (h.address.includes(";") || h.node.locked || !h.node.visible) continue;
    if (x < b.x - tol || y < b.y - tol || x > b.x + b.w + tol || y > b.y + b.h + tol) continue;
    const curve = shapeCurve(h.node, paths);
    if (!curve || curve.anchors.length < 2) continue;
    const local = apply(invert(h.world), { x, y });
    const frame = pathFrame(curve);
    const on = frame.at(frame.nearest(local).s);
    const w = apply(h.world, on);
    if (Math.hypot(w.x - x, w.y - y) > tol) continue;
    return { address: h.address, node: h.node, world: h.world, textPath: textOnPathFrom(curve, local), point: w };
  }
  return undefined;
}

/** Punkte des Pfads auf der Seite (zum Hervorheben beim Überfahren und beim gewählten Text) */
export function curveOnPage(curve: VectorPath, world: Matrix): Vec2[] {
  return pathFrame(curve).points.map((p) => apply(world, p));
}

/** Startpunkt-Griff eines Texts auf Pfad: Lage auf der Seite und Richtung (Bogenmaß, Seitenkoordinaten) */
export function startHandle(tp: TextOnPath, world: Matrix): { point: Vec2; angle: number } {
  const { frame, offset } = textPathFrame(tp);
  const p = frame.at(offset);
  const q = apply(world, p), r = apply(world, { x: p.x + Math.cos(p.angle), y: p.y + Math.sin(p.angle) });
  return { point: q, angle: Math.atan2(r.y - q.y, r.x - q.x) };
}

/** Neuer Startpunkt (Versatz in Pfadrichtung) für einen Punkt der Seite, z. B. beim Ziehen des Griffs */
export function offsetAt(tp: TextOnPath, world: Matrix, page: Vec2): number {
  const frame = pathFrame({ anchors: tp.path.anchors, closed: tp.path.closed });
  const s = frame.nearest(apply(invert(world), page)).s;
  return Math.round(s * 100) / 100;
}

/** Pfad beim Skalieren des Knotens mitziehen (Größe vorher → nachher, Ursprung bleibt) */
export function scaleTextPath(tp: TextOnPath, from: Vec2, to: Vec2): TextOnPath {
  const sx = from.x > 1e-6 ? to.x / from.x : 1, sy = from.y > 1e-6 ? to.y / from.y : 1;
  const m = (p: Vec2) => ({ x: p.x * sx, y: p.y * sy });
  const path: VectorPath = { ...tp.path, anchors: tp.path.anchors.map((a) => ({ ...m(a), ...(a.in ? { in: m(a.in) } : {}), ...(a.out ? { out: m(a.out) } : {}) })) };
  const before = pathFrame({ anchors: tp.path.anchors, closed: tp.path.closed }).length;
  const after = pathFrame({ anchors: path.anchors, closed: path.closed }).length;
  return { ...tp, path, offset: before > 0 ? (tp.offset * after) / before : tp.offset };
}

/** Begrenzung des Pfads (Knotenkoordinaten) */
export const curveBounds = (tp: TextOnPath) => vectorBounds(tp.path);

// ---------- Darstellung auf der Überlagerung der Zeichenfläche ----------

/** Ansicht der Zeichenfläche (Ursprung und Zoom) */
interface ViewXY { x: number; y: number; zoom: number }

const toScreen = (v: ViewXY, p: Vec2): Vec2 => ({ x: (p.x - v.x) * v.zoom, y: (p.y - v.y) * v.zoom });

/** Griff in Bildschirmpunkten getroffen? */
export function startHandleHit(tp: TextOnPath, world: Matrix, v: ViewXY, page: Vec2): boolean {
  const h = startHandle(tp, world);
  return Math.hypot(h.point.x - page.x, h.point.y - page.y) * v.zoom <= 7;
}

/**
 * Text auf Pfad zeichnen: beim Überfahren mit dem Textwerkzeug der getroffene Umriss mit Startpunkt (Vorschau wie
 * in Figma), beim gewählten Text der Pfad dünn und der Startpunkt-Griff (Kreis mit Strich quer zum Pfad).
 */
export function drawTextPathOverlay(g: CanvasRenderingContext2D, v: ViewXY, accent: string, hover: TextPathTarget | undefined, edit: { world: Matrix; textPath: TextOnPath } | undefined, dragging: boolean): void {
  const line = (pts: Vec2[], width: number, closed: boolean) => {
    if (pts.length < 2) return;
    g.beginPath();
    pts.forEach((p, i) => { const s = toScreen(v, p); if (i) g.lineTo(s.x, s.y); else g.moveTo(s.x, s.y); });
    if (closed) g.closePath();
    g.strokeStyle = accent; g.lineWidth = width; g.stroke();
  };
  const marker = (p: Vec2, angle: number, hot: boolean) => {
    const s = toScreen(v, p), nx = -Math.sin(angle), ny = Math.cos(angle);
    g.strokeStyle = accent; g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(s.x - nx * 10, s.y - ny * 10); g.lineTo(s.x + nx * 4, s.y + ny * 4); g.stroke();
    g.fillStyle = hot ? accent : "white";
    g.beginPath(); g.arc(s.x, s.y, 4.5, 0, Math.PI * 2); g.fill(); g.stroke();
  };
  if (hover) {
    const curve = hover.textPath.path;
    line(curveOnPage(curve, hover.world), 2, curve.closed);
    const h = startHandle(hover.textPath, hover.world);
    marker(h.point, h.angle, true);
  }
  if (edit) {
    const curve = edit.textPath.path;
    line(curveOnPage(curve, edit.world), 1, curve.closed);
    const h = startHandle(edit.textPath, edit.world);
    marker(h.point, h.angle, dragging);
  }
}

// ---------- Cursor und Markierung beim Bearbeiten ----------

/** Lage des gesetzten Texts auf dem Pfad (aus `layoutText(…).onPath`) */
export interface PathLayout { start: number; shift: number }

/**
 * Stück der geraden Zeile [x0, x1] (Oberkante `top`, Höhe `height`, Grundlinie `baseline`) auf dem Pfad: Ursprung
 * und Drehung für ein gedrehtes Kästchen (Cursor: x0 = x1, Markierung je Zeichen). Knotenkoordinaten.
 */
export function pathBox(tp: TextOnPath, at: PathLayout, x0: number, x1: number, top: number, height: number, baseline: number): { x: number; y: number; angle: number; w: number; h: number } {
  const { frame } = textPathFrame(tp);
  const mid = (x0 + x1) / 2;
  const p = frame.at(at.start + mid);
  // Oberkante der Zeile quer zum Pfad (nach „unten“ im Lesesinn positiv)
  const dy = top - baseline + at.shift;
  const ox = p.x - Math.cos(p.angle) * ((x1 - x0) / 2) - Math.sin(p.angle) * dy;
  const oy = p.y - Math.sin(p.angle) * ((x1 - x0) / 2) + Math.cos(p.angle) * dy;
  return { x: ox, y: oy, angle: p.angle, w: x1 - x0, h: height };
}

/** Stelle der geraden Zeile (x) unter einem Punkt in Knotenkoordinaten */
export function pathXAt(tp: TextOnPath, at: PathLayout, local: Vec2): number {
  const { frame } = textPathFrame(tp);
  let s = frame.nearest(local).s - at.start;
  if (frame.closed && s < 0) s += frame.length;
  return s;
}
