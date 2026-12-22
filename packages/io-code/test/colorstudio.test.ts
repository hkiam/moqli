import { describe, expect, it } from "vitest";
import type { MoqliDocument } from "@moqli/model";
import { colorTokens, contrastMatrix, fromOklch, gamutOf, harmony, hexOf, parseHex, scaleVariables, suggestFix, toOklch, tokenRole, tonalScale } from "../src/index.ts";

const hex = (s: string) => parseHex(s)!;

describe("Farbstudio", () => {
  it("rechnet sRGB ↔ OKLCH (Referenzwerte nach CSS Color 4)", () => {
    const red = toOklch(hex("#ff0000"));
    expect(red.l).toBeCloseTo(0.628, 2);
    expect(red.c).toBeCloseTo(0.2577, 2);
    expect(red.h).toBeCloseTo(29.23, 0);
    expect(toOklch(hex("#ffffff"))).toMatchObject({ c: 0 });
    expect(toOklch(hex("#ffffff")).l).toBeCloseTo(1, 3);
    for (const h of ["#3366cc", "#0b7a3e", "#f4c430", "#7f7f7f"]) expect(hexOf(fromOklch(toOklch(hex(h))))).toBe(h);
  });

  it("prüft den Gamut und bildet nach sRGB ab", () => {
    expect(gamutOf(toOklch(hex("#00ff00")))).toBe("srgb");
    expect(gamutOf({ l: 0.7, c: 0.25, h: 145 })).toBe("p3");
    expect(gamutOf({ l: 0.7, c: 0.4, h: 145 })).toBe("outside");
    const m = fromOklch({ l: 0.7, c: 0.4, h: 145 });
    expect(gamutOf(toOklch(m))).toBe("srgb");
    expect(toOklch(m).h).toBeCloseTo(145, -1);
  });

  it("erzeugt Harmonien und Tonleitern", () => {
    expect(harmony({ l: 0.6, c: 0.1, h: 300 }, "triadic").map((o) => Math.round(o.h))).toEqual([60, 180]);
    const scale = tonalScale(hex("#3366cc"));
    expect(scale.map((s) => s.step)).toEqual([50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950]);
    const base = scale.find((s) => s.base)!;
    expect(base.hex).toBe("#3366cc");
    // Helligkeit fällt streng von 50 nach 950
    for (let i = 1; i < scale.length; i++) expect(scale[i]!.oklch.l).toBeLessThan(scale[i - 1]!.oklch.l);
    expect(scale[0]!.onBlack).toBeGreaterThan(15);
    expect(scale.at(-1)!.onWhite).toBeGreaterThan(10);
  });

  it("Kontrastmatrix mit Rollen und Korrekturvorschlag", () => {
    const doc = {
      variableCollections: { c: { id: "c", name: "Semantik", modes: [{ id: "h", name: "Hell" }, { id: "d", name: "Dunkel" }], defaultModeId: "h" } },
      variables: {
        t: { id: "t", name: "text/muted", collectionId: "c", type: "color", valuesByMode: { h: hex("#9a9a9a"), d: hex("#bbbbbb") } },
        s: { id: "s", name: "bg/surface", collectionId: "c", type: "color", valuesByMode: { h: hex("#ffffff"), d: hex("#111111") } },
        k: { id: "k", name: "text/strong", collectionId: "c", type: "color", valuesByMode: { h: { alias: "x" }, d: hex("#ffffff") } },
        x: { id: "x", name: "grau/900", collectionId: "c", type: "color", valuesByMode: { h: hex("#222222"), d: hex("#222222") } },
      },
    } as unknown as MoqliDocument;
    const light = colorTokens(doc, "c", "h");
    expect(light.find((t) => t.id === "k")!.color).toMatchObject({ r: 0x22 / 255 });
    const m = contrastMatrix(light);
    const muted = m.find((p) => p.fg === "t" && p.bg === "s")!;
    expect(muted.level).toBe("fail");
    expect(muted.ratio).toBeCloseTo(2.8, 1);
    expect(tokenRole("text/muted")).toBe("fg");
    expect(tokenRole("bg/surface")).toBe("bg");
    const fix = suggestFix(light.find((t) => t.id === "t")!, light.find((t) => t.id === "s")!, light);
    expect(fix.adjusted!.ratio).toBeGreaterThanOrEqual(4.5);
    expect(fix.adjusted!.ratio).toBeLessThan(5);
    expect(fix.alternatives.map((a) => a.name)).toContain("grau/900");
    expect(contrastMatrix(colorTokens(doc, "c", "d")).find((p) => p.fg === "t" && p.bg === "s")!.level).toBe("AAA");
  });

  it("legt Tonleitern als Variablen an, im Dunkel-Mode gespiegelt", () => {
    const doc = { variables: {}, variableCollections: { c: { id: "c", name: "Farben", modes: [{ id: "h", name: "Hell" }, { id: "d", name: "Dark" }] } } } as unknown as MoqliDocument;
    let n = 0;
    const scale = tonalScale(hex("#3366cc"));
    const r = scaleVariables(doc, scale, "blau", { collectionId: "c" }, () => String(++n));
    const vars = Object.values(r.variables);
    expect(vars.map((v) => v.name)).toContain("blau/950");
    const v50 = vars.find((v) => v.name === "blau/50")!;
    expect(hexOf(v50.valuesByMode["h"] as never)).toBe(scale[0]!.hex);
    expect(hexOf(v50.valuesByMode["d"] as never)).toBe(scale.at(-1)!.hex);
    expect(r.collection).toBeUndefined();
    const fresh = scaleVariables(doc, scale, "blau", { newCollection: "Primitives" }, () => String(++n));
    expect(fresh.collection).toMatchObject({ name: "Primitives", modes: [{ name: "Standard" }] });
  });
});
