import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { commitNumInput, parseNumExpr, scrubFactor, type NumExpr } from "../src/numexpr.ts";
import { beginEditStep } from "../src/textundo.ts";

/** Wert einer Eingabe bei bisherigem Wert `old` (undefined = ungültig) */
const ev = (s: string, old = 100, suffix?: string) => {
  const e: NumExpr | undefined = parseNumExpr(s, { suffix });
  return e && (e.kind === "abs" ? e.value : e.apply(old));
};
const kind = (s: string) => parseNumExpr(s)?.kind;

describe("Rechenausdrücke in Zahlenfeldern", () => {
  it("absolute Zahlen und Ausdrücke", () => {
    expect(ev("42")).toBe(42);
    expect(ev("100+16")).toBe(116);
    expect(ev("100 - 8")).toBe(92);
    expect(ev("  12 * 3 ")).toBe(36);
    expect(ev("10/4")).toBe(2.5);
    expect(kind("100+16")).toBe("abs");
  });

  it("Punkt vor Strich und Klammern", () => {
    expect(ev("2+3*4")).toBe(14);
    expect(ev("(2+3)*4")).toBe(20);
    expect(ev("100-(10+6)*2")).toBe(68);
    expect(ev("((1+1))*(2)")).toBe(4);
    expect(ev("10-2-3")).toBe(5);
    expect(ev("100/5/2")).toBe(10);
  });

  it("Komma als Dezimalzeichen, Gleitkomma-Rauschen entfernt", () => {
    expect(ev("1,5")).toBe(1.5);
    expect(ev("0,1+0,2")).toBe(0.3);
    expect(ev(".5")).toBe(0.5);
    expect(ev("2.")).toBe(2);
    expect(ev("*1,5", 10)).toBe(15);
  });

  it("relativ zum bisherigen Wert: führender Operator", () => {
    expect(ev("+16", 100)).toBe(116);
    expect(ev("*2", 100)).toBe(200);
    expect(ev("/2", 100)).toBe(50);
    expect(ev("×3", 10)).toBe(30);
    expect(ev("÷4", 10)).toBe(2.5);
    expect(ev("+(4+4)*2", 100)).toBe(116);
    expect(kind("+16")).toBe("rel");
    expect(kind("*2")).toBe("rel");
  });

  it("führendes Minus ist absolut wie in Figma; abziehen mit -= oder +-", () => {
    expect(kind("-8")).toBe("abs");
    expect(ev("-8", 100)).toBe(-8);
    expect(ev("-8+20", 100)).toBe(12);
    expect(ev("-(2+3)", 100)).toBe(-5);
    expect(ev("-=8", 100)).toBe(92);
    expect(ev("- = 8", 100)).toBe(92);
    expect(ev("+-8", 100)).toBe(92);
    expect(ev("+=16", 100)).toBe(116);
    expect(ev("*=2", 100)).toBe(200);
    expect(ev("/=4", 100)).toBe(25);
  });

  it("Einheit des Felds (%, °) hinter Zahlen", () => {
    expect(ev("50%", 0, "%")).toBe(50);
    expect(ev("+10 %", 40, "%")).toBe(50);
    expect(ev("25%+25%", 0, "%")).toBe(50);
    expect(ev("45°", 0, "°")).toBe(45);
    // ohne Prozent-Feld ist „%“ ungültig
    expect(ev("50%")).toBeUndefined();
    // Einheit nur hinter Zahlen
    expect(ev("%50", 0, "%")).toBeUndefined();
  });

  it("ungültige Eingaben", () => {
    for (const s of ["", "   ", "abc", "1+", "*", "+", "(1+2", "1+2)", "2**3", "1,5,3", "1.000,5", "4/0", "/0", "1 2", "=5", "Infinity", "NaN", "1e3", "-=", "2(3)"]) {
      expect(parseNumExpr(s), s).toBeUndefined();
    }
  });
});

describe("Übernehmen im Feld (commitNumInput)", () => {
  it("klemmt auf Min/Max", () => {
    expect(commitNumInput("150", { value: 50, min: 0, max: 100 })).toEqual({ kind: "set", value: 100 });
    expect(commitNumInput("-8", { value: 50, min: 0 })).toEqual({ kind: "set", value: 0 });
    expect(commitNumInput("*3", { value: 50, max: 100 })).toEqual({ kind: "set", value: 100 });
    expect(commitNumInput("-=60", { value: 50, min: 1 })).toEqual({ kind: "set", value: 1 });
  });

  it("ungültig oder unverändert setzt den alten Wert zurück", () => {
    expect(commitNumInput("abc", { value: 50 })).toEqual({ kind: "reset" });
    expect(commitNumInput("40+10", { value: 50 })).toEqual({ kind: "reset" });
    expect(commitNumInput("150", { value: 100, max: 100 })).toEqual({ kind: "reset" });
  });

  it("gemischt: leer bleibt leer, absolut setzt alle gleich", () => {
    expect(commitNumInput("", { value: 0, mixed: true })).toEqual({ kind: "none" });
    expect(commitNumInput("20", { value: 20, mixed: true })).toEqual({ kind: "set", value: 20 });
    expect(commitNumInput("-8", { value: 20, mixed: true })).toEqual({ kind: "set", value: -8 });
  });

  it("gemischt: relativ gilt je Ebene mit ihrem eigenen Wert, geklemmt", () => {
    // wie onApplyAll: jede Ebene bekommt fn(ihr Wert)
    const widths = [10, 50, 95];
    const apply = (raw: string, min?: number, max?: number) => {
      const r = commitNumInput(raw, { value: widths[0]!, mixed: true, min, max });
      if (r.kind !== "each") throw new Error(`erwartet je Ebene, war ${r.kind}`);
      return widths.map(r.fn);
    };
    expect(apply("+16")).toEqual([26, 66, 111]);
    expect(apply("*2")).toEqual([20, 100, 190]);
    expect(apply("/2")).toEqual([5, 25, 47.5]);
    expect(apply("-=20", 1)).toEqual([1, 30, 75]);
    expect(apply("+10", undefined, 100)).toEqual([20, 60, 100]);
  });

  it("nicht gemischt: relativ rechnet mit dem gezeigten Wert", () => {
    expect(commitNumInput("+16", { value: 100 })).toEqual({ kind: "set", value: 116 });
    expect(commitNumInput("/2", { value: 100 })).toEqual({ kind: "set", value: 50 });
  });
});

describe("Ziehen am Feldnamen", () => {
  it("Faktor: 1 je Pixel, ⇧ × 10, ⌥ × 0,1", () => {
    expect(scrubFactor({ shiftKey: false, altKey: false })).toBe(1);
    expect(scrubFactor({ shiftKey: true, altKey: false })).toBe(10);
    expect(scrubFactor({ shiftKey: false, altKey: true })).toBe(0.1);
  });

  it("ein Zug ist ein Rückgängig-Schritt, auch wenn dazwischen stopCapturing gerufen wird", () => {
    const doc = new Y.Doc();
    const m = doc.getMap<number>("nodes");
    const undo = new Y.UndoManager([m], { trackedOrigins: new Set(["local"]), captureTimeout: 400 });
    const set = (k: string, v: number) => doc.transact(() => m.set(k, v), "local");
    set("a", 1); set("b", 2); undo.stopCapturing();
    const step = beginEditStep(undo, { hold: true });
    // wie onApplyAll je Bild: stopCapturing, alle Ebenen, stopCapturing
    for (let i = 1; i <= 5; i++) { undo.stopCapturing(); set("a", 1 + i); set("b", 2 + i); undo.stopCapturing(); }
    step.end();
    expect(undo.undoStack.length).toBe(2);
    // stopCapturing wirkt danach wieder
    expect(Object.prototype.hasOwnProperty.call(undo, "stopCapturing")).toBe(false);
    undo.undo();
    expect([m.get("a"), m.get("b")]).toEqual([1, 2]);
  });
});
