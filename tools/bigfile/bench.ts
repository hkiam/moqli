/**
 * Messwerkzeug für große Dateien (docs/19, Phase 0.2).
 *
 *   node --max-old-space-size=12000 --import tsx tools/bigfile/bench.ts <eingabe> [--json <ziel.json>] [--ohne-orakel] [--ohne-ydoc]
 *
 * `--wdh <n>` wiederholt die Messung und meldet je Schritt die kürzeste Zeit (Rechnerlast verfälscht Einzelmessungen).
 *
 * Eingabe: `.moqli` (ZIP mit document.client.json.gz), `.json.gz`/`.json` (Client-Format) oder `synth:<knoten>[:<seed>]`
 * (synthetischer Testkörper, im Speicher erzeugt). Gemessen werden Größen (gz/roh, Anteile), Einlesen
 * (`JSON.parse` + `migrateDocument`), Kindindex, je Seite das Seitenpaket (Knoten, MB, ms), das Orakel (Darstellung
 * jedes obersten Knotens jeder Seite aus dem Paket == aus dem Volldokument), `toYDoc`/`fromYDoc` und das Speichern
 * im Client-Format. Ausgabe: Markdown-Tabellen auf stdout, alles zusätzlich als JSON (`--json`).
 *
 * Heap-Werte: belegter V8-Heap nach erzwungener Speicherbereinigung, Differenz vor/nach dem Schritt bei gehaltenen
 * Ergebnissen. Die Eingabe bleibt außerhalb des Repos; das Werkzeug gibt nur Kennzahlen und Seiten-IDs aus.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { gunzipSync, gzipSync } from "node:zlib";
import { strFromU8, unzipSync } from "fflate";
import * as Y from "yjs";
import {
  buildChildIndex, fromYDoc, migrateDocument, packGlyphs, pagePackage, resolveTree, toYDoc,
  type MoqliDocument, type NodeId,
} from "../../packages/model/src/index.ts";
import { clientGz, generateBigfile } from "./generate.ts";

setFlagsFromString("--expose-gc");
const gc = runInNewContext("gc") as () => void;
const heap = () => { gc(); gc(); return process.memoryUsage().heapUsed; };
const MB = (n: number) => Math.round((n / 1048576) * 10) / 10;
const ms = (t: number) => Math.round(performance.now() - t);

export interface PageResult { id: NodeId; internal: boolean; ownNodes: number; packageNodes: number; packageMb: number; ms: number; tops: number; deviations: number }
export interface BenchResult {
  input: string;
  nodes: number; pages: number; variables: number; styles: number; assets: number; paths: number; glyphRuns: number;
  size: { gzMb: number; jsonMb: number; parts: Record<string, number> };
  parse: { ms: number; heapMb: number }; migrate: { ms: number; heapMb: number }; childIndex: { ms: number; heapMb: number };
  pageList: PageResult[];
  oracle?: { tops: number; deviations: number; ms: number };
  ydoc?: { toMs: number; toHeapMb: number; updateMb: number; fromMs: number; fromHeapMb: number };
  save: { ms: number; gzMb: number };
}

/** Gepacktes Client-Dokument (gzip) aus der Eingabe */
function readInput(input: string): Uint8Array {
  const synth = /^synth:(\d+)(?::(\d+))?$/.exec(input);
  if (synth) return clientGz(generateBigfile({ nodes: Number(synth[1]), seed: Number(synth[2] ?? 1) }).doc);
  const bytes = new Uint8Array(readFileSync(input));
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    const z = unzipSync(bytes, { filter: (f) => f.name === "document.client.json.gz" });
    const gz = z["document.client.json.gz"];
    if (!gz?.length) throw new Error(".moqli ohne document.client.json.gz");
    return gz;
  }
  if (input.endsWith(".gz")) return bytes;
  return gzipSync(bytes);
}

/** Größenanteile des gepackten JSON (MB) */
function sizeParts(packed: MoqliDocument & { glyphRuns?: unknown }): Record<string, number> {
  const len = (v: unknown) => (v === undefined ? 0 : JSON.stringify(v).length);
  let nodes = 0, inst = 0, comp = 0, autoLayout = 0, fills = 0, text = 0;
  for (const n of Object.values(packed.nodes)) {
    nodes += len(n) + 1;
    inst += len(n.derived?.instance);
    comp += len(n.component);
    autoLayout += len(n.autoLayout);
    fills += len(n.fills);
    text += len(n.text) + len(n.derived?.text);
  }
  return {
    nodes: MB(nodes), "derived.instance": MB(inst), component: MB(comp), autoLayout: MB(autoLayout), fills: MB(fills), text: MB(text),
    paths: MB(len(packed.paths)), glyphRuns: MB(len(packed.glyphRuns)), variables: MB(len(packed.variables) + len(packed.variableCollections)),
    styles: MB(len(packed.styles)), assets: MB(len(packed.assets)),
  };
}

export function bench(input: string, opts: { oracle?: boolean; ydoc?: boolean; log?: (s: string) => void } = {}): BenchResult {
  const log = opts.log ?? (() => {});
  const gz = readInput(input);
  const raw = gunzipSync(gz);
  const jsonLen = raw.length;

  let text: string | undefined = raw.toString("utf8");
  const h0 = heap();
  let t = performance.now();
  const packed = JSON.parse(text) as MoqliDocument & { glyphRuns?: unknown[] };
  const parse = { ms: ms(t), heapMb: 0 };
  const hp = heap();
  parse.heapMb = MB(hp - h0); // nur die Objekte, die Zeichenkette war vorher schon da
  text = undefined;
  const h1 = heap();
  const parts = sizeParts(packed);
  log(`eingelesen: ${Object.keys(packed.nodes).length} Knoten, ${parse.ms} ms`);

  t = performance.now();
  const doc = migrateDocument(packed);
  const migrate = { ms: ms(t), heapMb: 0 };
  const h2 = heap();
  migrate.heapMb = MB(h2 - h1);

  t = performance.now();
  const ch = buildChildIndex(doc);
  const childIndex = { ms: ms(t), heapMb: MB(heap() - h2) };

  const pageNodes = ch.get(doc.rootId) ?? [];
  const own = (id: NodeId) => { let c = 0; const st = [id]; while (st.length) { const x = st.pop()!; for (const k of ch.get(x) ?? []) { c++; st.push(k.id); } } return c; };
  const pageList: PageResult[] = [];
  let tops = 0, deviations = 0, oracleMs = 0;
  for (const p of pageNodes) {
    t = performance.now();
    const pkg = pagePackage(doc, ch, [p.id]);
    const pms = ms(t);
    const pr: PageResult = { id: p.id, internal: !!p.internal, ownNodes: own(p.id), packageNodes: Object.keys(pkg.nodes).length, packageMb: MB(JSON.stringify(packGlyphs(pkg)).length), ms: pms, tops: 0, deviations: 0 };
    if (opts.oracle !== false) {
      const t2 = performance.now();
      const pch = buildChildIndex(pkg);
      for (const top of ch.get(p.id) ?? []) {
        const a = JSON.stringify(resolveTree(doc, top.id, { children: ch, includeHidden: true }));
        const b = JSON.stringify(resolveTree(pkg, top.id, { children: pch, includeHidden: true }));
        pr.tops++;
        if (a !== b) pr.deviations++;
      }
      oracleMs += ms(t2);
      tops += pr.tops; deviations += pr.deviations;
    }
    pageList.push(pr);
  }
  log(`Seitenpakete: ${pageList.length} Seiten${opts.oracle !== false ? `, Orakel ${deviations} Abweichungen bei ${tops} Knoten` : ""}`);

  let ydoc: BenchResult["ydoc"];
  if (opts.ydoc !== false) {
    const hy0 = heap();
    t = performance.now();
    const yd = toYDoc(doc);
    const toMs = ms(t);
    const hy1 = heap();
    const updateMb = MB(Y.encodeStateAsUpdate(yd).length);
    t = performance.now();
    const back = fromYDoc(yd);
    const fromMs = ms(t);
    const hy2 = heap();
    ydoc = { toMs, toHeapMb: MB(hy1 - hy0), updateMb, fromMs, fromHeapMb: MB(hy2 - hy1) };
    if (Object.keys(back.nodes).length !== Object.keys(doc.nodes).length) throw new Error("fromYDoc: Knotenzahl weicht ab");
    yd.destroy();
    log(`Y.Doc: ${toMs} ms / ${fromMs} ms`);
  }

  t = performance.now();
  const saved = clientGz(doc);
  const save = { ms: ms(t), gzMb: MB(saved.length) };

  return {
    input: /^synth:/.test(input) ? input : input.split("/").pop()!,
    nodes: Object.keys(doc.nodes).length, pages: pageNodes.length, variables: Object.keys(doc.variables).length,
    styles: Object.keys(doc.styles ?? {}).length, assets: Object.keys(doc.assets).length, paths: Object.keys(doc.paths).length,
    glyphRuns: packed.glyphRuns?.length ?? 0,
    size: { gzMb: MB(gz.length), jsonMb: MB(jsonLen), parts },
    parse, migrate, childIndex, pageList, ...(opts.oracle !== false ? { oracle: { tops, deviations, ms: oracleMs } } : {}), ...(ydoc ? { ydoc } : {}), save,
  };
}

/** Markdown-Bericht */
export function markdown(r: BenchResult): string {
  const L: string[] = [];
  L.push(`## ${r.input}`, "");
  L.push("| Kennzahl | Wert |", "|---|---:|");
  const row = (k: string, v: string | number) => L.push(`| ${k} | ${v} |`);
  row("Knoten / Seiten", `${r.nodes.toLocaleString("de-DE")} / ${r.pages}`);
  row("Variablen / Stile / Bilder", `${r.variables} / ${r.styles} / ${r.assets}`);
  row("Pfade / Glyphenläufe", `${r.paths} / ${r.glyphRuns}`);
  row("Client-Dokument gz / JSON", `${r.size.gzMb} MB / ${r.size.jsonMb} MB`);
  for (const [k, v] of Object.entries(r.size.parts)) row(`– davon ${k}`, `${v} MB`);
  row("`JSON.parse`", `${r.parse.ms} ms, ${r.parse.heapMb} MB Heap`);
  row("`migrateDocument` (inkl. Glyphen entpacken)", `${r.migrate.ms} ms, +${r.migrate.heapMb} MB Heap`);
  row("`buildChildIndex`", `${r.childIndex.ms} ms, +${r.childIndex.heapMb} MB Heap`);
  if (r.ydoc) {
    row("`toYDoc`", `${r.ydoc.toMs} ms, +${r.ydoc.toHeapMb} MB Heap (Update ${r.ydoc.updateMb} MB)`);
    row("`fromYDoc`", `${r.ydoc.fromMs} ms, +${r.ydoc.fromHeapMb} MB Heap`);
  }
  row("Speichern (Client-Format, gzip)", `${r.save.ms} ms, ${r.save.gzMb} MB`);
  if (r.oracle) row("Orakel (oberste Knoten / Abweichungen)", `${r.oracle.tops} / **${r.oracle.deviations}** (${r.oracle.ms} ms)`);
  L.push("", "| Seite | intern | eigene Knoten | Paket Knoten | Paket MB | ms | Abweichungen |", "|---|---|---:|---:|---:|---:|---:|");
  const sorted = [...r.pageList].sort((a, b) => b.ownNodes - a.ownNodes);
  const median = [...r.pageList].sort((a, b) => a.packageNodes - b.packageNodes)[Math.floor(r.pageList.length / 2)];
  for (const p of sorted.slice(0, 5)) L.push(`| \`${p.id}\` | ${p.internal ? "ja" : ""} | ${p.ownNodes} | ${p.packageNodes} | ${p.packageMb} | ${p.ms} | ${p.deviations} |`);
  if (median) L.push(`| Median (Paketgröße) | | ${median.ownNodes} | ${median.packageNodes} | ${median.packageMb} | ${median.ms} | |`);
  return L.join("\n");
}

/** Kürzeste Zeiten mehrerer Läufe (Rechnerlast verfälscht Einzelmessungen); Heap und Größen aus dem ersten Lauf */
export function fastest(runs: BenchResult[]): BenchResult {
  const out = structuredClone(runs[0]!);
  const min = (get: (r: BenchResult) => number | undefined) => Math.min(...runs.map(get).filter((x): x is number => x !== undefined));
  out.parse.ms = min((r) => r.parse.ms); out.migrate.ms = min((r) => r.migrate.ms); out.childIndex.ms = min((r) => r.childIndex.ms);
  out.save.ms = min((r) => r.save.ms);
  if (out.ydoc) { out.ydoc.toMs = min((r) => r.ydoc?.toMs); out.ydoc.fromMs = min((r) => r.ydoc?.fromMs); }
  out.pageList.forEach((p, i) => { p.ms = min((r) => r.pageList[i]?.ms); });
  return out;
}

if (process.argv[1]?.endsWith("bench.ts")) {
  const args = process.argv.slice(2);
  const valued = new Set(["--json", "--wdh"]);
  const input = args.find((a, i) => !a.startsWith("--") && !valued.has(args[i - 1] ?? ""));
  if (!input) { console.error("Aufruf: bench.ts <datei.moqli|datei.json.gz|synth:100000> [--json ziel.json] [--wdh 3] [--ohne-orakel] [--ohne-ydoc]"); process.exit(2); }
  const ji = args.indexOf("--json"), wi = args.indexOf("--wdh");
  const n = wi >= 0 ? Math.max(1, Number(args[wi + 1])) : 1;
  const runs: BenchResult[] = [];
  for (let i = 0; i < n; i++) {
    // Orakel nur im ersten Lauf (Ergebnis hängt nicht von der Last ab)
    runs.push(bench(input, { oracle: i === 0 && !args.includes("--ohne-orakel"), ydoc: !args.includes("--ohne-ydoc"), log: (s) => console.error(`[${i + 1}/${n}] ${s}`) }));
  }
  const r = fastest(runs);
  console.log(markdown(r));
  if (ji >= 0 && args[ji + 1]) writeFileSync(args[ji + 1]!, JSON.stringify(r, null, 2));
}
