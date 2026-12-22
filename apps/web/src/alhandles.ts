/**
 * Auto Layout auf der Fläche (Welle 8.1, wie Figma):
 * - Griffe für Innenabstand und Abstand zwischen den Kindern (rosa Flächen, Maß, Ziehen ändert den Wert),
 * - Einfügestrich beim Ziehen eines Kindes im Auto Layout,
 * - Umsortieren mit den Pfeiltasten entlang der Hauptachse.
 * Alles in Koordinaten des Rahmens; reine Logik ohne React.
 */
import { between, inFlow, type AutoLayout, type Node } from "@moqli/model";

export type Side = "top" | "right" | "bottom" | "left";
export interface LocalRect { x: number; y: number; w: number; h: number }

export type AlHandle =
  | { kind: "padding"; side: Side; rect: LocalRect; value: number }
  /** Abstand zwischen Kind `index` und dem nächsten; `auto` = „Auto“ (space-between), `value` dann der gemessene Abstand */
  | { kind: "gap"; index: number; rect: LocalRect; value: number; auto: boolean };

/** Ziehachse eines Griffs (im Rahmen) */
export function handleAxis(h: AlHandle, al: AutoLayout): "x" | "y" {
  if (h.kind === "padding") return h.side === "top" || h.side === "bottom" ? "y" : "x";
  return al.direction === "horizontal" ? "x" : "y";
}

/** Achsenparallele Box eines Knotens im Elternraum */
export function boxIn(n: Pick<Node, "transform" | "size">): { x: number; y: number; r: number; b: number } {
  const t = n.transform, s = n.size;
  const xs = [t[4], t[0] * s.x + t[4], t[2] * s.y + t[4], t[0] * s.x + t[2] * s.y + t[4]];
  const ys = [t[5], t[1] * s.x + t[5], t[3] * s.y + t[5], t[1] * s.x + t[3] * s.y + t[5]];
  return { x: Math.min(...xs), y: Math.min(...ys), r: Math.max(...xs), b: Math.max(...ys) };
}

/** Kinder im Fluss, in Reihenfolge des Flusses */
export function flowKids(frame: Node, kids: Node[]): Node[] {
  return kids.filter((k) => inFlow(k, frame));
}

/**
 * Griffe eines Auto-Layout-Rahmens: vier Innenabstände (über die volle Breite bzw. zwischen oben und unten) und
 * je ein Abstand zwischen benachbarten Kindern einer Zeile. `kids` = Kinder im Fluss in Flussreihenfolge.
 */
export function autoLayoutHandles(frame: Pick<Node, "size" | "autoLayout">, kids: Pick<Node, "transform" | "size">[]): AlHandle[] {
  const al = frame.autoLayout;
  if (!al) return [];
  const W = frame.size.x, H = frame.size.y, p = al.padding;
  const out: AlHandle[] = [
    { kind: "padding", side: "top", rect: { x: 0, y: 0, w: W, h: p.top }, value: p.top },
    { kind: "padding", side: "bottom", rect: { x: 0, y: H - p.bottom, w: W, h: p.bottom }, value: p.bottom },
    { kind: "padding", side: "left", rect: { x: 0, y: p.top, w: p.left, h: Math.max(0, H - p.top - p.bottom) }, value: p.left },
    { kind: "padding", side: "right", rect: { x: W - p.right, y: p.top, w: p.right, h: Math.max(0, H - p.top - p.bottom) }, value: p.right },
  ];
  const horiz = al.direction === "horizontal";
  const auto = al.primaryAlign === "space-between";
  const bs = kids.map(boxIn);
  for (let i = 0; i + 1 < bs.length; i++) {
    const a = bs[i]!, b = bs[i + 1]!;
    const a0 = horiz ? a.r : a.b, b0 = horiz ? b.x : b.y;
    // umbrochen: das nächste Kind beginnt eine neue Zeile
    if (b0 < a0 - 0.5) continue;
    // quer: bei Umbruch die Zeile (beide Kinder), sonst der Inhaltsbereich
    const lo = al.wrap ? Math.min(horiz ? a.y : a.x, horiz ? b.y : b.x) : horiz ? p.top : p.left;
    const hi = al.wrap ? Math.max(horiz ? a.b : a.r, horiz ? b.b : b.r) : horiz ? H - p.bottom : W - p.right;
    const rect = horiz ? { x: a0, y: lo, w: b0 - a0, h: hi - lo } : { x: lo, y: a0, w: hi - lo, h: b0 - a0 };
    out.push({ kind: "gap", index: i, rect, value: auto ? Math.round((b0 - a0) * 100) / 100 : al.spacing, auto });
  }
  return out;
}

/** Griffsteg (Mitte und Länge) in Rahmenkoordinaten: quer zur Ziehachse liegend, mittig in der Fläche */
export function handleBar(h: AlHandle, al: AutoLayout): { x: number; y: number; axis: "x" | "y" } {
  return { x: h.rect.x + h.rect.w / 2, y: h.rect.y + h.rect.h / 2, axis: handleAxis(h, al) };
}

/** Länge der Fläche quer zur Ziehachse (dort liegt der Steg); zu kurz = Steg nicht zeigen */
export function barSpan(h: AlHandle, al: AutoLayout): number {
  return handleAxis(h, al) === "x" ? h.rect.h : h.rect.w;
}

/** Mindestlänge (Bildschirm-px) einer Fläche, damit ihr Steg gezeigt und greifbar ist */
export const MIN_BAR_SPAN = 24;

/**
 * Zeigerweg seit Ziehbeginn in Rahmenkoordinaten: Weg auf der Seite (`from` → `to`) durch den linearen Teil
 * der Rahmenmatrix zu Ziehbeginn (`W0`). Hängt nicht davon ab, ob der Rahmen beim Ziehen wächst, schrumpft
 * oder wandert (Hug, zentriert, im Eltern-Auto-Layout) – der Wert folgt dem Zeiger 1:1 in Dokument-Einheiten.
 */
export function dragDelta(W0: readonly number[], from: { x: number; y: number }, to: { x: number; y: number }): { x: number; y: number } {
  const [a, b, c, d] = [W0[0]!, W0[1]!, W0[2]!, W0[3]!];
  const det = a * d - b * c || 1;
  const dx = to.x - from.x, dy = to.y - from.y;
  return { x: (d * dx - c * dy) / det, y: (-b * dx + a * dy) / det };
}

export interface DragMods { alt: boolean; shift: boolean }

/**
 * Neuer Wert beim Ziehen eines Griffs um `delta` (Rahmenkoordinaten, seit Ziehbeginn). Wie Figma:
 * Innenabstände wachsen nach innen, ⌥ setzt die gegenüberliegende Seite mit, ⇧ rastet auf 10er-Schritte;
 * Abstände folgen dem Zeiger 1:1 entlang der Hauptachse, ein „Auto“-Abstand wird beim Ziehen fest (Ausrichtung „Anfang“).
 * Werte werden ganzzahlig und nicht negativ.
 */
export function dragHandle(h: AlHandle, al: AutoLayout, delta: { x: number; y: number }, mods: DragMods): Partial<AutoLayout> {
  const snap = (v: number) => Math.max(0, mods.shift ? Math.round(v / 10) * 10 : Math.round(v));
  if (h.kind === "padding") {
    const d = h.side === "top" ? delta.y : h.side === "bottom" ? -delta.y : h.side === "left" ? delta.x : -delta.x;
    const v = snap(h.value + d);
    const padding = { ...al.padding, [h.side]: v };
    if (mods.alt) padding[OPPOSITE[h.side]] = v;
    return { padding };
  }
  const d = al.direction === "horizontal" ? delta.x : delta.y;
  const v = snap(h.value + d);
  return { spacing: v, ...(h.auto ? { primaryAlign: "start" as const } : {}) };
}

export const OPPOSITE: Record<Side, Side> = { top: "bottom", bottom: "top", left: "right", right: "left" };

/** Beschriftung der Maßplakette */
export function handleLabel(h: AlHandle, al: AutoLayout, patch?: Partial<AutoLayout>): string {
  if (h.kind === "padding") return String(Math.round((patch?.padding ?? al.padding)[h.side]));
  if (patch?.spacing !== undefined) return String(Math.round(patch.spacing));
  return h.auto ? "Auto" : String(Math.round(h.value));
}

/** Griff unter einem Punkt (Rahmenkoordinaten): zuerst der Steg (Toleranz `tol`), dann die Fläche */
export function handleAt(handles: AlHandle[], al: AutoLayout, p: { x: number; y: number }, tol: number, minSpan = 0): { handle: AlHandle; onBar: boolean } | undefined {
  for (const h of handles) {
    if (barSpan(h, al) < minSpan) continue;
    const b = handleBar(h, al);
    const along = b.axis === "x" ? Math.abs(p.y - b.y) : Math.abs(p.x - b.x);
    const across = b.axis === "x" ? Math.abs(p.x - b.x) : Math.abs(p.y - b.y);
    if (across <= tol && along <= tol * 2.5) return { handle: h, onBar: true };
  }
  // Abstände vor Innenabständen (liegen innen, die Innenabstände überdecken sich an den Ecken)
  const inside = (r: LocalRect) => p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h && r.w > 0 && r.h > 0;
  const gap = handles.find((h) => h.kind === "gap" && inside(h.rect));
  if (gap) return { handle: gap, onBar: false };
  const pad = handles.find((h) => h.kind === "padding" && inside(h.rect));
  return pad ? { handle: pad, onBar: false } : undefined;
}

/** Gleicher Griff (nach neuem Layout wiederfinden) */
export function sameHandle(a: AlHandle | undefined, b: AlHandle | undefined): boolean {
  if (!a || !b || a.kind !== b.kind) return false;
  return a.kind === "padding" ? a.side === (b as typeof a).side : a.index === (b as typeof a).index;
}

/**
 * Einfügestrich im Auto Layout (Rahmenkoordinaten): vor `before` (sonst ans Ende) zwischen den Nachbarn im Fluss
 * `kids` (ohne die gezogenen Ebenen, Flussreihenfolge). Quer über den Inhaltsbereich, bei Umbruch über die Zeile.
 */
export function insertionLine(frame: Pick<Node, "size" | "autoLayout">, kids: Pick<Node, "id" | "transform" | "size">[], beforeId: string | undefined): { a: { x: number; y: number }; b: { x: number; y: number } } | undefined {
  const al = frame.autoLayout;
  if (!al) return undefined;
  const horiz = al.direction === "horizontal", p = al.padding, W = frame.size.x, H = frame.size.y;
  const i = beforeId ? kids.findIndex((k) => k.id === beforeId) : kids.length;
  const k = i < 0 ? kids.length : i;
  const prev = kids[k - 1] ? boxIn(kids[k - 1]!) : undefined, next = kids[k] ? boxIn(kids[k]!) : undefined;
  const end = (b: ReturnType<typeof boxIn>) => (horiz ? b.r : b.b), start = (b: ReturnType<typeof boxIn>) => (horiz ? b.x : b.y);
  const padStart = horiz ? p.left : p.top;
  // umbrochen: Nachbar in einer anderen Zeile zählt nicht
  const sameRow = prev && next && start(next) >= end(prev) - 0.5;
  let m: number;
  let row: ReturnType<typeof boxIn> | undefined;
  if (prev && next && sameRow) { m = (end(prev) + start(next)) / 2; row = al.wrap ? { x: Math.min(prev.x, next.x), y: Math.min(prev.y, next.y), r: Math.max(prev.r, next.r), b: Math.max(prev.b, next.b) } : undefined; }
  else if (next) { m = Math.max(padStart / 2, start(next) - Math.min(al.spacing, padStart || al.spacing) / 2); row = al.wrap ? next : undefined; }
  else if (prev) { m = end(prev) + Math.max(0, al.spacing) / 2; row = al.wrap ? prev : undefined; }
  else m = padStart;
  const lo = row ? (horiz ? row.y : row.x) : horiz ? p.top : p.left;
  const hi = row ? (horiz ? row.b : row.r) : horiz ? H - p.bottom : W - p.right;
  const [l, h] = hi > lo ? [lo, hi] : [0, horiz ? H : W];
  return horiz ? { a: { x: m, y: l }, b: { x: m, y: h } } : { a: { x: l, y: m }, b: { x: h, y: m } };
}

/**
 * Pfeiltasten im Auto Layout: gewählte Kinder (`ids`) um eine Stelle im Fluss weiter (`dir` = +1) bzw. zurück.
 * `siblings` = alle Kinder des Rahmens in Ebenenreihenfolge (auch absolute/ausgeblendete, die übersprungen werden).
 * Liefert neue `position`-Werte; leer, wenn nichts zu tun ist (schon am Rand).
 */
export function flowStep(frame: Node, siblings: Node[], ids: Set<string>, dir: 1 | -1): Record<string, string> {
  const list = [...siblings];
  const out: Record<string, string> = {};
  const order = list.map((n, i) => ({ n, i })).filter((x) => ids.has(x.n.id));
  // in Laufrichtung vom Rand her, damit benachbarte gewählte Kinder sich nicht gegenseitig blockieren
  if (dir > 0) order.reverse();
  for (const { n } of order) {
    const i = list.findIndex((x) => x.id === n.id);
    if (!inFlow(n, frame)) continue;
    let j = i + dir;
    while (j >= 0 && j < list.length && !inFlow(list[j]!, frame)) j += dir;
    if (j < 0 || j >= list.length || ids.has(list[j]!.id)) continue;
    // hinter bzw. vor den Nachbarn im Fluss
    const pos = dir > 0 ? between(list[j]!.position, list[j + 1]?.position ?? null) : between(list[j - 1]?.position ?? null, list[j]!.position);
    out[n.id] = pos;
    list.splice(i, 1);
    const moved = { ...n, position: pos };
    const at = list.findIndex((x) => x.position > pos);
    list.splice(at < 0 ? list.length : at, 0, moved);
  }
  return out;
}
