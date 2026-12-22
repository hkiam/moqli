import { describe, expect, it } from "vitest";
import type { MoqliDocument, Node } from "@moqli/model";
import { resolveTree } from "@moqli/model";
import { checkPlatform } from "../src/index.ts";

const node = (id: string, type: Node["type"], parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position: id, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
}) as Node;
const at = (x: number, y: number): Node["transform"] => [1, 0, 0, 1, x, y];
const text = (chars: string, fontSize: number) => ({ characters: chars, autoResize: "none" as const, style: { fontFamily: "Inter", fontStyle: "Regular", fontSize, lineHeight: { value: 0, unit: "auto" as const }, letterSpacing: { value: 0, unit: "px" as const } } });

const make = (profile: string): MoqliDocument => ({
  modelVersion: 1, name: "T", rootId: "d", paths: {}, assets: {}, variables: {}, variableCollections: {},
  nodes: {
    d: node("d", "document", null), p: node("p", "page", "d"),
    s: node("s", "frame", "p", { name: "Start", size: { x: 393, y: 852 }, device: { profile } }),
    status: node("status", "frame", "s", { name: "Statusleiste", size: { x: 393, y: 54 } }),
    clock: node("clock", "text", "status", { text: text("9:41", 17), size: { x: 40, y: 20 }, transform: at(20, 15) }),
    title: node("title", "text", "s", { text: text("Hallo", 17), size: { x: 100, y: 22 }, transform: at(20, 20) }),
    small: node("small", "text", "s", { text: text("Kleingedrucktes", 9), size: { x: 100, y: 12 }, transform: at(20, 200) }),
    btn: node("btn", "frame", "s", { name: "Button", size: { x: 80, y: 32 }, transform: at(20, 300) }),
    big: node("big", "frame", "s", { name: "Button groß", size: { x: 200, y: 50 }, transform: at(20, 400) }),
    tap: node("tap", "rectangle", "s", { size: { x: 30, y: 30 }, transform: at(300, 400), prototype: { interactions: [{ trigger: "click", actions: [] }] } }),
    tabs: node("tabs", "frame", "s", { name: "Tab Bar", size: { x: 393, y: 49 }, transform: at(0, 769) }),
    ...Object.fromEntries([1, 2, 3, 4, 5, 6].map((i) => [`t${i}`, node(`t${i}`, "frame", "tabs", { name: `Eintrag ${i}`, size: { x: 60, y: 49 }, transform: at((i - 1) * 64, 0) })])),
    tabLabel: node("tabLabel", "text", "t1", { text: text("Start", 10), size: { x: 40, y: 12 }, transform: at(10, 30) }),
    home: node("home", "text", "s", { text: text("Fuß", 12), size: { x: 100, y: 16 }, transform: at(20, 830) }),
  },
});

describe("Plattform-Prüfung", () => {
  it("prüft iOS-Bildschirme nach HIG", () => {
    const doc = make("iphone-16");
    const issues = checkPlatform(doc, resolveTree(doc, "s")!);
    const by = (rule: string) => issues.filter((i) => i.rule === rule).map((i) => i.address).sort();
    expect(by("touch-target")).toEqual(["btn", "tap"]);
    expect(by("safe-area")).toEqual(["home", "title"]); // die Uhr der Statusleiste gehört dorthin
    expect(by("small-text")).toEqual(["small"]); // 10 pt in der Tab-Leiste ist erlaubt
    expect(by("tab-bar")).toEqual(["tabs"]);
    expect(issues.find((i) => i.rule === "touch-target")!.message).toMatch(/44 × 44 pt/);
    // die Leiste selbst ist kein Bedienelement, auch wenn sie bis an den Rand reicht
    doc.nodes.tabs!.name = "Tab-Leiste"; doc.nodes.tabs!.size = { x: 393, y: 83 };
    const again = checkPlatform(doc, resolveTree(doc, "s")!);
    expect(again.filter((i) => i.address === "tabs").map((i) => i.rule)).toEqual(["tab-bar"]);
  });

  it("nutzt 48 dp für Android und überspringt Bildschirme ohne Gerät", () => {
    const doc = make("pixel-9");
    doc.nodes.big!.size = { x: 200, y: 46 };
    const issues = checkPlatform(doc, resolveTree(doc, "s")!);
    expect(issues.filter((i) => i.rule === "touch-target").map((i) => i.address).sort()).toEqual(["big", "btn", "tap"]);
    const web = make("iphone-16");
    delete web.nodes.s!.device; web.nodes.s!.size = { x: 1437, y: 911 };
    expect(checkPlatform(web, resolveTree(web, "s")!)).toEqual([]);
  });
});
