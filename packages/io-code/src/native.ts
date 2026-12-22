/**
 * Gemeinsamer Kern der nativen Exporte (React Native/Expo, SwiftUI, Jetpack Compose): Bildschirme einer Seite als
 * plattformneutraler Baum – Stapel aus Auto Layout (Richtung, Abstand, Innenabstand, Ausrichtung), feste/füllende/
 * umschließende Größen, absolute Lage mit Constraints, Flächen (Farbe, Verlauf, Bild), Kontur, Radius, Schatten,
 * Text, Navigation aus dem Prototyp. Farben an Variablen werden Theme-Farben mit Hell/Dunkel. Was sich nicht als
 * Stapel ausdrücken lässt (Vektoren, Boolesche Formen, Masken), wird als Bild gerendert (`rasters`).
 */
import {
  buildChildIndex, defaultModes, pageLayers, resolveTree, resolveVariableAny,
  type Color, type MoqliDocument, type Node, type NodeId, type Paint, type PrototypeAction, type ResolvedNode,
} from "@moqli/model";

export interface Rgba { r: number; g: number; b: number; a: number; /** Theme-Farbe (Bezeichner) */ token?: string }
export type Size = number | "fill" | "hug";
export interface Pad { top: number; right: number; bottom: number; left: number }

export type NativeFill =
  | { type: "color"; color: Rgba }
  | { type: "linear"; stops: { at: number; color: Rgba }[]; /** Richtung als Einheitsvektor-Endpunkte 0..1 */ from: { x: number; y: number }; to: { x: number; y: number } }
  | { type: "image"; file: string; mode: "cover" | "contain" | "stretch" };

export interface NativeText {
  value: string;
  family: string; size: number; weight: number; italic: boolean;
  color: Rgba;
  align: "left" | "center" | "right";
  lineHeight?: number; letterSpacing?: number;
  upper?: boolean; underline?: boolean; strike?: boolean;
  maxLines?: number;
}

export interface NativeNode {
  id: NodeId;
  name: string;
  kind: "box" | "text" | "raster";
  /** Container mit Auto Layout */
  stack?: { dir: "row" | "column"; gap: number; justify: "start" | "center" | "end" | "between"; align: "start" | "center" | "end" | "stretch"; wrap: boolean };
  pad?: Pad;
  width: Size; height: Size;
  /** Anteil am freien Platz in einem Stapel (Füllen) */
  grow?: number;
  /** absolute Lage im Elternknoten (Abstände zu den Kanten; fehlende Kante = nicht verankert) */
  abs?: { left?: number; top?: number; right?: number; bottom?: number };
  fill?: NativeFill;
  radius?: number | [number, number, number, number];
  border?: { color: Rgba; width: number };
  shadow?: { color: Rgba; x: number; y: number; blur: number; spread: number };
  opacity?: number;
  clip?: boolean;
  /** Inhalt scrollt (Prototyp „Scrollen“ oder Bildschirm höher als das Gerät) */
  scroll?: "vertical" | "horizontal";
  text?: NativeText;
  /** gerendertes Bild (Datei ohne Endung, in `rasters`) */
  raster?: string;
  onPress?: { navigate?: NodeId } | { back: true } | { url: string };
  /** Beschriftung für Screenreader (Name der Ebene, wenn sinnvoll) */
  label?: string;
  /** Instanz einer Komponente (Name), nur zur Orientierung im Code */
  component?: string;
  children: NativeNode[];
}

export interface NativeScreen { id: NodeId; name: string; ident: string; route: string; width: number; height: number; background?: Rgba; root: NativeNode; device?: string }
export interface NativeToken { ident: string; name: string; light: Rgba; dark?: Rgba }
export interface NativeApp {
  name: string; ident: string;
  screens: NativeScreen[];
  start: NodeId;
  tokens: NativeToken[];
  /** Bild-Hash → Dateiname ohne Endung */
  images: Record<string, string>;
  /** zu rendernde Ebenen (Vektoren, Masken …): Dateiname ohne Endung → Knoten, Größe in pt */
  rasters: { file: string; nodeId: NodeId; width: number; height: number }[];
  fonts: string[];
  warnings: string[];
}

const fold = (s: string) => s.replace(/[ÄÖÜäöüß]/g, (c) => ({ Ä: "Ae", Ö: "Oe", Ü: "Ue", ä: "ae", ö: "oe", ü: "ue", ß: "ss" })[c]!).normalize("NFKD").replace(/[̀-ͯ]/g, "");
const words = (s: string) => fold(s).split(/[^A-Za-z0-9]+/).filter(Boolean);
export const pascalIdent = (s: string, fallback = "Screen") => { const w = words(s).map((x) => x[0]!.toUpperCase() + x.slice(1)).join(""); return /^[A-Za-z]/.test(w) ? w : w ? `${fallback}${w}` : fallback; };
export const camelIdent = (s: string, fallback = "value") => { const p = pascalIdent(s, fallback); return p[0]!.toLowerCase() + p.slice(1); };
export const snakeIdent = (s: string, fallback = "asset") => { const w = words(s).join("_").toLowerCase(); return /^[a-z]/.test(w) ? w : `${fallback}_${w}`; };
const slug = (s: string) => fold(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "screen";
const r2 = (n: number) => Math.round(n * 100) / 100;

const WEIGHTS: [RegExp, number][] = [[/thin|hairline/i, 100], [/extra ?light|ultra ?light/i, 200], [/light/i, 300], [/medium/i, 500], [/semi ?bold|demi ?bold/i, 600], [/extra ?bold|ultra ?bold/i, 800], [/bold/i, 700], [/black|heavy/i, 900]];
export function fontWeightOf(style: string | undefined, weight?: number): number { return weight ?? WEIGHTS.find(([re]) => re.test(style ?? ""))?.[1] ?? 400; }

/** Hex #RRGGBB bzw. #RRGGBBAA */
export function hex(c: Rgba, withAlpha = false): string {
  const h = (v: number) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, "0");
  return `#${h(c.r)}${h(c.g)}${h(c.b)}${withAlpha || c.a < 1 ? h(c.a) : ""}`;
}

const SCREEN_TYPES = new Set(["frame", "component", "instance", "section"]);
const SHAPES = new Set(["vector", "boolean", "star", "polygon", "line"]);

export interface NativeOptions { pageId: NodeId; start?: NodeId; name?: string; imageExt?: (hash: string) => string; /** auch Komponenten auf oberster Ebene umsetzen (für Snippets) */ components?: boolean }

/** Seite → App-Beschreibung für die nativen Generatoren */
export function buildNativeApp(doc: MoqliDocument, opts: NativeOptions): NativeApp {
  const page = doc.nodes[opts.pageId];
  if (!page || page.type !== "page") throw new Error("Seite nicht gefunden");
  const index = buildChildIndex(doc);
  const top = pageLayers(doc, page.id, index).filter((n) => n.visible && (opts.components ? SCREEN_TYPES.has(n.type) || n.type === "component" : SCREEN_TYPES.has(n.type) && n.type !== "component") && !/app[-\s]?icon/i.test(n.name));
  if (!top.length) throw new Error("Die Seite hat keine Bildschirme (oberste Frames)");
  const warnings = new Set<string>();
  const modes = defaultModes(doc);

  // Theme-Farben: Variablen mit Hell/Dunkel (Mode „Dunkel“/„Dark“ in ihrer Collection)
  const tokens = new Map<string, NativeToken>();
  const tokenIdents = new Set<string>();
  const tokenFor = (variableId: string): string | undefined => {
    const v = doc.variables[variableId];
    if (!v || v.type !== "color") return undefined;
    const hit = tokens.get(variableId);
    if (hit) return hit.ident;
    const light = resolveVariableAny(doc, variableId, modes) as Color | undefined;
    if (!light || typeof light !== "object") return undefined;
    const col = doc.variableCollections[v.collectionId];
    const darkMode = col?.modes.find((m) => /dunkel|dark|nacht|night/i.test(m.name));
    const dark = darkMode ? resolveVariableAny(doc, variableId, { ...modes, [v.collectionId]: darkMode.id }) as Color | undefined : undefined;
    let ident = camelIdent(v.name.split("/").pop()!, "color");
    for (let i = 2; tokenIdents.has(ident); i++) ident = `${camelIdent(v.name, "color")}${i > 2 ? i : ""}`;
    tokenIdents.add(ident);
    tokens.set(variableId, { ident, name: v.name, light: { ...light }, ...(dark && typeof dark === "object" ? { dark: { ...dark } } : {}) });
    return ident;
  };
  const colorOf = (c: Color, opacity = 1, variable?: { variableId: string }): Rgba => {
    const token = variable ? tokenFor(variable.variableId) : undefined;
    return { r: c.r, g: c.g, b: c.b, a: c.a * opacity, ...(token && opacity === 1 ? { token } : {}) };
  };

  const images: Record<string, string> = {};
  const imageFile = (hash: string) => (images[hash] ??= `image_${Object.keys(images).length + 1}`);
  const rasters: NativeApp["rasters"] = [];
  const rasterNames = new Set<string>();
  // gleiche Formen (z. B. dasselbe Symbol in mehreren Instanzen) nur einmal rendern
  const rasterByKey = new Map<string, string>();
  const shapeKey = (r: ResolvedNode): string => {
    const { id: _i, name: _n, parentId: _p, position: _o, transform, ...rest } = r.node;
    return JSON.stringify([rest, transform.slice(0, 4), r.children.map((c) => [shapeKey(c), c.node.transform])]);
  };
  const rasterFile = (r: ResolvedNode): { file: string; fresh: boolean } => {
    const key = shapeKey(r);
    const hit = rasterByKey.get(key);
    if (hit) return { file: hit, fresh: false };
    let f = snakeIdent(r.node.name, "shape"); const b = f; for (let i = 2; rasterNames.has(f); i++) f = `${b}_${i}`;
    rasterNames.add(f); rasterByKey.set(key, f);
    return { file: f, fresh: true };
  };
  const fonts = new Set<string>();

  const topPaint = (list: Paint[]): Paint | undefined => [...list].reverse().find((p) => p.visible && p.opacity > 0);
  const fillOf = (n: Node): NativeFill | undefined => {
    const p = topPaint(n.fills);
    if (!p) return undefined;
    if (p.type === "solid") return { type: "color", color: colorOf(p.color, p.opacity, p.variable) };
    if (p.type === "image") return { type: "image", file: imageFile(p.imageHash), mode: p.scaleMode === "fit" ? "contain" : p.scaleMode === "fill" || p.scaleMode === "crop" ? "cover" : "stretch" };
    if (p.type === "pattern") { warnings.add("Musterfüllungen werden nicht übertragen (Ebene ohne Füllung)."); return undefined; }
    if (p.type === "linear-gradient") {
      // Gradientenraum (0,0.5)→(1,0.5) in den Knotenraum (0..1)
      const [a, b, c, d, e, f] = p.transform;
      const inv = (x: number, y: number) => { const det = a * d - b * c || 1; const px = x - e, py = y - f; return { x: r2((d * px - c * py) / det), y: r2((-b * px + a * py) / det) }; };
      return { type: "linear", stops: p.stops.map((s) => ({ at: r2(s.position), color: colorOf(s.color, p.opacity) })), from: inv(0, 0.5), to: inv(1, 0.5) };
    }
    warnings.add(`${p.type === "radial-gradient" ? "Radiale" : "Winkel-"}Verläufe werden als ihre erste Farbe ausgegeben.`);
    const s = (p as { stops: { color: Color }[] }).stops[0];
    return s ? { type: "color", color: colorOf(s.color, p.opacity) } : undefined;
  };

  const navOf = (n: Node): NativeNode["onPress"] => {
    const click = n.prototype?.interactions?.find((i) => i.trigger === "click" || i.trigger === "press");
    if (!click) return undefined;
    const flat: PrototypeAction[] = [];
    const walk = (l: PrototypeAction[]) => { for (const a of l) { flat.push(a); if (a.branches) for (const b of a.branches) walk(b.actions); } };
    walk(click.actions);
    for (const a of flat) {
      if ((a.type === "navigate" || a.type === "overlay" || a.type === "swap-overlay") && a.target) return { navigate: a.target };
      if (a.type === "back" || a.type === "close") return { back: true };
      if (a.type === "url" && a.url) return { url: a.url };
    }
    if (flat.some((a) => a.type !== "change-to")) warnings.add("Interaktionen außer Navigation, Zurück und Links (Variablen, Modes, Varianten) sind im nativen Export noch Platzhalter.");
    return undefined;
  };

  const sizeOf = (n: Node, axis: "x" | "y", parent: Node | undefined): Size => {
    const al = parent?.autoLayout, lc = n.layoutChild;
    const inStack = !!al && !lc?.absolute;
    if (inStack) {
      const primary = (al.direction === "horizontal") === (axis === "x");
      if (primary && (lc?.grow ?? 0) > 0) return "fill";
      if (!primary && lc?.alignSelf === "stretch") return "fill";
    }
    if (n.autoLayout) {
      const primary = (n.autoLayout.direction === "horizontal") === (axis === "x");
      if ((primary ? n.autoLayout.primarySizing : n.autoLayout.counterSizing) === "hug") return "hug";
    }
    if (n.text) {
      if (n.text.autoResize === "width-and-height") return "hug";
      if (n.text.autoResize === "height" && axis === "y") return "hug";
    }
    return r2(n.size[axis]);
  };

  const absOf = (n: Node, parent: Node): NativeNode["abs"] => {
    const x = r2(n.transform[4]), y = r2(n.transform[5]);
    const right = r2(parent.size.x - x - n.size.x), bottom = r2(parent.size.y - y - n.size.y);
    const h = n.constraints?.horizontal ?? "start", v = n.constraints?.vertical ?? "start";
    return {
      ...(h === "end" ? { right } : h === "stretch" ? { left: x, right } : { left: x }),
      ...(v === "end" ? { bottom } : v === "stretch" ? { top: y, bottom } : { top: y }),
    };
  };

  const convert = (r: ResolvedNode, parent: Node | undefined): NativeNode | undefined => {
    const n = r.node;
    // Slices sind nur Exportbereiche, kein Inhalt (Nachlese)
    if (!n.visible || n.type === "spec" || n.type === "slice") return undefined;
    if (Math.abs(n.transform[1]) > 1e-3 || Math.abs(n.transform[2]) > 1e-3) warnings.add("Gedrehte Ebenen werden ungedreht ausgegeben.");
    const base: NativeNode = {
      id: r.address, name: n.name, kind: "box", width: sizeOf(n, "x", parent), height: sizeOf(n, "y", parent), children: [],
      ...(n.opacity < 1 ? { opacity: r2(n.opacity) } : {}),
    };
    if (parent && (!parent.autoLayout || n.layoutChild?.absolute)) base.abs = absOf(n, parent);
    if (parent?.autoLayout && !n.layoutChild?.absolute && (n.layoutChild?.grow ?? 0) > 0) base.grow = n.layoutChild!.grow;
    const press = navOf(n);
    if (press) base.onPress = press;
    if (n.type === "instance" && n.component) {
      const c = doc.nodes[n.component.componentId];
      const set = c?.parentId ? doc.nodes[c.parentId] : undefined;
      if (c) base.component = set?.type === "component-set" ? `${set.name} (${c.name})` : c.name;
    }

    // Formen, die sich nicht als Rechteck ausdrücken lassen → Bild
    const circle = n.type === "ellipse" && Math.abs(n.size.x - n.size.y) < 0.5;
    const masked = r.children.some((c) => c.node.isMask);
    if (SHAPES.has(n.type) || (n.type === "ellipse" && !circle) || masked || (n.type === "group" && r.children.every((c) => SHAPES.has(c.node.type)))) {
      const { file, fresh } = rasterFile(r);
      if (fresh) rasters.push({ file, nodeId: r.address, width: r2(n.size.x), height: r2(n.size.y) });
      return { ...base, kind: "raster", raster: file, width: base.width === "hug" ? r2(n.size.x) : base.width, height: base.height === "hug" ? r2(n.size.y) : base.height, ...(n.name && !/^(vector|vektor|icon|union|group|gruppe)\s*\d*$/i.test(n.name) ? { label: n.name } : {}) };
    }

    const fill = n.text ? undefined : fillOf(n);
    if (fill) base.fill = fill;
    if (circle) base.radius = r2(n.size.x / 2);
    else if (n.cornerRadius !== undefined && n.cornerRadius !== 0) base.radius = Array.isArray(n.cornerRadius) ? n.cornerRadius.map(r2) as [number, number, number, number] : r2(n.cornerRadius);
    const sp = n.stroke && n.stroke.weight > 0 && !n.text ? topPaint(n.stroke.paints) : undefined;
    if (sp?.type === "solid") base.border = { color: colorOf(sp.color, sp.opacity, sp.variable), width: r2(n.stroke!.weight) };
    const sh = n.effects.find((e) => e.visible && e.type === "drop-shadow");
    if (sh && sh.type === "drop-shadow") base.shadow = { color: colorOf(sh.color), x: r2(sh.offset.x), y: r2(sh.offset.y), blur: r2(sh.radius), spread: r2(sh.spread) };
    if (n.effects.some((e) => e.visible && (e.type !== "drop-shadow"))) warnings.add("Unschärfe, Innenschatten, Rauschen und Glas fehlen im nativen Export.");
    if (n.clipsContent && r.children.length) base.clip = true;

    if (n.text) {
      const st = n.text.style;
      const p = topPaint(n.fills);
      const color = p?.type === "solid" ? colorOf(p.color, p.opacity, p.variable) : { r: 0, g: 0, b: 0, a: 1 };
      fonts.add(st.fontFamily);
      const lh = st.lineHeight.unit === "px" ? st.lineHeight.value : st.lineHeight.unit === "percent" ? st.fontSize * st.lineHeight.value / 100 : undefined;
      const ls = st.letterSpacing.unit === "px" ? st.letterSpacing.value : st.fontSize * st.letterSpacing.value / 100;
      const text: NativeText = {
        value: st.textCase === "lower" ? n.text.characters.toLowerCase() : n.text.characters,
        family: st.fontFamily, size: r2(st.fontSize), weight: fontWeightOf(st.fontStyle, st.fontWeight), italic: /italic|oblique/i.test(st.fontStyle),
        color, align: st.textAlign === "center" ? "center" : st.textAlign === "right" ? "right" : "left",
        ...(lh ? { lineHeight: r2(lh) } : {}), ...(Math.abs(ls) > 0.01 ? { letterSpacing: r2(ls) } : {}),
        ...(st.textCase === "upper" ? { upper: true } : {}), ...(st.textDecoration === "underline" ? { underline: true } : st.textDecoration === "strikethrough" ? { strike: true } : {}),
        ...(n.text.truncate ? { maxLines: n.text.maxLines ?? 1 } : {}),
      };
      if (n.text.runs?.length) warnings.add("Texte mit mehreren Formatierungen werden mit dem Grundstil ausgegeben.");
      return { ...base, kind: "text", text };
    }

    if (n.autoLayout) {
      const al = n.autoLayout;
      base.stack = {
        dir: al.direction === "horizontal" ? "row" : "column", gap: r2(al.spacing), wrap: al.wrap,
        justify: al.primaryAlign === "space-between" ? "between" : al.primaryAlign,
        align: al.counterAlign === "baseline" ? "start" : al.counterAlign,
      };
      const p = al.padding;
      if (p.top || p.right || p.bottom || p.left) base.pad = { top: r2(p.top), right: r2(p.right), bottom: r2(p.bottom), left: r2(p.left) };
    } else if (n.grid) warnings.add("Grid-Layouts werden als absolute Lage ausgegeben.");
    if (n.prototype?.scroll) base.scroll = n.prototype.scroll === "horizontal" ? "horizontal" : "vertical";
    const list = n.autoLayout?.reverseZIndex ? [...r.children].reverse() : r.children;
    for (const c of list) { const k = convert(c, n); if (k) base.children.push(k); }
    return base;
  };

  const used = new Set<string>();
  const screens: NativeScreen[] = [];
  for (const f of top) {
    const tree = resolveTree(doc, f.id, { children: index });
    const root = tree && convert(tree, undefined);
    if (!root) continue;
    // Bildschirm füllt das Gerät; höherer Inhalt scrollt
    root.width = "fill"; root.height = "fill";
    if (f.device?.profile && f.size.y > 1000 && !root.scroll) root.scroll = "vertical";
    let ident = pascalIdent(f.name, "Screen");
    if (!/Screen$/.test(ident)) ident += "Screen";
    const b = ident; for (let i = 2; used.has(ident); i++) ident = `${b}${i}`;
    used.add(ident);
    let route = slug(f.name);
    const rb = route; for (let i = 2; screens.some((s) => s.route === route); i++) route = `${rb}-${i}`;
    const bg = root.fill?.type === "color" ? root.fill.color : undefined;
    screens.push({ id: f.id, name: f.name, ident, route, width: r2(f.size.x), height: r2(f.size.y), root, ...(bg ? { background: bg } : {}), ...(f.device?.profile ? { device: f.device.profile } : {}) });
  }
  const startNode = opts.start && screens.some((s) => s.id === opts.start) ? opts.start : top.find((n) => n.prototype?.start)?.id ?? screens[0]!.id;
  // Navigation nur zu exportierten Bildschirmen; Ziele in Bildschirmen (Unterrahmen) auf ihren Bildschirm abbilden
  const screenOf = (id: string) => { let n: Node | undefined = doc.nodes[id]; while (n && n.parentId !== page.id) n = n.parentId ? doc.nodes[n.parentId] : undefined; return n?.id; };
  const fix = (x: NativeNode) => {
    if (x.onPress && "navigate" in x.onPress && x.onPress.navigate) {
      const s = screenOf(x.onPress.navigate);
      if (s && screens.some((sc) => sc.id === s)) x.onPress = { navigate: s }; else { delete x.onPress; warnings.add("Navigation zu Frames auf anderen Seiten fehlt im Export."); }
    }
    x.children.forEach(fix);
  };
  screens.forEach((s) => fix(s.root));
  const name = opts.name ?? page.name;
  return { name, ident: pascalIdent(name, "App"), screens, start: startNode, tokens: [...tokens.values()], images, rasters, fonts: [...fonts], warnings: [...warnings] };
}

/** Ergebnis eines nativen Generators: Textdateien, Bilder (Originaldatei), zu rendernde Ebenen in Maßstäben, App-Icon */
export interface NativeProject {
  /** Ordnername im ZIP */
  base: string;
  files: Record<string, string>;
  images: { hash: string; path: string }[];
  renders: { nodeId: string; width: number; height: number; outputs: { path: string; scale: number }[] }[];
  /** App-Icon (Rahmen „App-Icon“) als PNG in diesen Kantenlängen */
  icon: { path: string; size: number }[];
  screens: { id: string; name: string; route: string }[];
  warnings: string[];
}

/** Knoten (Adresse) im nativen Baum suchen */
export function findNative(app: NativeApp, address: string): NativeNode | undefined {
  const walk = (n: NativeNode): NativeNode | undefined => (n.id === address ? n : n.children.reduce<NativeNode | undefined>((f, c) => f ?? walk(c), undefined));
  for (const s of app.screens) { const f = walk(s.root); if (f) return f; }
  return undefined;
}

/** Seite des Knotens */
export function pageOf(doc: MoqliDocument, id: NodeId): NodeId | undefined {
  let n: Node | undefined = doc.nodes[id];
  while (n && n.type !== "page") n = n.parentId ? doc.nodes[n.parentId] : undefined;
  return n?.id;
}

/** Bildschirm per ID */
export const screenById = (app: NativeApp, id: NodeId) => app.screens.find((s) => s.id === id);
