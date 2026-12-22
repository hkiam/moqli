import { describe, expect, it } from "vitest";
import { annotationCategories, annotationCategory, BUILTIN_ANNOTATION_CATEGORIES, categoryEntries, categoryTable, fromYDoc, newAnnotationCategory, setTableEntries, toYDoc, type MoqliDocument } from "../src/index.ts";

const base = { modelVersion: 3, name: "T", rootId: "0", nodes: {}, paths: {}, assets: {}, variables: {}, variableCollections: {} } as unknown as MoqliDocument;

describe("Annotationskategorien (Welle 14.1)", () => {
  it("ohne Eintrag gelten die eingebauten Kategorien (ältere Dateien)", () => {
    expect(annotationCategories(base).map((c) => c.name)).toEqual(["Entwicklung", "Interaktion", "Barrierefreiheit", "Inhalt"]);
    expect(annotationCategory(base, "accessibility")?.color).toBe("#14ae5c");
    expect(annotationCategory(base, "gibtsnicht")).toBeUndefined();
    expect(annotationCategory(base, null)).toBeUndefined();
  });
  it("eigene Kategorie: freie ID, ungenutzte Farbe, Reihenfolge bleibt", () => {
    const list = annotationCategories(base);
    const c = newAnnotationCategory(list, "  Daten & API ");
    expect(c).toEqual({ id: "daten-api", name: "Daten & API", color: "#ffa629" });
    expect(newAnnotationCategory([...list, c], "Daten API").id).toBe("daten-api-2");
    expect(newAnnotationCategory(list, "Größe").id).toBe("groesse");
    expect(newAnnotationCategory(list, "Café").id).toBe("cafe");
    const doc = { ...base, annotationCategories: categoryTable([c, ...list]) };
    expect(annotationCategories(doc).map((x) => x.id)).toEqual(["daten-api", "development", "interaction", "accessibility", "content"]);
  });
  it("Änderungen als Tabelleneinträge; entfernte werden gelöscht", () => {
    const list = annotationCategories(base);
    const first = categoryEntries(base, list.slice(1));
    expect(Object.keys(first)).toEqual(["interaction", "accessibility", "content"]);
    const doc = { ...base, annotationCategories: categoryTable(list) };
    const next = categoryEntries(doc, list.filter((c) => c.id !== "content"));
    expect(next["content"]).toBeUndefined();
    expect("content" in next).toBe(true);
  });
  it("übersteht den Weg durch Yjs, leere Tabelle fehlt im Dokument", () => {
    expect("annotationCategories" in fromYDoc(toYDoc(base))).toBe(false);
    const yd = toYDoc(base);
    setTableEntries(yd, "annotationCategories", categoryTable([...BUILTIN_ANNOTATION_CATEGORIES, { id: "x", name: "X", color: "#123456" }]));
    expect(annotationCategories(fromYDoc(yd)).at(-1)).toEqual({ id: "x", name: "X", color: "#123456" });
  });
});
