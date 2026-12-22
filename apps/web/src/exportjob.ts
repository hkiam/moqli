/**
 * Datei-Export mit Fortschritt und Abbrechen (Welle 14.3): Aufträge (Ebene × Export-Einstellung) laufen bei
 * größeren Mengen im Export-Worker, damit die Oberfläche nicht stockt; PDF (braucht das DOM) und kleine Mengen
 * im Hauptthread mit Pausen zwischen den Dateien. Fällt der Worker aus, übernimmt der Hauptthread.
 */
import type { RenderContext } from "@moqli/render";
import type { ExportSetting, Matrix, MoqliDocument, ResolvedNode } from "@moqli/model";
import type { ExportFile } from "./exportcore.ts";
import { renderAsset } from "./exportrender.ts";
import { plainDocument } from "./viewoverlay.ts";
import type { WorkerIn, WorkerOut } from "./exportworker.ts";

export interface ExportJob { pageId: string; resolved: ResolvedNode; world: Matrix; setting: ExportSetting; folder?: string }
export interface ExportProgress { done: number; total: number; current?: string }
export interface RunOptions {
  onProgress?(p: ExportProgress): void;
  signal?: AbortSignal;
  /** Worker erzwingen (true) oder verbieten (false); sonst ab `WORKER_MIN` Aufträgen */
  worker?: boolean;
}

/** Ab so vielen Dateien lohnt der Worker (CanvasKit lädt dort einmal neu) */
export const WORKER_MIN = 4;

/** Welche Aufträge in den Worker gehen und welche im Hauptthread bleiben (PDF braucht das DOM) */
export function planExport(jobs: Pick<ExportJob, "setting">[], useWorker: boolean): { worker: number[]; main: number[] } {
  const worker: number[] = [], main: number[] = [];
  jobs.forEach((j, i) => (useWorker && j.setting.format !== "pdf" ? worker : main).push(i));
  return { worker, main };
}

/** Worker nur ohne Hooks am Kontext (Sprachansicht ersetzt Texte über eine Funktion) und wenn es Worker gibt */
export function workerSuits(ctx: Pick<RenderContext, "textHook" | "mediaFrame">, count: number, force?: boolean): boolean {
  if (force === false || typeof Worker === "undefined" || ctx.textHook || ctx.mediaFrame) return false;
  return force === true || count >= WORKER_MIN;
}

export const abortError = () => new DOMException("Export abgebrochen", "AbortError");
export const isAbort = (e: unknown) => e instanceof DOMException && e.name === "AbortError";

/** Kurz Luft holen (Fortschritt zeichnen, Abbrechen annehmen) */
const breathe = () => new Promise((r) => setTimeout(r, 0));

/** Alle Aufträge ausführen; Dateien in der Reihenfolge der Aufträge, Hinweise ohne Doppel */
export async function runExport(ctx: RenderContext, doc: MoqliDocument, jobs: ExportJob[], opts: RunOptions = {}): Promise<{ files: ExportFile[]; notes: string[] }> {
  const { signal } = opts;
  const results: (ExportFile | undefined)[] = new Array(jobs.length);
  const notes: string[] = [];
  let done = 0;
  const report = (current?: string) => opts.onProgress?.({ done, total: jobs.length, ...(current ? { current } : {}) });
  report();
  const plan = planExport(jobs, workerSuits(ctx, jobs.length, opts.worker));

  const onMain = async (idx: number[]) => {
    for (const i of idx) {
      if (signal?.aborted) throw abortError();
      const j = jobs[i]!;
      report(j.resolved.node.name);
      await breathe();
      results[i] = await renderAsset(ctx, doc, j.pageId, j.resolved, j.world, j.setting, notes, j.folder ?? "");
      done++;
      report();
    }
  };

  const inWorker = (idx: number[]) => new Promise<number[]>((resolve, reject) => {
    if (!idx.length) { resolve([]); return; }
    let w: Worker;
    try { w = new Worker(new URL("./exportworker.ts", import.meta.url), { type: "module", name: "moqli-export" }); }
    catch { resolve(idx); return; }
    const open = new Set(idx);
    // Fehler einer Datei im Worker: im Hauptthread nochmals versuchen
    const retry: number[] = [];
    const finish = (rest: number[], err?: unknown) => { w.terminate(); signal?.removeEventListener("abort", abort); if (err) reject(err); else resolve(rest); };
    const abort = () => finish([], abortError());
    signal?.addEventListener("abort", abort, { once: true });
    w.onerror = () => finish([...retry, ...open]);
    w.onmessage = (e: MessageEvent<WorkerOut>) => {
      const m = e.data;
      if (m.type === "fatal") { finish([...retry, ...open]); return; }
      if (m.type === "ready") return;
      if (!open.delete(m.id)) return;
      if (m.type === "error") retry.push(m.id);
      else {
        results[m.id] = m.file;
        notes.push(...m.notes);
        done++;
        report();
      }
      if (!open.size) finish(retry.sort((a, b) => a - b));
    };
    const send = (msg: WorkerIn) => w.postMessage(msg);
    try {
      send({ type: "init", doc: plainDocument(doc), images: ctx.images, ...(ctx.modes ? { modes: ctx.modes } : {}) });
      for (const i of idx) {
        const j = jobs[i]!;
        send({ type: "job", id: i, pageId: j.pageId, resolved: j.resolved, world: j.world, setting: j.setting, folder: j.folder ?? "" });
      }
    } catch { finish([...retry, ...open]); }
  });

  // PDF im Hauptthread, während der Worker rechnet; was der Worker nicht schafft, danach im Hauptthread
  const [rest] = await Promise.all([inWorker(plan.worker), onMain(plan.main)]);
  await onMain(rest);
  return { files: results.filter((f): f is ExportFile => !!f), notes: [...new Set(notes)] };
}
