import { describe, expect, it } from "vitest";
import { resolveTree, type MoqliDocument, type Node, type Paint } from "@moqli/model";
import { buildNativeApp, generateFluent, generateReact } from "../src/index.ts";

const solid: Paint = { type: "solid", color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: "normal" };
const node = (id: string, type: Node["type"], parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position: id, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 100, y: 40 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const doc = {
  modelVersion: 3, name: "T", rootId: "0:0",
  nodes: Object.fromEntries([
    node("0:0", "document", null), node("p", "page", "0:0"),
    node("screen", "frame", "p", { name: "Start", size: { x: 320, y: 200 }, fills: [solid] }),
    node("box", "rectangle", "screen", { name: "Kasten", fills: [solid], position: "a" }),
    node("cut", "slice", "screen", { name: "Ausschnitt", position: "b" }),
  ].map((n) => [n.id, n])),
  paths: {}, assets: {}, variableCollections: {}, variables: {},
} as unknown as MoqliDocument;

describe("Code-Export überspringt Slices (Nachlese)", () => {
  it("React: kein leerer Knoten für den Slice", () => {
    const tsx = generateReact(doc, "screen", { styling: "css", instances: "component" });
    expect(tsx).toContain("Kasten");
    expect(tsx).not.toContain("Ausschnitt");
  });
  it("Fluent: kein Knoten für den Slice", () => {
    const { tsx } = generateFluent(doc, resolveTree(doc, "screen")!);
    expect(tsx).not.toContain("Ausschnitt");
  });
  it("Native Generatoren: Slice fehlt im Baum", () => {
    const app = buildNativeApp(doc, { pageId: "p" });
    const names: string[] = [];
    const walk = (n: { name: string; children?: unknown[] }) => { names.push(n.name); for (const c of (n.children ?? []) as typeof n[]) walk(c); };
    walk(app.screens[0]!.root as never);
    expect(names).toContain("Kasten");
    expect(names).not.toContain("Ausschnitt");
  });
});
