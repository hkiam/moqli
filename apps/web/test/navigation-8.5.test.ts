import { describe, expect, it } from "vitest";
import type { MoqliDocument, Node } from "@moqli/model";
import { currentFrame, frameOrder, isPageDivider, layersAt, loadPageViews, parseZoomInput, restorableSelection, savePageViews, stepIn, stepPage } from "../src/navigation.ts";

const box = (x: number, y: number, w = 100, h = 100) => ({ x, y, w, h });

describe("Navigation (Welle 8.5)", () => {
  it("Frames in Leserichtung: Zeilen von oben, darin von links", () => {
    const items = [
      { id: "unten", bounds: box(0, 400) },
      { id: "rechts", bounds: box(300, 20) },
      { id: "links", bounds: box(0, 0) },
      { id: "mitte", bounds: box(150, 40) },
    ];
    expect(frameOrder(items)).toEqual(["links", "mitte", "rechts", "unten"]);
  });
  it("N/⇧N gehen rundum, ohne aktuellen Frame beginnt N vorn und ⇧N hinten", () => {
    const order = ["a", "b", "c"];
    expect(stepIn(order, "a", 1)).toBe("b");
    expect(stepIn(order, "c", 1)).toBe("a");
    expect(stepIn(order, "a", -1)).toBe("c");
    expect(stepIn(order, undefined, 1)).toBe("a");
    expect(stepIn(order, undefined, -1)).toBe("c");
    expect(stepIn([], undefined, 1)).toBeUndefined();
  });
  it("aktueller Frame: gewählter, sonst der mit der größten sichtbaren Fläche", () => {
    const items = [{ id: "a", bounds: box(0, 0) }, { id: "b", bounds: box(200, 0) }];
    expect(currentFrame(items, box(150, 0, 200, 100))).toBe("b");
    expect(currentFrame(items, box(150, 0, 200, 100), "a")).toBe("a");
    expect(currentFrame(items, box(1000, 1000))).toBeUndefined();
    // Übersicht: kein Frame füllt ein Viertel des Bildes → keiner ist „aktuell“
    expect(currentFrame(items, box(-1000, -1000, 3000, 3000), undefined, 0.25)).toBeUndefined();
    expect(currentFrame(items, box(150, 0, 200, 100), undefined, 0.25)).toBe("b");
  });
  it("Seitentrenner und Seite ↑/↓ (Trenner übersprungen, kein Umlauf)", () => {
    expect(isPageDivider("---")).toBe(true);
    expect(isPageDivider(" ——— ")).toBe(true);
    expect(isPageDivider("***")).toBe(true);
    expect(isPageDivider("--")).toBe(false);
    expect(isPageDivider("- Entwurf -")).toBe(false);
    const pages = [{ id: "1", name: "Start" }, { id: "t", name: "---" }, { id: "2", name: "Details" }];
    expect(stepPage(pages, "1", 1)).toBe("2");
    expect(stepPage(pages, "2", -1)).toBe("1");
    expect(stepPage(pages, "2", 1)).toBeUndefined();
    expect(stepPage(pages, "1", -1)).toBeUndefined();
  });
  it("Zoom-Eingabe: Prozent, Faktor, Komma; Unsinn wird abgelehnt", () => {
    expect(parseZoomInput("150")).toBe(1.5);
    expect(parseZoomInput("150 %")).toBe(1.5);
    expect(parseZoomInput("1,5x")).toBe(1.5);
    expect(parseZoomInput("12,5%")).toBe(0.125);
    expect(parseZoomInput("100000")).toBe(256);
    expect(parseZoomInput("0")).toBeUndefined();
    expect(parseZoomInput("abc")).toBeUndefined();
    expect(parseZoomInput("")).toBeUndefined();
  });
  it("Ausschnitt je Seite übersteht Speichern und Laden, Ungültiges fällt heraus", () => {
    const store = new Map<string, string>();
    (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    savePageViews("f1", { p1: { x: 10, y: -5, zoom: 2 } });
    expect(loadPageViews("f1")).toEqual({ p1: { x: 10, y: -5, zoom: 2 } });
    store.set("moqli.views.f2", JSON.stringify({ a: { x: 1, y: 2, zoom: 0 }, b: { x: "1" }, c: { x: 0, y: 0, zoom: 1 } }));
    expect(loadPageViews("f2")).toEqual({ c: { x: 0, y: 0, zoom: 1 } });
    store.set("moqli.views.f3", "{kaputt");
    expect(loadPageViews("f3")).toEqual({});
    delete (globalThis as { localStorage?: unknown }).localStorage;
  });
  it("Rückgängig stellt nur Ebenen wieder her, die es auf der Seite gibt", () => {
    const n = (id: string, parentId: string | null, type = "frame") => ({ id, parentId, type }) as unknown as Node;
    const doc = { nodes: { p1: n("p1", "r", "page"), p2: n("p2", "r", "page"), a: n("a", "p1"), b: n("b", "a"), c: n("c", "p2") } } as unknown as MoqliDocument;
    expect(restorableSelection(doc, ["a", "b;x", "c", "weg"], "p1")).toEqual(["a", "b;x"]);
  });
});

describe("Ebene wählen (Welle 8.6)", () => {
  it("alle sichtbaren Ebenen unter dem Punkt, vorderste zuerst", () => {
    const hits = [
      { address: "frame", bounds: box(0, 0, 300, 300), node: { visible: true } },
      { address: "karte", bounds: box(10, 10, 100, 100), node: { visible: true } },
      { address: "titel", bounds: box(20, 20, 50, 20), node: { visible: true } },
      { address: "aus", bounds: box(0, 0, 300, 300), node: { visible: false } },
      { address: "daneben", bounds: box(200, 200, 50, 50), node: { visible: true } },
    ];
    expect(layersAt(hits, 30, 25).map((h) => h.address)).toEqual(["titel", "karte", "frame"]);
    expect(layersAt(hits, 30, 25, 2)).toHaveLength(2);
  });
});
