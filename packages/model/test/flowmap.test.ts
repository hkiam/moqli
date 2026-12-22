import { describe, expect, it } from "vitest";
import { flowMap, flowMermaid, type MoqliDocument, type Node } from "../src/index.ts";

const node = (id: string, type: Node["type"], parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
}) as Node;
const at = (x: number, y: number): Node["transform"] => [1, 0, 0, 1, x, y];
const go = (target: string, type: "navigate" | "overlay" = "navigate") => ({ type, target });

describe("Ablaufkarte", () => {
  const doc: MoqliDocument = {
    modelVersion: 1, name: "T", rootId: "d", paths: {}, assets: {}, variables: {}, variableCollections: {},
    nodes: {
      d: node("d", "document", null, "!"), p: node("p", "page", "d", "a"), lib: node("lib", "page", "d", "b"),
      start: node("start", "frame", "p", "a", { name: "Start", transform: at(0, 0), prototype: { start: { name: "Hauptablauf" } } }),
      liste: node("liste", "frame", "p", "b", { name: "Liste", transform: at(500, 0) }),
      detail: node("detail", "frame", "p", "c", { name: "Detail", transform: at(1000, 0), prototype: { interactions: [{ trigger: "click", actions: [{ type: "back" }] }] } }),
      sheet: node("sheet", "frame", "p", "d", { name: "Sheet", transform: at(1500, 0) }),
      alt: node("alt", "frame", "p", "e", { name: "Alt", transform: at(0, 1000) }),
      btn: node("btn", "rectangle", "start", "a", { name: "Weiter", prototype: { interactions: [{ trigger: "click", actions: [go("liste")] }, { trigger: "swipe-up", actions: [go("sheet", "overlay")] }] } }),
      tabs: node("tabs", "instance", "liste", "a", { name: "Tabs", component: { componentId: "tabComp", overrides: [] } }),
      tabComp: node("tabComp", "component", "lib", "a", { name: "Tab-Leiste" }),
      tab1: node("tab1", "rectangle", "tabComp", "a", { name: "Tab Start", prototype: { interactions: [{ trigger: "click", actions: [go("start")] }] } }),
      bar: node("bar", "frame", "detail", "b", { name: "Tab Bar" }),
      barItem: node("barItem", "rectangle", "bar", "a", { name: "Liste", prototype: { interactions: [{ trigger: "click", actions: [go("liste")] }] } }),
      row: node("row", "rectangle", "liste", "b", { name: "Zeile", prototype: { interactions: [{ trigger: "key", key: "Enter", actions: [{ type: "conditional", branches: [{ actions: [go("detail")] }] }] }] } }),
    },
  };

  it("sammelt Übergänge (auch aus Komponenten) und legt Spalten ab dem Start", () => {
    const m = flowMap(doc, "p");
    const col = Object.fromEntries(m.screens.map((s) => [s.id, s.column]));
    expect(col).toEqual({ start: 0, liste: 1, sheet: 1, detail: 2, alt: 3 });
    expect(m.columns).toBe(4);
    expect(m.edges.map((e) => `${e.from}>${e.to}:${e.trigger}${e.conditional ? "?" : ""}`).sort()).toEqual(["detail>liste:click", "liste>detail:key?", "liste>start:click", "start>liste:click", "start>sheet:swipe-up"]);
    expect(m.screens.find((s) => s.id === "detail")!.back).toBe(true);
    expect(m.edges.find((e) => e.from === "liste" && e.to === "start")!.shared).toBe(true);
    expect(m.edges.find((e) => e.from === "detail")!.shared).toBe(true);
    expect(m.edges.find((e) => e.from === "start" && e.to === "liste")!.shared).toBeUndefined();
    expect(m.screens.find((s) => s.id === "start")!.start).toBe("Hauptablauf");
  });

  it("schreibt Mermaid", () => {
    const md = flowMermaid(flowMap(doc, "p"));
    expect(md).toMatch(/^flowchart LR/);
    expect(md).toContain('s1["▶ Start"]');
    expect(md).toMatch(/-\.->\|"Wischen ↑ \(Overlay\) · Weiter"\|/);
    expect(md).toContain('"wenn … Taste Enter · Zeile"');
  });
});
