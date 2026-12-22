/**
 * Messung erstes Öffnen einer großen Datei im seitenweisen Modus (docs/19 Phase 3, Strang L):
 *
 *   node --expose-gc --import tsx apps/server/test/perf/split-bench.ts [knoten] [--inline] [--wdh n]
 *
 * Legt einen synthetischen Testkörper (tools/bigfile/generate.ts, Seed 1) als .moqli an und misst serverseitig:
 *   - „bereit“: `GET /live/info` (Laden und Aufteilen in Kopf + Seiten-Y.Docs),
 *   - „erste Darstellung“: danach Kopf, erste Seite und deren Hülle (`sync/head`, `sync/page:<id>`, `closure/<id>`),
 *     wie der Browser beim Bearbeiten,
 *   - längste Blockade der Ereignisschleife (`monitorEventLoopDelay`, Auflösung 10 ms, und größte Lücke eines
 *     5-ms-Takts), Heap-Spitze des Hauptthreads (Abtastung im 5-ms-Takt) und RSS-Spitze (mit Worker),
 *   - danach die Hülle einer zweiten Seite (lädt die Bibliotheksseite als Seiten-Doc im Hauptthread).
 * `MOQLI_SPLIT_WORKERS` (Standard 2) setzt die Zahl der Worker.
 * `--inline` rechnet im Hauptthread (wie vor Strang L). `MOQLI_STORAGE_V1_COMPAT=0` misst die Ablage ohne v1-Kopie.
 */
import { monitorEventLoopDelay, performance } from "node:perf_hooks";
import { generateBigfile, moqliFile } from "../../../../tools/bigfile/generate.ts";
import { importMoqli } from "../../src/moqli-file.ts";
import { setup, testApp } from "../helpers.ts";

const args = process.argv.slice(2);
const n = Number(args.find((a) => /^\d+$/.test(a)) ?? 30_000);
const inline = args.includes("--inline");
const reps = args.includes("--wdh") ? Number(args[args.indexOf("--wdh") + 1]) : 1;
const gc = (globalThis as { gc?: () => void }).gc;
const MB = (b: number) => Math.round(b / 1048576);

const t = await testApp({}, { splitWorker: !inline });
const ctx = await setup(t.app);
const big = generateBigfile({ nodes: n, seed: 1 });
const bytes = moqliFile(big);
console.log(`Knoten: ${Object.keys(big.doc.nodes).length}, .moqli ${MB(bytes.length)} MB, ${inline ? "Hauptthread" : "Worker"}, v1-Kopie ${t.services.files.v1Compat ? "ja" : "nein"}`);

for (let r = 0; r < reps; r++) {
  const meta = await importMoqli(t.services.db, t.services.files, ctx.projectId, ctx.ownerId, bytes, `Bench ${r}`);
  gc?.(); gc?.();
  const base = process.memoryUsage();
  let heapMax = base.heapUsed, rssMax = base.rss, gapMax = 0, last = performance.now();
  const tick = setInterval(() => {
    const now = performance.now();
    gapMax = Math.max(gapMax, now - last);
    last = now;
    const m = process.memoryUsage();
    heapMax = Math.max(heapMax, m.heapUsed);
    rssMax = Math.max(rssMax, m.rss);
  }, 5);
  const h = monitorEventLoopDelay({ resolution: 10 });
  h.enable();
  const t0 = performance.now();
  const info = await ctx.owner.get(`/api/files/${meta.id}/live/info`);
  if (info.statusCode !== 200) throw new Error(info.body);
  const ready = performance.now() - t0;
  const pages = (info.json() as { pages: { id: string; internal: boolean }[] }).pages;
  const first = pages.find((p) => !p.internal) ?? pages[0]!;
  const [hs, ps, cl] = await Promise.all([
    ctx.owner.get(`/api/files/${meta.id}/sync/head`),
    ctx.owner.get(`/api/files/${meta.id}/sync/${encodeURIComponent(`page:${first.id}`)}`),
    ctx.owner.get(`/api/files/${meta.id}/closure/${encodeURIComponent(first.id)}`),
  ]);
  for (const x of [hs, ps, cl]) if (x.statusCode !== 200) throw new Error(x.body);
  const shown = performance.now() - t0;
  const blockOpen = Math.max(h.max / 1e6, gapMax);
  const heapOpen = heapMax, rssOpen = rssMax;
  // danach (nicht Teil des ersten Öffnens): Hülle einer zweiten Seite – lädt die Bibliotheksseite im Hauptthread
  h.reset(); gapMax = 0; last = performance.now();
  const second = pages.filter((p) => !p.internal)[1];
  const t2 = performance.now();
  if (second) await ctx.owner.get(`/api/files/${meta.id}/closure/${encodeURIComponent(second.id)}`);
  const secondMs = performance.now() - t2;
  const blockSecond = Math.max(h.max / 1e6, gapMax);
  h.disable();
  clearInterval(tick);
  console.log(JSON.stringify({
    knoten: n, modus: inline ? "inline" : "worker", bereitMs: Math.round(ready), ersteDarstellungMs: Math.round(shown),
    blockadeMaxMs: Math.round(blockOpen),
    heapSpitzeMb: MB(heapOpen - base.heapUsed), rssSpitzeMb: MB(rssOpen - base.rss), huelleKnoten: (cl.json() as { nodes: unknown[] }).nodes.length,
    zweiteSeiteHuelleMs: Math.round(secondMs), zweiteSeiteBlockadeMs: Math.round(blockSecond),
  }));
  await t.services.live.unload(meta.id);
}
await t.close();
