/**
 * Strang X (docs/19): weitere Werkzeuge großer Dateien ohne das ganze Dokument – `propose_changes` mit `page`, `style`
 * (neu) und `variables`, `check_data`, `check_translations`, `get_prototype` ohne Seite, `get_prototype_graph` mit einer
 * Seite, `get_node` mit Prototyp-Zielen auf anderen Seiten. Geprüft wird wie in seiten-v.test.ts: gleiches Ergebnis wie
 * über das ganze Dokument (zweite Datei mit `viaFull` bzw. `scopedReadOff`), Paket tatsächlich benutzt, keine Gesamtsicht.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildChildIndex, type MoqliDocument, type Node } from "@moqli/model";
import { sourceTexts } from "@moqli/model";
import { loadConfig } from "../src/config.ts";
import { clearPackageCaches } from "../src/pagepackage.ts";
import { clearFileIndex, componentIndex, INDEX_CACHE_MB_DEFAULT, indexStats, lintBytes, lintIndex, scanBytes, setIndexBudget, stateOf } from "../src/fileindex.ts";
import { scopedPlanStats } from "../src/scopedplan.ts";
import { abbildConfig } from "../src/livesnapshot.ts";
import { scopedReadOff, scopedReadOn, scopedReadStats } from "../src/scopedread.ts";
import { generateBigfile, moqliFile } from "../../../tools/bigfile/generate.ts";
import { multipartBody, setup, testApp, type Client, type TestApp } from "./helpers.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Internals = any;

/** Dokument ohne zufällige IDs neuer Ebenen: Knoten nach Lage (Elternpfad + Rang), wie in seiten-lesen-s.test.ts */
function canonical(doc: MoqliDocument): unknown {
  const map = new Map<string, string>();
  const kids = new Map<string, Node[]>();
  for (const n of Object.values(doc.nodes)) if (n.parentId) kids.set(n.parentId, [...(kids.get(n.parentId) ?? []), n]);
  const order = (a: Node, b: Node) => (a.position < b.position ? -1 : a.position > b.position ? 1 : a.name < b.name ? -1 : a.name > b.name ? 1 : a.type < b.type ? -1 : a.type > b.type ? 1 : 0);
  const walk = (id: string, key: string) => { map.set(id, key); (kids.get(id) ?? []).sort(order).forEach((c, i) => walk(c.id, `${key}/${i}`)); };
  walk(doc.rootId, "R");
  for (const c of Object.values(doc.variableCollections ?? {})) {
    map.set(c.id, `C:${c.name}`);
    for (const m of c.modes) map.set(m.id, `M:${c.name}/${m.name}`);
  }
  for (const v of Object.values(doc.variables ?? {})) map.set(v.id, `V:${doc.variableCollections?.[v.collectionId]?.name ?? v.collectionId}/${v.name}`);
  for (const s of Object.values(doc.dataSources ?? {})) map.set(s.id, `D:${s.name}`);
  for (const s of Object.values(doc.styles ?? {})) map.set(s.id, `S:${s.type}/${s.name}`);
  const str = (x: string) => map.get(x) ?? (x.includes(";") ? x.split(";").map((y) => map.get(y) ?? y).join(";") : x);
  const deep = (v: unknown, k?: string): unknown => {
    if (k === "updatedAt") return 0;
    if (typeof v === "string") return str(v);
    if (Array.isArray(v)) return v.map((x) => deep(x));
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k2, x]) => [str(k2), deep(x, k2)]).sort(([a], [b]) => ((a as string) < (b as string) ? -1 : 1)));
    return v;
  };
  return deep({ ...doc, rootId: undefined });
}

const sorted = (v: unknown): unknown => JSON.parse(JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x)));

describe("Weitere Werkzeuge ohne das ganze Dokument (Strang X)", () => {
  let t: TestApp;
  let c: Client;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let fileId = "";
  /** zweite Datei aus derselben Quelle: Pläne über das ganze Dokument (`viaFull`) als Bezug */
  let refId = "";
  let start = "";
  let fulls = 0;
  const live = () => t.services.live as Internals;
  const on = (k: "file" | "ref") => (k === "file" ? fileId : refId);

  const q = async (name: string, input: Record<string, unknown>, id = fileId) => {
    const r = await c.post(`/api/q/${name}`, { fileId: id, ...input });
    const type = r.headers["content-type"]?.toString() ?? "";
    return { status: r.statusCode, body: r.statusCode >= 300 ? r.body : type.startsWith("application/json") ? r.json() as unknown : type.startsWith("text/") ? r.body : r.rawPayload.toString("base64") };
  };
  /** lesendes Werkzeug zweimal: über Paket bzw. Filter und über das ganze Dokument (`scopedReadOff`); Antworten gleich */
  const same = async (name: string, input: Record<string, unknown>, opts: { strip?: string[]; packages?: boolean } = {}) => {
    const strip = (b: unknown) => (b && typeof b === "object" ? Object.fromEntries(Object.entries(b).filter(([k]) => !(opts.strip ?? []).includes(k))) : b);
    const p0 = scopedReadStats.packages;
    const a = await q(name, input);
    const used = scopedReadStats.packages - p0;
    scopedReadOff.add(fileId);
    try {
      const b = await q(name, input);
      expect(a.status, `${name} ${JSON.stringify(input)}: ${JSON.stringify(a.body).slice(0, 300)}`).toBe(b.status);
      expect(sorted(strip(a.body)), `${name} ${JSON.stringify(input)}`).toEqual(sorted(strip(b.body)));
    } finally {
      scopedReadOff.delete(fileId);
      t.services.docs.evict(fileId);
    }
    if (opts.packages !== false) expect(used, `${name}: über das Seitenpaket gelesen`).toBeGreaterThan(0);
    return a.body;
  };
  /** schreibendes Werkzeug in beiden Dateien (Datei: Paket, Bezug: ganzes Dokument) */
  const both = async (name: string, input: (k: "file" | "ref") => Record<string, unknown>, status = 200) => {
    const out: Record<string, unknown> = {};
    for (const k of ["file", "ref"] as const) {
      const r = await q(name, input(k), on(k));
      expect(r.status, `${name} (${k}): ${JSON.stringify(r.body).slice(0, 400)}`).toBe(status);
      out[k] = r.body;
    }
    return out as Record<"file" | "ref", Record<string, unknown>>;
  };
  const compare = async (label: string) => {
    for (const id of [fileId, refId]) await t.services.live.settle(id);
    const [a, b] = [(await t.services.live.document(fileId)).doc, (await t.services.live.document(refId)).doc];
    expect(canonical(a), `${label}: Seitenpaket == ganzes Dokument`).toEqual(canonical(b));
  };
  const fullDoc = async () => (await t.services.live.document(fileId)).doc;

  beforeAll(async () => {
    t = await testApp({ memory: { ...loadConfig({}).memory, pageDocs: "auto" } });
    ctx = await setup(t.app);
    c = ctx.owner;
    const ensureFull = live().ensureFull.bind(live());
    live().ensureFull = (l: { full?: unknown; fileId: string }) => { if (!l.full && l.fileId === fileId) fulls++; return ensureFull(l); };
    const kit = (await c.post(`/api/projects/${ctx.projectId}/files/new`, { name: "Kit X" })).json() as { id: string; pages: { id: string }[] };
    const made = await c.post("/api/q/propose_changes", { fileId: kit.id, title: "Kit", apply: true, screenshot: false, ops: [
      { op: "create", ref: "k", type: "component", parent: kit.pages[0]!.id, props: { name: "Knopf X", width: 120, height: 40, fill: "#0055aa" } },
      { op: "create", type: "text", parent: "$k", props: { name: "Beschriftung", text: "OK", x: 10, y: 10 } },
    ] });
    expect(made.statusCode, made.body).toBe(200);
    expect((await c.post(`/api/files/${kit.id}/library`, {})).statusCode).toBe(200);
    const bytes = moqliFile(generateBigfile({ nodes: 4000, seed: 11, name: "Strang X" }));
    for (const k of ["file", "ref"] as const) {
      const body = multipartBody("v.moqli", bytes);
      const up = await t.app.inject({ method: "POST", url: `/api/projects/${ctx.projectId}/files`, payload: body.payload, headers: { ...body.headers, cookie: c.cookie } });
      expect(up.statusCode, up.body).toBe(201);
      const id = (up.json() as { id: string }[])[0]!.id;
      if (k === "file") fileId = id; else refId = id;
      expect((await c.put(`/api/files/${id}/live/format`, { pageDocs: true })).statusCode).toBe(200);
      expect((await c.put(`/api/files/${id}/libraries/${kit.id}`, {})).statusCode).toBe(204);
      expect((await c.post(`/api/files/${id}/versions/live`, { label: "V" })).statusCode).toBe(201);
    }
    scopedReadOn.add(fileId);
    t.services.live.viaFull = new Set([refId]);
    const pages = ((await c.get(`/api/files/${fileId}`)).json() as { pages: { id: string; internal: boolean; nodeCount: number }[] }).pages;
    start = pages.find((p) => !p.internal && p.nodeCount > 0)!.id;
  }, 180_000);
  afterAll(async () => { scopedReadOn.clear(); await t?.close(); });

  it("propose_changes mit page, variables und style (neu) plant auf dem Paket; vorhandener Stil über das ganze Dokument", async () => {
    t.services.docs.evict(fileId);
    await t.services.live.unload(fileId);
    clearPackageCaches();
    const s0 = { ...scopedPlanStats };
    const pg = await both("propose_changes", () => ({ title: "X1", apply: true, screenshot: false, ops: [
      { op: "page", ref: "pg", name: "X-Seite", background: "#f0f0f0" },
      { op: "create", ref: "f", type: "frame", parent: "$pg", props: { name: "X-Rahmen", width: 200, height: 100 } },
      { op: "create", type: "text", parent: "$f", props: { name: "X-Text", text: "Seite X", x: 8, y: 8 } },
    ] }));
    expect(t.services.docs.peekSettled(fileId), "gespeichertes Dokument nicht geladen").toBeUndefined();
    await compare("Seite");
    const ids = { file: pg.file.refs as Record<string, string>, ref: pg.ref.refs as Record<string, string> };
    await both("propose_changes", () => ({ title: "X2", apply: true, screenshot: false, ops: [
      { op: "variables", collection: "X-Farben", modes: ["Hell", "Dunkel"], variables: { "Primär": { type: "color", values: { Hell: "#0055aa", Dunkel: "#3388ff" } }, "Abstand": { type: "number", value: 8, scopes: ["GAP"] } } },
    ] }));
    await compare("Variablen");
    await both("propose_changes", () => ({ title: "X3", apply: true, screenshot: false, ops: [
      { op: "variables", collection: "X-Farben", variables: { "Primär": { values: { Hell: "#004488" } }, "Abstand": { rename: "Lücke" } } },
    ] }));
    await compare("Variablen geändert");
    await both("propose_changes", (k) => ({ title: "X4", apply: true, screenshot: false, ops: [
      { op: "style", type: "paint", name: "X/Primär", color: "#112233" },
      { op: "style", type: "effect", name: "X/Schatten", from: ids[k].f },
    ] }));
    await compare("Stile neu");
    expect(scopedPlanStats.scoped - s0.scoped, "auf dem Paket geplant").toBeGreaterThanOrEqual(4);
    expect(scopedPlanStats.whole - s0.whole, `kein Rückfall: ${scopedPlanStats.reasons.join("; ")}`).toBe(0);
    // vorhandener Stil: verknüpfte Ebenen auf allen Seiten folgen – Rückfall aufs ganze Dokument, Ergebnis gleich
    await both("propose_changes", () => ({ title: "X5", apply: true, screenshot: false, ops: [{ op: "style", type: "paint", name: "X/Primär", color: "#445566" }] }));
    await compare("Stil geändert");
    expect(scopedPlanStats.whole - s0.whole, "Stil geändert: Rückfall").toBe(1);
    // Löschen bleibt beim ganzen Dokument (prüft Verwendungen über alle Seiten)
    await both("propose_changes", () => ({ title: "X6", apply: true, screenshot: false, ops: [{ op: "style", type: "paint", name: "X/Primär", delete: true }] }));
    await compare("Stil gelöscht");
    expect(fulls, "keine Gesamtsicht").toBe(0);
  }, 300_000);

  it("check_data und check_translations über Paket bzw. Filter == ganzes Dokument", async () => {
    const made = await q("propose_changes", { title: "Daten X", apply: true, screenshot: false, ops: [
      { op: "create", ref: "s", type: "frame", parent: start, props: { name: "Daten-X", width: 375, height: 600, x: 80000, y: 0 } },
      { op: "create", ref: "t", type: "text", parent: "$s", props: { name: "Name", text: "?", x: 16, y: 16 } },
      { op: "create", ref: "l", type: "frame", parent: "$s", props: { name: "Liste", width: 300, height: 200, x: 16, y: 60 } },
      { op: "create", ref: "z", type: "text", parent: "$l", props: { name: "Zeile", text: "?", x: 0, y: 0 } },
    ] });
    expect(made.status, JSON.stringify(made.body)).toBe(200);
    const ids = (made.body as { refs: Record<string, string> }).refs;
    expect((await q("set_data_source", { name: "Leute X", records: [{ name: "Ada Lovelace", alter: 36 }, { name: "Grace", alter: 45 }], images: false, apply: false })).status).toBe(200);
    expect((await q("bind_data", { nodeId: ids.t, binding: { source: "Leute X", field: "name", record: 0 }, apply: true })).status).toBe(200);
    expect((await q("bind_data", { nodeId: ids.l, binding: { source: "Leute X", list: {} }, apply: false })).status).toBe(200);
    expect((await q("bind_data", { nodeId: ids.z, binding: { template: "{name} ({alter}) {gibtsnicht}" }, apply: true })).status).toBe(200);
    t.services.docs.evict(fileId);
    await t.services.live.unload(fileId);
    clearPackageCaches();
    const issues = await same("check_data", {}) as { issues: unknown[] };
    expect(issues.issues.length, "Bindungsproblem gemeldet").toBeGreaterThan(0);
    const prof = await same("check_data", { nodeId: ids.s, profiles: ["lang", "leer"] }) as { profiles?: unknown[] };
    expect(prof.profiles?.length, "echte Daten und zwei Profile").toBe(3);
    // Sprachen
    expect((await q("set_languages", { add: [{ code: "de" }, { code: "en" }, { code: "ar" }] })).status).toBe(200);
    expect((await q("assign_text_keys", { nodeId: ids.s, apply: true })).status).toBe(200);
    await t.services.live.settle(fileId);
    const keys = [...sourceTexts(await fullDoc()).keys()];
    expect(keys.length).toBeGreaterThan(0);
    expect((await q("set_translations", { lang: "en", messages: { [keys[0]!]: "Hello {name}" } })).status).toBe(200);
    t.services.docs.evict(fileId);
    await t.services.live.unload(fileId);
    const tr = await same("check_translations", {}, { packages: false }) as { problemCount: number };
    expect(tr.problemCount, "fehlende Übersetzungen gemeldet").toBeGreaterThan(0);
    await same("check_translations", { langs: ["en"], limit: 5 }, { packages: false });
    const room = await same("check_translations", { nodeId: ids.s, langs: ["de", "en", "ar"] }) as { frames?: unknown[] };
    expect(room.frames?.length).toBe(3);
    expect((await q("check_translations", { nodeId: "gibt-es-nicht" })).status).toBe(404);
    expect(fulls, "keine Gesamtsicht").toBe(0);
  }, 300_000);

  it("get_prototype ohne Seite, get_prototype_graph mit einer Seite und get_node mit Zielen auf anderen Seiten", async () => {
    t.services.docs.evict(fileId);
    await t.services.live.unload(fileId);
    clearPackageCaches();
    const doc = await fullDoc();
    const children = buildChildIndex(doc);
    const pages = (children.get(doc.rootId) ?? []).filter((p) => p.type === "page" && (children.get(p.id) ?? []).some((n) => n.type === "frame"));
    const screens = pages.slice(0, 2).map((p) => (children.get(p.id) ?? []).find((n) => n.type === "frame")!);
    for (const input of [{ limit: 50 }, { limit: 50, instances: false }]) await same("get_prototype", input);
    await same("get_prototype_graph", {});
    await same("get_prototype_graph", { pageId: pages[1]!.id });
    await same("get_prototype_graph", { allPages: true }, { packages: false });
    // Interaktion innerhalb der ersten Seite: Paket genügt
    const kids = (children.get(pages[0]!.id) ?? []).filter((n) => n.type === "frame");
    if (kids.length > 1) {
      expect((await q("set_interactions", { nodeId: kids[0]!.id, interactions: [{ trigger: "click", actions: [{ type: "navigate", target: kids[1]!.id }] }] })).status).toBe(200);
      const g0 = scopedReadStats.packages;
      await same("get_prototype_graph", {});
      await same("get_prototype", { limit: 50 });
      expect(scopedReadStats.packages - g0).toBeGreaterThan(0);
    }
    // Ziel auf einer anderen Seite: get_prototype/graph fallen zurück, get_node nimmt die Zielseite dazu – Namen gleich
    const r = await q("set_interactions", { nodeId: screens[0]!.id, interactions: [{ trigger: "click", actions: [{ type: "navigate", target: screens[1]!.id }] }] });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    t.services.docs.evict(fileId);
    await t.services.live.unload(fileId);
    await same("get_prototype", { limit: 50 }, { packages: true });
    const graph = await same("get_prototype_graph", {}, { packages: true }) as { externalTargets?: Record<string, string> };
    expect(graph.externalTargets?.[screens[1]!.id]).toBe(screens[1]!.name);
    const p0 = scopedReadStats.packages;
    let byId = 0;
    const nodesById = live().nodesById.bind(live());
    live().nodesById = async (...a: unknown[]) => { byId++; return nodesById(...a); };
    let node: { interactions?: unknown[] };
    try { node = await same("get_node", { nodeId: screens[0]!.id, depth: 1 }) as { interactions?: unknown[] }; } finally { delete live().nodesById; }
    expect(JSON.stringify(node.interactions ?? []), "Zielname aus der anderen Seite").toContain(JSON.stringify(screens[1]!.name));
    // Strang AC: das Ziel kommt einzeln (Namensabfrage), nicht als Paket seiner Seite
    expect(byId, "Ziel einzeln gelesen").toBe(1);
    expect(scopedReadStats.packages - p0, "nur das Paket der eigenen Seite").toBe(1);
    // Zielseite geändert und nicht geladen (Abbild) bzw. geladen: neuer Name
    const min = abbildConfig.minBytes;
    abbildConfig.minBytes = 0;
    try {
      expect((await q("propose_changes", { title: "Name", apply: true, screenshot: false, ops: [{ op: "update", id: screens[1]!.id, props: { name: "Ziel AC" } }] })).status).toBe(200);
      for (const loaded of [false, true]) {
        t.services.docs.evict(fileId);
        await t.services.live.unload(fileId);
        if (loaded) await live().pageEntry(await live().openPaged(fileId), pages[1]!.id);
        const p1 = scopedReadStats.packages;
        const n2 = (await q("get_node", { nodeId: screens[0]!.id, depth: 0 })).body as { interactions?: unknown[] };
        expect(JSON.stringify(n2.interactions ?? []), `neuer Zielname (${loaded ? "geladen" : "Abbild"})`).toContain("Ziel AC");
        expect(scopedReadStats.packages - p1).toBe(1);
      }
    } finally { abbildConfig.minBytes = min; }
    expect(fulls, "keine Gesamtsicht").toBe(0);
  }, 300_000);

  it("get_variables liest nur den Kopf (Strang AC)", async () => {
    t.services.docs.evict(fileId);
    await t.services.live.unload(fileId);
    let docs = 0, heads = 0;
    const document = live().document.bind(live());
    const headDocument = live().headDocument.bind(live());
    live().document = async (...a: unknown[]) => { docs++; return document(...a); };
    live().headDocument = async (...a: unknown[]) => { heads++; return headDocument(...a); };
    try {
      const a = await q("get_variables", {});
      expect(a.status, JSON.stringify(a.body)).toBe(200);
      expect(heads, "Kopf gelesen").toBe(1);
      expect(docs, "kein ganzes Dokument").toBe(0);
      expect(live().loaded.get(fileId)?.pages?.size ?? 0, "keine Seite geladen").toBe(0);
      scopedReadOff.add(fileId);
      try { expect(sorted(a.body)).toEqual(sorted((await q("get_variables", {})).body)); } finally { scopedReadOff.delete(fileId); }
      expect(docs, "Bezug über das ganze Dokument").toBeGreaterThan(0);
    } finally { delete live().document; delete live().headDocument; }
  }, 120_000);

  it("Übersichten (Index, Prüfregeln) haben ein Speicherbudget; die zuletzt genutzte Datei bleibt", async () => {
    clearFileIndex();
    const a = await componentIndex(t.services, fileId);
    const one = scanBytes(await scanOfForTest(fileId));
    expect(one, "Schätzung > 0").toBeGreaterThan(0);
    setIndexBudget(Math.ceil(one * 1.5));
    try {
      await componentIndex(t.services, refId);
      expect(indexStats.evicted, "ältere Datei verworfen").toBe(1);
      const s0 = indexStats.scans;
      await componentIndex(t.services, refId);
      expect(indexStats.scans, "zuletzt genutzte bleibt").toBe(s0);
      expect(await componentIndex(t.services, fileId)).toEqual(a);
      expect(indexStats.scans, "verworfene neu gerechnet").toBe(s0 + 1);
      // Review-Korrektur (Befund 12): während der Berechnung wird eine andere Datei zuletzt genutzt – der gerade
      // berechnete Eintrag bleibt trotzdem (statt sofort wieder verworfen zu werden)
      clearFileIndex();
      setIndexBudget(Math.ceil(one * 1.5));
      await componentIndex(t.services, fileId);
      const running = componentIndex(t.services, refId);
      await componentIndex(t.services, fileId);
      await running;
      const s1 = indexStats.scans;
      await componentIndex(t.services, refId);
      expect(indexStats.scans, "gerade berechneter Eintrag bleibt").toBe(s1);
      // Prüfergebnisse zählen im Budget mit: beide Übersichten passen, mit dem Prüfergebnis nicht mehr
      const both = scanBytes(await scanOfForTest(fileId)) + scanBytes(await scanOfForTest(refId));
      clearFileIndex();
      setIndexBudget(INDEX_CACHE_MB_DEFAULT * 1024 * 1024);
      await componentIndex(t.services, fileId);
      const r = await lintIndex(t.services, fileId, {});
      setIndexBudget(Math.ceil(both + lintBytes(r) / 2));
      await componentIndex(t.services, refId);
      expect(indexStats.evicted, "Übersichten + Prüfergebnis über dem Budget").toBe(1);
    } finally {
      setIndexBudget(INDEX_CACHE_MB_DEFAULT * 1024 * 1024);
      clearFileIndex();
    }
  }, 120_000);
  /** Übersicht einer Datei (dieselbe, die componentIndex merkt) */
  const scanOfForTest = async (id: string) => (await stateOf(t.services, id)).entry.scan!;
});
