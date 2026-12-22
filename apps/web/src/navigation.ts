/**
 * Navigation und Auswahl ohne React (Welle 8.5–8.7): Frames und Seiten der Reihe nach, Zoom-Eingabe, Ausschnitt je
 * Seite, Geschwister mit Tab, Auswahl umkehren, Deckkraft über Ziffern, Füllung/Kontur tauschen, Packen, auf Pixel
 * runden, „Ebene wählen“ und „Auf Seite verschieben“.
 */
import type { Matrix, MoqliDocument, Node, Stroke } from "@moqli/model";

export interface Box { x: number; y: number; w: number; h: number }

// ---------- Frames und Seiten (N/⇧N, Seite ↑/↓) ----------

/**
 * Leserichtung der obersten Frames: zeilenweise von oben nach unten, in der Zeile von links nach rechts. Eine Zeile
 * sammelt alle Frames, deren Oberkante oberhalb der Mitte des ersten Frames der Zeile liegt.
 */
export function frameOrder(items: { id: string; bounds: Box }[]): string[] {
  const rest = [...items].sort((a, b) => a.bounds.y - b.bounds.y || a.bounds.x - b.bounds.x);
  const out: string[] = [];
  while (rest.length) {
    const first = rest[0]!;
    const mid = first.bounds.y + first.bounds.h / 2;
    const row = rest.filter((i) => i.bounds.y < mid);
    row.sort((a, b) => a.bounds.x - b.bounds.x || a.bounds.y - b.bounds.y);
    for (const r of row) { out.push(r.id); rest.splice(rest.indexOf(r), 1); }
  }
  return out;
}

/** Nächster bzw. voriger Eintrag (rundum); ohne aktuellen Eintrag der erste bzw. letzte */
export function stepIn<T>(list: readonly T[], current: T | undefined, dir: 1 | -1): T | undefined {
  if (!list.length) return undefined;
  const i = current === undefined ? -1 : list.indexOf(current);
  if (i < 0) return dir > 0 ? list[0] : list[list.length - 1];
  return list[(i + dir + list.length) % list.length];
}

/**
 * Frame, auf dem man gerade steht: der gewählte, sonst der mit der größten sichtbaren Fläche – sofern er mindestens
 * `minShare` des Bildes füllt (in der Übersicht steht man auf keinem, N beginnt dann beim ersten)
 */
export function currentFrame(items: { id: string; bounds: Box }[], visible: Box | undefined, selectedTop?: string, minShare = 0): string | undefined {
  if (selectedTop && items.some((i) => i.id === selectedTop)) return selectedTop;
  if (!visible) return undefined;
  let best: string | undefined, area = 0;
  for (const i of items) {
    const w = Math.min(i.bounds.x + i.bounds.w, visible.x + visible.w) - Math.max(i.bounds.x, visible.x);
    const h = Math.min(i.bounds.y + i.bounds.h, visible.y + visible.h) - Math.max(i.bounds.y, visible.y);
    if (w > 0 && h > 0 && w * h > area) { area = w * h; best = i.id; }
  }
  return area >= minShare * visible.w * visible.h ? best : undefined;
}

/** Seitentrenner wie in Figma: Name nur aus Strichen bzw. Sternchen (mindestens drei), z. B. „---“ */
export function isPageDivider(name: string): boolean {
  return /^[\s\-–—*_]+$/.test(name) && name.replace(/\s/g, "").length >= 3;
}

/** Nächste bzw. vorige Seite (Trenner zählen nicht, kein Umlauf) */
export function stepPage(pages: readonly { id: string; name: string }[], current: string | undefined, dir: 1 | -1): string | undefined {
  const list = pages.filter((p) => !isPageDivider(p.name));
  const i = list.findIndex((p) => p.id === current);
  return list[i < 0 ? 0 : i + dir]?.id;
}

// ---------- Zoom-Eingabe ----------

/** „150“, „150 %“, „1,5x“ → Zoomfaktor (1 = 100 %); Unsinn → undefined */
export function parseZoomInput(text: string): number | undefined {
  const t = text.trim().replace(",", ".").replace(/\s+/g, "");
  const m = /^(\d+(?:\.\d+)?|\.\d+)(%|x|×)?$/i.exec(t);
  if (!m) return undefined;
  const v = Number(m[1]);
  const z = m[2] && /x|×/i.test(m[2]) ? v : v / 100;
  if (!(z > 0) || !Number.isFinite(z)) return undefined;
  return Math.min(256, Math.max(0.02, z));
}

// ---------- Ausschnitt je Seite ----------

export interface PageView { x: number; y: number; zoom: number }
const viewKey = (fileId: string) => `moqli.views.${fileId}`;

export function loadPageViews(fileId: string): Record<string, PageView> {
  try {
    const raw = JSON.parse(localStorage.getItem(viewKey(fileId)) ?? "{}") as Record<string, PageView>;
    return Object.fromEntries(Object.entries(raw).filter(([, v]) => v && [v.x, v.y, v.zoom].every((n) => typeof n === "number" && Number.isFinite(n)) && v.zoom > 0));
  } catch { return {}; }
}
export function savePageViews(fileId: string, views: Record<string, PageView>): void {
  try { localStorage.setItem(viewKey(fileId), JSON.stringify(views)); } catch { /* ohne Speicher: nur für diese Sitzung */ }
}

// ---------- Auswahl ----------

/** Tab/⇧Tab: nächste bzw. vorige Geschwisterebene in der Reihenfolge der Ebenenliste (oben = vorn), rundum */
export function siblingStep(zOrder: readonly string[], current: string | undefined, dir: 1 | -1): string | undefined {
  const panel = [...zOrder].reverse();
  return stepIn(panel, current, dir);
}

/** ⇧⌘A: alle Geschwister, die nicht gewählt sind */
export function invertSelection(siblings: readonly string[], selected: readonly string[]): string[] {
  const s = new Set(selected);
  return siblings.filter((id) => !s.has(id));
}

/** Nach Rückgängig/Wiederholen: nur Adressen, deren Ebene es (wieder) gibt und die auf der Seite liegen */
export function restorableSelection(doc: MoqliDocument, addresses: readonly string[], pageId: string | undefined): string[] {
  return addresses.filter((a) => {
    const id = a.split(";")[0]!;
    let n = doc.nodes[id];
    for (let k = 0; n && k < 500; k++) {
      if (n.type === "page") return !pageId || n.id === pageId;
      n = n.parentId ? doc.nodes[n.parentId] : undefined;
    }
    return false;
  });
}

/** Ebenen unter dem Punkt, vorderste zuerst („Ebene wählen“); höchstens `max` */
export function layersAt<H extends { address: string; bounds: Box; node: { visible: boolean } }>(hits: readonly H[], x: number, y: number, max = 24): H[] {
  const out: H[] = [];
  for (let i = hits.length - 1; i >= 0 && out.length < max; i--) {
    const h = hits[i]!;
    const b = h.bounds;
    if (h.node.visible && x >= b.x && y >= b.y && x <= b.x + b.w && y <= b.y + b.h) out.push(h);
  }
  return out;
}

// ---------- Gestaltung ----------

/**
 * Deckkraft über Ziffern wie in Figma: 1 = 10 %, …, 9 = 90 %, 0 = 100 %. Zwei Ziffern kurz nacheinander ergeben den
 * genauen Wert („5“ „5“ = 55 %, „0“ „5“ = 5 %).
 */
export function opacityFromDigit(digit: number, prev: { digit: number; at: number } | undefined, now: number, window = 600): number {
  if (prev && now - prev.at <= window) return (prev.digit * 10 + digit) / 100;
  return digit === 0 ? 1 : digit / 10;
}

const DEFAULT_STROKE: Omit<Stroke, "paints"> = { weight: 1, align: "inside", join: "miter", cap: "none" };

/** ⇧X: Füllung und Kontur tauschen (die Konturstärke bleibt, ohne Kontur gilt 1 px) */
export function swapFillStroke(n: Pick<Node, "fills" | "stroke">): Pick<Node, "fills" | "stroke"> {
  const strokePaints = n.stroke?.paints ?? [];
  const stroke: Stroke | undefined = n.fills.length ? { ...DEFAULT_STROKE, ...(n.stroke ?? {}), paints: n.fills } : n.stroke ? { ...n.stroke, paints: [] } : undefined;
  return { fills: strokePaints, stroke };
}

// ---------- Objekt ----------

/** Packen: Ebenen in Leserichtung lückenlos aneinander, beginnend an der ersten; liefert die Verschiebung je Ebene */
export function packOffsets(items: { id: string; bounds: Box }[], axis: "x" | "y"): { id: string; dx: number; dy: number }[] {
  const sorted = [...items].sort((a, b) => (axis === "x" ? a.bounds.x - b.bounds.x : a.bounds.y - b.bounds.y));
  let at = axis === "x" ? sorted[0]?.bounds.x ?? 0 : sorted[0]?.bounds.y ?? 0;
  const out: { id: string; dx: number; dy: number }[] = [];
  for (const i of sorted) {
    const d = at - (axis === "x" ? i.bounds.x : i.bounds.y);
    if (Math.abs(d) > 1e-9) out.push({ id: i.id, dx: axis === "x" ? d : 0, dy: axis === "y" ? d : 0 });
    at += axis === "x" ? i.bounds.w : i.bounds.h;
  }
  return out;
}

/** Ebenenarten, deren Größe sich ohne Neuberechnung von Pfaden oder Text runden lässt */
const ROUND_SIZE = new Set(["frame", "component", "section", "rectangle", "ellipse", "instance"]);

/** Auf ganze Pixel runden: Lage immer, Größe bei Rahmen und einfachen Formen; null = schon rund */
export function roundedPatch(n: Pick<Node, "type" | "transform" | "size">): Partial<Node> | null {
  const t = n.transform;
  const r = (v: number) => Math.round(v);
  const transform: Matrix = [t[0], t[1], t[2], t[3], r(t[4]), r(t[5])];
  const size = ROUND_SIZE.has(n.type) ? { x: Math.max(1, r(n.size.x)), y: Math.max(1, r(n.size.y)) } : n.size;
  const moved = transform[4] !== t[4] || transform[5] !== t[5];
  const sized = size.x !== n.size.x || size.y !== n.size.y;
  if (!moved && !sized) return null;
  return { ...(moved ? { transform } : {}), ...(sized ? { size } : {}) };
}

/**
 * „Andere ausblenden“: alle obersten Ebenen der Seite außer denen mit Auswahl ausblenden; sind sie schon alle
 * ausgeblendet, wieder einblenden (Umschalter wie in Figma).
 */
export function hideOthersPatch(doc: MoqliDocument, topLevel: readonly string[], selection: readonly string[]): Record<string, Partial<Node>> {
  const keep = new Set<string>();
  for (const a of selection) {
    let n = doc.nodes[a.split(";")[0]!];
    for (let k = 0; n && k < 500; k++) {
      if (topLevel.includes(n.id)) { keep.add(n.id); break; }
      n = n.parentId ? doc.nodes[n.parentId] : undefined;
    }
  }
  const others = topLevel.filter((id) => !keep.has(id) && doc.nodes[id] && !doc.nodes[id]!.locked);
  const anyVisible = others.some((id) => doc.nodes[id]!.visible);
  return Object.fromEntries(others.filter((id) => doc.nodes[id]!.visible === anyVisible).map((id) => [id, { visible: !anyVisible }]));
}
