/**
 * Code-Erzeugung aus Moqli-Knoten: CSS-Eigenschaften (Inspect), React + Tailwind, React + CSS.
 * Wird im Browser (Dev Mode) und auf dem Server (MCP `generate_code`) genutzt.
 *
 * Variablen werden zu CSS-Custom-Properties mit Rückfallwert: var(--global-color-grey-14, #242424).
 * Der Name stammt aus der Code-Syntax (WEB) der Variable oder aus ihrem Namen.
 */
import {
  adaptiveTarget, buildChildIndex, foldAscii, defaultModes, resolveVariableAny, mediaOptions, type PaintMedia, hasArc, ownShapeSvg, componentPropDefs, componentPropValues, overrideKey, parseVariantName, resolveTree, SIZE_CLASSES, strokeSides, swapInstance, safeSide, type CodeLayer, type ComponentPropDef, type Color, type ColorProfile, type Effect, type GridTrack, type MoqliDocument, type Node, type NumberField, type Paint, type ResolvedNode, type Variable,
} from "@moqli/model";

export type CssProps = Record<string, string>;

const px = (n: number) => `${Math.round(n * 100) / 100}px`;
const round = (n: number, d = 2) => String(Math.round(n * 10 ** d) / 10 ** d);

/** CSS-Farbe; in Dateien mit Farbprofil Display P3 als `color(display-p3 r g b / a)` (Werte gelten dort als P3) */
export function colorToCss(c: Color, alpha = 1, profile?: ColorProfile): string {
  const a = c.a * alpha;
  if (profile === "display-p3") {
    const n = (v: number) => round(Math.min(1, Math.max(0, v)), 4);
    return `color(display-p3 ${n(c.r)} ${n(c.g)} ${n(c.b)}${a >= 0.999 ? "" : ` / ${round(a)}`})`;
  }
  const to = (v: number) => Math.round(v * 255);
  if (a >= 0.999) return `#${[c.r, c.g, c.b].map((v) => to(v).toString(16).padStart(2, "0")).join("")}`;
  return `rgba(${to(c.r)}, ${to(c.g)}, ${to(c.b)}, ${round(a)})`;
}

export function variableCssName(v: Variable): string {
  const web = v.codeSyntax?.["WEB"];
  const raw = web ? web.replace(/^var\((--[^,)]+).*$/, "$1") : v.name;
  if (raw.startsWith("--")) return raw;
  return "--" + foldAscii(raw).replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, "").toLowerCase();
}

function paintToCss(doc: MoqliDocument, p: Paint, width = 0): string | undefined {
  if (!p.visible) return undefined;
  switch (p.type) {
    case "solid": {
      const value = colorToCss(p.color, p.opacity, doc.colorProfile);
      const v = p.variable ? doc.variables[p.variable.variableId] : undefined;
      return v ? `var(${variableCssName(v)}, ${value})` : value;
    }
    case "linear-gradient": {
      // Richtung aus dem Gradientenvektor im normierten Raum
      const t = p.transform;
      const sx = t[0] * 0 + t[2] * 0.5 + t[4], sy = t[1] * 0 + t[3] * 0.5 + t[5];
      const ex = t[0] * 1 + t[2] * 0.5 + t[4], ey = t[1] * 1 + t[3] * 0.5 + t[5];
      const angle = (Math.atan2(ey - sy, ex - sx) * 180) / Math.PI + 90;
      return `linear-gradient(${round(angle, 1)}deg, ${p.stops.map((s) => `${colorToCss(s.color, p.opacity, doc.colorProfile)} ${round(s.position * 100, 1)}%`).join(", ")})`;
    }
    case "radial-gradient": case "diamond-gradient":
      return `radial-gradient(${p.stops.map((s) => `${colorToCss(s.color, p.opacity, doc.colorProfile)} ${round(s.position * 100, 1)}%`).join(", ")})`;
    case "angular-gradient":
      return `conic-gradient(${p.stops.map((s) => `${colorToCss(s.color, p.opacity, doc.colorProfile)} ${round(s.position * 360, 1)}deg`).join(", ")})`;
    case "image":
      return `url(/assets/${p.imageHash}) center / ${p.scaleMode === "fit" ? "contain" : p.scaleMode === "tile" ? "auto" : "cover"} no-repeat`;
    case "pattern": {
      // Zelle des Musters als SVG im Daten-URL, wiederholt; Sechsecke stecken schon in der Zelle
      const cell = patternCellSvg(doc, p);
      if (!cell) return undefined;
      // einfache Anführungszeichen und ohne „_“ (Tailwind macht daraus Leerzeichen), damit es auch in className passt
      return `url('data:image/svg+xml,${encodeURIComponent(cell.svg).replace(/'/g, "%27").replace(/_/g, "%5F")}') ${round(cell.offsetX(width), 2)}px 0 / ${round(cell.w, 2)}px ${round(cell.h, 2)}px repeat`;
    }
  }
}

/** Bildanpassungen → CSS-Filter (Näherung; Lichter/Tiefen entfallen) */
export function imageFilterCss(f: import("@moqli/model").ImageFilters): string | undefined {
  const parts: string[] = [];
  if (f.exposure) parts.push(`brightness(${round(Math.pow(2, f.exposure * 1.5), 3)})`);
  if (f.contrast) parts.push(`contrast(${round(1 + f.contrast * (f.contrast > 0 ? 1 : 0.7), 3)})`);
  if (f.saturation) parts.push(`saturate(${round(1 + f.saturation, 3)})`);
  if (f.temperature) parts.push(f.temperature > 0 ? `sepia(${round(f.temperature * 0.3, 3)})` : `hue-rotate(${round(f.temperature * 15, 1)}deg)`);
  if (f.tint) parts.push(`hue-rotate(${round(-f.tint * 10, 1)}deg)`);
  return parts.length ? parts.join(" ") : undefined;
}

/** Maske für progressive Unschärfe: vom Start (Deckkraft Startradius/Radius) zum Ende (voll) */
export function progressiveMask(p: { startRadius: number; start: { x: number; y: number }; end: { x: number; y: number } }, radius: number): string {
  const angle = (Math.atan2(p.end.y - p.start.y, p.end.x - p.start.x) * 180) / Math.PI + 90;
  // Lage von Start und Ende entlang der Verlaufsachse (Einheitsquadrat, Näherung)
  const dx = Math.sin((angle * Math.PI) / 180), dy = -Math.cos((angle * Math.PI) / 180);
  const half = (Math.abs(dx) + Math.abs(dy)) / 2;
  const pos = (q: { x: number; y: number }) => round((((q.x - 0.5) * dx + (q.y - 0.5) * dy) / (2 * half) + 0.5) * 100, 1);
  const a0 = radius > 0 ? round(Math.min(1, p.startRadius / radius), 3) : 1;
  return `linear-gradient(${round(angle, 1)}deg, rgba(0, 0, 0, ${a0}) ${pos(p.start)}%, #000 ${pos(p.end)}%)`;
}

function effectsToCss(es: Effect[], profile?: ColorProfile): CssProps {
  const out: CssProps = {};
  const shadows = es.filter((e) => e.visible && (e.type === "drop-shadow" || e.type === "inner-shadow")) as Extract<Effect, { type: "drop-shadow" | "inner-shadow" }>[];
  if (shadows.length) out["box-shadow"] = shadows.map((s) => `${s.type === "inner-shadow" ? "inset " : ""}${px(s.offset.x)} ${px(s.offset.y)} ${px(s.radius)} ${px(s.spread)} ${colorToCss(s.color, 1, profile)}`).join(", ");
  const blur = es.find((e) => e.visible && e.type === "layer-blur");
  // Progressive Ebenenunschärfe: CSS kann keinen Verlauf im Filter → mittlerer Radius
  if (blur && blur.type === "layer-blur") out["filter"] = `blur(${px((blur.progressive ? (blur.radius + blur.progressive.startRadius) / 2 : blur.radius) / 2)})`;
  const bg = es.find((e) => e.visible && e.type === "background-blur");
  if (bg && bg.type === "background-blur") {
    out["backdrop-filter"] = `blur(${px(bg.radius / 2)})`;
    // Progressive Hintergrundunschärfe: volle Unschärfe, über eine Maske vom Start- zum Endpunkt eingeblendet
    if (bg.progressive) out["mask-image"] = progressiveMask(bg.progressive, bg.radius);
  }
  const glass = es.find((e) => e.visible && e.type === "glass");
  if (glass && glass.type === "glass") {
    // Glas (Näherung): Milchglas über backdrop-filter, Lichtsaum als innerer Schatten aus der Lichtrichtung
    const a = (glass.lightAngle * Math.PI) / 180, d = Math.max(1, glass.depth / 10);
    out["backdrop-filter"] = [out["backdrop-filter"], `blur(${px(glass.frost / 2)})`, glass.refraction ? `saturate(${round(1 + glass.refraction * 0.6, 2)})` : ""].filter(Boolean).join(" ");
    const ox = Math.cos(a) * d, oy = -Math.sin(a) * d;
    const rim = `inset ${px(ox)} ${px(oy)} ${px(d)} rgba(255, 255, 255, ${round(glass.lightIntensity * 0.8, 2)}), inset ${px(-ox)} ${px(-oy)} ${px(d)} rgba(255, 255, 255, ${round(glass.lightIntensity * 0.3, 2)})`;
    out["box-shadow"] = out["box-shadow"] ? `${out["box-shadow"]}, ${rim}` : rim;
  }
  return out;
}

/** Pixelwert, bei gebundener Zahlen-Variable als var(--name, Wert) */
type Bound = (field: NumberField, value: number) => string;
function boundPx(doc: MoqliDocument, n: Node): Bound {
  return (field, value) => {
    const id = n.bindings?.[field];
    const v = id ? doc.variables[id] : undefined;
    return v ? `var(${variableCssName(v)}, ${px(value)})` : px(value);
  };
}

function paddingCss(css: CssProps, p: { top: number; right: number; bottom: number; left: number }, b: Bound = (_f, v) => px(v)) {
  if (!(p.top || p.right || p.bottom || p.left)) return;
  const t = b("paddingTop", p.top), r = b("paddingRight", p.right), bo = b("paddingBottom", p.bottom), l = b("paddingLeft", p.left);
  css["padding"] = t === bo && l === r ? (t === l ? t : `${t} ${l}`) : `${t} ${r} ${bo} ${l}`;
}

/** Grid-Spuren als CSS („repeat(3, 1fr)“, „120px 1fr auto“) */
function tracksCss(list: GridTrack[]): string {
  const one = (t: GridTrack) => (t.sizing === "fixed" ? px(t.value) : t.sizing === "hug" ? "auto" : `${round(t.value || 1, 2)}fr`);
  const parts = list.map(one);
  return parts.length > 1 && parts.every((x) => x === parts[0]) ? `repeat(${parts.length}, ${parts[0]})` : parts.join(" ");
}

const CONTAINERS = new Set<Node["type"]>(["frame", "group", "component", "component-set", "instance", "section"]);

export interface CssContext { parent?: Node; isRoot?: boolean }

/** CSS-Eigenschaften eines (aufgelösten) Knotens. */
export function nodeToCss(doc: MoqliDocument, n: Node, ctx: CssContext = {}): CssProps {
  const css: CssProps = {};
  const bp = boundPx(doc, n);
  const inFlow = (!!ctx.parent?.autoLayout || !!ctx.parent?.grid) && !n.layoutChild?.absolute;
  const al = n.autoLayout;

  // Position und Größe
  if (!ctx.isRoot && !inFlow) {
    css["position"] = "absolute";
    css["left"] = px(n.transform[4]);
    css["top"] = px(n.transform[5]);
  } else if (ctx.isRoot || al || CONTAINERS.has(n.type)) css["position"] = "relative"; // Bezugsrahmen für absolute Kinder

  const parentDir = ctx.parent?.autoLayout?.direction;
  const fillPrimary = inFlow && (n.layoutChild?.grow ?? 0) > 0;
  const fillCounter = inFlow && n.layoutChild?.alignSelf === "stretch";
  const hugW = al && ((al.direction === "horizontal" && al.primarySizing === "hug") || (al.direction === "vertical" && al.counterSizing === "hug"));
  const hugH = al && ((al.direction === "vertical" && al.primarySizing === "hug") || (al.direction === "horizontal" && al.counterSizing === "hug"));
  const textAutoW = n.text?.autoResize === "width-and-height";
  const textAutoH = textAutoW || n.text?.autoResize === "height";

  const fillW = (parentDir === "horizontal" && fillPrimary) || (parentDir === "vertical" && fillCounter);
  const fillH = (parentDir === "vertical" && fillPrimary) || (parentDir === "horizontal" && fillCounter);
  if (fillW) { if (parentDir === "horizontal") css["flex"] = "1 0 0"; else css["align-self"] = "stretch"; }
  else if (!hugW && !textAutoW) css["width"] = bp("width", n.size.x);
  if (fillH) { if (parentDir === "vertical") css["flex"] = "1 0 0"; else css["align-self"] = "stretch"; }
  else if (!hugH && !textAutoH) css["height"] = bp("height", n.size.y);
  // Mindest- und Höchstmaße (wirken bei Inhalt bzw. Füllen)
  const lim = n.sizeLimits;
  if (lim?.minWidth) css["min-width"] = px(lim.minWidth);
  if (lim?.maxWidth) css["max-width"] = px(lim.maxWidth);
  if (lim?.minHeight) css["min-height"] = px(lim.minHeight);
  if (lim?.maxHeight) css["max-height"] = px(lim.maxHeight);

  const rot = Math.atan2(n.transform[1], n.transform[0]);
  if (Math.abs(rot) > 1e-3) css["transform"] = `rotate(${round((rot * 180) / Math.PI, 2)}deg)`;
  // Constraints absoluter Ebenen: „links und rechts“ bzw. „oben und unten“ wachsen mit dem Elternrahmen, „rechts“ bleibt rechts
  const pr = ctx.parent;
  const cons = n.constraints;
  if (css["position"] === "absolute" && pr && cons && Math.abs(rot) <= 1e-3) {
    const axis = (c: string, start: "left" | "top", end: "right" | "bottom", size: "width" | "height", pos: number, own: number, total: number) => {
      const rest = total - pos - own;
      if (c === "stretch") { css[end] = px(rest); delete css[size]; }
      else if (c === "end") { css[end] = px(rest); delete css[start]; }
      else if (c === "center") css[start] = `calc(50% - ${px(total / 2 - pos)})`;
      else if (c === "scale" && total > 0) { css[start] = `${round((pos / total) * 100, 3)}%`; css[size] = `${round((own / total) * 100, 3)}%`; }
    };
    axis(cons.horizontal, "left", "right", "width", n.transform[4], n.size.x, pr.size.x);
    axis(cons.vertical, "top", "bottom", "height", n.transform[5], n.size.y, pr.size.y);
  }

  // Auto Layout
  if (al) {
    css["display"] = "flex";
    css["flex-direction"] = al.direction === "horizontal" ? "row" : "column";
    if (al.wrap) css["flex-wrap"] = "wrap";
    const j = { start: "flex-start", center: "center", end: "flex-end", "space-between": "space-between" }[al.primaryAlign];
    const a = { start: "flex-start", center: "center", end: "flex-end", baseline: "baseline" }[al.counterAlign];
    if (j !== "flex-start") css["justify-content"] = j;
    css["align-items"] = a;
    if (al.spacing && al.primaryAlign !== "space-between") css["gap"] = al.wrap && al.counterSpacing !== undefined && al.counterSpacing !== al.spacing
      ? `${bp(al.direction === "horizontal" ? "counterSpacing" : "spacing", al.direction === "horizontal" ? al.counterSpacing : al.spacing)} ${bp(al.direction === "horizontal" ? "spacing" : "counterSpacing", al.direction === "horizontal" ? al.spacing : al.counterSpacing)}`
      : bp("spacing", al.spacing);
    // Safe Area als Innenabstand: auf dem Gerät env(safe-area-inset-*), in der Vorschau die Werte des Geräteprofils
    const sides: Record<string, string> = { paddingTop: "top", paddingRight: "right", paddingBottom: "bottom", paddingLeft: "left" };
    const safe = (k: "top" | "right" | "bottom" | "left") => safeSide(n.device, k);
    const nz = (k: "top" | "right" | "bottom" | "left") => (safe(k) ? al.padding[k] || 0.001 : al.padding[k]);
    paddingCss(css, n.device?.safePadding ? { top: nz("top"), right: nz("right"), bottom: nz("bottom"), left: nz("left") } : al.padding, n.device?.safePadding
      ? (f, v) => { const k = sides[f] as "top"; const base = bp(f, v < 0.01 ? 0 : v); return safe(k) ? `max(${base}, var(--moqli-safe-${k}, env(safe-area-inset-${k}, 0px)))` : base; }
      : bp);
  }

  // Grid Auto Layout
  const g = n.grid;
  if (g) {
    css["display"] = "grid";
    css["grid-template-columns"] = tracksCss(g.columns);
    css["grid-template-rows"] = tracksCss(g.rows);
    if (g.rowGap || g.columnGap) css["gap"] = g.rowGap === g.columnGap ? px(g.rowGap) : `${px(g.rowGap)} ${px(g.columnGap)}`;
    paddingCss(css, g.padding);
  }
  const cell = ctx.parent?.grid && inFlow ? n.gridChild : undefined;
  if (cell) {
    css["grid-row"] = cell.rowSpan && cell.rowSpan > 1 ? `${cell.row + 1} / span ${cell.rowSpan}` : String(cell.row + 1);
    css["grid-column"] = cell.columnSpan && cell.columnSpan > 1 ? `${cell.column + 1} / span ${cell.columnSpan}` : String(cell.column + 1);
    if (cell.horizontalAlign && cell.horizontalAlign !== "start") css["justify-self"] = cell.horizontalAlign;
    if (cell.verticalAlign && cell.verticalAlign !== "start") css["align-self"] = cell.verticalAlign;
  }

  // Erscheinung
  if (n.type === "text") {
    const solid = n.fills.find((f) => f.visible && f.type === "solid");
    if (solid) css["color"] = paintToCss(doc, solid)!;
    const s = n.text!.style;
    // Ersatzfamilie, falls die Schrift im Browser fehlt (sonst fällt er auf eine Serifenschrift zurück)
    css["font-family"] = `"${s.fontFamily}", ${/mono|code|courier|consol/i.test(s.fontFamily) ? "monospace" : /serif/i.test(s.fontFamily) && !/sans/i.test(s.fontFamily) ? "serif" : "sans-serif"}`;
    // an eine Text-Variable gebunden: als CSS-Variable mit der Familie als Rückfall
    const famVar = n.bindings?.fontFamily ? doc.variables[n.bindings.fontFamily] : undefined;
    if (famVar) css["font-family"] = `var(${variableCssName(famVar)}, ${css["font-family"]})`;
    css["font-size"] = bp("fontSize", s.fontSize);
    if (s.fontWeight && s.fontWeight !== 400) css["font-weight"] = String(s.fontWeight);
    if (/italic/i.test(s.fontStyle)) css["font-style"] = "italic";
    // Achsen variabler Schriften: Gewicht als font-weight, die übrigen als font-variation-settings
    if (s.fontVariations) {
      const { wght, ...rest } = s.fontVariations;
      if (wght !== undefined) css["font-weight"] = String(round(wght));
      const list = Object.entries(rest).map(([t, v]) => `"${t}" ${round(v, 2)}`);
      if (list.length) css["font-variation-settings"] = list.join(", ");
    }
    if (s.lineHeight.unit === "px") css["line-height"] = px(s.lineHeight.value);
    else if (s.lineHeight.unit === "percent") css["line-height"] = `${round(s.lineHeight.value)}%`;
    else if (s.lineHeight.value && s.lineHeight.value !== 1) css["line-height"] = `${round(1.2 * s.lineHeight.value)}`; // Näherung: natürliche Zeilenhöhe ≈ 1,2
    if (s.letterSpacing.value) css["letter-spacing"] = s.letterSpacing.unit === "px" ? px(s.letterSpacing.value) : `${round(s.letterSpacing.value / 100, 3)}em`;
    if (s.textAlign) css["text-align"] = s.textAlign;
    if (s.textCase) css["text-transform"] = { upper: "uppercase", lower: "lowercase", title: "capitalize" }[s.textCase];
    if (s.textDecoration) css["text-decoration"] = s.textDecoration === "underline" ? "underline" : "line-through";
    if (n.text!.autoResize === "truncate") { css["overflow"] = "hidden"; css["text-overflow"] = "ellipsis"; css["white-space"] = "nowrap"; }
  } else {
    const layers = [...n.fills].reverse().map((p) => paintToCss(doc, p, n.size.x)).filter((x): x is string => !!x);
    if (layers.length === 1 && !layers[0]!.includes("gradient") && !layers[0]!.startsWith("url")) css["background"] = layers[0]!;
    else if (layers.length) css["background"] = layers.join(", ");
    // Bildanpassungen als CSS-Filter (nur bei Formen ohne Kinder, sonst träfe der Filter auch den Inhalt)
    const img = n.fills.find((p) => p.visible && p.type === "image");
    if (img?.type === "image" && img.filters && (n.type === "rectangle" || n.type === "ellipse")) {
      const f = imageFilterCss(img.filters);
      if (f) css["filter"] = f;
    }
  }

  if (n.stroke && n.stroke.paints.some((p) => p.visible) && n.type !== "text") {
    const color = paintToCss(doc, n.stroke.paints.find((p) => p.visible)!) ?? "currentColor";
    const style = n.stroke.dashes?.length ? "dashed" : "solid";
    // Stärke je Seite (Figma „independent stroke weights“), z. B. nur eine Linie unten
    // bei Instanzen (auch getauschten) gelten die Angaben der Hauptkomponente, wenn die Instanz selbst keine hat
    const sd = strokeSides(n, doc);
    const [t, r, b, l] = sd ? [sd.top, sd.right, sd.bottom, sd.left] : [];
    if (t !== undefined && !(t === r && r === b && b === l)) {
      if (n.stroke.align === "inside" && !n.stroke.dashes?.length) {
        css["box-shadow"] = [t ? `inset 0 ${px(t)} 0 ${color}` : "", r ? `inset ${px(-r!)} 0 0 ${color}` : "", b ? `inset 0 ${px(-b!)} 0 ${color}` : "", l ? `inset ${px(l!)} 0 0 ${color}` : ""].filter(Boolean).join(", ");
      } else {
        css["border-style"] = style;
        css["border-color"] = color;
        css["border-width"] = [bp("strokeTop", t), bp("strokeRight", r!), bp("strokeBottom", b!), bp("strokeLeft", l!)].join(" ");
      }
    } else {
      // ringsum gleich: Bindung der Konturstärke; Seiten-Bindungen nur gemeinsam, wenn alle an derselben Variable hängen
      const nb = n.bindings;
      const sideBound = !nb?.strokeWeight && !!(nb?.strokeTop || nb?.strokeRight || nb?.strokeBottom || nb?.strokeLeft);
      const sameSides = sideBound && nb!.strokeRight === nb!.strokeTop && nb!.strokeBottom === nb!.strokeTop && nb!.strokeLeft === nb!.strokeTop;
      const w = t ?? n.stroke.weight;
      if (sideBound && !sameSides && !(n.stroke.align === "inside" && !n.stroke.dashes?.length)) {
        css["border-style"] = style;
        css["border-color"] = color;
        css["border-width"] = [bp("strokeTop", w), bp("strokeRight", w), bp("strokeBottom", w), bp("strokeLeft", w)].join(" ");
      } else {
        const wf: NumberField = sameSides ? "strokeTop" : "strokeWeight";
        if (n.stroke.align === "inside" && !n.stroke.dashes?.length) css["box-shadow"] = `inset 0 0 0 ${bp(wf, w)} ${color}`;
        else css["border"] = `${bp(wf, w)} ${style} ${color}`;
      }
    }
  }

  const r = n.cornerRadius;
  if (typeof r === "number" && r > 0) css["border-radius"] = n.type === "ellipse" ? "50%" : bp(n.bindings?.radius ? "radius" : "radiusTopLeft", r);
  else if (Array.isArray(r) && r.some((x) => x > 0)) css["border-radius"] = r.map((x, i) => bp((["radiusTopLeft", "radiusTopRight", "radiusBottomRight", "radiusBottomLeft"] as const)[i]!, x)).join(" ");
  else if (n.type === "ellipse") css["border-radius"] = "50%";

  if (n.opacity < 1) css["opacity"] = round(n.opacity);
  if (n.blendMode !== "normal" && n.blendMode !== "pass-through") css["mix-blend-mode"] = n.blendMode;
  if (n.clipsContent && n.type !== "text") css["overflow"] = "hidden";

  const fx = effectsToCss(n.effects, doc.colorProfile);
  if (fx["box-shadow"] && css["box-shadow"]) fx["box-shadow"] = `${css["box-shadow"]}, ${fx["box-shadow"]}`;
  Object.assign(css, fx);
  // Sichtbarkeit an Boolean-Variable gebunden (z. B. je Breakpoint): Token ist „none“ (aus) oder „initial“ (an → Rückfallwert)
  const vis = n.visibleVariable ? doc.variables[n.visibleVariable] : undefined;
  if (vis) css["display"] = `var(${variableCssName(vis)}, ${css["display"] ?? "block"})`;
  // Variablen-Mode an der Ebene: die Variablen, die sich im Mode ändern, als Custom Properties am Element (erben nach innen)
  if (n.variableModes) Object.assign(css, modeVarsCss(doc, n.variableModes));
  return css;
}

/** Variablen, die die Datei an Farben und Zahlenfeldern verwendet (je Dokument gemerkt) */
const usedVarCache = new WeakMap<MoqliDocument, string[]>();
function usedVariables(doc: MoqliDocument): string[] {
  let list = usedVarCache.get(doc);
  if (list) return list;
  const ids = new Set<string>();
  for (const n of Object.values(doc.nodes)) variablesUsedBy(n, ids);
  list = [...ids].filter((id) => doc.variables[id]).sort();
  usedVarCache.set(doc, list);
  return list;
}

/** Variablen, die ein Knoten an Farben (auch in Overrides) und gebundenen Feldern verwendet – wie `usedVariables` */
export function variablesUsedBy(n: Node, ids: Set<string>): Set<string> {
  const scan = (ps: Paint[] | undefined) => { for (const p of ps ?? []) if (p.type === "solid" && p.variable) ids.add(p.variable.variableId); };
  scan(n.fills); scan(n.stroke?.paints);
  for (const id of Object.values(n.bindings ?? {})) if (id) ids.add(id);
  for (const o of n.component?.overrides ?? []) { scan(o.props.fills); scan(o.props.stroke?.paints); }
  return ids;
}

/**
 * Teil-Dokument (Seitenpaket): die in der ganzen Datei verwendeten Variablen vorgeben (`variablesUsedBy` über alle
 * Knoten), damit Variablen-Modes an Ebenen dieselben Custom Properties ergeben wie auf dem ganzen Dokument.
 */
export function setUsedVariables(doc: MoqliDocument, ids: Iterable<string>): void {
  usedVarCache.set(doc, [...new Set(ids)].filter((id) => doc.variables[id]).sort());
}

/**
 * CSS-Custom-Properties für eine Mode-Auswahl an einer Ebene: jede verwendete Farb- oder Zahlen-Variable, deren
 * Wert im gewählten Mode vom Standard abweicht. Modes weiter außen (Vorfahren) werden dabei nicht kombiniert.
 */
export function modeVarsCss(doc: MoqliDocument, modes: Record<string, string>): CssProps {
  const out: CssProps = {};
  const base = defaultModes(doc);
  const chosen = { ...base, ...modes };
  for (const id of usedVariables(doc)) {
    const v = doc.variables[id]!;
    if (v.type !== "color" && v.type !== "number") continue;
    const a = resolveVariableAny(doc, id, base), b = resolveVariableAny(doc, id, chosen);
    if (b === undefined || JSON.stringify(a) === JSON.stringify(b)) continue;
    if (v.type === "color" && b && typeof b === "object" && "r" in b) out[variableCssName(v)] = colorToCss(b as Color, 1, doc.colorProfile);
    else if (v.type === "number" && typeof b === "number") out[variableCssName(v)] = px(b);
  }
  return out;
}

export const cssText = (css: CssProps, indent = ""): string => Object.entries(css).map(([k, v]) => `${indent}${k}: ${v};`).join("\n");

// ---------- Komponentennamen und Props ----------

/** Gültiger Bezeichner für JS und CSS: nur Buchstaben und Dezimalziffern (keine „①“ o. Ä.), nicht mit einer Ziffer vorn */
const pascal = (s: string) => {
  const p = s.replace(/[^\p{L}\p{Nd}]+/gu, " ").trim().split(/\s+/).filter(Boolean).map((w) => w[0]!.toUpperCase() + w.slice(1)).join("") || "Layer";
  return /^\p{Nd}/u.test(p) ? `L${p}` : p;
};
const camel = (s: string) => { const p = pascal(s); return p[0]!.toLowerCase() + p.slice(1); };
const RESERVED = new Set(["default", "class", "for", "key", "ref", "children", "style", "new", "delete", "function", "return", "var", "let", "const", "if", "else", "switch", "case", "in", "of", "do", "while", "this", "typeof", "void", "with", "yield", "enum", "import", "export", "extends", "super", "true", "false", "null"]);
/** Prop-Name aus einem Eigenschafts- oder Varianten-Namen: „Fällig zeigen“ → faelligZeigen, ohne Emojis */
export function propIdent(name: string): string {
  const folded = foldAscii(name.replace(/\p{No}/gu, " ")).replace(/[^A-Za-z0-9]+/g, " ");
  const id = camel(folded);
  return RESERVED.has(id) ? `${id}Prop` : id;
}
/** Komponentenname (ASCII, PascalCase) */
export function componentIdent(name: string): string {
  const p = propIdent(name);
  return p[0]!.toUpperCase() + p.slice(1);
}

/** Name und Varianten-Props einer Instanz, z. B. "Status=Fertig, Position=Middle" im Set "Step". */
export function componentInfo(doc: MoqliDocument, n: Node): { name: string; props: Record<string, string> } | undefined {
  if (!n.component) return undefined;
  const comp = doc.nodes[n.component.componentId];
  if (!comp) return undefined;
  const parent = comp.parentId ? doc.nodes[comp.parentId] : undefined;
  const isVariant = parent?.type === "component-set";
  const props: Record<string, string> = {};
  if (isVariant) for (const part of comp.name.split(",")) {
    const [k, v] = part.split("=").map((x) => x?.trim());
    if (k && v !== undefined) props[propIdent(k)] = v;
  }
  return { name: componentIdent(isVariant ? parent!.name : comp.name), props };
}

// ---------- Vektoren ----------

const positionOnly = (css: CssProps): CssProps =>
  Object.fromEntries(Object.entries(css).filter(([k]) => ["position", "left", "top", "flex", "align-self", "opacity", "transform"].includes(k)));

/** Vektor als Inline-SVG aus der vorberechneten Geometrie (Konturen sind bereits Flächen). */
export function vectorToSvg(doc: MoqliDocument, n: Node, className?: string): string {
  const w = Math.max(n.size.x, 0.01), h = Math.max(n.size.y, 0.01);
  const fill = n.fills.find((f) => f.visible && f.type === "solid");
  const stroke = n.stroke?.paints.find((f) => f.visible && f.type === "solid");
  const parts: string[] = [];
  const add = (geo: { pathId: string; windingRule: string }[] | undefined, paint: Paint | undefined) => {
    if (!geo || !paint) return;
    const color = paintToCss(doc, paint) ?? "currentColor";
    for (const g of geo) {
      const d = doc.paths[g.pathId];
      if (d) parts.push(`<path d="${d}" fill="${color}"${g.windingRule === "evenodd" ? ` fillRule="evenodd"` : ""} />`);
    }
  };
  add(n.derived?.fillGeometry, fill);
  add(n.derived?.strokeGeometry, stroke);
  // in Moqli gezeichnete Formen (Polygon, Stern, Bogen) ohne vorberechnete Geometrie: eigener Pfad
  const own = !n.derived?.fillGeometry?.length ? ownShapeSvg(n) : undefined;
  if (own) {
    const sw = n.stroke && stroke && !n.derived?.strokeGeometry?.length ? ` stroke="${paintToCss(doc, stroke) ?? "currentColor"}" strokeWidth="${round(n.stroke.weight)}"` : "";
    parts.push(`<path d="${own}" fill="${fill ? paintToCss(doc, fill) ?? "currentColor" : "none"}"${sw} />`);
  }
  const cls = className ? ` className="${className}"` : "";
  return `<svg${cls} width="${round(w)}" height="${round(h)}" viewBox="0 0 ${round(w)} ${round(h)}" fill="none" overflow="visible" aria-hidden="true">${parts.join("")}</svg>`;
}

import { textPathJsx } from "./textpath-code.ts";
import { a11yJsx, type A11yAnnotation } from "./a11y.ts";
import { patternCellSvg } from "./svg.ts";
import { motionCss, motionIdent } from "./motion-css.ts";

// ---------- React ----------

export interface ReactOptions {
  styling: "tailwind" | "css";
  /**
   * Importpfad der Lottie-Komponente (`MoqliLottie`, Projekt-Export). Ohne bleibt bei Lottie-Füllungen das Standbild;
   * Videos werden immer als <video> ausgegeben.
   */
  lottieImport?: string;
  /** "component": Instanzen als <Komponente …/>; "inline": Inhalt ausschreiben. */
  instances: "component" | "inline";
  componentName?: string;
  /** Verknüpfter Code je Komponenten- oder Komponentensatz-ID (Code-Links aus dem Roundtrip). */
  codeLinks?: Record<string, { component?: string | undefined; path?: string | undefined; props?: import("./code-connect.ts").PropMap | undefined }>;
  /** Barrierefreiheits-Annotationen je Adresse (Rolle, Name, Fokusreihenfolge …) */
  a11y?: Record<string, A11yAnnotation>;
  /** Dev-Mode-Notizen je Adresse – landen als Kommentar vor dem Element */
  notes?: Record<string, string[]>;
  /** Zusätzliche Attribute je Ebene (z. B. data-moqli für die Prototyp-Laufzeit) */
  attrs?: (r: ResolvedNode) => Record<string, string> | undefined;
  /** Importpfad der Code-Ebenen-Komponenten (Standard `./code/<Name>`) */
  codeImport?: (name: string) => string;
  /** Importpfad erzeugter Komponenten (Standard `./components/<Name>`, mit TODO-Hinweis) */
  componentImport?: (name: string) => string;
  /** Gemeinsame Klassennamen über mehrere Aufrufe (Varianten einer Komponente in einem CSS-Modul) */
  classes?: Map<string, number>;
  /** Eigenschaften einer Komponente im eigenen Code: Text als JS-Ausdruck, Sichtbarkeit als Bedingung, Slot-Inhalt */
  props?: (r: ResolvedNode) => { text?: string; visible?: string; slot?: string; swap?: string; /** verschachtelte Instanz mit Eigenschaften nach außen: Prop, deren Werte durchgereicht werden */ spread?: string } | undefined;
  /** JS-Ausdruck, der an die Klasse der obersten Ebene angehängt wird (z. B. `className` der Komponente) */
  rootClass?: string;
  /** Weitere Attribute der obersten Ebene als JSX (z. B. `{...rest}`) */
  rootSpread?: string;
  /** Instanzen als Komponente: Lage und Größe im Elternrahmen als eigene Klasse übergeben (nur CSS-Module) */
  instanceLayout?: boolean;
  /** diese Instanz trotz instances = "component" ausschreiben (z. B. Interaktionen auf inneren Ebenen) */
  inlineInstance?: (r: ResolvedNode) => boolean;
  /** CSS-Module: Klassenname je Ebene (z. B. für Zustandsregeln wie :hover) */
  classOf?: (r: ResolvedNode, cls: string) => void;
  /** Tailwind: weitere Klassen je Ebene (z. B. hover:…) */
  addClass?: (r: ResolvedNode) => string | undefined;
  /** Gleichartige Instanzen bzw. gleich aufgebaute Ebenen nebeneinander im Auto Layout als Liste aus Daten (items.map) */
  lists?: boolean;
  /** Name der Konstante mit den Daten einer Liste (Standard: GROSS_GESCHRIEBEN) */
  listConst?: (ident: string) => string;
  /** Instanzen, deren Variante die Prototyp-Laufzeit wechselt („Wechseln zu“): Props kommen über useVariant */
  variantHost?: (r: ResolvedNode) => boolean;
  /** Zwei wechselnde Instanzen verhalten sich gleich (gleiche Interaktionen) – Voraussetzung für eine gemeinsame Liste */
  sameHost?: (a: ResolvedNode, b: ResolvedNode) => boolean;
  /** Importpfad der Laufzeit (für useVariant) */
  runtimeImport?: string;
  /** JS-Ausdruck für die Daten einer Liste (Standard: der Prop-Name, der die Konstante als Standardwert hat) */
  listSource?: (ident: string, constName: string) => string;
}

/** Lage im Elternrahmen – was eine Instanz zusätzlich zu ihrer Komponente braucht */
const LAYOUT_KEYS = new Set(["position", "left", "top", "right", "bottom", "transform", "flex", "flex-grow", "flex-shrink", "flex-basis", "align-self", "justify-self", "width", "height", "min-width", "max-width", "min-height", "max-height", "z-index", "grid-column", "grid-row", "grid-area", "opacity", "animation", "animation-play-state"]);

/** Code einer Ebene: eigener Code oder der der Hauptkomponente (bei Instanzen) */
export function codeLayerOf(doc: MoqliDocument, n: Node): { holder: Node; code: CodeLayer } | undefined {
  if (n.code) return { holder: n, code: n.code };
  const main = n.type === "instance" && n.component ? doc.nodes[n.component.componentId] : undefined;
  return main?.code ? { holder: main, code: main.code } : undefined;
}

/** Dateien einer Code-Ebene relativ zum Code-Ordner: `<Name>.tsx` und das CSS-Modul, das der Quelltext importiert */
export function codeLayerFiles(name: string, code: CodeLayer): Record<string, string> {
  const files: Record<string, string> = { [`${name}.tsx`]: code.source.endsWith("\n") ? code.source : `${code.source}\n` };
  if (code.css !== undefined) {
    const m = /import\s+\w+\s+from\s+["']\.\/([^"']+\.module\.css)["']/.exec(code.source);
    files[m?.[1] ?? `${name}.module.css`] = `${code.css}\n`;
  }
  return files;
}

/** Quelltext für eine neue Code-Ebene aus dem Design der Ebene (CSS-Module, Instanzen ausgeschrieben) */
export function codeLayerFromDesign(doc: MoqliDocument, nodeId: string): CodeLayer {
  const n = doc.nodes[nodeId];
  if (!n) throw new Error("Knoten nicht gefunden");
  // vorhandenen Code der Ebene selbst ignorieren (neu aus dem Design erzeugen)
  const { code: _old, ...plain } = n;
  const p = generateReactParts({ ...doc, nodes: { ...doc.nodes, [nodeId]: plain } }, nodeId, { styling: "css", instances: "inline" });
  // Die Wurzel füllt die Ebene (Instanzen und geänderte Größen), statt feste Maße zu haben
  const css = (p.css ?? "").replace(/^([^{]+\{[^}]*?)\bwidth: [^;]+;([^}]*?)\bheight: [^;]+;/, "$1width: 100%;$2height: 100%;");
  return { source: `${p.tsx}\nexport default ${p.name};\n`, css };
}

/** Link im Text: externe URLs in neuem Tab, Knotenverweise als Anker */
function linkJsx(link: string, inner: string): string {
  if (link.startsWith("node:")) return `<a href=${JSON.stringify(`#${link.slice(5)}`)}>${inner}</a>`;
  return `<a href=${JSON.stringify(link)} target="_blank" rel="noreferrer">${inner}</a>`;
}

/** Textinhalt als JSX; Style Runs werden zu <span style={…}> mit den Abweichungen vom Grundstil */
function textJsx(doc: MoqliDocument, n: Node): string {
  const t = n.text;
  if (!t) return "";
  if (!t.runs?.length) return t.style.link ? linkJsx(t.style.link, escText(t.characters)) : escText(t.characters);
  let out = "", at = 0;
  for (const r of t.runs) {
    if (r.start > at) out += escText(t.characters.slice(at, r.start));
    const st: Record<string, string | number> = {};
    const rs = r.style ?? {};
    if (rs.fontFamily && rs.fontFamily !== t.style.fontFamily) st["fontFamily"] = rs.fontFamily;
    if (rs.fontSize) st["fontSize"] = rs.fontSize;
    if (rs.fontWeight) st["fontWeight"] = rs.fontWeight;
    if (rs.fontStyle && /italic/i.test(rs.fontStyle) !== /italic/i.test(t.style.fontStyle)) st["fontStyle"] = /italic/i.test(rs.fontStyle) ? "italic" : "normal";
    if ("textDecoration" in rs) st["textDecoration"] = rs.textDecoration === "underline" ? "underline" : rs.textDecoration === "strikethrough" ? "line-through" : "none";
    if (rs.textCase) st["textTransform"] = { upper: "uppercase", lower: "lowercase", title: "capitalize" }[rs.textCase];
    if (rs.letterSpacing) st["letterSpacing"] = rs.letterSpacing.unit === "px" ? `${rs.letterSpacing.value}px` : `${round(rs.letterSpacing.value / 100, 3)}em`;
    const solid = r.fills?.find((f) => f.visible && f.type === "solid");
    if (solid) st["color"] = paintToCss(doc, solid)!;
    const style = Object.entries(st).map(([k, v]) => `${k}: ${typeof v === "number" ? v : JSON.stringify(v)}`).join(", ");
    const inner = escText(t.characters.slice(r.start, r.end));
    const span = style ? `<span style={{ ${style} }}>${inner}</span>` : inner;
    out += rs.link && rs.link !== t.style.link ? linkJsx(rs.link, span) : span;
    at = r.end;
  }
  out += escText(t.characters.slice(at));
  return t.style.link ? linkJsx(t.style.link, out) : out;
}

const escText = (s: string) => s.replace(/[{}<>]/g, (c) => `{"${c}"}`).replace(/\n/g, "<br />");

const TW_STATIC: Record<string, Record<string, string>> = {
  display: { flex: "flex" }, "flex-direction": { row: "flex-row", column: "flex-col" }, "flex-wrap": { wrap: "flex-wrap" },
  position: { absolute: "absolute", relative: "relative" }, overflow: { hidden: "overflow-hidden" },
  "justify-content": { center: "justify-center", "flex-end": "justify-end", "space-between": "justify-between" },
  "align-items": { "flex-start": "items-start", center: "items-center", "flex-end": "items-end", baseline: "items-baseline" },
  "align-self": { stretch: "self-stretch" }, flex: { "1 0 0": "flex-1" }, "font-style": { italic: "italic" },
  "text-align": { center: "text-center", right: "text-right", justify: "text-justify" },
  "text-transform": { uppercase: "uppercase", lowercase: "lowercase", capitalize: "capitalize" },
  "text-decoration": { underline: "underline", "line-through": "line-through" },
};
const TW_ARBITRARY: Record<string, string> = {
  width: "w", height: "h", left: "left", top: "top", gap: "gap", padding: "p", background: "bg", color: "text",
  "font-size": "text", "font-weight": "font", "line-height": "leading", "letter-spacing": "tracking", "border-radius": "rounded",
  "box-shadow": "shadow", opacity: "opacity", border: "border", "font-family": "font", "mix-blend-mode": "mix-blend",
  filter: "[filter", "backdrop-filter": "[backdrop-filter", transform: "[transform",
};

export function cssToTailwind(css: CssProps): string {
  const out: string[] = [];
  for (const [k, v] of Object.entries(css)) {
    const st = TW_STATIC[k]?.[v];
    if (st) { out.push(st); continue; }
    const prefix = TW_ARBITRARY[k];
    const val = v.replace(/\s+/g, "_");
    if (!prefix) out.push(`[${k}:${val}]`);
    else if (prefix.startsWith("[")) out.push(`[${k}:${val}]`);
    else if (k === "color" || k === "background") out.push(`${prefix}-[${val}]`);
    else if (k === "font-size") out.push(`text-[length:${val}]`);
    else if (k === "font-family") out.push(`font-[${val.replace(/"/g, "'")}]`);
    else out.push(`${prefix}-[${val}]`);
  }
  return out.join(" ");
}

/**
 * Aufruf einer Instanz als React-Komponente (Komponenten-Spielwiese): Importe und die eine JSX-Zeile
 * `<Button variant="…" label="…" />` mit den vom Standard abweichenden Props. Die Instanz wird dafür gedacht in
 * einen Auto-Layout-Rahmen gelegt, damit keine Lage im Elternrahmen mitkommt.
 */
export function instanceUsage(doc: MoqliDocument, instanceId: string, opts: Pick<ReactOptions, "codeLinks"> = {}): string {
  const inst = doc.nodes[instanceId];
  if (inst?.type !== "instance") throw new Error("Keine Instanz");
  const wrap = "usage-wrap";
  const pad = { top: 0, right: 0, bottom: 0, left: 0 };
  const view: MoqliDocument = { ...doc, nodes: { ...doc.nodes,
    [wrap]: { ...inst, id: wrap, type: "frame", name: "Usage", component: undefined, fills: [], effects: [], stroke: undefined, cornerRadius: undefined, grid: undefined, layoutChild: undefined, propRefs: undefined, transform: [1, 0, 0, 1, 0, 0],
      autoLayout: { direction: "horizontal", spacing: 0, padding: pad, primaryAlign: "start", counterAlign: "start", primarySizing: "hug", counterSizing: "hug", wrap: false } } as Node,
    [instanceId]: { ...inst, parentId: wrap, transform: [1, 0, 0, 1, 0, 0], layoutChild: undefined },
  } };
  const p = generateReactParts(view, wrap, { styling: "tailwind", instances: "component", ...(opts.codeLinks ? { codeLinks: opts.codeLinks } : {}) });
  const lines = p.body.split("\n").slice(1, -1);
  const indent = Math.min(...lines.filter((l) => l.trim()).map((l) => l.length - l.trimStart().length));
  const jsx = lines.map((l) => l.slice(Number.isFinite(indent) ? indent : 0)).join("\n");
  return p.imports.length ? `${p.imports.join("\n")}\n\n${jsx}` : jsx;
}

export function generateReact(doc: MoqliDocument, nodeIdOrTree: string | ResolvedNode, opts: ReactOptions = { styling: "tailwind", instances: "component" }): string {
  const p = generateReactParts(doc, nodeIdOrTree, opts);
  return p.css !== undefined ? `${p.tsx}\n/* ${p.name}.module.css */\n${p.css}\n` : p.tsx;
}

/** Liste aus Daten in erzeugtem Code: Prop-Name, Elementtyp, Daten als Objekt-Literale */
export interface ReactList { ident: string; type: string; items: string[]; constName: string; comp?: string }
const objLit = (o: Record<string, string | boolean>) => (Object.keys(o).length ? `{ ${Object.entries(o).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join(", ")} }` : "{}");
const listConstText = (l: ReactList) => `const ${l.constName}: ${l.type}[] = [\n${l.items.map((o) => `  ${o},`).join("\n")}\n];`;

/** Wie generateReact, aber TSX und CSS-Modul getrennt (für Projekte mit mehreren Dateien) */
/** Oberste sichtbare Bildfüllung mit Video oder Lottie */
export function motionFill(n: Node): (Extract<Paint, { type: "image" }> & { media: PaintMedia }) | undefined {
  for (let i = n.fills.length - 1; i >= 0; i--) {
    const p = n.fills[i]!;
    if (p.visible && p.type === "image" && p.media) return p as Extract<Paint, { type: "image" }> & { media: PaintMedia };
  }
  return undefined;
}

/** <video> bzw. <MoqliLottie> für eine Bildfüllung mit Bewegtbild (füllt die Ebene, Standbild als Poster) */
function motionJsx(p: Extract<Paint, { type: "image" }> & { media: PaintMedia }, pad: string, lottie: boolean): string | undefined {
  const o = mediaOptions(p.media);
  const fit = p.scaleMode === "fit" ? "contain" : "cover";
  const style = `{{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "${fit}", pointerEvents: "none"${p.opacity < 1 ? `, opacity: ${round(p.opacity, 3)}` : ""} }}`;
  if (p.media.kind === "video") {
    const flags = [o.autoplay && "autoPlay", o.loop && "loop", o.muted && "muted", "playsInline"].filter(Boolean).join(" ");
    const rate = o.speed !== 1 ? ` ref={(v) => { if (v) v.playbackRate = ${o.speed}; }}` : "";
    return `${pad}<video src="/assets/${p.media.hash}" poster="/assets/${p.imageHash}" ${flags}${rate} aria-hidden="true" style=${style} />`;
  }
  if (!lottie) return undefined;
  return `${pad}<MoqliLottie src="/assets/${p.media.hash}" fit="${fit}"${o.autoplay ? "" : " autoplay={false}"}${o.loop ? "" : " loop={false}"}${o.speed !== 1 ? ` speed={${o.speed}}` : ""} style=${style} />`;
}

export function generateReactParts(doc: MoqliDocument, nodeIdOrTree: string | ResolvedNode, opts: ReactOptions = { styling: "tailwind", instances: "component" }): { name: string; tsx: string; css?: string; code?: Record<string, CodeLayer>; body: string; imports: string[]; components: string[]; lists: ReactList[] } {
  const tree = typeof nodeIdOrTree === "string" ? resolveTree(doc, nodeIdOrTree, { includeBoundHidden: true }) : nodeIdOrTree;
  if (!tree) throw new Error("Knoten nicht gefunden oder unsichtbar");
  const name = opts.componentName ?? pascal(tree.node.name);
  const cssRules: string[] = [];
  const used = new Map<string, Set<string>>();
  /** Komponenten mit Code-Link: Name → Importpfad */
  const linked = new Map<string, string | undefined>();
  const classNames = opts.classes ?? new Map<string, number>();
  /** erzeugte (nicht verknüpfte) Komponenten: Name → Komponenten- bzw. Set-ID */
  const generated = new Map<string, string>();
  let usesLottie = false;
  /** Motion (Welle 16.4): Keyframes aller Ebenen, eindeutige Namensstämme */
  const motionRules: string[] = [];
  const motionNames = new Set<string>();
  const uniqueClass = (base: string) => { const c = camel(base) || "layer"; const i = classNames.get(c) ?? 0; classNames.set(c, i + 1); return i ? `${c}${i + 1}` : c; };

  const rootNotes: string[] = [];
  const cmt = (s: string) => s.replace(/\*\//g, "* /");
  /** Hinweise als JSX-Kommentar vor der Ebene; an der obersten Ebene gesammelt für den Blockkommentar */
  const noteJsx = (list: string[], pad: string, depth: number, label = "Hinweis") => {
    if (depth === 0) { rootNotes.push(...list.map((t) => `${label}: ${cmt(t)}`)); return ""; }
    return list.map((t) => `${pad}{/* ${label}: ${cmt(t).replace(/\n+/g, " ")} */}\n`).join("");
  };
  /** Code-Ebenen: Halter-ID → Komponentenname */
  const codeNames = new Map<string, string>();
  const code: Record<string, CodeLayer> = {};
  /** einfache Komponentenaufrufe (nur Props und Lage) – Kandidaten für Listen aus Daten */
  const calls = new Map<string, { comp: string; props: [string, string | boolean][]; layKey: string; pos: string; rule?: string; host?: { key: string; click: boolean; r: ResolvedNode } }>();
  const lists: ReactList[] = [];
  const upperName = (s: string) => s.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toUpperCase();
  const constOf = (ident: string) => opts.listConst?.(ident) ?? upperName(ident);
  const sourceOf = (ident: string) => opts.listSource?.(ident, constOf(ident)) ?? ident;
  const listIdent = (base: string) => { let id = `${base}Items`; for (let k = 2; listNames.has(id); k++) id = `${base}Items${k}`; listNames.add(id); return id; };
  /** Liste aus gleich aufgebauten Ebenen: Text-Ebene → Ausdruck (item.feld), oberste Ebene bekommt key */
  const textExprs = new Map<string, string>();
  /** Instanzen mit Variantenwechsel in der Laufzeit */
  let hosts = 0;
  let listKey: string | undefined;
  const listNames = new Set<string>();
  /** Aufbau einer Ebene ohne Textinhalt: gleich aufgebaute Ebenen lassen sich als Liste schreiben */
  const shapeOf = (x: ResolvedNode, p: Node): string | undefined => {
    const nd = x.node;
    if (nd.text?.runs?.length || opts.props?.(x) || opts.attrs?.(x) || opts.a11y?.[x.address] || opts.notes?.[x.address]?.length || codeLayerOf(doc, nd)) return undefined;
    const kids = x.children.map((c) => shapeOf(c, nd));
    if (kids.some((k) => k === undefined)) return undefined;
    const comp = nd.component ? `${nd.component.componentId}:${JSON.stringify(nd.component.props ?? {})}` : "";
    return `${nd.type}|${propIdent(nd.name)}|${comp}|${JSON.stringify(nodeToCss(doc, nd, { parent: p }))}[${kids.join(",")}]`;
  };
  const textsIn = (x: ResolvedNode, out: ResolvedNode[] = []): ResolvedNode[] => { if (x.node.type === "text") out.push(x); for (const c of x.children) textsIn(c, out); return out; };
  /** adaptive Instanzen, die gerade je Größenklasse ausgegeben werden */
  const adaptiveBusy = new Set<string>();
  const render = (r: ResolvedNode, parent: Node | undefined, depth: number): string => {
    const n = r.node;
    // Specs (Markdown-Dokumente) und Slices (Exportbereiche, Nachlese) gehören nicht in den Code
    if (n.type === "spec" || n.type === "slice") return "";
    const pad = "  ".repeat(depth + 2);
    // Instanz mit Variante je Größenklasse: jede Variante für ihren Breitenbereich (Media Query), Hülle mit display: contents
    if (n.type === "instance" && n.adaptive && depth > 0 && !r.address.includes(";") && !adaptiveBusy.has(r.address) && doc.nodes[n.id]) {
      const groups: { target: string; min: number; max?: number }[] = [];
      SIZE_CLASSES.forEach((c, i) => {
        const t = adaptiveTarget(n.adaptive, c.id);
        if (!t || doc.nodes[t]?.type !== "component") return;
        const last = groups[groups.length - 1];
        const max = SIZE_CLASSES[i + 1]?.minWidth;
        if (last?.target === t) { if (max === undefined) delete last.max; else last.max = max; }
        else groups.push({ target: t, min: c.minWidth, ...(max !== undefined ? { max } : {}) });
      });
      if (groups.length > 1) {
        adaptiveBusy.add(r.address);
        const parts = groups.map((g) => {
          const sw = swapInstance(doc, n.id, g.target);
          const d2 = typeof sw === "string" ? doc : { ...doc, nodes: { ...doc.nodes, [sw.id]: { ...doc.nodes[sw.id]!, ...sw.patch } } };
          const t = resolveTree(d2, n.id, { includeBoundHidden: true });
          if (!t) return "";
          let cls: string;
          if (opts.styling === "tailwind") cls = `className="${[g.min ? `hidden min-[${g.min}px]:contents` : "contents", g.max ? `min-[${g.max}px]:hidden` : ""].filter(Boolean).join(" ")}"`;
          else {
            const c = uniqueClass(`${n.name} ${SIZE_CLASSES.find((x) => x.minWidth === g.min)!.id}`);
            cssRules.push([`.${c} { display: ${g.min ? "none" : "contents"}; }`, ...(g.min ? [`@media (min-width: ${g.min}px) { .${c} { display: contents; } }`] : []), ...(g.max ? [`@media (min-width: ${g.max}px) { .${c} { display: none; } }`] : [])].join("\n"));
            cls = `className={styles.${c}}`;
          }
          const range = `${g.min} px${g.max ? ` bis ${g.max - 1} px` : " und breiter"}`;
          return `${pad}{/* ${cmt(doc.nodes[g.target]!.name)}: ${range} */}\n${pad}<div ${cls}>\n${render(t, parent, depth + 1)}\n${pad}</div>`;
        });
        adaptiveBusy.delete(r.address);
        return parts.filter(Boolean).join("\n");
      }
    }
    const css = nodeToCss(doc, n, { ...(parent ? { parent } : {}), isRoot: depth === 0 });
    // Bewegtbild in der Füllung: liegt als eigenes Element über dem Standbild, braucht Bezugsrahmen und Beschnitt
    const motion = motionFill(n);
    if (motion) { css["position"] ??= "relative"; css["overflow"] = "hidden"; }
    // Keyframe-Animation der Ebene: animation am Element, @keyframes gesammelt (CSS-Modul bzw. <style> bei Tailwind)
    if (n.motion) {
      let stem = motionIdent(n.name);
      for (let k = 2; motionNames.has(stem); k++) stem = `${motionIdent(n.name)}-${k}`;
      const mc = motionCss(doc, n, { name: stem });
      if (mc) { motionNames.add(stem); Object.assign(css, mc.props); motionRules.push(...mc.notes.map((t) => `/* ${cmt(t)} */`), ...mc.keyframes); }
    }
    let attr: string;
    const extraClass = depth === 0 && opts.rootClass ? opts.rootClass : undefined;
    /** Index der eigenen CSS-Regel (entfällt, wenn die Ebene als Komponentenaufruf erscheint) */
    const ownRule = cssRules.length;
    if (opts.styling === "tailwind") { const tw = [cssToTailwind(css), opts.addClass?.(r)].filter(Boolean).join(" "); attr = extraClass ? `className={\`${tw} \${${extraClass} ?? ""}\`}` : `className="${tw}"`; }
    else { const cls = uniqueClass(n.name); opts.classOf?.(r, cls); cssRules.push(`.${cls} {\n${cssText(css, "  ")}\n}`); attr = extraClass ? `className={\`\${styles.${cls}} \${${extraClass} ?? ""}\`}` : `className={styles.${cls}}`; }
    if (depth === 0 && opts.rootSpread) attr += ` ${opts.rootSpread}`;
    if (r.address === listKey) attr += " key={i}";
    const bound = opts.props?.(r);
    /** Sichtbarkeit aus einer Boolean-Eigenschaft: Ebene nur bei wahrer Bedingung */
    const cond = (jsx: string) => (bound?.visible ? `${pad}{${bound.visible} && (\n${jsx.split("\n").map((l) => `  ${l}`).join("\n")}\n${pad})}` : jsx);
    const extra = opts.attrs?.(r);
    if (extra) attr += Object.entries(extra).map(([k, v]) => ` ${k}=${JSON.stringify(v)}`).join("");

    // Code-Ebene: Rahmen mit Position und Größe, darin die eigene Komponente
    const cl = codeLayerOf(doc, n);
    if (cl) {
      let cname = codeNames.get(cl.holder.id);
      if (!cname) {
        const base = pascal(cl.holder.name);
        cname = base === name || Object.keys(code).includes(base) ? `${base}Code${codeNames.size + 1}` : base;
        codeNames.set(cl.holder.id, cname);
        code[cname] = cl.code;
      }
      const props = Object.entries(cl.code.props ?? {}).map(([k, v]) => (typeof v === "string" ? ` ${k}=${JSON.stringify(v)}` : ` ${k}={${String(v)}}`)).join("");
      const note = noteJsx(opts.notes?.[r.address] ?? [], pad, depth);
      return `${note}${pad}<div ${attr} data-code-layer="${n.name.replace(/"/g, "'")}">\n${pad}  <${cname}${props} />\n${pad}</div>`;
    }

    // Overrides im Inneren (getauschte Ebenen, Farben, Texte ohne Eigenschaft) lassen sich als Props nicht ausdrücken:
    // solche Instanzen und alles in ihnen ausschreiben, sobald eigene Komponenten erzeugt werden
    // Ausnahme: nur Eigenschaftswerte verschachtelter Instanzen, die ihre Eigenschaften nach außen zeigen → eigene Props
    const nestedProps = n.type === "instance" ? exposedPropsJsx(doc, n) : undefined;
    const innerOverrides = opts.instanceLayout && (r.address.includes(";") || ((n.component?.overrides?.length ?? 0) > 0 && !nestedProps));
    if (n.type === "instance" && opts.instances === "component" && depth > 0 && !opts.inlineInstance?.(r) && !innerOverrides) {
      const info = componentInfo(doc, n);
      if (info) {
        const compId = n.component!.componentId;
        const setId = doc.nodes[compId]?.parentId;
        const link = opts.codeLinks?.[compId] ?? (setId ? opts.codeLinks?.[setId] : undefined);
        // an eine Instance-Swap-Eigenschaft gebunden: die Komponente kommt aus der Prop
        const swapped = bound?.swap;
        if (swapped) info.name = swapped;
        else if (link?.component) { info.name = link.component; linked.set(info.name, link.path); }
        else generated.set(info.name, setId && doc.nodes[setId]?.type === "component-set" ? setId : compId);
        // Varianten sowie Text- und Boolean-Eigenschaften, die vom Standard abweichen (ohne Zuordnung aus „Repo verbinden“)
        let propList: [string, string | boolean][] = swapped ? [] : Object.entries(info.props);
        /** Props mit JSX-Wert (getauschte Komponenten) */
        const jsxProps: [string, string][] = swapped ? [] : [...(nestedProps ?? [])];
        const names = link?.props || swapped ? undefined : componentPropNames(doc, compId);
        if (names) {
          propList = [];
          const variant = names.holder.type === "component-set" ? parseVariantName(doc.nodes[compId]!.name) : {};
          for (const [axis, a] of names.axes) {
            const st = names.stateRest.get(axis);
            const v = st?.pseudo.has(variant[axis]!) ? st.rest : variant[axis];
            if (v === undefined || v === names.parsed[0]![axis]) continue;
            propList.push([a.ident, a.boolean ? v === "true" : v]);
          }
          const values = componentPropValues(doc, compId, n.component!.props);
          for (const [pid, { ident: k, def: d }] of names.defs) {
            const v = values.get(pid);
            if ((d.type === "text" && typeof v === "string") || (d.type === "boolean" && typeof v === "boolean")) if (v !== d.default) propList.push([k, v]);
            if (d.type === "instance-swap" && typeof v === "string" && v !== d.default && doc.nodes[v]) {
              const t = swapTargetJsx(doc, v);
              if (t) { jsxProps.push([k, t.jsx]); generated.set(t.name, t.holder); if (!used.has(t.name)) used.set(t.name, new Set()); }
            }
          }
        }
        if (!swapped) {
          if (!used.has(info.name)) used.set(info.name, new Set());
          for (const [k] of propList) used.get(info.name)!.add(k);
        }
        const ann = opts.a11y?.[r.address];
        const map = link?.props;
        const jsxStr = (v: string) => (/["{}<>\n]/.test(v) ? `{${JSON.stringify(v)}}` : `"${v}"`);
        let textChildren: string | undefined;
        const mapped = (): string => {
          // mit Zuordnung aus „Repo verbinden“: echte Prop-Namen und Werte, Standardwerte entfallen
          const out: string[] = [];
          const variant = doc.nodes[compId]?.parentId && doc.nodes[doc.nodes[compId]!.parentId!]?.type === "component-set" ? parseVariantName(doc.nodes[compId]!.name) : {};
          const values = componentPropValues(doc, compId, n.component!.props);
          const bool = (prop: string, on: boolean, def: unknown) => { if (def === on || (def === undefined && !on)) return; out.push(on ? ` ${prop}` : ` ${prop}={false}`); };
          for (const [key, m] of Object.entries(map!)) {
            if (key.startsWith("variant:")) {
              const v = variant[key.slice(8)];
              if (v === undefined) continue;
              const cv = m.values?.[v] ?? (m.boolean ? undefined : v);
              if (cv === undefined) continue;
              if (m.boolean) bool(m.prop, cv === "true", m.default);
              else if (m.default !== cv) out.push(` ${m.prop}=${jsxStr(cv)}`);
            } else if (m.kind === "boolean") { const v = values.get(key); if (typeof v === "boolean") bool(m.prop, v, m.default); }
            else if (m.kind === "text") {
              const v = values.get(key);
              if (typeof v !== "string") continue;
              if (m.prop === "children") textChildren = v; else if (m.default !== v) out.push(` ${m.prop}=${jsxStr(v)}`);
            }
          }
          return out.join("");
        };
        const host = !swapped && !map && opts.variantHost?.(r);
        if (host) hosts++;
        const props = host
          ? ` {...vp(${JSON.stringify(r.address)}, ${objLit(Object.fromEntries(propList))})}${jsxProps.map(([k, v]) => ` ${k}={${v}}`).join("")}${ann ? a11yJsx({ ...ann, role: undefined }, "div").attrs : ""}`
          : jsxProps.map(([k, v]) => ` ${k}={${v}}`).join("") + (map ? mapped() : propList.map(([k, v]) => (typeof v === "boolean" ? (v ? ` ${k}` : ` ${k}={false}`) : ` ${k}=${jsxStr(v)}`)).join("")) + (ann ? a11yJsx({ ...ann, role: undefined }, "div").attrs : ""); // Komponenten bringen ihre Rolle selbst mit
        let layKey = "";
        let rule: string | undefined;
        let pos = css["position"] === "absolute" ? ` style={{ position: "absolute", left: ${parseFloat(css["left"] ?? "0")}, top: ${parseFloat(css["top"] ?? "0")} }}` : "";
        if (opts.instanceLayout && !link?.component) {
          // Lage und Größe im Elternrahmen sowie Abweichungen von der Komponente (Füllung, Radius …) als eigene Klasse;
          // die doppelte Klasse schlägt die der Komponente
          const lay = Object.fromEntries(Object.entries(css).filter(([k]) => LAYOUT_KEYS.has(k)));
          const own = doc.nodes[compId] ? nodeToCss(doc, doc.nodes[compId]!, { isRoot: true }) : {};
          for (const [k, v] of Object.entries(css)) if (!LAYOUT_KEYS.has(k) && own[k] !== v) lay[k] = v;
          for (const k of Object.keys(own)) if (!LAYOUT_KEYS.has(k) && css[k] === undefined) lay[k] = "unset";
          const dir = parent?.autoLayout?.direction;
          if (n.layoutChild?.alignSelf === "stretch" && dir) lay[dir === "vertical" ? "width" : "height"] = "auto";
          const comp = doc.nodes[compId];
          // Größe nur, wo sie von der Komponente abweicht oder die Instanz sie festlegt
          for (const [k, axis] of [["width", "x"], ["height", "y"]] as const) if (lay[k] && lay[k] !== "auto" && comp && Math.abs(comp.size[axis] - n.size[axis]) < 0.5) delete lay[k];
          if (n.size.x < 0.01 || n.size.y < 0.01) lay["overflow"] = "hidden";
          layKey = JSON.stringify(lay);
          if (Object.keys(lay).length && opts.styling === "css") {
            const cls = uniqueClass(n.name);
            rule = `.${cls}.${cls} {\n${cssText(lay, "  ")}\n}`;
            cssRules.push(rule);
            pos = ` className={styles.${cls}}`;
          } else if (Object.keys(lay).length) pos = ` className="${cssToTailwind(lay).split(" ").filter(Boolean).map((c) => `!${c}`).join(" ")}"`; // ! schlägt die Klassen der Komponente
        }
        // Slot-Inhalte (echte Knoten im aufgelösten Baum) als JSX-Props
        const slots = new Map<string, string[]>();
        const findSlots = (x: ResolvedNode) => {
          for (const c of x.children) {
            if (!c.address.includes(";") && c.node.slotOf) {
              const def = componentPropDefs(doc, compId).find((d) => d.id === c.node.slotOf);
              const key = map?.[c.node.slotOf]?.prop ?? (def ? camel(def.name) : c.node.slotOf);
              if (!used.get(info.name)!.has(key)) used.get(info.name)!.add(key);
              const out = render(c, x.node, depth + 2);
              if (out) { if (!slots.has(key)) slots.set(key, []); slots.get(key)!.push(out); }
            } else if (c.node.type !== "instance") findSlots(c);
          }
        };
        if (!swapped) findSlots(r);
        const childSlot = slots.get("children");
        slots.delete("children");
        const slotProps = [...slots].map(([k, list]) => ` ${k}={<>\n${list.join("\n")}\n${pad}</>}`).join("");
        if (opts.styling === "css") cssRules.splice(ownRule, 1);
        const extraAttrs = extra ? Object.entries(extra).map(([k, v]) => ` ${k}=${JSON.stringify(v)}`).join("") : "";
        const head = `${noteJsx(opts.notes?.[r.address] ?? [], pad, depth)}${pad}<${info.name}${props}${bound?.spread ? ` {...${bound.spread}}` : ""}${slotProps}${pos}${extraAttrs}`;
        if (childSlot) return cond(`${head}>\n${childSlot.join("\n")}\n${pad}</${info.name}>`);
        if (textChildren !== undefined) return cond(`${head}>${/[{}<>]/.test(textChildren) ? `{${JSON.stringify(textChildren)}}` : textChildren}</${info.name}>`);
        // wechselnde Instanzen dürfen in Listen, wenn sie außer data-moqli nichts mitbringen (Zustand je Eintrag)
        const hostOnly = host && extra && Object.keys(extra).every((k) => k === "data-moqli" || k === "data-moqli-click");
        if (opts.lists && !map && !link?.component && !swapped && (!host || hostOnly) && !jsxProps.length && !ann && (!extraAttrs || hostOnly) && !slotProps && !bound?.visible && !opts.notes?.[r.address]?.length && !pos.includes("style=")) {
          calls.set(r.address, { comp: info.name, props: propList, layKey, pos, ...(rule ? { rule } : {}), ...(host ? { host: { key: r.address, click: !!extra && "data-moqli-click" in extra, r } } : {}) });
        }
        return cond(`${head} />`);
      }
    }
    const ann = opts.a11y?.[r.address];
    const note = noteJsx(opts.notes?.[r.address] ?? [], pad, depth) + noteJsx(ann?.note ? [ann.note] : [], pad, depth, "A11y");
    if (n.type === "text" && n.text?.path) {
      const solid = n.fills.find((f) => f.visible && f.type === "solid");
      const tpj = textPathJsx(n, solid ? paintToCss(doc, solid) : undefined, opts.styling === "tailwind" ? cssToTailwind(positionOnly(css)) : undefined, pad, `tp-${r.address.replace(/[^A-Za-z0-9_-]/g, "-")}`);
      if (tpj) return note + cond(tpj);
    }
    if (n.type === "text") {
      const { tag, attrs } = a11yJsx(ann, "p");
      const te = textExprs.get(r.address);
      return note + cond(`${pad}<${tag} ${attr}${attrs}>${te ? `{${te}}` : bound?.text ? `{${bound.text}}` : textJsx(doc, n)}</${tag}>`);
    }
    if (n.type === "vector" || n.type === "boolean" || n.type === "star" || n.type === "polygon" || n.type === "line" || hasArc(n)) {
      let svg = vectorToSvg(doc, n, opts.styling === "tailwind" ? cssToTailwind(positionOnly(css)) : undefined);
      // Grafik mit Namen: als Bild ansagen statt ausblenden
      if (ann && !ann.decorative && ann.label) svg = svg.replace('aria-hidden="true"', `role="img" aria-label="${ann.label.replace(/"/g, "&quot;")}"`);
      return note + cond(pad + svg);
    }
    const rendered = bound?.slot ? [] : r.children.map((c) => { const from = cssRules.length, lf = lists.length; const out = render(c, n, depth + 1); return { c, out, from, to: cssRules.length, nested: lists.length > lf }; }).filter((x) => x.out);
    // Gleichartige Instanzen bzw. gleich aufgebaute Ebenen nebeneinander im Auto Layout: Liste aus Daten (items.map)
    const kids: string[] = bound?.slot ? [`${pad}  {${bound.slot}}`] : [];
    if (motion) {
      const mj = motionJsx(motion, `${pad}  `, !!opts.lottieImport);
      if (mj) { kids.unshift(mj); if (motion.media.kind === "lottie") usesLottie = true; }
    }
    const dropRanges: [number, number][] = [];
    const dropRules: string[] = [];
    const sigs = opts.lists && n.autoLayout ? rendered.map((x) => (calls.has(x.c.address) ? undefined : shapeOf(x.c, n))) : [];
    for (let i = 0; i < rendered.length; i++) {
      const first = calls.get(rendered[i]!.c.address);
      let j = i + 1;
      if (opts.lists && n.autoLayout && first) {
        while (j < rendered.length) {
          const o = calls.get(rendered[j]!.c.address);
          if (!o || o.comp !== first.comp || o.layKey !== first.layKey || !!o.host !== !!first.host) break;
          if (o.host && first.host && (o.host.click !== first.host.click || !(opts.sameHost?.(first.host.r, o.host.r) ?? true))) break;
          j++;
        }
      }
      if (first && j - i >= 2) {
        const group = rendered.slice(i, j).map((x) => calls.get(x.c.address)!);
        for (const g of group.slice(1)) if (g.rule) dropRules.push(g.rule);
        const ident = listIdent(`${first.comp[0]!.toLowerCase()}${first.comp.slice(1)}`);
        lists.push({ ident, type: `${first.comp}Props`, comp: first.comp, items: group.map((g) => objLit(Object.fromEntries(g.props))), constName: constOf(ident) });
        const h = first.host;
        const item = h ? `{...vp(\`${h.key}#\${i}\`, item)}${first.pos} data-moqli={\`${h.key}#\${i}\`}${h.click ? ' data-moqli-click=""' : ""}` : `{...item}${first.pos}`;
        kids.push(`${pad}  {${sourceOf(ident)}.map((item, i) => (\n${pad}    <${first.comp} key={i} ${item} />\n${pad}  ))}`);
        i = j - 1;
        continue;
      }
      // gleich aufgebaut (z. B. Tabellenzeilen), nur Texte verschieden: erste Zeile als Vorlage, Texte aus den Daten
      const sig = sigs[i];
      j = i + 1;
      if (sig) while (j < rendered.length && sigs[j] === sig) j++;
      // abwechselnd zwei Formen (gestreifte Tabelle): A, B, A, B … mit gleich vielen Texten
      let period = 1;
      if (sig && j - i < 2 && sigs[i + 1] && sigs[i + 1] !== sig && textsIn(rendered[i]!.c).length === textsIn(rendered[i + 1]!.c).length) {
        let k = i + 2;
        while (k < rendered.length && sigs[k] === sigs[i + ((k - i) % 2)]) k++;
        if (k - i >= 4) { period = 2; j = k; }
      }
      const group = rendered.slice(i, j);
      const texts = group.map((x) => textsIn(x.c));
      let vary = texts[0]?.map((_, k) => texts.some((t) => t[k]!.node.text!.characters !== texts[0]![k]!.node.text!.characters)) ?? [];
      // drei oder mehr gleiche Zeilen (Platzhalter wie „Zelldaten“): alle Texte sind Daten
      if (j - i >= 3 && !vary.some(Boolean)) vary = vary.map(() => true);
      // (Listen in Listen bleiben fest)
      if (!sig || j - i < 2 || !vary.some(Boolean) || group.some((g) => g.nested)) { kids.push(rendered[i]!.out); continue; }
      const taken = new Set<string>();
      const fields = vary.map((v, k) => {
        if (!v) return undefined;
        const t = texts[0]![k]!.node;
        const own = propIdent(t.name);
        // Ebenenname = Platzhaltertext (Figma-Standard) oder ohne Buchstaben vorn: feld1, feld2 …
        const placeholder = texts[0]!.some((x) => x.node.text!.characters.trim() === t.name.trim());
        const base = own && !placeholder && /^[a-z]/.test(own) ? own : `feld${k + 1}`;
        let f = base;
        for (let m = 2; taken.has(f); m++) f = `${base}${m}`;
        taken.add(f);
        return f;
      });
      for (const g of group) dropRanges.push([g.from, g.to]);
      const ident = listIdent(propIdent(group[0]!.c.node.name) || "zeile");
      const tpls = group.slice(0, period).map((g, q) => {
        fields.forEach((f, k) => { if (f) textExprs.set(texts[q]![k]!.address, `item.${f}`); });
        listKey = g.c.address;
        const out = render(g.c, n, depth + (period > 1 ? 3 : 2));
        listKey = undefined;
        for (const t of texts[q]!) textExprs.delete(t.address);
        return out;
      });
      const tpl = period > 1 ? `${pad}    i % 2 === 0 ? (\n${tpls[0]}\n${pad}    ) : (\n${tpls[1]}\n${pad}    )` : tpls[0]!;
      const used = fields.filter((f): f is string => !!f);
      lists.push({
        ident, type: `{ ${used.map((f) => `${f}: string`).join("; ")} }`, constName: constOf(ident),
        items: texts.map((t) => objLit(Object.fromEntries(fields.flatMap((f, k) => (f ? [[f, t[k]!.node.text!.characters]] : []))))),
      });
      kids.push(`${pad}  {${sourceOf(ident)}.map((item, i) => (\n${tpl}\n${pad}  ))}`);
      i = j - 1;
    }
    // CSS der zusammengefassten Ebenen entfernen (von hinten, damit die Bereiche stimmen)
    for (const [a, b] of dropRanges.sort((x, y) => y[0] - x[0])) cssRules.splice(a, b - a);
    for (const rule of dropRules) { const k = cssRules.lastIndexOf(rule); if (k >= 0) cssRules.splice(k, 1); }
    const comment = depth === 0 ? "" : ` data-layer="${n.name.replace(/"/g, "'")}"`;
    const { tag, attrs } = a11yJsx(ann, "div");
    return note + cond(kids.length ? `${pad}<${tag} ${attr}${attrs}${comment}>\n${kids.join("\n")}\n${pad}</${tag}>` : `${pad}<${tag} ${attr}${attrs}${comment} />`);
  };

  const body = render(tree, undefined, 0);
  // Hinweise an der obersten Ebene als Blockkommentar über dem return (JSX erlaubt dort keinen {/* */}-Kommentar)
  const top = (hosts ? "  const vp = useVariant();\n" : "") + (rootNotes.length ? `  /*\n${rootNotes.flatMap((t) => t.split("\n").map((l, i) => `   * ${i === 0 ? "" : "  "}${l}`)).join("\n")}\n   */\n` : "");
  const listComps = new Set(lists.flatMap((l) => (l.comp ? [l.comp] : [])));
  const named = (c: string) => (listComps.has(c) ? `${c}, type ${c}Props` : c);
  const imports = [
    ...(opts.styling === "css" ? [`import styles from "./${name}.module.css";`] : []),
    ...(hosts ? [`import { useVariant } from "${opts.runtimeImport ?? "./moqli/runtime"}";`] : []),
    ...(usesLottie ? [`import { MoqliLottie } from "${opts.lottieImport}";`] : []),
    ...Object.keys(code).map((c) => `import ${c} from "${opts.codeImport?.(c) ?? `./code/${c}`}";`),
    ...[...used.keys()].map((c) => linked.has(c)
      ? `import { ${c} } from "${(linked.get(c) ?? `./components/${c}`).replace(/\.(tsx?|jsx?)$/, "")}";`
      : opts.componentImport ? `import { ${named(c)} } from "${opts.componentImport(c)}";` : `import { ${named(c)} } from "./components/${c}"; // TODO: auf echte Komponente abbilden (in Moqli mit link_code verknüpfen)`),
  ];
  let tsx: string;
  // Tailwind kennt keine eigenen Keyframes ohne Konfiguration: als <style> neben der obersten Ebene
  const twMotion = opts.styling !== "css" && motionRules.length;
  const shownBody = twMotion ? `    <>\n      <style>{MOTION_KEYFRAMES}</style>\n${body.split("\n").map((l) => `  ${l}`).join("\n")}\n    </>` : body;
  const motionConst = twMotion ? `const MOTION_KEYFRAMES = \`\n${motionRules.join("\n\n").replace(/[`\\$]/g, (c) => `\\${c}`)}\n\`;\n\n` : "";
  if (lists.length) {
    // Daten der Listen als Standardwerte; eigene Daten über die Props des Bildschirms
    const consts = lists.map(listConstText).join("\n\n");
    const fields = lists.map((l) => `  ${l.ident}?: ${l.type}[];`).join("\n");
    const params = lists.map((l) => `${l.ident} = ${l.constName}`).join(", ");
    tsx = `${imports.join("\n")}\n\n${consts}\n\n${motionConst}export interface ${name}Props {\n${fields}\n}\n\nexport function ${name}({ ${params} }: ${name}Props = {}) {\n${top}  return (\n${shownBody}\n  );\n}\n`;
  } else tsx = `${imports.join("\n")}${imports.length ? "\n\n" : ""}${motionConst}export function ${name}() {\n${top}  return (\n${shownBody}\n  );\n}\n`;
  const withCode = Object.keys(code).length ? { code } : {};
  const extra = { body, imports, components: [...generated.values()], lists };
  return opts.styling === "css" ? { name, tsx, css: [...cssRules, ...motionRules].join("\n\n"), ...withCode, ...extra } : { name, tsx, ...withCode, ...extra };
}

/** Props einer Komponente bzw. eines Sets: Varianten-Achsen und Eigenschaften mit eindeutigen Namen (für Komponente und Aufruf) */
export interface ComponentPropNames {
  holder: Node;
  variants: Node[];
  /** Achse → Wert je Variante (Reihenfolge wie variants) */
  parsed: Record<string, string>[];
  /** Achse → Prop-Name, Werte; boolean bei Achsen nur aus true/false */
  axes: Map<string, { ident: string; values: string[]; boolean: boolean }>;
  /** Eigenschafts-ID → Prop-Name und Definition (Instance Swap nur mit vorhandener Standardkomponente) */
  defs: Map<string, { ident: string; def: ComponentPropDef }>;
  /** Interaktionszustände (Hover, Gedrückt, Fokus) einer Achse: werden CSS-Pseudoklassen statt Varianten */
  states: { variant: Node; parsed: Record<string, string>; axis: string; selector: StateSelector; rest: string }[];
  /** Achse mit Interaktionszuständen → Wert, der im Code dafür steht (Ruhezustand) */
  stateRest: Map<string, { rest: string; pseudo: Map<string, StateSelector> }>;
  /** Boolean-Eigenschaften wie „focus“: die gebundenen Ebenen erscheinen nur im Zustand (keine Prop) */
  stateProps: Map<string, StateSelector>;
  /** Verschachtelte Instanzen mit „Eigenschaften nach außen zeigen“ (nach Ebenenname): Prop für ihre Props */
  exposed: Map<string, { ident: string; componentId: string }>;
}

const childIndexes = new WeakMap<MoqliDocument, Map<string, Node[]>>();
/** Verschachtelte Instanzen einer Komponente, deren Eigenschaften nach außen gezeigt werden (ohne eigene Overrides, nicht getauscht) */
function exposedInstances(doc: MoqliDocument, roots: Node[], children?: Map<string, Node[]>): Node[] {
  let idx = children;
  const kids = (id: string) => {
    if (!idx) { idx = childIndexes.get(doc); if (!idx) { idx = buildChildIndex(doc); childIndexes.set(doc, idx); } }
    return idx.get(id) ?? [];
  };
  const out: Node[] = [];
  const walk = (id: string) => {
    for (const c of kids(id)) {
      if (c.type === "instance") { if (c.exposed && c.component && !c.component.overrides?.length && !c.propRefs?.swap) out.push(c); continue; }
      walk(c.id);
    }
  };
  for (const r of roots) walk(r.id);
  return out;
}

export type StateSelector = ":hover" | ":active" | ":focus-visible";
const STATE_VALUES: [RegExp, StateSelector][] = [
  [/^(hover|hovered|on ?hover|mouse ?over|hovering)$/i, ":hover"],
  [/^(pressed|press|down|clicked|gedr(ü|ue)ckt|klick|clicking|tap(ped)?)$/i, ":active"],
  [/^(focus|focused|focus[- ]?visible|fokus|fokussiert)$/i, ":focus-visible"],
];
const REST_VALUE = /^(default|rest|resting|normal|enabled|idle|standard|base|regular|initial|none|ruhe(zustand)?|neutral)$/i;
/** Wert einer Achse als Interaktionszustand („Active“ nur, wenn es kein „Inactive“ gibt – sonst ist es eine Auswahl) */
function stateSelector(value: string, all: string[]): StateSelector | undefined {
  const v = value.trim();
  for (const [re, sel] of STATE_VALUES) if (re.test(v)) return sel;
  if (/^active$/i.test(v) && !all.some((x) => /^(inactive|inaktiv|not active)$/i.test(x.trim()))) return ":active";
  return undefined;
}

export function componentPropNames(doc: MoqliDocument, id: string, children?: Map<string, Node[]>): ComponentPropNames | undefined {
  let holder = doc.nodes[id];
  if (holder?.type === "component" && holder.parentId && doc.nodes[holder.parentId]?.type === "component-set") holder = doc.nodes[holder.parentId]!;
  if (!holder || (holder.type !== "component" && holder.type !== "component-set")) return undefined;
  let variants = holder.type === "component-set"
    ? (children?.get(holder.id) ?? Object.values(doc.nodes).filter((n) => n.parentId === holder!.id)).filter((n) => n.type === "component").sort((a, b) => (a.position < b.position ? -1 : a.position > b.position ? 1 : 0))
    : [holder];
  const allParsed = variants.map((v) => (holder!.type === "component-set" ? parseVariantName(v.name) : {}));
  const allValues = new Map<string, string[]>();
  for (const p of allParsed) for (const [k, v] of Object.entries(p)) { const l = allValues.get(k) ?? []; if (!l.includes(v)) l.push(v); allValues.set(k, l); }
  // Interaktionszustände (Hover, Gedrückt, Fokus) einer Achse mit Ruhezustand: keine eigenen Varianten im Code
  const stateRest: ComponentPropNames["stateRest"] = new Map();
  for (const [k, l] of allValues) {
    const pseudo = new Map<string, StateSelector>();
    for (const v of l) { const sel = stateSelector(v, l); if (sel) pseudo.set(v, sel); }
    // Achse „Focus“ bzw. „Hover“ mit true/false
    const named = stateSelector(k, []);
    if (named && l.every((v) => v === "true" || v === "false") && l.includes("true") && l.includes("false")) pseudo.set("true", named);
    const others = l.filter((v) => !pseudo.has(v));
    if (!pseudo.size || !others.length) continue;
    stateRest.set(k, { rest: others.find((v) => REST_VALUE.test(v.trim()) || v === "false") ?? others[0]!, pseudo });
  }
  const isState = (p: Record<string, string>) => [...stateRest].find(([k, x]) => p[k] !== undefined && x.pseudo.has(p[k]!));
  const states: ComponentPropNames["states"] = [];
  const keep: number[] = [];
  allParsed.forEach((p, i) => {
    const st = isState(p);
    if (st) states.push({ variant: variants[i]!, parsed: p, axis: st[0], selector: st[1].pseudo.get(p[st[0]]!)!, rest: st[1].rest });
    else keep.push(i);
  });
  // ohne Ruhezustand bleibt alles Variante
  const plain = keep.length ? keep : allParsed.map((_, i) => i);
  if (!keep.length) states.length = 0;
  variants = plain.map((i) => variants[i]!);
  const parsed = plain.map((i) => allParsed[i]!);
  const values = new Map<string, string[]>();
  for (const p of parsed) for (const [k, v] of Object.entries(p)) { const l = values.get(k) ?? []; if (!l.includes(v)) l.push(v); values.set(k, l); }
  const taken = new Set(["className"]);
  const claim = (base: string) => { let b = base, i = 2; while (taken.has(b)) b = `${base}${i++}`; taken.add(b); return b; };
  const axes: ComponentPropNames["axes"] = new Map();
  for (const [k, l] of values) {
    if (stateRest.has(k) && l.length < 2) continue; // nur Ruhezustand übrig: keine Prop
    axes.set(k, { ident: claim(propIdent(k)), values: l, boolean: l.every((x) => x === "true" || x === "false") });
  }
  const defs: ComponentPropNames["defs"] = new Map();
  const stateProps: ComponentPropNames["stateProps"] = new Map();
  const list = (variants[0] ? componentPropDefs(doc, variants[0].id).filter((d) => d.type !== "instance-swap" || (typeof d.default === "string" && !!doc.nodes[d.default])) : []).filter((d) => {
    const sel = d.type === "boolean" && d.default === false ? stateSelector(d.name.replace(/\p{No}|\p{So}/gu, ""), []) : undefined;
    if (sel) stateProps.set(d.id, sel);
    return !sel;
  });
  // Text und Slots zuerst; Boolean, das mit einem Text gleich heißt („✏️ hint“ und „hint“), wird showHint
  for (const d of [...list.filter((d) => d.type !== "boolean"), ...list.filter((d) => d.type === "boolean")]) {
    let base = propIdent(d.name);
    if (d.type === "boolean" && taken.has(base)) base = `show${base[0]!.toUpperCase()}${base.slice(1)}`;
    defs.set(d.id, { ident: claim(base), def: d });
  }
  const exposed: ComponentPropNames["exposed"] = new Map();
  for (const c of exposedInstances(doc, variants, children)) if (!exposed.has(c.name)) exposed.set(c.name, { ident: claim(`${propIdent(c.name) || "nested"}Props`), componentId: c.component!.componentId });
  return { holder, variants, parsed, axes, defs, states, stateRest, stateProps, exposed };
}

/**
 * Overrides einer Instanz, die nur Eigenschaftswerte verschachtelter Instanzen mit „Eigenschaften nach außen zeigen“
 * setzen, als Props (`buttonProps={{ label: "OK" }}`); sonst undefined (Text- und Boolean-Eigenschaften)
 */
function exposedPropsJsx(doc: MoqliDocument, n: Node): [string, string][] | undefined {
  const list = n.component?.overrides;
  const compId = n.component?.componentId;
  if (!list?.length || !compId || !doc.nodes[compId]) return undefined;
  const names = componentPropNames(doc, compId);
  if (!names?.exposed.size) return undefined;
  const nested = exposedInstances(doc, [doc.nodes[compId]!]);
  const groups = new Map<string, Record<string, unknown>>();
  for (const o of list) {
    if (o.path.length !== 1 || Object.keys(o.props).some((k) => k !== "componentProps")) return undefined;
    const c = nested.find((x) => overrideKey(x) === o.path[0]);
    if (!c || !names.exposed.has(c.name)) return undefined;
    groups.set(c.name, { ...groups.get(c.name), ...o.props.componentProps });
  }
  const out: [string, string][] = [];
  for (const [layer, values] of groups) {
    const e = names.exposed.get(layer)!;
    const inner = componentPropNames(doc, e.componentId);
    if (!inner) return undefined;
    const fields: string[] = [];
    for (const [pid, v] of Object.entries(values)) {
      const d = inner.defs.get(pid);
      if (!d || (d.def.type !== "text" && d.def.type !== "boolean")) return undefined;
      if (v !== d.def.default) fields.push(`${d.ident}: ${JSON.stringify(v)}`);
    }
    if (fields.length) out.push([e.ident, `{ ${fields.join(", ")} }`]);
  }
  return out;
}

/** Variablenname im Komponentencode für eine Instance-Swap-Prop (iconType → IconTypeComponent) */
const swapVar = (ident: string) => `${ident[0]!.toUpperCase()}${ident.slice(1)}Component`;

/** Komponente als Wert einer Instance-Swap-Prop: `Name` oder `(p) => <Name variante="x" {...p} />` */
function swapTargetJsx(doc: MoqliDocument, compId: string): { name: string; holder: string; jsx: string } | undefined {
  const names = componentPropNames(doc, compId);
  if (!names) return undefined;
  const name = componentIdent(names.holder.name);
  const variant = names.holder.type === "component-set" ? parseVariantName(doc.nodes[compId]!.name) : {};
  const props: string[] = [];
  for (const [axis, a] of names.axes) {
    const st = names.stateRest.get(axis);
    const v = st?.pseudo.has(variant[axis]!) ? st.rest : variant[axis];
    if (v === undefined || v === names.parsed[0]![axis]) continue;
    props.push(a.boolean ? (v === "true" ? ` ${a.ident}` : ` ${a.ident}={false}`) : ` ${a.ident}=${JSON.stringify(v)}`);
  }
  return { name, holder: names.holder.id, jsx: props.length ? `(p) => <${name}${props.join("")} {...p} />` : name };
}

/** Ebene, die nur im Zustand vorkommt (z. B. Tönung bei Hover): wird im Ruhezustand mitgerendert und ausgeblendet */
interface StateExtra { parent: string; after: string | undefined; node: ResolvedNode }
/**
 * Pseudoklassen-Abweichungen eines Zustands gegenüber dem Ruhezustand: Adresse (im Ruhezustand) → CSS,
 * dazu Ebenen, die nur im Zustand vorkommen
 */
function stateDiffs(doc: MoqliDocument, rest: ResolvedNode, state: ResolvedNode): { diffs: Map<string, CssProps>; extras: StateExtra[] } {
  const out = new Map<string, CssProps>();
  const extras: StateExtra[] = [];
  const walk = (a: ResolvedNode, b: ResolvedNode, pa: Node | undefined, pb: Node | undefined) => {
    const ca = nodeToCss(doc, a.node, { ...(pa ? { parent: pa } : {}), isRoot: !pa });
    const cb = nodeToCss(doc, b.node, { ...(pb ? { parent: pb } : {}), isRoot: !pb });
    const d: CssProps = {};
    for (const [k, v] of Object.entries(cb)) if (k !== "position" && ca[k] !== v) d[k] = v;
    for (const k of Object.keys(ca)) if (k !== "position" && cb[k] === undefined) d[k] = k === "box-shadow" || k === "border" || k === "background" ? "none" : "unset";
    if (Object.keys(d).length) out.set(a.address, d);
    const taken = new Map<number, string>();
    a.children.forEach((c, i) => {
      const same = b.children[i] && !taken.has(i) && b.children[i]!.node.name === c.node.name ? i : b.children.findIndex((x, j) => !taken.has(j) && x.node.name === c.node.name);
      if (same < 0) { out.set(c.address, { display: "none" }); return; } // im Zustand nicht da
      taken.set(same, c.address);
      walk(c, b.children[same]!, a.node, b.node);
    });
    // nur im Zustand: hinter dem vorigen gemeinsamen Geschwister einfügen
    let after: string | undefined;
    b.children.forEach((x, j) => {
      if (taken.has(j)) { after = taken.get(j); return; }
      extras.push({ parent: a.address, after, node: x });
      after = x.address;
    });
  };
  walk(rest, state, undefined, undefined);
  return { diffs: out, extras };
}

/** Ruhezustand mit den Zusatzebenen der Zustände (neue Knoten, der Baum selbst bleibt unverändert) */
function withExtras(tree: ResolvedNode, extras: StateExtra[]): ResolvedNode {
  if (!extras.length) return tree;
  const map = (r: ResolvedNode): ResolvedNode => {
    const mine = extras.filter((e) => e.parent === r.address);
    let children = r.children.map(map);
    for (const e of mine) {
      const i = e.after === undefined ? 0 : children.findIndex((c) => c.address === e.after) + 1;
      children = [...children.slice(0, i), e.node, ...children.slice(i)];
    }
    return mine.length || children.some((c, i) => c !== r.children[i]) ? { ...r, children } : r;
  };
  return map(tree);
}

/** Eine Komponente bzw. ein Komponentenset als React-Komponente */
export interface ComponentCode {
  name: string;
  tsx: string;
  css: string;
  /** weitere erzeugte Komponenten, die diese verwendet (Komponenten- bzw. Set-IDs) */
  components: string[];
  props: { name: string; type: string; default?: string | boolean; component?: string; componentName?: string; componentId?: string; /** Prop einer verschachtelten Instanz (Ebenenname) */ nested?: string }[];
}

/**
 * Komponente oder Set als React-Komponente mit Props: Varianten-Eigenschaften als String-Unions (Standard ist die
 * erste Variante), Text-Eigenschaften als string, Boolean-Eigenschaften blenden die gebundenen Ebenen ein und aus,
 * Slots als ReactNode. Weitere HTML-Attribute (className, data-*, Ereignisse) gehen an die oberste Ebene.
 */
export function generateComponentParts(doc: MoqliDocument, id: string, opts: Pick<ReactOptions, "codeLinks" | "a11y" | "componentImport" | "lottieImport"> & { children?: Map<string, Node[]>; styling?: "css" | "tailwind" } = {}): ComponentCode {
  const styling = opts.styling ?? "css";
  const names = componentPropNames(doc, id, opts.children);
  if (!names || names.holder.id !== id) throw new Error("Keine Komponente");
  const { holder, variants, parsed, axes, states } = names;
  if (!variants.length) throw new Error(`${holder.name} hat keine Varianten`);
  const resolve = (nid: string) => resolveTree(doc, nid, { includeBoundHidden: true, ...(opts.children ? { children: opts.children } : {}) });
  // Interaktionszustände: Abweichungen vom passenden Ruhezustand (gleiche übrige Achsen) je Variante
  const stateCss = variants.map(() => [] as { selector: StateSelector; diffs: Map<string, CssProps>; extras: StateExtra[] }[]);
  const restTrees = new Map<number, ResolvedNode | undefined>();
  for (const st of states) {
    const i = parsed.findIndex((p) => p[st.axis] === st.rest && Object.entries(st.parsed).every(([k, v]) => k === st.axis || p[k] === v));
    if (i < 0) continue;
    if (!restTrees.has(i)) restTrees.set(i, resolve(variants[i]!.id));
    const a = restTrees.get(i), b = resolve(st.variant.id);
    if (!a || !b) continue;
    const { diffs, extras } = stateDiffs(doc, a, b);
    if (diffs.size || extras.length) stateCss[i]!.push({ selector: st.selector, diffs, extras });
  }
  const focusable = states.some((s) => s.selector === ":focus-visible") || [...names.stateProps.values()].includes(":focus-visible");
  const name = componentIdent(holder.name);
  const defIdent = new Map([...names.defs].map(([k, v]) => [k, v.ident]));
  const defs = [...names.defs.values()].map((x) => x.def);

  const classes = new Map<string, number>();
  const css: string[] = [];
  const imports = new Set<string>();
  const comps = new Set<string>();
  const listData: ReactList[] = [];
  const listProps = new Map<string, string>();
  const bodies = variants.map((v, vi) => {
    const base = restTrees.get(vi) ?? resolve(v.id);
    if (!base) return undefined;
    const sc = stateCss[vi]!;
    const tree = withExtras(base, sc.flatMap((x) => x.extras));
    const clsOf = new Map<string, string>();
    /** Ebenen an Zustands-Eigenschaften (z. B. Fokusring): Adresse → Pseudoklasse */
    const stateLayers = new Map<string, StateSelector>();
    for (const x of sc) for (const e of x.extras) stateLayers.set(e.node.address, x.selector);
    const tw = (r: ResolvedNode) => {
      const out: string[] = [];
      if (r.address === tree.address && sc.some((x) => [...x.diffs.keys()].some((k) => k !== tree.address))) out.push("group");
      for (const { selector, diffs } of sc) {
        const d = diffs.get(r.address);
        if (!d) continue;
        const pre = selector.slice(1);
        out.push(...cssToTailwind(d).split(" ").filter(Boolean).map((c) => (r.address === tree.address ? `${pre}:${c}` : `group-${pre}:${c}`)));
      }
      return out.length ? out.join(" ") : undefined;
    };
    const parts = generateReactParts(doc, tree, {
      styling, instances: "component", componentName: name, classes, rootClass: "className", rootSpread: focusable ? "tabIndex={0} {...rest}" : "{...rest}", instanceLayout: true,
      // Listen (z. B. Tabellenzeilen): Daten je Variante als Konstante, eigene Daten über eine Prop
      lists: true, listConst: (ident) => `${ident.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toUpperCase()}${vi ? `_${vi + 1}` : ""}`, listSource: (ident, c) => `(${ident} ?? ${c})`,
      ...(styling === "css" ? { classOf: (r: ResolvedNode, c: string) => { clsOf.set(r.address, c); } } : { addClass: (r: ResolvedNode) => {
        const sel = stateLayers.get(r.address);
        const own = sel ? `group-[:not(${sel})]:hidden` : undefined;
        return [r.address === tree.address && stateLayers.size ? "group" : undefined, own, tw(r)].filter(Boolean).join(" ") || undefined;
      } }),
      componentImport: opts.componentImport ?? ((c) => `./${c}`),
      ...(opts.codeLinks ? { codeLinks: opts.codeLinks } : {}), ...(opts.a11y ? { a11y: opts.a11y } : {}), ...(opts.lottieImport ? { lottieImport: opts.lottieImport } : {}),
      props: (r) => {
        if (r.address.includes(";")) return undefined;
        const refs = r.node.propRefs ?? {};
        const out: { text?: string; visible?: string; slot?: string; swap?: string; spread?: string } = {};
        if (r.node.type === "instance" && r.node.exposed && names.exposed.has(r.node.name)) out.spread = names.exposed.get(r.node.name)!.ident;
        if (refs.swap && defIdent.has(refs.swap) && r.node.type === "instance") out.swap = swapVar(defIdent.get(refs.swap)!);
        if (refs.characters && r.node.type === "text" && defIdent.has(refs.characters)) out.text = defIdent.get(refs.characters)!;
        if (refs.visible && defIdent.has(refs.visible)) out.visible = defIdent.get(refs.visible)!;
        else if (refs.visible && names.stateProps.has(refs.visible)) stateLayers.set(r.address, names.stateProps.get(refs.visible)!);
        if (refs.slot && defIdent.has(refs.slot)) out.slot = defIdent.get(refs.slot)!;
        return Object.keys(out).length ? out : undefined;
      },
    });
    if (parts.css) css.push(parts.css);
    for (const i of parts.imports) if (i.includes("{ MoqliLottie }")) imports.add(i);
    // Zustände als Pseudoklassen an der obersten Ebene (z. B. .button:hover .label)
    const rootCls = clsOf.get(tree.address);
    if (styling === "css" && rootCls) for (const { selector, diffs } of sc) for (const [addr, d] of diffs) {
      const c = clsOf.get(addr);
      if (!c || !parts.css?.includes(`.${c} {`)) continue; // als Komponentenaufruf gerendert
      css.push(`${addr === tree.address ? `.${rootCls}${selector}` : `.${rootCls}${selector} .${c}`} {\n${cssText(d, "  ")}\n}`);
    }
    if (styling === "css" && rootCls) for (const [addr, sel] of stateLayers) {
      const c = clsOf.get(addr);
      if (c && addr !== tree.address) css.push(`.${rootCls}:not(${sel}) .${c} {\n  display: none;\n}`);
    }
    for (const i of parts.imports) if (!i.startsWith("import styles ")) imports.add(i);
    for (const c of parts.components) if (c !== holder.id) comps.add(c);
    let body = parts.body;
    for (const l of parts.lists) {
      // gleiche Daten wie in einer anderen Variante: deren Konstante verwenden
      const same = listData.find((x) => x.type === l.type && x.items.join("\n") === l.items.join("\n"));
      if (same) body = body.split(`?? ${l.constName})`).join(`?? ${same.constName})`);
      else listData.push(l);
      if (!listProps.has(l.ident)) listProps.set(l.ident, l.type);
    }
    return body;
  });

  const props = componentPropList(doc, id, opts.children);
  const fields = props.map((p) => {
    const axis = [...axes].find(([, a]) => a.ident === p.name)?.[0];
    const label = axis !== undefined ? `Variante „${axis}“` : (defs.find((d) => defIdent.get(d.id) === p.name)?.name ?? p.name).replace(/\*\//g, "* /");
    return `  /** ${label} */\n  ${p.name}?: ${p.type};`;
  });
  for (const [ident, type] of listProps) fields.push(`  /** Daten der Liste (Standard: wie im Entwurf) */\n  ${ident}?: ${type}[];`);
  const destructure = [
    ...listProps.keys(),
    ...props.map((p) => (p.type.startsWith("ComponentType") ? `${p.name}: ${swapVar(p.name)}${p.component ? ` = ${p.component}` : ""}` : p.default !== undefined ? `${p.name} = ${JSON.stringify(p.default)}` : p.name)),
    "className", "...rest",
  ].join(", ");
  const indent = (body: string) => body.split("\n").map((l) => `  ${l}`).join("\n");
  const variantCond = (i: number) => [...axes].filter(([a, x]) => x.values.length > 1 && parsed[i]![a] !== undefined)
    .map(([a, x]) => (x.boolean ? (parsed[i]![a] === "true" ? x.ident : `!${x.ident}`) : `${x.ident} === ${JSON.stringify(parsed[i]![a])}`)).join(" && ");
  const blocks: string[] = [];
  bodies.forEach((b, i) => {
    if (i === 0 || b === undefined) return;
    const c = variantCond(i);
    if (c) blocks.push(`  if (${c}) {\n    return (\n${indent(b)}\n    );\n  }`);
  });
  const omit = props.map((p) => JSON.stringify(p.name)).join(" | ");
  const reactTypes = ["HTMLAttributes", ...(props.some((p) => p.nested) ? ["ComponentProps"] : []), ...(props.some((p) => p.type.startsWith("ComponentType")) ? ["ComponentType"] : []), ...(props.some((p) => p.type === "ReactNode") ? ["ReactNode"] : [])].join(", ");
  // Standardkomponenten der Instance-Swap-Props importieren und mit erzeugen
  for (const p of props) if (p.componentName && p.componentId) {
    const path = opts.componentImport?.(p.componentName) ?? `./${p.componentName}`;
    if (![...imports].some((i) => i.includes(`{ ${p.componentName} }`) || i.includes(`{ ${p.componentName},`))) imports.add(`import { ${p.componentName} } from "${path}";`);
    if (p.componentId !== holder.id) comps.add(p.componentId);
  }
  const tsx = [
    `import type { ${reactTypes} } from "react";`,
    ...(styling === "css" ? [`import styles from "./${name}.module.css";`] : []),
    ...imports,
    "",
    ...listData.flatMap((l) => [listConstText(l), ""]),
    `export interface ${name}Props extends ${omit ? `Omit<HTMLAttributes<HTMLElement>, ${omit}>` : "HTMLAttributes<HTMLElement>"} {`,
    ...fields,
    "}",
    "",
    `export function ${name}({ ${destructure} }: ${name}Props) {`,
    ...blocks,
    `  return (\n${bodies[0] ?? "    null"}\n  );`,
    "}",
    "",
  ].join("\n");
  return { name, tsx, css: css.join("\n\n"), components: [...comps], props };
}

/** Props einer Komponente bzw. eines Sets, wie sie die erzeugte React-Komponente hat (Name, TS-Typ, Standard) */
export function componentPropList(doc: MoqliDocument, id: string, children?: Map<string, Node[]>): ComponentCode["props"] {
  const names = componentPropNames(doc, id, children);
  if (!names) return [];
  const out: ComponentCode["props"] = [];
  for (const [axis, a] of names.axes) out.push({ name: a.ident, type: a.boolean ? "boolean" : a.values.map((x) => JSON.stringify(x)).join(" | "), default: a.boolean ? names.parsed[0]![axis] === "true" : names.parsed[0]![axis]! });
  for (const { ident, def } of names.defs.values()) {
    if (def.type === "instance-swap") {
      const t = typeof def.default === "string" ? swapTargetJsx(doc, def.default) : undefined;
      out.push({ name: ident, type: "ComponentType<{ className?: string }>", ...(t ? { component: t.jsx, componentName: t.name, componentId: t.holder } : {}) });
      continue;
    }
    out.push({ name: ident, type: def.type === "text" ? "string" : def.type === "boolean" ? "boolean" : "ReactNode", ...(def.type === "text" || def.type === "boolean" ? { default: def.default as string | boolean } : {}) });
  }
  for (const [layer, { ident, componentId }] of names.exposed) {
    const inner = componentPropNames(doc, componentId, children);
    if (inner) out.push({ name: ident, type: `Partial<ComponentProps<typeof ${componentIdent(inner.holder.name)}>>`, nested: layer });
  }
  return out;
}

/**
 * Erzeugte Komponenten samt allen, die sie verwenden, als Dateien unter `dir` (Name.tsx, bei CSS-Modulen
 * Name.module.css). Gleichnamige Komponenten landen nur einmal im Ergebnis (Hinweis in warnings).
 */
export function componentFiles(doc: MoqliDocument, ids: string[], opts: { styling?: "css" | "tailwind"; codeLinks?: ReactOptions["codeLinks"]; children?: Map<string, Node[]>; dir?: string; componentImport?: (name: string) => string; lottieImport?: string } = {}): { files: Record<string, string>; components: { id: string; name: string }[]; warnings: string[] } {
  const dir = opts.dir ?? "components";
  const files: Record<string, string> = {};
  const components: { id: string; name: string }[] = [];
  const warnings: string[] = [];
  const queue = [...ids], done = new Set<string>(), names = new Set<string>();
  while (queue.length) {
    const id = queue.shift()!;
    if (done.has(id)) continue;
    done.add(id);
    let c: ComponentCode;
    try { c = generateComponentParts(doc, id, { ...(opts.styling ? { styling: opts.styling } : {}), ...(opts.codeLinks ? { codeLinks: opts.codeLinks } : {}), ...(opts.children ? { children: opts.children } : {}), ...(opts.componentImport ? { componentImport: opts.componentImport } : {}), ...(opts.lottieImport ? { lottieImport: opts.lottieImport } : {}) }); }
    catch (e) { warnings.push(`Komponente „${doc.nodes[id]?.name ?? id}“: ${(e as Error).message}`); continue; }
    if (names.has(c.name)) { warnings.push(`Zwei Komponenten heißen „${c.name}“ – nur eine ist dabei (umbenennen)`); continue; }
    names.add(c.name);
    files[`${dir}/${c.name}.tsx`] = c.tsx;
    if ((opts.styling ?? "css") === "css") files[`${dir}/${c.name}.module.css`] = `${c.css}\n`;
    components.push({ id, name: c.name });
    queue.push(...c.components);
  }
  return { files, components, warnings };
}

export { easingCss, motionCss, motionCssText, motionIdent, springLinear, type MotionCss } from "./motion-css.ts";
export { animationLength, exportLottie, svgPathToLottie, validateLottie, type LottieAnimation, type LottieBezier, type LottieExport, type LottieKeyframe, type LottieOptions, type LottieProp } from "./lottie.ts";
export { exportSvg, patternCellSvg, type SvgExport, type SvgOptions } from "./svg.ts";
export { layerIds, roundSvgNumbers, textLines } from "./svgopts.ts";
export { APP_ICON_FILES, buildReactProject, findAppIcon, type ProjectFont, type ReactProject, type ReactProjectOptions } from "./react-project.ts";
export { buildNativeApp, type NativeApp, type NativeNode, type NativeOptions, type NativeProject } from "./native.ts";
export { buildReactNativeProject } from "./react-native.ts";
export { buildSwiftUIProject, swiftUISnippet } from "./swiftui.ts";
export { buildComposeProject, composeSnippet } from "./compose.ts";
export { calcOf, exportStyleDictionary, exportTokens, type StyleDictionaryExport, type TokenExport, type TokenFormat } from "./tokens.ts";
export { importTokens, parseColor, parseNumber, type TokenImport, type TokenImportOptions } from "./tokens-import.ts";
export { A11Y_ROLES, a11yJsx, apcaContrast, backdropOf, checkAccessibility, accessibilitySteps, runSteps, type A11yOptions, isLibraryInstance, type A11yIssue, type A11yReport, type A11yRule, type FocusStop, type A11yAnnotation, type A11yRole, checkContrast, contrastRatio, luminance, over, type ContrastOptions, type ContrastResult } from "./a11y.ts";
export { detectFormat, exportTranslations, I18N_EXT, I18N_FORMATS, languageMessages, languageStats, mergeTranslations, parseTranslations, type I18nFormat, type ImportResult, type MergeResult } from "./i18n.ts";
export { checkTextExpansion, expansionFor, extractStrings, isTranslatable, pseudoLocalize, type ExpansionIssue, type ExpansionOptions, type StringEntry } from "./l10n.ts";
export { groupChecks, summarizeChecks, type CheckEntry, type CheckGroup, type CheckItem, type CheckSummary, type Severity } from "./checks.ts";
export { coverageOf, coverageTally, designCoverage, tokenHygiene, type CoverageTally, type CoverageMetric, type DesignCoverage, type TokenCollision, type TokenHygiene } from "./coverage.ts";
export { lintConfigFromRules, mergeDesignRules, normalizeDesignRules, type DesignRules, type ReadyGate, type RuleSeverity } from "./designrules.ts";
export { checkCreates, LOCAL_COMPONENT_GATES, MIN_JUSTIFICATION, nameTokens, similarPatterns, type CatalogEntry, type CreateFinding, type LocalComponentsGate, type PatternMatch } from "./creategate.ts";
export { LINT_RULES, componentNameIndex, lintContext, lintDocument, lintFixPatch, lintTree, summarizeLint, type LintConfig, type LintContext, type LintFix, type LintIssue, type LintRule, type LintSummary } from "./lint.ts";
export { ANNOTATION_PROPERTIES, ANNOTATION_PROPERTY_LABEL, annotationValues, type AnnotationProperty } from "./annotate.ts";
export { scanReactComponents, scanReactSource, type CodeComponent, type CodeProp, type CodePropType } from "./react-scan.ts";
export { connectCodeComponents, connectableComponents, type CodeConnection, type ConnectReport, type PropMap, type PropMapping } from "./code-connect.ts";
export { CONNECT_LANGS, cleanSnippets, codeConnectSnippet, connectHolder, connectProps, connectValues, langComponent, langMapping, snippetText, type ConnectLang, type ConnectLink, type ConnectProp, type ConnectSnippet, type LangPropMapping, type LangSnippet, type LangSnippets } from "./code-connect-langs.ts";
export { collectDevAssets, countDevAssets, DEV_ASSET_LABEL, ICON_EXPORT, ICON_MAX, IMAGE_EXPORT, isIconLike, pageDevAssets, type DevAsset, type DevAssetKind, type DevAssetMark } from "./devassets.ts";
export { buildDocsPage, docComponents, docsAnchor, generateStories, usageExample, type DocComponent, type DocsCodeLink, type DocsOptions } from "./component-docs.ts";
export { colorTokens, contrastMatrix, fromOklch, gamutOf, harmony, HARMONY_LABEL, hexOf, oklchCss, parseHex, scaleVariables, SCALE_STEPS, suggestFix, toOklch, tokenRole, tonalScale, type ColorToken, type ContrastFix, type ContrastPair, type Gamut, type Harmony, type Oklch, type ScaleStep } from "./colorstudio.ts";
export { buildA11yReport, CRITERIA, suggestA11y, summarizeReport, type A11ySuggestion, type Criterion, type CriterionStatus, type ReportFrame, type ReportSummary } from "./a11y-assist.ts";
export { detectDelimiter, excelDate, findJsonList, parseCsv, parseCsvRows, parseDataFile, parseJsonData, parseXlsx, readXlsx, type DataFileKind, type DataTable, type XlsxBook } from "./data.ts";
export { base64, buildFigmaBundle, figmaPath, type FigmaExportOptions } from "./figma-export.ts";
export * from "./figma-bundle.ts";
export { checkPlatform, screenPlatform, type PlatformIssue, type PlatformRule } from "./platform.ts";
export { generateFluent, fluentToken, fluentIconName, type FluentOptions, type FluentResult } from "./fluent.ts";
export { buildFluentProject, type FluentProject, type FluentProjectOptions } from "./fluent-project.ts";
export { checkPatterns, describePattern, mergePatterns, normalizePatterns, parsePatternRef, patternsFor, type PatternIssue, type PatternRule } from "./patterns.ts";
export { DEV_UNITS, DEV_UNIT_LABEL, DEFAULT_UNIT_PREFS, cleanRemBase, convertCssUnits, formatLength, parseUnitPrefs, toUnit, type DevUnit, type UnitPrefs } from "./units.ts";
