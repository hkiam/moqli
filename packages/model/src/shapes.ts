/**
 * Eigene Grundformen als SVG-Pfad (Rahmen des Knotens): Polygon, Stern und Ellipsenbogen (Kreissegment, Ring,
 * Bogenstück). Gemeinsam für Renderer, SVG- und Code-Export.
 */
import type { Node } from "./index.ts";

const f = (v: number) => (Math.abs(v) < 5e-4 ? "0" : String(Math.round(v * 1000) / 1000));
const TAU = Math.PI * 2;

/**
 * Regelmäßiges Polygon bzw. Stern im Rahmen des Knotens (wie in Figma: erste Ecke oben, Ecken füllen den Rahmen
 * aus). Ohne Angabe: Dreieck bzw. fünfzackiger Stern mit Innenradius 0,38.
 */
export function polygonSvg(n: Pick<Node, "type" | "size" | "polygon">): string {
  const star = n.type === "star";
  const k = Math.max(3, Math.min(60, Math.round(n.polygon?.points ?? (star ? 5 : 3))));
  const inner = Math.max(0.01, Math.min(1, n.polygon?.innerRadius ?? 0.382));
  const pts: [number, number][] = [];
  const count = star ? k * 2 : k;
  for (let i = 0; i < count; i++) {
    const a = -Math.PI / 2 + (i * Math.PI * 2) / count, r = star && i % 2 ? inner : 1;
    pts.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const x0 = Math.min(...xs), y0 = Math.min(...ys), sx = n.size.x / (Math.max(...xs) - x0 || 1), sy = n.size.y / (Math.max(...ys) - y0 || 1);
  return pts.map(([x, y], i) => `${i ? "L" : "M"}${((x - x0) * sx).toFixed(3)} ${((y - y0) * sy).toFixed(3)}`).join(" ") + " Z";
}

/** Hat die Ellipse einen Bogen bzw. ein Loch (sonst ist sie eine volle Ellipse)? */
export function hasArc(n: Pick<Node, "type" | "arc">): boolean {
  const a = n.arc;
  return n.type === "ellipse" && !!a && (a.inner > 0.0005 || Math.abs(a.end - a.start) < TAU - 1e-4);
}

/**
 * Ellipse mit Bogen als Pfad: Bogen von `start` bis `end` (im Uhrzeigersinn), mit Innenradius > 0 ein Ring bzw.
 * Ringstück, sonst ein Kreissegment (Tortenstück). Ein voller Ring besteht aus zwei gegenläufigen Ellipsen.
 */
export function ellipseArcSvg(size: { x: number; y: number }, arc: { start: number; end: number; inner: number }): string {
  const rx = size.x / 2, ry = size.y / 2, cx = rx, cy = ry;
  const inner = Math.max(0, Math.min(0.999, arc.inner));
  let sweep = arc.end - arc.start;
  if (sweep < 0) sweep += TAU * Math.ceil(-sweep / TAU);
  const full = sweep >= TAU - 1e-4;
  if (full) sweep = TAU;
  const pt = (t: number, k: number) => `${f(cx + rx * k * Math.cos(t))} ${f(cy + ry * k * Math.sin(t))}`;
  /** Bogen von t0 nach t1 (Richtung über dir: 1 = im Uhrzeigersinn) auf der Ellipse mit Faktor k */
  const arcTo = (t0: number, t1: number, k: number, dir: 0 | 1) => {
    const large = Math.abs(t1 - t0) > Math.PI ? 1 : 0;
    return `A${f(rx * k)} ${f(ry * k)} 0 ${large} ${dir} ${pt(t1, k)}`;
  };
  const s = arc.start, e = arc.start + sweep;
  if (full) {
    // zwei Halbbögen außen (im Uhrzeigersinn), innen gegenläufig → Loch auch bei „nonzero“
    const outer = `M${pt(s, 1)}${arcTo(s, s + Math.PI, 1, 1)}${arcTo(s + Math.PI, s + TAU, 1, 1)}Z`;
    return inner > 0 ? `${outer}M${pt(s, inner)}${arcTo(s, s - Math.PI, inner, 0)}${arcTo(s - Math.PI, s - TAU, inner, 0)}Z` : outer;
  }
  const outer = `M${pt(s, 1)}${arcTo(s, e, 1, 1)}`;
  if (inner > 0) return `${outer}L${pt(e, inner)}${arcTo(e, s, inner, 0)}Z`;
  return `${outer}L${f(cx)} ${f(cy)}Z`;
}

/** Pfad einer eigenen Grundform (Polygon, Stern, Ellipse mit Bogen); sonst undefined */
export function ownShapeSvg(n: Pick<Node, "type" | "size" | "polygon" | "arc">): string | undefined {
  if (n.type === "polygon" || n.type === "star") return polygonSvg(n);
  if (n.type === "ellipse" && hasArc(n)) return ellipseArcSvg(n.size, n.arc!);
  return undefined;
}
