/** Agenten setzen Text- und Farbstile (propose_changes: textStyle, fillStyle), auch aus eingebundenen Bibliotheken */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fromYDoc } from "@moqli/model";
import { setup, testApp, type TestApp } from "./helpers.ts";

const h1 = { id: "s-h1", name: "Heading/H1", type: "text", text: { fontFamily: "Inter", fontStyle: "Bold", fontWeight: 700, fontSize: 32, lineHeight: { value: 40, unit: "px" }, letterSpacing: { value: 0, unit: "px" } } };
const brand = { id: "s-brand", name: "Brand/Primary", type: "paint", paints: [{ type: "solid", color: { r: 0, g: 0.36, b: 0.72, a: 1 }, opacity: 1, visible: true, blendMode: "normal" }] };

describe("Stile per Agent", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  beforeAll(async () => { t = await testApp(); ctx = await setup(t.app); });
  afterAll(() => t.close());

  const newFile = async (name: string) => (await ctx.owner.post(`/api/projects/${ctx.projectId}/files/new`, { name })).json() as { id: string; pages: { id: string }[] };
  const propose = (fileId: string, ops: unknown[]) => ctx.owner.post("/api/q/propose_changes", { fileId, title: "Stile", apply: true, screenshot: false, ops });
  const node = async (fileId: string, id: string) => (await ctx.owner.post("/api/q/get_node", { fileId, nodeId: id })).json();
  const refs = async (fileId: string, id: string) => fromYDoc((await t.services.live.snapshot(fileId)).ydoc).nodes[id]?.styleRefs;

  it("Textstil und Farbstil aus der Datei, per Name und letztem Teil; Fehler mit Vorschlag", async () => {
    const f = await newFile("Stile");
    await t.services.live.change({ via: "test" } as never, f.id, (ydoc) => { ydoc.getMap("styles").set(h1.id, h1); ydoc.getMap("styles").set(brand.id, brand); });
    const r = await propose(f.id, [
      { op: "create", ref: "t", type: "text", parent: f.pages[0]!.id, props: { text: "Titel", textStyle: "H1", fillStyle: "Brand/Primary" } },
    ]);
    expect(r.statusCode, r.body).toBe(200);
    const id = r.json().refs.t as string;
    const n = await node(f.id, id);
    expect(n.css).toMatchObject({ "font-size": "32px", "font-weight": "700", "line-height": "40px", color: "#005cb8" });
    expect(await refs(f.id, id)).toEqual({ text: "s-h1", fill: "s-brand" });
    const bad = await propose(f.id, [{ op: "update", id, props: { textStyle: "Heading/H9" } }]);
    expect(bad.json().error).toContain("Textstil Heading/H9 nicht gefunden (ähnlich: Heading/H1)");
    const onFrame = await propose(f.id, [{ op: "create", type: "frame", parent: f.pages[0]!.id, props: { textStyle: "H1" } }]);
    expect(onFrame.json().error).toContain("nur für Textebenen");
    // Verknüpfung lösen
    expect((await propose(f.id, [{ op: "update", id, props: { textStyle: null } }])).statusCode).toBe(200);
    expect(await refs(f.id, id)).toEqual({ fill: "s-brand" });
  });

  it("Textstil aus einer eingebundenen Bibliothek wird übernommen", async () => {
    const lib = await newFile("Typo-Bibliothek");
    await t.services.live.change({ via: "test" } as never, lib.id, (ydoc) => { ydoc.getMap("styles").set(h1.id, h1); });
    expect((await ctx.owner.post(`/api/files/${lib.id}/library`, {})).statusCode).toBe(200);
    const app = await newFile("Anwendung");
    expect((await ctx.owner.put(`/api/files/${app.id}/libraries/${lib.id}`, {})).statusCode).toBe(204);
    const r = await propose(app.id, [{ op: "create", ref: "t", type: "text", parent: app.pages[0]!.id, props: { text: "Titel", textStyle: "Heading/H1" } }]);
    expect(r.statusCode, r.body).toBe(200);
    const n = await node(app.id, r.json().refs.t);
    expect(n.css["font-size"]).toBe("32px");
    expect((await refs(app.id, r.json().refs.t))?.text).toBeTruthy();
  });
});
