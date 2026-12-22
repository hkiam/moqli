/**
 * Vektorbearbeitung wie in Figma (Welle 8.4): Formen in Pfade umwandeln, mehrere Punkte verschieben, Segmente
 * biegen, Endpunkte verbinden, Punkte löschen und heilen, Pfad vereinfachen und versetzen. Reine Geometrie auf
 * `VectorPath` (Knotenkoordinaten), ohne Darstellung.
 */
import type { Node, Vec2, VectorAnchor, VectorPath } from "./index.ts";
import { polygonSvg } from "./shapes.ts";
import { joinSubpaths, pointOnSegment, subpathsOf, svgToVector } from "./vector.ts";

/** Ein Punkt eines Pfads: Teilpfad und Index darin */
export interface PointRef { sub: number; i: number }

/** Abstand der Bézier-Griffe für einen Viertelkreis */
export const KAPPA = 0.5522847498;
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const rp = (p: Vec2): Vec2 => ({ x: r3(p.x), y: r3(p.y) });
const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
const add = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, y: a.y + b.y });
const mul = (a: Vec2, k: number): Vec2 => ({ x: a.x * k, y: a.y * k });
const len = (a: Vec2) => Math.hypot(a.x, a.y);
const dot = (a: Vec2, b: Vec2) => a.x * b.x + a.y * b.y;
const unit = (a: Vec2): Vec2 => { const l = len(a); return l > 1e-12 ? { x: a.x / l, y: a.y / l } : { x: 0, y: 0 }; };
const clean = (a: VectorAnchor): VectorAnchor => ({ x: r3(a.x), y: r3(a.y), ...(a.in ? { in: rp(a.in) } : {}), ...(a.out ? { out: rp(a.out) } : {}) });

// ---------- Formen → Pfad ----------

/** Rechteck mit Eckenradien [oben links, oben rechts, unten rechts, unten links] als Pfad */
export function rectToVector(w: number, h: number, radius: Node["cornerRadius"] = 0): VectorPath {
  const max = Math.min(w, h) / 2;
  const [tl, tr, br, bl] = (Array.isArray(radius) ? radius : [radius, radius, radius, radius]).map((x) => Math.max(0, Math.min(x ?? 0, max))) as [number, number, number, number];
  const anchors: VectorAnchor[] = [];
  // je Ecke: Ecke selbst (r = 0) oder zwei Punkte mit Griffen auf die Ecke zu
  const corner = (c: Vec2, r: number, from: Vec2, to: Vec2) => {
    if (r <= 0) { anchors.push({ x: c.x, y: c.y }); return; }
    const a = add(c, mul(from, r)), b = add(c, mul(to, r));
    anchors.push({ x: a.x, y: a.y, out: add(a, mul(from, -r * KAPPA)) });
    anchors.push({ x: b.x, y: b.y, in: add(b, mul(to, -r * KAPPA)) });
  };
  corner({ x: 0, y: 0 }, tl, { x: 0, y: 1 }, { x: 1, y: 0 });
  corner({ x: w, y: 0 }, tr, { x: -1, y: 0 }, { x: 0, y: 1 });
  corner({ x: w, y: h }, br, { x: 0, y: -1 }, { x: -1, y: 0 });
  corner({ x: 0, y: h }, bl, { x: 1, y: 0 }, { x: 0, y: -1 });
  return { anchors: anchors.map(clean), closed: true };
}

/** Volle Ellipse im Rahmen als vier Punkte mit Griffen (oben, rechts, unten, links) */
export function ellipseToVector(w: number, h: number): VectorPath {
  const rx = w / 2, ry = h / 2, kx = rx * KAPPA, ky = ry * KAPPA;
  const anchors: VectorAnchor[] = [
    { x: rx, y: 0, in: { x: rx - kx, y: 0 }, out: { x: rx + kx, y: 0 } },
    { x: w, y: ry, in: { x: w, y: ry - ky }, out: { x: w, y: ry + ky } },
    { x: rx, y: h, in: { x: rx + kx, y: h }, out: { x: rx - kx, y: h } },
    { x: 0, y: ry, in: { x: 0, y: ry + ky }, out: { x: 0, y: ry - ky } },
  ];
  return { anchors: anchors.map(clean), closed: true };
}

/** Lässt sich die Ebene per Doppelklick in einen Pfad wandeln? (Rechteck, volle Ellipse, Polygon, Stern, Linie) */
export function convertibleToVector(n: Pick<Node, "type" | "arc">): boolean {
  if (n.type === "ellipse") return !n.arc || (n.arc.inner <= 0.0005 && Math.abs(n.arc.end - n.arc.start) >= Math.PI * 2 - 1e-4);
  return n.type === "rectangle" || n.type === "polygon" || n.type === "star" || n.type === "line";
}

/** Form als bearbeitbarer Pfad in Knotenkoordinaten (undefined: nicht umwandelbar) */
export function shapeToVector(n: Pick<Node, "type" | "size" | "cornerRadius" | "polygon" | "arc">): VectorPath | undefined {
  if (!convertibleToVector(n)) return undefined;
  const { x: w, y: h } = n.size;
  if (n.type === "rectangle") return rectToVector(w, h, n.cornerRadius);
  if (n.type === "ellipse") return ellipseToVector(w, h);
  if (n.type === "line") return { anchors: [{ x: 0, y: 0 }, { x: w, y: 0 }], closed: false };
  const v = svgToVector(polygonSvg(n));
  return v && { anchors: v.anchors.map(clean), closed: true };
}

// ---------- Auswahl verschieben, biegen ----------

const keyOf = (p: PointRef) => `${p.sub}:${p.i}`;

/** Gewählte Punkte samt ihren Griffen verschieben */
export function moveAnchors(v: VectorPath, refs: PointRef[], dx: number, dy: number): VectorPath {
  const sel = new Set(refs.map(keyOf));
  const d = { x: dx, y: dy };
  return joinSubpaths(subpathsOf(v).map((s, k) => ({
    closed: s.closed,
    anchors: s.anchors.map((a, i) => (sel.has(`${k}:${i}`) ? { x: a.x + dx, y: a.y + dy, ...(a.in ? { in: add(a.in, d) } : {}), ...(a.out ? { out: add(a.out, d) } : {}) } : a)),
  })));
}

/** ⌘-Ziehen an einem Punkt: symmetrische Griffe zum Zeiger hin (Ecke → glatter Punkt) */
export function pullHandles(a: VectorAnchor, to: Vec2): VectorAnchor {
  if (len(sub(to, a)) < 1e-6) return { x: a.x, y: a.y };
  return { x: a.x, y: a.y, out: { x: to.x, y: to.y }, in: { x: 2 * a.x - to.x, y: 2 * a.y - to.y } };
}

/**
 * ⌘-Ziehen auf einem Segment (Teilpfad `s`, Segment i bei t): die Kurve so biegen, dass die Stelle t um `d`
 * wandert. Beide Griffe bewegen sich gleich; Geraden bekommen dabei Griffe auf ein Drittel der Strecke.
 */
export function bendSegment(s: VectorPath, i: number, t: number, d: Vec2): VectorPath {
  const n = s.anchors.length, j = (i + 1) % n;
  const anchors = s.anchors.map((x) => ({ ...x }));
  const a = anchors[i]!, b = anchors[j]!;
  const tt = Math.max(0.1, Math.min(0.9, t));
  // B(t) ändert sich um 3t(1−t)·Δ, wenn beide inneren Kontrollpunkte um Δ wandern
  const k = 1 / (3 * tt * (1 - tt));
  const p1 = a.out ?? add(a, mul(sub(b, a), 1 / 3)), p2 = b.in ?? add(b, mul(sub(a, b), 1 / 3));
  a.out = rp(add(p1, mul(d, k)));
  b.in = rp(add(p2, mul(d, k)));
  return { anchors, closed: s.closed };
}

// ---------- Verbinden ----------

/**
 * Zwei gewählte Endpunkte verbinden: beide Enden desselben offenen Teilpfads → geschlossen; Enden zweier offener
 * Teilpfade → ein gemeinsamer Teilpfad. Sonst eine Meldung.
 */
export function joinPoints(v: VectorPath, refs: PointRef[]): { path: VectorPath; select: PointRef[] } | string {
  if (refs.length !== 2) return "Zum Verbinden genau zwei Endpunkte wählen (⇧-Klick).";
  const subs = subpathsOf(v);
  const [p, q] = refs as [PointRef, PointRef];
  const isEnd = (r: PointRef) => { const s = subs[r.sub]; return !!s && !s.closed && (r.i === 0 || r.i === s.anchors.length - 1); };
  if (!isEnd(p) || !isEnd(q)) return "Verbinden geht nur mit Endpunkten offener Pfade.";
  if (p.sub === q.sub) {
    if (p.i === q.i) return "Zum Verbinden zwei verschiedene Endpunkte wählen.";
    const s = subs[p.sub]!;
    subs[p.sub] = { anchors: s.anchors, closed: true };
    return { path: joinSubpaths(subs), select: refs };
  }
  const A = subs[p.sub]!, B = subs[q.sub]!;
  // A so drehen, dass p am Ende liegt, B so, dass q am Anfang liegt
  const a = p.i === 0 ? reverse(A.anchors) : A.anchors;
  const b = q.i === 0 ? B.anchors : reverse(B.anchors);
  const merged: VectorPath = { anchors: [...a, ...b], closed: false };
  const lo = Math.min(p.sub, q.sub);
  const rest = subs.filter((_, k) => k !== p.sub && k !== q.sub);
  rest.splice(lo, 0, merged);
  return { path: joinSubpaths(rest), select: [{ sub: lo, i: a.length - 1 }, { sub: lo, i: a.length }] };
}

function reverse(list: VectorAnchor[]): VectorAnchor[] {
  return [...list].reverse().map((a) => ({ x: a.x, y: a.y, ...(a.out ? { in: a.out } : {}), ...(a.in ? { out: a.in } : {}) }));
}

// ---------- Löschen und heilen ----------

/** Punkte einer Folge von Segmenten (von Anker `from` über die gelöschten bis `to`) abtasten */
function sampleRun(s: VectorPath, from: number, steps: number, per = 16): Vec2[] {
  const out: Vec2[] = [];
  for (let k = 0; k < steps; k++) {
    const i = (from + k) % s.anchors.length;
    for (let m = k ? 1 : 0; m <= per; m++) out.push(pointOnSegment(s, i, m / per));
  }
  return out;
}

const bez = (p0: Vec2, c1: Vec2, c2: Vec2, p3: Vec2, t: number): Vec2 => {
  const s = 1 - t;
  return add(add(mul(p0, s * s * s), mul(c1, 3 * s * s * t)), add(mul(c2, 3 * s * t * t), mul(p3, t * t * t)));
};
const bez1 = (p0: Vec2, c1: Vec2, c2: Vec2, p3: Vec2, t: number): Vec2 => {
  const s = 1 - t;
  return add(add(mul(sub(c1, p0), 3 * s * s), mul(sub(c2, c1), 6 * s * t)), mul(sub(p3, c2), 3 * t * t));
};
const bez2 = (p0: Vec2, c1: Vec2, c2: Vec2, p3: Vec2, t: number): Vec2 =>
  add(mul(add(sub(c2, mul(c1, 2)), p0), 6 * (1 - t)), mul(add(sub(p3, mul(c2, 2)), c1), 6 * t));

/** Konvexe Hülle (gegen den Uhrzeigersinn, Andrew) */
export function convexHull(pts: Vec2[]): Vec2[] {
  const p = [...pts].sort((a, b) => a.x - b.x || a.y - b.y);
  if (p.length < 3) return p;
  const cross = (o: Vec2, a: Vec2, b: Vec2) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: Vec2[] = [], upper: Vec2[] = [];
  for (const q of p) { while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, q) <= 0) lower.pop(); lower.push(q); }
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]!; while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, q) <= 0) upper.pop(); upper.push(q); }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

/** Wie weit liegt `q` außerhalb der Hülle? (0 = innen oder auf dem Rand; Hülle mit mindestens drei Punkten) */
export function hullOvershoot(hull: Vec2[], q: Vec2): number {
  let out = 0;
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i]!, b = hull[(i + 1) % hull.length]!, e = sub(b, a), l = len(e);
    if (l < 1e-12) continue;
    // rechts der Kante (gegen den Uhrzeigersinn) = außen
    out = Math.max(out, ((q.x - a.x) * e.y - (q.y - a.y) * e.x) / l);
  }
  return out;
}

/**
 * Eine kubische Kurve von p0 nach p3 mit festen Tangentenrichtungen an die Punkte anpassen (kleinste Quadrate nach
 * Schneider, mit Newton-Neuparametrisierung). Wie in Figma schießt die Kurve nicht über den bisherigen Verlauf hinaus
 * (Welle 17.1): liegt sie außerhalb der konvexen Hülle der Punkte, werden beide Griffe gemeinsam so weit verkürzt,
 * dass sie innen bleibt. `hullPts`: Punkte, deren Hülle gilt (beim Heilen die Anker und Griffe des alten Verlaufs –
 * er liegt sicher darin); fehlt = die Stichpunkte selbst. Liefert die beiden Griffe.
 */
export function fitCubic(pts: Vec2[], t1: Vec2, t2: Vec2, hullPts: Vec2[] = pts): [Vec2, Vec2] {
  const p0 = pts[0]!, p3 = pts[pts.length - 1]!;
  const seg = len(sub(p3, p0));
  // Sehnenlängen-Parametrisierung als Start
  const u = [0];
  for (let i = 1; i < pts.length; i++) u.push(u[i - 1]! + len(sub(pts[i]!, pts[i - 1]!)));
  const total = u[u.length - 1]! || 1;
  let ts = u.map((x) => x / total);
  const solve = (): [number, number] | undefined => {
    let c00 = 0, c01 = 0, c11 = 0, x0 = 0, x1 = 0;
    pts.forEach((p, k) => {
      const t = ts[k]!, s = 1 - t;
      const b0 = s * s * s, b1 = 3 * s * s * t, b2 = 3 * s * t * t, b3 = t * t * t;
      const A1 = mul(t1, b1), A2 = mul(t2, b2);
      c00 += dot(A1, A1); c01 += dot(A1, A2); c11 += dot(A2, A2);
      const tmp = sub(p, add(mul(p0, b0 + b1), mul(p3, b2 + b3)));
      x0 += dot(A1, tmp); x1 += dot(A2, tmp);
    });
    const det = c00 * c11 - c01 * c01;
    if (Math.abs(det) <= 1e-12) return undefined;
    const a1 = (x0 * c11 - x1 * c01) / det, a2 = (c00 * x1 - c01 * x0) / det;
    // unbrauchbare Lösung (rückwärts oder ausgeartet)
    return a1 > 1e-6 && a2 > 1e-6 && Number.isFinite(a1) && Number.isFinite(a2) ? [a1, a2] : undefined;
  };
  let best = solve();
  for (let iter = 0; best && iter < 6; iter++) {
    const c1 = add(p0, mul(t1, best[0])), c2 = add(p3, mul(t2, best[1]));
    // Newton-Schritt je Stichprobe: Parameter so verschieben, dass der Kurvenpunkt dem Stichpunkt am nächsten ist
    ts = ts.map((t, k) => {
      if (k === 0 || k === ts.length - 1) return t;
      const d = sub(bez(p0, c1, c2, p3, t), pts[k]!), q1 = bez1(p0, c1, c2, p3, t), q2 = bez2(p0, c1, c2, p3, t);
      const den = dot(q1, q1) + dot(d, q2);
      const nt = Math.abs(den) > 1e-12 ? t - dot(d, q1) / den : t;
      return Math.min(1, Math.max(0, nt));
    });
    best = solve() ?? best;
  }
  let [a1, a2] = best ?? [seg / 3, seg / 3];
  // nicht über die Hülle hinaus: größten gemeinsamen Faktor k ∈ [0, 1] suchen, bei dem die Kurve innen bleibt
  const hull = convexHull(hullPts);
  if (hull.length >= 3) {
    const xs = hull.map((p) => p.x), ys = hull.map((p) => p.y);
    const tol = Math.max(1e-3, 1e-4 * Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)));
    const over = (k: number) => {
      const c1 = add(p0, mul(t1, a1 * k)), c2 = add(p3, mul(t2, a2 * k));
      let m = 0;
      for (let i = 1; i < 64; i++) m = Math.max(m, hullOvershoot(hull, bez(p0, c1, c2, p3, i / 64)));
      return m;
    };
    if (over(1) > tol) {
      let lo = 0, hi = 1;
      for (let i = 0; i < 30; i++) { const mid = (lo + hi) / 2; if (over(mid) > tol) hi = mid; else lo = mid; }
      a1 *= lo; a2 *= lo;
    }
  }
  return [add(p0, mul(t1, a1)), add(p3, mul(t2, a2))];
}

/** Ist das ganze Stück gerade (keine Griffe an beteiligten Segmenten und alle Punkte auf der Sehne)? */
function straight(pts: Vec2[]): boolean {
  const a = pts[0]!, b = pts[pts.length - 1]!, d = unit(sub(b, a)), l = len(sub(b, a));
  return pts.every((p) => { const q = sub(p, a); const along = dot(q, d); return Math.abs(q.x * d.y - q.y * d.x) < 1e-6 && along >= -1e-6 && along <= l + 1e-6; });
}

/**
 * Punkte löschen und heilen (Figma „Delete and heal“): die Nachbarn bleiben verbunden, die neue Kurve folgt dem
 * bisherigen Verlauf so gut wie möglich. Ein Teilpfad mit weniger als zwei Punkten fällt weg.
 */
export function deleteAndHeal(v: VectorPath, refs: PointRef[]): VectorPath | undefined {
  const byS = new Map<number, Set<number>>();
  for (const r of refs) { if (!byS.has(r.sub)) byS.set(r.sub, new Set()); byS.get(r.sub)!.add(r.i); }
  const out: VectorPath[] = [];
  subpathsOf(v).forEach((s, k) => {
    const del = byS.get(k);
    if (!del?.size) { out.push(s); return; }
    const healed = healSub(s, del);
    if (healed) out.push(healed);
  });
  return out.length ? joinSubpaths(out) : undefined;
}

function healSub(s: VectorPath, del: Set<number>): VectorPath | undefined {
  const n = s.anchors.length;
  const keep = s.anchors.map((_, i) => i).filter((i) => !del.has(i));
  if (keep.length < 2) return undefined;
  const anchors = s.anchors.map((a) => ({ ...a }));
  const result: VectorAnchor[] = [];
  const runs: { from: number; to: number; steps: number }[] = [];
  keep.forEach((from, idx) => {
    const last = idx === keep.length - 1;
    if (last && !s.closed) return;
    const to = last ? keep[0]! : keep[idx + 1]!;
    const steps = last ? n - from + to : to - from;
    if (steps > 1) runs.push({ from, to, steps });
  });
  for (const run of runs) {
    const pts = sampleRun(s, run.from, run.steps);
    const a = anchors[run.from]!, b = anchors[run.to]!;
    if (straight(pts)) { delete a.out; delete b.in; continue; }
    const first = s.anchors[(run.from + 1) % n]!, lastDel = s.anchors[(run.to - 1 + n) % n]!;
    const t1 = unit(sub(a.out ?? first.in ?? first, a));
    const t2 = unit(sub(b.in ?? lastDel.out ?? lastDel, b));
    // Hülle des alten Verlaufs: Anker und Griffe der beteiligten Segmente
    const ctrl: Vec2[] = [];
    for (let k = 0; k <= run.steps; k++) {
      const q = s.anchors[(run.from + k) % n]!;
      ctrl.push(q);
      if (k > 0 && q.in) ctrl.push(q.in);
      if (k < run.steps && q.out) ctrl.push(q.out);
    }
    const [c1, c2] = fitCubic(pts, len(t1) ? t1 : unit(sub(pts[1]!, a)), len(t2) ? t2 : unit(sub(pts[pts.length - 2]!, b)), ctrl);
    a.out = rp(c1); b.in = rp(c2);
  }
  for (const i of keep) result.push(anchors[i]!);
  // offener Pfad: Griffe an den neuen Enden ohne Gegenüber entfernen
  if (!s.closed) {
    if (keep[0]! > 0) delete result[0]!.in;
    if (keep[keep.length - 1]! < n - 1) delete result[result.length - 1]!.out;
  }
  return { anchors: result, closed: s.closed && result.length > 2 };
}

// ---------- Vereinfachen ----------

/** Größte Abweichung zwischen zwei Teilpfaden (abgetastet, in Knoteneinheiten) */
export function pathDeviation(a: VectorPath, b: VectorPath, per = 12): number {
  const samples = (s: VectorPath) => { const segs = s.closed ? s.anchors.length : s.anchors.length - 1; const out: Vec2[] = []; for (let i = 0; i < segs; i++) for (let m = 0; m < per; m++) out.push(pointOnSegment(s, i, m / per)); out.push(s.closed ? s.anchors[0]! : s.anchors[s.anchors.length - 1]!); return out; };
  const sa = samples(a), sb = samples(b);
  // Abstand eines Punkts zum abgetasteten Linienzug des anderen Pfads
  const segDist = (p: Vec2, q: Vec2, r: Vec2) => { const d = sub(r, q), l2 = dot(d, d); const t = l2 > 1e-12 ? Math.max(0, Math.min(1, dot(sub(p, q), d) / l2)) : 0; return len(sub(p, add(q, mul(d, t)))); };
  const near = (p: Vec2, list: Vec2[]) => { let m = Infinity; for (let k = 0; k + 1 < list.length; k++) m = Math.min(m, segDist(p, list[k]!, list[k + 1]!)); return list.length === 1 ? len(sub(p, list[0]!)) : m; };
  return Math.max(...sa.map((p) => near(p, sb)), ...sb.map((p) => near(p, sa)));
}

/**
 * Pfad vereinfachen (Figma „Simplify vertices“): Punkte entfernen, solange der Verlauf um höchstens `tol`
 * abweicht. Ecken mit kleinem Winkel bleiben dadurch meist erhalten.
 */
export function simplifyVector(v: VectorPath, tol = 0.5): VectorPath {
  const out = subpathsOf(v).map((s) => {
    let cur = s;
    // Abweichung nur dort prüfen, wo sich etwas ändert: die zwei Segmente um den Punkt gegen das neue Segment
    for (let pass = 0, changed = true; changed && pass < 8; pass++) {
      changed = false;
      for (let i = cur.closed ? 0 : 1; i < cur.anchors.length - (cur.closed ? 0 : 1) && cur.anchors.length > (cur.closed ? 3 : 2);) {
        const n = cur.anchors.length;
        const next = healSub(cur, new Set([i]));
        if (!next) { i++; continue; }
        const pi = (i - 1 + n) % n, ni = (i + 1) % n;
        const before: VectorPath = { anchors: [cur.anchors[pi]!, cur.anchors[i]!, cur.anchors[ni]!], closed: false };
        const m = next.anchors.length, pj = (i - 1 + m) % m, nj = i % m;
        const after: VectorPath = { anchors: [next.anchors[pj]!, next.anchors[nj]!], closed: false };
        if (pathDeviation(before, after) <= tol) { cur = next; changed = true; } else i++;
      }
    }
    return cur;
  });
  return joinSubpaths(out);
}

// ---------- Versatz ----------

function signedArea(s: VectorPath): number {
  let a = 0;
  const n = s.anchors.length;
  for (let i = 0; i < n; i++) { const p = s.anchors[i]!, q = s.anchors[(i + 1) % n]!; a += p.x * q.y - q.x * p.y; }
  return a / 2;
}

/**
 * Pfad versetzen (Figma „Offset path“): jeder Punkt wandert um `d` entlang der Winkelhalbierenden seiner
 * Nachbarsegmente (Gehrung, auf das Vierfache begrenzt), positiv = nach außen bei geschlossenen Pfaden. Griffe
 * wachsen im Verhältnis der neuen zur alten Segmentlänge mit – Kreise bleiben so Kreise.
 */
export function offsetVector(v: VectorPath, d: number): VectorPath {
  return joinSubpaths(subpathsOf(v).map((s) => offsetSub(s, d)));
}

function offsetSub(s: VectorPath, d: number): VectorPath {
  const n = s.anchors.length;
  if (n < 2 || !d) return s;
  const sign = s.closed && signedArea(s) < 0 ? -1 : 1;
  const normal = (t: Vec2): Vec2 => { const u = unit(t); return { x: u.y * sign, y: -u.x * sign }; };
  const at = (i: number) => s.anchors[((i % n) + n) % n]!;
  const moved = s.anchors.map((a, i) => {
    const hasPrev = s.closed || i > 0, hasNext = s.closed || i < n - 1;
    const tin = hasPrev ? sub(a, a.in ?? at(i - 1).out ?? at(i - 1)) : undefined;
    const tout = hasNext ? sub(a.out ?? at(i + 1).in ?? at(i + 1), a) : undefined;
    const nin = tin && len(tin) > 1e-9 ? normal(tin) : undefined, nout = tout && len(tout) > 1e-9 ? normal(tout) : undefined;
    const n1 = nin ?? nout, n2 = nout ?? nin;
    if (!n1 || !n2) return { x: a.x, y: a.y };
    const m = unit(add(n1, n2));
    const c = dot(m, n1);
    const k = len(m) < 1e-9 ? d : d / Math.max(c, 0.25);
    return add(a, mul(len(m) < 1e-9 ? n1 : m, k));
  });
  const segLen = (list: Vec2[], i: number) => len(sub(list[(i + 1) % n]!, list[i]!));
  const anchors: VectorAnchor[] = s.anchors.map((a, i) => {
    const p = moved[i]!;
    const out: VectorAnchor = { x: p.x, y: p.y };
    if (a.out) { const f = segLen(s.anchors, i) > 1e-9 ? segLen(moved, i) / segLen(s.anchors, i) : 1; out.out = add(p, mul(sub(a.out, a), f)); }
    if (a.in) { const j = (i - 1 + n) % n; const f = segLen(s.anchors, j) > 1e-9 ? segLen(moved, j) / segLen(s.anchors, j) : 1; out.in = add(p, mul(sub(a.in, a), f)); }
    return clean(out);
  });
  return { anchors, closed: s.closed };
}

// ---------- Auswahl ----------

/** Gewählte Punkte entfernen; die Nachbarn bleiben gerade verbunden. Zu kurze Teilpfade fallen weg. */
export function deletePoints(v: VectorPath, refs: PointRef[]): VectorPath | undefined {
  const sel = new Set(refs.map(keyOf));
  const out: VectorPath[] = [];
  subpathsOf(v).forEach((s, k) => {
    const anchors = s.anchors.filter((_, i) => !sel.has(`${k}:${i}`));
    if (anchors.length === s.anchors.length) { out.push(s); return; }
    if (anchors.length >= 2) out.push({ anchors, closed: s.closed && anchors.length > 2 });
  });
  return out.length ? joinSubpaths(out) : undefined;
}

/** Punkte, deren Lage (über `toPage` in Seitenkoordinaten) im Rechteck liegt */
export function pointsInRect(v: VectorPath, toPage: (p: Vec2) => Vec2, rect: { x: number; y: number; w: number; h: number }): PointRef[] {
  const out: PointRef[] = [];
  subpathsOf(v).forEach((s, sub) => s.anchors.forEach((a, i) => {
    const p = toPage(a);
    if (p.x >= rect.x && p.y >= rect.y && p.x <= rect.x + rect.w && p.y <= rect.y + rect.h) out.push({ sub, i });
  }));
  return out;
}

/** ⇧-Klick: Punkt zur Auswahl nehmen bzw. wieder herausnehmen */
export function togglePoint(list: PointRef[], p: PointRef): PointRef[] {
  return list.some((q) => q.sub === p.sub && q.i === p.i) ? list.filter((q) => q.sub !== p.sub || q.i !== p.i) : [...list, p];
}
