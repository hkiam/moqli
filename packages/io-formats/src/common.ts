/**
 * Gemeinsame Bausteine für Importe aus anderen Werkzeugen (Sketch, Penpot): Dokumentgerüst, Reihenfolge der
 * Geschwister, Pfade, Bilder, Schriftnamen, Matrizen und der Import-Bericht.
 */
import { createHash } from "node:crypto";
import {
  between, MODEL_VERSION, pathHash, type BlendMode, type Color, type Matrix, type MoqliDocument, type Node, type NodeId, type NodeType, type Paint,
} from "@moqli/model";

export interface FormatReport {
  source: { kind: "sketch" | "penpot"; version: number; fileName?: string; app?: string };
  nodeCount: number;
  nodesByType: Record<string, number>;
  pages: { id: string; name: string; internal: boolean; nodeCount: number }[];
  fonts: { family: string; style: string; uses: number }[];
  images: { referenced: number; missing: string[] };
  variables: number;
  /** Ebenenarten, die nicht oder nur angenähert übernommen wurden (Art → Anzahl) */
  unsupported: Record<string, number>;
  warnings: string[];
  durationMs: number;
}

export interface FormatImportResult {
  document: MoqliDocument;
  images: Map<string, Uint8Array>;
  report: FormatReport;
  thumbnail: Uint8Array | undefined;
}

export const sha1 = (b: Uint8Array) => createHash("sha1").update(b).digest("hex");

/** Bildformat am Inhalt erkennen */
export function imageMime(b: Uint8Array): string {
  if (b[0] === 0x89 && b[1] === 0x50) return "image/png";
  if (b[0] === 0xff && b[1] === 0xd8) return "image/jpeg";
  if (b[0] === 0x47 && b[1] === 0x49) return "image/gif";
  if (b[0] === 0x52 && b[1] === 0x49 && b[8] === 0x57) return "image/webp";
  if (b[0] === 0x3c) return "image/svg+xml";
  return "application/octet-stream";
}

const r4 = (v: number) => Math.round(v * 1e4) / 1e4 + 0;

/** Dokument Schritt für Schritt aufbauen: Knoten in Reihenfolge anhängen, Pfade und Bilder sammeln */
export class DocBuilder {
  readonly doc: MoqliDocument;
  readonly images = new Map<string, Uint8Array>();
  private last = new Map<NodeId, string>();
  private fonts = new Map<string, number>();
  readonly unsupported: Record<string, number> = {};
  readonly warnings: string[] = [];
  missingImages = new Set<string>();
  referencedImages = new Set<string>();

  constructor(name: string, format: "sketch" | "penpot", version: number) {
    this.doc = {
      modelVersion: MODEL_VERSION, name, rootId: "0:0",
      nodes: {}, paths: {}, variables: {}, variableCollections: {}, styles: {}, assets: {},
      source: { format, version, importedAt: new Date().toISOString() },
    };
    this.doc.nodes["0:0"] = this.base("0:0", "document", name, null, "!");
  }

  /** Knoten mit Standardwerten */
  base(id: NodeId, type: NodeType, name: string, parentId: NodeId | null, position = ""): Node {
    return {
      id, type, name, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "pass-through",
      transform: [1, 0, 0, 1, 0, 0], size: { x: 0, y: 0 }, fills: [], effects: [], clipsContent: false, isMask: false,
    };
  }

  /** Knoten als letztes Kind (oberste Ebene) seines Elternknotens einfügen */
  add(node: Node): Node {
    if (this.doc.nodes[node.id]) node.id = `${node.id}~${Object.keys(this.doc.nodes).length}`;
    const pid = node.parentId ?? "";
    const pos = between(this.last.get(pid) ?? null, null);
    this.last.set(pid, pos);
    node.position = pos;
    this.doc.nodes[node.id] = node;
    return node;
  }

  /** SVG-Pfad ablegen, liefert die Pfad-ID */
  path(d: string): string {
    const id = `p${pathHash(d)}`;
    this.doc.paths[id] = d;
    return id;
  }

  /** Bild ablegen, liefert den Hash */
  image(bytes: Uint8Array): string {
    const h = sha1(bytes);
    if (!this.images.has(h)) {
      this.images.set(h, bytes);
      this.doc.assets[h] = { hash: h, mime: imageMime(bytes), bytes: bytes.length };
    }
    this.referencedImages.add(h);
    return h;
  }

  font(family: string, style: string) { const k = `${family}\u0000${style}`; this.fonts.set(k, (this.fonts.get(k) ?? 0) + 1); }
  skip(kind: string) { this.unsupported[kind] = (this.unsupported[kind] ?? 0) + 1; }
  warn(msg: string) { if (this.warnings.length < 200 && !this.warnings.includes(msg)) this.warnings.push(msg); }

  report(kind: FormatReport["source"]["kind"], version: number, started: number, fileName?: string, app?: string): FormatReport {
    const byType: Record<string, number> = {};
    const children = new Map<NodeId, NodeId[]>();
    for (const n of Object.values(this.doc.nodes)) {
      byType[n.type] = (byType[n.type] ?? 0) + 1;
      if (n.parentId) { const l = children.get(n.parentId) ?? []; l.push(n.id); children.set(n.parentId, l); }
    }
    const count = (id: NodeId): number => (children.get(id) ?? []).reduce((a, c) => a + 1 + count(c), 0);
    const pages = Object.values(this.doc.nodes).filter((n) => n.type === "page").sort((a, b) => (a.position < b.position ? -1 : 1))
      .map((p) => ({ id: p.id, name: p.name, internal: p.internal ?? false, nodeCount: count(p.id) }));
    return {
      source: { kind, version, ...(fileName ? { fileName } : {}), ...(app ? { app } : {}) },
      nodeCount: Object.keys(this.doc.nodes).length, nodesByType: byType, pages,
      fonts: [...this.fonts].map(([k, uses]) => { const [family, style] = k.split("\u0000"); return { family: family!, style: style!, uses }; }).sort((a, b) => b.uses - a.uses),
      images: { referenced: this.referencedImages.size, missing: [...this.missingImages] },
      variables: Object.keys(this.doc.variables).length,
      unsupported: this.unsupported, warnings: this.warnings, durationMs: Math.round(performance.now() - started),
    };
  }
}

/**
 * Lage einer Ebene als Matrix: Rahmen (x, y, Breite, Höhe) relativ zum Elternknoten, gedreht um die Mitte
 * (Grad, gegen den Uhrzeigersinn positiv wie in Figma) und gespiegelt.
 */
export function frameMatrix(x: number, y: number, w: number, h: number, rotationDeg = 0, flipX = false, flipY = false): Matrix {
  const t = (rotationDeg * Math.PI) / 180;
  const cos = Math.cos(t), sin = Math.sin(t);
  const sx = flipX ? -1 : 1, sy = flipY ? -1 : 1;
  // M = T(c) · R · S · T(-w/2, -h/2)
  const a = cos * sx, b = -sin * sx, c = sin * sy, d = cos * sy;
  const cx = x + w / 2, cy = y + h / 2;
  return [r4(a), r4(b), r4(c), r4(d), r4(cx - a * (w / 2) - c * (h / 2)), r4(cy - b * (w / 2) - d * (h / 2))];
}

export const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
export const solid = (color: Color, opacity = 1, visible = true): Paint => ({ type: "solid", color, opacity, visible, blendMode: "normal" });

/** #rgb, #rrggbb oder #rrggbbaa → Farbe */
export function hexColor(hex: string | undefined, alpha = 1): Color {
  let h = (hex ?? "#000000").trim().replace(/^#/, "");
  if (h.length === 3) h = h.split("").map((c) => c + c).join("");
  const n = (i: number) => parseInt(h.slice(i, i + 2), 16) / 255;
  const a = h.length >= 8 ? n(6) : 1;
  return { r: n(0) || 0, g: n(2) || 0, b: n(4) || 0, a: clamp01(a * alpha) };
}

/**
 * Verlauf von `from` nach `to` (normierte Knotenkoordinaten) als Matrix des Einheitsraums:
 * linear (0, 0.5) → from, (1, 0.5) → to; radial Mitte (0.5, 0.5) → from, Rand (1, 0.5) → to.
 * `ratio` streckt die Querachse (Ellipse), `size` sorgt für eine rechtwinklige Querachse in Pixeln.
 */
export function gradientMatrix(kind: "linear" | "radial", from: { x: number; y: number }, to: { x: number; y: number }, size: { x: number; y: number }, ratio = 1): Matrix {
  const w = size.x || 1, h = size.y || 1;
  const dx = (to.x - from.x) * w, dy = (to.y - from.y) * h;
  const k = kind === "radial" ? 2 : 1;
  const a = (k * dx) / w, b = (k * dy) / h;
  const c = (-k * dy * ratio) / w, d = (k * dx * ratio) / h;
  if (kind === "linear") return [r4(a), r4(b), r4(c), r4(d), r4(from.x - c / 2), r4(from.y - d / 2)];
  return [r4(a), r4(b), r4(c), r4(d), r4(from.x - a / 2 - c / 2), r4(from.y - b / 2 - d / 2)];
}

const WEIGHTS: [RegExp, number, string][] = [
  [/hairline|thin/i, 100, "Thin"], [/extra\s*light|ultra\s*light/i, 200, "ExtraLight"], [/semi\s*bold|demi\s*bold/i, 600, "SemiBold"],
  [/extra\s*bold|ultra\s*bold/i, 800, "ExtraBold"], [/black|heavy/i, 900, "Black"], [/light/i, 300, "Light"], [/medium/i, 500, "Medium"], [/bold/i, 700, "Bold"],
];

/** Schriftschnitt aus Gewicht und Kursiv in Figma-Schreibweise („Semi Bold Italic“) */
export function styleName(weight: number, italic: boolean): string {
  const names: Record<number, string> = { 100: "Thin", 200: "Extra Light", 300: "Light", 400: "Regular", 500: "Medium", 600: "Semi Bold", 700: "Bold", 800: "Extra Bold", 900: "Black" };
  const base = names[Math.round(weight / 100) * 100] ?? "Regular";
  return italic ? (base === "Regular" ? "Italic" : `${base} Italic`) : base;
}

/** Gewicht aus einem Schnittnamen („SemiBold“, „Bold Italic“) */
export function weightOf(style: string): number {
  for (const [re, w] of WEIGHTS) if (re.test(style)) return w;
  return 400;
}

/** PostScript-Name („OpenSans-SemiBoldItalic“, „SFProText-Regular“) → Familie und Schnitt */
export function fontFromPostScript(name: string): { family: string; style: string; weight: number } {
  const i = name.indexOf("-");
  const famRaw = i > 0 ? name.slice(0, i) : name;
  const styleRaw = i > 0 ? name.slice(i + 1) : "Regular";
  const family = famRaw.includes(" ") ? famRaw : famRaw.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2").replace(/MT$|PSMT$/, "").trim();
  const italic = /italic|oblique|^it$|[a-z]It$/i.test(styleRaw);
  const weight = weightOf(styleRaw);
  return { family, style: styleName(weight, italic), weight };
}

/** Mischmodus nach Namen (CSS-Schreibweise, Penpot) */
export function blendByName(name: string | undefined): BlendMode {
  const known: BlendMode[] = ["normal", "darken", "multiply", "color-burn", "lighten", "screen", "color-dodge", "overlay", "soft-light", "hard-light", "difference", "exclusion", "hue", "saturation", "color", "luminosity"];
  const n = (name ?? "normal").toLowerCase();
  return (known as string[]).includes(n) ? (n as BlendMode) : "normal";
}

/** SVG-Pfadbefehle als Zeichenkette mit gerundeten Zahlen */
export const num = (v: number) => String(r4(v));
