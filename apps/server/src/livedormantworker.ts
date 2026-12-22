/**
 * Worker-Thread für ruhende Seiten-Docs (livedormant.ts, Strang G): Entpacken, Verschmelzen, Packen, Diff und Zerlegen
 * großer Yjs-Stände außerhalb der Ereignisschleife des Servers. Aufträge `{ id, task }`, Antwort `{ id, result }` bzw.
 * `{ id, error }`; Ergebnis-Puffer werden übertragen statt kopiert.
 */
import { parentPort } from "node:worker_threads";
import { resultBuffers, runDormantTask, type DormantTask } from "./livedormant.ts";

parentPort!.on("message", (m: { id: number; task: DormantTask }) => {
  try {
    const result = runDormantTask(m.task);
    parentPort!.postMessage({ id: m.id, result }, resultBuffers(result));
  } catch (e) {
    parentPort!.postMessage({ id: m.id, error: (e as Error).message ?? String(e) });
  }
});
