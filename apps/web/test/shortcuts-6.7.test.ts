import { describe, expect, it } from "vitest";
import { COMMANDS, conflictsOf, IS_MAC, matches } from "../src/shortcuts.ts";

// Mod = ⌘ auf dem Mac, sonst Strg; Ctrl = ⌃ bzw. Strg
const MOD = IS_MAC ? { metaKey: true } : { ctrlKey: true };

const key = (k: string, code: string, mods: Partial<Pick<KeyboardEvent, "ctrlKey" | "metaKey" | "altKey" | "shiftKey">> = {}) =>
  ({ key: k, code, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...mods }) as KeyboardEvent;

describe("Kürzelkonflikte (Welle 6.7)", () => {
  it("Mod+Shift+K platziert ein Bild, der KI-Chat liegt auf Ctrl+Alt+K", () => {
    expect(matches(key("K", "KeyK", { ...MOD, shiftKey: true }), "insert.image")).toBe(true);
    expect(matches(key("K", "KeyK", { ...MOD, shiftKey: true }), "edit.aiChat")).toBe(false);
    expect(matches(key("k", "KeyK", { ctrlKey: true, altKey: true }), "edit.aiChat")).toBe(true);
  });
  it("Mod+Plus/Minus/0 zoomen die Fläche (auch „+“ über Umschalt der deutschen Tastatur)", () => {
    expect(matches(key("+", "BracketRight", { ...MOD }), "view.zoomIn")).toBe(true);
    expect(matches(key("=", "Equal", { ...MOD }), "view.zoomIn")).toBe(true);
    expect(matches(key("-", "Slash", { ...MOD }), "view.zoomOut")).toBe(true);
    expect(matches(key("0", "Digit0", { ...MOD }), "view.zoom100")).toBe(true);
  });
  it("deutsche Tastatur: ⌘− (Taste an der Lage von „/“) öffnet nicht die Kürzelübersicht", () => {
    expect(matches(key("-", "Slash", { ...MOD }), "view.shortcuts")).toBe(false);
    expect(matches(key("-", "Slash", { ...MOD }), "view.zoomOut")).toBe(true);
  });
  it("Verteilen wie in Figma mit Ctrl+Alt+H/V, die alten Kürzel gelten weiter", () => {
    expect(matches(key("h", "KeyH", { ctrlKey: true, altKey: true }), "align.horizontal")).toBe(true);
    expect(matches(key("v", "KeyV", { ctrlKey: true, altKey: true }), "align.vertical")).toBe(true);
    expect(matches(key("H", "KeyH", { altKey: true, shiftKey: true }), "align.horizontal")).toBe(true);
  });
  it("keine Standardbelegung ist doppelt vergeben", () => {
    const dupes = COMMANDS.flatMap((c) => c.keys.flatMap((b) => conflictsOf(c.id, b).map((o) => `${c.id} ↔ ${o.id} (${b})`)));
    expect(dupes).toEqual([]);
  });
});
