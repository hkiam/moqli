import { describe, expect, it } from "vitest";
import { buildChildIndex, resolveTree, type MoqliDocument, type Node } from "@moqli/model";
import { exportSvg } from "@moqli/io-code";
import { MASK_GROUP_NAME, toggleMask } from "../src/shapeops.ts";

const rect = (id: string, x: number, y: number, position: string, parentId = "p", extra: Partial<Node> = {}): Node => ({
  id, type: "rectangle", name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, x, y], size: { x: 10, y: 10 }, fills: [{ type: "solid", color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: "normal" }],
  effects: [], clipsContent: false, isMask: false, ...extra,
});

function doc(extra: Node[] = []): MoqliDocument {
  const page: Node = { ...rect("p", 0, 0, "a", null as unknown as string), type: "page", fills: [] };
  const nodes = Object.fromEntries([page, rect("r1", 10, 10, "a"), rect("r2", 15, 20, "b"), rect("r3", 100, 100, "c"), ...extra].map((n) => [n.id, n]));
  return { nodes, paths: {}, variables: {}, styles: {} } as unknown as MoqliDocument;
}

describe("Als Maske verwenden", () => {
  it("mehrere Ebenen: Maskengruppe an der Stelle der obersten, unterste wird Maske", () => {
    const d = doc();
    const r = toggleMask(d, ["r2", "r1"], buildChildIndex(d));
    if (typeof r === "string") throw new Error(r);
    const g = r.created[0]!;
    expect(g).toMatchObject({ type: "group", name: MASK_GROUP_NAME, parentId: "p", transform: [1, 0, 0, 1, 10, 10], size: { x: 15, y: 20 } });
    expect(g.position > "b" && g.position < "c").toBe(true);
    expect(r.updated["r1"]).toEqual({ parentId: g.id, transform: [1, 0, 0, 1, 0, 0], isMask: true });
    expect(r.updated["r2"]).toEqual({ parentId: g.id, transform: [1, 0, 0, 1, 5, 10] });
    expect(r.select).toEqual([g.id]);
  });

  it("eine Ebene kommt ebenfalls in eine Maskengruppe; eine Maske wird wieder aufgehoben", () => {
    const d = doc([rect("m", 0, 0, "d", "p", { isMask: true })]);
    const one = toggleMask(d, ["r3"], buildChildIndex(d));
    if (typeof one === "string") throw new Error(one);
    expect(one.created[0]!.name).toBe(MASK_GROUP_NAME);
    expect(one.updated["r3"]).toMatchObject({ parentId: one.created[0]!.id, isMask: true });
    const off = toggleMask(d, ["m", "r1"], buildChildIndex(d));
    expect(typeof off !== "string" && off.updated).toEqual({ m: { isMask: false } });
  });

  it("verschiedene Eltern werden abgelehnt", () => {
    const d = doc([{ ...rect("f", 0, 0, "e"), type: "frame" }, rect("k", 0, 0, "a", "f")]);
    expect(toggleMask(d, ["r1", "k"], buildChildIndex(d))).toMatch(/selben Rahmen/);
  });
});

describe("SVG-Export mit Masken", () => {
  it("Maske wird zu <mask>, Art passend gesetzt", () => {
    for (const [maskType, alpha] of [[undefined, true], ["outline", true], ["luminance", false]] as const) {
      const d = doc();
      d.nodes["p"] = { ...d.nodes["p"]!, type: "frame" };
      d.nodes["r1"] = { ...d.nodes["r1"]!, isMask: true, ...(maskType ? { maskType } : {}) };
      const tree = resolveTree(d, "p", { children: buildChildIndex(d) })!;
      const { svg, warnings } = exportSvg(d, tree);
      expect(svg).toMatch(/<mask id="m\d+"/);
      expect(svg.includes('mask-type="alpha"')).toBe(alpha);
      expect(svg).toMatch(/<g mask="url\(#m\d+\)">.*data-name="r2".*data-name="r3"/);
      expect(warnings.join()).not.toMatch(/Maske/);
    }
  });
});
