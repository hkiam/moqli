/**
 * Messung Strang G (ADR 0007 Option G, docs/19 Phase 5): Server-Heap ruhender Seiten-Docs. Eine Person öffnet und
 * bearbeitet die interne Bibliotheksseite (≈ 70 % der Knoten), bleibt verbunden und tut nichts mehr. Ohne Strang G hält
 * der Server das Seiten-Y.Doc so lange, wie die Verbindung offen ist; mit Strang G legt `sleepIdle` es nach der Ruhezeit
 * schlafen (verdichtet, nur Zustandsvektor + Löschmenge im Speicher), Abgleich-Anfragen kommen ohne Y.Doc aus.
 *
 *   [MOQLI_COMPACT_PAGES=1] node --expose-gc --max-old-space-size=8192 --import tsx tools/bigfile/ruhe-messung.ts [knoten] [seite]
 *
 * `seite`: „bibliothek“ (Standard) oder „spielwiese“ (größte Seite außer der Bibliothek). Server im selben Prozess
 * (Fastify-Inject, Datenbank im Speicher); die Y.Docs des nachgebildeten Browsers werden vor dem Messen freigegeben,
 * damit der Heap nur den Server zeigt. Läuft auch auf dem Stand vor Strang G (dann ohne Ruhen, zum Vergleich).
 *
 * Je Schritt auch die längste Blockade der Ereignisschleife: Maximum aus `perf_hooks.monitorEventLoopDelay`
 * (Auflösung 10 ms, durchgehend aktiv, je Schritt zurückgesetzt) und dem längsten Abstand eines 5-ms-Zeitgebers.
 * Der Zeitgeber ist nötig, weil das Histogramm nach `reset()`/`enable()` den ersten Abstand verwirft – eine Blockade
 * gleich zu Beginn eines Schritts (z. B. ein synchroner Aufbau direkt nach dem Lesen) zeigte es sonst als 11 ms.
 * Server mit Worker-Thread wie im Betrieb (`splitWorker`); die Abgleich-Schritte entpacken die Antwort nicht (sonst
 * zählte die Arbeit des nachgebildeten Browsers mit). Ausnahme: „Seite öffnen“ enthält den Aufbau im Browser.
 */
import { monitorEventLoopDelay } from "node:perf_hooks";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { gunzipSync } from "node:zlib";
import { encodeUpdate, nodesMap, setNodeFields, Y } from "../../packages/model/src/index.ts";
import { multipartBody, setup, testApp, type Client } from "../../apps/server/test/helpers.ts";
import { loadConfig } from "../../apps/server/src/config.ts";
import { generateBigfile, moqliFile } from "./generate.ts";

setFlagsFromString("--expose-gc");
const gc = runInNewContext("gc") as () => void;
const heapMb = () => { gc(); gc(); return Math.round(process.memoryUsage().heapUsed / 1048576); };
const N = Number(process.argv.find((a) => /^\d+$/.test(a)) ?? 100_000);
const WHICH = process.argv.includes("spielwiese") ? "spielwiese" : "bibliothek";

// Ruhezeit nur von Hand (sleepIdle), damit der Zeitgeber die Messung nicht stört
const t = await testApp({ memory: { ...loadConfig({}).memory, pageDocs: "auto", pageIdleSeconds: 3600 } }, { splitWorker: true });
const ctx = await setup(t.app);
const c: Client = ctx.owner;
const live = t.services.live as unknown as { sleepIdle?: (ms: number, fileId?: string) => Promise<number>; stats: typeof t.services.live.stats; settle(id: string): Promise<void>; unload(id: string): Promise<void> };
const hasG = typeof live.sleepIdle === "function";

const rows: { schritt: string; heapMb: number; liveMb: number; seiten: number; ruhend: number; ms: number; blockMs: number }[] = [];
let fileId = "";
const eld = monitorEventLoopDelay({ resolution: 10 });
eld.enable();
const TICK = 5;
let lastTick = performance.now();
const gaps: [number, number][] = [];
setInterval(() => { const now = performance.now(); if (now - lastTick > 3 * TICK) gaps.push([lastTick, now]); lastTick = now; }, TICK).unref();
async function step(schritt: string, fn: () => Promise<unknown>) {
  // die Speicherbereinigung des vorigen Schritts (heapMb) nicht diesem zurechnen
  await new Promise((res) => setTimeout(res, 30));
  eld.reset();
  gaps.length = 0;
  const t0 = performance.now();
  await fn();
  const ms = Math.round(performance.now() - t0);
  // den nach einer Blockade verspäteten Zeitgeber noch erfassen
  await new Promise((res) => setTimeout(res, 50));
  const t1 = performance.now();
  const gap = Math.max(0, ...gaps.filter(([a, b]) => b > t0 && a < t1).map(([a, b]) => b - a - TICK));
  const blockMs = Math.round(Math.max(eld.max / 1e6, gap));
  const f = live.stats().files.find((x) => x.fileId === fileId);
  const r = { schritt, heapMb: heapMb(), liveMb: Math.round((f?.estimatedBytes ?? 0) / 1048576), seiten: f?.paged?.pages ?? 0, ruhend: (f?.paged as { dormant?: number } | undefined)?.dormant ?? 0, ms, blockMs };
  rows.push(r);
  console.log(`${schritt.padEnd(58)} ${String(r.heapMb).padStart(6)} MB  Live ${String(r.liveMb).padStart(5)} MB  Seiten-Docs ${r.seiten}  ruhend ${r.ruhend}  ${ms} ms  Blockade ${blockMs} ms`);
}
const ok = async <R extends { statusCode: number; body: string }>(p: Promise<R>, what: string) => {
  const r = await p;
  if (r.statusCode >= 300) throw new Error(`${what}: ${r.statusCode} ${r.body.slice(0, 300)}`);
  return r;
};

console.log(`Strang G: ruhende Seiten-Docs (${hasG ? "mit" : "ohne"} sleepIdle), ${N} Knoten, Seite ${WHICH}, kompakt ${process.env["MOQLI_COMPACT_PAGES"] ? "ja" : "nein"}`);
await step("Start", async () => {});
let bytes: Uint8Array | undefined = moqliFile(generateBigfile({ nodes: N, seed: 1, name: `Messung ${N}` }));
await step("Hochladen", async () => {
  const body = multipartBody("messung.moqli", bytes!);
  const r = await ok(t.app.inject({ method: "POST", url: `/api/projects/${ctx.projectId}/files`, payload: body.payload, headers: { ...body.headers, cookie: c.cookie } }), "Hochladen");
  fileId = (JSON.parse(r.body) as { id: string }[])[0]!.id;
  bytes = undefined;
});
const meta = JSON.parse((await ok(c.get(`/api/files/${fileId}`), "Datei")).body) as { pages: { id: string; name: string; internal: boolean; nodeCount: number }[] };
const page = WHICH === "bibliothek" ? meta.pages.find((p) => p.internal)! : meta.pages.filter((p) => !p.internal).sort((a, b) => b.nodeCount - a.nodeCount)[0]!;
const docId = `page:${page.id}`;
console.log(`Seite „${page.name}“ mit ${page.nodeCount} Knoten`);

// ---------- Browser nachgebildet ----------
const clientId = "messung-g";
const sse = { write: () => true, writeHead() { return sse; }, end() {}, on() { return sse; } };
t.services.hub.connect(fileId, clientId, { id: ctx.ownerId, name: "Messung" }, sse as never);
const fetchSync = async (id: string, sv: Uint8Array) => {
  const res = await ok(c.req("GET", `/api/files/${fileId}/sync/${encodeURIComponent(id)}?sv=${encodeURIComponent(encodeUpdate(sv))}`) as never, `sync ${id}`) as unknown as { headers: Record<string, string>; rawPayload: Buffer };
  return res.headers["content-encoding"] === "gzip" ? gunzipSync(res.rawPayload) : new Uint8Array(res.rawPayload);
};
/** Abgleich wie oben, Antwort aber nicht entpacken (nur Server-Arbeit messen) */
// (als Datenstrom: Fastify-Inject wandelt die Antwort sonst in eine Zeichenkette – 12 MB ≈ 150 ms, nur im Test)
const fetchRaw = async (id: string, sv: Uint8Array) => {
  const res = await t.app.inject({ method: "GET", url: `/api/files/${fileId}/sync/${encodeURIComponent(id)}?sv=${encodeURIComponent(encodeUpdate(sv))}`, headers: { cookie: c.cookie, "x-moqli-formats": "compact1" }, payloadAsStream: true });
  if (res.statusCode >= 300) throw new Error(`sync ${id}: ${res.statusCode}`);
  for await (const _ of res.stream()) { /* verwerfen */ }
};
let svBefore: Uint8Array = new Uint8Array();
let svAfter: Uint8Array = new Uint8Array();
let next: Uint8Array = new Uint8Array();
await step(`Seite öffnen (Kopf, Seite, Hülle) und ändern`, async () => {
  await ok(c.get(`/api/files/${fileId}/live/info`), "info");
  const head = new Y.Doc();
  Y.applyUpdate(head, await fetchSync("head", Y.encodeStateVector(head)));
  const pd = new Y.Doc();
  Y.applyUpdate(pd, await fetchSync(docId, Y.encodeStateVector(pd)), "remote");
  await ok(c.get(`/api/files/${fileId}/closure/${encodeURIComponent(page.id)}`), "Hülle");
  await ok(c.post(`/api/files/${fileId}/live/subscribe`, { clientId, docs: ["head", docId] }), "subscribe");
  svBefore = Y.encodeStateVector(pd);
  let target = "";
  nodesMap(pd).forEach((m, id) => { if (!target && m.get("parentId") === page.id) target = id; });
  const ups: Uint8Array[] = [];
  pd.on("update", (u: Uint8Array, o: unknown) => { if (o !== "remote") ups.push(u); });
  setNodeFields(pd, target, { name: "Geändert (Messung G)" }, "local");
  await ok(c.post(`/api/files/${fileId}/sync/${encodeURIComponent(docId)}`, { update: encodeUpdate(Y.mergeUpdates(ups.splice(0))), clientId }), "push");
  svAfter = Y.encodeStateVector(pd);
  // die nächste Änderung schon vorbereiten (wird später geschoben), dann die Browser-Docs freigeben
  setNodeFields(pd, target, { name: "Geändert 2 (Messung G)" }, "local");
  next = Y.mergeUpdates(ups.splice(0));
  head.destroy(); pd.destroy();
  await live.settle(fileId);
});
await step("verbunden, nichts passiert (Browser-Docs freigegeben)", async () => {});
await step("Zweiter Client, Seite geladen: voller Stand", () => fetchRaw(docId, new Uint8Array([0])));
await step(hasG ? "Ruhezeit abgelaufen: sleepIdle (verdichten, Y.Doc frei)" : "Ruhezeit abgelaufen (ohne Strang G: nichts)", async () => { await live.sleepIdle?.(0, fileId); });
await step("Wiederverbinden: Abgleich mit aktuellem Zustandsvektor", () => fetchRaw(docId, svAfter));
await step("Zweiter Client: voller Stand", () => fetchRaw(docId, new Uint8Array([0])));
await step("Client mit älterem Stand: Abgleich nachholend", () => fetchRaw(docId, svBefore));
await step("Nächste Änderung schieben (weckt die Seite)", () => ok(c.post(`/api/files/${fileId}/sync/${encodeURIComponent(docId)}`, { update: encodeUpdate(next), clientId }), "push 2"));
await step(hasG ? "Ruhezeit erneut: sleepIdle" : "Ruhezeit erneut (ohne Strang G: nichts)", async () => { await live.sleepIdle?.(0, fileId); });
await step("Neustart (Live-Stand verworfen), Seite neu abgleichen", async () => { await live.unload(fileId); await fetchRaw("head", new Uint8Array([0])); await fetchRaw(docId, new Uint8Array([0])); });
await step("… und Hülle der Seite", () => ok(c.get(`/api/files/${fileId}/closure/${encodeURIComponent(page.id)}`), "Hülle 2"));
await step(hasG ? "… Ruhezeit: sleepIdle" : "… Ruhezeit (ohne Strang G: nichts)", async () => { await live.sleepIdle?.(0, fileId); });

console.log("\n| Schritt | Heap MB | Live geschätzt MB | Seiten-Docs | ruhend | ms | längste Blockade ms |");
console.log("|---|---:|---:|---:|---:|---:|---:|");
for (const r of rows) console.log(`| ${r.schritt} | ${r.heapMb} | ${r.liveMb} | ${r.seiten} | ${r.ruhend} | ${r.ms} | ${r.blockMs} |`);
await t.close();
process.exit(0);
