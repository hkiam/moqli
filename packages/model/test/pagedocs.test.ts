import { describe, expect, it } from "vitest";
import {
  captureDocUpdates, collectNodeChanges, findCycles, fromYDoc, isHeadDoc, joinPageDocs, migrateLiveToPageDocs, nodesMap, pageIdOf,
  pathsMap, repairPageCycles, setNodeFields, splitToPageDocs, toYDoc, updatePageStats, Y, type MoqliDocument,
} from "../src/index.ts";
import { bigSample, canon, joined, node, pageDoc, replica, sampleDoc, syncPair } from "./pagedocs-fixtures.ts";

describe("Seiten-Y.Docs: Aufteilen und Zusammenführen", () => {
  it("Rundreise ist verlustfrei (Beispieldatei)", () => {
    const doc = sampleDoc();
    const p = splitToPageDocs(doc);
    expect(canon(joined(p))).toEqual(canon(doc));
    expect([...p.pages.keys()]).toEqual(["lib", "screen", "other"]);
  });

  it("Rundreise ist verlustfrei (große synthetische Datei mit Glyphen, Overrides, Prototyp)", () => {
    const { doc } = bigSample(8000, 4);
    const p = splitToPageDocs(doc);
    // gleich wie der Weg über das bisherige Datei-Y.Doc (leere optionale Tabellen entfallen dort wie hier)
    delete doc.styles;
    expect(canon(joined(p))).toEqual(canon(doc));
    expect(canon(joined(p))).toEqual(canon(fromYDoc(toYDoc(doc))));
  });

  it("Rundreise mit Knoten außerhalb von Seiten und optionalen Tabellen", () => {
    const doc: MoqliDocument = {
      ...sampleDoc(), colorProfile: "display-p3", source: { format: "figma", version: 1, importedAt: "2026-01-01" },
      languages: { de: { code: "de", name: "Deutsch" } } as unknown as MoqliDocument["languages"],
      translations: { k: { de: "Hallo" } },
    };
    doc.nodes["waise"] = node("waise", "frame", "weg", "a");
    const p = splitToPageDocs(doc);
    expect(nodesMap(p.head).has("waise")).toBe(true);
    expect(canon(joined(p))).toEqual(canon(doc));
  });

  it("Kopf enthält Wurzel, Seiten und Tabellen, aber keinen Seiteninhalt", () => {
    const p = splitToPageDocs(sampleDoc());
    expect([...nodesMap(p.head).keys()].sort()).toEqual(["d", "lib", "other", "screen"]);
    expect(isHeadDoc(p.head)).toBe(true);
    expect(pageIdOf(pageDoc(p, "screen"))).toBe("screen");
    expect(fromYDoc(p.head).styles).toEqual(sampleDoc().styles);
    expect(p.head.getMap("pageStats").toJSON()).toEqual({ lib: { nodes: 9 }, screen: { nodes: 4 }, other: { nodes: 2 } });
  });

  it("Pfade liegen bei den Seiten, die sie benutzen (geteilte Pfade doppelt), Unbenutztes im Kopf", () => {
    const p = splitToPageDocs(sampleDoc());
    expect(pathsMap(pageDoc(p, "lib")).toJSON()).toEqual({ p1: "M0 0L1 1", p2: "M0 0L2 2" });
    expect(pathsMap(pageDoc(p, "other")).toJSON()).toEqual({ p1: "M0 0L1 1" });
    expect(pathsMap(pageDoc(p, "screen")).toJSON()).toEqual({ p4: "M4 4" });
    expect(pathsMap(p.head).toJSON()).toEqual({ p3: "M0 0" });
  });

  it("Teilmenge laden: nur Kopf und eine Seite", () => {
    const p = splitToPageDocs(sampleDoc());
    const d = joinPageDocs(p.head, [["screen", pageDoc(p, "screen")]]);
    expect(Object.keys(d.nodes).sort()).toEqual(["btn", "d", "f", "f2", "lbl", "lib", "other", "screen"]);
    expect(Object.keys(d.paths).sort()).toEqual(["p3", "p4"]);
  });

  it("Seiten-Docs konvergieren unabhängig voneinander", () => {
    const p = splitToPageDocs(sampleDoc());
    const a = replica(pageDoc(p, "screen")), b = replica(pageDoc(p, "screen"));
    setNodeFields(a, "f", { name: "A" });
    setNodeFields(b, "f", { opacity: 0.5 });
    setNodeFields(b, "btn", { name: "B" });
    syncPair(a, b);
    expect(nodesMap(a).toJSON()).toEqual(nodesMap(b).toJSON());
    expect(nodesMap(a).get("f")!.get("name")).toBe("A");
    expect(nodesMap(a).get("f")!.get("opacity")).toBe(0.5);
  });

  it("Zyklen in Seiten-Docs landen oben auf der Seite", () => {
    const p = splitToPageDocs(sampleDoc());
    const a = replica(pageDoc(p, "screen")), b = replica(pageDoc(p, "screen"));
    setNodeFields(a, "f", { parentId: "f2" });
    setNodeFields(b, "f2", { parentId: "f" });
    syncPair(a, b);
    expect(findCycles(a).length).toBe(1);
    expect(repairPageCycles(a)).toBe(1);
    expect(repairPageCycles(b)).toBe(1);
    syncPair(a, b);
    expect(findCycles(a)).toEqual([]);
    expect(nodesMap(a).get("f")!.get("parentId")).toBe("screen");
    expect(nodesMap(a).toJSON()).toEqual(nodesMap(b).toJSON());
  });

  it("Knotenzahl im Kopf nachführen", () => {
    const p = splitToPageDocs(sampleDoc());
    const s = pageDoc(p, "screen");
    nodesMap(s).delete("lbl");
    updatePageStats(p.head, "screen", s);
    expect(p.head.getMap("pageStats").get("screen")).toEqual({ nodes: 3 });
  });
});

describe("Umwandlung bestehender Live-Stände", () => {
  it("wandelt ein Datei-Y.Doc samt Änderungen um und ist idempotent", () => {
    const live = toYDoc(sampleDoc());
    setNodeFields(live, "f", { name: "geändert" });
    nodesMap(live).delete("o"); nodesMap(live).delete("oVec");
    const expected = fromYDoc(live);
    const r = migrateLiveToPageDocs(live, { seed: "file-1@3" });
    expect(r.migrated).toBe(true);
    expect(canon(joined(r))).toEqual(canon(expected));
    // erneut auf den Kopf angewandt: nichts passiert
    const again = migrateLiveToPageDocs(r.head, { pages: r.pages });
    expect(again.migrated).toBe(false);
    expect(again.head).toBe(r.head);
    expect(canon(joined(again))).toEqual(canon(expected));
  });

  it("gleiche Eingabe und gleicher Seed ergeben byte-gleiche Updates (gleichzeitige Umwandlung verschmilzt spurlos)", () => {
    const live = toYDoc(sampleDoc());
    const a = migrateLiveToPageDocs(live, { seed: "f@1" }), b = migrateLiveToPageDocs(live, { seed: "f@1" });
    expect(Y.encodeStateAsUpdate(a.head)).toEqual(Y.encodeStateAsUpdate(b.head));
    for (const [id, d] of a.pages) expect(Y.encodeStateAsUpdate(d)).toEqual(Y.encodeStateAsUpdate(b.pages.get(id)!));
    // beide Stände zusammengeführt: kein doppelter Inhalt
    const merged = replica(a.pages.get("screen")!);
    Y.applyUpdate(merged, Y.encodeStateAsUpdate(b.pages.get("screen")!));
    expect(Y.encodeStateAsUpdate(merged)).toEqual(Y.encodeStateAsUpdate(a.pages.get("screen")!));
    // spätere Änderungen laufen nicht unter der Client-ID der Umwandlung
    const ids = new Set([...a.pages.values()].map((d) => d.clientID));
    expect(ids.size).toBe(a.pages.size);
  });

  it("Seiten-Docs lassen sich nicht umwandeln", () => {
    const p = splitToPageDocs(sampleDoc());
    expect(() => migrateLiveToPageDocs(pageDoc(p, "lib"))).toThrow();
  });
});

describe("Hilfen für den Server", () => {
  it("sammelt Knotenänderungen eines Client-Updates", () => {
    const p = splitToPageDocs(sampleDoc());
    const server = pageDoc(p, "screen");
    const client = replica(server);
    setNodeFields(client, "f", { name: "neu", opacity: 0.3 });
    nodesMap(client).delete("lbl");
    const u = Y.encodeStateAsUpdate(client, Y.encodeStateVector(server));
    const ch = collectNodeChanges(server, () => Y.applyUpdate(server, u, "remote"));
    expect([...ch.get("f")!].sort()).toEqual(["name", "opacity"]);
    expect(ch.get("lbl")).toBeNull();
  });

  it("fasst Updates mehrerer Docs je Doc zusammen (auch reines Löschen)", () => {
    const p = splitToPageDocs(sampleDoc());
    const s = pageDoc(p, "screen"), o = pageDoc(p, "other");
    const before = replica(s);
    const { updates } = captureDocUpdates([s, o, p.head], () => {
      nodesMap(s).delete("lbl");
      setNodeFields(o, "o", { name: "x" });
    });
    expect(updates.size).toBe(2);
    expect(updates.has(p.head)).toBe(false);
    // das Update bringt ein Replikat vom Stand davor auf den neuen Stand
    Y.applyUpdate(before, updates.get(s)!);
    expect(nodesMap(before).has("lbl")).toBe(false);
  });
});
