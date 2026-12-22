import { describe, expect, it } from "vitest";
import { findByAddress, migrateDocument, MODEL_VERSION, normalizeOverridePaths, type MoqliDocument, type Node } from "../src/index.ts";

const node = (id: string, type: Node["type"], parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});

// Knopf (Rahmen „row“ mit Text „lbl“), Ersatzknopf mit Text direkt darunter, Karte mit Knopf in Rahmen „body“
const make = (overrides: NonNullable<Node["component"]>["overrides"]): MoqliDocument => ({
  modelVersion: 1, name: "T", rootId: "d", paths: {}, assets: {}, variables: {}, variableCollections: {},
  nodes: Object.fromEntries([
    node("d", "document", null), node("p", "page", "d"),
    node("btn", "component", "p"), node("row", "frame", "btn"), node("lbl", "text", "row"),
    node("btn2", "component", "p"), node("lbl2", "text", "btn2"),
    node("card", "component", "p"), node("body", "frame", "card"), node("b1", "instance", "body", { component: { componentId: "btn", overrides: [] } }),
    node("inst", "instance", "p", { component: { componentId: "card", overrides } }),
  ].map((n) => [n.id, n])),
} as MoqliDocument);

describe("Override-Pfade", () => {
  it("übersetzt Figma-Kettenpfade in volle Pfade und lässt volle Pfade stehen", () => {
    const doc = make([
      { path: ["b1", "lbl"], props: { name: "Kette" } },
      { path: ["body", "b1", "row", "lbl"], props: { opacity: 0.5 } },
      { path: ["fehlt"], props: { name: "?" } },
    ]);
    const { doc: out, changed } = normalizeOverridePaths(doc);
    expect(changed).toBe(1);
    expect(out.nodes.inst!.component!.overrides.map((o) => o.path.join("/"))).toEqual(["body/b1/row/lbl", "body/b1/row/lbl", "fehlt"]);
    expect(findByAddress(out, "inst;body/b1/row/lbl")?.node).toMatchObject({ name: "Kette", opacity: 0.5 });
    // nichts zu tun → dasselbe Dokument
    expect(normalizeOverridePaths(out).doc).toBe(out);
  });

  it("folgt einem Instanztausch auf dem Weg", () => {
    const doc = make([
      { path: ["b1"], props: { swapComponentId: "btn2" } },
      { path: ["b1", "lbl2"], props: { name: "Getauscht" } },
    ]);
    const out = normalizeOverridePaths(doc).doc;
    expect(out.nodes.inst!.component!.overrides.map((o) => o.path.join("/"))).toEqual(["body/b1", "body/b1/lbl2"]);
    expect(findByAddress(out, "inst;body/b1/lbl2")?.node.name).toBe("Getauscht");
  });

  it("wird beim Laden alter Dokumente angewandt (Modell 1 → 2)", () => {
    const out = migrateDocument(make([{ path: ["b1", "lbl"], props: { name: "Kette" } }]));
    expect(out.modelVersion).toBe(MODEL_VERSION);
    expect(out.nodes.inst!.component!.overrides[0]!.path).toEqual(["body", "b1", "row", "lbl"]);
  });
});
