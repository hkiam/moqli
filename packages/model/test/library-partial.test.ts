import { describe, expect, it } from "vitest";
import { buildLibrary, importFromLibrary, libraryPrefix, missingVariant, pendingVariant, refreshFromLibrary, variantInfo, withLibraryImport, type MoqliDocument, type Node } from "../src/index.ts";

const node = (id: string, type: Node["type"], parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
}) as Node;
const docOf = (nodes: Node[]): MoqliDocument =>
  ({ modelVersion: 1, name: "", rootId: "0:0", nodes: Object.fromEntries(nodes.map((n) => [n.id, n])), paths: {}, variables: {}, variableCollections: {}, assets: {} });

const LIB = "aaaaaaaa-2222-3333-4444-555555555555";
const pre = libraryPrefix(LIB);
// Set „Button“ mit drei Varianten; nur „Hover“ nutzt ein Symbol aus dem Set „Icon“ (zwei Varianten)
const lib = docOf([
  node("0:0", "document", null), node("0:1", "page", "0:0"),
  node("icons", "component-set", "0:1", { name: "Icon" }),
  node("i-a", "component", "icons", { name: "Name=Pfeil" }), node("i-b", "component", "icons", { name: "Name=Stern" }),
  node("btn", "component-set", "0:1", { name: "Button" }),
  node("b-1", "component", "btn", { name: "Zustand=Normal, Größe=M" }), node("b-1t", "text", "b-1"),
  node("b-2", "component", "btn", { name: "Zustand=Hover, Größe=M" }), node("b-2i", "instance", "b-2", { component: { componentId: "i-b", overrides: [] } }),
  node("b-3", "component", "btn", { name: "Zustand=Normal, Größe=L" }),
]);
const snap = buildLibrary(lib, LIB, "Kit", 1);
const empty = docOf([node("0:0", "document", null), node("0:1", "page", "0:0")]);

describe("Teil-Übernahme von Komponentensets", () => {
  it("übernimmt nur die erste Variante und merkt sich alle", () => {
    const r = importFromLibrary(empty, snap, { components: [`${LIB}:btn`] });
    const ids = r.nodes.map((n) => n.id);
    expect(ids).toContain(`${pre}b-1`);
    expect(ids).not.toContain(`${pre}b-2`);
    expect(ids).not.toContain(`${pre}icons`);
    expect(r.nodes.find((n) => n.id === `${pre}btn`)!.library!.variants!.map((v) => v.id)).toEqual([`${pre}b-1`, `${pre}b-2`, `${pre}b-3`]);
  });

  it("fullSets übernimmt alles wie bisher", () => {
    const r = importFromLibrary(empty, snap, { components: [`${LIB}:btn`] }, { fullSets: true });
    expect(r.nodes.map((n) => n.id)).toEqual(expect.arrayContaining([`${pre}b-2`, `${pre}b-3`, `${pre}i-a`, `${pre}i-b`]));
    expect(r.nodes.find((n) => n.id === `${pre}btn`)!.library!.variants).toBeUndefined();
  });

  it("holt eine Variante samt Abhängigkeiten nach und behält die vorhandenen", () => {
    const d1 = withLibraryImport(empty, importFromLibrary(empty, snap, { components: [`${LIB}:btn`] }));
    const info = variantInfo(d1, `${pre}b-1`, undefined, { withMissing: true })!;
    expect(info.variants.map((v) => v.id)).toEqual([`${pre}b-1`, `${pre}b-2`, `${pre}b-3`]);
    expect(variantInfo(d1, `${pre}b-1`)!.variants.length).toBe(1);

    const p = pendingVariant(d1, `${pre}b-2`)!;
    expect(p).toEqual({ libraryId: LIB, key: `${LIB}:btn`, variant: "b-2", version: 1 });
    const r = importFromLibrary(d1, snap, { components: [p.key], variants: { [p.key]: [p.variant] } });
    const d2 = withLibraryImport(d1, r);
    expect(d2.nodes[`${pre}b-1`]).toBeDefined();
    expect(d2.nodes[`${pre}b-2i`]).toBeDefined();
    // vom Symbol-Set nur die gebrauchte Variante
    expect(d2.nodes[`${pre}i-b`]).toBeDefined();
    expect(d2.nodes[`${pre}i-a`]).toBeUndefined();
    expect(r.remove).toEqual([]);
    expect(pendingVariant(d2, `${pre}b-2`)).toBeUndefined();

    // Aktualisierung behält die Teil-Übernahme
    const up = refreshFromLibrary(d2, buildLibrary(lib, LIB, "Kit", 2));
    const ids = up.nodes.map((n) => n.id);
    expect(ids).toEqual(expect.arrayContaining([`${pre}b-1`, `${pre}b-2`]));
    expect(ids).not.toContain(`${pre}b-3`);
  });

  it("findet die fehlende Variante zu gewünschten Werten (Agent)", () => {
    const d1 = withLibraryImport(empty, importFromLibrary(empty, snap, { components: [`${LIB}:btn`] }));
    expect(missingVariant(d1, `${pre}b-1`, { größe: "l" })).toMatchObject({ key: `${LIB}:btn`, variant: "b-3" });
    expect(missingVariant(d1, `${pre}btn`, { Zustand: "Normal" })).toBeUndefined();
  });

  it("Aktualisierung behält vorhandene Varianten auch bei Sets, die nur über andere Komponenten mitkommen", () => {
    // Leiste mit einer Schaltfläche (b-1); in der Datei ist per Tausch zusätzlich b-3 übernommen
    const withBar = docOf([...Object.values(lib.nodes),
      node("bar", "component", "0:1", { name: "Leiste" }), node("bar-b", "instance", "bar", { component: { componentId: "b-1", overrides: [] } })]);
    const s1 = buildLibrary(withBar, LIB, "Kit", 1);
    const d1 = withLibraryImport(empty, importFromLibrary(empty, s1, { components: [`${LIB}:bar`] }));
    expect(d1.nodes[`${pre}b-1`]).toBeDefined();
    const d2 = withLibraryImport(d1, importFromLibrary(d1, s1, { components: [`${LIB}:btn`], variants: { [`${LIB}:btn`]: ["b-3"] } }));
    const d3 = withLibraryImport(d2, { nodes: [node("x", "instance", "0:1", { component: { componentId: `${pre}bar`, overrides: [{ path: [`${pre}bar-b`], props: { swapComponentId: `${pre}b-3` } }] } as never })], remove: [], styles: {}, variables: {}, collections: {}, paths: {}, assets: {}, components: {} });
    const up = refreshFromLibrary(d3, buildLibrary(withBar, LIB, "Kit", 2));
    expect(up.remove).not.toContain(`${pre}b-3`);
    expect(up.nodes.map((n) => n.id)).toEqual(expect.arrayContaining([`${pre}b-1`, `${pre}b-3`]));
    // Nachholen einer Komponente, die das Set nur als Abhängigkeit mitbringt (Variantenwechsel im Editor)
    const again = importFromLibrary(d3, s1, { components: [`${LIB}:bar`] });
    expect(again.remove).not.toContain(`${pre}b-3`);
    expect(withLibraryImport(d3, again).nodes[`${pre}b-3`]).toBeDefined();
  });
});
