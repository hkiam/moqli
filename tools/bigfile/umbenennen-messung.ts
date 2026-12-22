/**
 * Messung Strang AC (docs/19 Phase 6): erstes Umbenennen auf der großen Bibliotheksseite – Zeit, bis der Server die
 * Sendung des Browsers beantwortet (E2E T381: 3–4,5 s bei 70k Ebenen). Server im Prozess wie im Betrieb (Worker für
 * Aufteilen und große Stände), Ablauf wie der Browser: Datei öffnen (info, Kopf, Hülle der Startseite, Abonnement),
 * Bibliotheksseite ansehen (`/live/view`), zum Bearbeiten anhängen (`/sync/page:…` ohne Zustandsvektor, abonnieren),
 * dann eine Ebene umbenennen (POST `/sync/page:…`) – zweimal, dazu eine Füllung.
 *
 *   node --max-old-space-size=12000 --import tsx tools/bigfile/umbenennen-messung.ts [knoten] [--profil <datei.cpuprofile>]
 *
 * `--profil` zeichnet je Änderung ein CPU-Profil auf (node:inspector im selben Prozess).
 */
import { Session } from "node:inspector/promises";
import { writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { encodeUpdate, readYNode, setNodeFields, Y } from "../../packages/model/src/index.ts";
import { multipartBody, setup, testApp, type Client } from "../../apps/server/test/helpers.ts";
import { loadConfig } from "../../apps/server/src/config.ts";
import { generateBigfile, moqliFile } from "./generate.ts";

const N = Number(process.argv.find((a) => /^\d+$/.test(a)) ?? 100_000);
const profilAt = process.argv.indexOf("--profil");
const profil = profilAt > 0 ? process.argv[profilAt + 1] : undefined;

const t = await testApp({ memory: { ...loadConfig({}).memory, pageDocs: "auto" } }, { isolateImports: true });
const ctx = await setup(t.app);
const c: Client = ctx.owner;
const clientId = "messung-ac";
let fileId = "";
const ok = async (p: Promise<{ statusCode: number; body: string }>, what: string) => {
  const r = await p;
  if (r.statusCode >= 300) throw new Error(`${what}: ${r.statusCode} ${r.body.slice(0, 300)}`);
  return r;
};
const ms = (t0: number) => Math.round(performance.now() - t0);
async function step<T>(name: string, fn: () => Promise<T>): Promise<T> {
  const t0 = performance.now();
  const r = await fn();
  console.log(`${name.padEnd(60)} ${String(ms(t0)).padStart(6)} ms`);
  return r;
}
const pull = async (docId: string) => {
  const d = new Y.Doc();
  const res = await ok(c.req("GET", `/api/files/${fileId}/sync/${encodeURIComponent(docId)}?sv=${encodeURIComponent(encodeUpdate(Y.encodeStateVector(d)))}`) as never, `sync ${docId}`) as unknown as { headers: Record<string, string>; rawPayload: Buffer };
  Y.applyUpdate(d, res.headers["content-encoding"] === "gzip" ? gunzipSync(res.rawPayload) : res.rawPayload, "remote");
  return d;
};

const bytes = moqliFile(generateBigfile({ nodes: N, seed: 1, name: `Messung AC ${N}` }));
await step(`Hochladen (.moqli ${Math.round(bytes.length / 1048576)} MB)`, async () => {
  const body = multipartBody("messung.moqli", bytes);
  const r = await ok(t.app.inject({ method: "POST", url: `/api/projects/${ctx.projectId}/files`, payload: body.payload, headers: { ...body.headers, cookie: c.cookie } }), "Hochladen");
  fileId = (JSON.parse(r.body) as { id: string }[])[0]!.id;
});
const meta = JSON.parse((await ok(c.get(`/api/files/${fileId}`), "Datei")).body) as { pages: { id: string; name: string; internal: boolean; nodeCount: number }[] };
const start = meta.pages.find((p) => !p.internal && p.nodeCount > 0)!;
const lib = meta.pages.find((p) => p.internal)!;
const sse = { write: () => true, writeHead() { return sse; }, end() {}, on() { return sse; } };
t.services.hub.connect(fileId, clientId, { id: ctx.ownerId, name: "Messung" }, sse as never);
const subscribe = (docs: string[]) => ok(c.post(`/api/files/${fileId}/live/subscribe`, { clientId, docs }), "subscribe");

await step("Bearbeiten beginnen (info, Kopf, Startseite, Hülle)", async () => {
  await ok(c.get(`/api/files/${fileId}/live/info`), "info");
  (await pull("head")).destroy();
  (await pull(`page:${start.id}`)).destroy();
  await ok(c.get(`/api/files/${fileId}/closure/${encodeURIComponent(start.id)}`), "Hülle");
  await subscribe(["head", `page:${start.id}`]);
});
await step(`Bibliotheksseite ansehen (/live/view, ${lib.nodeCount} Knoten)`, () => ok(c.get(`/api/files/${fileId}/live/view/${encodeURIComponent(lib.id)}`), "view"));
// wie der Browser (livesync.ts attachPage): erst abonnieren, dann laden
await step("abonnieren", () => subscribe(["head", `page:${lib.id}`]));
const d = await step("Bibliotheksseite anhängen (/sync/page ohne Zustandsvektor)", () => pull(`page:${lib.id}`));
// Nutzer tippt den neuen Namen: Arbeit des Servers nach dem Anhängen (Vorladen, Strang AC) abwarten
await step("… Arbeit nach dem Anhängen abgewartet (settle)", () => t.services.live.settle(fileId));
// oberste Ebene der Seite
let target = "";
d.getMap<Y.Map<unknown>>("nodes").forEach((m, id) => { if (!target && readYNode(m).parentId === lib.id) target = id; });
const push = async (fields: Record<string, unknown>) => {
  const sv = Y.encodeStateVector(d);
  setNodeFields(d, target, fields, "local");
  await ok(c.post(`/api/files/${fileId}/sync/${encodeURIComponent(`page:${lib.id}`)}`, { update: encodeUpdate(Y.encodeStateAsUpdate(d, sv)), clientId }), "push");
};
/** Schritt, mit `--profil` als CPU-Profil `<datei>-<n>.cpuprofile` */
let nr = 0;
async function measured(name: string, fn: () => Promise<unknown>) {
  nr++;
  let session: Session | undefined;
  if (profil) { session = new Session(); session.connect(); await session.post("Profiler.enable"); await session.post("Profiler.setSamplingInterval", { interval: 200 }); await session.post("Profiler.start"); }
  await step(name, fn);
  if (session) {
    const { profile } = await session.post("Profiler.stop");
    const out = profil!.replace(/(\.cpuprofile)?$/, `-${nr}.cpuprofile`);
    writeFileSync(out, JSON.stringify(profile));
    session.disconnect();
    console.log(`  Profil: ${out}`);
  }
}
await measured("1. Umbenennen (Antwort des Servers)", () => push({ name: "Umbenannt 1" }));
await measured("2. Umbenennen", () => push({ name: "Umbenannt 2" }));
await measured("Füllung", () => push({ opacity: 0.5 }));
await step("… nachgezogen (settle)", () => t.services.live.settle(fileId));
t.services.hub.disconnect(fileId);
d.destroy();
await t.close();
process.exit(0);
