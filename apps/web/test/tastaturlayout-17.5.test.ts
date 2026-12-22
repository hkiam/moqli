import { afterEach, describe, expect, it } from "vitest";
import { detectLayout, KEYBOARD_LAYOUTS, LAYOUT_SYMBOLS, layoutLabel, layoutTable, letterAt, matchLayoutSymbol } from "../src/keyboardlayout.ts";
import { parseEditorPrefs } from "../src/editorprefs.ts";
import { COMMANDS, commandFor, formatBinding, IS_MAC, matches, setShortcutLayout, setShortcutOverrides, shortcutLabel } from "../src/shortcuts.ts";

const MOD = IS_MAC ? { metaKey: true } : { ctrlKey: true };
const key = (k: string, code: string, mods: Partial<Pick<KeyboardEvent, "ctrlKey" | "metaKey" | "altKey" | "shiftKey">> = {}) =>
  ({ key: k, code, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...mods }) as KeyboardEvent;
const ALL = COMMANDS.map((c) => c.id);
const M = IS_MAC ? "⌘" : "Strg+";

afterEach(() => { setShortcutLayout(undefined); setShortcutOverrides({}); });

describe("Abbildungstabellen (Welle 17.5)", () => {
  it("jedes Layout bildet alle US-Satzzeichen ab", () => {
    for (const { id } of KEYBOARD_LAYOUTS) {
      for (const s of LAYOUT_SYMBOLS) expect(layoutTable(id)[s]?.strokes.length, `${id} ${s}`).toBeGreaterThan(0);
    }
  });
  it("kein Layout legt zwei belegte Satzzeichen auf dieselbe Taste", () => {
    // belegt: [ ] / \ ' = + - < > (= und + sind beide „Vergrößern“)
    const used = ["[", "]", "/", "\\", "'", "-", "<", ">", "="];
    for (const { id } of KEYBOARD_LAYOUTS) {
      const seen = new Map<string, string>();
      for (const s of used) for (const st of layoutTable(id)[s]!.strokes) {
        const k = st.code ?? `key:${st.key}`;
        expect(seen.get(k) ?? s, `${id}: ${s} und ${seen.get(k)} auf ${k}`).toBe(s);
        seen.set(k, s);
      }
    }
  });
  it("deutsch: [ ] → Ö Ä, = → +, / → #, \\ → ß", () => {
    expect(layoutLabel("de", "[")).toBe("Ö");
    expect(layoutLabel("de", "]")).toBe("Ä");
    expect(layoutLabel("de", "=")).toBe("+");
    expect(layoutLabel("de", "/")).toBe("#");
    expect(layoutLabel("de", "\\")).toBe("ß");
    expect(layoutLabel("us", "]")).toBe("]");
    expect(layoutLabel("fr", "]")).toBe("$");
  });
  it("⇧-Varianten zählen nach der Lage, Ziffernreihe gehört den Ziffern", () => {
    // deutsch ⇧# = „'“ → ⇧/
    expect(matchLayoutSymbol("de", "/", true, key("'", "Backslash", { shiftKey: true }))).toBe(true);
    expect(matchLayoutSymbol("de", "/", false, key("'", "Backslash", { shiftKey: true }))).toBe(false);
    // tote Taste nach der Lage (Schweiz „^“)
    expect(matchLayoutSymbol("ch", "=", false, key("Dead", "Equal"))).toBe(true);
    // Französisch „-“ unter der 6: bleibt Ziffer
    expect(matchLayoutSymbol("fr", "-", false, key("-", "Digit6"))).toBe(false);
    expect(matchLayoutSymbol("fr", "-", false, key(")", "Minus"))).toBe(true);
    expect(matchLayoutSymbol("de", "<", false, key("x", "KeyX"))).toBe(false);
  });
  it("Buchstaben nach Lage je Layout (für ⌥-Kürzel)", () => {
    expect(letterAt({ id: "de" }, "KeyY")).toBe("z");
    expect(letterAt({ id: "fr" }, "KeyQ")).toBe("a");
    expect(letterAt({ id: "fr" }, "KeyM")).toBeUndefined();
    expect(letterAt({ id: "us" }, "KeyY")).toBe("y");
    expect(letterAt({ id: "de", map: new Map([["KeyY", "z"]]) }, "KeyY")).toBe("z");
  });
  it("Erkennung aus getLayoutMap()", () => {
    const base: [string, string][] = [["KeyQ", "q"], ["KeyW", "w"], ["KeyY", "y"], ["KeyZ", "z"], ["Semicolon", ";"], ["BracketLeft", "["], ["Backslash", "\\"], ["Minus", "-"]];
    const m = (over: [string, string][]) => new Map([...base, ...over]);
    expect(detectLayout(m([]))).toBe("us");
    expect(detectLayout(m([["Backslash", "#"]]))).toBe("uk");
    expect(detectLayout(m([["KeyY", "z"], ["KeyZ", "y"], ["Semicolon", "ö"], ["Minus", "ß"]]))).toBe("de");
    expect(detectLayout(m([["KeyY", "z"], ["KeyZ", "y"], ["Semicolon", "ö"], ["Minus", "'"]]))).toBe("ch");
    expect(detectLayout(m([["KeyQ", "a"], ["KeyW", "z"]]))).toBe("fr");
    expect(detectLayout(m([["Semicolon", "ñ"], ["BracketLeft", "`"]]))).toBeUndefined();
  });
  it("Einstellung wird gespeichert wie die übrigen Editor-Einstellungen", () => {
    expect(parseEditorPrefs(null).keyboardLayout).toBe("auto");
    expect(parseEditorPrefs(JSON.stringify({ keyboardLayout: "de" })).keyboardLayout).toBe("de");
    expect(parseEditorPrefs(JSON.stringify({ keyboardLayout: "klingonisch" })).keyboardLayout).toBe("auto");
  });
});

describe("Ereignis → Befehl je Layout (Welle 17.5)", () => {
  it("deutsch: ⌘Ä/⌘Ö ordnen an, ⌥⌘Ä/⌥⌘Ö (Mac-Sonderzeichen) nach der Lage", () => {
    setShortcutLayout({ id: "de" });
    expect(commandFor(key("ä", "Quote", MOD), ALL)).toBe("arrange.forward");
    expect(commandFor(key("ö", "Semicolon", MOD), ALL)).toBe("arrange.backward");
    expect(commandFor(key("æ", "Quote", { ...MOD, altKey: true }), ALL)).toBe("arrange.front");
    expect(commandFor(key("œ", "Semicolon", { ...MOD, altKey: true }), ALL)).toBe("arrange.back");
    // ⌘+ (Taste rechts neben Ü) zoomt, ⌘- verkleinert, ⌘# zeigt die Kürzel
    expect(commandFor(key("+", "BracketRight", MOD), ALL)).toBe("view.zoomIn");
    expect(commandFor(key("+", "BracketRight"), ALL)).toBe("view.zoomIn");
    expect(commandFor(key("-", "Slash", MOD), ALL)).toBe("view.zoomOut");
    expect(commandFor(key("#", "Backslash", MOD), ALL)).toBe("view.shortcuts");
    expect(commandFor(key("#", "Backslash"), ALL)).toBe("view.cursorChat");
    expect(commandFor(key("'", "Backslash", { shiftKey: true }), ALL)).toBe("style.removeStroke");
    expect(commandFor(key("‘", "Backslash", { altKey: true }), ALL)).toBe("style.removeFill");
    expect(commandFor(key("ß", "Minus", MOD), ALL)).toBe("view.hideUi");
    expect(commandFor(key("Ü", "BracketLeft", { shiftKey: true }), ALL)).toBe("view.pixelGrid");
    // ⇧⌘7 bleibt die Liste, nicht „/“
    expect(commandFor(key("/", "Digit7", { ...MOD, shiftKey: true }), ALL)).toBe("text.listOrdered");
    // Schriftgröße ⌘< / ⇧⌘<
    expect(commandFor(key("<", "IntlBackslash", MOD), ALL)).toBe("text.sizeDown");
    expect(commandFor(key(">", "IntlBackslash", { ...MOD, shiftKey: true }), ALL)).toBe("text.sizeUp");
  });
  it("deutsch: Buchstaben nach Zeichen, mit ⌥ nach der Lage im Layout", () => {
    setShortcutLayout({ id: "de" });
    expect(commandFor(key("z", "KeyY", MOD), ALL)).toBe("edit.undo");
    expect(commandFor(key("Z", "KeyY", { ...MOD, shiftKey: true }), ALL)).toBe("edit.redo");
    // ⌥Y-Taste (Lage KeyZ) ist „y“ – kein Befehl; ⌥⌘Z wäre die Lage KeyY
    expect(commandFor(key("Ω", "KeyY", { altKey: true, ...MOD }), ["view.outline", "edit.undo"])).toBeUndefined();
    expect(commandFor(key("å", "KeyA", { altKey: true }), ALL)).toBe("align.left");
  });
  it("US: die bisherigen Tasten", () => {
    setShortcutLayout({ id: "us" });
    expect(commandFor(key("]", "BracketRight", MOD), ALL)).toBe("arrange.forward");
    expect(commandFor(key("“", "BracketLeft", { ...MOD, altKey: true }), ALL)).toBe("arrange.back");
    expect(commandFor(key("=", "Equal", MOD), ALL)).toBe("view.zoomIn");
    expect(commandFor(key("+", "Equal", { ...MOD, shiftKey: true }), ALL)).toBe("view.zoomIn");
    expect(commandFor(key("-", "Minus", MOD), ALL)).toBe("view.zoomOut");
    expect(commandFor(key("/", "Slash", MOD), ALL)).toBe("view.shortcuts");
    expect(commandFor(key("/", "Slash"), ALL)).toBe("view.cursorChat");
    expect(commandFor(key("?", "Slash", { shiftKey: true }), ALL)).toBe("style.removeStroke");
    expect(commandFor(key("÷", "Slash", { altKey: true }), ALL)).toBe("style.removeFill");
    expect(commandFor(key("\\", "Backslash", MOD), ALL)).toBe("view.hideUi");
    expect(commandFor(key("\"", "Quote", { shiftKey: true }), ALL)).toBe("view.pixelGrid");
    // ⌘Ä tut auf US nichts
    expect(commandFor(key("ä", "Quote", MOD), ["arrange.forward"])).toBeUndefined();
  });
  it("Anzeige zeigt die Taste des Layouts", () => {
    setShortcutLayout({ id: "de" });
    expect(shortcutLabel("arrange.forward")).toBe(`${M}Ä`);
    expect(formatBinding("Mod+=")).toBe(`${M}+`);
    expect(shortcutLabel("view.shortcuts")).toBe(`${M}#`);
    // ß nicht zu „SS“ vergrößern (sonst „⌘SS“ im Menü „Ansicht“)
    expect(shortcutLabel("view.hideUi")).toBe(`${M}ß`);
    setShortcutLayout({ id: "us" });
    expect(shortcutLabel("arrange.forward")).toBe(`${M}]`);
  });
  it("eigene Kürzel bleiben wörtlich und haben Vorrang", () => {
    setShortcutLayout({ id: "de" });
    // eigene Belegung mit „]“ (z. B. mit US-Tastatur aufgenommen) zählt wörtlich, nicht als Ä
    setShortcutOverrides({ "arrange.forward": ["Mod+]"] });
    expect(matches(key("]", "BracketRight", MOD), "arrange.forward")).toBe(true);
    expect(matches(key("ä", "Quote", MOD), "arrange.forward")).toBe(false);
    expect(shortcutLabel("arrange.forward")).toBe(`${M}]`);
    // eigenes ⌘Ä für „Komponente erstellen“ schlägt den Standard ⌘Ä (Eine Ebene nach vorn)
    setShortcutOverrides({ "component.create": ["Mod+ä"] });
    expect(commandFor(key("ä", "Quote", MOD), ALL)).toBe("component.create");
    expect(matches(key("ä", "Quote", MOD), "arrange.forward")).toBe(false);
  });
  it("ohne Layout (nicht erkannt) bleibt die bisherige Zuordnung", () => {
    expect(matches(key("–", "Slash", { altKey: true }), "style.removeFill")).toBe(true);
    expect(matches(key("]", "BracketRight", MOD), "arrange.forward")).toBe(true);
    expect(shortcutLabel("arrange.forward")).toBe(`${M}]`);
  });
});
