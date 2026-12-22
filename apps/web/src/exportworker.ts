/**
 * Export-Worker (Welle 14.3): rendert PNG/JPG/WebP/SVG-Dateien abseits der Oberfläche. Bekommt einmal das Dokument
 * samt Bilddaten, danach Aufträge; jede fertige Datei geht sofort zurück (Fortschritt). Abbrechen = Worker beenden.
 * PDF braucht das DOM (svg2pdf) und bleibt im Hauptthread.
 */
/// <reference lib="webworker" />
import { buildChildIndex, type ExportSetting, type Matrix, type MoqliDocument, type ResolvedNode } from "@moqli/model";
import type { RenderContext } from "@moqli/render";
import { loadCanvasKitBrowser } from "./canvaskit.ts";
import { renderAssetWith, type ExportEnv } from "./exportcore.ts";

export type WorkerIn =
  | { type: "init"; doc: MoqliDocument; images: Map<string, Uint8Array>; modes?: RenderContext["modes"] }
  | { type: "job"; id: number; pageId: string; resolved: ResolvedNode; world: Matrix; setting: ExportSetting; folder: string };
export type WorkerOut =
  | { type: "ready" }
  | { type: "fatal"; message: string }
  | { type: "file"; id: number; file?: { name: string; data: Uint8Array; type: string }; notes: string[] }
  | { type: "error"; id: number; message: string };

const scope = self as unknown as DedicatedWorkerGlobalScope;
const post = (m: WorkerOut, transfer: Transferable[] = []) => scope.postMessage(m, transfer);

/** WebP über OffscreenCanvas; ohne sie (ältere Browser) PNG mit Hinweis */
const env: ExportEnv = {
  async webp(png) {
    if (typeof OffscreenCanvas === "undefined") return undefined;
    const bmp = await createImageBitmap(new Blob([png as Uint8Array<ArrayBuffer>], { type: "image/png" }));
    const c = new OffscreenCanvas(bmp.width, bmp.height);
    c.getContext("2d")!.drawImage(bmp, 0, 0);
    bmp.close();
    const blob = await c.convertToBlob({ type: "image/webp", quality: 0.9 }).catch(() => undefined);
    return blob?.type === "image/webp" ? new Uint8Array(await blob.arrayBuffer()) : undefined;
  },
};

let ctx: Promise<RenderContext> | undefined;
let queue: Promise<void> = Promise.resolve();

scope.onmessage = (e: MessageEvent<WorkerIn>) => {
  const m = e.data;
  if (m.type === "init") {
    ctx = loadCanvasKitBrowser().then((ck) => ({
      ck, doc: m.doc, images: m.images, children: buildChildIndex(m.doc), pathCache: new Map(), imageCache: new Map(),
      stats: { nodes: 0, unsupported: {} }, ...(m.modes ? { modes: m.modes } : {}),
    }));
    ctx.then(() => post({ type: "ready" }), (err: Error) => post({ type: "fatal", message: err.message }));
    return;
  }
  // der Reihe nach: CanvasKit-Flächen nicht gleichzeitig anlegen
  queue = queue.then(async () => {
    try {
      if (!ctx) throw new Error("Worker nicht vorbereitet");
      const c = await ctx;
      const notes: string[] = [];
      const file = await renderAssetWith(env, c, c.doc, m.pageId, m.resolved, m.world, m.setting, notes, m.folder);
      post({ type: "file", id: m.id, ...(file ? { file } : {}), notes }, file ? [file.data.buffer] : []);
    } catch (err) {
      post({ type: "error", id: m.id, message: (err as Error).message });
    }
  });
};
