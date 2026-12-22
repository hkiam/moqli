import { describe, expect, it } from "vitest";
import { landedAt, moveItem, moveItemReversed, slotAt, stepSlot } from "../src/listorder.ts";

describe("Listen umsortieren", () => {
  const list = ["a", "b", "c", "d"];

  it("verschiebt an einen Einfügeplatz (vor der Zeile mit diesem Index)", () => {
    expect(moveItem(list, 0, 2)).toEqual(["b", "a", "c", "d"]);
    expect(moveItem(list, 0, 4)).toEqual(["b", "c", "d", "a"]);
    expect(moveItem(list, 3, 0)).toEqual(["d", "a", "b", "c"]);
    expect(moveItem(list, 2, 1)).toEqual(["a", "c", "b", "d"]);
  });

  it("lässt die Liste bei Plätzen direkt vor oder hinter dem Element unverändert", () => {
    expect(moveItem(list, 1, 1)).toBe(list);
    expect(moveItem(list, 1, 2)).toBe(list);
    expect(moveItem(list, 9, 0)).toBe(list);
  });

  it("klemmt Plätze außerhalb der Liste", () => {
    expect(moveItem(list, 1, -5)).toEqual(["b", "a", "c", "d"]);
    expect(moveItem(list, 1, 99)).toEqual(["a", "c", "d", "b"]);
  });

  it("sortiert Füllungen in Anzeige-Reihenfolge: oberste Zeile ist die letzte Füllung im Modell", () => {
    // Modell [unten, mitte, oben] wird angezeigt als oben, mitte, unten
    const fills = ["unten", "mitte", "oben"];
    // oberste Zeile („oben“) ganz nach unten ziehen → wird unterste Füllung
    expect(moveItemReversed(fills, 0, 3)).toEqual(["oben", "unten", "mitte"]);
    // unterste Zeile („unten“) ganz nach oben → wird oberste Füllung
    expect(moveItemReversed(fills, 2, 0)).toEqual(["mitte", "oben", "unten"]);
    expect(moveItemReversed(fills, 1, 1)).toBe(fills);
  });

  it("⌥↑/⌥↓ verschieben um eine Zeile und bleiben an den Rändern stehen", () => {
    expect(moveItem(list, 2, stepSlot(2, -1))).toEqual(["a", "c", "b", "d"]);
    expect(moveItem(list, 1, stepSlot(1, 1))).toEqual(["a", "c", "b", "d"]);
    expect(moveItem(list, 0, stepSlot(0, -1))).toEqual(list);
    expect(moveItem(list, 3, stepSlot(3, 1))).toBe(list);
  });

  it("nennt die neue Position nach dem Verschieben (für den Fokus)", () => {
    expect(landedAt(0, 2, 4)).toBe(1);
    expect(landedAt(3, 0, 4)).toBe(0);
    expect(landedAt(1, 2, 4)).toBe(1);
    expect(landedAt(2, stepSlot(2, 1), 4)).toBe(3);
    expect(landedAt(3, stepSlot(3, 1), 4)).toBe(3);
    expect(landedAt(0, stepSlot(0, -1), 4)).toBe(0);
  });

  it("findet den Einfügeplatz über die Zeilenmitten", () => {
    const rows = [{ top: 0, bottom: 20 }, { top: 26, bottom: 46 }, { top: 52, bottom: 72 }];
    expect(slotAt(-5, rows)).toBe(0);
    expect(slotAt(9, rows)).toBe(0);
    expect(slotAt(11, rows)).toBe(1);
    expect(slotAt(40, rows)).toBe(2);
    expect(slotAt(70, rows)).toBe(3);
    expect(slotAt(5, [])).toBe(0);
  });
});
