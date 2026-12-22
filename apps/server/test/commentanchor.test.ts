import { describe, expect, it } from "vitest";
import type { MoqliDocument, Node } from "@moqli/model";
import { needsDocument, placeComment } from "../src/commentanchor.ts";

const node = (id: string, parentId: string, x: number, y: number, w: number, h: number, extra: Partial<Node> = {}): Node => ({
  id, type: "frame", name: id, parentId, position: id, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, x, y], size: { x: w, y: h }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});

const doc: MoqliDocument = {
  modelVersion: 0, name: "T", rootId: "doc", paths: {}, assets: {}, variableCollections: {}, variables: {},
  nodes: {
    doc: node("doc", "", 0, 0, 0, 0, { type: "document", parentId: null as unknown as string }),
    page: node("page", "doc", 0, 0, 0, 0, { type: "page" }),
    f: node("f", "page", 100, 50, 400, 300),
    a: node("a", "f", 20, 30, 100, 40),
  },
};

describe("Kommentare an Ebenen verankern", () => {
  it("übernimmt Position und Versatz des Clients ohne Dokument", () => {
    const b = { pageId: "page", nodeAddress: "f", x: 130, y: 70, offsetX: 30, offsetY: 20 };
    expect(needsDocument(b)).toBe(false);
    expect(placeComment(undefined, b)).toEqual({ pageId: "page", x: 130, y: 70, offsetX: 30, offsetY: 20 });
  });

  it("berechnet den Versatz aus der absoluten Position (ältere Clients, REST)", () => {
    const b = { pageId: "page", nodeAddress: "f", x: 130, y: 70 };
    expect(needsDocument(b)).toBe(true);
    expect(placeComment(doc, b)).toEqual({ pageId: "page", x: 130, y: 70, offsetX: 30, offsetY: 20 });
  });

  it("setzt Agenten-Kommentare mit nur einer Ebene an deren linke obere Ecke plus Versatz", () => {
    expect(placeComment(doc, { nodeAddress: "a" })).toEqual({ pageId: "page", x: 120, y: 80, offsetX: 0, offsetY: 0 });
    expect(placeComment(doc, { nodeAddress: "a", offsetX: 10, offsetY: 5 })).toEqual({ pageId: "page", x: 130, y: 85, offsetX: 10, offsetY: 5 });
  });

  it("lässt Kommentare ohne Ebene absolut", () => {
    const b = { pageId: "page", x: 1, y: 2, offsetX: 3, offsetY: 4 };
    expect(needsDocument(b)).toBe(false);
    expect(placeComment(undefined, b)).toEqual({ pageId: "page", x: 1, y: 2, offsetX: null, offsetY: null });
  });

  it("gelöschte Ebene: mit Position absolut, ohne Position 404", () => {
    expect(placeComment(doc, { pageId: "page", nodeAddress: "weg", x: 5, y: 6 })).toEqual({ pageId: "page", x: 5, y: 6, offsetX: null, offsetY: null });
    expect(() => placeComment(doc, { nodeAddress: "weg" })).toThrow(/nicht gefunden/);
  });

  it("unauflösbare Adresse im Instanz-Innenleben: an die Instanz, ohne Versatz", () => {
    expect(placeComment(doc, { nodeAddress: "f;fehlt" })).toEqual({ pageId: "page", x: 100, y: 50, offsetX: null, offsetY: null });
  });
});
