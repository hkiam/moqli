/**
 * Messung des Live-Spiegels beim Bearbeiten (docs/19, Phase 1.4): Einzeländerungen über den `DocMirror` an einer
 * synthetischen großen Datei; Zeit je Änderung (Yjs-Transaktion + Spiegel), dazu der Kindindex wie im Editor.
 *   npx tsx packages/model/test/perf/mirror-bench.ts [knoten] [änderungen]
 */
import { performance } from "node:perf_hooks";
import { DocMirror, setNodeFields, toYDoc } from "../../src/index.ts";
import { bigDocument } from "./bigdoc.ts";

const n = Number(process.argv[2] ?? 100_000);
const edits = Number(process.argv[3] ?? 1000);
const { doc } = bigDocument({ target: n });
const ids = Object.keys(doc.nodes).filter((id) => doc.nodes[id]!.type !== "document" && doc.nodes[id]!.type !== "page");
const ydoc = toYDoc(doc);
const mirror = new DocMirror(ydoc);
console.log(`Knoten: ${Object.keys(doc.nodes).length}, Änderungen: ${edits}`);

const times: number[] = [];
let prev = mirror.doc;
for (let i = 0; i < edits; i++) {
  const id = ids[(i * 7919) % ids.length]!;
  const t0 = performance.now();
  setNodeFields(ydoc, id, { name: `Ebene ${i}` }, "local");
  times.push(performance.now() - t0);
  // wie der Editor: vorherigen Stand lesen (dirtyTops, Kindindex)
  if (prev.nodes[id]?.name === `Ebene ${i}`) throw new Error("Vorgänger sieht die neue Änderung");
  prev = mirror.doc;
  // eigene Aufgabe je Änderung wie im Browser (WeakRefs der Herkunft halten ihr Ziel sonst bis zum Ende der Aufgabe)
  await new Promise((r) => setImmediate(r));
}
times.sort((a, b) => a - b);
const sum = times.reduce((a, b) => a + b, 0);
console.log(`Spiegel je Änderung: Mittel ${(sum / edits).toFixed(3)} ms, Median ${times[edits >> 1]!.toFixed(3)} ms, p95 ${times[Math.floor(edits * 0.95)]!.toFixed(3)} ms`);
