/**
 * Messung der Editor- und Serverpfade an einer synthetischen großen Datei.
 *   npx tsx packages/model/test/perf/bench.ts [knoten]
 */
import { performance } from "node:perf_hooks";
import { gzipSync } from "node:zlib";
import { buildChildIndex, fromYDoc, layoutInstance, materializeTree, planOps, resolveTree, toYDoc, Y, findByAddress, pageOf } from "../../src/index.ts";
import { bigDocument } from "./bigdoc.ts";

const n = Number(process.argv[2] ?? 100_000);
const t = <T>(label: string, fn: () => T, reps = 1): T => {
  let out!: T;
  const t0 = performance.now();
  for (let i = 0; i < reps; i++) out = fn();
  const ms = (performance.now() - t0) / reps;
  console.log(`${label.padEnd(58)} ${ms.toFixed(1).padStart(9)} ms`);
  return out;
};

const { doc, ids } = t("Datei erzeugen", () => bigDocument({ target: n }));
console.log(`Knoten: ${Object.keys(doc.nodes).length}`);
const children = t("buildChildIndex", () => buildChildIndex(doc), 3);
t("JSON.stringify Dokument", () => JSON.stringify(doc).length);
const json = JSON.stringify(doc);
t("JSON.parse Dokument", () => JSON.parse(json));
t("gzip Dokument", () => gzipSync(json).length);

const page = ids.pages[0]!;
t("resolveTree: eine App-Shell-Instanz", () => resolveTree(doc, ids.shellInstances[0]!, { children }), 5);
t("resolveTree: alle Bildschirme einer Seite", () => { let k = 0; for (const s of children.get(page) ?? []) { const r = resolveTree(doc, s.id, { children }); if (r) k++; } return k; });
t("resolveTree: Bibliotheksseite (alle Komponenten)", () => { let k = 0; for (const s of children.get(ids.libPage) ?? []) { const r = resolveTree(doc, s.id, { children }); if (r) k++; } return k; });
t("materializeTree: App-Shell-Instanz", () => materializeTree(doc, ids.shellInstances[0]!, { children }), 5);
t("layoutInstance: App-Shell-Instanz", () => layoutInstance(doc, ids.shellInstances[0]!, children), 3);
t("findByAddress: tiefe Adresse", () => findByAddress(doc, `${ids.shellInstances[0]};${"x"}`, children), 5);
t("pageOf", () => pageOf(doc, ids.shellInstances[0]!), 100);

t("planOps: update name an Shell-Instanz", () => planOps(doc, [{ op: "update", id: ids.shellInstances[0]!, props: { name: "Neu" } } as never], { newId: () => `n${Math.random()}` }));
t("planOps: 40 × create (Rahmen + Text)", () => planOps(doc, Array.from({ length: 40 }, (_, k) => ({ op: "create", type: k % 2 ? "text" : "frame", parent: ids.screens[k % 10]!, props: { name: `neu ${k}` } }) as never), { newId: () => `n${Math.random()}` }));
t("planOps: 5 Befehle (update name)", () => planOps(doc, ids.screens.slice(0, 5).map((id) => ({ op: "update", id, props: { name: "x" } }) as never), { newId: () => `n${Math.random()}` }));

const ydoc = t("toYDoc", () => toYDoc(doc));
t("fromYDoc", () => fromYDoc(ydoc));
const full = t("Y.encodeStateAsUpdate (volle Synchronisation)", () => Y.encodeStateAsUpdate(ydoc));
console.log(`Update: ${(full.length / 1e6).toFixed(1)} MB`);
t("gzip volle Synchronisation", () => gzipSync(full).length);
t("Y.encodeStateVector", () => Y.encodeStateVector(ydoc), 10);
t("Y.applyUpdate in neues Doc (Client öffnet Live)", () => { const d = new Y.Doc(); Y.applyUpdate(d, full); return d; });

// Szene einer Seite wie im Viewer (CanvasKit, CPU): Bilder aufzeichnen + Trefferliste
const { loadCanvasKit } = await import("../../../render/src/node.ts");
const { createContext } = await import("../../../render/src/render.ts");
const { buildPageScene } = await import("../../../../apps/web/src/scene.ts");
const ck = await loadCanvasKit();
const ctx = t("createContext (inkl. Kindindex)", () => createContext(ck, doc, new Map()));
t("buildPageScene: Client-Seite (25 Bildschirme)", () => buildPageScene(ctx, page).dispose());
t("buildPageScene: Bibliotheksseite", () => buildPageScene(ctx, ids.libPage).dispose());

// Je Änderung im Editor (Live-Spiegel): dateiweite Durchläufe (veraltete Einträge, Farb-Modes)
{
  const { DocMirror, setNodeFields, deprecatedUsage, colorModeCollections } = await import("../../src/index.ts");
  const yd = toYDoc(doc);
  const mirror = new DocMirror(yd);
  deprecatedUsage(mirror.doc); colorModeCollections(mirror.doc);
  t("je Änderung: Spiegel + deprecatedUsage + colorModeCollections (Ø 10)", () => {
    setNodeFields(yd, ids.screens[0]!, { name: `x${Math.random()}` });
    deprecatedUsage(mirror.doc); colorModeCollections(mirror.doc);
  }, 10);
  t("je Änderung: nur Spiegel (Ø 10)", () => { setNodeFields(yd, ids.screens[0]!, { name: `x${Math.random()}` }); }, 10);
}
