/**
 * SVG-Export einer Ebene samt Unterebenen (Dev Mode → Export).
 *
 * Grundlage ist der aufgelöste Baum (`resolveTree`), damit auch Ebenen in Instanzen mit ihren Overrides
 * exportiert werden. Gezeichnet wird aus der vorberechneten Geometrie wie im Renderer: Füllflächen,
 * Konturen als Flächen, Text als Glyphenpfade (unabhängig von installierten Schriften).
 *
 * Unterstützt: Volltonfarben, lineare, radiale und Rauten-Verläufe (Raute als radial wie im Renderer), Bildfüllungen
 * (eingebettet, Füllen/Einpassen/Zuschneiden/Kacheln), Deckkraft, Mischmodi (CSS `mix-blend-mode`), Beschneidung,
 * Masken (Alpha, Kontur, Luminanz), Schlagschatten und Innenschatten (mit Ausdehnung nach Figmas Regel),
 * Ebenenunschärfe, Text-Kontur (aus den Glyphen).
 * Nicht: Winkel-Verläufe (→ erste Farbe; SVG kennt keine), Hintergrundunschärfe – sie landen in `warnings`.
 *
 * `pdfLimits` nennt Dinge, die im SVG stimmen, die der Vektor-PDF-Weg (svg2pdf) aber nicht kann (Filter, Mischmodi).
 */
import { aabb, ellipseArcSvg, glyphMatrix, hasArc, textPathSvgParts, vectorToSvg, patternCell, patternOffset, resolveTree, shadowSpreadApplies, smoothRectPath, type Color, type Effect, type Matrix, type MoqliDocument, type Node, type Paint } from "@moqli/model";
import type { ResolvedNode } from "@moqli/model";
import { applyTextCase, fontWeightOf, layerIds, roundSvgNumbers, textLines } from "./svgopts.ts";

const RECT_TYPES = new Set<Node["type"]>(["frame", "component", "component-set", "instance", "section", "rectangle"]);
const n4 = (v: number) => String(Math.round(v * 10000) / 10000);
/** Farbe als #rrggbb – versteht jedes Programm (auch PDF-Wandler, die kein „rgb(r g b)“ kennen) */
const rgb = (c: Color) => `#${[c.r, c.g, c.b].map((v) => Math.max(0, Math.min(255, Math.round(v * 255))).toString(16).padStart(2, "0")).join("")}`;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const matrix = (m: readonly number[]) => `matrix(${m.map(n4).join(" ")})`;

export interface SvgExport { svg: string; warnings: string[]; pdfLimits: string[] }
export interface SvgOptions {
  /** Bilddaten nach Hash (z. B. `RenderContext.images`); ohne sie werden Bildfüllungen grau */
  images?: Map<string, Uint8Array> | ((hash: string) => Uint8Array | undefined);
  /** Vorsilbe der IDs in `<defs>` (eingebettete Muster-Quellen brauchen eigene) */
  idPrefix?: string;
  /** Quellen der Muster, die gerade ausgegeben werden (gegen Muster, die sich selbst enthalten) */
  patternStack?: string[];
  /** Text als Glyphenpfade (Standard); `false` = `<text>` mit Schriftangaben (braucht die Schrift beim Betrachter) */
  outlineText?: boolean;
  /** `id`-Attribute aus den Ebenennamen (eindeutig, gültige XML-Namen) */
  includeIds?: boolean;
  /** Konturen als `stroke`-Attribut statt als Flächen, wo es geht; Zahlen auf zwei Nachkommastellen */
  simplifyStroke?: boolean;
  /**
   * Drehung/Spiegelung der Ebene ohne Verschiebung (wie `localRegion` im Bildexport): Der Inhalt steht dann in
   * einer äußeren Gruppe mit dieser Matrix, Größe und `viewBox` sind der gedrehte Umriss – wie auf der Fläche.
   */
  transform?: Matrix;
}

type PatternPaint = Extract<Paint, { type: "pattern" }>;

/**
 * Zelle einer Musterfüllung als eigenständiges SVG (Breite × Höhe der Zelle, Kacheln darin; bei Sechsecken
 * mit den versetzten Kacheln). `undefined`, wenn die Quelle fehlt oder sich selbst enthält.
 */
export function patternCellSvg(doc: MoqliDocument, p: PatternPaint, opts: SvgOptions = {}): { svg: string; w: number; h: number; offsetX: (width: number) => number; warnings: string[] } | undefined {
  const stack = opts.patternStack ?? [];
  if (stack.includes(p.sourceId) || stack.length > 4) return undefined;
  const tree = resolveTree(doc, p.sourceId, { includeHidden: false });
  const src = doc.nodes[p.sourceId];
  if (!tree || !src) return undefined;
  const inner = exportSvg(doc, { ...tree, node: { ...tree.node, transform: [1, 0, 0, 1, 0, 0] } }, { ...opts, transform: undefined, includeIds: false, idPrefix: `${opts.idPrefix ?? ""}p${stack.length}_`, patternStack: [...stack, p.sourceId] });
  const cell = patternCell(p, src.size);
  const tw = src.size.x * p.scale, th = src.size.y * p.scale;
  const body = inner.svg.trim().replace(/^<svg [^>]*>/, "").replace(/<\/svg>$/, "");
  const vb = `0 0 ${n4(Math.max(src.size.x, 0.01))} ${n4(Math.max(src.size.y, 0.01))}`;
  const tiles = cell.tiles.map((t) => `<svg x="${n4(t.x)}" y="${n4(t.y)}" width="${n4(tw)}" height="${n4(th)}" viewBox="${vb}" overflow="visible">${body}</svg>`).join("");
  const xlink = inner.svg.includes("xlink:") ? ` xmlns:xlink="http://www.w3.org/1999/xlink"` : "";
  return {
    svg: `<svg xmlns="http://www.w3.org/2000/svg"${xlink} width="${n4(cell.w)}" height="${n4(cell.h)}" viewBox="0 0 ${n4(cell.w)} ${n4(cell.h)}" fill="none">${tiles}</svg>`,
    w: cell.w, h: cell.h, offsetX: (width) => patternOffset(p, cell.w, tw, width), warnings: inner.warnings,
  };
}

type Shadow = Extract<Effect, { type: "drop-shadow" | "inner-shadow" }>;

export function exportSvg(doc: MoqliDocument, root: ResolvedNode, opts: SvgOptions = {}): SvgExport {
  const defs: string[] = [];
  const warnings = new Set<string>();
  const pdfLimits = new Set<string>();
  let seq = 0;
  let xlink = false;
  const id = (p: string) => `${opts.idPrefix ?? ""}${p}${++seq}`;
  const prefix = (opts.idPrefix ?? "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const defId = new RegExp(`^${prefix}[gimfc]\\d+$`);
  const layerId = opts.includeIds ? layerIds((x) => defId.test(x)) : undefined;
  const imageCache = new Map<string, { href: string; w?: number; h?: number } | null>();
  const imageBytes = (hash: string) => (typeof opts.images === "function" ? opts.images(hash) : opts.images?.get(hash));

  function image(hash: string) {
    let v = imageCache.get(hash);
    if (v === undefined) {
      const bytes = imageBytes(hash);
      const info = bytes ? imageInfo(bytes) : undefined;
      v = bytes && info ? { href: `data:${info.mime};base64,${base64(bytes)}`, ...(info.w ? { w: info.w, h: info.h } : {}) } : null;
      imageCache.set(hash, v);
    }
    return v;
  }

  const stopsOf = (p: Extract<Paint, { stops: unknown }>) =>
    p.stops.map((s) => `<stop offset="${n4(s.position)}" stop-color="${rgb(s.color)}"${s.color.a < 1 ? ` stop-opacity="${n4(s.color.a)}"` : ""}/>`).join("");
  const blendStyle = (b: Paint["blendMode"]) => {
    if (b === "normal" || b === "pass-through") return "";
    pdfLimits.add("Mischmodi");
    return ` style="mix-blend-mode:${b}"`;
  };

  /** Füllattribute für eine Farbe/einen Verlauf/ein Bild; undefined = nicht darstellbar. */
  function paintAttrs(p: Paint, size: { x: number; y: number }): string | undefined {
    if (!p.visible || p.opacity <= 0) return undefined;
    const op = p.opacity < 1 ? ` fill-opacity="${n4(p.opacity)}"` : "";
    switch (p.type) {
      case "solid": {
        const a = p.color.a * p.opacity;
        return `fill="${rgb(p.color)}"${a < 1 ? ` fill-opacity="${n4(a)}"` : ""}${blendStyle(p.blendMode)}`;
      }
      case "linear-gradient": {
        // Wie in der CSS-Ausgabe: Verlaufsvektor im normierten Raum der Ebene
        const t = p.transform;
        const sx = t[2] * 0.5 + t[4], sy = t[3] * 0.5 + t[5];
        const ex = t[0] + t[2] * 0.5 + t[4], ey = t[1] + t[3] * 0.5 + t[5];
        const gid = id("g");
        defs.push(`<linearGradient id="${gid}" gradientUnits="userSpaceOnUse" x1="${n4(sx * size.x)}" y1="${n4(sy * size.y)}" x2="${n4(ex * size.x)}" y2="${n4(ey * size.y)}">${stopsOf(p)}</linearGradient>`);
        return `fill="url(#${gid})"${op}${blendStyle(p.blendMode)}`;
      }
      case "radial-gradient": case "diamond-gradient": {
        // Verlaufsraum (Kreis um 0.5/0.5, Radius 0.5) → normierter Ebenenraum (p.transform) → Ebenenraum
        const t = p.transform;
        const gid = id("g");
        if (p.type === "diamond-gradient") warnings.add("Rauten-Verlauf als radialer Verlauf exportiert");
        defs.push(`<radialGradient id="${gid}" gradientUnits="userSpaceOnUse" cx="0.5" cy="0.5" r="0.5" gradientTransform="${matrix([size.x * t[0], size.y * t[1], size.x * t[2], size.y * t[3], size.x * t[4], size.y * t[5]])}">${stopsOf(p)}</radialGradient>`);
        return `fill="url(#${gid})"${op}${blendStyle(p.blendMode)}`;
      }
      case "image": {
        const img = image(p.imageHash);
        if (!img) {
          warnings.add("Bildfüllungen ohne Bilddaten (grau)");
          return `fill="#d9d9d9"${op}`;
        }
        const pid = id("i");
        const w = n4(size.x), h = n4(size.y);
        let body: string, pw = w, ph = h;
        if (p.scaleMode === "tile" && img.w && img.h) {
          const s = p.scale ?? 1;
          pw = n4(img.w * s); ph = n4(img.h * s);
          body = `<image xlink:href="${img.href}" width="${pw}" height="${ph}" preserveAspectRatio="none"/>`;
        } else if (p.scaleMode === "crop" && p.transform && img.w && img.h) {
          // Figma: transform bildet den normierten Ebenenraum auf den normierten Bildraum ab → umkehren
          const t = p.transform;
          const det = t[0] * t[3] - t[1] * t[2] || 1;
          const inv = [t[3] / det, -t[1] / det, -t[2] / det, t[0] / det, (t[2] * t[5] - t[3] * t[4]) / det, (t[1] * t[4] - t[0] * t[5]) / det];
          const m = [size.x * inv[0]! / img.w, size.y * inv[1]! / img.w, size.x * inv[2]! / img.h, size.y * inv[3]! / img.h, size.x * inv[4]!, size.y * inv[5]!];
          body = `<image xlink:href="${img.href}" width="${img.w}" height="${img.h}" preserveAspectRatio="none" transform="${matrix(m)}"/>`;
        } else {
          body = `<image xlink:href="${img.href}" width="${w}" height="${h}" preserveAspectRatio="xMidYMid ${p.scaleMode === "fit" ? "meet" : "slice"}"/>`;
        }
        xlink = true;
        defs.push(`<pattern id="${pid}" patternUnits="userSpaceOnUse" x="0" y="0" width="${pw}" height="${ph}">${body}</pattern>`);
        return `fill="url(#${pid})"${op}${blendStyle(p.blendMode)}`;
      }
      case "pattern": {
        const cell = patternCellSvg(doc, p, opts);
        if (!cell) { warnings.add("Musterfüllung ohne Quelle oder mit sich selbst als Quelle ausgelassen"); return undefined; }
        for (const w of cell.warnings) warnings.add(w);
        if (cell.svg.includes("xlink:")) xlink = true;
        const pid = id("m");
        const inner = cell.svg.replace(/^<svg [^>]*>/, "").replace(/<\/svg>$/, "");
        defs.push(`<pattern id="${pid}" patternUnits="userSpaceOnUse" x="${n4(cell.offsetX(size.x))}" y="0" width="${n4(cell.w)}" height="${n4(cell.h)}">${inner}</pattern>`);
        return `fill="url(#${pid})"${op}${blendStyle(p.blendMode)}`;
      }
      default: {
        warnings.add(`${p.type}: als Volltonfarbe (erste Farbe) exportiert`);
        const first = "stops" in p ? p.stops[0] : undefined;
        return first ? `fill="${rgb(first.color)}"${op}` : undefined;
      }
    }
  }

  const rectD = (n: Node) => {
    const w = n.size.x, h = n.size.y;
    if (n.type === "ellipse" && hasArc(n)) return ellipseArcSvg(n.size, n.arc!);
    if (n.type === "ellipse") {
      const rx = w / 2, ry = h / 2;
      return `M0 ${n4(ry)}A${n4(rx)} ${n4(ry)} 0 1 1 ${n4(w)} ${n4(ry)}A${n4(rx)} ${n4(ry)} 0 1 1 0 ${n4(ry)}Z`;
    }
    const r = n.cornerRadius;
    const [tl, tr, br, bl] = (Array.isArray(r) ? r : [r ?? 0, r ?? 0, r ?? 0, r ?? 0]).map((x) => Math.min(x, w / 2, h / 2));
    if (!tl && !tr && !br && !bl) return `M0 0H${n4(w)}V${n4(h)}H0Z`;
    if (n.cornerSmoothing) return smoothRectPath(w, h, [tl!, tr!, br!, bl!], n.cornerSmoothing);
    return `M${n4(tl!)} 0H${n4(w - tr!)}A${n4(tr!)} ${n4(tr!)} 0 0 1 ${n4(w)} ${n4(tr!)}V${n4(h - br!)}A${n4(br!)} ${n4(br!)} 0 0 1 ${n4(w - br!)} ${n4(h)}H${n4(bl!)}A${n4(bl!)} ${n4(bl!)} 0 0 1 0 ${n4(h - bl!)}V${n4(tl!)}A${n4(tl!)} ${n4(tl!)} 0 0 1 ${n4(tl!)} 0Z`;
  };

  /**
   * Formen (Pfad-Elemente ohne Füllung) einer Ebene, alle im Koordinatenraum der Ebene – Glyphen werden
   * umgerechnet, damit Verläufe und Bilder über den ganzen Text laufen.
   */
  function shapes(n: Node): string[] {
    if (n.type === "text" && n.derived?.text) {
      return n.derived.text.glyphs.flatMap((g) => {
        const d = doc.paths[g.pathId];
        if (!d) return [];
        const m: Matrix = glyphMatrix(g);
        const placed = transformPath(d, m);
        return [placed ? `<path d="${placed}"` : `<path d="${d}" transform="${matrix(m)}"`];
      });
    }
    const geo = n.derived?.fillGeometry ?? [];
    if (geo.length) return geo.flatMap((g) => (doc.paths[g.pathId] ? [`<path d="${doc.paths[g.pathId]}"${g.windingRule === "evenodd" ? ` fill-rule="evenodd"` : ""}`] : []));
    if (RECT_TYPES.has(n.type) || n.type === "ellipse") return [`<path d="${rectD(n)}"`];
    return [];
  }

  /** Schlagschatten und Ebenenunschärfe als ein Filter; jeder Schatten fällt nur vom Inhalt, nicht von anderen Schatten */
  function dropFilter(n: Node, shadows: Shadow[], blur: number): string {
    const prims: string[] = [];
    const parts: string[] = [];
    shadows.forEach((s, i) => {
      let src = "SourceAlpha";
      const spread = shadowSpreadApplies(n) ? s.spread : 0;
      if (spread) { prims.push(`<feMorphology in="SourceAlpha" operator="${spread > 0 ? "dilate" : "erode"}" radius="${n4(Math.abs(spread))}" result="a${i}"/>`); src = `a${i}`; }
      prims.push(`<feOffset in="${src}" dx="${n4(s.offset.x)}" dy="${n4(s.offset.y)}" result="o${i}"/>`);
      let shape = `o${i}`;
      if (s.radius > 0) { prims.push(`<feGaussianBlur in="o${i}" stdDeviation="${n4(s.radius / 2)}" result="b${i}"/>`); shape = `b${i}`; }
      prims.push(`<feFlood flood-color="${rgb(s.color)}" flood-opacity="${n4(s.color.a)}" result="c${i}"/>`, `<feComposite in="c${i}" in2="${shape}" operator="in" result="s${i}"/>`);
      parts.push(`s${i}`);
    });
    const merged = parts.length ? `<feMerge result="m">${[...parts, "SourceGraphic"].map((p) => `<feMergeNode in="${p}"/>`).join("")}</feMerge>` : "";
    const fid = id("f");
    defs.push(`<filter id="${fid}" x="-50%" y="-50%" width="200%" height="200%" color-interpolation-filters="sRGB">${prims.join("")}${merged}${blur > 0 ? `<feGaussianBlur in="${parts.length ? "m" : "SourceGraphic"}" stdDeviation="${n4(blur / 2)}"/>` : ""}</filter>`);
    pdfLimits.add("Schatten und Unschärfen");
    return fid;
  }

  /** Innenschatten: nur der Schatten (ohne Quelle), gezeichnet über einer deckenden Kopie der Form */
  function innerFilter(n: Node, list: Shadow[]): string {
    const prims: string[] = [];
    const parts: string[] = [];
    list.forEach((s, i) => {
      // Außenfläche (umgekehrte Deckkraft); Ausdehnung lässt sie wachsen = Aussparung schrumpft
      prims.push(`<feComponentTransfer in="SourceAlpha" result="v${i}"><feFuncA type="table" tableValues="1 0"/></feComponentTransfer>`);
      let src = `v${i}`;
      const spread = shadowSpreadApplies(n) ? s.spread : 0;
      if (spread) { prims.push(`<feMorphology in="v${i}" operator="${spread > 0 ? "dilate" : "erode"}" radius="${n4(Math.abs(spread))}" result="a${i}"/>`); src = `a${i}`; }
      prims.push(`<feOffset in="${src}" dx="${n4(s.offset.x)}" dy="${n4(s.offset.y)}" result="o${i}"/>`);
      let shape = `o${i}`;
      if (s.radius > 0) { prims.push(`<feGaussianBlur in="o${i}" stdDeviation="${n4(s.radius / 2)}" result="b${i}"/>`); shape = `b${i}`; }
      prims.push(
        `<feFlood flood-color="${rgb(s.color)}" flood-opacity="${n4(s.color.a)}" result="c${i}"/>`,
        `<feComposite in="c${i}" in2="${shape}" operator="in" result="d${i}"/>`,
        `<feComposite in="d${i}" in2="SourceAlpha" operator="in" result="s${i}"/>`,
      );
      parts.push(`s${i}`);
    });
    const fid = id("f");
    // Großer Bereich, damit die umgekehrte Fläche am Rand nicht abreißt
    defs.push(`<filter id="${fid}" x="-100%" y="-100%" width="300%" height="300%" color-interpolation-filters="sRGB">${prims.join("")}<feMerge>${parts.map((p) => `<feMergeNode in="${p}"/>`).join("")}</feMerge></filter>`);
    pdfLimits.add("Schatten und Unschärfen");
    return fid;
  }

  /**
   * Kontur als `stroke`-Attribut auf den Formen (Text-Kontur aus den Glyphen; mit „Konturen vereinfachen“ auch
   * bei Formen): mittig direkt, innen mit Beschnitt auf die Form, außen mit Maske.
   */
  function textStroke(n: Node, geo: string[], shape = false): string {
    const s = n.stroke!;
    if (!(s.weight > 0) || !geo.length) return "";
    const join = s.join === "round" ? "round" : s.join === "bevel" ? "bevel" : "miter";
    const width = s.align === "center" ? s.weight : s.weight * 2;
    const extra = shape ? `${s.cap === "round" || s.cap === "square" ? ` stroke-linecap="${s.cap}"` : ""}${s.dashes?.length ? ` stroke-dasharray="${s.dashes.map(n4).join(" ")}"` : ""}` : "";
    const out: string[] = [];
    for (const p of s.paints) {
      const a = paintAttrs(p, n.size);
      if (!a) continue;
      const stroke = a.replace(/\bfill(-opacity)?=/g, "stroke$1=");
      for (const g of geo) out.push(`${g} fill="none" ${stroke} stroke-width="${n4(width)}" stroke-linejoin="${join}"${extra}/>`);
    }
    if (!out.length) return "";
    if (s.dashes?.length && !shape) warnings.add("Gestrichelte Text-Kontur als durchgezogene Linie exportiert");
    if (s.align === "center") return out.join("");
    if (s.align === "inside") {
      const cid = id("c");
      defs.push(`<clipPath id="${cid}">${geo.map((g) => `${g}/>`).join("")}</clipPath>`);
      return `<g clip-path="url(#${cid})">${out.join("")}</g>`;
    }
    const mid = id("m");
    defs.push(`<mask id="${mid}" maskUnits="userSpaceOnUse" x="-100000" y="-100000" width="200000" height="200000"><rect x="-100000" y="-100000" width="200000" height="200000" fill="#fff"/>${geo.map((g) => `${g} fill="#000"/>`).join("")}</mask>`);
    return `<g mask="url(#${mid})">${out.join("")}</g>`;
  }

  /** Kontur einer Form als Attribut darstellbar? (keine Seitenstärken, keine Pfeilspitzen/Endformen) */
  function simpleStrokeGeo(n: Node, geo: string[]): string[] | undefined {
    const s = n.stroke;
    if (!s || !(s.weight > 0) || s.sides || (s.cap !== "none" && s.cap !== "round" && s.cap !== "square")) return undefined;
    if (s.ends && [s.ends.start, s.ends.end].some((e) => e && e !== "none" && e !== "round" && e !== "square")) return undefined;
    if (n.type === "line") return s.align === "center" ? [`<path d="M0 0H${n4(n.size.x)}"`] : undefined;
    return geo.length ? geo : undefined;
  }

  /** Text als `<text>` mit einer `<tspan>` je Zeile an den Grundlinien der Glyphen */
  function textElement(n: Node): { open: string; body: string } | undefined {
    const t = n.text, d = n.derived?.text;
    if (!t || !d) return undefined;
    const st = t.style;
    const onPath = t.path ? textPathSvg(t, applyTextCase(t.characters, st.textCase)) : undefined;
    const lines = onPath ? [] : textLines(applyTextCase(t.characters, st.textCase), d.glyphs);
    if (!onPath && !lines.length) return undefined;
    if (t.runs?.length) warnings.add("Text mit Abschnittsformaten als Text exportiert: Grundformat des Textes");
    const weight = fontWeightOf(st);
    const attrs = [`font-family="${esc(/[\s,]/.test(st.fontFamily) ? `'${st.fontFamily}'` : st.fontFamily)}, sans-serif"`, `font-size="${n4(st.fontSize)}"`];
    if (weight !== 400) attrs.push(`font-weight="${weight}"`);
    if (/italic|oblique/i.test(st.fontStyle)) attrs.push(`font-style="italic"`);
    const ls = st.letterSpacing.unit === "percent" ? st.letterSpacing.value / 100 * st.fontSize : st.letterSpacing.value;
    if (ls) attrs.push(`letter-spacing="${n4(ls)}"`);
    if (st.textDecoration) attrs.push(`text-decoration="${st.textDecoration === "underline" ? "underline" : "line-through"}"`);
    if (onPath) return { open: `<text xml:space="preserve" ${attrs.join(" ")}`, body: onPath };
    return { open: `<text xml:space="preserve" ${attrs.join(" ")}`, body: lines.map((l) => `<tspan x="${n4(l.x)}" y="${n4(l.y)}">${esc(l.text)}</tspan>`).join("") };
  }

  /**
   * Text auf Pfad als `<textPath>` (Welle 17.4): Pfad in `<defs>`, Startpunkt und Ausrichtung über `startOffset`
   * und `text-anchor`, Seite über `dominant-baseline`. Geschlossene Pfade stehen doppelt im Pfad, damit der Text
   * wie in Moqli über den Anfang hinweg weiterläuft.
   */
  function textPathSvg(t: NonNullable<Node["text"]>, chars: string): string | undefined {
    const tp = t.path!;
    const parts = textPathSvgParts(tp, t.style.textAlign, vectorToSvg);
    if (!parts) return undefined;
    const pid = id("tp");
    defs.push(`<path id="${pid}" d="${parts.d}"/>`);
    if (tp.overflow === "visible" && !tp.path.closed) warnings.add("Text auf Pfad: Überlauf hinter dem Pfadende wird im SVG abgeschnitten");
    if (t.runs?.length) warnings.add("Text mit Abschnittsformaten als Text exportiert: Grundformat des Textes");
    return `<textPath href="#${pid}" startOffset="${n4(parts.startOffset)}" text-anchor="${parts.anchor}"${parts.baseline ? ` dominant-baseline="${parts.baseline}"` : ""}>${esc(chars.replace(/\r\n|[\n\r\u2028\u2029]/g, " "))}</textPath>`;
  }

  function emit(r: ResolvedNode, isRoot: boolean): string {
    const n = r.node;
    if (!n.visible) return "";
    const out: string[] = [];
    const attrs: string[] = [];
    if (!isRoot && n.transform.some((v, i) => v !== [1, 0, 0, 1, 0, 0][i])) attrs.push(`transform="${matrix(n.transform)}"`);
    if (n.opacity < 1) attrs.push(`opacity="${n4(n.opacity)}"`);
    const blend = blendStyle(n.blendMode);

    const visible = n.effects.filter((e) => e.visible);
    const drops = visible.filter((e): e is Shadow => e.type === "drop-shadow");
    const inner = visible.filter((e): e is Shadow => e.type === "inner-shadow");
    const lb = visible.find((e) => e.type === "layer-blur");
    const blur = lb?.type === "layer-blur" ? lb.radius : 0;
    if (lb?.type === "layer-blur" && lb.progressive) warnings.add("Progressive Unschärfe wird gleichmäßig exportiert");
    if (visible.some((e) => e.type === "noise")) warnings.add("Rauschen wird nicht exportiert");
    if (visible.some((e) => e.type === "glass")) warnings.add("Glas wird nicht exportiert (SVG kennt keine Hintergrundeffekte)");
    if (visible.some((e) => e.type === "background-blur")) warnings.add("Hintergrundunschärfe wird nicht exportiert (SVG kennt keine)");
    if (drops.length || blur > 0) attrs.push(`filter="url(#${dropFilter(n, drops, blur)})"`);
    out.push(`<g${layerId ? ` id="${esc(layerId(n.name))}"` : ""}${attrs.length ? ` ${attrs.join(" ")}` : ""}${blend}${n.name ? ` data-name="${esc(n.name)}"` : ""}>`);

    const geo = shapes(n);
    const asText = n.type === "text" && opts.outlineText === false ? textElement(n) : undefined;
    for (const p of n.fills) {
      const a = paintAttrs(p, n.size);
      if (a && asText) out.push(`${asText.open} ${a}>${asText.body}</text>`);
      else if (a) for (const s of geo) out.push(`${s} ${a}/>`);
    }
    // Innenschatten: über der Füllung, unter den Kindern (wie im Renderer)
    if (inner.length && geo.length) out.push(`<g filter="url(#${innerFilter(n, inner)})">${geo.map((s) => `${s} fill="#000"/>`).join("")}</g>`);

    const kids = emitChildren(r.children);
    if (kids) {
      if (n.clipsContent) {
        const cid = id("c");
        const clip = n.derived?.fillGeometry?.[0] && doc.paths[n.derived.fillGeometry[0].pathId] ? doc.paths[n.derived.fillGeometry[0].pathId] : rectD(n);
        defs.push(`<clipPath id="${cid}"><path d="${clip}"/></clipPath>`);
        out.push(`<g clip-path="url(#${cid})">${kids}</g>`);
      } else out.push(kids);
    }

    // Texte: Kontur aus den aktuellen Glyphen (Figmas Konturgeometrie veraltet nach dem Neusatz)
    const simple = opts.simplifyStroke && n.type !== "text" ? simpleStrokeGeo(n, geo) : undefined;
    if (n.stroke && asText) {
      if (n.stroke.align !== "center") warnings.add("Kontur an Text als Text: mittig exportiert");
      for (const p of n.stroke.paints) {
        const a = paintAttrs(p, n.size);
        if (a && n.stroke.weight > 0) out.push(`${asText.open} fill="none" ${a.replace(/\bfill(-opacity)?=/g, "stroke$1=")} stroke-width="${n4(n.stroke.weight)}">${asText.body}</text>`);
      }
    } else if (n.stroke && n.type === "text") out.push(textStroke(n, geo));
    else if (n.stroke && simple) out.push(textStroke(n, simple, true));
    else if (n.stroke && n.derived?.strokeGeometry?.length) {
      for (const p of n.stroke.paints) {
        const a = paintAttrs(p, n.size);
        if (!a) continue;
        for (const g of n.derived.strokeGeometry) {
          const d = doc.paths[g.pathId];
          if (d) out.push(`<path d="${d}"${g.windingRule === "evenodd" ? ` fill-rule="evenodd"` : ""} ${a}/>`);
        }
      }
    }
    out.push("</g>");
    return out.join("");
  }

  /** Kinder in Reihenfolge; eine Maske gilt für alle Geschwister darüber (wie im Renderer) */
  function emitChildren(list: ResolvedNode[]): string {
    const out: string[] = [];
    for (let i = 0; i < list.length; i++) {
      const c = list[i]!;
      if (!(c.node.isMask && c.node.visible)) { out.push(emit(c, false)); continue; }
      const m = c.node;
      const shape: Node = m.maskType === "outline"
        ? { ...m, isMask: false, opacity: 1, effects: [], stroke: undefined, fills: [{ type: "solid", color: { r: 0, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: "normal" }] }
        : { ...m, isMask: false };
      const content = emit({ ...c, node: shape }, false);
      const rest = emitChildren(list.slice(i + 1));
      if (!rest) break;
      const mid = id("m");
      const alpha = m.maskType !== "luminance";
      defs.push(`<mask id="${mid}" maskUnits="userSpaceOnUse" x="-100000" y="-100000" width="200000" height="200000"${alpha ? ` mask-type="alpha" style="mask-type:alpha"` : ""}>${content}</mask>`);
      out.push(`<g mask="url(#${mid})">${rest}</g>`);
      break;
    }
    return out.join("");
  }

  let body = emit(root, true);
  const sw = Math.max(root.node.size.x, 0.01), sh = Math.max(root.node.size.y, 0.01);
  let box = { x: 0, y: 0, w: sw, h: sh };
  const t = opts.transform;
  if (t && [t[0] - 1, t[1], t[2], t[3] - 1].some((v) => Math.abs(v) > 1e-9)) {
    const r = aabb([t[0], t[1], t[2], t[3], 0, 0], sw, sh);
    box = { x: r.x, y: r.y, w: r.w, h: r.h };
    body = `<g transform="${matrix([t[0], t[1], t[2], t[3], 0, 0])}">${body}</g>`;
  }
  const w = n4(box.w), h = n4(box.h);
  const ns = `xmlns="http://www.w3.org/2000/svg"${xlink ? ` xmlns:xlink="http://www.w3.org/1999/xlink"` : ""}`;
  const raw = `<svg ${ns} width="${w}" height="${h}" viewBox="${n4(box.x)} ${n4(box.y)} ${w} ${h}" fill="none">${defs.length ? `<defs>${defs.join("")}</defs>` : ""}${body}</svg>\n`;
  const svg = opts.simplifyStroke ? roundSvgNumbers(raw, 2) : raw;
  return { svg, warnings: [...warnings], pdfLimits: [...pdfLimits] };
}

/** Pfad mit absoluten Befehlen M, L, Q, C, Z umrechnen (Glyphen); undefined bei anderen Befehlen */
export function transformPath(d: string, m: Matrix): string | undefined {
  const tokens = d.match(/[a-zA-Z]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/g);
  if (!tokens) return undefined;
  const out: string[] = [];
  let i = 0;
  let cmd = "";
  while (i < tokens.length) {
    const t = tokens[i]!;
    if (/[a-zA-Z]/.test(t)) {
      if (!"MLQCZ".includes(t)) return undefined;
      cmd = t; i++;
      out.push(t);
      if (t === "Z") continue;
    }
    const pairs = cmd === "Q" ? 2 : cmd === "C" ? 3 : cmd === "Z" || !cmd ? 0 : 1;
    if (!pairs) return undefined;
    const pts: string[] = [];
    for (let k = 0; k < pairs; k++) {
      const x = Number(tokens[i]), y = Number(tokens[i + 1]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return undefined;
      i += 2;
      pts.push(`${n4(m[0] * x + m[2] * y + m[4])} ${n4(m[1] * x + m[3] * y + m[5])}`);
    }
    if (/^[MLQC]$/.test(out[out.length - 1]!)) out[out.length - 1] += pts.join(" ");
    else out.push(`${cmd === "M" ? "L" : cmd}${pts.join(" ")}`);
  }
  return out.join("");
}

/** MIME-Typ und Pixelmaße aus dem Dateikopf (PNG, JPEG, GIF, WebP) */
export function imageInfo(b: Uint8Array): { mime: string; w?: number; h?: number } | undefined {
  const u16 = (o: number) => (b[o]! << 8) | b[o + 1]!;
  const l16 = (o: number) => b[o]! | (b[o + 1]! << 8);
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) {
    return { mime: "image/png", w: ((b[16]! << 24) >>> 0) + (b[17]! << 16) + (b[18]! << 8) + b[19]!, h: ((b[20]! << 24) >>> 0) + (b[21]! << 16) + (b[22]! << 8) + b[23]! };
  }
  if (b[0] === 0xff && b[1] === 0xd8) {
    let o = 2;
    while (o + 9 < b.length) {
      if (b[o] !== 0xff) { o++; continue; }
      const marker = b[o + 1]!;
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { mime: "image/jpeg", h: u16(o + 5), w: u16(o + 7) };
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { o += 2; continue; }
      o += 2 + u16(o + 2);
    }
    return { mime: "image/jpeg" };
  }
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return { mime: "image/gif", w: l16(6), h: l16(8) };
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) {
    const kind = String.fromCharCode(b[12]!, b[13]!, b[14]!, b[15]!);
    if (kind === "VP8X") return { mime: "image/webp", w: 1 + (b[24]! | (b[25]! << 8) | (b[26]! << 16)), h: 1 + (b[27]! | (b[28]! << 8) | (b[29]! << 16)) };
    if (kind === "VP8 ") return { mime: "image/webp", w: l16(26) & 0x3fff, h: l16(28) & 0x3fff };
    if (kind === "VP8L") { const v = b[21]! | (b[22]! << 8) | (b[23]! << 16) | (b[24]! << 24); return { mime: "image/webp", w: (v & 0x3fff) + 1, h: ((v >> 14) & 0x3fff) + 1 }; }
    return { mime: "image/webp" };
  }
  return undefined;
}

function base64(b: Uint8Array): string {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}
