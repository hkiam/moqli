/**
 * Messung Strang O1 (docs/19, Phase 4): Bibliotheken, Branches, Ableitungen und `get_dump` auf seitenweisen
 * Live-Ständen (Seiten-Y.Docs, ab 20.000 Ebenen) – Server im selben Prozess (Fastify-Inject, Datenbank im Speicher).
 *
 *   node --expose-gc --max-old-space-size=8192 --import tsx tools/bigfile/o1-messung.ts [knoten] [szenario]
 *
 * Ohne Szenario laufen alle nacheinander, jedes in einem eigenen Prozess. Szenarien:
 *
 *   bibliothek  Bibliothek (≈ knoten, synthetisch wie tools/messung-phase4.ts) veröffentlichen, Knopf ändern,
 *               neu veröffentlichen; Nutzerdatei (≈ knoten, fast nur Bibliothekskopien) aktualisieren (ungünstigster
 *               Fall: alle Kopien ersetzt), Knopf als veraltet markieren und veraltete Verwendungen ersetzen
 *   branch      Branch der Nutzerdatei anlegen, im Branch und in der Hauptdatei je eine Seite ändern,
 *               Vorschau und Zusammenführen
 *   ableitung   Ableitung anlegen, Basis ändern, Vorschau und Abgleich, Ableitung der geänderten Basis anlegen
 *
 * Branch/Ableitung anlegen wie vor Strang X (ganzes gespeichertes Dokument laden): MOQLI_LIVECOPY=0
 *   dump        get_dump über die ganze (geänderte) Nutzerdatei in Abschnitten à 500
 *
 * Je Vorgang: Dauer, Heap-Zuwachs (höchster Messwert während des Vorgangs, alle 20 ms abgetastet, und direkt danach
 * ohne GC), geladene Seiten-Docs und ob die Gesamtsicht (alle Seiten in einem Arbeits-Y.Doc) entstand.
 */
import { spawnSync } from "node:child_process";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { fileURLToPath } from "node:url";
import { libraryPrefix, type MoqliDocument } from "../../packages/model/src/index.ts";
import { bigDocument } from "../../packages/model/test/perf/bigdoc.ts";
import { multipartBody, setup, testApp, type Client } from "../../apps/server/test/helpers.ts";
import { loadConfig } from "../../apps/server/src/config.ts";
import { moqliFile } from "./generate.ts";

const N = Number(process.argv.find((a) => /^\d+$/.test(a)) ?? 100_000);
const scenario = process.argv.slice(2).find((a) => !/^\d+$/.test(a) && !a.startsWith("--"));

if (!scenario) {
  const self = fileURLToPath(import.meta.url);
  console.log(`Messung Strang O1 mit ≈ ${N} Knoten je Datei (Node ${process.version})`);
  for (const s of ["bibliothek", "branch", "ableitung", "dump"]) {
    const r = spawnSync(process.execPath, ["--expose-gc", "--max-old-space-size=8192", "--import", "tsx", self, String(N), s], { encoding: "utf8", maxBuffer: 1 << 26, stdio: ["ignore", "pipe", "pipe"] });
    process.stdout.write(r.stdout);
    if (r.status !== 0) console.error(`${s}: Fehler\n${r.stderr.slice(-4000)}`);
  }
  process.exit(0);
}

setFlagsFromString("--expose-gc");
const gc = runInNewContext("gc") as () => void;
const heap = () => process.memoryUsage().heapUsed;
const mb = (b: number) => Math.round(b / 1048576);

const t = await testApp({ memory: { ...loadConfig({}).memory, pageDocs: "auto" } });
const ctx = await setup(t.app);
const c: Client = ctx.owner;
const live = t.services.live;
const p = { user: { id: ctx.ownerId, email: "owner@example.org", name: "Olga Owner", isAdmin: false, disabled: false }, via: "session" } as never;

const calls = { snapshot: 0 };
{
  const orig = live.snapshot.bind(live);
  live.snapshot = (id: string) => { calls.snapshot++; return orig(id); };
}

async function upload(name: string, doc: MoqliDocument): Promise<string> {
  const body = multipartBody(`${name}.moqli`, moqliFile({ doc: { ...doc, name }, images: new Map() }));
  const r = await t.app.inject({ method: "POST", url: `/api/projects/${ctx.projectId}/files`, payload: body.payload, headers: { ...body.headers, cookie: c.cookie } });
  if (r.statusCode !== 201) throw new Error(`Hochladen: ${r.statusCode} ${r.body.slice(0, 300)}`);
  return (r.json() as { id: string }[])[0]!.id;
}

/** Datei als Live-Stand öffnen (wie beim ersten Bearbeiten: aufteilen in Seiten-Docs) */
async function open(id: string) {
  const r = await c.get(`/api/files/${id}/live/info`);
  if (r.statusCode !== 200) throw new Error(`info: ${r.statusCode} ${r.body}`);
  await live.settle(id);
}

const info = (id: string) => {
  const f = live.stats().files.find((x) => x.fileId === id);
  return { seiten: f?.paged?.pages ?? 0, gesamt: !!f?.paged?.full };
};

async function measure<T>(label: string, files: string[], fn: () => Promise<T>): Promise<T> {
  gc(); gc();
  const h0 = heap(), s0 = calls.snapshot;
  let max = h0;
  const timer = setInterval(() => { max = Math.max(max, heap()); }, 20);
  const t0 = performance.now();
  const out = await fn();
  for (const f of files) await live.settle(f);
  const ms = performance.now() - t0;
  clearInterval(timer);
  const h1 = heap();
  max = Math.max(max, h1);
  gc(); gc();
  const h2 = heap();
  const st = files.map((f) => info(f));
  console.log(JSON.stringify({
    vorgang: label, ms: Math.round(ms), spitzeMb: mb(max - h0), direktDanachMb: mb(h1 - h0), bleibtMb: mb(h2 - h0),
    seitenDocs: st.map((s) => s.seiten).join("/"), gesamtsicht: st.some((s) => s.gesamt), snapshot: calls.snapshot - s0,
  }));
  return out;
}

const LIBDOC = () => bigDocument({ target: N, prefix: "", libraryId: "x" }).doc;
function userDoc(lib: string): MoqliDocument {
  const pre = libraryPrefix(lib);
  const { doc } = bigDocument({ target: N, prefix: pre, libraryId: lib });
  for (const n of Object.values(doc.nodes)) if (n.library) n.library = { ...n.library, id: lib, key: `${lib}:${n.id.slice(pre.length)}`, version: 1 };
  return doc;
}

/** Bibliothek (veröffentlicht) und Nutzerdatei mit Kopien daraus, beide seitenweise geöffnet */
async function libraryAndUser() {
  const lib = await upload("Bibliothek", LIBDOC());
  await open(lib);
  await t.services.libraries.publish(p, lib);
  const user = await upload("Nutzerdatei", userDoc(lib));
  await t.services.libraries.setEnabled(p, user, lib, true);
  await open(user);
  return { lib, user };
}

/** eine Seite über einen Änderungssatz ändern (wie ein Agent) */
async function rename(fileId: string, nodeId: string, name: string) {
  const r = await c.post("/api/q/propose_changes", { fileId, title: "Umbenennen", apply: true, screenshot: false, ops: [{ op: "update", id: nodeId, props: { name } }] });
  if (r.statusCode !== 200) throw new Error(`propose_changes: ${r.statusCode} ${r.body.slice(0, 300)}`);
  await live.settle(fileId);
}

const scenarios: Record<string, () => Promise<void>> = {
  async bibliothek() {
    const { lib, user } = await libraryAndUser();
    // Knopf ändern (wie ein Bearbeiten in der Bibliothek)
    const r = await c.post("/api/q/propose_changes", { fileId: lib, title: "Knopf", apply: true, screenshot: false, ops: [{ op: "update", id: "button", props: { cornerRadius: 8 } }] });
    if (r.statusCode !== 200) throw new Error(`propose_changes: ${r.statusCode} ${r.body.slice(0, 300)}`);
    await live.settle(lib);
    await measure("Bibliothek veröffentlichen (publish, build)", [lib], () => t.services.libraries.publish(p, lib));
    const u = await measure("update_library (alle Kopien ersetzt)", [user, lib], () => t.services.libraries.update(p, user, lib));
    console.log(JSON.stringify({ hinweis: "Ergebnis update_library", components: u.components, version: u.version }));
    await t.services.libraries.deprecate(p, lib, "component", "shell", { replacement: "dlgapp", note: "Messung" });
    await t.services.libraries.publish(p, lib);
    await measure("update_library (veraltet markiert)", [user, lib], () => t.services.libraries.update(p, user, lib));
    const d = await measure("replace_deprecated (App Shell → DialogApp)", [user, lib], () => t.services.libraries.replaceDeprecated(p, user));
    console.log(JSON.stringify({ hinweis: "Ergebnis replace_deprecated", replaced: d.replaced, nodes: d.nodes.length }));
    // Strang G: was nach den Vorgängen geladen bleibt, legt die Ruhezeit schlafen (vor Strang G: bleibt bis zum Verdrängen)
    gc(); gc();
    const before = heap();
    const sleep = (live as unknown as { sleepIdle?: (ms: number) => Promise<number> }).sleepIdle?.bind(live);
    await measure(sleep ? "Ruhezeit abgelaufen (sleepIdle)" : "Ruhezeit (ohne Strang G: nichts)", [user, lib], async () => { await sleep?.(0); });
    console.log(JSON.stringify({ hinweis: "Heap nach GC vor/nach der Ruhezeit", vorherMb: mb(before), nachherMb: mb((gc(), gc(), heap())) }));
  },
  async branch() {
    const { user } = await libraryAndUser();
    const doc = (await live.document(user)).doc;
    const screens = Object.values(doc.nodes).filter((n) => n.type === "frame" && doc.nodes[n.parentId ?? ""]?.type === "page" && !doc.nodes[n.parentId ?? ""]?.internal);
    const b = await measure("Branch anlegen", [user], () => t.services.branches.create(p, user, { title: "Messung" }));
    await open(b.id);
    await rename(b.id, screens[0]!.id, "Im Branch geändert");
    await rename(user, screens[screens.length - 1]!.id, "In der Hauptdatei geändert");
    await measure("Merge-Vorschau", [user, b.id], () => t.services.branches.preview(p, b.id));
    await measure("Zusammenführen (merge, ohne Version speichern)", [user, b.id], async () => {
      // Speichern der Version misst „Version speichern“ (Strang K); hier nur das Zusammenführen
      const orig = live.commit.bind(live);
      (live as unknown as { commit: unknown }).commit = async () => ({ version: 0 });
      try { return await t.services.branches.merge(p, b.id, {}, { force: true }); } finally { (live as unknown as { commit: unknown }).commit = orig; }
    });
    // Strang X: Hauptdatei hat jetzt ungespeicherte Änderungen (geänderte Seiten werden zerlegt, v1 gestreamt)
    await measure("Branch anlegen (Hauptdatei geändert)", [user], () => t.services.branches.create(p, user, { title: "Messung 2" }));
  },
  async ableitung() {
    const { user } = await libraryAndUser();
    const doc = (await live.document(user)).doc;
    const screens = Object.values(doc.nodes).filter((n) => n.type === "frame" && doc.nodes[n.parentId ?? ""]?.type === "page" && !doc.nodes[n.parentId ?? ""]?.internal);
    const d = await measure("Ableitung anlegen", [user], () => t.services.derivations.create(p, user, { projectId: ctx.projectId, name: "Abgeleitet" }));
    await open(d.fileId);
    await rename(user, screens[0]!.id, "In der Basis geändert");
    await rename(d.fileId, screens[screens.length - 1]!.id, "In der Ableitung geändert");
    await measure("Abgleich-Vorschau", [user, d.fileId], () => t.services.derivations.preview(p, d.fileId));
    await measure("Abgleich (sync)", [user, d.fileId], () => t.services.derivations.sync(p, d.fileId));
    await measure("Ableitung anlegen (Basis geändert)", [user], () => t.services.derivations.create(p, user, { projectId: ctx.projectId, name: "Abgeleitet 2" }));
  },
  async dump() {
    const { user } = await libraryAndUser();
    const doc = (await live.document(user)).doc;
    const screen = Object.values(doc.nodes).find((n) => n.type === "frame" && doc.nodes[n.parentId ?? ""]?.type === "page" && !doc.nodes[n.parentId ?? ""]?.internal)!;
    await rename(user, screen.id, "Geändert (Dump)");
    for (const withGc of [false, true]) {
      let sections = 0, nodes = 0, slowest = 0, rest = 0;
      // mit GC zwischen den Abschnitten: wie ein Agent, der zwischen den Abschnitten arbeitet (schwach gemerkte
      // Stände sind dann weg)
      await measure(`get_dump ganze Datei, Abschnitte à 500${withGc ? ", GC zwischen den Abschnitten" : ""}`, [user], async () => {
        let cursor: string | null | undefined;
        do {
          if (withGc && cursor) { gc(); gc(); }
          const t0 = performance.now();
          const r = await c.post("/api/q/get_dump", { fileId: user, limit: 500, ...(cursor ? { cursor } : {}) });
          if (r.statusCode !== 200) throw new Error(`get_dump: ${r.statusCode} ${r.body.slice(0, 300)}`);
          const ms = performance.now() - t0;
          slowest = Math.max(slowest, ms);
          if (cursor) rest += ms;
          const j = r.json() as { nodes: unknown[]; nextCursor: string | null };
          sections++; nodes += j.nodes.length; cursor = j.nextCursor;
        } while (cursor);
      });
      console.log(JSON.stringify({ hinweis: "get_dump", gc: withGc, abschnitte: sections, knoten: nodes, langsamsterAbschnittMs: Math.round(slowest), folgeabschnittMittelMs: Math.round(rest / Math.max(1, sections - 1)) }));
    }
  },
};

const fn = scenarios[scenario];
if (!fn) throw new Error(`Unbekanntes Szenario ${scenario}`);
await fn();
await t.close();
process.exit(0);
