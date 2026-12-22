import { describe, expect, it } from "vitest";
import { DEVICE_PROFILES, type Node } from "@moqli/model";
import { FRAME_PRESET_LIST, groupPresets, PRESET_GROUPS, presetFrame, presetName, presetPlacement, presetSize, type FramePreset } from "../src/framePresets.ts";

const node = (id: string, x: number, y: number, w: number, h: number, visible = true, transform?: number[]) =>
  ({ id, visible, transform: transform ?? [1, 0, 0, 1, x, y], size: { x: w, y: h } }) as unknown as Node;
const preset = (id: string): FramePreset => FRAME_PRESET_LIST.find((p) => p.id === id)!;

describe("Frame-Vorlagen: Liste", () => {
  it("enthält alle Geräteprofile und die neuen Geräte und Formate, ohne doppelte IDs", () => {
    const ids = FRAME_PRESET_LIST.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const p of DEVICE_PROFILES) expect(ids).toContain(p.id);
    for (const id of ["iphone-17", "iphone-17-pro", "iphone-17-pro-max", "iphone-air", "watch-s10-42", "watch-s10-46", "watch-ultra-3", "slide-16-9", "slide-4-3", "paper-a4", "paper-a5", "paper-a3", "paper-letter", "ig-story"]) expect(ids).toContain(id);
    expect(preset("iphone-17-pro-max")).toMatchObject({ w: 440, h: 956, device: "iphone-17-pro-max" });
    expect(preset("iphone-air")).toMatchObject({ w: 420, h: 912 });
    expect(preset("paper-a4")).toMatchObject({ w: 595, h: 842, rotatable: true });
    expect(preset("watch-s10-46").device).toBeUndefined();
  });

  it("gruppiert in fester Reihenfolge Smartphone bis Social Media", () => {
    const g = groupPresets("", "portrait");
    expect(g.map((x) => x.group)).toEqual(PRESET_GROUPS);
    expect(g.map((x) => x.label)).toEqual(["Smartphone", "Tablet", "Desktop", "Uhr", "Präsentation", "Papier", "Social Media"]);
    expect(g[0]!.items[0]!.id).toBe("iphone-17");
  });
});

describe("Frame-Vorlagen: Suche", () => {
  it("verlangt alle Wörter, ohne Groß/Klein, auch über Gruppenname", () => {
    const g = groupPresets("iphone PRO max", "portrait");
    expect(g.map((x) => x.group)).toEqual(["phone"]);
    expect(g[0]!.items.map((p) => p.id)).toEqual(["iphone-17-pro-max", "iphone-16-pro-max"]);
    expect(groupPresets("uhr", "portrait").map((x) => x.group)).toEqual(["watch"]);
    expect(groupPresets("präsentation", "portrait")[0]!.items).toHaveLength(2);
    expect(groupPresets("prasentation", "portrait")[0]?.group).toBe("presentation");
  });

  it("findet Maße mit ×, x oder Leerzeichen", () => {
    for (const q of ["1080×1920", "1080x1920", "1080 × 1920"]) expect(groupPresets(q, "portrait").flatMap((x) => x.items).map((p) => p.id)).toContain("ig-story");
    // Maße folgen der Ausrichtung: A4 quer ist 842 × 595
    expect(groupPresets("842x595", "landscape").flatMap((x) => x.items).map((p) => p.id)).toContain("paper-a4");
    expect(groupPresets("842x595", "portrait")).toEqual([]);
  });

  it("keine Treffer: leere Liste", () => expect(groupPresets("gibtesnicht", "portrait")).toEqual([]));
});

describe("Frame-Vorlagen: Hoch und Quer", () => {
  it("dreht Papier und Telefone, nicht Desktop, Uhr, Präsentation und Social Media", () => {
    expect(presetSize(preset("paper-a4"), "landscape")).toEqual({ x: 842, y: 595 });
    expect(presetSize(preset("paper-a4"), "portrait")).toEqual({ x: 595, y: 842 });
    expect(presetSize(preset("slide-16-9"), "portrait")).toEqual({ x: 1920, y: 1080 });
    expect(presetSize(preset("desktop"), "portrait")).toEqual({ x: 1440, y: 1024 });
    expect(presetSize(preset("watch-ultra-3"), "landscape")).toEqual({ x: 211, y: 257 });
  });

  it("setzt bei Gerätevorlagen das Gerät mit Ausrichtung", () => {
    expect(presetFrame(preset("iphone-17"), "portrait")).toEqual({ size: { x: 402, y: 874 }, device: { profile: "iphone-17" } });
    expect(presetFrame(preset("iphone-17"), "landscape")).toEqual({ size: { x: 874, y: 402 }, device: { profile: "iphone-17", landscape: true } });
    // Desktop kennt kein Querformat-Flag
    expect(presetFrame(preset("desktop"), "landscape")).toEqual({ size: { x: 1440, y: 1024 }, device: { profile: "desktop" } });
    expect(presetFrame(preset("paper-letter"), "landscape")).toEqual({ size: { x: 792, y: 612 } });
  });
});

describe("Frame-Vorlagen: Platzfindung und Name", () => {
  it("rechts neben dem am weitesten rechts reichenden Element, oben bündig, 100 Abstand", () => {
    const children = new Map([["p", [node("a", 0, 40, 300, 200), node("b", 500, 10, 200, 100), node("c", 5000, 0, 10, 10, false)]]]);
    expect(presetPlacement(children, "p")).toEqual({ x: 800, y: 10 });
    expect(presetPlacement(children, "p", 40)).toEqual({ x: 740, y: 10 });
  });

  it("berücksichtigt gedrehte Elemente über ihre Umrandung", () => {
    // um 90° gedreht: reicht von x = 400 − 100 bis 400
    const children = new Map([["p", [node("a", 0, 0, 200, 100), node("r", 0, 0, 200, 100, true, [0, 1, -1, 0, 400, 50])]]]);
    expect(presetPlacement(children, "p")).toEqual({ x: 500, y: 50 });
  });

  it("leere Seite: Ursprung", () => expect(presetPlacement(new Map(), "p")).toEqual({ x: 0, y: 0 }));

  it("zählt gleichnamige Frames hoch", () => {
    expect(presetName(preset("paper-a4"), ["iPhone 17"])).toBe("A4");
    expect(presetName(preset("paper-a4"), ["A4", "A4 2"])).toBe("A4 3");
  });
});
