/**
 * Ausrichten und Verteilen: Verschiebungen (Seitenkoordinaten) für ausgewählte Ebenen aus ihren Begrenzungsrahmen.
 * Mehrere Ebenen richten sich an ihrer gemeinsamen Box aus, eine einzelne am Elternrahmen. Verteilen hält die
 * äußeren Ebenen fest und setzt gleiche Abstände dazwischen.
 */
export interface Box { x: number; y: number; w: number; h: number }
export type AlignMode = "left" | "hcenter" | "right" | "top" | "vcenter" | "bottom";
export type DistributeAxis = "horizontal" | "vertical";
export interface Delta { dx: number; dy: number }

export function unionBox(boxes: Box[]): Box {
  const x = Math.min(...boxes.map((b) => b.x)), y = Math.min(...boxes.map((b) => b.y));
  return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y };
}

/** Verschiebungen zum Ausrichten; `target` ist die Bezugsbox (sonst die gemeinsame Box) */
export function alignDeltas(boxes: Box[], mode: AlignMode, target?: Box): Delta[] {
  if (!boxes.length) return [];
  const t = target ?? unionBox(boxes);
  return boxes.map((b) => {
    switch (mode) {
      case "left": return { dx: t.x - b.x, dy: 0 };
      case "right": return { dx: t.x + t.w - (b.x + b.w), dy: 0 };
      case "hcenter": return { dx: t.x + t.w / 2 - (b.x + b.w / 2), dy: 0 };
      case "top": return { dx: 0, dy: t.y - b.y };
      case "bottom": return { dx: 0, dy: t.y + t.h - (b.y + b.h) };
      case "vcenter": return { dx: 0, dy: t.y + t.h / 2 - (b.y + b.h / 2) };
    }
  });
}

/** Verschiebungen für gleiche Abstände entlang einer Achse (ab drei Ebenen; Reihenfolge nach Lage) */
export function distributeDeltas(boxes: Box[], axis: DistributeAxis): Delta[] {
  const out: Delta[] = boxes.map(() => ({ dx: 0, dy: 0 }));
  if (boxes.length < 3) return out;
  const h = axis === "horizontal";
  const pos = (b: Box) => (h ? b.x : b.y), len = (b: Box) => (h ? b.w : b.h);
  const order = boxes.map((b, i) => ({ b, i })).sort((p, q) => pos(p.b) + len(p.b) / 2 - (pos(q.b) + len(q.b) / 2));
  const first = order[0]!.b, last = order[order.length - 1]!.b;
  const span = pos(last) + len(last) - pos(first);
  const gap = (span - order.reduce((s, o) => s + len(o.b), 0)) / (order.length - 1);
  let at = pos(first);
  for (const { b, i } of order) {
    const d = at - pos(b);
    out[i] = h ? { dx: d, dy: 0 } : { dx: 0, dy: d };
    at += len(b) + gap;
  }
  return out;
}

export type TidyKind = "row" | "column" | "grid";
export interface TidyPlan { kind: TidyKind; rows: number; cols: number; gap: { x: number; y: number }; deltas: Delta[] }

/**
 * Aufräumen (wie „Tidy up“ in Figma): erkennt, ob die Ebenen grob eine Reihe, eine Spalte oder ein Raster bilden,
 * und ordnet sie mit gleichen Abständen an. Zeilen ergeben sich aus überlappenden Höhen, Spalten aus der Reihenfolge
 * in der Zeile; Spaltenbreite und Zeilenhöhe richten sich nach der größten Ebene. Der Abstand ist der gerundete
 * Mittelwert der bisherigen Lücken (mindestens 0), sofern `gap` ihn nicht vorgibt. Die linke obere Ecke bleibt.
 */
export function tidyDeltas(boxes: Box[], gap?: { x?: number; y?: number }): TidyPlan | undefined {
  if (boxes.length < 2) return undefined;
  // Schon aufgeräumt: Abstand der Lage übernehmen statt neu zu mitteln (erneutes Aufräumen verschiebt nichts)
  const tidy = gap ? undefined : smartSpacing(boxes);
  if (tidy) gap = tidy.gap;
  const rows = tidyRows(boxes);
  const mean = (v: number[]) => (v.length ? Math.max(0, Math.round(v.reduce((s, x) => s + x, 0) / v.length)) : 0);
  const gx = gap?.x ?? mean(rows.flatMap((r) => r.items.slice(1).map((o, k) => o.b.x - (r.items[k]!.b.x + r.items[k]!.b.w))));
  const gy = gap?.y ?? mean(rows.slice(1).map((r, k) => r.top - rows[k]!.bottom));
  const { kind, cols, deltas } = layoutRows(boxes, rows.map((r) => r.items.map((o) => o.i)), { x: gx, y: gy });
  return { kind, rows: rows.length, cols, gap: { x: gx, y: gy }, deltas };
}

/** Zeilen wie beim Aufräumen: nach Mitte von oben nach unten; eine Ebene gehört zur Zeile, wenn ihre Mitte in deren Höhe liegt */
function tidyRows(boxes: Box[]): { top: number; bottom: number; anchor: number; items: { b: Box; i: number }[] }[] {
  const cy = (b: Box) => b.y + b.h / 2, cx = (b: Box) => b.x + b.w / 2;
  const order = boxes.map((b, i) => ({ b, i })).sort((p, q) => cy(p.b) - cy(q.b) || p.b.x - q.b.x);
  const rows: { top: number; bottom: number; anchor: number; items: { b: Box; i: number }[] }[] = [];
  for (const o of order) {
    const r = rows[rows.length - 1];
    // zur Zeile gehört, wessen Mitte in ihrer Höhe liegt – oder wer die Mitte ihrer ersten Ebene überdeckt (sonst
    // zerfiele eine aufgeräumte Zeile mit sehr unterschiedlich hohen Ebenen beim erneuten Erkennen)
    if (r && ((cy(o.b) >= r.top && cy(o.b) <= r.bottom) || (o.b.y <= r.anchor && r.anchor <= o.b.y + o.b.h))) { r.items.push(o); r.top = Math.min(r.top, o.b.y); r.bottom = Math.max(r.bottom, o.b.y + o.b.h); }
    else rows.push({ top: o.b.y, bottom: o.b.y + o.b.h, anchor: cy(o.b), items: [o] });
  }
  for (const r of rows) r.items.sort((p, q) => cx(p.b) - cx(q.b));
  return rows;
}

/** Ebenen (Indizes je Zeile) ab der linken oberen Ecke aller Boxen anordnen; Raster mit fester Spaltenbreite */
function layoutRows(boxes: Box[], rows: number[][], gap: { x: number; y: number }): { kind: TidyKind; cols: number; deltas: Delta[] } {
  const cols = Math.max(...rows.map((r) => r.length));
  const kind: TidyKind = rows.length === 1 ? "row" : cols === 1 ? "column" : "grid";
  const colW = Array.from({ length: cols }, (_, c) => Math.max(0, ...rows.map((r) => (r[c] !== undefined ? boxes[r[c]!]!.w : 0))));
  const u = unionBox(boxes);
  const deltas: Delta[] = boxes.map(() => ({ dx: 0, dy: 0 }));
  let y = u.y;
  for (const r of rows) {
    const h = Math.max(...r.map((i) => boxes[i]!.h));
    let x = u.x;
    r.forEach((i, c) => {
      const b = boxes[i]!;
      // Reihe: Ebenen eng hintereinander; Raster: feste Spaltenbreite
      deltas[i] = { dx: x - b.x, dy: y - b.y };
      x += (kind === "grid" ? colW[c]! : b.w) + gap.x;
    });
    y += h + gap.y;
  }
  return { kind, cols, deltas };
}

/**
 * Umsortieren in der intelligenten Auswahl: die Ebene an Leseposition `from` (Zeile für Zeile, links nach rechts)
 * an Position `to` setzen; die übrigen rücken nach, Zeilenlängen und Abstände bleiben.
 */
export function reorderDeltas(boxes: Box[], gap: { x: number; y: number }, from: number, to: number): Delta[] | undefined {
  if (boxes.length < 2) return undefined;
  const rows = tidyRows(boxes);
  const seq = rows.flatMap((r) => r.items.map((o) => o.i));
  if (from < 0 || from >= seq.length) return undefined;
  const [moved] = seq.splice(from, 1);
  seq.splice(Math.max(0, Math.min(seq.length, to)), 0, moved!);
  let k = 0;
  return layoutRows(boxes, rows.map((r) => r.items.map(() => seq[k++]!)), gap).deltas;
}

/** Abstandsgriff der intelligenten Auswahl: Lücke zwischen zwei Ebenen (Seitenkoordinaten) */
export interface SpacingHandle { axis: "x" | "y"; x: number; y: number; len: number }
/** `slots`: Mittelpunkte in Lesereihenfolge, `box` ist der Index der Ebene dort (Ziehen am Punkt sortiert um) */
export interface SmartSpacing { kind: TidyKind; gap: { x: number; y: number }; handles: SpacingHandle[]; slots: { x: number; y: number; box: number }[] }

/**
 * Intelligente Auswahl (wie „Smart Selection“ in Figma): Liegen die Ebenen bereits aufgeräumt (Reihe, Spalte oder
 * Raster mit gleichen Abständen), gibt es Griffe in den Lücken. Ziehen an einem ändert alle Abstände dieser Achse
 * (über `tidyDeltas` mit vorgegebenem Abstand). Ohne aufgeräumte Lage `undefined`.
 */
export function smartSpacing(boxes: Box[], tolerance = 0.5): SmartSpacing | undefined {
  if (boxes.length < 2) return undefined;
  const tr = tidyRows(boxes);
  const idx = tr.map((r) => r.items.map((o) => o.i));
  const cols = Math.max(...idx.map((r) => r.length));
  const grid = tr.length > 1 && cols > 1;
  const colW = Array.from({ length: cols }, (_, c) => Math.max(0, ...idx.map((r) => (r[c] !== undefined ? boxes[r[c]!]!.w : 0))));
  // Abstand aus der Lage ablesen (nicht mitteln): Im Raster stehen schmalere Ebenen in breiten Spalten, die Lücken
  // zwischen ihnen sind also größer als der Spaltenabstand
  const wide = tr.find((r) => r.items.length > 1);
  const gx = wide ? wide.items[1]!.b.x - (grid ? Math.min(...boxes.map((b) => b.x)) + colW[0]! : wide.items[0]!.b.x + wide.items[0]!.b.w) : 0;
  const rowH = (k: number) => Math.max(...idx[k]!.map((i) => boxes[i]!.h));
  const gy = tr.length > 1 ? tr[1]!.top - (tr[0]!.top + rowH(0)) : 0;
  if (gx < -tolerance || gy < -tolerance) return undefined;
  const gap = { x: Math.max(0, gx), y: Math.max(0, gy) };
  const plan = layoutRows(boxes, idx, gap);
  if (plan.deltas.some((d) => Math.abs(d.dx) > tolerance || Math.abs(d.dy) > tolerance)) return undefined;
  const rows = tr.map((r) => ({ top: r.top, bottom: r.bottom, items: r.items.map((o) => o.b) }));
  const handles: SpacingHandle[] = [];
  for (const r of rows) {
    r.items.slice(1).forEach((b, k) => {
      const a = r.items[k]!;
      const top = Math.max(a.y, b.y), bottom = Math.min(a.y + a.h, b.y + b.h);
      handles.push({ axis: "x", x: (a.x + a.w + b.x) / 2, y: bottom > top ? (top + bottom) / 2 : (r.top + r.bottom) / 2, len: Math.max(0, bottom - top) });
    });
  }
  rows.slice(1).forEach((r, k) => {
    const above = rows[k]!;
    // je Spalte ein Griff mittig unter der oberen Ebene
    above.items.forEach((a, c) => {
      const b = r.items[c];
      if (!b) return;
      const left = Math.max(a.x, b.x), right = Math.min(a.x + a.w, b.x + b.w);
      handles.push({ axis: "y", x: right > left ? (left + right) / 2 : a.x + a.w / 2, y: (above.bottom + r.top) / 2, len: Math.max(0, right - left) });
    });
  });
  const slots = tr.flatMap((r) => r.items.map((o) => ({ x: o.b.x + o.b.w / 2, y: o.b.y + o.b.h / 2, box: o.i })));
  return { kind: plan.kind, gap, handles, slots };
}
