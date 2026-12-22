/**
 * Messung Strang F (ADR 0007 Option F, docs/19 Phase 5): Was hält der Browser beim seitenweisen Bearbeiten einer großen
 * Datei als Y.Doc – und was davon braucht er nur zum Ansehen?
 *
 *   node --expose-gc --max-old-space-size=12000 --import tsx tools/bigfile/huelle-messung.ts [knoten]
 *
 * Die echte `LiveSession` (apps/web/src/livesync.ts) läuft in Node gegen einen nachgebildeten Server (fetch): Seiten-Docs
 * als kodierte Updates (außerhalb des JS-Heaps), Hüllen vorab berechnet. Je Modus ein eigener Kindprozess:
 *   bisher  `moqli.huelle=ydoc` – Hülle im Arbeits-Doc, Komponente zum Einfügen lädt ihre ganze Seite, Seiten bleiben;
 *   neu     Hülle als einfache Objekte, Komponente zum Einfügen über die Hülle, verlassene Seiten ohne eigene
 *           Bearbeitung werden über dem Budget freigegeben; Felder einer Hüllenkomponente setzt der Server
 *           (`/live/ops` „set-fields“, Strang U), ohne dass der Browser ihre Seite lädt.
 * Schritte: Bearbeiten beginnen (Titelseite) → „Spielwiese“ öffnen → zurück zur Titelseite → Komponente der internen
 * Bibliotheksseite zum Einfügen holen → Hauptkomponente der Hülle ändern (z. B. „Übertragen“).
 * Heap = belegter V8-Heap nach Speicherbereinigung (Node ohne Pointer Compression; Chromium ≈ 0,5–0,6×).
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { buildChildIndex, pagePackage, planPageSplit, updateNodes, Y, type Node, type NodeId } from "../../packages/model/src/index.ts";

const DIR = "out/bigfile/huelle";
const SELF = "tools/bigfile/huelle-messung.ts";
const MB = (b: number) => Math.round(b / 1048576);

interface Setup { pages: { id: string; name: string; internal: boolean; nodes: number }[]; start: string; play: string; lib: string; extra: string; edit: string }

if (process.argv[2] === "--kind") {
  // ---------- Kindprozess: eine Sitzung in einem Modus ----------
  setFlagsFromString("--expose-gc");
  const gc = runInNewContext("gc") as () => void;
  // erst nach einem Makrotask messen: WeakRef-Ziele (Spiegel-Schnappschüsse) bleiben bis zum Ende des Jobs am Leben
  const heap = async () => { await new Promise((r) => setTimeout(r, 0)); gc(); gc(); return process.memoryUsage().heapUsed; };
  const mode = process.argv[3] as "bisher" | "neu";
  const setup = JSON.parse(readFileSync(`${DIR}/setup.json`, "utf8")) as Setup;
  const store = new Map<string, string>(mode === "bisher" ? [["moqli.huelle", "ydoc"]] : []);
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem() {}, removeItem() {} };
  const updates = new Map<string, Uint8Array<ArrayBuffer>>();
  const load = (docId: string) => {
    let u = updates.get(docId);
    if (!u) { u = new Uint8Array(readFileSync(`${DIR}/${docId.replace(":", "-")}.yjs`)) as Uint8Array<ArrayBuffer>; updates.set(docId, u); }
    return u;
  };
  (globalThis as { fetch: unknown }).fetch = async (input: string, init: RequestInit = {}) => {
    const url = new URL(input, "http://moqli.test");
    const path = decodeURIComponent(url.pathname);
    let m: RegExpExecArray | null;
    const json = (v: string) => new Response(v, { status: 200, headers: { "content-type": "application/json" } });
    if (path.endsWith("/live/info")) return json(JSON.stringify({ paged: 1, baseVersion: 1, changed: false, pages: setup.pages }));
    if (path.endsWith("/live/subscribe")) return json("{}");
    if (path.endsWith("/live/ops")) return json(JSON.stringify({ opId: "m", label: "Änderung", pages: [setup.lib], nodes: 1, skipped: 0 }));
    if ((m = /\/closure\/(.+)$/.exec(path))) {
      const w = url.searchParams.get("with");
      return json(readFileSync(`${DIR}/closure-${m[1] === setup.start ? "start" : m[1] === setup.play ? "play" : "other"}${w ? "-extra" : ""}.json`, "utf8"));
    }
    if ((m = /\/sync\/(.+)$/.exec(path))) {
      if ((init.method ?? "GET") !== "GET") return json('{"applied":true}');
      return new Response(url.searchParams.get("sv") && url.searchParams.get("sv") !== "AA==" ? new Uint8Array([0, 0]) : load(m[1]!), { status: 200, headers: { "x-moqli-base-version": "1", "x-moqli-changed": "0" } });
    }
    return new Response("", { status: 404 });
  };
  const { LiveSession, LOCAL } = await import("../../apps/web/src/livesync.ts");
  const h0 = await heap();
  const rows: { schritt: string; heapMb: number; seiten: string; ms: number }[] = [];
  let s: Awaited<ReturnType<typeof LiveSession.open>>;
  const names = new Map(setup.pages.map((p) => [p.id, p.name]));
  const step = async (schritt: string, fn: () => Promise<unknown>) => {
    const t = performance.now();
    await fn();
    const ms = Math.round(performance.now() - t);
    rows.push({ schritt, heapMb: MB((await heap()) - h0), seiten: s.loadedPages().map((p: string) => names.get(p)).join(", "), ms });
  };
  await step("Bearbeiten beginnen (Titelseite)", async () => { s = await LiveSession.open("F", "A", { pageId: setup.start }); });
  await step("„Spielwiese“ öffnen", () => s.showPage(setup.play));
  await step("zurück zur Titelseite", () => s.showPage(setup.start));
  await step("Komponente der internen Bibliothek zum Einfügen holen", () => s.loadNodes(setup.start, [setup.extra], setup.lib));
  // bisher liegt die Bibliotheksseite nach dem Einfügen schon als Y.Doc vor: die Änderung gilt sofort
  let done = s!.hasPage(setup.lib) && !s!.lightPages;
  s!.onPageEdit = (e: { phase: string }) => { if (e.phase !== "loading") done = true; };
  s!.onReject = () => { done = true; };
  s!.onServerEdit = (e: { phase: string }) => { if (e.phase !== "loading") done = true; };
  await step("Hauptkomponente der Hülle ändern", async () => {
    s.ydoc.transact(() => updateNodes(s.ydoc, { [setup.edit]: { opacity: 0.5 } }, LOCAL), LOCAL);
    const t = Date.now();
    while (!done && Date.now() - t < 120_000) await new Promise((r) => setTimeout(r, 20));
  });
    process.stdout.write(JSON.stringify(rows));
  process.exit(0);
}

// ---------- Hauptprozess: Testkörper aufteilen, Updates und Hüllen ablegen, Modi messen ----------
const N = Number(process.argv.find((a) => /^\d+$/.test(a)) ?? 100_000);
mkdirSync(DIR, { recursive: true });
const { generateBigfile } = await import("./generate.ts");
const { doc } = generateBigfile({ nodes: N, seed: 1 });
const plan = planPageSplit(doc, { seed: "messung" });
const node = (id: NodeId) => doc.nodes[id]!;
const lib = plan.pageIds.find((p) => node(p).internal)!;
const play = plan.pageIds.find((p) => node(p).name === "Spielwiese")!;
const start = plan.pageIds.find((p) => !node(p).internal)!;
writeFileSync(`${DIR}/head.yjs`, Y.encodeStateAsUpdate(plan.head()));
for (const p of plan.pageIds) { const d = plan.page(p); writeFileSync(`${DIR}/page-${p}.yjs`, Y.encodeStateAsUpdate(d)); d.destroy(); }
const children = buildChildIndex(doc);
const own = (p: NodeId) => new Set(plan.content(p).nodes.map((n) => n.id));
const closureOf = (p: NodeId, extra: NodeId[] = []) => {
  const pkg = pagePackage(doc, children, [p], extra);
  const mine = own(p);
  const nodes = Object.values(pkg.nodes).filter((n: Node) => !mine.has(n.id) && n.type !== "page" && n.id !== doc.rootId);
  return { nodes, paths: pkg.paths };
};
const startClosure = closureOf(start);
const inClosure = new Set(startClosure.nodes.map((n) => n.id));
const libComps = (children.get(lib) ?? []).filter((n) => n.type === "component" || n.type === "component-set");
const extra = libComps.find((n) => n.type === "component" && !inClosure.has(n.id))!.id;
const edit = startClosure.nodes.find((n) => n.type === "component")!.id;
writeFileSync(`${DIR}/closure-start.json`, JSON.stringify(startClosure));
writeFileSync(`${DIR}/closure-start-extra.json`, JSON.stringify(closureOf(start, [extra])));
writeFileSync(`${DIR}/closure-play.json`, JSON.stringify(closureOf(play)));
writeFileSync(`${DIR}/closure-other.json`, JSON.stringify({ nodes: [], paths: {} }));
const pages = plan.pageIds.map((p) => ({ id: p, name: node(p).name, internal: !!node(p).internal, nodes: plan.content(p).nodes.length }));
writeFileSync(`${DIR}/setup.json`, JSON.stringify({ pages, start, play, lib, extra, edit } satisfies Setup));
console.log(`${Object.keys(doc.nodes).length} Knoten; Titelseite ${own(start).size} Ebenen, Hülle ${startClosure.nodes.length}; Spielwiese ${own(play).size}, Hülle ${closureOf(play).nodes.length}; Bibliotheksseite ${own(lib).size}`);

const result: Record<string, { schritt: string; heapMb: number; seiten: string; ms: number }[]> = {};
for (const mode of ["bisher", "neu"] as const) {
  result[mode] = JSON.parse(execFileSync(process.execPath, ["--max-old-space-size=12000", "--import", "tsx", SELF, "--kind", mode], { encoding: "utf8", maxBuffer: 1 << 20 }));
}
console.log(`\n${"Schritt".padEnd(62)} ${"bisher".padStart(14)} ${"neu".padStart(14)}`);
result["bisher"]!.forEach((b, i) => {
  const n = result["neu"]![i]!;
  console.log(`${n.schritt.replace(/ \(.*\)$/, "").padEnd(62)} ${`${b.heapMb} MB`.padStart(9)} ${`${b.ms} ms`.padStart(8)} ${`${n.heapMb} MB`.padStart(9)} ${`${n.ms} ms`.padStart(8)}`);
  console.log(`${"".padEnd(4)}geladen bisher: ${b.seiten} · neu: ${n.seiten}`);
});
writeFileSync(`${DIR}/ergebnis.json`, JSON.stringify(result, null, 2));
