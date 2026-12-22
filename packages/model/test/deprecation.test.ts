/**
 * Veraltete Komponenten, Variablen und Stile: Verwendungen finden, Ersatz über Bibliotheken mitliefern,
 * Verwendungen umstellen, Versionshinweis „Veraltet“.
 */
import { describe, expect, it } from "vitest";
import { buildLibrary, deprecatedUsage, diffLibraries, importFromLibrary, libraryPrefix, replaceDeprecated, withLibraryImport, type MoqliDocument, type Node, type Paint } from "../src/index.ts";

const solid = (variableId?: string): Paint => ({ type: "solid", color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: "normal", ...(variableId ? { variable: { variableId } } : {}) });
const node = (id: string, type: Node["type"], parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
}) as Node;
const docOf = (nodes: Node[], extra: Partial<MoqliDocument> = {}): MoqliDocument =>
  ({ modelVersion: 1, name: "", rootId: "0:0", nodes: Object.fromEntries(nodes.map((n) => [n.id, n])), paths: {}, variables: {}, variableCollections: {}, assets: {}, styles: {}, ...extra });

const LIB = "cccccccc-0000-0000-0000-000000000003";
const pre = libraryPrefix(LIB);

/** Bibliothek: alter Knopf (veraltet → Set „Button“ mit Varianten), alte Farbe → neue Farbe, alter Stil → neuer Stil */
function library(deprecate: boolean) {
  return docOf([
    node("0:0", "document", null), node("0:1", "page", "0:0"),
    node("old", "component", "0:1", { name: "Knopf alt", ...(deprecate ? { deprecated: { note: "Bitte Button verwenden", replacement: "set" } } : {}) }),
    node("set", "component-set", "0:1", { name: "Button" }),
    node("v1", "component", "set", { name: "Größe=Klein" }),
    node("v2", "component", "set", { name: "Größe=Groß" }),
  ], {
    variables: {
      "v:old": { id: "v:old", name: "alt", collectionId: "c", type: "color", valuesByMode: { m: { r: 1, g: 0, b: 0, a: 1 } }, ...(deprecate ? { deprecated: { replacement: "v:new" } } : {}) },
      "v:new": { id: "v:new", name: "neu", collectionId: "c", type: "color", valuesByMode: { m: { r: 0, g: 0, b: 1, a: 1 } } },
    },
    variableCollections: { c: { id: "c", name: "Farben", modes: [{ id: "m", name: "Standard" }] } },
    styles: {
      "s:old": { id: "s:old", name: "Schatten alt", type: "effect", effects: [], ...(deprecate ? { deprecated: { note: "entfällt", replacement: "s:new" } } : {}) },
      "s:new": { id: "s:new", name: "Schatten neu", type: "effect", effects: [] },
    },
  });
}

describe("Veraltete Einträge", () => {
  it("findet Verwendungen in der eigenen Datei und stellt um (Variante passend)", () => {
    const d0 = library(true);
    const d = { ...d0, nodes: { ...d0.nodes,
      i1: node("i1", "instance", "0:1", { component: { componentId: "old", overrides: [] }, fills: [solid("v:old")], styleRefs: { effect: "s:old" } }),
    } };
    const uses = deprecatedUsage(d);
    expect(uses.map((u) => [u.kind, u.id, u.nodes])).toEqual(expect.arrayContaining([["component", "old", ["i1"]], ["variable", "v:old", ["i1"]], ["style", "s:old", ["i1"]]]));
    expect(uses.find((u) => u.kind === "component")!.note).toBe("Bitte Button verwenden");
    const r = replaceDeprecated(d);
    expect(r.missing).toEqual([]);
    expect(r.updates.i1!.component!.componentId).toBe("v1");
    expect(r.updates.i1!.fills![0]).toMatchObject({ variable: { variableId: "v:new" }, color: { b: 1 } });
    expect(r.updates.i1!.styleRefs).toEqual({ effect: "s:new" });
    expect(r.replaced).toBe(3);
  });

  it("liefert den Ersatz über die Bibliothek mit und stellt in der Nutzerdatei um", () => {
    const snap = buildLibrary(library(true), LIB, "Basis", 2);
    const old = snap.components.find((c) => c.id === "old")!;
    expect(old.nodes[0]!.deprecated).toMatchObject({ replacement: "set", replacementKey: `${LIB}:set` });
    expect(snap.variables.find((v) => v.id === "v:old")!.deprecated!.replacementKey).toBe(`${LIB}:v:new`);
    let app = docOf([node("0:0", "document", null), node("0:1", "page", "0:0")]);
    app = withLibraryImport(app, importFromLibrary(app, snap, { components: [`${LIB}:old`] }));
    app = { ...app, nodes: { ...app.nodes, u: node("u", "instance", "0:1", { component: { componentId: `${pre}old`, overrides: [] } }) } };
    // der Ersatz kommt als Abhängigkeit mit (versteckt), die Kopie verweist auf seine lokale ID
    expect(app.nodes[`${pre}old`]!.deprecated).toMatchObject({ replacement: `${pre}set`, replacementKey: `${LIB}:set` });
    expect(app.nodes[`${pre}set`]?.type).toBe("component-set");
    const after = replaceDeprecated(app);
    expect(after.missing).toEqual([]);
    expect(after.updates.u!.component!.componentId).toBe(`${pre}v1`);
    // Bibliothekskopien selbst zählen nicht als Verwendung
    expect(deprecatedUsage(app).flatMap((u) => u.nodes)).toEqual(["u"]);
    // fehlt der Ersatz, nennt das Ergebnis den Schlüssel zum Nachladen
    const { [`${pre}set`]: _s, [`${pre}v1`]: _1, [`${pre}v2`]: _2, ...rest } = app.nodes;
    expect(replaceDeprecated({ ...app, nodes: rest }).missing).toEqual([{ kind: "component", id: `${pre}old`, name: "Knopf alt", replacementKey: `${LIB}:set`, libraryId: LIB }]);
  });

  it("Versionshinweis nennt neu veraltete Einträge", () => {
    const a = buildLibrary(library(false), LIB, "Basis", 1);
    const b = buildLibrary(library(true), LIB, "Basis", 2);
    const diff = diffLibraries(a, b);
    expect(diff.changes.filter((c) => c.deprecated !== undefined).map((c) => [c.kind, c.name, c.deprecated])).toEqual(expect.arrayContaining([
      ["component", "Knopf alt", "Bitte Button verwenden"], ["variable", "alt", ""], ["style", "Schatten alt", "entfällt"],
    ]));
    expect(diff.summary).toContain("Veraltet: 3");
    expect(diff.breaking).toBe(false);
  });
});
