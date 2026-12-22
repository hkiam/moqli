/**
 * Messung Seiten-Y.Docs (Phase 3, docs/19 und docs/19a): ganzes Datei-Y.Doc gegen Kopf + eine Seite (+ Hülle).
 *   node --expose-gc --import tsx packages/model/test/perf/pagedocs-bench.ts [knoten]
 */
import { performance } from "node:perf_hooks";
import { gzipSync } from "node:zlib";
import {
  buildChildIndex, collectNodeChanges, ComponentUsageIndex, DocMirror, forwardMovedChanges, joinPageDocs, nodesMap, PageDocMirror,
  pagePackage, readPageNodes, setNodeFields, splitToPageDocs, toYDoc, Y, type NodeId,
} from "../../src/index.ts";
import { bigSample } from "../pagedocs-fixtures.ts";

const gc = (globalThis as { gc?: () => void }).gc;
if (!gc) console.warn("Ohne --expose-gc sind die Speicherwerte ungenau");
const heap = () => { gc?.(); gc?.(); return process.memoryUsage().heapUsed; };
const mb = (b: number) => `${(b / 1024 / 1024).toFixed(1)} MB`;
const kb = (b: number) => `${(b / 1024).toFixed(0)} KB`;
const time = <T>(fn: () => T): [T, number] => { const t0 = performance.now(); const r = fn(); return [r, performance.now() - t0]; };
const row = (label: string, ...vals: string[]) => console.log(`${label.padEnd(52)} ${vals.map((v) => v.padStart(12)).join(" ")}`);

const n = Number(process.argv[2] ?? 100_000);
const { doc, ids } = bigSample(n, 8);
console.log(`Knoten: ${Object.keys(doc.nodes).length}, Seiten: ${ids.pages.length + 1}, Pfade: ${Object.keys(doc.paths).length}`);

// ---------- Ablage und Übertragung ----------
const full = toYDoc(doc);
const fullUpdate = Y.encodeStateAsUpdate(full);
const [split, tSplit] = time(() => splitToPageDocs(doc, { seed: "bench" }));
const headUpdate = Y.encodeStateAsUpdate(split.head);
const page = ids.pages[0]!;
const pageUpdate = Y.encodeStateAsUpdate(split.pages.get(page)!);
const libUpdate = Y.encodeStateAsUpdate(split.pages.get(ids.libPage)!);
const children = buildChildIndex(doc);
const own = nodesMap(split.pages.get(page)!);
const pkg = pagePackage(doc, children, [page]);
const closure = { nodes: Object.values(pkg.nodes).filter((x) => !own.has(x.id)), paths: pkg.paths };
const closureJson = JSON.stringify(closure);
row("", "roh", "gzip");
row("Datei-Y.Doc (ganzes Update)", kb(fullUpdate.length), kb(gzipSync(fullUpdate).length));
row("Kopf-Y.Doc", kb(headUpdate.length), kb(gzipSync(headUpdate).length));
row(`Seiten-Y.Doc typische Seite (${own.size} Knoten)`, kb(pageUpdate.length), kb(gzipSync(pageUpdate).length));
row(`Hülle der Seite als JSON (${closure.nodes.length} Knoten)`, kb(closureJson.length), kb(gzipSync(closureJson).length));
row(`Seiten-Y.Doc Bibliotheksseite (${nodesMap(split.pages.get(ids.libPage)!).size} Knoten)`, kb(libUpdate.length), kb(gzipSync(libUpdate).length));
row("Aufteilen (splitToPageDocs)", `${tSplit.toFixed(0)} ms`);
full.destroy();

// ---------- Laden im Browser: Speicher und Zeit ----------
{
  const h0 = heap();
  const [r, t] = time(() => { const yd = new Y.Doc(); Y.applyUpdate(yd, fullUpdate, "load"); return { yd, m: new DocMirror(yd) }; });
  const h1 = heap();
  row("Laden ganzes Datei-Y.Doc + DocMirror", `${t.toFixed(0)} ms`, mb(h1 - h0));
  r.m.destroy(); r.yd.destroy();
}
{
  const h0 = heap();
  const [r, t] = time(() => {
    const head = new Y.Doc(); Y.applyUpdate(head, headUpdate, "load");
    const pg = new Y.Doc(); Y.applyUpdate(pg, pageUpdate, "load");
    const m = new PageDocMirror(head);
    m.setClosure(JSON.parse(closureJson));
    m.addPage(page, pg);
    return { head, pg, m };
  });
  const h1 = heap();
  row("Laden Kopf + typische Seite + Hülle + PageDocMirror", `${t.toFixed(0)} ms`, mb(h1 - h0));
  // Änderung je Transaktion
  const target = [...nodesMap(r.pg).keys()][5]!;
  const [, tEdit] = time(() => { for (let i = 0; i < 100; i++) setNodeFields(r.pg, target, { name: `x${i}` }); });
  row("  Änderung + Spiegel (je Transaktion, Seite)", `${(tEdit / 100).toFixed(2)} ms`);
  r.m.destroy();
}
{
  const yd = new Y.Doc(); Y.applyUpdate(yd, fullUpdate, "load");
  const m = new DocMirror(yd);
  const target = ids.screens[0]!;
  const [, tEdit] = time(() => { for (let i = 0; i < 100; i++) setNodeFields(yd, target, { name: `x${i}` }); });
  row("  zum Vergleich: Änderung + DocMirror (ganze Datei)", `${(tEdit / 100).toFixed(2)} ms`);
  m.destroy(); yd.destroy();
}
{
  const h0 = heap();
  const [m, t] = time(() => {
    const head = new Y.Doc(); Y.applyUpdate(head, headUpdate, "load");
    const lib = new Y.Doc(); Y.applyUpdate(lib, libUpdate, "load");
    const mm = new PageDocMirror(head); mm.addPage(ids.libPage, lib); return mm;
  });
  const h1 = heap();
  row("Laden Kopf + Bibliotheksseite (99 % der Knoten)", `${t.toFixed(0)} ms`, mb(h1 - h0));
  const lib = m.docFor(ids.appShell)!;
  const [, tEdit] = time(() => { for (let i = 0; i < 20; i++) setNodeFields(lib, ids.appShell, { name: `x${i}` }); });
  row("  Änderung + Spiegel je Transaktion (Bibliotheksseite)", `${(tEdit / 20).toFixed(2)} ms`);
  m.destroy();
  const mm = new PageDocMirror(m.head, { flush: "manual" });
  mm.addPage(ids.libPage, lib); mm.flush();
  const [, tMan] = time(() => { for (let i = 0; i < 100; i++) setNodeFields(lib, ids.appShell, { name: `y${i}` }); mm.flush(); });
  row("  100 Transaktionen + 1 flush (Modus manual)", `${tMan.toFixed(1)} ms`);
  mm.destroy();
}

// ---------- Server: Index und Umwandlung ----------
{
  const [ix, t] = time(() => ComponentUsageIndex.fromPageDocs(split.pages));
  row("Nutzungsindex aus allen Seiten-Docs", `${t.toFixed(0)} ms`, kb(JSON.stringify(ix).length));
  const [aff, t2] = time(() => ix.affectedBy([`${"L1a2b3c4d~"}icon`]));
  row(`  betroffen von Icon: ${aff.pages.size} Seiten, ${aff.components.size} Komponenten`, `${t2.toFixed(1)} ms`);
}
{
  const [, t] = time(() => joinPageDocs(split.head, split.pages));
  row("Zusammenführen (joinPageDocs, alle Seiten)", `${t.toFixed(0)} ms`);
}

// ---------- Konvergenz: 2 Clients × 1.000 gleichzeitige Änderungen ----------
function converge(same: boolean) {
  const srv = splitToPageDocs(doc);
  const clone = (d: Y.Doc) => { const c = new Y.Doc(); Y.applyUpdate(c, Y.encodeStateAsUpdate(d), "load"); return c; };
  const pa = ids.pages[0]!, pb = same ? pa : ids.pages[1]!;
  const a = clone(srv.pages.get(pa)!), b = clone(srv.pages.get(pb)!);
  const edit = (d: Y.Doc, tag: string) => {
    const list = Object.keys(readPageNodes(d));
    for (let i = 0; i < 1000; i++) setNodeFields(d, list[(i * 7919) % list.length]!, { name: `${tag}${i}`, opacity: (i % 10) / 10 });
  };
  const [, te] = time(() => { edit(a, "A"); edit(b, "B"); });
  const [, t] = time(() => {
    for (const [c, id] of [[a, pa], [b, pb]] as [Y.Doc, NodeId][]) {
      const s = srv.pages.get(id)!;
      const u = Y.encodeStateAsUpdate(c, Y.encodeStateVector(s));
      const ch = collectNodeChanges(s, () => Y.applyUpdate(s, u, "remote"));
      forwardMovedChanges(s, ch, (p) => srv.pages.get(p));
    }
    for (const [c, id] of [[a, pa], [b, pb]] as [Y.Doc, NodeId][]) Y.applyUpdate(c, Y.encodeStateAsUpdate(srv.pages.get(id)!, Y.encodeStateVector(c)), "remote");
  });
  const ok = JSON.stringify(nodesMap(a).toJSON()) === JSON.stringify(nodesMap(srv.pages.get(pa)!).toJSON())
    && JSON.stringify(nodesMap(b).toJSON()) === JSON.stringify(nodesMap(srv.pages.get(pb)!).toJSON());
  row(`Konvergenz 2 × 1.000 Änderungen, ${same ? "gleiche Seite" : "verschiedene Seiten"}`, `${te.toFixed(0)} ms`, `${t.toFixed(0)} ms`, ok ? "konvergiert" : "FEHLER");
}
row("", "Ändern", "Abgleich");
converge(false);
converge(true);
