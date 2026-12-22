import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_TEXT_STYLE, FontLibrary, layoutText, parseStyle, styleName, type TextInput } from "../src/index.ts";

const req = createRequire(import.meta.url);
const interDir = dirname(req.resolve("@expo-google-fonts/inter/package.json", { paths: [join(import.meta.dirname, "../../../apps/server")] }));
const lib = new FontLibrary();
for (const f of ["400Regular/Inter_400Regular.ttf", "600SemiBold/Inter_600SemiBold.ttf", "400Regular_Italic/Inter_400Regular_Italic.ttf"]) lib.add(readFileSync(join(interDir, f)));

const text = (characters: string, extra: Partial<TextInput> = {}, style: Partial<TextInput["style"]> = {}): TextInput =>
  ({ characters, autoResize: "width-and-height", style: { ...DEFAULT_TEXT_STYLE, ...style }, ...extra });

describe("Textengine", () => {
  it("liest Schriftnamen und Schnitte", () => {
    expect(lib.list().map((f) => `${f.family} ${f.style}`).sort()).toEqual(["Inter Italic", "Inter Regular", "Inter Semi Bold"]);
    expect(parseStyle("Semi Bold Italic")).toEqual({ weight: 600, italic: true });
    expect(parseStyle("SemiBold").weight).toBe(600);
    expect(parseStyle("ExtraBold").weight).toBe(800);
    expect(styleName(400, true)).toBe("Italic");
    expect(lib.resolve("Inter", "Semi Bold")!.face.weight).toBe(600);
    expect(lib.resolve("Inter", "Bold")).toMatchObject({ exact: false, face: { weight: 600 } });
    expect(lib.resolve("Segoe UI", "Regular")).toMatchObject({ exact: false, face: { family: "Inter" } });
  });

  it("UI-Zeichen ohne Glyphe: ähnliches Zeichen statt Kästchen, Varianten-Selektoren unsichtbar", () => {
    const close = layoutText(lib, text("✕"), { x: 1, y: 1 });
    expect(close.missing).toBe(0);
    expect(close.derived.glyphs[0]!.pathId).toBe(layoutText(lib, text("×"), { x: 1, y: 1 }).derived.glyphs[0]!.pathId);
    expect(layoutText(lib, text("⋯"), { x: 1, y: 1 }).missing).toBe(0);
    const vs = layoutText(lib, text("★\uFE0F"), { x: 1, y: 1 });
    expect(vs.missing).toBe(0);
    expect(vs.derived.glyphs).toHaveLength(1);
    expect(vs.size.x).toBe(layoutText(lib, text("★"), { x: 1, y: 1 }).size.x);
    // Aufklapp-Dreieck und Menüsymbol (fehlen in Inter): großes Dreieck bzw. ≡/=
    expect(layoutText(lib, text("Mehr ▾ ☰ ⋮ ▴"), { x: 1, y: 1 }).missing).toBe(0);
    expect(layoutText(lib, text("▾"), { x: 1, y: 1 }).derived.glyphs[0]!.pathId).toBe(layoutText(lib, text("▼"), { x: 1, y: 1 }).derived.glyphs[0]!.pathId);
    expect(layoutText(lib, text("⚙"), { x: 1, y: 1 }).missing).toBe(1); // kein Ersatz: bleibt gemeldet
  });

  it("setzt eine Zeile mit automatischer Breite und Inter-Zeilenhöhe", () => {
    const r = layoutText(lib, text("Hallo Welt"), { x: 1, y: 1 });
    expect(r.lines).toBe(1);
    expect(r.size.y).toBe(19); // Inter „auto“ ≈ 121 %, gerundet
    expect(r.size.x).toBeGreaterThan(70);
    expect(r.size.x).toBeLessThan(90);
    expect(r.derived.glyphs).toHaveLength(9); // Leerzeichen ohne Umriss
    expect(Object.keys(r.paths).length).toBe(7); // H a l o W e t
    const g = r.derived.glyphs[0]!;
    expect(g.fontSize).toBe(16);
    expect(g.y).toBeCloseTo((19 - 16 * 2478 / 2048) / 2 + 16 * 1984 / 2048, 3);
    // bekannte Pfade werden nicht erneut geliefert
    expect(Object.keys(layoutText(lib, text("Hallo"), { x: 1, y: 1 }, r.paths).paths)).toHaveLength(0);
  });

  it("bricht bei fester Breite an Wortgrenzen um, lange Wörter zeichenweise", () => {
    const r = layoutText(lib, text("Ein ziemlich langer Satz für den Umbruch", { autoResize: "height" }), { x: 100, y: 10 });
    expect(r.lines).toBeGreaterThan(2);
    expect(r.size.x).toBe(100);
    expect(r.size.y).toBe(r.lines * 19);
    expect(Math.max(...r.derived.glyphs.map((g) => g.x))).toBeLessThan(100);
    const long = layoutText(lib, text("Donaudampfschifffahrtsgesellschaft", { autoResize: "height" }), { x: 60, y: 10 });
    expect(long.lines).toBeGreaterThan(3);
  });

  it("bricht nach Bindestrichen um statt mitten im Wort (Fachdaten-Nachricht, 0-Byte-Ausnahme)", () => {
    const full = layoutText(lib, text("Fachdaten-Nachricht"), { x: 1, y: 1 }).size.x;
    const r = layoutText(lib, text("Fachdaten-Nachricht", { autoResize: "height" }), { x: full - 4, y: 10 });
    expect(r.lines).toBe(2);
    const ys = [...new Set(r.derived.glyphs.map((g) => g.y))];
    expect(r.derived.glyphs.filter((g) => g.y === ys[0]).length).toBe("Fachdaten-".length);
    // Minus vor Ziffern und am Wortanfang bleibt beim Wort
    const range = layoutText(lib, text("Bl. 17-19", { autoResize: "height" }), { x: layoutText(lib, text("Bl. 17-"), { x: 1, y: 1 }).size.x + 2, y: 10 });
    const rys = [...new Set(range.derived.glyphs.map((g) => g.y))];
    expect(range.derived.glyphs.filter((g) => g.y === rys[1]).length).toBe("17-19".length);
  });

  it("richtet aus, nutzt Zeilenhöhe, Laufweite, Großschreibung und harte Umbrüche", () => {
    const left = layoutText(lib, text("Mitte", { autoResize: "none" }), { x: 200, y: 100 });
    const center = layoutText(lib, text("Mitte", { autoResize: "none" }, { textAlign: "center", verticalAlign: "center" }), { x: 200, y: 100 });
    expect(center.derived.glyphs[0]!.x).toBeGreaterThan(left.derived.glyphs[0]!.x + 50);
    expect(center.derived.glyphs[0]!.y).toBeGreaterThan(left.derived.glyphs[0]!.y + 30);
    const two = layoutText(lib, text("a\nb", {}, { lineHeight: { value: 40, unit: "px" } }), { x: 1, y: 1 });
    expect(two.size.y).toBe(80);
    expect(two.derived.glyphs[1]!.y - two.derived.glyphs[0]!.y).toBeCloseTo(40, 4);
    const wide = layoutText(lib, text("abc", {}, { letterSpacing: { value: 10, unit: "px" } }), { x: 1, y: 1 });
    expect(wide.size.x - layoutText(lib, text("abc"), { x: 1, y: 1 }).size.x).toBeGreaterThanOrEqual(19);
    expect(layoutText(lib, text("abc", {}, { textCase: "upper" }), { x: 1, y: 1 }).size.x).toBeGreaterThan(layoutText(lib, text("abc"), { x: 1, y: 1 }).size.x);
    const ul = layoutText(lib, text("abc", {}, { textDecoration: "underline" }), { x: 1, y: 1 });
    expect(ul.derived.glyphs.some((g) => g.pathId.startsWith("t:rect:"))).toBe(true);
  });

  it("setzt Blocksatz bis zum rechten Rand, außer in der letzten Absatzzeile", () => {
    const s = "Ein ziemlich langer Satz für den Umbruch im Blocksatz";
    const left = layoutText(lib, text(s, { autoResize: "height" }), { x: 120, y: 10 });
    const just = layoutText(lib, text(s, { autoResize: "height" }, { textAlign: "justify" }), { x: 120, y: 10 });
    expect(just.lines).toBe(left.lines);
    const firstLineY = just.derived.glyphs[0]!.y;
    const lastX = (r: typeof just) => Math.max(...r.derived.glyphs.filter((g) => g.y === firstLineY).map((g) => g.x));
    expect(lastX(just)).toBeGreaterThan(lastX(left));
    const lastY = Math.max(...just.derived.glyphs.map((g) => g.y));
    const tail = (r: typeof just) => r.derived.glyphs.filter((g) => g.y === lastY).map((g) => g.x);
    expect(tail(just)).toEqual(tail(left));
  });

  it("nimmt den passenden Schnitt und meldet Ersatzschriften", () => {
    expect(layoutText(lib, text("x", {}, { fontStyle: "Semi Bold", fontWeight: 600 }), { x: 1, y: 1 }).font).toEqual({ family: "Inter", style: "Semi Bold", exact: true });
    expect(layoutText(lib, text("x", {}, { fontFamily: "Segoe UI" }), { x: 1, y: 1 }).font.exact).toBe(false);
  });
  it("setzt Style Runs: eigener Schnitt, Größe, Linie; Zeilenhöhe nach dem größten Abschnitt", () => {
    const plain = layoutText(lib, text("Hallo Welt"), { x: 1, y: 1 });
    const mixed = layoutText(lib, text("Hallo Welt", { runs: [{ start: 6, end: 10, style: { fontWeight: 600, fontStyle: "Semi Bold", fontSize: 24, textDecoration: "underline" } }] }), { x: 1, y: 1 });
    expect(mixed.size.x).toBeGreaterThan(plain.size.x + 10);
    expect(mixed.size.y).toBe(29); // Zeilenhöhe von 24 px Inter
    const welt = mixed.derived.glyphs.filter((g) => g.fontSize === 24);
    expect(welt.map((g) => g.char)).toEqual([6, 7, 8, 9, 6]); // 4 Buchstaben + Unterstrich
    expect(welt[0]!.pathId).toContain("inter-600");
    expect(mixed.derived.glyphs[0]!.char).toBe(0);
    // gleiche Grundlinie für alle Glyphen der Zeile
    expect(new Set(mixed.derived.glyphs.map((g) => g.y)).size).toBe(1);
    // Ohne Runs keine Zeichenindizes (Ausgabe wie bisher)
    expect(plain.derived.glyphs[0]!.char).toBeUndefined();
    // Umbruch über Abschnitte hinweg
    const wrapped = layoutText(lib, text("eins zwei drei vier fünf sechs", { autoResize: "height", runs: [{ start: 5, end: 14, style: { fontSize: 30 } }] }), { x: 120, y: 10 });
    expect(wrapped.lines).toBeGreaterThan(2);
    expect(Math.max(...wrapped.derived.glyphs.map((g) => g.x))).toBeLessThan(120);
  });
});

describe("Absätze, Listen, Kürzen, OpenType", () => {
  const fixed = (chars: string, extra: Partial<TextInput> = {}) => text(chars, { autoResize: "none", ...extra });

  it("kürzt nach maxLines mit Auslassungszeichen", () => {
    const long = "Eins zwei drei vier fünf sechs sieben acht neun zehn elf zwölf";
    const full = layoutText(lib, text(long, { autoResize: "height" }), { x: 80, y: 1 });
    expect(full.lines).toBeGreaterThan(3);
    const r = layoutText(lib, text(long, { autoResize: "height", truncate: true, maxLines: 2 }), { x: 80, y: 1 });
    expect(r.lines).toBe(2);
    expect(r.size.y).toBe(38);
    const ell = lib.resolve("Inter", "Regular")!.face.font.charToGlyph("…").index;
    expect(Object.keys({ ...full.paths, ...r.paths }).some((k) => k.endsWith(`:${ell}`))).toBe(true);
    const last = r.derived.glyphs[r.derived.glyphs.length - 1]!;
    expect(last.pathId.endsWith(`:${ell}`)).toBe(true);
    expect(last.x).toBeLessThanOrEqual(80);
  });

  it("kürzt auf die feste Höhe", () => {
    const r = layoutText(lib, fixed("Eins zwei drei vier fünf sechs sieben acht", { truncate: true }), { x: 80, y: 40 });
    expect(r.lines).toBe(2);
    expect(layoutText(lib, fixed("Eins zwei drei vier fünf sechs sieben acht"), { x: 80, y: 40 }).lines).toBeGreaterThan(2);
  });

  it("setzt Absatzabstand nur zwischen Absätzen", () => {
    const r = layoutText(lib, text("A\nB\nC", { paragraphSpacing: 10 }), { x: 1, y: 1 });
    expect(r.size.y).toBe(19 * 3 + 20);
  });

  it("setzt Listen mit Zeichen, Zählung und Einzug", () => {
    const plain = layoutText(lib, text("Apfel\nBirne"), { x: 1, y: 1 });
    const r = layoutText(lib, text("Apfel\nBirne\nKirsche", { paragraphs: [{ list: "ordered" }, { list: "ordered" }, { list: "unordered", level: 2 }] }), { x: 1, y: 1 });
    const font = lib.resolve("Inter", "Regular")!.face.font;
    const id = (c: string) => `:${font.charToGlyph(c).index}`;
    const ids = r.derived.glyphs.map((g) => g.pathId);
    expect(ids.some((p) => p.endsWith(id("1")))).toBe(true);
    expect(ids.some((p) => p.endsWith(id("2")))).toBe(true);
    expect(ids.some((p) => p.endsWith(id("◦")))).toBe(true);
    // Text eingerückt (24 px), Zeichen davor
    const firstA = r.derived.glyphs.find((g) => g.pathId.endsWith(id("A")))!;
    expect(firstA.x).toBeCloseTo(plain.derived.glyphs[0]!.x + 24, 3);
    expect(r.derived.glyphs[0]!.x).toBeLessThan(firstA.x);
    expect(r.derived.glyphs[0]!.x).toBeGreaterThanOrEqual(0);
  });

  it("wendet OpenType-Features an (Tabellenziffern)", () => {
    const font = lib.resolve("Inter", "Regular")!.face.font;
    const one = font.charToGlyph("1").index;
    const t = layoutText(lib, text("11", {}, { fontFeatures: { tnum: true } }), { x: 1, y: 1 });
    expect(t.derived.glyphs[0]!.pathId.endsWith(`:${one}`)).toBe(false);
    expect(layoutText(lib, text("11", {}, { fontFeatures: { tnum: false } }), { x: 1, y: 1 }).derived.glyphs[0]!.pathId.endsWith(`:${one}`)).toBe(true);
  });

  it("setzt rechts nach links: Reihenfolge gespiegelt, lateinische Wörter und Ziffern bleiben links nach rechts", () => {
    // Inter hat keine hebräischen Glyphen: sie zählen als fehlend, werden aber (als Ersatzglyphe) gesetzt
    const r = layoutText(lib, text("אב abc 12"), { x: 1, y: 1 });
    expect(r.direction).toBe("rtl");
    expect(r.missing).toBe(2);
    const xs = r.derived.glyphs.map((g) => g.x);
    // erstes hebräisches Zeichen ganz rechts, das zweite links davon, „abc 12“ links in normaler Reihenfolge
    expect(xs[0]!).toBeGreaterThan(xs[1]!);
    expect(xs[1]!).toBeGreaterThan(xs[2]!);
    expect(xs.slice(2)).toEqual([...xs.slice(2)].sort((a, b) => a - b));
    expect(Math.min(...xs)).toBeCloseTo(0, 3);
    // ausdrücklich LTR: keine Umordnung
    const l = layoutText(lib, text("אב abc", { direction: "ltr" }), { x: 1, y: 1 });
    expect(l.derived.glyphs[0]!.x).toBeLessThan(l.derived.glyphs[1]!.x);
    expect(layoutText(lib, text("abc"), { x: 1, y: 1 }).direction).toBe("ltr");
  });
});

// Variable Schrift: auf macOS liegt „New York“ (Achsen opsz, wght, GRAD) bei; anderswo wird der Test übersprungen
const NY = "/System/Library/Fonts/NewYork.ttf";
const hasNY = (() => { try { readFileSync(NY); return true; } catch { return false; } })();
describe.skipIf(!hasNY)("Variable Schriften", () => {
  it("Gewicht über die wght-Achse, weitere Achsen über fontVariations", () => {
    const vl = new FontLibrary();
    const face = vl.add(readFileSync(NY));
    expect(face.axes?.map((a) => a.tag)).toEqual(["opsz", "wght", "GRAD"]);
    expect(vl.resolve(face.family, "Black")).toMatchObject({ exact: true });
    const at = (style: Partial<TextInput["style"]>) => layoutText(vl, text("Hallo Welt", {}, { fontFamily: face.family, fontStyle: "Regular", fontSize: 20, ...style }), { x: 0, y: 0 });
    const regular = at({}), black = at({ fontStyle: "Black", fontWeight: 900 }), small = at({ fontVariations: { opsz: 12 } });
    expect(black.size.x).toBeGreaterThan(regular.size.x);
    expect(black.derived.glyphs[0]!.pathId).toMatch(/~.*wght900/);
    expect(Object.keys(regular.paths).some((k) => k.includes("~"))).toBe(false);
    expect(small.size.x).not.toBe(regular.size.x);
  });
});
