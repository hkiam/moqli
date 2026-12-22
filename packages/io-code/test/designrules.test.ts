import { describe, expect, it } from "vitest";
import type { MoqliDocument, Node, TextData } from "@moqli/model";
import { resolveTree } from "@moqli/model";
import { lintConfigFromRules, lintFixPatch, lintTree, mergeDesignRules, normalizeDesignRules } from "../src/index.ts";

const node = (id: string, type: Node["type"], parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position: id, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 100, y: 40 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const text = (family: string, runFamily?: string) => ({
  characters: "Hallo", style: { fontFamily: family, fontStyle: "Regular", fontWeight: 400, fontSize: 14, lineHeight: { unit: "auto" }, letterSpacing: { unit: "px", value: 0 } },
  ...(runFamily ? { runs: [{ start: 0, end: 2, style: { fontFamily: runFamily } }] } : {}),
}) as unknown as TextData;
const lib = { id: "lib-1", key: "k", version: 1, name: "Designset" };

const nodes = [
  node("0:0", "document", null),
  node("p", "page", "0:0"),
  node("set", "component-set", "p", { name: "Knopf", library: lib }),
  node("v1", "component", "set", { name: "Stil=Primär" }),
  node("v2", "component", "set", { name: "Stil=Sekundär" }),
  node("loc", "component", "p", { name: "Knopf" }),              // lokaler Nachbau gleichen Namens
  node("v3", "component", "p", { name: "Karte", library: { ...lib, id: "fremd", name: "Altbestand" } }),
  node("f", "frame", "p", { name: "Start" }),
  node("i1", "instance", "f", { name: "Knopf", component: { componentId: "v2", overrides: [] } }),
  node("i2", "instance", "f", { name: "Knopf lokal", component: { componentId: "loc", overrides: [] } }),
  node("i3", "instance", "f", { name: "Karte", component: { componentId: "v3", overrides: [] } }),
  node("t1", "text", "f", { name: "Titel", text: text("Inter") }),
  node("t2", "text", "f", { name: "Hinweis", text: text("Inter", "Comic Sans MS") }),
];
const doc = { modelVersion: 3, name: "T", rootId: "0:0", nodes: Object.fromEntries(nodes.map((n) => [n.id, n])), paths: {}, assets: {}, variables: {}, variableCollections: {} } as MoqliDocument;
const tree = resolveTree(doc, "f", { includeHidden: true })!;

describe("Regelwerk", () => {
  it("normalisiert tolerant und führt Organisation und Projekt zusammen", () => {
    expect(normalizeDesignRules({ fonts: [" Inter ", "Inter", 3], readyGate: "nein", lint: { rules: { "off-grid": "error", x: "error" }, grid: 99 } })).toEqual({ fonts: ["Inter"], lint: { rules: { "off-grid": "error" } } });
    const org = { fonts: ["Inter"], libraries: ["lib-1"], lint: { rules: { "off-grid": "warning" as const }, grid: 4 }, guidelines: "A" };
    expect(mergeDesignRules(org, { lint: { rules: { "default-name": "error" } }, readyGate: "block", guidelines: "B" })).toEqual({
      fonts: ["Inter"], libraries: ["lib-1"], lint: { rules: { "off-grid": "warning", "default-name": "error" }, grid: 4 }, readyGate: "block", guidelines: "A\n\nB",
    });
    expect(mergeDesignRules(org, { fonts: [] }).fonts).toEqual([]);
  });

  it("meldet nicht erlaubte Schriften auch in Textabschnitten", () => {
    const issues = lintTree(doc, tree, lintConfigFromRules({ fonts: ["inter"] }));
    expect(issues.filter((i) => i.rule === "font-not-allowed").map((i) => i.address)).toEqual(["t2"]);
    expect(lintTree(doc, tree).some((i) => i.rule === "font-not-allowed")).toBe(false);
  });

  it("verlangt Komponenten aus dem Designset und schlägt die gleichnamige Variante vor", () => {
    const issues = lintTree(doc, tree, lintConfigFromRules({ libraries: ["lib-1"] }, "app")).filter((i) => i.rule === "foreign-component");
    expect(issues.map((i) => i.address)).toEqual(["i2", "i3"]);
    expect(issues[0]!.message).toContain("Lokale Komponente");
    expect(issues[1]!.message).toContain("Altbestand");
    expect(issues[0]!.fixes?.[0]).toMatchObject({ kind: "replace-with-instance", componentId: "v1" });
    const patch = lintFixPatch(doc, "i2", issues[0]!.fixes![0]!, () => "neu")!;
    expect(patch.update["i2"]!.component).toEqual({ componentId: "v1", overrides: [] });
    // in der Bibliotheksdatei selbst sind lokale Komponenten erlaubt
    expect(lintTree(doc, tree, lintConfigFromRules({ libraries: ["lib-1", "app"] }, "app")).filter((i) => i.rule === "foreign-component").map((i) => i.address)).toEqual(["i3"]);
  });
});
