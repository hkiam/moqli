import { describe, expect, it } from "vitest";
import type { Style } from "@moqli/model";
import { flattenTree, moveInStyleTree, renameStyleFolder, sortStyles, stepStyle, styleTree, ungroupStyleFolder, type StyleWrite } from "../src/styletree.ts";

const st = (id: string, name: string, position?: string): Style => ({ id, name, type: "paint", ...(position ? { position } : {}) });
const apply = (list: Style[], w: StyleWrite) => list.map((s) => (s.id in w ? w[s.id]! : s)).filter(Boolean);
const names = (list: Style[]) => sortStyles(list).map((s) => s.name);

describe("Stil-Ordnerbaum (Welle 9.2)", () => {
  const list = [st("a", "Marke/Primär", "a"), st("b", "Marke / Sekundär", "b"), st("c", "Text/Grau/Hell", "c"), st("d", "Fehler", "d")];

  it("baut Ordner aus „/“ (Leerraum am Rand zählt nicht) in Anzeigereihenfolge", () => {
    const t = styleTree(list);
    expect(t.map((x) => (x.kind === "folder" ? `${x.path}(${x.count})` : x.style.id))).toEqual(["Marke(2)", "Text(1)", "d"]);
    const marke = t[0]!;
    expect(marke.kind === "folder" && marke.children.map((c) => c.kind === "style" && c.label)).toEqual(["Primär", "Sekundär"]);
    const rows = flattenTree(t, new Set(["Text/Grau"]));
    expect(rows.map((r) => `${r.depth}:${r.item.kind === "folder" ? r.item.path : r.item.style.id}`)).toEqual(["0:Marke", "1:a", "1:b", "0:Text", "1:Text/Grau", "0:d"]);
    expect(flattenTree(t, new Set(["Marke", "Text"]), true)).toHaveLength(7);
  });

  it("sortiert innerhalb eines Ordners mit Bruchindex (nur der verschobene Stil ändert sich)", () => {
    const w = moveInStyleTree(list, { style: "b" }, { parent: "Marke", before: "a" });
    expect(Object.keys(w)).toEqual(["b"]);
    expect(w["b"]!.name).toBe("Marke / Sekundär"); // Ordner unverändert: Name bleibt wie er war
    expect(names(apply(list, w))).toEqual(["Marke / Sekundär", "Marke/Primär", "Text/Grau/Hell", "Fehler"]);
  });

  it("verschiebt in einen anderen Ordner (neuer Name) und ans Ende des Ordners", () => {
    const w = moveInStyleTree(list, { style: "d" }, { parent: "Marke" });
    expect(w["d"]!.name).toBe("Marke/Fehler");
    expect(names(apply(list, w))).toEqual(["Marke/Primär", "Marke / Sekundär", "Marke/Fehler", "Text/Grau/Hell"]);
  });

  it("zieht ganze Ordner, auch hinein in andere Ordner – nicht in sich selbst", () => {
    const w = moveInStyleTree(list, { folder: "Text/Grau" }, { parent: "Marke", after: "b" });
    expect(w["c"]!.name).toBe("Marke/Grau/Hell");
    expect(moveInStyleTree(list, { folder: "Marke" }, { parent: "Marke" })).toEqual({});
    expect(moveInStyleTree(list, { folder: "Text" }, { parent: "Text/Grau" })).toEqual({});
    const top = moveInStyleTree(list, { folder: "Text/Grau" }, { parent: "", before: "a" });
    expect(names(apply(list, top))[0]).toBe("Grau/Hell");
  });

  it("vergibt alle Positionen neu, wenn Stile noch keine haben", () => {
    const raw = [st("x", "B"), st("y", "A"), st("z", "C")];
    const w = moveInStyleTree(raw, { style: "z" }, { parent: "", before: "y" });
    expect(names(apply(raw, w))).toEqual(["C", "A", "B"]);
    expect(Object.values(w).every((s) => s?.position)).toBe(true);
  });

  it("an den eigenen Platz ziehen ändert nichts", () => {
    expect(moveInStyleTree(list, { style: "a" }, { parent: "Marke", before: "b" })).toEqual({});
  });

  it("benennt Ordner um, verschiebt sie per „/“ und löst sie auf", () => {
    expect(Object.values(renameStyleFolder(list, "Text/Grau", "Neutral")).map((s) => s!.name)).toEqual(["Text/Neutral/Hell"]);
    expect(Object.values(renameStyleFolder(list, "Marke", "Basis/Marke")).map((s) => s!.name)).toEqual(["Basis/Marke/Primär", "Basis/Marke/Sekundär"]);
    expect(Object.values(ungroupStyleFolder(list, "Text")).map((s) => s!.name)).toEqual(["Grau/Hell"]);
    expect(renameStyleFolder(list, "Marke", "Marke")).toEqual({});
  });

  it("Schritt nach oben/unten bleibt im Ordner", () => {
    expect(names(apply(list, stepStyle(list, "b", -1))).slice(0, 2)).toEqual(["Marke / Sekundär", "Marke/Primär"]);
    expect(stepStyle(list, "a", -1)).toEqual({});
  });
});
