/**
 * Strang AI: Große Frames werden in Teilbilder zerlegt (je Gruppe von Kindern ein eigenes Bild, große Kinder ebenso).
 * Einzeländerungen zeichnen nur die betroffenen Teilbilder neu auf und sammeln nur die Treffer der geänderten Kinder neu
 * ein. Ergebnis muss pixelgleich zum Zeichnen am Stück sein, Treffer und Adressindex gleich dem Neuaufbau.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildChildIndex, type MoqliDocument, type Node, type ResolvedNode } from "@moqli/model";
import { createContext, drawNode, ROOT_DRAW_STATE, type RenderContext } from "@moqli/render";
import type { Canvas, CanvasKit } from "canvaskit-wasm";
import { loadCanvasKit } from "../../../packages/render/src/node.ts";
import { dirtyTops } from "../src/editing.ts";
import { buildPageScene, changedSubtrees, collectHits, DETAIL, detailCounts, detailLevel, heavyUpdate, releaseScene, SceneBuild, sceneDetail, SPLIT, splitCounts, updatePageScene, type Hit, type PageScene } from "../src/scene.ts";

const solid = (r: number, g: number, b: number, a = 1): Node["fills"][number] => ({ type: "solid", color: { r, g, b, a }, opacity: 1, visible: true, blendMode: "normal" });
const node = (id: string, type: Node["type"], parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 20, y: 20 }, fills: [solid(0.2, 0.4, 0.8)], effects: [], clipsContent: false, isMask: false, ...extra,
});
const at = (x: number, y: number): Node["transform"] => [1, 0, 0, 1, x, y];
const pos = (i: number) => `a${String(i).padStart(3, "0")}`;

/**
 * Frame F (600 × 600, beschnitten) mit sechs Abschnitten (einer mit Deckkraft und Schatten, einer „erstes oben“, einer
 * mit Maske, einer mit Instanz), einer Gruppe, ausgeblendeten Ebenen, einer Bildfüllung und 20 kleinen direkten Kindern;
 * daneben die Komponente C
 */
function seite(): MoqliDocument {
  const nodes: Record<string, Node> = {
    d: node("d", "document", null, "!"), p: node("p", "page", "d", "a", { fills: [] }),
    F: node("F", "frame", "p", "a", { size: { x: 600, y: 600 }, clipsContent: true, fills: [solid(0.95, 0.95, 0.9)] }),
    C: node("C", "component", "p", "b", { transform: at(700, 0), size: { x: 60, y: 40 }, fills: [solid(0.9, 0.8, 0.2)] }),
  };
  for (let k = 0; k < 3; k++) nodes[`C${k}`] = node(`C${k}`, "rectangle", "C", pos(k), { transform: at(4 + k * 18, 8), size: { x: 14, y: 20 }, fills: [solid(0.1 * k, 0.6, 0.3)] });
  for (let s = 0; s < 6; s++) {
    const id = `S${s}`;
    nodes[id] = node(id, "frame", "F", pos(s), {
      transform: at(10 + (s % 3) * 195, 10 + Math.floor(s / 3) * 290), size: { x: 185, y: 280 }, clipsContent: s !== 1, fills: [solid(0.85, 0.9 - s * 0.05, 0.95)],
      ...(s === 2 ? { opacity: 0.6, effects: [{ type: "drop-shadow", visible: true, color: { r: 0, g: 0, b: 0, a: 0.4 }, offset: { x: 3, y: 4 }, radius: 6, spread: 0, blendMode: "normal" }] as Node["effects"] } : {}),
      ...(s === 3 ? { autoLayout: { direction: "vertical", spacing: 4, padding: { top: 4, right: 4, bottom: 4, left: 4 }, primaryAlign: "start", counterAlign: "start", primarySizing: "fixed", counterSizing: "fixed", reverseZIndex: true } as unknown as Node["autoLayout"] } : {}),
    });
    for (let i = 0; i < 12; i++) {
      const cid = `${id}-${i}`;
      const mask = s === 4 && i === 0;
      nodes[cid] = node(cid, i % 4 === 3 ? "ellipse" : "rectangle", id, pos(i), {
        transform: at(5 + (i % 4) * 44, 5 + Math.floor(i / 4) * 60 + (s === 3 ? i * 3 : 0)), size: { x: mask ? 120 : 40, y: mask ? 200 : 50 },
        fills: [solid((i * 37 % 100) / 100, (s * 17 % 100) / 100, 0.5, 0.9)], isMask: mask, visible: !(s === 1 && i === 5),
        ...(i % 5 === 1 ? { stroke: { paints: [solid(0, 0, 0)], weight: 2, align: "inside" } as unknown as Node["stroke"] } : {}),
      });
    }
    if (s === 0) {
      nodes.G = node("G", "group", id, pos(20), { transform: at(20, 200), size: { x: 150, y: 60 }, fills: [] });
      for (let k = 0; k < 5; k++) nodes[`G${k}`] = node(`G${k}`, "rectangle", "G", pos(k), { transform: at(k * 30, k * 5), size: { x: 25, y: 25 }, fills: [solid(0.9, 0.2 * k, 0.1)] });
    }
    if (s === 5) nodes.I = node("I", "instance", id, pos(20), { transform: at(30, 210), size: { x: 60, y: 40 }, component: { componentId: "C", overrides: [] } as unknown as Node["component"] });
  }
  for (let i = 0; i < 20; i++) {
    nodes[`k${i}`] = node(`k${i}`, "rectangle", "F", pos(10 + i), {
      transform: at(5 + i * 29, 585 - (i % 3) * 6), size: { x: 22, y: 10 },
      fills: i === 7 ? [{ type: "image", imageHash: "bild", scaleMode: "fill", opacity: 1, visible: true, blendMode: "normal" } as Node["fills"][number]] : [solid(i / 20, 0.3, 0.6)],
      visible: i !== 13,
    });
  }
  return { modelVersion: 5, name: "T", rootId: "d", nodes, paths: {}, assets: { bild: { mime: "image/png" } } as MoqliDocument["assets"], variables: {}, variableCollections: {} };
}

/** wie `seite()`, aber der ganze Inhalt von F liegt in einem Container W (Strang AN: Bildschirm → Inhalt → alles) */
function mitHuelle(): MoqliDocument {
  const d = seite();
  d.nodes.W = node("W", "frame", "F", "a", { transform: at(0, 0), size: { x: 600, y: 600 }, fills: [] });
  for (const n of Object.values(d.nodes)) if (n.parentId === "F" && n.id !== "W") d.nodes[n.id] = { ...n, parentId: "W" };
  return d;
}

async function pngRot(ck: CanvasKit): Promise<Uint8Array> {
  const s = ck.MakeSurface(4, 4)!;
  s.getCanvas().clear(ck.Color4f(1, 0, 0, 1));
  const img = s.makeImageSnapshot();
  const bytes = img.encodeToBytes()!;
  img.delete(); s.delete();
  return bytes;
}

/** Pixel einer Zeichnung (800 × 620, leicht verkleinert und verschoben, damit Kanten nicht auf ganzen Pixeln liegen) */
function pixels(ck: CanvasKit, draw: (c: Canvas) => void): Buffer {
  const s = ck.MakeSurface(800, 620)!;
  const c = s.getCanvas();
  c.clear(ck.Color4f(1, 1, 1, 1));
  c.translate(3.3, 2.7);
  c.scale(0.97, 0.97);
  draw(c);
  const img = s.makeImageSnapshot();
  const px = img.readPixels(0, 0, { width: 800, height: 620, colorType: ck.ColorType.RGBA_8888, alphaType: ck.AlphaType.Unpremul, colorSpace: ck.ColorSpace.SRGB }) as Uint8Array;
  img.delete(); s.delete();
  return Buffer.from(px);
}

/**
 * Szene abspielen = alle obersten Knoten am Stück aufgezeichnet und abgespielt. Aufgezeichnet, nicht direkt gezeichnet:
 * Skia legt beim Aufzeichnen eine Ebene mit Deckkraft um eine einzelne Zeichnung mit dieser zusammen (Rundung um
 * höchstens eine Farbstufe gegenüber dem direkten Zeichnen) – das gilt für jede aufgezeichnete Szene, mit und ohne
 * Teilbilder.
 */
function sameAsWhole(ck: CanvasKit, scene: PageScene, ctx: RenderContext, name = "") {
  const rec = new ck.PictureRecorder();
  const rc = rec.beginRecording(ck.LTRBRect(-1e6, -1e6, 1e6, 1e6));
  for (const n of ctx.children.get("p") ?? []) drawNode(ctx, rc, n, { ...ROOT_DRAW_STATE });
  const whole = rec.finishRecordingAsPicture();
  rec.delete();
  const a = pixels(ck, (c) => { for (const p of scene.pictures) c.drawPicture(p.picture); });
  const b = pixels(ck, (c) => c.drawPicture(whole));
  whole.delete();
  expect(a.equals(b), name).toBe(true);
}

const tree = (r: ResolvedNode): unknown => [r.address, r.node.id, r.children.map(tree)];
const hitKey = (h: Hit) => JSON.stringify([h.address, h.node.id, h.parent?.id, h.depth, h.world, h.bounds, h.topAddress, !!h.hidden, tree(h.resolved)]);

/** Treffer und Adressindex gleich dem Neuaufbau (Inhalt; Knotenobjekte dürfen aus der Szene stammen) */
function sameHits(scene: PageScene, fresh: PageScene) {
  expect(scene.hits.map(hitKey)).toEqual(fresh.hits.map(hitKey));
  expect([...scene.byAddress.keys()].sort()).toEqual([...fresh.byAddress.keys()].sort());
  for (const [k, h] of fresh.byAddress) expect(hitKey(scene.byAddress.get(k)!)).toBe(hitKey(h));
}

const saved = { ...SPLIT };
beforeAll(() => Object.assign(SPLIT, { top: 30, child: 10, run: 6, cut: 3 }));
afterAll(() => Object.assign(SPLIT, saved));

type Step = [string, (d: MoqliDocument) => string[], { reuse: boolean }];

describe("Strang AI: Teilbilder großer Frames", () => {
  it("zerlegt aufgezeichnet = am Stück gezeichnet; Treffer gleich dem Einsammeln am Stück", async () => {
    const ck = await loadCanvasKit();
    const ctx = createContext(ck, seite(), new Map());
    const rec0 = splitCounts.recorded, comp0 = splitCounts.composed;
    const scene = buildPageScene(ctx, "p");
    expect(splitCounts.recorded - rec0).toBeGreaterThan(8);
    expect(splitCounts.composed - comp0).toBeGreaterThan(1);
    sameAsWhole(ck, scene, ctx);
    // Treffer der Szene = altes Einsammeln am Stück (Instanz-Inhalt, Ausgeblendetes, „erstes oben“)
    const f = scene.hits.filter((h) => h.topAddress === "F");
    expect(f.length).toBeGreaterThan(SPLIT.top);
    expect(f.some((h) => h.address.includes(";"))).toBe(true);
    expect(scene.byAddress.get("S1-5")?.hidden).toBe(true);
    scene.dispose();
  });

  it.each([["direkt im Frame", seite], ["in einem Container (Strang AN)", mitHuelle]] as const)("Einzeländerungen nacheinander (%s): nur Betroffenes neu, Bild pixelgleich, Treffer und Index gleich dem Neuaufbau", async (_, aufbau) => {
    const ck = await loadCanvasKit();
    const bild = await pngRot(ck);
    let doc = aufbau();
    const huelle = !!doc.nodes.W;
    const split0 = splitCounts.hitsSplit;
    let ctx = createContext(ck, doc, new Map());
    let scene = buildPageScene(ctx, "p");
    const move = (d: MoqliDocument, id: string, dx: number, dy: number) => { const n = d.nodes[id]!; d.nodes[id] = { ...n, transform: [1, 0, 0, 1, n.transform[4] + dx, n.transform[5] + dy] }; return [id]; };
    const set = (d: MoqliDocument, id: string, patch: Partial<Node>) => { d.nodes[id] = { ...d.nodes[id]!, ...patch }; return [id]; };
    const steps: Step[] = [
      ["Füllung tief im Abschnitt", (d) => set(d, "S1-3", { fills: [solid(1, 0, 0)] }), { reuse: true }],
      ["Ebene in der Gruppe verschieben", (d) => move(d, "G2", 7, -3), { reuse: true }],
      ["mehrmals ziehen", (d) => move(d, "G2", 2.5, 1.25), { reuse: true }],
      ["ausblenden", (d) => set(d, "S2-4", { visible: false }), { reuse: true }],
      ["einblenden", (d) => set(d, "S1-5", { visible: true }), { reuse: true }],
      ["löschen (erstes oben)", (d) => { delete d.nodes["S3-6"]; return ["S3-6"]; }, { reuse: true }],
      ["neue Ebene", (d) => { d.nodes.neu = node("neu", "ellipse", "S5", pos(30), { transform: at(100, 100), size: { x: 30, y: 30 }, fills: [solid(0, 0.8, 0)] }); return ["neu"]; }, { reuse: true }],
      ["neue direkte Ebene zwischen anderen", (d) => { d.nodes.neu2 = node("neu2", "rectangle", "F", "a015m", { transform: at(300, 300), size: { x: 30, y: 30 } }); return ["neu2"]; }, { reuse: true }],
      ["Reihenfolge direkter Kinder", (d) => set(d, "k3", { position: "a025z" }), { reuse: true }],
      ["umhängen zwischen Abschnitten", (d) => set(d, "S0-2", { parentId: "S1", position: pos(40) }), { reuse: true }],
      ["Abschnitt mit Maske", (d) => set(d, "S4-5", { fills: [solid(0.1, 0.1, 0.1)] }), { reuse: true }],
      ["Instanz im Abschnitt", (d) => move(d, "I", -5, 5), { reuse: true }],
      ["Frame selbst (Füllung)", (d) => set(d, "F", { fills: [solid(0.7, 0.9, 0.7)] }), { reuse: true }],
      ["Abschnitt verschieben", (d) => move(d, "S4", 4, -2), { reuse: true }],
      ["Frame verschieben", (d) => move(d, "F", 12, 8), { reuse: true }],
      ["Container bzw. Abschnitt verschieben und tief ändern", (d) => [...move(d, huelle ? "W" : "S0", -6, 3), ...set(d, "G3", { fills: [solid(0.3, 0.3, 0)] })], { reuse: true }],
      ["Ebene im Abschnitt ausblenden, die eingeblendete Ebene daneben halb durchsichtig", (d) => [...set(d, "S2-7", { visible: false }), ...set(d, "S1-5", { opacity: 0.5 })], { reuse: true }],
      // Strang AL: Instanzen einer geänderten Komponente zählen als geändert – nur ihre Teilbilder neu
      ["Komponente ändern (Instanz darin)", (d) => set(d, "C1", { fills: [solid(0, 0, 1)] }), { reuse: true }],
    ];
    for (const [name, change, want] of steps) {
      const prev = doc;
      doc = { ...doc, nodes: { ...doc.nodes } };
      const ids = change(doc);
      const next = createContext(ck, doc, new Map());
      const dirty = dirtyTops(prev, doc, ids, "p", next.children);
      expect(dirty, name).not.toBe("all");
      const reused0 = splitCounts.reused;
      const updated = updatePageScene(scene, next, "p", dirty as Set<string>, { changed: { prev, next: doc, ids } });
      releaseScene(scene);
      scene = updated;
      ctx = next;
      if (want.reuse) expect(splitCounts.reused - reused0, name).toBeGreaterThan(0);
      else expect(changedSubtrees(prev, doc, ids, "p"), name).toBeUndefined();
      sameAsWhole(ck, scene, ctx, name);
      const fresh = buildPageScene(createContext(ck, doc, new Map()), "p");
      sameHits(scene, fresh);
      fresh.dispose();
    }
    // Strang AN: geänderte große Kinder werden aufgeteilt statt ganz neu eingesammelt
    expect(splitCounts.hitsSplit - split0).toBeGreaterThan(huelle ? 10 : 3);
    // Bild kommt an: die Gruppe mit dem fehlenden Bild zeichnet bei der nächsten Änderung neu auf (die übrigen bleiben)
    const images = new Map([["bild", bild]]);
    const prev = doc;
    doc = { ...doc, nodes: { ...doc.nodes } };
    const ids = move(doc, "S5-1", 1, 1);
    ctx = { ...createContext(ck, doc, images) };
    const rec0 = splitCounts.recorded;
    const updated = updatePageScene(scene, ctx, "p", new Set(["F"]), { changed: { prev, next: doc, ids } });
    releaseScene(scene);
    scene = updated;
    expect(splitCounts.recorded - rec0).toBeLessThan(8);
    sameAsWhole(ck, scene, ctx);
    scene.dispose();
  });

  it("Aufbau in Portionen und Bilder nachziehen: gleiches Bild, nur Teilbilder mit fehlendem Bild neu", async () => {
    const ck = await loadCanvasKit();
    const doc = seite();
    const ctx = createContext(ck, doc, new Map());
    const build = new SceneBuild(0);
    const scene = await new Promise<PageScene>((r) => build.start(ctx, "p", (s) => r(s)));
    sameAsWhole(ck, scene, ctx);
    const ctx2: RenderContext = { ...ctx, images: new Map([["bild", await pngRot(ck)]]) };
    const rec0 = splitCounts.recorded, reused0 = splitCounts.reused;
    const next = await new Promise<PageScene>((r) => { expect(build.refresh(scene, ctx2, "p", (s) => r(s))).toBe(true); });
    expect(splitCounts.recorded - rec0).toBeLessThan(4);
    expect(splitCounts.reused - reused0).toBeGreaterThan(5);
    releaseScene(scene);
    sameAsWhole(ck, next, ctx2);
    next.dispose();
  });

  it("nicht zuordenbare Änderung an einem großen Frame: in Portionen (`SceneBuild.update`), gleiches Ergebnis", async () => {
    const ck = await loadCanvasKit();
    const prev = seite();
    const scene = buildPageScene(createContext(ck, prev, new Map()), "p");
    // Ebene im Frame: Teilbilder genügen
    const lokal = { ...prev, nodes: { ...prev.nodes, "S1-1": { ...prev.nodes["S1-1"]!, opacity: 0.5 } } };
    expect(heavyUpdate(scene, "p", new Set(["F"]), { prev, next: lokal, ids: ["S1-1"] })).toBe(false);
    // Komponente (Instanz im Frame): seit Strang AL genügen Teilbilder
    const komp = { ...prev, nodes: { ...prev.nodes, C0: { ...prev.nodes.C0!, fills: [solid(0, 0, 0)] } } };
    expect(heavyUpdate(scene, "p", dirtyTops(prev, komp, ["C0"], "p") as Set<string>, { prev, next: komp, ids: ["C0"] })).toBe(false);
    // Quelle einer Musterfüllung: wo das Muster überall erscheint, ist nicht zugeordnet – ganzer Frame neu, schrittweise
    const muster: Node["fills"][number] = { type: "pattern", sourceId: "S0-1", tile: "rect", scale: 0.2, spacing: { x: 2, y: 2 }, align: "start", opacity: 1, visible: true, blendMode: "normal" };
    const mitMuster = { ...prev, nodes: { ...prev.nodes, k4: { ...prev.nodes.k4!, fills: [muster] } } };
    const doc = { ...mitMuster, nodes: { ...mitMuster.nodes, "S0-1": { ...mitMuster.nodes["S0-1"]!, fills: [solid(0, 0, 0)] } } };
    const changed = { prev: mitMuster, next: doc, ids: ["S0-1"] };
    const dirty = new Set(["F"]);
    expect(dirtyTops(mitMuster, doc, ["S0-1"], "p")).toBe("all");
    expect(changedSubtrees(mitMuster, doc, ["S0-1"], "p")).toBeUndefined();
    expect(heavyUpdate(scene, "p", dirty, changed)).toBe(true);
    const ctx = createContext(ck, doc, new Map());
    const build = new SceneBuild(0);
    const next = await new Promise<PageScene>((r) => { build.update(scene, ctx, "p", dirty, changed, r); expect(build.building("p")).toBe(true); });
    releaseScene(scene);
    sameAsWhole(ck, next, ctx);
    const fresh = buildPageScene(createContext(ck, doc, new Map()), "p");
    sameHits(next, fresh);
    fresh.dispose(); next.dispose();
  });

  it("abgebrochener Aufbau gibt seine Teilbilder frei, die Szene bleibt nutzbar", async () => {
    const ck = await loadCanvasKit();
    const ctx = createContext(ck, seite(), new Map());
    const build = new SceneBuild(0);
    let done = false;
    const rec0 = splitCounts.recorded;
    build.start(ctx, "p", () => { done = true; });
    // abbrechen, sobald die ersten Teilbilder aufgezeichnet sind (mitten im großen Frame)
    for (let i = 0; i < 10_000 && splitCounts.recorded - rec0 < 3; i++) await new Promise((r) => setImmediate(r));
    expect(splitCounts.recorded - rec0).toBeGreaterThanOrEqual(3);
    build.cancel();
    await new Promise((r) => setTimeout(r, 30));
    expect(done).toBe(false);
    const scene = buildPageScene(ctx, "p");
    sameAsWhole(ck, scene, ctx);
    scene.dispose();
  });

  it("Strang AM: Detailstufe aus den Gruppen = am Stück vereinfacht; nach einer Änderung nur die geänderte Gruppe neu", async () => {
    const ck = await loadCanvasKit();
    const savedDetail = { ...DETAIL };
    // kleine Testseite: Detailstufe auch hier, deutlich vereinfacht (Ebenen unter 2 px entfallen)
    Object.assign(DETAIL, { minLayers: 10, maxShare: 2, minPx: 2 });
    try {
      const scale = detailLevel(0.05);
      let doc = seite();
      let ctx = createContext(ck, doc, new Map());
      let scene = buildPageScene(ctx, "p");
      const vereinfacht = (c: RenderContext) => pixels(ck, (cv) => {
        const lctx: RenderContext = { ...c, lod: { scale, minPx: DETAIL.minPx, textPx: DETAIL.textPx, effectPx: DETAIL.effectPx } };
        drawNode(lctx, cv, c.doc.nodes.F!, { ...ROOT_DRAW_STATE });
      });
      const detail = (s: PageScene) => { const pic = sceneDetail(s, "F", scale)!.picture()!; return pixels(ck, (cv) => cv.drawPicture(pic)); };
      const rec0 = detailCounts.groupsRecorded;
      expect(detail(scene).equals(vereinfacht(ctx))).toBe(true);
      const erst = detailCounts.groupsRecorded - rec0;
      expect(erst).toBeGreaterThan(8);
      // vereinfacht heißt wirklich weniger: sonst prüfte der Vergleich nichts
      expect(vereinfacht(ctx).equals(pixels(ck, (cv) => drawNode(ctx, cv, doc.nodes.F!, { ...ROOT_DRAW_STATE })))).toBe(false);
      const set = (id: string, patch: Partial<Node>) => { doc.nodes[id] = { ...doc.nodes[id]!, ...patch }; return [id]; };
      const changes: [string, () => string[], number][] = [
        ["Füllung tief im Abschnitt", () => set("S1-3", { fills: [solid(1, 0, 0)] }), 3],
        ["Abschnitt mit Maske", () => set("S4-5", { fills: [solid(0.1, 0.1, 0.1)] }), 3],
        ["Frame verschieben", () => set("F", { transform: at(12, 8) }), 0],
        ["neue direkte Ebene", () => { doc.nodes.neu2 = node("neu2", "rectangle", "F", "a015m", { transform: at(300, 300), size: { x: 30, y: 30 } }); return ["neu2"]; }, 2],
      ];
      for (const [name, change, most] of changes) {
        const prev = doc;
        doc = { ...doc, nodes: { ...doc.nodes } };
        const ids = change();
        const next = createContext(ck, doc, new Map());
        const dirty = dirtyTops(prev, doc, ids, "p", next.children) as Set<string>;
        const updated = updatePageScene(scene, next, "p", dirty, { changed: { prev, next: doc, ids } });
        releaseScene(scene);
        scene = updated;
        ctx = next;
        const r0 = detailCounts.groupsRecorded, u0 = detailCounts.groupsReused;
        expect(detail(scene).equals(vereinfacht(ctx)), name).toBe(true);
        expect(detailCounts.groupsRecorded - r0, name).toBeLessThanOrEqual(most);
        expect(detailCounts.groupsReused - u0, name).toBeGreaterThan(0);
      }
      scene.dispose();
    } finally {
      Object.assign(DETAIL, savedDetail);
    }
  });

  it("collectHits je Kind = am Stück (auch ohne Zerlegung, Instanz als oberster Knoten)", async () => {
    const doc = seite();
    const children = buildChildIndex(doc);
    const { hits, hidden } = collectHits({ doc, children }, doc.nodes.F!);
    expect(hits[0]!.address).toBe("F");
    expect(hits.length + hidden.length).toBeGreaterThan(100);
    // reverseZIndex: Kinder von S3 rückwärts (spätere zuerst eingesammelt = weiter unten)
    const s3 = hits.filter((h) => h.parent?.id === "S3").map((h) => h.node.id);
    expect(s3[0]).toBe("S3-11");
    const inst = collectHits({ doc, children }, { ...doc.nodes.I!, parentId: "p", transform: at(0, 0) });
    expect(inst.hits.length).toBe(4);
  });

  it("geänderte Teilbäume: Vorfahren vorher und nachher, Instanzen geänderter Komponenten; Seite → nicht zuordenbar", () => {
    const a = seite();
    const b = { ...a, nodes: { ...a.nodes, "S0-2": { ...a.nodes["S0-2"]!, parentId: "S1" } } };
    expect([...changedSubtrees(a, b, ["S0-2"], "p")!].sort()).toEqual(["F", "S0", "S0-2", "S1"]);
    expect(changedSubtrees(a, b, ["p"], "p")).toBeUndefined();
    // Komponente: die Instanz I (in S5 im Frame F) samt Vorfahren
    const c = { ...a, nodes: { ...a.nodes, C2: { ...a.nodes.C2!, fills: [solid(0, 0, 0)] } } };
    expect([...changedSubtrees(a, c, ["C2"], "p")!].sort()).toEqual(["C", "C2", "F", "I", "S5"]);
    // nur der Name: Instanzen bleiben
    const n = { ...a, nodes: { ...a.nodes, C2: { ...a.nodes.C2!, name: "x" } } };
    expect([...changedSubtrees(a, n, ["C2"], "p")!].sort()).toEqual(["C", "C2"]);
    // verschachtelt: Komponente D enthält eine Instanz von C, eine Instanz von D liegt in S2
    const v = { ...c, nodes: { ...c.nodes,
      D: node("D", "component", "p", "c", { transform: at(800, 0), size: { x: 80, y: 60 } }),
      DI: node("DI", "instance", "D", "a", { size: { x: 60, y: 40 }, component: { componentId: "C", overrides: [] } as unknown as Node["component"] }),
      J: node("J", "instance", "S2", pos(30), { transform: at(10, 10), size: { x: 80, y: 60 }, component: { componentId: "D", overrides: [] } as unknown as Node["component"] }),
    } };
    const v0 = { ...v, nodes: { ...v.nodes, C2: a.nodes.C2! } };
    expect([...changedSubtrees(v0, v, ["C2"], "p")!].sort()).toEqual(["C", "C2", "D", "DI", "F", "I", "J", "S2", "S5"]);

    // Komponentenset: Variante und Set zugleich geändert (Reihenfolge Variante zuerst) – Instanzen aller Varianten
    const inst = (id: string, parent: string, comp: string, overrides: unknown[] = []) => node(id, "instance", parent, pos(40), { transform: at(5, 5), size: { x: 30, y: 20 }, component: { componentId: comp, overrides } as unknown as Node["component"] });
    const sv = { ...a, nodes: { ...a.nodes,
      SET: node("SET", "component-set", "p", "d", { transform: at(900, 0), size: { x: 100, y: 100 }, componentProps: [{ id: "b", name: "B", type: "boolean", default: true }] as unknown as Node["componentProps"] }),
      V1: node("V1", "component", "SET", "a", { size: { x: 30, y: 20 } }), V1c: node("V1c", "rectangle", "V1", "a"),
      V2: node("V2", "component", "SET", "b", { size: { x: 30, y: 20 } }),
      J1: inst("J1", "S0", "V1"), J2: inst("J2", "S1", "V2"),
      // Tausch per Override: Instanz von C, darin ein Kind auf V2 getauscht
      J3: inst("J3", "S3", "C", [{ path: ["C0"], props: { swapComponentId: "V2" } }]),
    } };
    const sv2 = { ...sv, nodes: { ...sv.nodes, V1c: { ...sv.nodes.V1c!, fills: [solid(0, 0, 0)] }, SET: { ...sv.nodes.SET!, componentProps: [{ id: "b", name: "B", type: "boolean", default: false }] as unknown as Node["componentProps"] } } };
    const got = changedSubtrees(sv, sv2, ["V1c", "SET"], "p", buildChildIndex(sv2))!;
    for (const id of ["J1", "J2", "J3", "S0", "S1", "S3", "F"]) expect(got.has(id), id).toBe(true);
    // nur V2 geändert: J2 und der Tausch in J3, nicht J1
    const sv3 = { ...sv, nodes: { ...sv.nodes, V2: { ...sv.nodes.V2!, fills: [solid(1, 0, 0)] } } };
    const nur = changedSubtrees(sv, sv3, ["V2"], "p", buildChildIndex(sv3))!;
    expect([nur.has("J2"), nur.has("J3"), nur.has("J1")]).toEqual([true, true, false]);
  });
});

