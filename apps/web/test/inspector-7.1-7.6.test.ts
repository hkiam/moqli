import { describe, expect, it } from "vitest";
import type { MoqliDocument, Node } from "@moqli/model";
import { leaveComments } from "../src/panelmode.ts";
import { localCollections, localStyleGroups, pageBounds } from "../src/pagepanel.ts";
import { COMMANDS as SHORTCUTS } from "../src/shortcuts.ts";

const node = (id: string, parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type: "frame", name: id, parentId, position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const doc = (nodes: Node[], extra: Partial<MoqliDocument> = {}): MoqliDocument => ({
  modelVersion: 1, name: "T", rootId: "d", paths: {}, assets: {}, variables: {}, variableCollections: {},
  nodes: Object.fromEntries([node("d", null, { type: "document" }), node("p", "d", { type: "page" }), ...nodes].map((n) => [n.id, n])), ...extra,
});

describe("Welle 7.1: Kommentare als eigenes Panel", () => {
  const base = { panel: "comments" as const, tool: "select", prevTool: "select", selected: undefined, prevSelected: undefined };
  it("Ebene wählen nach dem Kommentieren führt zurück zum Inspektor", () => {
    expect(leaveComments({ ...base, selected: "a" })).toBe(true);
  });
  it("Kommentarwerkzeug verlassen führt zurück", () => {
    expect(leaveComments({ ...base, prevTool: "comment" })).toBe(true);
  });
  it("im Kommentarwerkzeug und ohne neue Auswahl bleibt das Panel", () => {
    expect(leaveComments({ ...base, tool: "comment", selected: "a" })).toBe(false);
    expect(leaveComments({ ...base, selected: "a", prevSelected: "a" })).toBe(false);
    expect(leaveComments({ ...base, panel: "inspect", selected: "a" })).toBe(false);
  });
  it("⇧D wechselt wie ⌥4 in den Modus Entwickeln", () => {
    const c = SHORTCUTS.find((s) => s.id === "mode.code")!;
    expect(c.keys).toContain("Shift+d");
    expect(SHORTCUTS.filter((s) => s.keys.includes("Shift+d"))).toHaveLength(1);
  });
});

describe("Welle 7.6: Inspektor ohne Auswahl", () => {
  it("Umriss der Seite aus allen sichtbaren obersten Ebenen", () => {
    const d = doc([
      node("a", "p", { transform: [1, 0, 0, 1, -20, 10], size: { x: 100, y: 50 } }),
      node("b", "p", { transform: [1, 0, 0, 1, 200, 300], size: { x: 40, y: 40 } }),
      node("c", "p", { transform: [1, 0, 0, 1, 900, 900], visible: false }),
      node("k", "a", { transform: [1, 0, 0, 1, 5000, 5000] }),
    ]);
    expect(pageBounds(d, "p")).toEqual({ x: -20, y: 10, w: 260, h: 330 });
    expect(pageBounds(doc([]), "p")).toBeUndefined();
  });
  it("lokale Variablen je Collection, ohne Bibliothekskopien", () => {
    const d = doc([], {
      variableCollections: {
        c1: { id: "c1", name: "Farben", modes: [{ id: "m1", name: "Hell" }, { id: "m2", name: "Dunkel" }] },
        c2: { id: "c2", name: "Abstände", modes: [{ id: "m", name: "Standard" }] },
        c3: { id: "c3", name: "Fremd", modes: [{ id: "m", name: "Standard" }] },
      },
      variables: {
        v1: { id: "v1", name: "a", collectionId: "c1", type: "color", values: {} },
        v2: { id: "v2", name: "b", collectionId: "c1", type: "color", values: {} },
        v3: { id: "v3", name: "s", collectionId: "c2", type: "number", values: {} },
        v4: { id: "v4", name: "x", collectionId: "c3", type: "number", values: {}, library: { fileId: "f", key: "k" } },
      },
    } as unknown as Partial<MoqliDocument>);
    expect(localCollections(d)).toEqual([
      { id: "c2", name: "Abstände", count: 1, modes: 1 },
      { id: "c1", name: "Farben", count: 2, modes: 2 },
    ]);
  });
  it("lokale Stile nach Art in Figmas Reihenfolge", () => {
    const d = doc([], { styles: {
      t: { id: "t", name: "Titel", type: "text" }, b: { id: "b", name: "Blau", type: "paint" }, a: { id: "a", name: "Akzent", type: "paint" },
      l: { id: "l", name: "Lib", type: "paint", library: { fileId: "f", key: "k" } }, e: { id: "e", name: "Schatten", type: "effect" },
    } } as unknown as Partial<MoqliDocument>);
    expect(localStyleGroups(d).map((g) => [g.label, g.styles.map((s) => s.name)])).toEqual([
      ["Farbstile", ["Akzent", "Blau"]], ["Textstile", ["Titel"]], ["Effektstile", ["Schatten"]],
    ]);
  });
});
