/**
 * Schnelle Pfade für große Dateien verhalten sich wie die bisherigen:
 * - planOps führt den Kindindex je Befehl nach, statt ihn neu zu bauen
 * - resolveTree/materializeTree mit abgewandelter Wurzel statt kopierter Knotentabelle (Instanz-Layout)
 */
import { describe, expect, it } from "vitest";
import { applyPlan, buildChildIndex, layoutInstance, materializeTree, planOps, resolveTree, type Node } from "../src/index.ts";
import { bigDocument } from "./perf/bigdoc.ts";

describe("Große Dateien: schnelle Pfade", () => {
  const { doc, ids } = bigDocument({ target: 3000, pages: 2, screensPerPage: 3 });
  const children = buildChildIndex(doc);

  it("planOps: spätere Befehle sehen Ebenen und Reihenfolge früherer (Index nachgeführt)", () => {
    let k = 0;
    const scr = ids.screens[0]!;
    const plan = planOps(doc, [
      { op: "create", ref: "a", type: "frame", parent: scr, index: 0, props: { name: "A" } },
      { op: "create", ref: "b", type: "frame", parent: scr, index: 0, props: { name: "B" } },
      { op: "create", ref: "c", type: "frame", parent: "$a", props: { name: "C" } },
      { op: "create", ref: "d", type: "frame", parent: scr, index: 1, props: { name: "D" } },
      { op: "delete", id: `${scr}-o0` },
      { op: "create", ref: "e", type: "text", parent: scr, index: 0, props: { name: "E" } },
    ] as never, { newId: () => `new${++k}` });
    const after = applyPlan(doc, plan);
    const names = buildChildIndex(after).get(scr)!.map((n) => n.name);
    expect(names.slice(0, 4)).toEqual(["E", "B", "D", "A"]);
    expect(buildChildIndex(after).get(plan.refs["a"]!)!.map((n) => n.name)).toEqual(["C"]);
    expect(after.nodes[`${scr}-o0`]).toBeUndefined();
  });

  it("resolveTree/materializeTree mit abgewandelter Wurzel = mit kopierter Knotentabelle", () => {
    const inst = doc.nodes[ids.shellInstances[0]!]!;
    const bare: Node = { ...inst, derived: undefined, name: "abgewandelt" };
    const copied = { ...doc, nodes: { ...doc.nodes, [inst.id]: bare } };
    expect(resolveTree(doc, inst.id, { children, includeHidden: true, root: bare })).toEqual(resolveTree(copied, inst.id, { children, includeHidden: true }));
    expect(materializeTree(doc, inst.id, { children, root: bare })).toEqual(materializeTree(copied, inst.id, { children }));
  });

  it("layoutInstance liefert für alle Shell-Instanzen ein Ergebnis ohne das Dokument zu ändern", () => {
    const before = JSON.stringify(doc);
    for (const id of ids.shellInstances) expect(typeof layoutInstance(doc, id, children)).toBe("object");
    expect(JSON.stringify(doc)).toBe(before);
  });
});
