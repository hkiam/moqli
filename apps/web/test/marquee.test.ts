import { describe, expect, it } from "vitest";
import type { Node } from "@moqli/model";
import { marqueeSelection, startsMarquee } from "../src/marquee.ts";
import type { Hit } from "../src/scene.ts";

const n = (id: string, type: Node["type"] = "rectangle", extra: Partial<Node> = {}) => ({ id, type, name: id, locked: false, ...extra }) as Node;
const hit = (address: string, depth: number, bounds: Hit["bounds"], node: Node, parent?: Node): Hit =>
  ({ address, node, parent, depth, bounds, topAddress: address, world: [1, 0, 0, 1, 0, 0], resolved: {} as Hit["resolved"] });

const F = n("F", "frame"), E = n("E", "frame"), C = n("C", "component");
const hits: Hit[] = [
  hit("F", 0, { x: 0, y: 0, w: 400, h: 400 }, F),
  hit("a", 1, { x: 20, y: 20, w: 50, h: 50 }, n("a"), F),
  hit("b", 1, { x: 300, y: 300, w: 50, h: 50 }, n("b"), F),
  hit("l", 1, { x: 100, y: 20, w: 50, h: 50 }, n("l", "rectangle", { locked: true }), F),
  hit("a1", 2, { x: 25, y: 25, w: 10, h: 10 }, n("a1"), n("a")),
  hit("E", 0, { x: 500, y: 0, w: 100, h: 100 }, E),
  hit("C", 0, { x: 700, y: 0, w: 100, h: 100 }, C),
  hit("c1", 1, { x: 710, y: 10, w: 10, h: 10 }, n("c1"), C),
];

describe("Auswahlrahmen (Welle 6.2)", () => {
  it("beginnt auf dem Hintergrund nicht gewählter oberster Frames mit Inhalt", () => {
    expect(startsMarquee(hits[0]!, hits, [])).toBe(true);
    expect(startsMarquee(hits[0]!, hits, ["F"])).toBe(false); // gewählt: Ziehen verschiebt
    expect(startsMarquee(hits[5]!, hits, [])).toBe(false); // leerer Frame
    expect(startsMarquee(hits[6]!, hits, [])).toBe(false); // Komponente verschiebt als Ganzes
    expect(startsMarquee(hits[1]!, hits, [])).toBe(false); // keine oberste Ebene
  });
  it("im Frame: berührte direkte Kinder, gesperrte nicht", () => {
    expect(marqueeSelection(hits, { x: 10, y: 10, w: 150, h: 20 }, "F")).toEqual(["a"]);
    expect(marqueeSelection(hits, { x: 60, y: 60, w: 260, h: 260 }, "F")).toEqual(["a", "b"]);
  });
  it("auf der freien Fläche: ganz umschlossene oberste Ebenen, angeschnittene Frames liefern berührte Kinder", () => {
    expect(marqueeSelection(hits, { x: 490, y: -10, w: 400, h: 200 })).toEqual(["E", "C"]);
    expect(marqueeSelection(hits, { x: 250, y: 250, w: 400, h: 400 })).toEqual(["b"]);
  });
});
