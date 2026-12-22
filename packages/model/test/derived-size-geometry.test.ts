import { describe, expect, it } from "vitest";
import { buildChildIndex, resolveTree, type MoqliDocument, type Node } from "../src/index.ts";

const node = (id: string, type: Node["type"], parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const geo = (pathId: string) => ({ fillGeometry: [{ pathId, windingRule: "nonzero" as const }] });

// Komponente „Suche“: Feld (Rahmen mit vorberechneter Form, 300 breit, schneidet zu) und Symbol (Vektor)
const make = (entry: Record<string, unknown>): MoqliDocument => ({
  modelVersion: 1, name: "T", rootId: "d", paths: { box: "M0 0L300 0L300 32L0 32Z", ico: "M0 0L10 10", own: "M0 0L600 0L600 32L0 32Z" }, assets: {}, variables: {}, variableCollections: {},
  nodes: {
    d: node("d", "document", null, "!"), p: node("p", "page", "d", "a"),
    comp: node("comp", "component", "p", "a", { size: { x: 300, y: 32 } }),
    field: node("field", "frame", "comp", "a", { size: { x: 300, y: 32 }, clipsContent: true, derived: geo("box") }),
    icon: node("icon", "vector", "comp", "b", { size: { x: 10, y: 10 }, derived: geo("ico") }),
    inst: node("inst", "instance", "p", "b", {
      size: { x: 600, y: 32 },
      component: { componentId: "comp", overrides: [] },
      derived: { instance: [{ path: ["field"], props: entry }, { path: ["icon"], props: { size: { x: 20, y: 20 } } }] } as never,
    }),
  },
});

const kids = (doc: MoqliDocument) => resolveTree(doc, "inst", { children: buildChildIndex(doc) })!.children;

describe("Vom Layout neu bemessene Ebenen in Instanzen", () => {
  it("Rahmen verliert die vorberechnete Form der Komponente – sonst schneidet der Renderer bei der alten Breite ab", () => {
    const [field, icon] = kids(make({ size: { x: 600, y: 32 } }));
    expect(field!.node.size).toEqual({ x: 600, y: 32 });
    expect(field!.node.derived?.fillGeometry).toBeUndefined();
    // Vektoren behalten ihre Geometrie
    expect(icon!.node.derived?.fillGeometry).toEqual(geo("ico").fillGeometry);
  });

  it("eigene Geometrie im Eintrag (wie aus Figma) gilt weiter; gleiche Größe lässt die Form stehen", () => {
    const [field] = kids(make({ size: { x: 600, y: 32 }, derived: geo("own") }));
    expect(field!.node.derived?.fillGeometry).toEqual(geo("own").fillGeometry);
    const [same] = kids(make({ size: { x: 300, y: 32 } }));
    expect(same!.node.derived?.fillGeometry).toEqual(geo("box").fillGeometry);
  });
});
