/**
 * Import von Sketch-Dateien (.sketch ab Sketch 43: ZIP mit document.json, meta.json, pages/*.json, images/*).
 *
 * Abgebildet werden Seiten, Zeichenflächen (Artboards) als Rahmen, Gruppen, Formen (Rechteck, Oval, Pfade,
 * Sterne, Polygone, Dreiecke), boolesche Formgruppen, Texte mit Stilabschnitten, Bilder, Symbole als
 * Komponenten und Instanzen (Text-, Bild- und Tausch-Overrides), Füllungen, Verläufe, Konturen, Schatten,
 * Unschärfen, Masken, Constraints, Stacks (Auto Layout), Farbfelder als Variablen, Ebenen- und Textstile
 * sowie Prototyp-Verknüpfungen (Flows) und Hotspots. Texte bekommen ihren Glyphensatz erst beim Speichern
 * mit den Schriften der Organisation (siehe `layoutImportedTexts`).
 */
import { strFromU8, unzipSync } from "fflate";
import {
  constrain, vectorToSvg, type BlendMode, type Color, type Constraint, type Effect, type InstanceOverride, type MoqliDocument, type Node,
  type NodeId, type Paint, type PrototypeAction, type Stroke, type TextRun, type TextStyle, type VectorAnchor,
} from "@moqli/model";
import { clamp01, DocBuilder, fontFromPostScript, frameMatrix, gradientMatrix, type FormatImportResult } from "./common.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type J = Record<string, any>;

const BLEND: BlendMode[] = ["normal", "darken", "multiply", "color-burn", "lighten", "screen", "color-dodge", "overlay", "soft-light", "hard-light", "difference", "exclusion", "hue", "saturation", "color", "luminosity", "darken", "lighten"];

/** Namen der Einträge eines ZIP-Archivs, ohne es zu entpacken */
function zipNames(bytes: Uint8Array): Set<string> {
  const names = new Set<string>();
  try { unzipSync(bytes, { filter: (f) => { names.add(f.name); return false; } }); } catch { /* kein ZIP */ }
  return names;
}

/** Erkennt eine Sketch-Datei (ZIP mit document.json, meta.json und Seiten) */
export function isSketchFile(bytes: Uint8Array): boolean {
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) return false;
  const n = zipNames(bytes);
  return n.has("document.json") && n.has("meta.json");
}

const point = (s: unknown): { x: number; y: number } => {
  const m = /\{\s*(-?[\d.e+-]+)\s*,\s*(-?[\d.e+-]+)\s*\}/i.exec(String(s ?? ""));
  return m ? { x: Number(m[1]), y: Number(m[2]) } : { x: 0, y: 0 };
};
const color = (c: J | undefined): Color => ({ r: clamp01(c?.["red"] ?? 0), g: clamp01(c?.["green"] ?? 0), b: clamp01(c?.["blue"] ?? 0), a: clamp01(c?.["alpha"] ?? 1) });

export interface SketchImportOptions { fileName?: string }

export function importSketch(bytes: Uint8Array, opts: SketchImportOptions = {}): FormatImportResult {
  const started = performance.now();
  let entries: Record<string, Uint8Array>;
  try { entries = unzipSync(bytes); } catch { throw new Error("Keine gültige Sketch-Datei (kein ZIP-Archiv)"); }
  const json = (name: string): J | undefined => {
    const e = entries[name] ?? entries[`${name}.json`];
    if (!e) return undefined;
    try { return JSON.parse(strFromU8(e)) as J; } catch { throw new Error(`${name}: kein gültiges JSON`); }
  };
  const document = json("document.json"), meta = json("meta.json");
  if (!document || !meta) throw new Error("Keine Sketch-Datei (document.json oder meta.json fehlt)");
  if (typeof document["pages"]?.[0] === "undefined" && !Array.isArray(document["pages"])) throw new Error("Sketch-Datei ohne Seiten");
  const version = Number(meta["version"] ?? 0);
  if (version && version < 88) throw new Error(`Sketch-Dateiformat ${version} ist zu alt (ab Sketch 43 / Format 88; bitte in einem aktuellen Sketch neu speichern)`);

  const name = (opts.fileName ?? "Sketch-Datei").replace(/\.sketch$/i, "");
  const b = new DocBuilder(name, "sketch", version);
  const doc = b.doc;

  // ---------------- Farbfelder → Variablen ----------------
  const swatchVar = new Map<string, string>();
  const swatches: J[] = document["sharedSwatches"]?.["objects"] ?? [];
  if (swatches.length) {
    const cid = "sketch-swatches", mid = "sketch-swatches:default";
    doc.variableCollections[cid] = { id: cid, name: "Farbfelder", modes: [{ id: mid, name: "Standard" }], defaultModeId: mid };
    for (const s of swatches) {
      const id = `swatch:${s["do_objectID"]}`;
      doc.variables[id] = { id, name: String(s["name"] ?? "Farbe"), collectionId: cid, type: "color", valuesByMode: { [mid]: color(s["value"]) } };
      swatchVar.set(String(s["do_objectID"]), id);
    }
  }

  // ---------------- Bilder ----------------
  const imageRef = (img: J | undefined): string | undefined => {
    if (!img) return undefined;
    const data = img["data"]?.["_data"];
    if (typeof data === "string") return b.image(Uint8Array.from(Buffer.from(data, "base64")));
    const ref = String(img["_ref"] ?? "");
    const bytes = entries[ref] ?? entries[`${ref}.png`] ?? entries[`${ref}.jpg`] ?? entries[`${ref}.pdf`];
    if (!bytes) { b.missingImages.add(ref); return undefined; }
    return b.image(bytes);
  };

  // ---------------- Stile ----------------
  const paint = (f: J, size: { x: number; y: number }): Paint | undefined => {
    const visible = f["isEnabled"] !== false;
    const opacity = clamp01(f["contextSettings"]?.["opacity"] ?? 1);
    const blendMode = BLEND[f["contextSettings"]?.["blendMode"] ?? 0] ?? "normal";
    const type = f["fillType"] ?? 0;
    if (type === 0) {
      const sw = f["color"]?.["swatchID"];
      const v = sw ? swatchVar.get(String(sw)) : undefined;
      return { type: "solid", color: color(f["color"]), opacity, visible, blendMode, ...(v ? { variable: { variableId: v } } : {}) };
    }
    if (type === 1) {
      const g = f["gradient"] ?? {};
      const stops = (g["stops"] ?? []).map((s: J) => ({ position: clamp01(s["position"] ?? 0), color: color(s["color"]) }))
        .sort((x: { position: number }, y: { position: number }) => x.position - y.position);
      const from = point(g["from"]), to = point(g["to"]);
      const kind = g["gradientType"] ?? 0;
      if (kind === 2) return { type: "angular-gradient", stops, transform: [1, 0, 0, 1, 0, 0], opacity, visible, blendMode };
      if (kind === 1) return { type: "radial-gradient", stops, transform: gradientMatrix("radial", from, to, size, g["elipseLength"] || 1), opacity, visible, blendMode };
      return { type: "linear-gradient", stops, transform: gradientMatrix("linear", from, to, size), opacity, visible, blendMode };
    }
    if (type === 4 || type === 5) {
      const hash = imageRef(f["image"]);
      if (!hash) return undefined;
      const mode = (["tile", "fill", "fill", "fit"] as const)[f["patternFillType"] ?? 1] ?? "fill";
      return { type: "image", imageHash: hash, scaleMode: mode, ...(mode === "tile" ? { scale: f["patternTileScale"] ?? 1 } : {}), opacity, visible, blendMode };
    }
    return undefined;
  };
  const fills = (style: J | undefined, size: { x: number; y: number }) => (style?.["fills"] ?? []).map((f: J) => paint(f, size)).filter((p: Paint | undefined): p is Paint => !!p);
  const stroke = (style: J | undefined, size: { x: number; y: number }): Stroke | undefined => {
    const borders: J[] = (style?.["borders"] ?? []).filter((x: J) => x["isEnabled"] !== false);
    if (!borders.length) return undefined;
    const paints = borders.map((x) => paint(x, size)).filter((p): p is Paint => !!p);
    if (!paints.length) return undefined;
    const o = style?.["borderOptions"] ?? {};
    const dash: number[] = (o["dashPattern"] ?? []).filter((v: unknown) => typeof v === "number");
    return {
      paints, weight: Math.max(...borders.map((x) => Number(x["thickness"] ?? 1))),
      align: (["center", "inside", "outside"] as const)[borders[0]!["position"] ?? 0] ?? "center",
      join: (["miter", "round", "bevel"] as const)[o["lineJoinStyle"] ?? 0] ?? "miter",
      cap: (["none", "round", "square"] as const)[o["lineCapStyle"] ?? 0] ?? "none",
      ...(dash.length ? { dashes: dash } : {}),
    };
  };
  const effects = (style: J | undefined): Effect[] => {
    const out: Effect[] = [];
    for (const [key, type] of [["shadows", "drop-shadow"], ["innerShadows", "inner-shadow"]] as const)
      for (const s of style?.[key] ?? []) out.push({
        type, color: color(s["color"]), offset: { x: s["offsetX"] ?? 0, y: s["offsetY"] ?? 0 }, radius: s["blurRadius"] ?? 0,
        spread: s["spread"] ?? 0, visible: s["isEnabled"] !== false, blendMode: BLEND[s["contextSettings"]?.["blendMode"] ?? 0] ?? "normal",
      });
    const blur = style?.["blur"];
    if (blur && blur["isEnabled"]) {
      if (blur["type"] === 3) out.push({ type: "background-blur", radius: blur["radius"] ?? 0, visible: true });
      else if (blur["type"] === 0) out.push({ type: "layer-blur", radius: blur["radius"] ?? 0, visible: true });
      else b.skip(`Unschärfe-Art ${blur["type"]}`);
    }
    return out;
  };

  // Textattribute → Stil und Farbe
  const textAttrs = (a: J | undefined): { style: Partial<TextStyle>; color?: Color } => {
    const style: Partial<TextStyle> = {};
    const font = a?.["MSAttributedStringFontAttribute"]?.["attributes"];
    if (font) {
      const f = fontFromPostScript(String(font["name"] ?? "Inter-Regular"));
      Object.assign(style, { fontFamily: f.family, fontStyle: f.style, fontWeight: f.weight, fontSize: Number(font["size"] ?? 12) });
    }
    if (typeof a?.["kerning"] === "number") style.letterSpacing = { value: a["kerning"], unit: "px" };
    const p = a?.["paragraphStyle"];
    if (p) {
      style.textAlign = (["left", "right", "center", "justify", "left"] as const)[p["alignment"] ?? 0] ?? "left";
      const lh = p["maximumLineHeight"] ?? p["minimumLineHeight"];
      style.lineHeight = typeof lh === "number" && lh > 0 ? { value: lh, unit: "px" } : { value: 0, unit: "auto" };
    }
    const tt = a?.["MSAttributedStringTextTransformAttribute"];
    if (tt === 1) style.textCase = "upper"; else if (tt === 2) style.textCase = "lower";
    if (a?.["underlineStyle"]) style.textDecoration = "underline";
    else if (a?.["strikethroughStyle"]) style.textDecoration = "strikethrough";
    const c = a?.["MSAttributedStringColorAttribute"];
    return { style, ...(c ? { color: color(c) } : {}) };
  };
  const fullStyle = (s: Partial<TextStyle>): TextStyle => ({
    fontFamily: "Inter", fontStyle: "Regular", fontSize: 12, lineHeight: { value: 0, unit: "auto" }, letterSpacing: { value: 0, unit: "px" }, ...s,
  });

  const styleOf = new Map<string, J>();
  const sharedStyles = (list: J[] | undefined, kind: "layer" | "text") => {
    for (const s of list ?? []) {
      const src = s["localSharedStyle"] ?? s;
      const id = String(src["do_objectID"] ?? s["do_objectID"]);
      const value = src["value"] ?? {};
      styleOf.set(id, value);
      doc.styles ??= {};
      const nm = String(src["name"] ?? "Stil");
      if (kind === "text") {
        const t = textAttrs(value["textStyle"]?.["encodedAttributes"]);
        doc.styles[`style:${id}`] = { id: `style:${id}`, name: nm, type: "text", text: fullStyle(t.style) };
      } else {
        const ps = fills(value, { x: 1, y: 1 });
        if (ps.length) doc.styles[`style:${id}`] = { id: `style:${id}`, name: nm, type: "paint", paints: ps };
        const es = effects(value);
        if (es.length && !ps.length) doc.styles[`style:${id}`] = { id: `style:${id}`, name: nm, type: "effect", effects: es };
      }
    }
  };
  sharedStyles(document["layerStyles"]?.["objects"], "layer");
  sharedStyles(document["foreignLayerStyles"], "layer");
  sharedStyles(document["layerTextStyles"]?.["objects"], "text");
  sharedStyles(document["foreignTextStyles"], "text");

  // ---------------- Seiten laden, Symbole vorab sammeln ----------------
  const pages: J[] = [];
  for (const ref of document["pages"] ?? []) {
    const p = json(String(ref["_ref"] ?? ""));
    if (p) pages.push(p); else b.warn(`Seite ${ref["_ref"]} fehlt in der Datei`);
  }
  const masterBySymbol = new Map<string, J>();
  const collect = (layers: J[] | undefined) => {
    for (const l of layers ?? []) {
      if (l["_class"] === "symbolMaster") masterBySymbol.set(String(l["symbolID"]), l);
      if (l["layers"]) collect(l["layers"]);
    }
  };
  for (const p of pages) collect(p["layers"]);
  const foreign: J[] = [];
  for (const f of document["foreignSymbols"] ?? []) {
    const m = f["symbolMaster"] ?? f["originalMaster"];
    if (m && !masterBySymbol.has(String(m["symbolID"]))) { masterBySymbol.set(String(m["symbolID"]), m); foreign.push(m); }
  }

  const instances: Node[] = [];
  const flows: { node: Node; flow: J }[] = [];

  // ---------------- Ebenen ----------------
  const constraints = (v: unknown): Node["constraints"] | undefined => {
    if (typeof v !== "number" || v === 63) return undefined;
    const pin = (bit: number) => (v & bit) === 0;
    const axis = (start: boolean, end: boolean, fixed: boolean): Constraint => (start && end ? "stretch" : start ? "start" : end ? "end" : fixed ? "center" : "scale");
    return { horizontal: axis(pin(4), pin(1), pin(2)), vertical: axis(pin(32), pin(8), pin(16)) };
  };

  const common = (l: J, type: Node["type"], parentId: NodeId, nameOverride?: string): Node => {
    const f = l["frame"] ?? {};
    const n = b.base(String(l["do_objectID"] ?? `sk-${Object.keys(doc.nodes).length}`), type, String(nameOverride ?? l["name"] ?? ""), parentId);
    n.visible = l["isVisible"] !== false;
    n.locked = !!l["isLocked"];
    n.size = { x: Math.max(0, f["width"] ?? 0), y: Math.max(0, f["height"] ?? 0) };
    n.transform = frameMatrix(f["x"] ?? 0, f["y"] ?? 0, n.size.x, n.size.y, l["rotation"] ?? 0, !!l["isFlippedHorizontal"], !!l["isFlippedVertical"]);
    const style = l["style"];
    n.opacity = clamp01(style?.["contextSettings"]?.["opacity"] ?? 1);
    n.blendMode = type === "group" ? "pass-through" : BLEND[style?.["contextSettings"]?.["blendMode"] ?? 0] ?? "normal";
    if (type !== "group" && type !== "instance") {
      n.fills = fills(style, n.size);
      const s = stroke(style, n.size);
      if (s) n.stroke = s;
    }
    n.effects = effects(style);
    const c = constraints(l["resizingConstraint"]);
    if (c) n.constraints = c;
    if (l["hasClippingMask"]) { n.isMask = true; if (l["clippingMaskMode"] === 0) n.maskType = "outline"; }
    if (l["flexItem"]?.["ignoreLayout"]) n.layoutChild = { grow: 0, alignSelf: "auto", absolute: true };
    const shared = l["sharedStyleID"] ? doc.styles?.[`style:${l["sharedStyleID"]}`] : undefined;
    if (shared) n.styleRefs = shared.type === "text" ? { text: shared.id } : shared.type === "paint" ? { fill: shared.id } : { effect: shared.id };
    if (l["flow"]) flows.push({ node: n, flow: l["flow"] });
    return n;
  };

  /** Ankerpunkte eines Sketch-Pfads (normiert) in Knotenkoordinaten */
  const anchors = (l: J, w: number, h: number): VectorAnchor[] => (l["points"] ?? []).map((p: J) => {
    const at = point(p["point"]), from = point(p["curveFrom"]), to = point(p["curveTo"]);
    const hasOut = p["hasCurveFrom"] ?? (from.x !== at.x || from.y !== at.y);
    const hasIn = p["hasCurveTo"] ?? (to.x !== at.x || to.y !== at.y);
    const a: VectorAnchor = { x: at.x * w, y: at.y * h };
    if (hasOut) a.out = { x: from.x * w, y: from.y * h };
    if (hasIn) a.in = { x: to.x * w, y: to.y * h };
    return a;
  });

  const vectorNode = (l: J, parentId: NodeId, nameOverride?: string, styleFrom?: J): Node => {
    const n = common(styleFrom ? { ...l, style: styleFrom["style"] } : l, "vector", parentId, nameOverride);
    const v = { anchors: anchors(l, n.size.x, n.size.y), closed: l["isClosed"] !== false };
    n.vector = v;
    const d = vectorToSvg(v);
    if (d) n.derived = { fillGeometry: [{ pathId: b.path(d), windingRule: (styleFrom ?? l)["style"]?.["windingRule"] === 1 ? "evenodd" : "nonzero" }] };
    return b.add(n);
  };

  const shape = (l: J, parentId: NodeId, nameOverride?: string, styleFrom?: J): Node | undefined => {
    const cls = l["_class"];
    const src = styleFrom ? { ...l, style: styleFrom["style"] } : l;
    if (cls === "rectangle") {
      const n = common(src, "rectangle", parentId, nameOverride);
      const pts: J[] = l["points"] ?? [];
      const radii = pts.length === 4 ? pts.map((p) => Number(p["cornerRadius"] ?? 0)) : [];
      const fixed = Number(l["fixedRadius"] ?? 0);
      if (radii.some((r) => r > 0)) n.cornerRadius = radii.every((r) => r === radii[0]) ? radii[0]! : (radii as [number, number, number, number]);
      else if (fixed > 0) n.cornerRadius = fixed;
      return b.add(n);
    }
    if (cls === "oval") return b.add(common(src, "ellipse", parentId, nameOverride));
    if (cls === "shapePath" || cls === "triangle" || cls === "star" || cls === "polygon") return vectorNode(l, parentId, nameOverride, styleFrom);
    return undefined;
  };

  const text = (l: J, parentId: NodeId): Node => {
    const n = common(l, "text", parentId);
    const as = l["attributedString"] ?? {};
    const characters = String(as["string"] ?? "");
    if (typeof as["archivedAttributedString"] !== "undefined" && !as["string"]) b.warn(`„${n.name}“: Text in altem Archivformat – bitte in aktuellem Sketch speichern`);
    const encoded = l["style"]?.["textStyle"]?.["encodedAttributes"];
    const attrs: J[] = as["attributes"]?.length ? as["attributes"] : [{ location: 0, length: characters.length, attributes: encoded ?? {} }];
    const parts = attrs.map((a) => ({ start: a["location"] ?? 0, end: (a["location"] ?? 0) + (a["length"] ?? 0), ...textAttrs(a["attributes"] ?? encoded) }));
    const baseStyle = fullStyle({ ...textAttrs(encoded).style, ...parts[0]?.style });
    const styleFills = fills(l["style"], n.size).filter((p: Paint) => p.visible);
    const baseColor = parts[0]?.color ?? textAttrs(encoded).color ?? { r: 0, g: 0, b: 0, a: 1 };
    n.fills = styleFills.length ? styleFills : [{ type: "solid", color: baseColor, opacity: 1, visible: true, blendMode: "normal" }];
    const va = l["style"]?.["textStyle"]?.["verticalAlignment"];
    if (va === 1) baseStyle.verticalAlign = "center"; else if (va === 2) baseStyle.verticalAlign = "bottom";
    const runs: TextRun[] = [];
    const keys = ["fontFamily", "fontStyle", "fontWeight", "fontSize", "letterSpacing", "lineHeight", "textCase", "textDecoration"] as const;
    for (const p of parts) {
      b.font(p.style.fontFamily ?? baseStyle.fontFamily, p.style.fontStyle ?? baseStyle.fontStyle);
      const diff: Partial<TextStyle> = {};
      for (const k of keys) if (p.style[k] !== undefined && JSON.stringify(p.style[k]) !== JSON.stringify(baseStyle[k])) (diff as Record<string, unknown>)[k] = p.style[k];
      const colorDiff = !styleFills.length && p.color && JSON.stringify(p.color) !== JSON.stringify(baseColor);
      if (Object.keys(diff).length || colorDiff) runs.push({ start: p.start, end: p.end, ...(Object.keys(diff).length ? { style: diff } : {}), ...(colorDiff ? { fills: [{ type: "solid", color: p.color!, opacity: 1, visible: true, blendMode: "normal" }] } : {}) });
    }
    const behaviour = l["textBehaviour"] ?? 0;
    n.text = {
      characters, style: baseStyle,
      autoResize: behaviour === 0 ? "width-and-height" : behaviour === 1 ? "height" : "none",
      ...(runs.length ? { runs } : {}),
      ...(typeof attrs[0]?.["attributes"]?.["paragraphStyle"]?.["paragraphSpacing"] === "number" && attrs[0]!["attributes"]["paragraphStyle"]["paragraphSpacing"] > 0
        ? { paragraphSpacing: attrs[0]!["attributes"]["paragraphStyle"]["paragraphSpacing"] } : {}),
    };
    return b.add(n);
  };

  const autoLayout = (l: J): Node["autoLayout"] | undefined => {
    const g = l["groupLayout"];
    if (!g || !/Flex/i.test(String(g["_class"] ?? ""))) return undefined;
    const just = (["start", "center", "end", "space-between"] as const)[g["justifyContent"] ?? 0] ?? "start";
    const align = (["start", "center", "end", "start"] as const)[g["alignItems"] ?? 0] ?? "start";
    const pad = (k: string) => Number(l[k] ?? 0);
    return {
      direction: g["flexDirection"] === 1 ? "vertical" : "horizontal", spacing: Number(g["allGuttersGap"] ?? 0),
      padding: { top: pad("topPadding"), right: pad("rightPadding"), bottom: pad("bottomPadding"), left: pad("leftPadding") },
      primaryAlign: just, counterAlign: align, primarySizing: "fixed", counterSizing: "fixed", wrap: !!g["wrappingEnabled"],
    };
  };

  const layer = (l: J, parentId: NodeId): void => {
    const cls = String(l["_class"] ?? "");
    switch (cls) {
      case "artboard": case "symbolMaster": {
        const n = common(l, cls === "artboard" ? "frame" : "component", parentId);
        if (!n.fills.length && l["hasBackgroundColor"]) n.fills = [{ type: "solid", color: color(l["backgroundColor"]), opacity: 1, visible: true, blendMode: "normal" }];
        n.clipsContent = l["clippingBehavior"] !== 2;
        const al = autoLayout(l);
        if (al) n.autoLayout = al;
        if (l["isFlowHome"]) n.prototype = { ...n.prototype, start: { name: n.name } };
        if (l["prototypeViewport"] && l["overflowBehavior"] === 1) n.prototype = { ...n.prototype, scroll: "vertical" };
        b.add(n);
        for (const c of l["layers"] ?? []) layer(c, n.id);
        return;
      }
      case "group": {
        const al = autoLayout(l);
        const n = common(l, al ? "frame" : "group", parentId);
        if (al) { n.autoLayout = al; n.fills = fills(l["style"], n.size); }
        b.add(n);
        for (const c of l["layers"] ?? []) layer(c, n.id);
        return;
      }
      case "shapeGroup": {
        const kids: J[] = l["layers"] ?? [];
        if (kids.length === 1 && !kids[0]!["layers"]) {
          // eine einzelne Form: Stil der Gruppe, Lage aus beiden Rahmen
          const k = kids[0]!, gf = l["frame"] ?? {}, kf = k["frame"] ?? {};
          const merged = { ...k, frame: { ...kf, x: (gf["x"] ?? 0) + (kf["x"] ?? 0), y: (gf["y"] ?? 0) + (kf["y"] ?? 0) }, rotation: (l["rotation"] ?? 0) + (k["rotation"] ?? 0), isVisible: l["isVisible"] !== false && k["isVisible"] !== false, do_objectID: l["do_objectID"], hasClippingMask: l["hasClippingMask"], resizingConstraint: l["resizingConstraint"], flow: l["flow"] ?? k["flow"], sharedStyleID: l["sharedStyleID"] };
          if (shape(merged, parentId, String(l["name"] ?? ""), l)) return;
        }
        const n = common(l, "boolean", parentId);
        const op = kids.slice(1).map((k) => k["booleanOperation"]).find((v) => typeof v === "number" && v >= 0);
        n.booleanOp = (["union", "subtract", "intersect", "exclude"] as const)[op ?? 0] ?? "union";
        n.derived = undefined;
        b.add(n);
        for (const c of kids) { if (!shape(c, n.id)) layer(c, n.id); }
        return;
      }
      case "rectangle": case "oval": case "shapePath": case "triangle": case "star": case "polygon":
        shape(l, parentId);
        return;
      case "text":
        text(l, parentId);
        return;
      case "bitmap": {
        const n = common(l, "rectangle", parentId);
        const hash = imageRef(l["image"]);
        n.fills = [...(hash ? [{ type: "image" as const, imageHash: hash, scaleMode: "fill" as const, opacity: 1, visible: true, blendMode: "normal" as const }] : []), ...n.fills];
        b.add(n);
        return;
      }
      case "symbolInstance": {
        const n = common(l, "instance", parentId);
        n.component = { componentId: `symbol:${l["symbolID"]}`, overrides: [] };
        (n as Node & { _sk?: J })._sk = l;
        instances.push(b.add(n));
        return;
      }
      case "MSImmutableHotspotLayer": case "hotspot": {
        const n = common(l, "rectangle", parentId);
        n.fills = [];
        n.name ||= "Hotspot";
        b.add(n);
        return;
      }
      case "slice":
        b.skip("Slice");
        return;
      default:
        b.skip(cls || "unbekannt");
        b.warn(`Ebene „${l["name"] ?? ""}“ (${cls}) wird nicht unterstützt`);
    }
  };

  for (const p of pages) {
    const page = b.add({ ...b.base(String(p["do_objectID"]), "page", String(p["name"] ?? "Seite"), doc.rootId), background: { r: 0.96, g: 0.96, b: 0.96, a: 1 } });
    for (const l of p["layers"] ?? []) layer(l, page.id);
  }
  if (foreign.length) {
    const page = b.add({ ...b.base("sketch-library-symbols", "page", "Bibliothekssymbole", doc.rootId), internal: true, background: { r: 0.96, g: 0.96, b: 0.96, a: 1 } });
    let x = 0;
    for (const m of foreign) {
      layer({ ...m, frame: { ...(m["frame"] ?? {}), x, y: 0 } }, page.id);
      x += Number(m["frame"]?.["width"] ?? 0) + 40;
    }
  }

  // ---------------- Instanzen verknüpfen ----------------
  const masterNode = new Map<string, NodeId>();
  for (const [sym, m] of masterBySymbol) if (doc.nodes[String(m["do_objectID"])]) masterNode.set(sym, String(m["do_objectID"]));
  for (const inst of instances) {
    const l = (inst as Node & { _sk?: J })._sk!;
    delete (inst as Node & { _sk?: J })._sk;
    const master = masterNode.get(String(l["symbolID"]));
    if (!master) {
      b.warn(`Symbol von „${inst.name}“ fehlt in der Datei – als leerer Rahmen übernommen`);
      Object.assign(inst, { type: "frame", component: undefined });
      delete inst.component;
      continue;
    }
    const overrides: InstanceOverride[] = [];
    for (const o of l["overrideValues"] ?? []) {
      const m = /^(.*)_(stringValue|symbolID|image|layerStyle|textStyle|fillColor|color)$/.exec(String(o["overrideName"] ?? ""));
      if (!m) continue;
      const path = m[1]!.split("/");
      const target = doc.nodes[path[path.length - 1]!];
      if (m[2] === "stringValue" && target?.text) overrides.push({ path, props: { text: { ...target.text, characters: String(o["value"] ?? ""), runs: undefined } } });
      else if (m[2] === "symbolID") {
        if (o["value"] === "") overrides.push({ path, props: { visible: false } });
        else { const sw = masterNode.get(String(o["value"])); if (sw) overrides.push({ path, props: { swapComponentId: sw } }); }
      } else if (m[2] === "image") {
        const hash = imageRef(o["value"]);
        if (hash) overrides.push({ path, props: { fills: [{ type: "image", imageHash: hash, scaleMode: "fill", opacity: 1, visible: true, blendMode: "normal" }] } });
      } else b.skip(`Override ${m[2]}`);
    }
    for (const o of overrides) if (o.props.text && !o.props.text.runs) delete o.props.text.runs;
    inst.component = { componentId: master, overrides };
    // andere Größe als das Symbol: Kinder folgen ihren Constraints (abgeleitet, wie bei Figma)
    const mn = doc.nodes[master]!;
    if (Math.abs(mn.size.x - inst.size.x) > 0.01 || Math.abs(mn.size.y - inst.size.y) > 0.01) {
      const r = constrain(doc, master, mn.size, inst.size);
      Object.assign(doc.paths, r.paths);
      const derived: InstanceOverride[] = [];
      for (const [id, patch] of Object.entries(r.updated)) {
        const path: string[] = [];
        for (let cur = doc.nodes[id]; cur && cur.id !== master; cur = cur.parentId ? doc.nodes[cur.parentId] : undefined) path.unshift(cur.id);
        derived.push({ path, props: patch as InstanceOverride["props"] });
      }
      if (derived.length) inst.derived = { ...inst.derived, instance: derived };
    }
  }

  // ---------------- Prototyp ----------------
  for (const { node, flow } of flows) {
    const dest = String(flow["destinationArtboardID"] ?? "");
    if (!dest) continue;
    const anim = flow["animationType"] ?? 0;
    const dir = (["right", "left", "bottom", "top"] as const)[anim];
    const transition = anim === -1 ? { type: "instant" as const, duration: 0 } : dir ? { type: "slide-in" as const, duration: 0.3, direction: dir } : { type: "dissolve" as const, duration: 0.3 };
    let action: PrototypeAction | undefined;
    if (dest === "back") action = { type: "back" };
    else if (doc.nodes[dest]) action = { type: flow["overlaySettings"] ? "overlay" : "navigate", target: dest, transition };
    else b.warn(`Verknüpfung von „${node.name}“: Ziel fehlt`);
    if (action) node.prototype = { ...node.prototype, interactions: [...(node.prototype?.interactions ?? []), { trigger: "click", actions: [action] }] };
  }

  const thumbnail = entries["previews/preview.png"];
  return { document: doc, images: b.images, report: b.report("sketch", version, started, opts.fileName, meta["appVersion"] ? `Sketch ${meta["appVersion"]}` : undefined), thumbnail };
}

/** Für Tests: Knoten eines Dokuments nach Namen */
export const byName = (doc: MoqliDocument, name: string) => Object.values(doc.nodes).find((n) => n.name === name);
