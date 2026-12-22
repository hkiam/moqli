/**
 * Strang AD: `updatePageScene` schreibt Trefferliste und Adressindex der Vorgängerin fort (Kopie + Ersetzen der
 * geänderten Teile statt alle Teile einzusammeln). Ergebnis muss gleich `buildPageScene` sein – auch wenn ein Frame
 * Ebenen gewinnt bzw. verliert, mehrere Frames und mehrere Änderungen nacheinander.
 */
import { describe, expect, it } from "vitest";
import type { MoqliDocument, Node } from "@moqli/model";
import { createContext } from "@moqli/render";
import { loadCanvasKit } from "../../../packages/render/src/node.ts";
import { buildPageScene, releaseScene, updatePageScene, type PageScene } from "../src/scene.ts";

const node = (id: string, type: Node["type"], parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});

function seite(n: number): MoqliDocument {
  const nodes: Record<string, Node> = { d: node("d", "document", null, "!"), p: node("p", "page", "d", "a") };
  for (let i = 0; i < n; i++) {
    const id = `f${i}`;
    nodes[id] = node(id, "frame", "p", `a${String(i).padStart(4, "0")}`, { transform: [1, 0, 0, 1, (i % 10) * 30, Math.floor(i / 10) * 30], size: { x: 24, y: 24 }, visible: i % 7 !== 6 });
    for (let k = 0; k < 1 + (i % 3); k++) nodes[`${id}-${k}`] = node(`${id}-${k}`, "rectangle", id, `a${k}`, { transform: [1, 0, 0, 1, 2 + k, 2 + k] });
  }
  return { modelVersion: 5, name: "T", rootId: "d", nodes, paths: {}, assets: {} as MoqliDocument["assets"], variables: {}, variableCollections: {} };
}

const gleich = (a: PageScene, b: PageScene) => {
  expect(a.hits.map((h) => h.address)).toEqual(b.hits.map((h) => h.address));
  expect(a.hits.map((h) => h.node.id)).toEqual(b.hits.map((h) => h.node.id));
  expect(new Set(a.byAddress.keys())).toEqual(new Set(b.byAddress.keys()));
  for (const [k, h] of a.byAddress) expect(h.node.id).toBe(b.byAddress.get(k)!.node.id);
};

describe("Strang AD: Szene schreibt Treffer fort", () => {
  it("Einzeländerungen nacheinander (Ebene dazu, Ebene weg, mehrere Frames, Ausblenden) = Neuaufbau", async () => {
    const ck = await loadCanvasKit();
    let doc = seite(40);
    let scene = buildPageScene(createContext(ck, doc, new Map()), "p");
    const schritte: [(d: MoqliDocument) => void, string[]][] = [
      [(d) => { d.nodes["f3-9"] = node("f3-9", "rectangle", "f3", "z"); }, ["f3"]],
      [(d) => { delete d.nodes["f5-0"]; }, ["f5"]],
      [(d) => { d.nodes["f0-8"] = node("f0-8", "ellipse", "f0", "y"); delete d.nodes["f39-0"]; d.nodes["f20-0"] = { ...d.nodes["f20-0"]!, name: "x" }; }, ["f0", "f39", "f20"]],
      [(d) => { d.nodes["f11"] = { ...d.nodes["f11"]!, visible: false }; }, ["f11"]],
      [(d) => { d.nodes["f6"] = { ...d.nodes["f6"]!, visible: true }; }, ["f6"]],
    ];
    for (const [aendern, dirty] of schritte) {
      doc = { ...doc, nodes: { ...doc.nodes } };
      aendern(doc);
      const next = updatePageScene(scene, createContext(ck, doc, new Map()), "p", new Set(dirty));
      releaseScene(scene);
      const neu = buildPageScene(createContext(ck, doc, new Map()), "p");
      gleich(next, neu);
      neu.dispose();
      scene = next;
    }
    scene.dispose();
  });

  it("neuer oberster Frame (andere Anzahl Teile): fällt auf Einsammeln zurück, Ergebnis gleich", async () => {
    const ck = await loadCanvasKit();
    const doc = seite(12);
    const scene = buildPageScene(createContext(ck, doc, new Map()), "p");
    const d2 = { ...doc, nodes: { ...doc.nodes, fn: node("fn", "frame", "p", "a0005x"), "fn-0": node("fn-0", "rectangle", "fn", "a") } };
    const next = updatePageScene(scene, createContext(ck, d2, new Map()), "p", new Set(["fn"]));
    releaseScene(scene);
    const neu = buildPageScene(createContext(ck, d2, new Map()), "p");
    gleich(next, neu);
    next.dispose(); neu.dispose();
  });
});
