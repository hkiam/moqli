/**
 * Korpus-Bericht: schickt jede .fig-Datei durch die ganze Kette und misst, wo Moqli steht.
 *
 *   npm run corpus -- [dateien.fig …] [--out out/corpus]
 *
 * Je Datei: Import (Zeit, Knoten, Komponenten, Variablen, fehlende Bilder, nicht abgebildete Felder),
 * Schriften (welche fehlen auf dem Server → Ersatzschrift beim Bearbeiten), Rendern aller Frames,
 * Live-Dokument (CRDT hin und zurück), Nachrechnen von Auto Layout und Textsatz gegen Figmas gespeichertes
 * Ergebnis (= Treue beim Bearbeiten), Code (React, SVG), Prüfungen (Barrierefreiheit, Lint), Breakpoints und
 * Export nach Figma (nachgebaute Plugin-API). Ergebnis: summary.json und report.md.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { decodeFig, importDecoded } from "@moqli/io-figma";
import { breakpointDocument, buildChildIndex, fromYDoc, reflow, resolveTree, toYDoc, type MoqliDocument, type Node } from "@moqli/model";
import { buildFigmaBundle, checkAccessibility, exportSvg, generateReact, lintDocument } from "@moqli/io-code";
import { FontLibrary, layoutText } from "@moqli/text";
import { createContext, renderToPng } from "@moqli/render";
import { loadCanvasKit } from "@moqli/render/node";
// Plugin-Teile dynamisch laden: sie brauchen Figmas Plugin-Typen, die hier nicht eingebunden sind
const plugin = (p: string) => import(new URL(`../../../apps/figma-plugin/${p}`, import.meta.url).href);

const { values, positionals } = parseArgs({ allowPositionals: true, options: { out: { type: "string", default: "out/corpus" }, frames: { type: "string", default: "60" } } });
const files = positionals.length ? positionals : ["testdata", "corpus"].filter(existsSync).flatMap((d) => readdirSync(d).filter((f) => f.endsWith(".fig")).map((f) => join(d, f)));
const outDir = values.out!;
mkdirSync(outDir, { recursive: true });
const MAX_FRAMES = Number(values.frames);

// Schriften wie auf dem Server mitgeliefert (Inter, Roboto)
const require = createRequire(import.meta.url);
const fonts = new FontLibrary("Inter");
const WEIGHT: Record<string, number> = { Thin: 100, ExtraLight: 200, Light: 300, Regular: 400, Medium: 500, SemiBold: 600, Bold: 700, ExtraBold: 800, Black: 900 };
for (const pkg of ["@expo-google-fonts/inter", "@expo-google-fonts/roboto"]) {
  let dir: string;
  try { dir = dirname(require.resolve(`${pkg}/package.json`)); } catch { continue; }
  for (const sub of readdirSync(dir)) {
    const m = /^(\d00)([A-Za-z]+)(_Italic)?$/.exec(sub);
    const f = m && readdirSync(join(dir, sub)).find((x) => x.endsWith(".ttf"));
    if (m && f) fonts.add(readFileSync(join(dir, sub, f)), { weight: WEIGHT[m[2]!] ?? Number(m[1]), italic: !!m[3] });
  }
}

const ck = await loadCanvasKit();
const time = <T>(fn: () => T): [T, number] => { const t = performance.now(); const r = fn(); return [r, Math.round(performance.now() - t)]; };
const pct = (a: number, b: number): number | null => (b ? Math.round((1000 * a) / b) / 10 : null);
const errMsg = (e: unknown) => String((e as Error).message ?? e).slice(0, 140);
const count = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
const top = (m: Map<string, number>, n = 6) => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `${k} (${v})`);

const results: Record<string, unknown>[] = [];

for (const file of files) {
  const name = basename(file, ".fig");
  console.log(`\n▶ ${name}`);
  const bytes = readFileSync(file);
  const r: Record<string, unknown> = { file: name, mb: Math.round(bytes.length / 1e5) / 10 };

  // ---- Import
  const [{ document: doc, images, report }, importMs] = time(() => importDecoded(decodeFig(bytes)));
  const children = buildChildIndex(doc);
  const nodes = Object.values(doc.nodes);
  const byType = new Map<string, number>();
  for (const n of nodes) count(byType, n.type);
  const pages = report.pages.filter((p) => !p.internal);
  r["import"] = {
    ms: importMs, nodes: nodes.length, pages: pages.length, components: byType.get("component") ?? 0, instances: byType.get("instance") ?? 0,
    texts: byType.get("text") ?? 0, variables: report.variables, styles: report.styles?.count ?? 0, imagesReferenced: report.images.referenced,
    imagesMissing: report.images.missing.length, externalComponents: report.externalComponents.length, warnings: report.warnings.length,
    unmapped: Object.entries(report.unmappedFields).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => `${k} (${v})`),
  };

  console.error(`  Schriften …`);
  // ---- Schriften
  const used = report.fonts;
  const textUses = used.reduce((a, f) => a + f.uses, 0);
  const missingFonts = used.filter((f) => !fonts.resolve(f.family, f.style)?.exact);
  r["fonts"] = {
    families: [...new Set(used.map((f) => f.family))].length,
    coveredUses: pct(textUses - missingFonts.reduce((a, f) => a + f.uses, 0), textUses),
    missing: [...new Map(missingFonts.map((f) => [f.family, 0])).keys()].slice(0, 8),
  };

  // ---- Frames (oberste Ebene je Seite)
  const frames: Node[] = [];
  for (const p of pages) for (const k of children.get(p.id) ?? []) if (["frame", "component", "component-set", "section", "instance"].includes(k.type) && k.visible) frames.push(k);
  const sample = frames.length > MAX_FRAMES ? frames.filter((_, i) => i % Math.ceil(frames.length / MAX_FRAMES) === 0) : frames;
  r["frames"] = { total: frames.length, sampled: sample.length };

  console.error(`  Rendern …`);
  // ---- Rendern
  const ctx = createContext(ck, doc, images);
  let renderErr = 0;
  const [, renderMs] = time(() => {
    for (const f of sample) {
      let page = f.parentId;
      while (page && doc.nodes[page]?.type !== "page") page = doc.nodes[page]?.parentId ?? null;
      try { renderToPng(ctx, { pageId: page!, nodeId: f.id, region: { x: 0, y: 0, width: f.size.x, height: f.size.y }, scale: Math.min(1, 400 / Math.max(1, f.size.x, f.size.y)) }); }
      catch { renderErr++; }
    }
  });
  r["render"] = { ms: renderMs, errors: renderErr, unsupported: ctx.stats.unsupported };

  console.error(`  Live-Dokument …`);
  // ---- Live-Dokument (CRDT)
  const [yd, toMs] = time(() => toYDoc(doc));
  const [back, fromMs] = time(() => fromYDoc(yd));
  const diffIds = Object.keys(doc.nodes).filter((id) => JSON.stringify(doc.nodes[id]) !== JSON.stringify(back.nodes[id]));
  r["crdt"] = { ms: toMs + fromMs, identical: diffIds.length === 0, differentNodes: diffIds.length };

  console.error(`  Auto Layout …`);
  // ---- Auto Layout nachrechnen (ohne Änderung muss alles bleiben, wie Figma es gespeichert hat)
  const al = nodes.filter((n) => (n.autoLayout || n.grid) && n.type !== "instance");
  const [patches, reflowMs] = time(() => reflow(doc, al.map((n) => n.id), children));
  let moved = 0, maxDelta = 0;
  const offenders = new Map<string, number>();
  for (const [id, p] of Object.entries(patches)) {
    const n = doc.nodes[id]!;
    const d = Math.max(
      p.size ? Math.max(Math.abs(p.size.x - n.size.x), Math.abs(p.size.y - n.size.y)) : 0,
      p.transform ? Math.max(Math.abs(p.transform[4] - n.transform[4]), Math.abs(p.transform[5] - n.transform[5])) : 0,
    );
    if (d > 0.5) {
      moved++; maxDelta = Math.max(maxDelta, d);
      const par = n.parentId ? doc.nodes[n.parentId] : undefined;
      const why = [par?.grid ? "grid" : par?.autoLayout?.wrap ? "wrap" : par?.autoLayout ? `al-${par.autoLayout.primarySizing}` : "frame", n.type === "text" ? "text" : n.layoutChild?.grow ? "grow" : n.layoutChild?.alignSelf === "stretch" ? "stretch" : "fix"].join("/");
      count(offenders, why);
    }
  }
  r["autoLayout"] = { frames: al.length, ms: reflowMs, nodesInFlow: al.reduce((a, n) => a + (children.get(n.id)?.length ?? 0), 0), moved, matchPct: pct(al.reduce((a, n) => a + (children.get(n.id)?.length ?? 0), 0) - moved, al.reduce((a, n) => a + (children.get(n.id)?.length ?? 0), 0)), maxDelta: Math.round(maxDelta), causes: top(offenders) };

  console.error(`  Textsatz …`);
  // ---- Textsatz nachrechnen (nur Texte, deren Schriften mitgeliefert sind)
  const texts = nodes.filter((n) => n.type === "text" && n.text && n.derived?.text?.glyphs.length);
  let checked = 0, sameLines = 0, widthOk = 0, heightOk = 0, textErr = 0, skippedFont = 0;
  const lineErr = new Map<string, number>(), widthErr = new Map<string, number>();
  const examples: string[] = [];
  for (const n of texts.slice(0, 4000)) {
    const t = n.text!;
    const fams = [t.style, ...(t.runs ?? []).map((x) => ({ ...t.style, ...x.style }))];
    if (!fams.every((s) => fonts.resolve(s.fontFamily, s.fontStyle, s.fontWeight)?.exact)) { skippedFont++; continue; }
    try {
      const out = layoutText(fonts, t, n.size);
      const lines = (g: { y: number }[]) => new Set(g.map((x) => Math.round(x.y))).size;
      const want = n.derived!.text!;
      checked++;
      const lw = lines(want.glyphs), lg = lines(out.derived.glyphs);
      if (lw === lg) sameLines++; else count(lineErr, t.autoResize);
      // Glyphen der Reihe nach vergleichen (Lage innerhalb des Textfelds)
      const visible = (g: { pathId: string }) => !!(out.paths[g.pathId] ?? doc.paths?.[g.pathId]);
      const a = want.glyphs.filter(visible), b = out.derived.glyphs.filter(visible);
      let dev = a.length === b.length ? 0 : Infinity;
      if (dev === 0) for (let i = 0; i < a.length; i++) dev = Math.max(dev, Math.abs(a[i]!.x - b[i]!.x), Math.abs(a[i]!.y - b[i]!.y));
      if (dev <= 1) widthOk++;
      else {
        count(widthErr, `${t.autoResize}${a.length !== b.length ? " Glyphenzahl" : dev > 20 ? " >20px" : dev > 4 ? " >4px" : " >1px"}`);
        if (examples.length < 6) examples.push(`${t.autoResize} ${JSON.stringify(t.characters.slice(0, 40))} ${t.style.fontFamily} ${t.style.fontStyle} ${+t.style.fontSize.toFixed(2)}px ls=${JSON.stringify(t.style.letterSpacing)} align=${t.style.textAlign ?? ""}: Glyphen ${a.length}/${b.length}, Abw. ${dev === Infinity ? "–" : dev.toFixed(1)} px, Figma ${want.layoutSize.x.toFixed(1)}×${want.layoutSize.y.toFixed(1)}, Moqli ${out.derived.layoutSize.x.toFixed(1)}×${out.derived.layoutSize.y.toFixed(1)}, Feld ${n.size.x.toFixed(1)}`);
      }
      if (Math.abs(out.derived.layoutSize.y - want.layoutSize.y) <= Math.max(1, want.layoutSize.y * 0.02)) heightOk++;
    } catch { textErr++; }
  }
  r["text"] = { withGlyphs: texts.length, checked, skippedFont, linesMatchPct: pct(sameLines, checked), glyphsMatchPct: pct(widthOk, checked), heightMatchPct: pct(heightOk, checked), errors: textErr, lineMismatchBy: top(lineErr), glyphMismatchBy: top(widthErr), examples };

  console.error(`  Code, …`);
  // ---- Code, SVG, Barrierefreiheit, Breakpoints
  let reactErr = 0, svgErr = 0, a11yErr = 0, bpErr = 0, a11yIssues = 0, bpOk = 0;
  const reactErrs = new Map<string, number>(), svgWarn = new Map<string, number>();
  const [, codeMs] = time(() => {
    for (const f of sample) {
      const tree = resolveTree(doc, f.id, { children });
      if (!tree) continue;
      try { generateReact(doc, tree, { styling: "tailwind", instances: "component" }); } catch (e) { reactErr++; count(reactErrs, errMsg(e)); }
      try { for (const w of exportSvg(doc, tree, { images }).warnings) count(svgWarn, w.slice(0, 80)); } catch { svgErr++; }
      try { a11yIssues += checkAccessibility(doc, tree).issues.length; } catch { a11yErr++; }
      if (f.type === "frame") {
        try { if (breakpointDocument(doc, f.id, [375, 768, 1440], undefined, children)) bpOk++; } catch { bpErr++; }
      }
    }
  });
  let lintIssues = 0, lintErr = "";
  try { lintIssues = lintDocument(doc, (id) => resolveTree(doc, id, { children }), pages.map((p) => ({ id: p.id, name: p.name }))).length; } catch (e) { lintErr = errMsg(e); }
  r["code"] = { ms: codeMs, reactErrors: reactErr, reactErrorKinds: top(reactErrs, 3), svgErrors: svgErr, svgWarnings: top(svgWarn, 4), a11yErrors: a11yErr, a11yIssues, breakpointFrames: bpOk, breakpointErrors: bpErr, lintIssues, lintError: lintErr || undefined };

  console.error(`  Export nach Figma …`);
  // ---- Export nach Figma (nachgebaute Plugin-API)
  try {
    const [bundle, bMs] = time(() => buildFigmaBundle(doc as MoqliDocument, images));
    const cnt = (list: { children?: unknown[] }[]): number => list.reduce((a, x) => a + 1 + cnt((x.children ?? []) as never), 0);
    const total = bundle.pages.reduce((a, p) => a + cnt(p.nodes), 0);
    const { FakeFigma } = await plugin("test/fake-figma.ts") as { FakeFigma: new () => unknown };
    const { importBundle } = await plugin("src/importer.ts") as { importBundle: (api: unknown, b: unknown) => Promise<{ nodes: number; instances: number; warnings: string[] }> };
    const api = new FakeFigma();
    const t0 = performance.now();
    const rep = await importBundle(api, JSON.parse(JSON.stringify(bundle)));
    r["figmaExport"] = { ms: bMs + Math.round(performance.now() - t0), bundleMb: Math.round(JSON.stringify(bundle).length / 1e5) / 10, nodes: total, builtPct: pct(rep.nodes + rep.instances, total), warnings: rep.warnings.length, warningKinds: [...new Set(rep.warnings.map((w) => w.replace(/[„“"].*?[„“"]/g, "…").slice(0, 60)))].slice(0, 4) };
  } catch (e) { r["figmaExport"] = { error: errMsg(e) }; }

  results.push(r);
  console.log(JSON.stringify(r, null, 1));
}

writeFileSync(join(outDir, "summary.json"), JSON.stringify(results, null, 1));

// ---- Markdown-Bericht
const g = (r: Record<string, unknown>, path: string) => path.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], r);
const cols: [string, string][] = [
  ["MB", "mb"], ["Knoten", "import.nodes"], ["Import ms", "import.ms"], ["Bilder fehlen", "import.imagesMissing"], ["Schriften da %", "fonts.coveredUses"],
  ["Render-Fehler", "render.errors"], ["CRDT gleich", "crdt.identical"], ["AL passt %", "autoLayout.matchPct"], ["Text Zeilen %", "text.linesMatchPct"],
  ["Glyphen ±1px %", "text.glyphsMatchPct"], ["React-Fehler", "code.reactErrors"], ["Figma-Export %", "figmaExport.builtPct"],
];
const md = [
  "# Korpus-Bericht", "", `Erstellt ${new Date().toISOString()}`, "",
  `| Datei | ${cols.map((c) => c[0]).join(" | ")} |`, `|---|${cols.map(() => "---:").join("|")}|`,
  ...results.map((r) => `| ${String(r["file"]).slice(0, 40)} | ${cols.map((c) => String(g(r, c[1]) ?? "–")).join(" | ")} |`),
  "", "Details je Datei in summary.json.",
].join("\n");
writeFileSync(join(outDir, "report.md"), md);
console.log(`\n${md}`);
