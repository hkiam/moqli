import { describe, expect, it } from "vitest";
import type { MoqliDocument, Node, Paint, TextData } from "@moqli/model";
import { COMMANDS, conflictsOf, IS_MAC, matches } from "../src/shortcuts.ts";
import { hideOthersPatch, invertSelection, opacityFromDigit, packOffsets, roundedPatch, siblingStep, swapFillStroke } from "../src/navigation.ts";
import { normalizeLink, textCommandChange } from "../src/textcommands.ts";

const MOD = IS_MAC ? { metaKey: true } : { ctrlKey: true };
const key = (k: string, code: string, mods: Partial<Pick<KeyboardEvent, "ctrlKey" | "metaKey" | "altKey" | "shiftKey">> = {}) =>
  ({ key: k, code, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...mods }) as KeyboardEvent;

describe("Kürzel (Welle 8.7)", () => {
  it("keine Standardbelegung ist doppelt vergeben", () => {
    const dupes = COMMANDS.flatMap((c) => c.keys.flatMap((b) => conflictsOf(c.id, b).map((o) => `${c.id} ↔ ${o.id} (${b})`)));
    expect(dupes).toEqual([]);
  });
  it("Text ausrichten mit ⌥⌘L/T/R/J nach der Tastenlage (⌥ liefert auf dem Mac Sonderzeichen)", () => {
    expect(matches(key("@", "KeyL", { ...MOD, altKey: true }), "text.alignLeft")).toBe(true);
    expect(matches(key("†", "KeyT", { ...MOD, altKey: true }), "text.alignCenter")).toBe(true);
    expect(matches(key("®", "KeyR", { ...MOD, altKey: true }), "text.alignRight")).toBe(true);
    expect(matches(key("º", "KeyJ", { ...MOD, altKey: true }), "text.alignJustify")).toBe(true);
    // ⌥⇧⌘R bleibt „Größe an Inhalt anpassen“
    expect(matches(key("R", "KeyR", { ...MOD, altKey: true, shiftKey: true }), "text.alignRight")).toBe(false);
  });
  it("Listen mit ⇧⌘7/8 – auch auf der deutschen Tastatur (⇧7 = „/“)", () => {
    expect(matches(key("/", "Digit7", { ...MOD, shiftKey: true }), "text.listOrdered")).toBe(true);
    expect(matches(key("(", "Digit8", { ...MOD, shiftKey: true }), "text.listUnordered")).toBe(true);
    expect(matches(key("7", "Digit7", { ...MOD }), "text.listOrdered")).toBe(false);
  });
  it("Schriftgröße: deutsche Tastatur ⌘< bzw. ⇧⌘< (= „>“), US-Tastatur ⇧⌘, bzw. ⇧⌘.", () => {
    expect(matches(key("<", "IntlBackslash", { ...MOD }), "text.sizeDown")).toBe(true);
    expect(matches(key(">", "IntlBackslash", { ...MOD, shiftKey: true }), "text.sizeUp")).toBe(true);
    expect(matches(key("<", "Comma", { ...MOD, shiftKey: true }), "text.sizeDown")).toBe(true);
    expect(matches(key(">", "Period", { ...MOD, shiftKey: true }), "text.sizeUp")).toBe(true);
  });
  it("Tab/⇧Tab und ⇧⌘A", () => {
    expect(matches(key("Tab", "Tab"), "select.next")).toBe(true);
    expect(matches(key("Tab", "Tab", { shiftKey: true }), "select.prev")).toBe(true);
    expect(matches(key("Tab", "Tab", { shiftKey: true }), "select.next")).toBe(false);
    expect(matches(key("A", "KeyA", { ...MOD, shiftKey: true }), "select.invert")).toBe(true);
    expect(matches(key("a", "KeyA", { ...MOD }), "select.invert")).toBe(false);
  });
  it("Ziffern setzen die Deckkraft, ⇧0/⇧1 zoomen weiter, ⌥1 bleibt der Modus", () => {
    expect(matches(key("5", "Digit5"), "style.opacity.5")).toBe(true);
    expect(matches(key("0", "Digit0"), "style.opacity.0")).toBe(true);
    expect(matches(key("=", "Digit0", { shiftKey: true }), "style.opacity.0")).toBe(false);
    expect(matches(key("!", "Digit1", { shiftKey: true }), "view.fitAll")).toBe(true);
    expect(matches(key("¡", "Digit1", { altKey: true }), "style.opacity.1")).toBe(false);
  });
  it("⇧X, ⌥/ und ⇧/ – „/“ allein bleibt der Cursor-Chat", () => {
    expect(matches(key("X", "KeyX", { shiftKey: true }), "style.swapFillStroke")).toBe(true);
    // US-Tastatur
    expect(matches(key("÷", "Slash", { altKey: true }), "style.removeFill")).toBe(true);
    expect(matches(key("?", "Slash", { shiftKey: true }), "style.removeStroke")).toBe(true);
    expect(matches(key("?", "Slash", { shiftKey: true }), "view.cursorChat")).toBe(false);
    expect(matches(key("/", "Slash"), "view.cursorChat")).toBe(true);
    expect(matches(key("/", "Slash"), "style.removeStroke")).toBe(false);
    // deutsche Tastatur: Taste „-“ an der Lage von „/“
    expect(matches(key("–", "Slash", { altKey: true }), "style.removeFill")).toBe(true);
    expect(matches(key("_", "Slash", { shiftKey: true }), "style.removeStroke")).toBe(true);
    expect(matches(key("_", "Slash", { shiftKey: true }), "view.cursorChat")).toBe(false);
    expect(matches(key("-", "Slash"), "view.zoomOut")).toBe(true);
  });
  it("⌥⇧A entfernt Auto Layout, ⇧⌘V fügt darüber ein, N/⇧N und Bild ↑/↓ navigieren", () => {
    expect(matches(key("Å", "KeyA", { altKey: true, shiftKey: true }), "arrange.removeAutolayout")).toBe(true);
    expect(matches(key("V", "KeyV", { ...MOD, shiftKey: true }), "edit.pasteOver")).toBe(true);
    expect(matches(key("n", "KeyN"), "view.nextFrame")).toBe(true);
    expect(matches(key("N", "KeyN", { shiftKey: true }), "view.prevFrame")).toBe(true);
    expect(matches(key("PageUp", "PageUp"), "view.prevPage")).toBe(true);
    expect(matches(key("PageDown", "PageDown"), "view.nextPage")).toBe(true);
  });
});

describe("Gestaltung und Objekt (Welle 8.7)", () => {
  it("Deckkraft aus Ziffern: eine Ziffer = Zehner, zwei schnell = genauer Wert", () => {
    expect(opacityFromDigit(5, undefined, 0)).toBe(0.5);
    expect(opacityFromDigit(0, undefined, 0)).toBe(1);
    expect(opacityFromDigit(5, { digit: 5, at: 0 }, 300)).toBe(0.55);
    expect(opacityFromDigit(5, { digit: 0, at: 0 }, 300)).toBe(0.05);
    expect(opacityFromDigit(5, { digit: 2, at: 0 }, 2000)).toBe(0.5);
  });
  const red: Paint = { type: "solid", color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: "normal" };
  const blue: Paint = { ...red, color: { r: 0, g: 0, b: 1, a: 1 } } as Paint;
  it("Füllung und Kontur tauschen (Stärke bleibt, ohne Kontur 1 px)", () => {
    expect(swapFillStroke({ fills: [red], stroke: undefined })).toEqual({ fills: [], stroke: { weight: 1, align: "inside", join: "miter", cap: "none", paints: [red] } });
    const s = swapFillStroke({ fills: [red], stroke: { paints: [blue], weight: 3, align: "center", join: "round", cap: "none" } });
    expect(s.fills).toEqual([blue]);
    expect(s.stroke).toMatchObject({ paints: [red], weight: 3, align: "center" });
    expect(swapFillStroke({ fills: [], stroke: { paints: [blue], weight: 2, align: "inside", join: "miter", cap: "none" } })).toMatchObject({ fills: [blue], stroke: { paints: [] } });
  });
  it("Packen legt die Ebenen lückenlos aneinander, die erste bleibt", () => {
    const items = [{ id: "b", bounds: { x: 200, y: 0, w: 50, h: 10 } }, { id: "a", bounds: { x: 10, y: 5, w: 40, h: 10 } }, { id: "c", bounds: { x: 90, y: 0, w: 30, h: 10 } }];
    expect(packOffsets(items, "x")).toEqual([{ id: "c", dx: -40, dy: 0 }, { id: "b", dx: -120, dy: 0 }]);
    expect(packOffsets(items, "y")).toEqual([{ id: "c", dx: 0, dy: 10 }, { id: "a", dx: 0, dy: 15 }]);
  });
  it("Auf Pixel runden: Lage immer, Größe nur bei Rahmen und einfachen Formen", () => {
    expect(roundedPatch({ type: "rectangle", transform: [1, 0, 0, 1, 10.4, 3.6], size: { x: 20.5, y: 10 } })).toEqual({ transform: [1, 0, 0, 1, 10, 4], size: { x: 21, y: 10 } });
    expect(roundedPatch({ type: "text", transform: [1, 0, 0, 1, 1, 1], size: { x: 20.5, y: 10.2 } })).toBeNull();
    expect(roundedPatch({ type: "frame", transform: [1, 0, 0, 1, 0, 0], size: { x: 100, y: 50 } })).toBeNull();
  });
  it("Tab folgt der Ebenenliste (vorn = oben), rundum; ⇧⌘A kehrt unter Geschwistern um", () => {
    const z = ["unten", "mitte", "oben"];
    expect(siblingStep(z, "oben", 1)).toBe("mitte");
    expect(siblingStep(z, "unten", 1)).toBe("oben");
    expect(siblingStep(z, "oben", -1)).toBe("unten");
    expect(siblingStep(z, undefined, 1)).toBe("oben");
    expect(invertSelection(z, ["mitte"])).toEqual(["unten", "oben"]);
  });
  it("Andere ausblenden schaltet um", () => {
    const n = (id: string, parentId: string, visible = true) => ({ id, parentId, type: "frame", visible, locked: false }) as unknown as Node;
    const doc = { nodes: { p: { id: "p", type: "page", parentId: null } as unknown as Node, a: n("a", "p"), b: n("b", "p"), c: n("c", "p"), k: n("k", "a") } } as unknown as MoqliDocument;
    expect(hideOthersPatch(doc, ["a", "b", "c"], ["k"])).toEqual({ b: { visible: false }, c: { visible: false } });
    const hidden = { nodes: { ...doc.nodes, b: n("b", "p", false), c: n("c", "p", false) } } as unknown as MoqliDocument;
    expect(hideOthersPatch(hidden, ["a", "b", "c"], ["k"])).toEqual({ b: { visible: true }, c: { visible: true } });
  });
});

describe("Textbefehle (Welle 8.7)", () => {
  const text: TextData = {
    characters: "Eins\nZwei\nDrei", autoResize: "height",
    style: { fontFamily: "Inter", fontStyle: "Regular", fontSize: 16, lineHeight: { value: 0, unit: "auto" }, letterSpacing: { value: 0, unit: "px" } },
    runs: [{ start: 5, end: 9, style: { fontSize: 24 } }],
    paragraphs: [null, { list: "ordered" }],
  };
  it("Ausrichten setzt den Grundstil", () => {
    expect(textCommandChange("text.alignCenter", text)).toEqual({ style: { textAlign: "center" } });
    expect(textCommandChange("text.alignJustify", text, [0, 2])).toEqual({ style: { textAlign: "justify" } });
  });
  it("Listen schalten am Absatz unter dem Cursor bzw. am ganzen Text um", () => {
    expect(textCommandChange("text.listOrdered", text, [6, 6])).toEqual({ list: null, range: [6, 6] });
    expect(textCommandChange("text.listUnordered", text, [6, 6])).toEqual({ list: "unordered", range: [6, 6] });
    expect(textCommandChange("text.listOrdered", text)).toEqual({ list: "ordered" });
  });
  it("Schriftgröße ±1 vom Stil am Anfang der Markierung", () => {
    expect(textCommandChange("text.sizeUp", text)).toEqual({ style: { fontSize: 17 } });
    expect(textCommandChange("text.sizeDown", text, [5, 9])).toEqual({ style: { fontSize: 23 }, range: [5, 9] });
    // leerer Bereich (Cursor): ganzer Text
    expect(textCommandChange("text.sizeDown", text, [3, 3])).toEqual({ style: { fontSize: 15 } });
  });
  it("Link-Eingabe", () => {
    expect(normalizeLink("moqli.de")).toBe("https://moqli.de");
    expect(normalizeLink(" https://x.y ")).toBe("https://x.y");
    expect(normalizeLink("")).toBeUndefined();
    expect(normalizeLink("https://")).toBeUndefined();
    expect(normalizeLink("node:abc")).toBe("node:abc");
  });
});
