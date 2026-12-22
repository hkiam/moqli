import { describe, expect, it } from "vitest";
import { editParagraphs, editRuns, normalizeRuns, styleAt, styleRange, textSegments, type Node, type Paint, type TextStyle } from "../src/index.ts";

const base: TextStyle = { fontFamily: "Inter", fontStyle: "Regular", fontWeight: 400, fontSize: 16, lineHeight: { value: 0, unit: "auto" }, letterSpacing: { value: 0, unit: "percent" } };
const text = (characters: string, runs?: NonNullable<Node["text"]>["runs"]): NonNullable<Node["text"]> => ({ characters, style: base, autoResize: "width-and-height", ...(runs ? { runs } : {}) });
const bold = { fontWeight: 700, fontStyle: "Bold" };
const red: Paint[] = [{ type: "solid", color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: "normal" }];

describe("Style Runs", () => {
  it("wendet Stil auf einen Bereich an und legt gleiche Nachbarn zusammen", () => {
    let t = styleRange(text("Hallo Welt"), 0, 5, { style: bold }).text;
    expect(t.runs).toEqual([{ start: 0, end: 5, style: bold }]);
    t = styleRange(t, 5, 10, { style: bold }).text;
    expect(t.runs).toEqual([{ start: 0, end: 10, style: bold }]);
    // Ganzer Text: Stil wandert in den Grundstil
    const all = styleRange(text("Hallo Welt", [{ start: 0, end: 5, style: { fontSize: 20 } }]), 0, 10, { style: { fontSize: 12 }, fills: red });
    expect(all.text.style.fontSize).toBe(12);
    expect(all.text.runs).toBeUndefined();
    expect(all.fills).toBe(red);
  });

  it("teilt Runs und mischt Felder", () => {
    const t = styleRange(text("abcdef", [{ start: 0, end: 6, style: bold }]), 2, 4, { style: { fontSize: 24 }, fills: red }).text;
    expect(t.runs).toEqual([
      { start: 0, end: 2, style: bold },
      { start: 2, end: 4, style: { ...bold, fontSize: 24 }, fills: red },
      { start: 4, end: 6, style: bold },
    ]);
    expect(styleAt(t, 3).style.fontSize).toBe(24);
    expect(styleAt(t, 5).style.fontSize).toBe(16);
    expect(textSegments(t).map((s) => [s.start, s.end, s.style.fontWeight])).toEqual([[0, 2, 700], [2, 4, 700], [4, 6, 700]]);
    // Zurück auf den Grundstil: Run verschwindet
    expect(styleRange(text("abc", [{ start: 1, end: 2, style: bold }]), 1, 2, { style: { fontWeight: 400, fontStyle: "Regular" } }).text.runs).toBeUndefined();
  });

  it("verschiebt Runs beim Tippen und Löschen; Neues erbt den Stil davor", () => {
    const runs = [{ start: 6, end: 10, style: bold }];
    // hinter dem fetten Wort tippen → wird fett
    expect(editRuns(runs, "Hallo Welt", "Hallo Welten")).toEqual([{ start: 6, end: 12, style: bold }]);
    // davor einfügen → verschiebt
    expect(editRuns(runs, "Hallo Welt", "Hallo, Welt")).toEqual([{ start: 7, end: 11, style: bold }]);
    // im Run löschen
    expect(editRuns(runs, "Hallo Welt", "Hallo Wt")).toEqual([{ start: 6, end: 8, style: bold }]);
    // Run ganz gelöscht
    expect(editRuns(runs, "Hallo Welt", "Hallo ")).toBeUndefined();
    // am Anfang einfügen erbt den ersten Run
    expect(editRuns([{ start: 0, end: 2, style: bold }], "ab", "xab")).toEqual([{ start: 0, end: 3, style: bold }]);
    // Ersetzen über eine Grenze
    expect(editRuns([{ start: 0, end: 3, style: bold }, { start: 3, end: 6, fills: red }], "abcdef", "abXYef")).toEqual([{ start: 0, end: 4, style: bold }, { start: 4, end: 6, fills: red }]);
  });

  it("räumt auf", () => {
    expect(normalizeRuns([{ start: 3, end: 1, style: bold }, { start: 0, end: 2, style: { fontSize: 16 } }], 5, base)).toBeUndefined();
    expect(normalizeRuns([{ start: 0, end: 9, style: bold }], 4)).toEqual([{ start: 0, end: 4, style: bold }]);
  });
});

describe("Absatzformate beim Tippen", () => {
  const L = { list: "unordered" as const };
  it("setzt die Liste mit Enter fort und verschmilzt Absätze", () => {
    expect(editParagraphs([L], "Apfel", "Apfel\n")).toEqual([L, L]);
    expect(editParagraphs([null, L], "A\nB", "A\nBx\nC")).toEqual([null, L, L]);
    expect(editParagraphs([L, null, L], "A\nB\nC", "AB\nC")).toEqual([L, L]);
    expect(editParagraphs([null, L], "A\nB", "AB")).toBeUndefined();
    expect(editParagraphs([L], "Ab", "Abc")).toEqual([L]);
  });
});
