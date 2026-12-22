/**
 * Seitenaufbau in Portionen und Nachziehen von Bildern (docs/19, 1.5): gleiche Pixel und gleiche Treffer wie
 * `buildPageScene`; ankommende Bilder zeichnen nur ihre Frames neu auf, Treffer bleiben dieselben Objekte.
 */
import { describe, expect, it } from "vitest";
import { buildChildIndex, type MoqliDocument, type Node } from "@moqli/model";
import { createContext, type RenderContext } from "@moqli/render";
import { loadCanvasKit } from "../../../packages/render/src/node.ts";
import { buildPageScene, releaseScene, SceneBuild, sceneHasLayoutGrids, updatePageScene, type PageScene } from "../src/scene.ts";

const node = (id: string, type: Node["type"], parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const solid = (r: number, g: number, b: number) => ({ type: "solid" as const, color: { r, g, b, a: 1 }, opacity: 1, visible: true, blendMode: "normal" as const });

/** Seite mit `n` Frames; jeder dritte hat ein Bild, jeder fünfte ist ausgeblendet */
function seite(n: number): MoqliDocument {
  const nodes: Record<string, Node> = { d: node("d", "document", null, "!"), p: node("p", "page", "d", "a") };
  for (let i = 0; i < n; i++) {
    const id = `f${i}`;
    nodes[id] = node(id, "frame", "p", `a${String(i).padStart(4, "0")}`, {
      transform: [1, 0, 0, 1, (i % 10) * 30, Math.floor(i / 10) * 30], size: { x: 24, y: 24 }, visible: i % 5 !== 4,
      fills: i % 3 === 0 ? [{ type: "image", imageHash: "bild", scaleMode: "fill", opacity: 1, visible: true, blendMode: "normal" } as Node["fills"][number]] : [solid(0.2, 0.4, 0.8)],
    });
    nodes[`${id}-k`] = node(`${id}-k`, "rectangle", id, "a", { transform: [1, 0, 0, 1, 4, 4], fills: [solid(1, 0.5, 0)] });
  }
  return { modelVersion: 5, name: "T", rootId: "d", nodes, paths: {}, assets: { bild: { mime: "image/png" } } as MoqliDocument["assets"], variables: {}, variableCollections: {} };
}

async function pngRot(): Promise<Uint8Array> {
  const ck = await loadCanvasKit();
  const s = ck.MakeSurface(4, 4)!;
  s.getCanvas().clear(ck.Color4f(1, 0, 0, 1));
  const img = s.makeImageSnapshot();
  const bytes = img.encodeToBytes()!;
  img.delete(); s.delete();
  return bytes;
}

/** Szene auf eine CPU-Fläche zeichnen und die Pixel liefern */
async function pixel(scene: PageScene): Promise<Uint8Array> {
  const ck = await loadCanvasKit();
  const s = ck.MakeSurface(300, 300)!;
  const c = s.getCanvas();
  c.clear(ck.Color4f(1, 1, 1, 1));
  for (const p of scene.pictures) c.drawPicture(p.picture);
  const img = s.makeImageSnapshot();
  const px = img.readPixels(0, 0, { width: 300, height: 300, colorType: ck.ColorType.RGBA_8888, alphaType: ck.AlphaType.Unpremul, colorSpace: ck.ColorSpace.SRGB }) as Uint8Array;
  img.delete(); s.delete();
  return px;
}

const fertig = (_b: SceneBuild, f: (done: (s: PageScene) => void) => void) => new Promise<PageScene>((resolve) => f(resolve));

describe("Seitenaufbau in Portionen (docs/19, 1.5)", () => {
  it("liefert dieselben Pixel und Treffer wie buildPageScene, auch in sehr kleinen Zeitscheiben", async () => {
    const ck = await loadCanvasKit();
    const doc = seite(60);
    const images = new Map([["bild", await pngRot()]]);
    const ctx = createContext(ck, doc, images);
    const direkt = buildPageScene(ctx, "p");
    const b = new SceneBuild(0);
    const portionen = await fertig(b, (done) => b.start(ctx, "p", done));
    expect(portionen.hits.map((h) => h.address)).toEqual(direkt.hits.map((h) => h.address));
    expect([...portionen.byAddress.keys()]).toEqual([...direkt.byAddress.keys()]);
    expect(portionen.pictures.map((p) => p.top)).toEqual(direkt.pictures.map((p) => p.top));
    expect(portionen.bounds).toEqual(direkt.bounds);
    expect(await pixel(portionen)).toEqual(await pixel(direkt));
    direkt.dispose(); portionen.dispose();
  });

  it("zeichnet nach ankommenden Bildern nur die Frames mit Bild neu auf; Treffer bleiben", async () => {
    const ck = await loadCanvasKit();
    const doc = seite(30);
    const images = new Map<string, Uint8Array>();
    const ctx: RenderContext = createContext(ck, doc, images);
    const b = new SceneBuild(0);
    const ohne = await fertig(b, (done) => b.start(ctx, "p", done));
    // ohne neue Bilder: nichts zu tun, kein neuer Stand
    let gemeldet = false;
    expect(b.refresh(ohne, ctx, "p", () => { gemeldet = true; })).toBe(true);
    // Bild kommt an (wie useLazyImages: Bytes ablegen, Dekodier-Cache leeren)
    images.set("bild", await pngRot());
    ctx.imageCache.delete("bild");
    const mit = await fertig(b, (done) => expect(b.refresh(ohne, ctx, "p", done)).toBe(true));
    expect(gemeldet).toBe(false);
    const vorher = new Map(ohne.pictures.map((p) => [p.top, p.picture]));
    for (const p of mit.pictures) {
      const mitBild = Number(p.top.slice(1)) % 3 === 0;
      expect(p.picture === vorher.get(p.top), p.top).toBe(!mitBild);
    }
    expect(mit.hits).toEqual(ohne.hits);
    mit.hits.forEach((h, i) => expect(h).toBe(ohne.hits[i]));
    // gleiche Pixel wie ein frischer Aufbau mit Bild
    const frisch = buildPageScene({ ...ctx, children: buildChildIndex(doc) }, "p");
    expect(await pixel(mit)).toEqual(await pixel(frisch));
    // die alte Szene gibt nur die ersetzten Bilder frei; übernommene bleiben gültig
    ohne.dispose();
    expect(await pixel(mit)).toEqual(await pixel(frisch));
    mit.dispose(); frisch.dispose();
  });

  it("andere Darstellungsgrundlage: refresh überlässt dem Aufrufer den Neuaufbau", async () => {
    const ck = await loadCanvasKit();
    const doc = seite(5);
    const ctx = createContext(ck, doc, new Map());
    const b = new SceneBuild();
    const s = await fertig(b, (done) => b.start(ctx, "p", done));
    expect(b.refresh(s, { ...ctx, outline: true }, "p", () => {})).toBe(false);
    expect(b.refresh(s, ctx, "q", () => {})).toBe(false);
    s.dispose();
  });

  it("Abbruch (Seitenwechsel) meldet nichts", async () => {
    const ck = await loadCanvasKit();
    const ctx = createContext(ck, seite(40), new Map());
    const b = new SceneBuild();
    let gemeldet = false;
    b.start(ctx, "p", () => { gemeldet = true; });
    b.cancel();
    await new Promise((r) => setTimeout(r, 200));
    expect(gemeldet).toBe(false);
  });

  it("Einzeländerung: Adressindex fortgeschrieben wie neu aufgebaut; Freigeben der Vorgängerin lässt ihn stehen", async () => {
    const ck = await loadCanvasKit();
    const doc = seite(60);
    const ctx = createContext(ck, doc, new Map());
    const vorher = buildPageScene(ctx, "p");
    // f3: ausblenden und Kind umbenennen; f4 (ausgeblendet) wieder einblenden
    const geaendert: MoqliDocument = { ...doc, nodes: { ...doc.nodes, f3: { ...doc.nodes["f3"]!, visible: false }, "f3-k": { ...doc.nodes["f3-k"]!, name: "neu" }, f4: { ...doc.nodes["f4"]!, visible: true } } };
    const ctx2 = createContext(ck, geaendert, new Map());
    const nachher = updatePageScene(vorher, ctx2, "p", new Set(["f3", "f4"]));
    const neu = buildPageScene(ctx2, "p");
    const eintraege = (s: PageScene) => [...s.byAddress].map(([a, h]) => `${a}|${h.node.id}|${h.node.name}|${!!h.hidden}`).sort();
    expect(eintraege(nachher)).toEqual(eintraege(neu));
    expect(nachher.hits.map((h) => h.address)).toEqual(neu.hits.map((h) => h.address));
    releaseScene(vorher);
    expect(eintraege(nachher)).toEqual(eintraege(neu));
    expect(sceneHasLayoutGrids(nachher)).toBe(false);
    nachher.dispose(); neu.dispose();
  });

  it("ausgeblendete oberste Ebenen werden übernommen, der Adressindex fortgeschrieben (Review-Korrekturen)", async () => {
    const ck = await loadCanvasKit();
    const doc = seite(60);
    const ctx = createContext(ck, doc, new Map());
    const vorher = buildPageScene(ctx, "p");
    const versteckt = vorher.byAddress.get("f4-k")!;
    expect(versteckt.hidden).toBe(true);
    const geaendert: MoqliDocument = { ...doc, nodes: { ...doc.nodes, "f0-k": { ...doc.nodes["f0-k"]!, fills: [solid(0, 1, 0)] } } };
    const ctx2 = createContext(ck, geaendert, new Map());
    const nachher = updatePageScene(vorher, ctx2, "p", new Set(["f0"]));
    // 12 ausgeblendete Frames: nicht neu gesammelt (dieselben Treffer), Index nicht neu aufgebaut (dieselbe Map)
    expect(nachher.byAddress.get("f4-k")).toBe(versteckt);
    expect(nachher.byAddress).toBe(vorher.byAddress);
    const neu = buildPageScene(ctx2, "p");
    const eintraege = (s: PageScene) => [...s.byAddress].map(([a, h]) => `${a}|${h.node.id}|${!!h.hidden}`).sort();
    expect(eintraege(nachher)).toEqual(eintraege(neu));
    releaseScene(vorher);
    nachher.dispose(); neu.dispose();
  });

  it("laufender Aufbau: building() meldet ihn, bump() zieht nur Bilder nach statt neu zu beginnen", async () => {
    const ck = await loadCanvasKit();
    const ctx = createContext(ck, seite(40), new Map());
    const b = new SceneBuild(0);
    let fertigGemeldet = 0;
    const s = await fertig(b, (done) => {
      b.start(ctx, "p", (x) => { fertigGemeldet++; done(x); });
      expect(b.building("p")).toBe(true);
      expect(b.building("q")).toBe(false);
      b.bump();
      // gleicher Kontext (z. B. nur Bilder neu): setzt fort, kein zweiter Aufbau
      b.start({ ...ctx }, "p", () => { fertigGemeldet += 10; });
    });
    expect(fertigGemeldet).toBe(1);
    expect(b.building("p")).toBe(false);
    expect(s.hits.length).toBeGreaterThan(0);
    s.dispose();
  });
});
