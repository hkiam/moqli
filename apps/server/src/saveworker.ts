/**
 * Worker-Thread zum Speichern einer Version (savecompute.ts, Strang AF): nimmt Auftrag und Knoten-Portionen an,
 * lässt Blobs beim Hauptthread lesen und schickt das Ergebnis (gepackte Blobs übertragen statt kopiert) zurück.
 */
import { parentPort } from "node:worker_threads";
import { computeSave, type SaveBlob, type SaveFromWorker, type SaveJob, type SaveResult, type SaveToWorker } from "./savecompute.ts";

const port = parentPort!;
let job: SaveJob | undefined;
let seq = 0;
const waiting = new Map<number, { res: (v: Uint8Array | undefined) => void; rej: (e: Error) => void }>();
const io = {
  get(name: SaveBlob): Promise<Uint8Array | undefined> {
    const id = ++seq;
    return new Promise((res, rej) => { waiting.set(id, { res, rej }); port.postMessage({ t: "io", id, name } satisfies SaveFromWorker); });
  },
};

/** Puffer, die dem Ergebnis allein gehören (Node-Buffer aus dem gemeinsamen Pool werden kopiert) */
function buffers(r: SaveResult): ArrayBuffer[] {
  const out = new Set<ArrayBuffer>();
  const add = (u: Uint8Array | undefined) => { if (u && u.byteOffset === 0 && u.byteLength === u.buffer.byteLength) out.add(u.buffer as ArrayBuffer); };
  add(r.digestGz); add(r.baseDigestGz); add(r.v1?.fullGz); add(r.v1?.clientGz); add(r.v2?.manifestGz);
  for (const b of r.v2?.blobs ?? []) add(b.gz);
  return [...out];
}

port.on("message", (m: SaveToWorker) => {
  if (m.t === "job") { job = m.job; return; }
  if (m.t === "chunk") { const e = job!.edited; const p = e.kind === "live-parts" ? e.pages[m.page] : undefined; if (p?.kind === "nodes") p.chunks.push(m.nodes); return; }
  if (m.t === "io") {
    const w = waiting.get(m.id);
    waiting.delete(m.id);
    if (m.error !== undefined) w?.rej(new Error(m.error)); else w?.res(m.data);
    return;
  }
  computeSave(job!, io).then(
    (result) => port.postMessage({ t: "done", result } satisfies SaveFromWorker, buffers(result)),
    (e: unknown) => port.postMessage({ t: "error", message: (e as Error).message } satisfies SaveFromWorker),
  );
});
