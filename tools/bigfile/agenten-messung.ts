/**
 * Messung Strang O2 (docs/19, Phase 4): Server-Heap typischer Agenten-Abläufe auf einer seitenweise bearbeiteten großen
 * Datei (Seiten-Y.Docs) – im selben Prozess wie der Server (Fastify-Inject, Datenbank im Speicher), ohne Browser.
 *
 *   node --expose-gc --max-old-space-size=8192 --import tsx tools/bigfile/agenten-messung.ts [knoten] [--spur] [--frueh]
 *
 * Je Schritt (MCP-Werkzeuge über `/api/q/<name>`, wie Agenten sie aufrufen):
 *   - vorher: Heap nach GC; der Live-Stand wird vorher aus dem Speicher genommen (`unload`, wie nach einem Neustart),
 *     damit jeder Schritt gleich startet;
 *   - Spitze: höchster Heap während des Schritts (Abtastung jede Millisekunde, in der die Ereignisschleife frei ist,
 *     plus Messung direkt nach dem Schritt ohne GC) – eine Näherung nach unten;
 *   - danach: Heap nach GC (was der Schritt im Speicher hinterlässt, z. B. eine Gesamtsicht für bis zu 10 min);
 *   - Gesamtsicht: ob der Schritt sie aufgebaut hat (`ensureFull`, ein Y.Doc über alle Seiten + alle Seiten-Docs);
 *   - document(): wie oft das ganze Dokument (schlank, ohne Seiten-Docs) zusammengesetzt wurde.
 * `--spur` nennt je Aufruf von `ensureFull`/`document()` und je neu geladenem Seiten-Doc den Aufrufer.
 * `--frueh` misst die Schritte von Strang V (Code, Dev Mode, Rohdump) vor Responsive, also ohne geänderte große
 * Komponentenseite (die liest jedes Paket, das sie braucht, einmal ganz).
 */
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { setup, testApp, type Client } from "../../apps/server/test/helpers.ts";
import { multipartBody } from "../../apps/server/test/helpers.ts";
import { loadConfig } from "../../apps/server/src/config.ts";
import { clearDumpEntries } from "../../apps/server/src/dumpqueries.ts";
import { BINDING_REFS_KEY, pageBindingRefs } from "../../apps/server/src/livebindings.ts";
import { generateBigfile, moqliFile } from "./generate.ts";

setFlagsFromString("--expose-gc");
const gc = runInNewContext("gc") as () => void;
const MB = 1048576;
const heap = () => process.memoryUsage().heapUsed;
const heapGc = () => { gc(); gc(); return heap(); };
const N = Number(process.argv.find((a) => /^\d+$/.test(a)) ?? 100_000);
const SPUR = process.argv.includes("--spur");

const t = await testApp({ memory: { ...loadConfig({}).memory, pageDocs: "auto" } });
const ctx = await setup(t.app);
const c: Client = ctx.owner;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const live = t.services.live as any;

const calls = { full: 0, document: 0 };
const spur = (what: string) => { if (SPUR) console.log(`  ${what} von`, new Error().stack!.split("\n").slice(3, 8).map((l) => l.trim().replace(/^at /, "")).join(" ← ")); };
{
  const ensureFull = live.ensureFull.bind(live);
  live.ensureFull = (l: { full?: unknown }) => { if (!l.full) { calls.full++; spur("ensureFull"); } return ensureFull(l); };
  const documentPaged = live.documentPaged.bind(live);
  live.documentPaged = (l: unknown) => { calls.document++; spur("document"); return documentPaged(l); };
  const pageEntry = live.pageEntry.bind(live);
  live.pageEntry = (l: { pages: Map<string, unknown> }, pid: string) => { if (!l.pages.has(pid)) spur(`Seiten-Doc ${pid}`); return pageEntry(l, pid); };
}

const ok = async <R extends { statusCode: number; body: string }>(p: Promise<R>, what: string): Promise<R> => {
  const r = await p;
  if (r.statusCode >= 300) throw new Error(`${what}: ${r.statusCode} ${r.body.slice(0, 400)}`);
  return r;
};
const q = async (name: string, input: Record<string, unknown>) => (await ok(c.post(`/api/q/${name}`, input), name)).json() as Record<string, unknown>;

let fileId = "";
// jeder Schritt startet gleich: Live-Stand aus dem Speicher (wie nach einem Neustart; gespeichert bleibt alles)
// Seit Strang T legt das Entladen geänderter Seiten Abbilder an (im Betrieb im Worker) – abwarten, damit der Schritt sie
// vorfindet und ihr Aufbau nicht ihm zugerechnet wird
const fresh = async () => { await t.services.live.unload(fileId); await live.snapshotsSettled?.(); };
const rows: { schritt: string; vorher: number; spitze: number; danach: number; full: number; document: number; seiten: number; ms: number }[] = [];
async function step(schritt: string, fn: () => Promise<unknown>, opts: { keepLive?: boolean } = {}) {
  if (!opts.keepLive) await fresh();
  const before = heapGc();
  const c0 = { ...calls };
  let peak = before;
  const timer = setInterval(() => { const h = heap(); if (h > peak) peak = h; }, 1);
  const t0 = performance.now();
  try { await fn(); } finally { clearInterval(timer); }
  const ms = Math.round(performance.now() - t0);
  peak = Math.max(peak, heap());
  const after = heapGc();
  const f = t.services.live.stats().files.find((x) => x.fileId === fileId);
  const r = { schritt, vorher: Math.round(before / MB), spitze: Math.round((peak - before) / MB), danach: Math.round((after - before) / MB), full: calls.full - c0.full, document: calls.document - c0.document, seiten: f?.paged?.pages ?? 0, ms };
  rows.push(r);
  console.log(`${schritt.padEnd(58)} vorher ${String(r.vorher).padStart(5)} MB  Spitze +${String(r.spitze).padStart(5)} MB  danach +${String(r.danach).padStart(5)} MB  Gesamtsicht ${r.full}  document ${r.document}  Seiten-Docs ${r.seiten}  ${ms} ms`);
}

// ---------- Vorbereitung: Bibliothek (klein) und große Datei ----------
const newFile = async (name: string) => (await ok(c.post(`/api/projects/${ctx.projectId}/files/new`, { name }), "neue Datei")).json() as { id: string; pages: { id: string }[] };
const kit = await newFile("Kit (Messung)");
await q("propose_changes", { fileId: kit.id, title: "Kit", apply: true, screenshot: false, ops: [
  { op: "create", ref: "k", type: "component", parent: kit.pages[0]!.id, props: { name: "Messknopf", width: 120, height: 40, fill: "#0055aa" } },
  { op: "create", type: "text", parent: "$k", props: { name: "Beschriftung", text: "OK", x: 10, y: 10 } },
  { op: "property", component: "$k", name: "Text", type: "text", bind: "$k/Beschriftung" },
] }).catch(async () => q("propose_changes", { fileId: kit.id, title: "Kit", apply: true, screenshot: false, ops: [
  { op: "create", ref: "k", type: "component", parent: kit.pages[0]!.id, props: { name: "Messknopf", width: 120, height: 40, fill: "#0055aa" } },
] }));
await ok(c.post(`/api/files/${kit.id}/library`, {}), "Bibliothek veröffentlichen");

let bytes: Uint8Array | undefined = moqliFile(generateBigfile({ nodes: N, seed: 1, name: `Agenten ${N}` }));
{
  const body = multipartBody("agenten.moqli", bytes);
  const r = await ok(t.app.inject({ method: "POST", url: `/api/projects/${ctx.projectId}/files`, payload: body.payload, headers: { ...body.headers, cookie: c.cookie } }), "Hochladen");
  fileId = (JSON.parse(r.body) as { id: string }[])[0]!.id;
  bytes = undefined;
}
const r0 = await c.put(`/api/files/${fileId}/libraries/${kit.id}`, {});
if (r0.statusCode !== 204) throw new Error(`Bibliothek einbinden: ${r0.statusCode} ${r0.body}`);
const meta = (await ok(c.get(`/api/files/${fileId}`), "Datei")).json() as { pages: { id: string; name: string; internal: boolean; nodeCount: number }[] };
const start = meta.pages.find((p) => !p.internal && p.nodeCount > 0)!;
await ok(c.get(`/api/files/${fileId}/live/info`), "info");
console.log(`Datei ${N} Knoten, ${meta.pages.length} Seiten; Startseite „${start.name}“ ${start.nodeCount} Knoten\n`);

// ---------- Agenten-Abläufe ----------
let frame = "", target = "", text = "";
await step("propose_changes: Bildschirm mit Text anlegen (apply)", async () => {
  const r = await q("propose_changes", { fileId, title: "Bildschirm", apply: true, screenshot: false, ops: [
    { op: "create", ref: "s", type: "frame", parent: start.id, props: { name: "Agent-Screen", width: 375, height: 600, x: 50000, y: 0, fill: "#ffffff" } },
    { op: "create", ref: "t", type: "text", parent: "$s", props: { name: "Titel", text: "Hallo Welt", x: 16, y: 16 } },
    { op: "create", ref: "z", type: "frame", parent: start.id, props: { name: "Agent-Ziel", width: 375, height: 600, x: 50500, y: 0 } },
  ] });
  const refs = r.refs as Record<string, string>;
  frame = refs.s!; text = refs.t!; target = refs.z!;
});
await step("get_node + get_screenshot (Bildschirm)", async () => {
  await q("get_node", { fileId, nodeId: frame });
  await ok(c.post("/api/q/get_screenshot", { fileId, nodeId: frame }), "get_screenshot");
});
await step("propose_changes mit Bibliotheksinstanz (Übernahme)", async () => {
  await q("propose_changes", { fileId, title: "Knopf", apply: true, screenshot: false, ops: [{ op: "instance", component: "Messknopf", parent: frame, props: { x: 16, y: 80 } }] });
});
await step("Prototyp: set_interactions + get_prototype", async () => {
  await q("set_interactions", { fileId, nodeId: frame, interactions: [{ trigger: "click", actions: [{ type: "navigate", target }] }] });
  await q("get_prototype", { fileId, pageId: start.id, limit: 50 });
});
await step("Daten: set_data_source, bind_data, apply_data, list", async () => {
  await q("set_data_source", { fileId, name: "Personen", records: [{ name: "Ada" }, { name: "Grace" }], images: false, apply: false });
  await q("bind_data", { fileId, nodeId: text, binding: { source: "Personen", field: "name" }, apply: true });
  await q("apply_data", { fileId });
  await q("list_data_sources", { fileId });
});
await step("Sprachen: set_languages, assign_text_keys, set_translations", async () => {
  await q("set_languages", { fileId, add: [{ code: "de" }, { code: "en" }] });
  const r = await q("assign_text_keys", { fileId, nodeId: frame, apply: true });
  const key = (r.proposals as { key: string }[])[0]?.key;
  await q("set_translations", { fileId, lang: "en", messages: key ? { [key]: "Hello" } : {} });
  await q("list_languages", { fileId });
});
if (process.argv.includes("--frueh")) await strangV();
await step("Responsive: set_breakpoints, set_breakpoint_value, list", async () => {
  await q("set_breakpoints", { fileId, points: [{ name: "S", minWidth: 0 }, { name: "L", minWidth: 1024 }] });
  await q("set_breakpoint_value", { fileId, nodeId: frame, field: "opacity", breakpoint: "L", value: 50 });
  await q("list_breakpoints", { fileId, nodeId: frame });
});
// Strang Y: Variablen über propose_changes ziehen die an sie gebundenen Ebenen nach (nur diese, seitenweise)
await step("Variable anlegen, binden, ändern (propose_changes variables)", async () => {
  await q("propose_changes", { fileId, title: "Messfarbe", apply: true, screenshot: false, ops: [{ op: "variables", collection: "Messung", variables: { Messfarbe: { type: "color", value: "#336699" } } }] });
  await q("propose_changes", { fileId, title: "Binden", apply: true, screenshot: false, ops: [{ op: "update", id: frame, props: { fillVariable: "Messung/Messfarbe" } }] });
  const r = await q("propose_changes", { fileId, title: "Ändern", apply: true, screenshot: false, ops: [{ op: "variables", collection: "Messung", variables: { Messfarbe: { value: "#993366" } } }] });
  if ((r.boundValues as { nodes: number } | undefined)?.nodes !== 1) throw new Error(`Nachziehen: ${JSON.stringify(r.boundValues)}`);
});
await step("Browser-Abgleich: live/bindings mit geänderter Variable", async () => {
  // Variablen-ID aus dem Kopf (über den gemerkten Bindungsindex wie live/bindings selbst; get_variables lädt das ganze Dokument)
  const head = (await t.services.live.mapPages(fileId, BINDING_REFS_KEY, pageBindingRefs))!.head;
  const id = Object.values(head.variables).find((v) => v.name === "Messfarbe")?.id;
  if (!id) throw new Error("Messfarbe fehlt");
  await ok(c.post(`/api/files/${fileId}/live/bindings`, { skip: [], variables: [id] }), "live/bindings");
});
await step("Code-Ebene: set_code_layer (fromDesign) + get_code_layer", async () => {
  await q("set_code_layer", { fileId, nodeId: frame, fromDesign: true });
  await q("get_code_layer", { fileId, nodeId: frame });
});
await step("Bild hochladen (Assets)", async () => {
  // 1×1-PNG
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
  await ok(t.app.inject({ method: "POST", url: `/api/files/${fileId}/assets`, payload: png, headers: { "content-type": "image/png", cookie: c.cookie } }), "assets");
});
await step("Kommentar + Annotation (add/list)", async () => {
  await q("add_comment", { fileId, body: "Messung", nodeId: start.id === frame ? frame : (meta.pages.find((p) => p.id === start.id) ? start.id : frame) }).catch(() => undefined);
  await q("list_comments", { fileId });
  await q("list_annotations", { fileId });
});

if (!process.argv.includes("--frueh")) await strangV();
// Strang V (--frueh: vor Responsive, ohne geänderte große Komponentenseite): Code erzeugen und Dev-Mode-Ansicht (Seitenpaket mit ganzen Varianten-Sets), Rohdump
async function strangV() {
  await step("generate_code (react) + inspect_node (Bildschirm)", async () => {
    await ok(c.post("/api/q/generate_code", { fileId, nodeId: frame, target: "react" }), "generate_code");
    await q("inspect_node", { fileId, nodeId: frame });
  });
  await step("get_dump Seite (erster Abschnitt, 500)", async () => {
    await q("get_dump", { fileId, pageId: start.id, limit: 500 });
  });
  {
    // erster Abschnitt der ganzen Datei (nicht gemessen), dann Folgeabschnitt ohne gemerkte Liste (nach 2 min bzw. verdrängt);
    // ohne Entladen: ein neu geöffneter Live-Stand hat eine neue Standmarke (409, wie bisher)
    const first = await q("get_dump", { fileId, limit: 500 });
    const cursor = first.nextCursor as string;
    clearDumpEntries();
    await step("get_dump Datei: Folgeabschnitt ohne gemerkte Liste", async () => {
      await q("get_dump", { fileId, limit: 500, cursor });
    }, { keepLive: true });
    // zum Vergleich wie vorher: Cursor ohne Seitenangabe baut die ganze Liste neu auf
    const { o, s } = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as { o: number; s: string };
    clearDumpEntries();
    await step("get_dump Datei: Folgeabschnitt, Cursor ohne Seite (wie vorher)", async () => {
      await q("get_dump", { fileId, limit: 500, cursor: Buffer.from(JSON.stringify({ o, s })).toString("base64url") });
    }, { keepLive: true });
  }
}

console.log("\nErgebnis (MB; Spitze und danach relativ zu vorher):");
console.log("| Schritt | Heap vorher | Spitze | danach (bleibt) | Gesamtsicht | document() | Seiten-Docs | ms |");
console.log("|---|---:|---:|---:|---:|---:|---:|---:|");
for (const r of rows) console.log(`| ${r.schritt} | ${r.vorher} | +${r.spitze} | +${r.danach} | ${r.full ? "ja" : "nein"} | ${r.document} | ${r.seiten} | ${r.ms} |`);
await t.close();
process.exit(0);
