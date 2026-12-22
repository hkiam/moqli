import { describe, expect, it } from "vitest";
import { between, betweenN } from "../src/index.ts";

describe("Bruchindex", () => {
  it("liefert Schlüssel echt zwischen den Grenzen", () => {
    const cases: [string | null, string | null][] = [[null, null], ["a", null], [null, "a"], ["a", "b"], ["a", "a!"], ["~", null], ["~~~", null], ["!", "\""], ["Ab", "Ac"], ["\u0001", "\u0003"], ["a", "a\u0001"], ["ÿ", "Ā"]];
    for (const [a, b] of cases) {
      const k = between(a, b);
      if (a !== null) expect(k > a, `${JSON.stringify(a)} < ${JSON.stringify(k)}`).toBe(true);
      if (b !== null) expect(k < b, `${JSON.stringify(k)} < ${JSON.stringify(b)}`).toBe(true);
    }
  });

  it("hält wiederholtes Einfügen an derselben Stelle aus", () => {
    let lo: string | null = null, hi: string | null = "U";
    for (let i = 0; i < 500; i++) {
      const k = between(lo, hi);
      if (lo) expect(k > lo).toBe(true);
      expect(k < hi!).toBe(true);
      if (i % 2) lo = k; else hi = k;
    }
    const seq = betweenN("a", "b", 100);
    expect([...seq].sort()).toEqual(seq);
    expect(between("a", "b").length).toBeLessThan(4);
  });
});
