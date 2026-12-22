/**
 * Weitere dateiweite Abfragen für seitenweise geöffnete große Dateien (docs/19, Strang Q). Der Browser kennt dann nur
 * die geladenen Seiten; diese Abfragen liefern schmale Listen über alle Seiten – mit denselben Funktionen, die der
 * Browser für die geladenen Seiten rechnet:
 *
 *   GET /api/files/:id/index/devassets         Assets im Dev Mode (Exporte, Icons, Bilder) je Seite – gespeicherter Stand
 *   GET /api/files/:id/index/frames[?live=1]   oberste Bildschirme je Seite (Prototyp-Ziele, Usability-Tests)
 *   GET /api/files/:id/index/patterns[?live=1] Musterquellen und ihre Verwendung je Seite
 *
 * Ohne `live` kommt alles aus dem gespeicherten Stand (Seite für Seite aus Ablage v2 wie fileindex.ts, je Version
 * gemerkt). Mit `live=1` (Editor beim seitenweisen Bearbeiten) aus dem Live-Stand über `LiveDocs.mapPages` – ohne
 * Seiten-Docs zu laden, unveränderte Seiten aus der Ablage; Dateien ohne seitenweisen Live-Stand fallen auf den
 * gespeicherten Stand zurück.
 */
import { pageFrames, pagePatternSources, patternUses, type FrameEntry, type Node, type NodeId, type PatternSourceEntry } from "@moqli/model";
import { pageDevAssets, type DevAssetMark } from "@moqli/io-code";
import { stateOf } from "./fileindex.ts";
import type { Services } from "./services.ts";

export interface DevAssetIndex {
  version: number;
  pages: { id: NodeId; name: string; assets: DevAssetMark[] }[];
  total: number;
  truncated: boolean;
}
export interface FrameIndex { version: number; live: boolean; pages: { id: NodeId; name: string; frames: FrameEntry[] }[] }
export interface PatternIndex {
  version: number; live: boolean;
  pages: { id: NodeId; name: string; sources: PatternSourceEntry[]; uses: Record<NodeId, number> }[];
}

/** Höchstzahlen (Listen im Browser bleiben bedienbar) */
export const WHOLE_FILE_LIMITS = { devAssets: 5000, framesPerPage: 2000, sourcesPerPage: 2000 };

/** je Datei@Version gemerkt (wenige Einträge, ältere Stände fallen heraus) */
const cache = new Map<string, Promise<unknown>>();
function memo<T>(key: string, make: () => Promise<T>): Promise<T> {
  let p = cache.get(key) as Promise<T> | undefined;
  if (p) { cache.delete(key); cache.set(key, p); return p; }
  p = make();
  p.catch(() => { if (cache.get(key) === p) cache.delete(key); });
  cache.set(key, p);
  while (cache.size > 24) cache.delete(cache.keys().next().value!);
  return p;
}

/** Merkspeicher leeren (Tests) */
export function clearWholeFileIndex() { cache.clear(); }

/** Knoten der Seite (ohne Seitenknoten und Hülle) aus einer Seitenquelle */
function ownNodes(children: Map<NodeId, Node[]>, pageId: NodeId): Record<NodeId, Node> {
  const out: Record<NodeId, Node> = {};
  const stack = [...(children.get(pageId) ?? [])];
  while (stack.length) { const n = stack.pop()!; out[n.id] = n; for (const c of children.get(n.id) ?? []) stack.push(c); }
  return out;
}

/** Oberste Ebenen einer Seite in Ebenenreihenfolge (aus den Knoten der Seite) */
function topOf(nodes: Record<NodeId, Node>, pageId: NodeId): Node[] {
  return Object.values(nodes).filter((n) => n.parentId === pageId).sort((a, b) => (a.position < b.position ? -1 : a.position > b.position ? 1 : a.id < b.id ? -1 : 1));
}

/**
 * `fn` je sichtbarer Seite über ihre eigenen Knoten: aus dem Live-Stand (seitenweise, `live`) bzw. dem gespeicherten
 * Stand. `key` benennt das Ergebnis für den Merkspeicher unveränderter Seiten im Live-Stand.
 */
async function perPage<T>(s: Services, fileId: string, live: boolean, key: string, fn: (pageId: NodeId, nodes: Record<NodeId, Node>) => T): Promise<{ version: number; live: boolean; pages: { id: NodeId; name: string; value: T }[] }> {
  const st = await stateOf(s, fileId);
  if (live) {
    const r = await s.live.mapPages(fileId, `q-${key}`, (c) => ({ pageId: c.pageId, value: fn(c.pageId, c.nodes) }));
    if (r) {
      const pages: { id: NodeId; name: string; value: T }[] = [];
      for (const { pageId, value } of r.pages) {
        const page = r.head.nodes[pageId];
        if (page && !page.internal) pages.push({ id: pageId, name: page.name, value });
      }
      return { version: st.version, live: true, pages };
    }
  }
  return memo(`${fileId}@${st.version}|${key}`, async () => {
    const pages: { id: NodeId; name: string; value: T }[] = [];
    for await (const { page, src } of st.sources(st.visible)) pages.push({ id: page.id, name: page.name, value: fn(page.id, ownNodes(src.children, page.id)) });
    return { version: st.version, live: false, pages };
  });
}

/**
 * Wert je Seite aus dem gespeicherten Stand über **alle** Seiten (auch interne), je Datei@Version gemerkt – ohne
 * Live-Stand. Für Berichte beim reinen Ansehen (Schriften, Strang AE): Ein Live-Stand würde beim ersten Mal die ganze
 * Datei in Seiten-Docs aufteilen (100k: ≈ 7–10 s Serverarbeit), obwohl niemand bearbeitet.
 */
export function storedAllPages<T>(s: Services, fileId: string, key: string, fn: (pageId: NodeId, nodes: Record<NodeId, Node>) => T): Promise<{ version: number; pages: T[] }> {
  return stateOf(s, fileId).then((st) => memo(`${fileId}@${st.version}|all-${key}`, async () => {
    const pages: T[] = [];
    for await (const { page, src } of st.sources(st.pages)) pages.push(fn(page.id, ownNodes(src.children, page.id)));
    return { version: st.version, pages };
  }));
}

/** Assets im Dev Mode über alle sichtbaren Seiten (gespeicherter Stand; Icons und Bilder je Datei einmal) */
export async function devAssetIndex(s: Services, fileId: string): Promise<DevAssetIndex> {
  const st = await stateOf(s, fileId);
  return memo(`${fileId}@${st.version}|devassets`, async () => {
    const pages: DevAssetIndex["pages"] = [];
    const seen = new Set<string>();
    let total = 0, kept = 0;
    for await (const { page, src } of st.sources(st.visible)) {
      const assets = pageDevAssets(src.doc, src.children, page.id, seen);
      total += assets.length;
      const room = Math.max(0, WHOLE_FILE_LIMITS.devAssets - kept);
      if (assets.length) pages.push({ id: page.id, name: page.name, assets: assets.slice(0, room) });
      kept += Math.min(room, assets.length);
    }
    return { version: st.version, pages, total, truncated: total > kept };
  });
}

/** Oberste Bildschirme je sichtbarer Seite */
export async function frameIndex(s: Services, fileId: string, live: boolean): Promise<FrameIndex> {
  const r = await perPage(s, fileId, live, "frames", (pageId, nodes) => pageFrames(topOf(nodes, pageId)).slice(0, WHOLE_FILE_LIMITS.framesPerPage));
  return { version: r.version, live: r.live, pages: r.pages.map((p) => ({ id: p.id, name: p.name, frames: p.value })) };
}

/** Musterquellen und ihre Verwendung je sichtbarer Seite */
export async function patternIndex(s: Services, fileId: string, live: boolean): Promise<PatternIndex> {
  const r = await perPage(s, fileId, live, "patterns", (pageId, nodes) => ({ sources: pagePatternSources(nodes, pageId).slice(0, WHOLE_FILE_LIMITS.sourcesPerPage), uses: patternUses(Object.values(nodes)) }));
  return { version: r.version, live: r.live, pages: r.pages.map((p) => ({ id: p.id, name: p.name, ...p.value })) };
}
