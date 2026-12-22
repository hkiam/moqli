/**
 * followChangedComponents über einen Instanz-Index und ohne Kopie der Knotentabelle (docs/19, Phase 4): gleiches
 * Ergebnis wie bisher für direkte Instanzen; verschachtelte Instanzen (Knopf in einer Karte) ziehen jetzt die Instanzen
 * der umgebenden Komponente mit – wie im Editor. Mit lazyDocumentOfYDoc als „nachher“ wird nichts voll umgewandelt.
 */
import { describe, expect, it } from "vitest";
import {
  buildChildIndex, childIndexOfYDoc, followChangedComponents, followComponent, fromYDoc, fromYDocCalls, instanceIndexOfYDoc, layoutInstance,
  lazyDocumentOfYDoc, toYDoc, type MoqliDocument, type Node, type NodeId,
} from "../src/index.ts";

const base = (id: string, type: Node["type"], parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 100, y: 40 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const at = (x: number, y: number): Node["transform"] => [1, 0, 0, 1, x, y];
const hug = (pad: number) => ({ direction: "horizontal" as const, spacing: 0, padding: { top: 4, right: pad, bottom: 4, left: pad }, primaryAlign: "start" as const, counterAlign: "center" as const, primarySizing: "hug" as const, counterSizing: "hug" as const, wrap: false });
const red = [{ type: "solid", color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: "normal" }] as Node["fills"];

/** Knopf (Auto Layout) mit Fläche; Karte enthält eine Knopf-Instanz; auf der Seite Knöpfe und eine Karte */
const before = (): MoqliDocument => ({
  modelVersion: 1, name: "", rootId: "0:0", paths: {}, assets: {}, variables: {}, variableCollections: {}, styles: {},
  nodes: {
    "0:0": base("0:0", "document", null, "!"), "0:1": base("0:1", "page", "0:0", "a"),
    btn: base("btn", "component", "0:1", "a", { name: "Knopf", size: { x: 48, y: 28 }, autoLayout: hug(8) }),
    dot: base("dot", "rectangle", "btn", "a", { size: { x: 32, y: 20 }, transform: at(8, 4) }),
    card: base("card", "component", "0:1", "b", { name: "Karte", size: { x: 56, y: 36 }, autoLayout: hug(4) }),
    cb: base("cb", "instance", "card", "a", { size: { x: 48, y: 28 }, transform: at(4, 4), autoLayout: hug(8), component: { componentId: "btn", overrides: [] } }),
    screen: base("screen", "frame", "0:1", "c", { size: { x: 400, y: 300 } }),
    i1: base("i1", "instance", "screen", "a", { size: { x: 48, y: 28 }, autoLayout: hug(8), component: { componentId: "btn", overrides: [] } }),
    i2: base("i2", "instance", "screen", "b", { size: { x: 48, y: 28 }, autoLayout: hug(8), opacity: 0.5, component: { componentId: "btn", overrides: [] } }),
    ci: base("ci", "instance", "screen", "c", { size: { x: 56, y: 36 }, transform: at(0, 100), autoLayout: hug(4), component: { componentId: "card", overrides: [] } }),
  },
});
/** neue Version des Knopfs: rot, mehr Innenabstand */
const after = (b: MoqliDocument): MoqliDocument => ({ ...b, nodes: { ...b.nodes, btn: { ...b.nodes["btn"]!, fills: red, autoLayout: hug(20), size: { x: 72, y: 28 } } } });

/** bisherige Umsetzung (Stand vor Phase 4) als Vergleich: alle Knoten durchsuchen, Knotentabelle kopieren, nur direkte Instanzen */
function followOld(b: MoqliDocument, a: MoqliDocument, componentIds: Iterable<NodeId>): Record<NodeId, Partial<Node>> {
  const ids = new Set(componentIds);
  const out: Record<NodeId, Partial<Node>> = {};
  if (!ids.size) return out;
  const insts = Object.values(a.nodes).filter((n) => n.type === "instance" && n.component && ids.has(n.component.componentId));
  if (!insts.length) return out;
  const nodes = { ...a.nodes };
  for (const inst of insts) {
    const cid = inst.component!.componentId;
    const old = b.nodes[cid], comp = a.nodes[cid];
    if (!old || !comp) continue;
    const p = followComponent(inst, old, comp);
    if (Object.keys(p).length) { out[inst.id] = p; nodes[inst.id] = { ...inst, ...p }; }
  }
  const work = { ...a, nodes };
  const index = buildChildIndex(work);
  for (const inst of insts) for (const [k, c] of Object.entries(layoutInstance(work, inst.id, index))) out[k] = { ...out[k], ...c };
  return out;
}

describe("Instanzen folgen ersetzten Komponenten (Index statt Vollsuche)", () => {
  it("direkte Instanzen: gleiches Ergebnis wie die bisherige Umsetzung", () => {
    const b = before();
    const a = after(b);
    const old = followOld(b, a, ["btn"]);
    const now = followChangedComponents(b, a, ["btn"]);
    for (const id of ["i1", "i2", "cb"]) expect(now[id], id).toEqual(old[id]);
    expect(now["i1"]).toMatchObject({ fills: red, size: { x: 72, y: 28 }, autoLayout: hug(20) });
    expect(now["i2"]!.opacity).toBeUndefined(); // eigene Änderung bleibt
    expect(followChangedComponents(b, a, [])).toEqual({});
    // ohne verschachtelte Instanzen (Karte entfernt) ist das Ergebnis identisch
    const flat = (d: MoqliDocument) => { const nodes = { ...d.nodes }; delete nodes["card"]; delete nodes["cb"]; delete nodes["ci"]; return { ...d, nodes }; };
    expect(followChangedComponents(flat(b), flat(a), ["btn"])).toEqual(followOld(flat(b), flat(a), ["btn"]));
  });

  it("verschachtelt: die Karte mit dem Knopf wächst mit (wie im Editor)", () => {
    const b = before();
    const a = after(b);
    const old = followOld(b, a, ["btn"]);
    const now = followChangedComponents(b, a, ["btn"]);
    // bisher blieb die Karten-Instanz unverändert
    expect(old["ci"]).toBeUndefined();
    // jetzt: Knopf in der Karte 72 breit, Karte 72 + 2 · 4
    expect(now["cb"]).toMatchObject({ size: { x: 72, y: 28 } });
    expect(now["ci"]).toMatchObject({ size: { x: 80, y: 36 } });
  });

  it("aus dem Y.Doc gelesen (Ansicht beim Zugriff, Indizes): gleiches Ergebnis ohne Vollumwandlung", () => {
    const b = before();
    const yd = toYDoc(after(b));
    const ref = followChangedComponents(b, fromYDoc(yd), ["btn"]);
    const calls = fromYDocCalls.count;
    const view = lazyDocumentOfYDoc(yd);
    const now = followChangedComponents(b, view, ["btn"], { instances: instanceIndexOfYDoc(yd), children: childIndexOfYDoc(yd, view) });
    expect(fromYDocCalls.count).toBe(calls);
    expect(now).toEqual(ref);
  });
});
