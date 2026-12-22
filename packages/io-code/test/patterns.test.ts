import { describe, expect, it } from "vitest";
import { resolveTree, type MoqliDocument, type Node } from "@moqli/model";
import { describePattern, lintConfigFromRules, lintTree, mergePatterns, normalizeDesignRules, patternsFor, type PatternRule } from "../src/index.ts";

const node = (id: string, type: Node["type"], parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const inst = (id: string, parent: string, pos: string, comp: string, extra: Partial<Node> = {}) => node(id, "instance", parent, pos, { name: id, component: { componentId: comp, overrides: [] }, ...extra });

// Komponenten: Karte (mit Slot), Button-Set (Primary/Secondary), Tab, Tab-Leiste, Link
const doc = {
  modelVersion: 1, name: "T", rootId: "d", paths: {}, assets: {}, variables: {}, variableCollections: {}, styles: {},
  nodes: {
    d: node("d", "document", null, "!"), p: node("p", "page", "d", "a"),
    card: node("card", "component", "p", "a", { name: "Kit/Card", componentProps: [{ id: "body", name: "Inhalt", type: "slot", default: "" }] }),
    slot: node("slot", "frame", "card", "a", { propRefs: { slot: "body" } }),
    btns: node("btns", "component-set", "p", "b", { name: "Button" }),
    bp: node("bp", "component", "btns", "a", { name: "Style=Primary" }), bs: node("bs", "component", "btns", "b", { name: "Style=Secondary" }),
    tab: node("tab", "component", "p", "c", { name: "Tab" }), tabs: node("tabs", "component", "p", "d", { name: "Tab list" }),
    link: node("link", "component", "p", "e", { name: "Link" }),
    screen: node("screen", "frame", "p", "f", { name: "Start" }),
    c1: inst("c1", "screen", "a", "card"),
    c1a: inst("c1a", "c1", "a", "bp", { slotOf: "body" }),
    c1b: inst("c1b", "c1", "b", "link", { slotOf: "body" }),
    c1c: inst("c1c", "c1", "c", "card", { slotOf: "body" }), // Karte in Karte
    b1: inst("b1", "screen", "b", "bp"), b2: inst("b2", "screen", "c", "bs"),
    t1: inst("t1", "screen", "d", "tab"), // Tab außerhalb einer Tab-Leiste
  },
} as unknown as MoqliDocument;

const rules: PatternRule[] = [
  { component: "card", allowedChildren: ["Button", "Text"], noNesting: true, note: "Karten bleiben flach" },
  { component: "Button[Style=Primary]", maxPerScreen: 1 },
  { component: "Tab", inside: ["Tab list"] },
  { component: "Link", notInside: ["Card"] },
];

describe("Pattern-Regeln im Regelwerk", () => {
  const lint = () => lintTree(doc, resolveTree(doc, "screen")!, { patterns: rules }).filter((i) => i.rule === "pattern");

  it("meldet Inhalt, Verschachtelung, Platzierung und Anzahl", () => {
    const issues = lint();
    const at = (id: string) => issues.filter((i) => i.address === id).map((i) => i.message);
    expect(at("c1b").join(" ")).toContain("„Link“ ist in „Kit/Card“ nicht vorgesehen – erlaubt: Button, Text – Karten bleiben flach");
    expect(at("c1b").join(" ")).toContain("„Link“ darf nicht in „Kit/Card“ liegen");
    expect(at("c1c").join(" ")).toContain("keine Verschachtelung");
    expect(at("c1a")).toEqual([]);
    // zwei Primary-Buttons auf dem Bildschirm (einer im Slot der Karte), Secondary zählt nicht
    expect(at("b1").join(" ")).toContain("höchstens 1× je Bildschirm");
    expect(at("b2")).toEqual([]);
    expect(at("t1").join(" ")).toContain("gehört in „Tab list“");
    expect(issues.every((i) => i.severity === "warning")).toBe(true);
  });

  it("Tab in einer Tab-Leiste ist in Ordnung (auch über einen benannten Rahmen)", () => {
    const d2 = { ...doc, nodes: { ...doc.nodes, row: node("row", "frame", "screen", "e", { name: "Tab list" }), t1: inst("t1", "row", "a", "tab") } } as MoqliDocument;
    expect(lintTree(d2, resolveTree(d2, "screen")!, { patterns: rules }).filter((i) => i.address === "t1")).toEqual([]);
  });

  it("Schwere einstellbar, ohne Regeln keine Befunde", () => {
    expect(lintTree(doc, resolveTree(doc, "screen")!, { patterns: rules, rules: { pattern: "off" } }).some((i) => i.rule === "pattern")).toBe(false);
    expect(lintTree(doc, resolveTree(doc, "screen")!, {}).some((i) => i.rule === "pattern")).toBe(false);
  });

  it("Regelwerk: normalisieren, zusammenführen, Lint-Konfiguration", () => {
    const r = normalizeDesignRules({ patterns: [{ component: " Card ", noNesting: true, maxPerScreen: 2.7, extra: 1 }, { component: "" }, { component: "Nur Name" }, "x"] });
    expect(r.patterns).toEqual([{ component: "Card", noNesting: true, maxPerScreen: 2 }]);
    expect(mergePatterns([{ component: "Card", noNesting: true }, { component: "Tab", inside: ["Tab list"] }], [{ component: "card", maxPerScreen: 3 }]))
      .toEqual([{ component: "Tab", inside: ["Tab list"] }, { component: "card", maxPerScreen: 3 }]);
    expect(lintConfigFromRules(r).patterns).toEqual(r.patterns);
  });

  it("Regeln je Komponente für Agenten (M8)", () => {
    expect(patternsFor("Kit/Card", rules).map((r) => r.component)).toEqual(["card"]);
    expect(patternsFor("Button", rules).map((r) => r.component)).toEqual(["Button[Style=Primary]"]);
    expect(patternsFor("Dialog", rules)).toEqual([]);
    expect(describePattern(rules[0]!)).toBe("card: Inhalt nur: Button, Text; nicht in sich selbst verschachteln – Karten bleiben flach");
    expect(describePattern(rules[2]!)).toBe("Tab: nur innerhalb von Tab list");
  });
});
