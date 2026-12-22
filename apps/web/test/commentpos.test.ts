import { describe, expect, it } from "vitest";
import { anchorOffset, isAnchored, pinPosition, type Box, type Point } from "../src/commentpos.ts";

const frames = new Map<string, Box>([["f", { x: 100, y: 50, w: 400, h: 300 }]]);
const boundsOf = (a: string) => frames.get(a);

describe("Kommentar-Pins am Knoten", () => {
  it("berechnet den Versatz zum getroffenen Rahmen", () => {
    expect(anchorOffset(130, 70, frames.get("f"))).toEqual({ offsetX: 30, offsetY: 20 });
    expect(anchorOffset(130, 70, undefined)).toBeUndefined();
  });

  it("verankerter Pin wandert mit dem Frame", () => {
    const c = { id: "c1", x: 130, y: 70, nodeAddress: "f", offsetX: 30, offsetY: 20 };
    expect(pinPosition(c, boundsOf)).toEqual({ x: 130, y: 70 });
    // Frame verschoben: Pin folgt, die gespeicherte Absolutposition spielt keine Rolle
    const moved = (a: string) => (a === "f" ? { x: 400, y: 250, w: 400, h: 300 } : undefined);
    expect(pinPosition(c, moved)).toEqual({ x: 430, y: 270 });
  });

  it("Altkommentare ohne Versatz bleiben absolut", () => {
    const c = { id: "c2", x: 10, y: 20, nodeAddress: "f", offsetX: null, offsetY: null };
    expect(isAnchored(c)).toBe(false);
    expect(pinPosition(c, boundsOf)).toEqual({ x: 10, y: 20 });
    expect(pinPosition({ x: 10, y: 20, nodeAddress: "f" }, boundsOf)).toEqual({ x: 10, y: 20 });
  });

  it("gelöschte Ebene: zuletzt bekannte Lage, sonst gespeicherte Position", () => {
    const c = { id: "c3", x: 130, y: 70, nodeAddress: "f", offsetX: 30, offsetY: 20 };
    const last = new Map<string, Point>();
    pinPosition(c, () => ({ x: 600, y: 600, w: 10, h: 10 }), last);
    expect(pinPosition(c, () => undefined, last)).toEqual({ x: 630, y: 620 });
    expect(pinPosition(c, () => undefined)).toEqual({ x: 130, y: 70 });
  });

  it("ohne Position und Ebene kein Pin", () => {
    expect(pinPosition({ x: null, y: null, nodeAddress: null }, boundsOf)).toBeUndefined();
  });
});
