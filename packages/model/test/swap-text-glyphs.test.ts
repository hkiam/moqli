import { describe, expect, it } from "vitest";
import { resolveTree, swapInstance, type MoqliDocument, type Node } from "../src/index.ts";

// Tausch einer verschachtelten Instanz: ein übernommener Text-Override bringt seinen Glyphensatz mit
// (Designsystem-Seitennavigation: Kachel „Start“ von Selected=Yes auf No – sonst stand dort der Standardtext „Text“)

const node = (id: string, type: Node["type"], parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 60, y: 14 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
}) as Node;
const style = { fontFamily: "Segoe UI", fontStyle: "Regular", fontSize: 10, textAlign: "center" as const, verticalAlign: "top" as const, lineHeight: { value: 0, unit: "auto" as const }, letterSpacing: { value: 0, unit: "px" as const } };
const glyphs = (tag: string) => ({ glyphs: [{ pathId: tag, x: 0, y: 0, fontSize: 10 }], layoutSize: { x: 30, y: 14 } });
const doc = (): MoqliDocument => ({
  modelVersion: 5, name: "", rootId: "0:0", paths: {}, variables: {}, variableCollections: {}, assets: {},
  nodes: Object.fromEntries([
    node("0:0", "document", null), node("0:1", "page", "0:0"),
    node("set", "component-set", "0:1", { name: "Nav tile" }),
    node("no", "component", "set", { name: "Selected=No" }),
    node("no-l", "text", "no", { name: "Label", text: { characters: "Text", autoResize: "none", style }, derived: { text: glyphs("text") } }),
    node("yes", "component", "set", { name: "Selected=Yes", position: "b" }),
    node("yes-l", "text", "yes", { name: "Label", text: { characters: "Text", autoResize: "none", style }, derived: { text: glyphs("text") } }),
    // Hub-Kachel: enthält die Yes-Kachel mit eigener Beschriftung „Start“ (Text + Glyphen)
    node("hub", "component", "0:1", { name: "Hub tile", position: "b" }),
    node("hub-t", "instance", "hub", { name: "Nav tile", component: { componentId: "yes", overrides: [{ path: ["yes-l"], props: { text: { characters: "Start" } as never } }] },
      derived: { instance: [{ path: ["yes-l"], props: { derived: { text: glyphs("start") } } }] } as never }),
    node("f", "frame", "0:1", { position: "c" }),
    // Instanz der Hub-Kachel, die innere Kachel auf No getauscht
    node("i", "instance", "f", { component: { componentId: "hub", overrides: [{ path: ["hub-t"], props: { swapComponentId: "no" } }] } }),
  ].map((n) => [n.id, n])),
});

describe("Tausch: übernommener Text samt Glyphen", () => {
  it("zeigt „Start“ mit dessen Glyphensatz an der Ebene der neuen Variante", () => {
    const label = resolveTree(doc(), "i")!.children[0]!.children[0]!.node;
    expect(label.id).toBe("no-l");
    expect(label.text!.characters).toBe("Start");
    expect(label.derived?.text?.glyphs[0]!.pathId).toBe("start");
  });
});

describe("Tausch über swapInstance: Glyphen eines eigenen Texts bleiben", () => {
  it("Text-Override der äußeren Instanz behält nach dem Variantenwechsel seinen Glyphensatz", () => {
    const d = doc();
    // äußere Instanz der Hub-Kachel mit eigener Beschriftung „Akten“ an der Yes-Ebene (Text + Glyphen)
    d.nodes["i"] = { ...d.nodes["i"]!, component: { componentId: "hub", overrides: [{ path: ["hub-t", "yes-l"], props: { text: { characters: "Akten" } as never } }] },
      derived: { instance: [{ path: ["hub-t", "yes-l"], props: { derived: { text: glyphs("akten") }, size: { x: 30, y: 14 } } }] } as never };
    const r = swapInstance(d, "i;hub-t", "no");
    if (typeof r === "string") throw new Error(r);
    d.nodes["i"] = { ...d.nodes["i"]!, ...r.patch } as Node;
    const label = resolveTree(d, "i")!.children[0]!.children[0]!.node;
    expect(label.id).toBe("no-l");
    expect(label.text!.characters).toBe("Akten");
    expect(label.derived?.text?.glyphs[0]!.pathId).toBe("akten");
    // nur der Glyphensatz bleibt, keine Größe der alten Ebene
    expect(d.nodes["i"]!.derived!.instance).toEqual([{ path: ["hub-t", "yes-l"], props: { derived: { text: glyphs("akten") } } }]);
  });
});
