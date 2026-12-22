/** Instanztausch (B10): Tausch-Ziele aus eingebundenen Bibliotheken übernehmen, Symbol-Eigenschaften per Agent */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fromYDoc, resolveTree, type MoqliDocument } from "@moqli/model";
import { setup, testApp, type TestApp } from "./helpers.ts";

describe("Instanztausch mit Bibliotheken per Agent", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let lib: { id: string; pages: { id: string }[] };
  let app: { id: string; pages: { id: string }[] };
  let libRefs: Record<string, string>;

  const newFile = async (name: string) => (await ctx.owner.post(`/api/projects/${ctx.projectId}/files/new`, { name })).json() as { id: string; pages: { id: string }[] };
  const propose = (fileId: string, ops: unknown[]) => ctx.owner.post("/api/q/propose_changes", { fileId, title: "Test", apply: true, screenshot: false, ops });
  const live = async (fileId: string) => fromYDoc((await t.services.live.snapshot(fileId)).ydoc);
  const setName = (doc: MoqliDocument, compId: string) => { const c = doc.nodes[compId]!; const s = doc.nodes[c.parentId!]!; return `${s.name}/${c.name}`; };
  const iconSet = (ref: string, name: string, page: string) => [
    { op: "create", ref: `${ref}r`, type: "component", parent: page, props: { name: "Size=24, Theme=Regular", width: 24, height: 24 } },
    { op: "create", ref: `${ref}f`, type: "component", parent: page, props: { name: "Size=24, Theme=Filled", width: 24, height: 24 } },
    { op: "variants", ref, ids: [`$${ref}r`, `$${ref}f`], name },
  ];

  beforeAll(async () => {
    t = await testApp();
    ctx = await setup(t.app);
    lib = await newFile("Kit");
    const page = lib.pages[0]!.id;
    const made = await propose(lib.id, [
      ...iconSet("ph", ".Platzhalter", page), ...iconSet("lupe", "Search", page), ...iconSet("haus", ".Home", page), ...iconSet("glocke", ".Bell", page),
      ...Array.from({ length: 10 }, (_, k) => iconSet(`s${k}`, `Sym${k}`, page)).flat(),
      ...iconSet("n1", "Neu1", page), ...iconSet("n2", "Neu2", page),
      { op: "create", ref: "kachel", type: "component", parent: page, props: { name: "Kachel", width: 68, height: 56 } },
      { op: "instance", ref: "icon", component: "$ph", parent: "$kachel", props: { name: "Icon", variant: { Theme: "Regular" } } },
      { op: "property", component: "$kachel", name: "Symbol", type: "instance-swap", bind: "$icon", preferred: ["Search"] },
      // „.Home“ ist versteckt und steckt nur in einer anderen Komponente: Teil der Bibliothek, aber nicht der Kachel;
      // „.Bell“ ist nirgends verwendet und damit gar nicht veröffentlicht
      { op: "create", ref: "start", type: "component", parent: page, props: { name: "Startknopf", width: 40, height: 40 } },
      { op: "instance", component: "$haus", parent: "$start", props: { variant: { Theme: "Filled" } } },
    ]);
    expect(made.statusCode, made.body).toBe(200);
    libRefs = made.json().refs;
    expect((await ctx.owner.post(`/api/files/${lib.id}/library`, {})).statusCode).toBe(200);
    app = await newFile("App");
    expect((await ctx.owner.put(`/api/files/${app.id}/libraries/${lib.id}`, {})).statusCode).toBe(204);
  });
  afterAll(() => t.close());

  it("property legt eine Instance-Swap-Eigenschaft samt bevorzugter Symbole an", async () => {
    const doc = await live(lib.id);
    const kachel = Object.values(doc.nodes).find((n) => n.name === "Kachel")!;
    const def = kachel.componentProps!.find((d) => d.name === "Symbol")!;
    expect(def.type).toBe("instance-swap");
    expect(setName(doc, def.default as string)).toBe(".Platzhalter/Size=24, Theme=Regular");
    expect(def.preferred!.map((id) => doc.nodes[id]!.name)).toEqual(["Search"]);
  });

  it("properties wählt ein Symbol aus der Bibliothek, das die Datei noch nicht hat; Variante bleibt bzw. wird gewählt", async () => {
    const r = await propose(app.id, [
      { op: "instance", ref: "a", component: "Kachel", parent: app.pages[0]!.id, props: { properties: { Symbol: "Search" } } },
      { op: "instance", ref: "b", component: "Kachel", parent: app.pages[0]!.id, props: { properties: { Symbol: { component: "Search", variant: { Theme: "Filled" } } } } },
    ]);
    expect(r.statusCode, r.body).toBe(200);
    const doc = await live(app.id);
    const icon = (ref: string) => resolveTree(doc, r.json().refs[ref])!.children.find((c) => c.node.name === "Icon")!.node.component!.componentId;
    expect(setName(doc, icon("a"))).toBe("Search/Size=24, Theme=Regular");
    expect(setName(doc, icon("b"))).toBe("Search/Size=24, Theme=Filled");
  });

  it("layers.swap holt ein verstecktes Symbol aus der Bibliothek; ein unbekanntes ergibt einen verständlichen Fehler", async () => {
    const r = await propose(app.id, [{ op: "instance", ref: "k", component: "Kachel", parent: app.pages[0]!.id, props: { layers: { Icon: { swap: "Home" } } } }]);
    expect(r.statusCode, r.body).toBe(200);
    const doc = await live(app.id);
    const icon = resolveTree(doc, r.json().refs.k)!.children.find((c) => c.node.name === "Icon")!.node.component!.componentId;
    expect(setName(doc, icon)).toBe(".Home/Size=24, Theme=Regular");

    // .Bell steckt in keiner veröffentlichten Komponente, also auch nicht in der Bibliothek
    const bad = await propose(app.id, [{ op: "instance", component: "Kachel", parent: app.pages[0]!.id, props: { layers: { Icon: { swap: "Bell" } } } }]);
    expect(bad.statusCode).toBe(400);
    expect(bad.body).toMatch(/Komponente Bell nicht gefunden/);
  });

  it("viele Tausch-Ziele aus der Bibliothek in einem Befehl: alle werden nachgeholt, nicht nur acht", async () => {
    const r = await propose(app.id, Array.from({ length: 10 }, (_, k) => (
      { op: "instance", ref: `m${k}`, component: "Kachel", parent: app.pages[0]!.id, props: { properties: { Symbol: { component: `Sym${k}`, variant: { Theme: "Filled" } } } } })));
    expect(r.statusCode, r.body).toBe(200);
    const doc = await live(app.id);
    for (let k = 0; k < 10; k++) {
      const icon = resolveTree(doc, r.json().refs[`m${k}`])!.children.find((c) => c.node.name === "Icon")!.node.component!.componentId;
      expect(setName(doc, icon)).toBe(`Sym${k}/Size=24, Theme=Filled`);
    }
  });

  it("get_node zeigt Komponenten-ID und gesetzte Symbole, list_components die Instance-Swap-Eigenschaft", async () => {
    const r = await propose(app.id, [{ op: "instance", ref: "k", component: "Kachel", parent: app.pages[0]!.id, props: { properties: { Symbol: "Search" } } }]);
    expect(r.statusCode, r.body).toBe(200);
    const id = r.json().refs.k as string;
    const node = await ctx.owner.post("/api/q/get_node", { fileId: app.id, nodeId: id });
    expect(node.statusCode, node.body).toBe(200);
    expect(node.json().component.id).toBeTruthy();
    expect(node.json().component.swaps.Symbol).toBe("Search (Size=24, Theme=Regular)");
    const comps = await ctx.owner.post("/api/q/list_components", { fileId: app.id });
    expect(comps.body).toMatch(/"Symbol":"instance-swap=Platzhalter \(z\. B\. Search\)"/);
  });

  it("Komponenten-IDs gelten mit und ohne Präfix der übernommenen Kopie, auch für Varianten", async () => {
    const prefix = `L${lib.id.replace(/-/g, "").slice(0, 8)}~`;
    const icon = (doc: MoqliDocument, ref: string) => resolveTree(doc, ref)!.children.find((c) => c.node.name === "Icon")!.node.component!.componentId;
    const r = await propose(app.id, [
      // Variante ohne Präfix, Satz noch nicht übernommen
      { op: "instance", ref: "v", component: "Kachel", parent: app.pages[0]!.id, props: { properties: { Symbol: { component: libRefs.n1f } } } },
      // Satz mit Präfix, noch nicht übernommen
      { op: "instance", ref: "p", component: "Kachel", parent: app.pages[0]!.id, props: { properties: { Symbol: { component: `${prefix}${libRefs.n2}`, variant: { Theme: "Filled" } } } } },
    ]);
    expect(r.statusCode, r.body).toBe(200);
    let doc = await live(app.id);
    expect(setName(doc, icon(doc, r.json().refs.v))).toBe("Neu1/Size=24, Theme=Filled");
    expect(setName(doc, icon(doc, r.json().refs.p))).toBe("Neu2/Size=24, Theme=Filled");
    // nach der Übernahme: Satz ohne Präfix, Variante mit Präfix
    const r2 = await propose(app.id, [
      { op: "instance", ref: "a", component: "Kachel", parent: app.pages[0]!.id, props: { properties: { Symbol: { component: libRefs.n2, variant: { Theme: "Regular" } } } } },
      { op: "instance", ref: "b", component: "Kachel", parent: app.pages[0]!.id, props: { properties: { Symbol: { component: `${prefix}${libRefs.n1r}` } } } },
    ]);
    expect(r2.statusCode, r2.body).toBe(200);
    doc = await live(app.id);
    expect(setName(doc, icon(doc, r2.json().refs.a))).toBe("Neu2/Size=24, Theme=Regular");
    expect(setName(doc, icon(doc, r2.json().refs.b))).toBe("Neu1/Size=24, Theme=Regular");
  });
});
