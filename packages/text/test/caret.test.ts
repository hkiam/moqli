/**
 * Welle 8.2: Cursor und Markierung beim Bearbeiten folgen dem Satz des Renderers. Gemessen wird gegen die
 * Glyphen aus `layoutText` (genau die zeichnet der Renderer). Zum Vergleich der alte Weg: das Textfeld setzte den
 * Text nur mit dem Grundstil, ohne Listeneinzug und ohne Blocksatz – die Abweichung wird hier ebenfalls gemessen.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { caretPos, DEFAULT_TEXT_STYLE, FontLibrary, indexAt, layoutText, lineEdge, moveLine, selectionRects, wordAt, type TextInput } from "../src/index.ts";

const req = createRequire(import.meta.url);
const interDir = dirname(req.resolve("@expo-google-fonts/inter/package.json", { paths: [join(import.meta.dirname, "../../../apps/server")] }));
const lib = new FontLibrary();
for (const f of ["400Regular/Inter_400Regular.ttf", "600SemiBold/Inter_600SemiBold.ttf"]) lib.add(readFileSync(join(interDir, f)));

const text = (characters: string, extra: Partial<TextInput> = {}, style: Partial<TextInput["style"]> = {}): TextInput =>
  ({ characters, autoResize: "height", style: { ...DEFAULT_TEXT_STYLE, ...style }, ...extra });

/** x der ersten Glyphe je Zeichen (nur Zeichen mit sichtbarer Glyphe; braucht `char`, also Runs) */
const glyphX = (r: ReturnType<typeof layoutText>) => {
  const m = new Map<number, number>();
  for (const g of r.derived.glyphs) if (g.char !== undefined && !g.pathId.startsWith("t:rect") && !m.has(g.char)) m.set(g.char, g.x);
  return m;
};
/** alter Weg: Grundstil, keine Runs, keine Absatzformate, Blocksatz als links */
const naive = (t: TextInput, size: { x: number; y: number }) =>
  layoutText(lib, { ...t, runs: undefined, paragraphs: undefined, style: { ...t.style, textAlign: t.style.textAlign === "justify" ? "left" : t.style.textAlign } }, size);
const maxDev = (r: ReturnType<typeof layoutText>, other: ReturnType<typeof layoutText>, chars: number[]) =>
  Math.max(...chars.map((c) => Math.abs((caretPos(r.caret, c)?.x ?? 0) - (caretPos(other.caret, c)?.x ?? 0))));

describe("Cursor nach dem Satz des Renderers (Welle 8.2)", () => {
  it("gemischte Stile: Cursor vor jedem Zeichen liegt auf dessen Glyphe, auch nach einem größeren Abschnitt", () => {
    const t = text("Klein GROSS klein", { runs: [{ start: 6, end: 11, style: { fontSize: 32, fontFamily: "Inter", fontStyle: "Semi Bold", fontWeight: 600 } }] });
    const r = layoutText(lib, t, { x: 400, y: 10 });
    const gx = glyphX(r);
    for (const [c, x] of gx) expect(caretPos(r.caret, c)!.x).toBeCloseTo(x, 3);
    // Zeilenhöhe nach dem größten Abschnitt: der Cursor ist so hoch wie die Zeile
    expect(caretPos(r.caret, 2)!.height).toBe(r.derived.layoutSize.y);
    // alter Weg: nach dem großen Abschnitt liegt der Cursor deutlich daneben
    expect(maxDev(r, naive(t, { x: 400, y: 10 }), [12, 16])).toBeGreaterThan(20);
  });

  it("Listen: Cursor beginnt hinter dem Einzug, nicht unter dem Listenzeichen", () => {
    const t = text("Eins\nZwei", { paragraphs: [{ list: "unordered" }, { list: "ordered", level: 2 }], runs: [{ start: 0, end: 9, fills: [] }] });
    const r = layoutText(lib, t, { x: 300, y: 10 });
    const gx = glyphX(r);
    // Listenzeichen tragen den Index des Absatzanfangs und liegen links vom Einzug
    expect(Math.min(...r.derived.glyphs.filter((g) => g.char === 0).map((g) => g.x))).toBeLessThan(24);
    expect(caretPos(r.caret, 0)!.x).toBe(24); // Ebene 1: 1,5 × 16 px
    expect(caretPos(r.caret, 5)!.x).toBe(48); // Ebene 2
    expect(caretPos(r.caret, 5)!.line).toBe(1);
    expect(caretPos(r.caret, 6)!.x).toBeCloseTo(gx.get(6)!, 3);
    expect(maxDev(r, naive(t, { x: 300, y: 10 }), [0, 5])).toBeGreaterThanOrEqual(24);
  });

  it("Blocksatz: Grenzen hinter den Wortzwischenräumen wandern mit, Zeilenende am rechten Rand", () => {
    const chars = "Ein Absatz im Blocksatz, der über mehrere Zeilen läuft und gleichmäßig gesperrt wird.";
    const t = text(chars, { runs: [{ start: 0, end: chars.length, fills: [] }] }, { textAlign: "justify" });
    const r = layoutText(lib, t, { x: 160, y: 10 });
    expect(r.caret.length).toBeGreaterThan(2);
    const gx = glyphX(r);
    for (const [c, x] of gx) expect(caretPos(r.caret, c)!.x).toBeCloseTo(x, 3);
    const first = r.caret[0]!;
    expect(first.xs[first.xs.length - 1]).toBeCloseTo(160, 0);
    expect(maxDev(r, naive(t, { x: 160, y: 10 }), [first.b])).toBeGreaterThan(3);
  });

  it("Ausrichtung Mitte und rechts sowie Laufweite", () => {
    const t = text("Mitte", { runs: [{ start: 0, end: 5, fills: [] }] }, { textAlign: "center", letterSpacing: { value: 10, unit: "percent" } });
    const r = layoutText(lib, t, { x: 200, y: 10 });
    for (const [c, x] of glyphX(r)) expect(caretPos(r.caret, c)!.x).toBeCloseTo(x, 3);
    const l = r.caret[0]!;
    expect((l.xs[0]! + l.xs[5]!) / 2).toBeCloseTo(100, 0);
  });

  it("Markierung über einen Zeilenumbruch: ein Rechteck je Zeile, mit Rest für den Umbruch", () => {
    const r = layoutText(lib, text("Erste Zeile\nZweite"), { x: 300, y: 10 });
    const rects = selectionRects(r.caret, 6, 15);
    expect(rects).toHaveLength(2);
    expect(rects[0]!.x).toBeCloseTo(r.caret[0]!.xs[6]!, 3);
    expect(rects[0]!.x + rects[0]!.w).toBeCloseTo(r.caret[0]!.xs[11]! + 4, 3);
    expect(rects[1]!.y).toBe(r.caret[1]!.top);
    expect(rects[1]!.x + rects[1]!.w).toBeCloseTo(r.caret[1]!.xs[3]!, 3);
    expect(selectionRects(r.caret, 3, 3)).toEqual([]);
  });

  it("Klick, ↑/↓, Zeilenanfang/-ende und Doppelklick", () => {
    const chars = "Wort eins zwei drei vier fünf sechs";
    const r = layoutText(lib, text(chars), { x: 90, y: 10 });
    expect(r.caret.length).toBeGreaterThan(1);
    const l1 = r.caret[1]!;
    // Klick in die zweite Zeile, knapp hinter ihr erstes Zeichen
    expect(indexAt(r.caret, l1.xs[1]! + 0.4, l1.top + 2)).toBe(l1.a + 1);
    // unterhalb aller Zeilen: letzte Zeile
    expect(indexAt(r.caret, 1000, 1000)).toBe(r.caret[r.caret.length - 1]!.b);
    // ↓ aus der ersten Zeile landet in der zweiten an ähnlicher x-Stelle, ↑ zurück
    const down = moveLine(r.caret, 2, 1, chars.length);
    expect(caretPos(r.caret, down.index)!.line).toBe(1);
    expect(moveLine(r.caret, down.index, -1, chars.length, down.goalX).index).toBe(2);
    expect(moveLine(r.caret, 2, -1, chars.length).index).toBe(0);
    expect(moveLine(r.caret, chars.length, 1, chars.length).index).toBe(chars.length);
    expect(lineEdge(r.caret, l1.a + 2, "start")).toBe(l1.a);
    expect(lineEdge(r.caret, l1.a + 2, "end")).toBe(l1.b);
    // weicher Umbruch: vor dem Leerzeichen Zeilenende, hinter ihm Anfang der nächsten Zeile
    expect(caretPos(r.caret, r.caret[0]!.b)).toMatchObject({ line: 0, x: r.caret[0]!.xs[r.caret[0]!.xs.length - 1] });
    expect(caretPos(r.caret, r.caret[1]!.a)).toMatchObject({ line: 1, x: 0 });
    expect(wordAt(chars, 6)).toEqual([5, 9]);
    expect(wordAt("a  b", 1)).toEqual([1, 3]);
  });

  it("leerer Text und leere Zeile haben einen Cursor", () => {
    const r = layoutText(lib, text("", {}, { textAlign: "center" }), { x: 100, y: 10 });
    expect(caretPos(r.caret, 0)).toMatchObject({ x: 50, top: 0 });
    const e = layoutText(lib, text("a\n\nb"), { x: 100, y: 10 });
    expect(caretPos(e.caret, 2)!.line).toBe(1);
    expect(caretPos(e.caret, 3)!.line).toBe(2);
  });
});
