/**
 * Szene eines sehr großen Frames (Strang AI): Aufzeichnen, Treffer einsammeln und Einzeländerungen messen.
 *
 *   node --import tsx tools/bigfile/szene-messung.ts [--knoten 30000] [--frame 8000] [--wdh 5] [--ohne-teilbilder] [--abspielen] [--huelle]
 *
 * Erzeugt den synthetischen Testkörper mit einem ersten Bildschirm der „Spielwiese“ aus `--frame` Ebenen (wie E2E
 * `E2E_BIGFILE_GROSSER_FRAME`), baut die Szene der Seite (CanvasKit in Node, CPU) und misst `collectHits` des großen
 * Frames, den Aufbau in Portionen (`SceneBuild`, längste Blockade der Ereignisschleife) sowie `updatePageScene` nach
 * einer Einzeländerung (Füllung bzw. Position einer Ebene darin). Prüft außerdem, dass das Bild des Frames pixelgleich
 * zum Zeichnen am Stück ist. `--ohne-teilbilder`: ohne Zerlegung (Vergleich, wie `moqli.teilbilder=0` im Browser).
 * `--huelle`: alle Kinder des großen Frames in einen einzigen Container „Inhalt“ legen (häufiger Aufbau: Bildschirm →
 * Inhalt → alles; Strang AN).
 */
import { buildChildIndex, resolveTree, type MoqliDocument, type Node } from "../../packages/model/src/index.ts";
import { backdropOf, checkAccessibility, LayerIndex } from "../../packages/io-code/src/a11y.ts";
import { createContext, drawNode, ROOT_DRAW_STATE } from "../../packages/render/src/render.ts";
import { loadCanvasKit } from "../../packages/render/src/node.ts";
import { buildPageScene, collectHits, detailCounts, detailLevel, RECORD, releaseScene, SceneBuild, sceneCounts, sceneDetail, SPLIT, splitCounts, updatePageScene, type PageScene } from "../../apps/web/src/scene.ts";
import { generateBigfile } from "./generate.ts";

const arg = (k: string, d: number) => { const i = process.argv.indexOf(k); return i > 0 ? Number(process.argv[i + 1]) : d; };
const N = arg("--knoten", 30000), F = arg("--frame", 8000), W = arg("--wdh", 5);
const ms = (t: number) => Math.round((performance.now() - t) * 10) / 10;
if (process.argv.includes("--ohne-teilbilder")) SPLIT.top = Infinity;

const { doc, images } = generateBigfile({ nodes: N, bigScreen: F });
const ck = await loadCanvasKit();
const page = Object.values(doc.nodes).find((n) => n.type === "page" && n.name === "Spielwiese")!;
if (process.argv.includes("--huelle")) {
  const kids = buildChildIndex(doc);
  const big = kids.get(page.id)![0]!;
  doc.nodes["huelle"] = { ...big, id: "huelle", name: "Inhalt", parentId: big.id, position: "a", transform: [1, 0, 0, 1, 0, 0], fills: [], effects: [], clipsContent: false } as Node;
  for (const k of kids.get(big.id) ?? []) doc.nodes[k.id] = { ...k, parentId: "huelle" };
}
const ctx = createContext(ck, doc, images);
const top = ctx.children.get(page.id)![0]!;
const t = performance.now();
const scene0 = buildPageScene(ctx, page.id);
console.log(`Seite: ${scene0.hits.length} Ebenen, ${scene0.pictures.length} Frames, Aufbau ${ms(t)} ms`);
const own = scene0.hits.filter((h) => h.topAddress === top.id).length;
console.log(`großer Frame ${top.id}: ${own} Treffer, ${ctx.children.get(top.id)!.length} direkte Kinder`);
// pixelgleich: Bild der Szene gegen Zeichnen am Stück (verkleinert, CPU)
{
  const px = (draw: (c: import("canvaskit-wasm").Canvas) => void) => {
    const b = scene0.pictures[0]!.bounds, k = Math.min(0.25, 1500 / Math.max(b.w, b.h));
    const sfc = ck.MakeSurface(Math.ceil(b.w * k) + 4, Math.ceil(b.h * k) + 4)!;
    const c = sfc.getCanvas();
    c.clear(ck.WHITE); c.scale(k, k); c.translate(-b.x, -b.y);
    draw(c);
    const img = sfc.makeImageSnapshot();
    const out = Buffer.from(img.readPixels(0, 0, { width: img.width(), height: img.height(), colorType: ck.ColorType.RGBA_8888, alphaType: ck.AlphaType.Unpremul, colorSpace: ck.ColorSpace.SRGB }) as Uint8Array);
    img.delete(); sfc.delete();
    return out;
  };
  const a = px((c) => c.drawPicture(scene0.pictures[0]!.picture)), b = px((c) => drawNode(ctx, c, top, { ...ROOT_DRAW_STATE }));
  let diff = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) diff++;
  console.log(`pixelgleich zum Zeichnen am Stück: ${diff === 0 ? "ja" : `nein (${diff} Bytes verschieden)`}; Teilbilder ${JSON.stringify(splitCounts)}`);
}
// Aufbau in Portionen: längste Blockade (Abstand zwischen zwei Durchläufen der Ereignisschleife)
{
  let last = performance.now(), longest = 0, run = true;
  const tick = () => { const now = performance.now(); longest = Math.max(longest, now - last); last = now; if (run) setImmediate(tick); };
  setImmediate(tick);
  const t1 = performance.now();
  const s = await new Promise<PageScene>((r) => new SceneBuild().start(ctx, page.id, (x) => r(x)));
  run = false;
  console.log(`Aufbau in Portionen: ${ms(t1)} ms, längste Blockade ${Math.round(longest)} ms`);
  releaseScene(s);
}
const best = (f: () => void) => { let b = Infinity; for (let i = 0; i < W; i++) { const t0 = performance.now(); f(); b = Math.min(b, performance.now() - t0); } return Math.round(b * 10) / 10; };
console.log(`collectHits (bester von ${W}): ${best(() => collectHits(ctx, top))} ms`);
{
  // Barrierefreiheitsprüfung des Inspektors (läuft je Änderung über den ganzen Frame); ohne Raster wie früher
  const tree = resolveTree(ctx.doc, top.id)!;
  const a11y = () => checkAccessibility(ctx.doc, tree, { backdrop: backdropOf(ctx.doc, top.id) });
  const mit = best(a11y);
  const zelle = LayerIndex.CELL;
  LayerIndex.CELL = 1e12;
  const t0 = performance.now(); a11y();
  LayerIndex.CELL = zelle;
  console.log(`checkAccessibility: ${mit} ms mit Raster, ${Math.round(performance.now() - t0)} ms ohne`);
}

// Einzeländerungen: Füllung bzw. Position einer Ebene tief im großen Frame
const leaf = (() => { let n: Node = top; for (let i = 0; i < 3; i++) { const k = ctx.children.get(n.id); if (!k?.length) break; n = k[Math.floor(k.length / 2)]!; } return n; })();
// --abspielen: Abspielen bei 200 % (1440 × 860, Ausschnitt um die Ebene) mit und ohne räumlichen Index (CPU; ohne Index sehr langsam)
if (process.argv.includes("--abspielen")) {
  const hit = scene0.hits.find((h) => h.node.id === leaf.id)!;
  const play = (s: PageScene) => {
    const sfc = ck.MakeSurface(1440, 860)!;
    const c = sfc.getCanvas();
    c.clear(ck.WHITE); c.scale(2, 2); c.translate(-(hit.bounds.x - 180), -(hit.bounds.y - 100));
    const t0 = performance.now();
    for (const p of s.pictures) c.drawPicture(p.picture);
    sfc.flush();
    const dt = ms(t0);
    const img = sfc.makeImageSnapshot();
    const px = Buffer.from(img.readPixels(0, 0, { width: 1440, height: 860, colorType: ck.ColorType.RGBA_8888, alphaType: ck.AlphaType.Unpremul, colorSpace: ck.ColorSpace.SRGB }) as Uint8Array);
    img.delete(); sfc.delete();
    return { dt, px };
  };
  const a = [play(scene0), play(scene0), play(scene0)];
  RECORD.bounds = !RECORD.bounds;
  const s1 = buildPageScene(ctx, page.id);
  const b = [play(s1), play(s1), play(s1)];
  RECORD.bounds = !RECORD.bounds;
  releaseScene(s1);
  let diff = 0;
  for (let i = 0; i < a[0]!.px.length; i++) if (a[0]!.px[i] !== b[0]!.px[i]) diff++;
  console.log(`Abspielen 200 % (CPU): ${RECORD.bounds ? "mit" : "ohne"} Index ${a.map((x) => x.dt).join(" / ")} ms, ${RECORD.bounds ? "ohne" : "mit"} ${b.map((x) => x.dt).join(" / ")} ms; pixelgleich: ${diff === 0 ? "ja" : `nein (${diff})`}`);
}

let scene: PageScene = scene0;
const change =(patch: (n: Node) => Partial<Node>) => {
  const prev: MoqliDocument = ctx.doc;
  const n = { ...ctx.doc.nodes[leaf.id]!, ...patch(ctx.doc.nodes[leaf.id]!) };
  const next: MoqliDocument = { ...ctx.doc, nodes: { ...ctx.doc.nodes, [leaf.id]: n } };
  ctx.doc = next;
  ctx.children = buildChildIndex(next);
  return { prev, ids: [leaf.id] };
};
const patches: [string, (n: Node) => Partial<Node>][] = [
  ["Füllung", () => ({ fills: [{ type: "solid", color: { r: Math.random(), g: 0.2, b: 0.3, a: 1 }, opacity: 1, visible: true, blendMode: "normal" }] })],
  ["Position", (n) => ({ transform: [1, 0, 0, 1, n.transform[4] + 3, n.transform[5] + 1] })],
];
for (const [label, patch] of patches) {
  const times: number[] = [];
  for (let i = 0; i < W; i++) {
    const c = change(patch);
    const t0 = performance.now();
    const next = updatePageScene(scene, ctx, page.id, new Set([top.id]), { changed: { ...c, next: ctx.doc } });
    times.push(ms(t0));
    releaseScene(scene);
    scene = next;
  }
  console.log(`Einzeländerung ${label} (${leaf.type} ${leaf.id}): ${times.join(" / ")} ms`);
}
// Strang AL: Änderung in einer Komponente, deren Instanzen im großen Frame liegen (vorher: ganzer Frame neu)
{
  const { dirtyTops } = await import("../../apps/web/src/editing.ts");
  const { changedSubtrees } = await import("../../apps/web/src/scene.ts");
  const inst = scene.hits.find((h) => h.topAddress === top.id && h.node.type === "instance" && !h.address.includes(";") && h.node.component);
  const comp = inst ? ctx.doc.nodes[inst.node.component!.componentId] : undefined;
  const target = comp ? ctx.children.get(comp.id)?.find((k) => k.type !== "instance" && k.type !== "text") ?? comp : undefined;
  if (target) {
    const times: number[] = [];
    let groups = 0, instances = 0;
    for (let i = 0; i < W; i++) {
      const prev: MoqliDocument = ctx.doc;
      const n = { ...prev.nodes[target.id]!, fills: [{ type: "solid" as const, color: { r: Math.random(), g: 0.5, b: 0.2, a: 1 }, opacity: 1, visible: true, blendMode: "normal" as const }] };
      const next: MoqliDocument = { ...prev, nodes: { ...prev.nodes, [target.id]: n } };
      ctx.doc = next;
      ctx.children = buildChildIndex(next);
      const dirty = dirtyTops(prev, next, [target.id], page.id, ctx.children);
      const t0 = performance.now();
      const rec0 = splitCounts.recorded;
      const s = updatePageScene(scene, ctx, page.id, dirty === "all" ? new Set(ctx.children.get(page.id)!.map((x) => x.id)) : dirty, { changed: { prev, next, ids: [target.id] } });
      times.push(ms(t0));
      groups = splitCounts.recorded - rec0;
      instances = [...(changedSubtrees(prev, next, [target.id], page.id, ctx.children) ?? [])].filter((id) => next.nodes[id]?.type === "instance").length;
      releaseScene(scene);
      scene = s;
    }
    console.log(`Komponente ${comp!.name} (${target.type} ${target.id}, ${instances} Instanzen betroffen): ${times.join(" / ")} ms, ${groups} Teilbilder neu`);
  } else console.log("keine Instanz im großen Frame gefunden");
}
// Strang AM: Detailstufe (kleiner Zoom) nach einer Einzeländerung – vorher ganzer Frame vereinfacht neu (≈ 0,5 s)
{
  const scale = detailLevel(0.08);
  const t0 = performance.now();
  const first = sceneDetail(scene, top.id, scale)?.picture();
  const erst = ms(t0);
  if (first) {
    const times: number[] = [];
    let groups = 0;
    for (let i = 0; i < W; i++) {
      const c = change(patches[0]![1]);
      const next = updatePageScene(scene, ctx, page.id, new Set([top.id]), { changed: { ...c, next: ctx.doc } });
      releaseScene(scene);
      scene = next;
      const r0 = detailCounts.groupsRecorded;
      const t1 = performance.now();
      sceneDetail(scene, top.id, scale)!.picture();
      times.push(ms(t1));
      groups = detailCounts.groupsRecorded - r0;
    }
    console.log(`Detailstufe ${scale.toFixed(4)}: erstmals ${erst} ms, nach Einzeländerung ${times.join(" / ")} ms (${groups} Gruppen neu, ${detailCounts.groupsReused} übernommen gesamt)`);
  } else console.log("Detailstufe lohnt sich hier nicht");
}
console.log(`Aufzeichnungen: ${JSON.stringify(sceneCounts)}`);
releaseScene(scene);
