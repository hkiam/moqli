import { describe, expect, it } from "vitest";
import { DocMirror, fromYDoc, setColorProfile, toYDoc, type MoqliDocument } from "../src/index.ts";

const doc: MoqliDocument = { modelVersion: 1, name: "T", rootId: "0", nodes: { "0": { id: "0", type: "document", name: "T", parentId: null, position: "a" } as never }, paths: {}, variables: {}, variableCollections: {}, assets: {} };

describe("Farbprofil der Datei", () => {
  it("sRGB wird nicht gespeichert, P3 übersteht den Weg über Yjs", () => {
    expect(fromYDoc(toYDoc(doc)).colorProfile).toBeUndefined();
    expect(fromYDoc(toYDoc({ ...doc, colorProfile: "display-p3" })).colorProfile).toBe("display-p3");
  });

  it("setColorProfile ändert den Spiegel und lässt sich zurückstellen", () => {
    const yd = toYDoc(doc);
    const m = new DocMirror(yd);
    setColorProfile(yd, "display-p3");
    expect(m.doc.colorProfile).toBe("display-p3");
    setColorProfile(yd, "srgb");
    expect(m.doc.colorProfile).toBeUndefined();
    expect(yd.getMap("meta").has("colorProfile")).toBe(false);
    m.destroy();
  });
});
