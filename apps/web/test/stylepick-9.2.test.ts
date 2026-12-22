import { describe, expect, it } from "vitest";
import { textStyleChange } from "../src/stylepick.ts";

describe("Textstil anwenden (Welle 9.2)", () => {
  const text = { fontFamily: "Inter", fontStyle: "Bold", fontSize: 20, textAlign: "center" as const, lineHeight: { value: 0, unit: "auto" as const }, letterSpacing: { value: 0, unit: "px" as const } };
  it("nimmt Schreibung und Dekoration ausdrücklich mit, Ausrichtung nicht", () => {
    const c = textStyleChange({ id: "s", name: "S", type: "text", text });
    expect(c.style).not.toHaveProperty("textAlign");
    expect("textCase" in c.style! && c.style.textCase === undefined).toBe(true);
    expect(c.block).toBeUndefined();
  });
  it("setzt den Absatzabstand nur, wenn der Stil ihn hat", () => {
    expect(textStyleChange({ id: "s", name: "S", type: "text", text, paragraphSpacing: 10 }).block).toEqual({ paragraphSpacing: 10 });
    expect(textStyleChange({ id: "s", name: "S", type: "paint" })).toEqual({});
  });
});
