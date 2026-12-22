/**
 * Welle 9.1: Logik der Variablen-Vollbildansicht – „Variable anlegen“ legt bei Bedarf die Collection an (B9), Gruppen
 * aus Namen (anlegen, umbenennen, verschieben, auflösen, duplizieren), Ziehen zum Sortieren mit Bruchindex, Modes
 * sortieren und duplizieren, Mehrfachauswahl, Suche über alle Collections, Alias-Kreise; dazu das Bindungs-Popover
 * mit veralteten Variablen sowie Timing und Easing.
 */
import { describe, expect, it } from "vitest";
import { compareByPosition, type MoqliDocument, type Variable, type VariableCollection } from "@moqli/model";
import {
  aliasCreatesCycle, clickSelect, collectionVariables, createVariable, duplicateGroup, duplicateMode, duplicateVariables, groupSelection, moveToGroup, moveVariables, positionsFor, renameGroup, reorderModes,
  searchVariables, uniqueName, variablesInGroup,
} from "../src/varview.ts";
import { bindRows, bindValueText, bindVariables, type BindVariable } from "../src/bindpick.ts";

let n = 0;
const newId = () => `id${++n}`;
const C: VariableCollection = { id: "c", name: "Farben", modes: [{ id: "m1", name: "Hell" }, { id: "m2", name: "Dunkel" }], defaultModeId: "m1" };
const v = (id: string, name: string, position?: string, extra: Partial<Variable> = {}): Variable => ({ id, name, collectionId: "c", type: "number", valuesByMode: { m1: 1, m2: 2 }, ...(position ? { position } : {}), ...extra });
const doc = (vars: Variable[], cols: VariableCollection[] = [C]): MoqliDocument => ({
  modelVersion: 1, name: "t", rootId: "r", nodes: {}, paths: {}, assets: {},
  variables: Object.fromEntries(vars.map((x) => [x.id, x])), variableCollections: Object.fromEntries(cols.map((c) => [c.id, c])),
});
const apply = (d: MoqliDocument, w: Record<string, Variable | undefined>): MoqliDocument => {
  const variables = { ...d.variables };
  for (const [id, x] of Object.entries(w)) { if (x) variables[id] = x; else delete variables[id]; }
  return { ...d, variables };
};
const names = (d: MoqliDocument, cid = "c") => collectionVariables(d, cid).map((x) => x.name);

describe("Variable anlegen (B9)", () => {
  it("legt in einer leeren Datei „Collection 1“ mit einem Mode an", () => {
    const r = createVariable(doc([], []), "timing", { newId });
    const c = Object.values(r.write.collections!)[0]!;
    expect(c).toMatchObject({ name: "Collection 1", modes: [{ name: "Mode 1" }] });
    const created = r.write.variables![r.id]!;
    expect(created).toMatchObject({ type: "timing", collectionId: c.id, name: "dauer-1", valuesByMode: { [c.modes[0]!.id]: 300 } });
    expect(created.position).toBeTruthy();
  });
  it("legt in der gewählten Gruppe am Ende an, mit freiem Namen und Startwert je Mode", () => {
    const d = doc([v("a", "Basis/zahl-1", "a"), v("b", "Basis/x", "b"), v("c1", "Andere/y", "c")]);
    const r = createVariable(d, "number", { collectionId: "c", group: "Basis", newId });
    const created = r.write.variables![r.id]!;
    expect(created.name).toBe("Basis/zahl-4");
    expect(created.valuesByMode).toEqual({ m1: 0, m2: 0 });
    expect(names(apply(d, r.write.variables!))).toEqual(["Basis/zahl-1", "Basis/x", "Basis/zahl-4", "Andere/y"]);
  });
  it("legt Easing mit der Kurve „Abbremsen“ an und weicht bei fremden Collections auf eine eigene aus", () => {
    const lib: VariableCollection = { id: "lib", name: "Bibliothek", modes: [{ id: "lm", name: "M" }], library: { id: "L", version: 1 } as VariableCollection["library"] };
    const r = createVariable(doc([], [lib, C]), "easing", { collectionId: "lib", newId });
    expect(r.collectionId).toBe("c");
    expect(r.write.variables![r.id]!.valuesByMode["m1"]).toEqual([0, 0, 0.58, 1]);
  });
});

describe("Namen und Positionen", () => {
  it("findet freie Namen", () => {
    expect(uniqueName(["a", "A 2"], "a")).toBe("a 3");
    expect(uniqueName(["x"], "y")).toBe("y");
  });
  it("vergibt fehlende Positionen zuerst fortlaufend", () => {
    const list = [v("a", "a"), v("b", "b")];
    const r = positionsFor(list, 1, 1);
    expect(Object.keys(r.fixed)).toEqual(["a", "b"]);
    expect(r.fixed["a"]!.position! < r.keys[0]! && r.keys[0]! < r.fixed["b"]!.position!).toBe(true);
  });
});

describe("Ziehen zum Sortieren", () => {
  const d = doc([v("a", "a", "a"), v("b", "b", "b"), v("c1", "G/c", "c"), v("d", "G/d", "d")]);
  it("verschiebt mehrere Variablen vor eine Zeile, Reihenfolge der Gezogenen bleibt", () => {
    const after = apply(d, moveVariables(d, ["b", "a"], { beforeId: "d" }));
    expect(names(after)).toEqual(["G/c", "G/a", "G/b", "G/d"]);
  });
  it("ans Ende einer Gruppe (Ziehen auf die Gruppe) bzw. auf die oberste Ebene", () => {
    expect(names(apply(d, moveVariables(d, ["a"], { beforeId: null, group: "G" })))).toEqual(["b", "G/c", "G/d", "G/a"]);
    expect(names(apply(d, moveVariables(d, ["d"], { beforeId: null, group: "" })))).toEqual(["a", "b", "d", "G/c"]);
  });
  it("tut nichts, wenn das Ziel selbst gezogen wird", () => {
    expect(moveVariables(d, ["a", "b"], { beforeId: "b" })).toEqual({});
  });
});

describe("Gruppen", () => {
  const d = doc([v("a", "Farbe/Primär/500", "a"), v("b", "Farbe/Primär/600", "b"), v("c1", "Farbe/Grau", "c"), v("x", "x", "d")]);
  it("benennt um bzw. verschiebt den Pfad samt Untergruppen", () => {
    expect(names(apply(d, renameGroup(d, "c", "Farbe/Primär", "Farbe/Marke")))).toContain("Farbe/Marke/500");
    expect(names(apply(d, renameGroup(d, "c", "Farbe/Primär", "Primär")))).toEqual(expect.arrayContaining(["Primär/500", "Primär/600"]));
    expect(renameGroup(d, "c", "Farbe", "Farbe/Neu")).toEqual({});
  });
  it("löst eine Gruppe auf (Variablen eine Ebene höher)", () => {
    expect(names(apply(d, renameGroup(d, "c", "Farbe/Primär", "")))).toEqual(expect.arrayContaining(["Farbe/500", "Farbe/600"]));
  });
  it("legt eine Gruppe aus der Auswahl in der gemeinsamen Elterngruppe an", () => {
    const r = groupSelection(d, ["a", "c1"]);
    expect(r.path).toBe("Farbe/Neue Gruppe");
    expect(Object.values(r.variables).map((x) => x.name)).toEqual(["Farbe/Neue Gruppe/Primär/500", "Farbe/Neue Gruppe/Grau"]);
  });
  it("verschiebt in eine Gruppe mit eindeutigen Namen", () => {
    const d2 = doc([v("a", "A/x", "a"), v("b", "x", "b")]);
    expect(Object.values(moveToGroup(d2, ["b"], "A")).map((x) => x.name)).toEqual(["A/x 2"]);
  });
  it("dupliziert eine Gruppe als „… Kopie“", () => {
    const r = duplicateGroup(d, "c", "Farbe/Primär", newId);
    expect(r.path).toBe("Farbe/Primär Kopie");
    expect(Object.values(r.variables).filter((x) => x.name.startsWith(r.path)).map((x) => x.name)).toEqual(["Farbe/Primär Kopie/500", "Farbe/Primär Kopie/600"]);
  });
  it("filtert nach Gruppe", () => {
    expect(variablesInGroup(Object.values(d.variables), "Farbe/Primär").map((x) => x.id)).toEqual(["a", "b"]);
  });
});

describe("Duplizieren", () => {
  it("legt Kopien direkt hinter das Original, Werte und Aliase bleiben", () => {
    const d = doc([v("a", "a", "a"), v("b", "b", "b", { valuesByMode: { m1: { alias: "a" }, m2: 3 } }), v("c1", "c", "c")]);
    const r = duplicateVariables(d, ["b"], newId);
    const after = apply(d, r.variables);
    expect(names(after)).toEqual(["a", "b", "b Kopie", "c"]);
    expect(after.variables[r.created[0]!]!.valuesByMode).toEqual({ m1: { alias: "a" }, m2: 3 });
  });
});

describe("Modes", () => {
  it("sortiert per Ziehen und dupliziert mit Werten", () => {
    expect(reorderModes(C, "m2", "m1").modes.map((m) => m.id)).toEqual(["m2", "m1"]);
    expect(reorderModes(C, "m1", null).modes.map((m) => m.id)).toEqual(["m2", "m1"]);
    expect(reorderModes(C, "m1", "m2")).toBe(C);
    const w = duplicateMode(doc([v("a", "a")]), C, "m2", "m3");
    expect(w.collections!["c"]!.modes.map((m) => m.name)).toEqual(["Hell", "Dunkel", "Dunkel Kopie"]);
    expect(w.variables!["a"]!.valuesByMode["m3"]).toBe(2);
  });
});

describe("Mehrfachauswahl", () => {
  const order = ["a", "b", "c", "d"];
  it("Klick, ⌘-Klick, ⇧-Klick", () => {
    let s = clickSelect({ ids: [] }, "b", order, {});
    expect(s).toEqual({ ids: ["b"], anchor: "b" });
    s = clickSelect(s, "d", order, { shift: true });
    expect(s.ids).toEqual(["b", "c", "d"]);
    s = clickSelect(s, "c", order, { toggle: true });
    expect(s.ids).toEqual(["b", "d"]);
    s = clickSelect(s, "a", order, { toggle: true });
    expect(s.ids).toEqual(["b", "d", "a"]);
  });
});

describe("Suche über alle Collections", () => {
  const C2: VariableCollection = { id: "c2", name: "Abstände", modes: [{ id: "x", name: "M" }] };
  const d = doc([v("a", "Grün/100", "a"), v("b", "Blau", "b"), { ...v("s", "space/grün-rand", "a"), collectionId: "c2" }], [C, C2]);
  it("findet Treffer je Collection, Umlaute tolerant", () => {
    const r = searchVariables(d, "gruen", ["c", "c2"]);
    expect(r.map((x) => [x.collectionId, x.vars.map((y) => y.id)])).toEqual([["c", ["a"]], ["c2", ["s"]]]);
    expect(searchVariables(d, "farben blau", ["c", "c2"])[0]!.vars.map((x) => x.id)).toEqual(["b"]);
  });
});

describe("Alias", () => {
  it("erkennt Kreise über alle Modes", () => {
    const d = doc([v("a", "a", "a", { valuesByMode: { m1: 1, m2: { alias: "b" } } }), v("b", "b"), v("c1", "c", "c", { valuesByMode: { m1: { alias: "a" }, m2: 1 } })]);
    expect(aliasCreatesCycle(d, "b", "a")).toBe(true);
    expect(aliasCreatesCycle(d, "b", "c1")).toBe(true);
    expect(aliasCreatesCycle(d, "a", "c1")).toBe(true);
    expect(aliasCreatesCycle(d, "c1", "b")).toBe(false);
  });
});

describe("Bindungs-Popover: Veraltet, Timing, Easing", () => {
  it("stellt veraltete Variablen ans Ende ihrer Gruppe", () => {
    const list: BindVariable[] = [
      { id: "old", name: "C / Bewegung/alt", deprecated: true }, { id: "new", name: "C / Bewegung/neu" }, { id: "top", name: "C / oben" },
    ];
    expect(bindRows(list).filter((r) => r.kind === "var").map((r) => r.key)).toEqual(["top", "new", "old"]);
  });
  it("zeigt Timing in ms und Easing mit Namen; Veraltet kommt aus dem Modell", () => {
    const d: MoqliDocument = doc([
      { ...v("t", "dauer", "a"), type: "timing", valuesByMode: { m1: 250, m2: 400 }, deprecated: { note: "alt" } },
      { ...v("e", "kurve", "b"), type: "easing", valuesByMode: { m1: [0, 0, 0.58, 1], m2: [0, 0, 1, 1] } },
    ]);
    const t = bindVariables(d, "timing");
    expect(t.map((x) => [x.id, bindValueText(x), !!x.deprecated])).toEqual([["t", "250 ms", true]]);
    expect(bindVariables(d, "easing").map((x) => bindValueText(x))).toEqual(["Abbremsen"]);
    expect(bindVariables(d, "number")).toEqual([]);
  });
});

it("Tabellen-Reihenfolge entspricht der Position", () => {
  const d = doc([v("b", "b", "b"), v("a", "a", "a")]);
  expect(collectionVariables(d, "c").map((x) => x.id)).toEqual(Object.values(d.variables).sort(compareByPosition).map((x) => x.id));
});
