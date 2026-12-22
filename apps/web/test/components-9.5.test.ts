import { describe, expect, it } from "vitest";
import { buildChildIndex, resolveTree, type Matrix, type MoqliDocument, type Node, type ResolvedNode } from "@moqli/model";
import { slotLocal, slotTargetAt, slotWouldRecurse, type SlotHit } from "../src/slotdrop.ts";
import { variantHandlePos } from "../src/VariantAddHandle.tsx";
import { COMMANDS } from "../src/shortcuts.ts";

const node = (id: string, type: Node["type"], parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 100, y: 100 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
}) as Node;

// Karte mit Slot „Inhalt“, App Shell mit verschachtelter Karte und eigenem Slot; Bildschirm mit Instanzen
const kit = (): MoqliDocument => ({
  modelVersion: 5, name: "", rootId: "0:0", paths: {}, variables: {}, variableCollections: {}, assets: {},
  nodes: Object.fromEntries([
    node("0:0", "document", null), node("0:1", "page", "0:0"),
    node("card", "component", "0:1", { name: "Karte", size: { x: 200, y: 200 }, componentProps: [{ id: "s1", name: "Inhalt", type: "slot", default: "" }] }),
    node("card-c", "frame", "card", { name: "Inhalt", propRefs: { slot: "s1" }, size: { x: 180, y: 140 }, transform: [1, 0, 0, 1, 10, 50] }),
    node("shell", "component", "0:1", { name: "Shell", position: "b", size: { x: 600, y: 400 }, transform: [1, 0, 0, 1, 1000, 0], componentProps: [{ id: "s2", name: "Haupt", type: "slot", default: "" }] }),
    node("shell-card", "instance", "shell", { name: "Karte", component: { componentId: "card", overrides: [] }, size: { x: 200, y: 200 } }),
    node("shell-main", "frame", "shell", { name: "Haupt", position: "b", propRefs: { slot: "s2" }, size: { x: 380, y: 400 }, transform: [1, 0, 0, 1, 220, 0] }),
    node("screen", "frame", "0:1", { name: "Screen", position: "c", size: { x: 1000, y: 1000 }, transform: [1, 0, 0, 1, 0, 1000] }),
    node("i1", "instance", "screen", { name: "Karte", component: { componentId: "card", overrides: [] }, size: { x: 200, y: 200 }, transform: [1, 0, 0, 1, 100, 100] }),
    node("i2", "instance", "screen", { name: "Shell", position: "b", component: { componentId: "shell", overrides: [] }, size: { x: 600, y: 400 }, transform: [1, 0, 0, 1, 300, 300] }),
  ].map((n) => [n.id, n])),
});

/** Treffer wie in der Szene: Seitenlage aus den Matrizen, Tiefe = Verschachtelung */
function hitsOf(doc: MoqliDocument): SlotHit[] {
  const out: SlotHit[] = [];
  const mul = (a: Matrix, b: Matrix): Matrix => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
  const walk = (r: ResolvedNode, parent: Matrix, depth: number) => {
    const world = mul(parent, r.node.transform);
    out.push({ address: r.address, node: r.node, world, bounds: { x: world[4], y: world[5], w: r.node.size.x, h: r.node.size.y }, depth });
    for (const c of r.children) walk(c, world, depth + 1);
  };
  walk(resolveTree(doc, "screen")!, [1, 0, 0, 1, 0, 0], 0);
  return out;
}

describe("Slot durch Ziehen befüllen", () => {
  it("findet den Slot einer Instanz unter dem Punkt", () => {
    const d = kit();
    const t = slotTargetAt(d, hitsOf(d), 150, 1200, buildChildIndex(d));
    expect(t).toMatchObject({ instanceId: "i1", key: "s1", name: "Inhalt", address: "i1;card-c", bounds: { x: 110, y: 1150, w: 180, h: 140 } });
    // neben dem Slot (Kopf der Karte): kein Slot
    expect(slotTargetAt(d, hitsOf(d), 150, 1110)).toBeUndefined();
  });

  it("Slot einer verschachtelten Instanz als „pfad|slot“, eigener Slot der äußeren Instanz direkt", () => {
    const d = kit();
    const hits = hitsOf(d);
    expect(slotTargetAt(d, hits, 350, 1400)).toMatchObject({ instanceId: "i2", key: "shell-card|s1", address: "i2;shell-card/card-c" });
    expect(slotTargetAt(d, hits, 700, 1400)).toMatchObject({ instanceId: "i2", key: "s2", address: "i2;shell-main" });
  });

  it("die gezogene Instanz selbst ist kein Ziel; keine Instanz der eigenen Komponente in den Slot", () => {
    const d = kit();
    expect(slotTargetAt(d, hitsOf(d), 150, 1200, undefined, new Set(["i1"]))).toBeUndefined();
    const t = slotTargetAt(d, hitsOf(d), 150, 1200)!;
    expect(slotWouldRecurse(d, t, "card")).toBe(true);
    expect(slotWouldRecurse(d, t, "shell")).toBe(false);
    const inner = slotTargetAt(d, hitsOf(d), 350, 1400)!;
    // Slot der Karte in der Shell: eine Shell darin enthielte sich selbst, eine Karte nicht
    expect(slotWouldRecurse(d, inner, "shell")).toBe(true);
    expect(slotWouldRecurse(d, inner, "card")).toBe(false);
    expect(slotWouldRecurse(d, slotTargetAt(d, hitsOf(d), 700, 1400)!, "shell")).toBe(true);
  });

  it("Lage im Slot zählt vom Slot-Rahmen", () => {
    expect(slotLocal({ world: [1, 0, 0, 1, 110, 1150] }, [1, 0, 0, 1, 130, 1160])).toEqual([1, 0, 0, 1, 20, 10]);
    expect(slotLocal({ world: [2, 0, 0, 2, 100, 100] }, [1, 0, 0, 1, 120, 140])).toEqual([0.5, 0, 0, 0.5, 10, 20]);
  });
});

describe("„+“-Griff am Komponentenset", () => {
  it("sitzt mittig unter dem Set, Abstand unabhängig vom Zoom", () => {
    expect(variantHandlePos({ x: 100, y: 50, w: 200, h: 100 }, { x: 0, y: 0, zoom: 1 })).toEqual({ x: 200, y: 184 });
    expect(variantHandlePos({ x: 100, y: 50, w: 200, h: 100 }, { x: 100, y: 50, zoom: 2 })).toEqual({ x: 200, y: 234 });
  });
});

describe("Befehl „Mehrere Komponenten erstellen“", () => {
  it("steht im Befehlsverzeichnis unter Komponenten", () => {
    expect(COMMANDS.find((c) => c.id === "component.createMultiple")).toMatchObject({ label: "Mehrere Komponenten erstellen", group: "Komponenten" });
  });
});
