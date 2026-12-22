/**
 * Strang Q (docs/19): Listen über die ganze Datei im Browser – Bildschirme (Prototyp-Ziele, Usability-Tests),
 * Musterquellen samt Lösch-Hinweis und Dev-Mode-Assets aus geladenen Seiten plus Liste des Servers.
 */
import { describe, expect, it } from "vitest";
import { buildChildIndex, MODEL_VERSION, type MoqliDocument, type Node } from "@moqli/model";
import { frameGroups, findFrame } from "../src/wholefileframes.ts";
import { deletedPatternSources, deletedSourcesText, mayBePatternSource, mergedPatternSources } from "../src/wholefilepatterns.ts";
import { assetRows } from "../src/AssetList.tsx";
import type { DevAssetIndex, FrameIndex, PatternIndex } from "../src/api.ts";

const node = (id: string, type: Node["type"], parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 40, y: 20 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const pattern = (sourceId: string) => ({ type: "pattern", sourceId, opacity: 1, visible: true, blendMode: "normal" }) as unknown as Node["fills"][number];

/** geladene Seite „Start“ mit Bildschirm, Quelle und Verwendung; Seite „Weit“ nur als leere Seite in der Hülle */
const doc = (): MoqliDocument => ({
  modelVersion: MODEL_VERSION, name: "Q", rootId: "d", paths: {}, assets: {}, variables: {}, variableCollections: {}, styles: {},
  nodes: {
    d: node("d", "document", null, "!"),
    start: node("start", "page", "d", "a", { name: "Start" }),
    weit: node("weit", "page", "d", "b", { name: "Weit" }),
    home: node("home", "frame", "start", "a", { name: "Home", size: { x: 390, y: 844 } }),
    kachel: node("kachel", "component", "start", "b", { name: "Kachel" }),
    nutzer: node("nutzer", "rectangle", "home", "a", { fills: [pattern("kachel")] }),
  },
});
const frames: FrameIndex = { version: 3, live: false, pages: [
  { id: "start", name: "Start", frames: [{ id: "alt", name: "Veraltet", type: "frame", x: 0, y: 0, w: 10, h: 10 }] },
  { id: "weit", name: "Weit", frames: [{ id: "ziel", name: "Ziel", type: "frame", x: 500, y: 0, w: 390, h: 844 }] },
] };

describe("Bildschirme aller Seiten", () => {
  it("nimmt geladene Seiten aus dem Dokument, die übrigen aus der Liste", () => {
    const g = frameGroups(doc(), { index: frames, loaded: new Set(["start"]) });
    expect(g.map((x) => [x.page, x.loaded, x.frames.map((f) => f.id)])).toEqual([["Start", true, ["home", "kachel"]], ["Weit", false, ["ziel"]]]);
    expect(findFrame(g, "ziel")).toMatchObject({ name: "Ziel", page: "Weit", loaded: false });
  });
  it("ohne Liste (älterer Server) nur die geladenen Seiten", () => {
    expect(frameGroups(doc(), { index: null, loaded: new Set(["start"]) }).map((x) => x.page)).toEqual(["Start"]);
  });
});

const patterns: PatternIndex = { version: 3, live: true, pages: [
  { id: "start", name: "Start", sources: [{ id: "kachel", name: "Kachel" }], uses: { kachel: 1 } },
  { id: "weit", name: "Weit", sources: [{ id: "stern", name: "Stern" }], uses: { kachel: 4 } },
] };

describe("Musterquellen über alle Seiten", () => {
  const isLoaded = (id: string) => id === "start";
  it("listet Quellen nicht geladener Seiten gekennzeichnet", () => {
    const s = mergedPatternSources(doc(), { index: patterns, isLoaded });
    expect(s.map((x) => [x.name, !!x.away])).toEqual([["Kachel", false], ["Stern", true]]);
  });
  it("warnt beim Löschen einer Quelle auch für Verwendungen auf nicht geladenen Seiten", () => {
    const d = doc();
    const children = buildChildIndex(d);
    expect(mayBePatternSource(d, children, ["kachel"])).toBe(true);
    const list = deletedPatternSources(d, children, ["kachel"], { index: patterns, isLoaded });
    expect(list).toEqual([{ id: "kachel", name: "Kachel", uses: 5, pages: ["Start", "Weit"] }]);
    expect(deletedSourcesText(list)).toBe("„Kachel“ war Quelle von Musterfüllungen (5 Ebenen – auf den Seiten „Start“, „Weit“). Diese Füllungen bleiben leer, bis eine andere Quelle gewählt wird.");
    // Verwendungen der gelöschten Ebenen selbst zählen nicht
    expect(deletedPatternSources(d, children, ["home"])).toEqual([]);
  });
});

describe("Dev-Mode-Assets aller Seiten", () => {
  it("ergänzt nicht geladene Seiten aus der Liste des Servers", () => {
    const d = doc();
    d.nodes["home"] = { ...d.nodes["home"]!, exportSettings: [{ format: "png", constraint: { type: "scale", value: 1 }, suffix: "" }] };
    const index: DevAssetIndex = { version: 3, total: 1, truncated: false, pages: [{ id: "weit", name: "Weit", assets: [{ kind: "export", key: "x:ziel", address: "ziel", name: "Ziel", type: "frame", settings: [], w: 390, h: 844 }] }] };
    const rows = assetRows(d, buildChildIndex(d), [{ id: "start", name: "Start" }, { id: "weit", name: "Weit" }], { loaded: new Set(["start"]), index });
    expect(rows.map((r) => [r.pageName, r.name, !!r.local])).toEqual([["Start", "Home", true], ["Weit", "Ziel", false]]);
  });
});
