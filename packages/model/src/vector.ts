/**
 * Bearbeitbare Pfade (Stift-Werkzeug): Ankerpunkte mit Bézier-Griffen → SVG-Pfad, genaue Begrenzung,
 * Skalieren. Die Darstellung nutzt den erzeugten Pfad wie importierte Geometrie.
 */
import type { Vec2, VectorAnchor, VectorPath } from "./index.ts";

const r = (v: number) => Math.round(v * 1000) / 1000;

/** Segment von a nach b: Gerade, wenn beide Griffe fehlen, sonst kubische Kurve */
function segment(a: VectorAnchor, b: VectorAnchor): string {
  if (!a.out && !b.in) return `L${r(b.x)} ${r(b.y)}`;
  const c1 = a.out ?? a, c2 = b.in ?? b;
  return `C${r(c1.x)} ${r(c1.y)} ${r(c2.x)} ${r(c2.y)} ${r(b.x)} ${r(b.y)}`;
}

/** Alle Teilpfade einzeln (jeder ohne weitere Teilpfade) */
export function subpathsOf(v: VectorPath): VectorPath[] {
  return [{ anchors: v.anchors, closed: v.closed }, ...(v.subpaths ?? []).map((s) => ({ anchors: s.anchors, closed: s.closed }))];
}

/** Teilpfade wieder zu einem Pfad zusammensetzen (leere fallen weg) */
export function joinSubpaths(list: VectorPath[]): VectorPath {
  const [first, ...rest] = list.filter((s) => s.anchors.length);
  if (!first) return { anchors: [], closed: false };
  return { anchors: first.anchors, closed: first.closed, ...(rest.length ? { subpaths: rest.map((s) => ({ anchors: s.anchors, closed: s.closed })) } : {}) };
}

/** Teilpfad k ersetzen (undefined entfernt ihn) */
export function withSubpath(v: VectorPath, k: number, sub: VectorPath | undefined): VectorPath {
  const list = subpathsOf(v);
  if (sub) list[k] = { anchors: sub.anchors, closed: sub.closed }; else list.splice(k, 1);
  return joinSubpaths(list);
}

/** Offen, sobald ein Teilpfad offen ist (Kontur dann immer mittig) */
export function vectorOpen(v: VectorPath): boolean {
  return subpathsOf(v).some((s) => !s.closed);
}

function subToSvg(v: VectorPath): string {
  const [first, ...rest] = v.anchors;
  if (!first) return "";
  let d = `M${r(first.x)} ${r(first.y)}`;
  let prev = first;
  for (const a of rest) { d += segment(prev, a); prev = a; }
  if (v.closed && v.anchors.length > 1) d += segment(prev, first) + "Z";
  return d;
}

export function vectorToSvg(v: VectorPath): string {
  return subpathsOf(v).map(subToSvg).join("");
}

/** Genaue Begrenzung (Kurven über ihre Extrempunkte), über alle Teilpfade */
export function vectorBounds(v: VectorPath): { x: number; y: number; w: number; h: number } {
  const pts: Vec2[] = [];
  for (const s of subpathsOf(v)) {
    const n = s.anchors.length;
    const segs = s.closed ? n : n - 1;
    for (const a of s.anchors) pts.push(a);
    for (let i = 0; i < segs; i++) {
      const a = s.anchors[i]!, b = s.anchors[(i + 1) % n]!;
      if (!a.out && !b.in) continue;
      const p0 = a, p1 = a.out ?? a, p2 = b.in ?? b, p3 = b;
      for (const t of [...extrema(p0.x, p1.x, p2.x, p3.x), ...extrema(p0.y, p1.y, p2.y, p3.y)]) pts.push(cubic(p0, p1, p2, p3, t));
    }
  }
  if (!pts.length) return { x: 0, y: 0, w: 0, h: 0 };
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

function cubic(p0: Vec2, p1: Vec2, p2: Vec2, p3: Vec2, t: number): Vec2 {
  const u = 1 - t;
  const f = (a: number, b: number, c: number, d: number) => u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d;
  return { x: f(p0.x, p1.x, p2.x, p3.x), y: f(p0.y, p1.y, p2.y, p3.y) };
}

/** Parameter t in (0, 1), an denen die Ableitung einer kubischen Kurve null wird */
function extrema(a: number, b: number, c: number, d: number): number[] {
  // B'(t)/3 = (b−a)(1−t)² + 2(c−b)(1−t)t + (d−c)t²  →  A t² + B t + C
  const A = -a + 3 * b - 3 * c + d, B = 2 * (a - 2 * b + c), C = b - a;
  const out: number[] = [];
  if (Math.abs(A) < 1e-12) { if (Math.abs(B) > 1e-12) out.push(-C / B); }
  else {
    const disc = B * B - 4 * A * C;
    if (disc >= 0) { const s = Math.sqrt(disc); out.push((-B + s) / (2 * A), (-B - s) / (2 * A)); }
  }
  return out.filter((t) => t > 0 && t < 1);
}

/** Alle Punkte (samt Griffen) abbilden */
export function mapVector(v: VectorPath, f: (p: Vec2) => Vec2): VectorPath {
  const map = (list: VectorAnchor[]) => list.map((a) => {
    const p = f(a);
    return { x: p.x, y: p.y, ...(a.in ? { in: f(a.in) } : {}), ...(a.out ? { out: f(a.out) } : {}) };
  });
  return { closed: v.closed, anchors: map(v.anchors), ...(v.subpaths?.length ? { subpaths: v.subpaths.map((s) => ({ closed: s.closed, anchors: map(s.anchors) })) } : {}) };
}

/** Kurzer, stabiler Schlüssel für einen Pfad (FNV-1a), damit geänderte Pfade neue IDs bekommen */
export function pathHash(d: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < d.length; i++) { h ^= d.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36);
}

/**
 * SVG-Pfad (Attribut `d`) skalieren: absolute und relative Befehle M L H V C S Q T A Z.
 * Bögen: Radien und Endpunkt werden skaliert, Drehung und Flags bleiben (bei ungleichen Faktoren eine Näherung).
 */
export function scaleSvgPath(d: string, sx: number, sy: number): string {
  const tokens = d.match(/[a-zA-Z]|-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?/g) ?? [];
  const arity: Record<string, number> = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7, z: 0 };
  let out = "", cmd = "";
  for (let i = 0; i < tokens.length;) {
    const t = tokens[i]!;
    if (/[a-zA-Z]/.test(t)) { cmd = t; out += t; i++; if (cmd.toLowerCase() === "z") continue; }
    const k = cmd.toLowerCase(), n = arity[k];
    if (n === undefined || n === 0) { i++; continue; }
    const nums = tokens.slice(i, i + n).map(Number);
    i += n;
    const sc = nums.map((v, j) => {
      if (k === "h") return v * sx;
      if (k === "v") return v * sy;
      if (k === "a") return j === 0 ? v * sx : j === 1 ? v * sy : j === 5 ? v * sx : j === 6 ? v * sy : v;
      return j % 2 === 0 ? v * sx : v * sy;
    });
    out += sc.map((v) => r(v)).join(" ") + " ";
  }
  return out.trim();
}

// ---------- Punktbearbeitung ----------

/**
 * SVG-Pfad in Ankerpunkte übersetzen (M L H V C S Q T Z, absolut und relativ), z. B. um importierte Vektoren
 * bearbeitbar zu machen. Mehrere Teilpfade landen in `subpaths`. Bögen (A): undefined.
 */
export function svgToVector(d: string): VectorPath | undefined {
  const tokens = d.match(/[a-zA-Z]|-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?/g) ?? [];
  const arity: Record<string, number> = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, z: 0 };
  const subs: VectorPath[] = [];
  let anchors: VectorAnchor[] = [];
  let closed = false, cmd = "", cx = 0, cy = 0, sx = 0, sy = 0;
  let lastCtrl: Vec2 | undefined, lastQ: Vec2 | undefined;
  const last = () => anchors[anchors.length - 1]!;
  // Teilpfad abschließen: geschlossen → doppelten Endpunkt mit dem Anfang zusammenlegen
  const flush = () => {
    if (!anchors.length) return;
    if (closed && anchors.length > 1) {
      const a = anchors[0]!, b = last();
      if (Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6) { if (b.in) a.in = b.in; anchors.pop(); }
    }
    subs.push({ anchors, closed });
    anchors = []; closed = false;
  };
  for (let i = 0; i < tokens.length;) {
    const t = tokens[i]!;
    if (/[a-zA-Z]/.test(t)) {
      cmd = t; i++;
      if (cmd.toLowerCase() === "z") { closed = true; cx = sx; cy = sy; continue; }
      if (!(cmd.toLowerCase() in arity)) return undefined;
    }
    const k = cmd.toLowerCase(), rel = cmd !== k.toUpperCase(), n = arity[k]!;
    // nach Z ohne neues M beginnt der nächste Teilpfad am Startpunkt
    if (closed && k !== "m") { flush(); anchors.push({ x: cx, y: cy }); }
    const nums = tokens.slice(i, i + n).map(Number);
    if (nums.length < n || nums.some((x) => Number.isNaN(x))) return undefined;
    i += n;
    const P = (x: number, y: number): Vec2 => (rel ? { x: cx + x, y: cy + y } : { x, y });
    let ctrl: Vec2 | undefined, q: Vec2 | undefined;
    if (k === "m") {
      flush();
      const p = P(nums[0]!, nums[1]!); anchors.push({ ...p }); cx = sx = p.x; cy = sy = p.y; cmd = rel ? "l" : "L";
    } else if (k === "l" || k === "h" || k === "v") {
      const p = k === "l" ? P(nums[0]!, nums[1]!) : k === "h" ? { x: rel ? cx + nums[0]! : nums[0]!, y: cy } : { x: cx, y: rel ? cy + nums[0]! : nums[0]! };
      anchors.push({ ...p }); cx = p.x; cy = p.y;
    } else if (k === "c" || k === "s") {
      const c1 = k === "c" ? P(nums[0]!, nums[1]!) : lastCtrl ? { x: 2 * cx - lastCtrl.x, y: 2 * cy - lastCtrl.y } : { x: cx, y: cy };
      const c2 = k === "c" ? P(nums[2]!, nums[3]!) : P(nums[0]!, nums[1]!);
      const p = k === "c" ? P(nums[4]!, nums[5]!) : P(nums[2]!, nums[3]!);
      last().out = c1; anchors.push({ x: p.x, y: p.y, in: c2 }); cx = p.x; cy = p.y; ctrl = c2;
    } else if (k === "q" || k === "t") {
      const c = k === "q" ? P(nums[0]!, nums[1]!) : lastQ ? { x: 2 * cx - lastQ.x, y: 2 * cy - lastQ.y } : { x: cx, y: cy };
      const p = k === "q" ? P(nums[2]!, nums[3]!) : P(nums[0]!, nums[1]!);
      // quadratisch → kubisch
      last().out = { x: cx + (2 / 3) * (c.x - cx), y: cy + (2 / 3) * (c.y - cy) };
      anchors.push({ x: p.x, y: p.y, in: { x: p.x + (2 / 3) * (c.x - p.x), y: p.y + (2 / 3) * (c.y - p.y) } }); cx = p.x; cy = p.y; q = c;
    }
    lastCtrl = ctrl; lastQ = q;
  }
  flush();
  const used = subs.filter((s) => s.anchors.length > 1 || subs.length === 1);
  return used.length ? joinSubpaths(used) : undefined;
}

/** Punkt auf Segment i (von Anker i zum nächsten) bei t */
export function pointOnSegment(v: VectorPath, i: number, t: number): Vec2 {
  const a = v.anchors[i]!, b = v.anchors[(i + 1) % v.anchors.length]!;
  return cubic(a, a.out ?? a, b.in ?? b, b, t);
}

/** Nächstliegende Stelle des Pfads zu p (abgetastet, dann verfeinert) */
export function nearestOnPath(v: VectorPath, p: Vec2): { segment: number; t: number; point: Vec2; dist: number } | undefined {
  const n = v.anchors.length, segs = v.closed ? n : n - 1;
  let best: { segment: number; t: number; point: Vec2; dist: number } | undefined;
  for (let i = 0; i < segs; i++) {
    for (let k = 0; k <= 40; k++) {
      const t = k / 40, q = pointOnSegment(v, i, t), d = Math.hypot(q.x - p.x, q.y - p.y);
      if (!best || d < best.dist) best = { segment: i, t, point: q, dist: d };
    }
  }
  if (!best) return undefined;
  // Feinsuche um das beste t
  let lo = Math.max(0, best.t - 1 / 40), hi = Math.min(1, best.t + 1 / 40);
  for (let k = 0; k < 20; k++) {
    const m1 = lo + (hi - lo) / 3, m2 = hi - (hi - lo) / 3;
    const d1 = Math.hypot(pointOnSegment(v, best.segment, m1).x - p.x, pointOnSegment(v, best.segment, m1).y - p.y);
    const d2 = Math.hypot(pointOnSegment(v, best.segment, m2).x - p.x, pointOnSegment(v, best.segment, m2).y - p.y);
    if (d1 < d2) hi = m2; else lo = m1;
  }
  const t = (lo + hi) / 2, q = pointOnSegment(v, best.segment, t);
  return { segment: best.segment, t, point: q, dist: Math.hypot(q.x - p.x, q.y - p.y) };
}

/** Nächster Punkt über alle Teilpfade, mit Index des Teilpfads */
export function nearestOnVector(v: VectorPath, p: Vec2): { sub: number; segment: number; t: number; point: Vec2; dist: number } | undefined {
  let best: { sub: number; segment: number; t: number; point: Vec2; dist: number } | undefined;
  subpathsOf(v).forEach((s, sub) => {
    const n = nearestOnPath(s, p);
    if (n && (!best || n.dist < best.dist)) best = { sub, ...n };
  });
  return best;
}

/** Segment i bei t teilen (de Casteljau); der neue Anker hat Index i + 1 */
export function splitSegment(v: VectorPath, i: number, t: number): VectorPath {
  const n = v.anchors.length, j = (i + 1) % n;
  const a = v.anchors[i]!, b = v.anchors[j]!;
  const anchors = v.anchors.map((x) => ({ ...x }));
  const L = (p: Vec2, q: Vec2): Vec2 => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
  if (!a.out && !b.in) {
    anchors.splice(i + 1, 0, L(a, b));
    return { anchors, closed: v.closed };
  }
  const p0 = a, p1 = a.out ?? a, p2 = b.in ?? b, p3 = b;
  const q0 = L(p0, p1), q1 = L(p1, p2), q2 = L(p2, p3), r0 = L(q0, q1), r1 = L(q1, q2), s = L(r0, r1);
  anchors[i] = { ...anchors[i]!, out: q0 };
  anchors[j] = { ...anchors[j]!, in: q2 };
  anchors.splice(i + 1, 0, { x: s.x, y: s.y, in: r0, out: r1 });
  return { anchors, closed: v.closed };
}

/** Anker entfernen (bei zwei Ankern bleibt der Pfad offen) */
export function deleteAnchor(v: VectorPath, i: number): VectorPath | undefined {
  if (v.anchors.length <= 2) return undefined;
  const anchors = v.anchors.filter((_, k) => k !== i);
  return { anchors, closed: v.closed && anchors.length > 2 };
}

/** Eckpunkt ↔ glatter Punkt: Griffe entfernen bzw. aus den Nachbarn ableiten */
export function toggleSmooth(v: VectorPath, i: number): VectorPath {
  const anchors = v.anchors.map((x) => ({ ...x }));
  const a = anchors[i]!;
  if (a.in || a.out) { delete a.in; delete a.out; return { anchors, closed: v.closed }; }
  const n = anchors.length;
  const prev = anchors[(i - 1 + n) % n], next = anchors[(i + 1) % n];
  if (!prev || !next || (!v.closed && (i === 0 || i === n - 1))) {
    const o = prev && i > 0 ? prev : next!;
    const dx = (a.x - o.x) / 3, dy = (a.y - o.y) / 3;
    a.out = { x: a.x + dx, y: a.y + dy }; a.in = { x: a.x - dx, y: a.y - dy };
  } else {
    const dx = (next.x - prev.x) / 6, dy = (next.y - prev.y) / 6;
    a.in = { x: a.x - dx, y: a.y - dy }; a.out = { x: a.x + dx, y: a.y + dy };
  }
  return { anchors, closed: v.closed };
}

/**
 * Freihandlinie (Bleistift) → glatter Pfad: Punkte mit Ramer-Douglas-Peucker ausdünnen (Toleranz `tol`), dann als
 * Catmull-Rom-Spline in kubische Bézier-Griffe übersetzen.
 */
export function smoothStroke(points: Vec2[], tol: number, closed = false): VectorPath {
  const pts = rdp(points, tol);
  const n = pts.length;
  if (n < 3) return { anchors: pts.map((p) => ({ x: p.x, y: p.y })), closed: false };
  const at = (i: number) => (closed ? pts[(i + n) % n]! : pts[Math.max(0, Math.min(n - 1, i))]!);
  const anchors: VectorAnchor[] = pts.map((p, i) => {
    const a = at(i - 1), b = at(i + 1);
    const tx = (b.x - a.x) / 6, ty = (b.y - a.y) / 6;
    const first = !closed && i === 0, last = !closed && i === n - 1;
    return { x: r(p.x), y: r(p.y), ...(first ? {} : { in: { x: r(p.x - tx), y: r(p.y - ty) } }), ...(last ? {} : { out: { x: r(p.x + tx), y: r(p.y + ty) } }) };
  });
  return { anchors, closed };
}

function rdp(pts: Vec2[], tol: number): Vec2[] {
  if (pts.length < 3) return pts;
  const a = pts[0]!, b = pts[pts.length - 1]!;
  let idx = -1, max = 0;
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i]!;
    const d = len < 1e-9 ? Math.hypot(p.x - a.x, p.y - a.y) : Math.abs((b.x - a.x) * (a.y - p.y) - (a.x - p.x) * (b.y - a.y)) / len;
    if (d > max) { max = d; idx = i; }
  }
  if (max <= tol || idx < 0) return [a, b];
  return [...rdp(pts.slice(0, idx + 1), tol).slice(0, -1), ...rdp(pts.slice(idx), tol)];
}
