import { describe, expect, it } from "vitest";
import type { Node } from "@moqli/model";
import { generateFrameOps } from "../src/ai.ts";

const node = (id: string, x: number, y: number, w: number, h: number, visible = true) =>
  ({ id, visible, transform: [1, 0, 0, 1, x, y], size: { x: w, y: h } }) as unknown as Node;

describe("generateFrameOps", () => {
  it("legt den Frame rechts neben den sichtbaren Inhalt, oben bündig", () => {
    const children = new Map([["p", [node("a", 0, 40, 300, 200), node("b", 500, 10, 200, 100), node("c", 5000, 0, 10, 10, false)]]]);
    const [op] = generateFrameOps(children, "p", "Login mit E-Mail, Passwort und Anmelde-Button");
    expect(op).toMatchObject({ op: "create", type: "frame", parent: "p", ref: "frame" });
    if (op?.op !== "create") throw new Error("create erwartet");
    expect(op.props).toMatchObject({ x: 820, y: 10, width: 400, height: 560 });
    expect(op.props?.name).toBe("Login mit E-Mail, Passwort und Anmelde-…");
    expect(op.props?.autoLayout).toMatchObject({ direction: "vertical", primarySizing: "hug" });
  });

  it("leere Seite: Ursprung, Name aus kurzer Anweisung", () => {
    const [op] = generateFrameOps(new Map(), "p", "  Login  ");
    if (op?.op !== "create") throw new Error("create erwartet");
    expect(op.props).toMatchObject({ x: 0, y: 0, name: "Login" });
  });
});
