import { describe, expect, it } from "vitest";
import type { MoqliDocument, Node } from "@moqli/model";
import { DRAG_EXPAND_MS, edgeScroll, parentNames, shortPath, toggleDeep } from "../src/layertree.ts";
import { sideOnOpen } from "../src/panelsize.tsx";
import { COMMANDS, conflictsOf, matches } from "../src/shortcuts.ts";

// Welle 7.8: Ebenenleiste wie in Figma bedienen
const node = (id: string, type: Node["type"], parentId: string | null, name = id): Node => ({
  id, type, name, parentId, position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false,
}) as Node;

describe("neue Dateien zeigen die Ebenenleiste (B7)", () => {
  it("gemerkter Zustand gilt je Browser, eine neue Datei beginnt immer mit Seiten und Ebenen", () => {
    expect(sideOnOpen(null, false)).toBe("file");
    expect(sideOnOpen("none", false)).toBeUndefined();
    expect(sideOnOpen("ai", false)).toBe("ai");
    expect(sideOnOpen("none", true)).toBe("file");
    expect(sideOnOpen("ai", true)).toBe("file");
  });
});

describe("⌥-Klick klappt samt Nachkommen auf und zu", () => {
  const tree: Record<string, string[]> = { a: ["b", "c"], b: ["d"], c: [], d: [], x: ["y"], y: [] };
  const kidsOf = (k: string) => (tree[k] ?? []).filter((c) => (tree[c]?.length ?? 0) > 0);
  it("klappt den ganzen Zweig auf und lässt andere offene Knoten stehen", () => {
    expect([...toggleDeep(new Set(["x"]), "a", true, kidsOf)].sort()).toEqual(["a", "b", "x"]);
  });
  it("klappt den ganzen Zweig zu, auch gemerkte Unterknoten", () => {
    expect([...toggleDeep(new Set(["a", "b", "x"]), "a", false, kidsOf)]).toEqual(["x"]);
    expect([...toggleDeep(new Set(["b"]), "a", false, kidsOf)]).toEqual([]);
  });
  it("öffnet bei sehr großen Zweigen höchstens `limit` Knoten, die oberen Ebenen zuerst", () => {
    const wide = (k: string) => (k.length < 4 ? ["0", "1", "2"].map((i) => k + i) : []);
    const open = toggleDeep(new Set(), "r", true, wide, 5);
    expect([...open]).toEqual(["r", "r0", "r1", "r2", "r00"]);
  });
  it("ändert die übergebene Menge nicht", () => {
    const s = new Set<string>();
    toggleDeep(s, "a", true, kidsOf);
    expect(s.size).toBe(0);
  });
});

describe("Suchtreffer mit Pfad", () => {
  const doc = {
    nodes: Object.fromEntries([
      node("0:1", "page", null, "Seite 1"), node("s", "frame", "0:1", "Startseite"), node("k", "frame", "s", "Karte"),
      node("t", "text", "k", "Title"), node("t2", "text", "0:1", "Title"),
    ].map((n) => [n.id, n])),
  } as unknown as MoqliDocument;
  it("nennt die Eltern von oben nach unten, ohne Seite und Treffer", () => {
    expect(parentNames(doc, "t", "0:1")).toEqual(["Startseite", "Karte"]);
    expect(parentNames(doc, "t2", "0:1")).toEqual([]);
    expect(shortPath(parentNames(doc, "t", "0:1"))).toBe("Startseite › Karte");
  });
  it("kürzt lange Pfade vorn und behält die unmittelbare Elternebene", () => {
    const names = ["App", "Startseite Desktop", "Inhalt", "Kartenraster", "Karte groß"];
    const p = shortPath(names, 40);
    expect(p.length).toBeLessThanOrEqual(40);
    expect(p).toBe("… › Inhalt › Kartenraster › Karte groß");
    const long = shortPath(["Sehr langer Name einer Elternebene, die nicht passt"], 20);
    expect(long.length).toBeLessThanOrEqual(20);
    expect(long.startsWith("… › Sehr")).toBe(true);
    expect(long.endsWith("passt")).toBe(true);
    expect(shortPath([])).toBe("");
  });
});

describe("Ziehen in der Liste", () => {
  it("scrollt nur am Rand, schneller je näher am Rand", () => {
    expect(edgeScroll(300, 100, 600)).toBe(0);
    expect(edgeScroll(110, 100, 600)).toBeLessThan(0);
    expect(edgeScroll(101, 100, 600)).toBeLessThan(edgeScroll(120, 100, 600));
    expect(edgeScroll(595, 100, 600)).toBeGreaterThan(0);
    expect(edgeScroll(50, 100, 600)).toBe(-14);
    // zu niedrige Liste: kein Scrollen (die Ränder überlappten)
    expect(edgeScroll(110, 100, 160)).toBe(0);
  });
  it("klappt nach rund einer halben Sekunde auf", () => {
    expect(DRAG_EXPAND_MS).toBe(500);
  });
});

describe("⌥L klappt alle Ebenen zu", () => {
  const key = (k: string, code: string, mods: Partial<Pick<KeyboardEvent, "ctrlKey" | "metaKey" | "altKey" | "shiftKey">> = {}) =>
    ({ key: k, code, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...mods }) as KeyboardEvent;
  it("greift über die Lage der Taste (Mac: ⌥L liefert „@“)", () => {
    expect(matches(key("@", "KeyL", { altKey: true }), "view.collapseLayers")).toBe(true);
    expect(matches(key("l", "KeyL", { altKey: true }), "view.collapseLayers")).toBe(true);
    expect(matches(key("l", "KeyL"), "view.collapseLayers")).toBe(false);
    expect(matches(key("@", "KeyL", { altKey: true }), "tool.line")).toBe(false);
  });
  it("steht mit Bezeichnung in der Kürzelübersicht und ist nicht doppelt belegt", () => {
    const c = COMMANDS.find((x) => x.id === "view.collapseLayers");
    expect(c?.label).toBe("Alle Ebenen zuklappen");
    expect(conflictsOf("view.collapseLayers", "Alt+l")).toEqual([]);
  });
});
