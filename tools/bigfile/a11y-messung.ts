/**
 * Barrierefreiheitsprüfung des Inspektors für einen sehr großen Frame (Strang AI, docs/19):
 *   node --import tsx tools/bigfile/a11y-messung.ts [--knoten 30000] [--frame 8000]
 * Vergleicht das Raster der Flächen (`LayerIndex`) mit der früheren Suche über alle Flächen (eine Zelle).
 */
import { resolveTree } from "../../packages/model/src/index.ts";
import { backdropOf, checkAccessibility, LayerIndex } from "../../packages/io-code/src/a11y.ts";
import { generateBigfile } from "./generate.ts";

const arg = (k: string, d: number) => { const i = process.argv.indexOf(k); return i > 0 ? Number(process.argv[i + 1]) : d; };
const { doc } = generateBigfile({ nodes: arg("--knoten", 30000), bigScreen: arg("--frame", 8000) });
const page = Object.values(doc.nodes).find((n) => n.type === "page" && n.name === "Spielwiese")!;
// der größte Frame der Seite (der Bildschirm mit den vielen Ebenen)
const kids = new Map<string, string[]>();
for (const n of Object.values(doc.nodes)) if (n.parentId) kids.set(n.parentId, [...(kids.get(n.parentId) ?? []), n.id]);
const count = (id: string): number => (kids.get(id) ?? []).reduce((s, k) => s + 1 + count(k), 0);
const tops = Object.values(doc.nodes).filter((n) => n.parentId === page.id);
const top = tops.length === 1 ? tops[0]! : tops.map((n) => [n, count(n.id)] as const).sort((a, b) => b[1] - a[1])[0]![0];
const tree = resolveTree(doc, top.id)!;
const run = () => { const t = performance.now(); const r = checkAccessibility(doc, tree, { backdrop: backdropOf(doc, top.id) }); return { ms: Math.round(performance.now() - t), r }; };
const mit = [run(), run(), run()];
console.log(`Frame ${top.id}: mit Raster ${mit.map((m) => m.ms).join(" / ")} ms`);
const zelle = LayerIndex.CELL;
LayerIndex.CELL = 1e12;
const ohne = run();
LayerIndex.CELL = zelle;
console.log(`ohne Raster (alle Flächen): ${ohne.ms} ms; gleiches Ergebnis: ${JSON.stringify(ohne.r) === JSON.stringify(mit[0]!.r)}`);

// Strang AL: schrittweise – längster Schritt zwischen zwei Abgaben, Gesamtzeit und gleiches Ergebnis
{
  const { accessibilitySteps } = await import("../../packages/io-code/src/a11y.ts");
  let longest = 0, steps = 0, result: unknown;
  const t0 = performance.now();
  const g = accessibilitySteps(doc, tree, { backdrop: backdropOf(doc, top.id) });
  for (;;) {
    const t = performance.now();
    const r = g.next();
    longest = Math.max(longest, performance.now() - t);
    steps++;
    if (r.done) { result = r.value; break; }
  }
  console.log(`schrittweise: ${Math.round(performance.now() - t0)} ms in ${steps} Schritten, längster ${longest.toFixed(1)} ms; gleich: ${JSON.stringify(result) === JSON.stringify(mit[0]!.r)}`);
  // weitere Prüfungen der Prüfansicht auf der Fläche (je oberstem Frame)
  const io = await import("../../packages/io-code/src/index.ts");
  for (const [name, f] of [
    ["checkTextExpansion", () => io.checkTextExpansion(tree)],
    ["checkPlatform", () => io.checkPlatform(doc, tree)],
    ["lintTree", () => io.lintTree(doc, tree, {}, io.lintContext(doc))],
  ] as const) {
    const ms = [0, 1, 2].map(() => { const t = performance.now(); f(); return Math.round(performance.now() - t); });
    console.log(`${name}: ${ms.join(" / ")} ms`);
  }
}
