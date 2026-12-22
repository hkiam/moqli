/**
 * Zeitprofil des Aufteilens (pagesplit.ts) ohne Server: je Nachricht von `splitLive` die Rechenzeit.
 *   node --import tsx apps/server/test/perf/split-profile.ts [knoten]
 */
import { performance } from "node:perf_hooks";
import { generateBigfile } from "../../../../tools/bigfile/generate.ts";
import { clientDocumentGz } from "../../src/documents.ts";
import { gunzipSync } from "node:zlib";
import { ComponentUsageIndex } from "@moqli/model";
import { splitLive, type SplitSource } from "../../src/pagesplit.ts";
import { splitDocument } from "../../src/storagev2.ts";

const n = Number(process.argv[2] ?? 100_000);
const { doc } = generateBigfile({ nodes: n, seed: 1 });
const v2 = splitDocument(doc, { ext: false });
const { gzipSync } = await import("node:zlib");
const pages: Record<string, Uint8Array> = {};
for (const p of v2.pages) pages[p.sha] = gzipSync(p.bytes);
const sources: [string, SplitSource][] = [["v2", { kind: "v2", manifest: v2.manifest, pages }], ["client", { kind: "client", gz: clientDocumentGz(doc) }]];
for (const [name, source] of sources) {
  const t0 = performance.now();
  let last = t0, slowest = { t: "", ms: 0 }, pagesMs = 0;
  for (const m of splitLive({ source, seed: "x" })) {
    const now = performance.now();
    const ms = now - last;
    if (m.t === "page") pagesMs += ms;
    if (ms > slowest.ms) slowest = { t: m.t === "page" ? `page ${(m.encoded / 1048576).toFixed(0)} MB` : m.t, ms };
    if (m.t !== "page") console.log(`${name} ${m.t}: ${ms.toFixed(0)} ms`);
    if (m.t === "index") {
      // was `ensureIndex` später im Hauptthread tut
      const t1 = performance.now();
      const j = JSON.parse(gunzipSync(m.gz).toString("utf8")) as { snapshot: Parameters<typeof ComponentUsageIndex.fromJSON>[0] };
      ComponentUsageIndex.fromJSON(j.snapshot);
      console.log(`${name} Index lesen (Hauptthread, ensureIndex): ${(performance.now() - t1).toFixed(0)} ms, ${(m.gz.length / 1048576).toFixed(1)} MB gz`);
    }
    last = performance.now();
  }
  console.log(`${name}: gesamt ${(performance.now() - t0).toFixed(0)} ms, Seiten ${pagesMs.toFixed(0)} ms, längster Schritt ${slowest.t} ${slowest.ms.toFixed(0)} ms`);
}
