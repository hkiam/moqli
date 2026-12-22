/**
 * Bibliotheksketten: Fundament (L1) → Bausteine (L2) → Anwendung. Kopien aus L1, die L2 mitbringt, landen mit
 * der ID und Herkunft von L1 in der Anwendung – keine Dubletten; je Datei gilt eine L1-Version (festgehalten,
 * sonst die höhere).
 */
import { describe, expect, it } from "vitest";
import { buildLibrary, diffLibraries, importFromLibrary, libraryPageId, libraryPrefix, libraryUsage, refreshFromLibrary, upstreamLibraries, withLibraryImport, type MoqliDocument, type Node, type Paint } from "../src/index.ts";

const solid = (variableId?: string): Paint => ({ type: "solid", color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: "normal", ...(variableId ? { variable: { variableId } } : {}) });
const node = (id: string, type: Node["type"], parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
}) as Node;
const docOf = (nodes: Node[], extra: Partial<MoqliDocument> = {}): MoqliDocument =>
  ({ modelVersion: 1, name: "", rootId: "0:0", nodes: Object.fromEntries(nodes.map((n) => [n.id, n])), paths: {}, variables: {}, variableCollections: {}, assets: {}, styles: {}, ...extra });
const empty = () => docOf([node("0:0", "document", null), node("0:1", "page", "0:0")]);

const L1 = "aaaaaaaa-0000-0000-0000-000000000001", L2 = "bbbbbbbb-0000-0000-0000-000000000002";
const p1 = libraryPrefix(L1), p2 = libraryPrefix(L2);

/** Fundament: Knopf mit Markenfarbe (Version wählbar über den Namen) */
const fundament = (label: string) => docOf([
  node("0:0", "document", null), node("0:1", "page", "0:0"),
  node("btn", "component", "0:1", { name: "Knopf", fills: [solid("v:brand")] }),
  node("btn-t", "text", "btn", { name: label }),
], {
  variables: { "v:brand": { id: "v:brand", name: "brand", collectionId: "c", type: "color", valuesByMode: { m: { r: 1, g: 0, b: 0, a: 1 } } } },
  variableCollections: { c: { id: "c", name: "Farben", modes: [{ id: "m", name: "Standard" }] } },
});
const l1v = (v: number) => buildLibrary(fundament(`Text v${v}`), L1, "Fundament", v);

/** Bausteine: übernimmt den Knopf aus L1 (Version v) und baut daraus „Dialog“ */
function bausteine(l1: ReturnType<typeof l1v>, v: number) {
  let d = empty();
  const r = importFromLibrary(d, l1, { components: [`${L1}:btn`] });
  d = withLibraryImport(d, r);
  d = { ...d, nodes: { ...d.nodes,
    dlg: node("dlg", "component", "0:1", { name: "Dialog" }),
    "dlg-ok": node("dlg-ok", "instance", "dlg", { component: { componentId: `${p1}btn`, overrides: [] } }),
  } };
  return buildLibrary(d, L2, "Bausteine", v);
}

const countKnopf = (d: MoqliDocument) => Object.values(d.nodes).filter((n) => n.library?.key === `${L1}:btn`).length;

describe("Bibliotheksketten", () => {
  it("Schnappschuss nennt vorgelagerte Bibliotheken", () => {
    const s = bausteine(l1v(1), 1);
    expect(s.upstream).toEqual([{ id: L1, name: "Fundament", version: 1 }]);
    // Kopien aus L1 sind nur Abhängigkeit, nicht als eigene Komponente angeboten
    expect(s.components.filter((c) => !c.hidden).map((c) => c.name)).toEqual(["Dialog"]);
  });

  it("übernimmt L1-Inhalte aus L2 mit L1-IDs: keine Dubletten neben direkt übernommenen", () => {
    let app = empty();
    app = withLibraryImport(app, importFromLibrary(app, l1v(1), { components: [`${L1}:btn`] }));
    const r = importFromLibrary(app, bausteine(l1v(1), 1), { components: [`${L2}:dlg`] });
    expect(r.conflicts).toBeUndefined();
    app = withLibraryImport(app, r);
    expect(countKnopf(app)).toBe(1);
    expect(app.nodes[`${p1}btn`]!.library).toEqual({ id: L1, key: `${L1}:btn`, version: 1 });
    expect(app.nodes[`${p1}btn`]!.parentId).toBe(libraryPageId(L1));
    // Dialog von L2 verweist auf den Knopf von L1
    expect(app.nodes[`${p2}dlg-ok`]!.component!.componentId).toBe(`${p1}btn`);
    expect(app.nodes[`${p2}dlg`]!.library).toMatchObject({ id: L2, version: 1 });
    // Variable nur einmal, als L1
    expect(Object.keys(app.variables)).toEqual([`${p1}v:brand`]);
    expect(app.variables[`${p1}v:brand`]!.library).toMatchObject({ id: L1 });
    expect([...libraryUsage(app).keys()].sort()).toEqual([L1, L2]);
  });

  it("legt die Seite der vorgelagerten Bibliothek an, wenn die Datei L1 nicht direkt nutzt", () => {
    const app = empty();
    const r = importFromLibrary(app, bausteine(l1v(1), 1), { components: [`${L2}:dlg`] });
    expect(r.nodes.find((n) => n.id === libraryPageId(L1))).toMatchObject({ type: "page", internal: true, name: "Bibliothek: Fundament" });
    expect(r.nodes.find((n) => n.id === `${p1}btn`)!.parentId).toBe(libraryPageId(L1));
  });

  it("Versionen: höhere gewinnt, festgehaltene bleibt", () => {
    let app = empty();
    app = withLibraryImport(app, importFromLibrary(app, l1v(1), { components: [`${L1}:btn`] }));
    // L2 bringt L1 v2 mit → Datei steigt auf v2
    const up = importFromLibrary(app, bausteine(l1v(2), 1), { components: [`${L2}:dlg`] });
    expect(up.conflicts).toEqual([expect.objectContaining({ libraryId: L1, have: 1, incoming: 2, kept: "incoming", reason: "older" })]);
    expect(up.nodes.find((n) => n.id === `${p1}btn`)!.library!.version).toBe(2);
    expect(up.nodes.find((n) => n.id === `${p1}btn-t`)!.name).toBe("Text v2");
    // festgehalten auf v1 → bleibt
    const pinned = importFromLibrary(app, bausteine(l1v(2), 1), { components: [`${L2}:dlg`] }, { pinned: { [L1]: 1 } });
    expect(pinned.conflicts).toEqual([expect.objectContaining({ kept: "have", reason: "pinned" })]);
    expect(pinned.nodes.find((n) => n.id === `${p1}btn`)).toBeUndefined();
    expect(Object.keys(pinned.variables)).toEqual([]);
    // Datei hat schon v3 → L2 mit v2 ändert nichts daran
    let v3 = empty();
    v3 = withLibraryImport(v3, importFromLibrary(v3, l1v(3), { components: [`${L1}:btn`] }));
    const older = importFromLibrary(v3, bausteine(l1v(2), 1), { components: [`${L2}:dlg`] });
    expect(older.conflicts).toEqual([expect.objectContaining({ have: 3, incoming: 2, kept: "have", reason: "newer" })]);
    expect(older.nodes.find((n) => n.id === `${p1}btn`)).toBeUndefined();
    expect(withLibraryImport(v3, older).nodes[`${p2}dlg-ok`]!.component!.componentId).toBe(`${p1}btn`);
  });

  it("Update von L2 bringt neue L1-Version mit; direktes L1-Update trifft dieselben Kopien", () => {
    let app = empty();
    app = withLibraryImport(app, importFromLibrary(app, bausteine(l1v(1), 1), { components: [`${L2}:dlg`] }));
    const r = refreshFromLibrary(app, bausteine(l1v(2), 2));
    app = withLibraryImport(app, r);
    expect(app.nodes[`${p1}btn`]!.library!.version).toBe(2);
    expect(app.nodes[`${p2}dlg`]!.library!.version).toBe(2);
    // L1 direkt auf v3
    app = withLibraryImport(app, refreshFromLibrary(app, l1v(3)));
    expect(countKnopf(app)).toBe(1);
    expect(app.nodes[`${p1}btn-t`]!.name).toBe("Text v3");
    expect(upstreamLibraries(app, L2)).toEqual([{ id: L1, name: "Fundament", version: 3 }]);
  });
});

describe("Versionen vergleichen", () => {
  it("erkennt Neues, Geändertes, Entferntes und brechende Änderungen", () => {
    const v1 = l1v(1);
    expect(diffLibraries(undefined, v1)).toMatchObject({ summary: "Erste Veröffentlichung", counts: { added: 2 } });
    expect(diffLibraries(v1, l1v(1)).summary).toBe("Keine inhaltlichen Änderungen");
    const changed = diffLibraries(v1, l1v(2));
    expect(changed.changes).toEqual([{ key: `${L1}:btn`, name: "Knopf", kind: "component", change: "changed" }]);
    expect(changed.breaking).toBe(false);
    expect(changed.summary).toBe("Geändert: 1 Komponente");
    // Knopf entfernt, Variable umbenannt → bricht
    const d = fundament("x");
    delete d.nodes["btn"]; delete d.nodes["btn-t"];
    d.variables["v:brand"] = { ...d.variables["v:brand"]!, name: "marke" };
    const br = diffLibraries(v1, buildLibrary(d, L1, "Fundament", 2));
    expect(br.breaking).toBe(true);
    expect(br.changes).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "component", change: "removed", breaking: "entfernt" }),
      expect.objectContaining({ kind: "variable", change: "changed", breaking: "umbenannt (vorher „brand“)" }),
    ]));
    expect(br.summary).toBe("Geändert: 1 Variable · Entfernt: 1 Komponente");
  });
});
