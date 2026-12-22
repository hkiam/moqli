/**
 * Messung Ablageformat v2 (docs/19 Phase 2.2) am synthetischen Großdokument:
 *   node --expose-gc --import tsx apps/server/test/perf/storage-v2-bench.ts [knoten]
 * Misst: geschriebene Bytes je Speichern bei Änderung auf einer Seite (v1, v2 mit Rückfall, nur v2) und
 * Heap/Zeit für ein Seitenpaket aus v2 gegenüber dem Volldokument.
 */
import { performance } from "node:perf_hooks";
import { isDeepStrictEqual } from "node:util";
import { gunzipSync, gzipSync } from "node:zlib";
import { buildChildIndex, unpackGlyphs, type MoqliDocument } from "@moqli/model";
import { bigDocument } from "../../../../packages/model/test/perf/bigdoc.ts";
import type { BlobStore } from "../../src/blobs.ts";
import { clientDocumentGz } from "../../src/documents.ts";
import { buildPackage, clearPackageCaches, packageRequest, v2SourceFor } from "../../src/pagepackage.ts";
import { FileStore, type StorageOptions } from "../../src/storage.ts";
import { setup, testApp } from "../helpers.ts";

const gc = (globalThis as { gc?: () => void }).gc;
if (!gc) console.warn("Ohne --expose-gc sind die Speicherwerte ungenau");
const heap = () => { gc?.(); gc?.(); return process.memoryUsage().heapUsed; };
const mb = (b: number) => `${(b / 1024 / 1024).toFixed(1)} MB`;
const row = (label: string, ...vals: string[]) => console.log(`${label.padEnd(56)} ${vals.map((v) => v.padStart(12)).join(" ")}`);

const n = Number(process.argv[2] ?? 100_000);
const t = await testApp();
const ctx = await setup(t.app);
const { doc, ids } = bigDocument({ target: n });
console.log(`Knoten: ${Object.keys(doc.nodes).length}, Seiten: ${ids.pages.length + 1}`);

/** Objektspeicher, der geschriebene Bytes zählt */
const counting = (inner: BlobStore) => {
  const c = { bytes: 0, puts: 0 };
  const store: BlobStore = {
    kind: inner.kind,
    put: async (k, b, ct) => { c.bytes += b.length; c.puts++; await inner.put(k, b, ct); },
    get: (k) => inner.get(k), removePrefix: (p) => inner.removePrefix(p), list: (p) => inner.list(p), sizes: (p) => inner.sizes(p),
  };
  return { store, c };
};

// Autosave: ein Bildschirm auf einer Seite geändert
const changed: MoqliDocument = { ...doc, nodes: { ...doc.nodes, [ids.screens[0]!]: { ...doc.nodes[ids.screens[0]!]!, name: "geändert" } } };
const content = (d: MoqliDocument) => ({ report: {}, document: d, documentGz: () => gzipSync(JSON.stringify(d)), clientDocGz: () => clientDocumentGz(d), digestGz: gzipSync("{}") });

async function saveBytes(label: string, opts: StorageOptions) {
  const { store, c } = counting(t.services.blobs);
  const files = new FileStore(t.services.db, store, opts);
  const meta = await t.services.docs.createBlank(ctx.projectId, ctx.ownerId, label);
  const m = { source: meta.source, stats: meta.stats, pages: meta.pages };
  await files.addVersion(meta.id, null, m, content(doc));
  const first = c.bytes;
  c.bytes = 0; c.puts = 0;
  const t0 = performance.now();
  await files.addVersion(meta.id, null, m, content(changed));
  row(label, mb(first), mb(c.bytes), `${c.puts} Objekte`, `${(performance.now() - t0).toFixed(0)} ms`);
  return meta.id;
}

row("Speichern (erste Version / Autosave mit Änderung auf 1 Seite)", "erste", "Autosave", "Objekte", "Zeit");
await saveBytes("v1 (MOQLI_STORAGE_V2=0)", { v2: false });
await saveBytes("v2 + v1-Rückfall (Standard)", { v1Compat: true });
const v2id = await saveBytes("nur v2 (MOQLI_STORAGE_V1_COMPAT=0)", { v1Compat: false });

// Seitenpaket einer typischen Seite: aus dem Volldokument (Client-Dokument einlesen) gegen v2
const files = new FileStore(t.services.db, t.services.blobs, { v1Compat: false });
const r = packageRequest([ids.pages[0]!], [], true);
const clientGz = clientDocumentGz(changed);
console.log();
row("Seitenpaket (typische Seite, kalt)", "Heap", "Zeit", "Paket gzip");
clearPackageCaches();
let h0 = heap();
let t0 = performance.now();
const full = unpackGlyphs(JSON.parse(gunzipSync(clientGz).toString("utf8")) as MoqliDocument);
const a = buildPackage({ doc: full, children: buildChildIndex(full) }, r);
let dt = performance.now() - t0;
row("aus Volldokument (bisher)", mb(heap() - h0), `${dt.toFixed(0)} ms`, `${(a.length / 1024).toFixed(0)} KB`);
void full.name;

clearPackageCaches();
h0 = heap();
t0 = performance.now();
const src = (await v2SourceFor(files, v2id, 0, r))!;
const b = buildPackage(src, r);
dt = performance.now() - t0;
row("aus Ablage v2", mb(heap() - h0), `${dt.toFixed(0)} ms`, `${(b.length / 1024).toFixed(0)} KB`);
void src.doc.name;
t0 = performance.now();
const src2 = (await v2SourceFor(files, v2id, 0, packageRequest([ids.pages[1]!], [], true)))!;
buildPackage(src2, r);
row("aus Ablage v2, zweite Seite (Teile-Cache warm)", "", `${(performance.now() - t0).toFixed(0)} ms`, "");
const [ja, jb] = [a, b].map((x) => JSON.parse(gunzipSync(x).toString("utf8")) as unknown);
console.log(`Paket inhaltsgleich: ${isDeepStrictEqual(ja, jb)}, byte-gleich: ${a.equals(b)}`);
const m = (await files.readManifest(v2id))!;
console.log(`Manifest: ${mb(gzipSync(JSON.stringify(m)).length)} gzip (davon Index Knoten → Teil ${mb(gzipSync(JSON.stringify(m.pages.map((p) => p.parts))).length)})`);
await t.close();
