import { describe, expect, it } from "vitest";
import { fitView, sceneFitsPage, viewContains } from "../src/fitview.ts";

describe("Alles zeigen (Welle 17.1)", () => {
  it("passt weit auseinanderliegende Inhalte ganz ein", () => {
    // Seite 2 aus der Nachstellung: ein Rechteck bei (110, 50), eins bei (5000, 3000)
    const bounds = { x: 110, y: 50, w: 5040, h: 3100 };
    const v = fitView(bounds, 1708, 759)!;
    expect(viewContains(v, 1708, 759, bounds)).toBe(true);
    expect(v.zoom).toBeCloseTo((759 - 80) / 3100, 6);
    // mittig: die Mitte des Bereichs liegt in der Mitte der Fläche
    expect((bounds.x + bounds.w / 2 - v.x) * v.zoom).toBeCloseTo(1708 / 2, 6);
    expect((bounds.y + bounds.h / 2 - v.y) * v.zoom).toBeCloseTo(759 / 2, 6);
  });

  it("vergrößert die ganze Seite höchstens auf 100 %, eine Auswahl höchstens auf 200 %", () => {
    const small = { x: 0, y: 0, w: 20, h: 20 };
    expect(fitView(small, 1000, 800)!.zoom).toBe(1);
    expect(fitView(small, 1000, 800, true)!.zoom).toBe(2);
  });

  it("hält Rand: 40 px für die Seite, 80 px für eine Auswahl", () => {
    const r = { x: -500, y: -500, w: 1000, h: 1000 };
    const page = fitView(r, 1080, 1080)!;
    expect(page.zoom).toBeCloseTo(1, 6);
    expect((r.x - page.x) * page.zoom).toBeCloseTo(40, 6);
    const sel = fitView(r, 1160, 1160, true)!;
    expect((r.x - sel.x) * sel.zoom).toBeCloseTo(80, 6);
  });

  it("rechnet ohne Flächengröße nicht (Messung vor dem Layout)", () => {
    expect(fitView({ x: 0, y: 0, w: 10, h: 10 }, 0, 600)).toBeUndefined();
    expect(fitView({ x: 0, y: 0, w: 10, h: 10 }, 800, 0)).toBeUndefined();
  });

  it("bleibt bei winziger Fläche endlich und im Zoombereich", () => {
    const v = fitView({ x: 0, y: 0, w: 1e7, h: 1e7 }, 50, 50)!;
    expect(Number.isFinite(v.x) && Number.isFinite(v.y)).toBe(true);
    expect(v.zoom).toBeGreaterThanOrEqual(0.02);
  });

  it("zeigt nach dem Seitenwechsel erst die Szene der neuen Seite", () => {
    // Seite ist schon neu, Szene noch die alte → nicht einpassen (sonst merkt sich die neue Seite den falschen Ausschnitt)
    expect(sceneFitsPage("seite-2", "seite-1")).toBe(false);
    expect(sceneFitsPage("seite-2", undefined)).toBe(false);
    expect(sceneFitsPage(undefined, undefined)).toBe(false);
    expect(sceneFitsPage("seite-2", "seite-2")).toBe(true);
  });
});
