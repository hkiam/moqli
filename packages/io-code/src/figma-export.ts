/**
 * Export nach Figma: Moqli-Dokument → Paket für das Figma-Plugin (siehe figma-bundle.ts). Übertragen werden Seiten,
 * Ebenen mit Lage, Füllungen, Konturen, Effekten, Radien, Masken, Constraints und Auto Layout, Texte mit
 * Abschnitten, Vektoren, boolesche Verknüpfungen, Komponenten, Varianten, Instanzen mit Overrides, Bilder,
 * Variablen, Stile, Komponenten-Eigenschaften und Prototyp-Reaktionen. Was Figma so nicht kennt, nennt `warnings`.
 */
import {
  buildChildIndex, materializeTree, overrideKey, vectorToSvg, type BlendMode, type Color, type Effect, type Matrix, type MoqliDocument,
  type ComponentPropValue, type InstanceOverride, type LayoutGrid, type Node, type NodeId, type Paint, type PrototypeAction, type PrototypeInteraction, type PrototypeTransition, type TextStyle,
  isExprValue, resolveAny,
} from "@moqli/model";
import {
  FIGMA_BUNDLE_FORMAT, type FAction, type FBlend, type FEffect, type FigmaBundle, type FLineHeight, type FMatrix, type FNode, type FNodeType,
  type FLayoutGrid, type FOverride, type FPage, type FPropDef, type FStrokeProps, type FPaint, type FReaction, type FStyle, type FText, type FTextRange, type FTextStyle, type FTransition, type FVariable,
} from "./figma-bundle.ts";

export interface FigmaExportOptions {
  /** nur diese Seiten (sonst alle sichtbaren und interne Seiten mit benutzten Komponenten) */
  pageIds?: string[];
}

const r4 = (v: number) => Math.round(v * 1e4) / 1e4 + 0;
const fm = (m: Matrix): FMatrix => [[r4(m[0]), r4(m[2]), r4(m[4])], [r4(m[1]), r4(m[3]), r4(m[5])]];
const invert = (m: Matrix): Matrix => {
  const [a, b, c, d, e, f] = m;
  const det = a * d - b * c || 1;
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
};
const rgb = (c: Color) => ({ r: r4(c.r), g: r4(c.g), b: r4(c.b) });
const rgba = (c: Color) => ({ ...rgb(c), a: r4(c.a) });
const blend = (b: BlendMode): FBlend => b.toUpperCase().replace(/-/g, "_") as FBlend;

/** Base64 ohne Node-Puffer (läuft auch im Browser) */
export function base64(bytes: Uint8Array): string {
  const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i]! << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out += A[(n >> 18) & 63]! + A[(n >> 12) & 63]! + (i + 1 < bytes.length ? A[(n >> 6) & 63]! : "=") + (i + 2 < bytes.length ? A[n & 63]! : "=");
  }
  return out;
}

/** SVG-Pfad → Figma-Schreibweise (Befehle und Zahlen durch Leerzeichen getrennt, nur absolute M/L/Q/C/Z) */
export function figmaPath(d: string): string | undefined {
  const tokens = d.match(/[A-Za-z]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) ?? [];
  if (tokens.some((t) => /^[A-Za-z]$/.test(t) && !/^[MLQCZ]$/.test(t))) return undefined;
  return tokens.map((t) => (/^[A-Z]$/.test(t) ? t : String(r4(Number(t))))).join(" ");
}

export function buildFigmaBundle(doc: MoqliDocument, images: Map<string, Uint8Array>, opts: FigmaExportOptions = {}): FigmaBundle {
  const kids = buildChildIndex(doc);
  const warnings = new Map<string, number>();
  const warn = (w: string) => warnings.set(w, (warnings.get(w) ?? 0) + 1);
  const usedImages = new Set<string>();

  // ---------- Paints, Effekte, Text ----------
  const paint = (p: Paint): FPaint | undefined => {
    const base = { opacity: r4(p.opacity), visible: p.visible, blendMode: blend(p.blendMode === "pass-through" ? "normal" : p.blendMode) };
    if (p.type === "solid") {
      const v = p.variable?.variableId && doc.variables[p.variable.variableId] ? p.variable.variableId : undefined;
      return { type: "SOLID", color: rgb(p.color), ...base, opacity: r4(p.opacity * p.color.a), ...(v ? { variableId: v } : {}) };
    }
    if (p.type === "image") {
      if (!images.has(p.imageHash)) { warn("Bild fehlt in der Datei"); return undefined; }
      usedImages.add(p.imageHash);
      if (p.scaleMode === "crop") warn("Zugeschnittene Bilder werden als „Füllen“ übertragen");
      return { type: "IMAGE", imageHash: p.imageHash, scaleMode: p.scaleMode === "crop" ? "FILL" : (p.scaleMode.toUpperCase() as "FILL"), ...(p.scaleMode === "tile" && p.scale ? { scalingFactor: p.scale } : {}), ...base };
    }
    if (p.type === "pattern") { warn("Musterfüllungen werden nicht übertragen"); return undefined; }
    const type = ({ "linear-gradient": "GRADIENT_LINEAR", "radial-gradient": "GRADIENT_RADIAL", "angular-gradient": "GRADIENT_ANGULAR", "diamond-gradient": "GRADIENT_DIAMOND" } as const)[p.type];
    return { type, gradientStops: p.stops.map((s) => ({ position: r4(s.position), color: rgba(s.color) })), gradientTransform: fm(invert(p.transform)), ...base };
  };
  const paints = (list: Paint[] | undefined) => (list ?? []).map(paint).filter((x): x is FPaint => !!x);
  const effect = (e: Effect): FEffect => {
    if (e.type === "drop-shadow" || e.type === "inner-shadow")
      return { type: e.type === "drop-shadow" ? "DROP_SHADOW" : "INNER_SHADOW", color: rgba(e.color), offset: { x: e.offset.x, y: e.offset.y }, radius: e.radius, spread: e.spread, visible: e.visible, blendMode: blend(e.blendMode === "pass-through" ? "normal" : e.blendMode), ...(e.showBehindNode ? { showShadowBehindNode: true } : {}) };
    if (e.type === "noise")
      return { type: "NOISE", noiseType: e.noise === "mono" ? "MONOTONE" : e.noise === "duo" ? "DUOTONE" : "MULTITONE", color: rgba(e.color), ...(e.secondaryColor ? { secondaryColor: rgba(e.secondaryColor) } : {}), noiseSize: e.size, density: e.density, ...(e.noise === "multi" ? { opacity: e.opacity } : {}), blendMode: "NORMAL", visible: e.visible };
    if (e.type === "glass")
      return { type: "GLASS", radius: e.frost, refraction: e.refraction, depth: e.depth, dispersion: e.dispersion, lightAngle: e.lightAngle, lightIntensity: e.lightIntensity, visible: e.visible };
    const p = (e as Extract<Effect, { type: "layer-blur" | "background-blur" }>).progressive;
    return { type: e.type === "layer-blur" ? "LAYER_BLUR" : "BACKGROUND_BLUR", radius: e.radius, visible: e.visible,
      ...(p ? { blurType: "PROGRESSIVE" as const, startRadius: p.startRadius, startOffset: { ...p.start }, endOffset: { ...p.end } } : {}) };
  };
  const lineHeight = (l: TextStyle["lineHeight"]): FLineHeight => (l.unit === "auto" ? { unit: "AUTO" } : { unit: l.unit === "px" ? "PIXELS" : "PERCENT", value: l.value });
  const textStyle = (s: Partial<TextStyle>): Partial<FTextStyle> => ({
    ...(s.fontFamily || s.fontStyle ? { fontName: { family: s.fontFamily ?? "Inter", style: s.fontStyle ?? "Regular" } } : {}),
    ...(s.fontSize !== undefined ? { fontSize: s.fontSize } : {}),
    ...(s.lineHeight ? { lineHeight: lineHeight(s.lineHeight) } : {}),
    ...(s.letterSpacing ? { letterSpacing: { unit: s.letterSpacing.unit === "px" ? "PIXELS" : "PERCENT", value: s.letterSpacing.value } } : {}),
    ...(s.textCase ? { textCase: s.textCase.toUpperCase() as "UPPER" } : {}),
    ...(s.textDecoration ? { textDecoration: s.textDecoration.toUpperCase() as "UNDERLINE" } : {}),
  });
  const text = (n: Node): FText | undefined => {
    const t = n.text;
    if (!t) return undefined;
    const s = t.style;
    if (s.fontFeatures && Object.keys(s.fontFeatures).length) warn("OpenType-Features werden nicht übertragen");
    if (t.paragraphs?.some((p) => p?.list)) warn("Listen in Texten werden als normaler Text übertragen");
    // Die Plugin-API von Figma kann keinen Text auf Pfad anlegen (Welle 17.4)
    if (t.path) warn("Text auf Pfad wird als gerader Text übertragen (die Figma-Plugin-API kann keinen Text auf Pfad anlegen)");
    const ranges: FTextRange[] = (t.runs ?? []).map((r) => {
      const st = textStyle({ ...(r.style?.fontFamily || r.style?.fontStyle ? { fontFamily: r.style.fontFamily ?? s.fontFamily, fontStyle: r.style.fontStyle ?? s.fontStyle } : {}), ...r.style });
      return { start: r.start, end: r.end, ...st, ...(r.fills ? { fills: paints(r.fills) } : {}) } as FTextRange;
    });
    return {
      characters: t.characters,
      fontName: { family: s.fontFamily, style: s.fontStyle }, fontSize: s.fontSize, lineHeight: lineHeight(s.lineHeight),
      letterSpacing: { unit: s.letterSpacing.unit === "px" ? "PIXELS" : "PERCENT", value: s.letterSpacing.value },
      ...(s.textCase ? { textCase: s.textCase.toUpperCase() as "UPPER" } : {}),
      ...(s.textDecoration ? { textDecoration: s.textDecoration.toUpperCase() as "UNDERLINE" } : {}),
      ...(t.paragraphSpacing ? { paragraphSpacing: t.paragraphSpacing } : {}),
      textAlignHorizontal: s.textAlign === "justify" ? "JUSTIFIED" : ((s.textAlign ?? "left").toUpperCase() as "LEFT"),
      textAlignVertical: (s.verticalAlign ?? "top").toUpperCase() as "TOP",
      textAutoResize: t.truncate ? "TRUNCATE" : (t.autoResize.toUpperCase().replace(/-/g, "_") as "NONE"),
      ...(t.truncate && t.maxLines ? { maxLines: t.maxLines } : {}),
      ranges,
    };
  };

  const strokeProps = (st: NonNullable<Node["stroke"]>, cap: boolean): FStrokeProps => ({
    strokes: paints(st.paints), strokeWeight: st.weight,
    strokeAlign: st.align.toUpperCase() as "INSIDE", strokeJoin: st.join.toUpperCase() as "MITER",
    ...(cap ? { strokeCap: st.cap.toUpperCase().replace(/-/g, "_") as "NONE" } : {}),
    ...(st.dashes?.length ? { dashPattern: st.dashes } : {}),
  });

  const layoutGrid = (g: LayoutGrid): FLayoutGrid => g.pattern === "grid"
    ? { pattern: "GRID", sectionSize: g.size, visible: g.visible, color: rgba(g.color) }
    : {
      pattern: g.pattern === "columns" ? "COLUMNS" : "ROWS", alignment: ({ start: "MIN", center: "CENTER", end: "MAX", stretch: "STRETCH" } as const)[g.alignment],
      gutterSize: g.gutter, ...(g.count !== undefined ? { count: g.count } : {}),
      ...(g.alignment !== "stretch" ? { sectionSize: g.size } : {}), ...(g.alignment !== "center" ? { offset: g.offset } : {}),
      visible: g.visible, color: rgba(g.color),
    };

  // ---------- Komponenten-Eigenschaften ----------
  const PROP_TYPE = { boolean: "BOOLEAN", text: "TEXT", "instance-swap": "INSTANCE_SWAP" } as const;
  const propValues = (v: Record<string, ComponentPropValue> | undefined): Record<string, ComponentPropValue> | undefined => {
    const out = Object.fromEntries(Object.entries(v ?? {}).filter(([k]) => propIds.has(k)));
    return Object.keys(out).length ? out : undefined;
  };
  const propIds = new Set<string>();
  for (const n of Object.values(doc.nodes)) for (const d of n.componentProps ?? []) if (d.type !== "slot") propIds.add(d.id);

  // ---------- Overrides ----------
  const override = (o: InstanceOverride): FOverride => {
    const p = o.props;
    const out: FOverride = { path: o.path };
    if (p.name !== undefined) out.name = p.name;
    if (p.text) {
      out.characters = p.text.characters;
      const st = p.text.style;
      if (st?.fontFamily) out.fontName = { family: st.fontFamily, style: st.fontStyle || "Regular" };
      if (st?.fontSize) out.fontSize = st.fontSize;
    }
    if (p.visible !== undefined) out.visible = p.visible;
    if (p.opacity !== undefined) out.opacity = p.opacity;
    if (p.fills) out.fills = paints(p.fills);
    if (p.effects) out.effects = p.effects.map(effect);
    if (p.layoutGrids) out.layoutGrids = p.layoutGrids.map(layoutGrid);
    if (p.stroke) Object.assign(out, strokeProps(p.stroke, true));
    if (p.size) { out.width = Math.max(0.01, r4(p.size.x)); out.height = Math.max(0.01, r4(p.size.y)); }
    if (p.transform) out.transform = fm(p.transform);
    if (p.swapComponentId && doc.nodes[p.swapComponentId]) out.swapComponentId = p.swapComponentId;
    if (p.layoutChild) out.child = {
      ...(p.layoutChild.absolute ? { layoutPositioning: "ABSOLUTE" as const } : {}),
      ...(p.layoutChild.grow !== undefined ? { layoutGrow: p.layoutChild.grow } : {}),
      ...(p.layoutChild.alignSelf ? { layoutAlign: p.layoutChild.alignSelf === "stretch" ? "STRETCH" as const : "INHERIT" as const } : {}),
    };
    if (p.sizing) out.sizing = {
      ...(p.sizing.primary ? { primary: p.sizing.primary === "hug" ? "AUTO" as const : "FIXED" as const } : {}),
      ...(p.sizing.counter ? { counter: p.sizing.counter === "hug" ? "AUTO" as const : "FIXED" as const } : {}),
    };
    const pv = propValues(p.componentProps);
    if (pv) out.properties = pv;
    if (p.prototype) out.reactions = reactions(p.prototype.interactions);
    return out;
  };

  // ---------- Prototyp ----------
  const transition = (t: PrototypeTransition | undefined): FTransition | null => {
    if (!t || t.type === "instant") return null;
    if (t.spring) warn("Federn werden als Kurve übertragen");
    const type = t.type.toUpperCase().replace(/-/g, "_") as FTransition["type"];
    return {
      type, duration: t.duration, ...(t.direction ? { direction: t.direction.toUpperCase() as "LEFT" } : {}),
      ...(type === "SMART_ANIMATE" ? {} : { matchLayers: false }),
      easing: t.easing ? { type: "CUSTOM_CUBIC_BEZIER", easingFunctionCubicBezier: { x1: t.easing[0], y1: t.easing[1], x2: t.easing[2], y2: t.easing[3] } } : { type: "EASE_OUT" },
    };
  };
  const action = (a: PrototypeAction): FAction | undefined => {
    switch (a.type) {
      case "back": return { type: "BACK" };
      case "close": return { type: "CLOSE" };
      case "url": return a.url ? { type: "URL", url: a.url } : undefined;
      case "navigate": case "overlay": case "swap-overlay": case "scroll-to": case "change-to": {
        if (!a.target || !doc.nodes[a.target]) return undefined;
        const navigation = ({ navigate: "NAVIGATE", overlay: "OVERLAY", "swap-overlay": "SWAP", "scroll-to": "SCROLL_TO", "change-to": "CHANGE_TO" } as const)[a.type];
        return { type: "NODE", destinationId: a.target, navigation, transition: transition(a.transition) };
      }
      default: warn("Variablen-Aktionen und Bedingungen im Prototyp werden nicht übertragen"); return undefined;
    }
  };
  const reactions = (list: PrototypeInteraction[] | undefined): FReaction[] => {
    const out: FReaction[] = [];
    for (const i of list ?? []) {
      const TRIGGERS: Partial<Record<string, FReaction["trigger"]["type"]>> = { click: "ON_CLICK", hover: "ON_HOVER", press: "ON_PRESS", drag: "ON_DRAG", "mouse-enter": "MOUSE_ENTER", "mouse-leave": "MOUSE_LEAVE", "after-delay": "AFTER_TIMEOUT" };
      const type = TRIGGERS[i.trigger];
      if (!type) { warn("Tasten-Auslöser werden nicht übertragen"); continue; }
      const actions = i.actions.map(action).filter((a): a is FAction => !!a);
      if (actions.length) out.push({ trigger: { type, ...(type === "AFTER_TIMEOUT" ? { timeout: i.delay ?? 0 } : {}) }, actions });
    }
    return out;
  };

  // ---------- Knoten ----------
  const TYPE: Record<string, FNodeType> = {
    frame: "FRAME", group: "GROUP", section: "SECTION", rectangle: "RECTANGLE", ellipse: "ELLIPSE", line: "LINE",
    vector: "VECTOR", polygon: "VECTOR", star: "VECTOR", boolean: "BOOLEAN_OPERATION", text: "TEXT", component: "COMPONENT",
    "component-set": "COMPONENT_SET", instance: "INSTANCE",
  };
  const constraint = (c: string) => ({ start: "MIN", center: "CENTER", end: "MAX", stretch: "STRETCH", scale: "SCALE" } as const)[c as "start"] ?? "MIN";

  const convert = (n: Node, children: (id: NodeId) => Node[], parent: Node | undefined): FNode | undefined => {
    let type = TYPE[n.type];
    if (n.type === "spec") { warn("Specs (Markdown-Dokumente) werden nicht übertragen"); return undefined; }
    if (!type) return undefined;
    if (type === "INSTANCE" && !(n.component && doc.nodes[n.component.componentId])) {
      // Komponente fehlt (z. B. Bibliothek): Instanz ausgeschrieben übertragen
      warn("Instanzen ohne Komponente in der Datei werden als Rahmen übertragen");
      const tree = materializeTree(doc, n.id, { prefix: `x:${n.id}:` });
      const root = Object.values(tree).find((m) => m.parentId === n.parentId);
      if (!root) return undefined;
      const idx = new Map<NodeId, Node[]>();
      for (const m of Object.values(tree)) if (m.parentId && tree[m.parentId]) { const l = idx.get(m.parentId) ?? []; l.push(m); idx.set(m.parentId, l); }
      for (const l of idx.values()) l.sort((a, b) => (a.position < b.position ? -1 : 1));
      const out = convert({ ...root, id: n.id, type: "frame" }, (id) => idx.get(id === n.id ? root.id : id) ?? [], parent);
      return out;
    }
    const f: FNode = {
      id: n.id, key: overrideKey(n), type, name: n.name, visible: n.visible, locked: n.locked, opacity: r4(n.opacity),
      blendMode: blend(n.blendMode), width: Math.max(0.01, r4(n.size.x)), height: Math.max(0.01, r4(n.size.y)), transform: fm(n.transform),
    };
    if (type !== "GROUP" && type !== "BOOLEAN_OPERATION" || n.fills.length) { const p = paints(n.fills); if (p.length || type !== "GROUP") f.fills = p; }
    if (n.stroke) Object.assign(f, strokeProps(n.stroke, type === "VECTOR" || type === "LINE"));
    if (n.effects.length) f.effects = n.effects.map(effect);
    if (Array.isArray(n.cornerRadius)) f.radii = n.cornerRadius; else if (n.cornerRadius) f.cornerRadius = n.cornerRadius;
    if (n.cornerSmoothing) f.cornerSmoothing = n.cornerSmoothing;
    if (n.layoutGrids?.length) f.layoutGrids = n.layoutGrids.map(layoutGrid);
    if (n.constrainProportions) f.lockAspectRatio = true;
    if (n.sizeLimits && Object.keys(n.sizeLimits).length) f.sizeLimits = { ...n.sizeLimits };
    if (type === "FRAME" || type === "COMPONENT" || type === "COMPONENT_SET" || type === "INSTANCE") f.clipsContent = n.clipsContent;
    if (n.isMask) { f.isMask = true; f.maskType = n.maskType === "outline" ? "VECTOR" : n.maskType === "luminance" ? "LUMINANCE" : "ALPHA"; }
    if (n.constraints) f.constraints = { horizontal: constraint(n.constraints.horizontal), vertical: constraint(n.constraints.vertical) };
    const al = n.autoLayout;
    if (al) f.layout = {
      layoutMode: al.direction === "horizontal" ? "HORIZONTAL" : "VERTICAL", itemSpacing: al.spacing,
      ...(al.wrap && al.counterSpacing !== undefined ? { counterAxisSpacing: al.counterSpacing } : {}),
      paddingTop: al.padding.top, paddingRight: al.padding.right, paddingBottom: al.padding.bottom, paddingLeft: al.padding.left,
      primaryAxisAlignItems: ({ start: "MIN", center: "CENTER", end: "MAX", "space-between": "SPACE_BETWEEN" } as const)[al.primaryAlign],
      counterAxisAlignItems: ({ start: "MIN", center: "CENTER", end: "MAX", baseline: "BASELINE" } as const)[al.counterAlign],
      primaryAxisSizingMode: al.primarySizing === "hug" ? "AUTO" : "FIXED", counterAxisSizingMode: al.counterSizing === "hug" ? "AUTO" : "FIXED",
      layoutWrap: al.wrap ? "WRAP" : "NO_WRAP", ...(al.reverseZIndex ? { itemReverseZIndex: true } : {}),
    };
    if (n.grid) warn("Grid Auto Layout wird als freie Anordnung übertragen");
    if (n.layoutChild && (parent?.autoLayout)) f.child = {
      ...(n.layoutChild.absolute ? { layoutPositioning: "ABSOLUTE" as const } : {}),
      ...(n.layoutChild.grow ? { layoutGrow: n.layoutChild.grow } : {}),
      ...(n.layoutChild.alignSelf === "stretch" ? { layoutAlign: "STRETCH" as const } : {}),
    };
    if (type === "TEXT") { const t = text(n); if (t) f.text = t; }
    if (type === "VECTOR") {
      {
        // Reihenfolge: Moqli-Pfad → Figmas Vektornetz, wenn es offene Linien mit Kontur hat → gespeicherte Füllgeometrie → Netz
        type VP = NonNullable<FNode["vectorPaths"]>;
        const net = (((n.ext?.figma?.["vectorData"] as { paths?: { windingRule: VP[number]["windingRule"]; d: string }[] } | undefined)?.paths) ?? [])
          .map((g) => ({ windingRule: g.windingRule, data: figmaPath(g.d) ?? "" })).filter((g) => g.data);
        const fillGeo: VP = (n.derived?.fillGeometry ?? []).map((g) => ({ windingRule: g.windingRule === "evenodd" ? "EVENODD" as const : "NONZERO" as const, data: figmaPath(doc.paths[g.pathId] ?? "") ?? "" })).filter((g) => g.data);
        const vp: VP = n.vector ? [{ windingRule: "NONZERO" as const, data: figmaPath(vectorToSvg(n.vector)) ?? "" }].filter((g) => g.data)
          : n.stroke && net.some((g) => g.windingRule === "NONE") ? net : fillGeo.length ? fillGeo : net;
        if (vp.length) f.vectorPaths = vp;
        else if (n.derived?.strokeGeometry?.length) {
          // nur Konturgeometrie (offene Pfade aus Figma): als gefüllte Fläche in Konturfarbe
          f.vectorPaths = n.derived.strokeGeometry.map((g) => ({ windingRule: "NONZERO" as const, data: figmaPath(doc.paths[g.pathId] ?? "") ?? "" })).filter((g) => g.data);
          f.fills = f.strokes ?? [];
          delete f.strokes; delete f.strokeWeight;
          warn("Offene Pfade ohne bearbeitbare Form werden als Fläche übertragen");
        } else warn("Vektoren ohne Geometrie werden leer übertragen");
      }
    }
    if (type === "BOOLEAN_OPERATION") f.booleanOperation = ({ union: "UNION", subtract: "SUBTRACT", intersect: "INTERSECT", exclude: "EXCLUDE" } as const)[n.booleanOp ?? "union"];
    if (type === "INSTANCE" && n.component) {
      f.componentId = n.component.componentId;
      const ov = n.component.overrides.map(override).filter((o) => Object.keys(o).length > 1);
      if (ov.length) f.overrides = ov;
      const pv = propValues(n.component.props);
      if (pv) f.properties = pv;
    }
    if (n.componentProps?.length) {
      const defs: FPropDef[] = n.componentProps.filter((d) => d.type !== "slot").map((d) => ({
        id: d.id, name: d.name, type: PROP_TYPE[d.type as "boolean"], default: d.default,
        ...(d.preferred?.length ? { preferred: d.preferred.filter((x) => doc.nodes[x]) } : {}),
        ...(d.description ? { description: d.description } : {}),
      }));
      if (defs.length) f.propertyDefs = defs;
      if (defs.length < n.componentProps.length) warn("Slots werden als normale Rahmen übertragen");
    }
    if (n.propRefs) {
      const r: NonNullable<FNode["propertyRefs"]> = {};
      if (n.propRefs.visible && propIds.has(n.propRefs.visible)) r.visible = n.propRefs.visible;
      if (n.propRefs.characters && propIds.has(n.propRefs.characters)) r.characters = n.propRefs.characters;
      if (n.propRefs.swap && propIds.has(n.propRefs.swap)) r.mainComponent = n.propRefs.swap;
      if (Object.keys(r).length) f.propertyRefs = r;
    }
    const desc = n.docs?.description ?? n.ext?.figma?.["description"];
    if (typeof desc === "string" && desc) f.description = desc;
    if (n.styleRefs) {
      const s: NonNullable<FNode["styles"]> = {};
      for (const k of ["fill", "stroke", "text", "effect"] as const) { const id = n.styleRefs[k]; if (id && doc.styles?.[id]) s[k] = id; }
      if (Object.keys(s).length) f.styles = s;
    }
    const re = reactions(n.prototype?.interactions);
    if (re.length) f.reactions = re;
    if (n.prototype?.scrollBehavior) warn("Fixierte und klebende Ebenen werden nicht übertragen");
    if (n.textVariable || n.bindings || n.visibleVariable) warn("Bindungen an Zahl-, Text- und Wahrheitswert-Variablen werden nicht übertragen");
    if (type !== "INSTANCE" && type !== "TEXT") {
      const list = children(n.id).map((c) => convert(c, children, n)).filter((x): x is FNode => !!x);
      if (type === "GROUP" || type === "BOOLEAN_OPERATION") { if (!list.length) return undefined; }
      if (list.length) f.children = list;
    }
    return f;
  };

  // ---------- Seiten ----------
  const allPages = (kids.get(doc.rootId) ?? []).filter((p) => p.type === "page");
  const usedComponents = new Set<NodeId>();
  for (const n of Object.values(doc.nodes)) if (n.component) { usedComponents.add(n.component.componentId); for (const o of n.component.overrides) if (o.props.swapComponentId) usedComponents.add(o.props.swapComponentId); }
  const pageOf = (id: NodeId): NodeId | undefined => { let c = doc.nodes[id]; while (c && c.type !== "page") c = c.parentId ? doc.nodes[c.parentId] : undefined; return c?.id; };
  const neededInternal = new Set([...usedComponents].map(pageOf).filter((x): x is NodeId => !!x));
  const selected = opts.pageIds?.length ? allPages.filter((p) => opts.pageIds!.includes(p.id)) : allPages.filter((p) => !p.internal);
  // interne Seiten (Bibliothekskopien) mitnehmen, wenn Komponenten darauf benutzt werden
  for (const p of allPages) if (p.internal && neededInternal.has(p.id) && !selected.includes(p)) selected.push(p);
  const childFn = (id: NodeId) => kids.get(id) ?? [];

  const pages: FPage[] = selected.map((p) => {
    const nodes = childFn(p.id).map((c) => convert(c, childFn, undefined)).filter((x): x is FNode => !!x);
    const flows: FPage["flows"] = [];
    const walk = (list: FNode[]) => { for (const f of list) { const n = doc.nodes[f.id]; if (n?.prototype?.start) flows.push({ nodeId: f.id, name: n.prototype.start.name, ...(n.prototype.start.description ? { description: n.prototype.start.description } : {}) }); if (f.children) walk(f.children); } };
    walk(nodes);
    return { id: p.id, name: p.internal ? `${p.name} (Bibliothek)` : p.name, ...(p.background ? { background: rgba(p.background) } : {}), nodes, flows };
  });
  // Instanzen, deren Komponente nicht mitkommt, ausschreiben
  const exported = new Set<string>();
  const collect = (list: FNode[]) => { for (const f of list) { exported.add(f.id); if (f.children) collect(f.children); } };
  for (const p of pages) collect(p.nodes);
  const fixMissing = (list: FNode[], parent: Node | undefined): FNode[] => list.map((f) => {
    if (f.type === "INSTANCE" && f.componentId && !exported.has(f.componentId)) {
      // Komponente liegt auf einer nicht gewählten Seite: Instanz ausschreiben
      const n = doc.nodes[f.id]!;
      return convert({ ...n, component: { ...n.component!, componentId: "§fehlt" } }, childFn, parent) ?? f;
    }
    if (f.children) f.children = fixMissing(f.children, doc.nodes[f.id]);
    return f;
  });
  for (const p of pages) p.nodes = fixMissing(p.nodes, undefined);
  // Tausch-Overrides auf fehlende Komponenten verwerfen
  for (const p of pages) { const walk = (list: FNode[]) => { for (const f of list) { for (const o of f.overrides ?? []) if (o.swapComponentId && !exported.has(o.swapComponentId)) delete o.swapComponentId; if (f.children) walk(f.children); } }; walk(p.nodes); }

  // ---------- Variablen und Stile ----------
  const collections = Object.values(doc.variableCollections).filter((c) => {
    if (c.extends) { warn("Erweiterte Collections werden nicht übertragen"); return false; }
    return true;
  }).map((c) => ({ id: c.id, name: c.name, modes: c.modes.map((m) => ({ id: m.id, name: m.name })), defaultModeId: c.defaultModeId ?? c.modes[0]?.id ?? "" }));
  const colIds = new Set(collections.map((c) => c.id));
  // Figma kennt keine Kurven-Variablen; Timing geht als Zahl (ms)
  if (Object.values(doc.variables).some((v) => v.type === "easing" && colIds.has(v.collectionId))) warn("Easing-Variablen werden nicht übertragen (Figma kennt keine Kurven-Variablen)");
  const variables: FVariable[] = Object.values(doc.variables).filter((v) => colIds.has(v.collectionId) && v.type !== "easing").map((v) => {
    const type = ({ color: "COLOR", number: "FLOAT", timing: "FLOAT", string: "STRING", boolean: "BOOLEAN" } as const)[v.type as Exclude<typeof v.type, "easing">];
    const valuesByMode: FVariable["valuesByMode"] = {};
    for (const [m, val] of Object.entries(v.valuesByMode)) {
      if (val && typeof val === "object" && "alias" in val) valuesByMode[m] = { aliasId: String((val as { alias: unknown }).alias) };
      else if (isExprValue(val)) {
        // Figma kennt keine berechneten Variablenwerte → ausgerechneter Wert dieses Modes
        warn("Berechnete Variablenwerte werden als feste Werte übertragen");
        const x = resolveAny(doc, v.id, { [v.collectionId]: m });
        if (x !== undefined) valuesByMode[m] = (v.type === "color" && typeof x === "object" ? rgba(x) : x) as number;
      }
      else if (v.type === "color" && val && typeof val === "object") valuesByMode[m] = rgba(val as Color);
      else if (val !== undefined && val !== null) valuesByMode[m] = val as number;
    }
    return { id: v.id, name: v.name, collectionId: v.collectionId, type, valuesByMode, ...(v.description ? { description: v.description } : {}), ...(v.scopes ? { scopes: v.scopes } : {}), ...(v.codeSyntax ? { codeSyntax: v.codeSyntax } : {}) };
  });
  const styles: FStyle[] = Object.values(doc.styles ?? {}).map((s) => ({
    id: s.id, name: s.name, type: s.type === "paint" ? "PAINT" : s.type === "text" ? "TEXT" : "EFFECT",
    ...(s.description ? { description: s.description } : {}),
    ...(s.paints ? { paints: paints(s.paints) } : {}),
    ...(s.text ? { text: { fontName: { family: s.text.fontFamily, style: s.text.fontStyle }, fontSize: s.text.fontSize, lineHeight: lineHeight(s.text.lineHeight), letterSpacing: { unit: s.text.letterSpacing.unit === "px" ? "PIXELS" : "PERCENT", value: s.text.letterSpacing.value }, ...textStyle({ textCase: s.text.textCase, textDecoration: s.text.textDecoration }) } as FTextStyle } : {}),
    ...(s.effects ? { effects: s.effects.map(effect) } : {}),
  }));

  const imgs: Record<string, string> = {};
  for (const h of usedImages) imgs[h] = base64(images.get(h)!);
  return {
    format: FIGMA_BUNDLE_FORMAT, version: 1, name: doc.name, exportedAt: new Date().toISOString(),
    pages, images: imgs, collections, variables, styles,
    warnings: [...warnings].map(([w, n]) => (n > 1 ? `${w} (${n}×)` : w)),
  };
}
