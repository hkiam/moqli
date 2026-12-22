/**
 * Variablen aus Figma: Reihenfolge (sortPosition), Kopien aus fremden Bibliotheken, erweiterbare Collections.
 */
import { describe, expect, it } from "vitest";
import { importDecoded } from "../src/import.ts";
import type { DecodedFig } from "../src/decode.ts";
import { isFigmaLibraryCopy, sortedVariables } from "@moqli/model";

const g = (s: number, l: number) => ({ sessionID: s, localID: l });
const variable = (l: number, name: string, set: unknown, sortPosition: string, extra: Record<string, unknown> = {}) => ({
  guid: g(1, l), type: "VARIABLE", name, variableSetID: set, variableResolvedType: "FLOAT", sortPosition,
  variableDataValues: { entries: [{ modeID: g(1, 0), variableData: { value: { floatValue: l }, dataType: "FLOAT" } }] }, ...extra,
});

describe("Figma-Variablen", () => {
  const decoded = {
    archive: { images: new Map(), version: 106 }, schema: {},
    message: {
      nodeChanges: [
        { guid: g(0, 0), type: "DOCUMENT", name: "Doc" },
        { guid: g(0, 1), type: "CANVAS", name: "Seite", parentIndex: { guid: g(0, 0), position: "!" } },
        { guid: g(1, 1), type: "VARIABLE_SET", name: "Global", isCollectionExtendable: true, parentIndex: { guid: g(0, 1), position: "9" }, variableSetModes: [{ id: g(1, 0), name: "Wert" }] },
        { guid: g(2, 1), type: "VARIABLE_SET", name: " Fremd", key: "k-set", sourceLibraryKey: "lk-x", sortPosition: "a", variableSetModes: [{ id: g(2, 0), name: "Wert" }] },
        // in der Nachricht in anderer Folge als in Figma
        variable(10, "Size/600", { guid: g(1, 1) }, "~~"),
        variable(11, "Size/20", { guid: g(1, 1) }, "!"),
        variable(12, "Size/100", { guid: g(1, 1) }, "#"),
        variable(13, "Fremd/1", { assetRef: { key: "k-set" } }, "!", { key: "k-v", sourceLibraryKey: "lk-x" }),
      ],
    },
  } as unknown as DecodedFig;

  it("übernimmt Reihenfolge, Kopien und Erweiterbarkeit", () => {
    const { document: doc } = importDecoded(decoded);
    expect(sortedVariables(doc, "1:1").map((v) => v.name)).toEqual(["Size/20", "Size/100", "Size/600"]);
    expect(doc.variableCollections["1:1"]).toMatchObject({ extendable: true, position: "9" });
    expect(doc.variableCollections["2:1"]).toMatchObject({ sourceLibrary: "lk-x" });
    expect(isFigmaLibraryCopy(doc, "2:1")).toBe(true);
    expect(isFigmaLibraryCopy(doc, "1:1")).toBe(false);
  });
});

describe("Figma-Variablen an Ebenen und in Instanzen", () => {
  const alias = (a: unknown, field: string) => ({ variableField: field, variableData: { value: { alias: a }, dataType: "ALIAS" } });
  const num = (l: number, name: string, value: number, extra: Record<string, unknown> = {}) => ({
    guid: g(3, l), type: "VARIABLE", name, variableSetID: { guid: g(3, 1) }, variableResolvedType: "FLOAT",
    variableDataValues: { entries: [{ modeID: g(3, 0), variableData: { value: { floatValue: value }, dataType: "FLOAT" } }] }, ...extra,
  });
  const decoded = {
    archive: { images: new Map(), version: 106 }, schema: {},
    message: {
      nodeChanges: [
        { guid: g(0, 0), type: "DOCUMENT", name: "Doc" },
        { guid: g(0, 1), type: "CANVAS", name: "Seite", parentIndex: { guid: g(0, 0), position: "!" } },
        { guid: g(3, 1), type: "VARIABLE_SET", name: "Tokens", key: "k-tok", sourceLibraryKey: "lk-t", variableSetModes: [{ id: g(3, 0), name: "Wert" }] },
        // Kopie aus der Bibliothek: Figma verweist teils über die ID in der Bibliotheksdatei (publishID)
        num(10, "Stroke width/Thin", 1, { key: "k-thin", sourceLibraryKey: "lk-t", publishID: g(9001, 114) }),
        num(11, "Spacing/12", 12, { key: "k-12", sourceLibraryKey: "lk-t", publishID: g(9001, 83) }),
        { guid: g(3, 12), type: "VARIABLE", name: "Weight/Semibold", key: "k-semi", sourceLibraryKey: "lk-t", variableSetID: { guid: g(3, 1) }, variableResolvedType: "STRING",
          variableDataValues: { entries: [{ modeID: g(3, 0), variableData: { value: { textValue: "Semibold" }, dataType: "STRING" } }] } },
        {
          guid: g(5, 1), type: "SYMBOL", name: "Button", parentIndex: { guid: g(0, 1), position: "a" }, size: { x: 80, y: 32 },
          stackMode: "HORIZONTAL", stackHorizontalPadding: 12, stackPaddingRight: 12, strokePaints: [{ type: "SOLID", color: { r: 0, g: 0, b: 0, a: 1 }, visible: true, opacity: 1 }], strokeWeight: 1,
          variableConsumptionMap: { entries: ["TOP", "RIGHT", "BOTTOM", "LEFT"].map((s) => alias({ guid: g(9001, 114) }, `BORDER_${s}_WEIGHT`)) },
        },
        {
          guid: g(5, 2), type: "TEXT", name: "Label", parentIndex: { guid: g(5, 1), position: "a" }, size: { x: 40, y: 20 },
          fontName: { family: "Segoe UI", style: "Semibold" }, fontSize: 14, textData: { characters: "OK" },
          variableConsumptionMap: { entries: [{ variableField: "FONT_STYLE", variableData: { value: { fontStyleValue: { asString: { value: { alias: { assetRef: { key: "k-semi" } } }, dataType: "ALIAS" } } }, dataType: "FONT_STYLE" } }] },
        },
        {
          guid: g(6, 1), type: "INSTANCE", name: "Button", parentIndex: { guid: g(0, 1), position: "b" }, size: { x: 80, y: 32 },
          symbolData: { symbolID: g(5, 1), symbolOverrides: [
            { guidPath: { guids: [] }, stackPaddingRight: 12, variableConsumptionMap: { entries: [alias({ guid: g(9001, 83) }, "STACK_PADDING_RIGHT")] } },
            { guidPath: { guids: [] }, stackPaddingBottom: 5, variableConsumptionMap: { entries: [alias({ guid: g(9001, 83) }, "STACK_PADDING_BOTTOM")] } },
          ] },
        },
      ],
    },
  } as unknown as DecodedFig;

  it("löst publishID und verschachtelte Schriftschnitte auf, fasst Seiten zusammen, übernimmt Override-Bindungen", () => {
    const { document: doc } = importDecoded(decoded);
    expect(doc.nodes["5:1"]!.bindings).toEqual({ strokeWeight: "3:10" });
    expect(doc.nodes["5:2"]!.bindings).toEqual({ fontStyle: "3:12" });
    const ov = doc.nodes["6:1"]!.component!.overrides;
    expect(ov[0]!.props).toMatchObject({ bindings: { paddingRight: "3:11" }, autoLayout: { padding: { right: 12 } } });
    // Wert passt nicht zur Variable (5 ≠ 12): Bindung entfällt, der Wert bleibt
    expect(ov[1]!.props.bindings).toBeUndefined();
    expect(ov[1]!.props.autoLayout).toEqual({ padding: { bottom: 5 } });
  });
});

describe("Figma-Variablen an Verlaufsstopps und Effekten (Welle 7.3)", () => {
  const color = (l: number, name: string) => ({
    guid: g(1, l), type: "VARIABLE", name, variableSetID: { guid: g(1, 1) }, variableResolvedType: "COLOR", sortPosition: "!",
    variableDataValues: { entries: [{ modeID: g(1, 0), variableData: { value: { colorValue: { r: 1, g: 0, b: 0, a: 1 } }, dataType: "COLOR" } }] },
  });
  const ref = (l: number) => ({ value: { alias: { guid: g(1, l) } }, dataType: "ALIAS" });
  const c = { r: 1, g: 0, b: 0, a: 1 }, w = { r: 1, g: 1, b: 1, a: 1 };
  const m = { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 };
  const decoded = {
    archive: { images: new Map(), version: 106 }, schema: {},
    message: {
      nodeChanges: [
        { guid: g(0, 0), type: "DOCUMENT", name: "Doc" },
        { guid: g(0, 1), type: "CANVAS", name: "Seite", parentIndex: { guid: g(0, 0), position: "!" } },
        { guid: g(1, 1), type: "VARIABLE_SET", name: "Farben", parentIndex: { guid: g(0, 1), position: "9" }, variableSetModes: [{ id: g(1, 0), name: "Wert" }] },
        color(20, "Marke"),
        {
          guid: g(3, 1), type: "RECTANGLE", name: "Verlauf", visible: true, opacity: 1, parentIndex: { guid: g(0, 1), position: "a" }, size: { x: 10, y: 10 }, transform: m,
          fillPaints: [{ type: "GRADIENT_LINEAR", visible: true, opacity: 1, transform: m, stops: [{ color: c, position: 0 }, { color: w, position: 1 }], stopsVar: [{ color: c, position: 0, colorVar: ref(20) }, { color: w, position: 1 }] }],
          effects: [{ type: "DROP_SHADOW", visible: true, color: c, offset: { x: 0, y: 1 }, radius: 2, spread: 0, colorVar: ref(20) }],
        },
      ],
    },
  } as unknown as DecodedFig;

  it("übernimmt die Farbvariable am Stopp (stopsVar) und am Schatten", () => {
    const { document: doc } = importDecoded(decoded);
    const n = doc.nodes["3:1"]!;
    const fill = n.fills[0] as Extract<(typeof n.fills)[number], { stops: unknown }>;
    expect(fill.stops[0]).toMatchObject({ position: 0, variable: { variableId: "1:20" } });
    expect(fill.stops[1]).not.toHaveProperty("variable");
    expect(n.effects[0]).toMatchObject({ type: "drop-shadow", bindings: { color: "1:20" } });
  });
});
