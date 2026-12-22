/**
 * Farben der Auswahl (wie „Selection colors“ in Figma): alle Volltonfarben in Füllungen, Konturen und Textabschnitten
 * der gewählten Ebenen und ihrer Unterebenen (auch in Instanzen, dort ohne Textabschnitte), zusammengefasst nach Farbe und Deckkraft bzw.
 * gebundener Variable. Eine Farbe lässt sich überall in der Auswahl auf einmal ersetzen.
 */
import type { Color, Node, Paint } from "./index.ts";
import type { ResolvedNode } from "./resolve.ts";

type Solid = Extract<Paint, { type: "solid" }>;

/** Fundstelle einer Farbe: Ebene (Adresse), Liste und Index der Füllung; bei Textabschnitten auch der Abschnitt */
export interface ColorRef { address: string; field: "fills" | "stroke" | "runs"; index: number; run?: number }

export interface SelectionColor {
  /** Gruppenschlüssel: `var:<id>` für gebundene Farben, sonst `#rrggbb/<Deckkraft %>` */
  key: string;
  /** Farbe (mit ihrem Alphawert) und Deckkraft der Füllung wie an der ersten Fundstelle */
  color: Color; opacity: number;
  variableId?: string;
  refs: ColorRef[];
}

const hex = (c: Color) => `#${[c.r, c.g, c.b].map((v) => Math.max(0, Math.min(255, Math.round(v * 255))).toString(16).padStart(2, "0")).join("")}`;
const keyOf = (p: Solid) => (p.variable ? `var:${p.variable.variableId}` : `${hex(p.color)}/${Math.round(p.color.a * p.opacity * 100)}`);

/** Farben der Auswahl, häufigste zuerst (bei Gleichstand in der Reihenfolge des Vorkommens); höchstens `max` Gruppen */
export function selectionColors(roots: ResolvedNode[], max = 64): SelectionColor[] {
  const groups = new Map<string, SelectionColor>();
  const add = (p: Paint, ref: ColorRef) => {
    if (p.type !== "solid" || !p.visible) return;
    const k = keyOf(p);
    let g = groups.get(k);
    if (!g) { g = { key: k, color: p.color, opacity: p.opacity, ...(p.variable ? { variableId: p.variable.variableId } : {}), refs: [] }; groups.set(k, g); }
    g.refs.push(ref);
  };
  const seen = new Set<string>();
  const walk = (r: ResolvedNode, depth: number) => {
    if (seen.has(r.address) || depth > 64) return;
    seen.add(r.address);
    const n = r.node;
    n.fills.forEach((p, i) => add(p, { address: r.address, field: "fills", index: i }));
    n.stroke?.paints.forEach((p, i) => add(p, { address: r.address, field: "stroke", index: i }));
    // Textabschnitte in Instanzen lassen sich nicht überschreiben
    if (!r.address.includes(";")) n.text?.runs?.forEach((run, k) => run.fills?.forEach((p, i) => add(p, { address: r.address, field: "runs", index: i, run: k })));
    for (const c of r.children) walk(c, depth + 1);
  };
  for (const r of roots) walk(r, 0);
  return [...groups.values()].map((g, i) => ({ g, i })).sort((a, b) => b.g.refs.length - a.g.refs.length || a.i - b.i).slice(0, max).map((x) => x.g);
}

/**
 * Änderungen je Ebene, um die Fundstellen `refs` durch die Füllung `to` zu ersetzen (Farbe, Deckkraft und
 * Variable; Sichtbarkeit und Mischmodus der einzelnen Füllung bleiben). `nodeAt` liefert die (aufgelöste) Ebene.
 */
export function recolorPatches(refs: ColorRef[], to: Pick<Solid, "color" | "opacity" | "variable">, nodeAt: (address: string) => Node | undefined): { address: string; patch: Partial<Node> }[] {
  const byAddress = new Map<string, ColorRef[]>();
  for (const r of refs) byAddress.set(r.address, [...(byAddress.get(r.address) ?? []), r]);
  const swap = (p: Paint): Paint => {
    if (p.type !== "solid") return p;
    const { variable: _v, ...rest } = p;
    return { ...rest, color: { ...to.color }, opacity: to.opacity, ...(to.variable ? { variable: { ...to.variable } } : {}) };
  };
  const out: { address: string; patch: Partial<Node> }[] = [];
  for (const [address, list] of byAddress) {
    const n = nodeAt(address);
    if (!n) continue;
    const patch: Partial<Node> = {};
    const fills = list.filter((r) => r.field === "fills").map((r) => r.index);
    if (fills.length) patch.fills = n.fills.map((p, i) => (fills.includes(i) ? swap(p) : p));
    const strokes = list.filter((r) => r.field === "stroke").map((r) => r.index);
    if (strokes.length && n.stroke) patch.stroke = { ...n.stroke, paints: n.stroke.paints.map((p, i) => (strokes.includes(i) ? swap(p) : p)) };
    const runs = list.filter((r) => r.field === "runs");
    if (runs.length && n.text?.runs) {
      patch.text = { ...n.text, runs: n.text.runs.map((run, k) => {
        const idx = runs.filter((r) => r.run === k).map((r) => r.index);
        return idx.length && run.fills ? { ...run, fills: run.fills.map((p, i) => (idx.includes(i) ? swap(p) : p)) } : run;
      }) };
    }
    if (Object.keys(patch).length) out.push({ address, patch });
  }
  return out;
}
