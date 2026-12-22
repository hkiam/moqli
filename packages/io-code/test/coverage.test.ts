import { describe, expect, it } from "vitest";
import type { MoqliDocument, Node } from "@moqli/model";
import { designCoverage, tokenHygiene } from "../src/index.ts";

const node = (id: string, type: Node["type"], parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position: id, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 100, y: 40 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const solid = (variable?: string) => ({ type: "solid", visible: true, opacity: 1, blendMode: "normal", color: { r: 0, g: 0, b: 0, a: 1 }, ...(variable ? { variable: { id: variable } } : {}) }) as unknown as Node["fills"][number];
const lib = { id: "lib-1", key: "k", version: 1, name: "Designset" };

const nodes = [
  node("0:0", "document", null),
  node("p", "page", "0:0"),
  node("intern", "page", "0:0", { internal: true }),
  node("set", "component-set", "intern", { name: "Knopf", library: lib }),
  node("v1", "component", "set", { name: "Stil=Primär", fills: [solid()] }),       // Definition zählt nicht
  node("loc", "component", "p", { name: "Eigener Knopf" }),
  node("alt", "component", "intern", { name: "Karte", library: { ...lib, id: "alt" } }),
  node("f", "frame", "p", { name: "Start", fills: [solid("var-1")] }),
  node("i1", "instance", "f", { component: { componentId: "v1", overrides: [] } }),
  node("i2", "instance", "f", { component: { componentId: "v1", overrides: [] } }),
  node("i3", "instance", "f", { component: { componentId: "loc", overrides: [] } }),
  node("i4", "instance", "f", { component: { componentId: "alt", overrides: [] } }),
  node("inner", "rectangle", "i1", { fills: [solid()] }),                            // Innenleben zählt nicht
  node("r", "rectangle", "f", { fills: [solid()], stroke: { paints: [solid()] } as Node["stroke"], styleRefs: { stroke: "s1" } }),
  node("t1", "text", "f", { styleRefs: { text: "ts" } }),
  node("t2", "text", "f"),
  node("hidden", "rectangle", "f", { visible: false, fills: [solid()] }),
];
const doc = { modelVersion: 3, name: "T", rootId: "0:0", nodes: Object.fromEntries(nodes.map((n) => [n.id, n])), paths: {}, assets: {}, variables: {}, variableCollections: {} } as unknown as MoqliDocument;

describe("Abdeckung des Designsets", () => {
  it("zählt Instanzen, gebundene Farben und Textstile auf sichtbaren Seiten", () => {
    const c = designCoverage(doc, { libraries: ["lib-1"] });
    expect(c.components).toMatchObject({ total: 4, ok: 2, percent: 50, local: 1, foreign: 1 });
    expect(c.components.topForeign.map((x) => x.name).sort()).toEqual(["Eigener Knopf", "Karte"]);
    expect(c.colors).toMatchObject({ total: 3, ok: 2 });           // Rahmen (Variable), Kontur (Stil); Füllung frei
    expect(c.typography).toMatchObject({ total: 2, ok: 1, percent: 50 });
    expect(c.score).toBe(Math.round((50 + 66.7 + 50) / 3));
  });

  it("ohne Regelwerk zählt jede Bibliothek; leere Dateien haben keinen Wert", () => {
    expect(designCoverage(doc).components.ok).toBe(3);
    const empty = { ...doc, nodes: { "0:0": doc.nodes["0:0"]!, p: doc.nodes.p! } } as MoqliDocument;
    expect(designCoverage(empty).score).toBeNull();
  });
});

describe("Token-Hygiene", () => {
  const col = (id: string, name: string, extra = {}) => ({ id, name, modes: [{ id: `${id}m`, name: "Wert" }], defaultModeId: `${id}m`, ...extra });
  const v = (id: string, collectionId: string, name: string, value: unknown, extra: Record<string, unknown> = {}) => ({ id, name, collectionId, type: "number" as const, valuesByMode: { [`${collectionId}m`]: value }, ...extra });
  it("findet doppelte CSS-Namen (kopierte Code-Syntax) und unklare Collection-Namen, nicht aber Bibliothekskopien", () => {
    const doc = {
      variableCollections: { g: col("g", "Global"), g2: col("g2", " Global"), lib: col("lib", "Color", { library: { id: "l", key: "k", version: 1 } }), lib2: col("lib2", "Color", { library: { id: "l", key: "k2", version: 1 } }) },
      variables: {
        a: v("a", "g", "Size/280", 28, { codeSyntax: { WEB: "Global.Size.280" } }),
        b: v("b", "g", "Size/320", 32, { codeSyntax: { WEB: "Global.Size.280" } }),
        c: v("c", "g2", "Size/160", 16),
        d: v("d", "g", "Size/160", 16),
        e: v("e", "lib", "Neutral/1", 1),
        f: v("f", "lib2", "Neutral/1", 2),
      },
    } as unknown as MoqliDocument;
    const h = tokenHygiene(doc);
    expect(h.variables).toBe(4);
    expect(h.collisionCount).toBe(2);
    expect(h.collisions[0]).toMatchObject({ cssVar: "--global-size-280", names: ["Global/Size/280", "Global/Size/320"], sameValue: false });
    expect(h.collisions[1]).toMatchObject({ cssVar: "--size-160", sameValue: true });
    expect(h.collectionNames).toEqual([{ name: " Global", problem: "whitespace" }, { name: "Global", problem: "duplicate" }, { name: " Global", problem: "duplicate" }]);
    expect(designCoverage({ ...doc, rootId: "0:0", nodes: {} } as unknown as MoqliDocument).tokens.collisionCount).toBe(2);
  });
});
