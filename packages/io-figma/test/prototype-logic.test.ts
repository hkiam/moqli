import { describe, expect, it } from "vitest";
import { effectsOf, fontVariationsOf, prototypeOf, type VarRefs } from "../src/import.ts";

const refs: VarRefs = {
  variable: (a) => (a?.guid ? `${a.guid.sessionID}:${a.guid.localID}` : undefined),
  collection: (c) => (c?.guid ? `${c.guid.sessionID}:${c.guid.localID}` : undefined),
};
const g = (l: number) => ({ sessionID: 5, localID: l });

describe("Figma-Prototyp: Variablen, Bedingungen, Modes, Federn", () => {
  it("übernimmt Variable setzen mit Ausdruck, Bedingungen, Modewechsel, Feder und Scrollverhalten", () => {
    const p = prototypeOf({
      scrollBehavior: "FIXED_WHEN_CHILD_OF_SCROLLING_FRAME",
      prototypeInteractions: [{
        event: { interactionType: "ON_CLICK" },
        actions: [
          { connectionType: "SET_VARIABLE", targetVariable: { id: { guid: g(1) } }, targetVariableData: { dataType: "EXPRESSION", value: { expressionValue: { expressionFunction: "ADDITION", expressionArguments: [{ dataType: "ALIAS", value: { alias: { guid: g(1) } } }, { dataType: "FLOAT", value: { floatValue: 1 } }] } } } },
          { connectionType: "CONDITIONAL", conditionalActions: [
            { condition: { dataType: "EXPRESSION", value: { expressionValue: { expressionFunction: "GREATER_THAN", expressionArguments: [{ dataType: "ALIAS", value: { alias: { guid: g(1) } } }, { dataType: "FLOAT", value: { floatValue: 3 } }] } } },
              actions: [{ connectionType: "INTERNAL_NODE", navigationType: "NAVIGATE", transitionNodeID: g(9), transitionType: "SMART_ANIMATE", transitionDuration: 0.5, easingType: "SPRING_PRESET_TWO" }] },
            { actions: [{ connectionType: "SET_VARIABLE_MODE", targetVariableSetID: { guid: g(20) }, targetVariableModeID: g(21) }] },
          ] },
        ],
      }],
    }, refs)!;
    expect(p.scrollBehavior).toBe("fixed");
    const [set, cond] = p.interactions![0]!.actions;
    expect(set).toEqual({ type: "set-variable", variableId: "5:1", value: { op: "+", args: [{ var: "5:1" }, { lit: 1 }] } });
    expect(cond!.type).toBe("conditional");
    expect(cond!.branches![0]!.condition).toEqual({ op: ">", args: [{ var: "5:1" }, { lit: 3 }] });
    expect(cond!.branches![0]!.actions[0]).toMatchObject({ type: "navigate", target: "5:9", transition: { type: "smart-animate", spring: { stiffness: 600, damping: 15 } } });
    expect(cond!.branches![1]).toEqual({ actions: [{ type: "set-mode", collectionId: "5:20", modeId: "5:21" }] });
  });
});

describe("Figma-Prototyp: Tastenauslöser", () => {
  it("übernimmt die Taste samt Modifikatoren", () => {
    const p = prototypeOf({
      prototypeInteractions: [{
        event: { interactionType: "ON_KEY_DOWN", keyTrigger: { keyCodes: [16, 39] } },
        actions: [{ connectionType: "INTERNAL_NODE", navigationType: "NAVIGATE", transitionNodeID: g(9) }],
      }],
    }, refs)!;
    expect(p.interactions![0]).toMatchObject({ trigger: "key", key: "Shift+ArrowRight" });
  });

  it("übernimmt Lage, Hintergrund und Klick außerhalb eines Overlays", () => {
    const p = prototypeOf({
      overlayPositionType: "BOTTOM_CENTER", overlayBackgroundInteraction: "NONE",
      overlayBackgroundAppearance: { backgroundType: "SOLID_COLOR", backgroundColor: { r: 1, g: 1, b: 1, a: 0.5 } },
    }, refs)!;
    expect(p.overlay).toEqual({ position: "bottom-center", background: { r: 1, g: 1, b: 1, a: 0.5 }, closeOnOutside: false });
    expect(prototypeOf({ overlayPositionType: "CENTER", overlayBackgroundAppearance: { backgroundType: "SOLID_COLOR", backgroundColor: { r: 0, g: 0, b: 0, a: 0.4 } } }, refs)).toBeUndefined();
  });
});

describe("Achsen variabler Schriften", () => {
  it("liest Figmas fontVariations mit Tags als Zahl oder Text", () => {
    const wdth = (0x77 << 24 | 0x64 << 16 | 0x74 << 8 | 0x68) >>> 0;
    expect(fontVariationsOf({ fontVariations: [{ axisTag: wdth, axisName: "Width", value: 85 }, { axisTag: "opsz", value: 24 }] })).toEqual({ wdth: 85, opsz: 24 });
    expect(fontVariationsOf({ fontVariations: [] })).toBeUndefined();
  });
});

describe("Effekte aus Figma", () => {
  it("Rauschen, Glas und progressive Unschärfe", () => {
    const warnings: string[] = [];
    const fx = effectsOf([
      { type: "BACKGROUND_BLUR", radius: 20, blurOpType: "PROGRESSIVE", startRadius: 4, startOffset: { x: 0.5, y: 0.1 }, endOffset: { x: 0.5, y: 0.9 } },
      { type: "FOREGROUND_BLUR", radius: 8 },
      { type: "NOISE", noiseType: "DUOTONE", color: { r: 0, g: 0, b: 0, a: 0.5 }, secondaryColor: { r: 1, g: 1, b: 1, a: 0.25 }, noiseSize: { x: 2, y: 2 }, density: 0.3, seed: 7 },
      { type: "GLASS", radius: 6, refractionIntensity: 0.4, refractionRadius: 18, chromaticAberration: 0.2, specularAngle: 30, specularIntensity: 0.7, visible: false },
      { type: "REPEAT" },
    ], warnings);
    expect(fx[0]).toEqual({ type: "background-blur", radius: 20, visible: true, progressive: { startRadius: 4, start: { x: 0.5, y: 0.1 }, end: { x: 0.5, y: 0.9 } } });
    expect(fx[1]).toEqual({ type: "layer-blur", radius: 8, visible: true });
    expect(fx[2]).toEqual({ type: "noise", noise: "duo", color: { r: 0, g: 0, b: 0, a: 0.5 }, secondaryColor: { r: 1, g: 1, b: 1, a: 0.25 }, size: 2, density: 0.3, opacity: 1, visible: true, seed: 7 });
    expect(fx[3]).toEqual({ type: "glass", frost: 6, refraction: 0.4, depth: 18, dispersion: 0.2, lightAngle: 30, lightIntensity: 0.7, visible: false });
    expect(fx).toHaveLength(4);
    expect(warnings).toEqual(["Effekt REPEAT nicht unterstützt"]);
  });

  it("übernimmt Variablen an Schatten und Unschärfe (Welle 7.3)", () => {
    const alias = (k: string) => ({ value: { alias: { guid: k } } });
    // lokale Variablen werden zu IDs, fehlende Bibliotheksvariablen bleiben nur bei Farben als ext:-Verweis
    const variable = (a: { guid?: string } | undefined) => (a?.guid === "fehlt" ? "ext:fehlt" : a?.guid);
    const fx = effectsOf([
      { type: "DROP_SHADOW", color: { r: 0, g: 0, b: 0, a: 0.2 }, offset: { x: 0, y: 2 }, radius: 4, spread: 0, colorVar: alias("farbe"), radiusVar: alias("blur"), yVar: alias("fehlt") },
      { type: "FOREGROUND_BLUR", radius: 8, radiusVar: alias("blur") },
      { type: "INNER_SHADOW", color: { r: 0, g: 0, b: 0, a: 0.2 }, colorVar: alias("fehlt") },
    ], [], () => {}, variable as never);
    expect(fx[0]).toMatchObject({ bindings: { color: "farbe", radius: "blur" } });
    expect((fx[0] as { bindings: object }).bindings).not.toHaveProperty("offsetY");
    expect(fx[1]).toMatchObject({ bindings: { radius: "blur" } });
    expect(fx[2]).toMatchObject({ bindings: { color: "ext:fehlt" } });
    // ohne Auflöser (z. B. Penpot) keine Bindungen
    expect(effectsOf([{ type: "FOREGROUND_BLUR", radius: 8, radiusVar: alias("blur") }])[0]).not.toHaveProperty("bindings");
  });
});
