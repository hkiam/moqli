import { describe, expect, it } from "vitest";
import type { MoqliDocument, Node } from "@moqli/model";
import { generateReact, generateReactParts } from "../src/index.ts";

const base = (id: string, type: Node["type"], parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 100, y: 100 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});

function doc(): MoqliDocument {
  const nodes: Record<string, Node> = {
    "0:0": base("0:0", "document", null),
    p: base("p", "page", "0:0"),
    set: base("set", "component-set", "p", { name: "Navigation" }),
    tab: base("tab", "component", "set", { name: "Form=Tab-Leiste", size: { x: 390, y: 80 }, position: "a" }),
    side: base("side", "component", "set", { name: "Form=Seitenleiste", size: { x: 280, y: 800 }, position: "b" }),
    rail: base("rail", "component", "set", { name: "Form=Rail", size: { x: 80, y: 800 }, position: "c" }),
    screen: base("screen", "frame", "p", { name: "Start", size: { x: 393, y: 852 } }),
    nav: base("nav", "instance", "screen", { name: "Navigation", component: { componentId: "tab", overrides: [] }, size: { x: 390, y: 80 }, adaptive: { compact: "tab", regular: "side", wide: "rail" } }),
  };
  return { modelVersion: 1, name: "", rootId: "0:0", paths: {}, assets: {}, variables: {}, variableCollections: {}, nodes };
}

describe("React-Export: Varianten je Größenklasse", () => {
  it("CSS-Module mit Media Queries", () => {
    const parts = generateReactParts(doc(), "screen", { styling: "css", instances: "component" });
    expect(parts.tsx).toContain('form="Seitenleiste"');
    expect(parts.tsx).toContain('form="Rail"');
    expect(parts.css).toContain("@media (min-width: 600px)");
    expect(parts.css).toContain("@media (min-width: 1024px)");
    expect(parts.tsx.match(/<Navigation/g)).toHaveLength(3);
  });

  it("Tailwind mit Breitenklassen; gleiche Varianten werden zusammengefasst", () => {
    const d = doc();
    d.nodes.nav = { ...d.nodes.nav!, adaptive: { compact: "tab", wide: "rail" } };
    const tsx = generateReact(d, "screen", { styling: "tailwind", instances: "component" });
    expect(tsx).toContain('className="contents min-[1024px]:hidden"');
    expect(tsx).toContain('className="hidden min-[1024px]:contents"');
    expect(tsx.match(/<Navigation/g)).toHaveLength(2);
  });
});
