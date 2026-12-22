import { afterEach, describe, expect, it } from "vitest";
import { bestStyle, convertLetterSpacing, filterFamilies, fontRows, loadRecent, matchRank, parseLetterSpacing, pushRecent, rememberFont } from "../src/fontpick.ts";

const fams = (...names: string[]) => names.map((family) => ({ family }));
const names = (rows: ReturnType<typeof fontRows>) => rows.map((r) => (r.kind === "header" ? `# ${r.label}` : r.family));

describe("Schriftwahl: Suche", () => {
  it("rankt gleich vor Präfix vor Wortanfang vor Teiltreffer", () => {
    expect(matchRank("Inter", "inter")).toBe(0);
    expect(matchRank("Inter Tight", "inter")).toBe(1);
    expect(matchRank("Open Sans", "sans")).toBe(2);
    expect(matchRank("Opensans Pro", "sans")).toBe(3);
    expect(matchRank("Open Sans", "opensans")).toBe(4);
    expect(matchRank("Roboto", "sans")).toBeUndefined();
  });
  it("filtert und sortiert Präfix vor Teiltreffer, sonst alphabetisch", () => {
    const list = fams("Noto Sans", "Sansita", "Open Sans", "Roboto", "Sans Forgetica", "Josefin Sans", "PT Sans Narrow");
    expect(filterFamilies(list, "sans").map((f) => f.family)).toEqual(["Sans Forgetica", "Sansita", "Josefin Sans", "Noto Sans", "Open Sans", "PT Sans Narrow"]);
    expect(filterFamilies(list, "  ").length).toBe(list.length);
  });
  it("ignoriert Groß-/Kleinschreibung und Akzente", () => {
    expect(filterFamilies(fams("Fira Code", "Crème Brûlée"), "CREME").map((f) => f.family)).toEqual(["Crème Brûlée"]);
  });
  it("ist bei 2.000 Familien schnell genug", () => {
    const list = Array.from({ length: 2000 }, (_, i) => ({ family: `Familie ${i} Sans` }));
    const t0 = performance.now();
    for (let k = 0; k < 20; k++) filterFamilies(list, `ie ${k}`);
    expect(performance.now() - t0).toBeLessThan(500);
  });
});

describe("Schriftwahl: Gruppen", () => {
  const all = fams("Arial", "Inter", "Lato", "Merriweather", "Roboto");
  it("zeigt zuletzt verwendet, dann in dieser Datei (ohne Doppel), dann alle", () => {
    const rows = fontRows(all, { recent: ["Roboto", "inter", "Fehlt"], inFile: ["Inter", "Lato", "Gibtsnicht"] });
    expect(names(rows)).toEqual(["# Zuletzt verwendet", "Roboto", "Inter", "# In dieser Datei", "Lato", "# Alle Schriften", "Arial", "Inter", "Lato", "Merriweather", "Roboto"]);
  });
  it("ohne Verlauf und Datei nur die Liste, ohne Überschrift", () => {
    expect(names(fontRows(all, {}))).toEqual(["Arial", "Inter", "Lato", "Merriweather", "Roboto"]);
  });
  it("„Zuletzt verwendet“ hat höchstens 8 Einträge", () => {
    const many = fams(...Array.from({ length: 12 }, (_, i) => `F${i}`));
    const rows = fontRows(many, { recent: many.map((f) => f.family) });
    expect(rows.findIndex((r) => r.kind === "header" && r.label === "Alle Schriften")).toBe(9);
  });
  it("mit Suche nur die Treffer, ohne Gruppen", () => {
    expect(names(fontRows(all, { query: "r", recent: ["Roboto"], inFile: ["Arial"] }))).toEqual(["Roboto", "Arial", "Inter", "Merriweather"]);
  });
  it("kennzeichnet lokale Schriften", () => {
    expect(fontRows([{ family: "Avenir", local: true }], {})).toEqual([{ kind: "font", family: "Avenir", local: true }]);
  });
});

describe("Schriftwahl: zuletzt verwendet", () => {
  afterEach(() => { try { localStorage.removeItem("moqli.recentFonts"); } catch { /* ohne Speicher */ } });
  it("holt nach vorn, ohne Doppel, höchstens 8", () => {
    expect(pushRecent(["A", "B", "C"], "b")).toEqual(["b", "A", "C"]);
    expect(pushRecent(["1", "2", "3", "4", "5", "6", "7", "8"], "9")).toEqual(["9", "1", "2", "3", "4", "5", "6", "7"]);
  });
  it("übersteht fehlenden Speicher", () => {
    expect(rememberFont("Inter")[0]).toBe("Inter");
    expect(Array.isArray(loadRecent())).toBe(true);
  });
});

describe("Schnitt beim Familienwechsel", () => {
  it("nimmt Gewicht und Kursiv am nächsten", () => {
    const styles = [{ style: "Regular", weight: 400, italic: false }, { style: "Bold", weight: 700, italic: false }, { style: "Bold Italic", weight: 700, italic: true }];
    expect(bestStyle(styles, 600, false)?.style).toBe("Bold");
    expect(bestStyle(styles, 400, true)?.style).toBe("Bold Italic");
    expect(bestStyle([], 400, false)).toBeUndefined();
  });
});

describe("Laufweite", () => {
  it("rechnet über die Schriftgröße um", () => {
    expect(convertLetterSpacing({ value: 5, unit: "percent" }, "px", 16)).toEqual({ value: 0.8, unit: "px" });
    expect(convertLetterSpacing({ value: 2, unit: "px" }, "percent", 16)).toEqual({ value: 12.5, unit: "percent" });
    expect(convertLetterSpacing({ value: -0.5, unit: "px" }, "percent", 12)).toEqual({ value: -4.17, unit: "percent" });
    expect(convertLetterSpacing({ value: 3, unit: "px" }, "px", 16)).toEqual({ value: 3, unit: "px" });
    expect(convertLetterSpacing({ value: 3, unit: "px" }, "percent", 0)).toEqual({ value: 0, unit: "percent" });
  });
  it("parst „2px“ und „5%“ mit Einheit, Zahlen behalten die Einheit", () => {
    expect(parseLetterSpacing("2px", "percent")).toEqual({ value: 2, unit: "px" });
    expect(parseLetterSpacing(" 2 PX ", "percent")).toEqual({ value: 2, unit: "px" });
    expect(parseLetterSpacing("5%", "px")).toEqual({ value: 5, unit: "percent" });
    expect(parseLetterSpacing("-1,5", "px")).toEqual({ value: -1.5, unit: "px" });
    expect(parseLetterSpacing(".5", "percent")).toEqual({ value: 0.5, unit: "percent" });
    expect(parseLetterSpacing("abc", "px")).toBeUndefined();
    expect(parseLetterSpacing("2em", "px")).toBeUndefined();
    expect(parseLetterSpacing("", "px")).toBeUndefined();
  });
});
