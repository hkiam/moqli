/**
 * Wird eine verschachtelte Zelle per Override breiter (Spaltenbreite einer Tabellenzeile), setzt Moqli den gefüllten
 * Text darin mit der neuen Breite neu – vorher blieb das „…“ der alten Breite stehen (Fristenkalender im Fach-Client).
 */
import { describe, expect, it } from "vitest";
import { applyPlan, findByAddress, planOps, type MoqliDocument, type Node } from "../src/index.ts";

const base = (id: string, type: Node["type"], parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 100, y: 40 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const row = { direction: "horizontal" as const, spacing: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 }, primaryAlign: "start" as const, counterAlign: "start" as const, primarySizing: "hug" as const, counterSizing: "fixed" as const, wrap: false };
const style = { fontFamily: "Roboto", fontStyle: "Regular", fontSize: 10, textAlign: "left" as const, verticalAlign: "top" as const, lineHeight: { value: 0, unit: "auto" as const }, letterSpacing: { value: 0, unit: "px" as const } };
const doc = (): MoqliDocument => ({
  modelVersion: 5, name: "", rootId: "0:0", paths: {}, assets: {}, variables: {}, variableCollections: {}, styles: {},
  nodes: {
    "0:0": base("0:0", "document", null), "0:1": base("0:1", "page", "0:0"),
    // Zelle: feste Breite 200, Innenabstand 8, Text füllt
    cell: base("cell", "component", "0:1", { name: "Zelle", size: { x: 200, y: 40 }, autoLayout: { ...row, primarySizing: "fixed", padding: { top: 0, right: 8, bottom: 0, left: 8 } } }),
    ct: base("ct", "text", "cell", { name: "Inhalt", size: { x: 184, y: 12 }, transform: [1, 0, 0, 1, 8, 0], layoutChild: { grow: 1, alignSelf: "auto", absolute: false }, text: { characters: "Aktenzeichen und Kurzrubrum", autoResize: "none", truncate: true, style } }),
    // Zeile: zwei Zellen nebeneinander
    zeile: base("zeile", "component", "0:1", { name: "Zeile", position: "b", size: { x: 400, y: 40 }, autoLayout: row }),
    z1: base("z1", "instance", "zeile", { name: "A", autoLayout: { ...row, primarySizing: "fixed", padding: { top: 0, right: 8, bottom: 0, left: 8 } }, component: { componentId: "cell", overrides: [] }, size: { x: 200, y: 40 }, layoutChild: { grow: 0, alignSelf: "auto", absolute: false } }),
    z2: base("z2", "instance", "zeile", { name: "B", autoLayout: { ...row, primarySizing: "fixed", padding: { top: 0, right: 8, bottom: 0, left: 8 } }, position: "b", transform: [1, 0, 0, 1, 200, 0], component: { componentId: "cell", overrides: [] }, size: { x: 200, y: 40 }, layoutChild: { grow: 0, alignSelf: "auto", absolute: false } }),
    f: base("f", "frame", "0:1", { position: "c", size: { x: 800, y: 100 } }),
    i: base("i", "instance", "f", { autoLayout: row, component: { componentId: "zeile", overrides: [] }, size: { x: 400, y: 40 } }),
  },
});
let n = 0;
const newId = () => `w${++n}`;
/** Textengine-Ersatz: merkt sich die Satzbreite in layoutSize */
const fakeText = (node: Node) => ({ size: { x: node.size.x, y: 12 }, derived: { glyphs: [], layoutSize: { x: node.size.x, y: 12 } }, paths: {} });

describe("Text in verschachtelter Zelle nach Breitenänderung", () => {
  it("setzt den gefüllten Text mit der neuen Breite neu", () => {
    const d = doc();
    const plan = planOps(d, [{ op: "update", id: "i", props: { layers: { "A": { width: 300 } } } }], { newId, layoutText: fakeText });
    const out = applyPlan(d, plan);
    const t = findByAddress(out, "i;z1/ct")!.node;
    expect(t.size.x).toBe(284);
    expect(t.derived?.text?.layoutSize.x).toBe(284);
    // die andere Zelle bleibt unberührt
    expect(findByAddress(out, "i;z2/ct")!.node.derived?.text).toBeUndefined();
  });
});
