/**
 * Server-Massenfunktionen ohne Vollumwandlungen (docs/19, Phase 4): Wirkungsanalyse, Nutzungsanalyse, veraltete
 * Inhalte und update_library lesen die Live-Stände der Nutzerdateien direkt aus dem Y.Doc bzw. aus dem gemerkten
 * Live-Dokument. Geprüft wird das Ergebnis (gleich wie über fromYDoc) und die Zahl der Umwandlungen (fromYDocCalls).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fromYDoc, fromYDocCalls, libraryDocStats, libraryInstanceCounts, libraryUsage } from "@moqli/model";
import { setup, testApp, type TestApp } from "./helpers.ts";

describe("Bibliotheksfunktionen ohne Vollumwandlung", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  beforeAll(async () => { t = await testApp(); ctx = await setup(t.app); });
  afterAll(() => t.close());

  const newFile = async (name: string) => (await ctx.owner.post(`/api/projects/${ctx.projectId}/files/new`, { name })).json() as { id: string; pages: { id: string }[] };
  const q = async (tool: string, body: object) => {
    const r = await ctx.owner.post(`/api/q/${tool}`, body);
    expect(r.statusCode, r.body).toBe(200);
    return r.json();
  };
  const principal = () => ({ user: { id: ctx.ownerId, email: "owner@example.org", name: "Olga Owner", isAdmin: false, disabled: false }, via: "session" }) as never;
  /** Umwandlungen während fn */
  const conversions = async <T>(fn: () => Promise<T>): Promise<[T, number]> => { const before = fromYDocCalls.count; const r = await fn(); return [r, fromYDocCalls.count - before]; };
  const live = async (id: string) => fromYDoc((await t.services.live.snapshot(id)).ydoc);

  let lib: { id: string; pages: { id: string }[] }, a: { id: string; pages: { id: string }[] }, b: { id: string; pages: { id: string }[] };
  let button = "";

  it("Aufbau: Bibliothek mit Knopf, zwei Nutzerdateien mit Instanzen, unveröffentlichte Änderung", async () => {
    lib = await newFile("Basis");
    const made = await q("propose_changes", { fileId: lib.id, title: "K", apply: true, screenshot: false, ops: [
      { op: "variables", collection: "Farben", modes: ["Hell"], variables: { Marke: { type: "color", values: { Hell: "#3366ff" } } } },
      { op: "create", ref: "k", type: "component", parent: lib.pages[0]!.id, props: { name: "Button", width: 80, height: 32, fillVariable: "Marke" } },
      { op: "create", ref: "c", type: "component", parent: lib.pages[0]!.id, props: { name: "Chip", width: 40, height: 20, fill: "#00aa00" } },
    ] });
    button = made.refs.k;
    expect((await ctx.owner.post(`/api/files/${lib.id}/library`, {})).statusCode).toBe(200);
    a = await newFile("App A");
    b = await newFile("App B");
    for (const [f, n] of [[a, 3], [b, 1]] as const) {
      await q("use_library", { fileId: f.id, library: lib.id });
      await q("propose_changes", { fileId: f.id, title: "I", apply: true, screenshot: false, ops: [
        ...Array.from({ length: n }, (_, i) => ({ op: "instance", component: "Button", parent: f.pages[0]!.id, props: { x: i * 100, y: 0 } })),
        { op: "instance", component: "Chip", parent: f.pages[0]!.id, props: { x: 0, y: 100 } },
        { op: "create", type: "rectangle", parent: f.pages[0]!.id, props: { name: "Fläche", width: 10, height: 10, fillVariable: "Marke" } },
      ] });
    }
    await q("propose_changes", { fileId: lib.id, title: "Rot", apply: true, screenshot: false, ops: [{ op: "update", id: button, props: { fill: "#ff0000", cornerRadius: 8 } }] });
  });

  it("Wirkungsanalyse: Nutzerdateien ohne Umwandlung, Ergebnis wie über das Volldokument", async () => {
    const [r, n] = await conversions(() => t.services.libraries.impact(principal(), lib.id));
    // höchstens der (gemerkte) Live-Stand der Bibliothek selbst – nie die Nutzerdateien
    expect(n).toBeLessThanOrEqual(1);
    const key = r.diff.changes.find((c) => c.kind === "component" && c.change === "changed")!.key;
    for (const [f, want] of [[a, 3], [b, 1]] as const) {
      const doc = await live(f.id);
      const row = r.files.find((x) => x.fileId === f.id)!;
      expect(row.instances).toBe(want);
      expect(row.instances).toBe(libraryInstanceCounts(doc, lib.id).get(key)!.instances);
      expect(row.version).toBe(libraryUsage(doc).get(lib.id)!.version);
    }
    // zweiter Aufruf: Bibliothek gemerkt, also gar keine Umwandlung
    const [r2, n2] = await conversions(() => t.services.libraries.impact(principal(), lib.id));
    expect(n2).toBe(0);
    expect(r2).toEqual(r);
  });

  it("gespeicherte Dateien ohne Live-Änderungen: kein Live-Dokument öffnen, gleiche Werte", async () => {
    const want = (await t.services.libraries.impact(principal(), lib.id)).files.find((x) => x.fileId === b.id);
    expect((await ctx.owner.post(`/api/files/${b.id}/versions/live`, {})).statusCode).toBeLessThan(300);
    expect(await t.services.live.dirty(b.id)).toBe(false);
    const live = t.services.live;
    const opened: string[] = [];
    const orig = live.snapshot.bind(live);
    live.snapshot = (id: string) => { opened.push(id); return orig(id); };
    try {
      const r = await t.services.libraries.impact(principal(), lib.id);
      expect(r.files.find((x) => x.fileId === b.id)).toEqual(want);
      const stats = await t.services.libraries.stats.collect(lib.id, [{ fileId: b.id, name: "B" }], { noCache: true });
      expect(stats.files[0]!.stats.components.find((c) => c.name === "Button")!.uses).toBe(1);
      const g = await t.services.libraries.graph(principal(), ctx.orgId);
      expect(g.edges.find((e) => e.from === b.id && e.to === lib.id)).toMatchObject({ version: 1 });
    } finally { live.snapshot = orig; }
    expect(opened).not.toContain(b.id);
    expect(opened).toContain(a.id); // ungespeicherte Änderungen: Live-Stand
  });

  it("Nutzungsanalyse (Zwischenspeicher und noCache) ohne Umwandlung, Werte wie libraryDocStats", async () => {
    const [u, n] = await conversions(() => t.services.libraries.stats.collect(lib.id, [{ fileId: a.id, name: "A" }, { fileId: b.id, name: "B" }]));
    expect(n).toBe(0);
    expect(u.computed).toBe(2);
    const [raw, n2] = await conversions(() => t.services.libraries.stats.collect(lib.id, [{ fileId: a.id, name: "A" }, { fileId: b.id, name: "B" }], { noCache: true }));
    expect(n2).toBe(0);
    for (const f of [a, b]) {
      const doc = await live(f.id);
      const want = { version: libraryUsage(doc).get(lib.id)!.version, stats: libraryDocStats(doc, lib.id) };
      for (const res of [u, raw]) expect(res.files.find((x) => x.fileId === f.id)).toMatchObject(JSON.parse(JSON.stringify(want)));
    }
    expect(u.files.find((x) => x.fileId === a.id)!.stats.components.find((c) => c.name === "Button")!.uses).toBe(3);
  });

  it("update_library: genau eine Umwandlung innerhalb der Sperre; Instanzen folgen", async () => {
    expect((await ctx.owner.post(`/api/files/${lib.id}/library`, {})).statusCode).toBe(200);
    const [r, n] = await conversions(() => t.services.libraries.update(principal(), a.id, lib.id));
    expect(r).toMatchObject({ version: 2, components: 2, conflicts: [] });
    expect(n).toBe(1);
    const doc = await live(a.id);
    const insts = Object.values(doc.nodes).filter((x) => x.type === "instance" && doc.nodes[x.component!.componentId]?.name === "Button");
    expect(insts).toHaveLength(3);
    for (const i of insts) expect(i.cornerRadius).toBe(8);
  });

  it("veraltete Inhalte lesen den gemerkten Live-Stand (höchstens eine Umwandlung je Stand)", async () => {
    const [, n] = await conversions(() => t.services.libraries.deprecated(principal(), b.id));
    expect(n).toBeLessThanOrEqual(1);
    const [, n2] = await conversions(() => t.services.libraries.deprecated(principal(), b.id));
    expect(n2).toBe(0);
  });
});
