import { describe, expect, it } from "vitest";
import { playgroundDoc, playgroundStart, PLAYGROUND_ID, type MoqliDocument, type Node } from "@moqli/model";
import { instanceUsage } from "../src/index.ts";

const node = (id: string, type: Node["type"], parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 100, y: 40 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const text = (characters: string) => ({ characters, autoResize: "width-and-height" as const, style: { fontFamily: "Inter", fontStyle: "Regular", fontSize: 14, textAlign: "left" as const, verticalAlign: "top" as const, lineHeight: { value: 0, unit: "auto" as const }, letterSpacing: { value: 0, unit: "px" as const } } });
const row = { direction: "horizontal" as const, spacing: 8, padding: { top: 8, right: 8, bottom: 8, left: 8 }, primaryAlign: "start" as const, counterAlign: "center" as const, primarySizing: "hug" as const, counterSizing: "hug" as const, wrap: false };
const doc = (): MoqliDocument => ({
  modelVersion: 1, name: "T", rootId: "d", paths: {}, assets: {}, variables: {}, variableCollections: {}, styles: {},
  nodes: {
    d: node("d", "document", null, "!"), p: node("p", "page", "d", "a"),
    set: node("set", "component-set", "p", "a", { name: "Aufgabe", componentProps: [{ id: "t", name: "✏️ Titel", type: "text", default: "Aufgabe" }, { id: "h", name: "Haken", type: "boolean", default: false }] }),
    open: node("open", "component", "set", "a", { name: "Status=Offen", autoLayout: row, cornerRadius: 6, fills: [{ type: "solid", color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: "normal" }] }),
    ot: node("ot", "text", "open", "a", { name: "Titel", size: { x: 60, y: 20 }, text: text("Aufgabe"), propRefs: { characters: "t" } }),
    oh: node("oh", "rectangle", "open", "b", { name: "Haken", size: { x: 16, y: 16 }, visible: false, propRefs: { visible: "h" } }),
    done: node("done", "component", "set", "b", { name: "Status=Erledigt", autoLayout: row }),
    dt: node("dt", "text", "done", "a", { name: "Titel", size: { x: 60, y: 20 }, text: text("Aufgabe"), propRefs: { characters: "t" } }),
    s: node("s", "frame", "p", "b", { size: { x: 300, y: 300 } }),
    i: node("i", "instance", "s", "a", { name: "Aufgabe", component: { componentId: "done", overrides: [], props: { t: "Milch" } } }),
  },
} as unknown as MoqliDocument);

describe("Komponenten-Spielwiese", () => {
  it("Ausgangspunkt: Variante und Eigenschaften der Instanz, erste Variante beim Set", () => {
    const d = doc();
    expect(playgroundStart(d, d.nodes["i"]!)).toEqual({ componentId: "done", props: { t: "Milch" } });
    expect(playgroundStart(d, d.nodes["set"]!)).toEqual({ componentId: "open", props: {} });
    expect(playgroundStart(d, d.nodes["open"]!)).toEqual({ componentId: "open", props: {} });
    expect(playgroundStart(d, d.nodes["s"]!)).toBeUndefined();
  });

  it("gedachte Instanz in einer Kopie, Datei unverändert; Auto Layout neu gelegt", () => {
    const d = doc();
    const before = JSON.stringify(d);
    const v = playgroundDoc(d, "open", { h: true })!;
    expect(JSON.stringify(d)).toBe(before);
    const inst = v.nodes[PLAYGROUND_ID]!;
    expect(inst).toMatchObject({ type: "instance", name: "Aufgabe", parentId: "p", cornerRadius: 6, component: { componentId: "open", props: { h: true } } });
    // Titel 60 + Abstand 8 + Haken 16 + Innenabstand 16: der Haken ist sichtbar und die Instanz wächst
    expect(inst.size.x).toBe(100);
    expect(playgroundDoc(d, "open", {})!.nodes[PLAYGROUND_ID]!.size.x).toBe(76);
    expect(playgroundDoc(d, "set", {})).toBeUndefined();
  });

  it("Aufruf als React-Zeile mit abweichenden Props", () => {
    const v = playgroundDoc(doc(), "done", { t: "Milch", h: true })!;
    const code = instanceUsage(v, PLAYGROUND_ID);
    expect(code).toContain('import { Aufgabe } from "./components/Aufgabe";');
    expect(code.split("\n").at(-1)).toBe('<Aufgabe status="Erledigt" titel="Milch" haken />');
    expect(instanceUsage(playgroundDoc(doc(), "open", {})!, PLAYGROUND_ID).split("\n").at(-1)).toBe("<Aufgabe />");
  });
});
