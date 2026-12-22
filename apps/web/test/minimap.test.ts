import { describe, expect, it } from "vitest";
import { addBookmark, fromMinimap, loadBookmarks, minimapLayout, nextBookmarkName, saveBookmarks, toMinimap, type Bookmark } from "../src/minimap.ts";

const memory = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m }; };

describe("Minimap", () => {
  it("passt Inhalt und Ausschnitt hinein und behält das Seitenverhältnis", () => {
    const l = minimapLayout({ x: 0, y: 0, w: 4000, h: 2000 }, { x: 100, y: 100, w: 800, h: 600 });
    expect(l.width).toBeLessThanOrEqual(200);
    expect(l.height).toBeLessThanOrEqual(140);
    const r = toMinimap(l, { x: 0, y: 0, w: 4000, h: 2000 });
    expect(r.w / r.h).toBeCloseTo(2, 5);
    expect(r.x).toBeGreaterThanOrEqual(0);
    expect(r.x + r.w).toBeLessThanOrEqual(l.width);
  });

  it("nimmt einen Ausschnitt außerhalb des Inhalts mit auf", () => {
    const l = minimapLayout({ x: 0, y: 0, w: 1000, h: 1000 }, { x: 3000, y: 0, w: 500, h: 500 });
    const v = toMinimap(l, { x: 3000, y: 0, w: 500, h: 500 });
    expect(v.x + v.w).toBeLessThanOrEqual(l.width + 1e-6);
  });

  it("rechnet Klicks in Seitenkoordinaten zurück", () => {
    const l = minimapLayout({ x: -500, y: 200, w: 3000, h: 1200 }, { x: 0, y: 300, w: 600, h: 400 });
    const r = toMinimap(l, { x: 700, y: 900, w: 0, h: 0 });
    const p = fromMinimap(l, r.x, r.y);
    expect(p.x).toBeCloseTo(700, 6);
    expect(p.y).toBeCloseTo(900, 6);
  });

  it("ohne Inhalt zählt nur der Ausschnitt", () => {
    const l = minimapLayout(undefined, { x: 0, y: 0, w: 800, h: 600 });
    expect(l.width).toBeGreaterThan(0);
    expect(toMinimap(l, { x: 0, y: 0, w: 800, h: 600 }).w).toBeGreaterThan(100);
  });
});

describe("Lesezeichen", () => {
  it("speichert je Datei, ersetzt gleiche Namen je Seite und rundet", () => {
    const st = memory();
    let list: Bookmark[] = [];
    list = addBookmark(list, { name: "Kopf", pageId: "p1", rect: { x: 1.4, y: 2.6, w: 800.2, h: 600 } }, "a");
    list = addBookmark(list, { name: "Kopf", pageId: "p2", rect: { x: 0, y: 0, w: 10, h: 10 } }, "b");
    list = addBookmark(list, { name: "Kopf", pageId: "p1", rect: { x: 5, y: 5, w: 10, h: 10 } }, "c");
    expect(list.map((b) => b.id)).toEqual(["b", "c"]);
    saveBookmarks("f1", list, st);
    expect(loadBookmarks("f1", st)).toEqual(list);
    expect(loadBookmarks("f2", st)).toEqual([]);
    expect(addBookmark([], { name: "x", pageId: "p", rect: { x: 1.4, y: 2.6, w: 800.2, h: 600 } }, "z")[0]!.rect).toEqual({ x: 1, y: 3, w: 800, h: 600 });
    saveBookmarks("f1", [], st);
    expect(st.m.size).toBe(0);
  });

  it("verträgt kaputte Daten und schlägt freie Namen vor", () => {
    const st = memory();
    st.setItem("moqli.bookmarks.f", "{kaputt");
    expect(loadBookmarks("f", st)).toEqual([]);
    st.setItem("moqli.bookmarks.f", JSON.stringify([{ name: "ok", pageId: "p", rect: { x: 0, y: 0, w: 1, h: 1 }, id: "1" }, { name: 3 }, null]));
    expect(loadBookmarks("f", st)).toHaveLength(1);
    const list = [{ id: "1", name: "Ausschnitt 2", pageId: "p", rect: { x: 0, y: 0, w: 1, h: 1 } }];
    expect(nextBookmarkName(list)).toBe("Ausschnitt 3");
    expect(nextBookmarkName([])).toBe("Ausschnitt 1");
  });
});
