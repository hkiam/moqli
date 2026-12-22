/**
 * Welle 7.3: Bindungs-Popover – Suche (Umlaute tolerant), Gruppenbaum nach Collection und Gruppenpfad, Tastatur,
 * „Zuletzt verwendet“ je Typ im Browser-Speicher, Variablen der Datei mit Wert, Mode-Farbe und Bibliotheksmerker.
 */
import { describe, expect, it } from "vitest";
import type { MoqliDocument } from "@moqli/model";
import { bindRows, bindValueText, bindVariables, foldSearch, initialActive, leafName, matchesQuery, moveActive, readRecent, rememberRecent, RECENT_MAX, splitName, type BindVariable, type RecentStore } from "../src/bindpick.ts";

const v = (id: string, collection: string, path: string, extra: Partial<BindVariable> = {}): BindVariable => ({ id, name: `${collection} / ${path}`, collection, path, ...extra });
const vars = [
  v("p500", "Farben", "Primär/500"),
  v("p600", "Farben", "Primär/600"),
  v("white", "Farben", "Weiß"),
  v("g", "Farben", "Grün/Hell/100"),
  v("sp", "Abstände", "space-4"),
];
const labels = (rows: ReturnType<typeof bindRows>) => rows.map((r) => `${"  ".repeat(r.depth)}${r.kind === "header" ? `[${r.label}]` : r.label}`);

class Memory implements RecentStore {
  map = new Map<string, string>();
  getItem(k: string) { return this.map.get(k) ?? null; }
  setItem(k: string, value: string) { this.map.set(k, value); }
}

describe("Suche", () => {
  it("ist unabhängig von Groß-/Kleinschreibung, Umlauten und ihrer Umschreibung", () => {
    expect(foldSearch("Grün/Hell")).toBe("grun hell");
    expect(foldSearch("GRUEN")).toBe(foldSearch("grün"));
    expect(foldSearch("Straße")).toBe(foldSearch("strasse"));
    expect(matchesQuery(vars[3]!, "grun")).toBe(true);
    expect(matchesQuery(vars[3]!, "gruen 100")).toBe(true);
    expect(matchesQuery(vars[2]!, "weiss")).toBe(true);
    expect(matchesQuery(vars[0]!, "primar 6")).toBe(false);
    // die Collection gehört zum Suchtext
    expect(matchesQuery(vars[4]!, "abstande space")).toBe(true);
  });
});

describe("Gruppenbaum", () => {
  it("gliedert nach Collection und Gruppen, ungruppierte Variablen zuerst", () => {
    expect(labels(bindRows(vars))).toEqual([
      "[Farben]", "  Weiß", "  [Primär]", "    500", "    600", "  [Grün]", "    [Hell]", "      100",
      "[Abstände]", "  space-4",
    ]);
  });

  it("klappt Gruppen zu und zeigt beim Suchen alles Passende aufgeklappt", () => {
    const closed = bindRows(vars, { collapsed: new Set(["c:Farben/Primär", "c:Abstände"]) });
    expect(labels(closed)).toEqual(["[Farben]", "  Weiß", "  [Primär]", "  [Grün]", "    [Hell]", "      100", "[Abstände]"]);
    expect(closed.find((r) => r.kind === "header" && r.key === "c:Farben/Primär")).toMatchObject({ collapsed: true, count: 2 });
    expect(labels(bindRows(vars, { query: "600", collapsed: new Set(["c:Farben/Primär"]) }))).toEqual(["[Farben]", "  [Primär]", "    600"]);
    expect(bindRows(vars, { query: "gibt es nicht" })).toEqual([]);
  });

  it("stellt „Zuletzt verwendet“ voran (nur vorhandene, nicht beim Suchen)", () => {
    const rows = bindRows(vars, { recent: ["sp", "fehlt", "p600"] });
    expect(labels(rows).slice(0, 3)).toEqual(["[Zuletzt verwendet]", "  space-4", "  Primär / 600"]);
    expect(bindRows(vars, { recent: ["sp"], query: "weiß" }).some((r) => r.key.startsWith("recent:"))).toBe(false);
    // die gebundene Variable ist beim Öffnen aktiv – im Baum, nicht unter „Zuletzt verwendet“
    const at = initialActive(rows, "p600");
    expect(rows[at]).toMatchObject({ kind: "var", key: "p600" });
    expect(rows[initialActive(rows, undefined)]).toMatchObject({ key: "recent:sp" });
  });

  it("braucht ohne Collection-Namen keine Überschrift und liest Collection aus dem Namen", () => {
    expect(splitName({ name: "Tokens / a/b" })).toEqual({ collection: "Tokens", path: ["a", "b"] });
    expect(leafName({ name: "Tokens / a/b" })).toBe("b");
    expect(labels(bindRows([{ id: "x", name: "x", collection: "", path: "x" }]))).toEqual(["x"]);
  });
});

describe("Tastatur", () => {
  it("springt über Überschriften und bleibt am Rand stehen", () => {
    const rows = bindRows(vars);
    const first = rows.findIndex((r) => r.kind === "var");
    expect(moveActive(rows, -1, 1)).toBe(first);
    const second = moveActive(rows, first, 1);
    expect(rows[second]).toMatchObject({ kind: "var", label: "500" });
    expect(moveActive(rows, first, -1)).toBe(first);
    const last = rows.length - 1;
    expect(moveActive(rows, last, 1)).toBe(last);
    expect(rows[moveActive(rows, last, -8)]!.kind).toBe("var");
  });
});

describe("Zuletzt verwendet", () => {
  it("merkt je Typ die neuesten zuerst, ohne Doppel, höchstens fünf", () => {
    const store = new Memory();
    expect(readRecent("color", store)).toEqual([]);
    rememberRecent("color", "a", store);
    rememberRecent("color", "b", store);
    expect(rememberRecent("color", "a", store)).toEqual(["a", "b"]);
    expect(readRecent("number", store)).toEqual([]);
    for (const id of ["c", "d", "e", "f", "g"]) rememberRecent("color", id, store);
    expect(readRecent("color", store)).toHaveLength(RECENT_MAX);
    expect(readRecent("color", store)[0]).toBe("g");
  });

  it("übersteht fehlenden, kaputten oder gesperrten Speicher", () => {
    expect(readRecent("color", undefined)).toEqual([]);
    const broken = new Memory();
    broken.setItem("moqli.bind.recent.color", "{kaputt");
    expect(readRecent("color", broken)).toEqual([]);
    const locked: RecentStore = { getItem: () => { throw new Error("gesperrt"); }, setItem: () => { throw new Error("gesperrt"); } };
    expect(readRecent("color", locked)).toEqual([]);
    expect(rememberRecent("color", "a", locked)).toEqual(["a"]);
  });
});

describe("Variablen der Datei", () => {
  const red = { r: 1, g: 0, b: 0, a: 1 }, white = { r: 1, g: 1, b: 1, a: 1 };
  const doc = {
    modelVersion: 1, name: "", rootId: "0:0", nodes: {}, paths: {}, assets: {},
    variableCollections: {
      c: { id: "c", name: "Farben", modes: [{ id: "hell", name: "Hell" }, { id: "dunkel", name: "Dunkel" }], defaultModeId: "hell" },
      lib: { id: "lib", name: "Marke", modes: [{ id: "m", name: "Wert" }], library: { libraryId: "L", key: "k" } },
    },
    variables: {
      fg: { id: "fg", name: "Text/Standard", collectionId: "c", type: "color", valuesByMode: { hell: red, dunkel: white }, scopes: ["TEXT_FILL"] },
      brand: { id: "brand", name: "Primär", collectionId: "lib", type: "color", valuesByMode: { m: red } },
      gap: { id: "gap", name: "Abstand/4", collectionId: "c", type: "number", valuesByMode: { hell: 4, dunkel: 8 } },
      on: { id: "on", name: "Menü offen", collectionId: "c", type: "boolean", valuesByMode: { hell: true, dunkel: false } },
      font: { id: "font", name: "Schrift", collectionId: "c", type: "string", valuesByMode: { hell: "Inter", dunkel: "Inter" } },
    },
  } as unknown as MoqliDocument;

  it("liefert Collection, Gruppenpfad, Wert im Standard-Mode und Bibliotheksmerker", () => {
    const colors = bindVariables(doc, "color");
    expect(colors.map((x) => x.id)).toEqual(["fg", "brand"]);
    expect(colors[0]).toMatchObject({ name: "Farben / Text/Standard", collection: "Farben", path: "Text/Standard", color: red, scopes: ["TEXT_FILL"] });
    expect(colors[0]).not.toHaveProperty("library");
    expect(colors[1]).toMatchObject({ library: true });
    expect(bindVariables(doc, "number")).toEqual([expect.objectContaining({ id: "gap", value: 4 })]);
    expect(bindVariables(doc, "boolean")[0]).toMatchObject({ id: "on", value: true });
    expect(bindValueText(bindVariables(doc, "boolean")[0]!)).toBe("wahr");
    expect(bindVariables(doc, "string")[0]).toMatchObject({ id: "font", value: "Inter" });
  });

  it("zeigt Farben zusätzlich im Mode der Ebene, wenn er abweicht", () => {
    const dark = bindVariables(doc, "color", { modes: { c: "dunkel" } });
    expect(dark[0]).toMatchObject({ color: red, shown: white });
    expect(dark[1]).not.toHaveProperty("shown");
  });
});
