import { describe, expect, it } from "vitest";
import type { MoqliDocument, Node } from "@moqli/model";
import { resolveTree } from "@moqli/model";
import { checkTextExpansion, extractStrings, pseudoLocalize } from "../src/index.ts";

const node = (id: string, type: Node["type"], parentId: string | null, x: number, y: number, w: number, h: number, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position: id, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, x, y], size: { x: w, y: h }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const text = (id: string, parentId: string, x: number, y: number, w: number, h: number, characters: string, autoResize: NonNullable<Node["text"]>["autoResize"], lines = 1) => node(id, "text", parentId, x, y, w, h, {
  name: id,
  text: { characters, autoResize, style: { fontFamily: "Inter", fontStyle: "Regular", fontSize: 14, lineHeight: { value: 0, unit: "auto" }, letterSpacing: { value: 0, unit: "px" } } },
  derived: { text: { layoutSize: { x: w, y: h }, glyphs: Array.from({ length: lines }, (_, i) => [{ pathId: "g", x: 0, y: 14 + i * 20, fontSize: 14 }, { pathId: "g", x: w - 7.7, y: 14 + i * 20, fontSize: 14 }]).flat() } },
});

const nodes = [
  node("0:0", "document", null, 0, 0, 0, 0),
  node("p", "page", "0:0", 0, 0, 0, 0),
  node("f", "frame", "p", 0, 0, 300, 200, { name: "Login" }),
  // Schaltfläche mit Auto Layout, wächst mit, steht aber in einem festen Frame von 300 px
  node("btn", "frame", "f", 200, 10, 80, 32, { name: "Button", autoLayout: { direction: "horizontal", spacing: 0, padding: { top: 8, right: 12, bottom: 8, left: 12 }, primaryAlign: "center", counterAlign: "center", primarySizing: "hug", counterSizing: "fixed", wrap: false } }),
  text("save", "btn", 12, 8, 56, 16, "Save", "width-and-height"),
  text("fixed", "f", 10, 60, 100, 20, "Forgot your password?", "none"),
  text("grow", "f", 10, 100, 280, 20, "Password must contain at least eight characters", "height"),
  text("num", "f", 10, 150, 30, 20, "42 %", "width-and-height"),
  text("kbd", "f", 280, 150, 18, 20, "⌘K", "width-and-height"),
];
const doc = { modelVersion: 0, name: "T", rootId: "0:0", nodes: Object.fromEntries(nodes.map((n) => [n.id, n])), paths: {}, assets: {}, variables: {}, variableCollections: {} } satisfies MoqliDocument;

describe("Lokalisierung", () => {
  it("schätzt Überläufe je Textverhalten ab", () => {
    const r = checkTextExpansion(resolveTree(doc, "f")!);
    const by = Object.fromEntries(r.map((i) => [i.address, i]));
    expect(by.save).toMatchObject({ severity: "warning", expansion: 1 }); // 56 → 112 px, Platz bis Login: 300 - 212 = 88
    expect(by.save!.message).toContain("Login");
    expect(by.fixed).toMatchObject({ severity: "warning" });            // fester Kasten, 2 Zeilen nötig
    expect(by.grow).toMatchObject({ severity: "info" });                // wächst nach unten, Platz ist da
    expect(by.num).toBeUndefined();
    expect(by.kbd).toBeUndefined();
  });

  it("Pseudo-Lokalisierung behält Platzhalter", () => {
    expect(pseudoLocalize("Hello {name}")).toMatch(/^\[Hé.*ö \{name\}·+\]$/);
  });

  it("Text-Export mit Schlüsseln und Platzangaben", () => {
    const s = extractStrings(doc, resolveTree(doc, "f")!);
    expect(s.map((x) => x.key)).toEqual(["login.button.save", "login.fixed", "login.grow", "login.kbd", "login.num"]);
    expect(s[1]).toMatchObject({ maxWidth: 100, lines: 1 });
  });

  it("übernimmt festgelegte Schlüssel und weicht bei Vorschlägen aus", () => {
    const withKeys = structuredClone(doc) as MoqliDocument;
    withKeys.nodes["fixed"]!.text!.key = "auth.forgot";
    withKeys.nodes["grow"]!.text!.key = "login.num"; // kollidiert mit dem Vorschlag für „num“
    const s = extractStrings(withKeys, resolveTree(withKeys, "f")!);
    expect(s.find((x) => x.address === "fixed")).toMatchObject({ key: "auth.forgot", explicit: true });
    expect(s.find((x) => x.address === "num")!.key).toBe("login.num_2");
    expect(s.find((x) => x.address === "save")!.explicit).toBeUndefined();
  });
});
