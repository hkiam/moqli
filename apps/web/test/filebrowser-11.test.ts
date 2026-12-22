/** Dateibrowser-Ansicht (Welle 11.3): Sortierung, Typfilter, Mehrfachauswahl, Ersatzbild, gemerkte Ansicht */
import { describe, expect, it } from "vitest";
import { templateGroups, clickSelect, DEFAULT_PREFS, defaultDir, dragIds, fileType, filterFiles, knownEmpty, parsePrefs, previewLabel, pruneSelection, sortFiles, type BrowserFile } from "../src/filebrowser.ts";

const page = (name: string, nodeCount = 3, internal = false) => ({ id: name, name, internal, nodeCount });
const f = (id: string, name: string, created: string, updated: string, extra: Partial<BrowserFile> = {}): BrowserFile =>
  ({ id, name, createdAt: `2026-11-${created}T00:00:00Z`, updatedAt: `2026-11-${updated}T00:00:00Z`, pages: [page("Seite 1")], ...extra });

const files = [
  f("a", "Datei 10", "01", "05"),
  f("b", "datei 2", "03", "04", { library: true }),
  f("c", "Ärzte-App", "02", "09", { source: { format: "figma" } }),
];

describe("sortFiles", () => {
  it("Name natürlich und ohne Groß-/Kleinschreibung, Daten nach Richtung", () => {
    expect(sortFiles(files, "name", "asc").map((x) => x.id)).toEqual(["c", "b", "a"]);
    expect(sortFiles(files, "name", "desc").map((x) => x.id)).toEqual(["a", "b", "c"]);
    expect(sortFiles(files, "updated", "desc").map((x) => x.id)).toEqual(["c", "a", "b"]);
    expect(sortFiles(files, "created", "asc").map((x) => x.id)).toEqual(["a", "c", "b"]);
    expect(defaultDir("name")).toBe("asc");
    expect(defaultDir("created")).toBe("desc");
  });
  it("ändert die Eingabe nicht", () => {
    const before = files.map((x) => x.id);
    sortFiles(files, "name", "asc");
    expect(files.map((x) => x.id)).toEqual(before);
  });
});

describe("Typfilter", () => {
  it("Bibliotheken, Importiertes, Design-Dateien", () => {
    expect(files.map(fileType)).toEqual(["design", "library", "imported"]);
    expect(filterFiles(files, "all")).toHaveLength(3);
    expect(filterFiles(files, "library").map((x) => x.id)).toEqual(["b"]);
    expect(filterFiles(files, "imported").map((x) => x.id)).toEqual(["c"]);
    expect(filterFiles(files, "design").map((x) => x.id)).toEqual(["a", "c"]);
  });
});

describe("Mehrfachauswahl", () => {
  const order = ["a", "b", "c", "d"];
  it("Klick wählt eine, ⌘ schaltet um, ⇧ wählt den Bereich ab dem Anker", () => {
    let r = clickSelect(new Set(), undefined, "b", order, {});
    expect([...r.sel]).toEqual(["b"]);
    r = clickSelect(r.sel, r.anchor, "d", order, { meta: true });
    expect([...r.sel].sort()).toEqual(["b", "d"]);
    r = clickSelect(r.sel, r.anchor, "d", order, { meta: true });
    expect([...r.sel]).toEqual(["b"]);
    r = clickSelect(new Set(["b"]), "b", "d", order, { shift: true });
    expect([...r.sel]).toEqual(["b", "c", "d"]);
    expect(r.anchor).toBe("b");
    // ⇧ rückwärts, ⌘⇧ ergänzt
    expect([...clickSelect(new Set(["c"]), "c", "a", order, { shift: true }).sel]).toEqual(["a", "b", "c"]);
    expect([...clickSelect(new Set(["d"]), "a", "b", order, { shift: true, meta: true }).sel].sort()).toEqual(["a", "b", "d"]);
  });
  it("Auswahl bereinigen, gezogene Dateien", () => {
    expect([...pruneSelection(new Set(["a", "x"]), order)]).toEqual(["a"]);
    expect(dragIds(new Set(["a", "b"]), "a")).toEqual(["a", "b"]);
    expect(dragIds(new Set(["a", "b"]), "c")).toEqual(["c"]);
  });
});

describe("Ersatzbild", () => {
  it("Name der ersten sichtbaren Seite, leer nur ohne Inhalt", () => {
    expect(previewLabel({ pages: [page("intern", 4, true), page("Start", 0)] })).toBe("Start");
    expect(previewLabel({ pages: [] })).toBe("Leere Datei");
    expect(knownEmpty({ pages: [page("Start", 0), page("intern", 5, true)] })).toBe(true);
    expect(knownEmpty({ pages: [page("Start", 0), page("Zwei", 1)] })).toBe(false);
  });
});

describe("gemerkte Ansicht", () => {
  it("liest gültige Werte und fällt sonst zurück", () => {
    expect(parsePrefs(null)).toEqual(DEFAULT_PREFS);
    expect(parsePrefs("{kaputt")).toEqual(DEFAULT_PREFS);
    expect(parsePrefs(JSON.stringify({ view: "list", sort: "name", dir: "asc", type: "library" }))).toEqual({ view: "list", sort: "name", dir: "asc", type: "library" });
    expect(parsePrefs(JSON.stringify({ view: "kacheln", sort: "größe" }))).toEqual(DEFAULT_PREFS);
  });
});

describe("Vorlagengruppen (Welle 11.4)", () => {
  it("eigene zuerst, sortiert, leere Gruppen fallen weg", () => {
    const t = (name: string, scope: "user" | "org") => ({ name, scope });
    expect(templateGroups([t("B", "org"), t("Z", "user"), t("a", "user")]).map((g) => [g.title, g.items.map((x) => x.name)])).toEqual([
      ["Meine Vorlagen", ["a", "Z"]], ["Vorlagen der Organisation", ["B"]],
    ]);
    expect(templateGroups([t("B", "org")]).map((g) => g.scope)).toEqual(["org"]);
    expect(templateGroups([])).toEqual([]);
  });
});
