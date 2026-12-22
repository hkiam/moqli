/**
 * Messung: Dauer beim Aktivieren des Bearbeitens einer großen Datei (seitenweise), je Anfrage in der Reihenfolge des
 * Browsers (LiveSession): live/info → sync/head → subscribe → closure + live/view → sync/page → index/patterns.
 * Drei Durchgänge: erster Start (Aufteilen), nach Entladen wie bei einem Neustart (kalt), ein zweiter Tab (warm).
 *
 *   node --max-old-space-size=8192 --import tsx tools/bigfile/bearbeiten-start-messung.ts [knoten] [alt] [worker]
 *
 * `worker`: wie der Server mit Worker-Threads (Import, Aufteilen, Speichern; main.ts `isolateImports`).
 */
import { gunzipSync } from "node:zlib";
import { encodeUpdate, Y } from "../../packages/model/src/index.ts";
import { multipartBody, setup, testApp, type Client } from "../../apps/server/test/helpers.ts";
import { loadConfig } from "../../apps/server/src/config.ts";
import { generateBigfile, moqliFile } from "./generate.ts";

const N = Number(process.argv.find((a) => /^\d+$/.test(a)) ?? 100_000);
// „alt“: Live-Stand zuerst im bisherigen Knotenformat anlegen, dann mit dem kompakten Standard laden (wie nach dem Deploy)
const ALT = process.argv.includes("alt");
const t = await testApp({ memory: { ...loadConfig({}).memory, pageDocs: "auto", ...(ALT ? { compactPages: false } : {}) } }, process.argv.includes("worker") ? { isolateImports: true } : {});
const ctx = await setup(t.app);
const c: Client = ctx.owner;

const ok = async <T extends { statusCode: number; body: string }>(p: Promise<T>, what: string) => {
  const r = await p;
  if (r.statusCode >= 300 && r.statusCode !== 304) throw new Error(`${what}: ${r.statusCode} ${r.body.slice(0, 300)}`);
  return r;
};
const timed = async (label: string, fn: () => Promise<unknown>) => {
  const t0 = performance.now();
  await fn();
  const ms = Math.round(performance.now() - t0);
  console.log(`  ${label.padEnd(34)} ${String(ms).padStart(7)} ms`);
  return ms;
};

let bytes: Uint8Array | undefined = moqliFile(generateBigfile({ nodes: N, seed: 1, name: `Messung ${N}` }));
const body = multipartBody("messung.moqli", bytes);
bytes = undefined;
const up = await ok(t.app.inject({ method: "POST", url: `/api/projects/${ctx.projectId}/files`, payload: body.payload, headers: { ...body.headers, cookie: c.cookie } }), "Hochladen");
const fileId = (JSON.parse(up.body) as { id: string }[])[0]!.id;
const meta = JSON.parse((await ok(c.get(`/api/files/${fileId}`), "Datei")).body) as { pages: { id: string; internal: boolean; nodeCount: number }[] };
const start = meta.pages.find((p) => !p.internal && p.nodeCount > 0)!;
console.log(`Datei mit ${N} Knoten, Startseite ${start.id} (${start.nodeCount} Ebenen)`);
// „vorbereitet“: wie im Betrieb die Vorbereitung im Hintergrund nach dem Hochladen abwarten (livePrepare, Strang AE)
if (process.argv.includes("vorbereitet")) {
  const p0 = performance.now();
  await t.services.live.prepared();
  console.log(`(im Hintergrund vorbereitet in ${Math.round(performance.now() - p0)} ms, Live-Stand danach ${t.services.live.stats().files.some((f) => f.fileId === fileId) ? "geladen" : "entladen"})`);
}

const sync = async (docId: string) => {
  const d = new Y.Doc();
  const res = await ok(c.req("GET", `/api/files/${fileId}/sync/${encodeURIComponent(docId)}?sv=${encodeURIComponent(encodeUpdate(Y.encodeStateVector(d)))}`) as never, `sync ${docId}`) as unknown as { headers: Record<string, string>; rawPayload: Buffer };
  Y.applyUpdate(d, res.headers["content-encoding"] === "gzip" ? gunzipSync(res.rawPayload) : res.rawPayload, "remote");
};

async function durchgang(name: string, clientId: string) {
  console.log(name);
  const sse = { write: () => true, writeHead() { return sse; }, end() {}, on() { return sse; } };
  t.services.hub.connect(fileId, clientId, { id: ctx.ownerId, name: "Messung" }, sse as never);
  let sum = 0;
  sum += await timed("live/info", () => ok(c.get(`/api/files/${fileId}/live/info`), "info"));
  sum += await timed("sync/head", () => sync("head"));
  sum += await timed("live/subscribe", () => ok(c.post(`/api/files/${fileId}/live/subscribe`, { clientId, docs: ["head", `page:${start.id}`] }), "subscribe"));
  sum += await timed("closure + live/view (parallel)", () => Promise.all([
    ok(c.get(`/api/files/${fileId}/closure/${encodeURIComponent(start.id)}`), "Hülle"),
    ok(c.get(`/api/files/${fileId}/live/view/${encodeURIComponent(start.id)}`), "view"),
  ]));
  sum += await timed("sync/page (Startseite)", () => sync(`page:${start.id}`));
  sum += await timed("index/patterns?live=1", () => ok(c.get(`/api/files/${fileId}/index/patterns?live=1`), "patterns"));
  console.log(`  ${"Summe".padEnd(34)} ${String(sum).padStart(7)} ms`);
}

await durchgang(`1) erster Start (Aufteilen in Seiten-Docs${ALT ? ", bisheriges Format" : ""})`, "m1");
await t.services.live.unload(fileId);
if (ALT) {
  (t.services.live as unknown as { d: { compactPages?: boolean } }).d.compactPages = true;
  await durchgang("1b) nach Neustart mit kompaktem Standard (Formatwechsel)", "m1b");
  await t.services.live.unload(fileId);
}
await durchgang("2) nach Entladen (wie Neustart, kalt)", "m2");
await durchgang("3) zweiter Tab (warm)", "m3");
// 4) wie beim Öffnen im Browser: Schriftenbericht (/fonts, liest alle Seiten) läuft schon, wenn „Bearbeiten“ startet
await t.services.live.unload(fileId);
(await import("../../apps/server/src/livepages.ts")).clearStoredResults();
const f0 = performance.now();
const fonts = ok(c.get(`/api/files/${fileId}/fonts`), "fonts").then(() => console.log(`  (/fonts fertig nach ${Math.round(performance.now() - f0)} ms)`));
await new Promise((r) => setTimeout(r, 300));
await durchgang("4) kalt, /fonts läuft parallel", "m4");
await fonts;
// 5) Änderung (Umbenennen über set-fields), Version speichern, danach Bearbeiten neu starten – teilt der Server erneut auf?
{
  const doc = (await t.services.live.document(fileId)).doc;
  const frame = Object.values(doc.nodes).find((n) => n.type === "frame" && doc.nodes[n.parentId ?? ""]?.type === "page")!;
  await ok(c.post(`/api/files/${fileId}/live/ops`, { op: "set-fields", nodes: [{ id: frame.id, set: { name: "Umbenannt" } }] }), "set-fields");
  const v0 = performance.now();
  await ok(c.post(`/api/files/${fileId}/versions/live`, { label: "Messung" }), "Version");
  console.log(`  (Version gespeichert in ${Math.round(performance.now() - v0)} ms)`);
  await durchgang("5a) nach dem Speichern einer Version (im Speicher)", "m5");
  await t.services.live.unload(fileId);
  await durchgang("5b) nach dem Speichern einer Version und Neustart", "m6");
  // 6) Bearbeiten, während eine Version gespeichert wird (wie beim automatischen Stand nach Ruhezeit)
  console.log("6) Umbenennen, während eine Version gespeichert wird");
  await ok(c.post(`/api/files/${fileId}/live/ops`, { op: "set-fields", nodes: [{ id: frame.id, set: { name: "Wieder umbenannt" } }] }), "set-fields");
  const s0 = performance.now();
  const saving = ok(c.post(`/api/files/${fileId}/versions/live`, { label: "Messung 2" }), "Version").then(() => console.log(`  (Version gespeichert nach ${Math.round(performance.now() - s0)} ms)`));
  for (const d of [200, 2000, 5000]) {
    await new Promise((r) => setTimeout(r, d - (performance.now() - s0) > 0 ? d - (performance.now() - s0) : 0));
    await timed(`set-fields bei ${d} ms`, () => ok(c.post(`/api/files/${fileId}/live/ops`, { op: "set-fields", nodes: [{ id: frame.id, set: { name: `Während ${d}` } }] }), "set-fields"));
  }
  await timed("sync/head währenddessen", () => sync("head"));
  await saving;
}
await t.app.close();
process.exit(0);
