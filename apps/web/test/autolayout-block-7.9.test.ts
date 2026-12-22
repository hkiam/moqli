import { describe, expect, it } from "vitest";
import type { AutoLayout } from "@moqli/model";
import { addLimit, advancedDeviations, applyGap, LIMITS_OF, parseGapInput } from "../src/LayoutSection.tsx";

const al = (p: Partial<AutoLayout> = {}): AutoLayout => ({
  direction: "horizontal", spacing: 8, padding: { top: 0, right: 0, bottom: 0, left: 0 },
  primaryAlign: "center", counterAlign: "start", primarySizing: "hug", counterSizing: "hug", wrap: false, ...p,
});

describe("„Auto“ im Abstandsfeld (Welle 7.9)", () => {
  it("deutet „Auto“, Zahlen und Rechenausdrücke", () => {
    expect(parseGapInput("Auto", 8)).toEqual({ kind: "auto" });
    expect(parseGapInput("  auto ", 8)).toEqual({ kind: "auto" });
    expect(parseGapInput("12", 8)).toEqual({ kind: "fixed", value: 12 });
    expect(parseGapInput("+4", 8)).toEqual({ kind: "fixed", value: 12 });
    expect(parseGapInput("10/3", 8)).toEqual({ kind: "fixed", value: 3.33 });
    expect(parseGapInput("-4", 8)).toEqual({ kind: "fixed", value: -4 });
    expect(parseGapInput("", 8)).toBeUndefined();
    expect(parseGapInput("autox", 8)).toBeUndefined();
  });

  it("Auto setzt space-between, eine Zahl stellt wieder auf festen Abstand", () => {
    expect(applyGap(al(), { kind: "auto" })).toEqual({ primaryAlign: "space-between" });
    expect(applyGap(al({ primaryAlign: "space-between" }), { kind: "auto" })).toEqual({});
    expect(applyGap(al({ primaryAlign: "space-between" }), { kind: "fixed", value: 16 })).toEqual({ spacing: 16, primaryAlign: "start" });
    // gleicher Wert wie gespeichert: trotzdem zurück auf fest
    expect(applyGap(al({ primaryAlign: "space-between" }), { kind: "fixed", value: 8 })).toEqual({ primaryAlign: "start" });
    // fester Abstand behält die Ausrichtung
    expect(applyGap(al(), { kind: "fixed", value: 20 })).toEqual({ spacing: 20 });
    expect(applyGap(al(), { kind: "fixed", value: 8 })).toEqual({});
  });
});

describe("Kennzeichnung „Erweitert weicht ab“ (Welle 7.9)", () => {
  it("Standard: nichts markiert", () => {
    expect(advancedDeviations({ autoLayout: al() })).toEqual([]);
    expect(advancedDeviations({})).toEqual([]);
  });

  it("nennt jede abweichende Einstellung", () => {
    expect(advancedDeviations({ autoLayout: al({ counterAlign: "baseline" }) })).toEqual(["Text an Basislinie"]);
    expect(advancedDeviations({ autoLayout: al({ strokesIncluded: true, reverseZIndex: true }) })).toEqual(["Konturen zählen", "Erstes oben"]);
    expect(advancedDeviations({ styleRefs: { grid: "s1" } })).toEqual(["Rasterstil"]);
  });
});

describe("Welle 7.9: Grenzen über das Größenmenü", () => {
  it("neue Grenze startet bei der aktuellen Größe und verschiebt sie nicht", () => {
    expect(addLimit(undefined, "maxWidth", { x: 653.191, y: 10 })).toEqual({ maxWidth: 653.2 });
    expect(addLimit({ maxWidth: 800 }, "minHeight", { x: 1, y: 261.149 })).toEqual({ maxWidth: 800, minHeight: 261.14 });
  });
  it("jede Achse bietet ihre beiden Grenzen an", () => {
    expect(LIMITS_OF.x.map(([k]) => k)).toEqual(["minWidth", "maxWidth"]);
    expect(LIMITS_OF.y.map(([k]) => k)).toEqual(["minHeight", "maxHeight"]);
  });
});
