/**
 * Lottie-Export (Welle 16.5): ein Frame mit seinen Animationen (`node.motion`) als Bodymovin-JSON (Version 5.x).
 *
 * Aufbau: eine Formebene (`ty: 4`) für den ganzen Frame, darin je Ebene eine Gruppe (`gr`) – so erben Kinder Lage,
 * Drehung, Skalierung und Deckkraft wie im Dokument (Ebenen mit `parent` erben in Lottie keine Deckkraft). Eine Gruppe
 * enthält die Kinder (oberstes zuerst, wie Lottie zeichnet), danach die Gruppe „Form“ mit Pfaden, Kontur und Füllungen
 * der Ebene selbst und zuletzt ihre Transformation (`tr`): Position = Mitte im Elternknoten, Ankerpunkt = halbe
 * Größe, Skalierung in %, Drehung in Grad, Deckkraft 0…100 – dieselbe Zerlegung wie `applyMotionValues`.
 *
 * Formen: Rechtecke als `rc` (Eckenradius animierbar; verschiedene Radien als Pfad), Ellipsen als `el`, alles andere
 * als Pfade (`sh`) aus der abgeleiteten Geometrie bzw. der eigenen Form; Text als Glyphen-Pfade (wie „Text als Pfade“
 * im SVG-Export). Füllungen: Vollton (`fl`), Verläufe als erste Farbe; Kontur mittig (`st`).
 *
 * Keyframes: aus den Spuren mit Bezier-Tangenten je Segment (`o` = erster, `i` = zweiter Kontrollpunkt), Federn als
 * gesampelte Keyframes im Bildtakt. Abgeleitete Werte (Position aus X und Breite …) übernehmen die Keyframes der
 * einen animierten Spur bzw. gleich getakteter Spuren, sonst werden sie im Bildtakt gesampelt. Verzögerung verschiebt,
 * Schleife und Hin-und-zurück werden bis zum Ende der längsten Animation ausgeschrieben.
 *
 * Nicht Unterstütztes (Bilder, Effekte, Beschnitt, Masken, Mischmodi, Konturen innen/außen, Scherung) fällt mit
 * Hinweis weg bzw. wird angenähert.
 */
import {
  effectiveKeyframes, glyphMatrix, motionBase, motionCycle, ownShapeSvg, resolveTree, resolveVariableEasing, springEasing,
  DEFAULT_MOTION_EASING, type Bezier, type Color, type MoqliDocument, type MotionEasing, type MotionProp, type MotionValue, type Node, type NodeMotion, type Paint, type ResolvedNode,
} from "@moqli/model";

/** Lottie-Wert: statisch oder mit Keyframes */
export type LottieProp = { a: 0; k: number | number[] } | { a: 1; k: LottieKeyframe[] };
export interface LottieKeyframe { t: number; s: number[]; o?: { x: number[]; y: number[] }; i?: { x: number[]; y: number[] } }
export interface LottieAnimation {
  v: string; fr: number; ip: number; op: number; w: number; h: number; nm: string; ddd: 0;
  assets: unknown[]; layers: Record<string, unknown>[]; markers: unknown[];
}
export interface LottieExport { json: LottieAnimation; warnings: string[] }
export interface LottieOptions { /** Bilder pro Sekunde (Standard 60) */ fps?: number }

const r4 = (n: number) => Math.round(n * 10000) / 10000;
const LIN: Bezier = [0, 0, 1, 1];

// ---------- Zeitachse ----------

/** Punkt einer Spur auf der Gesamt-Zeitachse (ms); `ease` gilt bis zum nächsten Punkt */
interface Pt { t: number; v: MotionValue; ease: Bezier | ((p: number) => number) }

/** Länge der Animation einer Ebene ohne Wiederholen (ms ab Start): Verzögerung + Durchlauf(e) */
function motionSpan(doc: MoqliDocument, m: NodeMotion): number {
  const c = motionCycle(doc, m);
  return (m.delay ?? 0) + (m.repeat === "alternate" ? 2 * c : c);
}

function easeOf(doc: MoqliDocument, e: MotionEasing | undefined): Bezier | ((p: number) => number) {
  if (!e) return DEFAULT_MOTION_EASING;
  if ("curve" in e) return e.curve;
  if ("spring" in e) return springEasing(e.spring).ease;
  return resolveVariableEasing(doc, e.variable) ?? DEFAULT_MOTION_EASING;
}

/** Rückwärts laufendes Segment: Kurve gespiegelt, Funktion umgedreht */
const reverseEase = (e: Pt["ease"]): Pt["ease"] => (typeof e === "function" ? (p: number) => 1 - e(1 - p) : [1 - e[2], 1 - e[3], 1 - e[0], 1 - e[1]]);

/** Spur einer Ebene als Punkte bis `total` ms (Verzögerung, Schleife, Hin und zurück ausgeschrieben) */
function trackPoints(doc: MoqliDocument, m: NodeMotion, prop: MotionProp, total: number): Pt[] | undefined {
  const kfs = m.tracks[prop];
  if (!kfs?.length) return undefined;
  const k = effectiveKeyframes(doc, kfs);
  const cycle = motionCycle(doc, m);
  const delay = m.delay ?? 0;
  const one: Pt[] = k.map((x) => ({ t: x.t, v: x.value, ease: easeOf(doc, x.easing) }));
  if (one[0]!.t > 0) one.unshift({ t: 0, v: one[0]!.v, ease: LIN });
  if (one[one.length - 1]!.t < cycle) one.push({ t: cycle, v: one[one.length - 1]!.v, ease: LIN });
  const out: Pt[] = [];
  if (delay > 0) out.push({ t: 0, v: one[0]!.v, ease: LIN });
  const repeat = m.repeat === "loop" || m.repeat === "alternate";
  for (let n = 0; ; n++) {
    const start = delay + n * cycle;
    if (n > 0 && (!repeat || start >= total || cycle <= 0)) break;
    // rückwärts: Punkte in umgekehrter Folge, das Segment ab einem Punkt ist das gespiegelte, das vorher dort endete
    const back = m.repeat === "alternate" && n % 2 === 1;
    const L = one.length;
    const fixed = back ? one.map((_, j) => { const p = one[L - 1 - j]!; return { t: cycle - p.t, v: p.v, ease: j < L - 1 ? reverseEase(one[L - 2 - j]!.ease) : LIN }; }) : one;
    for (const p of fixed) {
      const t = start + p.t;
      const last = out[out.length - 1];
      if (last && Math.abs(last.t - t) < 1e-6) { out[out.length - 1] = { ...p, t }; continue; }
      out.push({ ...p, t });
    }
  }
  return out;
}

/** Wert einer Punktfolge zur Zeit t (für gesampelte Ableitungen) */
function valueAt(pts: Pt[], t: number): MotionValue {
  if (t <= pts[0]!.t) return pts[0]!.v;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i]!, b = pts[i + 1]!;
    if (t > b.t) continue;
    const span = b.t - a.t;
    const p = span <= 0 ? 1 : (t - a.t) / span;
    const e = typeof a.ease === "function" ? a.ease(p) : bezierAt(a.ease, p);
    return mixValue(a.v, b.v, e);
  }
  return pts[pts.length - 1]!.v;
}

function mixValue(a: MotionValue, b: MotionValue, p: number): MotionValue {
  if (typeof a === "number" && typeof b === "number") return a + (b - a) * p;
  if (typeof a === "object" && typeof b === "object") return { r: a.r + (b.r - a.r) * p, g: a.g + (b.g - a.g) * p, b: a.b + (b.b - a.b) * p, a: a.a + (b.a - a.a) * p };
  return p < 0.5 ? a : b;
}

function bezierAt([x1, y1, x2, y2]: Bezier, x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  let lo = 0, hi = 1, t = x;
  const bx = (t: number) => 3 * (1 - t) * (1 - t) * t * x1 + 3 * (1 - t) * t * t * x2 + t * t * t;
  for (let i = 0; i < 40; i++) { const v = bx(t); if (Math.abs(v - x) < 1e-6) break; if (v < x) lo = t; else hi = t; t = (lo + hi) / 2; }
  return 3 * (1 - t) * (1 - t) * t * y1 + 3 * (1 - t) * t * t * y2 + t * t * t;
}

// ---------- Eigenschaften ----------

type Values = Partial<Record<MotionProp, MotionValue>>;

interface Ctx { doc: MoqliDocument; fps: number; total: number; frames: number; warnings: Set<string> }

const frameOf = (c: Ctx, ms: number) => r4((ms * c.fps) / 1000);
const tangent = (x: number, dims: number) => Array.from({ length: dims }, () => r4(x));

/**
 * Lottie-Eigenschaft aus Spuren: `f` rechnet aus den Werten (animierte aus den Spuren, sonst `base`) die Zahlen.
 * Exakte Keyframes bei einer animierten Spur bzw. gleichem Takt, sonst gesampelt im Bildtakt.
 */
function prop(c: Ctx, tracks: Partial<Record<MotionProp, Pt[]>>, sources: MotionProp[], base: Values, f: (v: Values) => number[], scalar = false): LottieProp {
  const live = sources.filter((s) => tracks[s]);
  const pack = (a: number[]) => (scalar ? r4(a[0]!) : a.map(r4));
  if (!live.length) return { a: 0, k: pack(f(base)) };
  const first = tracks[live[0]!]!;
  const aligned = live.every((s) => { const p = tracks[s]!; return p.length === first.length && p.every((x, i) => Math.abs(x.t - first[i]!.t) < 1e-6 && (i === p.length - 1 || sameEase(x.ease, first[i]!.ease))); });
  const kfs: LottieKeyframe[] = [];
  if (aligned) {
    for (let i = 0; i < first.length; i++) {
      const vals: Values = { ...base };
      for (const s of live) vals[s] = tracks[s]![i]!.v;
      const s = f(vals).map(r4);
      const p = first[i]!;
      const next = first[i + 1];
      if (!next) { kfs.push({ t: frameOf(c, p.t), s }); break; }
      if (typeof p.ease === "function") {
        // Feder: im Bildtakt sampeln, linear dazwischen
        const n = Math.max(2, Math.ceil(((next.t - p.t) * c.fps) / 1000));
        for (let j = 0; j < n; j++) {
          const t = p.t + ((next.t - p.t) * j) / n;
          const v2: Values = { ...base };
          for (const src of live) v2[src] = valueAt(tracks[src]!, t);
          const ss = f(v2).map(r4);
          kfs.push({ t: frameOf(c, t), s: ss, o: { x: tangent(0, ss.length), y: tangent(0, ss.length) }, i: { x: tangent(1, ss.length), y: tangent(1, ss.length) } });
        }
        continue;
      }
      const e = p.ease;
      kfs.push({ t: frameOf(c, p.t), s, o: { x: tangent(e[0], s.length), y: tangent(e[1], s.length) }, i: { x: tangent(e[2], s.length), y: tangent(e[3], s.length) } });
    }
  } else {
    for (let fr = 0; fr <= c.frames; fr++) {
      const t = (fr * 1000) / c.fps;
      const vals: Values = { ...base };
      for (const s of live) vals[s] = valueAt(tracks[s]!, t);
      const s = f(vals).map(r4);
      kfs.push(fr < c.frames ? { t: fr, s, o: { x: tangent(0, s.length), y: tangent(0, s.length) }, i: { x: tangent(1, s.length), y: tangent(1, s.length) } } : { t: fr, s });
    }
  }
  // gleiche Zeit zweimal (Sprung): den späteren behalten
  const dedup = kfs.filter((k, i) => !(kfs[i + 1] && kfs[i + 1]!.t === k.t));
  if (dedup.length === 1) return { a: 0, k: scalar ? dedup[0]!.s[0]! : dedup[0]!.s };
  return { a: 1, k: dedup };
}

const sameEase = (a: Pt["ease"], b: Pt["ease"]) => (typeof a === "function" || typeof b === "function" ? a === b : a.every((x, i) => Math.abs(x - b[i]!) < 1e-9));

const num = (v: Values, k: Exclude<MotionProp, "fill">) => (typeof v[k] === "number" ? (v[k] as number) : 0);
const col = (v: Values): Color => (typeof v.fill === "object" ? v.fill : { r: 0, g: 0, b: 0, a: 1 });

// ---------- Pfade ----------

export interface LottieBezier { c: boolean; v: number[][]; i: number[][]; o: number[][] }

/**
 * SVG-Pfad (`d`) in Lottie-Pfade (je Unterpfad einer): Vertices mit relativen Tangenten. Kann M, L, H, V, C, S, Q,
 * T, A und Z (groß und klein). `m` rechnet Punkte um (Glyphen).
 */
export function svgPathToLottie(d: string, m: [number, number, number, number, number, number] = [1, 0, 0, 1, 0, 0]): LottieBezier[] {
  const tok = d.match(/[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) ?? [];
  const out: LottieBezier[] = [];
  let cur: { v: number[][]; i: number[][]; o: number[][] } | undefined;
  let x = 0, y = 0, sx = 0, sy = 0, lastC: number[] | undefined, lastQ: number[] | undefined, closed = false;
  let i = 0, cmd = "";
  const P = (px: number, py: number) => [m[0] * px + m[2] * py + m[4], m[1] * px + m[3] * py + m[5]];
  const finish = () => {
    if (cur && cur.v.length) {
      // geschlossen und letzter Punkt = erster: zusammenlegen (Tangente übernehmen)
      if (closed && cur.v.length > 1) {
        const a = cur.v[0]!, b = cur.v[cur.v.length - 1]!;
        if (Math.abs(a[0]! - b[0]!) < 1e-6 && Math.abs(a[1]! - b[1]!) < 1e-6) { cur.i[0] = cur.i[cur.i.length - 1]!; cur.v.pop(); cur.i.pop(); cur.o.pop(); }
      }
      out.push({ c: closed, v: cur.v.map((p) => p.map(r4)), i: cur.i.map((p) => p.map(r4)), o: cur.o.map((p) => p.map(r4)) });
    }
    cur = undefined; closed = false;
  };
  const moveTo = (nx: number, ny: number) => { finish(); x = sx = nx; y = sy = ny; cur = { v: [P(x, y)], i: [[0, 0]], o: [[0, 0]] }; };
  const ensure = () => { if (!cur) { cur = { v: [P(x, y)], i: [[0, 0]], o: [[0, 0]] }; } };
  const cubic = (x1: number, y1: number, x2: number, y2: number, nx: number, ny: number) => {
    ensure();
    const p0 = cur!.v[cur!.v.length - 1]!, c1 = P(x1, y1), c2 = P(x2, y2), p3 = P(nx, ny);
    cur!.o[cur!.o.length - 1] = [c1[0]! - p0[0]!, c1[1]! - p0[1]!];
    cur!.v.push(p3); cur!.i.push([c2[0]! - p3[0]!, c2[1]! - p3[1]!]); cur!.o.push([0, 0]);
    x = nx; y = ny;
  };
  const line = (nx: number, ny: number) => { ensure(); cur!.v.push(P(nx, ny)); cur!.i.push([0, 0]); cur!.o.push([0, 0]); x = nx; y = ny; };
  const n = () => Number(tok[i++]);
  while (i < tok.length) {
    if (/[a-zA-Z]/.test(tok[i]!)) cmd = tok[i++]!;
    else if (!cmd) { i++; continue; }
    const rel = cmd === cmd.toLowerCase();
    const ox = rel ? x : 0, oy = rel ? y : 0;
    switch (cmd.toUpperCase()) {
      case "M": { const nx = n() + ox, ny = n() + oy; moveTo(nx, ny); cmd = rel ? "l" : "L"; lastC = lastQ = undefined; break; }
      case "L": line(n() + ox, n() + oy); lastC = lastQ = undefined; break;
      case "H": line(n() + (rel ? x : 0), y); lastC = lastQ = undefined; break;
      case "V": line(x, n() + (rel ? y : 0)); lastC = lastQ = undefined; break;
      case "C": { const a = n() + ox, b = n() + oy, c = n() + ox, dd = n() + oy, e = n() + ox, f = n() + oy; cubic(a, b, c, dd, e, f); lastC = [c, dd]; lastQ = undefined; break; }
      case "S": { const c1x = lastC ? 2 * x - lastC[0]! : x, c1y = lastC ? 2 * y - lastC[1]! : y; const c = n() + ox, dd = n() + oy, e = n() + ox, f = n() + oy; cubic(c1x, c1y, c, dd, e, f); lastC = [c, dd]; lastQ = undefined; break; }
      case "Q": { const qx = n() + ox, qy = n() + oy, e = n() + ox, f = n() + oy; cubic(x + (2 / 3) * (qx - x), y + (2 / 3) * (qy - y), e + (2 / 3) * (qx - e), f + (2 / 3) * (qy - f), e, f); lastQ = [qx, qy]; lastC = undefined; break; }
      case "T": { const qx = lastQ ? 2 * x - lastQ[0]! : x, qy = lastQ ? 2 * y - lastQ[1]! : y; const e = n() + ox, f = n() + oy; cubic(x + (2 / 3) * (qx - x), y + (2 / 3) * (qy - y), e + (2 / 3) * (qx - e), f + (2 / 3) * (qy - f), e, f); lastQ = [qx, qy]; lastC = undefined; break; }
      case "A": {
        const rx = n(), ry = n(), rot = n(), large = n(), sweep = n(), ex = n() + ox, ey = n() + oy;
        for (const seg of arcToCubics(x, y, rx, ry, rot, !!large, !!sweep, ex, ey)) cubic(...seg);
        x = ex; y = ey; lastC = lastQ = undefined; break;
      }
      case "Z": closed = true; x = sx; y = sy; finish(); lastC = lastQ = undefined; cmd = ""; break;
      default: i++;
    }
  }
  finish();
  return out;
}

/** Bogen (SVG-Endpunkt-Form) als Folge kubischer Kurven */
function arcToCubics(x1: number, y1: number, rx: number, ry: number, angle: number, large: boolean, sweep: boolean, x2: number, y2: number): [number, number, number, number, number, number][] {
  if (!rx || !ry || (x1 === x2 && y1 === y2)) return [[x1, y1, x2, y2, x2, y2]];
  rx = Math.abs(rx); ry = Math.abs(ry);
  const phi = (angle * Math.PI) / 180, cos = Math.cos(phi), sin = Math.sin(phi);
  const dx = (x1 - x2) / 2, dy = (y1 - y2) / 2;
  const xp = cos * dx + sin * dy, yp = -sin * dx + cos * dy;
  const lam = (xp * xp) / (rx * rx) + (yp * yp) / (ry * ry);
  if (lam > 1) { rx *= Math.sqrt(lam); ry *= Math.sqrt(lam); }
  const sign = large === sweep ? -1 : 1;
  const num = rx * rx * ry * ry - rx * rx * yp * yp - ry * ry * xp * xp;
  const co = sign * Math.sqrt(Math.max(0, num / (rx * rx * yp * yp + ry * ry * xp * xp)));
  const cxp = (co * rx * yp) / ry, cyp = (-co * ry * xp) / rx;
  const cx = cos * cxp - sin * cyp + (x1 + x2) / 2, cy = sin * cxp + cos * cyp + (y1 + y2) / 2;
  const ang = (ux: number, uy: number, vx: number, vy: number) => { const a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy); return a; };
  const t1 = ang(1, 0, (xp - cxp) / rx, (yp - cyp) / ry);
  let dt = ang((xp - cxp) / rx, (yp - cyp) / ry, (-xp - cxp) / rx, (-yp - cyp) / ry);
  if (!sweep && dt > 0) dt -= 2 * Math.PI;
  if (sweep && dt < 0) dt += 2 * Math.PI;
  const segs = Math.ceil(Math.abs(dt) / (Math.PI / 2));
  const d = dt / segs, k = (4 / 3) * Math.tan(d / 4);
  const pt = (t: number) => [cx + rx * Math.cos(t) * cos - ry * Math.sin(t) * sin, cy + rx * Math.cos(t) * sin + ry * Math.sin(t) * cos];
  const dv = (t: number) => [-rx * Math.sin(t) * cos - ry * Math.cos(t) * sin, -rx * Math.sin(t) * sin + ry * Math.cos(t) * cos];
  const out: [number, number, number, number, number, number][] = [];
  for (let s = 0; s < segs; s++) {
    const a = t1 + s * d, b = a + d;
    const p0 = pt(a), p3 = pt(b), d0 = dv(a), d3 = dv(b);
    out.push([p0[0]! + k * d0[0]!, p0[1]! + k * d0[1]!, p3[0]! - k * d3[0]!, p3[1]! - k * d3[1]!, s === segs - 1 ? x2 : p3[0]!, s === segs - 1 ? y2 : p3[1]!]);
  }
  return out;
}

/** Rechteck mit verschiedenen Eckenradien als Lottie-Pfad */
function roundRect(w: number, h: number, radii: number[]): LottieBezier {
  const [tl, tr, br, bl] = radii.map((r) => Math.max(0, Math.min(r, w / 2, h / 2)));
  const K = 0.5523;
  return svgPathToLottie(`M${tl} 0H${w - tr!}C${w - tr! + tr! * K} 0 ${w} ${tr! - tr! * K} ${w} ${tr}V${h - br!}C${w} ${h - br! + br! * K} ${w - br! + br! * K} ${h} ${w - br!} ${h}H${bl}C${bl! - bl! * K} ${h} 0 ${h - bl! + bl! * K} 0 ${h - bl!}V${tl}C0 ${tl! - tl! * K} ${tl! - tl! * K} 0 ${tl} 0Z`)[0]!;
}

// ---------- Ebenen ----------

const RECT_TYPES = new Set(["rectangle", "frame", "component", "component-set", "instance", "section", "group"]);
const tr = (o: Partial<Record<"p" | "a" | "s" | "r" | "o", LottieProp>> = {}) => ({
  ty: "tr", nm: "Transformieren",
  p: o.p ?? { a: 0, k: [0, 0] }, a: o.a ?? { a: 0, k: [0, 0] }, s: o.s ?? { a: 0, k: [100, 100] },
  r: o.r ?? { a: 0, k: 0 }, o: o.o ?? { a: 0, k: 100 }, sk: { a: 0, k: 0 }, sa: { a: 0, k: 0 },
});

function solidOf(c: Ctx, n: Node, p: Paint): Color | undefined {
  if (!p.visible) return undefined;
  if (p.type === "solid") return p.color;
  if ("stops" in p && p.stops[0]) { c.warnings.add("Verläufe als Vollton (erste Farbe)"); return p.stops[0].color; }
  if (p.type === "image") c.warnings.add("Bildfüllungen werden nicht exportiert");
  else c.warnings.add(`${p.type}: wird nicht exportiert`);
  void n;
  return undefined;
}

function layerGroup(c: Ctx, r: ResolvedNode, root: boolean): Record<string, unknown> | undefined {
  const n = r.node;
  if (n.type === "spec" || n.type === "slice") return undefined;
  if (n.isMask) { c.warnings.add("Masken werden nicht exportiert"); return undefined; }
  const doc = c.doc;
  const m = n.motion;
  const tracks: Partial<Record<MotionProp, Pt[]>> = {};
  if (m) for (const p of Object.keys(m.tracks) as MotionProp[]) { const pts = trackPoints(doc, m, p, c.total); if (pts) tracks[p] = pts; }
  const b = motionBase(n);
  const base: Values = { ...b };
  if (root) { base.x = 0; base.y = 0; base.rotation = 0; }
  // Oberster Frame steht im Ursprung: eigene Lage und Drehung nur als Abweichung vom gestalteten Wert
  if (root) for (const k of ["x", "y", "rotation"] as const) { const t = tracks[k]; if (t) tracks[k] = t.map((p) => ({ ...p, v: (p.v as number) - b[k] })); }
  const [ta, tb, tc, td] = n.transform;
  if (Math.abs(ta * tc + tb * td) > 1e-6) c.warnings.add("Scherung wird nicht exportiert");
  const flip = ta * td - tb * tc < 0 ? -1 : 1;
  if (n.effects?.some((e) => e.visible !== false)) c.warnings.add("Effekte (Schatten, Unschärfe) werden nicht exportiert");
  if (n.blendMode !== "normal" && n.blendMode !== "pass-through") c.warnings.add("Mischmodi werden nicht exportiert");
  if (n.clipsContent && r.children.length && !root) c.warnings.add("„Inhalt beschneiden“ wird nicht exportiert");

  const w0 = n.size.x, h0 = n.size.y;
  const transform = tr({
    p: prop(c, tracks, ["x", "y", "width", "height"], base, (v) => [num(v, "x") + num(v, "width") / 2, num(v, "y") + num(v, "height") / 2]),
    a: prop(c, tracks, ["width", "height"], base, (v) => [num(v, "width") / 2, num(v, "height") / 2]),
    s: prop(c, tracks, ["scale"], base, (v) => [num(v, "scale") * 100, num(v, "scale") * 100 * flip]),
    r: prop(c, tracks, ["rotation"], base, (v) => [num(v, "rotation")], true),
    o: prop(c, tracks, ["opacity"], base, (v) => [Math.max(0, Math.min(1, num(v, "opacity"))) * 100], true),
  });

  // eigene Form
  const items: Record<string, unknown>[] = [];
  let scaled = false;
  const geo = n.derived?.fillGeometry ?? [];
  let rule = 1;
  if (n.type === "text") {
    for (const g of n.derived?.text?.glyphs ?? []) {
      const d = doc.paths[g.pathId];
      if (!d) continue;
      for (const s of svgPathToLottie(d, glyphMatrix(g))) items.push({ ty: "sh", nm: "Glyphe", ks: { a: 0, k: s } });
    }
    if (!n.derived?.text && n.text?.characters) c.warnings.add("Text ohne Glyphen ausgelassen");
  } else if (geo.length) {
    for (const g of geo) { const d = doc.paths[g.pathId]; if (!d) continue; if (g.windingRule === "evenodd") rule = 2; for (const s of svgPathToLottie(d)) items.push({ ty: "sh", nm: "Pfad", ks: { a: 0, k: s } }); }
    scaled = true;
  } else if (n.type === "ellipse" && !ownShapeSvg(n)) {
    items.push({ ty: "el", nm: "Ellipse", d: 1, p: prop(c, tracks, ["width", "height"], base, (v) => [num(v, "width") / 2, num(v, "height") / 2]), s: prop(c, tracks, ["width", "height"], base, (v) => [num(v, "width"), num(v, "height")]) });
  } else if (ownShapeSvg(n)) {
    for (const s of svgPathToLottie(ownShapeSvg(n)!)) items.push({ ty: "sh", nm: "Pfad", ks: { a: 0, k: s } });
    scaled = true;
  } else if (n.type === "line") {
    items.push({ ty: "sh", nm: "Linie", ks: { a: 0, k: { c: false, v: [[0, 0], [r4(w0), 0]], i: [[0, 0], [0, 0]], o: [[0, 0], [0, 0]] } } });
    scaled = true;
  } else if (RECT_TYPES.has(n.type) && n.type !== "group" && n.type !== "section") {
    const cr = n.cornerRadius;
    if (Array.isArray(cr) && !cr.every((x) => x === cr[0])) {
      items.push({ ty: "sh", nm: "Rechteck", ks: { a: 0, k: roundRect(w0, h0, cr) } });
      scaled = true;
      if (tracks.cornerRadius) c.warnings.add("Eckenradius: verschiedene Ecken werden nicht animiert");
    } else {
      items.push({ ty: "rc", nm: "Rechteck", d: 1,
        p: prop(c, tracks, ["width", "height"], base, (v) => [num(v, "width") / 2, num(v, "height") / 2]),
        s: prop(c, tracks, ["width", "height"], base, (v) => [num(v, "width"), num(v, "height")]),
        r: prop(c, tracks, ["cornerRadius"], base, (v) => [Math.max(0, num(v, "cornerRadius"))], true) });
    }
  }
  const shapeCount = items.length;
  // Kontur (mittig), dann Füllungen (oberste zuerst)
  const sp = n.stroke?.paints.find((p) => p.visible);
  if (shapeCount && sp && n.stroke && n.stroke.weight > 0 && n.type !== "text") {
    const sc = solidOf(c, n, sp);
    if (sc) {
      if (n.stroke.align !== "center") c.warnings.add("Konturen innen/außen als mittige Kontur");
      if (n.stroke.dashes?.length) c.warnings.add("Strichmuster werden nicht exportiert");
      items.push({ ty: "st", nm: "Kontur", c: { a: 0, k: [r4(sc.r), r4(sc.g), r4(sc.b), 1] }, o: { a: 0, k: r4(sc.a * sp.opacity * 100) }, w: { a: 0, k: r4(n.stroke.weight) },
        lc: n.stroke.cap === "round" ? 2 : n.stroke.cap === "square" ? 3 : 1, lj: n.stroke.join === "round" ? 2 : n.stroke.join === "bevel" ? 3 : 1, ml: 4 });
    }
  }
  if (shapeCount) {
    const animatedFill = n.fills.findIndex((p) => p.type === "solid" && p.visible !== false);
    const fills = n.fills.map((p, i) => ({ p, i })).reverse();
    for (const { p, i } of fills) {
      const col0 = solidOf(c, n, p);
      if (!col0) continue;
      const fbase: Values = { fill: col0 };
      const ft: Partial<Record<MotionProp, Pt[]>> = i === animatedFill && tracks.fill ? { fill: tracks.fill } : {};
      items.push({ ty: "fl", nm: "Füllung", r: rule,
        c: prop(c, ft, ["fill"], fbase, (v) => { const k = col(v); return [k.r, k.g, k.b, 1]; }),
        o: prop(c, ft, ["fill"], fbase, (v) => [col(v).a * p.opacity * 100], true) });
    }
    if (tracks.fill && animatedFill < 0) c.warnings.add("Füllfarbe animiert ohne Vollton-Füllung ausgelassen");
  }
  if (scaled && (tracks.width || tracks.height)) c.warnings.add("Größenänderung von Pfaden als Skalierung");
  const own = items.length ? {
    ty: "gr", nm: "Form", np: items.length, cix: 2, bm: 0, hd: false,
    it: [...items, tr(scaled && (tracks.width || tracks.height) ? { s: prop(c, tracks, ["width", "height"], base, (v) => [w0 ? (num(v, "width") / w0) * 100 : 100, h0 ? (num(v, "height") / h0) * 100 : 100]) } : {})],
  } : undefined;
  const kids = [...r.children].reverse().map((ch) => layerGroup(c, ch, false)).filter((x): x is Record<string, unknown> => !!x);
  const it = [...kids, ...(own ? [own] : []), transform];
  return { ty: "gr", nm: n.name, np: it.length - 1, cix: 2, bm: 0, hd: false, it };
}

/**
 * Länge der Animationen einer Ebene samt Inhalt in ms (Video, Lottie): längste Verzögerung + Durchlauf, bei Hin und
 * zurück zwei Durchläufe; Schleifen zählen einmal. 0 ohne Animation.
 */
export function animationLength(doc: MoqliDocument, nodeId: string): number {
  const tree = resolveTree(doc, nodeId);
  return tree ? Math.max(0, ...motionIn(tree).map((n) => motionSpan(doc, n.motion!))) : 0;
}

/** Ebenen mit Animation im Teilbaum */
function motionIn(r: ResolvedNode, out: Node[] = []): Node[] {
  if (r.node.motion && Object.values(r.node.motion.tracks).some((k) => k?.length)) out.push(r.node);
  for (const ch of r.children) motionIn(ch, out);
  return out;
}

/**
 * Frame (oder beliebige Ebene) mit seinen Animationen als Lottie. Länge = längste Animation (Verzögerung +
 * Durchlauf, bei Hin und zurück zwei Durchläufe), mindestens ein Bild.
 */
export function exportLottie(doc: MoqliDocument, nodeId: string, opts: LottieOptions = {}): LottieExport {
  const tree = resolveTree(doc, nodeId);
  if (!tree) throw new Error("Ebene nicht gefunden oder unsichtbar");
  const fps = opts.fps ?? 60;
  const animated = motionIn(tree);
  const total = Math.max(1000 / fps, ...animated.map((n) => motionSpan(doc, n.motion!)));
  const frames = Math.max(1, Math.round((total * fps) / 1000));
  const c: Ctx = { doc, fps, total, frames, warnings: new Set() };
  if (!animated.length) c.warnings.add("Keine Animationen – Lottie mit einem Standbild");
  const group = layerGroup(c, tree, true);
  const w = Math.max(1, Math.round(tree.node.size.x)), h = Math.max(1, Math.round(tree.node.size.y));
  const ks = { o: { a: 0, k: 100 }, r: { a: 0, k: 0 }, p: { a: 0, k: [0, 0, 0] }, a: { a: 0, k: [0, 0, 0] }, s: { a: 0, k: [100, 100, 100] } };
  const json: LottieAnimation = {
    v: "5.7.4", fr: fps, ip: 0, op: frames, w, h, nm: tree.node.name, ddd: 0, assets: [],
    layers: [{ ddd: 0, ind: 1, ty: 4, nm: tree.node.name, sr: 1, ks, ao: 0, shapes: group ? [group] : [], ip: 0, op: frames, st: 0, bm: 0 }],
    markers: [],
  };
  return { json, warnings: [...c.warnings] };
}

// ---------- Prüfung ----------

const SHAPE_TYPES = new Set(["gr", "sh", "rc", "el", "fl", "st", "tr", "gf", "gs"]);

/**
 * Struktur gegen die Pflichtfelder des Lottie-Schemas (5.x) prüfen: Kopf, Ebenen, Formen, Eigenschaften und
 * Keyframes (aufsteigende Zeiten, Tangenten außer am letzten, gleiche Dimension). Liefert die Fehler (leer = gültig).
 */
export function validateLottie(j: unknown): string[] {
  const err: string[] = [];
  const o = j as Record<string, unknown>;
  for (const k of ["v", "fr", "ip", "op", "w", "h", "layers"]) if (o?.[k] === undefined) err.push(`Kopf: ${k} fehlt`);
  if (typeof o?.["v"] !== "string" || !/^5\./.test(o["v"] as string)) err.push("Kopf: v muss 5.x sein");
  if (!((o?.["op"] as number) > (o?.["ip"] as number))) err.push("Kopf: op muss größer als ip sein");
  const checkProp = (p: unknown, path: string, dims?: number) => {
    const x = p as { a?: number; k?: unknown };
    if (!x || (x.a !== 0 && x.a !== 1) || x.k === undefined) { err.push(`${path}: a/k fehlt`); return; }
    if (x.a === 0) {
      if (dims !== undefined && (Array.isArray(x.k) ? x.k.length : 1) !== dims) err.push(`${path}: Dimension`);
      if ((Array.isArray(x.k) ? x.k : [x.k]).some((v) => typeof v !== "number" || !Number.isFinite(v))) err.push(`${path}: keine Zahl`);
      return;
    }
    const kfs = x.k as LottieKeyframe[];
    if (!Array.isArray(kfs) || kfs.length < 2) { err.push(`${path}: zu wenige Keyframes`); return; }
    kfs.forEach((kf, i) => {
      if (typeof kf.t !== "number" || !Array.isArray(kf.s)) err.push(`${path}[${i}]: t/s fehlt`);
      if (dims !== undefined && kf.s?.length !== dims) err.push(`${path}[${i}]: Dimension`);
      if (kf.s?.some((v) => !Number.isFinite(v))) err.push(`${path}[${i}]: keine Zahl`);
      if (i > 0 && kf.t <= kfs[i - 1]!.t) err.push(`${path}[${i}]: Zeit nicht aufsteigend`);
      if (i < kfs.length - 1 && (!kf.o || !kf.i || !Array.isArray(kf.o.x) || !Array.isArray(kf.i.y))) err.push(`${path}[${i}]: Tangenten fehlen`);
    });
  };
  const checkTr = (t: Record<string, unknown>, path: string) => {
    checkProp(t["p"], `${path}.p`, 2); checkProp(t["a"], `${path}.a`, 2); checkProp(t["s"], `${path}.s`, 2); checkProp(t["r"], `${path}.r`, 1); checkProp(t["o"], `${path}.o`, 1);
  };
  const checkShapes = (list: unknown, path: string) => {
    if (!Array.isArray(list)) { err.push(`${path}: keine Liste`); return; }
    list.forEach((s: Record<string, unknown>, i) => {
      const at = `${path}[${i}]`;
      if (!SHAPE_TYPES.has(s["ty"] as string)) err.push(`${at}: unbekannter Typ ${String(s["ty"])}`);
      switch (s["ty"]) {
        case "gr": {
          const it = s["it"] as Record<string, unknown>[];
          checkShapes(it, `${at}.it`);
          if (!Array.isArray(it) || it[it.length - 1]?.["ty"] !== "tr") err.push(`${at}: Gruppe ohne tr am Ende`);
          break;
        }
        case "tr": checkTr(s, at); break;
        case "rc": checkProp(s["p"], `${at}.p`, 2); checkProp(s["s"], `${at}.s`, 2); checkProp(s["r"], `${at}.r`, 1); break;
        case "el": checkProp(s["p"], `${at}.p`, 2); checkProp(s["s"], `${at}.s`, 2); break;
        case "fl": checkProp(s["c"], `${at}.c`, 4); checkProp(s["o"], `${at}.o`, 1); break;
        case "st": checkProp(s["c"], `${at}.c`, 4); checkProp(s["o"], `${at}.o`, 1); checkProp(s["w"], `${at}.w`, 1); break;
        case "sh": {
          const k = (s["ks"] as { k?: LottieBezier })?.k;
          if (!k || !Array.isArray(k.v) || k.v.length !== k.i?.length || k.v.length !== k.o?.length || typeof k.c !== "boolean") err.push(`${at}: Pfad unvollständig`);
          break;
        }
      }
    });
  };
  (Array.isArray(o?.["layers"]) ? (o["layers"] as Record<string, unknown>[]) : []).forEach((l, i) => {
    for (const k of ["ty", "ind", "ks", "ip", "op", "st"]) if (l[k] === undefined) err.push(`Ebene ${i}: ${k} fehlt`);
    const ks = l["ks"] as Record<string, unknown> | undefined;
    if (ks) for (const k of ["o", "r", "p", "a", "s"]) checkProp(ks[k], `Ebene ${i}.ks.${k}`);
    if (l["ty"] === 4) checkShapes(l["shapes"], `Ebene ${i}.shapes`);
  });
  return err;
}
