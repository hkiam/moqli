/**
 * Strang M (docs/19): Ersetzen mit gemerkten Änderungen (Rückgängig über den Server), Export-Liste je Seite und Bilder
 * für Seitenpakete nicht geladener Seiten.
 */
import { describe, expect, it } from "vitest";
import { buildChildIndex, MODEL_VERSION, pageExportMarks, reapplyChanges, replaceOps, type MoqliDocument, type Node } from "@moqli/model";
import { fileAssets } from "../src/exporting.ts";
import { packageImages } from "../src/exportpages.ts";

const node = (id: string, type: Node["type"], parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 40, y: 20 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const text = (id: string, parentId: string, position: string, characters: string) => node(id, "text", parentId, position, { text: { characters, style: {} } as unknown as Node["text"] });
const png = { format: "png" as const, constraint: { type: "scale" as const, value: 1 }, suffix: "" };

const doc = (): MoqliDocument => ({
  modelVersion: MODEL_VERSION, name: "M", rootId: "d", paths: {}, assets: { a1: { mime: "image/png" }, a2: { mime: "image/png" }, v: { mime: "video/mp4" } } as never,
  variables: {}, variableCollections: {}, styles: {},
  nodes: {
    d: node("d", "document", null, "!"),
    p1: node("p1", "page", "d", "a"),
    comp: node("comp", "component", "p1", "a", { name: "Icon", exportSettings: [png] }),
    f: node("f", "frame", "p1", "b", { name: "Karte", transform: [1, 0, 0, 1, 100, 50], exportSettings: [png] }),
    inst: node("inst", "instance", "f", "a", { component: { componentId: "comp", overrides: [] } }),
    t1: text("t1", "f", "b", "Antrag und Antrag"),
    sl: node("sl", "slice", "p1", "c", { name: "Ausschnitt" }),
    off: node("off", "frame", "p1", "d", { visible: false, exportSettings: [png] }),
  },
});

describe("Strang M: Ersetzen mit gemerkten Änderungen", () => {
  it("replaceOps nennt alten und neuen Wert je Ebene; reapplyChanges setzt nur unveränderte Ebenen um", () => {
    const d = doc();
    const r = replaceOps(d, buildChildIndex(d), ["p1"], { query: "Antrag", target: "text" }, "Vorgang");
    expect(r.count).toBe(2);
    expect(r.changes).toEqual([{ id: "t1", field: "text", from: "Antrag und Antrag", to: "Vorgang und Vorgang" }]);
    const names = replaceOps(d, buildChildIndex(d), ["p1"], { query: "Karte", target: "names" }, "{name}/{nn}");
    expect(names.changes).toEqual([{ id: "f", field: "name", from: "Karte", to: "Karte/01" }]);
    // zurück: erwarteter Wert stimmt → Befehl; inzwischen geändert → übersprungen
    const back = reapplyChanges(d, [{ id: "t1", field: "text", from: "Antrag und Antrag", to: "X" }, { id: "f", field: "name", from: "Anders", to: "Y" }, { id: "fehlt", field: "name", from: "a", to: "b" }]);
    expect(back.ops).toEqual([{ op: "update", id: "t1", props: { text: "X" } }]);
    expect(back.skipped).toBe(2);
  });
});

describe("Strang M: Export über nicht geladene Seiten", () => {
  it("pageExportMarks entspricht fileAssets (Adressen, Einstellungen, Slices mit 1x PNG, ausgeblendete oberste Ebenen nicht)", () => {
    const d = doc();
    const children = buildChildIndex(d);
    const marks = pageExportMarks(d, children, "p1");
    const assets = fileAssets(d, children, [{ id: "p1", name: "Seite" }]);
    expect(marks.map((m) => m.address)).toEqual(assets.map((a) => a.resolved.address));
    expect(marks.map((m) => [m.name, m.type, m.settings[0]!.format])).toEqual([["Icon", "component", "png"], ["Karte", "frame", "png"], ["Ausschnitt", "slice", "png"]]);
  });

  it("packageImages nutzt vorhandene Bilder, lädt fehlende und lässt Bewegtbild aus", async () => {
    const have = new Map([["a1", new Uint8Array([1])]]);
    const asked: string[] = [];
    const out = await packageImages(doc(), have, async (h) => { asked.push(h); return new Uint8Array([2]); });
    expect(asked).toEqual(["a2"]);
    expect([...out.keys()].sort()).toEqual(["a1", "a2"]);
    // Ladefehler: Bild fehlt, Export läuft weiter
    const none = await packageImages(doc(), new Map(), async () => { throw new Error("weg"); });
    expect(none.size).toBe(0);
  });
});
