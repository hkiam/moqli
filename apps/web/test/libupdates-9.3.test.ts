import { describe, expect, it } from "vitest";
import { buildLibrary, importFromLibrary, libraryPrefix, libraryUsage, refreshFromLibrary, withLibraryImport, type MoqliDocument, type Node, type Paint } from "@moqli/model";
import { forcedEntries, laterVersion, rememberLater, showUpdateHint, skipFor, updateEntries, variableValues } from "../src/libupdates.ts";

const solid = (r: number, variableId?: string): Paint => ({ type: "solid", color: { r, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: "normal", ...(variableId ? { variable: { variableId } } : {}) });
const node = (id: string, type: Node["type"], parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
}) as Node;
const docOf = (nodes: Node[], extra: Partial<MoqliDocument> = {}): MoqliDocument =>
  ({ modelVersion: 1, name: "", rootId: "0:0", nodes: Object.fromEntries(nodes.map((n) => [n.id, n])), paths: {}, variables: {}, variableCollections: {}, assets: {}, ...extra });

const LIB = "11111111-2222-3333-4444-555555555555";
const pre = libraryPrefix(LIB);
const libDoc = (v: { btn: number; card: number; style: number; brand: number }) => docOf([
  node("0:0", "document", null), node("0:1", "page", "0:0"),
  node("btn", "component", "0:1", { name: "Button", fills: [solid(v.btn)] }),
  node("card", "component", "0:1", { name: "Card", fills: [solid(v.card)] }),
  node("card-b", "instance", "card", { component: { componentId: "btn", overrides: [] } }),
], {
  variables: { brand: { id: "brand", name: "Marke", collectionId: "c", type: "color", valuesByMode: { m1: { r: v.brand, g: 0, b: 0, a: 1 }, m2: { alias: "base" } } }, base: { id: "base", name: "Basis", collectionId: "c", type: "color", valuesByMode: { m1: { r: 0, g: 0, b: 1, a: 1 }, m2: { r: 0, g: 0, b: 1, a: 1 } } } },
  variableCollections: { c: { id: "c", name: "Farben", modes: [{ id: "m1", name: "Hell" }, { id: "m2", name: "Dunkel" }] } },
  styles: { s: { id: "s", name: "Fläche", type: "paint", paints: [solid(v.style)] } },
});

const v1 = buildLibrary(libDoc({ btn: 0.1, card: 0.1, style: 0.1, brand: 0.1 }), LIB, "Kit", 1);
// v2: Button, Stil und Marke geändert; Card unverändert
const v2 = buildLibrary(libDoc({ btn: 0.5, card: 0.1, style: 0.5, brand: 0.5 }), LIB, "Kit", 2);

function fileWithV1(): MoqliDocument {
  const base = docOf([node("0:0", "document", null), node("0:1", "page", "0:0")]);
  const r = importFromLibrary(base, v1, { components: [`${LIB}:btn`, `${LIB}:card`], styles: ["s"], variables: ["brand", "base"] });
  return withLibraryImport(base, r);
}

describe("Bibliotheks-Updates gezielt (Welle 9.3)", () => {
  it("listet nur geänderte verwendete Einträge", () => {
    const doc = fileWithV1();
    const e = updateEntries(doc, v2, v1);
    expect(e.map((x) => [x.kind, x.name, x.change])).toEqual([["component", "Button", "changed"], ["style", "Fläche", "changed"], ["variable", "Marke", "changed"]]);
    expect(e[0]).toMatchObject({ localId: `${pre}btn`, from: 1 });
  });

  it("ohne alten Schnappschuss gilt alles Ältere als geändert", () => {
    const e = updateEntries(fileWithV1(), v2);
    expect(e.filter((x) => x.kind === "component").map((x) => x.name)).toEqual(["Button", "Card"]);
  });

  it("meldet Entferntes ohne Häkchen-Möglichkeit", () => {
    const lib3 = libDoc({ btn: 0.5, card: 0.1, style: 0.5, brand: 0.5 });
    delete lib3.nodes["card"]; delete lib3.nodes["card-b"];
    const v3 = buildLibrary(lib3, LIB, "Kit", 3);
    const e = updateEntries(fileWithV1(), v3, v1);
    const card = e.find((x) => x.name === "Card")!;
    expect(card.change).toBe("removed");
    expect(skipFor(e, new Set()).components).not.toContain(`${LIB}:card`);
  });

  it("übernimmt nur Ausgewähltes; der Rest bleibt auf seiner Version", () => {
    const doc = fileWithV1();
    const e = updateEntries(doc, v2, v1);
    const skip = skipFor(e, new Set(["component:" + `${LIB}:btn`]));
    expect(skip).toEqual({ components: [], styles: ["s"], variables: ["brand"] });
    const r = refreshFromLibrary(doc, v2, { skip });
    const after = withLibraryImport(doc, r);
    expect(after.nodes[`${pre}btn`]!.library!.version).toBe(2);
    expect(after.nodes[`${pre}btn`]!.fills[0]).toMatchObject({ color: { r: 0.5 } });
    // unveränderte Card kommt mit (Versionsangabe), ausgelassener Stil und Variable bleiben
    expect(after.nodes[`${pre}card`]!.library!.version).toBe(2);
    expect(after.styles![`${pre}s`]!.library!.version).toBe(1);
    expect(after.variables[`${pre}brand`]!.library!.version).toBe(1);
    expect(libraryUsage(after).get(LIB)!.version).toBe(1);
    expect(forcedEntries(e, skip, r)).toEqual([]);
    // danach: nur noch Stil und Variable offen
    expect(updateEntries(after, v2, v1).map((x) => x.kind)).toEqual(["style", "variable"]);
  });

  it("nennt Ausgelassenes, das als Abhängigkeit trotzdem mitkommt", () => {
    const doc = fileWithV1();
    const e = updateEntries(doc, v2, v1);
    // Button ausgelassen, Card übernommen – Card enthält eine Button-Instanz
    const skip = skipFor(e, new Set(["style:s", "variable:brand"]));
    const r = refreshFromLibrary(doc, v2, { skip });
    expect(forcedEntries(e, skip, r).map((x) => x.name)).toEqual(["Button"]);
  });

  it("zeigt Variablenwerte je Mode", () => {
    const doc = fileWithV1();
    const vals = variableValues(doc, doc.variables[`${pre}brand`]!);
    expect(vals).toEqual([{ mode: "Hell", text: "#1A0000", color: "#1a0000" }, { mode: "Dunkel", text: "→ Basis" }]);
  });

  it("„Später“ merkt die Version je Nutzer und Datei", () => {
    const mem = new Map<string, string>();
    const st = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
    expect(laterVersion("u1", "f1", LIB, st)).toBeUndefined();
    rememberLater("u1", "f1", LIB, 2, st);
    expect(laterVersion("u1", "f1", LIB, st)).toBe(2);
    expect(laterVersion("u2", "f1", LIB, st)).toBeUndefined();
    expect(laterVersion("u1", "f2", LIB, st)).toBeUndefined();
    expect(showUpdateHint(2, 2)).toBe(false);
    expect(showUpdateHint(3, 2)).toBe(true);
    expect(showUpdateHint(2, undefined)).toBe(true);
    // kaputter oder gesperrter Speicher stört nicht
    expect(laterVersion("u1", "f1", LIB, { getItem: () => "{kaputt" } as never)).toBeUndefined();
    expect(() => rememberLater("u1", "f1", LIB, 3, { getItem: () => null, setItem: () => { throw new Error("voll"); } })).not.toThrow();
  });
});

describe("Nachher-Vorschau", () => {
  it("zieht gebundene Farben auf die neuen Variablenwerte nach", async () => {
    const { withBoundValues } = await import("../src/libupdates.ts");
    const doc = fileWithV1();
    doc.nodes["box"] = node("box", "frame", "0:1", { fills: [solid(0.1, `${pre}brand`)] });
    const after = withBoundValues(withLibraryImport(doc, refreshFromLibrary(doc, v2)));
    expect(after.nodes["box"]!.fills[0]).toMatchObject({ color: { r: 0.5 } });
  });
});
