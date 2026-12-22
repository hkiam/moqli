/**
 * Prototyp in Instanzen (Welle 18): Der Player führt geerbte Interaktionen von Ebenen in Instanzen und Prototyp-
 * Overrides aus; Verbindungen auf der Fläche an Ebenen in Instanzen tragen ihre Adresse (umhängen, löschen).
 */
import { describe, expect, it } from "vitest";
import { buildChildIndex, findByAddress, type MoqliDocument, type Node } from "@moqli/model";
import { chainAt, findInteraction, screenHits } from "../src/prototype.ts";
import { collectLinks, removeLink, retargetLink } from "../src/protolinks.ts";

const node = (id: string, parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type: "frame", name: id, parentId: parentId as string, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 100, y: 100 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const nav = (target: string) => ({ interactions: [{ trigger: "click" as const, actions: [{ type: "navigate" as const, target }] }] });

const doc = (overrides: NonNullable<Node["component"]>["overrides"] = []): MoqliDocument => ({
  modelVersion: 1, name: "T", rootId: "d", paths: {}, assets: {}, variableCollections: {}, variables: {},
  nodes: {
    d: node("d", null, "!", { type: "document" }), p: node("p", "d", "a", { type: "page" }), q: node("q", "d", "b", { type: "page" }),
    nav: node("nav", "q", "a", { type: "component", size: { x: 50, y: 50 } }),
    tile: node("tile", "nav", "a", { type: "rectangle", size: { x: 50, y: 50 }, prototype: nav("s2") }),
    s1: node("s1", "p", "a", { size: { x: 300, y: 200 } }),
    i1: node("i1", "s1", "a", { type: "instance", size: { x: 50, y: 50 }, component: { componentId: "nav", overrides } }),
    s2: node("s2", "p", "b", { transform: [1, 0, 0, 1, 400, 0] }),
    s3: node("s3", "p", "c", { transform: [1, 0, 0, 1, 600, 0] }),
  },
});

describe("Player: Interaktionen an Ebenen in Instanzen", () => {
  it("führt die vom Master geerbte Interaktion aus (Master auf anderer Seite)", () => {
    const d = doc();
    const hits = screenHits({ doc: d, children: buildChildIndex(d) }, "s1");
    const f = findInteraction(d, chainAt(hits, 10, 10), "click");
    expect(f?.hit.address).toBe("i1;tile");
    expect(f?.interaction.actions[0]).toMatchObject({ type: "navigate", target: "s2" });
  });

  it("führt den Prototyp-Override aus; leerer Override schaltet die Kachel stumm", () => {
    const d = doc([{ path: ["tile"], props: { prototype: nav("s3") } }]);
    const f = findInteraction(d, chainAt(screenHits({ doc: d, children: buildChildIndex(d) }, "s1"), 10, 10), "click");
    expect(f?.interaction.actions[0]).toMatchObject({ target: "s3" });
    const e = doc([{ path: ["tile"], props: { prototype: { interactions: [] } } }]);
    expect(findInteraction(e, chainAt(screenHits({ doc: e, children: buildChildIndex(e) }, "s1"), 10, 10), "click")).toBeUndefined();
  });
});

describe("Verbindungen auf der Fläche an Ebenen in Instanzen", () => {
  it("tragen die Adresse als Quelle; Umhängen und Löschen arbeiten auf dem aufgelösten Prototyp", () => {
    const d = doc();
    const r = findByAddress(d, "i1;tile")!;
    const links = collectLinks([{ address: r.address, node: r.node }], new Set(["s1", "s2", "s3"]));
    expect(links).toEqual([{ from: "i1;tile", to: "s2", kind: "navigate", ref: { node: "i1;tile", interaction: 0, path: [0] } }]);
    expect(retargetLink(r.node.prototype, links[0]!.ref, "s3")?.interactions?.[0]?.actions[0]).toMatchObject({ target: "s3" });
    expect(removeLink(r.node.prototype, links[0]!.ref)).toBeUndefined();
  });
});
