import { describe, expect, it } from "vitest";
import type { MoqliDocument, Node } from "@moqli/model";
import { composeSnippet, swiftUISnippet } from "../src/index.ts";

const node = (id: string, type: Node["type"], parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 100, y: 40 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const solid = (r: number, g: number, b: number) => ({ type: "solid" as const, color: { r, g, b, a: 1 }, opacity: 1, visible: true, blendMode: "normal" as const });

const doc = {
  modelVersion: 1, name: "T", rootId: "d", paths: {}, assets: {}, variables: {}, variableCollections: {}, styles: {},
  nodes: {
    d: node("d", "document", null, "!"), p: node("p", "page", "d", "a"),
    screen: node("screen", "frame", "p", "a", { name: "Start", size: { x: 390, y: 844 } }),
    btn: node("btn", "frame", "screen", "a", { name: "Knopf", fills: [solid(0, 0.4, 1)], cornerRadius: 8,
      autoLayout: { direction: "horizontal", spacing: 8, padding: { top: 8, right: 16, bottom: 8, left: 16 }, primaryAlign: "center", counterAlign: "center", primarySizing: "hug", counterSizing: "hug", wrap: false } }),
    label: node("label", "text", "btn", "a", { name: "Titel", fills: [solid(1, 1, 1)], text: { characters: "Los", autoResize: "width-and-height", style: { fontFamily: "Inter", fontStyle: "Semi Bold", fontSize: 16, lineHeight: { unit: "auto" }, letterSpacing: { value: 0, unit: "px" } } } as Node["text"] }),
    card: node("card", "component", "p", "b", { name: "Karte", fills: [solid(1, 1, 1)] }),
  },
} as unknown as MoqliDocument;

describe("Code-Ausschnitte je Ebene", () => {
  it("SwiftUI für eine Ebene im Bildschirm", () => {
    const s = swiftUISnippet(doc, "btn");
    expect(s).toContain("HStack");
    expect(s).toContain("Color(hex: 0x0066FF)");
    expect(s).toContain('Text("Los")');
  });
  it("Compose auch für Komponenten", () => {
    expect(composeSnippet(doc, "card")).toContain("Color(0xFFFFFFFF)");
    expect(composeSnippet(doc, "btn")).toContain("Row(");
  });
});
