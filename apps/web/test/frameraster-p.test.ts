import { describe, expect, it } from "vitest";
import { FrameRaster, rasterScale, wantsRaster, type RasterBackend, type RasterDraw, type RasterPicture, type Rect } from "../src/frameraster.ts";

/** Bild eines Frames: Kosten in ms beim Rastern (über die Testuhr) */
interface Pic { id: string; ms: number }
interface Img { pic: Pic; scale: number; px: Rect; live: boolean }

/** Testgerüst: Uhr, die nur beim Rastern vorrückt; Buchführung über lebende Bilder und Rasteraufrufe */
function rig(opts: Partial<ConstructorParameters<typeof FrameRaster<Pic, Img>>[1]> = {}) {
  let clock = 0;
  const live = new Set<Img>();
  const calls: { pic: Pic; scale: number; px: Rect }[] = [];
  const backend: RasterBackend<Pic, Img> = {
    raster: (pic, scale, px) => {
      clock += pic.ms * ((px.w * px.h) / Math.max(1, (pic as Pic & { area?: number }).area ?? px.w * px.h));
      calls.push({ pic, scale, px });
      const img: Img = { pic, scale, px, live: true };
      live.add(img);
      return img;
    },
    free: (img) => { expect(img.live, "Bild doppelt freigegeben").toBe(true); img.live = false; live.delete(img); },
    cost: (pic) => pic.ms,
  };
  const fr = new FrameRaster<Pic, Img>(backend, { budgetMs: 20, learned: 1, now: () => clock, ...opts });
  return { fr, live, calls, tick: (ms: number) => { clock += ms; } };
}

const pic = (id: string, ms = 5): Pic => ({ id, ms });
/** Frames nebeneinander, je 100 × 100 Seiteneinheiten im Abstand 200 */
function row(n: number, ms = 5): RasterPicture<Pic>[] {
  return Array.from({ length: n }, (_, i) => ({ picture: pic(`f${i}`, ms), bounds: { x: i * 200, y: 0, w: 100, h: 100 }, top: `f${i}` }));
}
const images = (d: RasterDraw<Img>[]) => d.filter((x): x is Extract<RasterDraw<Img>, { kind: "image" }> => x.kind === "image");
const placeholders = (d: RasterDraw<Img>[]) => d.filter((x) => x.kind === "placeholder");
const VIEW: Rect = { x: -50, y: -50, w: 2000, h: 300 };

describe("Übersichtsraster großer Seiten (Strang P)", () => {
  it("rastert nur unter 100 % und nur teure Sichtbereiche; Stufen in halben Zweierpotenzen", () => {
    expect(wantsRaster(1, 5000)).toBe(false); // 100 %: immer direkt, pixelgleich
    expect(wantsRaster(2, 5000)).toBe(false);
    expect(wantsRaster(0.5, 5)).toBe(false); // günstige Seite: direkt
    expect(wantsRaster(0.5, 50)).toBe(true);
    expect(rasterScale(1)).toBe(1);
    expect(rasterScale(0.5)).toBe(0.5);
    expect(rasterScale(0.6)).toBeCloseTo(Math.SQRT1_2, 9);
    expect(rasterScale(0.054)).toBe(0.0625);
    for (const s of [0.013, 0.07, 0.3, 0.9, 1.7]) {
      expect(rasterScale(s)).toBeGreaterThanOrEqual(s - 1e-12);
      expect(rasterScale(s)).toBeLessThan(s * Math.SQRT2 + 1e-12);
    }
  });

  it("rastert schrittweise im Zeitbudget, die Mitte zuerst; fehlende Frames als Platzhalter, nie leer", () => {
    const { fr } = rig();
    const pics = row(10, 5); // 10 × 5 ms, Budget 20 ms
    const first = fr.frame(pics, VIEW, 0.5);
    expect(first.rastered).toBe(4);
    expect(first.pending).toBe(6);
    // nahe der Mitte des Sichtbereichs (x ≈ 950) zuerst
    expect(images(first.draws).map((d) => d.img.pic.id).sort()).toEqual(["f3", "f4", "f5", "f6"].sort());
    expect(placeholders(first.draws)).toHaveLength(6);
    // jeder Frame erscheint genau einmal (Bild oder Platzhalter), in Seitenreihenfolge
    let res = first;
    let runden = 1;
    while (res.pending) { res = fr.frame(pics, VIEW, 0.5); runden++; }
    expect(runden).toBe(3);
    expect(placeholders(res.draws)).toHaveLength(0);
    expect(images(res.draws).map((d) => d.img.pic.id)).toEqual(pics.map((p) => p.top));
    // jedes Bild zeigt seinen eigenen Frame an seiner Stelle
    for (const d of images(res.draws)) {
      const p = pics.find((x) => x.picture === d.img.pic)!;
      expect(d.dst.x).toBeLessThanOrEqual(p.bounds.x);
      expect(d.dst.x + d.dst.w).toBeGreaterThanOrEqual(p.bounds.x + p.bounds.w);
      expect(d.src).toEqual({ x: 1, y: 1, w: d.img.px.w, h: d.img.px.h });
    }
  });

  it("ein Frame über dem Budget wird trotzdem gerastert (mindestens eine Kachel je Bild), danach ist Schluss", () => {
    const { fr } = rig();
    const pics = row(3, 50);
    const r = fr.frame(pics, VIEW, 0.5);
    expect(r.rastered).toBe(1);
    expect(r.pending).toBe(2);
  });

  it("beim Vergrößern steht das alte Bild (unscharf) bis zum neuen, beim Verkleinern bis 2× reicht das vorhandene", () => {
    const { fr, calls, live } = rig({ budgetMs: 1000 });
    const pics = row(4);
    fr.frame(pics, VIEW, 0.25);
    expect(calls).toHaveLength(4);
    // Verkleinern auf halbe Stufe: kein neues Rastern
    const out = fr.frame(pics, VIEW, 0.125);
    expect(out.rastered).toBe(0);
    expect(images(out.draws).every((d) => d.img.scale === 0.25)).toBe(true);
    // Vergrößern mit knappem Budget: alte Bilder stehen, keine Platzhalter
    const fr2 = rig({ budgetMs: 4 });
    fr2.fr.frame(pics, VIEW, 0.25, { complete: true });
    const zoomed = fr2.fr.frame(pics, VIEW, 0.5);
    expect(zoomed.rastered).toBe(1);
    expect(placeholders(zoomed.draws)).toHaveLength(0);
    const scales = images(zoomed.draws).map((d) => d.img.scale);
    expect(scales.filter((s) => s === 0.5)).toHaveLength(1);
    expect(scales.filter((s) => s === 0.25)).toHaveLength(3);
    let r = zoomed;
    while (r.pending) r = fr2.fr.frame(pics, VIEW, 0.5);
    expect(images(r.draws).every((d) => d.img.scale === 0.5)).toBe(true);
    // alte Stufe ist freigegeben: nur noch 4 Bilder am Leben
    expect(fr2.live.size).toBe(4);
    expect(live.size).toBe(4);
  });

  it("unveränderte Frames behalten ihre Bilder über eine neue Szene; nur der geänderte wird neu gerastert", () => {
    const { fr, calls } = rig({ budgetMs: 1000 });
    const pics = row(5);
    fr.frame(pics, VIEW, 0.5);
    expect(calls).toHaveLength(5);
    const changed = [...pics];
    changed[2] = { ...pics[2]!, picture: pic("f2-neu") };
    const r = fr.frame(changed, VIEW, 0.5);
    expect(calls).toHaveLength(6);
    expect(calls.at(-1)!.pic.id).toBe("f2-neu");
    expect(images(r.draws).map((d) => d.img.pic.id)).toEqual(["f0", "f1", "f2-neu", "f3", "f4"]);
  });

  it("geänderter Inhalt an gleicher Stelle: das alte Bild steht bis zum neuen und wird vor neuen Frames gerastert", () => {
    const { fr } = rig({ budgetMs: 4 });
    const pics = row(4);
    fr.frame(pics, VIEW, 0.5, { complete: true });
    const changed = pics.map((p, i) => (i === 3 ? { ...p, picture: pic("f3-neu") } : p));
    const extra: RasterPicture<Pic> = { picture: pic("neu"), bounds: { x: 900, y: 0, w: 100, h: 100 }, top: "neu" };
    const r = fr.frame([...changed, extra], VIEW, 0.5);
    expect(r.rastered).toBe(1);
    const ids = images(r.draws).map((d) => d.img.pic.id);
    expect(ids).toContain("f3-neu"); // geändert vor neu
    expect(placeholders(r.draws)).toHaveLength(1); // „neu“ wartet als Platzhalter
  });

  it("verschobener Frame wird sofort gerastert (auch über dem Budget) und nie an der alten Stelle gezeigt", () => {
    const { fr } = rig({ budgetMs: 4 });
    const pics = row(3, 30);
    fr.frame(pics, VIEW, 0.5, { complete: true });
    const moved = pics.map((p, i) => (i === 0 ? { ...p, picture: pic("f0-verschoben", 30), bounds: { ...p.bounds, x: 1500 } } : i === 1 ? { ...p, picture: pic("f1-verschoben", 30), bounds: { ...p.bounds, y: 150 } } : p));
    const r = fr.frame(moved, VIEW, 0.5);
    expect(r.rastered).toBe(2); // beide, obwohl jeder einzeln über dem Budget liegt
    const d = images(r.draws);
    expect(d.map((x) => x.img.pic.id)).toEqual(["f0-verschoben", "f1-verschoben", "f2"]);
    expect(d[0]!.dst.x).toBeGreaterThanOrEqual(1499);
    expect(placeholders(r.draws)).toHaveLength(0);
  });

  it("große Frames in Kacheln: lückenlos, ohne Überlappung; teure Kacheln werden weiter geteilt", () => {
    const { fr, calls } = rig({ budgetMs: 1e6, tilePx: 256 });
    const big: RasterPicture<Pic> = { picture: pic("gross", 1), bounds: { x: 10.3, y: -7.6, w: 1000, h: 700 }, top: "gross" };
    fr.frame([big], { x: -100, y: -100, w: 2000, h: 2000 }, 1);
    const area = calls.reduce((a, c) => a + c.px.w * c.px.h, 0);
    expect(area).toBe((Math.ceil(1010.3) - 10) * (Math.ceil(692.4) - Math.floor(-7.6)));
    expect(calls.length).toBe(4 * 3);
    // teuer: 400 ms auf 512 × 512 Pixel, Budget 20 ms → bis auf 64er-Kacheln geviertelt
    const t = rig({ budgetMs: 20, tilePx: 512, minTilePx: 64 });
    const area2 = 512 * 512;
    const dear = { id: "teuer", ms: 400, area: area2 } as Pic;
    t.fr.frame([{ picture: dear, bounds: { x: 0, y: 0, w: 512, h: 512 }, top: "teuer" }], { x: 0, y: 0, w: 512, h: 512 }, 1);
    // 512 → 256 (100 ms) → 128 (25 ms, noch über dem Budget) → 64 (≈ 6 ms)
    expect(t.calls[0]!.px.w).toBe(64);
    expect(t.calls[0]!.px.h).toBe(64);
  });

  it("Detailstufe: Kacheln nach den Kosten der vereinfachten Fassung geschnitten (Review-Korrekturen)", () => {
    const t = rig({ budgetMs: 20, tilePx: 512, minTilePx: 64 });
    const area = 512 * 512;
    const dear = { id: "teuer", ms: 400, area } as Pic;
    const simple = { id: "einfach", ms: 40, area } as Pic;
    const p: RasterPicture<Pic> = { picture: dear, bounds: { x: 0, y: 0, w: 512, h: 512 }, top: "teuer" };
    t.fr.frame([p], { x: 0, y: 0, w: 512, h: 512 }, 1, { detail: () => ({ share: 0.1, picture: () => simple }) });
    // 40 ms auf 512 → 256er-Kacheln (≈ 10 ms) reichen; mit den Kosten des vollen Bildes wären es 64er-Kacheln
    expect(t.calls[0]!.pic).toBe(simple);
    expect(t.calls[0]!.px.w).toBe(256);
  });

  it("Bildschirmfoto: `complete` rastert alles Sichtbare ohne Budget", () => {
    const { fr } = rig({ budgetMs: 1 });
    const r = fr.frame(row(8), VIEW, 0.5, { complete: true });
    expect(placeholders(r.draws)).toHaveLength(0);
    expect(images(r.draws)).toHaveLength(8);
  });

  it("gibt Bilder entfernter Frames frei, verdrängt über dem Pixelbudget und rastert nie Bilder einer alten Szene", () => {
    const { fr, live, calls } = rig({ budgetMs: 1e6, maxPixels: 3 * 52 * 52 });
    const pics = row(6);
    fr.frame(pics, { x: 0, y: 0, w: 2000, h: 200 }, 0.5); // 6 Frames à 50 × 50 (+ Rand)
    expect(live.size).toBe(6);
    // nur noch die ersten beiden sichtbar, Rest nicht gesehen → über dem Budget verdrängt
    fr.frame(pics, { x: 0, y: 0, w: 300, h: 100 }, 0.5);
    expect(live.size).toBeLessThanOrEqual(3);
    // neue Szene ohne f0: dessen Bilder werden frei
    const next = pics.slice(1);
    calls.length = 0;
    fr.frame(next, { x: 0, y: 0, w: 2000, h: 200 }, 0.5);
    expect(calls.every((c) => next.some((p) => p.picture === c.pic))).toBe(true);
    expect([...live].some((i) => i.pic === pics[0]!.picture)).toBe(false);
    fr.clear();
    expect(live.size).toBe(0);
  });

  it("Fokusansicht: der Beschnitt des Bildes geht an jeden Zeichenbefehl", () => {
    const { fr } = rig({ budgetMs: 1e6 });
    const clip = { x: 10, y: 10, w: 20, h: 20 };
    const r = fr.frame([{ ...row(1)[0]!, clip }], VIEW, 0.5);
    expect(r.draws.every((d) => d.clip === clip)).toBe(true);
  });

  it("lernt die Zeit je Kosteneinheit aus Messungen und schätzt den Sichtbereich", () => {
    const { fr } = rig({ learned: 0 });
    fr.learn(1000, 10);
    expect(fr.learnedMsPerCost).toBeCloseTo(0.01, 9);
    fr.learn(1000, 1); // unter 2 ms: zu ungenau, wird ignoriert
    expect(fr.learnedMsPerCost).toBeCloseTo(0.01, 9);
    expect(fr.estimateMs(row(3, 100), VIEW)).toBeCloseTo(3, 9);
    expect(fr.estimateMs(row(3, 100), { x: 5000, y: 0, w: 10, h: 10 })).toBe(0);
  });
});
