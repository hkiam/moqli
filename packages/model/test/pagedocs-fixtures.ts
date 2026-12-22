/** Testdokumente und Hilfen für Seiten-Y.Docs (pagedocs/pagemirror/crosspage/usageindex) */
import { joinPageDocs, Y, type MoqliDocument, type Node, type NodeId, type PageDocs } from "../src/index.ts";
import { bigDocument } from "./perf/bigdoc.ts";

export const node = (id: string, type: Node["type"], parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const img = (hash: string) => [{ type: "image", imageHash: hash, scaleMode: "fill", opacity: 1, visible: true, blendMode: "normal" }] as unknown as Node["fills"];
const geo = (pathId: string) => ({ derived: { fillGeometry: [{ pathId, windingRule: "nonzero" as const }] } });

/**
 * Seite „lib“ (Icon, Stern, Set mit Varianten, unbenutzte Komponente), „screen“ (Instanz mit Swap, Prototyp-Ziel),
 * „other“ (Bild, Vektor mit Pfad p1 wie das Icon – Pfad seitenübergreifend geteilt); p3 benutzt niemand.
 */
export const sampleDoc = (): MoqliDocument => ({
  modelVersion: 1, name: "T", rootId: "d", variables: {}, variableCollections: {},
  paths: { p1: "M0 0L1 1", p2: "M0 0L2 2", p3: "M0 0", p4: "M4 4" },
  assets: { h1: { hash: "h1", mime: "image/png", bytes: 1 }, h2: { hash: "h2", mime: "image/png", bytes: 1 } },
  styles: { s1: { id: "s1", name: "Primär", type: "paint", paints: [] } },
  nodes: {
    d: node("d", "document", null, "!"),
    lib: node("lib", "page", "d", "a", { internal: true }),
    screen: node("screen", "page", "d", "b"),
    other: node("other", "page", "d", "c"),
    icon: node("icon", "component", "lib", "a"),
    iconVec: node("iconVec", "vector", "icon", "a", geo("p1")),
    star: node("star", "component", "lib", "b", { fills: img("h1") }),
    unused: node("unused", "component", "lib", "c"),
    unusedVec: node("unusedVec", "vector", "unused", "a", geo("p2")),
    set: node("set", "component-set", "lib", "d"),
    v1: node("v1", "component", "set", "a", { name: "Größe=S" }),
    v1Icon: node("v1Icon", "instance", "v1", "a", { component: { componentId: "icon", overrides: [] } }),
    v2: node("v2", "component", "set", "b", { name: "Größe=L" }),
    f: node("f", "frame", "screen", "a", { size: { x: 400, y: 300 } }),
    btn: node("btn", "instance", "f", "a", { component: { componentId: "v1", overrides: [{ path: ["v1Icon"], props: { swapComponentId: "star" } }] } as Node["component"] }),
    f2: node("f2", "frame", "screen", "b", { prototype: { interactions: [{ trigger: "click", actions: [{ type: "navigate", target: "f" }] }] } as unknown as Node["prototype"] }),
    lbl: node("lbl", "vector", "f2", "a", geo("p4")),
    o: node("o", "frame", "other", "a", { fills: img("h2") }),
    oVec: node("oVec", "vector", "o", "a", geo("p1")),
  },
});

/** realistische größere Datei (Bibliotheksseite mit verschachtelten Komponenten, Bildschirme mit Overrides) */
export function bigSample(target = 6000, pages = 3) {
  const { doc, ids } = bigDocument({ target, pages, screensPerPage: 4 });
  // Glyphen wie von der Textengine: wenige gemeinsame Pfade, von Texten aller Seiten benutzt
  const glyphs = Array.from({ length: 40 }, (_, i) => `g:${i}`);
  for (const g of glyphs) doc.paths[g] = `M0 0L${glyphs.indexOf(g)} 1`;
  let k = 0;
  for (const n of Object.values(doc.nodes)) {
    if (n.type !== "text" || !n.text) continue;
    const gl = [0, 1, 2].map((j) => ({ pathId: glyphs[(k + j * 7) % glyphs.length]!, x: j * 7, y: 0, fontSize: 14 }));
    n.derived = { ...n.derived, text: { glyphs: gl, layoutSize: { x: 21, y: 18 } } };
    k++;
  }
  return { doc, ids };
}

/** Kanonische Form (Schlüsselreihenfolge egal) */
export const canon = (d: MoqliDocument) => JSON.parse(JSON.stringify(d, (_k, v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v)));

/** Replikat eines Docs */
export function replica(src: Y.Doc): Y.Doc {
  const d = new Y.Doc();
  Y.applyUpdate(d, Y.encodeStateAsUpdate(src), "load");
  return d;
}

/** zwei Docs gegenseitig abgleichen */
export function syncPair(a: Y.Doc, b: Y.Doc) {
  const ua = Y.encodeStateAsUpdate(a, Y.encodeStateVector(b)), ub = Y.encodeStateAsUpdate(b, Y.encodeStateVector(a));
  Y.applyUpdate(a, ub, "remote"); Y.applyUpdate(b, ua, "remote");
}

/** Zusammengeführtes Dokument aus PageDocs */
export const joined = (p: PageDocs) => joinPageDocs(p.head, p.pages);

/** Seiten-Doc einer Seite (Fehler, wenn sie fehlt) */
export const pageDoc = (p: PageDocs, id: NodeId) => { const d = p.pages.get(id); if (!d) throw new Error(`Seite ${id} fehlt`); return d; };
