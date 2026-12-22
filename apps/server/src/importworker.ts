/**
 * Worker-Thread für den .fig-Import. Große Dateien brauchen beim Dekodieren kurzzeitig mehrere Gigabyte;
 * im eigenen Thread hat der Import einen eigenen Heap (ein Speicherüberlauf beendet nur den Worker, nicht den
 * Server) und blockiert die Ereignisschleife nicht, solange andere arbeiten.
 */
import { parentPort, workerData } from "node:worker_threads";
import { importFig } from "@moqli/io-figma";
import { prepareFigImport } from "./documents.ts";

export type ImportTask = { task: "prepare"; name: string; bytes: Uint8Array } | { task: "load"; bytes: Uint8Array };

const data = workerData as ImportTask;
if (data.task === "prepare") {
  const { meta, content: c, annotations } = prepareFigImport(data.name, data.bytes);
  const v2 = c.v2 && { manifest: c.v2.manifest, pages: c.v2.pages.map((p) => ({ sha: p.sha, bytes: own(p.bytes) })), ext: c.v2.ext.map((p) => ({ sha: p.sha, bytes: own(p.bytes) })) };
  const content = { report: c.report, clientDocGz: own(c.clientDocGz), ...(c.digestGz ? { digestGz: own(c.digestGz) } : {}), ...(c.thumbnail ? { thumbnail: own(c.thumbnail) } : {}), ...(v2 ? { v2 } : {}) };
  // die Quelle hat der Aufrufer schon; nur die erzeugten Teile zurück (Ablage-v2-Blobs ebenfalls übertragen statt kopieren)
  const transfer = [content.clientDocGz, content.digestGz, content.thumbnail, ...(v2 ? [...v2.pages, ...v2.ext].map((p) => p.bytes) : [])];
  parentPort!.postMessage({ meta, content, annotations }, transfer.filter((b) => !!b).map((b) => b!.buffer));
} else {
  const { document, images } = importFig(data.bytes);
  // als JSON-Text statt strukturiertem Klon: der Klon von 100 000 Knoten kostet im Hauptthread mehr Speicher
  const json = new TextEncoder().encode(JSON.stringify(document));
  const imgs = [...images].map(([h, b]) => [h, own(b)] as const);
  parentPort!.postMessage({ json, images: imgs }, [json.buffer, ...imgs.map(([, b]) => b.buffer)]);
}

/** Kopie mit eigenem Speicher: Node-Buffer teilen sich oft einen Pool, der sich nicht übertragen lässt */
function own(b: Uint8Array): Uint8Array<ArrayBuffer> { return new Uint8Array(b); }
