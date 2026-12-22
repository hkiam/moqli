/** Ordnung auf der Fläche über die API: freier Platz, section, sort, Warnung beim Wachsen, lint_file frame-overlap */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildChildIndex, childrenOf, fromYDoc } from "@moqli/model";
import { setup, testApp, type TestApp } from "./helpers.ts";

describe("Flächenordnung per Agent", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  beforeAll(async () => { t = await testApp(); ctx = await setup(t.app); });
  afterAll(() => t.close());

  const newFile = async (name: string) => (await ctx.owner.post(`/api/projects/${ctx.projectId}/files/new`, { name })).json() as { id: string; pages: { id: string }[] };
  const propose = (fileId: string, ops: unknown[], apply = true) => ctx.owner.post("/api/q/propose_changes", { fileId, title: "Fläche", apply, screenshot: false, ops });
  const doc = async (fileId: string) => fromYDoc((await t.services.live.snapshot(fileId)).ydoc);

  it("legt ohne x/y frei an, baut eine Section, warnt beim Wachsen, sortiert und meldet frame-overlap", async () => {
    const f = await newFile("Beispiel-Client");
    const page = f.pages[0]!.id;
    const r = await propose(f.id, [
      { op: "create", ref: "s1", type: "frame", parent: page, props: { name: "Screen 01", width: 390, height: 800 } },
      { op: "create", ref: "s2", type: "frame", parent: page, props: { name: "Screen 02", width: 390, height: 800 } },
      { op: "create", ref: "sec", type: "section", parent: page, props: { name: "Bausteine", x: 0, y: 1100 } },
      { op: "create", ref: "m", type: "frame", parent: "$sec", props: { name: "Fachmuster", x: 40, y: 80, width: 300, height: 100, autoLayout: { direction: "vertical", primarySizing: "hug" } } },
    ]);
    expect(r.statusCode, r.body).toBe(200);
    const refs = r.json().refs as Record<string, string>;
    let d = await doc(f.id);
    expect(d.nodes[refs.s1!]!.transform.slice(4)).toEqual([0, 0]);
    expect(d.nodes[refs.s2!]!.transform.slice(4)).toEqual([490, 0]);
    expect(d.nodes[refs.sec!]).toMatchObject({ type: "section", size: { x: 380, y: 220 } });
    expect(r.json().warnings).toBeUndefined();

    // Hilfsrahmen auf oberster Ebene; wächst er später durch Auto Layout über die Section, steht das unter warnings
    const g = await propose(f.id, [
      { op: "create", ref: "q", type: "frame", parent: page, props: { name: "Content-swap-Quellen", x: 0, y: 700, width: 300, height: 50, autoLayout: { direction: "vertical", primarySizing: "hug" } } },
    ]);
    // neu angelegt mit x/y, aber über Screen 01 (y 700–750): Hinweis
    expect(g.json().warnings).toEqual([expect.stringMatching(/„Content-swap-Quellen“ \(neu\) überdeckt jetzt „Screen 01“ um 300 × 50 px/)]);
    const q = g.json().refs.q as string;
    const grow = await propose(f.id, [{ op: "create", type: "rectangle", parent: q, props: { width: 300, height: 600 } }], false);
    expect(grow.statusCode, grow.body).toBe(200);
    expect(grow.json().warnings).toEqual([expect.stringMatching(/„Content-swap-Quellen“ \(gewachsen von 300 × 50 auf 300 × 600\) überdeckt jetzt „Bausteine“/)]);

    // lint_file: die Überlappung von Quelle und Screen 01 (y 700–750) ist da
    const lint = await ctx.owner.post("/api/q/lint_file", { fileId: f.id });
    expect(lint.statusCode, lint.body).toBe(200);
    const overlap = (lint.json().issues as { rule: string; name: string; message: string; fixes?: { kind: string }[] }[]).filter((i) => i.rule === "frame-overlap");
    expect(overlap).toHaveLength(1);
    expect(overlap[0]).toMatchObject({ name: "Content-swap-Quellen", fixes: [{ kind: "move" }, { kind: "move" }] });
    expect(overlap[0]!.message).toContain("„Screen 01“");

    // sort: Ebenenliste in Lesereihenfolge (oben in der Liste = zuletzt im Modell)
    const s = await propose(f.id, [{ op: "sort", parent: page, by: "position" }]);
    expect(s.statusCode, s.body).toBe(200);
    d = await doc(f.id);
    expect(childrenOf(d, page, buildChildIndex(d)).map((n) => n.name).reverse()).toEqual(["Screen 01", "Screen 02", "Content-swap-Quellen", "Bausteine"]);
  });
});
