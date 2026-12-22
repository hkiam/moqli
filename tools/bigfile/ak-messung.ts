/**
 * Messung Strang AK (docs/19, Phase 6): Server-Heap und Dauer der Abfragen über alle Seiten – `list_styles`,
 * `export_tokens`, `list_components`, `search_nodes`, `get_file_outline` ohne Seite, `lint_file` der ganzen Datei,
 * `list_specs`/`get_spec`, Abdeckung des Designsets. Server im Prozess (Fastify-Inject, Datenbank im Speicher), Ablauf
 * wie aj-messung.ts: jeder Schritt startet mit entladenem Live-Stand und ohne gespeicherten Stand im Zwischenspeicher.
 * Gemessen wird zweimal: gespeicherter Stand (ohne Live-Änderungen) und geänderter Live-Stand.
 *
 *   node --expose-gc --max-old-space-size=8192 --import tsx tools/bigfile/ak-messung.ts [knoten] [--nur-geaendert] [--gemerkt]
 *     [--schritt=<Teil des Namens>]
 *
 * Ohne `--gemerkt` startet jeder Schritt ohne gemerkte Ergebnisse je Seite (erster Aufruf nach dem Start).
 */
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { multipartBody, setup, testApp, type Client } from "../../apps/server/test/helpers.ts";
import { loadConfig } from "../../apps/server/src/config.ts";
import { clearDumpEntries } from "../../apps/server/src/dumpqueries.ts";
import { clearFileIndex } from "../../apps/server/src/fileindex.ts";
import { clearPackageCaches } from "../../apps/server/src/pagepackage.ts";
import { clearStoredResults } from "../../apps/server/src/livepages.ts";
import { generateBigfile, moqliFile } from "./generate.ts";

setFlagsFromString("--expose-gc");
const gc = runInNewContext("gc") as () => void;
const MB = 1048576;
const heap = () => process.memoryUsage().heapUsed;
const heapGc = () => { gc(); gc(); return heap(); };
const N = Number(process.argv.find((a) => /^\d+$/.test(a)) ?? 100_000);

const t = await testApp({ memory: { ...loadConfig({}).memory, pageDocs: "auto" } });
const ctx = await setup(t.app);
const c: Client = ctx.owner;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const live = t.services.live as any;
const calls = { document: 0 };
{
  const documentPaged = live.documentPaged.bind(live);
  live.documentPaged = (l: unknown, s?: boolean) => { calls.document++; return documentPaged(l, s); };
}
const ok = async <R extends { statusCode: number; body: string }>(p: Promise<R>, what: string): Promise<R> => {
  const r = await p;
  if (r.statusCode >= 300) throw new Error(`${what}: ${r.statusCode} ${r.body.slice(0, 400)}`);
  return r;
};
const q = async (name: string, input: Record<string, unknown>) => ok(c.post(`/api/q/${name}`, { fileId, ...input }), name);

let fileId = "";
const fresh = async () => {
  t.services.docs.evict(fileId); await t.services.live.unload(fileId); await live.snapshotsSettled?.();
  clearDumpEntries(); clearFileIndex(); clearPackageCaches();
  // erster Aufruf: ohne gemerkte Ergebnisse je Seite (mit --gemerkt: wie im Betrieb nach früheren Abfragen)
  if (!process.argv.includes("--gemerkt")) clearStoredResults();
};
const rows: { stand: string; schritt: string; spitze: number; danach: number; document: number; gespeichert: boolean; ms: number }[] = [];
const only = process.argv.find((a) => a.startsWith("--schritt="))?.slice(10);
async function step(stand: string, schritt: string, fn: () => Promise<unknown>) {
  if (only && !schritt.includes(only)) return;
  await fresh();
  const before = heapGc();
  const d0 = calls.document;
  let peak = before;
  const timer = setInterval(() => { const h = heap(); if (h > peak) peak = h; }, 1);
  const t0 = performance.now();
  try { await fn(); } finally { clearInterval(timer); }
  const ms = Math.round(performance.now() - t0);
  peak = Math.max(peak, heap());
  const gespeichert = !!t.services.docs.peekSettled(fileId);
  const after = heapGc();
  const r = { stand, schritt, spitze: Math.round((peak - before) / MB), danach: Math.round((after - before) / MB), document: calls.document - d0, gespeichert, ms };
  rows.push(r);
  console.log(`${stand.padEnd(10)} ${schritt.padEnd(44)} Spitze +${String(r.spitze).padStart(5)} MB  danach +${String(r.danach).padStart(4)} MB  document() ${r.document}  gespeicherter Stand ${gespeichert ? "ja" : "nein"}  ${ms} ms`);
}

{
  const bytes = moqliFile(generateBigfile({ nodes: N, seed: 1, name: `AK ${N}` }));
  const body = multipartBody("ak.moqli", bytes);
  const r = await ok(t.app.inject({ method: "POST", url: `/api/projects/${ctx.projectId}/files`, payload: body.payload, headers: { ...body.headers, cookie: c.cookie } }), "Hochladen");
  fileId = (JSON.parse(r.body) as { id: string }[])[0]!.id;
}
const meta = (await ok(c.get(`/api/files/${fileId}`), "Datei")).json() as { pages: { id: string; name: string; internal: boolean; nodeCount: number }[] };
const start = meta.pages.find((p) => !p.internal && p.nodeCount > 0)!;
await ok(c.get(`/api/files/${fileId}/live/info`), "info");
console.log(`Datei ${N} Knoten, ${meta.pages.length} Seiten; Startseite „${start.name}“ ${start.nodeCount} Knoten\n`);
const comp = ((await q("list_components", { limit: 1 })).json() as { name: string }[])[0]?.name.split(/[ /=]/)[0] ?? "Knopf";

async function all(stand: string) {
  await step(stand, "list_styles", () => q("list_styles", {}));
  await step(stand, "export_tokens (css)", () => q("export_tokens", {}));
  await step(stand, "list_components", () => q("list_components", {}));
  await step(stand, `list_components detail „${comp}“`, () => q("list_components", { query: comp, detail: true }));
  await step(stand, "search_nodes „Titel“", () => q("search_nodes", { query: "Titel" }));
  await step(stand, "search_nodes mit includeInstances", () => q("search_nodes", { query: "Titel", includeInstances: true }));
  await step(stand, "get_file_outline (ganze Datei, Tiefe 2)", () => q("get_file_outline", { depth: 2 }));
  await step(stand, "lint_file (ganze Datei)", () => q("lint_file", {}));
  await step(stand, "list_specs", () => q("list_specs", {}));
  await step(stand, "get_spec", () => q("get_spec", {}));
  await step(stand, "Abdeckung (/coverage)", () => ok(c.get(`/api/files/${fileId}/coverage`), "coverage"));
}

// Spec anlegen (gehört zum gespeicherten Stand), dann Version speichern
await q("update_spec", { markdown: "# Messung\n\n- [ ] Aufgabe", pageId: start.id, apply: true });
await ok(c.post(`/api/files/${fileId}/versions/live`, { label: "Messung" }), "Version");
if (!process.argv.includes("--nur-geaendert")) await all("gespeichert");
// geänderter Stand (eine Ebene auf der Startseite)
await q("propose_changes", { title: "Messung", apply: true, screenshot: false, ops: [
  { op: "create", ref: "s", type: "frame", parent: start.id, props: { name: "AK-Screen", width: 375, height: 600, x: 50000, y: 0, fill: "#ffffff" } },
  { op: "create", ref: "t", type: "text", parent: "$s", props: { name: "Titel", text: "Hallo", x: 16, y: 16 } },
] });
await all("geändert");

console.log("\n| Stand | Schritt | Spitze | danach | document() | gespeicherter Stand geladen | ms |");
console.log("|---|---|---:|---:|---:|---|---:|");
for (const r of rows) console.log(`| ${r.stand} | ${r.schritt} | +${r.spitze} MB | +${r.danach} MB | ${r.document} | ${r.gespeichert ? "ja" : "nein"} | ${r.ms} |`);
await t.close();
process.exit(0);
