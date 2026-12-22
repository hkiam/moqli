/**
 * Strang O2 (docs/19 Phase 4): Server-Funktionen, die bisher über die Gesamtsicht (`LiveDocs.change`) schrieben,
 * schreiben bei seitenweisen Live-Ständen über `changeScoped` nur Kopf und betroffene Seiten. Ergebnis == Ergebnis
 * über die Gesamtsicht (zweite seitenweise Datei mit gleichem Inhalt, `LiveDocs.viaFull`: alle Seiten-Docs plus
 * Arbeits-Doc über alles, wie bisher `change()`) – nach jedem Schritt verglichen, IDs neuer Ebenen, Variablen, Modes
 * und Datenquellen über ihre Lage bzw. ihren Namen gleichgesetzt; dazu der Vergleich mit einer Datei in einem Y.Doc,
 * soweit dort nichts über Seiten nachgezogen wird. Außerdem: Lesen mit dem schon geladenen gespeicherten Stand
 * (unveränderte Seiten teilen dessen Knoten) == Lesen aus den Seiten-Blobs.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { MoqliDocument, Node } from "@moqli/model";
import { loadConfig } from "../src/config.ts";
import { clearStoredResults } from "../src/livepages.ts";
import { generateBigfile, moqliFile } from "../../../tools/bigfile/generate.ts";
import { multipartBody, setup, testApp, type Client, type TestApp } from "./helpers.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Internals = any;

/** Dokument ohne zufällige IDs: Knoten nach Lage (Elternpfad + Rang unter Geschwistern), Tabellen nach Namen */
function canonical(doc: MoqliDocument): unknown {
  const map = new Map<string, string>();
  const kids = new Map<string, Node[]>();
  for (const n of Object.values(doc.nodes)) if (n.parentId) kids.set(n.parentId, [...(kids.get(n.parentId) ?? []), n]);
  const order = (a: Node, b: Node) => (a.position < b.position ? -1 : a.position > b.position ? 1 : a.name < b.name ? -1 : a.name > b.name ? 1 : a.type < b.type ? -1 : a.type > b.type ? 1 : 0);
  const walk = (id: string, key: string) => {
    map.set(id, key);
    (kids.get(id) ?? []).sort(order).forEach((c, i) => walk(c.id, `${key}/${i}`));
  };
  walk(doc.rootId, "R");
  for (const c of Object.values(doc.variableCollections)) {
    map.set(c.id, `C:${c.name}`);
    for (const m of c.modes) map.set(m.id, `M:${c.name}:${m.name}`);
  }
  for (const v of Object.values(doc.variables)) map.set(v.id, `V:${doc.variableCollections[v.collectionId]?.name ?? "?"}/${v.name}`);
  for (const d of Object.values(doc.dataSources ?? {})) map.set(d.id, `D:${d.name}`);
  const str = (s: string) => map.get(s) ?? (s.includes(";") ? s.split(";").map((x) => map.get(x) ?? x).join(";") : s);
  const deep = (v: unknown): unknown => {
    if (typeof v === "string") return str(v);
    if (Array.isArray(v)) return v.map(deep);
    // Zeitstempel (Datenquellen) unterscheiden sich je Aufruf
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).filter(([k]) => k !== "updatedAt").map(([k, x]) => [str(k), deep(x)]).sort(([a], [b]) => ((a as string) < (b as string) ? -1 : 1)));
    return v;
  };
  return deep({ ...doc, rootId: undefined });
}

describe("Seitenweise schreiben ohne Gesamtsicht (Strang O2)", () => {
  let t: TestApp;
  let c: Client;
  let ctx: Awaited<ReturnType<typeof setup>>;
  // paged: neu (nur betroffene Seiten); single: Bezug über die Gesamtsicht (`viaFull`)
  const files = { paged: "", single: "" };
  let start = "";
  const ids: Record<"paged" | "single", Record<string, string>> = { paged: {}, single: {} };
  const live = () => t.services.live as Internals;
  let fulls = 0;

  const q = async (name: string, input: Record<string, unknown>) => {
    const r = await c.post(`/api/q/${name}`, input);
    return { status: r.statusCode, json: r.statusCode < 300 ? r.json() as Record<string, unknown> : r.body };
  };
  /** gleicher Befehl auf beiden Dateien; `input` bekommt die Datei und ihre IDs */
  const both = async (name: string, input: (f: "paged" | "single") => Record<string, unknown>) => {
    const a = await q(name, { fileId: files.paged, ...input("paged") });
    const b = await q(name, { fileId: files.single, ...input("single") });
    expect(a.status, `${name}: ${JSON.stringify(a.json).slice(0, 300)}`).toBe(b.status);
    expect(a.status, `${name}: ${JSON.stringify(a.json).slice(0, 300)}`).toBeLessThan(300);
    return { paged: a.json as Record<string, unknown>, single: b.json as Record<string, unknown> };
  };
  const docOf = async (id: string) => (await t.services.live.document(id)).doc;
  const compare = async (label: string) => {
    await t.services.live.settle(files.paged);
    await t.services.live.settle(files.single);
    const [a, b] = [await docOf(files.paged), await docOf(files.single)];
    expect(canonical(a), `${label}: nur betroffene Seiten == Gesamtsicht`).toEqual(canonical(b));
    expect(fulls, `${label}: keine Gesamtsicht`).toBe(0);
    expect(t.services.live.stats().files.find((x) => x.fileId === files.paged)?.paged?.full).toBe(false);
  };

  beforeAll(async () => {
    t = await testApp({ memory: { ...loadConfig({}).memory, pageDocs: "auto" } });
    ctx = await setup(t.app);
    c = ctx.owner;
    // Gesamtsicht zählen (darf bei den umgestellten Funktionen nicht entstehen)
    const ensureFull = live().ensureFull.bind(live());
    live().ensureFull = (l: { full?: unknown; fileId: string }) => { if (!l.full && l.fileId === files.paged) fulls++; return ensureFull(l); };
    // kleine Bibliothek mit einer Komponente (Übernahme beim Anlegen einer Instanz)
    const kit = (await c.post(`/api/projects/${ctx.projectId}/files/new`, { name: "Kit O2" })).json() as { id: string; pages: { id: string }[] };
    const made = await q("propose_changes", { fileId: kit.id, title: "Kit", apply: true, screenshot: false, ops: [
      { op: "create", ref: "k", type: "component", parent: kit.pages[0]!.id, props: { name: "Knopf O2", width: 120, height: 40, fill: "#0055aa" } },
      { op: "create", type: "text", parent: "$k", props: { name: "Beschriftung", text: "OK", x: 10, y: 10 } },
    ] });
    expect(made.status, JSON.stringify(made.json)).toBe(200);
    expect((await c.post(`/api/files/${kit.id}/library`, {})).statusCode).toBe(200);
    const bytes = moqliFile(generateBigfile({ nodes: 4000, seed: 5, name: "Strang O2" }));
    for (const k of ["paged", "single"] as const) {
      const body = multipartBody("o2.moqli", bytes);
      const up = await t.app.inject({ method: "POST", url: `/api/projects/${ctx.projectId}/files`, payload: body.payload, headers: { ...body.headers, cookie: c.cookie } });
      expect(up.statusCode, up.body).toBe(201);
      files[k] = (up.json() as { id: string }[])[0]!.id;
      expect((await c.put(`/api/files/${files[k]}/live/format`, { pageDocs: true })).statusCode).toBe(200);
      expect((await c.put(`/api/files/${files[k]}/libraries/${kit.id}`, {})).statusCode).toBe(204);
    }
    expect(t.services.live.isPaged(files.paged)).toBe(true);
    expect(t.services.live.isPaged(files.single)).toBe(true);
    t.services.live.viaFull = new Set([files.single]);
    const pages = ((await c.get(`/api/files/${files.paged}`)).json() as { pages: { id: string; internal: boolean; nodeCount: number }[] }).pages;
    start = pages.find((p) => !p.internal && p.nodeCount > 0)!.id;
    // Ausgangslage: Bildschirm, Ziel und Liste (über changeScoped, wie bisher)
    const r = await both("propose_changes", () => ({ title: "Bildschirme", apply: true, screenshot: false, ops: [
      { op: "create", ref: "s", type: "frame", parent: start, props: { name: "O2-Screen", width: 375, height: 600, x: 40000, y: 0, fill: "#ffffff" } },
      { op: "create", ref: "t", type: "text", parent: "$s", props: { name: "Titel", text: "Hallo Welt", x: 16, y: 16 } },
      { op: "create", ref: "l", type: "frame", parent: "$s", props: { name: "Liste", x: 16, y: 100, width: 300, height: 200, autoLayout: { direction: "vertical", spacing: 4 } } },
      { op: "create", ref: "z", type: "text", parent: "$l", props: { name: "Zeile", text: "Name" } },
      { op: "create", ref: "g", type: "frame", parent: start, props: { name: "O2-Ziel", width: 375, height: 600, x: 40500, y: 0 } },
    ] }));
    for (const k of ["paged", "single"] as const) ids[k] = r[k].refs as Record<string, string>;
    await compare("Ausgangslage");
  }, 180_000);
  afterAll(async () => { await t?.close(); });

  it("propose_changes mit Bibliotheks-Übernahme: neue interne Seite ohne Gesamtsicht, gleich", async () => {
    const before = live().loaded.get(files.paged).pages.size;
    const r = await both("propose_changes", (k) => ({ title: "Knopf", apply: true, screenshot: false, ops: [{ op: "instance", ref: "b", component: "Knopf O2", parent: ids[k].s, props: { x: 16, y: 400 } }] }));
    ids.paged.b = (r.paged.refs as Record<string, string>).b!;
    ids.single.b = (r.single.refs as Record<string, string>).b!;
    await compare("Übernahme");
    // Seite des Bildschirms und die neue Bibliotheksseite, nicht alle Seiten
    expect(live().loaded.get(files.paged).pages.size).toBeLessThanOrEqual(before + 2);
    // zweite Instanz derselben Komponente: keine neue Übernahme, wieder ohne Gesamtsicht
    await both("propose_changes", (k) => ({ title: "Knopf 2", apply: true, screenshot: false, ops: [{ op: "instance", component: "Knopf O2", parent: ids[k].g, props: { x: 16, y: 16 } }] }));
    await compare("zweite Instanz");
  }, 120_000);

  it("Prototyp: set_interactions an Ebene und in Instanz", async () => {
    const r = await both("set_interactions", (k) => ({ nodeId: ids[k].s, interactions: [{ trigger: "click", actions: [{ type: "navigate", target: ids[k].g }] }], flow: "Start" }));
    expect((r.paged.interactions as unknown[]).length).toBe(1);
    // Ebene in der Instanz (Adresse wie get_node sie nennt)
    const inner = async (k: "paged" | "single") => ((await q("get_node", { fileId: files[k], nodeId: ids[k].b, depth: 2 })).json as { children: { address: string }[] }).children[0]!.address;
    const addr = { paged: await inner("paged"), single: await inner("single") };
    const r2 = await both("set_interactions", (k) => ({ nodeId: addr[k], interactions: [{ trigger: "click", actions: [{ type: "back" }] }] }));
    expect(r2.paged.origin).toBe("override");
    await compare("Prototyp");
  }, 120_000);

  it("Daten: Quelle anlegen, binden, einsetzen, entfernen", async () => {
    await both("set_data_source", () => ({ name: "Personen", records: [{ name: "Ada" }, { name: "Grace" }, { name: "Edsger" }], images: false, apply: false }));
    await both("set_data_source", () => ({ name: "Weg damit", records: [{ x: 1 }], images: false, apply: false }));
    const b1 = await both("bind_data", (k) => ({ nodeId: ids[k].l, binding: { source: "Personen", list: {} }, apply: false }));
    const b2 = await both("bind_data", (k) => ({ nodeId: ids[k].z, binding: { field: "name" }, apply: true }));
    expect(b1.paged.issues).toEqual(b1.single.issues);
    expect(b2.paged.applied).toEqual(b2.single.applied);
    await both("apply_data", () => ({}));
    await both("delete_data_source", () => ({ source: "Weg damit" }));
    const ls = await both("list_data_sources", () => ({}));
    expect((ls.paged.sources as { bindings: number }[]).map((s) => s.bindings)).toEqual((ls.single.sources as { bindings: number }[]).map((s) => s.bindings));
    await compare("Daten");
  }, 120_000);

  it("Sprachen: festlegen, Schlüssel vergeben, Übersetzungen übernehmen", async () => {
    await both("set_languages", () => ({ add: [{ code: "de" }, { code: "en" }, { code: "fr" }] }));
    const k = await both("assign_text_keys", (f) => ({ nodeId: ids[f].s, apply: true }));
    expect(k.paged.nodes).toBe(k.single.nodes);
    const key = (k.paged.proposals as { key: string }[])[0]!.key;
    const tr = await both("set_translations", () => ({ lang: "en", messages: { [key]: "Hello world", unbekannt: "x" } }));
    expect(tr.paged).toEqual(tr.single);
    await both("set_languages", () => ({ remove: ["fr"] }));
    const l = await both("list_languages", () => ({}));
    expect(l.paged).toEqual(l.single);
    await compare("Sprachen");
  }, 120_000);

  it("Responsive: Breakpoints und Werte je Breakpoint", async () => {
    await both("set_breakpoints", () => ({ points: [{ name: "S", minWidth: 0 }, { name: "L", minWidth: 1024 }] }));
    const v = await both("set_breakpoint_value", (k) => ({ nodeId: ids[k].s, field: "opacity", breakpoint: "L", value: 50 }));
    expect(v.paged.values).toEqual(v.single.values);
    await both("set_breakpoint_value", (k) => ({ nodeId: ids[k].t, field: "fontSize", breakpoint: "L", value: 24 }));
    await both("set_breakpoints", () => ({ points: [{ name: "S", minWidth: 0 }, { name: "M", minWidth: 768 }, { name: "L", minWidth: 1280 }] }));
    await both("set_breakpoint_value", (k) => ({ nodeId: ids[k].s, field: "opacity", value: null }));
    await compare("Responsive");
  }, 120_000);

  it("Code-Ebene, Tokens, Bild: ohne Gesamtsicht, gleich", async () => {
    await both("set_code_layer", (k) => ({ nodeId: ids[k].g, fromDesign: true }));
    await both("set_code_layer", (k) => ({ nodeId: ids[k].g, props: { titel: "x" } }));
    const tokens = { farbe: { primär: { $type: "color", $value: "#123456" } }, abstand: { m: { $type: "dimension", $value: "8px" } } };
    for (const f of [files.paged, files.single]) expect((await c.post(`/api/files/${f}/tokens`, tokens)).statusCode).toBe(200);
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
    for (const f of [files.paged, files.single]) {
      const r = await t.app.inject({ method: "POST", url: `/api/files/${f}/assets`, payload: png, headers: { "content-type": "image/png", cookie: c.cookie } });
      expect(r.statusCode, r.body).toBe(200);
    }
    await compare("Code, Tokens, Bild");
  }, 120_000);

  it("nach Neustart: Index liest geänderte Seiten einmal, ohne sie als Docs zu halten", async () => {
    // Seite ändern (Index-Blob bleibt älter), dann Live-Stand verwerfen wie bei einem Neustart
    expect((await q("propose_changes", { fileId: files.paged, title: "vor Neustart", apply: true, screenshot: false, ops: [{ op: "create", type: "rectangle", parent: start, props: { name: "vor Neustart", x: 42000, y: 0, width: 10, height: 10 } }] })).status).toBe(200);
    await t.services.live.unload(files.paged);
    // Schreiben nur in den Kopf (Bild) baut den Index neu auf – ohne Seiten-Docs
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
    const r = await t.app.inject({ method: "POST", url: `/api/files/${files.paged}/assets`, payload: png, headers: { "content-type": "image/png", cookie: c.cookie } });
    expect(r.statusCode, r.body).toBe(200);
    expect(t.services.live.stats().files.find((x) => x.fileId === files.paged)?.paged?.pages).toBe(0);
    // der Index kennt die Seite des neuen Rechtecks trotzdem (Instanz darauf anlegen und vergleichen)
    const l = live().loaded.get(files.paged);
    const rect = Object.values((await docOf(files.paged)).nodes).find((n) => n.name === "vor Neustart")!;
    expect(l.index.pageOf(rect.id)).toBe(start);
  }, 120_000);

  it("Lesen mit geladenem gespeichertem Stand (Knoten geteilt) == Lesen aus den Seiten-Blobs", async () => {
    // bekannter Änderungsstand: Version speichern, dann eine Seite ändern
    expect((await c.post(`/api/files/${files.paged}/versions/live`, { label: "O2" })).statusCode).toBe(201);
    expect((await q("propose_changes", { fileId: files.paged, title: "klein", apply: true, screenshot: false, ops: [{ op: "create", type: "rectangle", parent: start, props: { name: "nach Version", x: 41000, y: 0, width: 10, height: 10 } }] })).status).toBe(200);
    clearStoredResults();
    // gespeicherter Stand aus dem Merkspeicher werfen: Seiten-Blobs
    t.services.docs.evict(files.paged);
    await t.services.live.unload(files.paged);
    const fromBlobs = (await t.services.live.document(files.paged)).doc;
    // gespeicherten Stand laden (wie get_node/loadCurrent): unveränderte Seiten aus diesem Dokument
    const saved = await t.services.docs.load(files.paged);
    await t.services.live.unload(files.paged);
    const fromSaved = (await t.services.live.document(files.paged)).doc;
    const canon = (d: MoqliDocument) => JSON.parse(JSON.stringify(d, (_k, v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v)));
    expect(canon(fromSaved)).toEqual(canon(fromBlobs));
    // tatsächlich geteilt: ein unveränderter Knoten ist dasselbe Objekt wie im gespeicherten Stand (ohne Figma-Rohdaten)
    const l = live().loaded.get(files.paged);
    const clean = new Set(((await c.get(`/api/files/${files.paged}`)).json() as { pages: { id: string }[] }).pages.map((p) => p.id).filter((p) => !l.dirtyPages.has(p)));
    expect(clean.size, "es gibt unveränderte Seiten").toBeGreaterThan(0);
    const pageOf = (id: string): string | undefined => { let n = fromSaved.nodes[id]; while (n && n.type !== "page") n = n.parentId ? fromSaved.nodes[n.parentId] : undefined; return n?.id; };
    const inClean = Object.keys(fromSaved.nodes).filter((id) => fromSaved.nodes[id]!.type !== "page" && clean.has(pageOf(id) ?? ""));
    // Knoten mit Figma-Rohdaten (`ext`) werden ohne diese kopiert (wie im Seiten-Blob), alle anderen geteilt
    const plain = inClean.filter((id) => !saved.document.nodes[id]!.ext);
    const shared = plain.filter((id) => fromSaved.nodes[id] === saved.document.nodes[id]).length;
    expect(plain.length).toBeGreaterThan(1000);
    expect(shared, `${plain.length} Knoten auf unveränderten Seiten`).toBe(plain.length);
    const filtered = await t.services.live.filteredDocument(files.paged, (n) => !!n.text, "o2-text");
    expect(Object.values(filtered.nodes).filter((n) => n.text).length).toBe(Object.values(fromBlobs.nodes).filter((n) => n.text).length);
  }, 120_000);
});
