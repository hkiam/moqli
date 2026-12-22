/**
 * Messung: Version aus dem Live-Stand speichern (100k) – Dauer, Blockaden des Hauptthreads und Speicherspitze (RSS des
 * Prozesses samt Speicher-Workern); mit --cpu-prof für ein Profil.
 *
 *   node --max-old-space-size=8192 --import tsx tools/bigfile/speichern-messung.ts [--ohne-worker] [--grosse-seite] [--dateien N]
 *
 * Standard wie der Server (Worker für Import, Aufteilen und Speichern, main.ts `isolateImports`); `--ohne-worker` rechnet
 * alles im Hauptthread (wie Vitest). `--grosse-seite` benennt einen Frame auf der größten Seite um (deren Seiten-Doc ist
 * dann geladen und geändert), sonst den ersten Frame unter einer Seite. `MOQLI_SAVE_WORKER=0` = bisheriger Weg (Strang AF).
 * `--dateien N`: N Dateien gleichzeitig speichern (Grenze der Speicher-Worker, `MOQLI_SAVE_WORKERS`, Standard 2).
 */
import { multipartBody, setup, testApp } from "../../apps/server/test/helpers.ts";
import { loadConfig } from "../../apps/server/src/config.ts";
import { saveRun } from "../../apps/server/src/savecompute.ts";
import { generateBigfile, moqliFile } from "./generate.ts";
const argv = process.argv.slice(2);
const args = new Set(argv);
const nFiles = Math.max(1, Number(argv[argv.indexOf("--dateien") + 1]) || 1);
const t = await testApp({ memory: { ...loadConfig({}).memory, pageDocs: "auto" } }, args.has("--ohne-worker") ? {} : { isolateImports: true });
const ctx = await setup(t.app); const c = ctx.owner;
const bytes = moqliFile(generateBigfile({ nodes: 100000, seed: 1, name: "P" }));
const fileIds: string[] = [];
for (let i = 0; i < nFiles; i++) {
  const body = multipartBody(`p${i}.moqli`, bytes);
  const up = await t.app.inject({ method: "POST", url: `/api/projects/${ctx.projectId}/files`, payload: body.payload, headers: { ...body.headers, cookie: c.cookie } });
  const fileId = (JSON.parse(up.body) as { id: string }[])[0]!.id;
  fileIds.push(fileId);
  await c.get(`/api/files/${fileId}/live/info`);
  const doc = (await t.services.live.document(fileId)).doc;
  const isPage = (id: string | null | undefined) => doc.nodes[id ?? ""]?.type === "page";
  let pageId: string | undefined;
  if (args.has("--grosse-seite")) {
    const count = new Map<string, number>();
    for (const n of Object.values(doc.nodes)) { let p = n.parentId; while (p && !isPage(p)) p = doc.nodes[p]?.parentId ?? null; if (p) count.set(p, (count.get(p) ?? 0) + 1); }
    pageId = [...count].sort((a, b) => b[1] - a[1])[0]![0];
  }
  const frame = Object.values(doc.nodes).find((n) => (pageId ? n.parentId === pageId : n.type === "frame" && isPage(n.parentId)))!;
  console.log("Umbenannt auf Seite", frame.parentId, doc.nodes[frame.parentId!]?.name);
  await c.post(`/api/files/${fileId}/live/ops`, { op: "set-fields", nodes: [{ id: frame.id, set: { name: "U" } }] });
}
const mb = (b: number) => Math.round(b / 1048576);
(globalThis as { gc?: () => void }).gc?.();
const rss0 = process.memoryUsage().rss;
let rssPeak = rss0;
// Blockaden des Hauptthreads und Speicherspitze protokollieren
let last = performance.now(); const blocks: number[] = []; const at: string[] = [];
const iv = setInterval(() => {
  const n = performance.now();
  if (n - last > 100) { if (n - last > 150) blocks.push(Math.round(n - last)); at.push(`${Math.round(n - last)} ms bei ${Math.round(last - t0)} ms`); }
  last = n;
  rssPeak = Math.max(rssPeak, process.memoryUsage().rss);
}, 20);
console.log("SAVE_START", Date.now(), "Dateien", nFiles, "Speicher-Worker höchstens", saveRun.max);
const t0 = performance.now();
const times = await Promise.all(fileIds.map(async (id) => {
  const r = await c.post(`/api/files/${id}/versions/live`, { label: "x" });
  if (r.statusCode !== 201) console.log("Fehler", r.statusCode, r.body);
  return Math.round(performance.now() - t0);
}));
console.log("SAVE_END", Date.now(), Math.round(performance.now() - t0), "je Datei fertig nach", JSON.stringify(times), "Blockaden", JSON.stringify(blocks), "längste", Math.max(0, ...blocks));
console.log("RSS vorher", mb(rss0), "MB, Spitze", mb(rssPeak), "MB, Zuwachs", mb(rssPeak - rss0), "MB; gleichzeitige Speicher-Worker (Spitze)", saveRun.peak);
if (at.length) console.log("Blockaden über 100 ms:", at.join("; "));
clearInterval(iv);
await t.app.close(); process.exit(0);
