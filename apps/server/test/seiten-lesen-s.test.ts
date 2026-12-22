/**
 * Strang S (docs/19 Phase 4): MCP-Lesen an einzelnen Knoten über das Seitenpaket der Seite des Knotens (Kopf, Seite,
 * Hülle) statt über das ganze Dokument – mit und ohne Live-Änderungen, mit geladenen, geänderten und unveränderten
 * Seiten. Geprüft wird:
 *   - das Paket selbst == `pagePackage` auf dem ganzen Live-Dokument (Knoten, Pfade, Tabellen);
 *   - die Antworten der umgestellten Werkzeuge == Antworten über das ganze Dokument (`scopedReadOff`, gleiche Datei);
 *   - es wurde tatsächlich das Paket gelesen (kein ganzes gespeichertes Dokument, keine Gesamtsicht).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildChildIndex, pagePackage, type MoqliDocument, type Node } from "@moqli/model";
import { loadConfig } from "../src/config.ts";
import { clearStoredResults, livePackageStats } from "../src/livepages.ts";
import { clearPackageCaches } from "../src/pagepackage.ts";
import { scopedReadOff, scopedReadOn, scopedReadStats } from "../src/scopedread.ts";
import { generateBigfile, moqliFile } from "../../../tools/bigfile/generate.ts";
import { multipartBody, setup, testApp, type Client, type TestApp } from "./helpers.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Internals = any;

/** Dokument ohne zufällige IDs neuer Ebenen: Knoten nach Lage (Elternpfad + Rang), wie in seiten-schreiben-o2.test.ts */
function canonical(doc: MoqliDocument): unknown {
  const map = new Map<string, string>();
  const kids = new Map<string, Node[]>();
  for (const n of Object.values(doc.nodes)) if (n.parentId) kids.set(n.parentId, [...(kids.get(n.parentId) ?? []), n]);
  const order = (a: Node, b: Node) => (a.position < b.position ? -1 : a.position > b.position ? 1 : a.name < b.name ? -1 : a.name > b.name ? 1 : a.type < b.type ? -1 : a.type > b.type ? 1 : 0);
  const walk = (id: string, key: string) => { map.set(id, key); (kids.get(id) ?? []).sort(order).forEach((c, i) => walk(c.id, `${key}/${i}`)); };
  walk(doc.rootId, "R");
  // neue Variablen, Collections und Modes (Responsive) bekommen zufällige IDs: nach Namen abbilden
  for (const c of Object.values(doc.variableCollections ?? {})) {
    map.set(c.id, `C:${c.name}`);
    for (const m of c.modes) map.set(m.id, `M:${c.name}/${m.name}`);
  }
  for (const v of Object.values(doc.variables ?? {})) map.set(v.id, `V:${doc.variableCollections?.[v.collectionId]?.name ?? v.collectionId}/${v.name}`);
  const str = (x: string) => map.get(x) ?? (x.includes(";") ? x.split(";").map((y) => map.get(y) ?? y).join(";") : x);
  const deep = (v: unknown): unknown => {
    if (typeof v === "string") return str(v);
    if (Array.isArray(v)) return v.map(deep);
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [str(k), deep(x)]).sort(([a], [b]) => ((a as string) < (b as string) ? -1 : 1)));
    return v;
  };
  return deep({ ...doc, rootId: undefined });
}

const sorted = (v: unknown): unknown => JSON.parse(JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x)));

describe("MCP-Lesen über das Seitenpaket (Strang S)", () => {
  let t: TestApp;
  let c: Client;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let fileId = "";
  /** zweite Datei aus derselben Quelle: Pläne über das ganze Dokument (`viaFull`) als Bezug */
  let refId = "";
  let start = "";
  let fulls = 0;
  const live = () => t.services.live as Internals;
  const refs: Record<string, string> = {};

  const q = async (name: string, input: Record<string, unknown>) => {
    const r = await c.post(`/api/q/${name}`, { fileId, ...input });
    const type = r.headers["content-type"]?.toString() ?? "";
    return { status: r.statusCode, body: r.statusCode >= 300 ? r.body : type.startsWith("application/json") ? r.json() as unknown : type.startsWith("text/") ? r.body : r.rawPayload.toString("base64") };
  };
  /** Werkzeug zweimal: über das Seitenpaket und über das ganze Dokument; Antworten gleich, Paket benutzt */
  const same = async (name: string, input: Record<string, unknown>) => {
    const p0 = scopedReadStats.packages;
    const a = await q(name, input);
    const used = scopedReadStats.packages - p0;
    scopedReadOff.add(fileId);
    try {
      const b = await q(name, input);
      expect(a.status, `${name} ${JSON.stringify(input)}: ${JSON.stringify(a.body).slice(0, 300)}`).toBe(b.status);
      expect(sorted(a.body), `${name} ${JSON.stringify(input)}`).toEqual(sorted(b.body));
    } finally {
      scopedReadOff.delete(fileId);
      // der Vergleich lädt das ganze gespeicherte Dokument – für den nächsten Aufruf wieder vergessen
      t.services.docs.evict(fileId);
    }
    expect(used, `${name}: über das Seitenpaket gelesen`).toBeGreaterThan(0);
    return a.body;
  };
  /** Kommentar an der Ebene (gespeicherter Stand): Seite, Position und Versatz gleich, Paket benutzt */
  const sameComment = async (nodeId: string) => {
    const pick = (r: { status: number; body: unknown }) => {
      if (r.status >= 300) return r;
      const { pageId, nodeAddress, x, y, offsetX, offsetY } = r.body as Record<string, unknown>;
      expect(pageId, `add_comment ${nodeId}: Seite`).toBeTruthy();
      return { status: r.status, pageId, nodeAddress, x, y, offsetX, offsetY };
    };
    const p0 = scopedReadStats.packages;
    const a = pick(await q("add_comment", { nodeId, body: "S" }));
    const used = scopedReadStats.packages - p0;
    scopedReadOff.add(fileId);
    try {
      const b = pick(await q("add_comment", { nodeId, body: "S" }));
      expect(sorted(a), `add_comment ${nodeId}`).toEqual(sorted(b));
    } finally {
      scopedReadOff.delete(fileId);
      t.services.docs.evict(fileId);
    }
    expect(used, "add_comment: über das Seitenpaket gelesen").toBeGreaterThan(0);
  };
  const fullDoc = async () => (await t.services.live.document(fileId)).doc;

  /** Ebenen für die Werkzeuge: Bildschirme, Instanzen (auch Adressen darin), Texte auf mehreren Seiten */
  async function targets(doc: MoqliDocument) {
    const children = buildChildIndex(doc);
    const pages = (children.get(doc.rootId) ?? []).filter((p) => p.type === "page");
    const out: string[] = [];
    for (const p of pages.slice(0, 4)) {
      const tops = children.get(p.id) ?? [];
      if (tops[0]) out.push(tops[0].id);
    }
    const inst = Object.values(doc.nodes).filter((n) => n.type === "instance" && n.component && doc.nodes[n.component.componentId]).slice(0, 3);
    out.push(...inst.map((n) => n.id));
    // Adresse in einer Instanz (wie get_node sie nennt)
    if (inst[0]) {
      const r = await q("get_node", { nodeId: inst[0].id, depth: 2 });
      const kid = (r.body as { children?: { address: string }[] }).children?.[0]?.address;
      if (kid) out.push(kid);
    }
    const text = Object.values(doc.nodes).find((n: Node) => n.type === "text");
    if (text) out.push(text.id);
    return out;
  }

  async function compareTools(label: string) {
    const doc = await fullDoc();
    const ids = [...await targets(doc), ...Object.values(refs)];
    expect(ids.length, label).toBeGreaterThan(5);
    for (const id of ids) {
      await same("get_node", { nodeId: id, depth: 3 });
      await same("get_screenshot", { nodeId: id, scale: 0.5 });
      await same("get_texts", { nodeId: id });
      await same("check_contrast", { nodeId: id });
      await same("check_accessibility", { nodeId: id });
      await same("check_text_expansion", { nodeId: id });
      await same("extract_strings", { nodeId: id });
      await same("export_asset", { nodeId: id, format: "svg" });
      await same("get_code_layer", { nodeId: id });
      await same("measure", { nodeId: id });
      await sameComment(id);
    }
    // Kommentare (Namen der verankerten Ebenen, Filter auf einen Teilbaum)
    await same("list_comments", {});
    await same("list_comments", { nodeId: ids[0] });
    // zwei Ebenen auf verschiedenen Seiten
    await same("measure", { nodeId: ids[0], otherId: ids[1] });
    await same("compare_nodes", { leftId: ids[0], rightId: ids[1] });
    // unbekannte Ebene: gleicher Fehler
    const a = await q("get_node", { nodeId: "gibt:es:nicht" });
    expect(a.status).toBe(404);
  }

  /** Paket je Seite == pagePackage auf dem ganzen Live-Dokument */
  async function comparePackages(label: string) {
    const doc = await fullDoc();
    const children = buildChildIndex(doc);
    const pages = (children.get(doc.rootId) ?? []).filter((p) => p.type === "page");
    for (const p of pages) {
      const want = pagePackage(doc, children, [p.id]);
      const got = (await t.services.live.packageDocument(fileId, { pagesOf: [p.id] }))!.doc;
      expect(Object.keys(got.nodes).sort(), `${label}: Knoten der Seite ${p.name}`).toEqual(Object.keys(want.nodes).sort());
      expect(sorted(got.nodes), `${label}: Knoten der Seite ${p.name}`).toEqual(sorted(want.nodes));
      expect(sorted(got.paths), `${label}: Pfade der Seite ${p.name}`).toEqual(sorted(want.paths));
      expect(sorted({ ...got, nodes: 0, paths: 0, partial: 0 }), `${label}: Tabellen`).toEqual(sorted({ ...want, nodes: 0, paths: 0, partial: 0 }));
    }
  }

  beforeAll(async () => {
    t = await testApp({ memory: { ...loadConfig({}).memory, pageDocs: "auto" } });
    ctx = await setup(t.app);
    c = ctx.owner;
    const ensureFull = live().ensureFull.bind(live());
    live().ensureFull = (l: { full?: unknown; fileId: string }) => { if (!l.full && l.fileId === fileId) fulls++; return ensureFull(l); };
    const kit = (await c.post(`/api/projects/${ctx.projectId}/files/new`, { name: "Kit S" })).json() as { id: string; pages: { id: string }[] };
    const made = await c.post("/api/q/propose_changes", { fileId: kit.id, title: "Kit", apply: true, screenshot: false, ops: [
      { op: "create", ref: "k", type: "component", parent: kit.pages[0]!.id, props: { name: "Knopf S", width: 120, height: 40, fill: "#0055aa" } },
      { op: "create", type: "text", parent: "$k", props: { name: "Beschriftung", text: "OK", x: 10, y: 10 } },
    ] });
    expect(made.statusCode, made.body).toBe(200);
    expect((await c.post(`/api/files/${kit.id}/library`, {})).statusCode).toBe(200);
    const bytes = moqliFile(generateBigfile({ nodes: 4000, seed: 7, name: "Strang S" }));
    for (const k of ["file", "ref"] as const) {
      const body = multipartBody("s.moqli", bytes);
      const up = await t.app.inject({ method: "POST", url: `/api/projects/${ctx.projectId}/files`, payload: body.payload, headers: { ...body.headers, cookie: c.cookie } });
      expect(up.statusCode, up.body).toBe(201);
      const id = (up.json() as { id: string }[])[0]!.id;
      if (k === "file") fileId = id; else refId = id;
      expect((await c.put(`/api/files/${id}/live/format`, { pageDocs: true })).statusCode).toBe(200);
      expect((await c.put(`/api/files/${id}/libraries/${kit.id}`, {})).statusCode).toBe(204);
      expect((await c.post(`/api/files/${id}/versions/live`, { label: "S" })).statusCode).toBe(201);
    }
    scopedReadOn.add(fileId);
    t.services.live.viaFull = new Set([refId]);
    const pages = ((await c.get(`/api/files/${fileId}`)).json() as { pages: { id: string; internal: boolean; nodeCount: number }[] }).pages;
    start = pages.find((p) => !p.internal && p.nodeCount > 0)!.id;
  }, 180_000);
  afterAll(async () => { scopedReadOn.clear(); await t?.close(); });

  it("ohne Live-Änderungen: Paket aus der Ablage v2, ohne das gespeicherte Dokument zu laden", async () => {
    t.services.docs.evict(fileId);
    await t.services.live.unload(fileId);
    clearPackageCaches();
    expect(await t.services.live.dirty(fileId)).toBe(false);
    const r = await q("get_node", { nodeId: start, depth: 1 });
    expect(r.status).toBe(200);
    expect(t.services.docs.peekSettled(fileId), "gespeichertes Dokument nicht geladen").toBeUndefined();
    await compareTools("gespeichert");
  }, 240_000);

  it("mit Live-Änderungen: geladene, geänderte und unveränderte Seiten, auch nach dem Entladen", async () => {
    const r = await c.post("/api/q/propose_changes", { fileId, title: "Bildschirm", apply: true, screenshot: false, ops: [
      { op: "create", ref: "s", type: "frame", parent: start, props: { name: "S-Screen", width: 375, height: 600, x: 40000, y: 0, fill: "#ffffff" } },
      { op: "create", ref: "t", type: "text", parent: "$s", props: { name: "Titel", text: "Hallo Welt", x: 16, y: 16 } },
      { op: "instance", ref: "b", component: "Knopf S", parent: "$s", props: { x: 16, y: 80 } },
    ] });
    expect(r.statusCode, r.body).toBe(200);
    Object.assign(refs, (r.json() as { refs: Record<string, string> }).refs);
    await t.services.live.settle(fileId);
    expect(await t.services.live.dirty(fileId)).toBe(true);
    await comparePackages("geladen");
    await compareTools("geladen");
    // wie nach einem Neustart: geänderte Seiten nicht geladen (einmal lesen), gespeicherter Stand nicht im Speicher
    t.services.docs.evict(fileId);
    await t.services.live.unload(fileId);
    clearStoredResults();
    clearPackageCaches();
    await q("get_node", { nodeId: refs.s!, depth: 1 });
    expect(live().loaded.get(fileId).pages.size, "keine Seiten-Docs geladen").toBe(0);
    expect(t.services.docs.peekSettled(fileId), "gespeichertes Dokument nicht geladen").toBeUndefined();
    await comparePackages("entladen");
    await compareTools("entladen");
    expect(fulls, "keine Gesamtsicht").toBe(0);
  }, 300_000);

  it("Pläne auf dem Seitenpaket (Code-Ebene, Prototyp, Schlüssel) == Pläne auf dem ganzen Dokument", async () => {
    const ids: Record<"file" | "ref", Record<string, string>> = { file: {}, ref: {} };
    const on = (k: "file" | "ref") => (k === "file" ? fileId : refId);
    const both = async (name: string, input: (k: "file" | "ref") => Record<string, unknown>) => {
      const out: Record<string, unknown> = {};
      for (const k of ["file", "ref"] as const) {
        const r = await c.post(`/api/q/${name}`, { fileId: on(k), ...input(k) });
        expect(r.statusCode, `${name} (${k}): ${r.body.slice(0, 300)}`).toBe(200);
        out[k] = r.json();
      }
      return out as Record<"file" | "ref", Record<string, unknown>>;
    };
    const compare = async (label: string) => {
      for (const id of [fileId, refId]) await t.services.live.settle(id);
      const [a, b] = [(await t.services.live.document(fileId)).doc, (await t.services.live.document(refId)).doc];
      expect(canonical(a), `${label}: Seitenpaket == ganzes Dokument`).toEqual(canonical(b));
    };
    const doc = await fullDoc();
    const children = buildChildIndex(doc);
    const pages = (children.get(doc.rootId) ?? []).filter((p) => p.type === "page" && p.id !== start && (children.get(p.id) ?? []).length);
    const other = children.get(pages[0]!.id)![0]!.id;
    expect((await t.services.live.document(refId)).doc.nodes[other], "gleiche IDs in beiden Dateien").toBeDefined();
    // Bezug auf den Stand der Datei bringen (vorheriger Test hat dort einen Bildschirm angelegt)
    const same1 = await c.post("/api/q/propose_changes", { fileId: refId, title: "Bildschirm", apply: true, screenshot: false, ops: [
      { op: "create", ref: "s", type: "frame", parent: start, props: { name: "S-Screen", width: 375, height: 600, x: 40000, y: 0, fill: "#ffffff" } },
      { op: "create", ref: "t", type: "text", parent: "$s", props: { name: "Titel", text: "Hallo Welt", x: 16, y: 16 } },
      { op: "instance", ref: "b", component: "Knopf S", parent: "$s", props: { x: 16, y: 80 } },
    ] });
    expect(same1.statusCode, same1.body).toBe(200);
    await compare("vorher");
    const made = await both("propose_changes", () => ({ title: "S2", apply: true, screenshot: false, ops: [
      { op: "create", ref: "s", type: "frame", parent: start, props: { name: "S2-Screen", width: 375, height: 600, x: 42000, y: 0, fill: "#ffffff" } },
      { op: "create", type: "text", parent: "$s", props: { name: "Titel", text: "Hallo Welt", x: 16, y: 16 } },
      { op: "create", type: "text", parent: "$s", props: { name: "Untertitel", text: "Willkommen bei Moqli", x: 16, y: 40 } },
      { op: "instance", ref: "b", component: "Knopf S", parent: "$s", props: { x: 16, y: 80 } },
    ] }));
    for (const k of ["file", "ref"] as const) ids[k] = made[k].refs as Record<string, string>;
    await compare("Ausgangslage");
    const p0 = { ...livePackageStats };
    await both("set_code_layer", () => ({ nodeId: other, fromDesign: true }));
    await both("set_code_layer", (k) => ({ nodeId: ids[k].s, fromDesign: true }));
    await compare("Code-Ebene");
    await both("set_interactions", (k) => ({ nodeId: ids[k].s, interactions: [{ trigger: "click", actions: [{ type: "navigate", target: other }] }] }));
    const inner = async (k: "file" | "ref") => ((await c.post("/api/q/get_node", { fileId: on(k), nodeId: ids[k].b, depth: 2 })).json() as { children: { address: string }[] }).children[0]!.address;
    const addr = { file: await inner("file"), ref: await inner("ref") };
    await both("set_interactions", (k) => ({ nodeId: addr[k], interactions: [{ trigger: "click", actions: [{ type: "back" }] }] }));
    await compare("Prototyp");
    await both("assign_text_keys", (k) => ({ nodeId: ids[k].s, apply: true }));
    await compare("Schlüssel");
    // Bindungs-Folgen: nur Kopf plus gebundene Knoten (alle Seiten), gleiches Ergebnis
    await both("set_breakpoints", () => ({ points: [{ name: "S", minWidth: 0 }, { name: "L", minWidth: 1024 }] }));
    await both("set_breakpoint_value", (k) => ({ nodeId: ids[k].s, field: "opacity", breakpoint: "L", value: 50 }));
    await compare("Responsive");
    const vars = (await t.services.live.document(fileId)).doc;
    const color = Object.values(vars.variables).find((v) => v.type === "color" && !v.library)!;
    expect(color, "Farbvariable in der Testdatei").toBeDefined();
    const tree: Record<string, unknown> = {};
    let at = tree;
    const parts = color.name.split("/");
    parts.slice(0, -1).forEach((x) => { at = (at[x] = {}) as Record<string, unknown>; });
    at[parts.at(-1)!] = { $type: "color", $value: "#123456" };
    for (const id of [fileId, refId]) {
      const r = await c.post(`/api/files/${id}/tokens?collection=${encodeURIComponent(vars.variableCollections[color.collectionId]!.name)}`, tree);
      expect(r.statusCode, r.body).toBe(200);
      expect((r.json() as { updated: number }).updated).toBeGreaterThan(0);
    }
    await compare("Tokens");
    // nach dem Entladen: geänderte Seiten werden für den Plan einmal gelesen
    for (const id of [fileId, refId]) await t.services.live.unload(id);
    clearStoredResults();
    await both("set_code_layer", () => ({ nodeId: other, remove: true }));
    await compare("Code-Ebene entfernt (entladen)");
    expect(livePackageStats.packages - p0.packages, "Pläne über das Seitenpaket").toBeGreaterThanOrEqual(9);
    expect(livePackageStats.fallbacks - p0.fallbacks, "kein Rückfall").toBe(0);
    expect(fulls, "keine Gesamtsicht").toBe(0);
  }, 300_000);
});
