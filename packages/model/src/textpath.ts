/**
 * Text auf Pfad (Welle 17.4, Figma „Text on path“): ein Textknoten mit eigener Pfadgeometrie (`text.path`).
 * Die Textengine setzt den Text wie eine einzelne Zeile und legt danach jede Glyphe auf den Pfad: Bogenlänge
 * der Glyphenmitte → Punkt und Tangente → Lage und Drehung der Glyphe (`DerivedText.glyphs[].r`).
 *
 * Reine Geometrie ohne Darstellung, damit Textengine, Renderer, SVG-Export und Editor dieselben Werte nutzen.
 *
 * Regeln (wie Figma, soweit erkennbar):
 * - Ausrichtung folgt `style.textAlign`: offene Pfade nutzen die Strecke [Versatz, Ende] (links = ab dem
 *   Startpunkt, Mitte = mittig darin, rechts = bündig zum Ende); geschlossene Pfade hängen den Text am Startpunkt
 *   auf (links = beginnt dort, Mitte = mittig darum, rechts = endet dort).
 * - `side`: Grundlinie auf dem Pfad („above“, Text darüber), mittig („center“) oder Text darunter („below“).
 * - `flip`: Laufrichtung umkehren – der Text liegt auf der anderen Seite und liest sich in Gegenrichtung.
 * - Überlauf: Glyphen hinter dem Ende eines offenen Pfads werden abgeschnitten („clip“) oder laufen entlang der
 *   Endtangente weiter („visible“); auf geschlossenen Pfaden endet der Text nach einer Runde.
 */
import type { DerivedText, Vec2, VectorAnchor, VectorPath } from "./index.ts";

/** Text auf Pfad: Pfad in Knotenkoordinaten (nur der erste Teilpfad zählt) und Lage des Texts darauf */
export interface TextOnPath {
  path: VectorPath;
  /** Startpunkt: Abstand entlang des Pfads in px (ab dem ersten Ankerpunkt, in Pfadrichtung) */
  offset: number;
  /** Seite des Texts: Grundlinie auf dem Pfad (Standard), mittig oder Text unter dem Pfad */
  side?: "above" | "center" | "below";
  /** Laufrichtung umkehren (Text auf der anderen Seite, Figma „Flip“) */
  flip?: boolean;
  /** Glyphen hinter dem Pfadende: abschneiden (Standard) oder entlang der Endtangente auslaufen lassen */
  overflow?: "clip" | "visible";
}

/** Punkt auf dem Pfad mit Richtung (Bogenmaß, 0 = nach rechts, y nach unten) */
export interface PathPoint { x: number; y: number; angle: number }

/** Abgetasteter Pfad mit Bogenlänge */
export interface PathFrame {
  length: number;
  closed: boolean;
  /** Abtastpunkte (Polylinie) in Knotenkoordinaten */
  points: Vec2[];
  /** Punkt bei Bogenlänge s; geschlossen: s läuft im Kreis, offen: vor 0 und hinter dem Ende auf der Tangente */
  at(s: number): PathPoint;
  /** Bogenlänge der nächstgelegenen Stelle zu p, dazu der Abstand */
  nearest(p: Vec2): { s: number; dist: number };
}

const r5 = (n: number) => Math.round(n * 1e5) / 1e5;

function cubicAt(a: Vec2, c1: Vec2, c2: Vec2, b: Vec2, t: number): Vec2 {
  const u = 1 - t;
  return {
    x: u * u * u * a.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * b.x,
    y: u * u * u * a.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * b.y,
  };
}

/** Pfad in Gegenrichtung (Anker rückwärts, Griffe getauscht) */
export function reversePath(v: VectorPath): VectorPath {
  const anchors = [...v.anchors].reverse().map((a): VectorAnchor => ({ x: a.x, y: a.y, ...(a.out ? { in: a.out } : {}), ...(a.in ? { out: a.in } : {}) }));
  if (v.closed && anchors.length) anchors.unshift(anchors.pop()!);
  return { anchors, closed: v.closed };
}

/** Pfad abtasten: Polylinie mit kumulierter Bogenlänge (Kurven fein genug für glatte Drehungen der Glyphen) */
export function pathFrame(v: VectorPath): PathFrame {
  const an = v.anchors;
  const closed = v.closed && an.length > 2;
  const pts: Vec2[] = [];
  if (an.length) pts.push({ x: an[0]!.x, y: an[0]!.y });
  const segs = closed ? an.length : an.length - 1;
  for (let i = 0; i < segs; i++) {
    const a = an[i]!, b = an[(i + 1) % an.length]!;
    if (!a.out && !b.in) { pts.push({ x: b.x, y: b.y }); continue; }
    const c1 = a.out ?? a, c2 = b.in ?? b;
    const hull = Math.hypot(c1.x - a.x, c1.y - a.y) + Math.hypot(c2.x - c1.x, c2.y - c1.y) + Math.hypot(b.x - c2.x, b.y - c2.y);
    const n = Math.max(8, Math.min(256, Math.ceil(hull / 1.5)));
    for (let k = 1; k <= n; k++) pts.push(cubicAt(a, c1, c2, b, k / n));
  }
  // doppelte Punkte (Länge 0) stören die Tangente
  const clean: Vec2[] = [];
  for (const p of pts) { const q = clean[clean.length - 1]; if (!q || Math.hypot(p.x - q.x, p.y - q.y) > 1e-9) clean.push(p); }
  const cum = [0];
  for (let i = 1; i < clean.length; i++) cum.push(cum[i - 1]! + Math.hypot(clean[i]!.x - clean[i - 1]!.x, clean[i]!.y - clean[i - 1]!.y));
  const length = cum[cum.length - 1] ?? 0;
  const angleOf = (i: number) => { const p = clean[i]!, q = clean[i + 1]!; return Math.atan2(q.y - p.y, q.x - p.x); };
  const at = (s: number): PathPoint => {
    if (clean.length < 2 || length <= 0) return { x: clean[0]?.x ?? 0, y: clean[0]?.y ?? 0, angle: 0 };
    if (closed) s = ((s % length) + length) % length;
    else if (s <= 0 || s >= length) {
      // vor dem Anfang bzw. hinter dem Ende: auf der Tangente weiter
      const i = s <= 0 ? 0 : clean.length - 2, ang = angleOf(i), base = s <= 0 ? clean[0]! : clean[clean.length - 1]!, d = s <= 0 ? s : s - length;
      return { x: base.x + Math.cos(ang) * d, y: base.y + Math.sin(ang) * d, angle: ang };
    }
    let lo = 0, hi = cum.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m]! <= s) lo = m; else hi = m; }
    const seg = cum[hi]! - cum[lo]!, t = seg > 0 ? (s - cum[lo]!) / seg : 0;
    const p = clean[lo]!, q = clean[hi]!;
    return { x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t, angle: Math.atan2(q.y - p.y, q.x - p.x) };
  };
  const nearest = (p: Vec2) => {
    let best = { s: 0, dist: Infinity };
    for (let i = 0; i + 1 < clean.length; i++) {
      const a = clean[i]!, b = clean[i + 1]!, dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
      const t = l2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
      const d = Math.hypot(a.x + dx * t - p.x, a.y + dy * t - p.y);
      if (d < best.dist) best = { s: cum[i]! + (cum[i + 1]! - cum[i]!) * t, dist: d };
    }
    if (clean.length === 1) best = { s: 0, dist: Math.hypot(clean[0]!.x - p.x, clean[0]!.y - p.y) };
    return best;
  };
  return { length, closed, points: clean, at, nearest };
}

/** Erster Teilpfad (Text folgt nur einem Linienzug) */
export function textPathCurve(tp: TextOnPath): VectorPath {
  return { anchors: tp.path.anchors, closed: tp.path.closed };
}

/** Rahmen in Laufrichtung des Texts (bei `flip` umgekehrt) und der Startpunkt darin */
export function textPathFrame(tp: TextOnPath): { frame: PathFrame; offset: number } {
  const curve = textPathCurve(tp);
  if (!tp.flip) { const frame = pathFrame(curve); return { frame, offset: tp.offset }; }
  const frame = pathFrame(reversePath(curve));
  const L = frame.length;
  return { frame, offset: frame.closed ? (((L - tp.offset) % L) + L) % L : L - tp.offset };
}

/** Versatz der Grundlinie quer zum Pfad (positiv = vom Text weg nach „unten“ im Lesesinn) */
export function textPathShift(side: TextOnPath["side"], ascent: number, descent: number): number {
  // ascent > 0 über der Grundlinie, descent < 0 darunter (Schriftmaße, y nach oben)
  if (side === "below") return ascent;
  if (side === "center") return (ascent + descent) / 2;
  return 0;
}

/** Anfang des Texts entlang des Pfads (Bogenlänge) für eine Textbreite und Ausrichtung */
export function textPathStart(frame: PathFrame, offset: number, width: number, align: "left" | "center" | "right" | "justify" | undefined): number {
  const a = align === "center" || align === "right" ? align : "left";
  if (frame.closed) return a === "center" ? offset - width / 2 : a === "right" ? offset - width : offset;
  const room = frame.length - offset;
  return a === "center" ? offset + (room - width) / 2 : a === "right" ? frame.length - width : offset;
}

/** Punkt und Richtung für eine Stelle der geraden Zeile (x ab Textanfang, dy quer zur Grundlinie, nach unten positiv) */
export function textPathPoint(frame: PathFrame, start: number, x: number, dy = 0): PathPoint {
  const p = frame.at(start + x);
  return { x: p.x - Math.sin(p.angle) * dy, y: p.y + Math.cos(p.angle) * dy, angle: p.angle };
}

export interface StraightLine {
  /** Glyphen der geraden Zeile (x ab 0, y = Grundlinie bzw. eigene Grundlinie) */
  glyphs: DerivedText["glyphs"];
  /** Vorschub je Glyphe (gleiche Reihenfolge) */
  advances: number[];
  /** gemeinsame Grundlinie der Zeile */
  baseline: number;
  ascent: number;
  descent: number;
  width: number;
}

export interface PlacedText {
  glyphs: DerivedText["glyphs"];
  /** Anfang des Texts entlang des Pfads (für Cursor und Griff) */
  start: number;
  /** Versatz der Grundlinie quer zum Pfad */
  shift: number;
  /** Begrenzung von Pfad und Glyphen in Knotenkoordinaten */
  bounds: { x: number; y: number; w: number; h: number };
}

/** Glyphen einer geraden Zeile auf den Pfad legen */
export function placeOnPath(line: StraightLine, tp: TextOnPath, align: "left" | "center" | "right" | "justify" | undefined): PlacedText {
  const { frame, offset } = textPathFrame(tp);
  const start = textPathStart(frame, offset, line.width, align);
  const shift = textPathShift(tp.side, line.ascent, line.descent);
  const clip = (tp.overflow ?? "clip") === "clip";
  const out: DerivedText["glyphs"] = [];
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const grow = (x: number, y: number) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); };
  for (const p of frame.points) grow(p.x, p.y);
  line.glyphs.forEach((g, i) => {
    const w = line.advances[i] ?? 0;
    const mid = g.x + w / 2;
    if (clip) {
      if (frame.closed ? mid > frame.length + 1e-6 : (start + mid < -1e-6 || start + mid > frame.length + 1e-6)) return;
    } else if (frame.closed && mid > frame.length + 1e-6) return;
    const c = textPathPoint(frame, start, mid, g.y - line.baseline + shift);
    const cos = Math.cos(c.angle), sin = Math.sin(c.angle);
    // Glyphenursprung: von der Mitte eine halbe Breite zurück entlang der Tangente
    const ox = c.x - cos * (w / 2), oy = c.y - sin * (w / 2);
    const r = Math.abs(c.angle) < 1e-9 ? 0 : c.angle;
    out.push({ ...g, x: r5(ox), y: r5(oy), ...(r ? { r: r5(r) } : {}) });
    // Kasten der Glyphe (Vorschub × Ober-/Unterlänge), gedreht
    const top = -line.ascent, bottom = -line.descent;
    for (const [lx, ly] of [[0, top], [w, top], [0, bottom], [w, bottom]] as const) grow(ox + cos * lx - sin * ly, oy + sin * lx + cos * ly);
  });
  if (!Number.isFinite(x0)) { x0 = 0; y0 = 0; x1 = 0; y1 = 0; }
  return { glyphs: out, start, shift, bounds: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } };
}

/** Matrix einer Glyphe (Em-Einheiten, y nach oben) in Knotenkoordinaten: [a, b, c, d, e, f] */
export function glyphMatrix(g: DerivedText["glyphs"][number]): [number, number, number, number, number, number] {
  const fs = g.fontSize;
  if (!g.r) return [fs, 0, 0, -fs, g.x, g.y];
  const c = Math.cos(g.r), s = Math.sin(g.r);
  // Drehen · Spiegeln an der Grundlinie · Skalieren
  return [c * fs, s * fs, s * fs, -c * fs, g.x, g.y];
}

/** Text auf Pfad aus einer Form: Pfad und Startpunkt an der Stelle `at` (Knotenkoordinaten) */
export function textOnPathFrom(path: VectorPath, at?: Vec2): TextOnPath {
  const curve: VectorPath = { anchors: path.anchors, closed: path.closed };
  const offset = at ? pathFrame(curve).nearest(at).s : 0;
  return { path: curve, offset: r5(offset) };
}

/** Pfad und Glyphen um d verschieben (Knotenursprung neu legen) */
export function shiftTextPath(tp: TextOnPath, d: Vec2): TextOnPath {
  const mv = (p: Vec2) => ({ x: r5(p.x - d.x), y: r5(p.y - d.y) });
  return { ...tp, path: { ...tp.path, anchors: tp.path.anchors.map((a) => ({ ...mv(a), ...(a.in ? { in: mv(a.in) } : {}), ...(a.out ? { out: mv(a.out) } : {}) })) } };
}

/**
 * Text auf Pfad für SVG `<textPath>` (Export, Code): Pfaddaten in Laufrichtung (geschlossen doppelt, damit der
 * Text über den Anfang weiterläuft), `startOffset`, `text-anchor` und `dominant-baseline` für die Seite.
 */
export function textPathSvgParts(tp: TextOnPath, align: "left" | "center" | "right" | "justify" | undefined, toSvg: (v: VectorPath) => string): { d: string; startOffset: number; anchor: "start" | "middle" | "end"; baseline?: "text-before-edge" | "central" } | undefined {
  const curve = textPathCurve(tp);
  if (curve.anchors.length < 2) return undefined;
  const { frame, offset } = textPathFrame(tp);
  const d = toSvg(tp.flip ? reversePath(curve) : curve);
  const a = align === "center" || align === "right" ? align : "left";
  const L = frame.length;
  let start = offset;
  if (!frame.closed) { if (a === "center") start = offset + (L - offset) / 2; else if (a === "right") start = L; }
  else if (a !== "left") start += L;
  return {
    d: frame.closed ? d + d : d, startOffset: r5(start), anchor: a === "center" ? "middle" : a === "right" ? "end" : "start",
    ...(tp.side === "below" ? { baseline: "text-before-edge" as const } : tp.side === "center" ? { baseline: "central" as const } : {}),
  };
}
