/**
 * Strang V (docs/19 Phase 4): MCP- und Agenten-Werkzeuge großer Dateien ohne das ganze Dokument –
 * `propose_changes` (planen auf dem Seitenpaket samt Komponentenkatalog, Prüfregeln über den Katalog),
 * `generate_code`/`inspect_node` (Paket mit ganzen Varianten-Sets), `get_prototype` (Seitenpaket), Daten (Paket der
 * gebundenen Ebenen), Sprachen (Texte mit Schlüssel) und `get_dump` (Knoten/Seite über das Paket, Folgeabschnitte der
 * ganzen Datei seitenweise). Geprüft wird jeweils: gleiches Ergebnis wie über das ganze Dokument (zweite Datei aus
 * derselben Quelle mit `viaFull` bzw. `scopedReadOff`), Paket tatsächlich benutzt, keine Gesamtsicht.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildChildIndex, findComponent, type MoqliDocument, type Node } from "@moqli/model";
import { languageStats } from "@moqli/io-code";
import { sourceTexts } from "@moqli/model";
import { loadConfig } from "../src/config.ts";
import { clearDumpEntries, dumpCollects } from "../src/dumpqueries.ts";
import { clearStoredResults } from "../src/livepages.ts";
import { clearPackageCaches } from "../src/pagepackage.ts";
import { scopedPlanStats } from "../src/scopedplan.ts";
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

describe("Agenten-Werkzeuge ohne das ganze Dokument (Strang V)", () => {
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
    const kit = (await c.post(`/api/projects/${ctx.projectId}/files/new`, { name: "Kit V" })).json() as { id: string; pages: { id: string }[] };
    const made = await c.post("/api/q/propose_changes", { fileId: kit.id, title: "Kit", apply: true, screenshot: false, ops: [
      { op: "create", ref: "k", type: "component", parent: kit.pages[0]!.id, props: { name: "Knopf V", width: 120, height: 40, fill: "#0055aa" } },
      { op: "create", type: "text", parent: "$k", props: { name: "Beschriftung", text: "OK", x: 10, y: 10 } },
    ] });
    expect(made.statusCode, made.body).toBe(200);
    expect((await c.post(`/api/files/${kit.id}/library`, {})).statusCode).toBe(200);
    const bytes = moqliFile(generateBigfile({ nodes: 4000, seed: 11, name: "Strang V" }));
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

  it("propose_changes plant auf dem Seitenpaket: Ergebnis wie über das ganze Dokument", async () => {
    const doc = await fullDoc();
    const children = buildChildIndex(doc);
    const set = Object.values(doc.nodes).find((n) => n.type === "component-set" && !n.library && (children.get(n.id) ?? []).length > 2)!;
    expect(set, "Set in der Testdatei").toBeDefined();
    const variant = parseVariant((children.get(set.id) ?? [])[1]!.name);
    const pages = (children.get(doc.rootId) ?? []).filter((p) => p.type === "page" && p.id !== start && (children.get(p.id) ?? []).length);
    const other = (children.get(pages[0]!.id) ?? []).find((n) => n.type === "frame")!;
    expect(other, "Rahmen auf einer anderen Seite").toBeDefined();
    const s0 = { ...scopedPlanStats };
    const p0 = scopedReadStats.packages;
    t.services.docs.evict(fileId);
    await t.services.live.unload(fileId);
    clearPackageCaches();
    // 1. Bildschirm mit Text und Bibliotheksinstanz (Übernahme)
    const made = await both("propose_changes", () => ({ title: "V1", apply: true, screenshot: false, ops: [
      { op: "create", ref: "s", type: "frame", parent: start, props: { name: "V-Screen", width: 375, height: 600, x: 50000, y: 0, fill: "#ffffff" } },
      { op: "create", ref: "t", type: "text", parent: "$s", props: { name: "Titel", text: "Hallo Welt", x: 16, y: 16 } },
      { op: "instance", ref: "b", component: "Knopf V", parent: "$s", props: { x: 16, y: 80 } },
    ] }));
    expect(t.services.docs.peekSettled(fileId), "gespeichertes Dokument nicht geladen").toBeUndefined();
    expect(made.file.rules, "Prüfregeln gelaufen").toBeDefined();
    expect(sortedFindings(made.file), "Befunde gleich").toEqual(sortedFindings(made.ref));
    await compare("Bildschirm");
    const ids = { file: made.file.refs as Record<string, string>, ref: made.ref.refs as Record<string, string> };
    // 2. Bibliotheksinstanz ohne Übernahme (schon übernommen), lokale Set-Instanz mit Variante (Set auf anderer Seite)
    await both("propose_changes", (k) => ({ title: "V2", apply: true, screenshot: false, ops: [
      { op: "instance", component: "Knopf V", parent: ids[k].s, props: { x: 16, y: 140 } },
      { op: "instance", component: set.name, parent: ids[k].s, props: { x: 16, y: 200, variant } },
      { op: "instance", component: set.id, parent: ids[k].s, props: { x: 16, y: 300 } },
    ] }));
    await compare("Instanzen");
    // 3. Ändern, Verschieben und Löschen auf einer anderen Seite
    await both("propose_changes", (k) => ({ title: "V3", apply: true, screenshot: false, ops: [
      { op: "update", id: other.id, props: { name: "Umbenannt V", opacity: 0.5 } },
      { op: "update", id: ids[k].t, props: { text: "Neuer Titel" } },
      { op: "create", type: "rectangle", parent: other.id, props: { name: "Kasten", width: 10, height: 10 } },
    ] }));
    await compare("Ändern auf anderer Seite");
    const kids = children.get(other.id) ?? [];
    if (kids.length) {
      await both("propose_changes", () => ({ title: "V4", apply: true, screenshot: false, ops: [{ op: "delete", id: kids[kids.length - 1]!.id }] }));
      await compare("Löschen");
    }
    expect(scopedPlanStats.scoped - s0.scoped, "auf dem Paket geplant").toBeGreaterThanOrEqual(4);
    expect(scopedPlanStats.whole - s0.whole, `kein Rückfall: ${scopedPlanStats.reasons.join("; ")}`).toBe(0);
    // 4. Änderung an einer vorhandenen Komponente: Instanzen auf allen Seiten ziehen nach – über das ganze Dokument
    const comp = (children.get(set.id) ?? [])[0]!;
    await both("propose_changes", () => ({ title: "V5", apply: true, screenshot: false, ops: [{ op: "update", id: comp.id, props: { opacity: 0.9 } }] }));
    await compare("Komponente geändert");
    expect(scopedPlanStats.whole - s0.whole, "Komponente: Rückfall aufs ganze Dokument").toBe(1);
    // 5. Fehler: gleicher Fehler, nichts geschrieben
    const bad = await both("propose_changes", () => ({ title: "V6", apply: true, screenshot: false, ops: [{ op: "instance", component: "Gibt es nicht V", parent: start }] }), 400);
    expect(sorted(bad.file)).toEqual(sorted(bad.ref));
    await compare("Fehler");
    expect(scopedReadStats.packages - p0, "Lesen nach dem Schreiben über Pakete").toBeGreaterThan(0);
    expect(fulls, "keine Gesamtsicht").toBe(0);
  }, 300_000);

  it("Daten und Sprachen: Paket der gebundenen Ebenen bzw. Texte mit Schlüssel == ganzes Dokument", async () => {
    const doc = await fullDoc();
    const text = (k: "file" | "ref") => k;
    void text;
    const made = await both("propose_changes", () => ({ title: "Daten", apply: true, screenshot: false, ops: [
      { op: "create", ref: "s", type: "frame", parent: start, props: { name: "Daten-Screen", width: 375, height: 600, x: 70000, y: 0 } },
      { op: "create", ref: "t", type: "text", parent: "$s", props: { name: "Name", text: "?", x: 16, y: 16 } },
      { op: "create", ref: "l", type: "frame", parent: "$s", props: { name: "Liste", width: 300, height: 200, x: 16, y: 60 } },
      { op: "create", ref: "z", type: "text", parent: "$l", props: { name: "Zeile", text: "?", x: 0, y: 0 } },
    ] }));
    const ids = { file: made.file.refs as Record<string, string>, ref: made.ref.refs as Record<string, string> };
    const s0 = { ...scopedPlanStats };
    const sd = await both("set_data_source", () => ({ name: "Personen", records: [{ name: "Ada", alter: 36 }, { name: "Grace", alter: 45 }, { name: "Linus", alter: 28 }], images: false, apply: false }));
    expect(sorted(canonicalBody(sd.file))).toEqual(sorted(canonicalBody(sd.ref)));
    const b1 = await both("bind_data", (k) => ({ nodeId: ids[k].t, binding: { source: "Personen", field: "name", record: 1 }, apply: true }));
    const noSource = (b: Record<string, unknown>) => ({ ...b, nodeId: 0, binding: { ...(b.binding as object), source: 0 } });
    expect(sorted(noSource(b1.file))).toEqual(sorted(noSource(b1.ref)));
    await both("bind_data", (k) => ({ nodeId: ids[k].l, binding: { source: "Personen", list: {} }, apply: false }));
    await both("bind_data", (k) => ({ nodeId: ids[k].z, binding: { template: "{name} ({alter})" }, apply: true }));
    await compare("Daten gebunden");
    const ap = await both("apply_data", () => ({}));
    expect(sorted(ap.file)).toEqual(sorted(ap.ref));
    await compare("Daten eingesetzt");
    await both("apply_data", (k) => ({ nodeId: ids[k].s }));
    await compare("Daten unterhalb einer Ebene");
    const ls = await both("list_data_sources", () => ({}));
    expect(sorted(canonicalBody(ls.file))).toEqual(sorted(canonicalBody(ls.ref)));
    await same("list_data_sources", {}, { packages: true });
    await same("get_data_source", { source: "Personen", limit: 2 }, { packages: true });
    expect(scopedPlanStats.scoped - s0.scoped, "Daten auf dem Paket geplant").toBeGreaterThanOrEqual(4);
    expect(scopedPlanStats.whole - s0.whole, `kein Rückfall: ${scopedPlanStats.reasons.join("; ")}`).toBe(0);
    // Sprachen
    await both("set_languages", () => ({ add: [{ code: "de" }, { code: "en" }] }));
    await both("assign_text_keys", (k) => ({ nodeId: ids[k].s, apply: true }));
    await compare("Schlüssel");
    const keyed = (await fullDoc());
    const keys = [...sourceTexts(keyed).keys()];
    expect(keys.length).toBeGreaterThan(0);
    const tr = await both("set_translations", () => ({ lang: "en", messages: { [keys[0]!]: "Hello", "gibt.es.nicht": "x", ...(keys[1] ? { [keys[1]]: "{kaputt" } : {}) } }));
    expect(sorted(tr.file)).toEqual(sorted(tr.ref));
    await compare("Übersetzungen");
    const ll = await q("list_languages", {});
    const whole = await fullDoc();
    expect(sorted(ll.body)).toEqual(sorted({ languages: languageStats(whole), keys: sourceTexts(whole).size }));
    const gt = await both("get_translations", () => ({ lang: "en", format: "json" }));
    expect(gt.file).toEqual(gt.ref);
    void doc;
    expect(fulls, "keine Gesamtsicht").toBe(0);
  }, 300_000);

  it("gleichnamige Komponenten: dieselbe Wahl im Paket, im Katalog und im ganzen Dokument", async () => {
    const page2 = ((await c.get(`/api/files/${fileId}`)).json() as { pages: { id: string; internal: boolean; nodeCount: number }[] }).pages.filter((p) => !p.internal && p.nodeCount > 0)[1]!.id;
    for (const pg of [start, page2]) {
      const r = await q("propose_changes", { title: "Doppelt", apply: true, screenshot: false, ops: [
        { op: "create", type: "component", parent: pg, props: { name: "Doppelt V", width: 20, height: 20, x: 60000, y: 0 } },
      ] });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
    }
    const made = await q("propose_changes", { title: "Wahl", apply: true, screenshot: false, ops: [{ op: "instance", ref: "i", component: "Doppelt V", parent: start, props: { x: 60100, y: 0 } }] });
    expect(made.status, JSON.stringify(made.body)).toBe(200);
    await t.services.live.settle(fileId);
    const doc = await fullDoc();
    const inst = doc.nodes[(made.body as { refs: Record<string, string> }).refs.i!]!;
    const want = findComponent(doc, "Doppelt V")!;
    expect(inst.component?.componentId, "Instanz der Komponente, die findComponent im ganzen Dokument wählt").toBe(want.id);
    // Reihenfolge der Knoten egal (Paket, Katalog, ganzes Dokument liefern sie verschieden)
    const reversed = { ...doc, nodes: Object.fromEntries(Object.entries(doc.nodes).reverse()) };
    expect(findComponent(reversed, "Doppelt V")!.id).toBe(want.id);
  }, 120_000);

  it("generate_code, inspect_node und get_prototype über das Seitenpaket == über das ganze Dokument", async () => {
    t.services.docs.evict(fileId);
    await t.services.live.unload(fileId);
    clearPackageCaches();
    const doc = await fullDoc();
    const children = buildChildIndex(doc);
    const pages = (children.get(doc.rootId) ?? []).filter((p) => p.type === "page" && (children.get(p.id) ?? []).length);
    const screens = pages.slice(0, 3).map((p) => (children.get(p.id) ?? []).find((n) => n.type === "frame")).filter((n): n is Node => !!n);
    const inst = Object.values(doc.nodes).filter((n) => n.type === "instance" && n.component && doc.nodes[n.component.componentId]).slice(0, 3);
    const variantOf = Object.values(doc.nodes).find((n) => n.type === "component" && n.parentId && doc.nodes[n.parentId]?.type === "component-set");
    const ids = [...screens.map((n) => n.id), ...inst.map((n) => n.id), ...(variantOf ? [variantOf.id] : [])];
    expect(ids.length).toBeGreaterThan(4);
    for (const id of ids) {
      await same("generate_code", { nodeId: id, target: "react" });
      await same("inspect_node", { nodeId: id });
    }
    // Interaktion auf eine andere Seite: Name des Ziels kommt aus dem ganzen Dokument (Rückfall), Ergebnis gleich
    const r = await q("set_interactions", { nodeId: screens[0]!.id, interactions: [{ trigger: "click", actions: [{ type: "navigate", target: screens[1]!.id }] }] });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    await same("inspect_node", { nodeId: screens[0]!.id }, { packages: true });
    for (const p of pages.slice(0, 3)) await same("get_prototype", { pageId: p.id, limit: 50 }, { packages: true });
    // Seite ohne Verweise auf andere Seiten: wirklich nur das Paket
    const g0 = scopedReadStats.packages;
    const p1 = pages[2]!.id;
    const out = await q("get_prototype", { pageId: p1, limit: 50 });
    expect(out.status).toBe(200);
    expect(scopedReadStats.packages - g0).toBeGreaterThan(0);
    expect(fulls, "keine Gesamtsicht").toBe(0);
  }, 300_000);

  it("get_dump: Knoten und Seite über das Paket, Folgeabschnitte der ganzen Datei seitenweise", async () => {
    t.services.docs.evict(fileId);
    await t.services.live.unload(fileId);
    clearPackageCaches();
    clearStoredResults();
    const doc = await fullDoc();
    const children = buildChildIndex(doc);
    const pages = (children.get(doc.rootId) ?? []).filter((p) => p.type === "page" && (children.get(p.id) ?? []).length);
    const node = (children.get(pages[1]!.id) ?? [])[0]!.id;
    for (const input of [{ pageId: pages[0]!.id }, { nodeId: node }, { nodeId: node, resolveInstances: true }, { pageId: pages[1]!.id, derived: true }]) {
      clearDumpEntries();
      await same("get_dump", { ...input, limit: 50 }, { strip: ["createdAt"] });
    }
    // raw: Tabellen mit allen Pfaden der Datei – weiter über das ganze Dokument, Ergebnis gleich
    clearDumpEntries();
    await same("get_dump", { pageId: pages[1]!.id, raw: true, limit: 50 }, { strip: ["createdAt"], packages: false });
    // ganze Datei: Abschnitte mit gemerkter Liste == Abschnitte seitenweise (Liste nach jedem Abschnitt vergessen)
    for (const resolveInstances of [false, true]) {
      clearDumpEntries();
      const limit = 700;
      const read = async (forget: boolean) => {
        const nodes: unknown[] = [];
        let cursor: string | undefined;
        let count = 0;
        for (let i = 0; i < 100; i++) {
          if (forget && i > 0) clearDumpEntries();
          const r = await q("get_dump", { limit, resolveInstances, ...(cursor ? { cursor } : {}) });
          expect(r.status, JSON.stringify(r.body).slice(0, 300)).toBe(200);
          const b = r.body as { nodes: unknown[]; nextCursor: string | null; nodeCount: number };
          nodes.push(...b.nodes);
          count = b.nodeCount;
          if (!b.nextCursor) break;
          cursor = b.nextCursor;
        }
        return { nodes, count };
      };
      const kept = await read(false);
      const c0 = dumpCollects.count;
      const paged = await read(true);
      expect(paged.count).toBe(kept.count);
      expect(paged.nodes.length, "alle Einträge").toBe(kept.count);
      expect(paged.nodes).toEqual(kept.nodes);
      expect(dumpCollects.count - c0, "Folgeabschnitte bauen nur Seiten neu auf").toBeGreaterThan(1);
    }
  }, 300_000);
});

/** Variantenname „A=x, B=y“ als Objekt */
function parseVariant(name: string): Record<string, string> {
  return Object.fromEntries(name.split(",").map((p) => p.split("=").map((x) => x.trim())).filter((p) => p.length === 2)) as Record<string, string>;
}
/** Befunde einer propose_changes-Antwort ohne zufällige IDs */
function sortedFindings(b: Record<string, unknown>): unknown {
  const refs = Object.entries((b.refs ?? {}) as Record<string, string>);
  let text = JSON.stringify(b.rules ?? null);
  for (const [k, id] of refs) text = text.split(id).join(`ref:${k}`);
  return JSON.parse(text);
}
/** Antwort ohne Zeitstempel und Quell-IDs */
function canonicalBody(b: unknown): unknown {
  return JSON.parse(JSON.stringify(b, (k, v) => (k === "updatedAt" || k === "id" ? 0 : v)));
}
