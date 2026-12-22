/**
 * Effekte jenseits von Schatten und gleichmäßiger Unschärfe (Figma 2025): progressive Unschärfe (Ebene und Hintergrund),
 * Rauschen über der Füllung und Glas (Milchglas mit Lichtbrechung, Lichtsaum und Farbsaum).
 *
 * Progressiv heißt: der Radius läuft vom Startpunkt (`startRadius`) zum Endpunkt (`radius`). CanvasKit kennt keinen
 * Filter mit veränderlichem Radius, daher wird in Stufen gezeichnet:
 * - Hintergrund: Gaußsche Unschärfen addieren sich quadratisch – jede Stufe zeichnet nur den Zuwachs und wird über
 *   eine Rampe eingeblendet; hinter der Rampe ist der Radius damit genau der Zielwert.
 * - Ebene: der Inhalt wird als Bild aufgenommen und mit mehreren Radien gezeichnet, jeweils mit Dreiecksgewichten
 *   (Summe 1) maskiert und additiv zusammengesetzt.
 */
import type { Canvas, CanvasKit, Image as SkImage, ImageFilter, Path as SkPath, SkPicture } from "canvaskit-wasm";
import type { Color, Effect, Matrix, Vec2 } from "@moqli/model";

export type BlurEffect = Extract<Effect, { type: "layer-blur" | "background-blur" }>;
export type NoiseEffect = Extract<Effect, { type: "noise" }>;
export type GlassEffect = Extract<Effect, { type: "glass" }>;

/** Stufen der progressiven Unschärfe */
const STEPS = 8;
/** Figma-Radius → Gauß-Sigma (wie bei der gleichmäßigen Unschärfe) */
const sigma = (r: number) => Math.max(0, r) / 2;
const lerp = (a: Vec2, b: Vec2, t: number): Vec2 => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
const apply = (m: Matrix, p: Vec2): Vec2 => ({ x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] });

/** Hat die Unschärfe überhaupt eine Wirkung? */
export const blurActive = (b: BlurEffect) => b.radius > 0 || (b.progressive?.startRadius ?? 0) > 0;

/** Start/Ende in Knotenkoordinaten, aufsteigend nach Radius (r0 ≤ r1); undefined, wenn Start und Ende zusammenfallen */
function ramp(b: BlurEffect, size: Vec2): { a: Vec2; b: Vec2; r0: number; r1: number } | undefined {
  const p = b.progressive;
  if (!p) return undefined;
  let a = { x: p.start.x * size.x, y: p.start.y * size.y }, e = { x: p.end.x * size.x, y: p.end.y * size.y };
  if (Math.hypot(e.x - a.x, e.y - a.y) < 1e-3) return undefined;
  let r0 = p.startRadius, r1 = b.radius;
  if (r0 > r1) { [r0, r1] = [r1, r0]; [a, e] = [e, a]; }
  return { a, b: e, r0, r1 };
}

/** Hintergrund unter der aktuellen Ebene weichzeichnen; mit `from`/`to` nur ab der Rampe eingeblendet */
function backdrop(ck: CanvasKit, canvas: Canvas, filter: ImageFilter, from?: Vec2, to?: Vec2) {
  canvas.saveLayer(undefined, null, filter);
  if (from && to) {
    const paint = new ck.Paint();
    const sh = ck.Shader.MakeLinearGradient([from.x, from.y], [to.x, to.y], [ck.TRANSPARENT, ck.BLACK], [0, 1], ck.TileMode.Clamp);
    paint.setShader(sh);
    paint.setBlendMode(ck.BlendMode.DstIn);
    canvas.drawPaint(paint);
    sh.delete();
    paint.delete();
  }
  canvas.restore();
}

/** Gleichmäßige oder progressive Hintergrundunschärfe innerhalb der Form */
export function drawBackdropBlur(ck: CanvasKit, canvas: Canvas, outline: SkPath, blur: BlurEffect, size: Vec2): void {
  canvas.save();
  canvas.clipPath(outline, ck.ClipOp.Intersect, true);
  const r = ramp(blur, size);
  const blurOf = (s: number) => ck.ImageFilter.MakeBlur(s, s, ck.TileMode.Clamp, null);
  if (!r) {
    const radius = blur.progressive ? Math.max(blur.radius, blur.progressive.startRadius) : blur.radius;
    if (radius > 0) { const f = blurOf(sigma(radius)); backdrop(ck, canvas, f); f.delete(); }
  } else {
    let prev = sigma(r.r0);
    if (prev > 0) { const f = blurOf(prev); backdrop(ck, canvas, f); f.delete(); }
    for (let k = 1; k <= STEPS; k++) {
      const target = sigma(r.r0 + ((r.r1 - r.r0) * k) / STEPS);
      const inc = Math.sqrt(Math.max(0, target * target - prev * prev));
      prev = target;
      if (inc < 0.05) continue;
      const f = blurOf(inc);
      backdrop(ck, canvas, f, lerp(r.a, r.b, (k - 1) / STEPS), lerp(r.a, r.b, k / STEPS));
      f.delete();
    }
  }
  canvas.restore();
}

/**
 * Progressive Ebenenunschärfe: `picture` ist der Knoten ohne Unschärfe, aufgenommen im Koordinatensystem des
 * Elternknotens; `transform` ist die Lage des Knotens darin.
 */
export function drawProgressiveLayer(ck: CanvasKit, canvas: Canvas, picture: SkPicture, blur: BlurEffect, size: Vec2, transform: Matrix): void {
  const r = ramp(blur, size);
  const weight = (k: number): [number[], Float32Array[]] => {
    const T = ck.TRANSPARENT, B = ck.BLACK;
    if (k === 0) return [[0, 1 / STEPS], [B, T]];
    if (k === STEPS) return [[(STEPS - 1) / STEPS, 1], [T, B]];
    return [[(k - 1) / STEPS, k / STEPS, (k + 1) / STEPS], [T, B, T]];
  };
  const levels = r ? STEPS : 0;
  canvas.saveLayer();
  for (let k = 0; k <= levels; k++) {
    const radius = r ? r.r0 + ((r.r1 - r.r0) * k) / STEPS : blur.radius;
    const plus = new ck.Paint();
    plus.setBlendMode(ck.BlendMode.Plus);
    canvas.saveLayer(levels ? plus : undefined);
    plus.delete();
    const s = sigma(radius);
    if (s > 0) {
      const bp = new ck.Paint();
      const f = ck.ImageFilter.MakeBlur(s, s, ck.TileMode.Decal, null);
      bp.setImageFilter(f);
      f.delete();
      canvas.saveLayer(bp);
      bp.delete();
      canvas.drawPicture(picture);
      canvas.restore();
    } else canvas.drawPicture(picture);
    if (r) {
      const [pos, colors] = weight(k);
      const a = apply(transform, r.a), b = apply(transform, r.b);
      const mask = new ck.Paint();
      const sh = ck.Shader.MakeLinearGradient([a.x, a.y], [b.x, b.y], colors, pos, ck.TileMode.Clamp);
      mask.setShader(sh);
      mask.setBlendMode(ck.BlendMode.DstIn);
      canvas.drawPaint(mask);
      sh.delete();
      mask.delete();
    }
    canvas.restore();
  }
  canvas.restore();
}

// ---------- Rauschen ----------

const NOISE_TILE = 128;
const noiseCache = new WeakMap<CanvasKit, Map<string, SkImage | null>>();

/** Kleiner, reproduzierbarer Zufallsgenerator (mulberry32) */
function random(seed: number): () => number {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Pixel einer Rauschkachel (RGBA, nicht vormultipliziert); ein Pixel = ein Korn */
export function noisePixels(e: NoiseEffect, n = NOISE_TILE): Uint8Array {
  const px = new Uint8Array(n * n * 4);
  const rnd = random(e.seed ?? 1);
  const put = (i: number, c: Color, a: number) => { px[i] = Math.round(c.r * 255); px[i + 1] = Math.round(c.g * 255); px[i + 2] = Math.round(c.b * 255); px[i + 3] = Math.round(Math.min(1, Math.max(0, a)) * 255); };
  for (let i = 0; i < n * n * 4; i += 4) {
    const hit = rnd() < e.density;
    if (e.noise === "multi") {
      const c = { r: rnd(), g: rnd(), b: rnd(), a: 1 };
      if (hit) put(i, c, e.opacity);
    } else if (hit) put(i, e.color, e.color.a);
    else if (e.noise === "duo" && e.secondaryColor) put(i, e.secondaryColor, e.secondaryColor.a);
  }
  return px;
}

function noiseImage(ck: CanvasKit, e: NoiseEffect): SkImage | null {
  let cache = noiseCache.get(ck);
  if (!cache) noiseCache.set(ck, (cache = new Map()));
  const key = JSON.stringify([e.noise, e.color, e.secondaryColor, e.density, e.opacity, e.seed]);
  if (cache.has(key)) return cache.get(key)!;
  const img = ck.MakeImage({ width: NOISE_TILE, height: NOISE_TILE, alphaType: ck.AlphaType.Unpremul, colorType: ck.ColorType.RGBA_8888, colorSpace: ck.ColorSpace.SRGB }, noisePixels(e), NOISE_TILE * 4);
  cache.set(key, img);
  return img;
}

/** Rauschen innerhalb der Form (über der Füllung) */
export function drawNoise(ck: CanvasKit, canvas: Canvas, outline: SkPath, e: NoiseEffect): void {
  const img = noiseImage(ck, e);
  if (!img || e.density <= 0) return;
  const s = Math.max(0.25, e.size);
  const sh = img.makeShaderOptions(ck.TileMode.Repeat, ck.TileMode.Repeat, ck.FilterMode.Nearest, ck.MipmapMode.None, [s, 0, 0, 0, s, 0, 0, 0, 1]);
  const paint = new ck.Paint();
  paint.setShader(sh);
  canvas.save();
  canvas.clipPath(outline, ck.ClipOp.Intersect, true);
  canvas.drawPaint(paint);
  canvas.restore();
  sh.delete();
  paint.delete();
}

// ---------- Glas ----------

/** Richtung vom Mittelpunkt zur beleuchteten Kante (Winkel in Grad, −45° = oben links) */
export function lightDirection(angle: number): Vec2 {
  const a = (angle * Math.PI) / 180;
  return { x: -Math.cos(a), y: Math.sin(a) };
}

/** Glas, unter der Ebene: Hintergrund weichzeichnen und wie durch eine Linse vergrößern */
export function drawGlassBackdrop(ck: CanvasKit, canvas: Canvas, outline: SkPath, e: GlassEffect, size: Vec2): void {
  const s = sigma(e.frost);
  const k = 1 + Math.max(0, Math.min(1, e.refraction)) * 0.12 * Math.min(1, e.depth / 20 + 0.25);
  if (s <= 0 && k === 1) return;
  canvas.save();
  canvas.clipPath(outline, ck.ClipOp.Intersect, true);
  const blur = s > 0 ? ck.ImageFilter.MakeBlur(s, s, ck.TileMode.Clamp, null) : null;
  const cx = size.x / 2, cy = size.y / 2;
  const lens = k !== 1 ? ck.ImageFilter.MakeMatrixTransform([k, 0, cx * (1 - k), 0, k, cy * (1 - k), 0, 0, 1], { filter: ck.FilterMode.Linear }, blur) : null;
  const f = lens ?? blur!;
  backdrop(ck, canvas, f);
  lens?.delete();
  blur?.delete();
  canvas.restore();
}

/** Glas, über der Füllung: Lichtsaum an der beleuchteten (und schwächer an der gegenüberliegenden) Kante, Farbsaum */
export function drawGlassLight(ck: CanvasKit, canvas: Canvas, outline: SkPath, e: GlassEffect, size: Vec2): void {
  const w = Math.min(12, Math.max(1, e.depth / 6));
  const h = lightDirection(e.lightAngle);
  const c = { x: size.x / 2, y: size.y / 2 }, R = Math.hypot(size.x, size.y) / 2;
  const lit = { x: c.x + h.x * R, y: c.y + h.y * R }, dark = { x: c.x - h.x * R, y: c.y - h.y * R };
  const I = Math.max(0, Math.min(1, e.lightIntensity));
  canvas.save();
  canvas.clipPath(outline, ck.ClipOp.Intersect, true);
  const stroke = (shader: ReturnType<CanvasKit["Shader"]["MakeLinearGradient"]> | null, color: Float32Array | null, dx = 0, dy = 0, blend = ck.BlendMode.SrcOver) => {
    const p = new ck.Paint();
    p.setAntiAlias(true);
    p.setStyle(ck.PaintStyle.Stroke);
    p.setStrokeWidth(w * 2);
    if (shader) p.setShader(shader);
    if (color) p.setColor(color);
    p.setBlendMode(blend);
    const mf = ck.MaskFilter.MakeBlur(ck.BlurStyle.Normal, w / 2, true);
    p.setMaskFilter(mf);
    canvas.save();
    canvas.translate(dx, dy);
    canvas.drawPath(outline, p);
    canvas.restore();
    mf.delete();
    p.delete();
  };
  if (I > 0) {
    const sh = ck.Shader.MakeLinearGradient([lit.x, lit.y], [dark.x, dark.y],
      [ck.Color4f(1, 1, 1, I), ck.Color4f(1, 1, 1, 0), ck.Color4f(1, 1, 1, I * 0.4)], [0, 0.5, 1], ck.TileMode.Clamp);
    stroke(sh, null);
    sh.delete();
  }
  const d = Math.max(0, Math.min(1, e.dispersion));
  if (d > 0) {
    const o = d * 2;
    stroke(null, ck.Color4f(1, 0.2, 0.2, 0.35 * d), h.x * o, h.y * o, ck.BlendMode.Screen);
    stroke(null, ck.Color4f(0.2, 0.6, 1, 0.35 * d), -h.x * o, -h.y * o, ck.BlendMode.Screen);
  }
  canvas.restore();
}
