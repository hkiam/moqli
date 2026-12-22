import { describe, expect, it } from "vitest";
import type { DecodedFig } from "../src/decode.ts";
import { importDecoded, prototypeOf, type VarRefs } from "../src/import.ts";

const g = (l: number) => ({ sessionID: 1, localID: l });
const node = (l: number, type: string, parent: number | undefined, extra: Record<string, unknown> = {}) => ({
  guid: g(l), type, name: `n${l}`, phase: "CREATED", visible: true, opacity: 1,
  ...(parent !== undefined ? { parentIndex: { guid: g(parent), position: String.fromCharCode(97 + l) } } : {}),
  size: { x: 20, y: 20 }, transform: { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 }, ...extra,
});
const decoded = (nodeChanges: unknown[], images = new Map<string, Uint8Array>()) => ({ archive: { images }, message: { nodeChanges } }) as unknown as DecodedFig;
const nav = (target?: number) => ({ connectionType: "INTERNAL_NODE", navigationType: "NAVIGATE", ...(target !== undefined ? { transitionNodeID: g(target) } : {}) });

describe("Importbericht: gruppierte Hinweise", () => {
  it("meldet Notizzettel und Widget als zwei übersprungene Ebenentypen mit Namen und Seite", () => {
    const { report } = importDecoded(decoded([
      node(0, "DOCUMENT", undefined),
      node(1, "CANVAS", 0, { name: "Workshop" }),
      node(2, "STICKY", 1, { name: "Idee" }),
      node(3, "STICKY", 1, { name: "Frage" }),
      node(4, "WIDGET", 1, { name: "Abstimmung" }),
      node(5, "RECTANGLE", 1),
    ]));
    const layers = report.issues!.filter((i) => i.category === "layers");
    expect(layers.map((i) => [i.code, i.count])).toEqual([["layer:STICKY", 2], ["layer:WIDGET", 1]]);
    expect(layers[0]!.message).toContain("Notizzettel");
    expect(layers[0]!.examples).toEqual([{ nodeId: "1:2", name: "Idee", page: "Workshop" }, { nodeId: "1:3", name: "Frage", page: "Workshop" }]);
    // bestehendes Textformat bleibt erhalten
    expect(report.warnings).toEqual(["Knotentyp STICKY (1:2) übersprungen", "Knotentyp STICKY (1:3) übersprungen", "Knotentyp WIDGET (1:4) übersprungen"]);
  });

  it("meldet verworfene Prototyp-Aktionen und unbekannte Auslöser statt sie still fallen zu lassen", () => {
    const { report, document } = importDecoded(decoded([
      node(0, "DOCUMENT", undefined),
      node(1, "CANVAS", 0, { name: "App" }),
      node(2, "FRAME", 1, { name: "Start" }),
      node(3, "FRAME", 1, { name: "Knopf", prototypeInteractions: [
        { event: { interactionType: "ON_CLICK" }, actions: [nav(2), nav()] },
        { event: { interactionType: "ON_MEDIA_END" }, actions: [nav(2)] },
        { event: { interactionType: "ON_HOVER" }, actions: [{ connectionType: "SET_VARIABLE", targetVariableData: { dataType: "BOOLEAN", value: { boolValue: true } } }] },
        { event: { interactionType: "ON_PRESS" }, actions: [nav(77)] },
        { event: { interactionType: "ON_CLICK" }, actions: [{ connectionType: "NONE" }] },
      ] }),
    ]));
    // die Aktion mit Ziel bleibt erhalten
    expect(document.nodes["1:3"]!.prototype!.interactions!.map((i) => i.trigger)).toEqual(["click", "press"]);
    const proto = Object.fromEntries(report.issues!.filter((i) => i.category === "prototype").map((i) => [i.code, i]));
    expect(Object.keys(proto).sort()).toEqual(["prototype:no-target:navigate", "prototype:target-missing", "prototype:trigger:ON_MEDIA_END", "prototype:variable"]);
    expect(proto["prototype:no-target:navigate"]!.severity).toBe("info");
    expect(proto["prototype:trigger:ON_MEDIA_END"]!.message).toContain("Video endet");
    expect(proto["prototype:variable"]!.examples).toEqual([{ nodeId: "1:3", name: "Knopf", page: "App" }]);
    // Warnungen auch als Text, Annäherungen (ohne Ziel, auch in Figma wirkungslos) nicht
    expect(report.warnings.some((w) => w.includes("Video endet"))).toBe(true);
    expect(report.warnings.some((w) => w.includes("ohne Ziel"))).toBe(false);
  });

  it("meldet Emoji, Video-Standbild und unbekannte Effekte", () => {
    const hash = new Uint8Array([0xab, 0xcd]);
    const { report, document } = importDecoded(decoded([
      node(0, "DOCUMENT", undefined),
      node(1, "CANVAS", 0, { name: "Seite" }),
      node(2, "RECTANGLE", 1, { name: "Clip", fillPaints: [{ type: "VIDEO", image: { hash }, visible: true, opacity: 1 }] }),
      node(3, "RECTANGLE", 1, { name: "Weich", effects: [{ type: "REPEAT" }] }),
      node(4, "RECTANGLE", 1, { name: "Smiley", fillPaints: [{ type: "EMOJI" }] }),
    ], new Map([["abcd", new Uint8Array([1])]])));
    expect(document.nodes["1:2"]!.fills[0]).toMatchObject({ type: "image", imageHash: "abcd" });
    const byCode = Object.fromEntries(report.issues!.map((i) => [i.code, i]));
    expect(byCode["paint:video"]).toMatchObject({ category: "paints", severity: "warning", count: 1, examples: [{ nodeId: "1:2", name: "Clip", page: "Seite" }] });
    expect(byCode["effect:REPEAT"]).toMatchObject({ category: "effects", examples: [{ name: "Weich" }] });
    expect(byCode["paint:emoji"]).toMatchObject({ severity: "info" });
    expect(report.warnings).toContain("Effekt REPEAT nicht unterstützt");
  });

  it("ohne Verluste: leere Hinweisliste", () => {
    const { report } = importDecoded(decoded([node(0, "DOCUMENT", undefined), node(1, "CANVAS", 0), node(2, "RECTANGLE", 1)]));
    expect(report.issues).toEqual([]);
    expect(report.warnings).toEqual([]);
  });
});

describe("prototypeOf: Rückmeldung verworfener Angaben", () => {
  const refs: VarRefs = { variable: () => undefined, collection: () => undefined };
  it("ruft den Melder für Modus ohne Sammlung und unbekannte Aktionen", () => {
    const drops: string[] = [];
    prototypeOf({ prototypeInteractions: [{ event: { interactionType: "ON_CLICK" }, actions: [
      { connectionType: "SET_VARIABLE_MODE", targetVariableSetID: { guid: g(1) }, targetVariableModeID: g(2) },
      { connectionType: "INTERNAL_NODE", navigationType: "TELEPORT", transitionNodeID: g(3) },
    ] }] }, refs, (code) => drops.push(code));
    expect(drops).toEqual(["prototype:mode", "prototype:action:TELEPORT"]);
  });
});
