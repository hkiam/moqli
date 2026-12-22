/** Rückgängig innerhalb der Textbearbeitung: Tippschritte statt Buchstaben (wie Figma) */
import { describe, expect, it } from "vitest";
import { TextHistory, type TextSnap } from "../src/texthistory.ts";

/** tippt `text` Zeichen für Zeichen ab `start` (ms), je 50 ms */
function type(h: TextHistory, cur: TextSnap, text: string, start: number): TextSnap {
  let s = cur;
  [...text].forEach((ch, i) => {
    const at = s.sel[0];
    const value = s.value.slice(0, at) + ch + s.value.slice(s.sel[1]);
    h.change(s, value, start + i * 50);
    s = { value, sel: [at + 1, at + 1] };
    h.settle(at + 1);
  });
  return s;
}

describe("TextHistory", () => {
  it("Schritte nach Pause, Markierung ersetzt ist eigener Schritt; Wiederherstellen", () => {
    const h = new TextHistory(1000);
    let s: TextSnap = { value: "Hallo", sel: [0, 5] };
    s = type(h, s, "Erster Teil", 0);
    s = type(h, s, " und zweiter", 3000);
    expect(s.value).toBe("Erster Teil und zweiter");
    const u1 = h.undo(s)!;
    expect(u1.value).toBe("Erster Teil");
    const u2 = h.undo(u1)!;
    expect(u2).toEqual({ value: "Hallo", sel: [0, 5] });
    expect(h.undo(u2)).toBeUndefined();
    const r1 = h.redo(u2)!;
    expect(r1.value).toBe("Erster Teil");
    expect(h.redo(r1)!.value).toBe("Erster Teil und zweiter");
  });

  it("Löschen nach Schreiben und Cursorsprung beginnen neue Schritte; neue Eingabe verwirft das Wiederherstellen", () => {
    const h = new TextHistory(1000);
    let s: TextSnap = { value: "", sel: [0, 0] };
    h.settle(0);
    s = type(h, s, "abc", 0);
    // Rücktaste
    h.change(s, "ab", 200); s = { value: "ab", sel: [2, 2] }; h.settle(2);
    // Sprung an den Anfang, dort schreiben
    s = { ...s, sel: [0, 0] };
    s = type(h, s, "X", 300);
    expect(s.value).toBe("Xab");
    expect(h.undo(s)!.value).toBe("ab");
    const back = h.undo({ value: "ab", sel: [0, 0] })!;
    expect(back.value).toBe("abc");
    h.change(back, "abcd", 400);
    expect(h.redo({ value: "abcd", sel: [4, 4] })).toBeUndefined();
  });
});
