/**
 * Strang AK (docs/19): dateiweite Abfragen großer Dateien ohne das ganze Dokument – `search_nodes`,
 * `list_components`, `list_styles`, `export_tokens` (auch REST `/tokens`), `get_file_outline` ohne Seite,
 * `list_specs`/`get_spec`/`update_spec`, Abdeckung des Designsets, Anforderungen (Seitenpaket). Seite für Seite über `currentPages` (allpages.ts):
 * ohne Live-Änderungen aus dem gespeicherten Stand (Ablage v2), mit Live-Änderungen über `LiveDocs.mapPages`.
 * Orakel: dieselbe Abfrage über das ganze Dokument (`scopedReadOff`), Antwort gleich; dazu kein Zusammensetzen des
 * ganzen Dokuments, kein gespeicherter Stand im Zwischenspeicher, keine Gesamtsicht.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.ts";
import { clearPackageCaches } from "../src/pagepackage.ts";
import { clearStoredResults } from "../src/livepages.ts";
import { allPagesStats } from "../src/allpages.ts";
import { abbildConfig } from "../src/livesnapshot.ts";
import { scopedReadOff, scopedReadOn } from "../src/scopedread.ts";
import { generateBigfile, moqliFile } from "../../../tools/bigfile/generate.ts";
import { multipartBody, setup, testApp, type Client, type TestApp } from "./helpers.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Internals = any;

const sorted = (v: unknown): unknown => JSON.parse(JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x)));

describe("Dateiweite Abfragen Seite für Seite (Strang AK)", () => {
  let t: TestApp;
  let c: Client;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let fileId = "";
  let start = "", lib = "", second = "";
  let specA = "", specB = "", frame = "";
  let wholes = 0, fulls = 0;
  const live = () => t.services.live as Internals;

  const q = async (name: string, input: Record<string, unknown>) => {
    const r = await c.post(`/api/q/${name}`, { fileId, ...input });
    const type = r.headers["content-type"]?.toString() ?? "";
    return { status: r.statusCode, body: r.statusCode >= 300 ? r.body : type.startsWith("application/json") ? r.json() as unknown : r.body };
  };
  const get = async (url: string) => { const r = await c.get(url); return { status: r.statusCode, body: r.body, count: r.headers["x-moqli-token-count"] }; };
  const reset = async () => {
    t.services.docs.evict(fileId);
    await t.services.live.unload(fileId);
    await live().snapshotsSettled?.();
    clearPackageCaches();
  };
  /** Abfrage Seite für Seite und über das ganze Dokument (`scopedReadOff`); Antworten gleich */
  const same = async (what: string, run: () => Promise<{ status: number; body: unknown }>, opts: { from?: "live" | "stored"; unordered?: boolean; whole?: boolean } = {}) => {
    t.services.docs.evict(fileId);
    const s0 = { ...allPagesStats }, w0 = wholes;
    const a = await run();
    const used = opts.from === "live" ? allPagesStats.live - s0.live : allPagesStats.stored - s0.stored;
    if (!opts.whole) {
      expect(wholes - w0, `${what}: ganzes Dokument nicht zusammengesetzt`).toBe(0);
      expect(t.services.docs.peekSettled(fileId), `${what}: gespeicherter Stand nicht geladen`).toBeUndefined();
    }
    scopedReadOff.add(fileId);
    try {
      const b = await run();
      expect(a.status, `${what}: ${JSON.stringify(a.body).slice(0, 300)}`).toBe(b.status);
      const norm = (x: unknown) => (opts.unordered && Array.isArray(x) ? (x.map((y) => JSON.stringify(sorted(y))).sort()) : sorted(x));
      expect(norm(a.body), what).toEqual(norm(b.body));
    } finally {
      scopedReadOff.delete(fileId);
      t.services.docs.evict(fileId);
    }
    if (opts.from) expect(used, `${what}: Seite für Seite (${opts.from})`).toBeGreaterThan(0);
    return a.body;
  };

  const all = async (from: "live" | "stored") => {
    const o = { from };
    const comp = "AK ";
    await same("list_styles", () => q("list_styles", {}));
    await same("list_styles Text", () => q("list_styles", { type: "text", query: "text" }));
    for (const format of ["css", "json", "tailwind"]) await same(`export_tokens ${format}`, () => q("export_tokens", { format }), o);
    await same("REST /tokens", () => get(`/api/files/${fileId}/tokens?format=json`), o);
    await same("REST /tokens style-dictionary", async () => { const r = await c.get(`/api/files/${fileId}/tokens?format=style-dictionary`); return { status: r.statusCode, body: r.headers["x-moqli-token-count"] }; }, o);
    await same("list_components", () => q("list_components", {}), o);
    await same("list_components alle Werte", () => q("list_components", { maxValues: 0, limit: 1000 }), o);
    const det = await same("list_components detail", () => q("list_components", { query: comp, detail: true }), o) as { name: string; url: string; detail: { looseVariants?: unknown[]; axes?: { type: string; default: unknown }[] } }[];
    // Inhalt: Set im Rahmen mit Seite (Deep-Link) und loser Variante, Karte mit Tausch-Eigenschaft auf das Set
    const schalter = det.find((x) => x.name === "AK Schalter")!;
    expect(schalter.url).toContain(`page=${encodeURIComponent(start)}`);
    expect(schalter.detail.looseVariants).toHaveLength(1);
    const karte = det.find((x) => x.name === "AK Karte")!;
    expect(karte.detail.axes?.find((x) => x.type === "instance-swap")?.default).toBe("AK Schalter");
    await same("list_components Grenze", () => q("list_components", { limit: 3 }), o);
    // Treffer in Ebenenreihenfolge statt in der Reihenfolge der Ablage: ohne Grenze dieselbe Menge, mit Grenze eine
    // Auswahl daraus in Ebenenreihenfolge
    for (const input of [{ query: "Titel" }, { query: "detailansicht", limit: 200 }, { query: "hallo", type: "text", limit: 200 }, { query: "ak-" }, { query: "AK Karte" }, { query: "zustand=an", type: "component" }, { query: "e", type: "page" }, { query: "gibt es nicht" }]) {
      const r = await same(`search_nodes ${JSON.stringify(input)}`, () => q("search_nodes", input), { ...o, unordered: true }) as unknown[];
      expect(r.length, `${JSON.stringify(input)}: ohne Grenze`).toBeLessThan((input as { limit?: number }).limit ?? 50);
    }
    const every = (await q("search_nodes", { query: "fläche", limit: 200 })).body as { id: string }[];
    expect(every.length, "Testdatei hat genug Treffer").toBeGreaterThan(7);
    const some = (await q("search_nodes", { query: "fläche", limit: 7 })).body as { id: string }[];
    // Grenze: die ersten Treffer in Ebenenreihenfolge (Seitenknoten, dann je Seite Tiefensuche)
    expect(some).toEqual(every.slice(0, 7));
    await same("search_nodes mit Instanzen (wie bisher)", () => q("search_nodes", { query: "Titel", includeInstances: true }), { whole: true });
    for (const depth of [0, 1, 2, 4]) await same(`get_file_outline Tiefe ${depth}`, () => q("get_file_outline", { depth }), o);
    // Instanz-Infos aus dem Katalog (Komponente auf einer anderen Seite)
    expect(JSON.stringify((await q("get_file_outline", { depth: 3 })).body)).toContain("\"name\":\"AKKarte\"");
    await same("list_specs", () => q("list_specs", {}), o);
    await same("get_spec ohne nodeId (zwei Specs)", () => q("get_spec", {}), o);
    await same("get_spec", () => q("get_spec", { nodeId: specA }));
    await same("get_spec B", () => q("get_spec", { nodeId: specB }));
    await same("get_spec keine Spec", () => q("get_spec", { nodeId: start }));
    await same("get_spec unbekannt", () => q("get_spec", { nodeId: "gibt-es-nicht" }));
    await same("update_spec keine Spec", () => q("update_spec", { nodeId: lib, markdown: "# x" }));
    await same("Abdeckung", () => get(`/api/files/${fileId}/coverage`), o);
    // Anforderungen: Namen der Frames aus dem Seitenpaket
    await same("list_requirements", () => q("list_requirements", {}));
    await same("list_requirements Frame", () => q("list_requirements", { nodeId: frame }));
    // Bild einer Ebene (Doku-Seite) und Titelbild wählen: Seitenpaket
    await same("render.png", async () => { const r = await c.get(`/api/files/${fileId}/render.png?node=${encodeURIComponent(frame)}&scale=0.5`); return { status: r.statusCode, body: r.rawPayload.toString("base64") }; });
    await same("Titelbild Ebene", async () => { const r = await c.patch(`/api/files/${fileId}`, { cover: { pageId: start, nodeId: frame } }); return { status: r.statusCode, body: (r.json() as { cover?: unknown }).cover }; });
    await same("Titelbild Ebene auf anderer Seite", async () => { const r = await c.patch(`/api/files/${fileId}`, { cover: { pageId: start, nodeId: specB } }); return { status: r.statusCode, body: r.statusCode }; });
    await same("Titelbild unbekannte Seite", async () => { const r = await c.patch(`/api/files/${fileId}`, { cover: { pageId: frame } }); return { status: r.statusCode, body: r.body }; });
    await same("save_requirement unbekannter Frame", () => q("save_requirement", { nodeId: "gibt-es-nicht", title: "x" }), { whole: true });
    const lint = await same("lint_file ganze Datei", () => q("lint_file", { limit: 2000 }), o) as { summary: { byRule: Record<string, number> }; issues: unknown[] };
    expect(lint.issues.length, "Testdatei hat Befunde").toBeGreaterThan(10);
    await same("lint_file Grenze", () => q("lint_file", { limit: 5 }), o);
    await same("lint_file mit Regeln", () => q("lint_file", { rules: { "hidden-layer": "error", "hardcoded-color": "off" }, ignore: ["/Fläche/"], limit: 2000 }), o);
    await same("lint_file Rahmen (wie bisher)", () => q("lint_file", { nodeId: start }), { whole: true });
  };

  beforeAll(async () => {
    t = await testApp({ memory: { ...loadConfig({}).memory, pageDocs: "auto" } });
    ctx = await setup(t.app);
    c = ctx.owner;
    const ensureFull = live().ensureFull.bind(live());
    live().ensureFull = (l: { full?: unknown; fileId: string }) => { if (!l.full && l.fileId === fileId) fulls++; return ensureFull(l); };
    const documentPaged = live().documentPaged.bind(live());
    live().documentPaged = (l: { fileId: string }, s?: boolean) => { if (l.fileId === fileId && !scopedReadOff.has(fileId)) wholes++; return documentPaged(l, s); };
    const bytes = moqliFile(generateBigfile({ nodes: 4000, seed: 17, name: "Strang AK" }));
    const body = multipartBody("ak.moqli", bytes);
    const up = await t.app.inject({ method: "POST", url: `/api/projects/${ctx.projectId}/files`, payload: body.payload, headers: { ...body.headers, cookie: c.cookie } });
    expect(up.statusCode, up.body).toBe(201);
    fileId = (up.json() as { id: string }[])[0]!.id;
    expect((await c.put(`/api/files/${fileId}/live/format`, { pageDocs: true })).statusCode).toBe(200);
    scopedReadOn.add(fileId);
    const pages = ((await c.get(`/api/files/${fileId}`)).json() as { pages: { id: string; internal: boolean; nodeCount: number }[] }).pages;
    start = pages.find((p) => !p.internal && p.nodeCount > 0)!.id;
    lib = [...pages].sort((a, b) => b.nodeCount - a.nodeCount)[0]!.id;
    second = pages.find((p) => !p.internal && p.nodeCount > 0 && p.id !== start)!.id;
    // zwei Specs (zweite Seite zuerst angelegt, Reihenfolge kommt aus den Seiten) mit Verweisen auf andere Seiten
    const top = ((await q("get_file_outline", { pageId: start, depth: 0 })).body as { pages: { children: { id: string }[] }[] }).pages[0]!.children[0]!.id;
    const b = await q("update_spec", { pageId: second, apply: true, markdown: `# Spec B\n\nSiehe [Start](moqli://node/${top}) und [weg](moqli://node/gibt-es-nicht).\n\n- [ ] offen` });
    expect(b.status, JSON.stringify(b.body)).toBe(200);
    specB = (b.body as { nodeId: string }).nodeId;
    const a = await q("update_spec", { pageId: start, apply: true, markdown: `# Spec A\n\n## Ziele\n\n[B](moqli://node/${specB})` });
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    specA = (a.body as { nodeId: string }).nodeId;
    // Anforderungen an Frames zweier Seiten (Name kommt aus dem aktuellen Stand)
    const top2 = ((await q("get_file_outline", { pageId: second, depth: 0 })).body as { pages: { children: { id: string }[] }[] }).pages[0]!.children[0]!.id;
    for (const [nodeId, title] of [[top, "AK Anforderung"], [top2, "AK Anforderung 2"]]) {
      const r = await q("save_requirement", { nodeId, title, criteria: [{ text: "geht" }] });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
    }
    frame = top;
    // eigene Komponenten auf sichtbaren Seiten: Set in einem Rahmen (Elternknoten kein Katalogknoten), lose Variante,
    // Komponente mit Text- und Tausch-Eigenschaft auf einer anderen Seite
    const comps = await q("propose_changes", { title: "Komponenten AK", apply: true, screenshot: false, ops: [
      { op: "create", ref: "bereich", type: "frame", parent: start, props: { name: "AK-Bereich", width: 400, height: 200, x: 80000, y: 0 } },
      { op: "create", ref: "an", type: "component", parent: "$bereich", props: { name: "Zustand=An", width: 60, height: 30, x: 0, y: 0, fill: "#00aa00" } },
      { op: "create", ref: "aus", type: "component", parent: "$bereich", props: { name: "Zustand=Aus", width: 60, height: 30, x: 80, y: 0, fill: "#aa0000" } },
      { op: "variants", ref: "set", ids: ["$an", "$aus"], name: "AK Schalter" },
      { op: "create", type: "component", parent: start, props: { name: "Zustand=Halb", width: 60, height: 30, x: 80000, y: 400 } },
      { op: "create", ref: "karte", type: "component", parent: second, props: { name: "AK Karte", width: 200, height: 120, x: 80000, y: 0 } },
      { op: "create", ref: "kt", type: "text", parent: "$karte", props: { name: "Titel", text: "Hallo", x: 8, y: 8 } },
      { op: "instance", ref: "si", component: "AK Schalter", parent: "$karte", props: { x: 8, y: 60 } },
      { op: "property", component: "$karte", name: "Titel", type: "text", bind: "$kt" },
      { op: "property", component: "$karte", name: "Schalter", type: "instance-swap", bind: "$si" },
      { op: "instance", component: "AK Karte", parent: "$bereich", props: { x: 0, y: 60 } },
    ] });
    expect(comps.status, JSON.stringify(comps.body).slice(0, 500)).toBe(200);
    expect((await c.post(`/api/files/${fileId}/versions/live`, { label: "AK" })).statusCode).toBe(201);
  }, 180_000);
  afterAll(async () => { scopedReadOn.clear(); await t?.close(); });

  it("gespeicherter Stand: Seite für Seite aus der Ablage v2 == ganzes Dokument", async () => {
    await reset();
    clearStoredResults();
    await all("stored");
    // gemerkt je Seite: ein zweiter Aufruf liest keine Seite neu und bleibt gleich
    await same("list_components gemerkt", () => q("list_components", {}), { from: "stored" });
    expect(fulls, "keine Gesamtsicht").toBe(0);
  }, 600_000);

  it("geänderter Stand (geladen, Abbild, ohne Abbild) über mapPages == ganzes Dokument", async () => {
    const made = await q("propose_changes", { title: "AK", apply: true, screenshot: false, ops: [
      { op: "create", ref: "f", type: "frame", parent: start, props: { name: "AK-Rahmen", width: 200, height: 100, x: 90000, y: 0, fill: "#ff0000" } },
      { op: "create", type: "text", parent: "$f", props: { name: "AK-Titel", text: "Titel", x: 8, y: 8 } },
      { op: "create", ref: "k", type: "component", parent: second, props: { name: "AK-Knopf", width: 80, height: 30, x: 90000, y: 0 } },
      { op: "instance", component: "AK-Knopf", parent: "$f", props: { x: 8, y: 40 } },
      { op: "create", type: "rectangle", parent: lib, props: { name: "AK-Fläche", width: 20, height: 20, x: 90000, y: 0 } },
      { op: "update", id: frame, props: { name: "AK-Frame umbenannt" } },
    ] });
    expect(made.status, JSON.stringify(made.body)).toBe(200);
    const sp = await q("update_spec", { nodeId: specA, apply: true, markdown: `# Spec A geändert\n\n[Rahmen](moqli://node/${(made.body as { refs: Record<string, string> }).refs.f})` });
    expect(sp.status, JSON.stringify(sp.body)).toBe(200);
    await all("live");
    // Name der Anforderung aus dem Live-Stand
    expect(JSON.stringify((await q("list_requirements", { nodeId: frame })).body)).toContain("AK-Frame umbenannt");
    const min = abbildConfig.minBytes;
    abbildConfig.minBytes = 0;
    try { await reset(); await all("live"); } finally { abbildConfig.minBytes = min; }
    abbildConfig.minBytes = Number.MAX_SAFE_INTEGER;
    try { await reset(); await all("live"); } finally { abbildConfig.minBytes = min; }
    expect(fulls, "keine Gesamtsicht").toBe(0);
  }, 900_000);

  it("kleine Dateien bleiben beim ganzen Dokument", async () => {
    const small = (await c.post(`/api/projects/${ctx.projectId}/files/new`, { name: "Klein AK" })).json() as { id: string };
    const s0 = { ...allPagesStats };
    for (const name of ["list_components", "list_specs", "get_file_outline", "list_styles", "export_tokens"]) {
      expect((await c.post(`/api/q/${name}`, { fileId: small.id })).statusCode, name).toBe(200);
    }
    expect(allPagesStats.live + allPagesStats.stored).toBe(s0.live + s0.stored);
  });
});
