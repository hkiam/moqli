import { describe, expect, it } from "vitest";
import type { MoqliDocument, Node, PaintMedia } from "@moqli/model";
import { assetExt } from "@moqli/model";
import { buildReactProject, generateReact } from "../src/index.ts";

const node = (id: string, type: Node["type"], parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 100, y: 40 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const img = (imageHash: string, media?: PaintMedia) => ({ type: "image" as const, imageHash, scaleMode: "fill" as const, opacity: 1, visible: true, blendMode: "normal" as const, ...(media ? { media } : {}) });

const doc = (): MoqliDocument => ({
  modelVersion: 1, name: "T", rootId: "d", paths: {}, variables: {}, variableCollections: {}, styles: {},
  assets: { aa11: { mime: "image/png" }, bb22: { mime: "video/mp4" }, cc33: { mime: "image/png" }, dd44: { mime: "application/json" } },
  nodes: {
    d: node("d", "document", null, "!"), p: node("p", "page", "d", "a"),
    home: node("home", "frame", "p", "a", { name: "Start", size: { x: 393, y: 852 } }),
    clip: node("clip", "rectangle", "home", "a", { name: "Clip", size: { x: 300, y: 200 }, fills: [img("aa11", { kind: "video", hash: "bb22", loop: false, speed: 2 })] }),
    anim: node("anim", "rectangle", "home", "b", { name: "Anim", size: { x: 120, y: 120 }, fills: [img("cc33", { kind: "lottie", hash: "dd44", muted: false })] }),
  },
} as unknown as MoqliDocument);

describe("Bewegtbilder im Code-Export", () => {
  it("Video als <video> mit Poster, Lottie über MoqliLottie mit lottie-web", () => {
    const d = doc();
    const p = buildReactProject(d, { pageId: "p", name: "App", imageExt: (h) => assetExt(d.assets[h]?.mime) });
    const tsx = p.files["src/screens/generated/Start.tsx"]!;
    expect(tsx).toContain('<video src="/assets/bb22.mp4" poster="/assets/aa11.png" autoPlay muted playsInline');
    expect(tsx).not.toContain(" loop ");
    expect(tsx).toContain("v.playbackRate = 2");
    expect(tsx).toContain('<MoqliLottie src="/assets/dd44.json" fit="cover"');
    expect(tsx).toContain('import { MoqliLottie } from "../../moqli/Lottie";');
    expect(p.files["src/moqli/Lottie.tsx"]).toContain('import lottie from "lottie-web"');
    expect(JSON.parse(p.files["package.json"]!).dependencies["lottie-web"]).toMatch(/^\^5\./);
    // Video und Lottie werden mitgeliefert, Standbild bleibt Hintergrund
    expect(Object.values(p.assets)).toEqual(expect.arrayContaining(["public/assets/bb22.mp4", "public/assets/dd44.json", "public/assets/aa11.png"]));
    const css = p.files["src/screens/generated/Start.module.css"]!;
    expect(css).toContain("url(/assets/aa11.png)");
    expect(css).toContain("overflow: hidden");
  });

  it("ohne Lottie kein lottie-web; einzelne Komponente zeigt bei Lottie nur das Standbild", () => {
    const d = doc();
    delete d.nodes["anim"];
    const p = buildReactProject(d, { pageId: "p", name: "App" });
    expect(p.files["src/moqli/Lottie.tsx"]).toBeUndefined();
    expect(JSON.parse(p.files["package.json"]!).dependencies["lottie-web"]).toBeUndefined();
    const single = generateReact(doc(), "home", { styling: "css", instances: "inline" });
    expect(single).toContain("<video ");
    expect(single).not.toContain("MoqliLottie");
  });
});
