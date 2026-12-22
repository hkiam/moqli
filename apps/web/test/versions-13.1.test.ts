import { describe, expect, it } from "vitest";
import { groupByDay, versionLabel, versionTitle, visibleVersions } from "../src/versionlist.ts";

const at = (d: string) => new Date(d).toISOString();
const list = [
  { number: 5, label: null, createdAt: at("2026-11-23T10:00:00"), auto: true },
  { number: 4, label: "Review", createdAt: at("2026-11-23T09:00:00") },
  { number: 3, label: null, createdAt: at("2026-11-22T18:00:00"), auto: true },
  { number: 2, label: null, createdAt: at("2026-11-02T12:00:00") },
  { number: 1, label: null, createdAt: at("2025-12-24T12:00:00") },
];

describe("Versionsverlauf (Welle 13.1)", () => {
  it("blendet automatische Stände aus, außer der aktuellen und der angesehenen", () => {
    expect(visibleVersions(list, { showAuto: false, current: 5 }).map((v) => v.number)).toEqual([5, 4, 2, 1]);
    expect(visibleVersions(list, { showAuto: false, current: 5, viewing: 3 }).map((v) => v.number)).toEqual([5, 4, 3, 2, 1]);
    expect(visibleVersions(list, { showAuto: true, current: 5 })).toHaveLength(5);
  });

  it("benennt Versionen wie Figma", () => {
    expect(versionTitle(list[1]!, 5)).toBe("Review");
    expect(versionTitle(list[0]!, 5)).toBe("Aktueller Stand");
    expect(versionTitle(list[2]!, 5)).toBe("Automatisch gespeichert");
    expect(versionTitle(list[4]!, 5)).toBe("Erste Version");
    expect(versionTitle(list[3]!, 5)).toBe("Version");
    expect(versionLabel(list[1]!)).toBe("v4 – Review");
    expect(versionLabel(list[2]!)).toBe("v3 (automatisch)");
    expect(versionLabel(list[3]!)).toBe("v2");
  });

  it("gruppiert nach Tag: Heute, Gestern, Datum (mit Jahr nur bei anderem Jahr)", () => {
    const groups = groupByDay(list, new Date("2026-11-23T15:00:00"));
    expect(groups.map((g) => [g.title, g.items.map((v) => v.number)])).toEqual([
      ["Heute", [5, 4]], ["Gestern", [3]], ["2. November", [2]], ["24. Dezember 2025", [1]],
    ]);
    expect(groupByDay([])).toEqual([]);
  });
});
