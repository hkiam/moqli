import { describe, expect, it } from "vitest";
import { formatGamepadBinding, gamepadBinding, gamepadIndexOf, isGamepadBinding, newlyPressed } from "../src/index.ts";

const pad = (index: number, pressed: number[]) => ({ index, buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: pressed.includes(i) })) });

describe("Gamepad-Auslöser", () => {
  it("Belegungen erkennen und lesbar machen", () => {
    expect(gamepadBinding("A")).toBe("Gamepad:A");
    expect(gamepadIndexOf("Gamepad:Up")).toBe(12);
    expect(gamepadIndexOf("Gamepad:Z")).toBeUndefined();
    expect(isGamepadBinding("ArrowRight")).toBe(false);
    expect(formatGamepadBinding("Gamepad:RB")).toBe("Gamepad Schulter rechts");
    expect(formatGamepadBinding("Shift+a")).toBeUndefined();
  });
  it("meldet nur neu gedrückte Tasten, je Gamepad", () => {
    const prev = new Map<number, boolean[]>();
    expect(newlyPressed([pad(0, [0]), null], prev)).toEqual(["Gamepad:A"]);
    // gehalten → nichts; dazu Steuerkreuz rechts
    expect(newlyPressed([pad(0, [0, 15])], prev)).toEqual(["Gamepad:Right"]);
    // zweites Gamepad unabhängig
    expect(newlyPressed([pad(0, [0, 15]), pad(1, [0])], prev)).toEqual(["Gamepad:A"]);
    // loslassen und erneut drücken
    expect(newlyPressed([pad(0, [])], prev)).toEqual([]);
    expect(newlyPressed([pad(0, [0])], prev)).toEqual(["Gamepad:A"]);
  });
});
