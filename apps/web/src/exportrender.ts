/**
 * Export-Dateien erzeugen (Browser): eine Ebene nach einer Export-Einstellung als PNG/JPG/WebP/SVG/PDF rendern,
 * mehrere Dateien als ZIP herunterladen, und alle markierten Assets einer Datei (alle Seiten) einsammeln –
 * Figma „Export frames and slices“ (⇧⌘E).
 */
import type { RenderContext } from "@moqli/render";
import type { ExportSetting, Matrix, MoqliDocument, ResolvedNode } from "@moqli/model";
import { zipSync } from "fflate";
import { uniqueNames } from "./exporting.ts";
import { renderAssetWith, type ExportEnv, type ExportFile } from "./exportcore.ts";
import { pngToWebp, toPdf } from "./pdf.ts";

export type { ExportFile } from "./exportcore.ts";

export function download(name: string, data: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Umgebung im Hauptthread: WebP über ein Canvas, PDF mit jsPDF/svg2pdf */
export const browserEnv: ExportEnv = { webp: (png) => pngToWebp(png), pdf: (page) => toPdf(page) };

/** Eine Datei für eine Ebene und Einstellung; `folder` wird dem Dateinamen vorangestellt (Ordner im ZIP) */
export function renderAsset(ctx: RenderContext, doc: MoqliDocument, pageId: string, r: ResolvedNode, world: Matrix, s: ExportSetting, notes: string[], folder = ""): Promise<ExportFile | undefined> {
  return renderAssetWith(browserEnv, { ...ctx, outline: false }, doc, pageId, r, world, s, notes, folder);
}

/** ZIP-Archiv aus Dateien (doppelte Namen werden eindeutig) */
export function zipFiles(files: ExportFile[]): Uint8Array {
  const names = uniqueNames(files.map((f) => f.name));
  return zipSync(Object.fromEntries(files.map((f, i) => [names[i]!, f.data])), { level: 6 });
}

/** Eine Datei direkt, mehrere als ZIP herunterladen */
export function saveFiles(files: ExportFile[], zipName: string) {
  const names = uniqueNames(files.map((f) => f.name));
  if (files.length === 1) download(names[0]!.split("/").pop()!, files[0]!.data as Uint8Array<ArrayBuffer>, files[0]!.type);
  else if (files.length > 1) download(zipName, zipFiles(files) as Uint8Array<ArrayBuffer>, "application/zip");
}
