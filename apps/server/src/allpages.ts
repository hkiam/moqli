/**
 * Dateiweite Abfragen großer Dateien ohne das ganze Dokument (docs/19, Strang AK).
 *
 * Abfragen über alle Seiten (`search_nodes`, `list_components`, `get_file_outline` ohne Seite, `list_specs`, Tokens …)
 * lasen bisher über `loadCurrent` das ganze gespeicherte Dokument (100k Knoten: ≈ 0,9 GB Spitze, ≈ 0,5 GB bleiben im
 * Zwischenspeicher) und setzten bei Live-Änderungen zusätzlich den ganzen Live-Stand zusammen. Hier läuft die Abfrage
 * Seite für Seite über denselben aktuellen Stand wie `loadCurrent`:
 *
 *   - mit Live-Änderungen: `LiveDocs.mapPages` – unveränderte Seiten aus der Ablage v2 außerhalb der Warteschlange,
 *     geladene bzw. geänderte Seiten aus ihrem Doc bzw. Abbild;
 *   - ohne Live-Änderungen: die Seiten des gespeicherten Stands aus der Ablage v2 (Manifest und Seiten-Blobs), ohne den
 *     Live-Stand zu öffnen.
 *
 * Ergebnisse unveränderter Seiten werden je Prüfsumme und `key` gemerkt (livepages.ts, gleicher Merkspeicher für
 * beide Wege) – `fn` muss deshalb nur vom Inhalt der Seite abhängen und kleine Ergebnisse liefern. Was über Seiten
 * hinweg zusammengehört (Reihenfolge, Grenzen, Namen anderer Seiten), rechnet der Aufrufer danach.
 *
 * undefined heißt: wie bisher über das ganze Dokument (kleine Dateien wie bei `loadDocFor`, gespeicherter Stand schon
 * geladen, keine Ablage v2 im aktuellen Modellstand, Datei nicht seitenweise, `scopedReadOff` in Tests).
 */
import { MODEL_VERSION, type MoqliDocument, type Node, type NodeId } from "@moqli/model";
import type { FileMeta } from "./storage.ts";
import { mapStoredPage, type PageContent } from "./livepages.ts";
import { manifestFor } from "./pagepackage.ts";
import { documentOf, type ManifestV2 } from "./storagev2.ts";
import { wantsPackages, type ScopedReadDeps } from "./scopedread.ts";

export interface PagesResult<T> {
  meta: FileMeta;
  /** Kopf des aktuellen Stands: Wurzel, Seitenknoten, Knoten außerhalb von Seiten, alle Tabellen */
  head: MoqliDocument;
  /** Ergebnis je Seite in der Reihenfolge des Kopfs (gelöschte Seiten fehlen) */
  pages: { id: NodeId; value: T }[];
  from: "live" | "stored";
}

/** Zähler für Tests und Messungen */
export const allPagesStats = { live: 0, stored: 0, fallbacks: 0 };

/** `fn` je Seite des aktuellen Stands (siehe oben); undefined → ganzes Dokument wie bisher */
export async function currentPages<T>(d: ScopedReadDeps, fileId: string, key: string, fn: (c: PageContent) => T, opts: { visibleOnly?: boolean } = {}): Promise<PagesResult<T> | undefined> {
  const meta = await d.files.get(fileId);
  if (!meta || !wantsPackages(d, fileId, meta)) return undefined;
  // beide Wege merken dieselbe Form ({ id, value }) unter demselben Schlüssel
  const each = (c: PageContent) => ({ id: c.pageId, value: fn(c) });
  // `visibleOnly`: interne Seiten (Bibliothekskopien) gar nicht erst lesen – sie fehlen dann im Ergebnis
  const only = opts.visibleOnly ? (n: Node) => !n.internal : undefined;
  if (await d.live.dirty(fileId)) {
    const r = await d.live.mapPages(fileId, `ak:${key}`, each, only);
    if (!r) { allPagesStats.fallbacks++; return undefined; }
    allPagesStats.live++;
    return { meta, head: r.head, pages: r.pages, from: "live" };
  }
  const st = await storedHead(d, fileId, meta);
  if (!st) return undefined;
  const { m, head } = st;
  const pages: { id: NodeId; value: T }[] = [];
  for (const p of m.pages) if (!only || only(p.node)) pages.push(await mapStoredPage(d.files, fileId, p, `ak:${key}`, each));
  allPagesStats.stored++;
  return { meta, head, pages, from: "stored" };
}

/** Kopf des aktuellen Stands (Variablen, Stile, Seitenknoten) ohne Seiten; undefined → ganzes Dokument wie bisher */
export async function currentHead(d: ScopedReadDeps, fileId: string): Promise<{ meta: FileMeta; head: MoqliDocument } | undefined> {
  const meta = await d.files.get(fileId);
  if (!meta || !wantsPackages(d, fileId, meta)) return undefined;
  if (await d.live.dirty(fileId)) {
    const head = await d.live.headDocument(fileId);
    return head ? { meta, head } : undefined;
  }
  const st = await storedHead(d, fileId, meta);
  return st && { meta, head: st.head };
}

/** Manifest und Kopf des gespeicherten Stands (Ablage v2); undefined → ganzes Dokument wie bisher */
async function storedHead(d: ScopedReadDeps, fileId: string, meta: FileMeta): Promise<{ m: ManifestV2; head: MoqliDocument } | undefined> {
  // gespeicherter Stand schon geladen: dann ist er billiger
  if (d.docs.peekSettled(fileId)) return undefined;
  const m = await manifestFor(d.files, fileId, meta.version).catch(() => undefined);
  // Seiten-Blobs gelten nur im aktuellen Modellstand; Inhalte direkt unter der Wurzel, die keine Seite sind, stehen im
  // ganzen Dokument außerhalb von Seiten – selten, dann wie bisher
  if (!m || (m.head.modelVersion ?? 0) !== MODEL_VERSION || m.pages.some((p) => p.node.type !== "page")) { allPagesStats.fallbacks++; return undefined; }
  const nodes: Record<NodeId, Node> = { [m.root.id]: m.root };
  for (const p of m.pages) nodes[p.id] = p.node;
  for (const n of m.loose) nodes[n.id] = n;
  return { m, head: documentOf(m, nodes, { ...m.paths }) };
}

/** Liegt `n` (Knoten einer Seite) im Teilbaum der Seite? Knoten ohne Weg zur Seite zählen im ganzen Dokument nicht. */
export function reachesPage(nodes: Record<NodeId, Node>, pageId: NodeId, n: Node, memo?: Map<NodeId, boolean>): boolean {
  const path: NodeId[] = [];
  let cur: Node | undefined = n, ok = false;
  for (let i = 0; cur && i < 1000; i++) {
    const known = memo?.get(cur.id);
    if (known !== undefined) { ok = known; break; }
    if (cur.parentId === pageId) { path.push(cur.id); ok = true; break; }
    path.push(cur.id);
    cur = cur.parentId ? nodes[cur.parentId] : undefined;
  }
  if (memo) for (const id of path) memo.set(id, ok);
  return ok;
}

/** Katalogknoten einer Seite: Komponenten und Sets (nur die Knoten selbst) */
export interface PageCatalog {
  nodes: Node[];
  /** Knoten im Teilbaum der Seite, deren Elternknoten kein Katalogknoten ist (Rahmen, Abschnitte …) */
  lifted: NodeId[];
}

const isComponent = (n: Node) => n.type === "component" || n.type === "component-set";

/**
 * Katalog einer Seite für `catalogDocument` (hängt nur vom Inhalt der Seite ab, wird gemerkt). Nur Komponenten und
 * Sets – Bibliothekskopien anderer Art (die ganze interne Bibliotheksseite) braucht keine dieser Abfragen.
 */
export function pageCatalog(c: PageContent): PageCatalog {
  const nodes = Object.values(c.nodes).filter(isComponent);
  const memo = new Map<NodeId, boolean>();
  const lifted = nodes.filter((n) => n.parentId !== c.pageId && !isComponent(c.nodes[n.parentId ?? ""] ?? ({} as Node)) && reachesPage(c.nodes, c.pageId, n, memo)).map((n) => n.id);
  return { nodes, lifted };
}

/**
 * Kopf plus alle Katalogknoten der Datei als Dokument: genügt für Komponentenkatalog, Instanz-Infos (Komponente, Set,
 * Eigenschaften, Tausch-Ziele) und Seiten der Komponenten. Knoten, deren Elternknoten kein Katalogknoten ist, hängen
 * hier direkt an ihrer Seite (Kopie) – so findet `pageOf` die Seite wie im ganzen Dokument; Knoten ohne Weg zur Seite
 * bleiben ohne Seite. Reihenfolge: Kopf, dann Seite für Seite (wie das zusammengesetzte Dokument).
 */
export function catalogDocument(head: MoqliDocument, pages: { id: NodeId; value: { cat: PageCatalog } }[]): MoqliDocument {
  const nodes: Record<NodeId, Node> = { ...head.nodes };
  for (const { id, value } of pages) {
    const lifted = new Set(value.cat.lifted);
    for (const n of value.cat.nodes) nodes[n.id] = lifted.has(n.id) ? { ...n, parentId: id } : n;
  }
  return { ...head, nodes };
}
