/**
 * Strang AG: `sceneDetail(...).step(ms)` zeichnet die vereinfachte Fassung eines großen Frames schrittweise auf.
 * Ergebnis gleich dem Aufzeichnen am Stück; freigegebene Szenen bzw. Bilder brechen eine angefangene Aufzeichnung ab.
 */
import { describe, expect, it } from "vitest";
import type { MoqliDocument, Node } from "@moqli/model";
import type { CanvasKit, SkPicture } from "canvaskit-wasm";
import { createContext } from "@moqli/render";
import { loadCanvasKit } from "../../../packages/render/src/node.ts";
import { buildPageScene, DETAIL, detailCounts, SceneBuild, sceneDetail, type PageScene } from "../src/scene.ts";

const node = (id: string, type: Node["type"], parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [{ type: "solid", color: { r: 0.2, g: 0.3, b: 0.8, a: 1 }, opacity: 1, visible: true, blendMode: "normal" }],
  effects: [], clipsContent: false, isMask: false, ...extra,
});

/** ein Frame (1000 × 1000) mit 40 großen und 400 winzigen Ebenen: bei kleinem Zoom lohnt die Detailstufe */
function seite(): MoqliDocument {
  const nodes: Record<string, Node> = { d: node("d", "document", null, "!"), p: node("p", "page", "d", "a", { fills: [] }), f: node("f", "frame", "p", "a", { size: { x: 1000, y: 1000 }, clipsContent: true }) };
  for (let i = 0; i < 40; i++) nodes[`g${i}`] = node(`g${i}`, "frame", "f", `a${String(i).padStart(3, "0")}`, { transform: [1, 0, 0, 1, (i % 8) * 120, Math.floor(i / 8) * 190], size: { x: 100, y: 150 }, fills: [{ type: "solid", color: { r: i / 40, g: 0.5, b: 0.2, a: 1 }, opacity: 1, visible: true, blendMode: "normal" }] });
  for (let i = 0; i < 400; i++) nodes[`s${i}`] = node(`s${i}`, "rectangle", `g${i % 40}`, `b${String(i).padStart(3, "0")}`, { transform: [1, 0, 0, 1, (i % 7) * 12, 10 + Math.floor(i / 40) * 12], size: { x: 2, y: 2 } });
  return { modelVersion: 5, name: "T", rootId: "d", nodes, paths: {}, assets: {} as MoqliDocument["assets"], variables: {}, variableCollections: {} };
}

function pixels(ck: CanvasKit, pic: SkPicture): Uint8Array {
  const surface = ck.MakeSurface(100, 100)!;
  const c = surface.getCanvas();
  c.clear(ck.Color4f(1, 1, 1, 1));
  c.scale(0.1, 0.1);
  c.drawPicture(pic);
  const img = surface.makeImageSnapshot();
  const px = img.readPixels(0, 0, { width: 100, height: 100, colorType: ck.ColorType.RGBA_8888, alphaType: ck.AlphaType.Unpremul, colorSpace: ck.ColorSpace.SRGB }) as Uint8Array;
  img.delete();
  surface.delete();
  return px;
}

const SCALE = DETAIL.maxScale / 4;

describe("Strang AG: Detailstufe schrittweise", () => {
  it("schrittweise (0 ms je Schritt) = am Stück, Schritte werden gezählt", async () => {
    const ck = await loadCanvasKit();
    const a = buildPageScene(createContext(ck, seite(), new Map()), "p");
    const b = buildPageScene(createContext(ck, seite(), new Map()), "p");
    const ganz = sceneDetail(a, "f", SCALE)!.picture()!;
    expect(ganz).toBeTruthy();
    const steps0 = detailCounts.steps, rec0 = detailCounts.recorded;
    let r: SkPicture | undefined | null = null, n = 0;
    // jedes Bild ruft `sceneDetail` neu auf (wie CanvasView); die Aufzeichnung läuft über die Aufrufe weiter
    while (r === null) { r = sceneDetail(b, "f", SCALE)!.step(0); n++; }
    expect(r).toBeTruthy();
    expect(n).toBeGreaterThan(20);
    expect(detailCounts.steps - steps0).toBe(n);
    expect(detailCounts.recorded - rec0).toBe(1);
    // danach sofort fertig (gemerkt), auch für eine Zwischenstufe derselben Detailstufe
    expect(sceneDetail(b, "f", SCALE)!.step(0)).toBe(r);
    expect(sceneDetail(b, "f", SCALE * 0.8)!.step(0)).toBe(r);
    expect(Buffer.from(pixels(ck, r!)).equals(Buffer.from(pixels(ck, ganz)))).toBe(true);
    a.dispose(); b.dispose();
  });

  it("Bild am Stück (`picture`) schließt eine angefangene Aufzeichnung ab", async () => {
    const ck = await loadCanvasKit();
    const s = buildPageScene(createContext(ck, seite(), new Map()), "p");
    for (let i = 0; i < 5; i++) expect(sceneDetail(s, "f", SCALE)!.step(0)).toBeNull();
    const pic = sceneDetail(s, "f", SCALE)!.picture();
    expect(pic).toBeTruthy();
    expect(sceneDetail(s, "f", SCALE)!.step(0)).toBe(pic);
    s.dispose();
  });

  it("Szene freigegeben bzw. neuer Render-Kontext: angefangene Aufzeichnung wird verworfen, nichts zeichnet mit alten Pfaden", async () => {
    const ck = await loadCanvasKit();
    const s: PageScene = buildPageScene(createContext(ck, seite(), new Map()), "p");
    const d = sceneDetail(s, "f", SCALE)!;
    expect(d.step(0)).toBeNull();
    s.dispose();
    // alte Rückrufe nach dem Freigeben: kein Fehler, kein Bild
    expect(d.step(5)).toBeUndefined();
    expect(d.picture()).toBeUndefined();

    // gleiches Bild, aber Kontext mit anderen Ressourcen (neu geladenes Dokument): beginnt von vorn
    const ctx = createContext(ck, seite(), new Map());
    const t = buildPageScene(ctx, "p");
    expect(sceneDetail(t, "f", SCALE)!.step(0)).toBeNull();
    const aborted = detailCounts.aborted;
    (t as unknown as { ctx: typeof ctx }).ctx = { ...ctx, pathCache: new Map() };
    let r: SkPicture | undefined | null = null;
    while (r === null) r = sceneDetail(t, "f", SCALE)!.step(0);
    expect(detailCounts.aborted).toBe(aborted + 1);
    expect(r).toBeTruthy();
    t.dispose();
  });

  it("Fehler beim Aufzeichnen: halbe Aufzeichnung wird verworfen, die Stufe entfällt (Review AG)", async () => {
    const ck = await loadCanvasKit();
    const ctx = createContext(ck, seite(), new Map());
    const s = buildPageScene(ctx, "p");
    expect(sceneDetail(s, "f", SCALE)!.step(0)).toBeNull();
    const aborted = detailCounts.aborted;
    const get = ctx.children.get;
    ctx.children.get = () => { throw new Error("kaputt"); };
    const warn = console.warn;
    console.warn = () => {};
    try {
      expect(sceneDetail(s, "f", SCALE)!.step(5)).toBeUndefined();
    } finally { ctx.children.get = get; console.warn = warn; }
    expect(detailCounts.aborted).toBe(aborted + 1);
    // keine halbe Aufzeichnung gemerkt: die Stufe lohnt sich nicht mehr (Raster aus dem vollen Bild)
    expect(sceneDetail(s, "f", SCALE)).toBeUndefined();
    s.dispose();
  });

  it("neue Stufe desselben Bildes verwirft angefangene Aufzeichnungen anderer Stufen (Review AG)", async () => {
    const ck = await loadCanvasKit();
    const s = buildPageScene(createContext(ck, seite(), new Map()), "p");
    expect(sceneDetail(s, "f", SCALE)!.step(0)).toBeNull();
    const aborted = detailCounts.aborted;
    expect(sceneDetail(s, "f", SCALE * 2)!.step(0)).toBeNull();
    expect(detailCounts.aborted).toBe(aborted + 1);
    // die erste Stufe beginnt bei Bedarf von vorn und wird fertig (verwirft dabei die zweite)
    let r: SkPicture | undefined | null = null;
    while (r === null) r = sceneDetail(s, "f", SCALE)!.step(0);
    expect(r).toBeTruthy();
    expect(detailCounts.aborted).toBe(aborted + 2);
    s.dispose();
  });

  it("Aufbau in Portionen gibt auch innerhalb eines großen Frames ab; Ergebnis gleich dem Aufbau am Stück, Abbruch mittendrin ohne Fehler", async () => {
    const ck = await loadCanvasKit();
    const direkt = buildPageScene(createContext(ck, seite(), new Map()), "p");
    // Portionen von 0 ms: vor jeder Ebene abgeben – zählen, wie oft die Ereignisschleife dazwischenkommt
    let abgaben = 0, laeuft = true;
    const zaehlen = async () => { while (laeuft) { await new Promise((r) => setImmediate(r)); abgaben++; } };
    void zaehlen();
    const b = new SceneBuild(0);
    const portionen = await new Promise<PageScene>((resolve) => b.start(createContext(ck, seite(), new Map()), "p", resolve));
    laeuft = false;
    // ein Frame mit 440 Ebenen: viele Abgaben statt einer
    expect(abgaben).toBeGreaterThan(20);
    const bild = (s: PageScene) => pixels(ck, s.pictures[0]!.picture);
    expect(Buffer.from(bild(portionen)).equals(Buffer.from(bild(direkt)))).toBe(true);
    expect(portionen.hits.map((h) => h.address)).toEqual(direkt.hits.map((h) => h.address));
    // Abbruch mitten im Frame: kein Ergebnis, kein Fehler
    const c = new SceneBuild(0);
    let fertig = false;
    c.start(createContext(ck, seite(), new Map()), "p", () => { fertig = true; });
    // Aufbau beginnt nach 16 ms; dann ein paar Abgaben weit laufen lassen (mitten im einzigen Frame)
    await new Promise((r) => setTimeout(r, 20));
    for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
    c.cancel();
    for (let i = 0; i < 40; i++) await new Promise((r) => setTimeout(r, 0));
    expect(fertig).toBe(false);
    direkt.dispose(); portionen.dispose();
  });
});
