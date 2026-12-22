import { describe, expect, it } from "vitest";
import type { Color, MoqliDocument, Node, Paint } from "@moqli/model";
import { resolveTree } from "@moqli/model";
import { buildA11yReport, checkAccessibility, suggestA11y, type ReportFrame } from "../src/index.ts";

const c = (hex: string): Color => ({ r: parseInt(hex.slice(1, 3), 16) / 255, g: parseInt(hex.slice(3, 5), 16) / 255, b: parseInt(hex.slice(5, 7), 16) / 255, a: 1 });
const solid = (hex: string): Paint => ({ type: "solid", color: c(hex), opacity: 1, visible: true, blendMode: "normal" });
const node = (id: string, type: Node["type"], parentId: string | null, x: number, y: number, w: number, h: number, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position: id, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, x, y], size: { x: w, y: h }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const text = (id: string, parentId: string, y: number, chars: string, fontSize = 14, fontWeight = 400) => node(id, "text", parentId, 10, y, 300, fontSize * 1.3, {
  fills: [solid("#111111")],
  text: { characters: chars, autoResize: "none", style: { fontFamily: "Inter", fontStyle: "Regular", fontWeight, fontSize, lineHeight: { value: 0, unit: "auto" }, letterSpacing: { value: 0, unit: "px" } } },
});
const image: Paint = { type: "image", imageHash: "x", scaleMode: "fill", opacity: 1, visible: true, blendMode: "normal" };

const nodes = [
  node("0:0", "document", null, 0, 0, 0, 0),
  node("p", "page", "0:0", 0, 0, 0, 0),
  node("f", "frame", "p", 0, 0, 800, 600, { fills: [solid("#ffffff")], name: "Startseite" }),
  text("h1", "f", 10, "Willkommen", 32, 700),
  text("h2", "f", 80, "Neuigkeiten", 22, 600),
  text("body", "f", 120, "Fließtext", 14),
  node("btn", "frame", "f", 10, 200, 40, 40, { name: "Icon Button" }),
  node("ico", "vector", "btn", 8, 8, 24, 24, { name: "icon/close" }),
  node("cb", "frame", "f", 100, 200, 120, 30, { name: "Checkbox" }),
  text("cbl", "cb", 0, "Merken", 14),
  node("hero", "rectangle", "f", 0, 300, 400, 200, { name: "Team beim Workshop", fills: [image] }),
  node("bg", "rectangle", "f", 400, 300, 400, 200, { name: "Background Pattern", fills: [image] }),
  node("img", "rectangle", "f", 400, 520, 100, 60, { name: "Rectangle 12", fills: [image] }),
];
const doc = { modelVersion: 0, name: "T", rootId: "0:0", nodes: Object.fromEntries(nodes.map((n) => [n.id, n])), paths: {}, assets: {}, variables: {}, variableCollections: {} } satisfies MoqliDocument;

describe("Barrierefreiheits-Vorschläge", () => {
  it("leitet Rollen, Icon-Namen, Alternativtexte und Überschriften ab", () => {
    const s = Object.fromEntries(suggestA11y(doc, resolveTree(doc, "f")!).map((x) => [x.address, x.annotation]));
    expect(s.btn).toEqual({ role: "button", label: "Schließen" });
    expect(s.cb).toEqual({ role: "checkbox" });
    expect(s.hero).toEqual({ role: "img", label: "Team beim Workshop" });
    expect(s.bg).toEqual({ decorative: true });
    expect(s.img).toBeUndefined();
    expect(s.h1).toEqual({ role: "heading", level: 1 });
    expect(s.h2).toEqual({ role: "heading", level: 2 });
    expect(s.body).toBeUndefined();
    expect(s.cbl).toBeUndefined();
  });

  it("schlägt nur fehlende Felder vor", () => {
    const s = suggestA11y(doc, resolveTree(doc, "f")!, { btn: { role: "button" }, h1: { role: "heading", level: 1 } });
    const by = Object.fromEntries(s.map((x) => [x.address, x.annotation]));
    expect(by.btn).toEqual({ label: "Schließen" });
    expect(by.h1).toBeUndefined();
    expect(by.h2).toEqual({ role: "heading", level: 2 });
  });
});

describe("Abnahmebericht", () => {
  it("fasst Kriterien zusammen und listet Befunde je Frame", () => {
    const report = checkAccessibility(doc, resolveTree(doc, "f")!);
    const frames: ReportFrame[] = [{ page: "Seite 1", name: "Startseite", address: "f", report, annotated: 0 }];
    const { html, summary } = buildA11yReport(frames, { title: "Testdatei", date: "17.11.2026", link: (_f, a) => `/file/x?node=${a}` });
    const crit = Object.fromEntries(summary.criteria.map((x) => [x.sc, x]));
    expect(crit["4.1.2"]!.status).toBe("fail");   // Icon-Button ohne Namen
    expect(crit["1.1.1"]!.status).not.toBe("pass");
    expect(crit["1.4.3"]!.status).toBe("pass");
    expect(crit["2.4.7"]!.status).toBe("manual");
    expect(crit["1.4.3"]!.en).toBe("9.1.4.3");
    expect(summary.focusStops).toBe(2);
    expect(html).toContain("EN 301 549");
    expect(html).toContain('href="/file/x?node=btn"');
    expect(html).toContain("Startseite");
  });
});
