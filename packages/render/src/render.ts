/**
 * Renderer-Spike auf CanvasKit (Skia/WASM). Läuft identisch im Browser (WebGL) und in Node (CPU-Raster).
 *
 * Phase-0-Umfang: Geometrie aus `derived`, Füllungen (Volltonfarbe, Verläufe, Bilder), Konturen
 * (vorberechnete Umrisse), Text über Glyphen-Pfade, Deckkraft, Mischmodi, Clipping, Masken,
 * Schlagschatten, Instanzen inkl. Overrides und abgeleiteter Daten.
 */
import type { Canvas, CanvasKit, Image as SkImage, ImageFilter, Paint as SkPaint, Path as SkPath, PathBuilder, Shader } from "canvaskit-wasm";
import {
  buildChildIndex, expandChildren, glyphMatrix, inheritedModes, modePainter, NO_MODES, ownShapeSvg, patternCell, patternOffset, pathFor, resolveNode, ROOT_STATE, shadowSpreadApplies, smoothRectPath, strokeSides, vectorOpen, vectorToSvg, type BlendMode, type Color, type Effect,
  type DerivedText, type GeometryPath, type Matrix, type MoqliDocument, type Node, type NodeId, type Paint, type PaintMedia, type StrokeEnd, type TraversalState, type ModeSelection,
} from "@moqli/model";
import { blurActive, drawBackdropBlur, drawGlassBackdrop, drawGlassLight, drawNoise, drawProgressiveLayer, type BlurEffect, type GlassEffect, type NoiseEffect } from "./effects.ts";

export interface RenderContext {
  ck: CanvasKit;
  doc: MoqliDocument;
  images: Map<string, Uint8Array>;
  children: Map<NodeId, Node[]>;
  pathCache: Map<string, SkPath | null>;
  imageCache: Map<string, SkImage | null>;
  stats: { nodes: number; unsupported: Record<string, number> };
  /**
   * Texte vor dem Zeichnen ersetzen (z. B. Sprachansicht): bekommt den aufgelösten Textknoten und liefert ihn mit
   * neuem Text und Glyphen. Neue Glyphen-Pfade muss der Aufrufer vorher in `doc.paths` ablegen.
   */
  textHook?: (node: Node) => Node;
  /** Umriss-Ansicht (⌘Y): nur 1-px-Konturen aller Ebenen, Texte schwarz, ohne Füllungen, Effekte und Beschnitt */
  outline?: boolean;
  /**
   * Bewegtbild (Video, Lottie) einer Bildfüllung: aktuelles Bild im Prototyp. Ohne Hook oder ohne Bild zeigt die
   * Füllung ihr Standbild (`imageHash`). Das Bild gehört dem Aufrufer und muss nur bis zum Ende des Zeichnens leben.
   */
  mediaFrame?: (media: PaintMedia) => SkImage | undefined;
  /** Mode-Auswahl der ganzen Ansicht (die Farben in `doc` sind damit schon ersetzt); Modes an Ebenen gelten darüber */
  modes?: ModeSelection;
  /**
   * Meldet Bilder, die beim Zeichnen fehlten (noch nicht geladen oder nicht dekodierbar). Die Szene im Viewer zeichnet
   * damit nur die Frames neu auf, deren Bilder nachträglich ankommen (docs/19, 1.5).
   */
  onMissingImage?: (hash: string) => void;
  /**
   * Detailstufe beim Aufzeichnen (Übersicht bei kleinem Zoom, docs/19 „Stand Strang AA“): Ebenen, die bei `scale`
   * kleiner als `minPx` Gerätepixel wären, entfallen samt Inhalt; Texte mit kleinerer Schriftgröße als `textPx`
   * Gerätepixel werden als Balken je Zeile gezeichnet. Ohne Angabe wird alles in voller Genauigkeit gezeichnet.
   */
  lod?: LevelOfDetail;
}

/** Detailstufe beim Aufzeichnen (siehe `RenderContext.lod`) */
export interface LevelOfDetail {
  /** Maßstab Seitenkoordinaten → Gerätepixel, für den aufgezeichnet wird */
  scale: number;
  /** kleinere Ebenen (größte Ausdehnung samt Effektrand, in Gerätepixeln) entfallen samt Inhalt */
  minPx: number;
  /** Texte mit kleinerer Schriftgröße (Gerätepixel) werden als Balken gezeichnet */
  textPx: number;
  /** Schatten und Unschärfen mit kleinerem Rand (Gerätepixel) entfallen; Vorgabe 1 */
  effectPx?: number;
}

/** Deckkraft eines Textbalkens: Glyphen bedecken ungefähr so viel ihrer Zeile */
const TEXT_BAR_INK = 0.45;

/** Flächenmaßstab einer Matrix (Wurzel der Determinante) */
const matrixScale = (m: Matrix) => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));

/** Rand durch Schatten und Unschärfe (wie die Szene beim Aufzeichnen) */
function effectPad(n: Node): number {
  let pad = 0;
  for (const e of n.effects) {
    if (!e.visible) continue;
    if (e.type === "drop-shadow") pad = Math.max(pad, e.radius * 1.5 + Math.abs(e.offset.x) + Math.abs(e.offset.y) + e.spread);
    if (e.type === "layer-blur") pad = Math.max(pad, Math.max(e.radius, e.progressive?.startRadius ?? 0) * 1.5);
  }
  return pad;
}

/** Effekt bei der Detailstufe weglassen? (`s`: Maßstab Knoten → Gerätepixel) – Schatten und Unschärfen unter ≈ 1 px */
function effectTiny(e: Effect, s: number, px = 1): boolean {
  if (e.type === "drop-shadow" || e.type === "inner-shadow") return (e.radius + Math.abs(e.offset.x) + Math.abs(e.offset.y) + Math.abs(e.spread)) * s < px;
  if (e.type === "layer-blur" || e.type === "background-blur") return Math.max(e.radius, e.progressive?.startRadius ?? 0) * s < px;
  return false;
}

/** Wie weit eine sichtbare Kontur über den Rahmen hinausreicht (beide Seiten zusammen) */
function strokeOverhang(node: Node): number {
  const st = node.stroke;
  if (!st || st.align === "inside" || !st.paints.some((p) => p.visible)) return 0;
  const w = st.sides ? Math.max(st.sides.top, st.sides.right, st.sides.bottom, st.sides.left) : st.weight;
  return st.align === "outside" ? 2 * w : w;
}

/**
 * Ebene bei der Detailstufe weglassen? (`scale`: Maßstab der Vorfahren relativ zur obersten Ebene) – nur, wenn sie
 * samt Kontur und Effektrand winzig ist und auch ihr Inhalt nicht darüber hinausreichen kann: Kinder eines Containers
 * ohne Beschneiden (bzw. einer Instanz) können größer sein als er selbst (Review-Korrekturen Darstellung); die Kinder
 * einer booleschen Verknüpfung bilden nur ihre Form.
 */
function lodSkips(ctx: RenderContext, lod: LevelOfDetail, node: Node, scale: number): boolean {
  const s = scale * matrixScale(node.transform) * lod.scale;
  if ((Math.max(node.size.x, node.size.y) + strokeOverhang(node) + 2 * effectPad(node)) * s >= lod.minPx) return false;
  if (node.clipsContent) return true;
  return node.type === "boolean" || (node.type !== "instance" && !ctx.children.get(node.id)?.length);
}

/** größte Schriftgröße der Glyphen (ohne Spread, auch bei sehr langen Texten) */
export function largestFontSize(glyphs: readonly { fontSize: number }[] | undefined): number {
  let m = 0;
  if (glyphs) for (const g of glyphs) if (g.fontSize > m) m = g.fontSize;
  return m;
}

/** Textbalken: je Zeile (gleiche Grundlinie) ein Rechteck über die Breite der Glyphen, etwa in Höhe der Kleinbuchstaben */
function textBars(ctx: RenderContext, glyphs: DerivedText["glyphs"]): SkPath {
  const lines = new Map<number, { x0: number; x1: number; y: number; size: number }>();
  for (const g of glyphs) {
    const key = Math.round(g.y * 4);
    const l = lines.get(key);
    const end = g.x + g.fontSize * 0.55;
    if (l) { l.x0 = Math.min(l.x0, g.x); l.x1 = Math.max(l.x1, end); l.size = Math.max(l.size, g.fontSize); }
    else lines.set(key, { x0: g.x, x1: end, y: g.y, size: g.fontSize });
  }
  const b = new ctx.ck.PathBuilder();
  for (const l of lines.values()) b.addRect([l.x0, l.y - l.size * 0.55, l.x1, l.y]);
  return b.detachAndDelete();
}

/** Farben unter Modes an Ebenen: ein Maler je Auswahl, gemerkt je Dokument */
const painters = new WeakMap<MoqliDocument, Map<string, (n: Node) => Node | undefined>>();
function withLayerModes(ctx: RenderContext, node: Node, modes: ModeSelection): Node {
  if (modes === NO_MODES) return node;
  const all = ctx.modes ? { ...ctx.modes, ...modes } : modes;
  const key = JSON.stringify(all);
  let byKey = painters.get(ctx.doc);
  if (!byKey) painters.set(ctx.doc, (byKey = new Map()));
  let paint = byKey.get(key);
  if (!paint) byKey.set(key, (paint = modePainter(ctx.doc, all)));
  return paint(node) ?? node;
}

export function createContext(ck: CanvasKit, doc: MoqliDocument, images: Map<string, Uint8Array>): RenderContext {
  return { ck, doc, images, children: buildChildIndex(doc), pathCache: new Map(), imageCache: new Map(), stats: { nodes: 0, unsupported: {} } };
}

export function disposeContext(ctx: RenderContext): void {
  for (const p of ctx.pathCache.values()) p?.delete();
  for (const i of ctx.imageCache.values()) i?.delete();
}

const note = (ctx: RenderContext, what: string) => { ctx.stats.unsupported[what] = (ctx.stats.unsupported[what] ?? 0) + 1; };

// ---------- Hilfsfunktionen ----------

/** Moqli [a,b,c,d,e,f] → Skia 3x3 (zeilenweise). */
const skMatrix = (m: Matrix): number[] => [m[0], m[2], m[4], m[1], m[3], m[5], 0, 0, 1];

function skColor(ck: CanvasKit, c: Color, alpha = 1) {
  return ck.Color4f(c.r, c.g, c.b, c.a * alpha);
}

function skBlend(ck: CanvasKit, b: BlendMode) {
  const B = ck.BlendMode;
  const map: Partial<Record<BlendMode, typeof B.SrcOver>> = {
    normal: B.SrcOver, "pass-through": B.SrcOver, darken: B.Darken, multiply: B.Multiply, "color-burn": B.ColorBurn,
    lighten: B.Lighten, screen: B.Screen, "color-dodge": B.ColorDodge, overlay: B.Overlay, "soft-light": B.SoftLight,
    "hard-light": B.HardLight, difference: B.Difference, exclusion: B.Exclusion, hue: B.Hue, saturation: B.Saturation,
    color: B.Color, luminosity: B.Luminosity,
  };
  return map[b] ?? B.SrcOver;
}

function getPath(ctx: RenderContext, pathId: string): SkPath | null {
  let p = ctx.pathCache.get(pathId);
  if (p === undefined) {
    const d = ctx.doc.paths[pathId];
    p = d ? ctx.ck.Path.MakeFromSVGString(d) : null;
    ctx.pathCache.set(pathId, p);
  }
  return p;
}

function getImage(ctx: RenderContext, hash: string): SkImage | null {
  let img = ctx.imageCache.get(hash);
  if (img === undefined) {
    const bytes = ctx.images.get(hash);
    img = bytes ? ctx.ck.MakeImageFromEncoded(bytes) : null;
    ctx.imageCache.set(hash, img);
  }
  if (!img) ctx.onMissingImage?.(hash);
  return img;
}

/** Pixelmaße eines Bilds der Datei (für Zuschnitt und Kacheln im Editor); `undefined`, wenn es fehlt */
export function imageSize(ctx: RenderContext, hash: string): { w: number; h: number } | undefined {
  const img = getImage(ctx, hash);
  return img ? { w: img.width(), h: img.height() } : undefined;
}

function geometryPath(ctx: RenderContext, g: GeometryPath): SkPath | null {
  const base = getPath(ctx, g.pathId);
  if (!base) return null;
  base.setFillType(g.windingRule === "evenodd" ? ctx.ck.FillType.EvenOdd : ctx.ck.FillType.Winding);
  return base;
}

/**
 * Form aus Größe und Eckenradius – für Knoten ohne vorberechnete Geometrie (neu angelegt oder im Editor
 * in Größe/Radius geändert). Rechteckartige Knoten als (abgerundetes) Rechteck, Ellipsen als Oval.
 */
export function shapePath(ctx: RenderContext, n: Node): SkPath | null {
  const { ck } = ctx;
  const w = n.size.x, h = n.size.y;
  const own = ownShapeSvg(n);
  if (own) return ck.Path.MakeFromSVGString(own);
  if (n.type === "ellipse") return new ck.PathBuilder().addOval([0, 0, w, h]).detachAndDelete();
  if (n.type === "line") return ck.Path.MakeFromCmds([ck.MOVE_VERB, 0, 0, ck.LINE_VERB, w, 0]);
  // Mit dem Stift gezeichnete Pfade: Kontur entlang des bearbeitbaren Pfads
  if (n.vector) return ck.Path.MakeFromSVGString(vectorToSvg(n.vector));
  if (!RECT_FALLBACK.has(n.type)) return null;
  const r = n.cornerRadius;
  const max = Math.min(w, h) / 2;
  const [tl, tr, br, bl] = (Array.isArray(r) ? r : [r ?? 0, r ?? 0, r ?? 0, r ?? 0]).map((x) => Math.max(0, Math.min(x, max)));
  if (!tl && !tr && !br && !bl) return ck.Path.MakeFromCmds([ck.MOVE_VERB, 0, 0, ck.LINE_VERB, w, 0, ck.LINE_VERB, w, h, ck.LINE_VERB, 0, h, ck.CLOSE_VERB]);
  if (n.cornerSmoothing) return ck.Path.MakeFromSVGString(smoothRectPath(w, h, [tl!, tr!, br!, bl!], n.cornerSmoothing));
  return new ck.PathBuilder().addRRect([0, 0, w, h, tl!, tl!, tr!, tr!, br!, br!, bl!, bl!]).detachAndDelete();
}


/**
 * Kontur je Seite (Figma „independent stroke weights“): Bänder entlang der Kanten, nach innen, mittig
 * oder außen. Ecken werden nicht gerundet – Figma speichert dafür keine Geometrie.
 */
function sideStrokes(ctx: RenderContext, n: Node, s: NonNullable<Node["stroke"]>): SkPath | null {
  const sides = strokeSides(n, ctx.doc);
  if (!sides) return null;
  const { top: t, right: r, bottom: b, left: l } = sides;
  // Gleiche Stärke ringsum: normale Kontur entlang der (abgerundeten) Form
  if (t === r && r === b && b === l) {
    const shape = shapePath(ctx, n);
    const out = shape ? strokeOutline(ctx, shape, { ...s, weight: t }) : null;
    shape?.delete();
    return out;
  }
  const w = n.size.x, h = n.size.y;
  // Versatz der Bänder: innen 0…d, mittig −d/2…d/2, außen −d…0 (von der Kante nach innen gemessen)
  const o = (d: number) => (s.align === "inside" ? 0 : s.align === "center" ? -d / 2 : -d);
  const builder = new ctx.ck.PathBuilder();
  if (t) builder.addRect([o(l) , o(t), w - o(r), o(t) + t]);
  if (b) builder.addRect([o(l), h - o(b) - b, w - o(r), h - o(b)]);
  if (l) builder.addRect([o(l), o(t), o(l) + l, h - o(b)]);
  if (r) builder.addRect([w - o(r) - r, o(t), w - o(r), h - o(b)]);
  const p = builder.detachAndDelete();
  // überlappende Ecken zu einer Fläche verschmelzen (sonst doppelte Deckkraft)
  const u = ctx.ck.Path.MakeFromOp(p, p, ctx.ck.PathOp.Union);
  p.delete();
  return u;
}

/** Kontur einer Form als Fläche (innen, mittig, außen) – Ersatz für vorberechnete Konturgeometrie. */
function strokeOutline(ctx: RenderContext, shape: SkPath, s: NonNullable<Node["stroke"]>): SkPath | null {
  const { ck } = ctx;
  if (s.weight <= 0) return null;
  const width = s.align === "center" ? s.weight : s.weight * 2;
  const join = s.join === "round" ? ck.StrokeJoin.Round : s.join === "bevel" ? ck.StrokeJoin.Bevel : ck.StrokeJoin.Miter;
  const cap = s.cap === "round" ? ck.StrokeCap.Round : s.cap === "square" ? ck.StrokeCap.Square : ck.StrokeCap.Butt;
  // Strichmuster: Pfad zuerst in Striche zerlegen (Strich/Lücke wiederholt)
  let src = shape;
  if (s.dashes?.some((d) => d > 0)) {
    const d = s.dashes.length % 2 ? [...s.dashes, ...s.dashes] : s.dashes;
    // CanvasKit kennt nur ein Strich/Lücke-Paar: das erste Paar zählt
    const dashed = shape.makeDashed(Math.max(0.01, d[0]!), Math.max(0.01, d[1]!), 0);
    if (dashed) src = dashed;
  }
  const ends = s.ends;
  const marked = (e: StrokeEnd | undefined) => !!e && e !== "none" && e !== "round" && e !== "square";
  let outline = src.makeStroked({ width, join, cap: marked(ends?.start) || marked(ends?.end) ? ck.StrokeCap.Butt : cap });
  if (src !== shape) src.delete();
  if (outline && (marked(ends?.start) || marked(ends?.end))) {
    const b = new ck.PathBuilder();
    b.addPath(outline);
    addEndMarkers(ctx, b, shape, s);
    outline.delete();
    outline = b.detachAndDelete();
  }
  if (!outline || s.align === "center") return outline;
  const out = ck.Path.MakeFromOp(outline, shape, s.align === "inside" ? ck.PathOp.Intersect : ck.PathOp.Difference);
  outline.delete();
  return out;
}

/** Pfeilspitzen, Kreise und Rauten an Anfang und Ende eines offenen Pfads (an `out` angefügt) */
function addEndMarkers(ctx: RenderContext, out: PathBuilder, shape: SkPath, s: NonNullable<Node["stroke"]>): void {
  const { ck } = ctx;
  const it = new ck.ContourMeasureIter(shape, false, 1);
  const first = it.next();
  if (!first) { it.delete(); return; }
  let last = first;
  for (let c = it.next(); c; c = it.next()) { if (last !== first) last.delete(); last = c; }
  it.delete();
  const w = Math.max(1, s.weight);
  const mark = (kind: StrokeEnd | undefined, pt: Float32Array, dir: number) => {
    if (!kind || kind === "none" || kind === "round" || kind === "square") return;
    const [px, py] = [pt[0]!, pt[1]!];
    // Richtung nach außen (am Anfang gegen die Laufrichtung)
    const tx = pt[2]! * dir, ty = pt[3]! * dir, nx = -ty, ny = tx;
    const at = (a: number, b: number) => [px + tx * a + nx * b, py + ty * a + ny * b] as const;
    let svg = "";
    if (kind === "arrow-lines") {
      const L = w * 4, back = at(-L, L * 0.75), back2 = at(-L, -L * 0.75);
      const p = ck.Path.MakeFromSVGString(`M${back[0]} ${back[1]} L${px} ${py} L${back2[0]} ${back2[1]}`);
      const st = p?.makeStroked({ width: w, join: ck.StrokeJoin.Miter, cap: ck.StrokeCap.Round });
      if (st) { out.addPath(st); st.delete(); }
      p?.delete();
      return;
    }
    if (kind === "arrow-equilateral") { const L = w * 5, tip = at(w * 1.5, 0), a = at(-L + w * 1.5, L * 0.58), b = at(-L + w * 1.5, -L * 0.58); svg = `M${tip[0]} ${tip[1]} L${a[0]} ${a[1]} L${b[0]} ${b[1]} Z`; }
    else if (kind === "diamond") { const r = w * 2.5, a = at(r, 0), b = at(0, r), c = at(-r, 0), d = at(0, -r); svg = `M${a[0]} ${a[1]} L${b[0]} ${b[1]} L${c[0]} ${c[1]} L${d[0]} ${d[1]} Z`; }
    else if (kind === "circle") { const r = w * 2.2; out.addCircle(px, py, r); return; }
    const p = svg ? ck.Path.MakeFromSVGString(svg) : null;
    if (p) { out.addPath(p); p.delete(); }
  };
  const ends = s.ends ?? {};
  mark(ends.start, first.getPosTan(0), -1);
  mark(ends.end, last.getPosTan(last.length()), 1);
  if (last !== first) last.delete();
  first.delete();
}

/** Kontur einer Form als Fläche (für „Kontur in Fläche umwandeln“); Aufrufer gibt frei */
export function strokeOutlinePath(ctx: RenderContext, node: Node, shape: SkPath): SkPath | null {
  if (!node.stroke) return null;
  if (node.type !== "text" && node.derived?.strokeGeometry?.length) {
    const b = new ctx.ck.PathBuilder();
    for (const g of node.derived.strokeGeometry) { const p = geometryPath(ctx, g); if (p) b.addPath(p); }
    return b.detachAndDelete();
  }
  return (RECT_FALLBACK.has(node.type) ? sideStrokes(ctx, node, node.stroke) : null) ?? strokeOutline(ctx, shape, node.stroke);
}

/**
 * Umriss eines Knotens als Fläche in Knotenkoordinaten: Füllgeometrie, Grundform, Textglyphen, boolesche
 * Verknüpfung oder (bei Gruppen) die Vereinigung der Kinder. Der Aufrufer gibt den Pfad frei.
 */
/** Glyphe (Em-Einheiten, y nach oben) an ihre Stelle setzen – mit Drehung bei Text auf Pfad */
function addGlyph(ctx: RenderContext, b: PathBuilder, g: DerivedText["glyphs"][number]): void {
  const base = getPath(ctx, g.pathId);
  if (!base) return;
  const [a, bb, c, d, e, f] = glyphMatrix(g);
  b.addPath(base, a, c, e, bb, d, f, 0, 0, 1);
}

export function outlinePath(ctx: RenderContext, node: Node, depth = 0): SkPath | null {
  const { ck } = ctx;
  if (depth > 32) return null;
  if (node.type === "boolean" && !node.derived?.fillGeometry?.length) return booleanPath(ctx, node, depth);
  if (node.type === "text" && node.derived?.text) {
    const b = new ck.PathBuilder();
    for (const g of node.derived.text.glyphs) addGlyph(ctx, b, g);
    return b.detachAndDelete();
  }
  const geo = (node.derived?.fillGeometry ?? []).map((g) => geometryPath(ctx, g)).filter((p): p is SkPath => !!p);
  if (geo.length === 1) return geo[0]!.copy();
  if (geo.length) {
    let acc = geo[0]!.copy();
    for (const p of geo.slice(1)) { const u = ck.Path.MakeFromOp(acc, p, ck.PathOp.Union); acc.delete(); if (!u) return null; acc = u; }
    return acc;
  }
  if (node.type === "group") return combineChildren(ctx, node, "union", depth);
  return shapePath(ctx, node);
}

/** Ergebnis einer booleschen Verknüpfung aus den sichtbaren Kindern (unterste Ebene zuerst) */
export function booleanPath(ctx: RenderContext, node: Node, depth = 0): SkPath | null {
  return combineChildren(ctx, node, node.booleanOp ?? "union", depth);
}

function combineChildren(ctx: RenderContext, node: Node, op: NonNullable<Node["booleanOp"]>, depth: number): SkPath | null {
  const { ck } = ctx;
  const ops = { union: ck.PathOp.Union, subtract: ck.PathOp.Difference, intersect: ck.PathOp.Intersect, exclude: ck.PathOp.XOR };
  let acc: SkPath | null = null;
  for (const k of ctx.children.get(node.id) ?? []) {
    if (!k.visible) continue;
    const own = outlinePath(ctx, k, depth + 1);
    if (!own) continue;
    const b = new ck.PathBuilder();
    b.addPath(own, ...skMatrix(k.transform));
    own.delete();
    const placed = b.detachAndDelete();
    if (!acc) { acc = placed; continue; }
    const next: SkPath | null = ck.Path.MakeFromOp(acc, placed, ops[op]);
    acc.delete();
    placed.delete();
    acc = next;
    if (!acc) return null;
  }
  return acc;
}

// ---------- Paints ----------

function makePaint(ctx: RenderContext, p: Paint, size: { x: number; y: number }): SkPaint | null {
  const { ck } = ctx;
  if (!p.visible || p.opacity <= 0) return null;
  const paint = new ck.Paint();
  paint.setAntiAlias(true);
  paint.setStyle(ck.PaintStyle.Fill);
  paint.setBlendMode(skBlend(ck, p.blendMode));
  let shader: Shader | null = null;

  switch (p.type) {
    case "solid":
      paint.setColor(skColor(ck, p.color, p.opacity));
      break;
    case "linear-gradient": case "radial-gradient": case "angular-gradient": case "diamond-gradient": {
      const colors = p.stops.map((s) => skColor(ck, s.color, p.opacity));
      const pos = p.stops.map((s) => s.position);
      // Gradientenraum → normierter Knotenraum (p.transform) → Knotenraum (Skalierung mit Größe).
      const local = skMatrix([size.x * p.transform[0], size.y * p.transform[1], size.x * p.transform[2], size.y * p.transform[3], size.x * p.transform[4], size.y * p.transform[5]]);
      if (colors.length < 2) { paint.setColor(colors[0] ?? ck.TRANSPARENT); break; }
      if (p.type === "linear-gradient") shader = ck.Shader.MakeLinearGradient([0, 0.5], [1, 0.5], colors, pos, ck.TileMode.Clamp, local);
      else if (p.type === "angular-gradient") shader = ck.Shader.MakeSweepGradient(0.5, 0.5, colors, pos, ck.TileMode.Clamp, local);
      else {
        if (p.type === "diamond-gradient") note(ctx, "diamond-gradient≈radial");
        shader = ck.Shader.MakeRadialGradient([0.5, 0.5], 0.5, colors, pos, ck.TileMode.Clamp, local);
      }
      break;
    }
    case "image": {
      const img = (p.media && ctx.mediaFrame?.(p.media)) || getImage(ctx, p.imageHash);
      // Fehlendes Bild (nicht in der Datei): neutraler Platzhalter statt Loch
      if (!img) { note(ctx, "image-missing"); paint.setColor(ck.Color4f(0.85, 0.85, 0.85, p.opacity)); break; }
      const iw = img.width(), ih = img.height();
      let m: Matrix;
      if (p.scaleMode === "tile") {
        const s = p.scale ?? 1;
        m = [s, 0, 0, s, 0, 0];
        shader = img.makeShaderOptions(ck.TileMode.Repeat, ck.TileMode.Repeat, ck.FilterMode.Linear, ck.MipmapMode.Linear, skMatrix(m));
      } else {
        if (p.scaleMode === "crop" && p.transform) {
          // Figma: transform bildet normierten Knotenraum → normierten Bildraum ab.
          const t = p.transform;
          const det = t[0] * t[3] - t[1] * t[2] || 1;
          const inv: Matrix = [t[3] / det, -t[1] / det, -t[2] / det, t[0] / det, (t[2] * t[5] - t[3] * t[4]) / det, (t[1] * t[4] - t[0] * t[5]) / det];
          // Bildpixel → normierter Bildraum → normierter Knotenraum → Knotenraum
          m = [size.x * inv[0] / iw, size.y * inv[1] / iw, size.x * inv[2] / ih, size.y * inv[3] / ih, size.x * inv[4], size.y * inv[5]];
        } else {
          const sx = size.x / iw, sy = size.y / ih;
          const s = p.scaleMode === "fit" ? Math.min(sx, sy) : Math.max(sx, sy);
          m = [s, 0, 0, s, (size.x - iw * s) / 2, (size.y - ih * s) / 2];
        }
        shader = img.makeShaderOptions(ck.TileMode.Decal, ck.TileMode.Decal, ck.FilterMode.Linear, ck.MipmapMode.Linear, skMatrix(m));
      }
      paint.setAlphaf(p.opacity);
      if (p.filters) { const cf = ck.ColorFilter.MakeMatrix(imageFilterMatrix(p.filters)); paint.setColorFilter(cf); cf.delete(); }
      break;
    }
    case "pattern": {
      shader = patternShader(ctx, p, size);
      if (!shader) { paint.delete(); return null; }
      paint.setAlphaf(p.opacity);
      break;
    }
  }
  if (shader) { paint.setShader(shader); shader.delete(); }
  return paint;
}

/**
 * Bildanpassungen als Farbmatrix (4 × 5, Werte 0 … 1): Belichtung (2^e), Kontrast um Mittelgrau, Sättigung über Luminanz,
 * Temperatur (Rot gegen Blau), Tönung (Grün), Lichter bzw. Tiefen als Anheben/Absenken der hellen bzw. dunklen Seite.
 * Lichter und Tiefen sind eine lineare Näherung an Figmas Kurven.
 */
export function imageFilterMatrix(f: import("@moqli/model").ImageFilters): number[] {
  const e = Math.pow(2, (f.exposure ?? 0) * 1.5);
  const c = 1 + (f.contrast ?? 0) * (f.contrast && f.contrast > 0 ? 1 : 0.7);
  const s = 1 + (f.saturation ?? 0);
  const t = (f.temperature ?? 0) * 0.12, g = (f.tint ?? 0) * 0.1;
  const hi = (f.highlights ?? 0) * 0.2, sh = (f.shadows ?? 0) * 0.2;
  const lr = 0.2126, lg = 0.7152, lb = 0.0722;
  // Sättigung
  const S = [
    lr * (1 - s) + s, lg * (1 - s), lb * (1 - s),
    lr * (1 - s), lg * (1 - s) + s, lb * (1 - s),
    lr * (1 - s), lg * (1 - s), lb * (1 - s) + s,
  ];
  // Kontrast und Belichtung: out = (in·e − 0.5)·c + 0.5; Lichter skalieren, Tiefen verschieben
  const k = e * c * (1 + hi - sh);
  const off = 0.5 - 0.5 * c + sh;
  const row = (i: number, extra: number) => [S[i * 3]! * k, S[i * 3 + 1]! * k, S[i * 3 + 2]! * k, 0, off + extra];
  return [...row(0, t), ...row(1, -g), ...row(2, -t), 0, 0, 0, 1, 0];
}

/** Quellen der Muster, die gerade gezeichnet werden (gegen Muster, die sich selbst enthalten) */
const patternStack: NodeId[] = [];

/** Musterfüllung: Zelle mit den Kacheln der Quelle als Bild aufnehmen und wiederholen (Ausrichtung horizontal) */
function patternShader(ctx: RenderContext, p: Extract<Paint, { type: "pattern" }>, size: { x: number; y: number }): Shader | null {
  const { ck } = ctx;
  const src = ctx.doc.nodes[p.sourceId];
  if (!src) { note(ctx, "pattern-missing"); return null; }
  if (patternStack.includes(src.id) || patternStack.length > 4) { note(ctx, "pattern-recursive"); return null; }
  const cell = patternCell(p, src.size);
  const rec = new ck.PictureRecorder();
  const rc = rec.beginRecording(ck.XYWHRect(0, 0, cell.w, cell.h));
  patternStack.push(src.id);
  try {
    for (const t of cell.tiles) {
      rc.save();
      rc.translate(t.x, t.y);
      rc.scale(p.scale, p.scale);
      drawNode(ctx, rc, { ...src, transform: [1, 0, 0, 1, 0, 0], visible: true }, { ...ROOT_STATE, depth: 0 });
      rc.restore();
    }
  } finally { patternStack.pop(); }
  const pic = rec.finishRecordingAsPicture();
  rec.delete();
  const off = patternOffset(p, cell.w, src.size.x * p.scale, size.x);
  const shader = pic.makeShader(ck.TileMode.Repeat, ck.TileMode.Repeat, ck.FilterMode.Linear, skMatrix([1, 0, 0, 1, off, 0]), ck.XYWHRect(0, 0, cell.w, cell.h));
  pic.delete();
  return shader;
}

function fillPaths(ctx: RenderContext, canvas: Canvas, paths: SkPath[], paints: Paint[], size: { x: number; y: number }) {
  for (const p of paints) {
    const sk = makePaint(ctx, p, size);
    if (!sk) continue;
    for (const path of paths) canvas.drawPath(path, sk);
    sk.delete();
  }
}

// ---------- Knoten zeichnen ----------

const RECT_FALLBACK = new Set<Node["type"]>(["frame", "component", "component-set", "instance", "section", "rectangle", "spec"]);
/** Grundformen, die der Renderer ohne Figma-Geometrie selbst zeichnet */
const OWN_SHAPES = new Set<Node["type"]>(["ellipse", "polygon", "star"]);

export interface DrawState extends TraversalState {
  depth: number;
  /** Knoten, dessen Ebenenunschärfe ausgelassen wird (Aufnahme für die progressive Unschärfe) */
  skipBlur?: Node;
  /** geerbte Modes an Ebenen (ohne Angabe: aus den Vorfahren im Dokument) */
  modes?: ModeSelection;
  /** Maßstab der Vorfahren relativ zur obersten gezeichneten Ebene (nur für Detailstufen, ohne Angabe 1) */
  lodScale?: number;
}

export function drawNode(ctx: RenderContext, canvas: Canvas, rawNode: Node, state: DrawState): void {
  const o = openNode(ctx, canvas, rawNode, state);
  if (!o) return;
  if (o.list) drawChildren(ctx, canvas, o.list, o.childState!);
  closeNode(ctx, canvas, o);
}

/**
 * Wie `drawNode`, aber unterbrechbar (Strang AG): gibt vor jedem Kind ab (`yield`). Beschnitt, Ebenen und Masken
 * bleiben dabei offen auf der Leinwand stehen – die Aufzeichnung (PictureRecorder) wartet einfach, bis es weitergeht;
 * nichts muss zwischen Portionen nachgebaut werden. Bricht der Aufrufer ab (`return()`), werden eigene Pfade
 * freigegeben; die halbe Aufzeichnung verwirft er selbst. Masken-Formen, progressive Unschärfe und die Umriss-Ansicht
 * zeichnen am Stück (wie `drawNode`).
 */
export function* drawNodeSteps(ctx: RenderContext, canvas: Canvas, rawNode: Node, state: DrawState): Generator<void, void> {
  const o = openNode(ctx, canvas, rawNode, state);
  if (!o) return;
  let closed = false;
  try {
    if (o.list) yield* drawChildrenSteps(ctx, canvas, o.list, o.childState!);
    closed = true;
    closeNode(ctx, canvas, o);
  } finally {
    if (!closed) o.boolGeo?.delete();
  }
}

/**
 * Wie `drawNodeSteps`, aber die Kinder zeichnet der Aufrufer (`kids`, Strang AI): Er bekommt sie in Zeichenreihenfolge
 * samt Zustand für die Kinder und kann sie z. B. aus Teilbildern abspielen (eigene `PictureRecorder` je Gruppe; die
 * Leinwand steht dabei wie bei `drawNode` mit Transformation, Ebene und Beschnitt des Knotens). Kinderlisten mit
 * Masken (die folgenden Geschwister liegen in einer gemeinsamen Ebene) zeichnet die Funktion selbst; ebenso Knoten,
 * die `openNode` schon ganz zeichnet (progressive Unschärfe, Umriss-Ansicht). Ergebnis: `true`, wenn `kids` lief.
 */
export function* drawNodeSplit(ctx: RenderContext, canvas: Canvas, rawNode: Node, state: DrawState, kids: (list: Node[], childState: DrawState) => Generator<void, void>): Generator<void, boolean> {
  const o = openNode(ctx, canvas, rawNode, state);
  if (!o) return false;
  let closed = false, used = false;
  try {
    if (o.list) {
      if (o.list.some((k) => k.isMask && k.visible)) yield* drawChildrenSteps(ctx, canvas, o.list, o.childState!);
      else { used = true; yield* kids(o.list, o.childState!); }
    }
    closed = true;
    closeNode(ctx, canvas, o);
  } finally {
    if (!closed) o.boolGeo?.delete();
  }
  return used;
}

/** Zustand eines geöffneten Knotens zwischen `openNode` und `closeNode` (Kinder dazwischen) */
interface OpenNode {
  node: Node;
  needsLayer: boolean;
  bars: boolean;
  fillGeo: SkPath[];
  boolGeo: SkPath | null;
  /** Kinder (Leinwand dafür gesichert und ggf. beschnitten) */
  list?: Node[];
  childState?: DrawState;
}

/**
 * Knoten bis vor die Kinder zeichnen (Transformation, Effekte, Ebene, Füllungen, Beschnitt der Kinder); `undefined`,
 * wenn er damit schon fertig ist (unsichtbar, entfällt in der Detailstufe, progressive Unschärfe, Umriss-Ansicht)
 */
function openNode(ctx: RenderContext, canvas: Canvas, rawNode: Node, state: DrawState): OpenNode | undefined {
  const { ck } = ctx;
  const resolvedRaw = resolveNode(rawNode, pathFor(rawNode, state), state.stack, ctx.doc);
  // Modes an Ebenen: geerbt (oberste Ebene: aus Seite und Vorfahren) plus die eigenen; Kinder erben sie
  const inherited = state.modes ?? inheritedModes(ctx.doc, rawNode.parentId);
  const modes = resolvedRaw.variableModes ? { ...inherited, ...resolvedRaw.variableModes } : inherited;
  if (state.modes !== modes) state = { ...state, modes };
  const resolved = withLayerModes(ctx, resolvedRaw, modes);
  const node = ctx.textHook && resolved.type === "text" ? ctx.textHook(resolved) : resolved;
  if (!node.visible || state.depth > 64) return undefined;
  const lod = ctx.lod;
  if (lod && state.depth > 0 && lodSkips(ctx, lod, node, state.lodScale ?? 1)) return undefined;

  // Progressive Ebenenunschärfe: Knoten ohne Unschärfe aufnehmen, dann in Stufen weichgezeichnet zeichnen
  const progressive = !ctx.outline && state.skipBlur !== rawNode
    ? node.effects.find((e): e is BlurEffect => e.visible && e.type === "layer-blur" && !!e.progressive && blurActive(e)) : undefined;
  if (progressive) {
    const rec = new ck.PictureRecorder();
    const rc = rec.beginRecording(ck.LTRBRect(-1e6, -1e6, 1e6, 1e6));
    drawNode(ctx, rc, rawNode, { ...state, skipBlur: rawNode });
    const pic = rec.finishRecordingAsPicture();
    rec.delete();
    drawProgressiveLayer(ck, canvas, pic, progressive, node.size, node.transform);
    pic.delete();
    return undefined;
  }
  ctx.stats.nodes++;

  canvas.save();
  canvas.concat(skMatrix(node.transform));

  const fillGeo = (node.derived?.fillGeometry ?? []).map((g) => geometryPath(ctx, g)).filter((p): p is SkPath => !!p);
  // Boolesche Verknüpfung ohne vorberechnete Geometrie: live aus den Kindern
  // (eine vorhandene, aber leere Geometrie – Figma bei auf 0 verkleinerten Symbolen – bleibt leer)
  const emptyGeo = !!node.derived?.fillGeometry?.length && node.derived.fillGeometry.every((g) => ctx.doc.paths[g.pathId] === "");
  const boolGeo = node.type === "boolean" && !fillGeo.length && !emptyGeo ? booleanPath(ctx, node) : null;
  if (boolGeo) fillGeo.push(boolGeo);
  if (ctx.outline) { drawOutline(ctx, canvas, node, rawNode, state, fillGeo, boolGeo); canvas.restore(); boolGeo?.delete(); return undefined; }
  type Shadow = Extract<Effect, { type: "drop-shadow" | "inner-shadow" }>;
  // Detailstufe: Schatten und Unschärfen unter etwa einem Gerätepixel entfallen (jede kostet eine eigene Ebene)
  const visible = node.effects.filter((e) => e.visible && !(lod && effectTiny(e, (state.lodScale ?? 1) * matrixScale(node.transform) * lod.scale, lod.effectPx)));
  const shadows = visible.filter((e): e is Shadow => e.type === "drop-shadow");
  const inner = visible.filter((e): e is Shadow => e.type === "inner-shadow");
  const layerBlur = state.skipBlur === rawNode ? undefined : visible.find((e): e is BlurEffect => e.type === "layer-blur");
  const bgBlur = visible.find((e): e is BlurEffect => e.type === "background-blur");
  const noise = visible.filter((e): e is NoiseEffect => e.type === "noise");
  const glass = visible.find((e): e is GlassEffect => e.type === "glass");
  const outline = inner.length || bgBlur || noise.length || glass ? nodeShape(ctx, node, fillGeo) : null;

  // Hintergrundunschärfe und Glas: was hinter der Form liegt, weichzeichnen (vor der eigenen Ebene, damit der Hintergrund sichtbar ist)
  if (bgBlur && outline && blurActive(bgBlur)) drawBackdropBlur(ck, canvas, outline, bgBlur, node.size);
  if (glass && outline) drawGlassBackdrop(ck, canvas, outline, glass, node.size);

  // Schatten mit Ausbreitung: aus der vergrößerten (bzw. verkleinerten) Form, unter der Ebene des Knotens.
  // Figma wendet die Ausbreitung nur bei Rechtecken, Ellipsen und Rahmen mit Füllung und „Clip content“ an.
  const spreadOk = shadowSpreadApplies(node);
  const geoShadows = spreadOk ? shadows.filter((s) => s.spread) : [];
  const fxShadows = shadows.filter((s) => !geoShadows.includes(s));
  if (geoShadows.length) {
    const base = nodeShape(ctx, node, fillGeo);
    if (base) {
      const p = new ck.Paint();
      p.setAlphaf(node.opacity);
      if (layerBlur && layerBlur.radius > 0) { const f = ck.ImageFilter.MakeBlur(layerBlur.radius / 2, layerBlur.radius / 2, ck.TileMode.Decal, null); p.setImageFilter(f); f.delete(); }
      canvas.saveLayer(p);
      p.delete();
      for (const s of geoShadows) drawShadowShape(ctx, canvas, base, s);
      canvas.restore();
      base.delete();
    }
  }

  // Ebene für Deckkraft, Mischmodus, Schatten und Ebenenunschärfe
  const needsLayer = node.opacity < 1 || (node.blendMode !== "normal" && node.blendMode !== "pass-through") || fxShadows.length > 0 || !!layerBlur;
  if (needsLayer) {
    const layerPaint = new ck.Paint();
    layerPaint.setAlphaf(node.opacity);
    layerPaint.setBlendMode(skBlend(ck, node.blendMode));
    const blur = layerBlur && layerBlur.radius > 0 ? ck.ImageFilter.MakeBlur(layerBlur.radius / 2, layerBlur.radius / 2, ck.TileMode.Decal, null) : null;
    // Jeder Schatten fällt vom Inhalt selbst (nicht von den anderen Schatten); alle liegen unter dem Inhalt
    let below: ImageFilter | null = null;
    for (const s of fxShadows) {
      const only = ck.ImageFilter.MakeDropShadowOnly(s.offset.x, s.offset.y, s.radius / 2, s.radius / 2, skColor(ck, s.color), blur);
      if (!below) below = only;
      else { const m: ImageFilter = ck.ImageFilter.MakeBlend(ck.BlendMode.SrcOver, below, only); below.delete(); only.delete(); below = m; }
    }
    const filter = below ? ck.ImageFilter.MakeBlend(ck.BlendMode.SrcOver, below, blur) : blur;
    if (below && blur) blur.delete();
    below?.delete();
    if (filter) { layerPaint.setImageFilter(filter); filter.delete(); }
    canvas.saveLayer(layerPaint);
    layerPaint.delete();
  }

  // Füllungen
  const bars = !!lod && node.type === "text" && !!node.derived?.text?.glyphs.length
    && largestFontSize(node.derived.text.glyphs) * (state.lodScale ?? 1) * matrixScale(node.transform) * lod.scale < lod.textPx;
  if (bars) {
    // Detailstufe: unlesbar kleiner Text als Balken je Zeile (gleiche Farbe, etwas durchscheinend)
    const path = textBars(ctx, node.derived!.text!.glyphs);
    fillPaths(ctx, canvas, [path], node.fills.map((p) => ({ ...p, opacity: p.opacity * TEXT_BAR_INK })), node.size);
    path.delete();
  } else if (node.type === "text" && node.derived?.text) {
    // Alle Glyphen zu einem Pfad zusammenfassen. Glyphen liegen in Em-Einheiten mit y nach oben
    // → skalieren, spiegeln, an die Grundlinie setzen.
    // Style Runs mit eigener Füllung: Glyphen nach Füllung gruppieren (Zuordnung über `char`)
    const runs = node.text?.runs?.filter((r) => r.fills);
    const groups = new Map<Paint[], typeof node.derived.text.glyphs>();
    for (const g of node.derived.text.glyphs) {
      const fills = (runs?.length && g.char !== undefined ? runs.find((r) => g.char! >= r.start && g.char! < r.end)?.fills : undefined) ?? node.fills;
      const list = groups.get(fills);
      if (list) list.push(g); else groups.set(fills, [g]);
    }
    for (const [fills, list] of groups) {
      const builder = new ck.PathBuilder();
      for (const g of list) {
        addGlyph(ctx, builder, g);
      }
      const textPath = builder.detachAndDelete();
      fillPaths(ctx, canvas, [textPath], fills, node.size);
      textPath.delete();
    }
  } else if (fillGeo.length) {
    fillPaths(ctx, canvas, fillGeo, node.fills, node.size);
  } else if (node.fills.length && (RECT_FALLBACK.has(node.type) || OWN_SHAPES.has(node.type))) {
    // Nur für Rahmen und Grundformen; Vektoren ohne Geometrie (z. B. reine Konturen) bekommen keine Ersatzfläche.
    const r = shapePath(ctx, node);
    if (r) { fillPaths(ctx, canvas, [r], node.fills, node.size); r.delete(); }
  }

  // Rauschen und Glas-Lichtsaum: über der Füllung
  if (outline) for (const n of noise) drawNoise(ck, canvas, outline, n);
  if (glass && outline) drawGlassLight(ck, canvas, outline, glass, node.size);

  // Innenschatten: über der Füllung, unter den Kindern
  if (inner.length && outline) drawInnerShadows(ctx, canvas, outline, inner, node.size, spreadOk);
  else if (inner.length) note(ctx, "inner-shadow");
  outline?.delete();

  // Kinder (mit Clipping); die Kinder einer booleschen Verknüpfung bilden nur deren Form
  const kids = node.type === "boolean" ? { list: [] as Node[], state, missingComponent: undefined } : expandChildren(ctx.doc, ctx.children, node, rawNode, state);
  if (kids.missingComponent) note(ctx, "instance-missing-component");
  const o: OpenNode = { node, needsLayer, bars, fillGeo, boolGeo };
  if (kids.list.length) {
    canvas.save();
    if (node.clipsContent) {
      const shape = fillGeo[0] ? undefined : shapePath(ctx, node);
      if (fillGeo[0]) canvas.clipPath(fillGeo[0], ck.ClipOp.Intersect, true);
      else if (shape) { canvas.clipPath(shape, ck.ClipOp.Intersect, true); shape.delete(); }
      else canvas.clipRect(ck.XYWHRect(0, 0, node.size.x, node.size.y), ck.ClipOp.Intersect, true);
    }
    // „Erstes oben“: umgekehrt zeichnen (nicht mit Masken, die gelten für die folgenden Geschwister)
    o.list = node.autoLayout?.reverseZIndex && !kids.list.some((k) => k.isMask) ? [...kids.list].reverse() : kids.list;
    o.childState = { ...kids.state, depth: state.depth + 1, modes: state.modes!, ...(lod ? { lodScale: (state.lodScale ?? 1) * matrixScale(node.transform) } : {}) };
  }
  return o;
}

/** Knoten nach den Kindern abschließen (Beschnitt der Kinder aufheben, Konturen, Ebene schließen) */
function closeNode(ctx: RenderContext, canvas: Canvas, o: OpenNode): void {
  const { ck } = ctx;
  const { node, needsLayer, bars, fillGeo, boolGeo } = o;
  if (o.list) canvas.restore();

  // Konturen: vorberechnete Umrisse werden gefüllt
  // Texte: Kontur immer aus den aktuellen Glyphen – Figmas Konturgeometrie veraltet, sobald der Text neu gesetzt wird
  if (node.stroke && node.type !== "text" && node.derived?.strokeGeometry?.length) {
    const strokeGeo = node.derived.strokeGeometry.map((g) => geometryPath(ctx, g)).filter((p): p is SkPath => !!p);
    fillPaths(ctx, canvas, strokeGeo, node.stroke.paints, node.size);
  } else if (node.stroke && node.stroke.paints.some((p) => p.visible) && node.type !== "text") {
    const shape = boolGeo ? boolGeo.copy() : shapePath(ctx, node) ?? (fillGeo.length ? nodeShape(ctx, node, fillGeo) : null);
    // offene Linien und Pfade: Kontur immer mittig
    const open = node.type === "line" || (!!node.vector && vectorOpen(node.vector));
    const outline = (RECT_FALLBACK.has(node.type) ? sideStrokes(ctx, node, node.stroke) : null) ?? (shape ? strokeOutline(ctx, shape, open ? { ...node.stroke, align: "center" } : node.stroke) : null);
    if (outline) { fillPaths(ctx, canvas, [outline], node.stroke.paints, node.size); outline.delete(); }
    shape?.delete();
  } else if (node.stroke && node.type === "text" && !bars && node.stroke.paints.some((p) => p.visible) && node.stroke.weight > 0) {
    // Text-Kontur: um die Glyphen, überlappende Konturen der Schrift vorher vereinigt (sonst Linien im Buchstaben)
    const glyphs = outlinePath(ctx, node);
    const empty = new ck.PathBuilder().detachAndDelete();
    const shape = glyphs ? ck.Path.MakeFromOp(glyphs, empty, ck.PathOp.Union) ?? glyphs.copy() : null;
    empty.delete();
    glyphs?.delete();
    const outline = shape ? strokeOutline(ctx, shape, node.stroke) : null;
    if (outline) { fillPaths(ctx, canvas, [outline], node.stroke.paints, node.size); outline.delete(); }
    shape?.delete();
  }

  if (needsLayer) canvas.restore();
  canvas.restore();
  boolGeo?.delete();
}

const OUTLINE_INK: Color = { r: 0.12, g: 0.12, b: 0.12, a: 1 };

/** Umriss-Ansicht: Haarlinie um die Form (immer 1 Gerätepixel), Texte als schwarze Glyphen, dann die Kinder */
function drawOutline(ctx: RenderContext, canvas: Canvas, node: Node, rawNode: Node, state: DrawState, fillGeo: SkPath[], boolGeo: SkPath | null) {
  const { ck } = ctx;
  const paint = new ck.Paint();
  paint.setAntiAlias(true);
  paint.setColor(skColor(ck, OUTLINE_INK));
  if (node.type === "text" && node.derived?.text) {
    paint.setStyle(ck.PaintStyle.Fill);
    const builder = new ck.PathBuilder();
    for (const g of node.derived.text.glyphs) {
      addGlyph(ctx, builder, g);
    }
    const p = builder.detachAndDelete();
    canvas.drawPath(p, paint);
    p.delete();
  } else if (node.type !== "group" && node.type !== "boolean") {
    paint.setStyle(ck.PaintStyle.Stroke);
    paint.setStrokeWidth(0);
    const shape = boolGeo ? boolGeo.copy() : shapePath(ctx, node) ?? nodeShape(ctx, node, fillGeo);
    if (shape) { canvas.drawPath(shape, paint); shape.delete(); }
    else for (const g of node.derived?.strokeGeometry ?? []) { const p = geometryPath(ctx, g); if (p) canvas.drawPath(p, paint); }
  } else if (node.type === "boolean" && boolGeo) {
    paint.setStyle(ck.PaintStyle.Stroke);
    paint.setStrokeWidth(0);
    canvas.drawPath(boolGeo, paint);
  }
  paint.delete();
  const kids = node.type === "boolean" ? { list: [] as Node[], state } : expandChildren(ctx.doc, ctx.children, node, rawNode, state);
  if (kids.list.length) drawChildren(ctx, canvas, kids.list, { ...kids.state, depth: state.depth + 1, ...(state.modes ? { modes: state.modes } : {}) });
}

/** Umriss eines Knotens (Füllgeometrie oder Grundform); der Aufrufer gibt den Pfad frei */
function nodeShape(ctx: RenderContext, node: Node, fillGeo: SkPath[]): SkPath | null {
  if (fillGeo.length) {
    const b = new ctx.ck.PathBuilder();
    for (const p of fillGeo) b.addPath(p);
    return b.detachAndDelete();
  }
  return RECT_FALLBACK.has(node.type) || OWN_SHAPES.has(node.type) ? shapePath(ctx, node) : null;
}

/** Form um `spread` wachsen lassen (> 0) oder schrumpfen (< 0); Ecken runden mit. Der Aufrufer gibt frei. */
export function spreadPath(ctx: RenderContext, shape: SkPath, spread: number): SkPath {
  const { ck } = ctx;
  if (!spread) return shape.copy();
  const ring = shape.makeStroked({ width: Math.abs(spread) * 2, join: ck.StrokeJoin.Round, cap: ck.StrokeCap.Round });
  if (!ring) return shape.copy();
  const out = ck.Path.MakeFromOp(shape, ring, spread > 0 ? ck.PathOp.Union : ck.PathOp.Difference);
  ring.delete();
  return out ?? shape.copy();
}

/** Schlagschatten aus der Form (mit Ausbreitung) zeichnen */
function drawShadowShape(ctx: RenderContext, canvas: Canvas, shape: SkPath, s: Extract<Effect, { type: "drop-shadow" | "inner-shadow" }>) {
  const { ck } = ctx;
  const path = spreadPath(ctx, shape, s.spread);
  const paint = new ck.Paint();
  paint.setAntiAlias(true);
  paint.setColor(skColor(ck, s.color));
  paint.setBlendMode(skBlend(ck, s.blendMode));
  if (s.radius > 0) { const mf = ck.MaskFilter.MakeBlur(ck.BlurStyle.Normal, s.radius / 2, false); paint.setMaskFilter(mf); mf.delete(); }
  canvas.save();
  canvas.translate(s.offset.x, s.offset.y);
  canvas.drawPath(path, paint);
  canvas.restore();
  paint.delete();
  path.delete();
}

/** Innenschatten: Ring um die versetzte (bei Ausbreitung verkleinerte) Form weichzeichnen und auf die Form beschneiden */
function drawInnerShadows(ctx: RenderContext, canvas: Canvas, shape: SkPath, list: Extract<Effect, { type: "drop-shadow" | "inner-shadow" }>[], size: { x: number; y: number }, spreadOk: boolean) {
  const { ck } = ctx;
  canvas.save();
  canvas.clipPath(shape, ck.ClipOp.Intersect, true);
  for (const s of list) {
    const pad = s.radius * 2 + Math.abs(s.offset.x) + Math.abs(s.offset.y) + Math.abs(s.spread) + 10;
    const b = new ck.PathBuilder();
    b.addRect(ck.XYWHRect(-pad, -pad, size.x + pad * 2, size.y + pad * 2));
    const hole = spreadPath(ctx, shape, spreadOk ? -s.spread : 0);
    b.addPath(hole, 1, 0, s.offset.x, 0, 1, s.offset.y, 0, 0, 1);
    hole.delete();
    b.setFillType(ck.FillType.EvenOdd);
    const ring = b.detachAndDelete();
    const paint = new ck.Paint();
    paint.setAntiAlias(true);
    paint.setColor(skColor(ck, s.color));
    paint.setBlendMode(skBlend(ck, s.blendMode));
    if (s.radius > 0) { const mf = ck.MaskFilter.MakeBlur(ck.BlurStyle.Normal, s.radius / 2, false); paint.setMaskFilter(mf); mf.delete(); }
    canvas.drawPath(ring, paint);
    paint.delete();
    ring.delete();
  }
  canvas.restore();
}

const OPAQUE: Paint = { type: "solid", color: { r: 0, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: "normal" };

/** Masken-Ebene zum Zeichnen: Kontur-Masken zählen nur mit ihrer Form (deckend gefüllt, ohne Kontur und Effekte) */
function maskShape(n: Node): Node {
  if (n.maskType !== "outline") return { ...n, isMask: false };
  const { stroke: _s, ...rest } = n;
  return { ...rest, isMask: false, opacity: 1, fills: [OPAQUE], effects: [] };
}

function drawChildren(ctx: RenderContext, canvas: Canvas, list: Node[], state: DrawState) {
  for (let i = 0; i < list.length; i++) {
    const child = list[i]!;
    // Detailstufe: eine winzige Maske beschneidet die folgenden Geschwister auf (fast) nichts
    if (child.isMask && child.visible && ctx.lod && lodSkips(ctx, ctx.lod, child, state.lodScale ?? 1)) return;
    if (child.isMask && child.visible) {
      // Maske: nachfolgende Geschwister in eine Ebene, dann mit der Maske (DstIn) verrechnen.
      canvas.saveLayer();
      drawChildren(ctx, canvas, list.slice(i + 1), state);
      applyMask(ctx, canvas, child, state);
      return;
    }
    drawNode(ctx, canvas, child, state);
  }
}

/** wie `drawChildren`, unterbrechbar (siehe `drawNodeSteps`): vor jedem Kind eine Abgabe */
function* drawChildrenSteps(ctx: RenderContext, canvas: Canvas, list: Node[], state: DrawState): Generator<void, void> {
  for (let i = 0; i < list.length; i++) {
    const child = list[i]!;
    yield;
    if (child.isMask && child.visible && ctx.lod && lodSkips(ctx, ctx.lod, child, state.lodScale ?? 1)) return;
    if (child.isMask && child.visible) {
      canvas.saveLayer();
      yield* drawChildrenSteps(ctx, canvas, list.slice(i + 1), state);
      applyMask(ctx, canvas, child, state);
      return;
    }
    yield* drawNodeSteps(ctx, canvas, child, state);
  }
}

/** Maske über die Ebene der folgenden Geschwister legen (DstIn) und die Ebene schließen */
function applyMask(ctx: RenderContext, canvas: Canvas, child: Node, state: DrawState) {
  const { ck } = ctx;
  const maskPaint = new ck.Paint();
  maskPaint.setBlendMode(ck.BlendMode.DstIn);
  // Luminanz: Helligkeit der Maske wird zur Deckkraft
  const luma = child.maskType === "luminance" ? ck.ColorFilter.MakeLuma() : undefined;
  if (luma) maskPaint.setColorFilter(luma);
  canvas.saveLayer(maskPaint);
  drawNode(ctx, canvas, maskShape(child), state);
  canvas.restore();
  luma?.delete();
  maskPaint.delete();
  canvas.restore();
}

// ---------- Einstieg ----------

export interface Bounds { x: number; y: number; width: number; height: number }

/** Begrenzungsrahmen der direkten Kinder einer Seite (achsenparallel, ohne Effekte). */
export function pageBounds(ctx: RenderContext, pageId: NodeId): Bounds {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const n of ctx.children.get(pageId) ?? []) {
    if (!n.visible) continue;
    const [a, b, c, d, e, f] = n.transform;
    for (const [px, py] of [[0, 0], [n.size.x, 0], [0, n.size.y], [n.size.x, n.size.y]] as const) {
      const X = a * px + c * py + e, Y = b * px + d * py + f;
      x0 = Math.min(x0, X); y0 = Math.min(y0, Y); x1 = Math.max(x1, X); y1 = Math.max(y1, Y);
    }
  }
  return Number.isFinite(x0) ? { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } : { x: 0, y: 0, width: 1, height: 1 };
}

export function pageBackground(node: Node): Color {
  return node.background ?? { r: 0.96, g: 0.96, b: 0.96, a: 1 };
}

/**
 * Rendert einen Ausschnitt in Dokumentkoordinaten (Seite) oder einen einzelnen Knoten als PNG.
 */
export function renderToPng(ctx: RenderContext, opts: { pageId: NodeId; region: Bounds; scale: number; nodeId?: NodeId; nodeTransform?: Matrix; background?: Color | null; format?: "png" | "jpg"; quality?: number }): Uint8Array {
  const { ck } = ctx;
  const surface = drawRegion(ctx, opts);
  const img = surface.makeImageSnapshot();
  const png = opts.format === "jpg" ? img.encodeToBytes(ck.ImageFormat.JPEG, opts.quality ?? 90) : img.encodeToBytes();
  img.delete();
  surface.delete();
  if (!png) throw new Error("PNG-Kodierung fehlgeschlagen");
  return png;
}

/** Wie renderToPng, aber als RGBA-Pixel (nicht vormultipliziert, sRGB) – für den Video-Export (Welle 16.6) */
export function renderToRgba(ctx: RenderContext, opts: { pageId: NodeId; region: Bounds; scale: number; nodeId?: NodeId; nodeTransform?: Matrix; background?: Color | null }): { width: number; height: number; data: Uint8Array } {
  const { ck } = ctx;
  const surface = drawRegion(ctx, opts);
  const width = surface.width(), height = surface.height();
  const img = surface.makeImageSnapshot();
  const px = img.readPixels(0, 0, { width, height, colorType: ck.ColorType.RGBA_8888, alphaType: ck.AlphaType.Unpremul, colorSpace: ck.ColorSpace.SRGB });
  img.delete();
  surface.delete();
  if (!px || !(px instanceof Uint8Array)) throw new Error("Pixel konnten nicht gelesen werden");
  return { width, height, data: px };
}

/** Ausschnitt bzw. Knoten auf eine neue Fläche zeichnen (Aufrufer gibt sie frei) */
function drawRegion(ctx: RenderContext, opts: { pageId: NodeId; region: Bounds; scale: number; nodeId?: NodeId; nodeTransform?: Matrix; background?: Color | null; format?: "png" | "jpg" }) {
  const { ck, doc } = ctx;
  const w = Math.max(1, Math.round(opts.region.width * opts.scale));
  const h = Math.max(1, Math.round(opts.region.height * opts.scale));
  const surface = ck.MakeSurface(w, h);
  if (!surface) throw new Error(`Surface ${w}×${h} konnte nicht erzeugt werden`);
  const canvas = surface.getCanvas();
  const page = doc.nodes[opts.pageId];
  if (!page) { surface.delete(); throw new Error(`Seite ${opts.pageId} nicht gefunden`); }
  // JPG kennt keine Transparenz: ohne Hintergrund weiß
  const bg0 = opts.background === undefined ? pageBackground(page) : opts.background;
  const bg = opts.format === "jpg" && !bg0 ? { r: 1, g: 1, b: 1, a: 1 } : bg0;
  canvas.clear(bg ? skColor(ck, bg) : ck.TRANSPARENT);
  canvas.scale(opts.scale, opts.scale);
  canvas.translate(-opts.region.x, -opts.region.y);

  if (opts.nodeId) {
    const target = doc.nodes[opts.nodeId];
    if (!target) { surface.delete(); throw new Error(`Knoten ${opts.nodeId} nicht gefunden`); }
    // nodeTransform: Drehung/Spiegelung der Ebene mitrendern (Export wie auf der Fläche), sonst lokal
    drawNode(ctx, canvas, { ...target, transform: opts.nodeTransform ?? [1, 0, 0, 1, 0, 0] }, { ...ROOT_STATE, depth: 0 });
  } else {
    drawChildren(ctx, canvas, ctx.children.get(opts.pageId) ?? [], { ...ROOT_STATE, depth: 0 });
  }
  surface.flush();
  return surface;
}

/** Startzustand für drawNode auf oberster Ebene. */
export const ROOT_DRAW_STATE: DrawState = { ...ROOT_STATE, depth: 0 };

/** Polygon- und Sternpfad (jetzt im Modell, hier für bestehende Aufrufer) */
export { polygonSvg } from "@moqli/model";
