import { describe, expect, it } from "vitest";
import type { Node, ResolvedNode } from "@moqli/model";
import { focusScene, type Hit, type PageScene } from "../src/scene.ts";
import { focusOrder } from "../src/FocusBar.tsx";
import type { DevItem } from "../src/api.ts";

const r = (address: string, children: ResolvedNode[] = []): ResolvedNode => ({ address, node: { id: address } as Node, children } as unknown as ResolvedNode);
const hit = (res: ResolvedNode, depth: number, top: string, x: number): Hit =>
  ({ address: res.address, node: res.node, parent: undefined, resolved: res, world: [1, 0, 0, 1, x, 0], bounds: { x, y: 0, w: 10, h: 10 }, depth, topAddress: top });

function scene(): PageScene {
  const b = r("b"), c = r("i;c");
  const a = r("a", [b, r("i", [c])]);
  const z = r("z");
  const hits = [hit(a, 0, "a", 0), hit(b, 1, "a", 1), hit(a.children[1]!, 1, "a", 2), hit(c, 2, "a", 3), hit(z, 0, "z", 50)];
  const pic = (top: string) => ({ picture: {} as never, bounds: { x: 0, y: 0, w: 10, h: 10 }, top });
  return { pictures: [pic("a"), pic("z")], hits, byAddress: new Map(hits.map((h) => [h.address, h])), bounds: { x: 0, y: 0, w: 60, h: 10 }, dispose: () => {} };
}

describe("Fokusansicht", () => {
  it("oberster Frame: nur sein Bild und seine Treffer", () => {
    const f = focusScene(scene(), "a")!;
    expect(f.pictures.map((p) => p.top)).toEqual(["a"]);
    expect(f.pictures[0]!.clip).toBeUndefined();
    expect(f.hits.map((h) => h.address)).toEqual(["a", "b", "i", "i;c"]);
    expect(f.bounds).toEqual({ x: 0, y: 0, w: 10, h: 10 });
  });

  it("verschachtelte Ebene: Bild beschnitten, Tiefen ab der Ebene", () => {
    const f = focusScene(scene(), "i")!;
    expect(f.pictures[0]!.clip).toEqual({ x: 2, y: 0, w: 10, h: 10 });
    expect(f.hits.map((h) => [h.address, h.depth, h.topAddress])).toEqual([["i", 0, "i"], ["i;c", 1, "i"]]);
    expect(focusScene(scene(), "fehlt")).toBeUndefined();
  });

  it("Vor/Zurück: markierte Ebenen nach Seite und Name, die aktuelle immer dabei", () => {
    const item = (nodeId: string, name: string, pageName: string, status: DevItem["status"]) => ({ nodeId, name, pageName, status } as DevItem);
    const list = [item("1", "Zahlung", "B", "ready"), item("2", "Anmelden", "A", "done"), item("3", "Profil", "A", null), item("4", "Start", "A", "in_progress")];
    expect(focusOrder(list, "1").map((i) => i.nodeId)).toEqual(["2", "4", "1"]);
    expect(focusOrder(list, "3").map((i) => i.nodeId)).toEqual(["2", "3", "4", "1"]);
  });
});
