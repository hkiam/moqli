/**
 * Kern des Datei-Exports ohne DOM (Welle 14.3): eine Ebene nach einer Export-Einstellung rendern. Läuft im
 * Hauptthread (exportrender.ts) und im Export-Worker (exportworker.ts); was das DOM braucht (WebP aus PNG,
 * PDF), kommt über `env` herein.
 */
import { exportSvg } from "@moqli/io-code";
import { renderToPng, type RenderContext } from "@moqli/render";
import type { ExportSetting, Matrix, MoqliDocument, ResolvedNode } from "@moqli/model";
import { fileNameFor, scaleFor } from "./exporting.ts";
import { aabb } from "./prototype.ts";

export interface ExportFile { name: string; data: Uint8Array; type: string }

export interface PdfPage {
  width: number;
  height: number;
  /** verlustfreies SVG (Vektor-PDF) */
  svg?: string;
  /** sonst gerendertes PNG */
  png?: Uint8Array;
  title?: string;
}

export interface ExportEnv {
  /** PNG → WebP; undefined, wenn die Umgebung es nicht kann */
  webp(png: Uint8Array): Promise<Uint8Array | undefined>;
  /** PDF mit einer Seite (fehlt im Worker: dann erledigt der Hauptthread PDF-Einstellungen) */
  pdf?(page: PdfPage): Promise<Uint8Array>;
}

/** SVG-Optionen einer Export-Einstellung für `exportSvg` (Text als Pfade ist Standard) */
export function svgOptionsOf(s: ExportSetting): { outlineText?: boolean; includeIds?: boolean; simplifyStroke?: boolean } {
  const o = s.svg ?? {};
  return { ...(o.outlineText === false ? { outlineText: false } : {}), ...(o.includeIds ? { includeIds: true } : {}), ...(o.simplifyStroke ? { simplifyStroke: true } : {}) };
}

/**
 * Seite für das PDF einer Ebene: Vektor, wenn das SVG nichts verliert (svg2pdf kann keine Filter und Mischmodi),
 * sonst das gerenderte Bild in doppelter Auflösung. `limit` nennt den Grund für das Bild.
 */
export function pdfPageOf(ctx: RenderContext, doc: MoqliDocument, pageId: string, r: ResolvedNode, world: Matrix): { page: PdfPage; limit?: string } {
  const n = r.node;
  const b = aabb(world, n.size.x, n.size.y);
  const slice = n.type === "slice";
  const local = localRegion(world, n.size.x, n.size.y);
  const x = slice ? undefined : exportSvg(doc, r, { images: ctx.images, ...svgTransformOf(world, n.size.x, n.size.y) });
  const limits = x ? [...x.warnings.map((w) => w.replace(/ \(.*\)| werden nicht exportiert| wird ignoriert| wird nicht exportiert/, "").replace(/:.*/, "")), ...x.pdfLimits] : [];
  // Vektorseite im gedrehten Umriss (wie das SVG und der Bildexport, Nachlese)
  if (x && !limits.length) return { page: { width: local.region.width, height: local.region.height, title: n.name, svg: x.svg } };
  const sc = Math.min(2, 8192 / Math.max(b.w, b.h, 1));
  const png = rasterOf(ctx, pageId, r, world, sc, "png");
  return { page: { width: b.w, height: b.h, title: n.name, png }, ...(limits[0] ? { limit: limits[0] } : {}) };
}

/** Ebene als Bild; Ebenen in Instanzen und Slices über den Bereich der Seite */
export function rasterOf(ctx: RenderContext, pageId: string, r: ResolvedNode, world: Matrix, scale: number, fmt: "png" | "jpg"): Uint8Array {
  const n = r.node;
  const b = aabb(world, n.size.x, n.size.y);
  return new Uint8Array(r.address.includes(";") || n.type === "slice"
    ? renderToPng(ctx, { pageId, region: { x: b.x, y: b.y, width: b.w, height: b.h }, scale, background: null, format: fmt })
    : renderToPng(ctx, { pageId, nodeId: n.id, ...localRegion(world, n.size.x, n.size.y), scale, background: null, format: fmt }));
}

/** Bereich und Transformation für den Export einer Ebene: gedreht oder gespiegelt wie auf der Fläche (Figma), ohne Verschiebung */
export function localRegion(world: Matrix, w: number, h: number): { region: { x: number; y: number; width: number; height: number }; nodeTransform?: Matrix } {
  const [a, b, c, d] = world;
  const len = (x: number, y: number) => Math.hypot(x, y);
  const sx = len(a, b), sy = len(c, d);
  // nur die Drehung/Spiegelung übernehmen, Skalierung der Eltern nicht (Export in Ebenen-Einheiten)
  const L: Matrix = [a / (sx || 1), b / (sx || 1), c / (sy || 1), d / (sy || 1), 0, 0];
  if (Math.abs(L[0] - 1) < 1e-6 && Math.abs(L[1]) < 1e-6 && Math.abs(L[2]) < 1e-6 && Math.abs(L[3] - 1) < 1e-6) return { region: { x: 0, y: 0, width: w, height: h } };
  const r = aabb(L, w, h);
  return { region: { x: r.x, y: r.y, width: r.w, height: r.h }, nodeTransform: L };
}

/** SVG-Option für gedrehte oder gespiegelte Ebenen: dieselbe Drehung wie im Bildexport (`localRegion`, Nachlese) */
export function svgTransformOf(world: Matrix, w: number, h: number): { transform?: Matrix } {
  const t = localRegion(world, w, h).nodeTransform;
  return t ? { transform: t } : {};
}

/** Eine Datei für eine Ebene und Einstellung; `folder` wird dem Dateinamen vorangestellt (Ordner im ZIP) */
export async function renderAssetWith(env: ExportEnv, ctx: RenderContext, doc: MoqliDocument, pageId: string, r: ResolvedNode, world: Matrix, s: ExportSetting, notes: string[], folder = ""): Promise<ExportFile | undefined> {
  const n = r.node;
  const name = folder + fileNameFor(n.name, s, true);
  // Slice (Welle 8.3): exportiert den Bereich der Seite unter sich, nicht sich selbst
  const slice = n.type === "slice";
  if (slice && s.format === "svg") {
    notes.push(`${n.name}: Slices werden als PNG exportiert`);
    return { name: name.replace(/\.svg$/, ".png"), data: rasterOf(ctx, pageId, r, world, scaleFor(s.constraint, n.size.x, n.size.y), "png"), type: "image/png" };
  }
  if (s.format === "svg") {
    const x = exportSvg(doc, r, { images: ctx.images, ...svgOptionsOf(s), ...svgTransformOf(world, n.size.x, n.size.y) });
    if (x.warnings.length) notes.push(...x.warnings);
    return { name, data: new TextEncoder().encode(x.svg), type: "image/svg+xml" };
  }
  if (s.format === "pdf") {
    if (!env.pdf) throw new Error("PDF lässt sich hier nicht erzeugen");
    const { page, limit } = pdfPageOf(ctx, doc, pageId, r, world);
    if (limit && !slice) notes.push(`${n.name}: PDF als Bild (enthält ${limit})`);
    return { name, data: await env.pdf(page), type: "application/pdf" };
  }
  const box = slice ? { width: n.size.x, height: n.size.y } : localRegion(world, n.size.x, n.size.y).region;
  const want = scaleFor(s.constraint, box.width, box.height);
  const sc = Math.min(want, 8192 / Math.max(box.width, box.height, 1));
  if (sc < want) notes.push(`${n.name}: auf höchstens 8192 px begrenzt`);
  if (s.format === "webp") {
    const png = rasterOf(ctx, pageId, r, world, sc, "png");
    const webp = await env.webp(png);
    if (webp) return { name, data: webp, type: "image/webp" };
    notes.push("Dieser Browser kann kein WebP erzeugen – stattdessen PNG");
    return { name: name.replace(/\.webp$/, ".png"), data: png, type: "image/png" };
  }
  return { name, data: rasterOf(ctx, pageId, r, world, sc, s.format), type: s.format === "jpg" ? "image/jpeg" : "image/png" };
}
