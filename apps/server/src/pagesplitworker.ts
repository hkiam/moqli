/**
 * Worker-Thread zum Aufteilen in Kopf + Seiten-Y.Docs (pagesplit.ts): eigener Heap, blockiert die Ereignisschleife des
 * Servers nicht. Schickt die Nachrichten von `splitLive` der Reihe nach (Puffer übertragen statt kopiert), zuletzt `done`.
 */
import { parentPort, workerData } from "node:worker_threads";
import { splitLive, type SplitMessage, type SplitTask } from "./pagesplit.ts";

const buffers = (m: SplitMessage): ArrayBuffer[] => {
  switch (m.t) {
    case "page": case "v1base": case "index": return [m.gz.buffer as ArrayBuffer];
    case "head": return [m.state.buffer as ArrayBuffer, m.gz.buffer as ArrayBuffer];
    case "closure": return [m.json.buffer as ArrayBuffer];
    default: return [];
  }
};

for (const m of splitLive(workerData as SplitTask)) parentPort!.postMessage(m, buffers(m));
parentPort!.postMessage({ t: "done" });
