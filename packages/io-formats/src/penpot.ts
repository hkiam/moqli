/**
 * Import von Penpot-Dateien (.penpot, Exportformat „binfile v3“ ab Penpot 2.x): ZIP mit
 *   manifest.json                                   Kennung, Dateien
 *   files/<file>.json                               Dateiangaben
 *   files/<file>/pages/<page>.json                  Seite (Name, Reihenfolge, Optionen)
 *   files/<file>/pages/<page>/<shape>.json          je eine Form (absolute Koordinaten)
 *   files/<file>/media/<id>.json                    Bild-Metadaten (mediaId → Speicherobjekt)
 *   files/<file>/colors|typographies/<id>.json      Farb- und Typografie-Bibliothek
 *   objects/<id>.<ext>                              Bilddaten
 * Schlüssel sind camelCase (beim Lesen auch kebab-case erlaubt).
 *
 * Abgebildet werden Rahmen (Beschnitt, Flex-Layout als Auto Layout), Gruppen, Rechtecke mit Radien, Kreise,
 * Pfade, boolesche Formen, Texte mit Abschnitten, Bilder, Hauptkomponenten, Füllungen, Verläufe, Konturen,
 * Schatten, Unschärfe, Masken, Constraints, Farben als Variablen, Typografien als Textstile und Interaktionen.
 */
import { strFromU8, unzipSync } from "fflate";
import {
  multiply, type Constraint, type Effect, type Matrix, type Node, type NodeId, type Paint, type PrototypeAction,
  type PrototypeInteraction, type PrototypeTransition, type Stroke, type TextRun, type TextStyle,
} from "@moqli/model";
import { blendByName, clamp01, DocBuilder, gradientMatrix, hexColor, styleName, type FormatImportResult } from "./common.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type J = Record<string, any>;

const ROOT = "00000000-0000-0000-0000-000000000000";

/** kebab-case → camelCase (rekursiv), damit beide Schreibweisen gelesen werden */
function camel(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(camel);
  if (v && typeof v === "object") {
    const out: J = {};
    for (const [k, x] of Object.entries(v)) out[k.replace(/-([a-z0-9])/g, (_, c: string) => c.toUpperCase())] = camel(x);
    return out;
  }
  return v;
}

/** Erkennt eine Penpot-Datei (ZIP mit manifest.json vom Typ penpot/export-files) */
export function isPenpotFile(bytes: Uint8Array): boolean {
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) return false;
  try {
    const e = unzipSync(bytes, { filter: (f) => f.name === "manifest.json" });
    const m = e["manifest.json"];
    return !!m && /penpot/i.test(String((JSON.parse(strFromU8(m)) as J)["type"] ?? ""));
  } catch { return false; }
}

const invert = (m: Matrix): Matrix => {
  const [a, b, c, d, e, f] = m;
  const det = a * d - b * c || 1;
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
};
const apply = (m: Matrix, x: number, y: number) => ({ x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] });
const r4 = (v: number) => Math.round(v * 1e4) / 1e4 + 0;

export interface PenpotImportOptions { fileName?: string }

export function importPenpot(bytes: Uint8Array, opts: PenpotImportOptions = {}): FormatImportResult {
  const started = performance.now();
  let entries: Record<string, Uint8Array>;
  try { entries = unzipSync(bytes); } catch { throw new Error("Keine gültige Penpot-Datei (kein ZIP-Archiv)"); }
  const json = (name: string): J | undefined => {
    const e = entries[name];
    if (!e) return undefined;
    try { return camel(JSON.parse(strFromU8(e))) as J; } catch { throw new Error(`${name}: kein gültiges JSON`); }
  };
  const manifest = json("manifest.json");
  if (!manifest || !/penpot/i.test(String(manifest["type"] ?? ""))) throw new Error("Keine Penpot-Datei (manifest.json fehlt) – bitte in Penpot als .penpot exportieren");
  const files: J[] = manifest["files"] ?? [];
  const main = files[0];
  if (!main) throw new Error("Penpot-Datei enthält keine Datei");
  const fid = String(main["id"]);
  const version = Number(manifest["version"] ?? 1);
  const b = new DocBuilder(String(main["name"] ?? opts.fileName ?? "Penpot-Datei"), "penpot", version);
  const doc = b.doc;
  if (files.length > 1) b.warn(`Der Export enthält ${files.length} Dateien – übernommen wird „${main["name"]}“; Komponenten aus den anderen erscheinen als Kopien`);

  // Einträge der Datei gruppieren
  const prefix = `files/${fid}/`;
  const pages: J[] = [];
  const shapesByPage = new Map<string, Map<string, J>>();
  const media = new Map<string, J>();
  const colors: J[] = [], typos: J[] = [];
  for (const name of Object.keys(entries)) {
    if (!name.startsWith(prefix) || !name.endsWith(".json")) continue;
    const rest = name.slice(prefix.length, -5).split("/");
    if (rest[0] === "pages" && rest.length === 2) pages.push(json(name)!);
    else if (rest[0] === "pages" && rest.length === 3) {
      const s = json(name)!;
      let m = shapesByPage.get(rest[1]!);
      if (!m) shapesByPage.set(rest[1]!, (m = new Map()));
      m.set(String(s["id"] ?? rest[2]), s);
    } else if (rest[0] === "media") { const m = json(name)!; media.set(String(m["id"] ?? rest[1]), m); }
    else if (rest[0] === "colors") colors.push(json(name)!);
    else if (rest[0] === "typographies") typos.push(json(name)!);
  }
  if (!pages.length) throw new Error("Penpot-Datei ohne Seiten");
  pages.sort((x, y) => Number(x["index"] ?? 0) - Number(y["index"] ?? 0));

  // ---------------- Bilder ----------------
  const blob = (storageId: string): Uint8Array | undefined => {
    const key = Object.keys(entries).find((k) => k.startsWith(`objects/${storageId}`) && !k.endsWith(".json"));
    return key ? entries[key] : undefined;
  };
  const imageHash = (img: J | undefined): string | undefined => {
    if (!img) return undefined;
    const id = String(img["id"] ?? "");
    const m = media.get(id);
    const bytes = blob(String(m?.["mediaId"] ?? id)) ?? blob(id);
    if (!bytes) { b.missingImages.add(id); return undefined; }
    return b.image(bytes);
  };

  // ---------------- Farben, Typografien ----------------
  const colorVar = new Map<string, string>();
  if (colors.length) {
    const cid = "penpot-colors", mid = "penpot-colors:default";
    doc.variableCollections[cid] = { id: cid, name: "Farben", modes: [{ id: mid, name: "Standard" }], defaultModeId: mid };
    for (const c of colors) {
      if (!c["color"]) { b.skip("Farbverlauf in der Bibliothek"); continue; }
      const id = `color:${c["id"]}`;
      const nm = [c["path"], c["name"]].filter(Boolean).join("/");
      doc.variables[id] = { id, name: nm || "Farbe", collectionId: cid, type: "color", valuesByMode: { [mid]: hexColor(c["color"], c["opacity"] ?? 1) } };
      colorVar.set(String(c["id"]), id);
    }
  }
  const family = (f: unknown) => {
    const s = String(f ?? "sourcesanspro");
    return s === "sourcesanspro" ? "Source Sans Pro" : s;
  };
  const textStyle = (t: J, base?: TextStyle): TextStyle => {
    const weight = Number(t["fontWeight"] ?? base?.fontWeight ?? 400);
    const italic = t["fontStyle"] !== undefined ? t["fontStyle"] === "italic" : /italic/i.test(base?.fontStyle ?? "");
    const lh = Number(t["lineHeight"] ?? NaN);
    const ls = Number(t["letterSpacing"] ?? NaN);
    const s: TextStyle = {
      ...(base ?? { fontFamily: "Source Sans Pro", fontStyle: "Regular", fontSize: 14, lineHeight: { value: 120, unit: "percent" }, letterSpacing: { value: 0, unit: "px" } }),
      ...(t["fontFamily"] ? { fontFamily: family(t["fontFamily"]) } : {}),
      fontWeight: weight, fontStyle: styleName(weight, italic),
      ...(t["fontSize"] !== undefined ? { fontSize: Number(t["fontSize"]) } : {}),
      ...(Number.isFinite(lh) ? { lineHeight: { value: r4(lh * 100), unit: "percent" as const } } : {}),
      ...(Number.isFinite(ls) ? { letterSpacing: { value: ls, unit: "px" as const } } : {}),
    };
    const tt = t["textTransform"];
    if (tt === "uppercase") s.textCase = "upper"; else if (tt === "lowercase") s.textCase = "lower"; else if (tt === "capitalize") s.textCase = "title"; else if (tt === "none") delete s.textCase;
    const td = t["textDecoration"];
    if (td === "underline") s.textDecoration = "underline"; else if (td === "line-through") s.textDecoration = "strikethrough"; else if (td === "none") delete s.textDecoration;
    const ta = t["textAlign"];
    if (ta === "center" || ta === "right" || ta === "justify" || ta === "left") s.textAlign = ta;
    return s;
  };
  for (const t of typos) {
    doc.styles ??= {};
    const id = `typo:${t["id"]}`;
    doc.styles[id] = { id, name: [t["path"], t["name"]].filter(Boolean).join("/") || "Typografie", type: "text", text: textStyle(t) };
  }

  // ---------------- Stile ----------------
  const paint = (f: J, size: { x: number; y: number }, prefix: "fill" | "stroke"): Paint | undefined => {
    const opacity = clamp01(Number(f[`${prefix}Opacity`] ?? 1));
    const g = f[`${prefix}ColorGradient`];
    if (g) {
      const stops = (g["stops"] ?? []).map((s: J) => ({ position: clamp01(Number(s["offset"] ?? 0)), color: hexColor(s["color"], s["opacity"] ?? 1) }));
      const from = { x: Number(g["startX"] ?? 0.5), y: Number(g["startY"] ?? 0) }, to = { x: Number(g["endX"] ?? 0.5), y: Number(g["endY"] ?? 1) };
      if (g["type"] === "radial") return { type: "radial-gradient", stops, transform: gradientMatrix("radial", from, to, size, Number(g["width"] ?? 1) || 1), opacity, visible: true, blendMode: "normal" };
      return { type: "linear-gradient", stops, transform: gradientMatrix("linear", from, to, size), opacity, visible: true, blendMode: "normal" };
    }
    const img = f[`${prefix}Image`];
    if (img) {
      const hash = imageHash(img);
      return hash ? { type: "image", imageHash: hash, scaleMode: img["keepAspectRatio"] === false ? "fill" : "fill", opacity, visible: true, blendMode: "normal" } : undefined;
    }
    if (f[`${prefix}Color`] === undefined) return undefined;
    const ref = f[`${prefix}ColorRefId`];
    const v = ref ? colorVar.get(String(ref)) : undefined;
    return { type: "solid", color: hexColor(f[`${prefix}Color`]), opacity, visible: true, blendMode: "normal", ...(v ? { variable: { variableId: v } } : {}) };
  };
  const fillsOf = (s: J, size: { x: number; y: number }): Paint[] =>
    // Penpot: erste Füllung liegt oben (Figma/Moqli: letzte oben)
    [...(s["fills"] ?? [])].reverse().map((f: J) => paint(f, size, "fill")).filter((p): p is Paint => !!p);
  const strokeOf = (s: J, size: { x: number; y: number }): Stroke | undefined => {
    const list: J[] = (s["strokes"] ?? []).filter((x: J) => Number(x["strokeWidth"] ?? 1) > 0 && x["strokeStyle"] !== "none");
    if (!list.length) return undefined;
    const paints = [...list].reverse().map((x) => paint(x, size, "stroke")).filter((p): p is Paint => !!p);
    if (!paints.length) return undefined;
    const first = list[0]!;
    const w = Number(first["strokeWidth"] ?? 1);
    const style = first["strokeStyle"];
    const capName = first["strokeCapStart"] ?? first["strokeCapEnd"];
    return {
      paints, weight: w,
      align: first["strokeAlignment"] === "inner" ? "inside" : first["strokeAlignment"] === "outer" ? "outside" : "center",
      join: "miter", cap: capName === "round" ? "round" : capName === "square" ? "square" : capName === "line-arrow" ? "arrow-lines" : capName === "triangle-arrow" ? "arrow-equilateral" : "none",
      ...(style === "dashed" ? { dashes: [w * 4, w * 4] } : style === "dotted" ? { dashes: [w, w * 2] } : {}),
    };
  };
  const effectsOf = (s: J): Effect[] => {
    const out: Effect[] = [];
    for (const sh of s["shadow"] ?? []) out.push({
      type: sh["style"] === "inner-shadow" ? "inner-shadow" : "drop-shadow",
      color: hexColor(sh["color"]?.["color"], sh["color"]?.["opacity"] ?? 1), offset: { x: Number(sh["offsetX"] ?? 0), y: Number(sh["offsetY"] ?? 0) },
      radius: Number(sh["blur"] ?? 0), spread: Number(sh["spread"] ?? 0), visible: !sh["hidden"], blendMode: "normal",
    });
    const bl = s["blur"];
    if (bl && !bl["hidden"] && Number(bl["value"] ?? 0) > 0) out.push({ type: "layer-blur", radius: Number(bl["value"]), visible: true });
    return out;
  };

  // ---------------- Lage ----------------
  /** Lage der Form auf der Seite: Rahmen (x, y, Breite, Höhe) mit der Matrix um die Mitte */
  const absMatrix = (s: J): Matrix => {
    const x = Number(s["x"] ?? s["selrect"]?.["x"] ?? 0), y = Number(s["y"] ?? s["selrect"]?.["y"] ?? 0);
    const w = Number(s["width"] ?? s["selrect"]?.["width"] ?? 0), h = Number(s["height"] ?? s["selrect"]?.["height"] ?? 0);
    const t = s["transform"] ?? {};
    const m: Matrix = [Number(t["a"] ?? 1), Number(t["b"] ?? 0), Number(t["c"] ?? 0), Number(t["d"] ?? 1), 0, 0];
    const cx = x + w / 2, cy = y + h / 2;
    // T(c) · M · T(-c) · T(x, y)
    return multiply(multiply([1, 0, 0, 1, cx, cy], m), [1, 0, 0, 1, x - cx, y - cy]);
  };

  const constraintOf = (v: unknown, kind: "h" | "v"): Constraint => {
    const s = String(v ?? (kind === "h" ? "left" : "top"));
    if (s === "leftright" || s === "topbottom") return "stretch";
    if (s === "right" || s === "bottom") return "end";
    if (s === "center") return "center";
    if (s === "scale") return "scale";
    return "start";
  };

  /** Pfadinhalt (absolute Seitenkoordinaten) → SVG-Pfad in Knotenkoordinaten */
  const pathData = (content: unknown, inv: Matrix): string => {
    if (typeof content === "string") {
      if (!/^\s*[Mm]/.test(content)) return "";
      // bereits SVG: Zahlenpaare abbilden (nur absolute Befehle)
      return content.replace(/(-?\d*\.?\d+(?:e[-+]?\d+)?)[\s,]+(-?\d*\.?\d+(?:e[-+]?\d+)?)/gi, (_, a: string, c: string) => { const p = apply(inv, Number(a), Number(c)); return `${r4(p.x)} ${r4(p.y)}`; });
    }
    let d = "";
    for (const seg of (content as J[] | undefined) ?? []) {
      const p = seg["params"] ?? {};
      const pt = (k: string) => { const q = apply(inv, Number(p[`${k}x`] ?? 0), Number(p[`${k}y`] ?? 0)); return `${r4(q.x)} ${r4(q.y)}`; };
      const end = () => { const q = apply(inv, Number(p["x"] ?? 0), Number(p["y"] ?? 0)); return `${r4(q.x)} ${r4(q.y)}`; };
      switch (seg["command"]) {
        case "move-to": d += `M${end()}`; break;
        case "line-to": d += `L${end()}`; break;
        case "curve-to": d += `C${pt("c1")} ${pt("c2")} ${end()}`; break;
        case "close-path": d += "Z"; break;
      }
    }
    return d;
  };

  // ---------------- Formen ----------------
  const flows: { node: Node; list: J[] }[] = [];
  const TYPES: Record<string, Node["type"]> = { frame: "frame", group: "group", rect: "rectangle", circle: "ellipse", path: "vector", bool: "boolean", text: "text", image: "rectangle", "svg-raw": "vector" };

  const convert = (s: J, parentId: NodeId, parentAbs: Matrix, shapes: Map<string, J>, depth: number): void => {
    if (depth > 200) return;
    const kind = String(s["type"] ?? "");
    let type = TYPES[kind];
    if (!type) { b.skip(kind || "unbekannt"); b.warn(`Form „${s["name"] ?? ""}“ (${kind}) wird nicht unterstützt`); return; }
    if (kind === "frame" && s["mainInstance"] && s["componentId"]) type = "component";
    const abs = absMatrix(s);
    const n = b.base(String(s["id"]), type, String(s["name"] ?? ""), parentId);
    n.size = { x: Math.max(0, Number(s["width"] ?? 0)), y: Math.max(0, Number(s["height"] ?? 0)) };
    n.transform = multiply(invert(parentAbs), abs).map(r4) as Matrix;
    n.visible = !s["hidden"];
    n.locked = !!s["blocked"];
    n.opacity = clamp01(Number(s["opacity"] ?? 1));
    n.blendMode = type === "group" ? "pass-through" : blendByName(s["blendMode"]);
    if (type !== "group") {
      n.fills = fillsOf(s, n.size);
      const st = strokeOf(s, n.size);
      if (st) n.stroke = st;
    }
    n.effects = effectsOf(s);
    if (s["maskedGroup"]) n.type = "group";
    if (s["constraintsH"] || s["constraintsV"]) n.constraints = { horizontal: constraintOf(s["constraintsH"], "h"), vertical: constraintOf(s["constraintsV"], "v") };
    if (s["layoutItemAbsolute"]) n.layoutChild = { grow: 0, alignSelf: "auto", absolute: true };
    else if (s["layoutItemHSizing"] === "fill" || s["layoutItemVSizing"] === "fill") n.layoutChild = { grow: 1, alignSelf: "auto", absolute: false };

    if (kind === "rect" || kind === "frame") {
      const r = [s["r1"], s["r2"], s["r3"], s["r4"]].map((v) => Number(v ?? s["rx"] ?? 0));
      if (r.some((v) => v > 0)) n.cornerRadius = r.every((v) => v === r[0]) ? r[0]! : (r as [number, number, number, number]);
    }
    if (kind === "frame") {
      n.clipsContent = !s["showContent"];
      if (s["layout"] === "flex") {
        const dir = String(s["layoutFlexDir"] ?? "row");
        const gap = s["layoutGap"] ?? {};
        const pad = s["layoutPadding"] ?? {};
        const just = String(s["layoutJustifyContent"] ?? "start");
        const align = String(s["layoutAlignItems"] ?? "start");
        const horizontal = dir.startsWith("row");
        n.autoLayout = {
          direction: horizontal ? "horizontal" : "vertical",
          spacing: Number((horizontal ? gap["columnGap"] : gap["rowGap"]) ?? 0),
          padding: { top: Number(pad["p1"] ?? 0), right: Number(pad["p2"] ?? 0), bottom: Number(pad["p3"] ?? 0), left: Number(pad["p4"] ?? 0) },
          primaryAlign: just === "center" ? "center" : just === "end" ? "end" : /space/.test(just) ? "space-between" : "start",
          counterAlign: align === "center" ? "center" : align === "end" ? "end" : "start",
          primarySizing: (horizontal ? s["layoutItemHSizing"] : s["layoutItemVSizing"]) === "auto" ? "hug" : "fixed",
          counterSizing: (horizontal ? s["layoutItemVSizing"] : s["layoutItemHSizing"]) === "auto" ? "hug" : "fixed",
          wrap: s["layoutWrapType"] === "wrap",
          ...(!horizontal || !gap["rowGap"] ? {} : { counterSpacing: Number(gap["rowGap"]) }),
          ...(dir.endsWith("reverse") ? { reverseZIndex: true } : {}),
        };
      } else if (s["layout"] === "grid") b.skip("Grid-Layout");
    }
    if (kind === "path" || kind === "bool" || kind === "svg-raw") {
      const d = pathData(s["content"], invert(abs));
      if (d) n.derived = { fillGeometry: [{ pathId: b.path(d), windingRule: "nonzero" }] };
      else if (kind === "svg-raw") { b.skip("SVG"); b.warn(`„${n.name}“: eingebettetes SVG nicht übernommen`); }
      if (kind === "bool") n.booleanOp = ({ union: "union", difference: "subtract", intersection: "intersect", exclude: "exclude" } as const)[String(s["boolType"]) as "union"] ?? "union";
    }
    if (kind === "image") {
      const hash = imageHash(s["metadata"]);
      if (hash) n.fills = [{ type: "image", imageHash: hash, scaleMode: "fill", opacity: 1, visible: true, blendMode: "normal" }, ...n.fills];
    }
    if (kind === "text") text(s, n);
    if (s["interactions"]?.length) flows.push({ node: n, list: s["interactions"] });
    b.add(n);
    // Maskengruppe: erstes Kind ist die Maske
    const kids: string[] = (s["shapes"] ?? []).map(String);
    kids.forEach((id, i) => {
      const k = shapes.get(id);
      if (!k) return;
      convert(k, n.id, abs, shapes, depth + 1);
      if (i === 0 && s["maskedGroup"] && doc.nodes[id]) doc.nodes[id]!.isMask = true;
    });
  };

  const text = (s: J, n: Node) => {
    const root = s["content"] ?? {};
    const paragraphs: J[] = [];
    const walk = (x: J) => { if (x["type"] === "paragraph") paragraphs.push(x); else for (const c of x["children"] ?? []) walk(c); };
    walk(root);
    let characters = "";
    const leaves: { start: number; end: number; style: TextStyle; fills: Paint[] }[] = [];
    let base: TextStyle | undefined;
    paragraphs.forEach((p, i) => {
      if (i) characters += "\n";
      const pStyle = textStyle(p, base);
      for (const leaf of p["children"] ?? []) {
        const t = String(leaf["text"] ?? "");
        const style = textStyle(leaf, pStyle);
        base ??= style;
        const fills = (leaf["fills"] ?? []).map((f: J) => paint(f, n.size, "fill")).filter((x: Paint | undefined): x is Paint => !!x);
        leaves.push({ start: characters.length, end: characters.length + t.length, style, fills });
        characters += t;
        b.font(style.fontFamily, style.fontStyle);
      }
    });
    base ??= textStyle({});
    const va = root["verticalAlign"];
    if (va === "center" || va === "bottom") base.verticalAlign = va;
    const baseFills = leaves[0]?.fills.length ? leaves[0].fills : (n.fills.length ? n.fills : [{ type: "solid" as const, color: { r: 0, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: "normal" as const }]);
    n.fills = baseFills;
    const runs: TextRun[] = [];
    const keys = ["fontFamily", "fontStyle", "fontWeight", "fontSize", "letterSpacing", "lineHeight", "textCase", "textDecoration"] as const;
    for (const l of leaves) {
      const diff: Partial<TextStyle> = {};
      for (const k of keys) if (JSON.stringify(l.style[k]) !== JSON.stringify(base[k]) && l.style[k] !== undefined) (diff as Record<string, unknown>)[k] = l.style[k];
      const fillDiff = l.fills.length && JSON.stringify(l.fills) !== JSON.stringify(baseFills);
      if (l.end > l.start && (Object.keys(diff).length || fillDiff)) runs.push({ start: l.start, end: l.end, ...(Object.keys(diff).length ? { style: diff } : {}), ...(fillDiff ? { fills: l.fills } : {}) });
    }
    const grow = s["growType"];
    n.text = { characters, style: base, autoResize: grow === "auto-width" ? "width-and-height" : grow === "auto-height" ? "height" : "none", ...(runs.length ? { runs } : {}) };
  };

  for (const p of pages) {
    const pid = String(p["id"]);
    const bg = p["options"]?.["background"];
    const page = b.add({ ...b.base(pid, "page", String(p["name"] ?? "Seite"), doc.rootId), background: bg ? hexColor(bg) : { r: 0.91, g: 0.91, b: 0.93, a: 1 } });
    const shapes = shapesByPage.get(pid) ?? new Map<string, J>();
    const root = shapes.get(ROOT);
    const top: string[] = root ? (root["shapes"] ?? []).map(String) : [...shapes.values()].filter((s) => String(s["parentId"]) === ROOT && s["id"] !== ROOT).map((s) => String(s["id"]));
    for (const id of top) { const s = shapes.get(id); if (s) convert(s, page.id, [1, 0, 0, 1, 0, 0], shapes, 0); }
    for (const f of p["options"]?.["flows"] ?? []) {
      const start = doc.nodes[String(f["startingFrame"])];
      if (start) start.prototype = { ...start.prototype, start: { name: String(f["name"] ?? start.name) } };
    }
  }

  // ---------------- Interaktionen ----------------
  for (const { node, list } of flows) {
    const out: PrototypeInteraction[] = [];
    for (const i of list) {
      const TRIGGERS: Record<string, PrototypeInteraction["trigger"]> = { click: "click", "mouse-press": "press", "mouse-enter": "mouse-enter", "mouse-leave": "mouse-leave", "after-delay": "after-delay", "mouse-over": "hover" };
      const trigger = TRIGGERS[String(i["eventType"])];
      if (!trigger) { b.skip(`Auslöser ${i["eventType"]}`); continue; }
      const anim = i["animation"];
      let transition: PrototypeTransition | undefined;
      if (anim) {
        const dur = Number(anim["duration"] ?? 300) / 1000;
        const dir = ({ right: "left", left: "right", up: "bottom", down: "top" } as const)[String(anim["direction"]) as "right"];
        transition = anim["animationType"] === "dissolve" ? { type: "dissolve", duration: dur }
          : anim["animationType"] === "push" ? { type: "push", duration: dur, ...(dir ? { direction: dir } : {}) }
          : anim["animationType"] === "slide" ? { type: anim["way"] === "out" ? "slide-out" : "slide-in", duration: dur, ...(dir ? { direction: dir } : {}) }
          : undefined;
      }
      const target = i["destination"] ? String(i["destination"]) : undefined;
      let action: PrototypeAction | undefined;
      switch (i["actionType"]) {
        case "navigate": if (target) action = { type: "navigate", target, ...(transition ? { transition } : {}) }; break;
        case "open-overlay": case "toggle-overlay": if (target) action = { type: "overlay", target, ...(transition ? { transition } : {}) }; break;
        case "close-overlay": action = { type: "close" }; break;
        case "prev-screen": action = { type: "back" }; break;
        case "open-url": action = { type: "url", url: String(i["url"] ?? "") }; break;
      }
      if (!action) { b.skip(`Aktion ${i["actionType"]}`); continue; }
      if (action.target && !doc.nodes[action.target]) { b.warn(`Interaktion von „${node.name}“: Ziel fehlt`); continue; }
      out.push({ trigger, ...(trigger === "after-delay" ? { delay: Number(i["delay"] ?? 0) / 1000 } : {}), actions: [action] });
    }
    if (out.length) node.prototype = { ...node.prototype, interactions: out };
  }

  return { document: doc, images: b.images, report: b.report("penpot", version, started, opts.fileName, manifest["generatedBy"] ? String(manifest["generatedBy"]) : undefined), thumbnail: undefined };
}

