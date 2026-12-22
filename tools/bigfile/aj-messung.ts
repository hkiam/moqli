/**
 * Messung Strang AJ (docs/19, Phase 6): Server-Heap und Dauer der Werkzeuge, die bis Strang AJ das ganze Dokument
 * lasen – Vorschlag ohne Annehmen, Vorschau und Bild zu einem Änderungssatz, `get_dump` erster Abschnitt der ganzen
 * Datei, `get_link`, `get_file_outline` mit Seite, `set_status`. Server im Prozess (Fastify-Inject, Datenbank im
 * Speicher), Ablauf wie agenten-messung.ts: jeder Schritt startet mit entladenem Live-Stand.
 *
 *   node --expose-gc --max-old-space-size=8192 --import tsx tools/bigfile/aj-messung.ts [knoten] [--alle]
 *
 * `--alle` liest zusätzlich alle Abschnitte des Dumps der ganzen Datei (5000 je Abschnitt).
 */
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { multipartBody, setup, testApp, type Client } from "../../apps/server/test/helpers.ts";
import { loadConfig } from "../../apps/server/src/config.ts";
import { clearDumpEntries } from "../../apps/server/src/dumpqueries.ts";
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
  live.documentPaged = (l: unknown) => { calls.document++; return documentPaged(l); };
}
const ok = async <R extends { statusCode: number; body: string }>(p: Promise<R>, what: string): Promise<R> => {
  const r = await p;
  if (r.statusCode >= 300) throw new Error(`${what}: ${r.statusCode} ${r.body.slice(0, 400)}`);
  return r;
};
const q = async (name: string, input: Record<string, unknown>) => ok(c.post(`/api/q/${name}`, { fileId, ...input }), name);

let fileId = "";
const fresh = async () => { t.services.docs.evict(fileId); await t.services.live.unload(fileId); await live.snapshotsSettled?.(); clearDumpEntries(); };
const rows: { schritt: string; spitze: number; danach: number; document: number; gespeichert: boolean; ms: number }[] = [];
async function step(schritt: string, fn: () => Promise<unknown>) {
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
  const r = { schritt, spitze: Math.round((peak - before) / MB), danach: Math.round((after - before) / MB), document: calls.document - d0, gespeichert, ms };
  rows.push(r);
  console.log(`${schritt.padEnd(52)} Spitze +${String(r.spitze).padStart(5)} MB  danach +${String(r.danach).padStart(4)} MB  document() ${r.document}  gespeicherter Stand ${gespeichert ? "ja" : "nein"}  ${ms} ms`);
}

{
  const bytes = moqliFile(generateBigfile({ nodes: N, seed: 1, name: `AJ ${N}` }));
  const body = multipartBody("aj.moqli", bytes);
  const r = await ok(t.app.inject({ method: "POST", url: `/api/projects/${ctx.projectId}/files`, payload: body.payload, headers: { ...body.headers, cookie: c.cookie } }), "Hochladen");
  fileId = (JSON.parse(r.body) as { id: string }[])[0]!.id;
}
const meta = (await ok(c.get(`/api/files/${fileId}`), "Datei")).json() as { pages: { id: string; name: string; internal: boolean; nodeCount: number }[] };
const start = meta.pages.find((p) => !p.internal && p.nodeCount > 0)!;
await ok(c.get(`/api/files/${fileId}/live/info`), "info");
// Stand wie im Betrieb: geändert (eine Ebene auf der Startseite), damit der Live-Stand seitenweise gilt
const made = (await q("propose_changes", { title: "Messung", apply: true, screenshot: false, ops: [
  { op: "create", ref: "s", type: "frame", parent: start.id, props: { name: "AJ-Screen", width: 375, height: 600, x: 50000, y: 0, fill: "#ffffff" } },
  { op: "create", ref: "t", type: "text", parent: "$s", props: { name: "Titel", text: "Hallo", x: 16, y: 16 } },
] })).json() as { refs: Record<string, string> };
const frame = made.refs.s!, text = made.refs.t!;
console.log(`Datei ${N} Knoten, ${meta.pages.length} Seiten; Startseite „${start.name}“ ${start.nodeCount} Knoten\n`);

let cs = "";
const ops = [{ op: "create", type: "rectangle", parent: frame, props: { name: "Vorschlag", width: 100, height: 40, x: 16, y: 80, fill: "#0055aa" } }];
await step("propose_changes ohne apply (Vorschlag)", async () => {
  cs = ((await q("propose_changes", { title: "Vorschlag", screenshot: false, ops })).json() as { id: string }).id;
});
await step("propose_changes ohne apply mit Bild", async () => { await q("propose_changes", { title: "Vorschlag Bild", screenshot: true, ops }); });
await step("get_change_set (Prüfung gegen den Stand)", async () => { await q("get_change_set", { id: cs }); });
await step("get_screenshot mit changeSetId", async () => { await q("get_screenshot", { nodeId: frame, changeSetId: cs }); });
await step("get_dump ganze Datei, erster Abschnitt (500)", async () => { await q("get_dump", { limit: 500 }); });
if (process.argv.includes("--alle")) await step("get_dump ganze Datei, alle Abschnitte (5000)", async () => {
  let cursor: string | null = null, n = 0;
  do { const r = (await q("get_dump", { limit: 5000, ...(cursor ? { cursor } : {}) })).json() as { nextCursor: string | null }; cursor = r.nextCursor; n++; } while (cursor);
  console.log(`  ${n} Abschnitte`);
});
await step("get_link (Ebene)", async () => { await q("get_link", { nodeId: text }); });
await step("get_file_outline (Startseite)", async () => { await q("get_file_outline", { pageId: start.id, depth: 2 }); });
await step("set_status (Ebene)", async () => { await q("set_status", { status: "misst", nodeId: text }); });

console.log("\n| Schritt | Spitze | danach | document() | gespeicherter Stand geladen | ms |");
console.log("|---|---:|---:|---:|---|---:|");
for (const r of rows) console.log(`| ${r.schritt} | +${r.spitze} MB | +${r.danach} MB | ${r.document} | ${r.gespeichert ? "ja" : "nein"} | ${r.ms} |`);
await t.close();
process.exit(0);
