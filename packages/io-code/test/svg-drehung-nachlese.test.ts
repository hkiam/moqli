import { describe, expect, it } from "vitest";
import { resolveTree, type MoqliDocument, type Node, type Paint } from "@moqli/model";
import { exportSvg } from "../src/index.ts";

const solid: Paint = { type: "solid", color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: "normal" };
const node = (id: string, type: Node["type"], parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position: id, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 100, y: 40 }, fills: [solid], effects: [], clipsContent: false, isMask: false, ...extra,
});
const doc = {
  modelVersion: 3, name: "T", rootId: "0:0", nodes: Object.fromEntries([node("0:0", "document", null), node("p", "page", "0:0"), node("r", "rectangle", "p", { transform: [0, 1, -1, 0, 50, 60] })].map((n) => [n.id, n])),
  paths: {}, assets: {}, variableCollections: {}, variables: {},
} as unknown as MoqliDocument;
const tree = resolveTree(doc, "r")!;

describe("SVG-Export gedrehter Ebenen (Nachlese)", () => {
  it("ohne Drehung unverändert: viewBox ab 0, keine äußere Gruppe", () => {
    const { svg } = exportSvg(doc, tree);
    expect(svg).toContain(`width="100" height="40" viewBox="0 0 100 40"`);
    expect(svg).not.toContain("<g transform=");
  });
  it("Drehung um 90°: äußere Gruppe mit der Drehung, viewBox = gedrehter Umriss", () => {
    const { svg } = exportSvg(doc, tree, { transform: [0, 1, -1, 0, 0, 0] });
    expect(svg).toContain(`width="40" height="100" viewBox="-40 0 40 100"`);
    expect(svg).toContain(`<g transform="matrix(0 1 -1 0 0 0)">`);
  });
  it("Spiegelung: viewBox gespiegelt", () => {
    const { svg } = exportSvg(doc, tree, { transform: [-1, 0, 0, 1, 0, 0] });
    expect(svg).toContain(`width="100" height="40" viewBox="-100 0 100 40"`);
  });
});
