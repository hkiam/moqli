/**
 * Constraints: Wie Kinder eines Rahmens (ohne Auto Layout oder absolut positioniert) einer Größenänderung folgen –
 * links/oben bleiben, rechts/unten mitwandern, mittig, an beiden Kanten strecken oder anteilig skalieren.
 * Gestreckte Rahmen geben die Änderung an ihre Kinder weiter. Von Figma abgeleitete Vektorpfade werden
 * mitskaliert; Rechtecke, Ellipsen und Rahmen zeichnet der Renderer dann aus der Form.
 */
import type { Constraint, MoqliDocument, Node, NodeId, Vec2 } from "./index.ts";
import { buildChildIndex, childrenOf } from "./index.ts";
import { inFlow } from "./layout.ts";
import { mapVector, pathHash } from "./vector.ts";

const SHAPES = new Set(["frame", "rectangle", "ellipse", "component", "component-set", "section"]);
const r2 = (n: number) => Math.round(n * 100) / 100;

/** SVG-Pfaddaten (absolute M/L/C/Q/Z) skalieren */
export function scalePathData(d: string, sx: number, sy: number): string {
  return d.replace(/([MLCQZmlcqz])([^MLCQZmlcqz]*)/g, (_, cmd: string, args: string) => {
    const nums = args.match(/-?\d*\.?\d+(?:e[-+]?\d+)?/gi) ?? [];
    return cmd + nums.map((v, i) => String(Math.round(Number(v) * (i % 2 ? sy : sx) * 1e4) / 1e4)).join(" ");
  });
}

export interface ConstraintResult {
  updated: Record<NodeId, Partial<Node>>;
  /** neue (skalierte) Pfade für `doc.paths` */
  paths: Record<string, string>;
  /** Texte mit neuer Größe – müssen neu gesetzt werden */
  texts: NodeId[];
}

/** Kinder von `parentId` an die neue Größe anpassen (die Größe des Elternknotens selbst setzt der Aufrufer) */
export function constrain(doc: MoqliDocument, parentId: NodeId, oldSize: Vec2, newSize: Vec2, children?: Map<NodeId, Node[]>): ConstraintResult {
  const index = children ?? buildChildIndex(doc);
  const out: ConstraintResult = { updated: {}, paths: {}, texts: [] };
  /** `scaling`: der Knoten selbst wird skaliert (direkt gezogen oder über „Skalieren“ seines Elternknotens) */
  const visit = (pid: NodeId, from: Vec2, to: Vec2, depth: number, scaling: boolean) => {
    const p = doc.nodes[pid];
    // Instanzinhalte legt layoutInstance (virtuelle Ebenen), nicht constrain
    if (!p || p.type === "instance" || depth > 50) return;
    if (Math.abs(from.x - to.x) < 1e-6 && Math.abs(from.y - to.y) < 1e-6) return;
    // Gruppen und boolesche Formen haben keine eigenen Constraints für ihre Kinder: Wird die Gruppe skaliert, skaliert
    // alles mit (wie in Figma); gestreckt durch die Constraints eines Rahmens bleiben ihre Kinder wie bisher
    const scaled = p.type === "group" || p.type === "boolean";
    if (scaled && !scaling) return;
    for (const k of childrenOf(doc, pid, index)) {
      if (inFlow(k, p)) continue;
      const c = scaled ? { horizontal: "scale" as Constraint, vertical: "scale" as Constraint } : k.constraints ?? { horizontal: "start" as Constraint, vertical: "start" as Constraint };
      const [a, b, cc, d, tx, ty] = k.transform;
      const xs = [0, a * k.size.x, cc * k.size.y, a * k.size.x + cc * k.size.y], ys = [0, b * k.size.x, d * k.size.y, b * k.size.x + d * k.size.y];
      const box = { x: tx + Math.min(...xs), y: ty + Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
      const aligned = Math.abs(b) < 1e-6 && Math.abs(cc) < 1e-6 && a > 0 && d > 0;
      const axis = (con: Constraint, pos: number, len: number, P: number, P2: number, canResize: boolean) => {
        const dd = P2 - P;
        if (con === "end") return { pos: pos + dd, len };
        if (con === "center") return { pos: pos + dd / 2, len };
        if (con === "stretch") return canResize ? { pos, len: Math.max(0.01, len + dd) } : { pos, len };
        if (con === "scale") { const f = P ? P2 / P : 1; return canResize ? { pos: pos * f, len: len * f } : { pos: pos * f + (len * f - len) / 2, len }; }
        return { pos, len };
      };
      const text = k.text?.autoResize;
      const canW = aligned && text !== "width-and-height";
      const canH = aligned && text !== "width-and-height" && text !== "height" && !(k.type === "line");
      const nx = axis(c.horizontal, box.x, box.w, from.x, to.x, canW);
      const ny = axis(c.vertical, box.y, box.h, from.y, to.y, canH);
      const patch: Partial<Node> = {};
      const size = aligned ? { x: r2(nx.len), y: r2(ny.len) } : k.size;
      const moveX = nx.pos - box.x, moveY = ny.pos - box.y;
      if (Math.abs(moveX) > 1e-3 || Math.abs(moveY) > 1e-3) patch.transform = [a, b, cc, d, r2(tx + moveX), r2(ty + moveY)];
      const resized = Math.abs(size.x - k.size.x) > 1e-3 || Math.abs(size.y - k.size.y) > 1e-3;
      if (resized) {
        patch.size = size;
        const sx = k.size.x ? size.x / k.size.x : 1, sy = k.size.y ? size.y / k.size.y : 1;
        if (k.vector) patch.vector = mapVector(k.vector, (q) => ({ x: q.x * sx, y: q.y * sy }));
        const der = k.derived;
        if (der && (der.fillGeometry || der.strokeGeometry) && k.type !== "text") {
          if (SHAPES.has(k.type)) {
            const { fillGeometry: _f, strokeGeometry: _s, ...rest } = der;
            patch.derived = Object.keys(rest).length ? rest : undefined;
          } else {
            const scale = (list: typeof der.fillGeometry) => list?.map((g) => {
              const src = doc.paths[g.pathId] ?? out.paths[g.pathId];
              if (!src) return g;
              const data = scalePathData(src, sx, sy);
              const id = `s:${pathHash(data)}`;
              out.paths[id] = data;
              return { ...g, pathId: id };
            });
            patch.derived = { ...der, ...(der.fillGeometry ? { fillGeometry: scale(der.fillGeometry) } : {}), ...(der.strokeGeometry ? { strokeGeometry: scale(der.strokeGeometry) } : {}) };
          }
        }
        if (k.type === "text") out.texts.push(k.id);
        // Kinder gestreckter Rahmen folgen (Auto Layout rechnet der Aufrufer per reflow nach)
        if (!k.autoLayout) visit(k.id, k.size, size, depth + 1, scaled || (c.horizontal === "scale" && c.vertical === "scale"));
      }
      if (Object.keys(patch).length) out.updated[k.id] = { ...out.updated[k.id], ...patch };
    }
  };
  visit(parentId, oldSize, newSize, 0, true);
  return out;
}
