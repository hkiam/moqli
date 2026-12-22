import { describe, expect, it } from "vitest";
import type { DecodedFig } from "../src/decode.ts";
import { importDecoded } from "../src/import.ts";

const g = (l: number) => ({ sessionID: 1, localID: l });
const node = (l: number, type: string, parent: number | undefined, extra: Record<string, unknown> = {}) => ({
  guid: g(l), type, name: `n${l}`, phase: "CREATED", visible: true, opacity: 1,
  ...(parent !== undefined ? { parentIndex: { guid: g(parent), position: String.fromCharCode(97 + l) } } : {}),
  size: { x: 20, y: 20 }, transform: { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 }, ...extra,
});

describe("Figma-Import: Musterfüllung", () => {
  it("übernimmt Quelle, Anordnung, Größe, Abstand und Ausrichtung", () => {
    const decoded = {
      archive: { images: new Map() },
      message: {
        nodeChanges: [
          node(0, "DOCUMENT", undefined),
          node(1, "CANVAS", 0),
          node(2, "RECTANGLE", 1, { size: { x: 8, y: 8 } }),
          node(3, "FRAME", 1, { fillPaints: [{ type: "PATTERN", sourceNodeId: g(2), patternTileType: "VERTICAL_HEXAGONAL", scale: 0.5, patternSpacing: { x: 4, y: 2 }, horizontalAlignment: "CENTER", opacity: 0.8, visible: true, blendMode: "NORMAL" }] }),
        ],
      },
    } as unknown as DecodedFig;
    const { document } = importDecoded(decoded);
    expect(document.nodes["1:3"]!.fills).toEqual([{ type: "pattern", sourceId: "1:2", tile: "hex-v", scale: 0.5, spacing: { x: 4, y: 2 }, align: "center", opacity: 0.8, visible: true, blendMode: "normal" }]);
  });
});
