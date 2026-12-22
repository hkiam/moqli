import { describe, expect, it } from "vitest";
import type { MoqliDocument, Node } from "@moqli/model";
import { buildReactNativeProject, buildReactProject, findAppIcon } from "../src/index.ts";

const node = (id: string, type: Node["type"], parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 100, y: 40 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const col = { direction: "vertical" as const, spacing: 8, padding: { top: 16, right: 16, bottom: 16, left: 16 }, primaryAlign: "start" as const, counterAlign: "start" as const, primarySizing: "fixed" as const, counterSizing: "fixed" as const, wrap: false };
const white = { type: "solid" as const, color: { r: 0.95, g: 0.95, b: 0.97, a: 1 }, opacity: 1, visible: true, blendMode: "normal" as const };

const doc = (): MoqliDocument => ({
  modelVersion: 1, name: "T", rootId: "d", paths: {}, assets: {}, variables: {}, variableCollections: {}, styles: {},
  nodes: {
    d: node("d", "document", null, "!"), p: node("p", "page", "d", "a"),
    home: node("home", "frame", "p", "a", { name: "Start", size: { x: 393, y: 852 }, fills: [white], autoLayout: col, device: { profile: "iphone-16", safePadding: true, statusBar: "light" } }),
    t: node("t", "rectangle", "home", "a", { size: { x: 100, y: 20 } }),
    long: node("long", "frame", "p", "b", { name: "Liste", size: { x: 393, y: 1600 }, device: { profile: "iphone-16" } }),
    icon: node("icon", "frame", "p", "c", { name: "App-Icon", size: { x: 1024, y: 1024 } }),
  },
} as unknown as MoqliDocument);

describe("React-Export als installierbare App", () => {
  it("Manifest, Icon, Service Worker, viewport-fit und Gerätedaten je Bildschirm", () => {
    const p = buildReactProject(doc(), { pageId: "p", name: "Meine App" });
    expect(p.screens.map((s) => s.name)).toEqual(["Start", "Liste"]);
    const manifest = JSON.parse(p.files["public/manifest.webmanifest"]!);
    expect(manifest).toMatchObject({ name: "Meine App", short_name: "Meine App", display: "standalone", background_color: "#f2f2f7" });
    expect(manifest.icons[0].src).toBe("icons/icon.svg");
    expect(p.files["public/icons/icon.svg"]).toContain(">M</text>");
    expect(p.files["public/sw.js"]).toContain("caches.open");
    expect(p.files["index.html"]).toContain("viewport-fit=cover");
    expect(p.files["index.html"]).toContain('rel="manifest"');
    expect(p.files["index.html"]).toContain("black-translucent");
    expect(p.files["src/main.tsx"]).toContain("serviceWorker");
    const data = JSON.parse(p.files["src/prototype.json"]!);
    expect(data.screens.home.device).toEqual({ group: "phone", fit: "screen", safe: { top: 59, right: 0, bottom: 34, left: 0 } });
    expect(data.screens.long.device.fit).toBe("scroll");
    expect(p.generated).toContain("public/manifest.webmanifest");
    // Safe Area als Innenabstand
    expect(p.files["src/screens/generated/Start.module.css"]).toContain("max(16px, var(--moqli-safe-top, env(safe-area-inset-top, 0px)))");
  });

  it("Frames in Sections sind eigene Bildschirme (React und nativ)", () => {
    const d = doc();
    d.nodes["sec"] = node("sec", "section", "p", "d", { name: "Variante B", size: { x: 900, y: 900 } });
    d.nodes["sub"] = node("sub", "section", "sec", "a", { name: "Unterabschnitt" });
    d.nodes["b1"] = node("b1", "frame", "sec", "b", { name: "Detail", size: { x: 393, y: 852 } });
    d.nodes["b2"] = node("b2", "frame", "sub", "a", { name: "Bearbeiten", size: { x: 393, y: 852 } });
    d.nodes["hid"] = node("hid", "section", "p", "e", { visible: false });
    d.nodes["b3"] = node("b3", "frame", "hid", "a", { name: "Versteckt" });
    expect(buildReactProject(d, { pageId: "p" }).screens.map((s) => s.name)).toEqual(["Start", "Liste", "Bearbeiten", "Detail"]);
    expect(buildReactNativeProject(d, { pageId: "p" }).screens.map((s) => s.name)).toEqual(["Start", "Liste", "Bearbeiten", "Detail"]);
  });

  it("App-Icon als PNG", () => {
    expect(findAppIcon(doc())?.id).toBe("icon");
    const p = buildReactProject(doc(), { pageId: "p", appIconPng: true });
    expect(JSON.parse(p.files["public/manifest.webmanifest"]!).icons.map((i: { src: string }) => i.src)).toContain("icons/icon-512.png");
    expect(p.files["public/icons/icon.svg"]).toBeUndefined();
    expect(p.generated).toContain("public/icons/apple-touch-icon.png");
  });
});
