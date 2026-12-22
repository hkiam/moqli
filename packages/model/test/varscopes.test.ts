import { describe, expect, it } from "vitest";
import { fillScopeOf, normalizeScopes, suggestCodeSyntax, variableInScope, type Variable } from "../src/index.ts";

const v = (scopes?: Variable["scopes"], name = "Color/Primary Base", type: Variable["type"] = "color"): Variable =>
  ({ id: "v", name, type, collectionId: "c", valuesByMode: {}, ...(scopes ? { scopes } : {}) });

describe("Variablen: Scopes und Code-Syntax", () => {
  it("prüft Scopes inkl. Gruppen", () => {
    expect(variableInScope(v(), "TEXT_FILL")).toBe(true);
    expect(variableInScope(v([]), "TEXT_FILL")).toBe(false);
    expect(variableInScope(v(["ALL_FILLS"]), "FRAME_FILL")).toBe(true);
    expect(variableInScope(v(["ALL_FILLS"]), "STROKE_COLOR")).toBe(false);
    expect(variableInScope(v(["TEXT_FILL"]), "SHAPE_FILL")).toBe(false);
    expect(fillScopeOf({ type: "text" })).toBe("TEXT_FILL");
    expect(fillScopeOf({ type: "instance" })).toBe("FRAME_FILL");
    expect(fillScopeOf({ type: "ellipse" })).toBe("SHAPE_FILL");
  });
  it("normalisiert Figma-Scopes", () => {
    expect(normalizeScopes(["ALL_SCOPES"])).toBeUndefined();
    expect(normalizeScopes(["STROKE"])).toEqual(["STROKE_COLOR"]);
    expect(normalizeScopes(["ALL_FILLS", "TEXT_FILL"])).toEqual(["ALL_FILLS"]);
    expect(normalizeScopes([])).toEqual([]);
  });
  it("schlägt Code-Syntax vor", () => {
    expect(suggestCodeSyntax(v())).toEqual({ WEB: "var(--color-primary-base)", ANDROID: "@color/color_primary_base", iOS: "Color.colorPrimaryBase" });
    expect(suggestCodeSyntax(v(undefined, "spacing/4", "number"))).toMatchObject({ WEB: "var(--spacing-4)", ANDROID: "@dimen/spacing_4" });
  });
});
