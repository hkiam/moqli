import { describe, expect, it } from "vitest";
import { breakpointDocument, type MoqliDocument, type Node } from "../src/index.ts";

const base = (id: string, type: Node["type"], parentId: string | null, position = "a", extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 100, y: 100 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const at = (x: number, y: number): Node["transform"] => [1, 0, 0, 1, x, y];
const style = { fontFamily: "Inter", fontStyle: "Regular", fontWeight: 400, fontSize: 10, textAlign: "left" as const, verticalAlign: "top" as const, lineHeight: { value: 0, unit: "auto" as const }, letterSpacing: { value: 0, unit: "percent" as const } };

/** Seite 400 breit: Kopfleiste (gestreckt) mit Knopf rechts, Inhalt mit Auto Layout und umbrechendem Text, Bild fester Breite */
const doc = (): MoqliDocument => ({
  modelVersion: 1, name: "", rootId: "0:0", paths: {}, assets: {}, variables: {}, variableCollections: {},
  nodes: {
    "0:0": base("0:0", "document", null),
    "0:1": base("0:1", "page", "0:0"),
    // Komponente auf einer anderen Seite: Knopf, dessen Fläche sich mitstreckt
    "0:2": base("0:2", "page", "0:0", "b"),
    "9:1": base("9:1", "component", "0:2", "a", { size: { x: 80, y: 30 } }),
    "9:2": base("9:2", "rectangle", "9:1", "a", { size: { x: 80, y: 30 }, constraints: { horizontal: "stretch", vertical: "stretch" } }),
    "1:1": base("1:1", "frame", "0:1", "a", { size: { x: 400, y: 300 }, clipsContent: true, transform: at(1000, 500) }),
    "1:2": base("1:2", "frame", "1:1", "a", { size: { x: 400, y: 50 }, constraints: { horizontal: "stretch", vertical: "start" } }),
    "1:3": base("1:3", "instance", "1:2", "a", { size: { x: 80, y: 30 }, transform: at(310, 10), constraints: { horizontal: "end", vertical: "start" }, component: { componentId: "9:1", overrides: [] } }),
    "1:4": base("1:4", "frame", "1:1", "b", {
      size: { x: 400, y: 100 }, transform: at(0, 60), constraints: { horizontal: "stretch", vertical: "start" },
      autoLayout: { direction: "vertical", spacing: 10, padding: { top: 10, right: 10, bottom: 10, left: 10 }, primaryAlign: "start", counterAlign: "start", primarySizing: "hug", counterSizing: "fixed", wrap: false },
    }),
    "1:5": base("1:5", "text", "1:4", "a", {
      size: { x: 380, y: 12 }, transform: at(10, 10), layoutChild: { grow: 0, alignSelf: "stretch", absolute: false },
      text: { characters: "x".repeat(60), autoResize: "height", style },
    }),
    "1:6": base("1:6", "rectangle", "1:4", "b", { size: { x: 350, y: 40 }, transform: at(10, 32), layoutChild: { grow: 0, alignSelf: "auto", absolute: false } }),
    // Text fester Größe: bei 200 Breite abgeschnitten
    "1:7": base("1:7", "text", "1:1", "c", { size: { x: 200, y: 12 }, transform: at(0, 200), constraints: { horizontal: "stretch", vertical: "start" }, text: { characters: "y".repeat(10), autoResize: "none", style } }),
  },
});

/** 6 px je Zeichen, 12 px je Zeile */
const fakeText = (n: Node) => {
  const per = Math.max(1, Math.floor(n.size.x / 6));
  const lines = Math.ceil(n.text!.characters.length / per);
  const h = lines * 12;
  return { size: n.text!.autoResize === "none" ? n.size : { x: n.size.x, y: h }, derived: { glyphs: [], layoutSize: { x: n.size.x, y: h } }, paths: {}, contentHeight: h };
};

describe("Breakpoint-Ansicht", () => {
  it("rechnet Constraints, Instanzen, Text und Auto Layout für andere Breiten nach", () => {
    const bp = breakpointDocument(doc(), "1:1", [400, 320, 200], fakeText)!;
    expect(bp.frames.map((f) => f.width)).toEqual([400, 320, 200]);
    // nebeneinander mit Abstand, ohne Drehung
    expect(bp.frames.map((f) => f.x)).toEqual([0, 520, 960]);
    const n = (i: number, id: string) => bp.doc.nodes[`bp${i}:${id}`]!;
    // Ausgangsbreite unverändert, keine Meldungen
    expect(n(1, "1:3").transform[4]).toBe(310);
    expect(bp.frames[0]!.issues).toEqual([]);
    // 320: Kopfleiste gestreckt, Knopf bleibt rechts; Instanz ist aufgelöst
    expect(n(2, "1:2").size.x).toBe(320);
    expect(n(2, "1:3").transform[4]).toBe(230);
    expect(n(2, "1:3").type).toBe("frame");
    expect(bp.doc.nodes["bp2:1:3;9:2"]?.size.x).toBe(80);
    // Text bricht um (300 / 6 = 50 Zeichen je Zeile → 2 Zeilen), Auto Layout wächst mit
    expect(n(2, "1:5").size).toEqual({ x: 300, y: 24 });
    expect(n(2, "1:6").transform[5]).toBe(44);
    expect(n(2, "1:4").size.y).toBe(24 + 40 + 10 + 20);
    // 350 breites Rechteck ragt bei 320 heraus
    expect(bp.frames[1]!.issues.map((i) => [i.kind, i.address])).toEqual([["overflow-x", "1:6"]]);
    // 200: zusätzlich der feste Text abgeschnitten
    expect(bp.frames[2]!.issues.map((i) => [i.kind, i.address]).sort()).toEqual([["overflow-x", "1:6"], ["text-clipped", "1:7"]]);
    expect(bp.original("bp3:1:3;9:2")).toBe("1:3;9:2");
  });

  it("meldet Überläufe nicht, die es schon in der Ausgangsbreite gibt", () => {
    const d = doc();
    d.nodes["1:8"] = base("1:8", "rectangle", "1:1", "d", { size: { x: 50, y: 50 }, transform: at(380, 0), constraints: { horizontal: "end", vertical: "start" } });
    const bp = breakpointDocument(d, "1:1", [320], fakeText)!;
    expect(bp.frames[0]!.issues.map((i) => i.address)).toEqual(["1:6"]);
  });

  it("übernimmt Layout-Overrides aus Instanzen (Strecken statt fester Breite)", () => {
    const d = doc();
    const al = { direction: "vertical" as const, spacing: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 }, primaryAlign: "start" as const, counterAlign: "start" as const, primarySizing: "fixed" as const, counterSizing: "fixed" as const, wrap: false };
    d.nodes["9:3"] = base("9:3", "component", "0:2", "b", { size: { x: 400, y: 50 }, autoLayout: al });
    d.nodes["9:4"] = base("9:4", "frame", "9:3", "a", { size: { x: 400, y: 50 } });
    d.nodes["1:9"] = base("1:9", "instance", "1:1", "e", {
      size: { x: 400, y: 50 }, transform: at(0, 240), constraints: { horizontal: "stretch", vertical: "start" }, autoLayout: al,
      component: { componentId: "9:3", overrides: [{ path: ["9:4"], props: { layoutChild: { alignSelf: "stretch" } } }] },
    });
    const bp = breakpointDocument(d, "1:1", [300], fakeText)!;
    expect(bp.doc.nodes["bp1:1:9"]!.size.x).toBe(300);
    expect(bp.doc.nodes["bp1:1:9;9:4"]!.size.x).toBe(300);
    expect(bp.frames[0]!.issues.map((i) => i.address)).not.toContain("1:9;9:4");
  });
});
