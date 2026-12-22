import { describe, expect, it } from "vitest";
import {
  applyPlan, checkDataBindings, dataOps, dataPreviewDocument, formatDataValue, fromYDoc, listRecords, makeDataSource, planOps, stressRecords,
  tableFromObjects, tableFromRows, toYDoc, setTableEntries, type DataSource, type MoqliDocument, type Node,
} from "../src/index.ts";

const base = (id: string, type: Node["type"], parentId: string | null, position = "a", extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 100, y: 100 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const style = { fontFamily: "Inter", fontStyle: "Regular", fontWeight: 400, fontSize: 20, textAlign: "left" as const, verticalAlign: "top" as const, lineHeight: { value: 0, unit: "auto" as const }, letterSpacing: { value: 0, unit: "percent" as const } };
const al = (direction: "vertical" | "horizontal") => ({ direction, spacing: 8, padding: { top: 0, right: 0, bottom: 0, left: 0 }, primaryAlign: "start" as const, counterAlign: "start" as const, primarySizing: "hug" as const, counterSizing: "fixed" as const, wrap: false });
const flow = { grow: 0, alignSelf: "stretch" as const, absolute: false };
const HASH = "a".repeat(40), HASH2 = "b".repeat(40);

const people: DataSource = makeDataSource("ds1", "Personen", "json", tableFromObjects([
  { name: "Anna Schmidt", ort: { stadt: "Köln" }, aktiv: true, umsatz: 1200.5, bild: "https://example.org/a.png" },
  { name: "Bernd Meier", ort: { stadt: "Bonn" }, aktiv: false, umsatz: 80, bild: "https://example.org/b.png" },
  { name: "Clara Weiß", ort: { stadt: "Aachen" }, aktiv: true, umsatz: 15000, bild: "https://example.org/a.png" },
]));
people.images = { "https://example.org/a.png": HASH, "https://example.org/b.png": HASH2 };

/** Karte mit Liste: Rahmen „Liste“ (Auto Layout vertikal) mit Vorlage „Zeile“ (Name, Ort, Bild, Badge) */
const doc = (): MoqliDocument => ({
  modelVersion: 1, name: "", rootId: "0:0", paths: {}, variables: {}, variableCollections: {},
  assets: { [HASH]: { hash: HASH, mime: "image/png", bytes: 1 }, [HASH2]: { hash: HASH2, mime: "image/png", bytes: 1 } },
  dataSources: { ds1: people },
  nodes: {
    "0:0": base("0:0", "document", null),
    "0:1": base("0:1", "page", "0:0"),
    "1:1": base("1:1", "frame", "0:1", "a", { name: "Karte", size: { x: 400, y: 400 }, autoLayout: { ...al("vertical"), primarySizing: "hug" } }),
    "1:2": base("1:2", "text", "1:1", "a", { name: "Titel", size: { x: 400, y: 24 }, layoutChild: flow, text: { characters: "Kunden", autoResize: "height", style }, data: { source: "ds1", template: "{name} ({ort.stadt})", record: 2 } }),
    "1:3": base("1:3", "frame", "1:1", "b", { name: "Liste", size: { x: 400, y: 40 }, layoutChild: flow, autoLayout: al("vertical"), data: { source: "ds1", list: {} } }),
    "1:4": base("1:4", "frame", "1:3", "a", { name: "Zeile", size: { x: 400, y: 40 }, layoutChild: flow, autoLayout: al("horizontal") }),
    "1:5": base("1:5", "rectangle", "1:4", "a", { name: "Bild", size: { x: 40, y: 40 }, fills: [{ type: "solid", color: { r: 0.5, g: 0.5, b: 0.5, a: 1 }, opacity: 1, visible: true, blendMode: "normal" }], data: { field: "bild" } }),
    "1:6": base("1:6", "text", "1:4", "b", { name: "Name", size: { x: 200, y: 24 }, text: { characters: "Name", autoResize: "height", style }, data: { field: "name", visibleField: "aktiv" } }),
    "1:7": base("1:7", "text", "1:4", "c", { name: "Umsatz", size: { x: 120, y: 24 }, text: { characters: "0", autoResize: "none", style }, data: { field: "umsatz", format: "currency" } }),
  },
});

/** Text: 10 px je Zeichen, Zeilenhöhe 24 */
const fakeText = (n: Node) => {
  const t = n.text!;
  const w = t.autoResize === "width-and-height" ? t.characters.length * 10 : n.size.x;
  const lines = Math.max(1, Math.ceil((t.characters.length * 10) / Math.max(1, w)));
  const h = lines * 24;
  return { size: { x: w, y: t.autoResize === "none" ? n.size.y : h }, derived: { glyphs: [], layoutSize: { x: w, y: h } }, paths: {}, contentHeight: h };
};
let k = 0;
const newId = () => `n${++k}`;
const run = (d: MoqliDocument, opts = {}) => {
  const r = dataOps(d, opts);
  const plan = planOps(d, r.ops, { newId, layoutText: fakeText });
  return { d: applyPlan(d, plan), r, plan };
};
const kids = (d: MoqliDocument, id: string) => Object.values(d.nodes).filter((n) => n.parentId === id).sort((a, b) => (a.position < b.position ? -1 : 1));

describe("Daten im Design", () => {
  it("liest Tabellen aus Objekten und Zeilen und erkennt Feldtypen", () => {
    expect(people.fields).toEqual([
      { name: "name", type: "text" }, { name: "ort.stadt", type: "text" }, { name: "aktiv", type: "boolean" }, { name: "umsatz", type: "number" }, { name: "bild", type: "image" },
    ]);
    const t = tableFromRows([["Name", "Preis", "Datum", "PLZ", ""], ["Tee", "3,50", "2026-01-02", "50667", "x"], ["Kaffee", "1.234,5", "2026-02-03", "D-1"], []]);
    expect(t.fields.map((f) => `${f.name}:${f.type}`)).toEqual(["Name:text", "Preis:number", "Datum:date", "PLZ:text", "Spalte 5:text"]);
    expect(t.records[1]).toEqual({ Name: "Kaffee", Preis: 1234.5, Datum: "2026-02-03", PLZ: "D-1", "Spalte 5": null });
    expect(t.records[0]!.PLZ).toBe("50667");
    const yn = tableFromRows([["Aktiv", "Text"], ["ja", "Nein danke"], ["Nein", "ja"], ["", "x"]]);
    expect(yn.fields.map((f) => f.type)).toEqual(["boolean", "text"]);
    expect(yn.records.map((r) => r.Aktiv)).toEqual([true, false, null]);
  });

  it("formatiert Werte deutsch", () => {
    expect(formatDataValue(1234.5, "currency")).toMatch(/1\.234,50\s€/);
    expect(formatDataValue(0.25, "percent")).toMatch(/25\s%/);
    expect(formatDataValue("2026-03-04T10:00:00Z", "date")).toBe("4.3.2026");
    expect(formatDataValue(true)).toBe("Ja");
  });

  it("füllt Liste, Texte, Bilder und Sichtbarkeit; erneutes Einsetzen ersetzt die Zeilen", () => {
    const { d, r } = run(doc());
    expect(r.stats).toMatchObject({ lists: 1, rows: 2 });
    const rows = kids(d, "1:3");
    expect(rows.map((n) => n.dataRow ?? "vorlage")).toEqual(["vorlage", "1:3", "1:3"]);
    const texts = (row: Node) => kids(d, row.id).filter((n) => n.text).map((n) => `${n.text!.characters.replace(/\s/g, " ")}${n.visible ? "" : " (aus)"}`);
    expect(texts(rows[0]!)).toEqual(["Anna Schmidt", "1.200,50 €"]);
    expect(texts(rows[1]!)).toEqual(["Bernd Meier (aus)", "80,00 €"]);
    const img = (row: Node) => kids(d, row.id).find((n) => n.name === "Bild")!.fills.find((f) => f.type === "image");
    expect(img(rows[0]!)).toMatchObject({ imageHash: HASH });
    expect(img(rows[1]!)).toMatchObject({ imageHash: HASH2 });
    expect(d.nodes["1:2"]!.text!.characters).toBe("Clara Weiß (Aachen)");
    // Auto Layout zieht nach: drei Zeilen à 40 + 2 × 8 Abstand
    expect(d.nodes["1:3"]!.size.y).toBe(136);
    // die Kopien tragen die Bindungen weiter, werden aber nicht selbst eingesetzt
    expect(checkDataBindings(d)).toEqual([]);

    // weniger Datensätze: alte Zeilen verschwinden, Sortierung absteigend nach Umsatz
    const d2: MoqliDocument = { ...d, nodes: { ...d.nodes, "1:3": { ...d.nodes["1:3"]!, data: { source: "ds1", list: { sort: { field: "umsatz", desc: true }, limit: 2 } } } } };
    const { d: d3 } = run(d2);
    const rows3 = kids(d3, "1:3");
    expect(rows3).toHaveLength(2);
    expect(kids(d3, rows3[0]!.id).find((n) => n.name === "Name")!.text!.characters).toBe("Clara Weiß");
    expect(kids(d3, rows3[1]!.id).find((n) => n.name === "Name")!.text!.characters).toBe("Anna Schmidt");
  });

  it("blendet die Vorlage ohne Datensätze aus und wieder ein", () => {
    const { d } = run(doc(), { records: () => [] });
    expect(d.nodes["1:4"]!.visible).toBe(false);
    expect(kids(d, "1:3")).toHaveLength(1);
    const { d: d2 } = run(d);
    expect(d2.nodes["1:4"]!.visible).toBe(true);
  });

  it("setzt Variablen aus Daten und meldet fehlende Felder", () => {
    const d = doc();
    d.variableCollections = { c: { id: "c", name: "Daten", modes: [{ id: "m1", name: "A" }, { id: "m2", name: "B" }], defaultModeId: "m1", variableIds: ["v"] } as never };
    d.variables = { v: { id: "v", name: "umsatz", collectionId: "c", type: "number", valuesByMode: { m1: 0, m2: 0 }, data: { source: "Personen", field: "umsatz", record: 1 } } };
    expect(dataOps(d).variables.v!.valuesByMode).toEqual({ m1: 80, m2: 80 });
    d.nodes["1:6"] = { ...d.nodes["1:6"]!, data: { field: "vorname" } };
    expect(checkDataBindings(d).map((i) => i.message)).toEqual(["Feld „vorname“ fehlt in Personen"]);
  });

  it("Stress-Profile und Listen-Ausschnitt", () => {
    expect(stressRecords(people, "keine")).toEqual([]);
    expect(stressRecords(people, "viele")).toHaveLength(50);
    expect(stressRecords(people, "leer")[0]).toMatchObject({ name: "", umsatz: null, aktiv: false, bild: "https://example.org/a.png" });
    const lang = stressRecords(people, "lang")[0]!;
    expect(String(lang.name).length).toBeGreaterThan(30);
    expect(lang.umsatz).toBe(1234567.89);
    expect(listRecords(people, { filter: { field: "aktiv", equals: true }, offset: 1 }).map((r) => r.name)).toEqual(["Clara Weiß"]);
  });

  it("Vorschau meldet abgeschnittene Texte nur bei schwierigen Daten", () => {
    const p = dataPreviewDocument(doc(), "1:1", ["lang", "keine"], fakeText)!;
    expect(p.frames.map((f) => f.profile)).toEqual(["daten", "lang", "keine"]);
    expect(p.frames[0]!.issues).toEqual([]);
    // der Umsatz hat eine feste Größe: „1.234.567,89 €“ passt nicht hinein
    expect(p.frames[1]!.issues.some((i) => i.kind === "text-clipped" && i.name.startsWith("Umsatz (3×)"))).toBe(true);
    expect(p.frames[2]!.issues).toEqual([]);
    // Original unverändert
    expect(doc().nodes["1:6"]!.text!.characters).toBe("Name");
  });

  it("überlebt den Weg durch das CRDT", () => {
    const yd = toYDoc(doc());
    expect(fromYDoc(yd).dataSources?.ds1?.records).toHaveLength(3);
    setTableEntries(yd, "dataSources", { ds1: undefined });
    expect(fromYDoc(yd).dataSources).toBeUndefined();
  });
});
