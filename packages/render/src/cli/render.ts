/**
 * fig:render <datei.fig> [--page <Name|Index>] [--node <id>] [--scale 1] [--out ordner] [--all-pages]
 * Importiert eine .fig-Datei und rendert Seiten oder einzelne Knoten als PNG.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { parseArgs } from "node:util";
import { importFig } from "@moqli/io-figma";
import { createContext, pageBounds, renderToPng } from "../index.ts";
import { loadCanvasKit } from "../node.ts";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { page: { type: "string" }, node: { type: "string" }, scale: { type: "string", default: "1" }, out: { type: "string" }, "all-pages": { type: "boolean" }, "max-px": { type: "string", default: "4000" } },
});
const input = positionals[0];
if (!input) { console.error("Aufruf: fig:render <datei.fig> [--page …] [--node …] [--scale …] [--all-pages]"); process.exit(1); }
const out = values.out ?? join("out", basename(input, ".fig"), "render");
mkdirSync(out, { recursive: true });

const ck = await loadCanvasKit();
const { document, images, report } = importFig(readFileSync(input));
const ctx = createContext(ck, document, images);
const pages = report.pages.filter((p) => !p.internal);
const maxPx = Number(values["max-px"]);

const selected = values["all-pages"] ? pages
  : values.page !== undefined ? pages.filter((p, i) => p.name === values.page || String(i) === values.page)
  : values.node ? [] : pages.slice(0, 1);

const slug = (s: string) => s.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").slice(0, 60) || "x";

if (values.node) {
  const n = document.nodes[values.node];
  if (!n) throw new Error(`Knoten ${values.node} nicht gefunden`);
  let page = n.parentId; while (page && document.nodes[page]?.type !== "page") page = document.nodes[page]?.parentId ?? null;
  const t0 = performance.now();
  const png = renderToPng(ctx, { pageId: page!, nodeId: n.id, region: { x: 0, y: 0, width: n.size.x, height: n.size.y }, scale: Number(values.scale), background: null });
  const file = join(out, `node-${slug(n.id)}-${slug(n.name)}.png`);
  writeFileSync(file, png);
  console.log(`${file} (${Math.round(performance.now() - t0)} ms)`);
}

for (const p of selected) {
  const region = pageBounds(ctx, p.id);
  const scale = Math.min(Number(values.scale), maxPx / Math.max(region.width, region.height));
  const t0 = performance.now();
  ctx.stats.nodes = 0;
  const png = renderToPng(ctx, { pageId: p.id, region, scale });
  const file = join(out, `${String(pages.indexOf(p)).padStart(2, "0")}-${slug(p.name)}.png`);
  writeFileSync(file, png);
  console.log(`${file}  ${Math.round(region.width)}×${Math.round(region.height)} @${scale.toFixed(3)}  ${ctx.stats.nodes} Knoten  ${Math.round(performance.now() - t0)} ms`);
}
console.log("Nicht unterstützt:", JSON.stringify(ctx.stats.unsupported));
