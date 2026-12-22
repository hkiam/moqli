import { describe, expect, it } from "vitest";
import { applyPlan, planOps, adaptiveChanges, adaptiveDocument, adaptiveOptions, adaptiveTarget, buildChildIndex, overlayFor, sizeClassFor, versionCounterparts, withImagesFrom, type MoqliDocument, type Node } from "../src/index.ts";

const base = (id: string, type: Node["type"], parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 100, y: 100 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const text = (characters: string) => ({ characters, style: { fontFamily: "Inter", fontStyle: "Regular", fontSize: 14 }, autoResize: "width-and-height" as const }) as unknown as Node["text"];

function doc(): MoqliDocument {
  const nodes: Record<string, Node> = {
    "0:0": base("0:0", "document", null),
    p: base("p", "page", "0:0"),
    set: base("set", "component-set", "p", { name: "Navigation" }),
    tab: base("tab", "component", "set", { name: "Form=Tab-Leiste", size: { x: 390, y: 80 }, position: "a" }),
    side: base("side", "component", "set", { name: "Form=Seitenleiste", size: { x: 280, y: 800 }, position: "b" }),
    rail: base("rail", "component", "set", { name: "Form=Rail", size: { x: 80, y: 800 }, position: "c" }),
    phone: base("phone", "frame", "p", { name: "Start", size: { x: 393, y: 852 }, versionGroup: "g1" }),
    nav: base("nav", "instance", "phone", { name: "Navigation", component: { componentId: "tab", overrides: [] }, size: { x: 390, y: 80 }, adaptive: { compact: "tab", regular: "side", wide: "rail" } }),
    title: base("title", "text", "phone", { name: "Titel", text: text("Hallo") }),
    tablet: base("tablet", "frame", "p", { name: "Start iPad", size: { x: 1024, y: 768 }, versionGroup: "g1" }),
    title2: base("title2", "text", "tablet", { name: "Titel", text: text("Hallo"), size: { x: 300, y: 40 } }),
  };
  return { modelVersion: 1, name: "", rootId: "0:0", paths: {}, assets: {}, variables: {}, variableCollections: {}, nodes };
}

describe("Größenklassen", () => {
  it("Klasse aus der Breite, Ersatz bei fehlender Klasse", () => {
    expect([320, 599, 600, 1023, 1024, 1920].map(sizeClassFor)).toEqual(["compact", "compact", "regular", "regular", "wide", "wide"]);
    expect(adaptiveTarget({ compact: "a", wide: "c" }, "regular")).toBe("a");
    expect(adaptiveTarget({ wide: "c" }, "compact")).toBe("c");
  });

  it("Instanz tauscht die Variante mit der Breite ihres Bildschirms", () => {
    const d = doc();
    expect(adaptiveChanges(d)).toEqual({});
    d.nodes.phone = { ...d.nodes.phone!, size: { x: 834, y: 1194 } };
    const ch = adaptiveChanges(d);
    expect(ch.nav?.component?.componentId).toBe("side");
    expect(ch.nav?.size).toEqual({ x: 280, y: 800 });
    // Mehrbreiten-Ansicht: andere Breite, ohne das Dokument zu ändern
    expect(adaptiveDocument(doc(), "phone", 1440).nodes.nav!.component!.componentId).toBe("rail");
    expect(adaptiveOptions(d, "nav").map((o) => o.name)).toEqual(["Form=Tab-Leiste", "Form=Seitenleiste", "Form=Rail"]);
  });
});

describe("Gerätefassungen", () => {
  it("Gegenstücke über Namenspfade, Bilder übernehmen", () => {
    const d = doc();
    expect(versionCounterparts(d, "title", buildChildIndex(d)).map((n) => n.id)).toEqual(["title2"]);
    expect(versionCounterparts(d, "nav", buildChildIndex(d))).toEqual([]);
    const img = { type: "image", imageHash: "h2", scaleMode: "fill", opacity: 1, visible: true } as unknown as NonNullable<Node["fills"]>[number];
    const solid = { type: "solid", color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true } as unknown as NonNullable<Node["fills"]>[number];
    const target = { ...d.nodes.title2!, fills: [solid, { ...img, imageHash: "h1" } as typeof img] };
    expect(withImagesFrom(target, { ...d.nodes.title!, fills: [img] })).toEqual([solid, img]);
    expect(withImagesFrom(target, { ...d.nodes.title!, fills: [{ ...img, imageHash: "h1" } as typeof img] })).toBeUndefined();
  });
});

describe("Befehlssprache", () => {
  it("adaptive per Variantenname, versionGroup", () => {
    const d = doc();
    let k = 0;
    const plan = planOps(d, [{ op: "update", id: "nav", props: { adaptive: { compact: "Tab-Leiste", wide: "Form=Rail" } } }, { op: "update", id: "tablet", props: { versionGroup: null } }], { newId: () => `x${++k}` });
    const d2 = applyPlan(d, plan);
    expect(d2.nodes.nav!.adaptive).toEqual({ compact: "tab", wide: "rail" });
    // auf dem iPad-Bildschirm gleich die passende Variante
    const d3 = applyPlan(d2, planOps(d2, [{ op: "update", id: "phone", props: { width: 1200 } }, { op: "update", id: "nav", props: { adaptive: { compact: "Tab-Leiste", wide: "Rail" } } }], { newId: () => `z${++k}` }));
    expect(d3.nodes.nav!.component!.componentId).toBe("rail");
    expect(d2.nodes.tablet!.versionGroup).toBeUndefined();
    expect(() => planOps(d, [{ op: "update", id: "nav", props: { adaptive: { wide: "Gibtsnicht" } } }], { newId: () => "y" })).toThrow(/nicht im Set/);
  });
});

describe("Overlays je Größenklasse", () => {
  const withOverlays = () => {
    const d = doc();
    d.nodes.sheet = base("sheet", "frame", "p", { name: "Filter iPhone", size: { x: 393, y: 500 }, versionGroup: "f" });
    d.nodes.pop = base("pop", "frame", "p", { name: "Filter iPad", size: { x: 320, y: 400 } });
    d.nodes.popTwin = base("popTwin", "frame", "p", { name: "Filter iPad (Fassung)", size: { x: 820, y: 400 }, versionGroup: "f" });
    return d;
  };

  it("wählt Frame und Sheet nach der Bildschirmbreite", () => {
    const d = withOverlays();
    const a = { target: "sheet", adaptive: { compact: "sheet", regular: "pop" }, sheet: { detents: [0.5] }, sheetOn: ["compact" as const] };
    expect(overlayFor(d, a, 393)).toMatchObject({ target: "sheet", sheet: { detents: [0.5] }, sizeClass: "compact" });
    expect(overlayFor(d, a, 834)).toMatchObject({ target: "pop", sheet: undefined, sizeClass: "regular" });
    expect(overlayFor(d, a, 1440).target).toBe("pop"); // fehlende Klasse: nächstkleinere
    // ohne adaptive: Gerätefassung des Ziels in derselben Klasse
    expect(overlayFor(d, { target: "sheet" }, 834).target).toBe("popTwin");
    expect(overlayFor(d, { target: "sheet" }, 393).target).toBe("sheet");
  });

  it("Befehle: overlayBySize, Sheet nur auf dem Telefon, Overlay-Einstellungen am Frame", () => {
    const d = withOverlays();
    let n = 0;
    const plan = planOps(d, [
      { op: "update", id: "title", props: { interactions: [{ overlay: "sheet", overlayBySize: { regular: "pop" }, sheet: { on: ["compact"] } }] } },
      { op: "update", id: "pop", props: { overlaySettings: { position: "manual", offset: { x: 0, y: 8 }, background: null, closeOnOutside: true } } },
    ], { newId: () => `n${++n}` });
    const after = applyPlan(d, plan);
    expect(after.nodes.title!.prototype!.interactions![0]!.actions[0]).toEqual({ type: "overlay", target: "sheet", adaptive: { regular: "pop" }, sheet: { detents: [0.5, 0.95] }, sheetOn: ["compact"] });
    expect(after.nodes.pop!.prototype!.overlay).toEqual({ position: "manual", offset: { x: 0, y: 8 }, background: null, closeOnOutside: true });
    expect(() => planOps(d, [{ op: "update", id: "title", props: { interactions: [{ overlay: "sheet", overlayBySize: { huge: "pop" } as never }] } }], { newId: () => "x" })).toThrow(/Größenklasse huge/);
  });
});
