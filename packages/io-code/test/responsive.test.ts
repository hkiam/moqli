import { describe, expect, it } from "vitest";
import type { MoqliDocument, Node, Variable } from "@moqli/model";
import { exportTokens, generateReact, nodeToCss } from "../src/index.ts";

const node = (id: string, type: Node["type"], parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 100, y: 100 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const v = (id: string, name: string, type: Variable["type"], valuesByMode: Record<string, unknown>): Variable => ({ id, name, type, collectionId: "w", valuesByMode });
const al = { direction: "horizontal" as const, spacing: 8, padding: { top: 0, right: 0, bottom: 0, left: 0 }, primaryAlign: "start" as const, counterAlign: "start" as const, primarySizing: "fixed" as const, counterSizing: "fixed" as const, wrap: false };

/** Breakpoints Mobil 0 / Tablet 768 / Desktop 1280, Standard Desktop; Seitenleiste nur ab Tablet, Abstand je Breite */
const doc: MoqliDocument = {
  modelVersion: 1, name: "R", rootId: "0:0", paths: {}, assets: {},
  variableCollections: { w: { id: "w", name: "Breite", modes: [{ id: "m", name: "Mobil" }, { id: "t", name: "Tablet" }, { id: "d", name: "Desktop" }], defaultModeId: "d", breakpoints: { m: 0, t: 768, d: 1280 } } },
  variables: {
    gap: v("gap", "Seite/Abstand", "number", { m: 8, t: 16, d: 16 }),
    pad: v("pad", "Seite/Innen", "number", { m: 12, t: 24, d: 40 }),
    side: v("side", "Seitenleiste/Sichtbar", "boolean", { m: false, t: true, d: true }),
    flag: v("flag", "Sonstiges/Schalter", "boolean", { m: true, t: true, d: false }),
  },
  nodes: {
    "0:0": node("0:0", "document", null),
    "0:1": node("0:1", "page", "0:0"),
    "1:1": node("1:1", "frame", "0:1", { name: "Seite", autoLayout: { ...al, spacing: 16, padding: { top: 40, right: 40, bottom: 40, left: 40 } }, bindings: { spacing: "gap", paddingLeft: "pad", paddingRight: "pad" } }),
    "1:2": node("1:2", "frame", "1:1", { name: "Seitenleiste", visibleVariable: "side", autoLayout: al, layoutChild: { grow: 0, alignSelf: "auto", absolute: false } }),
  },
};

describe("Responsive Ausgabe", () => {
  it("Breakpoints als Media Queries (mobil zuerst), nur Änderungen gegenüber dem vorigen Breakpoint", () => {
    const css = exportTokens(doc, "css").text;
    // Basis ist der kleinste Breakpoint, nicht der Standard-Mode
    expect(css).toMatch(/:root \{[^}]*--seite-abstand: 8px;[^}]*--seite-innen: 12px;[^}]*--seitenleiste-sichtbar: none;/s);
    expect(css).toContain("@media (min-width: 768px) {\n  :root {\n    --seite-abstand: 16px;\n    --seite-innen: 24px;\n    --seitenleiste-sichtbar: initial;\n  }\n}");
    // Desktop: nur der Innenabstand ändert sich
    expect(css).toContain("@media (min-width: 1280px) {\n  :root {\n    --seite-innen: 40px;\n  }\n}");
    expect(css.indexOf("768px")).toBeLessThan(css.indexOf("1280px"));
    // Boolean ohne Sichtbarkeits-Bindung bleibt außen vor
    expect(css).not.toContain("--sonstiges-schalter");
    expect(css).not.toContain("[data-breite");
  });

  it("Container Queries auf Wunsch; JSON nennt die Breakpoints", () => {
    const css = exportTokens(doc, "css", { breakpoints: "container" }).text;
    expect(css).toContain("@container (min-width: 768px) {\n  :where(*) {");
    expect(css).toContain("Container Queries");
    const json = JSON.parse(exportTokens(doc, "json").text);
    expect(JSON.stringify(json)).toContain('"breakpoints":{"Mobil":0,"Tablet":768,"Desktop":1280}');
  });

  it("Code: gebundene Werte als var(), Sichtbarkeit über display", () => {
    const css = nodeToCss(doc, doc.nodes["1:1"]!, { isRoot: true });
    expect(css["gap"]).toBe("var(--seite-abstand, 16px)");
    expect(nodeToCss(doc, doc.nodes["1:2"]!)["display"]).toBe("var(--seitenleiste-sichtbar, flex)");
    // ausgeblendet im Standard-Mode, aber gebunden: bleibt im Code
    const hidden = { ...doc, nodes: { ...doc.nodes, "1:2": { ...doc.nodes["1:2"]!, visible: false } } };
    expect(generateReact(hidden, "1:1", { styling: "css", instances: "inline" })).toContain("--seitenleiste-sichtbar");
  });
});
