import { describe, expect, it } from "vitest";
import { applyPlan, planOps, resolveTree, type MoqliDocument, type Node, type Op } from "../src/index.ts";

// Innenabstand als Kurzform (padding, paddingTop …) und Beschneiden (clipsContent) in Instanzen

const base = (id: string, type: Node["type"], parentId: string | null, position = "a", extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 100, y: 40 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const al = { direction: "vertical" as const, spacing: 8, padding: { top: 10, right: 10, bottom: 10, left: 10 }, primaryAlign: "start" as const, counterAlign: "start" as const, primarySizing: "fixed" as const, counterSizing: "fixed" as const, wrap: false };
const doc = (): MoqliDocument => ({
  modelVersion: 1, name: "", rootId: "0:0", paths: {}, assets: {}, variables: {}, variableCollections: {}, styles: {},
  nodes: {
    "0:0": base("0:0", "document", null), "0:1": base("0:1", "page", "0:0"),
    box: base("box", "frame", "0:1", "a", { name: "Box", autoLayout: al }),
    plain: base("plain", "frame", "0:1", "b", { name: "Plain" }),
    bar: base("bar", "component", "0:1", "c", { name: "Bar", clipsContent: true, size: { x: 200, y: 48 } }),
    inner: base("inner", "frame", "bar", "a", { name: "Inner", clipsContent: true }),
    screen: base("screen", "frame", "0:1", "d", { name: "Screen", size: { x: 400, y: 300 } }),
  },
});
let n = 0;
const newId = () => `n${++n}`;
const run = (d: MoqliDocument, ops: Op[]) => applyPlan(d, planOps(d, ops, { newId }));

describe("Innenabstand als Kurzform", () => {
  it("padding als Zahl setzt alle Seiten", () => {
    const d = run(doc(), [{ op: "update", id: "box", props: { padding: 0 } }]);
    expect(d.nodes["box"]!.autoLayout!.padding).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
  });

  it("padding als Objekt und Einzelwerte; Einzelwerte gehen vor", () => {
    const d = run(doc(), [{ op: "update", id: "box", props: { padding: { top: 4, bottom: 6 }, paddingTop: 2, paddingLeft: 12 } }]);
    expect(d.nodes["box"]!.autoLayout!.padding).toEqual({ top: 2, right: 10, bottom: 6, left: 12 });
  });

  it("Kurzform zusammen mit autoLayout", () => {
    const d = run(doc(), [{ op: "update", id: "plain", props: { autoLayout: { direction: "horizontal" }, padding: 16 } }]);
    expect(d.nodes["plain"]!.autoLayout).toMatchObject({ direction: "horizontal", padding: { top: 16, right: 16, bottom: 16, left: 16 } });
  });

  it("ohne Auto-Layout gibt es eine Meldung statt stillem Ignorieren", () => {
    expect(() => planOps(doc(), [{ op: "update", id: "plain", props: { padding: 8 } }], { newId })).toThrow(/Auto-Layout/);
    expect(() => planOps(doc(), [{ op: "update", id: "box", props: { padding: -1 } }], { newId })).toThrow(/Zahl ab 0/);
  });

  it("unbekannte Felder werden gemeldet", () => {
    expect(() => planOps(doc(), [{ op: "update", id: "box", props: { gap: 4 } as never }], { newId })).toThrow(/Unbekannte Eigenschaft gap/);
  });
});

describe("Beschneiden in Instanzen", () => {
  it("clipsContent an Ebenen in Instanzen und an der Instanz selbst", () => {
    let d = run(doc(), [{ op: "instance", ref: "i", component: "bar", parent: "screen" }]);
    const id = Object.values(d.nodes).find((x) => x.type === "instance")!.id;
    d = run(d, [{ op: "update", id, props: { clipsContent: false, layers: { Inner: { clipsContent: false } } } }]);
    expect(d.nodes[id]!.clipsContent).toBe(false);
    expect(d.nodes[id]!.component!.overrides).toEqual([{ path: ["inner"], props: { clipsContent: false } }]);
    const tree = resolveTree(d, id)!;
    expect(tree.children[0]!.node.clipsContent).toBe(false);
    // über die Adresse „Instanz;Pfad“ wieder einschalten
    d = run(d, [{ op: "update", id: `${id};inner`, props: { clipsContent: true } }]);
    expect(resolveTree(d, id)!.children[0]!.node.clipsContent).toBe(true);
  });
});
