/**
 * Lade-Worker (docs/19, Phase 1.2): holt Dokumente und Seitenpakete, liest das JSON ein und bringt ältere Stände auf
 * den aktuellen Modellstand – alles abseits der Oberfläche. An den Hauptthread geht das Dokument in Portionen
 * (Kopf, dann Knoten je `chunk` Knoten als JSON-Text oder strukturiert geklont), damit keine einzelne Aufgabe den Tab lange blockiert; die
 * Glyphen bleiben dabei gepackt und werden im Hauptthread Portion für Portion entpackt (geteilte Arrays wie bei
 * `unpackGlyphs`). Protokoll und Gegenstück: docloader.ts.
 */
/// <reference lib="webworker" />
import { MODEL_VERSION, migrateDocument, packGlyphs, type MoqliDocument } from "@moqli/model";
import type { DocWorkerIn, DocWorkerOut } from "./docloader.ts";

const scope = self as unknown as DedicatedWorkerGlobalScope;
const post = (m: DocWorkerOut) => scope.postMessage(m);

async function load(m: DocWorkerIn) {
  const t0 = performance.now();
  const res = await fetch(m.url, {
    method: m.method, ...(m.cache ? { cache: m.cache } : {}),
    ...(m.body !== undefined ? { body: JSON.stringify(m.body), headers: { "content-type": "application/json" } } : {}),
  });
  // Antwort-Header da: der Hauptthread misst nur bis hierher, ob das Laden auf eine Verbindung wartet (loadwatch.ts)
  post({ id: m.id, t: "headers" });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
    post({ id: m.id, t: "http", status: res.status, statusText: res.statusText, data });
    return;
  }
  let doc = (await res.json()) as MoqliDocument;
  const tParsed = performance.now();
  // ältere Stände hier vollständig umwandeln und wieder packen, damit gleiche Glyphenfolgen geteilt bleiben
  if (!(doc.modelVersion >= MODEL_VERSION)) doc = packGlyphs(migrateDocument(doc));
  const { nodes, ...head } = doc;
  const ids = Object.keys(nodes);
  post({ id: m.id, t: "head", head, total: ids.length });
  for (let i = 0; i < ids.length; i += m.chunk) {
    const part: MoqliDocument["nodes"] = {};
    for (const id of ids.slice(i, i + m.chunk)) part[id] = nodes[id]!;
    post(m.mode === "clone" ? { id: m.id, t: "nodes", part } : { id: m.id, t: "nodes", json: JSON.stringify(part) });
  }
  post({ id: m.id, t: "done", ms: { fetch: Math.round(tParsed - t0), worker: Math.round(performance.now() - t0) } });
}

scope.onmessage = (e: MessageEvent<DocWorkerIn>) => {
  const m = e.data;
  load(m).catch((err: unknown) => {
    const x = err as { name?: string; message?: string };
    post({ id: m.id, t: "fail", name: x?.name ?? "Error", message: x?.message ?? String(err) });
  });
};
