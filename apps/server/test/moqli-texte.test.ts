/**
 * skills/designset-agent/scripts/moqli-texte.mjs: Texte aus gespeicherten Leseantworten – vor allem aus get_dump
 * (flache Liste mit parentId und size): Pfad aus Namen, Maß aus size, Sichtbarkeit über Vorfahren vererbt.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

interface Zeile { pfad: string[]; text: string; mass: string; schrift: string; aus: boolean; adresse: string; pfadUnvollstaendig?: true }
const SKRIPT = join(import.meta.dirname, "../../../skills/designset-agent/scripts/moqli-texte.mjs");
const modUrl = pathToFileURL(SKRIPT).href;
const mod = (await import(modUrl)) as { texteAus(d: unknown): Zeile[] };

const style = { fontFamily: "Inter", fontStyle: "Regular", fontSize: 14, lineHeight: { value: 20, unit: "px" }, letterSpacing: { value: 0, unit: "px" } };
const n = (id: string, parentId: string | null, type: string, name: string, extra: Record<string, unknown> = {}) =>
  ({ id, parentId, type, name, visible: true, size: { x: 100, y: 20 }, ...extra });
/** kleiner künstlicher Dump: Screen > Kopf > Titel, Screen > Dialog (ausgeblendet) > Inhalt > Hinweis */
const dump = {
  format: "moqli-dump", formatVersion: 1, rootId: "1:1", nodeCount: 6, nextCursor: null,
  nodes: [
    n("1:1", "0:1", "frame", "Screen", { size: { x: 1280, y: 800 } }),
    n("1:2", "1:1", "frame", "Kopf"),
    n("1:3", "1:2", "text", "Titel", { size: { x: 240.4, y: 31.6 }, text: { characters: "Vorgänge", style: { ...style, fontSize: 24, fontStyle: "Bold", lineHeight: { value: 0, unit: "auto" } } } }),
    n("1:4", "1:1", "frame", "Dialog", { visible: false }),
    n("1:5", "1:4", "frame", "Inhalt"),
    n("1:6", "1:5", "text", "Hinweis", { text: { characters: "Wirklich löschen?", style } }),
  ],
};

describe("moqli-texte.mjs", () => {
  const dir = mkdtempSync(join(tmpdir(), "moqli-texte-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("wertet get_dump über parentId aus: Pfad, Maß aus size, vererbte Unsichtbarkeit", () => {
    const z = mod.texteAus(dump);
    expect(z).toHaveLength(2);
    const titel = z.find((x) => x.adresse === "1:3")!;
    expect(titel.pfad).toEqual(["Screen", "Kopf", "Titel"]);
    expect(titel.mass).toBe("240x32");
    expect(titel.schrift).toContain("Inter");
    expect(titel.schrift).toContain("24/auto");
    expect(titel.aus).toBe(false);
    expect(titel.pfadUnvollstaendig).toBeUndefined();
    const hinweis = z.find((x) => x.adresse === "1:6")!;
    expect(hinweis.pfad).toEqual(["Screen", "Dialog", "Inhalt", "Hinweis"]);
    expect(hinweis.mass).toBe("100x20");
    // Text selbst sichtbar, aber im ausgeblendeten Dialog
    expect(hinweis.aus).toBe(true);
  });

  it("fügt Dump-Abschnitte zusammen und meldet unvollständige Pfade", () => {
    const teil1 = { ...dump, nodes: dump.nodes.slice(0, 3), nextCursor: "x" };
    const teil2 = { format: "moqli-dump", formatVersion: 1, rootId: "1:1", nodes: dump.nodes.slice(3) };
    const ganz = mod.texteAus([teil1, teil2]);
    expect(ganz.find((x) => x.adresse === "1:6")).toMatchObject({ pfad: ["Screen", "Dialog", "Inhalt", "Hinweis"], aus: true });
    const nurZwei = mod.texteAus({ ...teil2, nodes: dump.nodes.slice(4) });
    expect(nurZwei[0]).toMatchObject({ pfadUnvollstaendig: true });
  });

  it("liest weiterhin get_node (Baum) und get_texts (Liste)", () => {
    const node = { address: "1:1", name: "Screen", type: "frame", width: 1280, height: 800, children: [
      { address: "1:4", name: "Dialog", type: "frame", visible: false, width: 10, height: 10, children: [{ address: "1:6", name: "Hinweis", type: "text", text: "Wirklich löschen?", width: 100, height: 20 }] },
    ] };
    expect(mod.texteAus(node)).toEqual([expect.objectContaining({ pfad: ["Screen", "Dialog", "Hinweis"], mass: "100x20", aus: true })]);
    const texts = { root: { address: "1:1", name: "Screen" }, count: 1, texts: [{ address: "1:3", name: "Titel", path: ["Screen", "Kopf"], characters: "Vorgänge", bounds: { pageX: 0, pageY: 0, width: 240, height: 32 }, fontFamily: "Inter", fontStyle: "Bold", fontSize: 24, lineHeight: "auto" }] };
    expect(mod.texteAus(texts)).toEqual([expect.objectContaining({ pfad: ["Screen", "Kopf", "Titel"], mass: "240x32", aus: false })]);
  });

  it("gibt als Skript Gruppen nach Elternpfad aus", () => {
    const a = join(dir, "a.json"), b = join(dir, "b.json");
    writeFileSync(a, `Antwort von get_dump:\n${JSON.stringify({ ...dump, nodes: dump.nodes.slice(0, 3) })}`);
    writeFileSync(b, JSON.stringify({ format: "moqli-dump", rootId: "1:1", nodes: dump.nodes.slice(3) }));
    const out = execFileSync(process.execPath, [SKRIPT, a, b], { encoding: "utf8" });
    expect(out).toContain("2 Textknoten in 2 Gruppen, davon 1 ausgeblendet");
    expect(out).toContain("### Screen > Kopf");
    expect(out).toContain("\"Vorgänge\"  [240x32, Inter 24/auto Bold]  1:3");
    expect(out).toContain("### Screen > Dialog > Inhalt");
    expect(out).toContain("[ausgeblendet] \"Wirklich löschen?\"  [100x20, Inter 14/20 Regular]  1:6");
    const gefiltert = execFileSync(process.execPath, [SKRIPT, a, b, "Vorg"], { encoding: "utf8" });
    expect(gefiltert).toContain("1 Textknoten in 1 Gruppen");
  });
});
