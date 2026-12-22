/**
 * Messung Strang K (docs/19, Phase 4): Server-Heap im seitenweisen Live-Modus (Seiten-Y.Docs) beim typischen Ablauf
 * „große Datei öffnen, gemeinsam bearbeiten, lesende Abfragen“ – im selben Prozess wie der Server (Fastify-Inject,
 * Datenbank im Speicher), ohne Browser.
 *
 *   node --expose-gc --max-old-space-size=8192 --import tsx tools/bigfile/live-messung.ts [knoten] [--spur]
 *
 * Ablauf wie der Browser (Strang I, LiveSession): Hochladen (.moqli des synthetischen Testkörpers), Seitenpaket der
 * Startseite, `live/info`, Abgleich Kopf + Startseite, Hülle, Abonnieren, eine Änderung schieben; danach die lesenden
 * Abfragen, die der Editor von selbst bzw. bei offenen Panels stellt. Je Schritt: Heap nach GC, geladene Seiten-Docs,
 * Zahl der Gesamtsichten (`document()` bzw. `snapshot()`). `--spur` gibt je Aufruf von `document()`/`snapshot()` den
 * Aufrufer aus. Achtung: Der Heap enthält auch die Y.Docs des nachgebildeten Browsers (Kopf und geöffnete Seiten); der
 * vorletzte Schritt gibt sie frei und zeigt so ihren Anteil.
 */
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { gunzipSync } from "node:zlib";
import { encodeUpdate, setNodeFields, Y } from "../../packages/model/src/index.ts";
import { multipartBody, setup, testApp, type Client } from "../../apps/server/test/helpers.ts";
import { loadConfig } from "../../apps/server/src/config.ts";
import { clearFileIndex } from "../../apps/server/src/fileindex.ts";
import { clearStoredResults } from "../../apps/server/src/livepages.ts";
import { clearPackageCaches } from "../../apps/server/src/pagepackage.ts";
import { generateBigfile, moqliFile } from "./generate.ts";

setFlagsFromString("--expose-gc");
const gc = runInNewContext("gc") as () => void;
const heapMb = () => { gc(); gc(); return Math.round(process.memoryUsage().heapUsed / 1048576); };
const N = Number(process.argv.find((a) => /^\d+$/.test(a)) ?? 100_000);
const SPUR = process.argv.includes("--spur");

const t = await testApp({ memory: { ...loadConfig({}).memory, pageDocs: "auto" } });
const ctx = await setup(t.app);
const c: Client = ctx.owner;
const live = t.services.live;

// Zähler (und Spur) der zusammengesetzten Gesamtstände
const calls = { document: 0, snapshot: 0 };
for (const name of ["document", "snapshot"] as const) {
  const orig = (live[name] as (...a: unknown[]) => Promise<unknown>).bind(live);
  (live as unknown as Record<string, unknown>)[name] = (...a: unknown[]) => {
    calls[name]++;
    if (SPUR) console.log(`  ${name}() von`, new Error().stack!.split("\n").slice(2, 6).map((l) => l.trim().replace(/^at /, "")).join(" ← "));
    return orig(...a);
  };
}

const rows: { schritt: string; heapMb: number; liveMb: number; seiten: number; gesamt: boolean; document: number; snapshot: number; ms: number }[] = [];
let fileId = "";
async function step(schritt: string, fn: () => Promise<unknown>) {
  const t0 = performance.now();
  await fn();
  const ms = Math.round(performance.now() - t0);
  const f = live.stats().files.find((x) => x.fileId === fileId);
  rows.push({ schritt, heapMb: heapMb(), liveMb: Math.round((f?.estimatedBytes ?? 0) / 1048576), seiten: f?.paged?.pages ?? 0, gesamt: !!f?.paged?.full, document: calls.document, snapshot: calls.snapshot, ms });
  const r = rows.at(-1)!;
  console.log(`${schritt.padEnd(44)} ${String(r.heapMb).padStart(6)} MB  Seiten ${String(r.seiten).padStart(3)}  Gesamtsicht ${r.gesamt ? "ja " : "nein"}  document ${r.document}  snapshot ${r.snapshot}  ${ms} ms`);
}
const ok = async (p: Promise<{ statusCode: number; body: string }>, what: string) => {
  const r = await p;
  if (r.statusCode >= 300 && r.statusCode !== 304) throw new Error(`${what}: ${r.statusCode} ${r.body.slice(0, 300)}`);
  return r;
};

await step("Start (leerer Server)", async () => {});
let bytes: Uint8Array | undefined = moqliFile(generateBigfile({ nodes: N, seed: 1, name: `Messung ${N}` }));
await step(`Hochladen (.moqli ${Math.round(bytes.length / 1048576)} MB)`, async () => {
  const body = multipartBody("messung.moqli", bytes!);
  const r = await ok(t.app.inject({ method: "POST", url: `/api/projects/${ctx.projectId}/files`, payload: body.payload, headers: { ...body.headers, cookie: c.cookie } }), "Hochladen");
  fileId = (JSON.parse(r.body) as { id: string }[])[0]!.id;
  bytes = undefined;
});

// ---------- Browser: Ansehen (Seitenpaket der Startseite) ----------
const meta = JSON.parse((await ok(c.get(`/api/files/${fileId}`), "Datei")).body) as { pages: { id: string; name: string; internal: boolean; nodeCount: number }[] };
const start = meta.pages.find((p) => !p.internal && p.nodeCount > 0)!;
const other = meta.pages.filter((p) => !p.internal && p.id !== start.id).sort((a, b) => b.nodeCount - a.nodeCount)[0]!;
await step("Seitenpaket Startseite (Ansehen)", () => ok(c.get(`/api/files/${fileId}/package?pages=${encodeURIComponent(start.id)}`), "Paket"));

// ---------- Browser: gemeinsam bearbeiten (LiveSession seitenweise) ----------
const docs = new Map<string, Y.Doc>();
const outbox = new Map<string, Uint8Array[]>();
const pull = async (docId: string) => {
  let d = docs.get(docId);
  const fresh = !d;
  if (!d) { d = new Y.Doc(); docs.set(docId, d); }
  const res = await ok(c.req("GET", `/api/files/${fileId}/sync/${encodeURIComponent(docId)}?sv=${encodeURIComponent(encodeUpdate(Y.encodeStateVector(d)))}`) as never, `sync ${docId}`) as unknown as { headers: Record<string, string>; rawPayload: Buffer };
  Y.applyUpdate(d, res.headers["content-encoding"] === "gzip" ? gunzipSync(res.rawPayload) : res.rawPayload, "remote");
  if (fresh) d.on("update", (u: Uint8Array, origin: unknown) => { if (origin !== "remote") { const a = outbox.get(docId) ?? []; a.push(u); outbox.set(docId, a); } });
  return d;
};
const clientId = "messung-1";
const sse = { write: () => true, writeHead() { return sse; }, end() {}, on() { return sse; } };
t.services.hub.connect(fileId, clientId, { id: ctx.ownerId, name: "Messung" }, sse as never);
await step("Bearbeiten: info, Kopf, Startseite, Hülle", async () => {
  await ok(c.get(`/api/files/${fileId}/live/info`), "info");
  await pull("head");
  await pull(`page:${start.id}`);
  await ok(c.get(`/api/files/${fileId}/closure/${encodeURIComponent(start.id)}`), "Hülle");
  await ok(c.post(`/api/files/${fileId}/live/subscribe`, { clientId, docs: ["head", `page:${start.id}`] }), "subscribe");
});
const push = async () => {
  for (const [docId, us] of outbox) {
    if (!us.length) continue;
    await ok(c.post(`/api/files/${fileId}/sync/${encodeURIComponent(docId)}`, { update: encodeUpdate(Y.mergeUpdates(us.splice(0))), clientId }), `push ${docId}`);
  }
};
await step("Änderung auf der Startseite schieben", async () => {
  const pd = docs.get(`page:${start.id}`)!;
  const nodes = pd.getMap<Y.Map<unknown>>("nodes");
  let target = "";
  nodes.forEach((m, id) => { if (!target && m.get("parentId") === start.id) target = id; });
  setNodeFields(pd, target, { name: "Geändert (Messung)" }, "local");
  await push();
  await live.settle(fileId);
});

// ---------- lesende Abfragen, die der Editor von selbst stellt ----------
const reads: [string, string][] = [
  ["Kommentare", `/api/files/${fileId}/comments`],
  ["Dateiangaben", `/api/files/${fileId}`],
  ["Code-Links", `/api/files/${fileId}/code-links`],
  ["Schriftenbericht", `/api/files/${fileId}/fonts`],
  ["Token-Warnungen", `/api/files/${fileId}/tokens/warnings`],
  ["Prüfungen (Index)", `/api/files/${fileId}/index/lint`],
  ["Komponentenkatalog (Index)", `/api/files/${fileId}/index/components`],
  ["Bibliotheken (Index)", `/api/files/${fileId}/index/libraries`],
  ["Regelwerk der Datei", `/api/files/${fileId}/design-rules`],
  ["Anforderungen", `/api/files/${fileId}/requirements`],
  ["Dev-Status", `/api/files/${fileId}/dev`],
  ["Viewer-Dokument /document", `/api/files/${fileId}/document`],
];
// weitere Abfragen beim Öffnen (Viewer, Inspektor): klein, zusammen gemessen
const more = ["derived", "people", "comment-reads", "changesets", "annotations", "a11y", "report", "code-targets", "agents"].map((x) => `/api/files/${fileId}/${x}`)
  .concat([`/api/libraries?fileId=${fileId}`, `/api/ai?file=${fileId}`]);
for (const [label, url] of reads) await step(`Abfrage: ${label}`, () => c.get(url).then((r) => { if (r.statusCode >= 400 && r.statusCode !== 404) console.log(`  (${label}: ${r.statusCode})`); }));
await step("Abfragen: Ableitungen, Personen, Bibliotheken, KI …", async () => {
  for (const url of more) { const r = await c.get(url); if (r.statusCode >= 400 && r.statusCode !== 404) console.log(`  (${url}: ${r.statusCode})`); }
  await c.post("/api/q/list_branches", { fileId });
});

await step("Zweite Seite öffnen (Kopf bleibt, Seite + Hülle)", async () => {
  await pull(`page:${other.id}`);
  await ok(c.get(`/api/files/${fileId}/closure/${encodeURIComponent(other.id)}`), "Hülle 2");
  await ok(c.post(`/api/files/${fileId}/live/subscribe`, { clientId, docs: ["head", `page:${start.id}`, `page:${other.id}`] }), "subscribe 2");
});

await step("Version speichern (wie Autosave)", () => ok(c.post(`/api/files/${fileId}/versions/live`, { label: "Messung" }), "Version"));
await step("Weitere Änderung + Hülle neu", async () => {
  const pd = docs.get(`page:${other.id}`)!;
  let target = "";
  pd.getMap<Y.Map<unknown>>("nodes").forEach((m, id) => { if (!target && m.get("parentId") === other.id) target = id; });
  setNodeFields(pd, target, { name: "Geändert 2 (Messung)" }, "local");
  await push();
  await live.settle(fileId);
  await ok(c.get(`/api/files/${fileId}/closure/${encodeURIComponent(other.id)}`), "Hülle 3");
});
await step("Schriften + Code-Links nach Änderung", async () => {
  await ok(c.get(`/api/files/${fileId}/fonts`), "fonts");
  await ok(c.get(`/api/files/${fileId}/code-links`), "code-links");
});
t.services.hub.disconnect(fileId);
await step("Live-Stand verworfen (wie Neustart), erneut öffnen", async () => {
  await live.unload(fileId);
  await ok(c.get(`/api/files/${fileId}/closure/${encodeURIComponent(start.id)}`), "Hülle 4");
  await ok(c.get(`/api/files/${fileId}/fonts`), "fonts 2");
});

// Die Y.Docs des nachgebildeten Browsers liegen im selben Prozess – zum Schluss freigeben, um ihren Anteil zu sehen
await step("Browser-Docs der Messung freigegeben", async () => { for (const d of docs.values()) d.destroy(); docs.clear(); outbox.clear(); });
// Rest ohne Live-Dokumente: begrenzte Zwischenspeicher der gespeicherten Stände (Seitenpakete, Indizes) – zum Vergleich leeren
await step("Zwischenspeicher geleert (Seitenpakete, Indizes)", async () => {
  clearPackageCaches();
  clearFileIndex();
  clearStoredResults();
});

console.log("\nErgebnis (Heap nach GC):");
console.log("| Schritt | Heap MB | davon Live (geschätzt) | Seiten-Docs | Gesamtsicht | document() | snapshot() | ms |");
console.log("|---|---|---|---|---|---|---|---|");
for (const r of rows) console.log(`| ${r.schritt} | ${r.heapMb} | ${r.liveMb} | ${r.seiten} | ${r.gesamt ? "ja" : "nein"} | ${r.document} | ${r.snapshot} | ${r.ms} |`);
const pg = (id: string) => meta.pages.find((p) => p.id === id)!;
const dc = t.services.docs.cacheStats();
console.log(`\nGeladene Volldokumente (DocumentService): ${dc.docs}, geschätzt ${Math.round(dc.estimatedBytes / 1048576)} MB`);
console.log(`Startseite „${pg(start.id).name}“ ${pg(start.id).nodeCount} Knoten, zweite Seite „${pg(other.id).name}“ ${pg(other.id).nodeCount} Knoten, Bibliotheksseite ${meta.pages.filter((p) => p.internal).map((p) => p.nodeCount).join("/")} Knoten`);
await t.close();
process.exit(0);
