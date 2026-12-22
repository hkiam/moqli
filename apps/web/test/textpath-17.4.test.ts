/**
 * Welle 17.4: Text auf Pfad im Editor – Setzen mit echter Schrift, Ursprung und Größe auf Pfad und Glyphen,
 * Startpunkt verschieben, vom Pfad lösen, ein Rückgängig-Schritt, SVG-Export als `<textPath>` bzw. als Pfade.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { ellipseToVector, fromYDoc, glyphMatrix, insertNodes, pathFrame, resolveTree, setNodeFields, addPaths, textOnPathFrom, toYDoc, type MoqliDocument, type Node, type VectorPath } from "@moqli/model";
import { DEFAULT_TEXT_STYLE, FontLibrary, layoutText } from "@moqli/text";
import { exportSvg } from "@moqli/io-code";
import { textFields } from "../src/textedit.ts";
import { textPathTarget } from "../src/textpath-tool.ts";

const req = createRequire(import.meta.url);
const interDir = dirname(req.resolve("@expo-google-fonts/inter/package.json", { paths: [join(import.meta.dirname, "../../server")] }));
const lib = new FontLibrary();
lib.add(readFileSync(join(interDir, "400Regular/Inter_400Regular.ttf")));

const LINE: VectorPath = { anchors: [{ x: 0, y: 0 }, { x: 300, y: 0 }], closed: false };
const BLACK = { type: "solid" as const, color: { r: 0, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: "normal" as const };

const textNode = (path: VectorPath, characters = "", extra: Partial<NonNullable<Node["text"]>> = {}): Node => ({
  id: "t", type: "text", name: "", parentId: "p", position: "b", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 50, 80], size: { x: 300, y: 1 }, fills: [BLACK], effects: [], clipsContent: false, isMask: false,
  text: { characters, autoResize: "width-and-height", style: DEFAULT_TEXT_STYLE, path: { path, offset: 0 }, ...extra },
});
const docOf = (list: Node[], paths: Record<string, string> = {}): MoqliDocument => ({
  modelVersion: 3, name: "T", rootId: "0:0",
  nodes: Object.fromEntries([
    { ...list[0]!, id: "0:0", type: "document", parentId: null, text: undefined, fills: [] } as Node,
    { ...list[0]!, id: "p", type: "page", parentId: "0:0", text: undefined, fills: [], transform: [1, 0, 0, 1, 0, 0] } as Node,
    ...list,
  ].map((n) => [n.id, n])),
  paths, assets: {}, variableCollections: {}, variables: {},
}) as unknown as MoqliDocument;

describe("Text auf Pfad setzen (Textengine)", () => {
  it("Gerade: Glyphen wie eine Zeile, Grundlinie auf dem Pfad", () => {
    const n = textNode(LINE, "Hallo");
    const r = layoutText(lib, n.text!, n.size);
    const plain = layoutText(lib, { ...n.text!, path: undefined }, n.size);
    expect(r.derived.glyphs).toHaveLength(plain.derived.glyphs.length);
    r.derived.glyphs.forEach((g, i) => {
      expect(g.y).toBeCloseTo(0, 4);
      expect(g.x).toBeCloseTo(plain.derived.glyphs[i]!.x, 4);
      expect(g.r).toBeUndefined();
    });
    expect(r.onPath?.start).toBe(0);
    expect(r.onPath!.bounds.y).toBeLessThan(-10);
    // Größe bleibt (der Editor legt sie fest)
    expect(r.size).toEqual(n.size);
  });

  it("Umbrüche werden zu Leerzeichen, Unterstreichen entfällt", () => {
    const r = layoutText(lib, { ...textNode(LINE, "A\nB").text!, style: { ...DEFAULT_TEXT_STYLE, textDecoration: "underline" } }, { x: 300, y: 1 });
    expect(new Set(r.derived.glyphs.map((g) => Math.round(g.y)))).toEqual(new Set([0]));
    expect(r.derived.glyphs.some((g) => g.pathId.startsWith("t:rect:"))).toBe(false);
  });

  it("Kreis: gedrehte Glyphen, Mitte zentriert um den Startpunkt", () => {
    const circle = ellipseToVector(200, 200);
    const n = textNode(circle, "Rundherum", { style: { ...DEFAULT_TEXT_STYLE, textAlign: "center" } });
    n.text!.path!.offset = 0;
    const r = layoutText(lib, n.text!, n.size);
    const rs = r.derived.glyphs.map((g) => g.r ?? 0);
    expect(rs.some((x) => x < -0.05)).toBe(true);
    expect(rs.some((x) => x > 0.05)).toBe(true);
    expect(r.onPath!.start).toBeLessThan(0);
  });
});

describe("Text auf Pfad im Editor", () => {
  it("Ursprung und Größe folgen Pfad und Glyphen; Glyphen bleiben auf der Seite an ihrer Stelle", () => {
    const n = textNode(LINE);
    const { fields } = textFields(lib, n, { characters: "Text auf Pfad" }, {});
    const glyphs = fields.derived!.text!.glyphs;
    // nichts ragt aus dem Knoten
    for (const g of glyphs) { expect(g.x).toBeGreaterThanOrEqual(-0.01); expect(g.y).toBeGreaterThan(0); }
    const t = fields.transform!;
    expect(t[5]).toBeLessThan(80);
    // erster Ankerpunkt liegt auf der Seite weiter bei (50, 80)
    const a = fields.text!.path!.path.anchors[0]!;
    expect(t[4] + a.x).toBeCloseTo(50, 4);
    expect(t[5] + a.y).toBeCloseTo(80, 4);
    expect(fields.size!.x).toBeCloseTo(300, 0);
    // erneutes Setzen verschiebt nichts mehr
    const again = textFields(lib, { ...n, ...fields } as Node, { characters: "Text auf Pfad" }, {});
    expect(again.fields.transform).toBeUndefined();
  });

  it("Startpunkt verschieben, Seite und Spiegeln", () => {
    let n: Node = { ...textNode(LINE), ...textFields(lib, textNode(LINE), { characters: "AB" }, {}).fields } as Node;
    const x0 = n.derived!.text!.glyphs[0]!.x;
    n = { ...n, ...textFields(lib, n, { textPath: { offset: 40 } }, {}).fields } as Node;
    expect(n.derived!.text!.glyphs[0]!.x - x0).toBeCloseTo(40, 3);
    const below = textFields(lib, n, { textPath: { side: "below" } }, {}).fields;
    expect(below.text!.path!.side).toBe("below");
    const flipped = textFields(lib, n, { textPath: { flip: true } }, {}).fields;
    expect(flipped.derived!.text!.glyphs[0]!.r).toBeCloseTo(Math.PI, 4);
  });

  it("Text vom Pfad lösen: gerader Text, der am Startpunkt beginnt", () => {
    let n: Node = { ...textNode(LINE), ...textFields(lib, textNode(LINE), { characters: "Lösen", textPath: { offset: 30 } }, {}).fields } as Node;
    const firstOnPage = n.transform[4] + n.derived!.text!.glyphs[0]!.x;
    const { fields } = textFields(lib, n, { textPath: null }, {});
    expect(fields.text!.path).toBeUndefined();
    expect(fields.text!.autoResize).toBe("width-and-height");
    n = { ...n, ...fields } as Node;
    expect(n.derived!.text!.glyphs.every((g) => !g.r)).toBe(true);
    expect(n.transform[4] + n.derived!.text!.glyphs[0]!.x).toBeCloseTo(firstOnPage, 0);
    // Grundlinie auf der Höhe des Pfads (Seite y = 80)
    expect(n.transform[5] + n.derived!.text!.glyphs[0]!.y).toBeCloseTo(80, 0);
  });

  it("Anlegen, Startpunkt ziehen und Lösen sind je ein Rückgängig-Schritt", () => {
    const ydoc = toYDoc(docOf([textNode(LINE)].map((x) => ({ ...x, id: "shape", type: "line", text: undefined }) as Node)));
    const undo = new Y.UndoManager([ydoc.getMap("nodes")], { trackedOrigins: new Set(["local"]), captureTimeout: 0 });
    const doc = () => fromYDoc(ydoc);
    const create = textFields(lib, textNode(LINE), { characters: "Hallo" }, {});
    ydoc.transact(() => { addPaths(ydoc, create.paths, "local"); insertNodes(ydoc, [{ ...textNode(LINE), ...create.fields } as Node], "local"); }, "local");
    undo.stopCapturing();
    const apply = (change: Parameters<typeof textFields>[2]) => {
      const r = textFields(lib, doc().nodes["t"]!, change, doc().paths);
      ydoc.transact(() => { addPaths(ydoc, r.paths, "local"); setNodeFields(ydoc, "t", r.fields, "local"); }, "local");
      undo.stopCapturing();
    };
    apply({ textPath: { offset: 20 } });
    apply({ textPath: null });
    expect(doc().nodes["t"]!.text!.path).toBeUndefined();
    undo.undo();
    expect(doc().nodes["t"]!.text!.path!.offset).toBe(20);
    undo.undo();
    expect(doc().nodes["t"]!.text!.path!.offset).toBe(0);
    undo.undo();
    expect(doc().nodes["t"]).toBeUndefined();
    expect(doc().nodes["shape"]).toBeDefined();
  });
});

describe("Ziel für das Textwerkzeug", () => {
  const shape = (type: Node["type"], extra: Partial<Node> = {}): Node => ({
    id: "s", type, name: "s", parentId: "p", position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
    transform: [1, 0, 0, 1, 100, 100], size: { x: 200, y: 200 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
  });
  const hit = (n: Node) => ({ address: n.id, node: n, world: n.transform, bounds: { x: n.transform[4], y: n.transform[5], w: n.size.x, h: n.size.y } });

  it("Ellipse: nur nahe am Rand, Startpunkt an der Stelle", () => {
    const e = shape("ellipse");
    expect(textPathTarget([hit(e)], 200, 200, 1, {})).toBeUndefined(); // Mitte
    const t = textPathTarget([hit(e)], 300, 202, 1, {});
    expect(t?.address).toBe("s");
    expect(t!.textPath.offset).toBeCloseTo((Math.PI * 200) / 4, -1);
    expect(t!.textPath.path.closed).toBe(true);
  });

  it("Linie und Vektor; Texte, Rahmen und Instanz-Inhalte nicht", () => {
    const l = shape("line", { size: { x: 200, y: 0 } });
    expect(textPathTarget([hit(l)], 150, 103, 1, {})?.textPath.offset).toBeCloseTo(50, 3);
    const v = shape("vector", { vector: { anchors: [{ x: 0, y: 0 }, { x: 100, y: 100 }], closed: false } });
    expect(textPathTarget([hit(v)], 150, 150, 1, {})).toBeDefined();
    expect(textPathTarget([hit(shape("frame"))], 100, 150, 1, {})).toBeUndefined();
    expect(textPathTarget([hit(shape("text"))], 100, 150, 1, {})).toBeUndefined();
    expect(textPathTarget([{ ...hit(l), address: "i;s" }], 150, 100, 1, {})).toBeUndefined();
    // Toleranz in Bildschirmpunkten: bei Zoom 4 nur noch 2 px auf der Seite
    expect(textPathTarget([hit(l)], 150, 103, 4, {})).toBeUndefined();
  });
});

describe("Export", () => {
  const placed = () => {
    const n = textNode(LINE);
    const r = textFields(lib, n, { characters: "Kurve & mehr", textPath: { offset: 10, side: "center" } }, {});
    const node = { ...n, ...r.fields } as Node;
    return { node, doc: docOf([node], r.paths) };
  };

  it("SVG mit „Text als Pfade“ aus: <textPath> mit Startpunkt und Seite", () => {
    const { doc } = placed();
    const svg = exportSvg(doc, resolveTree(doc, "t")!, { outlineText: false }).svg;
    expect(svg).toMatch(/<path id="tp\d+" d="M0 [\d.]+L300 [\d.]+"\/>/);
    expect(svg).toContain(`<textPath href="#tp`);
    expect(svg).toContain(`startOffset="10"`);
    expect(svg).toContain(`dominant-baseline="central"`);
    expect(svg).toContain("Kurve &amp; mehr</textPath>");
  });

  it("SVG als Pfade: Glyphen gedreht wie auf der Fläche", () => {
    const circle = ellipseToVector(200, 200);
    const n = textNode(circle);
    const r = textFields(lib, n, { characters: "OO" }, {});
    const node = { ...n, ...r.fields } as Node;
    const doc = docOf([node], r.paths);
    const svg = exportSvg(doc, resolveTree(doc, "t")!).svg;
    expect(svg).not.toContain("<textPath");
    expect(svg).toContain("<path d=");
    // Glyphenmatrix ist gedreht (nicht mehr achsparallel)
    const g = node.derived!.text!.glyphs[1]!;
    expect(Math.abs(glyphMatrix(g)[1])).toBeGreaterThan(0.1);
  });

  it("Startpunkt aus einer Form", () => {
    const t = textOnPathFrom(LINE, { x: 120, y: 5 });
    expect(t.offset).toBe(120);
    expect(pathFrame(t.path).length).toBe(300);
  });
});

describe("Code und Figma", () => {
  it("React-Export: eingebettetes SVG mit <textPath> und Hinweis", async () => {
    const { generateReact } = await import("@moqli/io-code");
    const n = textNode(LINE);
    const r = textFields(lib, n, { characters: "Auf der Linie" }, {});
    const doc = docOf([{ ...n, ...r.fields } as Node], r.paths);
    const code = generateReact(doc, "t", { styling: "css", instances: "component" });
    expect(code).toContain("CSS kann Text nicht entlang eines Pfads setzen");
    expect(code).toContain("<textPath href=");
    expect(code).toContain(`{"Auf der Linie"}`);
  });

  it("Figma-Import: Pfad und Startpunkt aus TEXT_PATH", async () => {
    const { figmaTextPath } = await import("../../../packages/io-figma/src/import.ts");
    const tp = figmaTextPath("M0 0L100 0L100 100", { tValue: 1.5, forward: false })!;
    expect(tp.offset).toBe(150);
    expect(tp.flip).toBe(true);
    expect(figmaTextPath("M0 0L100 0", undefined)!.offset).toBe(0);
  });
});
