import { describe, expect, it } from "vitest";
import { buildChildIndex, reflow, type MoqliDocument, type Node } from "@moqli/model";
import { sizeBadge, suggestAutoLayout } from "../src/LayoutSection.tsx";
import { autoLayoutOps } from "../src/ai.ts";

const node = (id: string, type: Node["type"], parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const page = node("p", "page", "d");

describe("Auto-Layout-Vorgaben (Welle 6.6)", () => {
  it("neues Auto Layout: beide Achsen Inhalt, auch für leere und oberste Frames", () => {
    const f = node("f", "frame", "p", { size: { x: 396, y: 395 } });
    const al = suggestAutoLayout(f, [], page);
    expect([al.primarySizing, al.counterSizing]).toEqual(["hug", "hug"]);
    // Bildschirm mit Gerätefassung bleibt in Gerätegröße
    const screen = node("s", "frame", "p", { device: { profile: "iphone-15" } as Node["device"] });
    expect(suggestAutoLayout(screen, [], page).primarySizing).toBe("fixed");
  });

  it("leerer Frame behält seine Größe, mit Inhalt schrumpft er darauf", () => {
    const f = node("f", "frame", "p", { size: { x: 396, y: 395 } });
    f.autoLayout = suggestAutoLayout(f, [], page);
    const doc: MoqliDocument = { modelVersion: 1, name: "T", rootId: "d", paths: {}, assets: {}, variables: {}, variableCollections: {}, nodes: { d: node("d", "document", null), p: page, f } };
    expect(reflow(doc, ["f"], buildChildIndex(doc)).f).toBeUndefined();
    doc.nodes.t = node("t", "rectangle", "f", { size: { x: 50, y: 20 } });
    expect(reflow(doc, ["f"], buildChildIndex(doc)).f!.size).toEqual({ x: 50 + 32, y: 20 + 32 });
  });

  it("⇧A (autoLayoutOps) stellt ebenfalls auf Inhalt", () => {
    const f = node("f", "frame", "p", { size: { x: 200, y: 100 } });
    const k = node("k", "rectangle", "f", { transform: [1, 0, 0, 1, 10, 10], size: { x: 50, y: 50 } });
    const doc: MoqliDocument = { modelVersion: 1, name: "T", rootId: "d", paths: {}, assets: {}, variables: {}, variableCollections: {}, nodes: { d: node("d", "document", null), p: page, f, k } };
    const { ops } = autoLayoutOps(doc, buildChildIndex(doc), ["f"]);
    const al = (ops[0] as { props: { autoLayout: Node["autoLayout"] } }).props.autoLayout!;
    expect([al.primarySizing, al.counterSizing]).toEqual(["hug", "hug"]);
  });

  it("Maßplakette nennt Inhalt und Füllen", () => {
    const al = { direction: "horizontal" as const, spacing: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 }, primaryAlign: "start" as const, counterAlign: "start" as const, primarySizing: "hug" as const, counterSizing: "fixed" as const, wrap: false };
    const parent = node("q", "frame", "p", { autoLayout: { ...al, direction: "vertical" } });
    expect(sizeBadge(node("a", "frame", "q", { size: { x: 120, y: 40 }, autoLayout: al }), page)).toBe("120 Inhalt × 40");
    expect(sizeBadge(node("b", "rectangle", "q", { size: { x: 300, y: 20 }, layoutChild: { grow: 0, alignSelf: "stretch", absolute: false } }), parent)).toBe("300 Füllen × 20");
    expect(sizeBadge(node("c", "rectangle", "p", { size: { x: 10.123, y: 5 } }), page)).toBe("10.12 × 5");
  });
});
