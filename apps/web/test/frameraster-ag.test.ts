/**
 * Strang AG: Die vereinfachte Aufzeichnung (Detailstufe) eines großen Frames entsteht schrittweise im Zeitbudget des
 * Übersichtsrasters. Bis sie fertig ist, bleibt die Kachel offen: Es steht das bisherige Bild des Frames (andere Stufe)
 * bzw. der Platzhalter, und das nächste Bild macht weiter.
 */
import { describe, expect, it } from "vitest";
import { FrameRaster, type RasterBackend, type RasterDetail, type RasterDraw, type RasterPicture, type Rect } from "../src/frameraster.ts";

interface Pic { id: string; ms: number }
interface Img { pic: Pic; scale: number; live: boolean }

function rig(budgetMs = 20) {
  let clock = 0;
  const calls: Pic[] = [];
  const backend: RasterBackend<Pic, Img> = {
    raster: (pic, scale) => { clock += pic.ms; calls.push(pic); return { pic, scale, live: true }; },
    free: (img) => { img.live = false; },
    cost: (pic) => pic.ms,
  };
  const fr = new FrameRaster<Pic, Img>(backend, { budgetMs, learned: 1, now: () => clock });
  return { fr, calls, tick: (ms: number) => { clock += ms; } };
}

/** Detailstufe, deren Aufzeichnung `parts` Schritte zu je `msPer` braucht (Testuhr) */
function stepwise(t: ReturnType<typeof rig>, simple: Pic, parts: number, msPer: number) {
  let done = 0;
  const budgets: number[] = [];
  const d: RasterDetail<Pic> = {
    share: 0.1,
    picture: () => { while (done < parts) { t.tick(msPer); done++; } return simple; },
    step: (ms) => {
      budgets.push(ms);
      let used = 0;
      while (done < parts && used < ms) { t.tick(msPer); used += msPer; done++; }
      return done < parts ? null : simple;
    },
  };
  return { d, budgets, done: () => done };
}

const images = (d: RasterDraw<Img>[]) => d.filter((x): x is Extract<RasterDraw<Img>, { kind: "image" }> => x.kind === "image");
const VIEW: Rect = { x: 0, y: 0, w: 1000, h: 1000 };

describe("Strang AG: Detailstufe schrittweise aufzeichnen", () => {
  it("zeichnet im Budget auf, die Kachel bleibt solange offen; danach aus der vereinfachten Fassung gerastert", () => {
    const t = rig(20);
    const full: Pic = { id: "voll", ms: 500 }, simple: Pic = { id: "einfach", ms: 5 };
    const p: RasterPicture<Pic> = { picture: full, bounds: { x: 0, y: 0, w: 200, h: 200 }, top: "f" };
    const s = stepwise(t, simple, 10, 6); // 60 ms Aufzeichnen
    let r = t.fr.frame([p], VIEW, 0.25, { detail: () => s.d });
    expect(r.pending).toBe(1);
    expect(r.recording).toBe(1);
    expect(t.calls).toHaveLength(0);
    // nie das volle Bild rastern (das wäre die Blockade von ≈ 1 s)
    let frames = 1;
    while (r.pending) { r = t.fr.frame([p], VIEW, 0.25, { detail: () => s.d }); frames++; }
    expect(frames).toBeGreaterThan(2);
    expect(t.calls.every((c) => c === simple)).toBe(true);
    // jedes Bild bekam höchstens das Budget fürs Aufzeichnen
    expect(Math.max(...s.budgets)).toBeLessThanOrEqual(20);
    expect(images(r.draws).every((d) => d.img.pic === simple)).toBe(true);
  });

  it("während des Aufzeichnens steht das Bild der vorigen Stufe (unscharf), kein Platzhalter", () => {
    const t = rig(20);
    const full: Pic = { id: "voll", ms: 500 }, simple: Pic = { id: "einfach", ms: 5 }, older: Pic = { id: "alt", ms: 5 };
    const p: RasterPicture<Pic> = { picture: full, bounds: { x: 0, y: 0, w: 200, h: 200 }, top: "f" };
    const first = stepwise(t, older, 1, 1);
    // Stufe 0,25 fertig (am Stück, Bildschirmfoto)
    t.fr.frame([p], VIEW, 0.25, { complete: true, detail: () => first.d });
    // Vergrößern auf 0,5: neue Stufe zeichnet schrittweise auf
    const s = stepwise(t, simple, 10, 6);
    const r = t.fr.frame([p], VIEW, 0.5, { detail: () => s.d });
    expect(r.recording).toBe(1);
    expect(r.draws.some((d) => d.kind === "placeholder")).toBe(false);
    expect(images(r.draws).length).toBeGreaterThan(0);
    expect(images(r.draws).every((d) => d.img.pic === older && d.img.scale === 0.25)).toBe(true);
  });

  it("verschobener bzw. vergrößerter Frame: das bisherige Bild steht an der neuen Stelle, bis die neue Stufe fertig ist (Review AG)", () => {
    const t = rig(20);
    const full: Pic = { id: "voll", ms: 500 }, moved: Pic = { id: "verschoben", ms: 500 }, older: Pic = { id: "alt", ms: 5 };
    const p: RasterPicture<Pic> = { picture: full, bounds: { x: 0, y: 0, w: 200, h: 200 }, top: "f" };
    t.fr.frame([p], VIEW, 0.25, { complete: true, detail: () => stepwise(t, older, 1, 1).d });
    // verschoben um (100, 40) und breiter: neues Bild, Detailstufe zeichnet schrittweise auf
    const q: RasterPicture<Pic> = { picture: moved, bounds: { x: 100, y: 40, w: 300, h: 200 }, top: "f" };
    const s = stepwise(t, { id: "einfach", ms: 5 }, 10, 6);
    let r = t.fr.frame([q], VIEW, 0.25, { detail: () => s.d });
    expect(r.recording).toBe(1);
    // nichts vom vollen Bild gerastert (keine lange Aufgabe)
    expect(t.calls.some((c) => c === moved)).toBe(false);
    const alt = images(r.draws).filter((d) => d.img.pic === older);
    expect(alt.length).toBeGreaterThan(0);
    // an der neuen Stelle, auf den neuen Rahmen beschnitten (nie an der alten Position)
    for (const d of alt) {
      expect(d.dst.x).toBeGreaterThanOrEqual(100);
      expect(d.dst.y).toBeGreaterThanOrEqual(40);
      expect(d.clip).toEqual(q.bounds);
    }
    // was das alte Bild nicht abdeckt (der breitere Teil), zeigt der Platzhalter darunter
    expect(r.draws.findIndex((d) => d.kind === "placeholder")).toBeLessThan(r.draws.findIndex((d) => d.kind === "image"));
    while (r.pending) r = t.fr.frame([q], VIEW, 0.25, { detail: () => s.d });
    expect(images(r.draws).every((d) => d.img.pic.id === "einfach")).toBe(true);
  });

  it("andere Kacheln im Budget laufen weiter; ist das Budget aufgebraucht, wartet das Aufzeichnen aufs nächste Bild", () => {
    const t = rig(20);
    const cheap: RasterPicture<Pic>[] = Array.from({ length: 3 }, (_, i) => ({ picture: { id: `k${i}`, ms: 8 }, bounds: { x: 300 + i * 100, y: 0, w: 50, h: 50 }, top: `k${i}` }));
    const big: RasterPicture<Pic> = { picture: { id: "voll", ms: 500 }, bounds: { x: 0, y: 0, w: 200, h: 200 }, top: "f" };
    const simple: Pic = { id: "einfach", ms: 2 };
    const s = stepwise(t, simple, 100, 5);
    const r = t.fr.frame([big, ...cheap], VIEW, 0.25, { detail: (p) => (p.top === "f" ? s.d : undefined) });
    // ein Bild: höchstens ≈ Budget (+ eine Kachel); das Aufzeichnen ist nicht fertig
    expect(r.rasterMs).toBeLessThanOrEqual(20 + 8);
    expect(s.done()).toBeLessThan(100);
    expect(r.pending).toBeGreaterThan(0);
  });

  it("Bildschirmfoto (`complete`): zeichnet am Stück fertig auf und rastert alles", () => {
    const t = rig(1);
    const p: RasterPicture<Pic> = { picture: { id: "voll", ms: 500 }, bounds: { x: 0, y: 0, w: 200, h: 200 }, top: "f" };
    const simple: Pic = { id: "einfach", ms: 5 };
    const s = stepwise(t, simple, 10, 6);
    const r = t.fr.frame([p], VIEW, 0.25, { complete: true, detail: () => s.d });
    expect(r.pending).toBe(0);
    expect(s.budgets).toHaveLength(0);
    expect(images(r.draws).every((d) => d.img.pic === simple)).toBe(true);
  });
});
