/**
 * Auto Layout neu berechnen (wie Figmas Stack-Layout): Kinder entlang der Hauptachse mit Abstand und Innenabstand,
 * Ausrichtung auf beiden Achsen, „Hug“ (Größe folgt dem Inhalt), „Füllen“ (grow) und „Strecken“ (alignSelf).
 *
 * `reflow` startet bei geänderten Knoten und rechnet nur die betroffenen Auto-Layout-Rahmen: nach oben, solange
 * sich Größen ändern, und nach unten in Kinder, die gestreckt oder gefüllt werden. Gedrehte Kinder werden mit
 * ihrer Größe (nicht der gedrehten Hülle) gelegt; Instanz-Inneres bleibt unberührt (kommt aus abgeleiteten Daten).
 */
import type { AutoLayout, MoqliDocument, Node, NodeId, Vec2 } from "./index.ts";
import { buildChildIndex, childrenOf } from "./index.ts";
import { freeGridCell, gridGeometry, gridPlace } from "./grid.ts";
import { effectivePadding } from "./devices.ts";
import { constrain } from "./constraints.ts";

const EPS = 0.01;
const r2 = (n: number) => Math.round(n * 100) / 100;
const same = (a: number, b: number) => Math.abs(a - b) < EPS;

type Axis = "x" | "y";

/** Liegt der Knoten im Fluss eines Auto-Layout-Elternknotens? */
export function inFlow(n: Node, parent: Node | undefined): boolean {
  return (!!parent?.autoLayout || !!parent?.grid) && n.visible && !n.layoutChild?.absolute;
}

export function reflow(doc: MoqliDocument, changed: Iterable<NodeId>, children?: Map<NodeId, Node[]>): Record<NodeId, Partial<Node>> {
  const index = children ?? buildChildIndex(doc);
  const out: Record<NodeId, Partial<Node>> = {};
  const get = (id: NodeId): Node | undefined => { const n = doc.nodes[id]; return n && out[id] ? { ...n, ...out[id] } : n; };
  const depth = (id: NodeId) => { let d = 0; for (let n = doc.nodes[id]; n?.parentId && d < 500; n = doc.nodes[n.parentId]) d++; return d; };

  const queue = new Map<NodeId, number>();
  const enqueue = (id: NodeId | null | undefined) => { const n = id ? get(id) : undefined; if (id && (n?.autoLayout || n?.grid) && n.type !== "instance" && !queue.has(id)) queue.set(id, depth(id)); };
  for (const id of changed) {
    const n = get(id);
    if (!n) continue;
    enqueue(id);
    enqueue(n.parentId);
  }

  /** Achsen, die der Elternknoten vorgibt (Strecken oder Füllen) – dort gilt kein „Hug“ */
  const forced = (n: Node): Record<Axis, boolean> => {
    const p = n.parentId ? get(n.parentId) : undefined;
    const f = { x: false, y: false };
    if (!p?.autoLayout || !inFlow(n, p)) return f;
    const main: Axis = p.autoLayout.direction === "horizontal" ? "x" : "y";
    const cross: Axis = main === "x" ? "y" : "x";
    if ((n.layoutChild?.grow ?? 0) > 0 && p.autoLayout.primarySizing === "fixed") f[main] = true;
    if (n.layoutChild?.alignSelf === "stretch") f[cross] = true;
    return f;
  };

  const setNode = (id: NodeId, patch: { size?: Vec2; x?: number; y?: number }) => {
    const n = get(id)!;
    const next: Partial<Node> = {};
    if (patch.size && (!same(patch.size.x, n.size.x) || !same(patch.size.y, n.size.y))) next.size = { x: r2(patch.size.x), y: r2(patch.size.y) };
    const t = n.transform;
    const x = patch.x ?? t[4], y = patch.y ?? t[5];
    if (!same(x, t[4]) || !same(y, t[5])) next.transform = [t[0], t[1], t[2], t[3], r2(x), r2(y)];
    if (Object.keys(next).length) { out[id] = { ...out[id], ...next }; if (next.size) follow(id, n.size, next.size); return next; }
    return undefined;
  };

  /**
   * Größe geändert: Kinder außerhalb des Flusses (absolut positioniert bzw. in Rahmen ohne Auto Layout) folgen ihren
   * Constraints wie in Figma – z. B. die Unterkante eines gestreckten Eingabefelds. Neu skalierte Vektorpfade kann
   * reflow nicht ablegen; Vektoren behalten dann ihre Geometrie.
   */
  const view = { ...doc, nodes: new Proxy(doc.nodes, { get: (t, k) => (typeof k === "string" ? get(k) : Reflect.get(t, k)) }) } as MoqliDocument;
  const viewIndex = { get: (id: NodeId) => index.get(id)?.map((k) => get(k.id)!) } as Map<NodeId, Node[]>;
  function follow(id: NodeId, from: Vec2, to: Vec2) {
    const p = get(id);
    if (!p || p.type === "instance" || p.type === "group") return;
    if (!(index.get(id) ?? []).some((k) => !inFlow(get(k.id)!, p))) return;
    const c = constrain(view, id, from, to, viewIndex);
    for (const [cid, patch] of Object.entries(c.updated)) {
      const scaled = [...(patch.derived?.fillGeometry ?? []), ...(patch.derived?.strokeGeometry ?? [])].some((g) => g.pathId in c.paths);
      const { derived: _d, ...rest } = patch;
      out[cid] = { ...out[cid], ...(scaled ? rest : patch) };
      const k = get(cid);
      if (patch.size && (k?.autoLayout || k?.grid)) enqueue(cid);
    }
  }

  /** Hülle eines Kindes im Elternknoten (gedrehte Kinder: umschließendes Rechteck) und Versatz zum Ursprung */
  const extent = (k: Node, size: Vec2) => {
    const [a, b, c, d] = k.transform;
    const xs = [0, a * size.x, c * size.y, a * size.x + c * size.y], ys = [0, b * size.x, d * size.y, b * size.x + d * size.y];
    const ox = Math.min(...xs), oy = Math.min(...ys);
    return { x: Math.max(...xs) - ox, y: Math.max(...ys) - oy, ox, oy };
  };
  const axisAligned = (k: Node) => Math.abs(k.transform[1]) < 1e-6 && Math.abs(k.transform[2]) < 1e-6 && k.transform[0] > 0 && k.transform[3] > 0;
  /** Darf das Kind in einer Achse gestreckt bzw. gefüllt werden? (Linien haben keine Höhe, gedrehte bleiben, wie sie sind) */
  /** Mindest- und Höchstmaß des Knotens in einer Achse anwenden */
  const limit = (k: Node, axis: Axis, v: number) => {
    const l = k.sizeLimits;
    if (!l) return v;
    const lo = axis === "x" ? l.minWidth : l.minHeight, hi = axis === "x" ? l.maxWidth : l.maxHeight;
    if (hi !== undefined) v = Math.min(v, hi);
    if (lo !== undefined) v = Math.max(v, lo);
    return v;
  };
  const resizable = (k: Node, axis: Axis) => axisAligned(k) && !(k.type === "line" && axis === "y") && k.text?.autoResize !== "width-and-height" && !(k.text?.autoResize === "height" && axis === "y");

  /** Grid: Kinder ohne Zelle bekommen die erste freie, dann liegen alle in ihren Zellen (Rahmengröße bleibt) */
  const layoutGrid = (f: Node) => {
    const all = childrenOf(doc, f.id, index).map((k) => get(k.id)!);
    let kids = all.filter((k) => inFlow(k, f));
    for (const k of kids) {
      if (k.gridChild) continue;
      out[k.id] = { ...out[k.id], gridChild: freeGridCell(f.grid!, kids.map((x) => get(x.id)!)) };
    }
    kids = kids.map((k) => get(k.id)!);
    const geo = gridGeometry(f, kids);
    if (!geo) return;
    for (const k of kids) setNode(k.id, gridPlace(f, geo, k));
  };

  const layout = (fid: NodeId) => {
    const f = get(fid);
    if (f?.grid && f.type !== "instance") { layoutGrid(f); return; }
    const al = f?.autoLayout;
    // Instanz-Inneres kommt aus der Komponente (abgeleitete Daten), die Instanz selbst wird nur als Kind gelegt
    if (!f || !al || f.type === "instance") return;
    // Ausgeblendete Rahmen legt Figma nicht neu (Größe und Lage der Kinder bleiben gespeichert)
    if (!f.visible) return;
    const main: Axis = al.direction === "horizontal" ? "x" : "y";
    const cross: Axis = main === "x" ? "y" : "x";
    const pad = effectivePadding(f);
    const padStart = main === "x" ? pad.left : pad.top;
    const padEnd = main === "x" ? pad.right : pad.bottom;
    const crossStart = main === "x" ? pad.top : pad.left;
    const crossEnd = main === "x" ? pad.bottom : pad.right;
    const kids = childrenOf(doc, fid, index).map((k) => get(k.id)!).filter((k) => inFlow(k, f));
    // Ohne Kinder im Fluss behält Figma die Größe des Rahmens
    if (!kids.length) return;
    const fixedByParent = forced(f);
    const hugMain = al.primarySizing === "hug" && !fixedByParent[main];
    const hugCross = al.counterSizing === "hug" && !fixedByParent[cross];

    // Größen der Kinder (Füllen und Strecken überschreiben sie) und ihre Hüllen im Rahmen
    const size = new Map<NodeId, Vec2>(kids.map((k) => [k.id, { ...k.size }]));
    // Konturen außen bzw. mittig zählen auf Wunsch zur Hülle (Figma „Strokes included in layout“)
    const strokeOut = (k: Node) => !al.strokesIncluded || !k.stroke || !k.stroke.paints.some((p) => p.visible) ? 0 : k.stroke.align === "outside" ? k.stroke.weight : k.stroke.align === "center" ? k.stroke.weight / 2 : 0;
    const ext = (k: Node) => {
      const e = extent(k, size.get(k.id)!), so = strokeOut(k);
      return so ? { x: e.x + 2 * so, y: e.y + 2 * so, ox: e.ox - so, oy: e.oy - so } : e;
    };
    // Grundlinie (nebeneinander, „Text an Basislinie“): Abstand der ersten Textzeile von der Oberkante
    const baselines = al.counterAlign === "baseline" && main === "x" ? new Map(kids.map((k) => [k.id, baselineOf(doc, index, k) + ext(k).oy - extent(k, size.get(k.id)!).oy])) : undefined;
    let frameMain = f.size[main], frameCross = f.size[cross];
    const inner0 = frameMain - padStart - padEnd;
    // Zeilen: mit Umbruch (nur horizontal, fester Hauptachse) so viele Kinder je Zeile, wie hineinpassen
    const lines: Node[][] = [];
    if (al.wrap && main === "x" && !hugMain) {
      let line: Node[] = [], used = 0;
      for (const k of kids) {
        const w = ext(k)[main];
        if (line.length && used + al.spacing + w > inner0 + EPS) { lines.push(line); line = []; used = 0; }
        used += (line.length ? al.spacing : 0) + w;
        line.push(k);
      }
      if (line.length) lines.push(line);
    } else lines.push(kids);
    const wrapped = al.wrap && main === "x" && !hugMain;
    const crossGap = Number.isFinite(al.counterSpacing) ? al.counterSpacing! : al.spacing;
    // „Verteilen“ mit fester Hauptachse: der gespeicherte Abstand gilt nicht (Figma nutzt ihn nur für festen Abstand)
    const between = al.primaryAlign === "space-between" && !hugMain;
    const spacing = between ? 0 : al.spacing;

    if (hugMain) frameMain = limit(f, main, padStart + padEnd + Math.max(0, kids.length - 1) * al.spacing + kids.reduce((s, k) => s + ext(k)[main], 0));
    let anyGrow = false;
    if (!hugMain) for (const line of lines) {
      const growers = line.filter((k) => (k.layoutChild?.grow ?? 0) > 0 && resizable(k, main));
      if (!growers.length) continue;
      anyGrow = true;
      const fixed = line.filter((k) => !growers.includes(k)).reduce((s, k) => s + ext(k)[main], 0);
      const free = Math.max(0, frameMain - padStart - padEnd - Math.max(0, line.length - 1) * spacing - fixed);
      const weight = growers.reduce((s, k) => s + (k.layoutChild?.grow ?? 0), 0);
      for (const k of growers) size.get(k.id)![main] = limit(k, main, free * (k.layoutChild!.grow / weight));
    }
    // Zeilenhöhen (Querachse); gestreckte Kinder zählen mit ihrer bisherigen Größe (wie in Figma), gestreckte Texte
    // mit der Höhe ihres Inhalts: eingeblendete Texte tragen sonst die veraltete Größe aus dem ausgeblendeten Zustand
    // (Figma legt Ausgeblendetes nicht neu) und blähen die Hülle auf
    const stretchesCross = (k: Node) => k.layoutChild?.alignSelf === "stretch" && resizable(k, cross);
    const crossOf = (k: Node) => {
      const e = ext(k)[cross], content = k.text && stretchesCross(k) && !k.transform[1] && !k.transform[2] ? k.derived?.text?.layoutSize[cross] : undefined;
      return content !== undefined && content > 0 && content < e ? Math.ceil(content) : e;
    };
    const lineCross = lines.map((line) => baselines
      ? Math.max(0, ...line.map((k) => baselines.get(k.id)!)) + Math.max(0, ...line.map((k) => ext(k)[cross] - baselines.get(k.id)!))
      : Math.max(0, ...line.map(crossOf)));
    if (hugCross) frameCross = limit(f, cross, crossStart + crossEnd + lineCross.reduce((s, h) => s + h, 0) + Math.max(0, lines.length - 1) * crossGap);
    // Darf negativ werden (Innenabstand größer als der Rahmen): mittig ausgerichtete Kinder ragen dann wie in Figma hinaus
    const innerCross = frameCross - crossStart - crossEnd;
    const inner = frameMain - padStart - padEnd;

    // Positionen
    let lineStart = crossStart;
    lines.forEach((line, li) => {
      const lc = wrapped ? lineCross[li]! : innerCross;
      for (const k of line) if (stretchesCross(k)) size.get(k.id)![cross] = limit(k, cross, Math.max(0, lc));
      const total = line.reduce((s, k) => s + ext(k)[main], 0);
      const gaps = Math.max(0, line.length - 1) * spacing;
      let pos = padStart, gap = spacing;
      if (!hugMain && !anyGrow) {
        // Bei Überlauf bleibt die Ausrichtung: mittig ragt der Inhalt nach beiden Seiten hinaus, rechts/unten nach vorn
        const rest = inner - total - gaps;
        // „Verteilen“ mit nur einem Kind: Figma zentriert es
        if (al.primaryAlign === "center" || (between && line.length === 1)) pos += rest / 2;
        else if (al.primaryAlign === "end") pos += rest;
        // Verteilen: bei Überlauf Abstand 0
        else if (between && line.length > 1) gap = Math.max(0, (inner - total) / (line.length - 1));
      }
      for (const k of line) {
        const e = ext(k);
        let c = lineStart;
        // Gestreckte Kinder füllen die Zeile; bremst sie ein Höchstmaß, gilt wieder die Ausrichtung
        if (al.counterAlign === "center") c += (lc - e[cross]) / 2;
        else if (al.counterAlign === "end") c += lc - e[cross];
        else if (baselines) c += Math.max(...line.map((x) => baselines.get(x.id)!)) - baselines.get(k.id)!;
        const px = main === "x" ? pos : c, py = main === "x" ? c : pos;
        const changed = setNode(k.id, { size: size.get(k.id)!, x: px - e.ox, y: py - e.oy });
        // Kind mit eigenem Auto Layout muss nachziehen, wenn sich seine Größe geändert hat
        if (changed?.size) enqueue(k.id);
        pos += e[main] + gap;
      }
      lineStart += lc + crossGap;
    });
    const fs = main === "x" ? { x: frameMain, y: frameCross } : { x: frameCross, y: frameMain };
    const changedFrame = setNode(fid, { size: fs });
    if (changedFrame?.size) { const p = f.parentId ? get(f.parentId) : undefined; if (p && inFlow(f, p)) enqueue(p.id); }
  };

  // Tiefste Rahmen zuerst (Hug wächst von innen nach außen); Begrenzung gegen Schwingen
  for (let i = 0; queue.size && i < 2000; i++) {
    let best: NodeId | undefined, bd = -1;
    for (const [id, d] of queue) if (d > bd) { best = id; bd = d; }
    queue.delete(best!);
    layout(best!);
  }
  return out;
}

/**
 * Grundlinie der ersten Textzeile (Abstand von der Oberkante, angenähert: Oberlänge 80 % der Schriftgröße, mittig in
 * der Zeilenhöhe). Rahmen nehmen die Grundlinie ihres ersten Texts (auch verschachtelt), sonst die Unterkante.
 */
export function baselineOf(doc: MoqliDocument, index: Map<NodeId, Node[]>, n: Node, depth = 0): number {
  if (n.text) {
    const st = n.text.style, fs = st.fontSize;
    const lh = st.lineHeight.unit === "px" ? st.lineHeight.value : st.lineHeight.unit === "percent" ? (fs * st.lineHeight.value) / 100 : fs * 1.2;
    return (lh - fs) / 2 + fs * 0.8;
  }
  if (depth < 8) for (const k of childrenOf(doc, n.id, index)) {
    if (!k.visible) continue;
    const b = firstTextBaseline(doc, index, k, depth + 1);
    if (b !== undefined) return k.transform[5] + b;
  }
  return n.size.y;
}
function firstTextBaseline(doc: MoqliDocument, index: Map<NodeId, Node[]>, n: Node, depth: number): number | undefined {
  if (n.text) return baselineOf(doc, index, n, depth);
  if (depth > 8) return undefined;
  for (const k of childrenOf(doc, n.id, index)) {
    if (!k.visible) continue;
    const b = firstTextBaseline(doc, index, k, depth + 1);
    if (b !== undefined) return k.transform[5] + b;
  }
  return undefined;
}

/**
 * Auto Layout aus der bestehenden Anordnung ableiten (wie „Auto Layout hinzufügen“ in Figma): Richtung nach der
 * Achse, auf der sich die Kinder am wenigsten überlappen; Abstand = Median der Lücken; Innenabstand aus den Rändern;
 * Ausrichtung quer zur Richtung aus gemeinsamen Kanten bzw. Mitten. Liefert auch die Reihenfolge im Fluss.
 */
export function inferAutoLayout(frame: Node, kids: Node[]): { autoLayout: AutoLayout; order: NodeId[] } {
  const boxes = kids.filter((k) => k.visible && !k.layoutChild?.absolute).map((k) => {
    const m = k.transform;
    const xs = [m[4], m[0] * k.size.x + m[4], m[2] * k.size.y + m[4], m[0] * k.size.x + m[2] * k.size.y + m[4]];
    const ys = [m[5], m[1] * k.size.x + m[5], m[3] * k.size.y + m[5], m[1] * k.size.x + m[3] * k.size.y + m[5]];
    return { id: k.id, x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
  });
  type Box = (typeof boxes)[number];
  const base: AutoLayout = { direction: "vertical", spacing: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 }, primaryAlign: "start", counterAlign: "start", primarySizing: "fixed", counterSizing: "fixed", wrap: false };
  // leerer Rahmen: Größe bleibt, übliche Abstände zum Befüllen (wie der „+“-Knopf im Inspektor)
  if (!boxes.length) return { autoLayout: { ...base, spacing: 16, padding: { top: 16, right: 16, bottom: 16, left: 16 } }, order: [] };

  const overlap = (axis: "x" | "y") => {
    const s = [...boxes].sort((a, b) => (axis === "x" ? a.x0 - b.x0 : a.y0 - b.y0));
    let o = 0;
    for (let i = 1; i < s.length; i++) o += Math.max(0, axis === "x" ? s[i - 1]!.x1 - s[i]!.x0 : s[i - 1]!.y1 - s[i]!.y0);
    return o;
  };
  const ox = overlap("x"), oy = overlap("y");
  const spread = (k: "x" | "y") => { const c = boxes.map((b) => (k === "x" ? (b.x0 + b.x1) / 2 : (b.y0 + b.y1) / 2)); return Math.max(...c) - Math.min(...c); };
  const horizontal = boxes.length > 1 && (ox < oy - 0.5 || (Math.abs(ox - oy) <= 0.5 && spread("x") > spread("y")));
  const start = (b: Box) => (horizontal ? b.x0 : b.y0);
  const end = (b: Box) => (horizontal ? b.x1 : b.y1);
  const sorted = [...boxes].sort((a, b) => start(a) - start(b));

  const gaps = sorted.slice(1).map((b, i) => start(b) - end(sorted[i]!)).sort((a, b) => a - b);
  const mid = gaps.length / 2;
  const median = gaps.length ? (gaps.length % 2 ? gaps[Math.floor(mid)]! : (gaps[mid - 1]! + gaps[mid]!) / 2) : 0;
  const spacing = Math.max(0, Math.round(median));
  const minX = Math.min(...boxes.map((b) => b.x0)), maxX = Math.max(...boxes.map((b) => b.x1));
  const minY = Math.min(...boxes.map((b) => b.y0)), maxY = Math.max(...boxes.map((b) => b.y1));
  const padding = {
    top: Math.max(0, Math.round(minY)), left: Math.max(0, Math.round(minX)),
    right: Math.max(0, Math.round(frame.size.x - maxX)), bottom: Math.max(0, Math.round(frame.size.y - maxY)),
  };
  // quer zur Richtung: gemeinsame Kante oder Mitte?
  const c0 = boxes.map((b) => (horizontal ? b.y0 : b.x0)), c1 = boxes.map((b) => (horizontal ? b.y1 : b.x1));
  const same = (v: number[]) => Math.max(...v) - Math.min(...v) <= 1;
  const counterAlign: AutoLayout["counterAlign"] = boxes.length < 2 || same(c0) ? "start" : same(c0.map((v, i) => (v + c1[i]!) / 2)) ? "center" : same(c1) ? "end" : "start";
  return { autoLayout: { ...base, direction: horizontal ? "horizontal" : "vertical", spacing, padding, counterAlign }, order: sorted.map((b) => b.id) };
}
