import { describe, expect, it } from "vitest";
import type { MoqliDocument, Node } from "@moqli/model";
import { nodeToCss } from "../src/index.ts";

const node = (extra: Partial<Node>): Node => ({
  id: "n", type: "frame", name: "n", parentId: null, position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 400, y: 300 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const doc = { nodes: {}, paths: {}, variables: {}, styles: {} } as unknown as MoqliDocument;

describe("CSS für Grid Auto Layout", () => {
  it("Rahmen als CSS Grid, Kinder mit Zelle und Ausrichtung", () => {
    const f = node({
      grid: { rows: [{ sizing: "flex", value: 1 }, { sizing: "flex", value: 1 }], columns: [{ sizing: "fixed", value: 120 }, { sizing: "flex", value: 1 }, { sizing: "hug", value: 0 }], rowGap: 8, columnGap: 16, padding: { top: 20, right: 20, bottom: 20, left: 20 } },
    });
    expect(nodeToCss(doc, f, { isRoot: true })).toMatchObject({ display: "grid", "grid-template-columns": "120px 1fr auto", "grid-template-rows": "repeat(2, 1fr)", gap: "8px 16px", padding: "20px" });
    const k = nodeToCss(doc, node({ id: "k", type: "rectangle", gridChild: { row: 1, column: 0, columnSpan: 2, horizontalAlign: "center" } }), { parent: f });
    expect(k).toMatchObject({ "grid-row": "2", "grid-column": "1 / span 2", "justify-self": "center" });
    expect(k["position"]).toBeUndefined();
  });
});
