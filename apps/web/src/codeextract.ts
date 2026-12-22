/**
 * „Designs extrahieren“ (Welle 10.4): aus dem gerenderten DOM einer laufenden Code-Ebene bearbeitbare Ebenen machen.
 *
 * Die Laufzeit im abgeschotteten iframe misst ihr DOM aus (`snapshotDom` in code-runtime/snapshot.ts) und schickt eine
 * reine Objektbeschreibung (`DomBox`) zurück – die Seite kommt nicht an das DOM heran (eigene, leere Herkunft).
 * Hier wird daraus eine Befehlsliste (`Op[]`), die der Editor wie jeden KI-Vorschlag in einem Rückgängig-Schritt
 * einplant (Textsatz, Auto Layout) und schreibt.
 *
 * Abbildung: Elemente mit Kindern → Frames (Flexbox → Auto Layout), Blätter mit Hintergrund oder Rand → Rechtecke,
 * Texte → Textebenen. Farben, Ränder (gleichmäßig), Eckenradien, Deckkraft, Schatten und Schrift werden übernommen.
 */
import type { Op, OpProps } from "@moqli/model";

/** Gemessene, berechnete Stile eines Elements (CSS-Werte wie getComputedStyle sie liefert) */
export interface DomStyle {
  background?: string;
  color?: string;
  /** Rand je Seite: oben, rechts, unten, links */
  borderWidth?: [number, number, number, number];
  borderColor?: string;
  /** Eckenradien: oben links, oben rechts, unten rechts, unten links */
  radius?: [number, number, number, number];
  opacity?: number;
  boxShadow?: string;
  display?: string;
  position?: string;
  flexDirection?: string;
  flexWrap?: string;
  flexGrow?: number;
  alignSelf?: string;
  justifyContent?: string;
  alignItems?: string;
  rowGap?: number;
  columnGap?: number;
  padding?: [number, number, number, number];
  overflowHidden?: boolean;
  fontFamily?: string;
  fontSize?: number;
  fontWeight?: number;
  fontStyle?: string;
  /** Zeilenhöhe in px; fehlt bei „normal“ */
  lineHeight?: number;
  letterSpacing?: number;
  textAlign?: string;
}

/** Ein gemessenes Element (Lage relativ zur Wurzel der Code-Ebene, in CSS-Pixeln) */
export interface DomBox {
  tag: string;
  x: number; y: number; w: number; h: number;
  style: DomStyle;
  /** Reiner Textinhalt (Element enthält nur Text bzw. Inline-Text ohne eigenes Aussehen) mit dessen Lage */
  text?: { value: string; x: number; y: number; w: number; h: number };
  children: DomBox[];
  /** Beschriftung für den Ebenennamen (aria-label, id, Klasse) */
  label?: string;
}

/** Höchstzahl erzeugter Ebenen (Schutz vor riesigen Listen) */
export const MAX_EXTRACT = 400;

const r1 = (n: number) => Math.round(n * 10) / 10;
const hex2 = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");

/** CSS-Farbe (rgb/rgba in beiden Schreibweisen, #rgb, #rrggbb, #rrggbbaa, transparent) → "#rrggbb[aa]"; unsichtbar → undefined */
export function cssColor(css: string | undefined): string | undefined {
  if (!css) return undefined;
  const s = css.trim().toLowerCase();
  if (!s || s === "transparent" || s === "none") return undefined;
  let r: number, g: number, b: number, a = 1;
  const m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(s);
  if (m) {
    r = Number(m[1]); g = Number(m[2]); b = Number(m[3]);
    if (m[4]) a = m[4].endsWith("%") ? Number(m[4].slice(0, -1)) / 100 : Number(m[4]);
  } else if (/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/.test(s)) {
    const h = s.length === 4 ? [...s.slice(1)].map((c) => c + c).join("") : s.slice(1);
    r = parseInt(h.slice(0, 2), 16); g = parseInt(h.slice(2, 4), 16); b = parseInt(h.slice(4, 6), 16);
    if (h.length === 8) a = parseInt(h.slice(6, 8), 16) / 255;
  } else return undefined;
  if (!(a > 0.004)) return undefined;
  return `#${hex2(r)}${hex2(g)}${hex2(b)}${a < 0.996 ? hex2(a * 255) : ""}`;
}

/** Erster Schatten aus box-shadow („rgba(…) 0px 2px 4px 0px“ bzw. „0 2px 4px #000“); inset und none → undefined */
export function cssShadow(css: string | undefined): OpProps["shadow"] {
  if (!css || css === "none") return undefined;
  // nur den ersten Schatten (Kommas in Farbfunktionen überspringen)
  let depth = 0, end = css.length;
  for (let i = 0; i < css.length; i++) { const c = css[i]; if (c === "(") depth++; else if (c === ")") depth--; else if (c === "," && depth === 0) { end = i; break; } }
  const first = css.slice(0, end).trim();
  if (/\binset\b/.test(first)) return undefined;
  const colorMatch = /(rgba?\([^)]*\)|#[0-9a-f]{3,8}\b)/i.exec(first);
  const color = cssColor(colorMatch?.[1] ?? "rgba(0,0,0,0.25)");
  const nums = first.replace(colorMatch?.[1] ?? "", "").trim().split(/\s+/).map((v) => parseFloat(v)).filter((v) => Number.isFinite(v));
  if (nums.length < 2 || !color) return undefined;
  return { x: nums[0]!, y: nums[1]!, blur: nums[2] ?? 0, spread: nums[3] ?? 0, color };
}

/** Erste Schriftfamilie aus font-family; generische Familien → Inter (Moqli-Standard) */
export function cssFontFamily(css: string | undefined): string | undefined {
  if (!css) return undefined;
  const first = css.split(",")[0]!.trim().replace(/^["']|["']$/g, "");
  if (!first || /^(system-ui|-apple-system|blinkmacsystemfont|sans-serif|serif|monospace|ui-sans-serif|ui-serif|ui-monospace|cursive|fantasy)$/i.test(first)) return "Inter";
  return first;
}

/** Schriftschnitt aus Gewicht und Stil (wie in Figma benannt) */
export function fontStyleName(weight = 400, italic = false): string {
  const names: [number, string][] = [[100, "Thin"], [200, "Extra Light"], [300, "Light"], [400, "Regular"], [500, "Medium"], [600, "Semi Bold"], [700, "Bold"], [800, "Extra Bold"], [900, "Black"]];
  const name = names.reduce((best, n) => (Math.abs(n[0] - weight) < Math.abs(best[0] - weight) ? n : best))[1];
  return italic ? (name === "Regular" ? "Italic" : `${name} Italic`) : name;
}

const visibleBorder = (s: DomStyle) => !!s.borderWidth?.some((w) => w > 0) && !!cssColor(s.borderColor);
/** Hat das Element ein eigenes Aussehen (Hintergrund, Rand, Schatten)? */
export const hasVisual = (s: DomStyle) => !!cssColor(s.background) || visibleBorder(s) || !!cssShadow(s.boxShadow);

const justify = (v: string | undefined): NonNullable<OpProps["autoLayout"]>["primaryAlign"] =>
  v === "center" ? "center" : v === "flex-end" || v === "end" || v === "right" ? "end" : v === "space-between" ? "space-between" : "start";
const align = (v: string | undefined): NonNullable<OpProps["autoLayout"]>["counterAlign"] =>
  v === "center" ? "center" : v === "flex-end" || v === "end" ? "end" : v === "baseline" ? "baseline" : "start";

/** Auto Layout für ein Flex-Element (ohne Umkehrung) */
export function flexLayout(s: DomStyle): OpProps["autoLayout"] | undefined {
  if (s.display !== "flex" && s.display !== "inline-flex") return undefined;
  const dir = s.flexDirection ?? "row";
  if (dir.endsWith("-reverse")) return undefined;
  const horizontal = dir === "row";
  const [top, right, bottom, left] = s.padding ?? [0, 0, 0, 0];
  const wrap = s.flexWrap === "wrap";
  return {
    direction: horizontal ? "horizontal" : "vertical",
    spacing: r1((horizontal ? s.columnGap : s.rowGap) ?? 0),
    padding: { top: r1(top), right: r1(right), bottom: r1(bottom), left: r1(left) },
    primaryAlign: justify(s.justifyContent),
    counterAlign: align(s.alignItems),
    primarySizing: "fixed", counterSizing: "fixed",
    ...(wrap && horizontal ? { wrap: true, counterSpacing: r1(s.rowGap ?? 0) } : {}),
  };
}

const shorten = (t: string, n = 40) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);
const collapse = (t: string) => t.replace(/\s+/g, " ").trim();

/** Aussehen eines Rahmens bzw. Rechtecks */
function boxProps(s: DomStyle): OpProps {
  const p: OpProps = {};
  const fill = cssColor(s.background);
  p.fill = fill ?? null;
  if (visibleBorder(s)) {
    const w = s.borderWidth!;
    // ungleiche Ränder: stärkste Seite (Moqli-Konturen gelten für alle Seiten)
    p.stroke = { color: cssColor(s.borderColor)!, weight: r1(Math.max(...w)), align: "inside" };
  }
  if (s.radius?.some((v) => v > 0)) {
    const rr = s.radius.map(r1) as [number, number, number, number];
    p.cornerRadius = rr.every((v) => v === rr[0]) ? rr[0] : rr;
  }
  if (s.opacity !== undefined && s.opacity < 1) p.opacity = r1(s.opacity * 100) / 100;
  const shadow = cssShadow(s.boxShadow);
  if (shadow) p.shadow = shadow;
  return p;
}

/** Textebene aus gemessenem Text und den Schriftwerten des Elements */
function textProps(t: NonNullable<DomBox["text"]>, s: DomStyle): OpProps {
  const size = s.fontSize ?? 16;
  const lh = s.lineHeight;
  const oneLine = t.h < (lh ?? size * 1.2) * 1.5;
  const color = cssColor(s.color);
  const italic = s.fontStyle === "italic" || s.fontStyle === "oblique";
  const ta = s.textAlign === "center" ? "center" : s.textAlign === "right" || s.textAlign === "end" ? "right" : s.textAlign === "justify" ? "justify" : undefined;
  return {
    text: t.value,
    fontFamily: cssFontFamily(s.fontFamily) ?? "Inter",
    fontStyle: fontStyleName(s.fontWeight, italic),
    ...(s.fontWeight ? { fontWeight: s.fontWeight } : {}),
    fontSize: r1(size),
    ...(lh ? { lineHeight: r1(lh) } : {}),
    ...(s.letterSpacing ? { letterSpacing: r1(s.letterSpacing) } : {}),
    ...(ta ? { textAlign: ta } : {}),
    fill: color ?? "#000000",
    // einzeilig: Breite folgt dem Text (keine Umbrüche durch andere Schriftmetrik); mehrzeilig: gemessene Breite
    ...(oneLine ? { autoResize: "width-and-height" as const } : { autoResize: "height" as const, width: Math.ceil(t.w) + 1 }),
  };
}

export interface ExtractOptions {
  /** Elternknoten der neuen Wurzel (meist die Seite) */
  parent: string;
  /** Lage der Wurzel im Elternknoten */
  x: number; y: number;
  /** Name der Wurzel */
  name: string;
}

/** Befehle für die gemessene Code-Ebene; die Wurzel bekommt den Ref „extract“ */
export function domToOps(root: DomBox, opts: ExtractOptions): { ops: Op[]; count: number; truncated: boolean } {
  const ops: Op[] = [];
  let seq = 0, truncated = false;
  const full = () => { if (ops.length >= MAX_EXTRACT) { truncated = true; return true; } return false; };

  const rootRef = "extract";
  ops.push({ op: "create", ref: rootRef, type: "frame", parent: opts.parent, props: {
    name: opts.name, x: r1(opts.x), y: r1(opts.y), width: r1(Math.max(1, root.w)), height: r1(Math.max(1, root.h)),
    ...boxProps(root.style), clipsContent: true, ...(flexLayout(root.style) ? { autoLayout: flexLayout(root.style)! } : {}),
  } } as Op);
  addContent(root, rootRef, !!flexLayout(root.style));

  /** Kinder und Text eines Elements unter `ref` anlegen (Koordinaten relativ zum Element) */
  function addContent(box: DomBox, ref: string, auto: boolean) {
    if (box.text) addText(box.text, box.style, box, `$${ref}`);
    for (const c of box.children) { if (full()) return; addBox(c, box, `$${ref}`, auto); }
  }

  function childLayout(c: DomBox, auto: boolean): OpProps {
    if (!auto) return {};
    if (c.style.position === "absolute" || c.style.position === "fixed") return { layoutChild: { absolute: true } };
    const lc: NonNullable<OpProps["layoutChild"]> = {};
    if (c.style.flexGrow && c.style.flexGrow > 0) lc.grow = 1;
    if (c.style.alignSelf === "stretch") lc.alignSelf = "stretch";
    return Object.keys(lc).length ? { layoutChild: lc } : {};
  }

  function addText(t: NonNullable<DomBox["text"]>, s: DomStyle, owner: DomBox, parent: string) {
    if (full()) return;
    const value = collapse(t.value);
    if (!value) return;
    ops.push({ op: "create", type: "text", parent, props: {
      name: shorten(value), x: r1(t.x - owner.x), y: r1(t.y - owner.y), ...textProps({ ...t, value }, s),
    } } as Op);
  }

  function addBox(c: DomBox, parentBox: DomBox, parent: string, auto: boolean) {
    if (c.w <= 0 && c.h <= 0) return;
    const x = r1(c.x - parentBox.x), y = r1(c.y - parentBox.y);
    const visual = hasVisual(c.style);
    const layout = flexLayout(c.style);
    const kids = c.children.length;
    // reiner Text ohne eigenes Aussehen: direkt als Textebene (Lage des Texts)
    if (!kids && c.text && !visual && !layout) {
      if (full()) return;
      const value = collapse(c.text.value);
      if (!value) return;
      ops.push({ op: "create", type: "text", parent, props: {
        name: shorten(value), x: r1(c.text.x - parentBox.x), y: r1(c.text.y - parentBox.y), ...textProps({ ...c.text, value }, c.style), ...childLayout(c, auto),
      } } as Op);
      return;
    }
    // Blatt mit Aussehen: Rechteck
    if (!kids && !c.text) {
      if (!visual) return;
      ops.push({ op: "create", type: "rectangle", parent, props: {
        name: c.label ?? c.tag, x, y, width: r1(Math.max(1, c.w)), height: r1(Math.max(1, c.h)), ...boxProps(c.style), ...childLayout(c, auto),
      } } as Op);
      return;
    }
    // Container ohne Aussehen und ohne Layout mit genau einem Kind: Ebene überspringen (flacherer Baum)
    if (!visual && !layout && !c.text && kids === 1 && !auto) {
      const only = c.children[0]!;
      addBox(only, parentBox, parent, auto);
      return;
    }
    const ref = `b${++seq}`;
    ops.push({ op: "create", ref, type: "frame", parent, props: {
      name: c.label ?? c.tag, x, y, width: r1(Math.max(1, c.w)), height: r1(Math.max(1, c.h)),
      ...boxProps(c.style), ...(c.style.overflowHidden ? { clipsContent: true } : { clipsContent: false }),
      ...(layout ? { autoLayout: layout } : {}), ...childLayout(c, auto),
    } } as Op);
    addContent(c, ref, !!layout);
  }

  return { ops, count: ops.length, truncated };
}
