import { describe, expect, it } from "vitest";
import type { DerivedText, MoqliDocument, Node } from "../src/index.ts";
import { glyphUnpacker, isPackedDocument, migrateDocument, MODEL_VERSION, packGlyphs, unpackGlyphs } from "../src/index.ts";

const node = (id: string, type: Node["type"], parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position: id, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 100, y: 40 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const text = (chars: string, char = false): DerivedText => ({
  glyphs: [...chars].map((c, i) => ({ pathId: `p${c}`, x: i * 7.5, y: 12.25, fontSize: 14, ...(char ? { char: i } : {}) })),
  layoutSize: { x: chars.length * 7.5, y: 17 },
});

const doc: MoqliDocument = {
  modelVersion: MODEL_VERSION, name: "Test", rootId: "0:0", paths: {}, variables: {}, variableCollections: {}, styles: {}, assets: {},
  nodes: {
    "0:0": node("0:0", "document", null),
    p: node("p", "page", "0:0"),
    t1: node("t1", "text", "p", { derived: { text: text("OK") } }),
    t2: node("t2", "text", "p", { derived: { text: text("OK") } }),
    t3: node("t3", "text", "p", { derived: { text: text("Ab", true) } }),
    i1: node("i1", "instance", "p", {
      component: { componentId: "c", overrides: [{ path: ["x"], props: { derived: { text: text("OK") } } }] },
      derived: { instance: [{ path: ["y"], props: { size: { x: 1, y: 2 }, derived: { text: text("OK"), instance: [{ path: ["z"], props: { derived: { text: text("Ab", true) } } }] } } }] },
    }),
    r: node("r", "rectangle", "p"),
  },
} as MoqliDocument;

describe("gepackte Glyphen", () => {
  it("legt gleiche Folgen einmal ab und stellt das Dokument unverändert wieder her", () => {
    const packed = packGlyphs(doc);
    expect(isPackedDocument(packed)).toBe(true);
    if (!isPackedDocument(packed)) return;
    expect(packed.glyphRuns).toHaveLength(2);
    expect(packed.glyphRuns[1]![0]).toEqual(["pA", 0, 12.25, 14, 0]);
    // über JSON wie bei der Übertragung, "glyphRuns" steht vorne
    const wire = JSON.stringify(packed);
    expect(wire.startsWith('{"glyphRuns":')).toBe(true);
    const back = unpackGlyphs(JSON.parse(wire) as MoqliDocument);
    expect(back).toEqual(doc);
    expect(isPackedDocument(back)).toBe(false);
  });

  it("teilt gleiche Folgen nach dem Entpacken und lässt Knoten ohne Glyphen unangetastet", () => {
    const back = unpackGlyphs(JSON.parse(JSON.stringify(packGlyphs(doc))) as MoqliDocument);
    const g = (id: string) => back.nodes[id]!.derived!.text!.glyphs;
    expect(g("t1")).toBe(g("t2"));
    expect(back.nodes["i1"]!.component!.overrides[0]!.props.derived!.text!.glyphs).toBe(g("t1"));
    expect(back.nodes["i1"]!.derived!.instance![0]!.props.derived!.instance![0]!.props.derived!.text!.glyphs).toBe(g("t3"));
    expect(packGlyphs(doc).nodes["r"]).toBe(doc.nodes["r"]);
  });

  it("gleiche Geometrie-Verweise teilen sich nach dem Entpacken ein Array", () => {
    const geo = () => [{ pathId: "g1", windingRule: "nonzero" as const }];
    const withGeo: MoqliDocument = { ...doc, nodes: { ...doc.nodes,
      r: node("r", "rectangle", "p", { derived: { fillGeometry: geo() } }),
      r2: node("r2", "rectangle", "p", { derived: { fillGeometry: geo(), strokeGeometry: [{ pathId: "g1", windingRule: "evenodd" }] } }),
      i2: node("i2", "instance", "p", { component: { componentId: "c", overrides: [] }, derived: { instance: [{ path: ["y"], props: { derived: { fillGeometry: geo() } } }] } }),
    } } as MoqliDocument;
    const back = unpackGlyphs(JSON.parse(JSON.stringify(packGlyphs(withGeo))) as MoqliDocument);
    expect(back).toEqual(withGeo);
    const f = back.nodes["r"]!.derived!.fillGeometry;
    expect(back.nodes["r2"]!.derived!.fillGeometry).toBe(f);
    expect(back.nodes["i2"]!.derived!.instance![0]!.props.derived!.fillGeometry).toBe(f);
    expect(back.nodes["r2"]!.derived!.strokeGeometry).not.toBe(f);
  });

  it("migrateDocument entpackt; ohne Glyphen bleibt das Dokument, wie es ist", () => {
    expect(migrateDocument(JSON.parse(JSON.stringify(packGlyphs(doc))) as MoqliDocument)).toEqual(doc);
    const plain = { ...doc, nodes: { "0:0": doc.nodes["0:0"]!, p: doc.nodes["p"]! } };
    expect(packGlyphs(plain)).toBe(plain);
    expect(unpackGlyphs(doc)).toBe(doc);
  });

  it("entpackt Knoten für Knoten (Laden in Portionen) wie unpackGlyphs, geteilte Arrays über Portionen hinweg", () => {
    const geo = [{ pathId: "g1", windingRule: "nonzero" as const }];
    const withGeo = { ...doc, nodes: { ...doc.nodes, r: node("r", "rectangle", "p", { derived: { fillGeometry: geo } }), r2: node("r2", "rectangle", "p", { derived: { fillGeometry: [{ ...geo[0]! }] } }) } } as MoqliDocument;
    const wire = JSON.stringify(packGlyphs(withGeo));
    const whole = unpackGlyphs(JSON.parse(wire) as MoqliDocument);
    // wie der Lade-Worker: Kopf, dann jeder Knoten als eigene Portion (eigener JSON-Text)
    const packed = JSON.parse(wire) as MoqliDocument & { glyphRuns: never };
    const unpack = glyphUnpacker(packed.glyphRuns);
    const ids = Object.keys(packed.nodes);
    const nodes: MoqliDocument["nodes"] = {};
    for (let i = 0; i < ids.length; i++) {
      const part = JSON.parse(JSON.stringify(Object.fromEntries(ids.slice(i, i + 1).map((id) => [id, packed.nodes[id]!])))) as MoqliDocument["nodes"];
      for (const id in part) nodes[id] = unpack(part[id]!);
    }
    expect(nodes).toEqual(whole.nodes);
    expect(Object.keys(nodes)).toEqual(Object.keys(whole.nodes));
    // t1 und t2 liegen in verschiedenen Portionen und teilen sich trotzdem ein Array, ebenso die Geometrie von r und r2
    expect(nodes["t1"]!.derived!.text!.glyphs).toBe(nodes["t2"]!.derived!.text!.glyphs);
    expect(nodes["r"]!.derived!.fillGeometry).toBe(nodes["r2"]!.derived!.fillGeometry);
  });
});
