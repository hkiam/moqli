import { describe, expect, it } from "vitest";
import type { MoqliDocument, Variable } from "@moqli/model";
import { exportTokens, importTokens, parseColor, parseNumber } from "../src/index.ts";

let n = 0;
const newId = () => `n${++n}`;
const empty = (): MoqliDocument => ({ modelVersion: 1, name: "T", rootId: "0:0", nodes: {}, paths: {}, assets: {}, variables: {}, variableCollections: {} });
const byName = (vars: Record<string, Variable>, name: string) => Object.values(vars).find((v) => v.name === name)!;

describe("Token-Import (DTCG)", () => {
  it("liest Werte, Gruppen-Typen, Einheiten und Aliase", () => {
    const r = importTokens(empty(), {
      color: { $type: "color", brand: { $value: "#0066ff", $description: "Marke" }, link: { $value: "{color.brand}" }, glass: { $value: { colorSpace: "srgb", components: [1, 0, 0], alpha: 0.5 } } },
      space: { $type: "dimension", s: { $value: "8px" }, m: { $value: "1rem" }, l: { $value: { value: 2, unit: "rem" } } },
      font: { family: { $type: "fontFamily", $value: ["Inter", "sans-serif"] }, bold: { $type: "fontWeight", $value: "bold" } },
      shadow: { $type: "shadow", card: { $value: { color: "#000", offsetX: "0px", offsetY: "2px", blur: "4px", spread: "0px" } } },
    }, { newId });
    expect(r.created).toBe(8);
    expect(r.skipped).toBe(1);
    expect(r.warnings.some((w) => w.includes("shadow/card"))).toBe(true);
    const c = Object.values(r.collections)[0]!;
    expect(c.name).toBe("Tokens");
    const m = c.defaultModeId!;
    expect(byName(r.variables, "color/brand")).toMatchObject({ type: "color", description: "Marke", valuesByMode: { [m]: { r: 0, g: 0.4, b: 1, a: 1 } } });
    expect(byName(r.variables, "color/link").valuesByMode[m]).toEqual({ alias: byName(r.variables, "color/brand").id });
    expect(byName(r.variables, "color/glass").valuesByMode[m]).toEqual({ r: 1, g: 0, b: 0, a: 0.5 });
    expect([8, 16, 32]).toEqual(["s", "m", "l"].map((k) => byName(r.variables, `space/${k}`).valuesByMode[m]));
    expect(byName(r.variables, "font/family")).toMatchObject({ type: "string", valuesByMode: { [m]: "Inter, sans-serif" } });
    expect(byName(r.variables, "font/bold").valuesByMode[m]).toBe(700);
  });

  it("Export und Import ergeben dieselben Variablen (Modes, Code-Syntax, Scopes)", () => {
    const doc: MoqliDocument = {
      ...empty(),
      variableCollections: { c1: { id: "c1", name: "Farben", modes: [{ id: "l", name: "Hell" }, { id: "d", name: "Dunkel" }], defaultModeId: "l" } },
      variables: {
        a: { id: "a", name: "Brand/Primary", collectionId: "c1", type: "color", valuesByMode: { l: { r: 0, g: 0.4, b: 1, a: 1 }, d: { r: 0.4, g: 0.6, b: 1, a: 1 } }, codeSyntax: { WEB: "var(--brand)" }, scopes: ["TEXT_FILL"] },
        b: { id: "b", name: "Text/Link", collectionId: "c1", type: "color", valuesByMode: { l: { alias: "a" }, d: { alias: "a" } } },
      },
    };
    const json = exportTokens(doc, "json").text;
    // in eine leere Datei
    const r = importTokens(empty(), json, { newId });
    const c = Object.values(r.collections)[0]!;
    expect(c.name).toBe("Farben");
    expect(c.modes.map((x) => x.name)).toEqual(["Hell", "Dunkel"]);
    const a = byName(r.variables, "Brand/Primary");
    const dark = c.modes[1]!.id;
    expect(a).toMatchObject({ codeSyntax: { WEB: "var(--brand)" }, scopes: ["TEXT_FILL"] });
    expect((a.valuesByMode[dark] as { b: number }).b).toBeCloseTo(1);
    expect(byName(r.variables, "Text/Link").valuesByMode[dark]).toEqual({ alias: a.id });
    // zurück in die Ausgangsdatei: nur Aktualisierungen, IDs bleiben
    const back = importTokens(doc, json, { newId });
    expect([back.created, back.updated]).toEqual([0, 2]);
    expect(Object.keys(back.collections)).toEqual([]);
    expect(back.variables["b"]!.valuesByMode).toEqual({ l: { alias: "a" }, d: { alias: "a" } });
  });

  it("legt einen fehlenden Mode an und füllt ihn für vorhandene Variablen", () => {
    const doc: MoqliDocument = {
      ...empty(),
      variableCollections: { c: { id: "c", name: "Tokens", modes: [{ id: "m", name: "Standard" }], defaultModeId: "m" } },
      variables: { x: { id: "x", name: "radius/s", collectionId: "c", type: "number", valuesByMode: { m: 4 } }, y: { id: "y", name: "radius/m", collectionId: "c", type: "number", valuesByMode: { m: 8 } } },
    };
    const r = importTokens(doc, { radius: { s: { $type: "dimension", $value: "2px" } } }, { newId, mode: "Kompakt" });
    const c = r.collections["c"]!;
    const k = c.modes.find((x) => x.name === "Kompakt")!.id;
    expect(r.variables["x"]!.valuesByMode).toEqual({ m: 4, [k]: 2 });
    expect(r.variables["y"]!.valuesByMode).toEqual({ m: 8, [k]: 8 });
  });

  it("versteht Tokens-Studio-Sets und meldet Fehler", () => {
    const r = importTokens(empty(), {
      global: { blue: { value: "#00f", type: "color" }, gap: { value: "4", type: "spacing" } },
      light: { bg: { value: "{blue}", type: "color" }, bad: { value: "{nope}", type: "color" } },
      $metadata: { tokenSetOrder: ["global", "light"] },
    }, { newId });
    const m = Object.values(r.collections)[0]!.defaultModeId!;
    expect(byName(r.variables, "bg").valuesByMode[m]).toEqual({ alias: byName(r.variables, "blue").id });
    expect(byName(r.variables, "gap")).toMatchObject({ type: "number", valuesByMode: { [m]: 4 } });
    expect(byName(r.variables, "bad")).toBeUndefined();
    expect(r.warnings.some((w) => w.includes("{nope}"))).toBe(true);
    expect(importTokens(empty(), "{kaputt", { newId }).warnings[0]).toMatch(/Kein gültiges JSON/);
  });

  it("Farben und Maße", () => {
    expect(parseColor("rgb(255 0 0 / 50%)")).toEqual({ r: 1, g: 0, b: 0, a: 0.5 });
    expect(parseColor("#f008")).toMatchObject({ r: 1, a: 0x88 / 255 });
    expect(parseColor("hsl(120, 100%, 50%)")).toMatchObject({ r: 0, g: 1, b: 0 });
    expect(parseNumber("1.5rem")).toBe(24);
    expect(parseNumber("0.2s")).toBe(200);
    expect(parseNumber("semibold")).toBe(600);
  });
});

describe("Token-Export ohne Verluste", () => {
  it("gleiche Namen in mehreren Collections und Token, die zugleich Gruppe sind", () => {
    const doc: MoqliDocument = {
      ...empty(),
      variableCollections: { a: { id: "a", name: "Hell", modes: [{ id: "m", name: "Standard" }] }, b: { id: "b", name: "Dunkel", modes: [{ id: "n", name: "Standard" }] } },
      variables: {
        x: { id: "x", name: "bg", collectionId: "a", type: "color", valuesByMode: { m: { r: 1, g: 1, b: 1, a: 1 } } },
        y: { id: "y", name: "bg", collectionId: "b", type: "color", valuesByMode: { n: { r: 0, g: 0, b: 0, a: 1 } } },
        g: { id: "g", name: "green", collectionId: "a", type: "color", valuesByMode: { m: { alias: "gd" } } },
        gd: { id: "gd", name: "green/default", collectionId: "a", type: "color", valuesByMode: { m: { r: 0, g: 1, b: 0, a: 1 } } },
        z: { id: "z", name: "fg", collectionId: "b", type: "color", valuesByMode: { n: { alias: "g" } } },
      },
    };
    const j = JSON.parse(exportTokens(doc, "json").text);
    expect(j.Hell.bg.$value).toBe("#ffffff");
    expect(j.Dunkel.bg.$value).toBe("#000000");
    expect(j.Hell.green.$root.$value).toBe("{Hell.green.default}");
    expect(j.Dunkel.fg.$value).toBe("{Hell.green.$root}");
    const r = importTokens(empty(), j, { newId });
    expect(Object.keys(r.variables)).toHaveLength(5);
    const coll = (name: string) => Object.values(r.collections).find((c) => c.name === name)!.id;
    const v = (c: string, name: string) => Object.values(r.variables).find((x) => x.collectionId === coll(c) && x.name === name)!;
    expect(v("Dunkel", "fg").valuesByMode[r.collections[coll("Dunkel")]!.defaultModeId!]).toEqual({ alias: v("Hell", "green").id });
    expect(Object.values(v("Hell", "green").valuesByMode)[0]).toEqual({ alias: v("Hell", "green/default").id });
    const back = importTokens(doc, j, { newId });
    expect([back.created, back.updated]).toEqual([0, 5]);
  });
});
