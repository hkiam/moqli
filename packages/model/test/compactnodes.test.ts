/**
 * Kompaktes Knotenformat der Seiten-Docs (Strang R, ADR 0007 – angenommen, Standard seit Strang Z):
 * Rundreise je Feld und je Dokument, Lesen/Schreiben über die gemeinsamen Funktionen, Brücke (Arbeits-Doc ↔ kompakte
 * Seite), seitenübergreifende Vorgänge, Konvergenz mehrerer Clients und Umwandlung hin und zurück.
 */
import { describe, expect, it } from "vitest";
import {
  compactNodeYMap, COMPACT_FORMAT, compactPagesOf, decodeCompactField, deleteNodes, duplicatePage, encodeCompactField, forwardMovedChanges,
  collectNodeChanges, fromYDoc, insertNodes, isCompactDoc, joinPageDocs, metaMap, moveNodesToPage, nodeField, nodesMap, PageDocBridge,
  planPageSplit, readCompactYNode, readPageNodes, readYNode, rememberCompactReads, setNodeFields, splitToPageDocs, STANDARD, upsertNodes, Y,
  type MoqliDocument, type Node,
} from "../src/index.ts";
import { generateBigfile } from "../../../tools/bigfile/generate.ts";
import { bigSample, canon, node, pageDoc, replica, sampleDoc, syncPair } from "./pagedocs-fixtures.ts";

const LOCAL = "local";
const compactSplit = (doc: MoqliDocument, seed = "t") => splitToPageDocs(doc, { seed, compact: true });

/** einfacher Zufall (bestimmt) */
function rnd(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

describe("kompaktes Knotenformat: Felder", () => {
  it("Standardwerte und id entfallen, Objekte als JSON-Text, Lesen ergänzt alles wieder", () => {
    const n = node("a", "rectangle", "p", "a0", { fills: [], effects: [], opacity: 1, visible: true, cornerRadius: 4, component: { componentId: "c", overrides: [] } });
    const m = compactNodeYMap(n);
    const yd = new Y.Doc();
    yd.transact(() => { metaMap(yd).set("compact", COMPACT_FORMAT); nodesMap(yd).set("a", m); });
    expect([...m.keys()].sort()).toEqual(["component", "cornerRadius", "name", "parentId", "position", "size", "transform", "type"]);
    expect(typeof m.get("component")).toBe("string");
    expect(readCompactYNode(m)).toEqual(n);
    expect(readYNode(m)).toEqual(n);
    expect(nodeField(m, "id")).toBe("a");
    expect(nodeField(m, "visible")).toBe(true);
    expect(nodeField(m, "component")).toEqual({ componentId: "c", overrides: [] });
  });

  it("Rundreise je Feld (auch Texte mit Markierungszeichen, null, leere Objekte, Zahlen)", () => {
    const cases: [string, unknown][] = [
      ["name", "\u0001{\"x\":1}"], ["name", ""], ["name", "Text"], ["parentId", null], ["opacity", 0], ["opacity", 0.5], ["visible", false],
      ["locked", true], ["fills", [{ type: "solid" }]], ["effects", []], ["text", {}], ["cornerRadius", [1, 2, 3, 4]], ["blendMode", "multiply"],
      ["isMask", false], ["maskType", "luminance"], ["exposed", true],
    ];
    for (const [k, v] of cases) {
      const e = encodeCompactField(k, v);
      expect(decodeCompactField(k, e), `${k}=${JSON.stringify(v)}`).toEqual(v);
    }
    expect(encodeCompactField("visible", true)).toBeUndefined();
    expect(encodeCompactField("fills", [])).toBeUndefined();
    expect(decodeCompactField("fills", undefined)).toEqual([]);
    expect(decodeCompactField("cornerRadius", undefined)).toBeUndefined();
    expect(Object.keys(STANDARD).sort()).toEqual(["blendMode", "clipsContent", "effects", "fills", "isMask", "locked", "opacity", "visible"]);
  });

  it("Rundreise des synthetischen Testkörpers (5.000 Knoten): kompakt aufgeteilt und zusammengesetzt == Dokument == bisheriges Format", () => {
    const { doc } = generateBigfile({ nodes: 5000, seed: 3 });
    const classic = splitToPageDocs(doc, { seed: "x" });
    const compact = compactSplit(doc, "x");
    expect(compactPagesOf(compact.head) && !isCompactDoc(compact.head)).toBe(true);
    for (const d of compact.pages.values()) expect(isCompactDoc(d)).toBe(true);
    expect(canon(joinPageDocs(compact.head, compact.pages))).toEqual(canon(doc));
    expect(canon(joinPageDocs(compact.head, compact.pages))).toEqual(canon(joinPageDocs(classic.head, classic.pages)));
    // gleiche Schlüsselreihenfolge wie im bisherigen Format (Prüfsummen der Ablage v2 bleiben gleich)
    for (const [pid, d] of compact.pages) expect(JSON.stringify(readPageNodes(d))).toBe(JSON.stringify(readPageNodes(classic.pages.get(pid)!)));
    // auch nach Übertragung (Update) gleich
    const pages = new Map([...compact.pages].map(([id, d]) => [id, replica(d)]));
    expect(canon(joinPageDocs(replica(compact.head), pages))).toEqual(canon(doc));
  });

  it("planPageSplit mit compact: gleicher Seed → byte-gleiche Seiten-Docs, Kopf trägt die Markierung", () => {
    const doc = sampleDoc();
    const a = planPageSplit(doc, { seed: "s", compact: true }), b = planPageSplit(doc, { seed: "s", compact: true });
    for (const p of a.pageIds) expect(Buffer.from(Y.encodeStateAsUpdate(a.page(p))).equals(Buffer.from(Y.encodeStateAsUpdate(b.page(p))))).toBe(true);
    expect(compactPagesOf(a.head())).toBe(true);
    expect(compactPagesOf(planPageSplit(doc, { seed: "s" }).head())).toBe(false);
  });
});

describe("kompaktes Knotenformat: Schreiben über die gemeinsamen Funktionen", () => {
  it("setNodeFields, upsertNodes, insertNodes, deleteNodes schreiben im Format des Docs", () => {
    const p = compactSplit(sampleDoc());
    const screen = pageDoc(p, "screen");
    setNodeFields(screen, "f", { opacity: 0.4, fills: [{ type: "solid", color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: "normal" }] as Node["fills"] });
    const m = nodesMap(screen).get("f")!;
    expect(m.get("opacity")).toBe(0.4);
    expect(typeof m.get("fills")).toBe("string");
    // zurück auf Standard: Schlüssel verschwindet
    setNodeFields(screen, "f", { opacity: 1, fills: undefined });
    expect(m.has("opacity") || m.has("fills")).toBe(false);
    expect(readYNode(m).fills).toEqual([]);
    // unveränderter Wert schreibt nichts
    let n = 0;
    screen.on("update", () => n++);
    setNodeFields(screen, "f", { opacity: 1, name: readYNode(m).name });
    expect(n).toBe(0);
    insertNodes(screen, [node("neu", "rectangle", "f", "z", { opacity: 0.3 })]);
    expect(nodesMap(screen).get("neu")!.has("id")).toBe(false);
    upsertNodes(screen, [{ ...readYNode(nodesMap(screen).get("neu")!), visible: false, cornerRadius: 3 }]);
    expect(readYNode(nodesMap(screen).get("neu")!)).toMatchObject({ id: "neu", visible: false, cornerRadius: 3, opacity: 0.3 });
    deleteNodes(screen, { ...fromYDoc(screen), nodes: readPageNodes(screen) }, ["neu"]);
    expect(nodesMap(screen).has("neu")).toBe(false);
  });

  it("collectNodeChanges meldet dieselben Feldnamen wie im bisherigen Format", () => {
    const p = compactSplit(sampleDoc());
    const screen = pageDoc(p, "screen");
    const ch = collectNodeChanges(screen, () => setNodeFields(screen, "f", { opacity: 0.2, name: "x" }));
    expect([...(ch.get("f") ?? [])].sort()).toEqual(["name", "opacity"]);
  });
});

describe("kompaktes Knotenformat: Brücke (Arbeits-Doc bleibt im bisherigen Format)", () => {
  it("Arbeits-Doc entspricht dem Dokument; Änderungen gehen in beide Richtungen", () => {
    const doc = sampleDoc();
    const p = compactSplit(doc);
    const work = new Y.Doc();
    const b = new PageDocBridge(work, p.head, { mode: "server" });
    for (const [id, d] of p.pages) b.addPage(id, d);
    expect(canon(fromYDoc(work))).toEqual(canon(doc));
    expect(isCompactDoc(work)).toBe(false);
    const screen = pageDoc(p, "screen");
    // Arbeits-Doc → Seite (feldweise, Standardwert = Schlüssel löschen)
    setNodeFields(work, "f", { opacity: 0.5, name: "Rahmen" }, LOCAL);
    expect(nodesMap(screen).get("f")!.get("opacity")).toBe(0.5);
    setNodeFields(work, "f", { opacity: 1 }, LOCAL);
    expect(nodesMap(screen).get("f")!.has("opacity")).toBe(false);
    insertNodes(work, [node("n1", "rectangle", "f", "z", { cornerRadius: 2 })], LOCAL);
    expect(readYNode(nodesMap(screen).get("n1")!)).toEqual(node("n1", "rectangle", "f", "z", { cornerRadius: 2 }));
    // Seite → Arbeits-Doc (fremde Änderung)
    setNodeFields(screen, "n1", { visible: false, effects: [{ type: "drop-shadow" }] as unknown as Node["effects"] }, "remote");
    expect(readYNode(nodesMap(work).get("n1")!)).toMatchObject({ visible: false, effects: [{ type: "drop-shadow" }] });
    setNodeFields(screen, "n1", { visible: true }, "remote");
    expect(nodesMap(work).get("n1")!.get("visible")).toBe(true);
    expect(canon(fromYDoc(work))).toEqual(canon(joinPageDocs(p.head, p.pages)));
  });

  it("Server-Brücke: Umhängen auf eine andere Seite verschiebt in kompakte Seiten-Docs", () => {
    const p = compactSplit(sampleDoc());
    const work = new Y.Doc();
    const b = new PageDocBridge(work, p.head, { mode: "server" });
    for (const [id, d] of p.pages) b.addPage(id, d);
    setNodeFields(work, "f2", { parentId: "other", position: "z" }, LOCAL);
    expect(readPageNodes(pageDoc(p, "other"))["f2"]).toMatchObject({ id: "f2", parentId: "other" });
    expect(readPageNodes(pageDoc(p, "other"))["lbl"]).toMatchObject({ id: "lbl", parentId: "f2" });
    expect(readPageNodes(pageDoc(p, "screen"))["f2"]).toBeUndefined();
    expect(canon(fromYDoc(work))).toEqual(canon(joinPageDocs(p.head, p.pages)));
  });
});

describe("kompaktes Knotenformat: seitenübergreifende Vorgänge", () => {
  it("verschieben, späte Änderung weiterleiten, Seite duplizieren (bleibt kompakt)", () => {
    const p = compactSplit(sampleDoc());
    const src = pageDoc(p, "screen"), dst = pageDoc(p, "other");
    const late = replica(src);
    const r = moveNodesToPage(src, dst, [{ id: "f", parentId: "other", position: "b" }]);
    expect(r.moved).toContain("f");
    expect(readPageNodes(dst)["f"]).toMatchObject({ id: "f", parentId: "other", opacity: 1 });
    // späte Änderung eines Clients ohne das Verschieben
    setNodeFields(late, "f", { opacity: 0.25, fills: [{ type: "solid" }] as unknown as Node["fills"] }, "c2");
    const ch = collectNodeChanges(src, () => Y.applyUpdate(src, Y.encodeStateAsUpdate(late, Y.encodeStateVector(src)), "remote"));
    forwardMovedChanges(src, ch, (pid) => p.pages.get(pid));
    expect(readPageNodes(dst)["f"]).toMatchObject({ opacity: 0.25, fills: [{ type: "solid" }] });
    expect(typeof nodesMap(dst).get("f")!.get("fills")).toBe("string");
    const dup = duplicatePage(p.head, dst, { newPageId: "copy", newId: (id) => `c-${id}` });
    expect(isCompactDoc(dup.page)).toBe(true);
    expect(readPageNodes(dup.page)["c-f"]).toMatchObject({ id: "c-f", opacity: 0.25 });
  });
});

describe("kompaktes Knotenformat: Konvergenz", () => {
  it("drei Clients, je 400 zufällige gleichzeitige Änderungen (auch Standardwerte, Löschen, Objekte), beliebige Abgleichreihenfolge", () => {
    const { doc } = bigSample(1500, 2);
    const p = compactSplit(doc, "konv");
    const pageId = [...p.pages.keys()].sort((a, b) => nodesMap(p.pages.get(b)!).size - nodesMap(p.pages.get(a)!).size)[0]!;
    const base = p.pages.get(pageId)!;
    const clients = [replica(base), replica(base), replica(base)];
    const ids = [...nodesMap(base).keys()];
    const r = rnd(7);
    const pick = <T>(a: T[]) => a[Math.floor(r() * a.length)]!;
    for (let round = 0; round < 4; round++) {
      for (const c of clients) {
        for (let i = 0; i < 100; i++) {
          const id = pick(ids);
          if (!nodesMap(c).has(id)) continue;
          const k = r();
          if (k < 0.25) setNodeFields(c, id, { opacity: pick([1, 0.5, 0.2]) }, LOCAL);
          else if (k < 0.45) setNodeFields(c, id, { visible: r() < 0.5 }, LOCAL);
          else if (k < 0.65) setNodeFields(c, id, { fills: r() < 0.4 ? [] : [{ type: "solid", color: { r: r(), g: 0, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: "normal" }] as Node["fills"] }, LOCAL);
          else if (k < 0.8) setNodeFields(c, id, { name: `n${Math.floor(r() * 100)}` }, LOCAL);
          else if (k < 0.9) setNodeFields(c, id, { cornerRadius: r() < 0.5 ? undefined : 3 }, LOCAL);
          else if (k < 0.97) setNodeFields(c, id, { size: { x: Math.round(r() * 100), y: 10 } }, LOCAL);
          else nodesMap(c).delete(id);
        }
      }
      // Abgleich in wechselnder Reihenfolge
      const order = round % 2 ? [2, 0, 1] : [0, 1, 2];
      syncPair(clients[order[0]!]!, clients[order[1]!]!);
      syncPair(clients[order[1]!]!, clients[order[2]!]!);
      syncPair(clients[order[0]!]!, clients[order[2]!]!);
      const states = clients.map((c) => JSON.stringify(canon({ nodes: readPageNodes(c) } as unknown as MoqliDocument)));
      expect(states[1]).toBe(states[0]);
      expect(states[2]).toBe(states[0]);
    }
  });

  it("Standardwert gegen gleichzeitigen anderen Wert: der andere Wert gewinnt auf allen Replikaten (dokumentierte Abweichung)", () => {
    const p = compactSplit(sampleDoc());
    const a = replica(pageDoc(p, "screen")), b = replica(pageDoc(p, "screen"));
    setNodeFields(a, "f", { opacity: 0.3 }, LOCAL);
    syncPair(a, b);
    setNodeFields(a, "f", { opacity: 1 }, LOCAL); // Standard → Schlüssel löschen
    setNodeFields(b, "f", { opacity: 0.7 }, LOCAL);
    syncPair(a, b);
    expect(readYNode(nodesMap(a).get("f")!).opacity).toBe(0.7);
    expect(readYNode(nodesMap(b).get("f")!).opacity).toBe(0.7);
  });
});

describe("kompaktes Knotenformat: Umwandlung hin und zurück", () => {
  it("bisheriges Format mit Änderungen → kompakt → bisheriges Format: gleicher Inhalt", () => {
    const doc = sampleDoc();
    const classic = splitToPageDocs(doc, { seed: "a" });
    setNodeFields(pageDoc(classic, "screen"), "f", { name: "geändert", opacity: 0.6 }, LOCAL);
    const before = canon(joinPageDocs(classic.head, classic.pages));
    const compact = compactSplit(joinPageDocs(classic.head, classic.pages), "b");
    expect(canon(joinPageDocs(compact.head, compact.pages))).toEqual(before);
    setNodeFields(pageDoc(compact, "screen"), "f2", { visible: false }, LOCAL);
    const back = splitToPageDocs(joinPageDocs(compact.head, compact.pages), { seed: "c" });
    expect(compactPagesOf(back.head)).toBe(false);
    for (const d of back.pages.values()) expect(isCompactDoc(d)).toBe(false);
    const after = canon(joinPageDocs(back.head, back.pages)) as MoqliDocument;
    expect(after.nodes["f2"]!.visible).toBe(false);
    expect({ ...after, nodes: { ...after.nodes, f2: { ...after.nodes["f2"]!, visible: true } } }).toEqual(before);
  });
});

describe("kompaktes Knotenformat: Merkspeicher beim Lesen (Strang Z)", () => {
  it("gemerkte Knoten folgen jeder Änderung (Feld, Standardwert, Löschen, fremdes Update) und sind je Aufruf eigene Objekte", () => {
    const doc = sampleDoc();
    const { pages } = compactSplit(doc);
    const [pid, page] = [...pages].find(([, d]) => nodesMap(d).size > 2)!;
    const plain = readPageNodes(page);
    rememberCompactReads(page);
    expect(canon(readPageNodes(page) as never)).toEqual(canon(plain as never));
    const id = Object.keys(plain).find((k) => k !== pid)!;
    const first = readPageNodes(page)[id]!;
    (first as { name: string }).name = "verändert vom Leser";
    expect(readPageNodes(page)[id]!.name).toBe(plain[id]!.name);
    setNodeFields(page, id, { name: "neu", opacity: 0.5 });
    expect(readPageNodes(page)[id]).toMatchObject({ name: "neu", opacity: 0.5 });
    setNodeFields(page, id, { opacity: 1 });
    expect(nodesMap(page).get(id)!.has("opacity")).toBe(false);
    expect(readPageNodes(page)[id]!.opacity).toBe(1);
    // Änderung über ein Update von außen (anderes Replikat)
    const other = new Y.Doc();
    Y.applyUpdate(other, Y.encodeStateAsUpdate(page));
    setNodeFields(other, id, { fills: [{ type: "solid", color: { r: 0, g: 1, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: "normal" }] as Node["fills"] });
    Y.applyUpdate(page, Y.encodeStateAsUpdate(other, Y.encodeStateVector(page)));
    expect(readPageNodes(page)[id]!.fills).toHaveLength(1);
    page.transact(() => nodesMap(page).delete(id));
    expect(readPageNodes(page)[id]).toBeUndefined();
    expect(readCompactYNode(nodesMap(page).get(Object.keys(plain).find((k) => k !== pid && k !== id)!)!).id).toBeTruthy();
  });
});
