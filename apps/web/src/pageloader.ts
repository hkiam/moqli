/**
 * Seitenweises Ansehen großer Dateien (docs/19, Phase 2.4; ADR 0006).
 *
 * Der Browser lädt Kopf plus aktuelle Seite samt Abhängigkeitshülle als Seitenpaket (`pagePackage`), weitere Seiten bei
 * Bedarf, und gibt nicht mehr benötigte Seiten nach einem Knotenbudget wieder frei (LRU, die aktuelle Seite bleibt).
 * Fehlen beim Zeichnen Knoten (Komponente einer Instanz, Ziel einer Interaktion), werden sie gezielt nachgeladen.
 *
 * Server: `GET /api/files/:id/package?pages=…&packed=1` bzw. `POST …/package {pages, nodes, packed}`. Ältere Server ohne
 * diesen Endpunkt (404) bedient derselbe Code-Pfad clientseitig aus dem Volldokument (`localPackages`).
 */
import { buildChildIndex, pagePackage, type MoqliDocument, type Node, type NodeId, type PartialDocument } from "@moqli/model";

/** Ab dieser Knotenzahl öffnet der Viewer eine Datei seitenweise (docs/19, 2.6) */
export const PARTIAL_MIN_NODES = 20_000;
/** Knotenbudget für geladene Seitenpakete im Browser; die aktuelle Seite wird nie verdrängt */
export const PAGE_BUDGET = 60_000;
/** Höchstzahl Knoten-IDs je Nachlade-Anfrage (Vertrag des Servers) */
export const MAX_NODE_REQUEST = 2000;

/** `?partial=1` erzwingt seitenweises Laden (E2E), `?partial=0` schaltet es ab; sonst `undefined` */
export function partialPreference(search: string | URLSearchParams): boolean | undefined {
  const v = (typeof search === "string" ? new URLSearchParams(search) : search).get("partial");
  return v === "1" || v === "true" ? true : v === "0" || v === "false" ? false : undefined;
}

/**
 * Schalter für Entwicklung und E2E (`localStorage["moqli.partial"]` = "1"/"0"): wie `?partial=…`, gilt für alle Dateien
 * dieses Browsers. Die Adresse geht vor.
 */
export function storedPartialPreference(): boolean | undefined {
  try { return partialPreference(`?partial=${localStorage.getItem("moqli.partial") ?? ""}`); } catch { return undefined; }
}

interface MetaLike { stats?: { nodes?: number }; pages?: { nodeCount?: number }[] }

/** Knotenzahl einer Datei laut Metadaten (Statistik, sonst Summe der Seiten) */
export function metaNodeCount(meta: MetaLike): number {
  const s = meta.stats?.nodes;
  if (typeof s === "number" && s > 0) return s;
  return (meta.pages ?? []).reduce((a, p) => a + (p.nodeCount ?? 0), 0);
}

/** Datei seitenweise öffnen? Schalter in der Adresse geht vor, sonst ab `PARTIAL_MIN_NODES` Knoten */
export function wantPartial(meta: MetaLike, pref?: boolean): boolean {
  if (pref !== undefined) return pref;
  return metaNodeCount(meta) >= PARTIAL_MIN_NODES;
}

/** Anfrage an den Paket-Endpunkt */
export interface PackageRequest { pages?: NodeId[]; nodes?: NodeId[] }
/** Holt ein Seitenpaket (Server oder clientseitiger Rückfall) */
export type PackageFetcher = (req: PackageRequest) => Promise<PartialDocument>;

/**
 * Rückfall ohne Paket-Endpunkt: lädt das Volldokument einmal und schneidet daraus Pakete wie der Server
 * (gleiche Funktion `pagePackage`). Das Volldokument bleibt dafür im Speicher – nur für ältere Server.
 */
export function localPackages(loadFull: () => Promise<MoqliDocument>): PackageFetcher {
  let full: Promise<{ doc: MoqliDocument; children: Map<NodeId, Node[]> }> | undefined;
  return async (req) => {
    full ??= loadFull().then((doc) => ({ doc, children: buildChildIndex(doc) }));
    let f;
    try { f = await full; } catch (e) { full = undefined; throw e; }
    return pagePackage(f.doc, f.children, req.pages ?? [], req.nodes ?? []);
  };
}

/** Fehler, an dem man einen Server ohne Paket-Endpunkt erkennt (allgemeines 404 der API, 405, 501) */
export function isMissingEndpoint(e: unknown): boolean {
  const x = e as { status?: number; message?: string; code?: string };
  if (x?.status === 405 || x?.status === 501) return true;
  return x?.status === 404 && !x.code && (x.message === "Nicht gefunden" || x.message === "Not Found");
}

/** Server-Pakete mit Rückfall: meldet der Server den Endpunkt nicht (ältere Version), gilt ab dann `fallback` */
export function withFallback(server: PackageFetcher, fallback: PackageFetcher): PackageFetcher & { usesFallback: () => boolean } {
  let useLocal = false;
  const f = async (req: PackageRequest) => {
    if (useLocal) return fallback(req);
    try { return await server(req); } catch (e) {
      if (!isMissingEndpoint(e)) throw e;
      useLocal = true;
      return fallback(req);
    }
  };
  return Object.assign(f, { usesFallback: () => useLocal });
}

interface Entry {
  /** vollständig geladene Seite des Pakets (fehlt bei Kopf- und Knotenpaketen) */
  page?: NodeId;
  /** Knotenpakete gehören zu der Seite, für die sie nachgeladen wurden, und werden mit ihr verdrängt */
  owner?: NodeId;
  pkg: PartialDocument;
  size: number;
  /** Ladezeitpunkt (Tabellen wie Variablen und Stile kommen aus dem jüngsten Paket) */
  at: number;
}

/**
 * Teil-Dokument aus Seitenpaketen: lädt Seiten und Knoten nach, verdrängt nach Budget (LRU) und setzt daraus ein
 * `PartialDocument` zusammen. Jedes Paket enthält Wurzel, alle Seitenknoten und die Tabellen; daher reicht jede
 * Teilmenge der Pakete für ein gültiges Dokument.
 */
export class PageCache {
  private entries: Entry[] = [];
  private loading = new Map<NodeId, Promise<PartialDocument>>();
  private tick = 0;
  /** nachgefragte Knoten, die es auch im vollständigen Dokument nicht gibt (z. B. nicht übernommene Bibliothekskomponenten) */
  readonly absent = new Set<NodeId>();
  private composed: PartialDocument | undefined;
  /** schon samt Teilbaum nachgeladene Knoten */
  private subtrees = new Set<NodeId>();
  /** zuletzt angezeigte Seite (wird nie verdrängt) */
  current: NodeId | undefined;

  constructor(private fetcher: PackageFetcher, readonly budget = PAGE_BUDGET) {}

  /** zusammengesetztes Teil-Dokument (nach `open`) */
  get doc(): PartialDocument {
    if (!this.composed) throw new Error("Seitenpakete noch nicht geladen");
    return this.composed;
  }

  /** geladene Knoten insgesamt (Summe der Pakete, Überschneidungen doppelt) */
  get size(): number { return this.entries.reduce((a, e) => a + e.size, 0); }

  /** vollständig geladene Seiten in LRU-Reihenfolge (zuletzt benutzte zuletzt) */
  get pages(): NodeId[] { return this.entries.filter((e) => e.page).map((e) => e.page!); }

  hasPage(page: NodeId): boolean { return this.entries.some((e) => e.page === page); }

  /**
   * Erste Anfrage: Kopf plus Startseite in einem Paket; `nodes` (z. B. verlinkte Ebene) zusätzlich samt Hülle und
   * Vorfahren. Ohne Seite nur der Kopf.
   */
  async open(start: { page?: NodeId | undefined; nodes?: NodeId[] | undefined } = {}): Promise<PartialDocument> {
    const nodes = start.nodes?.filter(Boolean) ?? [];
    const pkg = await this.fetcher({ ...(start.page ? { pages: [start.page] } : { pages: [] }), ...(nodes.length ? { nodes: nodes.slice(0, MAX_NODE_REQUEST) } : {}) });
    const page = start.page && pkg.partial?.pages.includes(start.page) ? start.page : undefined;
    this.add(pkg, page ? { page } : {});
    if (page) this.current = page;
    for (const id of nodes) if (!pkg.nodes[id]) this.absent.add(id);
    return this.compose();
  }

  /** Seite sicherstellen (lädt nach, verdrängt andere nach Budget) und als aktuelle Seite merken */
  async ensurePage(page: NodeId): Promise<PartialDocument> {
    this.current = page;
    const have = this.entries.find((e) => e.page === page);
    if (have) { this.touch(page); return this.composed ? this.composed : this.compose(); }
    let p = this.loading.get(page);
    if (!p) {
      p = (async () => {
        try {
          const pkg = await this.fetcher({ pages: [page] });
          if (!this.hasPage(page)) this.add(pkg, { page });
          this.evict();
          return this.compose();
        } finally { this.loading.delete(page); }
      })();
      this.loading.set(page, p);
    }
    return p;
  }

  /**
   * Knoten (Teilbäume samt Hülle und Vorfahren) nachladen, soweit sie fehlen und nicht als nicht vorhanden bekannt
   * sind. Liefert `undefined`, wenn nichts zu laden war.
   */
  async ensureNodes(ids: Iterable<NodeId>, opts: { subtree?: boolean } = {}): Promise<PartialDocument | undefined> {
    const doc = this.composed;
    // `subtree`: auch vorhandene (flach geladene) Knoten samt Teilbaum holen, z. B. ein Variantenset – je Knoten einmal
    if (opts.subtree) {
      const fresh = [...new Set(ids)].filter((id) => id && !this.subtrees.has(id));
      if (!fresh.length) return undefined;
      for (const id of fresh) this.subtrees.add(id);
      const pkg = await this.fetcher({ pages: [], nodes: fresh.slice(0, MAX_NODE_REQUEST) });
      this.add(pkg, this.current ? { owner: this.current } : {});
      this.evict();
      return this.compose();
    }
    // Seitenknoten liegen flach im Kopf; als Ziel (z. B. Prototyp „zur Seite“) braucht es ihren Inhalt
    const lacking = (id: NodeId) => !doc?.nodes[id] || (doc.nodes[id]!.type === "page" && !doc.partial?.pages.includes(id));
    const want = [...new Set(ids)].filter((id) => id && lacking(id) && !this.absent.has(id));
    if (!want.length) return undefined;
    // sofort als angefragt merken, damit gleichzeitige Meldungen nicht doppelt laden
    for (const id of want) this.absent.add(id);
    for (let i = 0; i < want.length; i += MAX_NODE_REQUEST) {
      const chunk = want.slice(i, i + MAX_NODE_REQUEST);
      const pkg = await this.fetcher({ pages: [], nodes: chunk });
      this.add(pkg, this.current ? { owner: this.current } : {});
    }
    const next = this.compose();
    for (const id of want) if (next.nodes[id] && next.nodes[id]!.type !== "page") this.absent.delete(id);
    this.evict();
    return this.compose();
  }

  private add(pkg: PartialDocument, where: { page?: NodeId; owner?: NodeId }) {
    this.entries.push({ ...where, pkg, size: Object.keys(pkg.nodes).length, at: ++this.tick });
  }

  /** Seite (und ihre Knotenpakete) als zuletzt benutzt markieren */
  private touch(page: NodeId) {
    const mine = this.entries.filter((e) => e.page === page || e.owner === page);
    this.entries = [...this.entries.filter((e) => !mine.includes(e)), ...mine];
  }

  /** Älteste Seiten verdrängen, bis das Budget passt; die aktuelle Seite (samt Knotenpaketen) bleibt */
  private evict() {
    const keep = this.current;
    const group = (e: Entry) => e.page ?? e.owner;
    // reines Kopfpaket ist überflüssig, sobald Seitenpakete da sind (jedes Paket enthält den Kopf)
    if (this.entries.some((e) => group(e) !== undefined)) this.entries = this.entries.filter((e) => group(e) !== undefined);
    while (this.size > this.budget) {
      const victim = this.entries.find((e) => group(e) !== keep);
      if (!victim) break;
      const g = group(victim);
      this.entries = this.entries.filter((e) => e !== victim && (g === undefined || group(e) !== g));
      this.subtrees.clear(); // verdrängte Teilbäume dürfen wieder geladen werden
    }
  }

  private compose(): PartialDocument {
    if (!this.entries.length) throw new Error("Seitenpakete noch nicht geladen");
    const latest = this.entries.reduce((a, e) => (e.at > a.at ? e : a));
    const nodes: Record<NodeId, Node> = {};
    const paths: Record<string, string> = {};
    const assets: MoqliDocument["assets"] = {};
    const pages = new Set<NodeId>();
    for (const e of this.entries) {
      Object.assign(nodes, e.pkg.nodes);
      Object.assign(paths, e.pkg.paths);
      Object.assign(assets, e.pkg.assets);
      if (e.page) pages.add(e.page);
    }
    // jüngstes Paket gewinnt bei gleichen Knoten (neuester Stand)
    Object.assign(nodes, latest.pkg.nodes);
    this.composed = { ...latest.pkg, nodes, paths, assets, partial: { pages: [...pages], nodeCounts: { ...latest.pkg.partial?.nodeCounts } } };
    return this.composed;
  }
}

/** Ziele von Prototyp-Aktionen (Navigation, Variantenwechsel, Overlays, je Größenklasse, in Bedingungen) */
export function actionTargets(value: unknown, out: Set<NodeId> = new Set()): Set<NodeId> {
  if (!value || typeof value !== "object") return out;
  if (Array.isArray(value)) { for (const v of value) actionTargets(v, out); return out; }
  const o = value as Record<string, unknown>;
  if (Array.isArray(o.actions)) {
    for (const a of o.actions as Record<string, unknown>[]) {
      if (!a || typeof a !== "object") continue;
      if (typeof a.target === "string" && a.target) out.add(a.target);
      if (a.adaptive && typeof a.adaptive === "object") for (const t of Object.values(a.adaptive)) if (typeof t === "string" && t) out.add(t);
      if (Array.isArray(a.branches)) for (const b of a.branches) actionTargets(b, out);
    }
  }
  if (Array.isArray(o.interactions)) actionTargets(o.interactions, out);
  return out;
}

/** Ziele von Interaktionen in `doc`, die dort fehlen (Player muss sie vor dem Start nachladen) */
export function missingProtoTargets(doc: MoqliDocument): NodeId[] {
  const out = new Set<NodeId>();
  for (const n of Object.values(doc.nodes)) {
    if (n.prototype) actionTargets(n.prototype, out);
    for (const o of n.component?.overrides ?? []) if (o.props.prototype) actionTargets(o.props.prototype, out);
  }
  const pages = (doc as PartialDocument).partial?.pages;
  return [...out].filter((id) => !doc.nodes[id] || (pages && doc.nodes[id]!.type === "page" && !pages.includes(id)));
}

/**
 * Prototyp-Ziele transitiv nachladen (A → B auf anderer Seite → C …), höchstens `rounds` Runden. Liefert das letzte
 * Dokument (oder `undefined`, wenn nichts fehlte).
 */
export async function ensureProtoTargets(cache: PageCache, rounds = 6): Promise<PartialDocument | undefined> {
  let last: PartialDocument | undefined;
  for (let i = 0; i < rounds; i++) {
    const next = await cache.ensureNodes(missingProtoTargets(cache.doc));
    if (!next) break;
    last = next;
  }
  return last;
}

/** Sammelt fehlende Knoten über einen kurzen Zeitraum und lädt sie gemeinsam nach */
export function missingBatcher(load: (ids: NodeId[]) => void, delay = 30): (id: NodeId) => void {
  let pending = new Set<NodeId>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  return (id) => {
    pending.add(id);
    timer ??= setTimeout(() => { const ids = [...pending]; pending = new Set(); timer = undefined; load(ids); }, delay);
  };
}

/** Verständliche Meldung für Ladefehler großer Dateien (Speicher, Abbruch, Netz) mit nächstem Schritt */
export function loadErrorMessage(e: unknown, partial: boolean): string {
  const err = e as { name?: string; message?: string; status?: number };
  const msg = String(err?.message ?? e ?? "");
  if (err?.name === "RangeError" || /out of memory|allocation failed|Invalid string length|Array buffer allocation/i.test(msg)) {
    return partial
      ? "Die Seite ist zu groß für den Speicher des Browsers. Bitte eine kleinere Seite öffnen oder die Datei aufteilen."
      : "Die Datei ist zu groß für den Speicher des Browsers. Bitte seitenweise öffnen (Adresse mit „?partial=1“) oder die Datei aufteilen.";
  }
  if (err?.name === "AbortError" || /aborted|abgebrochen/i.test(msg)) return "Das Laden wurde abgebrochen. Bitte die Seite neu laden.";
  if (err?.name === "TypeError" && /fetch|network/i.test(msg)) return "Keine Verbindung zum Server. Bitte Netzwerk prüfen und neu laden.";
  return msg || "Die Datei ließ sich nicht laden.";
}
