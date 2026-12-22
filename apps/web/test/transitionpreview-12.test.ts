import { describe, expect, it } from "vitest";
import { loopProgress, MORPH_FROM, MORPH_TO, previewFrame, previewTiming } from "../src/transitionpreview.ts";

describe("Übergangsvorschau (Welle 12.4)", () => {
  it("Hineinbewegen von rechts: Ziel kommt von rechts, das Alte bleibt", () => {
    const tr = { type: "move-in" as const, duration: 0.3, direction: "right" as const };
    expect(previewFrame(tr, "screen", 0).to.x).toBe(1);
    expect(previewFrame(tr, "screen", 0.5)).toMatchObject({ from: { x: 0 }, to: { x: 0.5 }, toOnTop: true });
    expect(previewFrame(tr, "screen", 1).to.x).toBe(0);
  });

  it("Schieben nimmt das Alte mit, Gleiten dunkelt es ab", () => {
    expect(previewFrame({ type: "push", duration: 0.3, direction: "left" }, "screen", 0.5).from.x).toBe(0.5);
    const s = previewFrame({ type: "slide-in", duration: 0.3, direction: "bottom" }, "screen", 1);
    expect(s.from.y).toBeCloseTo(-0.3);
    expect(s.from.dim).toBe(0.5);
  });

  it("Hinausbewegen: das Alte geht über dem Ziel hinaus", () => {
    const f = previewFrame({ type: "move-out", duration: 0.3, direction: "top" }, "screen", 0.5);
    expect(f.toOnTop).toBe(false);
    expect(f.from.y).toBe(-0.5);
  });

  it("Auflösen und Overlay", () => {
    expect(previewFrame({ type: "dissolve", duration: 0.3 }, "screen", 0.25).to.alpha).toBe(0.25);
    const o = previewFrame({ type: "dissolve", duration: 0.3 }, "open", 0.5);
    expect(o.from).toMatchObject({ x: 0, alpha: 1, dim: 0.2 });
    expect(o.to.alpha).toBe(0.5);
    expect(previewFrame({ type: "move-in", duration: 0.3, direction: "bottom" }, "open", 0.5).to.y).toBe(0.5);
  });

  it("Smart Animate: Karte wandert und wächst", () => {
    const f = previewFrame({ type: "smart-animate", duration: 0.3 }, "screen", 0.5);
    expect(f.morph!.x).toBeCloseTo((MORPH_FROM.x + MORPH_TO.x) / 2);
    expect(f.morph!.mix).toBe(0.5);
    expect(previewFrame({ type: "smart-animate", duration: 0.3 }, "screen", 1).morph!.w).toBeCloseTo(MORPH_TO.w);
  });

  it("Dauer und Verlauf wie im Player, Federn mit eigener Dauer", () => {
    const lin = previewTiming({ type: "dissolve", duration: 0.4, easing: [0, 0, 1, 1] });
    expect(lin.duration).toBe(0.4);
    expect(lin.ease(0.3)).toBeCloseTo(0.3, 3);
    const sp = previewTiming({ type: "dissolve", duration: 0.4, spring: { mass: 1, stiffness: 300, damping: 10 } });
    expect(sp.duration).toBeGreaterThan(0.4);
  });

  it("Schleife: Pause, Übergang, Pause", () => {
    expect(loopProgress(100, 0.3, 700)).toBe(0);
    expect(loopProgress(850, 0.3, 700)).toBeCloseTo(0.5);
    expect(loopProgress(1200, 0.3, 700)).toBe(1);
    expect(loopProgress(1700 + 850, 0.3, 700)).toBeCloseTo(0.5);
  });
});
