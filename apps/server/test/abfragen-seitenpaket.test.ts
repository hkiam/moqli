/**
 * Server-Abfragen mit gemerktem Katalog bzw. Seitenpaket (docs/19, Phase 4): list_components rechnet den Katalog je
 * Dokumentstand nur einmal, get_dump einer Seite läuft über das Seitenpaket, das Vorschaubild rendert nur die Seite
 * bzw. Cover-Ebene samt Hülle – jeweils mit demselben Ergebnis wie über das Volldokument. propose_changes mit
 * Bibliotheksübernahme wandelt innerhalb der Sperre nur einmal um.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fromYDocCalls, insertNodes, type Node } from "@moqli/model";
import { createContext, pageBounds, renderToPng } from "@moqli/render";
import { loadCanvasKit } from "@moqli/render/node";
import { collectEntries, dumpNode } from "../src/dump.ts";
import { scopeTree } from "../src/dumpqueries.ts";
import { loadLiveDocument } from "../src/livedocument.ts";
import { localCatalog, renderNodePng } from "../src/queries.ts";
import { renderThumbnail } from "../src/thumbnail.ts";
import { setup, testApp, type TestApp } from "./helpers.ts";

describe("Abfragen über gemerkten Katalog und Seitenpakete", () => {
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
  const conversions = async <T>(fn: () => Promise<T>): Promise<[T, number]> => { const before = fromYDocCalls.count; const r = await fn(); return [r, fromYDocCalls.count - before]; };
  const load = (id: string) => loadLiveDocument(t.services.docs, t.services.live, id);

  let lib: { id: string; pages: { id: string }[] }, app: { id: string; pages: { id: string }[] };
  let screen = "", second = "";

  it("Aufbau: Bibliothek (Knopf in Karte), Datei mit zwei Seiten und verschachtelten Instanzen", async () => {
    lib = await newFile("Kit");
    await q("propose_changes", { fileId: lib.id, title: "K", apply: true, screenshot: false, ops: [
      { op: "create", ref: "k", type: "component", parent: lib.pages[0]!.id, props: { name: "Knopf", width: 80, height: 32, fill: "#3366ff", cornerRadius: 6 } },
      { op: "create", ref: "c", type: "component", parent: lib.pages[0]!.id, props: { name: "Karte", x: 200, width: 160, height: 100, fill: "#eeeeee" } },
      { op: "instance", component: "Knopf", parent: "$c", props: { x: 10, y: 10 } },
    ] });
    expect((await ctx.owner.post(`/api/files/${lib.id}/library`, {})).statusCode).toBe(200);
    app = await newFile("App");
    await q("use_library", { fileId: app.id, library: lib.id });
    // zweite Seite direkt im Live-Stand (Befehle kennen keine Seiten)
    second = "test:seite2";
    await t.services.live.change({ via: "test" } as never, app.id, (ydoc) => {
      const root = ydoc.getMap("meta").get("rootId") as string;
      insertNodes(ydoc, [{ id: second, type: "page", name: "Zweite", parentId: root, position: "z", visible: true, locked: false, opacity: 1, blendMode: "normal", transform: [1, 0, 0, 1, 0, 0], size: { x: 0, y: 0 }, fills: [], effects: [], clipsContent: false, isMask: false } as unknown as Node]);
    });
    // propose_changes mit Übernahme aus der Bibliothek: höchstens eine Umwandlung in der Sperre (+ gemerkter Stand davor)
    const [r, n] = await conversions(() => q("propose_changes", { fileId: app.id, title: "Screen", apply: true, screenshot: false, ops: [
      { op: "create", ref: "s", type: "frame", parent: app.pages[0]!.id, props: { name: "Screen", width: 400, height: 300, fill: "#ffffff" } },
      { op: "instance", component: "Karte", parent: "$s", props: { x: 20, y: 20 } },
      { op: "instance", component: "Knopf", parent: "$s", props: { x: 20, y: 200 } },
    ] }));
    screen = r.refs.s;
    // gemerkter Stand vor der Sperre, eine Umwandlung in der Sperre (bisher zwei: für die Übernahme und danach), gemerkter
    // Stand für die Antwort
    expect(n).toBeLessThanOrEqual(3);
    await q("propose_changes", { fileId: app.id, title: "Zweite", apply: true, screenshot: false, ops: [
      { op: "create", type: "frame", parent: second, props: { name: "Hoch", width: 200, height: 500, fill: "#0000ff" } },
    ] });
  });

  it("list_components: Katalog je Dokumentstand gemerkt, Ergebnis unverändert", async () => {
    const first = await q("list_components", { fileId: app.id });
    const d = await load(app.id);
    const c1 = localCatalog(d.document, d.children, 12);
    expect(localCatalog(d.document, d.children, 12)).toBe(c1);
    expect(localCatalog(d.document, d.children, 0)).not.toBe(c1);
    const [again, n] = await conversions(() => q("list_components", { fileId: app.id }));
    expect(again).toEqual(first);
    expect(n).toBe(0);
    expect(first.map((c: { name: string }) => c.name)).toEqual(expect.arrayContaining(["Knopf", "Karte"]));
  });

  it("get_dump einer Seite aus dem Seitenpaket: gleiche Einträge wie über das Volldokument (auch aufgelöste Instanzen)", async () => {
    const d = await load(app.id);
    const page = app.pages[0]!.id;
    const tree = scopeTree(d, page);
    // die zweite Seite braucht weder den Bildschirm noch die Bibliothekskopien
    expect(Object.keys(scopeTree(d, second).doc.nodes).length).toBeLessThan(Object.keys(d.document.nodes).length);
    expect(scopeTree(d, second).doc.nodes[screen]).toBeUndefined();
    expect(scopeTree(d, page)).toBe(tree);
    expect(scopeTree(d, screen).doc).toBe(d.document); // Teilbaum: Volldokument wie bisher
    for (const resolve of [false, true]) {
      const viaPackage = collectEntries(tree.doc, tree.children, page, resolve).map((c) => dumpNode(c, { resolveInstances: resolve }));
      const viaFull = collectEntries(d.document, d.children, page, resolve).map((c) => dumpNode(c, { resolveInstances: resolve }));
      expect(viaPackage).toEqual(viaFull);
      expect(viaPackage.length).toBeGreaterThan(3);
    }
    const out = await q("get_dump", { fileId: app.id, pageId: page, resolveInstances: true, limit: 5000 });
    expect(out.nodes).toEqual(collectEntries(d.document, d.children, page, true).map((c) => dumpNode(c, { resolveInstances: true })));
  });

  it("Vorschaubild aus dem Seitenpaket: gleiche Pixel wie über das Volldokument", async () => {
    const d = await load(app.id);
    const old = async (pageId: string) => {
      const rctx = createContext(await loadCanvasKit(), d.document, d.images);
      const region = pageBounds(rctx, pageId);
      return renderToPng(rctx, { pageId, region, scale: Math.min(1, 480 / Math.max(region.width, region.height)) });
    };
    const meta = { ...d.meta, pages: [{ id: app.pages[0]!.id, name: "Seite 1", nodeCount: 5 }, { id: second, name: "Zweite", nodeCount: 1 }] } as typeof d.meta;
    const dd = { ...d, meta };
    expect(Buffer.from(await renderThumbnail(dd, undefined)).equals(Buffer.from(await old(app.pages[0]!.id)))).toBe(true);
    expect(Buffer.from(await renderThumbnail(dd, { pageId: second })).equals(Buffer.from(await old(second)))).toBe(true);
    const node = Buffer.from(await renderThumbnail(dd, { pageId: app.pages[0]!.id, nodeId: screen }));
    expect(node.equals(Buffer.from((await renderNodePng(d, screen, 1, 960)).png))).toBe(true);
    // über die Route
    expect((await ctx.owner.patch(`/api/files/${app.id}`, { cover: { pageId: app.pages[0]!.id, nodeId: screen } })).statusCode).toBe(200);
    const png = (await ctx.owner.get(`/api/files/${app.id}/thumbnail.png`)).rawPayload;
    expect(png.readUInt32BE(16)).toBe(400);
  });
});
