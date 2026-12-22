import { describe, expect, it } from "vitest";
import {
  applyNodePatches, ComponentUsageIndex, followChangedComponents, followComponentsAcrossPages, insertNodes, moveNodesToPage, nodesMap,
  setNodeFields, splitToPageDocs, upsertNodes, type MoqliDocument, type Node, type NodeId,
} from "../src/index.ts";
import { bigSample, canon, joined, node, pageDoc, sampleDoc } from "./pagedocs-fixtures.ts";

const hug = (direction: "horizontal" | "vertical") => ({
  direction, spacing: 4, padding: { top: 8, right: 8, bottom: 8, left: 8 }, primaryAlign: "start" as const, counterAlign: "center" as const,
  primarySizing: "hug" as const, counterSizing: "hug" as const, wrap: false,
});

/** Icon in Button (Auto Layout), Instanzen auf zwei Seiten */
const layoutDoc = (): MoqliDocument => ({
  modelVersion: 5, name: "L", rootId: "d", variables: {}, variableCollections: {}, paths: {}, assets: {},
  nodes: {
    d: node("d", "document", null, "!"),
    lib: node("lib", "page", "d", "a"),
    screen: node("screen", "page", "d", "b"),
    other: node("other", "page", "d", "c"),
    icon: node("icon", "component", "lib", "a", { size: { x: 16, y: 16 } }),
    iconR: node("iconR", "rectangle", "icon", "a", { size: { x: 16, y: 16 } }),
    button: node("button", "component", "lib", "b", { size: { x: 56, y: 32 }, autoLayout: hug("horizontal") }),
    bI: node("bI", "instance", "button", "a", { size: { x: 16, y: 16 }, component: { componentId: "icon", overrides: [] } }),
    bR: node("bR", "rectangle", "button", "b", { size: { x: 20, y: 10 } }),
    f: node("f", "frame", "screen", "a", { size: { x: 400, y: 300 } }),
    b1: node("b1", "instance", "f", "a", { size: { x: 56, y: 32 }, autoLayout: hug("horizontal"), component: { componentId: "button", overrides: [] } }),
    i1: node("i1", "instance", "f", "b", { size: { x: 16, y: 16 }, component: { componentId: "icon", overrides: [] } }),
    g: node("g", "frame", "other", "a", { size: { x: 400, y: 300 } }),
    b2: node("b2", "instance", "g", "a", { size: { x: 56, y: 32 }, autoLayout: hug("horizontal"), component: { componentId: "button", overrides: [] } }),
  },
});

const apply = (doc: MoqliDocument, patches: Record<NodeId, Partial<Node>>): MoqliDocument => {
  const nodes = { ...doc.nodes };
  for (const [id, p] of Object.entries(patches)) nodes[id] = { ...nodes[id]!, ...p };
  return { ...doc, nodes };
};

describe("Nutzungsindex Komponente → Instanzen", () => {
  it("findet direkte und verschachtelte Nutzer über Seiten", () => {
    const p = splitToPageDocs(sampleDoc());
    const ix = ComponentUsageIndex.fromPageDocs(p.pages);
    expect([...ix.usersOf("v1")]).toEqual([["screen", ["btn"]]]);
    expect(ix.enclosingComponent("v1Icon")).toBe("v1");
    expect(ix.pageOf("btn")).toBe("screen");
    // icon steckt in v1 (Set „set“), v1 wird auf screen benutzt
    const a = ix.affectedBy(["icon"]);
    expect([...a.components].sort()).toEqual(["icon", "set", "v1"]);
    expect([...a.pages.keys()].sort()).toEqual(["lib", "screen"]);
    expect(ix.pagesAffectedBy(["star"])).toEqual(["screen"]);
    expect(ix.pagesAffectedBy(["unused"])).toEqual([]);
  });

  it("gleich, ob aus Seiten-Docs oder aus dem Volldokument berechnet; speicherbar", () => {
    const { doc } = bigSample(6000, 3);
    const p = splitToPageDocs(doc);
    const a = ComponentUsageIndex.fromPageDocs(p.pages), b = ComponentUsageIndex.fromDocument(doc);
    expect(a.snapshot()).toEqual(b.snapshot());
    expect(ComponentUsageIndex.fromJSON(JSON.parse(JSON.stringify(a))).snapshot()).toEqual(a.snapshot());
  });

  it("inkrementell nachgeführt == neu berechnet (zufällige Änderungen, Verschieben über Seiten)", () => {
    const { doc } = bigSample(4000, 3);
    const p = splitToPageDocs(doc);
    const ix = ComponentUsageIndex.fromPageDocs(p.pages);
    const offs = [...p.pages].map(([id, d]) => ix.track(id, d));
    const comps = Object.values(doc.nodes).filter((n) => n.type === "component").map((n) => n.id);
    const pages = [...p.pages.keys()];
    let seed = 7;
    const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) % 2 ** 31; return seed % n; };
    for (let i = 0; i < 300; i++) {
      const pid = pages[rnd(pages.length)]!;
      const d = pageDoc(p, pid);
      const ids = [...nodesMap(d).keys()];
      const pick = ids[rnd(ids.length)]!;
      switch (rnd(5)) {
        case 0: insertNodes(d, [node(`n${i}`, "instance", pick, "z", { component: { componentId: comps[rnd(comps.length)]!, overrides: [] } })]); break;
        case 1: if (nodesMap(d).get(pick)?.get("type") === "instance") setNodeFields(d, pick, { component: { componentId: comps[rnd(comps.length)]!, overrides: [] } }); break;
        case 2: { const to = ids[rnd(ids.length)]!; if (to !== pick) setNodeFields(d, pick, { parentId: to }); break; }
        case 3: nodesMap(d).delete(pick); break;
        case 4: {
          const other = pages[rnd(pages.length)]!;
          if (other !== pid && nodesMap(d).get(pick)?.get("parentId") === pid) try { moveNodesToPage(d, pageDoc(p, other), [pick]); } catch { /* bereits verschoben */ }
          break;
        }
      }
    }
    for (const off of offs) off();
    expect(ix.snapshot()).toEqual(ComponentUsageIndex.fromPageDocs(p.pages).snapshot());
  });

  it("Seite entfernen", () => {
    const p = splitToPageDocs(sampleDoc());
    const ix = ComponentUsageIndex.fromPageDocs(p.pages);
    ix.removePage("screen");
    expect(ix.usersOf("v1").size).toBe(0);
    expect(ix.pageOf("f")).toBeUndefined();
  });
});

describe("Nachziehen von Instanzen über Seiten", () => {
  it("Orakel: gleich wie followChangedComponents im Volldokument, Welle für Welle", () => {
    const doc = layoutDoc();
    const p = splitToPageDocs(doc);
    const ix = ComponentUsageIndex.fromPageDocs(p.pages);
    // Icon wird größer (auf der Bibliotheksseite)
    const before = doc.nodes["icon"]!;
    upsertNodes(pageDoc(p, "lib"), [{ ...before, size: { x: 24, y: 24 } }, { ...doc.nodes["iconR"]!, size: { x: 24, y: 24 } }]);
    const r = followComponentsAcrossPages({ head: p.head, index: ix, load: (id) => p.pages.get(id), changed: { icon: before } });
    expect(r.components.sort()).toEqual(["button", "icon"]);
    expect([...r.patches.keys()].sort()).toEqual(["lib", "other", "screen"]);
    for (const [pid, patch] of r.patches) applyNodePatches(pageDoc(p, pid), patch);

    // Volldokument: erst Instanzen des Icons, dann die des Buttons (enthält eine geänderte Icon-Instanz)
    const after0 = apply(doc, { icon: { size: { x: 24, y: 24 } }, iconR: { size: { x: 24, y: 24 } } });
    const full1 = apply(after0, followChangedComponents(doc, after0, ["icon"]));
    const full2 = apply(full1, followChangedComponents(full1, full1, ["button"]));
    expect(canon(joined(p))).toEqual(canon(full2));
    // tatsächlich nachgezogen: Instanzen auf anderen Seiten wachsen mit
    expect(full2.nodes["i1"]!.size).toEqual({ x: 24, y: 24 });
    expect(full2.nodes["b2"]!.size).toEqual({ x: 64, y: 40 });
  });

  it("ausgelassene Seiten bekommen keine Nachzüge, ihre Komponenten wirken trotzdem weiter", () => {
    const doc = layoutDoc();
    const p = splitToPageDocs(doc);
    const ix = ComponentUsageIndex.fromPageDocs(p.pages);
    const before = doc.nodes["icon"]!;
    upsertNodes(pageDoc(p, "lib"), [{ ...before, size: { x: 24, y: 24 } }, { ...doc.nodes["iconR"]!, size: { x: 24, y: 24 } }]);
    const r = followComponentsAcrossPages({ head: p.head, index: ix, load: (id) => p.pages.get(id), changed: { icon: before }, skip: ["lib"] });
    expect([...r.patches.keys()].sort()).toEqual(["other", "screen"]);
    expect(r.patches.get("other")!["b2"]!.size).toEqual({ x: 64, y: 40 });
  });

  it("nennt die betroffenen Seiten-Docs, lädt nur benötigte Seiten", () => {
    const doc = layoutDoc();
    doc.nodes["x"] = node("x", "page", "d", "d");
    doc.nodes["xf"] = node("xf", "frame", "x", "a");
    const p = splitToPageDocs(doc);
    const ix = ComponentUsageIndex.fromPageDocs(p.pages);
    expect(ix.pagesAffectedBy(["icon"])).toEqual(["lib", "other", "screen"]);
    const loaded = new Set<NodeId>();
    const before = doc.nodes["icon"]!;
    upsertNodes(pageDoc(p, "lib"), [{ ...before, size: { x: 24, y: 24 } }]);
    followComponentsAcrossPages({ head: p.head, index: ix, load: (id) => { loaded.add(id); return p.pages.get(id); }, changed: { icon: before } });
    expect(loaded.has("x")).toBe(false);
  });
});
