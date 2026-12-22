/**
 * Seitenweise geöffnete große Dateien (docs/19, Phase 2.5): Prüfregeln auf der geladenen Seite mit dem
 * Komponentenverzeichnis der ganzen Datei (vom Server) und die Palette aus dem Katalog – gleich wie über das Volldokument.
 */
import { describe, expect, it } from "vitest";
import { buildChildIndex, componentStubs, instanceCounts, localComponentGroups, pagePackage, resolveTree, type MoqliDocument, type Node } from "@moqli/model";
import { lintContext, lintDocument, lintTree } from "@moqli/io-code";
import { wholeFileLintContext } from "../src/fileindex.ts";
import { catalogAssets, localAssets } from "../src/aiactions.ts";

const node = (id: string, type: Node["type"], parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 40, y: 20 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const doc: MoqliDocument = {
  modelVersion: 1, name: "T", rootId: "0", variables: {}, variableCollections: {}, styles: {}, paths: {}, assets: {},
  nodes: {
    "0": node("0", "document", null, "!"),
    bau: node("bau", "page", "0", "a", { name: "Bausteine" }),
    archiv: node("archiv", "page", "0", "b", { name: "Archiv" }),
    knopf: node("knopf", "component", "bau", "a", { name: "Knopf", size: { x: 42, y: 21 } }),
    set: node("set", "component-set", "bau", "b", { name: "Feld" }),
    v1: node("v1", "component", "set", "a", { name: "Größe=S" }),
    v2: node("v2", "component", "set", "b", { name: "Größe=L" }),
    _x: node("_x", "component", "bau", "c", { name: "_intern" }),
    // heißt wie die Komponente einer anderen Seite (detached-instance braucht die ganze Datei)
    fk: node("fk", "frame", "archiv", "a", { name: "Knopf", size: { x: 42, y: 21 } }),
    i1: node("i1", "instance", "archiv", "b", { name: "Feld", component: { componentId: "v1", overrides: [] } }),
  },
};

describe("Seitenweise: dateiweite Abfragen im Browser", () => {
  it("Prüfregeln auf der geladenen Seite mit dem Verzeichnis der ganzen Datei gleich dem Volldokument", () => {
    const children = buildChildIndex(doc);
    const want = lintDocument(doc, (id) => resolveTree(doc, id, { children, includeHidden: true }), [{ id: "archiv", name: "Archiv" }]);
    expect(want.some((i) => i.rule === "detached-instance" && i.address === "fk")).toBe(true);
    // nur die Seite „Archiv“ geladen (samt Hülle: Set der Instanz), Verzeichnis vom Server
    const part = pagePackage(doc, children, ["archiv"]);
    const pc = buildChildIndex(part);
    const idx = { components: componentStubs(doc), instanceCounts: Object.fromEntries(instanceCounts(doc)) };
    const lint = (ctx: ReturnType<typeof lintContext>) => (ctx.topLevel!.get("archiv") ?? []).flatMap((n) => lintTree(part, resolveTree(part, n.id, { children: pc, includeHidden: true })!, {}, { ...ctx, page: "Archiv", overlapOnce: true }));
    expect(lint(wholeFileLintContext(lintContext(part), idx))).toEqual(want);
    // ohne Verzeichnis der ganzen Datei fehlt der Befund
    expect(lint(lintContext(part)).some((i) => i.rule === "detached-instance")).toBe(false);
  });

  it("Palette aus dem Katalog gleich den lokalen Komponenten des Volldokuments", () => {
    const groups = localComponentGroups(doc, buildChildIndex(doc));
    expect(catalogAssets({ groups })).toEqual(localAssets(doc));
  });
});
