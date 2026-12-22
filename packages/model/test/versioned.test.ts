import { describe, expect, it } from "vitest";
import { derivedValue, DocMirror, fromYDoc, recordBacking, setNodeFields, snapshotRecord, toYDoc, VersionedMap, VersionedStore, Y, type MoqliDocument, type Node } from "../src/index.ts";
import { bigDocument } from "./perf/bigdoc.ts";

const node = (id: string, parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type: "frame", name: id, parentId: parentId as string, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});

const doc: MoqliDocument = {
  modelVersion: 0, name: "T", rootId: "doc", paths: {}, assets: {}, variableCollections: {}, variables: {},
  nodes: {
    doc: node("doc", null, "!", { type: "document" }),
    page: node("page", "doc", "a", { type: "page" }),
    x: node("x", "page", "a"),
    y: node("y", "page", "b"),
  },
};

describe("Versionierte Tabellen", () => {
  it("friert Vorgängerstände ein, der neueste liest direkt", () => {
    const table: Record<string, number> = { a: 1, b: 2 };
    const store = new VersionedStore(recordBacking(table), 2);
    const s0 = snapshotRecord(store.commit([["a", 10], ["c", 3]]));
    const s1 = snapshotRecord(store.commit([["b", undefined], ["a", 100]]));
    expect(table).toEqual({ a: 100, c: 3 });
    expect({ ...s0 }).toEqual({ a: 1, b: 2 });
    expect({ ...s1 }).toEqual({ a: 10, b: 2, c: 3 });
    expect("c" in s0).toBe(false);
    expect("c" in s1).toBe(true);
    expect(Object.keys(s1).sort()).toEqual(["a", "b", "c"]);
    expect(JSON.parse(JSON.stringify(s0))).toEqual({ a: 1, b: 2 });
    expect(Object.hasOwn(s0, "a")).toBe(true);
    expect(s0.hasOwnProperty("b")).toBe(true);
  });

  it("legt lange Ketten ab und bleibt dabei richtig", () => {
    const table: Record<string, number> = { a: 0 };
    const store = new VersionedStore(recordBacking(table), 1);
    const snaps: Record<string, number>[] = [];
    for (let i = 1; i <= 100; i++) snaps.push(snapshotRecord(store.commit([["a", i], [`k${i}`, i]])));
    // Stand vor Schritt i: a = i - 1, Schlüssel k1 … k(i-1)
    for (let i = 1; i <= 100; i += 7) {
      const s = snaps[i - 1]!;
      expect(s.a).toBe(i - 1);
      expect(s[`k${i}`]).toBeUndefined();
      expect(Object.keys(s).length).toBe(i);
    }
    // Schreiben in einen alten Stand ändert nur diesen
    snaps[0]!.a = 42;
    expect(snaps[0]!.a).toBe(42);
    expect(table.a).toBe(100);
  });

  it("VersionedMap: neue Identität je Stand, alte behalten ihren Inhalt", () => {
    const m0 = VersionedMap.of(new Map([["a", 1], ["b", 2]]));
    const m1 = m0.next([["a", 5], ["c", 3]]);
    const m2 = m1.next([["b", undefined]]);
    expect(m1).not.toBe(m0);
    expect(m0 instanceof Map).toBe(true);
    expect([...m0]).toEqual([["a", 1], ["b", 2]]);
    expect(new Map(m1)).toEqual(new Map([["a", 5], ["b", 2], ["c", 3]]));
    expect(m2.size).toBe(2);
    expect(m2.has("b")).toBe(false);
    expect(m1.get("b")).toBe(2);
    expect(m0.canAdvance).toBe(false);
    expect(m2.canAdvance).toBe(true);
    expect(() => m0.next([])).toThrow();
    // eigenes Schreiben löst die Map von der Kette
    m2.set("z", 9);
    expect(m2.canAdvance).toBe(false);
    expect(m2.get("z")).toBe(9);
    const seen: string[] = [];
    m1.forEach((_v, k) => seen.push(k));
    expect(seen.sort()).toEqual(["a", "b", "c"]);
  });
});

describe("Live-Spiegel ohne Kopie je Änderung", () => {
  it("neues Dokumentobjekt je Änderung (Abhängigkeiten feuern), Vorgänger lesen ihren Stand", () => {
    const yd = toYDoc(doc);
    const m = new DocMirror(yd);
    const d0 = m.doc;
    setNodeFields(yd, "x", { name: "eins" });
    const d1 = m.doc;
    setNodeFields(yd, "y", { parentId: "x" });
    const d2 = m.doc;
    expect(new Set([d0, d1, d2]).size).toBe(3);
    expect(d0.nodes.x!.name).toBe("x");
    expect(d1.nodes.x!.name).toBe("eins");
    expect(d1.nodes.y!.parentId).toBe("page");
    expect(d2.nodes.y!.parentId).toBe("x");
    // unveränderte Knoten bleiben dieselben Objekte
    expect(d2.nodes.page).toBe(d0.nodes.page);
    expect(Object.keys(d0.nodes).sort()).toEqual(["doc", "page", "x", "y"]);
  });

  it("Stände aus Tabellenänderungen werden beim nächsten Knotenwechsel ebenso eingefroren", () => {
    const yd = toYDoc(doc);
    const m = new DocMirror(yd);
    yd.getMap("variables").set("v1", { id: "v1" });
    const t1 = m.doc;
    expect(t1.variables.v1).toBeDefined();
    setNodeFields(yd, "x", { name: "neu" });
    expect(t1.nodes.x!.name).toBe("x");
    expect(m.doc.nodes.x!.name).toBe("neu");
  });

  it("bleibt nach vielen Änderungen gleich fromYDoc (Einfügen, Verschieben, Löschen, Undo/Redo)", () => {
    const yd = toYDoc(doc);
    const m = new DocMirror(yd);
    const undo = new Y.UndoManager(yd.getMap("nodes"), { trackedOrigins: new Set(["local"]), captureTimeout: 0 });
    const nodes = yd.getMap<Y.Map<unknown>>("nodes");
    const states: { doc: MoqliDocument; json: string }[] = [];
    let seed = 7;
    const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) % 2 ** 31; return seed % n; };
    for (let i = 0; i < 400; i++) {
      const ids = [...nodes.keys()].filter((id) => id !== "doc" && id !== "page");
      const r = rnd(10);
      if (r < 3 || !ids.length) {
        yd.transact(() => {
          const ym = new Y.Map<unknown>();
          for (const [k, v] of Object.entries(node(`n${i}`, ids.length ? ids[rnd(ids.length)]! : "page", `p${i}`))) ym.set(k, v);
          nodes.set(`n${i}`, ym);
        }, "local");
      } else if (r < 5) {
        const id = ids[rnd(ids.length)]!;
        // nur Blätter löschen (keine Waisen)
        if (![...nodes.values()].some((c) => c.get("parentId") === id)) yd.transact(() => nodes.delete(id), "local");
      } else if (r < 7) {
        setNodeFields(yd, ids[rnd(ids.length)]!, { parentId: "page", position: `m${i}` });
      } else if (r < 8) {
        undo.undo();
      } else if (r < 9) {
        undo.redo();
      } else {
        setNodeFields(yd, ids[rnd(ids.length)]!, { name: `Name ${i}` });
      }
      if (i % 37 === 0) states.push({ doc: m.doc, json: JSON.stringify(fromYDoc(yd).nodes) });
    }
    expect(m.doc).toEqual(fromYDoc(yd));
    // alte Stände lesen weiterhin genau ihren Inhalt
    for (const s of states) expect(Object.keys(s.doc.nodes).sort()).toEqual(Object.keys(JSON.parse(s.json)).sort());
    for (const s of states) expect(JSON.stringify(Object.fromEntries(Object.keys(JSON.parse(s.json)).map((k) => [k, s.doc.nodes[k]])))).toBe(s.json);
  });

  it("Leistung: 1000 Einzeländerungen bei 50 000 Knoten ohne O(N)-Kopie", async () => {
    const { doc: big } = bigDocument({ target: 50_000 });
    const ids = Object.keys(big.nodes).filter((id) => big.nodes[id]!.type !== "document" && big.nodes[id]!.type !== "page");
    const yd = toYDoc(big);
    const m = new DocMirror(yd);
    let total = 0;
    for (let i = 0; i < 1000; i++) {
      const id = ids[(i * 7919) % ids.length]!;
      const prev = m.doc;
      const t0 = performance.now();
      setNodeFields(yd, id, { name: `Ebene ${i}` });
      total += performance.now() - t0;
      expect(prev.nodes[id]!.name).not.toBe(`Ebene ${i}`);
      if (i % 50 === 0) await new Promise((r) => setTimeout(r, 0));
    }
    // früher ≈ 10 ms je Änderung (flache Kopie der Knotentabelle), jetzt Bruchteile einer Millisekunde
    expect(total / 1000).toBeLessThan(2);
  });
});

describe("Alte Stände vergessen (Strang U)", () => {
  it("forget: alte Stände lesen den neuesten Stand, auch abgelegte; spätere Stände frieren wieder richtig ein", () => {
    const table: Record<string, number> = { a: 1 };
    const store = new VersionedStore(recordBacking(table), 1);
    const s0 = snapshotRecord(store.commit([["a", 2], ["b", 5]]));
    const s1 = snapshotRecord(store.commit([["b", undefined]]));
    expect(Object.keys(s0)).toEqual(["a"]);
    store.forget();
    expect({ ...s0 }).toEqual({ a: 2 });
    expect({ ...s1 }).toEqual({ a: 2 });
    const s2 = snapshotRecord(store.commit([["a", 3]]));
    expect(s2.a).toBe(2);
    expect(s0.a).toBe(3);
  });

  it("VersionedMap: releaseChain leert die abgelöste Kette, sameChain erkennt Stände einer Kette", () => {
    const m0 = VersionedMap.of(new Map([["a", 1]]));
    const m1 = m0.next([["b", 2]]);
    const other = VersionedMap.of(new Map([["a", 1]]));
    expect(m0.sameChain(m1)).toBe(true);
    expect(m1.sameChain(other)).toBe(false);
    m1.releaseChain();
    expect(m1.size).toBe(0);
    expect(m0.get("a")).toBeUndefined();
    expect(other.get("a")).toBe(1);
  });

  it("nach forget: Schreiben in einen alten Stand bleibt (eine Kopie), Lesen folgt ohne Kopie dem neuesten Stand", () => {
    const table: Record<string, number> = { a: 1 };
    const store = new VersionedStore(recordBacking(table), 1);
    const s0 = snapshotRecord(store.commit([["a", 2], ["b", 5]]));
    const s1 = snapshotRecord(store.commit([["c", 7]]));
    store.forget();
    // Lesen (Schlüssel, Werte) folgt dem neuesten Stand
    expect(Object.keys(s1).sort()).toEqual(["a", "b", "c"]);
    store.commit([["d", 9]]);
    expect(Object.keys(s1).sort()).toEqual(["a", "b", "c", "d"]);
    expect(store.size).toBe(4);
    // Schreiben: früher in eine jedes Mal neue Kopie – der Wert verschwand still
    s0.x = 42;
    expect(s0.x).toBe(42);
    expect(Object.keys(s0).sort()).toEqual(["a", "b", "c", "d", "x"]);
    expect(table.x).toBeUndefined();
    delete s0.a;
    expect("a" in s0).toBe(false);
    expect(table.a).toBe(2);
  });

  it("VersionedMap nach forgetHistory: Lesen legt keine Kopie an, Größe stimmt (auch nach releaseChain)", () => {
    const m0 = VersionedMap.of(new Map([["a", 1]]));
    const m1 = m0.next([["b", 2]]);
    m1.forgetHistory();
    const m2 = m1.next([["c", 3]]);
    m2.forgetHistory();
    expect([...m0.keys()].sort()).toEqual(["a", "b", "c"]);
    expect(m0.size).toBe(3);
    m2.set("d", 4); // m2 löst sich (eigene Kopie)
    expect(m0.size).toBe(3);
    const m3 = VersionedMap.of(new Map([["a", 1]]));
    const m4 = m3.next([["b", 2]]);
    m4.releaseChain();
    expect(m3.size).toBe(0);
  });

  it("DocMirror.forgetHistory: alte Dokumentstände lesen den neuesten, Herkunft gilt nicht mehr (abgeleitete Werte neu)", () => {
    const yd = toYDoc(doc);
    const m = new DocMirror(yd);
    const cache = new WeakMap<MoqliDocument, string>();
    const names = (d: MoqliDocument) => Object.values(d.nodes).map((n) => n.name).sort().join(",");
    const opts = { relevant: (a: Node | undefined, b: Node | undefined) => a?.name !== b?.name };
    const d0 = m.doc;
    expect(derivedValue(cache, d0, names, opts)).toContain("x");
    setNodeFields(yd, "x", { name: "neu" });
    m.forgetHistory();
    expect(d0.nodes.x!.name).toBe("neu");
    // ohne Schnitt der Herkunft sähe der Vergleich d0 → neu keine Änderung und gäbe den alten Wert zurück
    expect(derivedValue(cache, m.doc, names, opts)).toContain("neu");
  });
});
