import { describe, expect, it } from "vitest";
import { clampWidth, LEFT_PANEL, RIGHT_PANEL } from "../src/panelsize.tsx";

describe("Breite der Seitenleisten", () => {
  it("hält Grenzen und Platz für die Fläche ein", () => {
    expect(clampWidth(LEFT_PANEL, 100)).toBe(200);
    expect(clampWidth(LEFT_PANEL, 900)).toBe(560);
    expect(clampWidth(LEFT_PANEL, 333.4)).toBe(333);
    // wenig Platz: höchstens so viel, aber nie unter das Minimum
    expect(clampWidth(RIGHT_PANEL, 600, 400)).toBe(400);
    expect(clampWidth(RIGHT_PANEL, 600, 100)).toBe(280);
    expect(clampWidth(LEFT_PANEL, Number.NaN)).toBe(260);
  });
});
