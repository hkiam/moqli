/**
 * Symbolbibliothek: SF-Namen, Suche, Einfügen als Vektor über propose_changes und Darstellung.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildChildIndex, fromYDoc } from "@moqli/model";
import { findSymbol, searchSymbols, symbolProps, symbolSet } from "../src/templates/symbols.ts";
import { renderNodePng } from "../src/queries.ts";
import { setup, testApp, type TestApp } from "./helpers.ts";

describe("Symbole", () => {
  it("findet Lucide- und SF-Namen, „.fill“ füllt", () => {
    expect(findSymbol("x")).toMatchObject({ name: "x", filled: false });
    expect(findSymbol("xmark")?.name).toBe("x");
    expect(findSymbol("ellipsis.circle")?.name).toBe("circle-ellipsis");
    expect(findSymbol("square.and.arrow.up")?.name).toBe("share");
    expect(findSymbol("chevron.right")?.name).toBe("chevron-right");
    expect(findSymbol("heart.fill")).toMatchObject({ name: "heart", filled: true });
    expect(findSymbol("gibtsnicht")).toBeUndefined();
    for (const [name, d] of Object.entries(symbolSet().icons)) expect(/^M[^a-zA-Z]/.test(d) && !/NaN|undefined/.test(d), name).toBe(true);
    // zusammengesetzte Teile beginnen absolut (sonst verrutscht das zweite Strichpaar)
    expect(findSymbol("x")!.path).toBe("M18 6L6 18M6 6l12 12");
    expect(findSymbol("chevron-left")!.path).toBe("M15 18l-6 -6l6 -6");
  });

  it("sucht nach Name, Begriff und SF-Namen", () => {
    expect(searchSymbols("xmark")[0]).toMatchObject({ name: "x", sf: "xmark" });
    expect(searchSymbols("ellipsis").map((s) => s.name)).toContain("ellipsis");
    expect(searchSymbols("settings")[0]!.name).toBe("settings");
    expect(searchSymbols("trash").length).toBeGreaterThan(0);
  });

  it("Eigenschaften: Strich skaliert mit der Größe, runde Enden, unbekannt mit Vorschlägen", () => {
    expect(symbolProps("xmark", { width: 17, color: "#007AFF" })).toMatchObject({ width: 17, height: 17, pathBox: [24, 24], fill: null, stroke: { color: "#007AFF", weight: 1.42, cap: "round", join: "round" } });
    expect(symbolProps("heart.fill", { color: "#FF3B30" }).fill).toBe("#FF3B30");
    expect(() => symbolProps("chevron.rite", {})).toThrow(/ähnlich: .*chevron/);
  });
});

describe("Symbole über propose_changes", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  beforeAll(async () => { t = await testApp(); ctx = await setup(t.app); });
  afterAll(() => t.close());

  it("legt Symbole als Vektor an und tauscht sie per update", async () => {
    const f = (await ctx.owner.post("/api/q/create_file", { name: "Symbole", projectId: ctx.projectId })).json() as { id: string; pages: { id: string }[] };
    const r = await ctx.owner.post("/api/q/propose_changes", { fileId: f.id, title: "Leiste", apply: true, screenshot: false, ops: [
      { op: "create", ref: "bar", type: "frame", parent: f.pages[0]!.id, props: { name: "Leiste", width: process.env["SYMBOL_PNG"] ? 460 : 120, height: 44, fill: "#FFFFFF", autoLayout: { direction: "horizontal", spacing: 16, padding: 10, counterAlign: "center" } } },
      { op: "create", ref: "close", type: "vector", parent: "$bar", props: { symbol: "xmark", width: 24, color: "#007AFF" } },
      { op: "create", ref: "more", type: "vector", parent: "$bar", props: { symbol: "ellipsis.circle", width: 24, color: "#007AFF" } },
      { op: "create", ref: "fav", type: "vector", parent: "$bar", props: { symbol: "heart.fill", width: 24, color: "#FF3B30" } },
      ...(process.env["SYMBOL_PNG"] ? ["square.and.arrow.up", "gearshape", "trash", "questionmark.circle", "square.and.pencil", "exclamationmark.triangle", "person.circle", "magnifyingglass"].map((sym) => ({ op: "create", type: "vector", parent: "$bar", props: { symbol: sym, width: 24, color: "#1C1C1E" } })) : []),
    ] });
    expect(r.statusCode, r.body).toBe(200);
    const refs = r.json().refs as Record<string, string>;
    const live = async () => fromYDoc((await t.services.live.snapshot(f.id)).ydoc);
    let d = await live();
    expect(d.nodes[refs.close!]).toMatchObject({ type: "vector", name: "Symbol x", stroke: { cap: "round", join: "round", weight: 2 } });
    expect(d.nodes[refs.fav!]!.fills).toHaveLength(1);

    const bad = await ctx.owner.post("/api/q/propose_changes", { fileId: f.id, title: "x", ops: [{ op: "create", type: "vector", parent: refs.bar, props: { symbol: "nope.nope" } }] });
    expect(bad.statusCode).toBe(400);
    expect(bad.body).toContain("gibt es nicht");

    const up = await ctx.owner.post("/api/q/propose_changes", { fileId: f.id, title: "Tausch", apply: true, screenshot: false, ops: [{ op: "update", id: refs.close, props: { symbol: "chevron.left" } }] });
    expect(up.statusCode, up.body).toBe(200);
    d = await live();
    const pid = d.nodes[refs.close!]!.derived!.fillGeometry![0]!.pathId;
    expect(d.paths[pid]).toMatch(/^M15 18/);

    const { png } = await renderNodePng({ document: d, images: {}, children: buildChildIndex(d) } as never, refs.bar!, 3);
    expect(png).toBeTruthy();
    if (process.env["SYMBOL_PNG"]) (await import("node:fs")).writeFileSync(process.env["SYMBOL_PNG"], Buffer.from(png!));
  });
});
