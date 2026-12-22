import { describe, expect, it } from "vitest";
import { type Node } from "@moqli/model";
import { convertCssUnits, formatLength, parseUnitPrefs, toUnit } from "@moqli/io-code";
import { boxModel, sidesText } from "../src/boxmodel.ts";
import { annotationShown, categoryKey, parseHidden, toggleHidden } from "../src/annfilter.ts";
import { cssComment, noteLines, reactNotes } from "../src/codenotes.ts";
import type { Annotation } from "../src/api.ts";

const node = (id: string, x: number, y: number, extra: Partial<Node> = {}): Node => ({
  id, type: "frame", name: id, parentId: "p", position: id, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, x, y], size: { x: 100, y: 50 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const red = { type: "solid" as const, color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true };

describe("Einheiten (Welle 14.1)", () => {
  it("rechnet px in rem, pt und dp (1:1) um und formatiert", () => {
    expect(toUnit(24, { unit: "rem", remBase: 16 })).toBe(1.5);
    expect(toUnit(24, { unit: "rem", remBase: 10 })).toBe(2.4);
    expect(formatLength(24, { unit: "pt", remBase: 16 })).toBe("24pt");
    expect(formatLength(12.345, { unit: "dp", remBase: 16 })).toBe("12.35dp");
    expect(formatLength(8, { unit: "px", remBase: 16 }, { bare: true })).toBe("8");
    expect(formatLength(8, { unit: "rem", remBase: 16 }, { bare: true })).toBe("0.5rem");
  });
  it("liest gespeicherte Einstellung robust", () => {
    expect(parseUnitPrefs(null)).toEqual({ unit: "px", remBase: 16 });
    expect(parseUnitPrefs('{"unit":"rem","remBase":10}')).toEqual({ unit: "rem", remBase: 10 });
    expect(parseUnitPrefs('{"unit":"em","remBase":0}')).toEqual({ unit: "px", remBase: 16 });
    expect(parseUnitPrefs("kaputt")).toEqual({ unit: "px", remBase: 16 });
  });
  it("wandelt px im Code nur bei rem um, Haarlinien und Bezeichner bleiben", () => {
    const css = ".a {\n  width: 320px;\n  padding: 8px 16px;\n  border: 0.5px solid #000;\n  margin: -4px;\n}";
    expect(convertCssUnits(css, { unit: "rem", remBase: 16 })).toBe(".a {\n  width: 20rem;\n  padding: 0.5rem 1rem;\n  border: 0.5px solid #000;\n  margin: -0.25rem;\n}");
    expect(convertCssUnits('<div className="w-[320px] gap-[12px] text-16px">', { unit: "rem", remBase: 16 })).toBe('<div className="w-[20rem] gap-[0.75rem] text-16px">');
    expect(convertCssUnits("shadow-[inset_0_0_0_2px_#000]", { unit: "rem", remBase: 16 })).toBe("shadow-[inset_0_0_0_0.125rem_#000]");
    expect(convertCssUnits(css, { unit: "pt", remBase: 16 })).toBe(css);
  });
});

describe("Box-Modell (Welle 14.1)", () => {
  it("Abstand zum Eltern, Kontur, Innenabstand aus Auto Layout und Inhalt", () => {
    const parent = node("par", 0, 0, { size: { x: 300, y: 200 } });
    const n = node("n", 20, 30, {
      parentId: "par", size: { x: 200, y: 100 },
      stroke: { paints: [red], weight: 2, align: "inside", join: "miter", cap: "none" },
      autoLayout: { direction: "horizontal", spacing: 8, padding: { top: 10, right: 12, bottom: 10, left: 12 }, primaryAlign: "start", counterAlign: "start", primarySizing: "fixed", counterSizing: "fixed", strokesIncluded: true } as Node["autoLayout"],
    });
    const b = boxModel({ nodes: { par: parent, n } }, n, parent);
    expect(b.parent).toEqual({ name: "par", top: 30, left: 20, right: 80, bottom: 70 });
    expect(b.border).toEqual({ top: 2, right: 2, bottom: 2, left: 2, align: "inside" });
    expect(b.padding).toEqual({ top: 10, right: 12, bottom: 10, left: 12 });
    expect(b.content).toEqual({ w: 200 - 24 - 4, h: 100 - 20 - 4 });
  });
  it("ohne Layout, Kontur und Eltern (oberster Frame)", () => {
    const page = node("p", 0, 0, { type: "page" });
    const n = node("n", 5, 5);
    const b = boxModel({ nodes: { n } }, n, page);
    expect(b.parent).toBeUndefined();
    expect(b.border).toBeUndefined();
    expect(b.padding).toBeUndefined();
    expect(b.content).toEqual({ w: 100, h: 50 });
  });
  it("Kontur je Seite und unsichtbare Kontur", () => {
    const n = node("n", 0, 0, { stroke: { paints: [red], weight: 1, align: "center", join: "miter", cap: "none", sides: { top: 0, right: 0, bottom: 2, left: 0 } } });
    expect(boxModel({ nodes: { n } }, n, undefined).border).toEqual({ top: 0, right: 0, bottom: 2, left: 0, align: "center" });
    const off = node("o", 0, 0, { stroke: { paints: [{ ...red, visible: false }], weight: 1, align: "center", join: "miter", cap: "none" } });
    expect(boxModel({ nodes: { off } }, off, undefined).border).toBeUndefined();
  });
  it("Kurzform der Seiten wie CSS", () => {
    expect(sidesText({ top: 8, right: 8, bottom: 8, left: 8 })).toBe("8");
    expect(sidesText({ top: 8, right: 16, bottom: 8, left: 16 })).toBe("8 16");
    expect(sidesText({ top: 8, right: 16, bottom: 4, left: 16 })).toBe("8 16 4");
    expect(sidesText({ top: 1, right: 2, bottom: 3, left: 4 }, (v) => `${v}px`)).toBe("1px 2px 3px 4px");
  });
});

const ann = (id: string, extra: Partial<Annotation>): Annotation => ({
  id, fileId: "f", kind: "note", address: "a", name: "A", text: "", properties: {}, measureTo: null, values: [], missing: false,
  createdAt: "", updatedAt: "", createdBy: null, createdVia: "session", ...extra,
});
const cats = [{ id: "development", name: "Entwicklung", color: "#0d99ff" }, { id: "content", name: "Inhalt", color: "#f24822" }];

describe("Annotationen: Filter und Code-Kommentare (Welle 14.1)", () => {
  it("Filter nach Kategorie, unbekannte Kategorie zählt als „ohne“", () => {
    const known = new Set(cats.map((c) => c.id));
    expect(categoryKey(ann("1", { category: { id: "content", name: "Inhalt", color: "#f00" } }), known)).toBe("content");
    expect(categoryKey(ann("1", { category: { id: "weg", name: "weg", color: "#f00" } }), known)).toBe("");
    expect(categoryKey(ann("1", {}), known)).toBe("");
    expect(annotationShown(ann("1", { category: { id: "content", name: "", color: "" } }), new Set(["content"]), known)).toBe(false);
    expect(annotationShown(ann("1", {}), new Set(["content"]), known)).toBe(true);
  });
  it("Umschalten und ⌥-Klick „nur diese“", () => {
    const all = ["development", "content", ""];
    expect([...toggleHidden(new Set(), "content", all)]).toEqual(["content"]);
    expect([...toggleHidden(new Set(["content"]), "content", all)]).toEqual([]);
    expect([...toggleHidden(new Set(), "content", all, true)].sort()).toEqual(["", "development"]);
    expect([...toggleHidden(new Set(["", "development"]), "content", all, true)]).toEqual([]);
    expect([...parseHidden('["a",1,"b"]')]).toEqual(["a", "b"]);
    expect(parseHidden("x").size).toBe(0);
  });
  it("Notizen als Kommentare mit Kategorie; ausgeblendete fehlen", () => {
    const list = [
      ann("1", { text: "Liste scrollt", category: { id: "development", name: "", color: "" } }),
      ann("2", { text: "Text aus CMS", properties: { width: "120" }, category: { id: "content", name: "", color: "" } }),
      ann("3", { kind: "measure", measureTo: { address: "b", name: "B" }, values: [{ axis: "x", value: 16 }] }),
      ann("4", { text: "weg", missing: true }),
    ];
    expect(reactNotes(list, cats)).toEqual({ a: ["[Entwicklung] Liste scrollt", "[Inhalt] Text aus CMS – width: 120"] });
    expect(reactNotes(list, cats, new Set(["content"]))).toEqual({ a: ["[Entwicklung] Liste scrollt"] });
    const lines = noteLines(list, "a", cats, new Set(), (v) => `${v / 16}rem`);
    expect(lines).toEqual(["Annotation [Entwicklung] Liste scrollt", "Annotation [Inhalt] Text aus CMS – width: 120", "Maß zu „B“: 1rem waagerecht"]);
    expect(noteLines(list, "b", cats)).toEqual(["Maß zu „A“: 16px waagerecht"]);
    expect(cssComment(["x */ y"])).toBe("/*\n * x * / y\n */\n");
    expect(cssComment([])).toBe("");
  });
});
