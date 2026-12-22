/**
 * Box-Modell im Dev Mode (Welle 14.1), wie in Figma: von außen nach innen Abstand zum Elternrahmen,
 * Kontur (Stärke je Seite), Innenabstand (aus Auto Layout bzw. Grid) und Inhalt (Größe ohne Innenabstand
 * und – bei innen liegender Kontur, die das Layout einrechnet – ohne Kontur).
 */
import { strokeSides, type MoqliDocument, type Node } from "@moqli/model";

export interface Sides { top: number; right: number; bottom: number; left: number }
export interface BoxModel {
  /** Abstand zu den Kanten des Elternrahmens (fehlt bei Ebenen direkt auf der Seite) */
  parent?: Sides & { name: string };
  /** Konturstärke je Seite und Lage (fehlt ohne sichtbare Kontur) */
  border?: Sides & { align: "inside" | "center" | "outside" };
  /** Innenabstand aus Auto Layout oder Grid (fehlt ohne Layout) */
  padding?: Sides;
  size: { w: number; h: number };
  content: { w: number; h: number };
}

const r2 = (v: number) => { const r = Math.round(v * 100) / 100; return Object.is(r, -0) ? 0 : r; };
const same = (s: Sides) => s.top === s.right && s.top === s.bottom && s.top === s.left;

/** Rahmen der Ebene in Koordinaten des Elternknotens (auch gedreht: umschließendes Rechteck) */
function localBox(n: Node) {
  const [a, b, c, d, e, f] = n.transform;
  const xs = [0, a * n.size.x, c * n.size.y, a * n.size.x + c * n.size.y].map((v) => v + e);
  const ys = [0, b * n.size.x, d * n.size.y, b * n.size.x + d * n.size.y].map((v) => v + f);
  return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
}

export function boxModel(doc: Pick<MoqliDocument, "nodes">, n: Node, parent: Node | undefined): BoxModel {
  const out: BoxModel = { size: { w: r2(n.size.x), h: r2(n.size.y) }, content: { w: 0, h: 0 } };
  if (parent && parent.type !== "page" && parent.type !== "document") {
    const b = localBox(n);
    out.parent = { name: parent.name, top: r2(b.y), left: r2(b.x), right: r2(parent.size.x - b.x - b.w), bottom: r2(parent.size.y - b.y - b.h) };
  }
  const visible = n.stroke && n.stroke.paints.some((p) => p.visible) && n.stroke.weight > 0;
  if (visible) {
    const s = strokeSides(n, doc as MoqliDocument) ?? { top: n.stroke!.weight, right: n.stroke!.weight, bottom: n.stroke!.weight, left: n.stroke!.weight };
    out.border = { top: r2(s.top), right: r2(s.right), bottom: r2(s.bottom), left: r2(s.left), align: n.stroke!.align };
  }
  const pad = n.autoLayout?.padding ?? n.grid?.padding;
  if (pad) out.padding = { top: r2(pad.top), right: r2(pad.right), bottom: r2(pad.bottom), left: r2(pad.left) };
  // Konturen zählen nur mit, wenn das Layout sie einrechnet (Figma „Strokes included in layout“)
  const inner = out.border && n.autoLayout?.strokesIncluded && out.border.align !== "outside" ? out.border : undefined;
  const k = inner?.align === "center" ? 0.5 : 1;
  const p = out.padding ?? { top: 0, right: 0, bottom: 0, left: 0 };
  out.content = {
    w: r2(Math.max(0, n.size.x - p.left - p.right - (inner ? (inner.left + inner.right) * k : 0))),
    h: r2(Math.max(0, n.size.y - p.top - p.bottom - (inner ? (inner.top + inner.bottom) * k : 0))),
  };
  return out;
}

/** Kurzform wie CSS: „8“, „8 16“, „8 16 4“ bzw. „8 16 4 2“ (Werte schon formatiert) */
export function sidesText(s: Sides, fmt: (v: number) => string = String): string {
  if (same(s)) return fmt(s.top);
  if (s.top === s.bottom && s.left === s.right) return `${fmt(s.top)} ${fmt(s.right)}`;
  if (s.left === s.right) return `${fmt(s.top)} ${fmt(s.right)} ${fmt(s.bottom)}`;
  return `${fmt(s.top)} ${fmt(s.right)} ${fmt(s.bottom)} ${fmt(s.left)}`;
}
