import { describe, expect, it } from "vitest";
import { buildChildIndex, findPluginNodes, normalizeOrigin, parseManifest, pluginCsp, pluginNode, withPluginData, type MoqliDocument, type Node } from "../src/index.ts";

const node = (id: string, parentId: string | null, type: Node["type"], name: string, position: string, extra: Partial<Node> = {}): Node => ({
  id, parentId, type, name, position, visible: true, locked: false, opacity: 1, blendMode: "normal", transform: [1, 0, 0, 1, 10, 20], size: { x: 100, y: 50 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
} as Node);
const doc: MoqliDocument = {
  modelVersion: 1, name: "T", rootId: "0", paths: {}, variables: {}, variableCollections: {}, assets: {},
  nodes: {
    "0": node("0", null, "document", "T", "a"),
    p: node("p", "0", "page", "Seite", "a"),
    f: node("f", "p", "frame", "Karte", "a", { fills: [{ type: "solid", color: { r: 1, g: 0, b: 0, a: 0.5 }, opacity: 1, visible: true, blendMode: "normal" } as never] }),
    t: node("t", "f", "text", "Titel", "a", { text: { characters: "Hallo" } as never }),
    r: node("r", "f", "rectangle", "Karte Hintergrund", "b"),
  },
};

describe("Plugin-Manifest", () => {
  it("prüft Pflichtfelder, Rechte, Netzwerk und Menü", () => {
    const ok = parseManifest({ id: "de.firma.test", name: " Test ", permissions: ["write", "write"], network: ["https://api.example.com/x"], menu: [{ name: "Los", command: "go" }], unbekannt: 1 });
    expect(ok.errors).toEqual([]);
    expect(ok.manifest).toEqual({ id: "de.firma.test", name: "Test", api: 1, permissions: ["write"], network: ["https://api.example.com"], menu: [{ name: "Los", command: "go" }] });
    const bad = parseManifest({ id: "Groß", permissions: ["root"], network: ["http://example.com"], api: 9, menu: [{ name: "x" }] });
    expect(bad.manifest).toBeUndefined();
    expect(bad.errors.join(" ")).toMatch(/„id“ darf nur/);
    expect(bad.errors.join(" ")).toMatch(/„name“ fehlt/);
    expect(bad.errors.join(" ")).toMatch(/Unbekanntes Recht „root“/);
    expect(bad.errors.join(" ")).toMatch(/keine Herkunft/);
    expect(bad.errors.join(" ")).toMatch(/braucht API 9/);
    expect(parseManifest("x").errors).toEqual(["Das Manifest ist kein JSON-Objekt"]);
  });

  it("Herkünfte: nur https, http für localhost", () => {
    expect(normalizeOrigin("https://a.example.com/pfad?q")).toBe("https://a.example.com");
    expect(normalizeOrigin("http://localhost:3000/x")).toBe("http://localhost:3000");
    expect(normalizeOrigin("http://a.example.com")).toBeUndefined();
    expect(normalizeOrigin("https://u:p@a.example.com")).toBeUndefined();
    expect(normalizeOrigin("kein url")).toBeUndefined();
  });

  it("CSP: ohne Netzwerk alles gesperrt, sonst nur die erlaubten Herkünfte", () => {
    expect(pluginCsp({ id: "a.b", name: "x", api: 1 })).toContain("connect-src 'none'");
    const csp = pluginCsp({ id: "a.b", name: "x", api: 1, network: ["https://api.example.com"] });
    expect(csp).toContain("connect-src https://api.example.com");
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("form-action 'none'");
  });
});

describe("Sicht des Plugins", () => {
  const children = buildChildIndex(doc);
  it("Ebene als schlichtes Objekt mit Hex-Farben, Kindern und Text", () => {
    const f = pluginNode(doc.nodes["f"]!, children);
    expect(f).toMatchObject({ id: "f", type: "frame", name: "Karte", parentId: "p", x: 10, y: 20, width: 100, height: 50, rotation: 0, children: ["t", "r"] });
    expect(f.fills[0]).toEqual({ type: "solid", visible: true, opacity: 1, color: "#ff000080" });
    expect(pluginNode(doc.nodes["t"]!, children).text).toBe("Hallo");
  });

  it("Suche nach Typ und Name, begrenzt", () => {
    expect(findPluginNodes(doc, children, "p", { name: "karte" }).map((n) => n.id)).toEqual(["f", "r"]);
    expect(findPluginNodes(doc, children, "p", { type: ["text", "rectangle"] }).map((n) => n.id)).toEqual(["t", "r"]);
    expect(findPluginNodes(doc, children, "p", { limit: 1 })).toHaveLength(1);
  });

  it("Plugin-Daten getrennt je Plugin, mit Größengrenze", () => {
    const n = doc.nodes["f"]!;
    const a = withPluginData(n, "a.b", "k", "1");
    expect(a).toEqual({ "a.b": { k: "1" } });
    const both = withPluginData({ ...n, pluginData: a }, "c.d", "x", "2");
    expect(pluginNode({ ...n, pluginData: both }, children, "a.b").pluginData).toEqual({ k: "1" });
    expect(withPluginData({ ...n, pluginData: a }, "a.b", "k", undefined)).toBeUndefined();
    expect(() => withPluginData(n, "a.b", "k", "x".repeat(200_000))).toThrow(/zu groß/);
  });
});
