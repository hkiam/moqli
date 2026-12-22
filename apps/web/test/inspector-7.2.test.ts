import { describe, expect, it, vi } from "vitest";
import type React from "react";
import { blendLabel } from "../src/PaintEditor.tsx";
import { fieldUndoCommand, stopInspectorKeys } from "../src/PropertiesEditor.tsx";

const key = (k: string, mods: { meta?: boolean; ctrl?: boolean; alt?: boolean; shift?: boolean }, inField: boolean, code?: string) => {
  const stopPropagation = vi.fn();
  const target = { closest: (sel: string) => (inField && sel.includes("input") ? {} : null) };
  stopInspectorKeys({ key: k, code, metaKey: !!mods.meta, ctrlKey: !!mods.ctrl, altKey: !!mods.alt, shiftKey: !!mods.shift, target, stopPropagation } as unknown as React.KeyboardEvent);
  return stopPropagation.mock.calls.length > 0;
};

describe("Welle 7.2: Tasten im Inspektor", () => {
  it("⌘Z, ⇧⌘Z und ⌃Y auf Knöpfen erreichen die Fläche (Rückgängig/Wiederholen)", () => {
    expect(key("z", { meta: true }, false)).toBe(false);
    expect(key("Z", { meta: true, shift: true }, false)).toBe(false);
    expect(key("y", { ctrl: true }, false)).toBe(false);
  });
  it("in Eingabefeldern bleibt ⌘Z beim Feld (Text-Rückgängig)", () => {
    expect(key("z", { meta: true }, true)).toBe(true);
  });
  it("Buchstaben-Kürzel auf Knöpfen erreichen die Fläche (⇧A nach Klick auf einen Inspektor-Knopf)", () => {
    expect(key("v", {}, false)).toBe(false);
    expect(key("A", { shift: true }, false)).toBe(false);
    expect(key("c", { meta: true }, false)).toBe(false);
    expect(key("@", { alt: true }, false, "KeyL")).toBe(false);
  });
  it("in Feldern bleiben Buchstaben beim Feld", () => {
    expect(key("v", {}, true)).toBe(true);
  });
  it("Bedientasten von Knöpfen bleiben im Inspektor", () => {
    for (const k of ["Enter", " ", "ArrowDown", "Tab", "Escape", "Delete", "Backspace"]) expect(key(k, {}, false)).toBe(true);
  });
});

describe("Welle 7.2: Mischmodus-Menü", () => {
  it("benennt Modi auf Deutsch, Durchreichen eigens", () => {
    expect(blendLabel("normal")).toBe("Normal");
    expect(blendLabel("pass-through")).toBe("Durchreichen");
    expect(blendLabel("multiply")).not.toBe("multiply");
  });
});

describe("Welle 7.2: ⌘Z in Feldern", () => {
  const ev = (key: string, m: { meta?: boolean; shift?: boolean; alt?: boolean } = {}) => ({ key, metaKey: !!m.meta, ctrlKey: false, altKey: !!m.alt, shiftKey: !!m.shift });
  it("unverändertes Feld: ⌘Z und ⇧⌘Z gelten dem Dokument", () => {
    expect(fieldUndoCommand(ev("z", { meta: true }), false)).toBe("edit.undo");
    expect(fieldUndoCommand(ev("Z", { meta: true, shift: true }), false)).toBe("edit.redo");
  });
  it("nach dem Tippen bleibt Rückgängig beim Feld", () => {
    expect(fieldUndoCommand(ev("z", { meta: true }), true)).toBeUndefined();
  });
  it("andere Tasten sind kein Rückgängig", () => {
    expect(fieldUndoCommand(ev("z"), false)).toBeUndefined();
    expect(fieldUndoCommand(ev("z", { meta: true, alt: true }), false)).toBeUndefined();
  });
});

describe("Kopfzeile der Füllung", () => {
  it("nennt Verläufe auf Deutsch", async () => {
    const { paintLabel } = await import("../src/Fold.tsx");
    const g = (type: string) => paintLabel({ type, stops: [], transform: [1, 0, 0, 1, 0, 0], opacity: 1, visible: true, blendMode: "normal" } as never);
    expect(g("linear-gradient")).toBe("Linearer Verlauf");
    expect(g("angular-gradient")).toBe("Winkelverlauf");
  });
});

describe("Kopfzeile der Füllung: oberste Füllung, Hex", () => {
  it("nennt Farben als Hex mit Deckkraft", async () => {
    const { paintLabel } = await import("../src/Fold.tsx");
    expect(paintLabel({ type: "solid", color: { r: 0, g: 0, b: 0, a: 1 }, opacity: 0.2, visible: true, blendMode: "normal" })).toBe("#000000 20 %");
    expect(paintLabel({ type: "solid", color: { r: 1, g: 1, b: 1, a: 1 }, opacity: 1, visible: true, blendMode: "normal" })).toBe("#ffffff");
  });
});
