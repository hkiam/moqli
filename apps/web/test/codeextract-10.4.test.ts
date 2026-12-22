import { describe, expect, it } from "vitest";
import { planOps, type MoqliDocument, type Node } from "@moqli/model";
import { cssColor, cssFontFamily, cssShadow, domToOps, flexLayout, fontStyleName, type DomBox } from "../src/codeextract.ts";

const box = (b: Partial<DomBox> & Pick<DomBox, "x" | "y" | "w" | "h">): DomBox => ({ tag: "div", style: {}, children: [], ...b });

/** Karte: Flex-Spalte mit Titel, Text und Knopf (wie sie die Laufzeit aus dem DOM misst) */
const card: DomBox = box({
  tag: "div", x: 0, y: 0, w: 320, h: 200, label: "card",
  style: { background: "rgb(255, 255, 255)", borderWidth: [1, 1, 1, 1], borderColor: "rgb(229, 229, 229)", radius: [12, 12, 12, 12], display: "flex", flexDirection: "column", rowGap: 8, columnGap: 0, padding: [16, 16, 16, 16], justifyContent: "flex-start", alignItems: "stretch", boxShadow: "rgba(0, 0, 0, 0.1) 0px 2px 8px 0px" },
  children: [
    box({ tag: "h2", x: 17, y: 17, w: 286, h: 29, style: { color: "rgb(17, 17, 17)", fontFamily: "\"Inter\", system-ui", fontSize: 24, fontWeight: 700, lineHeight: 29 }, text: { value: "  Hallo\n Welt ", x: 17, y: 17, w: 120, h: 29 } }),
    box({ tag: "p", x: 17, y: 54, w: 286, h: 40, style: { color: "rgba(0, 0, 0, 0.6)", fontFamily: "system-ui", fontSize: 14, lineHeight: 20 }, text: { value: "Ein längerer Text, der in zwei Zeilen umbricht.", x: 17, y: 54, w: 280, h: 40 } }),
    box({ tag: "button", x: 17, y: 140, w: 120, h: 40, label: "Senden", style: { background: "#0d99ff", radius: [8, 8, 8, 8], display: "flex", flexDirection: "row", justifyContent: "center", alignItems: "center", padding: [0, 12, 0, 12], columnGap: 4, rowGap: 0, color: "rgb(255,255,255)", fontSize: 14, fontWeight: 600 },
      text: { value: "Senden", x: 50, y: 150, w: 50, h: 20 } }),
    box({ tag: "div", x: 17, y: 190, w: 0, h: 0, style: { background: "red" } }),
  ],
});

describe("Designs extrahieren: CSS-Werte", () => {
  it("liest Farben in allen Schreibweisen", () => {
    expect(cssColor("rgb(255, 0, 0)")).toBe("#ff0000");
    expect(cssColor("rgba(0, 0, 0, 0.5)")).toBe("#00000080");
    expect(cssColor("rgb(0 128 255 / 25%)")).toBe("#0080ff40");
    expect(cssColor("#abc")).toBe("#aabbcc");
    expect(cssColor("#11223344")).toBe("#11223344");
    expect(cssColor("rgba(0, 0, 0, 0)")).toBeUndefined();
    expect(cssColor("transparent")).toBeUndefined();
    expect(cssColor(undefined)).toBeUndefined();
  });
  it("Schatten, Schrift und Schnitt", () => {
    expect(cssShadow("rgba(0, 0, 0, 0.1) 0px 2px 8px 0px, rgb(0,0,0) 1px 1px 1px 0px")).toEqual({ x: 0, y: 2, blur: 8, spread: 0, color: "#0000001a" });
    expect(cssShadow("inset 0 0 2px #000")).toBeUndefined();
    expect(cssShadow("none")).toBeUndefined();
    expect(cssFontFamily("\"Roboto Flex\", sans-serif")).toBe("Roboto Flex");
    expect(cssFontFamily("system-ui, sans-serif")).toBe("Inter");
    expect(fontStyleName(700)).toBe("Bold");
    expect(fontStyleName(600)).toBe("Semi Bold");
    expect(fontStyleName(400, true)).toBe("Italic");
    expect(fontStyleName(650)).toBe("Semi Bold");
  });
  it("Flexbox wird Auto Layout, Umkehrung nicht", () => {
    expect(flexLayout({ display: "flex", flexDirection: "column", rowGap: 8, padding: [1, 2, 3, 4], justifyContent: "space-between", alignItems: "center" })).toEqual({
      direction: "vertical", spacing: 8, padding: { top: 1, right: 2, bottom: 3, left: 4 }, primaryAlign: "space-between", counterAlign: "center", primarySizing: "fixed", counterSizing: "fixed",
    });
    expect(flexLayout({ display: "flex", flexDirection: "row-reverse" })).toBeUndefined();
    expect(flexLayout({ display: "block" })).toBeUndefined();
    expect(flexLayout({ display: "flex", flexWrap: "wrap", columnGap: 4, rowGap: 6 })).toMatchObject({ direction: "horizontal", spacing: 4, wrap: true, counterSpacing: 6 });
  });
});

describe("Designs extrahieren: DOM → Befehle", () => {
  it("baut Rahmen, Texte und Rechtecke mit Aussehen und Auto Layout", () => {
    const { ops, truncated } = domToOps(card, { parent: "page", x: 500, y: 40, name: "Karte (Design)" });
    expect(truncated).toBe(false);
    const root = ops[0]!;
    expect(root).toMatchObject({ op: "create", type: "frame", ref: "extract", parent: "page", props: {
      name: "Karte (Design)", x: 500, y: 40, width: 320, height: 200, fill: "#ffffff", stroke: { color: "#e5e5e5", weight: 1, align: "inside" }, cornerRadius: 12,
      shadow: { x: 0, y: 2, blur: 8, color: "#0000001a" }, autoLayout: { direction: "vertical", spacing: 8 },
    } });
    const texts = ops.filter((o) => o.op === "create" && o.type === "text");
    expect(texts.map((t) => (t as { props: { text: string } }).props.text)).toEqual(["Hallo Welt", "Ein längerer Text, der in zwei Zeilen umbricht.", "Senden"]);
    // Überschrift: einzeilig, fett, eigene Farbe; Absatz: mehrzeilig mit fester Breite
    expect(texts[0]).toMatchObject({ parent: "$extract", props: { fontFamily: "Inter", fontStyle: "Bold", fontWeight: 700, fontSize: 24, lineHeight: 29, fill: "#111111", autoResize: "width-and-height", x: 17, y: 17 } });
    expect(texts[1]).toMatchObject({ props: { autoResize: "height", width: 281, fill: "#00000099" } });
    // Knopf: Rahmen mit Auto Layout (zentriert), Text darin relativ zum Knopf
    const button = ops.find((o) => o.op === "create" && o.type === "frame" && (o as { props: { name?: string } }).props.name === "Senden") as unknown as { ref: string; props: Record<string, unknown> };
    expect(button.props).toMatchObject({ fill: "#0d99ff", cornerRadius: 8, autoLayout: { direction: "horizontal", primaryAlign: "center", counterAlign: "center", padding: { left: 12, right: 12 } } });
    expect(texts[2]).toMatchObject({ parent: `$${button.ref}`, props: { x: 33, y: 10, fill: "#ffffff", fontStyle: "Semi Bold" } });
    // Elemente ohne Größe fallen weg
    expect(ops).toHaveLength(5);
  });

  it("Rechtecke für Blätter mit Aussehen, Wrapper ohne Aussehen werden übersprungen, gemischter Text", () => {
    const tree = box({ x: 0, y: 0, w: 200, h: 100, children: [
      box({ x: 10, y: 10, w: 180, h: 80, children: [box({ x: 20, y: 20, w: 40, h: 40, style: { background: "rgb(0, 200, 0)", radius: [4, 0, 4, 0] } })] }),
      box({ x: 0, y: 0, w: 10, h: 10 }),
      box({ tag: "#text", x: 100, y: 5, w: 30, h: 16, style: { color: "#333", fontSize: 12 }, text: { value: "frei", x: 100, y: 5, w: 30, h: 16 } }),
    ] });
    const { ops } = domToOps(tree, { parent: "p", x: 0, y: 0, name: "X" });
    expect(ops.map((o) => (o as { type?: string }).type)).toEqual(["frame", "rectangle", "text"]);
    // Rechteck relativ zur Wurzel (Wrapper übersprungen), ungleiche Radien
    expect(ops[1]).toMatchObject({ parent: "$extract", props: { x: 20, y: 20, width: 40, height: 40, fill: "#00c800", cornerRadius: [4, 0, 4, 0] } });
    expect(ops[2]).toMatchObject({ props: { text: "frei", x: 100, y: 5, fill: "#333333" } });
    expect(ops[0]).toMatchObject({ props: { fill: null } });
  });

  it("begrenzt sehr große Bäume", () => {
    const many = box({ x: 0, y: 0, w: 100, h: 100, children: Array.from({ length: 600 }, (_, i) => box({ x: 0, y: i, w: 10, h: 1, style: { background: "#000" } })) });
    const r = domToOps(many, { parent: "p", x: 0, y: 0, name: "Liste" });
    expect(r.truncated).toBe(true);
    expect(r.ops.length).toBe(400);
  });

  it("lässt sich gegen ein Dokument einplanen (Auto Layout, Texte)", () => {
    const page: Node = { id: "page", type: "page", name: "Seite", parentId: "root", position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal", transform: [1, 0, 0, 1, 0, 0], size: { x: 0, y: 0 }, fills: [], effects: [], clipsContent: false, isMask: false } as Node;
    const rootNode: Node = { ...page, id: "root", type: "document", name: "Dok", parentId: null } as Node;
    const doc = { rootId: "root", nodes: { root: rootNode, page }, paths: {}, images: {}, variables: {}, variableCollections: {}, styles: {} } as unknown as MoqliDocument;
    let n = 0;
    const plan = planOps(doc, domToOps(card, { parent: "page", x: 0, y: 0, name: "Karte" }).ops, { newId: () => `n${++n}`, layoutText: (node) => ({ size: { x: node.text!.characters.length * 7, y: 20 }, derived: undefined, paths: {} }) });
    expect(plan.created).toHaveLength(5);
    const root = plan.created.find((c) => c.name === "Karte")!;
    expect(root.autoLayout?.direction).toBe("vertical");
    expect(root.stroke?.paints[0]).toBeTruthy();
    expect(plan.created.filter((c) => c.type === "text").every((c) => c.parentId)).toBe(true);
  });
});
