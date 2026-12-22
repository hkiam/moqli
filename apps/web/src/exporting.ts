/**
 * Export-Einstellungen an Ebenen: Größenangaben wie in Figma („2x“, „512w“, „320h“), Dateinamen mit Suffix,
 * markierte Ebenen (Assets) in einem Teilbaum einsammeln.
 */
import { DEFAULT_EXPORT, markedAssets, resolveTree, type ExportSetting, type MarkedAsset, type MoqliDocument, type Node } from "@moqli/model";

export { DEFAULT_EXPORT, markedAssets, type MarkedAsset } from "@moqli/model";

/**
 * „+“ im Export-Abschnitt wie in Figma: Ohne Einstellungen kommt 1x PNG dazu, sonst die nächste Stufe der letzten
 * Zeile (1x → 2x mit Suffix „@2x“ usw.; bei Breite/Höhe eine Kopie der letzten Zeile als 2x).
 */
export function addExportRow(rows: ExportSetting[]): ExportSetting[] {
  const last = rows[rows.length - 1];
  if (!last) return [{ ...DEFAULT_EXPORT }];
  const next = last.constraint.type === "scale" ? last.constraint.value + 1 : 2;
  return [...rows, { ...last, constraint: { type: "scale", value: next }, suffix: last.constraint.type === "scale" ? `@${next}x` : "" }];
}

/** „2x“, „0.5x“, „512w“, „320h“ (auch „2“ = 2x) → Bedingung; ungültig → undefined */
export function parseSize(text: string): ExportSetting["constraint"] | undefined {
  const m = /^\s*(\d+(?:[.,]\d+)?)\s*([xwh]?)\s*$/i.exec(text);
  if (!m) return undefined;
  const value = Number(m[1]!.replace(",", "."));
  if (!(value > 0)) return undefined;
  const unit = m[2]!.toLowerCase();
  if (unit === "w") return { type: "width", value: Math.round(value) };
  if (unit === "h") return { type: "height", value: Math.round(value) };
  if (value > 16) return undefined;
  return { type: "scale", value };
}

export function formatSize(c: ExportSetting["constraint"]): string {
  if (c.type === "width") return `${c.value}w`;
  if (c.type === "height") return `${c.value}h`;
  return `${String(c.value).replace(".", ",")}x`;
}

/** Maßstab für eine Ebene der Größe w×h */
export function scaleFor(c: ExportSetting["constraint"], w: number, h: number): number {
  if (c.type === "width") return c.value / Math.max(w, 1);
  if (c.type === "height") return c.value / Math.max(h, 1);
  return c.value;
}

const EXT: Record<ExportSetting["format"], string> = { png: "png", jpg: "jpg", webp: "webp", svg: "svg", pdf: "pdf" };
export const safeName = (s: string) => s.replace(/[\\/:*?"<>|]+/g, "_").trim() || "export";

/** Dateiname wie in Figma: Name + Suffix + Endung; „/“ im Namen wird zu Ordnern (im ZIP) */
export function fileNameFor(name: string, s: ExportSetting, folders = false): string {
  const parts = name.split("/").map((p) => safeName(p));
  const base = folders ? parts.join("/") : parts.join("_");
  return `${base}${s.suffix}.${EXT[s.format]}`;
}

/** Doppelte Dateinamen eindeutig machen („name 2.png“) */
export function uniqueNames(names: string[]): string[] {
  const seen = new Map<string, number>();
  return names.map((n) => {
    const c = (seen.get(n) ?? 0) + 1;
    seen.set(n, c);
    if (c === 1) return n;
    const dot = n.lastIndexOf(".");
    return `${n.slice(0, dot)} ${c}${n.slice(dot)}`;
  });
}

export interface FileAsset extends MarkedAsset { pageId: string; pageName: string }

/**
 * Alle markierten Ebenen der Datei, Seite für Seite (Seiten in der gegebenen Reihenfolge). Slices sind eigene
 * Exportquellen: auch ohne Einstellung stehen sie mit 1x PNG in der Liste (Welle 14.3).
 */
export function fileAssets(doc: MoqliDocument, children: Map<string, Node[]>, pages: { id: string; name: string }[]): FileAsset[] {
  const out: FileAsset[] = [];
  for (const p of pages) {
    for (const top of children.get(p.id) ?? []) {
      if (top.visible === false) continue;
      const tree = resolveTree(doc, top.id, { children });
      if (!tree) continue;
      for (const a of markedAssets(tree, top.transform)) out.push({ ...a, pageId: p.id, pageName: p.name });
    }
  }
  return out;
}

/** Pixelmaße der Datei für eine Einstellung (Raster: höchstens 8192 px an der längeren Seite; SVG/PDF: 1x) */
export function exportPixelSize(s: ExportSetting, w: number, h: number): { w: number; h: number; capped: boolean } {
  if (s.format === "svg" || s.format === "pdf") return { w: Math.round(w), h: Math.round(h), capped: false };
  const want = scaleFor(s.constraint, w, h);
  const sc = Math.min(want, 8192 / Math.max(w, h, 1));
  return { w: Math.max(1, Math.round(w * sc)), h: Math.max(1, Math.round(h * sc)), capped: sc < want };
}

/** Maßstab für die Vorschau: in die Box einpassen, nie größer als die Datei selbst (Gerätepixel mitgerechnet) */
export function previewScale(fileW: number, fileH: number, nodeW: number, nodeH: number, boxW: number, boxH: number, dpr = 1): number {
  const fit = Math.min(boxW / Math.max(nodeW, 1), boxH / Math.max(nodeH, 1));
  const file = fileW / Math.max(nodeW, 1);
  return Math.max(0.01, Math.min(fit, file) * dpr);
}

/** Dateigröße lesbar („812 B“, „14,2 KB“, „1,3 MB“) */
export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toLocaleString("de-DE", { maximumFractionDigits: 1 })} KB`;
  return `${(n / 1024 / 1024).toLocaleString("de-DE", { maximumFractionDigits: 1 })} MB`;
}

const PDF_FRAME_TYPES = new Set<Node["type"]>(["frame", "component", "component-set", "instance"]);

export interface PdfFrame { pageId: string; node: Node }

/**
 * Frames für „Frames als PDF“: oberste sichtbare Frames (auch Komponenten und Instanzen) jeder Seite, dazu Frames
 * direkt in Sektionen (`only`: nur diese Frames bzw. alle in diesen Sektionen); je Seite in Leserichtung (Zeilen von oben nach unten, darin von links nach rechts).
 */
export function pdfFrames(children: Map<string, Node[]>, pageIds: string[], only?: Set<string>): PdfFrame[] {
  const out: PdfFrame[] = [];
  for (const pageId of pageIds) {
    const list: Node[] = [];
    const walk = (nodes: Node[], dx: number, dy: number, depth: number, all: boolean) => {
      for (const n of nodes) {
        if (n.visible === false) continue;
        // eine ausgewählte Sektion bringt alle Frames darin mit
        if (n.type === "section" && depth < 4) walk(children.get(n.id) ?? [], dx + n.transform[4], dy + n.transform[5], depth + 1, all || !!only?.has(n.id));
        else if (PDF_FRAME_TYPES.has(n.type) && (all || !only || only.has(n.id))) list.push({ ...n, transform: [n.transform[0], n.transform[1], n.transform[2], n.transform[3], n.transform[4] + dx, n.transform[5] + dy] });
      }
    };
    walk(children.get(pageId) ?? [], 0, 0, 0, false);
    out.push(...readingOrder(list).map((node) => ({ pageId, node })));
  }
  return out;
}

/** Leserichtung: Frames, die sich senkrecht überlappen, bilden eine Zeile; Zeilen von oben, darin von links */
export function readingOrder(list: Node[]): Node[] {
  const sorted = [...list].sort((a, b) => a.transform[5] - b.transform[5]);
  const rows: { top: number; bottom: number; items: Node[] }[] = [];
  for (const n of sorted) {
    const top = n.transform[5], bottom = top + n.size.y;
    const row = rows[rows.length - 1];
    if (row && top < row.top + (row.bottom - row.top) / 2) { row.items.push(n); row.bottom = Math.max(row.bottom, bottom); }
    else rows.push({ top, bottom, items: [n] });
  }
  return rows.flatMap((r) => r.items.sort((a, b) => a.transform[4] - b.transform[4]));
}
