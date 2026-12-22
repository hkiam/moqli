/**
 * Messung Phase 4 (docs/19): Heap der Server-Massenfunktionen an einer synthetischen Datei mit ≈ 100.000 Knoten,
 * bisheriger Weg („alt“, nachgebaut) gegen den neuen. Jede Messung läuft in einem eigenen Prozess.
 *
 *   node --expose-gc --max-old-space-size=8192 --import tsx tools/messung-phase4.ts [knoten]
 *
 * Gemessen je Vorgang: Heap-Zuwachs direkt danach (ohne GC; Näherung für die Spitze), was nach GC bleibt, Dauer und
 * Zahl der Vollumwandlungen (fromYDoc). Die Live-Dokumente (Y.Docs) selbst liegen vorher schon im Speicher – wie im
 * Server, wo LiveDocs sie hält – und zählen nicht zum Zuwachs; ihre Größe steht unter „Größen“.
 */
import { spawnSync } from "node:child_process";
import { gunzipSync, gzipSync } from "node:zlib";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import {
  buildChildIndex, buildLibrary, componentCatalog, followComponent, fromYDoc, fromYDocCalls, layoutInstance, libraryInstanceCounts,
  libraryInstancesOfYDoc, libraryPrefix, libraryUsage, refreshFromLibrary, skeletonOfYDoc, toYDoc, updateNodes, addPaths, setTableEntries,
  insertNodes, deleteNodes, followChangedComponents, diffLibraries, migrateDocument, Y,
  type LibraryImport, type MoqliDocument, type Node, type NodeId,
} from "@moqli/model";
import { bigDocument } from "../packages/model/test/perf/bigdoc.ts";
import { liveDocumentOf } from "../apps/server/src/livedocument.ts";
import { localCatalog } from "../apps/server/src/queries.ts";
import { writeLibraryImport } from "../apps/server/src/libraries.ts";

const N = Number(process.argv[2] ?? 100_000);
const scenario = process.argv[3];
const LIB = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const FILES = 5;

const gc = () => { (globalThis as { gc?: () => void }).gc?.(); (globalThis as { gc?: () => void }).gc?.(); };
const mb = (b: number) => (b / 1048576).toFixed(0);
const heap = () => process.memoryUsage().heapUsed;

/** Live-Dokument wie in LiveDocs: aus dem kodierten Stand geladen */
function liveYDoc(doc: MoqliDocument): Y.Doc {
  const u = Y.encodeStateAsUpdate(toYDoc(doc));
  const yd = new Y.Doc();
  Y.applyUpdate(yd, u);
  return yd;
}

/** Bibliothek (eigene Komponenten) und Nutzerdatei (Kopien mit Bibliotheksbezug, Schlüssel wie bei echten Übernahmen) */
function libraryDoc(): MoqliDocument { return bigDocument({ target: N, prefix: "", libraryId: LIB }).doc; }
function userDoc(): MoqliDocument {
  const pre = libraryPrefix(LIB);
  const { doc } = bigDocument({ target: N, prefix: pre, libraryId: LIB });
  for (const n of Object.values(doc.nodes)) if (n.library) n.library = { ...n.library, key: `${LIB}:${n.id.slice(pre.length)}`, version: 1 };
  return doc;
}

/** n Dateien nacheinander auswerten */
const files = <T>(n: number, fn: () => T): T[] => Array.from({ length: n }, fn);

function measure(label: string, op: () => unknown) {
  gc();
  const h0 = heap(), c0 = fromYDocCalls.count, t0 = performance.now();
  let keep: unknown = op();
  const ms = performance.now() - t0, h1 = heap(), calls = fromYDocCalls.count - c0;
  gc();
  const h2 = heap();
  keep = undefined; void keep;
  console.log(JSON.stringify({ label, peakMb: Number(mb(h1 - h0)), keptMb: Number(mb(h2 - h0)), ms: Math.round(ms), fromYDoc: calls }));
}

// ---------------------------------------------------------------- bisherige Wege (nachgebaut, Stand vor Phase 4)

function followOld(b: MoqliDocument, a: MoqliDocument, componentIds: Iterable<NodeId>): Record<NodeId, Partial<Node>> {
  const ids = new Set(componentIds);
  const out: Record<NodeId, Partial<Node>> = {};
  if (!ids.size) return out;
  const insts = Object.values(a.nodes).filter((n) => n.type === "instance" && n.component && ids.has(n.component.componentId));
  if (!insts.length) return out;
  const nodes = { ...a.nodes };
  for (const inst of insts) {
    const cid = inst.component!.componentId;
    const old = b.nodes[cid], comp = a.nodes[cid];
    if (!old || !comp) continue;
    const p = followComponent(inst, old, comp);
    if (Object.keys(p).length) { out[inst.id] = p; nodes[inst.id] = { ...inst, ...p }; }
  }
  const work = { ...a, nodes };
  const index = buildChildIndex(work);
  for (const inst of insts) for (const [k, c] of Object.entries(layoutInstance(work, inst.id, index))) out[k] = { ...out[k], ...c };
  return out;
}
function writeImportOld(ydoc: Y.Doc, doc: MoqliDocument, r: LibraryImport) {
  addPaths(ydoc, r.paths, "agent");
  if (Object.keys(r.assets).length) setTableEntries(ydoc, "assets", r.assets, "agent");
  if (Object.keys(r.collections).length) setTableEntries(ydoc, "variableCollections", r.collections, "agent");
  if (Object.keys(r.variables).length) setTableEntries(ydoc, "variables", r.variables, "agent");
  if (Object.keys(r.styles).length) setTableEntries(ydoc, "styles", r.styles, "agent");
  if (r.nodes.length) insertNodes(ydoc, r.nodes, "agent");
  if (r.remove.length) deleteNodes(ydoc, doc, r.remove, "agent");
  const replaced = r.nodes.filter((n) => n.type === "component" && doc.nodes[n.id]).map((n) => n.id);
  const follow = followOld(doc, fromYDoc(ydoc), replaced);
  if (Object.keys(follow).length) updateNodes(ydoc, follow, "agent");
}

// ---------------------------------------------------------------- Szenarien

const scenarios: Record<string, () => void> = {
  groessen() {
    gc(); const h0 = heap();
    const yd = liveYDoc(userDoc());
    gc(); const h1 = heap();
    const full = fromYDoc(yd);
    gc(); const h2 = heap();
    const sk = skeletonOfYDoc(yd, ["type", "parentId", "position", "name", "library", "component", "internal"], ["styles", "variables"]);
    gc(); const h3 = heap();
    console.log(JSON.stringify({ label: "Größen", knoten: Object.keys(full.nodes).length, ydocMb: Number(mb(h1 - h0)), fromYDocMb: Number(mb(h2 - h1)), geruestMb: Number(mb(h3 - h2)) }));
    void sk;
  },
  "list-alt"() {
    const doc = fromYDoc(liveYDoc(libraryDoc()));
    const children = buildChildIndex(doc);
    measure("list_components ×5 alt (Katalog je Aufruf)", () => { let k = 0; for (let i = 0; i < 5; i++) k += componentCatalog(doc, children, 5000, { maxValues: 12 }).length; return k; });
  },
  "list-neu"() {
    const doc = fromYDoc(liveYDoc(libraryDoc()));
    const children = buildChildIndex(doc);
    measure("list_components ×5 neu (Katalog je Stand gemerkt)", () => { let k = 0; for (let i = 0; i < 5; i++) k += localCatalog(doc, children, 12).length; return k; });
  },
  "impact-alt"() {
    const lib = liveYDoc(libraryDoc());
    const files = Array.from({ length: FILES }, () => liveYDoc(userDoc()));
    const prev = buildLibrary(libraryDoc(), LIB, "Kit", 1);
    measure(`library_impact alt (${FILES} Nutzerdateien, je fromYDoc)`, () => {
      const next = buildLibrary(fromYDoc(lib), LIB, "Kit", 2);
      const diff = diffLibraries(prev, next);
      const touched = new Set(diff.changes.filter((c) => c.kind === "component" && c.change !== "added").map((c) => c.key));
      return files.map((yd) => {
        const doc = fromYDoc(yd);
        let instances = 0;
        for (const [key, c] of libraryInstanceCounts(doc, LIB)) if (touched.has(key) || !touched.size) instances += c.instances;
        return { version: libraryUsage(doc).get(LIB)?.version ?? null, instances };
      });
    });
  },
  "impact-neu"() {
    const lib = liveYDoc(libraryDoc());
    const files = Array.from({ length: FILES }, () => liveYDoc(userDoc()));
    const prev = buildLibrary(libraryDoc(), LIB, "Kit", 1);
    const run = () => {
      const next = buildLibrary(liveDocumentOf({ ydoc: lib, rev: 0 }), LIB, "Kit", 2);
      const diff = diffLibraries(prev, next);
      const touched = new Set(diff.changes.filter((c) => c.kind === "component" && c.change !== "added").map((c) => c.key));
      return files.map((yd) => {
        const u = libraryInstancesOfYDoc(yd, LIB);
        let instances = 0;
        for (const [key, c] of u.counts) if (touched.has(key) || !touched.size) instances += c.instances;
        return { version: u.version, instances };
      });
    };
    measure(`library_impact neu (${FILES} Nutzerdateien, Gerüst je Datei)`, run);
    measure(`library_impact neu, zweiter Aufruf (Bibliothek gemerkt)`, run);
  },
  // Nutzerdateien nicht geöffnet (gespeichert, ohne Live-Änderungen): bisher öffnete jede Datei ihr Live-Dokument
  // (JSON lesen, Y.Doc bauen) und LiveDocs hielt bis zu 4 davon; neu wird das gespeicherte Dokument nur kurz gelesen.
  "impact-alt-geschlossen"() {
    const gz = gzipSync(JSON.stringify(userDoc()));
    const cache: Y.Doc[] = [];
    measure(`library_impact alt, ${FILES} gespeicherte Dateien (Live-Dokument je Datei geöffnet, LiveDocs hält 4)`, () => files(FILES, () => {
      const yd = toYDoc(migrateDocument(JSON.parse(gunzipSync(gz).toString("utf8")) as MoqliDocument));
      cache.push(yd); if (cache.length > 4) cache.shift();
      const doc = fromYDoc(yd);
      return { version: libraryUsage(doc).get(LIB)?.version ?? null, counts: libraryInstanceCounts(doc, LIB).size };
    }));
    void cache;
  },
  "impact-neu-geschlossen"() {
    const gz = gzipSync(JSON.stringify(userDoc()));
    measure(`library_impact neu, ${FILES} gespeicherte Dateien (gespeichertes Dokument kurz gelesen)`, () => files(FILES, () => {
      const doc = migrateDocument(JSON.parse(gunzipSync(gz).toString("utf8")) as MoqliDocument);
      return { version: libraryUsage(doc).get(LIB)?.version ?? null, counts: libraryInstanceCounts(doc, LIB).size };
    }));
  },
  "update-alt"() {
    const v2 = libraryDoc();
    v2.nodes["button"] = { ...v2.nodes["button"]!, cornerRadius: 8, autoLayout: { ...v2.nodes["button"]!.autoLayout!, padding: { top: 8, right: 20, bottom: 8, left: 20 } } };
    const snap = buildLibrary(v2, LIB, "Kit", 2);
    const yd = liveYDoc(userDoc());
    measure("update_library alt (fromYDoc ×2, Vollsuche, Kopie der Knotentabelle)", () => {
      const doc = fromYDoc(yd);
      const r = refreshFromLibrary(doc, snap, {});
      yd.transact(() => writeImportOld(yd, doc, r), "agent");
      return Object.keys(r.components).length;
    });
  },
  "update-neu"() {
    const v2 = libraryDoc();
    v2.nodes["button"] = { ...v2.nodes["button"]!, cornerRadius: 8, autoLayout: { ...v2.nodes["button"]!.autoLayout!, padding: { top: 8, right: 20, bottom: 8, left: 20 } } };
    const snap = buildLibrary(v2, LIB, "Kit", 2);
    const yd = liveYDoc(userDoc());
    measure("update_library neu (eine Umwandlung, Index, Ansicht beim Zugriff)", () => {
      const doc = fromYDoc(yd);
      const r = refreshFromLibrary(doc, snap, {});
      yd.transact(() => writeLibraryImport(yd, doc, r), "agent");
      return Object.keys(r.components).length;
    });
  },
};
void followChangedComponents;

if (scenario) {
  scenarios[scenario]!();
} else {
  const self = fileURLToPath(import.meta.url);
  console.log(`Messung Phase 4 mit ${N} Knoten je Datei (Node ${process.version})`);
  for (const s of Object.keys(scenarios)) {
    const r = spawnSync(process.execPath, ["--expose-gc", "--max-old-space-size=8192", "--import", "tsx", self, String(N), s], { encoding: "utf8", maxBuffer: 1 << 24 });
    if (r.status !== 0) { console.error(`${s}: Fehler\n${r.stderr}`); continue; }
    for (const line of r.stdout.trim().split("\n")) console.log(line);
  }
}
