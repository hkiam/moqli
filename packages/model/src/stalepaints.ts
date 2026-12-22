/**
 * Veraltete Farben an Variablen-gebundenen Flächen korrigieren. Figma speichert neben der Bindung die zuletzt
 * berechnete Farbe; nach Änderungen an Variablen (oder bei überschriebenen Füllungen in Instanzen) passt sie
 * manchmal zu keinem Wert der Variablen mehr – angezeigt wird in Figma aber der Variablenwert. Passt die
 * gespeicherte Farbe zu keinem Mode, wird der Wert im Standard-Mode übernommen; Farben, die zu irgendeinem Mode
 * passen (z. B. Frames im dunklen Mode), bleiben unverändert.
 */
import type { Color, MoqliDocument, Node, Paint, Variable } from "./index.ts";

const isColor = (v: unknown): v is Color => !!v && typeof v === "object" && "r" in v && "g" in v && "b" in v;
const near = (a: Color, b: Color) => Math.abs(a.r - b.r) < 0.01 && Math.abs(a.g - b.g) < 0.01 && Math.abs(a.b - b.b) < 0.01 && Math.abs((a.a ?? 1) - (b.a ?? 1)) < 0.01;

export function fixStaleVariablePaints(doc: MoqliDocument): { doc: MoqliDocument; changed: number } {
  const cache = new Map<string, { all: Color[]; def: Color | undefined }>();
  /** alle möglichen Werte (jeder Mode jeder Stufe) und der Wert in den Standard-Modes */
  const values = (id: string) => {
    let r = cache.get(id);
    if (r) return r;
    const all: Color[] = [];
    let def: Color | undefined;
    const walk = (v: Variable | undefined, depth: number, isDefault: boolean) => {
      if (!v || depth > 16) return;
      const c = doc.variableCollections[v.collectionId];
      const defMode = c?.defaultModeId ?? c?.modes[0]?.id ?? Object.keys(v.valuesByMode)[0];
      for (const [mode, val] of Object.entries(v.valuesByMode)) {
        const d = isDefault && mode === defMode;
        if (val && typeof val === "object" && "alias" in val) walk(doc.variables[String((val as { alias: unknown }).alias)], depth + 1, d);
        else if (isColor(val)) { all.push(val); if (d) def = val; }
      }
    };
    walk(doc.variables[id], 0, true);
    r = { all, def };
    cache.set(id, r);
    return r;
  };
  let changed = 0;
  const fix = (list: Paint[] | undefined): Paint[] | undefined => {
    if (!list?.some((p) => p.type === "solid" && p.variable)) return undefined;
    let touched = false;
    const out = list.map((p) => {
      if (p.type !== "solid" || !p.variable) return p;
      const { all, def } = values(p.variable.variableId);
      if (!def || !all.length || all.some((c) => near(c, p.color))) return p;
      touched = true;
      changed++;
      return { ...p, color: { ...def } };
    });
    return touched ? out : undefined;
  };
  const props = <T extends { fills?: Paint[]; stroke?: Node["stroke"] }>(o: T): T | undefined => {
    const f = fix(o.fills), s = fix(o.stroke?.paints);
    if (!f && !s) return undefined;
    return { ...o, ...(f ? { fills: f } : {}), ...(s && o.stroke ? { stroke: { ...o.stroke, paints: s } } : {}) };
  };
  const nodes: MoqliDocument["nodes"] = {};
  for (const [id, n] of Object.entries(doc.nodes)) {
    let m: Node | undefined = props(n);
    const ov = n.component?.overrides;
    if (ov?.some((o) => o.props.fills || o.props.stroke)) {
      const next = ov.map((o) => { const p = props(o.props); return p ? { ...o, props: p } : o; });
      if (next.some((o, i) => o !== ov[i])) m = { ...(m ?? n), component: { ...n.component!, overrides: next } };
    }
    nodes[id] = m ?? n;
  }
  return { doc: changed ? { ...doc, nodes } : doc, changed };
}
