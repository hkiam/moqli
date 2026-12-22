/** Kleine, von Hand gebaute Penpot-Datei (Exportformat binfile v3, Penpot 2.x) für Tests */
import { strToU8, zipSync } from "fflate";
import { PNG_1PX } from "./sketch-fixture.ts";

const F = "aaaaaaaa-0000-0000-0000-000000000001";
const P1 = "bbbbbbbb-0000-0000-0000-000000000001";
const P2 = "bbbbbbbb-0000-0000-0000-000000000002";
const ROOT = "00000000-0000-0000-0000-000000000000";
const IDENT = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };

const shape = (id: string, type: string, name: string, parentId: string, frameId: string, x: number, y: number, width: number, height: number, extra: Record<string, unknown> = {}) => ({
  id, type, name, parentId, frameId, x, y, width, height, rotation: 0, transform: IDENT, transformInverse: IDENT,
  selrect: { x, y, width, height, x1: x, y1: y, x2: x + width, y2: y + height },
  points: [{ x, y }, { x: x + width, y }, { x: x + width, y: y + height }, { x, y: y + height }],
  fills: [], strokes: [], ...extra,
});

export function buildPenpotFixture(): Uint8Array {
  const shapes1 = [
    shape(ROOT, "frame", "Root Frame", ROOT, ROOT, 0, 0, 0.01, 0.01, { shapes: ["F-1", "F-2"] }),
    shape("F-1", "frame", "Startseite", ROOT, ROOT, 100, 50, 400, 300, {
      fills: [{ fillColor: "#FFFFFF", fillOpacity: 1 }], r1: 8, r2: 8, r3: 8, r4: 8, showContent: false,
      shapes: ["R-1", "C-1", "R-ROT", "PATH-1", "T-1", "IMG-1", "G-1", "B-1", "ROW"],
      interactions: [],
    }),
    shape("R-1", "rect", "Karte", "F-1", "F-1", 120, 70, 200, 100, {
      fills: [{ fillColorGradient: { type: "linear", startX: 0, startY: 0.5, endX: 1, endY: 0.5, width: 1, stops: [{ color: "#ff0000", opacity: 1, offset: 0 }, { color: "#0000ff", opacity: 1, offset: 1 }] }, fillOpacity: 1 }],
      strokes: [{ strokeColor: "#333333", strokeOpacity: 1, strokeWidth: 2, strokeAlignment: "inner", strokeStyle: "dashed" }],
      shadow: [{ id: "s1", style: "drop-shadow", offsetX: 0, offsetY: 4, blur: 10, spread: 0, hidden: false, color: { color: "#000000", opacity: 0.25 } }],
      r1: 4, r2: 4, r3: 0, r4: 0, constraintsH: "leftright", constraintsV: "top",
    }),
    shape("C-1", "circle", "Punkt", "F-1", "F-1", 340, 70, 40, 40, { fills: [{ fillColor: "#3366E6", fillOpacity: 0.5, fillColorRefId: "COL-1", fillColorRefFile: F }] }),
    // um 90° gedreht (im Uhrzeigersinn), Mitte (440, 80)
    shape("R-ROT", "rect", "Gedreht", "F-1", "F-1", 420, 70, 40, 20, { rotation: 90, transform: { a: 0, b: 1, c: -1, d: 0, e: 0, f: 0 }, fills: [{ fillColor: "#00AA55", fillOpacity: 1 }] }),
    shape("PATH-1", "path", "Linie", "F-1", "F-1", 120, 200, 100, 50, {
      strokes: [{ strokeColor: "#000000", strokeOpacity: 1, strokeWidth: 1, strokeAlignment: "center", strokeStyle: "solid", strokeCapEnd: "round" }],
      content: [{ command: "move-to", params: { x: 120, y: 250 } }, { command: "curve-to", params: { x: 220, y: 200, c1x: 150, c1y: 200, c2x: 190, c2y: 200 } }, { command: "line-to", params: { x: 220, y: 250 } }],
    }),
    shape("T-1", "text", "Überschrift", "F-1", "F-1", 120, 270, 200, 40, {
      growType: "auto-height",
      content: { type: "root", verticalAlign: "center", children: [{ type: "paragraph-set", children: [
        { type: "paragraph", textAlign: "center", children: [
          { text: "Guten ", fontFamily: "Inter", fontId: "gfont-inter", fontWeight: "700", fontStyle: "normal", fontSize: "20", lineHeight: "1.5", letterSpacing: "0", fills: [{ fillColor: "#111111", fillOpacity: 1 }] },
          { text: "Tag", fontFamily: "Inter", fontId: "gfont-inter", fontWeight: "400", fontStyle: "italic", fontSize: "20", lineHeight: "1.5", letterSpacing: "0", fills: [{ fillColor: "#CC0000", fillOpacity: 1 }] },
        ] },
        { type: "paragraph", textAlign: "center", children: [{ text: "zweite Zeile", fontFamily: "sourcesanspro", fontWeight: "400", fontSize: "14", fills: [{ fillColor: "#111111", fillOpacity: 1 }] }] },
      ] }] },
    }),
    shape("IMG-1", "image", "Foto", "F-1", "F-1", 340, 200, 60, 60, { metadata: { id: "MED-1", width: 1, height: 1, mtype: "image/png" } }),
    shape("G-1", "group", "Maskiert", "F-1", "F-1", 420, 200, 50, 50, { maskedGroup: true, shapes: ["G-MASK", "G-CONTENT"] }),
    shape("G-MASK", "circle", "Maske", "G-1", "F-1", 420, 200, 50, 50, { fills: [{ fillColor: "#000000", fillOpacity: 1 }] }),
    shape("G-CONTENT", "rect", "Inhalt", "G-1", "F-1", 420, 200, 50, 50, { fills: [{ fillColor: "#FFCC00", fillOpacity: 1 }] }),
    shape("B-1", "bool", "Vereint", "F-1", "F-1", 120, 320, 30, 20, { boolType: "difference", fills: [{ fillColor: "#888888", fillOpacity: 1 }], shapes: ["B-A", "B-B"],
      content: [{ command: "move-to", params: { x: 120, y: 320 } }, { command: "line-to", params: { x: 150, y: 320 } }, { command: "line-to", params: { x: 150, y: 340 } }, { command: "close-path", params: {} }] }),
    shape("B-A", "rect", "A", "B-1", "F-1", 120, 320, 30, 20, {}),
    shape("B-B", "rect", "B", "B-1", "F-1", 130, 325, 10, 10, {}),
    shape("ROW", "frame", "Zeile", "F-1", "F-1", 340, 280, 150, 40, {
      layout: "flex", layoutFlexDir: "row", layoutGap: { rowGap: 0, columnGap: 8 }, layoutPadding: { p1: 4, p2: 6, p3: 4, p4: 6 },
      layoutJustifyContent: "space-between", layoutAlignItems: "center", layoutItemHSizing: "auto", layoutItemVSizing: "fix", showContent: true,
      interactions: [{ eventType: "click", actionType: "navigate", destination: "F-2", animation: { animationType: "slide", way: "in", direction: "left", duration: 400, easing: "ease" } }],
    }),
    shape("F-2", "frame", "Button", ROOT, ROOT, 600, 50, 120, 40, { mainInstance: true, componentId: "COMP-1", componentFile: F, fills: [{ fillColor: "#3366E6", fillOpacity: 1 }],
      interactions: [{ eventType: "after-delay", delay: 1500, actionType: "prev-screen" }] }),
  ];
  const zip: Record<string, Uint8Array> = {
    "manifest.json": strToU8(JSON.stringify({ type: "penpot/export-files", version: 1, generatedBy: "penpot/2.8.0", referer: "penpot", files: [{ id: F, name: "Penpot-Test", features: [] }], relations: [] }, null, 2)),
    [`files/${F}.json`]: strToU8(JSON.stringify({ id: F, name: "Penpot-Test" })),
    [`files/${F}/pages/${P1}.json`]: strToU8(JSON.stringify({ id: P1, name: "Seite 1", index: 0, options: { background: "#F0F0F5", flows: [{ id: "fl", name: "Hauptablauf", startingFrame: "F-1" }] } })),
    [`files/${F}/pages/${P2}.json`]: strToU8(JSON.stringify({ id: P2, name: "Leer", index: 1, options: {} })),
    [`files/${F}/media/MED-1.json`]: strToU8(JSON.stringify({ id: "MED-1", name: "foto", width: 1, height: 1, mtype: "image/png", mediaId: "STO-1" })),
    "objects/STO-1.json": strToU8(JSON.stringify({ id: "STO-1", size: PNG_1PX.length, contentType: "image/png", bucket: "file-media-object" })),
    "objects/STO-1.png": PNG_1PX,
    [`files/${F}/colors/COL-1.json`]: strToU8(JSON.stringify({ id: "COL-1", name: "Primär", path: "Marke", color: "#3366E6", opacity: 1 })),
    [`files/${F}/typographies/TY-1.json`]: strToU8(JSON.stringify({ id: "TY-1", name: "H1", path: "Text", fontId: "gfont-inter", fontFamily: "Inter", fontVariantId: "700", fontSize: "32", fontWeight: "700", fontStyle: "normal", lineHeight: "1.2", letterSpacing: "0", textTransform: "uppercase" })),
  };
  for (const s of shapes1) zip[`files/${F}/pages/${P1}/${s.id}.json`] = strToU8(JSON.stringify({ ...s, pageId: P1 }));
  return zipSync(zip);
}
