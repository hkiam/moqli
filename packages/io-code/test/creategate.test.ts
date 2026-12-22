import { describe, expect, it } from "vitest";
import { checkCreates, nameTokens, similarPatterns } from "../src/index.ts";

const catalog = [
  { name: "DataGrid Row", library: "Basis" }, { name: "Horizontal Tab", library: "Basis" }, { name: "Tree item", library: "Basis" },
  { name: "Page Header", library: "Basis" }, { name: "Button", library: "Basis" }, { name: "Box", library: "Basis" },
];

describe("Regelwerk beim Anlegen", () => {
  it("Namensbestandteile: deutsch/englisch, Komposita, Pfade", () => {
    expect(nameTokens("MJ/Tabellenzeile")).toContain("row");
    expect(nameTokens("MJ/Kopfzeile")).toContain("header");
    expect(nameTokens("DataGrid Row")).toEqual(expect.arrayContaining(["table", "row"]));
    expect(nameTokens("Aktenzeile")).toContain("row");
    expect(nameTokens("Status=Offen")).toEqual(["badge"]);
  });

  it("ähnliche Muster: Komponenten schon bei einem Bestandteil, Rahmen nur bei allen", () => {
    expect(similarPatterns("MJ/Zeile", catalog).map((m) => m.name)).toEqual(["DataGrid Row"]);
    expect(similarPatterns("Reiter", catalog).map((m) => m.name)).toEqual(["Horizontal Tab"]);
    expect(similarPatterns("Baumknoten", catalog).map((m) => m.name)).toEqual(["Tree item"]);
    // allgemeine Wörter („Box“, „Bereich“) schlagen nicht an
    expect(similarPatterns("Inhaltsbereich", catalog)).toEqual([]);
    // Rahmen: „Kopf“ allein ist nicht „Page Header“
    expect(similarPatterns("Kopf", catalog, { strong: true })).toEqual([]);
    expect(similarPatterns("Seitenkopf Akte", catalog, { strong: true }).map((m) => m.name)).toEqual(["Page Header"]);
    expect(similarPatterns("Header Page", catalog, { strong: true }).map((m) => m.name)).toEqual(["Page Header"]);
  });

  it("warn meldet, justify verlangt Begründung, block sperrt Komponenten", () => {
    const ops = [
      { op: "create", type: "component", props: { name: "MJ/Zeile" } },
      { op: "create", type: "frame", props: { name: "Spalten" } },
      { op: "create", type: "component", props: { name: "MJ/Aktenzeichen" }, justification: "Fachbaustein, im Designset gibt es keine Aktenzeichen-Darstellung" },
      { op: "instance", component: "Button" },
    ];
    expect(checkCreates(ops, catalog, "off")).toEqual([]);
    const warn = checkCreates(ops, catalog, "warn");
    expect(warn.map((f) => [f.index, f.blocking])).toEqual([[0, false], [2, false]]);
    expect(warn[0]!.message).toMatch(/„DataGrid Row“ \(Basis\) – als Instanz verwenden/);
    const justify = checkCreates(ops, catalog, "justify");
    expect(justify.map((f) => f.blocking)).toEqual([true, false]);
    expect(justify[0]!.message).toMatch(/Ohne Begründung/);
    expect(justify[1]!.justification).toMatch(/Fachbaustein/);
    expect(checkCreates(ops, catalog, "block").map((f) => f.blocking)).toEqual([true, true]);
    // zu kurze Begründung zählt nicht
    expect(checkCreates([{ op: "create", type: "component", props: { name: "X" }, justification: "passt nicht" }], catalog, "justify")[0]!.blocking).toBe(true);
  });
});
