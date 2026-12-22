import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { importFig } from "@moqli/io-figma";
import { createContext, pageBounds, renderToPng } from "../src/index.ts";
import { loadCanvasKit } from "../src/node.ts";
import { realFigFiles } from "../../io-figma/test/helpers.ts";

const files = realFigFiles();

describe.skipIf(files.length === 0)("Rendern echter Dateien", () => {
  it("rendert die erste Seite jeder Datei als PNG ohne Fehler", async () => {
    const ck = await loadCanvasKit();
    for (const file of files) {
      const { document, images, report } = importFig(readFileSync(file));
      const ctx = createContext(ck, document, images);
      const page = report.pages.find((p) => !p.internal && p.nodeCount > 0)!;
      const region = pageBounds(ctx, page.id);
      const png = renderToPng(ctx, { pageId: page.id, region, scale: Math.min(1, 800 / Math.max(region.width, region.height)) });
      expect(Array.from(png.slice(1, 4))).toEqual([0x50, 0x4e, 0x47]);
      expect(ctx.stats.nodes).toBeGreaterThan(0);
    }
  });
});
