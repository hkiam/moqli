/**
 * Treue-Prüfstand (docs/03, Abschnitt 4).
 *
 *   npm run fidelity -- [dateien.fig …] [--refs ordner] [--max-diff 5] [--out out/fidelity]
 *
 * Referenzen:
 *  1. Vorschaubild aus jeder .fig (thumbnail.png + meta.render_coordinates) – immer vorhanden, aber klein.
 *  2. Optional: hochaufgelöste Exporte aus dem Moqli-Figma-Plugin in `--refs/<dateiname>/<knoten-id>.png`
 *     (Doppelpunkt der ID durch "-" ersetzt). Der Maßstab ergibt sich aus Bildbreite / Knotenbreite.
 *
 * Ergebnis: HTML-Bericht mit Referenz, Moqli-Render und Differenzbild sowie summary.json.
 * Exit-Code 1, wenn eine Abweichung über --max-diff (Prozent) liegt.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { parseArgs } from "node:util";
import pixelmatch from "pixelmatch";
import { PNG } from "pngjs";
import { importDecoded, decodeFig } from "@moqli/io-figma";
import { createContext, renderToPng, type Bounds } from "@moqli/render";
import { loadCanvasKit } from "@moqli/render/node";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { refs: { type: "string" }, "max-diff": { type: "string", default: "100" }, out: { type: "string", default: "out/fidelity" } },
});

const defaults = ["corpus", "testdata"].filter(existsSync).flatMap((d) => readdirSync(d).filter((f) => f.endsWith(".fig")).map((f) => join(d, f)));
const files = positionals.length ? positionals : defaults;
if (!files.length) { console.error("Keine .fig-Dateien gefunden (corpus/, testdata/)"); process.exit(1); }
const outDir = values.out!;
mkdirSync(outDir, { recursive: true });
const maxDiff = Number(values["max-diff"]);

interface Case { file: string; label: string; reference: string; actual: string; diff: string; width: number; height: number; diffPercent: number }
const cases: Case[] = [];

/** Transparente Bereiche auf Weiß verrechnen, damit Referenzen mit und ohne Hintergrund vergleichbar sind. */
function overWhite(png: PNG): PNG {
  const d = png.data;
  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3]! / 255;
    d[i] = Math.round(d[i]! * a + 255 * (1 - a)); d[i + 1] = Math.round(d[i + 1]! * a + 255 * (1 - a)); d[i + 2] = Math.round(d[i + 2]! * a + 255 * (1 - a)); d[i + 3] = 255;
  }
  return png;
}

function compare(refPng: Uint8Array, actualPng: Uint8Array): { diffPercent: number; diff: Buffer; width: number; height: number } {
  const ref = overWhite(PNG.sync.read(Buffer.from(refPng)));
  let act: PNG = overWhite(PNG.sync.read(Buffer.from(actualPng)));
  if (act.width !== ref.width || act.height !== ref.height) {
    // Rundungsunterschiede von 1 px ausgleichen: auf Referenzgröße zuschneiden/auffüllen
    const fixed = new PNG({ width: ref.width, height: ref.height });
    fixed.data.fill(255);
    PNG.bitblt(act, fixed, 0, 0, Math.min(act.width, ref.width), Math.min(act.height, ref.height), 0, 0);
    act = fixed;
  }
  const diff = new PNG({ width: ref.width, height: ref.height });
  const bad = pixelmatch(ref.data, act.data, diff.data, ref.width, ref.height, { threshold: 0.15, includeAA: false });
  return { diffPercent: (100 * bad) / (ref.width * ref.height), diff: PNG.sync.write(diff), width: ref.width, height: ref.height };
}

const ck = await loadCanvasKit();
const slug = (s: string) => s.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").slice(0, 50);

for (const file of files) {
  const bytes = readFileSync(file);
  const decoded = decodeFig(bytes);
  const { document, images, report } = importDecoded(decoded);
  const ctx = createContext(ck, document, images);
  const archive = decoded.archive;
  const name = slug(basename(file, ".fig"));

  // 1) Vorschaubild
  const rc = (archive.meta?.["client_meta"] as { render_coordinates?: Bounds } | undefined)?.render_coordinates;
  if (archive.thumbnail && rc) {
    const thumb = PNG.sync.read(Buffer.from(archive.thumbnail));
    const scale = thumb.width / rc.width;
    // Welche Seite das Vorschaubild zeigt, steht nicht in der Datei → beste Übereinstimmung wählen.
    let best: (Case & { png: Uint8Array; diffBuf: Buffer }) | undefined;
    for (const page of report.pages.filter((p) => !p.internal && p.nodeCount > 0)) {
      // Figma rendert Vorschaubilder ohne Seitenhintergrund. Achtung: Das Vorschaubild kann veraltet sein.
      const png = renderToPng(ctx, { pageId: page.id, region: rc, scale, background: null });
      const r = compare(archive.thumbnail, png);
      if (!best || r.diffPercent < best.diffPercent) {
        best = { file, label: `Vorschaubild (Seite „${page.name}“, kann veraltet sein)`, reference: "", actual: "", diff: "", width: r.width, height: r.height, diffPercent: r.diffPercent, png, diffBuf: r.diff };
      }
    }
    if (best) {
      const base = join(outDir, `${name}-thumb`);
      writeFileSync(`${base}-ref.png`, archive.thumbnail);
      writeFileSync(`${base}-moqli.png`, best.png);
      writeFileSync(`${base}-diff.png`, best.diffBuf);
      cases.push({ ...best, reference: `${basename(base)}-ref.png`, actual: `${basename(base)}-moqli.png`, diff: `${basename(base)}-diff.png` });
    }
  }

  // 2) Plugin-Referenzen
  const refRoot = values.refs ?? "tools/fidelity/refs";
  const refDir = join(refRoot, basename(file, ".fig"));
  if (existsSync(refDir)) {
    for (const f of readdirSync(refDir).filter((x) => x.endsWith(".png"))) {
      const nodeId = basename(f, ".png").replace("-", ":");
      const node = document.nodes[nodeId];
      if (!node) { console.warn(`Referenz ${f}: Knoten ${nodeId} nicht im Dokument`); continue; }
      const refPng = readFileSync(join(refDir, f));
      const scale = PNG.sync.read(refPng).width / node.size.x;
      let page = node.parentId; while (page && document.nodes[page]?.type !== "page") page = document.nodes[page]?.parentId ?? null;
      const png = renderToPng(ctx, { pageId: page!, nodeId, region: { x: 0, y: 0, width: node.size.x, height: node.size.y }, scale, background: null });
      const r = compare(refPng, png);
      const base = join(outDir, `${name}-${slug(nodeId)}`);
      writeFileSync(`${base}-ref.png`, refPng); writeFileSync(`${base}-moqli.png`, png); writeFileSync(`${base}-diff.png`, r.diff);
      cases.push({ file, label: `${node.name} (${nodeId})`, reference: `${basename(base)}-ref.png`, actual: `${basename(base)}-moqli.png`, diff: `${basename(base)}-diff.png`, width: r.width, height: r.height, diffPercent: r.diffPercent });
    }
  }
  console.log(`${file}: ${report.nodeCount} Knoten, nicht unterstützt: ${JSON.stringify(ctx.stats.unsupported)}`);
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const html = `<!doctype html><html lang="de"><meta charset="utf-8"><title>Moqli Treue-Bericht</title>
<style>body{font:14px system-ui;margin:24px;background:#f6f6f6;color:#222}section{background:#fff;border-radius:8px;padding:16px;margin:16px 0}
.row{display:grid;grid-template-columns:repeat(3,1fr);gap:12px}figure{margin:0}img{max-width:100%;border:1px solid #ddd;image-rendering:pixelated}
.ok{color:#137333}.bad{color:#c5221f}</style>
<h1>Moqli Treue-Bericht</h1><p>${new Date().toLocaleString("de-DE")} · Schwelle ${maxDiff} %</p>
${cases.map((c) => `<section><h2>${esc(basename(c.file))} – ${esc(c.label)}</h2>
<p class="${c.diffPercent <= maxDiff ? "ok" : "bad"}">Abweichung: ${c.diffPercent.toFixed(2)} % der Pixel (${c.width}×${c.height})</p>
<div class="row"><figure><img src="${c.reference}"><figcaption>Figma</figcaption></figure><figure><img src="${c.actual}"><figcaption>Moqli</figcaption></figure><figure><img src="${c.diff}"><figcaption>Differenz</figcaption></figure></div></section>`).join("")}
</html>`;
writeFileSync(join(outDir, "index.html"), html);
writeFileSync(join(outDir, "summary.json"), JSON.stringify(cases.map(({ file, label, diffPercent, width, height }) => ({ file, label, diffPercent: +diffPercent.toFixed(3), width, height })), null, 2));

for (const c of cases) console.log(`${c.diffPercent <= maxDiff ? "✓" : "✗"} ${c.diffPercent.toFixed(2).padStart(6)} %  ${basename(c.file)} – ${c.label}`);
console.log(`Bericht: ${join(outDir, "index.html")}`);
process.exit(cases.some((c) => c.diffPercent > maxDiff) ? 1 : 0);
