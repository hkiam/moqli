/**
 * Messung Strang R (docs/19, Phase 5): Wo steckt der Speicher eines Seiten-Y.Docs, und was bringen kompaktere Formen?
 *
 *   node --expose-gc --max-old-space-size=12000 --import tsx tools/bigfile/ydoc-speicher.ts [knoten] [--ganz] [--browser] [--nur-browser] [--json <ziel>]
 *
 * Synthetischer Testkörper (Seed 1). Je Seite (typische Seite, „Spielwiese“, interne Bibliotheksseite; mit `--ganz` auch
 * das ganze Datei-Y.Doc): JSON-Größe je Feld, Zahl der Yjs-Einträge (Items), kodiertes Update (roh/gzip), Heap nach dem
 * Laden (`applyUpdate`), Ladezeit und Zeit zum Lesen aller Knoten – für den heutigen Stand und für Varianten.
 *
 * Mit `--browser` zusätzlich der Browser-Fall je Seite: Kopf + Seiten-Doc + Arbeits-Doc hinter der `PageDocBridge` +
 * `DocMirror` (wie `LiveSession` im seitenweisen Modus), bisheriges gegen kompaktes Format, samt Zeit je lokaler Änderung.
 *
 * Jede Heap-Messung läuft in einem **eigenen Kindprozess** (das Update liegt als Datei unter out/bigfile/ydoc-speicher/),
 * damit Reste früherer Messungen nicht mitzählen. Heap = belegter V8-Heap nach Speicherbereinigung, Differenz vor/nach
 * dem Laden. Node ohne Pointer Compression; im Browser (Chromium) sind Objekte etwa 0,5–0,6× so groß.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { gzipSync } from "node:zlib";
import { DocMirror, nodesMap, PageDocBridge, planPageSplit, setNodeFields, Y, type Node, type NodeId } from "../../packages/model/src/index.ts";
import { compactNodeYMap, readCompactYNode } from "../../packages/model/src/compactnodes.ts";

const DIR = "out/bigfile/ydoc-speicher";
const SELF = "tools/bigfile/ydoc-speicher.ts";

// ---------- Varianten (Aufbau eines Knotens im Y.Doc und Lesen) ----------

const DEFAULTS: Record<string, string> = { visible: "true", locked: "false", opacity: "1", blendMode: '"normal"', clipsContent: "false", isMask: "false", effects: "[]", fills: "[]" };
const isDefault = (k: string, v: unknown) => k in DEFAULTS && JSON.stringify(v) === DEFAULTS[k];
type Make = (n: Node) => unknown;
const fieldMap = (n: Node, transform: (k: string, v: unknown) => unknown = (_k, v) => v) => {
  const m = new Y.Map<unknown>();
  for (const [k, v] of Object.entries(n)) { const t = v === undefined ? undefined : transform(k, v); if (t !== undefined) m.set(k, t); }
  return m;
};
const withoutInstance = (k: string, v: unknown) => {
  if (k !== "derived") return v;
  const { instance: _i, ...rest } = v as Record<string, unknown>;
  return Object.keys(rest).length ? rest : undefined;
};
const asText = (_k: string, v: unknown) => (v !== null && typeof v === "object" ? JSON.stringify(v) : v);
const sparse = (k: string, v: unknown) => (k === "id" || isDefault(k, v) ? undefined : v);
const readFields = (m: unknown) => (m as Y.Map<unknown>).toJSON();
const readText = (m: unknown) => {
  const o = (m as Y.Map<unknown>).toJSON();
  for (const [k, v] of Object.entries(o)) if (typeof v === "string" && (v[0] === "{" || v[0] === "[")) o[k] = JSON.parse(v);
  return o;
};
const VARIANTS: { name: string; make: Make; read: (m: unknown) => unknown; paths?: false }[] = [
  { name: "heute (Y.Map je Knoten, Feld = JSON-Wert)", make: (n) => fieldMap(n), read: readFields },
  { name: "ohne derived.instance", make: (n) => fieldMap(n, withoutInstance), read: readFields },
  { name: "ohne derived (alles)", make: (n) => fieldMap(n, (k, v) => (k === "derived" ? undefined : v)), read: readFields },
  { name: "ohne Pfade (paths)", make: (n) => fieldMap(n), read: readFields, paths: false },
  { name: "A: ohne id und Standardwerte", make: (n) => fieldMap(n, sparse), read: readFields },
  { name: "B: Objektfelder als JSON-Text", make: (n) => fieldMap(n, asText), read: readText },
  { name: "A+B kompakt (Schalter, compactnodes.ts)", make: (n) => compactNodeYMap(n), read: (m) => readCompactYNode(m as Y.Map<unknown>) },
  { name: "C: Knoten = ein JSON-Text (ohne Feldgranularität)", make: (n) => JSON.stringify(n), read: (m) => JSON.parse(m as string) },
];

function buildUpdate(nodes: Node[], paths: Record<string, string>, v: (typeof VARIANTS)[number]): Uint8Array {
  const yd = new Y.Doc();
  yd.transact(() => {
    const nm = yd.getMap<unknown>("nodes");
    for (const n of nodes) nm.set(n.id, v.make(n));
    if (v.paths !== false) { const pm = yd.getMap<string>("paths"); for (const [k, x] of Object.entries(paths)) pm.set(k, x); }
  });
  const u = Y.encodeStateAsUpdate(yd);
  yd.destroy();
  return u;
}

// ---------- Kindprozess: ein Update laden und messen ----------

if (process.argv[2] === "--kind") {
  setFlagsFromString("--expose-gc");
  const gc = runInNewContext("gc") as () => void;
  const heap = () => { gc(); gc(); return process.memoryUsage().heapUsed; };
  const file = process.argv[3]!, vi = Number(process.argv[4]);
  if (vi < 0) {
    // Vergleich: Knoten als JS-Objekte (wie ein Dokument bzw. DocMirror ohne Y.Doc)
    const json = readFileSync(file, "utf8");
    const h0 = heap();
    const objs = JSON.parse(json) as unknown[];
    const h1 = heap();
    process.stdout.write(JSON.stringify({ heap: h1 - h0, load: 0, read: 0, items: 0, n: objs.length }));
    process.exit(0);
  }
  if (vi === 100) {
    // Browser: Kopf + Seite + Arbeits-Doc (Brücke) + Spiegel
    const [headU, pageU, pageId] = [new Uint8Array(readFileSync(`${file}.head`)), new Uint8Array(readFileSync(`${file}.page`)), readFileSync(`${file}.id`, "utf8")];
    const h0 = heap();
    const ta = performance.now();
    const head = new Y.Doc(); Y.applyUpdate(head, headU, "remote");
    const page = new Y.Doc(); Y.applyUpdate(page, pageU, "remote");
    const hPage = heap() - h0;
    const tb = performance.now();
    const work = new Y.Doc();
    const bridge = new PageDocBridge(work, head, { mode: "client" });
    bridge.addPage(pageId, page);
    const mirror = new DocMirror(work);
    const load = performance.now() - ta, bridgeMs = performance.now() - tb;
    const h1 = heap();
    const ids = [...nodesMap(page).keys()].slice(0, 200);
    const te = performance.now();
    ids.forEach((id, i) => setNodeFields(work, id, { opacity: i % 2 ? 0.5 : 1, name: `n${i}` }, "local"));
    const edit = (performance.now() - te) / ids.length;
    process.stdout.write(JSON.stringify({ heap: h1 - h0, pageHeap: hPage, load, bridge: bridgeMs, edit, items: 0, n: mirror.doc ? ids.length : 0 }));
    process.exit(0);
  }
  const update = new Uint8Array(readFileSync(file));
  const h0 = heap();
  const ta = performance.now();
  const yd = new Y.Doc();
  Y.applyUpdate(yd, update, "load");
  const load = performance.now() - ta;
  const h1 = heap();
  let items = 0;
  yd.store.clients.forEach((s) => { items += s.length; });
  const tr = performance.now();
  let n = 0;
  yd.getMap<unknown>("nodes").forEach((m) => { if (VARIANTS[vi]!.read(m)) n++; });
  const read = performance.now() - tr;
  process.stdout.write(JSON.stringify({ heap: h1 - h0, load, read, items, n }));
  process.exit(0);
}

// ---------- Hauptprozess ----------

const MB = (b: number) => Math.round((b / 1048576) * 10) / 10;
const N = Number(process.argv.find((a) => /^\d+$/.test(a)) ?? 100_000);
const JSON_OUT = (() => { const i = process.argv.indexOf("--json"); return i >= 0 ? process.argv[i + 1] : undefined; })();
mkdirSync(DIR, { recursive: true });
const { generateBigfile } = await import("./generate.ts");
const t0 = performance.now();
const { doc } = generateBigfile({ nodes: N, seed: 1 });
console.log(`${Object.keys(doc.nodes).length} Knoten erzeugt (${((performance.now() - t0) / 1000).toFixed(1)} s)`);
const plan = planPageSplit(doc, { seed: "messung" });
const pageNode = (id: NodeId) => doc.nodes[id]!;
const lib = plan.pageIds.find((p) => pageNode(p).internal)!;
const play = plan.pageIds.find((p) => pageNode(p).name === "Spielwiese")!;
const sizes = plan.pageIds.filter((p) => p !== lib).map((p) => [p, plan.content(p).nodes.length] as const).sort((a, b) => a[1] - b[1]);
const typical = sizes[Math.floor(sizes.length / 2)]![0];

function fieldBytes(nodes: Node[]) {
  const out: Record<string, number> = {};
  const add = (k: string, v: unknown) => { out[k] = (out[k] ?? 0) + JSON.stringify(v).length; };
  for (const n of nodes) for (const [k, v] of Object.entries(n)) {
    if (v === undefined) continue;
    if ((k === "derived" || k === "ext") && v && typeof v === "object") for (const [dk, dv] of Object.entries(v)) add(`${k}.${dk}`, dv);
    else add(k, v);
  }
  return Object.fromEntries(Object.entries(out).sort((a, b) => b[1] - a[1]));
}

interface Row { scope: string; variant: string; nodes: number; items: number; updateMb: number; gzipMb: number; heapMb: number; kbPerNode: number; loadMs: number; readMs: number }
const rows: Row[] = [];
const kid = (file: string, vi: number) => JSON.parse(execFileSync(process.execPath, ["--max-old-space-size=12000", "--import", "tsx", SELF, "--kind", file, String(vi)], { encoding: "utf8", maxBuffer: 1 << 20 })) as { heap: number; load: number; read: number; items: number; n: number };

function measure(scope: string, key: string, nodes: Node[], paths: Record<string, string>) {
  console.log(`\n## ${scope}: ${nodes.length} Knoten, ${Object.keys(paths).length} Pfade`);
  const fb = fieldBytes(nodes);
  const total = Object.values(fb).reduce((s, x) => s + x, 0);
  console.log(`JSON gesamt ${MB(total)} MB (${Math.round(total / nodes.length)} B/Knoten); größte Felder:`);
  for (const [k, v] of Object.entries(fb).slice(0, 10)) console.log(`  ${k.padEnd(22)} ${String(MB(v)).padStart(8)} MB  ${((v / total) * 100).toFixed(1).padStart(5)} %`);
  console.log(`${"Variante".padEnd(52)} ${"Items".padStart(9)} ${"Update".padStart(9)} ${"gzip".padStart(8)} ${"Heap".padStart(9)} ${"KB/Kn".padStart(6)} ${"Laden".padStart(8)} ${"Lesen".padStart(8)}`);
  const print = (r: Row) => console.log(`${r.variant.padEnd(52)} ${String(r.items).padStart(9)} ${String(r.updateMb).padStart(6)} MB ${String(r.gzipMb).padStart(5)} MB ${String(r.heapMb).padStart(6)} MB ${String(r.kbPerNode).padStart(6)} ${String(r.loadMs).padStart(5)} ms ${String(r.readMs).padStart(5)} ms`);
  {
    const json = JSON.stringify(nodes);
    const f = `${DIR}/${key}-objekte.json`;
    writeFileSync(f, json);
    const k = kid(f, -1);
    const r: Row = { scope, variant: "JS-Objekte (Vergleich, kein Y.Doc)", nodes: nodes.length, items: 0, updateMb: MB(json.length), gzipMb: MB(gzipSync(json).length), heapMb: MB(k.heap), kbPerNode: Math.round(k.heap / nodes.length / 102.4) / 10, loadMs: 0, readMs: 0 };
    rows.push(r); print(r);
  }
  VARIANTS.forEach((v, vi) => {
    const update = buildUpdate(nodes, paths, v);
    const f = `${DIR}/${key}-${vi}.yjs`;
    writeFileSync(f, update);
    const k = kid(f, vi);
    if (k.n !== nodes.length) throw new Error(`${v.name}: ${k.n} statt ${nodes.length} Knoten gelesen`);
    const r: Row = { scope, variant: v.name, nodes: nodes.length, items: k.items, updateMb: MB(update.length), gzipMb: MB(gzipSync(update).length), heapMb: MB(k.heap), kbPerNode: Math.round(k.heap / nodes.length / 102.4) / 10, loadMs: Math.round(k.load), readMs: Math.round(k.read) };
    rows.push(r); print(r);
  });
}

for (const [label, key, id] of process.argv.includes("--nur-browser") ? [] : [["typische Seite", "typisch", typical], ["Spielwiese", "spielwiese", play], ["Bibliotheksseite", "bibliothek", lib]] as const) {
  const c = plan.content(id);
  measure(`${label} (${pageNode(id).name})`, key, c.nodes, c.paths);
}
if (process.argv.includes("--ganz")) measure("ganze Datei (ein Y.Doc)", "ganz", Object.values(doc.nodes), doc.paths);

// ---------- Browser: Kopf + Seite + Arbeits-Doc + Spiegel ----------
interface BrowserRow { scope: string; format: string; heapMb: number; pageDocMb: number; loadMs: number; bridgeMs: number; editMs: number }
const browserRows: BrowserRow[] = [];
if (process.argv.includes("--browser") || process.argv.includes("--nur-browser")) {
  console.log(`\n## Browser (Kopf + Seiten-Doc + Arbeits-Doc hinter der Brücke + DocMirror)`);
  console.log(`${"Seite".padEnd(30)} ${"Format".padEnd(10)} ${"Heap gesamt".padStart(12)} ${"davon Seiten-Doc".padStart(17)} ${"Laden".padStart(9)} ${"Brücke".padStart(9)} ${"je Änderung".padStart(12)}`);
  for (const [label, key, id] of [["typische Seite", "typisch", typical], ["Spielwiese", "spielwiese", play], ["Bibliotheksseite", "bibliothek", lib]] as const) {
    for (const compact of [false, true]) {
      const pl = planPageSplit(doc, { seed: "messung", compact });
      const f = `${DIR}/browser-${key}-${compact ? "k" : "b"}`;
      const h = pl.head(), pg = pl.page(id);
      writeFileSync(`${f}.head`, Y.encodeStateAsUpdate(h)); writeFileSync(`${f}.page`, Y.encodeStateAsUpdate(pg)); writeFileSync(`${f}.id`, id);
      h.destroy(); pg.destroy();
      const k = kid(f, 100) as unknown as { heap: number; pageHeap: number; load: number; bridge: number; edit: number };
      const r: BrowserRow = { scope: label, format: compact ? "kompakt" : "bisher", heapMb: MB(k.heap), pageDocMb: MB(k.pageHeap), loadMs: Math.round(k.load), bridgeMs: Math.round(k.bridge), editMs: Math.round(k.edit * 100) / 100 };
      browserRows.push(r);
      console.log(`${label.padEnd(30)} ${r.format.padEnd(10)} ${String(r.heapMb).padStart(9)} MB ${String(r.pageDocMb).padStart(14)} MB ${String(r.loadMs).padStart(6)} ms ${String(r.bridgeMs).padStart(6)} ms ${String(r.editMs).padStart(9)} ms`);
    }
  }
}
if (JSON_OUT) writeFileSync(JSON_OUT, JSON.stringify({ knoten: N, rows, browser: browserRows }, null, 2));
