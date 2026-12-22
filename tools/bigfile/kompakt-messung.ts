/**
 * Messung Strang R (docs/19 Phase 5, ADR 0007): Server-Heap und Zeiten mit Seiten-Docs im bisherigen bzw. kompakten
 * Knotenformat – Ablauf „große Datei gemeinsam bearbeiten, auch auf der Bibliotheksseite“. Server im Prozess
 * (Fastify-Inject, Datenbank im Speicher). Die nachgebildeten Browser-Docs werden nach jedem Schritt freigegeben, der
 * Heap zeigt also nur den Server.
 *
 *   node --expose-gc --max-old-space-size=12000 --import tsx tools/bigfile/kompakt-messung.ts [knoten]          (kompakt, Standard)
 *   MOQLI_COMPACT_PAGES=0 node --expose-gc --max-old-space-size=12000 --import tsx tools/bigfile/kompakt-messung.ts  (bisher)
 */
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { gunzipSync } from "node:zlib";
import { encodeUpdate, isCompactDoc, readYNode, setNodeFields, Y } from "../../packages/model/src/index.ts";
import { multipartBody, setup, testApp, type Client } from "../../apps/server/test/helpers.ts";
import { loadConfig } from "../../apps/server/src/config.ts";
import { generateBigfile, moqliFile } from "./generate.ts";

setFlagsFromString("--expose-gc");
const gc = runInNewContext("gc") as () => void;
const heapMb = () => { gc(); gc(); return Math.round(process.memoryUsage().heapUsed / 1048576); };
const N = Number(process.argv.find((a) => /^\d+$/.test(a)) ?? 100_000);
// Standard seit Strang Z: kompakt; MOQLI_COMPACT_PAGES=0 misst das bisherige Format
const MODE = /^(0|false|no|nein|off|aus)$/i.test(process.env["MOQLI_COMPACT_PAGES"] ?? "") ? "bisher" : "kompakt";

const t = await testApp({ memory: { ...loadConfig({}).memory, pageDocs: "auto" } });
const ctx = await setup(t.app);
const c: Client = ctx.owner;
const live = t.services.live;
let fileId = "";
const rows: { schritt: string; heapMb: number; liveMb: number; seiten: number; ms: number }[] = [];
async function step(schritt: string, fn: () => Promise<unknown>) {
  const t0 = performance.now();
  await fn();
  const ms = Math.round(performance.now() - t0);
  const f = live.stats().files.find((x) => x.fileId === fileId);
  const r = { schritt, heapMb: heapMb(), liveMb: Math.round((f?.estimatedBytes ?? 0) / 1048576), seiten: f?.paged?.pages ?? 0, ms };
  rows.push(r);
  console.log(`${schritt.padEnd(52)} ${String(r.heapMb).padStart(6)} MB  Seiten-Docs ${String(r.seiten).padStart(3)}  ${ms} ms`);
}
const ok = async (p: Promise<{ statusCode: number; body: string }>, what: string) => {
  const r = await p;
  if (r.statusCode >= 300) throw new Error(`${what}: ${r.statusCode} ${r.body.slice(0, 300)}`);
  return r;
};
const pull = async (docId: string) => {
  const d = new Y.Doc();
  const res = await ok(c.req("GET", `/api/files/${fileId}/sync/${encodeURIComponent(docId)}?sv=${encodeURIComponent(encodeUpdate(Y.encodeStateVector(d)))}`) as never, `sync ${docId}`) as unknown as { headers: Record<string, string>; rawPayload: Buffer };
  Y.applyUpdate(d, res.headers["content-encoding"] === "gzip" ? gunzipSync(res.rawPayload) : res.rawPayload, "remote");
  return d;
};
/** Änderung an einem Knoten der Seite schieben (Client-Doc wird danach freigegeben) */
const edit = async (pageId: string, pick: (m: Y.Map<unknown>, id: string) => boolean, fields: Record<string, unknown>) => {
  const d = await pull(`page:${pageId}`);
  let target = "";
  d.getMap<Y.Map<unknown>>("nodes").forEach((m, id) => { if (!target && pick(m, id)) target = id; });
  const sv = Y.encodeStateVector(d);
  setNodeFields(d, target, fields, "local");
  await ok(c.post(`/api/files/${fileId}/sync/${encodeURIComponent(`page:${pageId}`)}`, { update: encodeUpdate(Y.encodeStateAsUpdate(d, sv)), clientId }), "push");
  d.destroy();
  return target;
};
const clientId = "messung-r";

console.log(`Format der Seiten-Docs: ${MODE}`);
await step("Start (leerer Server)", async () => {});
let bytes: Uint8Array | undefined = moqliFile(generateBigfile({ nodes: N, seed: 1, name: `Messung ${N}` }));
await step(`Hochladen (.moqli ${Math.round(bytes.length / 1048576)} MB)`, async () => {
  const body = multipartBody("messung.moqli", bytes!);
  const r = await ok(t.app.inject({ method: "POST", url: `/api/projects/${ctx.projectId}/files`, payload: body.payload, headers: { ...body.headers, cookie: c.cookie } }), "Hochladen");
  fileId = (JSON.parse(r.body) as { id: string }[])[0]!.id;
  bytes = undefined;
});
const meta = JSON.parse((await ok(c.get(`/api/files/${fileId}`), "Datei")).body) as { pages: { id: string; name: string; internal: boolean; nodeCount: number }[] };
const start = meta.pages.find((p) => !p.internal && p.nodeCount > 0)!;
const play = meta.pages.find((p) => p.name === "Spielwiese")!;
const lib = meta.pages.find((p) => p.internal)!;
const sse = { write: () => true, writeHead() { return sse; }, end() {}, on() { return sse; } };
t.services.hub.connect(fileId, clientId, { id: ctx.ownerId, name: "Messung" }, sse as never);
const subscribe = (pages: string[]) => ok(c.post(`/api/files/${fileId}/live/subscribe`, { clientId, docs: ["head", ...pages.map((p) => `page:${p}`)] }), "subscribe");

await step("Bearbeiten beginnen (info, Kopf, Startseite, Hülle)", async () => {
  await ok(c.get(`/api/files/${fileId}/live/info`), "info");
  (await pull("head")).destroy();
  const d = await pull(`page:${start.id}`);
  if (isCompactDoc(d) !== (MODE === "kompakt")) throw new Error("Format passt nicht zum Schalter");
  d.destroy();
  await ok(c.get(`/api/files/${fileId}/closure/${encodeURIComponent(start.id)}`), "Hülle");
  await subscribe([start.id]);
});
await step(`„Spielwiese“ öffnen (${play.nodeCount} Knoten, abonniert)`, async () => {
  (await pull(`page:${play.id}`)).destroy();
  await ok(c.get(`/api/files/${fileId}/closure/${encodeURIComponent(play.id)}`), "Hülle 2");
  await subscribe([start.id, play.id]);
});
await step("Änderung auf der Spielwiese schieben", () => edit(play.id, (m) => m.get("parentId") === play.id, { name: "Geändert (Messung)", opacity: 0.5 }));
await step(`Bibliotheksseite öffnen (${lib.nodeCount} Knoten, abonniert)`, async () => {
  (await pull(`page:${lib.id}`)).destroy();
  await subscribe([start.id, play.id, lib.id]);
});
let t0 = 0;
await step("Komponente auf der Bibliotheksseite ändern (Push)", async () => {
  t0 = performance.now();
  await edit(lib.id, (m, id) => readYNode(m).type === "component" && !!id, { fills: [{ type: "solid", color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: "normal" }] });
});
await step("… Nachziehen über alle Seiten abgewartet", async () => { await live.settle(fileId); console.log(`  (Push bis fertig nachgezogen: ${Math.round(performance.now() - t0)} ms)`); });
// Strang Z: zweite Änderung derselben Seite (mit MOQLI_READ_MEMO=1: trifft sie den Merkspeicher?)
await step("Komponente erneut ändern + Nachziehen (liest die Seite erneut)", async () => {
  await edit(lib.id, (m, id) => readYNode(m).type === "component" && !!id, { opacity: 0.9 });
  await live.settle(fileId);
});
await step("Version speichern", () => ok(c.post(`/api/files/${fileId}/versions/live`, { label: "Messung" }), "Version"));
t.services.hub.disconnect(fileId);
await step("Live-Stand verworfen", () => live.unload(fileId));

console.log(`\n| Schritt (${MODE}) | Heap MB | Seiten-Docs | ms |`);
console.log("|---|---:|---:|---:|");
for (const r of rows) console.log(`| ${r.schritt} | ${r.heapMb} | ${r.seiten} | ${r.ms} |`);
await t.close();
process.exit(0);
