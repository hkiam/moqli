import { describe, expect, it } from "vitest";
import type { MoqliDocument, Node } from "@moqli/model";
import type { Presence } from "../src/live.ts";
import { mirrorScreen, mirrorTarget } from "../src/mirror.ts";

const node = (id: string, parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type: "frame", name: id, parentId: parentId as string, position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const doc = {
  modelVersion: 1, name: "T", rootId: "d", paths: {}, assets: {}, variableCollections: {}, variables: {},
  nodes: {
    d: node("d", null, { type: "document" }), p: node("p", "d", { type: "page" }),
    a: node("a", "p"), b: node("b", "p"), btn: node("btn", "a", { type: "rectangle" }),
    sec: node("sec", "p", { type: "section" }), c: node("c", "sec"),
  },
} as unknown as MoqliDocument;
const screens = [
  { id: "a", bounds: { x: 0, y: 0, w: 400, h: 800 } },
  { id: "b", bounds: { x: 500, y: 0, w: 400, h: 800 } },
  { id: "c", bounds: { x: 1000, y: 0, w: 400, h: 800 } },
];
const pr = (clientId: string, userId: string | null, at: number, extra: Partial<Presence> = {}): Presence =>
  ({ clientId, user: userId ? { id: userId, name: userId } : null, color: "#000", at, ...extra });

describe("Telefon-Spiegelung", () => {
  it("folgt der zuletzt aktiven Verbindung derselben Person, nie einer anderen Spiegelung", () => {
    const list = [pr("me", "u1", 9, { mirror: true }), pr("tab1", "u1", 3), pr("tab2", "u1", 5), pr("other", "u2", 8), pr("phone2", "u1", 7, { mirror: true }), pr("guest", null, 10)];
    expect(mirrorTarget(list, { clientId: "me", userId: "u1" })?.clientId).toBe("tab2");
    expect(mirrorTarget(list, { clientId: "me", userId: undefined })).toBeUndefined();
    expect(mirrorTarget([pr("me", "u1", 1, { mirror: true })], { clientId: "me", userId: "u1" })).toBeUndefined();
  });

  it("wählt den Bildschirm der Auswahl, auch in Abschnitten und Instanzen", () => {
    expect(mirrorScreen(doc, screens, "btn", undefined)).toBe("a");
    expect(mirrorScreen(doc, screens, "b", undefined)).toBe("b");
    expect(mirrorScreen(doc, screens, "c", undefined)).toBe("c");
    expect(mirrorScreen(doc, screens, "btn;1:2", undefined)).toBe("a");
    expect(mirrorScreen(doc, screens, "sec", { x: 500, y: 0, w: 400, h: 400 })).toBe("b");
  });

  it("ohne Auswahl: Bildschirm unter der Mitte der Ansicht, sonst keiner", () => {
    expect(mirrorScreen(doc, screens, undefined, { x: 900, y: 100, w: 400, h: 300 })).toBe("c");
    expect(mirrorScreen(doc, screens, undefined, { x: 300, y: 2000, w: 100, h: 100 })).toBeUndefined();
    expect(mirrorScreen(doc, screens, undefined, undefined)).toBeUndefined();
  });
});
