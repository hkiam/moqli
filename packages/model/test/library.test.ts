import { describe, expect, it } from "vitest";
import { findComponent, buildLibrary, importFromLibrary, linkFigmaLibrary, swapLibrary, libraryPageId, libraryPrefix, libraryUsage, libraryVersionsOfYDoc, refreshFromLibrary, resolveTree, toYDoc, type MoqliDocument, type Node, type Paint } from "../src/index.ts";

const solid = (variableId?: string): Paint => ({ type: "solid", color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: "normal", ...(variableId ? { variable: { variableId } } : {}) });
const node = (id: string, type: Node["type"], parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
}) as Node;
const docOf = (nodes: Node[], extra: Partial<MoqliDocument> = {}): MoqliDocument =>
  ({ modelVersion: 1, name: "", rootId: "0:0", nodes: Object.fromEntries(nodes.map((n) => [n.id, n])), paths: { g1: "M0 0" }, variables: {}, variableCollections: {}, assets: {}, ...extra });

const LIB = "11111111-2222-3333-4444-555555555555";
const lib = docOf([
  node("0:0", "document", null), node("0:1", "page", "0:0"),
  node("icon", "component", "0:1", { name: "_Icon", derived: { fillGeometry: [{ pathId: "g1", windingRule: "nonzero" }] } }),
  node("btn", "component", "0:1", { name: "Button", fills: [solid("v:brand")], styleRefs: { fill: "s:brand" } }),
  node("btn-i", "instance", "btn", { component: { componentId: "icon", overrides: [] } }),
  node("btn-t", "text", "btn"),
], {
  variables: { "v:brand": { id: "v:brand", name: "brand", collectionId: "c", type: "color", valuesByMode: { m: { alias: "v:base" } } }, "v:base": { id: "v:base", name: "base", collectionId: "c", type: "color", valuesByMode: { m: { r: 1, g: 0, b: 0, a: 1 } } } },
  variableCollections: { c: { id: "c", name: "Farben", modes: [{ id: "m", name: "Standard" }] } },
  styles: { "s:brand": { id: "s:brand", name: "Marke", type: "paint", paints: [solid("v:brand")] } },
});

describe("Bibliotheken", () => {
  const snap = buildLibrary(lib, LIB, "UI-Kit", 1, "2026-11-17T00:00:00Z");
  it("veröffentlicht Komponenten mit Abhängigkeiten", () => {
    expect(snap.components.map((c) => [c.name, !!c.hidden])).toEqual([["Button", false], ["_Icon", true]]);
    expect(snap.paths).toEqual({ g1: "M0 0" });
  });

  it("übernimmt Komponenten samt Verweisen und aktualisiert sie", () => {
    const target = docOf([node("0:0", "document", null), node("0:1", "page", "0:0")], { paths: {} });
    const r = importFromLibrary(target, snap, { components: [`${LIB}:btn`] });
    const pre = libraryPrefix(LIB);
    expect(r.components).toEqual({ [`${LIB}:btn`]: `${pre}btn`, [`${LIB}:icon`]: `${pre}icon` });
    const btn = r.nodes.find((n) => n.id === `${pre}btn`)!;
    expect(btn.library).toEqual({ id: LIB, key: `${LIB}:btn`, version: 1 });
    expect(btn.fills[0]).toMatchObject({ variable: { variableId: `${pre}v:brand` } });
    expect(btn.styleRefs).toEqual({ fill: `${pre}s:brand` });
    expect(r.nodes.find((n) => n.id === `${pre}btn-i`)!.component!.componentId).toBe(`${pre}icon`);
    expect(r.nodes.find((n) => n.id === `${pre}btn-t`)!.ext!.figma!["overrideKey"]).toBe("btn-t");
    expect(Object.keys(r.variables).sort()).toEqual([`${pre}v:base`, `${pre}v:brand`]);
    expect(r.variables[`${pre}v:brand`]!.valuesByMode["m"]).toEqual({ alias: `${pre}v:base` });
    expect(Object.keys(r.collections)).toEqual([`${pre}c`]);
    expect(r.paths).toEqual({ g1: "M0 0" });

    // in die Zieldatei schreiben, Instanz anlegen
    const nodes = { ...target.nodes, ...Object.fromEntries(r.nodes.map((n) => [n.id, n])), inst: node("inst", "instance", "0:1", { component: { componentId: `${pre}btn`, overrides: [{ path: ["btn-t"], props: { name: "Label" } }] } }) };
    const d2: MoqliDocument = { ...target, nodes, variables: r.variables, variableCollections: r.collections, styles: r.styles };
    expect(resolveTree(d2, "inst")!.children.map((c) => c.node.name)).toEqual(["btn-i", "Label"]);
    expect(libraryUsage(d2).get(LIB)).toMatchObject({ version: 1, components: [`${LIB}:btn`, `${LIB}:icon`] });
    // Komponente über ihre ID in der Bibliothek finden (list_components nennt diese ID)
    expect(findComponent(d2, "btn")?.id).toBe(`${pre}btn`);
    // schlanke Variante direkt am Y.Doc (Graph, Updates) liefert dieselben Versionen
    expect(libraryVersionsOfYDoc(toYDoc(d2))).toEqual(new Map([...libraryUsage(d2)].map(([k, v]) => [k, { version: v.version }])));

    // neue Version: Text entfernt, Name geändert → alte Ebene weg, Instanz behält Overrides der übrigen
    const lib2: MoqliDocument = { ...lib, nodes: { ...lib.nodes, btn: { ...lib.nodes.btn!, name: "Button 2" } } };
    delete lib2.nodes["btn-t"];
    const up = refreshFromLibrary(d2, buildLibrary(lib2, LIB, "UI-Kit", 2));
    expect(up.remove).toEqual([`${pre}btn-t`]);
    expect(up.nodes.find((n) => n.id === `${pre}btn`)).toMatchObject({ name: "Button 2", library: { version: 2 } });
    expect(Object.keys(up.variables).length).toBe(2);
  });
  it("verknüpft Figma-Kopien einer importierten Datei mit der Bibliothek", () => {
    const pre = libraryPrefix(LIB);
    const lk = "lk-abc";
    const fig = (key: string) => ({ figma: { overrideKey: key, sourceLibraryKey: lk } });
    // importierte Datei: Kopie von „Button“ auf der internen Seite (eigene IDs, Override-Schlüssel = IDs der Quelle);
    // der Text hatte in der alten Version einen anderen Schlüssel
    const app = docOf([
      node("0:0", "document", null), node("0:1", "page", "0:0"), node("0:2", "page", "0:0", { internal: true }),
      node("r:btn", "component", "0:2", { name: "Button", ext: fig("btn"), fills: [solid("r:v")], styleRefs: { fill: "r:s" } }),
      node("r:i", "instance", "r:btn", { ext: fig("btn-i"), component: { componentId: "r:icon", overrides: [] } }),
      node("r:t", "text", "r:btn", { name: "btn-t", ext: fig("old-t") }),
      node("r:icon", "component", "0:2", { name: "_Icon", ext: fig("icon") }),
      node("inst", "instance", "0:1", { component: { componentId: "r:btn", overrides: [{ path: ["old-t"], props: { name: "Label" } }] } }),
      node("box", "frame", "0:1", { fills: [solid("r:v")], styleRefs: { fill: "r:s" } }),
    ], {
      variables: { "r:v": { id: "r:v", name: "brand", collectionId: "c", type: "color", key: "K-brand", sourceLibrary: lk, valuesByMode: { m: { r: 1, g: 0, b: 0, a: 1 } } } },
      variableCollections: { c: { id: "c", name: "Farben", modes: [{ id: "m", name: "Standard" }] } },
      styles: { "r:s": { id: "r:s", name: "Marke", type: "paint", key: "K-style", sourceLibrary: lk, paints: [solid("r:v")] } },
    });
    const keyed: MoqliDocument = {
      ...lib,
      variables: { ...lib.variables, "v:brand": { ...lib.variables["v:brand"]!, key: "K-brand" } },
      styles: { "s:brand": { ...lib.styles!["s:brand"]!, key: "K-style" } },
    };
    const r = linkFigmaLibrary(app, buildLibrary(keyed, LIB, "UI-Kit", 1));
    expect(r.stats).toMatchObject({ components: 2, styles: 1, variables: 1 });
    expect(r.remove.sort()).toEqual(["0:2", "r:btn", "r:icon"]);
    expect(r.dropStyles).toEqual(["r:s"]);
    expect(r.dropVariables).toEqual(["r:v"]);
    const inst = r.nodes.find((n) => n.id === "inst")!;
    expect(inst.component).toMatchObject({ componentId: `${pre}btn`, overrides: [{ path: ["btn-t"] }] });
    const box = r.nodes.find((n) => n.id === "box")!;
    expect(box.styleRefs).toEqual({ fill: `${pre}s:brand` });
    expect(box.fills[0]).toMatchObject({ variable: { variableId: `${pre}v:brand` } });
    expect(r.nodes.find((n) => n.id === `${pre}btn`)!.library).toMatchObject({ id: LIB });
  });

  it("tauscht eine Bibliothek gegen eine andere (Zuordnung über Namen)", () => {
    const pre = libraryPrefix(LIB);
    const target = docOf([node("0:0", "document", null), node("0:1", "page", "0:0")], { paths: {} });
    const r = importFromLibrary(target, snap, { components: [`${LIB}:btn`] });
    const d: MoqliDocument = {
      ...target, nodes: { ...target.nodes, ...Object.fromEntries(r.nodes.map((n) => [n.id, n])), inst: node("inst", "instance", "0:1", { component: { componentId: `${pre}btn`, overrides: [{ path: ["btn-t"], props: { name: "Label" } }] }, fills: [solid(`${pre}v:brand`)] }) },
      variables: r.variables, variableCollections: r.collections, styles: r.styles,
    };
    // Marke B: gleiche Namen, andere IDs und Werte
    const LIB_B = "99999999-2222-3333-4444-555555555555";
    const b = docOf([
      node("0:0", "document", null), node("0:1", "page", "0:0"),
      node("I", "component", "0:1", { name: "_Icon" }),
      node("B", "component", "0:1", { name: "Button", fills: [solid("V")] }),
      node("B-i", "instance", "B", { name: "btn-i", component: { componentId: "I", overrides: [] } }),
      node("B-t", "text", "B", { name: "btn-t" }),
    ], {
      variables: { V: { id: "V", name: "brand", collectionId: "C", type: "color", valuesByMode: { m: { r: 0, g: 1, b: 0, a: 1 } } } },
      variableCollections: { C: { id: "C", name: "Farben", modes: [{ id: "m", name: "Standard" }] } },
      styles: { S: { id: "S", name: "Marke", type: "paint", paints: [solid("V")] } },
    });
    const sw = swapLibrary(d, LIB, buildLibrary(b, LIB_B, "Marke B", 1));
    const preB = libraryPrefix(LIB_B);
    const inst = sw.nodes.find((n) => n.id === "inst")!;
    expect(inst.component).toMatchObject({ componentId: `${preB}B`, overrides: [{ path: ["B-t"] }] });
    expect(inst.fills[0]).toMatchObject({ variable: { variableId: `${preB}V` } });
    expect(sw.remove).toContain(`${pre}btn`);
    expect(sw.remove).toContain(libraryPageId(LIB));
    expect(sw.dropStyles).toEqual([`${pre}s:brand`]);
    expect(sw.dropVariables).toContain(`${pre}v:brand`);
    expect(sw.stats).toMatchObject({ components: 2, styles: 1 });
  });
});

describe("Kopien aus fremden Figma-Bibliotheken", () => {
  const color = { r: 0, g: 0, b: 0, a: 1 };
  const fremd = (id: string, name: string, extra = {}) => ({ id, name, collectionId: "fc", type: "color" as const, valuesByMode: { fm: color }, sourceLibrary: "lk-x", key: `k-${id}`, ...extra });
  const d = docOf([node("0:0", "document", null), node("0:1", "page", "0:0"), node("card", "component", "0:1", { name: "Card", fills: [solid("f:used")] })], {
    variables: {
      own: { id: "own", name: "Eigen", collectionId: "c", type: "color", valuesByMode: { m: { alias: "f:alias" } } },
      "f:used": fremd("f:used", "Benutzt"), "f:alias": fremd("f:alias", "Alias-Ziel"), "f:unused": fremd("f:unused", "Unbenutzt"),
      "g:unused": { id: "g:unused", name: "x", collectionId: "gc", type: "color", valuesByMode: { gm: color }, sourceLibrary: "lk-x" },
    },
    variableCollections: { c: { id: "c", name: "Eigen", modes: [{ id: "m", name: "Standard" }] }, fc: { id: "fc", name: " Fremd", modes: [{ id: "fm", name: "Wert" }] }, gc: { id: "gc", name: "Ganz fremd", modes: [{ id: "gm", name: "Wert" }], sourceLibrary: "lk-x" } },
  });
  it("veröffentlicht nur, was eigene Inhalte brauchen", () => {
    const s = buildLibrary(d, LIB, "Tokens", 1);
    expect(s.variables.map((v) => v.id).sort()).toEqual(["f:alias", "f:used", "own"]);
    expect(s.collections.map((c) => c.id).sort()).toEqual(["c", "fc"]);
  });
});

describe("Figma-Kopien ohne Schlüssel über die Quell-ID verknüpfen", () => {
  it("ersetzt Kopien der Tokens-Bibliothek, wenn die Bibliothek als Datei importiert wurde", () => {
    const color = { r: 0, g: 0.4, b: 1, a: 1 };
    const tokens = docOf([node("0:0", "document", null), node("0:1", "page", "0:0")], {
      variables: {
        "1:179": { id: "1:179", name: "Colors/Neutral/White", collectionId: "1:76", type: "color", valuesByMode: { "1:0": color } },
        "1:200": { id: "1:200", name: "Typography/Font family/Base", collectionId: "1:76", type: "string", valuesByMode: { "1:0": "Segoe UI" } },
      },
      variableCollections: { "1:76": { id: "1:76", name: "Global", modes: [{ id: "1:0", name: "Value" }] } },
    });
    const snap = buildLibrary(tokens, LIB, "Tokens", 1);
    const copy = (id: string, name: string, type: "color" | "string", sourceId: string, val: unknown) => ({ id, name, collectionId: "249:1", type, valuesByMode: { "249:0": val }, sourceLibrary: "lk-81f1", key: `k${id}`, sourceId });
    const app = docOf([
      node("0:0", "document", null), node("0:1", "page", "0:0"),
      node("t", "text", "0:1", { fills: [solid("249:2")], bindings: { fontFamily: "249:3" }, visibleVariable: "249:3" }),
      node("c", "component", "0:1"),
      node("i", "instance", "0:1", { component: { componentId: "c", overrides: [{ path: ["x"], props: { bindings: { fontFamily: "249:3" }, visibleVariable: "249:3" } }] } }),
    ], {
      variables: {
        "249:2": copy("249:2", "Colors/Neutral/White", "color", "1:179", color),
        "249:3": copy("249:3", "Typography/Font family/Base", "string", "1:200", "Segoe UI"),
        // gleiche Quell-ID, anderer Name → nicht zuordnen
        "9:9": { ...copy("9:9", "Fremd", "color", "1:179", color), sourceLibrary: "lk-other", collectionId: "9:1" },
      },
      variableCollections: { "249:1": { id: "249:1", name: "Global", modes: [{ id: "249:0", name: "Value" }], sourceLibrary: "lk-81f1" } },
    });
    const r = linkFigmaLibrary(app, snap);
    expect(r.stats.variables).toBe(2);
    expect(r.dropVariables.sort()).toEqual(["249:2", "249:3"]);
    expect(r.dropCollections).toEqual(["249:1"]);
    const t = r.nodes.find((n) => n.id === "t")!;
    expect(t.bindings?.fontFamily).toBe(`${libraryPrefix(LIB)}1:200`);
    expect((t.fills[0] as { variable?: { variableId: string } }).variable?.variableId).toBe(`${libraryPrefix(LIB)}1:179`);
    expect(t.visibleVariable).toBe(`${libraryPrefix(LIB)}1:200`);
    // Bindungen in Instanz-Overrides ziehen mit
    const o = r.nodes.find((n) => n.id === "i")!.component!.overrides[0]!.props;
    expect(o.bindings?.fontFamily).toBe(`${libraryPrefix(LIB)}1:200`);
    expect(o.visibleVariable).toBe(`${libraryPrefix(LIB)}1:200`);
  });

  it("übernimmt mehrfache Kopien derselben Figma-Komponente (gleicher Schlüssel) je nach Verweis", () => {
    const fig = (key: string) => ({ ext: { figma: { componentKey: key } } }) as Partial<Node>;
    const dup = docOf([
      node("0:0", "document", null), node("0:1", "page", "0:0"),
      node("ico-a", "component", "0:1", { name: "_Icon", ...fig("k-icon") }),
      node("ico-b", "component", "0:1", { name: "_Icon", ...fig("k-icon") }),
      node("card", "component", "0:1", { name: "Card" }),
      node("card-1", "instance", "card", { component: { componentId: "ico-a", overrides: [] } }),
      node("card-2", "instance", "card", { component: { componentId: "ico-b", overrides: [] } }),
    ]);
    const s = buildLibrary(dup, LIB, "Kit", 1, "2026-11-22T00:00:00Z");
    const target = docOf([node("0:0", "document", null), node("0:1", "page", "0:0")], { paths: {} });
    const r = importFromLibrary(target, s, { components: [`${LIB}:card`] });
    const ids = new Set(r.nodes.map((n) => n.id));
    const dangling = r.nodes.filter((n) => n.component && !ids.has(n.component.componentId));
    expect(dangling).toEqual([]);
    expect(ids.has(`${libraryPrefix(LIB)}ico-a`) && ids.has(`${libraryPrefix(LIB)}ico-b`)).toBe(true);
  });
});
