/**
 * Motion (Welle 16): Animationen mit Keyframes je Ebene. Grundlage für Zeitleiste, Player und den späteren Export
 * (Video, Lottie, CSS/React) – das Datenformat und `sampleAnimation` sind die verbindliche Beschreibung.
 *
 * Datenformat (am Knoten, Feld `motion`, im Yjs-Dokument wie jedes Knotenfeld als JSON – letzter Schreiber gewinnt):
 *
 *   motion: {
 *     tracks: { opacity: [{ t: 0, value: 0, easing: { curve: [0, 0, 0.58, 1] } }, { t: 300, value: 1 }], … },
 *     delay?: 200,             // ms bis zum ersten Keyframe nach dem Auslösen
 *     duration?: 1200,         // Länge eines Durchlaufs in ms (fehlt = Zeit des letzten Keyframes)
 *     repeat?: "once" | "loop" | "alternate",   // fehlt = einmal
 *     trigger?: "appear" | "action",            // fehlt = beim Erscheinen des Bildschirms
 *   }
 *
 * - Eine **Spur** gehört zu einer Eigenschaft (`MotionProp`) und hält Keyframes nach Zeit sortiert (ms ab Beginn des
 *   Durchlaufs, ohne Verzögerung). Vor dem ersten Keyframe gilt dessen Wert, nach dem letzten der letzte.
 * - Das **Easing** eines Keyframes gilt für das Segment *ab* diesem Keyframe bis zum nächsten: eine Kurve
 *   (cubic-bezier), eine Feder (über die Segmentdauer gestreckt) oder der Verweis auf eine Easing-Variable (Welle 9.7,
 *   aufgelöst im Standard-Mode bzw. den übergebenen Modes). Ohne Angabe: `DEFAULT_MOTION_EASING` (ease-in-out).
 * - `timing` an einem Keyframe bindet die **Dauer des Segments** an eine Timing-Variable: der nächste Keyframe liegt
 *   dann bei `t + Wert der Variable`; folgende Keyframes verschieben sich mit (ihr Abstand bleibt). Das gespeicherte
 *   `t` bleibt als Rückfall, wenn die Variable fehlt.
 * - **Eigenschaften** (Werte in „Motion-Koordinaten“, unabhängig von der Matrix): `x`/`y` linke obere Ecke des
 *   ungedrehten Rahmens im Elternknoten (Mitte − halbe Größe), `width`/`height`, `rotation` in Grad (im Uhrzeigersinn,
 *   um die Mitte), `scale` (Faktor um die Mitte, ändert die Größe nicht – wie CSS `scale`), `opacity` 0…1, `fill`
 *   (Farbe der ersten deckenden Füllung), `cornerRadius` (alle Ecken). `motionBase` liefert die Werte des Knotens.
 * - Auslöser `appear`: startet, wenn der Bildschirm (oberster Frame bzw. Overlay) mit der Ebene erscheint;
 *   `action`: nur über die Prototyp-Aktion „Animation abspielen“ (`type: "play-animation"`, `target` = Ebene; spielt
 *   die Animationen der Ebene und aller Ebenen darin).
 */
import type { Color, Matrix, MoqliDocument, Node, NodeId } from "./index.ts";
import { springEasing, type Spring } from "./protovars.ts";
import { resolveVariableEasing, resolveVariableTiming, type Bezier } from "./motionvars.ts";
import type { ModeSelection } from "./modes.ts";

/** Animierbare Eigenschaften */
export type MotionProp = "x" | "y" | "width" | "height" | "rotation" | "scale" | "opacity" | "fill" | "cornerRadius";
export const MOTION_PROPS: { key: MotionProp; label: string }[] = [
  { key: "x", label: "Position X" }, { key: "y", label: "Position Y" }, { key: "width", label: "Breite" }, { key: "height", label: "Höhe" },
  { key: "rotation", label: "Drehung" }, { key: "scale", label: "Skalierung" }, { key: "opacity", label: "Deckkraft" },
  { key: "fill", label: "Füllfarbe" }, { key: "cornerRadius", label: "Eckenradius" },
];
export const motionPropLabel = (p: MotionProp) => MOTION_PROPS.find((x) => x.key === p)?.label ?? p;

export type MotionValue = number | Color;
export type MotionValues = Partial<Record<MotionProp, MotionValue>>;

/** Verlauf eines Segments: Kurve, Feder oder Easing-Variable */
export type MotionEasing = { curve: Bezier } | { spring: Spring } | { variable: string };

export interface MotionKeyframe {
  /** Zeit in ms ab Beginn des Durchlaufs */
  t: number;
  value: MotionValue;
  /** Verlauf zum nächsten Keyframe (fehlt = ease-in-out) */
  easing?: MotionEasing;
  /** Dauer bis zum nächsten Keyframe aus einer Timing-Variable (ID) */
  timing?: string;
}

export type MotionRepeat = "once" | "loop" | "alternate";
export type MotionTrigger = "appear" | "action";

export interface NodeMotion {
  tracks: Partial<Record<MotionProp, MotionKeyframe[]>>;
  delay?: number;
  duration?: number;
  repeat?: MotionRepeat;
  trigger?: MotionTrigger;
}

export const DEFAULT_MOTION_EASING: Bezier = [0.42, 0, 0.58, 1];

// ---------- Verläufe ----------

/** cubic-bezier(x1, y1, x2, y2) als Funktion von 0…1 (Newton, dann Bisektion) */
export function cubicBezier([x1, y1, x2, y2]: Bezier): (t: number) => number {
  const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
  const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
  const sx = (t: number) => ((ax * t + bx) * t + cx) * t;
  const sy = (t: number) => ((ay * t + by) * t + cy) * t;
  const dx = (t: number) => (3 * ax * t + 2 * bx) * t + cx;
  return (x: number) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let t = x;
    for (let i = 0; i < 8; i++) {
      const e = sx(t) - x, d = dx(t);
      if (Math.abs(e) < 1e-6) return sy(t);
      if (Math.abs(d) < 1e-6) break;
      t -= e / d;
    }
    let lo = 0, hi = 1;
    t = x;
    for (let i = 0; i < 40; i++) { const v = sx(t); if (Math.abs(v - x) < 1e-6) break; if (v < x) lo = t; else hi = t; t = (lo + hi) / 2; }
    return sy(t);
  };
}

export interface MotionOptions {
  /** Modes für Variablen (fehlt = Standard-Mode je Collection, wie in Welle 9.7) */
  modes?: ModeSelection;
}

/** Verlauf eines Segments als Funktion 0…1 → Fortschritt (Federn dürfen überschwingen) */
export function motionEase(doc: MoqliDocument, e: MotionEasing | undefined, opts: MotionOptions = {}): (p: number) => number {
  if (!e) return cubicBezier(DEFAULT_MOTION_EASING);
  if ("curve" in e) return cubicBezier(e.curve);
  if ("spring" in e) return springEasing(e.spring).ease;
  const b = resolveVariableEasing(doc, e.variable, opts.modes);
  return cubicBezier(b ?? DEFAULT_MOTION_EASING);
}

// ---------- Werte ----------

const isColor = (v: MotionValue): v is Color => typeof v === "object" && v !== null;
const mix = (a: number, b: number, p: number) => a + (b - a) * p;

/** Zwischenwert zweier Werte (Farben je Kanal; Deckkraft bleibt in 0…1) */
export function interpolateValue(a: MotionValue, b: MotionValue, p: number): MotionValue {
  if (isColor(a) && isColor(b)) {
    const c = (x: number) => Math.max(0, Math.min(1, x));
    return { r: c(mix(a.r, b.r, p)), g: c(mix(a.g, b.g, p)), b: c(mix(a.b, b.b, p)), a: c(mix(a.a, b.a, p)) };
  }
  if (typeof a === "number" && typeof b === "number") return mix(a, b, p);
  return p < 0.5 ? a : b;
}

/** Keyframes mit wirksamen Zeiten (Timing-Variablen aufgelöst, sortiert) */
export function effectiveKeyframes(doc: MoqliDocument, kfs: MotionKeyframe[], opts: MotionOptions = {}): MotionKeyframe[] {
  const sorted = [...kfs].sort((a, b) => a.t - b.t);
  const out: MotionKeyframe[] = [];
  let shift = 0;
  for (let i = 0; i < sorted.length; i++) {
    const k = sorted[i]!;
    const t = k.t + shift;
    out.push(t === k.t ? k : { ...k, t });
    const next = sorted[i + 1];
    if (next && k.timing) {
      const ms = resolveVariableTiming(doc, k.timing, opts.modes);
      if (ms !== undefined) shift += t + ms - (next.t + shift);
    }
  }
  return out;
}

/** Wert einer Spur zur Zeit t (ms im Durchlauf) */
export function sampleTrack(doc: MoqliDocument, kfs: MotionKeyframe[], t: number, opts: MotionOptions = {}): MotionValue | undefined {
  const k = effectiveKeyframes(doc, kfs, opts);
  if (!k.length) return undefined;
  if (t <= k[0]!.t) return k[0]!.value;
  const last = k[k.length - 1]!;
  if (t >= last.t) return last.value;
  for (let i = 0; i < k.length - 1; i++) {
    const a = k[i]!, b = k[i + 1]!;
    if (t < a.t || t > b.t) continue;
    const span = b.t - a.t;
    if (span <= 0) return b.value;
    return interpolateValue(a.value, b.value, motionEase(doc, a.easing, opts)((t - a.t) / span));
  }
  return last.value;
}

/** Länge eines Durchlaufs in ms (ohne Verzögerung): `duration` oder letzter Keyframe */
export function motionCycle(doc: MoqliDocument, m: NodeMotion, opts: MotionOptions = {}): number {
  let end = 0;
  for (const kfs of Object.values(m.tracks)) {
    const k = kfs?.length ? effectiveKeyframes(doc, kfs, opts) : [];
    if (k.length) end = Math.max(end, k[k.length - 1]!.t);
  }
  return Math.max(end, m.duration ?? 0);
}

/** Gesamtdauer ab Auslösen (Verzögerung + Durchlauf); Schleifen: Infinity */
export function motionTotal(doc: MoqliDocument, m: NodeMotion, opts: MotionOptions = {}): number {
  if (m.repeat === "loop" || m.repeat === "alternate") return Infinity;
  return (m.delay ?? 0) + motionCycle(doc, m, opts);
}

/**
 * Zeit im Durchlauf aus der Zeit seit dem Auslösen: Verzögerung abziehen, dann einmal (anhalten am Ende), Schleife
 * (von vorn) bzw. hin und zurück (jeder zweite Durchlauf rückwärts).
 */
export function motionLocalTime(cycle: number, elapsed: number, m: Pick<NodeMotion, "delay" | "repeat">): number {
  const t = elapsed - (m.delay ?? 0);
  if (t <= 0 || cycle <= 0) return 0;
  if (!m.repeat || m.repeat === "once") return Math.min(t, cycle);
  const n = Math.floor(t / cycle), r = t - n * cycle;
  if (m.repeat === "loop") return r;
  return n % 2 === 0 ? r : cycle - r;
}

/**
 * Eigenschaftswerte einer Ebene zur Zeit `t` (ms seit dem Auslösen, Verzögerung und Wiederholen eingerechnet).
 * Enthält nur animierte Eigenschaften; ohne Animation ein leeres Objekt. `local: true` liest `t` als Zeit im Durchlauf
 * (Zeitleiste ohne Verzögerung und Wiederholen).
 */
export function sampleAnimation(doc: MoqliDocument, nodeId: NodeId, t: number, opts: MotionOptions & { local?: boolean } = {}): MotionValues {
  const m = doc.nodes[nodeId]?.motion;
  if (!m) return {};
  const lt = opts.local ? t : motionLocalTime(motionCycle(doc, m, opts), t, m);
  const out: MotionValues = {};
  for (const [p, kfs] of Object.entries(m.tracks) as [MotionProp, MotionKeyframe[] | undefined][]) {
    if (!kfs?.length) continue;
    const v = sampleTrack(doc, kfs, lt, opts);
    if (v !== undefined) out[p] = v;
  }
  return out;
}

// ---------- Werte am Knoten ----------

const DEG = 180 / Math.PI;

export type MotionBase = Record<Exclude<MotionProp, "fill">, number> & { fill?: Color };

/** Aktuelle Werte aller Eigenschaften eines Knotens (Ausgangswerte für neue Keyframes) */
export function motionBase(n: Node): MotionBase {
  const [a, b, c, d, e, f] = n.transform;
  const w = n.size.x, h = n.size.y;
  const cx = a * w / 2 + c * h / 2 + e, cy = b * w / 2 + d * h / 2 + f;
  const fill = n.fills.find((p) => p.type === "solid" && p.visible !== false);
  const r = n.cornerRadius;
  return {
    x: cx - w / 2, y: cy - h / 2, width: w, height: h,
    rotation: Math.round(Math.atan2(b, a) * DEG * 1000) / 1000, scale: 1, opacity: n.opacity,
    cornerRadius: typeof r === "number" ? r : r?.[0] ?? 0,
    ...(fill && fill.type === "solid" ? { fill: { ...fill.color } } : {}),
  };
}

/** Werte auf einen Knoten anwenden (neuer Knoten; unveränderte Felder bleiben geteilt) */
export function applyMotionValues(n: Node, v: MotionValues): Node {
  if (!Object.keys(v).length) return n;
  const base = motionBase(n);
  const num = (k: Exclude<MotionProp, "fill">) => (typeof v[k] === "number" ? (v[k] as number) : base[k]);
  const out: Node = { ...n };
  const geo = ["x", "y", "width", "height", "rotation", "scale"].some((k) => k in v);
  if (geo) {
    const w = Math.max(0, num("width")), h = Math.max(0, num("height"));
    const cx = num("x") + w / 2, cy = num("y") + h / 2;
    const rot = num("rotation") / DEG, s = num("scale");
    const [a, b, c, d] = n.transform;
    const flip = a * d - b * c < 0 ? -1 : 1;
    const cos = Math.cos(rot), sin = Math.sin(rot);
    // M = T(c) · R · S(s, s·flip) · T(−w/2, −h/2)
    const m: Matrix = [cos * s, sin * s, -sin * s * flip, cos * s * flip, 0, 0];
    m[4] = cx - (m[0] * w / 2 + m[2] * h / 2);
    m[5] = cy - (m[1] * w / 2 + m[3] * h / 2);
    out.transform = m;
    if (w !== n.size.x || h !== n.size.y) {
      out.size = { x: w, y: h };
      // Geometrie neu ableiten lassen (Rechteck, Ellipse …): abgeleitete Pfade passen nicht mehr
      if (n.derived?.fillGeometry || n.derived?.strokeGeometry) { const { fillGeometry: _f, strokeGeometry: _s, ...rest } = n.derived; out.derived = rest; }
    }
  }
  if (typeof v.opacity === "number") out.opacity = Math.max(0, Math.min(1, v.opacity));
  if (typeof v.cornerRadius === "number") out.cornerRadius = Math.max(0, v.cornerRadius);
  if (v.fill && typeof v.fill === "object") {
    const fill = v.fill;
    const i = n.fills.findIndex((p) => p.type === "solid" && p.visible !== false);
    out.fills = i < 0 ? [...n.fills, { type: "solid", color: fill, opacity: 1, visible: true, blendMode: "normal" }] : n.fills.map((p, k) => (k === i && p.type === "solid" ? { ...p, color: fill } : p));
  }
  return out;
}

// ---------- Dokument ----------

/** Ebenen mit Animation in einem Teilbaum (inklusive Wurzel), in Dokumentreihenfolge der Knotentabelle */
export function motionNodes(doc: MoqliDocument, rootId: NodeId, children?: Map<NodeId, Node[]>): Node[] {
  const out: Node[] = [];
  // ohne Kindindex einmal einen bauen (früher je Ebene alle Knoten der Datei gefiltert: quadratisch, bei großen
  // Bildschirmen in großen Dateien ≈ 100 ms je Änderung allein für die Zeitleiste)
  let index = children;
  const sorted = new Set<NodeId>();
  if (!index) {
    const own = new Map<NodeId, Node[]>();
    for (const n of Object.values(doc.nodes)) if (n.parentId) (own.get(n.parentId) ?? own.set(n.parentId, []).get(n.parentId)!).push(n);
    index = own;
  }
  const kids = (id: NodeId) => {
    const l = index.get(id) ?? [];
    if (!children && !sorted.has(id)) { sorted.add(id); l.sort((a, b) => (a.position < b.position ? -1 : a.position > b.position ? 1 : 0)); }
    return l;
  };
  const walk = (id: NodeId, depth: number) => {
    const n = doc.nodes[id];
    if (!n || depth > 64) return;
    if (n.motion && Object.values(n.motion.tracks).some((k) => k?.length)) out.push(n);
    for (const c of kids(id)) walk(c.id, depth + 1);
  };
  walk(rootId, 0);
  return out;
}

/** Laufende Animation: Ebene und Startzeitpunkt (ms, gleiche Uhr wie `now`) */
export interface MotionPlay { nodeId: NodeId; start: number }

/**
 * Dokument mit den animierten Werten zur Zeit `now` (nur betroffene Knoten kopiert). `plays` nennt je Ebene den
 * Start; `local` gibt stattdessen eine Zeit im Durchlauf für alle Ebenen vor (Zeitleiste, Abspielkopf).
 */
export function applyMotion(doc: MoqliDocument, plays: MotionPlay[], now: number, opts: MotionOptions & { local?: boolean } = {}): MoqliDocument {
  if (!plays.length) return doc;
  const nodes = { ...doc.nodes };
  let changed = false;
  for (const p of plays) {
    const n = doc.nodes[p.nodeId];
    if (!n?.motion) continue;
    const v = sampleAnimation(doc, p.nodeId, now - p.start, opts);
    if (!Object.keys(v).length) continue;
    nodes[n.id] = applyMotionValues(n, v);
    changed = true;
  }
  return changed ? { ...doc, nodes } : doc;
}

/** Alle Ebenen eines Teilbaums zur Zeit `t` im Durchlauf (für die Vorschau der Zeitleiste) */
export function motionPreviewDoc(doc: MoqliDocument, rootId: NodeId, t: number, opts: MotionOptions = {}): { doc: MoqliDocument; ids: NodeId[] } {
  const ids = motionNodes(doc, rootId).map((n) => n.id);
  return { doc: applyMotion(doc, ids.map((nodeId) => ({ nodeId, start: 0 })), t, { ...opts, local: true }), ids };
}

// ---------- Bearbeiten (rein, für Zeitleiste und Inspektor) ----------

const roundT = (t: number) => Math.max(0, Math.round(t));

/** Keyframe setzen (gleiche Zeit ± 1 ms wird ersetzt, Easing und Timing bleiben) */
export function setKeyframe(m: NodeMotion | undefined, prop: MotionProp, t: number, value: MotionValue): NodeMotion {
  const base: NodeMotion = m ?? { tracks: {} };
  const kfs = [...(base.tracks[prop] ?? [])];
  const tt = roundT(t);
  const i = kfs.findIndex((k) => Math.abs(k.t - tt) <= 1);
  if (i >= 0) kfs[i] = { ...kfs[i]!, value }; else kfs.push({ t: tt, value });
  kfs.sort((a, b) => a.t - b.t);
  return { ...base, tracks: { ...base.tracks, [prop]: kfs } };
}

/** Keyframe-Verweis: Eigenschaft und Index in der (sortierten) Spur */
export interface KeyframeRef { prop: MotionProp; index: number }

/** Keyframes entfernen; leere Spuren fallen weg, ohne Spuren bleibt undefined (Feld löschen) */
export function removeKeyframes(m: NodeMotion, refs: KeyframeRef[]): NodeMotion | undefined {
  const tracks: NodeMotion["tracks"] = {};
  for (const [p, kfs] of Object.entries(m.tracks) as [MotionProp, MotionKeyframe[]][]) {
    const keep = kfs.filter((_, i) => !refs.some((r) => r.prop === p && r.index === i));
    if (keep.length) tracks[p] = keep;
  }
  return Object.keys(tracks).length ? { ...m, tracks } : undefined;
}

/** Keyframes um `dt` ms verschieben (nicht vor 0); Ergebnis neu sortiert, Verweise auf die neuen Indizes */
export function moveKeyframes(m: NodeMotion, refs: KeyframeRef[], dt: number): { motion: NodeMotion; refs: KeyframeRef[] } {
  const minT = Math.min(...refs.map((r) => m.tracks[r.prop]?.[r.index]?.t ?? 0));
  const d = Math.max(-minT, Math.round(dt));
  const tracks: NodeMotion["tracks"] = { ...m.tracks };
  const out: KeyframeRef[] = [];
  for (const p of new Set(refs.map((r) => r.prop))) {
    const kfs = (m.tracks[p] ?? []).map((k, i) => ({ k: refs.some((r) => r.prop === p && r.index === i) ? { ...k, t: k.t + d } : k, moved: refs.some((r) => r.prop === p && r.index === i) }));
    // bewegte Keyframes ersetzen ruhende auf derselben Zeit
    const moved = kfs.filter((x) => x.moved);
    const kept = kfs.filter((x) => x.moved || !moved.some((y) => Math.abs(y.k.t - x.k.t) < 1));
    kept.sort((a, b) => a.k.t - b.k.t);
    tracks[p] = kept.map((x) => x.k);
    kept.forEach((x, i) => { if (x.moved) out.push({ prop: p, index: i }); });
  }
  return { motion: { ...m, tracks }, refs: out };
}

/** Easing eines Segments (Keyframe, ab dem es gilt) setzen; undefined = Standard */
export function setKeyframeEasing(m: NodeMotion, refs: KeyframeRef[], easing: MotionEasing | undefined, timing?: string | null): NodeMotion {
  const tracks: NodeMotion["tracks"] = { ...m.tracks };
  for (const r of refs) {
    const kfs = [...(tracks[r.prop] ?? [])];
    const k = kfs[r.index];
    if (!k) continue;
    const { easing: _e, timing: _t, ...rest } = k;
    const tm = timing === null ? undefined : timing ?? k.timing;
    kfs[r.index] = { ...rest, ...(easing ? { easing } : {}), ...(tm ? { timing: tm } : {}) };
    tracks[r.prop] = kfs;
  }
  return { ...m, tracks };
}

/** Kopierte Keyframes (relativ zum frühesten) an Zeit `at` einfügen */
export function pasteKeyframes(m: NodeMotion | undefined, clip: { prop: MotionProp; kf: MotionKeyframe }[], at: number): NodeMotion {
  const t0 = Math.min(...clip.map((c) => c.kf.t));
  let out = m ?? { tracks: {} };
  for (const c of clip) {
    out = setKeyframe(out, c.prop, at + c.kf.t - t0, c.kf.value);
    const i = (out.tracks[c.prop] ?? []).findIndex((k) => Math.abs(k.t - roundT(at + c.kf.t - t0)) <= 1);
    if (i >= 0 && (c.kf.easing || c.kf.timing)) out = setKeyframeEasing(out, [{ prop: c.prop, index: i }], c.kf.easing, c.kf.timing ?? null);
  }
  return out;
}

// ---------- Vorlagen ----------

export type MotionPreset = "fade-in" | "slide-in" | "pulse" | "scale-in";
export const MOTION_PRESETS: { key: MotionPreset; label: string; hint: string }[] = [
  { key: "fade-in", label: "Einblenden", hint: "Deckkraft von 0 auf den aktuellen Wert" },
  { key: "slide-in", label: "Gleiten", hint: "Aus einer Richtung an die aktuelle Lage gleiten und dabei einblenden" },
  { key: "pulse", label: "Pulsieren", hint: "Leicht größer und zurück, in Schleife" },
  { key: "scale-in", label: "Skalieren", hint: "Von klein auf die volle Größe, dabei einblenden" },
];

export interface PresetOptions {
  /** Gleiten: Richtung, aus der die Ebene kommt */
  direction?: "left" | "right" | "top" | "bottom";
  /** Dauer in ms (Standard 400; Pulsieren 1200 je Durchlauf) */
  duration?: number;
  /** Gleiten: Strecke in px (Standard 40) */
  distance?: number;
  delay?: number;
}

const EASE_OUT: MotionEasing = { curve: [0, 0, 0.58, 1] };
const EASE_IN_OUT: MotionEasing = { curve: [0.42, 0, 0.58, 1] };

/**
 * Ein-Klick-Animation für eine Ebene: erzeugt Keyframes ausgehend von ihren aktuellen Werten (Endzustand = jetzt).
 * Vorhandene Spuren derselben Eigenschaften werden ersetzt, andere bleiben.
 */
export function applyPreset(n: Node, preset: MotionPreset, o: PresetOptions = {}): NodeMotion {
  const b = motionBase(n);
  const d = Math.max(50, Math.round(o.duration ?? (preset === "pulse" ? 1200 : 400)));
  const tracks: NodeMotion["tracks"] = {};
  switch (preset) {
    case "fade-in":
      tracks.opacity = [{ t: 0, value: 0, easing: EASE_OUT }, { t: d, value: b.opacity }];
      break;
    case "slide-in": {
      const dist = o.distance ?? 40, dir = o.direction ?? "bottom";
      const axis: MotionProp = dir === "left" || dir === "right" ? "x" : "y";
      const sign = dir === "left" || dir === "top" ? -1 : 1;
      const end = b[axis] as number;
      tracks[axis] = [{ t: 0, value: end + sign * dist, easing: EASE_OUT }, { t: d, value: end }];
      tracks.opacity = [{ t: 0, value: 0, easing: EASE_OUT }, { t: d, value: b.opacity }];
      break;
    }
    case "pulse":
      tracks.scale = [{ t: 0, value: 1, easing: EASE_IN_OUT }, { t: Math.round(d / 2), value: 1.08, easing: EASE_IN_OUT }, { t: d, value: 1 }];
      break;
    case "scale-in":
      tracks.scale = [{ t: 0, value: 0.6, easing: { spring: { mass: 1, stiffness: 300, damping: 20 } } }, { t: d, value: 1 }];
      tracks.opacity = [{ t: 0, value: 0, easing: EASE_OUT }, { t: Math.round(d * 0.6), value: b.opacity }];
      break;
  }
  const prev = n.motion;
  return {
    ...(prev ?? {}),
    tracks: { ...(prev?.tracks ?? {}), ...tracks },
    ...(preset === "pulse" ? { repeat: "loop" as const } : prev?.repeat ? { repeat: prev.repeat } : {}),
    ...(o.delay !== undefined ? { delay: o.delay } : {}),
  };
}
