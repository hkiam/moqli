import { afterEach, describe, expect, it } from "vitest";
import { cleanStep, DEFAULT_EDITOR_PREFS, editorPrefs, parseEditorPrefs, pixelDelta, setEditorPrefs } from "../src/editorprefs.ts";

describe("Einstellungen der Arbeitsfläche (Welle 8.8)", () => {
  afterEach(() => { delete (globalThis as { localStorage?: unknown }).localStorage; });
  it("Standard wie Figma: Einrasten an, 1/10 px, Werkzeug zurück, Maße an, Rad verschiebt", () => {
    expect(parseEditorPrefs(null)).toEqual(DEFAULT_EDITOR_PREFS);
    expect(DEFAULT_EDITOR_PREFS).toMatchObject({ snapPixel: true, snapGeometry: true, snapObjects: true, nudge: 1, bigNudge: 10, keepTool: false, dimensions: true, wheelZoom: false });
  });
  it("Gespeichertes wird geprüft: falsche Typen und Unbekanntes fallen weg", () => {
    expect(parseEditorPrefs('{"snapPixel":false,"nudge":"2,5","bigNudge":-3,"fremd":1,"wheelZoom":"ja"}')).toEqual({ ...DEFAULT_EDITOR_PREFS, snapPixel: false, nudge: 2.5 });
    expect(parseEditorPrefs("[1,2]")).toEqual(DEFAULT_EDITOR_PREFS);
    expect(parseEditorPrefs("{kaputt")).toEqual(DEFAULT_EDITOR_PREFS);
  });
  it("Schrittweite: 0,01 bis 1000 px, Unsinn → Standard", () => {
    expect(cleanStep("0,5", 1)).toBe(0.5);
    expect(cleanStep(5000, 1)).toBe(1000);
    expect(cleanStep(0.001, 1)).toBe(0.01);
    expect(cleanStep("abc", 10)).toBe(10);
    expect(cleanStep(0, 10)).toBe(10);
  });
  it("Speichern hält nur Abweichungen vom Standard und meldet sich", () => {
    const store = new Map<string, string>();
    (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
    setEditorPrefs({ keepTool: true, nudge: 2 });
    expect(JSON.parse(store.get("moqli.editorPrefs")!)).toEqual({ keepTool: true, nudge: 2 });
    expect(editorPrefs()).toMatchObject({ keepTool: true, nudge: 2, bigNudge: 10 });
    setEditorPrefs({ keepTool: false, nudge: 1 });
    expect(store.has("moqli.editorPrefs")).toBe(false);
    expect(editorPrefs()).toEqual(DEFAULT_EDITOR_PREFS);
  });
  it("Pixel-Einrasten: die Kante landet auf einer ganzen Zahl", () => {
    expect(pixelDelta(10.4, 5.3)).toBeCloseTo(5.6);
    expect(pixelDelta(10, 0.4)).toBe(0);
    expect(pixelDelta(-3.5, 1)).toBe(1.5);
  });
});
