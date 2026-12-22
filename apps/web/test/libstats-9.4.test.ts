import { describe, expect, it } from "vitest";
import { mondayOf, shortDate, trend, weekSeries } from "../src/libstats.ts";
import { aggregateLibraryStats, publicationsByWeek, weekOf } from "../../server/src/libanalytics.ts";

const t = (instances: number) => ({ files: 1, instances, styleUses: 0, variableUses: 0, detached: 0 });

describe("Zeitverlauf der Bibliotheksanalyse (Welle 9.4)", () => {
  it("rechnet Wochen ab Montag (UTC), auf Server und Client gleich", () => {
    for (const d of ["2026-11-23T10:00:00Z", "2026-11-29T23:59:00Z", "2026-11-30T00:00:00Z", "2026-01-01T00:00:00Z"]) {
      expect(mondayOf(new Date(d))).toBe(weekOf(new Date(d)));
    }
    expect(mondayOf(new Date("2026-11-29T12:00:00Z"))).toBe("2026-11-23");
    expect(mondayOf(new Date("2026-11-30T12:00:00Z"))).toBe("2026-11-30");
  });

  it("zeigt nicht erfasste Wochen als Lücke statt sie zu schätzen", () => {
    const h = { history: [{ week: "2026-11-09", ...t(3) }, { week: "2026-11-23", ...t(7) }], publications: [{ week: "2026-11-16", count: 2 }], trackedSince: "2026-11-09" };
    const s = weekSeries(h, "instances", new Date("2026-11-25T00:00:00Z"), 4);
    expect(s).toEqual([
      { week: "2026-11-02", value: null, publications: 0 },
      { week: "2026-11-09", value: 3, publications: 0 },
      { week: "2026-11-16", value: null, publications: 2 },
      { week: "2026-11-23", value: 7, publications: 0 },
    ]);
    expect(trend(h, "instances")).toEqual({ since: "2026-11-09", delta: 4 });
    expect(trend({ ...h, history: h.history.slice(0, 1) }, "instances")).toBeUndefined();
    expect(shortDate("2026-11-09")).toBe("9.11.");
  });

  it("fasst Dateien zusammen und zählt Veröffentlichungen je Woche", () => {
    const stats = (uses: number, detached = 0) => ({
      components: [{ key: "k", name: "Button", uses }], styles: [{ key: "s", name: "Fläche", uses: uses * 2 }], variables: [],
      detached: Array.from({ length: detached }, (_, i) => ({ nodeId: `n${i}`, name: "Rahmen", key: "k", component: "Button", at: `2026-11-2${i}T00:00:00Z` })),
    });
    const a = aggregateLibraryStats([{ fileId: "a", name: "A", version: 1, stats: stats(2, 1) }, { fileId: "b", name: "B", version: 2, stats: stats(0, 2) }]);
    expect(a.components).toEqual([{ key: "k", name: "Button", uses: 2, files: 1, fileIds: ["a"] }]);
    expect(a.styles[0]).toMatchObject({ uses: 4, files: 1 });
    expect(a.totals).toEqual({ files: 2, instances: 2, styleUses: 4, variableUses: 0, detached: 3 });
    expect(a.detached.map((d) => d.fileId)).toEqual(["b", "a", "b"]);
    expect(publicationsByWeek([new Date("2026-11-17T00:00:00Z"), new Date("2026-11-18T00:00:00Z"), new Date("2026-11-02T00:00:00Z")]))
      .toEqual([{ week: "2026-11-02", count: 1 }, { week: "2026-11-16", count: 2 }]);
  });
});
