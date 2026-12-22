/**
 * Lesen für den Designset-Agent: get_node (visible, bounds, layout, styles, bindings, Runs, Instanzen),
 * get_texts, measure, compare_nodes, list_components detail, search_nodes in Instanzen, get_screenshot mit
 * Instanz-Adresse und showHidden, list_comments, update_annotation, list_styles.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fromYDoc, setNodeFields } from "@moqli/model";
import { mcp, setup, testApp, type TestApp } from "./helpers.ts";

const h1 = { id: "s-h1", name: "Heading/H1", type: "text", text: { fontFamily: "Inter", fontStyle: "Bold", fontWeight: 700, fontSize: 32, lineHeight: { value: 40, unit: "px" }, letterSpacing: { value: 0, unit: "px" } } };
const brand = { id: "s-brand", name: "Brand/Primary", type: "paint", paints: [{ type: "solid", color: { r: 0, g: 0.36, b: 0.72, a: 1 }, opacity: 1, visible: true, blendMode: "normal" }] };

describe("MCP lesen (für Agenten)", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let fileId: string;
  let page: string;
  let refs: Record<string, string>;
  const q = async (name: string, body: Record<string, unknown>) => {
    const r = await ctx.owner.post(`/api/q/${name}`, { fileId, ...body });
    expect(r.statusCode, r.body).toBe(200);
    return r.json();
  };

  beforeAll(async () => {
    t = await testApp();
    ctx = await setup(t.app);
    const f = (await ctx.owner.post(`/api/projects/${ctx.projectId}/files/new`, { name: "Lesen" })).json() as { id: string; pages: { id: string }[] };
    fileId = f.id;
    page = f.pages[0]!.id;
    await t.services.live.change({ via: "test" } as never, fileId, (ydoc) => { ydoc.getMap("styles").set(h1.id, h1); ydoc.getMap("styles").set(brand.id, brand); });
    const r = await ctx.owner.post("/api/q/propose_changes", { fileId, title: "Aufbau", apply: true, screenshot: false, ops: [
      { op: "variables", collection: "Farben", variables: { "color/primary": { type: "color", value: "#0055aa" } } },
      // Button-Komponente mit Auto Layout, Text und Symbol
      { op: "create", ref: "btn", type: "component", parent: page, props: { name: "Button", x: 0, y: 0, width: 120, height: 40, autoLayout: { direction: "horizontal", spacing: 8, padding: { top: 12, right: 16, bottom: 12, left: 16 }, primarySizing: "hug", counterSizing: "hug", counterAlign: "center" } } },
      { op: "create", ref: "icon", type: "rectangle", parent: "$btn", props: { name: "Icon", width: 16, height: 16, fillVariable: "color/primary" } },
      { op: "create", ref: "label", type: "text", parent: "$btn", props: { name: "Label", text: "OK" } },
      { op: "property", component: "$btn", name: "Beschriftung", type: "text", bind: "$label" },
      // Varianten: S/Normal, M/Normal, S/Hover (M/Hover fehlt), dazu eine lose Variante
      { op: "create", ref: "v1", type: "component", parent: page, props: { name: "Größe=S, Zustand=Normal", x: 0, y: 200, width: 80, height: 32 } },
      { op: "create", ref: "v2", type: "component", parent: page, props: { name: "Größe=M, Zustand=Normal", x: 100, y: 200, width: 100, height: 40 } },
      { op: "create", ref: "v3", type: "component", parent: page, props: { name: "Größe=S, Zustand=Hover", x: 0, y: 260, width: 80, height: 32 } },
      { op: "create", ref: "v1t", type: "text", parent: "$v1", props: { name: "Text", text: "Klein" } },
      { op: "create", ref: "v2t", type: "text", parent: "$v2", props: { name: "Text", text: "Mittel" } },
      { op: "create", ref: "v2x", type: "rectangle", parent: "$v2", props: { name: "Extra", width: 4, height: 4 } },
      { op: "variants", ref: "chip", ids: ["$v1", "$v2", "$v3"], name: "Chip" },
      { op: "create", ref: "loose", type: "component", parent: page, props: { name: "Größe=L, Zustand=Normal", x: 400, y: 200, width: 140, height: 48 } },
      // Screen mit Auto Layout, Titel (Textstil), Instanz mit Text-Override, ausgeblendeter Ebene
      { op: "create", ref: "screen", type: "frame", parent: page, props: { name: "Screen", x: 1000, y: 0, width: 360, height: 640, autoLayout: { direction: "vertical", spacing: 16, padding: 24 } } },
      { op: "create", ref: "title", type: "text", parent: "$screen", props: { name: "Titel", text: "Willkommen", textStyle: "Heading/H1", fillStyle: "Brand/Primary" } },
      { op: "instance", ref: "use", component: "$btn", parent: "$screen" },
      { op: "create", ref: "hidden", type: "rectangle", parent: "$screen", props: { name: "Geheim", width: 50, height: 50, visible: false, fill: "#ff0000" } },
      { op: "create", ref: "card", type: "frame", parent: "$screen", props: { name: "Karte", width: 312, height: 100, layoutChild: { grow: 0, alignSelf: "stretch" } } },
      { op: "update", id: "$use;Label", props: { text: "Speichern" } },
    ] });
    expect(r.statusCode, r.body).toBe(200);
    refs = r.json().refs;
  });
  afterAll(() => t.close());

  it("get_node: visible, bounds, layout, styles, bindings, Instanz mit Overrides", async () => {
    const screen = await q("get_node", { nodeId: refs.screen, depth: 3 });
    expect(screen.layout).toMatchObject({ mode: "vertical", gap: 16, padding: { top: 24, right: 24, bottom: 24, left: 24 }, clip: true });
    expect(screen.bounds).toMatchObject({ x: 1000, y: 0, pageX: 1000, pageY: 0, width: 360 });
    const [title, use, hidden, card] = screen.children;
    expect(title.styles).toEqual({ text: "Heading/H1", fill: "Brand/Primary" });
    expect(title.bounds).toMatchObject({ x: 24, y: 24, pageX: 1024, pageY: 24 });
    expect(title.visible).toBeUndefined();
    expect(hidden.visible).toBe(false);
    expect(card.layout.sizing).toEqual({ horizontal: "fill", vertical: "fixed" });
    // Instanz: Variante/Eigenschaften, Hauptkomponente, Overrides; Kinder mit Lage aus dem Layout
    expect(use.component).toMatchObject({ main: { name: "Button" }, properties: { Beschriftung: "OK" } });
    expect(use.component.overrides).toEqual([{ address: `${refs.use};${refs.label}`, fields: ["text"] }]);
    expect(use.layout).toMatchObject({ mode: "horizontal", gap: 8, sizing: { horizontal: "hug", vertical: "hug" } });
    const [icon, label] = use.children;
    expect(icon.address).toBe(`${refs.use};${refs.icon}`);
    expect(icon.bindings).toEqual({ fill: "color/primary" });
    expect(icon.overridden).toBeUndefined();
    expect(icon.bounds).toMatchObject({ x: 16, pageX: 1000 + 24 + 16 });
    expect(label.text).toBe("Speichern");
    expect(label.overridden).toEqual(["text"]);
    expect(label.bounds.x).toBe(16 + 16 + 8);
    // dieselbe Ebene direkt über die Adresse
    const direct = await q("get_node", { nodeId: `${refs.use};${refs.label}`, depth: 0 });
    expect(direct.bounds).toEqual(label.bounds);
  });

  it("get_node: gemischte Abschnitte (Runs) und stringKey", async () => {
    const node = fromYDoc((await t.services.live.snapshot(fileId)).ydoc).nodes[refs.title!]!;
    await t.services.live.change({ via: "test" } as never, fileId, (ydoc) => setNodeFields(ydoc, refs.title!, {
      text: { ...node.text!, key: "home.title", runs: [{ start: 0, end: 4, style: { fontWeight: 400, fontStyle: "Regular" } }] },
    }));
    const n = await q("get_node", { nodeId: refs.title, depth: 0 });
    expect(n.stringKey).toBe("home.title");
    expect(n.textRuns).toEqual([{ start: 0, end: 4, text: "Will", fontWeight: 400, fontStyle: "Regular" }]);
    const texts = await q("get_texts", { nodeId: refs.title });
    expect(texts.texts[0]).toMatchObject({ mixed: true, stringKey: "home.title" });
  });

  it("get_texts: alle Texte inkl. Instanzen, Filter, Gruppierung, Limit", async () => {
    const all = await q("get_texts", { nodeId: refs.screen });
    expect(all.texts.map((x: { characters: string }) => x.characters)).toEqual(["Willkommen", "Speichern"]);
    const [t1, t2] = all.texts;
    expect(t1).toMatchObject({ textStyle: "Heading/H1", fontSize: 32, lineHeight: 40, fontWeight: 700, path: ["Screen"] });
    expect(t2).toMatchObject({ overridden: ["text"], path: ["Screen", "Button"] });
    expect(t2.bounds.pageX).toBe(1000 + 24 + 40);
    expect((await q("get_texts", { nodeId: refs.screen, query: "speich" })).texts).toHaveLength(1);
    const grouped = await q("get_texts", { nodeId: refs.screen, groupByParent: true });
    expect(grouped.groups.map((g: { path: string[] }) => g.path.join("/"))).toEqual(["Screen", "Screen/Button"]);
    const cut = await q("get_texts", { nodeId: refs.screen, limit: 1 });
    expect(cut).toMatchObject({ count: 2, truncated: true });
  });

  it("measure: Innenabstände, Lücken, zwei Ebenen", async () => {
    const m = await q("measure", { nodeId: refs.screen });
    expect(m.content).toMatchObject({ left: 24, top: 24 });
    expect(m.axis).toBe("vertical");
    expect(m.gaps[0]).toMatchObject({ from: "Titel", to: "Button", vertical: 16 });
    expect(m.children.some((c: { name: string }) => c.name === "Geheim")).toBe(false);
    const inner = await q("measure", { nodeId: `${refs.use};${refs.label}` });
    expect(inner.parent.insets).toMatchObject({ left: 40 });
    const two = await q("measure", { nodeId: `${refs.use};${refs.icon}`, otherId: `${refs.use};${refs.label}` });
    expect(two.horizontal).toBe(8);
    expect(two.overlap).toBeNull();
    const cont = await q("measure", { nodeId: refs.screen, otherId: refs.card });
    expect(cont.contains).toBe("a enthält b");
    expect(cont.aligned).toEqual(expect.arrayContaining(["centerX"]));
  });

  it("compare_nodes: zwei Varianten gegeneinander", async () => {
    const c = await q("compare_nodes", { leftId: refs.v1, rightId: refs.v2 });
    expect(c.onlyRight).toEqual(["Extra"]);
    expect(c.differences).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: "", field: "width", left: 80, right: 100 }),
      expect.objectContaining({ path: "Text", field: "text", left: "Klein", right: "Mittel" }),
    ]));
    expect((await q("compare_nodes", { leftId: refs.v1, rightId: refs.v1 })).identical).toBe(true);
  });

  it("list_components detail: Achsen, Varianten-IDs, Kombinationen, lose Varianten", async () => {
    const list = await q("list_components", { query: "Chip", detail: true });
    const chip = list.find((c: { name: string }) => c.name === "Chip");
    expect(chip.detail.axes).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: "Größe", type: "variant", values: ["S", "M"], default: "S" }),
      expect.objectContaining({ name: "Zustand", type: "variant", values: ["Normal", "Hover"] }),
    ]));
    expect(chip.detail.variants.map((v: { id: string }) => v.id).sort()).toEqual([refs.v1, refs.v2, refs.v3].sort());
    expect(chip.detail.combinations).toMatchObject({ modelled: 3, possible: 4, vollstaendig: false, missing: [{ "Größe": "M", Zustand: "Hover" }] });
    expect(chip.detail.sizes).toEqual({ widths: [80, 100], heights: [32, 40] });
    expect(chip.detail.looseVariants).toEqual([expect.objectContaining({ id: refs.loose, values: { "Größe": "L", Zustand: "Normal" } })]);
    const btn = (await q("list_components", { query: "Button", detail: true })).find((c: { name: string }) => c.name === "Button");
    expect(btn.detail.axes).toEqual([expect.objectContaining({ name: "Beschriftung", type: "text", default: "OK" })]);
    // ohne detail unverändert
    expect((await q("list_components", { query: "Chip" }))[0].detail).toBeUndefined();
  });

  it("search_nodes in Instanzen, get_screenshot mit Adresse und showHidden", async () => {
    const plain = await q("search_nodes", { query: "Label" });
    expect(plain.map((x: { id: string }) => x.id)).toEqual([refs.label]);
    const deep = await q("search_nodes", { query: "Label", includeInstances: true });
    expect(deep.results.map((x: { id?: string; address?: string }) => x.address ?? x.id)).toEqual([refs.label, `${refs.use};${refs.label}`]);
    expect(deep.results[1]).toMatchObject({ instance: refs.use, path: ["Screen", "Button"] });

    const shot = await ctx.owner.post("/api/q/get_screenshot", { fileId, nodeId: `${refs.use};${refs.icon}` });
    expect(shot.statusCode, shot.body).toBe(200);
    expect(shot.headers["content-type"]).toContain("image/png");
    const png = (r: { rawPayload: Buffer }) => ({ w: r.rawPayload.readUInt32BE(16), h: r.rawPayload.readUInt32BE(20) });
    expect(png(shot)).toEqual({ w: 16, h: 16 });
    // Symbol der Instanz ist gefüllt (Farbvariable), nicht leer
    expect(shot.rawPayload.length).toBeGreaterThan(60);
    const hid = await ctx.owner.post("/api/q/get_screenshot", { fileId, nodeId: refs.hidden, showHidden: true });
    expect(hid.statusCode, hid.body).toBe(200);
    expect(png(hid)).toEqual({ w: 50, h: 50 });
    const off = await ctx.owner.post("/api/q/get_screenshot", { fileId, nodeId: refs.hidden });
    expect(Buffer.compare(off.rawPayload, hid.rawPayload)).not.toBe(0);
    expect((await ctx.owner.post("/api/q/get_screenshot", { fileId, nodeId: `${refs.use};gibt-es-nicht` })).statusCode).toBe(404);
  });

  it("list_comments, update_annotation, list_styles", async () => {
    await q("save_version", { label: "Kommentare" });
    const c = await q("add_comment", { body: "Abstand prüfen", nodeId: refs.title });
    await q("add_comment", { body: "Erledigt", threadId: c.id });
    const threads = await q("list_comments", { nodeId: refs.screen });
    expect(threads.threads).toHaveLength(1);
    expect(threads.threads[0]).toMatchObject({ status: "open", body: "Abstand prüfen", anchor: { nodeId: refs.title, name: "Titel" }, replies: [{ body: "Erledigt" }] });
    expect((await q("list_comments", { status: "resolved" })).threads).toHaveLength(0);

    const a = await q("add_annotation", { nodeId: refs.title, text: "Alt" });
    const u = await q("update_annotation", { id: a.id, text: "Neu", properties: ["typography"], category: "development" });
    expect(u).toMatchObject({ text: "Neu", properties: expect.anything(), category: "development" });
    expect((await ctx.owner.post("/api/q/update_annotation", { fileId, id: "00000000-0000-4000-8000-000000000000", text: "x" })).statusCode).toBe(404);

    const styles = await q("list_styles", {});
    expect(styles.styles).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: "Heading/H1", type: "text", value: expect.objectContaining({ fontSize: 32, lineHeight: 40 }) }),
      expect.objectContaining({ name: "Brand/Primary", type: "paint", value: { paints: ["#005cb8"] } }),
    ]));
    expect((await q("list_styles", { type: "text" })).styles).toHaveLength(1);
  });

  it("neue Werkzeuge stehen im MCP, Lesewerkzeuge als readOnly", async () => {
    const tok = (await ctx.owner.post("/api/me/tokens", { name: "lesen", scopes: ["read"] }));
    expect(tok.statusCode, tok.body).toBeLessThan(300);
    const token = tok.json().token as string;
    const list = (await mcp(t.app, token, "tools/list", {})).json();
    const tools = list.result.tools as { name: string; annotations?: { readOnlyHint?: boolean } }[];
    for (const n of ["get_texts", "measure", "compare_nodes", "list_styles", "list_comments"]) expect(tools.find((x) => x.name === n)?.annotations?.readOnlyHint).toBe(true);
    expect(tools.find((x) => x.name === "update_annotation")?.annotations?.readOnlyHint).toBe(false);
    const res = (await mcp(t.app, token, "tools/call", { name: "get_texts", arguments: { fileId, nodeId: refs.screen } })).json();
    expect(res.result.isError).toBeFalsy();
    const upd = (await mcp(t.app, token, "tools/call", { name: "update_annotation", arguments: { fileId, id: "00000000-0000-4000-8000-000000000000", text: "x" } })).json();
    expect(upd.result.isError).toBe(true);
  });
  it("Sichtbarkeit über Instanz-Override: visible:false und overridden; get_texts blendet aus", async () => {
    const r = await ctx.owner.post("/api/q/propose_changes", { fileId, title: "Ausblenden", apply: true, screenshot: false, ops: [{ op: "update", id: `${refs.use};Label`, props: { visible: false } }] });
    expect(r.statusCode, r.body).toBe(200);
    const label = await q("get_node", { nodeId: `${refs.use};${refs.label}`, depth: 0 });
    expect(label).toMatchObject({ visible: false, overridden: expect.arrayContaining(["visible", "text"]) });
    expect((await q("get_texts", { nodeId: refs.screen })).texts.map((x: { characters: string }) => x.characters)).toEqual(["Willkommen"]);
    const all = await q("get_texts", { nodeId: refs.screen, includeHidden: true });
    expect(all.texts[1]).toMatchObject({ characters: "Speichern", visible: false });
  });

  it("Beschreibung der Komponente und Variablen-Mode je Ebene: über propose_changes schreiben, in get_node lesen", async () => {
    const open = await ctx.owner.post("/api/q/propose_changes", { fileId, title: "Doku", screenshot: false, ops: [
      { op: "update", id: refs.btn, props: { description: "Primäre Aktion eines Dialogs" } },
      { op: "variables", collection: "Thema", modes: ["Hell", "Dunkel"], variables: { "bg": { type: "color", values: { Hell: "#ffffff", Dunkel: "#000000" } } } },
    ] });
    expect(open.statusCode, open.body).toBe(200);
    // als Vorschlag noch nicht im Live-Stand
    expect((await q("get_node", { nodeId: refs.use, depth: 0 })).component.main.description).toBeUndefined();
    const id = open.json().id as string;
    expect((await ctx.owner.post(`/api/files/${fileId}/changesets/${id}/apply`)).statusCode).toBeLessThan(300);
    expect((await q("get_node", { nodeId: refs.use, depth: 0 })).component.main.description).toBe("Primäre Aktion eines Dialogs");
    const comps = await q("list_components", { detail: true, query: "Button" });
    expect(JSON.stringify(comps)).toContain("Primäre Aktion eines Dialogs");

    const m = await ctx.owner.post("/api/q/propose_changes", { fileId, title: "Dunkel", apply: true, screenshot: false, ops: [{ op: "update", id: refs.card, props: { modes: { Thema: "Dunkel" } } }] });
    expect(m.statusCode, m.body).toBe(200);
    expect((await q("get_node", { nodeId: refs.card, depth: 0 })).modes).toEqual({ Thema: "Dunkel" });
    // nur ausdrücklich gesetzte Modes: der Screen selbst hat keinen
    expect((await q("get_node", { nodeId: refs.screen, depth: 0 })).modes).toBeUndefined();
    const bad = await ctx.owner.post("/api/q/propose_changes", { fileId, title: "x", screenshot: false, ops: [{ op: "update", id: refs.screen, props: { description: "x" } }] });
    expect(bad.statusCode).toBe(400);
    expect(bad.body).toContain("description nur an Komponenten");
    const off = await ctx.owner.post("/api/q/propose_changes", { fileId, title: "zurück", apply: true, screenshot: false, ops: [{ op: "update", id: refs.card, props: { modes: { Thema: null } } }] });
    expect(off.statusCode, off.body).toBe(200);
    expect((await q("get_node", { nodeId: refs.card, depth: 0 })).modes).toBeUndefined();
  });
});

