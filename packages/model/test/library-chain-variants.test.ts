/**
 * Kette mit Teil-Sets: Bausteine (L2) bringen aus dem Fundament (L1) nur die Variante „A“ eines Sets mit, die
 * Anwendung hat zusätzlich „B“ direkt aus L1 übernommen. Ein Abgleich mit L2 darf „B“ nicht löschen
 * (Fach-Client: Designsystem-Knöpfe „Primary/Disabled“ und „Subtle“ verschwanden beim Abgleich mit den Fachbausteinen).
 */
import { describe, expect, it } from "vitest";
import { buildLibrary, importFromLibrary, libraryPrefix, refreshFromLibrary, withLibraryImport, type MoqliDocument, type Node } from "../src/index.ts";

const node = (id: string, type: Node["type"], parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
}) as Node;
const docOf = (nodes: Node[]): MoqliDocument =>
  ({ modelVersion: 1, name: "", rootId: "0:0", nodes: Object.fromEntries(nodes.map((n) => [n.id, n])), paths: {}, variables: {}, variableCollections: {}, assets: {}, styles: {} });
const empty = () => docOf([node("0:0", "document", null), node("0:1", "page", "0:0")]);

const L1 = "aaaaaaaa-0000-0000-0000-000000000001", L2 = "bbbbbbbb-0000-0000-0000-000000000002";
const p1 = libraryPrefix(L1), p2 = libraryPrefix(L2);

const fundament = buildLibrary(docOf([
  node("0:0", "document", null), node("0:1", "page", "0:0"),
  node("set", "component-set", "0:1", { name: "Knopf" }),
  node("a", "component", "set", { name: "Art=A", position: "a" }), node("a-t", "text", "a", { name: "Text" }),
  node("b", "component", "set", { name: "Art=B", position: "b" }), node("b-t", "text", "b", { name: "Text" }),
]), L1, "Fundament", 1);

function bausteine(v: number) {
  let d = empty();
  d = withLibraryImport(d, importFromLibrary(d, fundament, { components: [`${L1}:set`] }));
  d = { ...d, nodes: { ...d.nodes,
    dlg: node("dlg", "component", "0:1", { name: `Dialog v${v}` }),
    "dlg-ok": node("dlg-ok", "instance", "dlg", { component: { componentId: `${p1}a`, overrides: [] } }),
  } };
  return buildLibrary(d, L2, "Bausteine", v);
}

describe("Teil-Sets in Bibliotheksketten", () => {
  it("Abgleich mit der nachgelagerten Bibliothek behält direkt übernommene Varianten", () => {
    let app = empty();
    app = withLibraryImport(app, importFromLibrary(app, bausteine(1), { components: [`${L2}:dlg`] }));
    expect(app.nodes[`${p1}b`]).toBeUndefined();
    // Variante B direkt aus L1 dazunehmen und benutzen
    app = withLibraryImport(app, importFromLibrary(app, fundament, { components: [`${L1}:set`], variants: { [`${L1}:set`]: ["b"] } }));
    expect(app.nodes[`${p1}b`]).toBeDefined();
    app = { ...app, nodes: { ...app.nodes, use: node("use", "instance", "0:1", { component: { componentId: `${p1}b`, overrides: [] } }) } };

    const r = refreshFromLibrary(app, bausteine(2));
    expect(r.remove).not.toContain(`${p1}b`);
    expect(r.remove).not.toContain(`${p1}b-t`);
    app = withLibraryImport(app, r);
    expect(app.nodes[`${p1}b`]?.parentId).toBe(`${p1}set`);
    expect(app.nodes[`${p1}b-t`]?.parentId).toBe(`${p1}b`);
    expect(app.nodes[`${p2}dlg`]?.name).toBe("Dialog v2");
    // die Liste aller Varianten des Sets bleibt erhalten (Editor bietet fehlende an)
    expect(app.nodes[`${p1}set`]?.library?.variants?.map((v) => v.name)).toEqual(["Art=A", "Art=B"]);
  });

  it("die eigene Bibliothek darf Varianten weiterhin entfernen", () => {
    let app = empty();
    app = withLibraryImport(app, importFromLibrary(app, fundament, { components: [`${L1}:set`], variants: { [`${L1}:set`]: ["a", "b"] } }));
    const ohneB = buildLibrary(docOf([
      node("0:0", "document", null), node("0:1", "page", "0:0"),
      node("set", "component-set", "0:1", { name: "Knopf" }),
      node("a", "component", "set", { name: "Art=A" }), node("a-t", "text", "a", { name: "Text" }),
    ]), L1, "Fundament", 2);
    expect(refreshFromLibrary(app, ohneB).remove).toContain(`${p1}b`);
  });

  it("Abgleich holt fehlende, aber benutzte Varianten nach (Reparatur)", () => {
    let app = empty();
    app = withLibraryImport(app, importFromLibrary(app, fundament, { components: [`${L1}:set`] }));
    expect(app.nodes[`${p1}a`]).toBeDefined();
    expect(app.nodes[`${p1}b`]).toBeUndefined();
    // Instanz verweist auf die fehlende Variante B, eine andere tauscht per Override auf B
    app = { ...app, nodes: { ...app.nodes,
      kaputt: node("kaputt", "instance", "0:1", { component: { componentId: `${p1}b`, overrides: [] } }),
    } };
    const r = refreshFromLibrary(app, fundament);
    app = withLibraryImport(app, r);
    expect(app.nodes[`${p1}b`]?.parentId).toBe(`${p1}set`);
    expect(app.nodes[`${p1}b-t`]).toBeDefined();
    // vorhandene Variante bleibt
    expect(app.nodes[`${p1}a`]).toBeDefined();
    expect(r.remove).toEqual([]);
  });
});
