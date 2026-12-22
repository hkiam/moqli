/**
 * Brücke zwischen einem **Arbeits-Y.Doc** mit der bisherigen Dateistruktur (crdt.ts: `meta`, `nodes`, `paths`, Tabellen)
 * und dem Kopf-Y.Doc samt Seiten-Y.Docs einer seitenweise bearbeiteten Datei (ADR 0006, docs/19a Abschnitt 12).
 *
 * Wozu: Der Editor (≈ 190 Schreibstellen), die Server-Funktionen mit `LiveDocs.change` und ältere Clients schreiben in
 * EIN Y.Doc mit Dateistruktur. Die Brücke hält dieses Arbeits-Doc feldweise mit den Docs synchron, in denen die Knoten
 * wirklich liegen – ohne dass jede Schreibstelle wissen muss, welches Doc zuständig ist:
 *
 *   Arbeits-Doc → Kopf/Seiten („weiterleiten“): Jede Transaktion im Arbeits-Doc (außer den eigenen Übernahmen) wird
 *     feldweise an das zuständige Doc weitergegeben, in EINER Transaktion je Doc und mit derselben Herkunft (der
 *     Browser-UndoManager je Seite erfasst damit die eigenen Änderungen). Zuständig ist das Doc, auf dessen Seite der
 *     Knoten hängt (Elternkette im Arbeits-Doc; Seitenknoten und Wurzel → Kopf). Neue Pfade gehen an die Docs der
 *     Knoten, die sie benutzen; Tabellen und Metadaten an den Kopf.
 *   Kopf/Seiten → Arbeits-Doc („übernehmen“): fremde Änderungen (Server, andere Clients, Rückgängig je Seite) werden
 *     feldweise ins Arbeits-Doc übernommen (Herkunft `inOrigin`, wird nicht zurückgeleitet). Verschobene Knoten
 *     (Grabsteine) verschwinden bzw. erscheinen auf der Zielseite, wenn sie angehängt ist.
 *
 * Modus „client“ (Browser): Die Abhängigkeitshülle anderer Seiten liegt schreibgeschützt im Arbeits-Doc (`setClosure`)
 * bzw. – mit `closureOverlay` (Strang F) – gar nicht im Arbeits-Doc, sondern als einfache Objekte beim Aufrufer (der
 * Spiegel blendet sie ein, `DocMirror.setOverlay`). Änderungen daran, Umhängen auf eine andere Seite und Knoten ohne
 * zuständige Seite werden zurückgenommen und gemeldet (`onReject`, bei der Hülle samt den versuchten Feldwerten, damit
 * der Browser die Seite laden und die Änderung danach anwenden kann) – seitenübergreifende Vorgänge laufen als
 * Server-Operation (crosspage.ts).
 * Angesehene Seiten (Strang W, nur „client“ mit `closureOverlay`): Eine Seite, die nur angezeigt wird, liegt ebenfalls nur
 * als einfache Objekte vor (`setView`, Spiegel-Überlagerung) – ohne Seiten-Doc und ohne Kopie im Arbeits-Doc. Schreibt der
 * Editor darauf, bevor ihr Seiten-Doc angehängt ist, bleibt die Änderung im Arbeits-Doc stehen (sichtbar, nicht
 * zurückgenommen) und wird zurückgehalten (`onDeferred` → der Aufrufer hängt die Seite an); `addPage` leitet sie danach
 * als eine Transaktion mit der Herkunft des Schreibenden weiter (ein Rückgängig-Schritt). Bestehende Ebenen schreiben
 * dabei nur die gegenüber der Ansicht geänderten Felder, damit fremde Änderungen anderer Felder erhalten bleiben.
 * Modus „server“: Umhängen auf eine andere Seite wird zu `moveNodesToPage` (Grabsteine wie bei der Server-Operation);
 * Knoten außerhalb des Arbeits-Docs findet `pageOfNode` (Index), Seiten-Docs liefert `loadPage`.
 *
 * Kosten: O(geänderte Knoten) je Transaktion; das Arbeits-Doc hält Kopf + angehängte Seiten + Hülle (also nur das, was
 * der Editor ohnehin zeigt), auf dem Server bei der Gesamtsicht die ganze Datei.
 */
import * as Y from "yjs";
import type { Node, NodeId } from "./index.ts";
import { moveNodesToPage } from "./crosspage.ts";
import { collectPathIds, HEAD_TABLES, metaMap, movedMap, nodesMap, pageStatsMap, pathsMap, readYNode, type HeadTable } from "./pagedocs.ts";
import { isCompactDoc, isCompactNodeMap, nodeYMapFor, setNodeField } from "./compactnodes.ts";
import { sameJsonValue } from "./crdt.ts";

/** Schlüssel des Kopf-Docs in Eigentümerangaben */
export const BRIDGE_HEAD = "\u0000head";

type Key = string;
type RejectReason = "readonly" | "crosspage" | "unknown";

export interface PageBridgeOptions {
  /** „client“ (Browser, Standard) oder „server“ (siehe Dateikopf) */
  mode?: "client" | "server";
  /** Herkunft der Übernahmen ins Arbeits-Doc (Standard „remote“: der Editor zieht dann nichts nach) */
  inOrigin?: unknown;
  /** Herkunft beim Schreiben der Hülle (wird nicht weitergeleitet) */
  closureOrigin?: unknown;
  /** Server: Seiten-Doc, das nicht angehängt ist (vorher geladen; synchron) */
  loadPage?: (pageId: NodeId) => Y.Doc | undefined;
  /** Server: Seite eines Knotens, der nicht im Arbeits-Doc liegt (Index) */
  pageOfNode?: (id: NodeId) => NodeId | undefined;
  /**
   * zurückgenommene Änderungen (Client). Bei „readonly“ (Hülle) stehen in `attempts` je Knoten die versuchten Feldwerte
   * gegenüber dem Stand der Hülle (undefined = Feld entfernt); gelöschte Hüllenknoten fehlen dort.
   */
  onReject?: (ids: NodeId[], reason: RejectReason, attempts?: Map<NodeId, Partial<Node>>) => void;
  /**
   * Client: Hülle nicht ins Arbeits-Doc schreiben, sondern hierhin melden (neue bzw. geänderte und entfernte Knoten);
   * der Aufrufer blendet sie schreibgeschützt ein (Strang F: Arbeits-Doc nur für Seiten, die bearbeitet werden)
   */
  closureOverlay?: (upsert: Node[], remove: NodeId[]) => void;
  /**
   * Client (Strang W): Der Editor hat auf eine nur angesehene Seite geschrieben (`setView`); die Änderung wird
   * zurückgehalten, bis die Seite angehängt ist – der Aufrufer sollte sie jetzt laden. Synchron im Weiterleiten.
   */
  onDeferred?: (pageId: NodeId) => void;
}

interface Attached { doc: Y.Doc; off: () => void }

const json = (v: unknown) => JSON.stringify(v);
const SKIP_META = new Set(["paged", "kind", "pageId"]);
const TABLES = HEAD_TABLES.filter((t) => t !== "paths") as Exclude<HeadTable, "paths">[];

export class PageDocBridge {
  private readonly pages = new Map<NodeId, Attached>();
  /** lebendige Knoten im Arbeits-Doc → Doc, aus dem sie stammen (Kopf oder Seite) */
  private readonly owner = new Map<NodeId, Key>();
  /** Hülle (schreibgeschützt; lebendige Knoten haben Vorrang) */
  private closure = new Map<NodeId, Node>();
  private closurePaths: Record<string, string> = {};
  /** angesehene Seiten (Strang W): Seite → ihre Knoten als einfache Objekte; Knoten → Seite */
  private readonly views = new Map<NodeId, Map<NodeId, Node>>();
  private readonly viewOf = new Map<NodeId, NodeId>();
  /** zurückgehaltene Schreibvorgänge je angesehener Seite (Knoten im Arbeits-Doc bzw. dort gelöscht) samt Herkunft */
  private readonly deferred = new Map<NodeId, { ids: Set<NodeId>; origin: unknown }>();
  /** Seiten, die gerade in Portionen angehängt werden (`addPageSliced`): noch nicht übernommene Knoten */
  private readonly attaching = new Map<NodeId, Set<NodeId>>();
  private readonly headOff: () => void;
  private readonly workOff: () => void;
  /** gerade wird weitergeleitet (Übernahmen aus den Ziel-Docs ignorieren) */
  private forwarding = false;
  /** gerade wird übernommen (Weiterleiten ignorieren) */
  private applying = false;
  private readonly mode: "client" | "server";
  private readonly inOrigin: unknown;
  private readonly closureOrigin: unknown;
  /** Zähler der weitergeleiteten Transaktionen (Tests, Messung) */
  forwarded = 0;

  constructor(readonly work: Y.Doc, readonly head: Y.Doc, private readonly opts: PageBridgeOptions = {}) {
    this.mode = opts.mode ?? "client";
    this.inOrigin = opts.inOrigin ?? "remote";
    this.closureOrigin = opts.closureOrigin ?? "closure";
    // Arbeits-Doc mit dem Kopf füllen
    this.apply(() => {
      const meta = metaMap(work);
      metaMap(head).forEach((v, k) => { if (!SKIP_META.has(k)) meta.set(k, v); });
      const wn = nodesMap(work);
      nodesMap(head).forEach((m, id) => { wn.set(id, copyMap(m)); this.owner.set(id, BRIDGE_HEAD); });
      const wp = pathsMap(work);
      pathsMap(head).forEach((v, k) => wp.set(k, v));
      for (const t of TABLES) { const w = work.getMap<unknown>(t); head.getMap<unknown>(t).forEach((v, k) => w.set(k, v)); }
      const ws = pageStatsMap(work);
      pageStatsMap(head).forEach((v, k) => ws.set(k, v));
    }, this.inOrigin);
    this.headOff = this.attachInbound(head, BRIDGE_HEAD);
    this.workOff = this.attachWork();
  }

  // ---------- öffentliche Angaben ----------

  /** angehängte Seiten */
  get loadedPages(): NodeId[] { return [...this.pages.keys()]; }

  /** Seiten-Doc einer angehängten Seite */
  pageDoc(pageId: NodeId): Y.Doc | undefined { return this.pages.get(pageId)?.doc; }

  /** Herkunft eines Knotens im Arbeits-Doc: Kopf, Seite, „closure“ (Hülle) oder undefined */
  ownerOf(id: NodeId): "head" | "closure" | NodeId | undefined {
    const o = this.owner.get(id);
    if (o === BRIDGE_HEAD) return "head";
    if (o) return o;
    return this.closure.has(id) ? "closure" : undefined;
  }

  /** Knoten stammt aus der Hülle (nicht bearbeitbar)? Knoten angesehener Seiten sind bearbeitbar (Strang W). */
  isReadOnly(id: NodeId): boolean { return !this.owner.has(id) && !this.viewOf.has(id) && this.closure.has(id); }

  /**
   * Stand eines Knotens außerhalb des Arbeits-Docs (Hülle bzw. angesehene Seite; undefined, wenn er lebendig ist) –
   * Quelle für `setMissingNodeSource`
   */
  readOnlyNode(id: NodeId): Node | undefined {
    if (this.owner.has(id)) return undefined;
    const pg = this.viewOf.get(id);
    return (pg !== undefined ? this.views.get(pg)?.get(id) : undefined) ?? this.closure.get(id);
  }

  /** Knoten der Hülle (einfache Objekte, auch solche, die gerade lebendig sind) */
  closureNodes(): IterableIterator<Node> { return this.closure.values(); }

  /** alles, was der Spiegel überlagert: Hülle und angesehene Seiten (angesehene haben Vorrang) */
  *overlayNodes(): IterableIterator<Node> {
    for (const n of this.closure.values()) if (!this.viewOf.has(n.id)) yield n;
    for (const v of this.views.values()) yield* v.values();
  }

  /** Seite eines lebendigen Knotens bzw. eines Knotens einer angesehenen Seite (undefined für Kopf- und Hüllenknoten) */
  pageOf(id: NodeId): NodeId | undefined { const o = this.owner.get(id); return o && o !== BRIDGE_HEAD ? o : this.viewOf.get(id); }

  /** angesehene (nicht angehängte) Seiten */
  get viewedPages(): NodeId[] { return [...this.views.keys()]; }

  /** Seite mit zurückgehaltenen Schreibvorgängen (wartet aufs Anhängen)? Ohne Angabe: irgendeine */
  hasDeferred(pageId?: NodeId): boolean { return pageId === undefined ? this.deferred.size > 0 : this.deferred.has(pageId); }

  /**
   * Angesehene Seite setzen bzw. entfernen (Strang W, nur mit `closureOverlay`): ihre Knoten als einfache Objekte
   * (unveränderte behalten ihr Objekt); `paths` kommen ins Arbeits-Doc. Für angehängte Seiten ohne Wirkung. Eine Seite
   * mit zurückgehaltenen Schreibvorgängen behält ihre Ansicht unverändert, bis sie angehängt ist: Sie ist der
   * Vergleichsstand für die zurückgehaltenen Felder (`flushDeferred`) – eine neuere Ansicht schriebe sonst fremde
   * Änderungen mit dem alten Stand aus dem Arbeits-Doc zurück.
   */
  setView(pageId: NodeId, nodes: Node[] | undefined, paths?: Record<string, string>) {
    if (!this.opts.closureOverlay || this.mode !== "client") return;
    if (this.pages.has(pageId) && nodes) return;
    if (this.deferred.has(pageId)) return;
    const old = this.views.get(pageId) ?? new Map<NodeId, Node>();
    const next = new Map<NodeId, Node>();
    const changed: Node[] = [];
    for (const n of nodes ?? []) {
      const o = old.get(n.id);
      if (o && (o === n || sameJsonValue(o, n))) { next.set(n.id, o); continue; }
      next.set(n.id, n);
      changed.push(n);
    }
    const removed: NodeId[] = [];
    for (const id of old.keys()) if (!next.has(id)) { removed.push(id); this.viewOf.delete(id); }
    for (const id of next.keys()) this.viewOf.set(id, pageId);
    if (nodes) this.views.set(pageId, next); else this.views.delete(pageId);
    // entfernte Knoten der Ansicht: gilt dafür die Hülle, bleibt deren Stand sichtbar
    const back = removed.map((id) => this.closure.get(id)).filter((n): n is Node => !!n);
    this.opts.closureOverlay([...changed, ...back], removed.filter((id) => !this.closure.has(id)));
    const wp = pathsMap(this.work);
    const fresh = Object.entries(paths ?? {}).filter(([k]) => !wp.has(k));
    if (fresh.length) this.apply(() => { for (const [k, v] of fresh) wp.set(k, v); }, this.closureOrigin);
  }

  /**
   * Knoten-Update einer angesehenen Seite (Strang AH: fremde Änderungen ohne Seiten-Doc): Knoten der Ansicht ersetzen
   * (inhaltsgleiche behalten ihr Objekt) bzw. entfernen, neue Pfade ins Arbeits-Doc. Ohne Wirkung (`false`) für nicht
   * angesehene bzw. angehängte Seiten und für Seiten mit zurückgehaltenen Schreibvorgängen – deren Ansicht ist der
   * Vergleichsstand für die zurückgehaltenen Felder, das Anhängen bringt den neuen Stand ohnehin mit.
   */
  patchView(pageId: NodeId, upsert: Node[], remove: NodeId[], paths?: Record<string, string>): boolean {
    const view = this.views.get(pageId);
    if (!view || !this.opts.closureOverlay || this.mode !== "client" || this.pages.has(pageId) || this.deferred.has(pageId)) return false;
    const changed: Node[] = [];
    for (const n of upsert) {
      const o = view.get(n.id);
      if (o && (o === n || sameJsonValue(o, n))) continue;
      view.set(n.id, n);
      this.viewOf.set(n.id, pageId);
      changed.push(n);
    }
    const removed: NodeId[] = [];
    for (const id of remove) {
      if (!view.delete(id)) continue;
      // inzwischen Teil einer anderen angesehenen Seite (verschoben): dort bleibt er sichtbar
      if (this.viewOf.get(id) !== pageId) continue;
      this.viewOf.delete(id);
      removed.push(id);
    }
    // entfernte Knoten der Ansicht: gilt dafür die Hülle, bleibt deren Stand sichtbar
    const back = removed.map((id) => this.closure.get(id)).filter((n): n is Node => !!n);
    if (changed.length || removed.length) this.opts.closureOverlay([...changed, ...back], removed.filter((id) => !this.closure.has(id)));
    const wp = pathsMap(this.work);
    const fresh = Object.entries(paths ?? {}).filter(([k]) => !wp.has(k));
    if (fresh.length) this.apply(() => { for (const [k, v] of fresh) wp.set(k, v); }, this.closureOrigin);
    return true;
  }

  /**
   * Angehängte Seite wieder nur ansehen (Strang AH, nach einer Ruhezeit ohne eigene Änderungen): Ihre Knoten bleiben als
   * einfache Objekte sichtbar, das Seiten-Doc wird abgehängt (der Aufrufer gibt es frei). `current` liefert den gezeigten
   * Stand eines Knotens (Spiegel) – dieselben Objekte, damit der Spiegel nichts als geändert meldet und die Szene nichts
   * neu aufzeichnet. Nicht während des Anhängens in Portionen und nicht mit zurückgehaltenen Schreibvorgängen (`false`).
   */
  detachToView(pageId: NodeId, current: (id: NodeId) => Node | undefined): boolean {
    if (!this.opts.closureOverlay || this.mode !== "client" || !this.pages.has(pageId) || this.attaching.has(pageId) || this.deferred.has(pageId)) return false;
    const wn = nodesMap(this.work);
    const view = new Map<NodeId, Node>();
    for (const [id, k] of this.owner) {
      if (k !== pageId) continue;
      const m = wn.get(id);
      const n = current(id) ?? (m ? readYNode(m) : undefined);
      if (!n) continue;
      view.set(id, n);
      this.viewOf.set(id, pageId);
    }
    this.views.set(pageId, view);
    // erst als Überlagerung (gleiche Objekte wie lebendig: keine Meldung), dann abhängen (fällt still auf sie zurück)
    this.opts.closureOverlay([...view.values()], []);
    this.removePage(pageId);
    return true;
  }

  // ---------- Seiten und Hülle ----------

  /** Seiten-Doc anhängen: seine Knoten erscheinen im Arbeits-Doc (verdrängen gleichnamige Hüllenknoten) */
  addPage(pageId: NodeId, doc: Y.Doc) {
    if (this.pages.has(pageId)) this.removePage(pageId);
    this.pages.set(pageId, { doc, off: this.attachInbound(doc, pageId) });
    const ids: NodeId[] = [];
    const moved = movedMap(doc);
    nodesMap(doc).forEach((_m, id) => { if (!moved.has(id)) ids.push(id); });
    // angesehene Seite (Strang W): zurückgehaltene Schreibvorgänge behalten ihren Stand im Arbeits-Doc
    const held = this.deferred.get(pageId);
    this.deferred.delete(pageId);
    const view = this.views.get(pageId);
    this.apply(() => {
      for (const id of ids) { if (held?.ids.has(id)) this.owner.set(id, pageId); else this.syncIn(id); }
      const wp = pathsMap(this.work);
      pathsMap(doc).forEach((v, k) => { if (!wp.has(k)) wp.set(k, v); });
    }, this.inOrigin);
    // Knoten der Ansicht sind jetzt lebendig; solche, die es im Seiten-Doc nicht (mehr) gibt, verschwinden
    if (view) this.retireView(pageId, view);
    if (held?.ids.size) this.flushDeferred(pageId, doc, held, view);
  }

  /**
   * Wie `addPage`, aber die Knoten der Seite kommen in Portionen ins Arbeits-Doc (je höchstens ≈ `budgetMs`, dazwischen
   * `pause()`) – nur für eine angesehene Seite (Strang W, Client): Ihre Knoten liegen als Überlagerung schon im Spiegel,
   * Zwischenstände zeigen also überall den vollen Inhalt (lebendige Knoten haben Vorrang, inhaltsgleiche tauscht der
   * Spiegel still). Ohne Ansicht bzw. auf dem Server wie `addPage` am Stück.
   *
   * Reihenfolge: Zurückgehaltene Schreibvorgänge gehen zuerst an das Seiten-Doc (die Änderung, die das Anhängen
   * ausgelöst hat, wird sofort gesendet), dann folgen die übrigen Knoten. Schreibt der Editor währenddessen auf einen
   * noch nicht übernommenen Knoten, wird das wie bei einer angesehenen Seite zurückgehalten und am Ende weitergeleitet;
   * fremde Änderungen daran übernimmt die Brücke sofort. Wird die Seite währenddessen abgehängt, endet das Anhängen
   * (Ergebnis `false`, der Aufrufer räumt die Seite ab – Review 28.11.; sonst `true`).
   * Messung docs/19 „Stand Strang AD“: 21k Ebenen am Stück ≈ 0,5 s in einer Aufgabe.
   */
  async addPageSliced(pageId: NodeId, doc: Y.Doc, opts: {
    pause: () => Promise<void>; budgetMs?: number; now?: () => number;
    /** zurückgehaltene Schreibvorgänge stehen im Seiten-Doc (vor den Portionen; der Aufrufer sendet jetzt) */
    onForwarded?: () => void;
  }): Promise<boolean> {
    const view = this.views.get(pageId);
    if (!view || this.mode !== "client") { this.addPage(pageId, doc); return true; }
    if (this.pages.has(pageId)) this.removePage(pageId);
    const entry: Attached = { doc, off: this.attachInbound(doc, pageId) };
    this.pages.set(pageId, entry);
    const moved = movedMap(doc);
    const pending = new Set<NodeId>();
    nodesMap(doc).forEach((_m, id) => { if (!moved.has(id)) pending.add(id); });
    this.attaching.set(pageId, pending);
    const now = opts.now ?? (() => performance.now());
    const budget = opts.budgetMs ?? 25;
    const live = () => this.pages.get(pageId) === entry;
    try {
      // zurückgehaltene Schreibvorgänge zuerst (sie behalten ihren Stand im Arbeits-Doc)
      const first = this.deferred.get(pageId);
      this.deferred.delete(pageId);
      if (first?.ids.size) {
        for (const id of first.ids) if (pending.delete(id)) this.owner.set(id, pageId);
        this.flushDeferred(pageId, doc, first, view);
        opts.onForwarded?.();
      }
      const ids = [...pending];
      let i = 0;
      while (i < ids.length) {
        if (!live()) return false;
        const t = now();
        this.apply(() => {
          while (i < ids.length) {
            const id = ids[i++]!;
            if (!pending.delete(id) || this.owner.has(id) || this.deferred.get(pageId)?.ids.has(id)) continue;
            this.syncIn(id);
            if (now() - t > budget) break;
          }
        }, this.inOrigin);
        if (i < ids.length) await opts.pause();
      }
      if (!live()) return false;
      const held = this.deferred.get(pageId);
      this.deferred.delete(pageId);
      if (held) for (const id of held.ids) if (nodesMap(doc).has(id) && !moved.has(id)) this.owner.set(id, pageId);
      this.apply(() => {
        const wp = pathsMap(this.work);
        pathsMap(doc).forEach((v, k) => { if (!wp.has(k)) wp.set(k, v); });
      }, this.inOrigin);
      this.retireView(pageId, this.views.get(pageId) ?? view);
      if (held?.ids.size) this.flushDeferred(pageId, doc, held, view);
      return true;
    } finally {
      this.attaching.delete(pageId);
    }
  }

  /** Ansicht einer eben angehängten Seite auflösen: ihre Knoten sind lebendig, fehlende verschwinden */
  private retireView(pageId: NodeId, view: Map<NodeId, Node>) {
    this.views.delete(pageId);
    const gone: NodeId[] = [];
    for (const id of view.keys()) { if (this.viewOf.get(id) === pageId) this.viewOf.delete(id); if (!this.owner.has(id)) gone.push(id); }
    const back = gone.map((id) => this.closure.get(id)).filter((n): n is Node => !!n);
    this.opts.closureOverlay?.(back, [...view.keys()].filter((id) => !this.closure.has(id)));
  }

  /** zurückgehaltene Schreibvorgänge einer eben angehängten Seite weiterleiten (eine Transaktion, Herkunft wie geschrieben) */
  private flushDeferred(pageId: NodeId, doc: Y.Doc, held: { ids: Set<NodeId>; origin: unknown }, view: Map<NodeId, Node> | undefined) {
    const wn = nodesMap(this.work), wp = pathsMap(this.work);
    const dn = nodesMap(doc), dp = pathsMap(doc), dm = movedMap(doc);
    // inzwischen von jemand anderem auf eine andere Seite verschoben (Grabstein): nicht zurückschreiben, sonst gäbe es die
    // Ebene doppelt – die Änderung verfällt und wird gemeldet
    const crossed: NodeId[] = [];
    this.forwarding = true;
    try {
      doc.transact(() => {
        for (const id of held.ids) {
          const m = wn.get(id);
          if (!m) { if (dn.has(id) && !dm.has(id)) dn.delete(id); this.owner.delete(id); continue; }
          if (dm.has(id)) { crossed.push(id); continue; }
          const target = dn.get(id);
          const base = view?.get(id);
          if (target && base) {
            // nur die gegenüber der Ansicht geänderten Felder (fremde Änderungen anderer Felder bleiben)
            for (const [k, v] of Object.entries(nodeDiff(base, readYNode(m)))) {
              if (isCompactNodeMap(target)) setNodeField(target, k, v);
              else if (v === undefined) { if (target.has(k)) target.delete(k); }
              else if (json(target.get(k)) !== json(v)) target.set(k, v);
            }
          } else writeFromMap(dn, id, m);
          this.owner.set(id, pageId);
          for (const pid of collectPathIds(readYNode(m))) { const v = wp.get(pid); if (v !== undefined && !dp.has(pid)) dp.set(pid, v); }
        }
      }, held.origin);
      this.forwarded++;
    } finally {
      this.forwarding = false;
    }
    // Arbeits-Doc an den nun maßgeblichen Stand der Seite angleichen (fremde Änderungen anderer Felder)
    this.apply(() => { for (const id of held.ids) this.syncIn(id); }, this.inOrigin);
    if (crossed.length) this.opts.onReject?.(crossed, "crosspage");
  }

  /** Seite abhängen: ihre Knoten verschwinden aus dem Arbeits-Doc (bzw. fallen auf die Hülle zurück) */
  removePage(pageId: NodeId) {
    const a = this.pages.get(pageId);
    if (!a) return;
    this.deferred.delete(pageId);
    this.attaching.delete(pageId);
    a.off();
    this.pages.delete(pageId);
    const ids = [...this.owner].filter(([, k]) => k === pageId).map(([id]) => id);
    this.apply(() => { for (const id of ids) { this.owner.delete(id); this.syncIn(id); } }, this.inOrigin);
  }

  /** Hülle ersetzen (Paket vom Server; enthaltene lebendige Knoten werden ignoriert) */
  setClosure(pkg: { nodes: Node[] | Record<NodeId, Node>; paths?: Record<string, string> }) {
    const list = Array.isArray(pkg.nodes) ? pkg.nodes : Object.values(pkg.nodes);
    const old = this.closure;
    this.closurePaths = { ...this.closurePaths, ...pkg.paths };
    if (this.opts.closureOverlay) {
      // unveränderte Knoten behalten ihr Objekt (Zeichen-Caches hängen an der Identität), gemeldet wird nur Geändertes
      const changed: Node[] = [];
      this.closure = new Map(list.map((n) => {
        const o = old.get(n.id);
        if (o && (o === n || sameJsonValue(o, n))) return [n.id, o];
        changed.push(n);
        return [n.id, n];
      }));
      // Knoten angesehener Seiten haben Vorrang vor der Hülle (Strang W)
      this.opts.closureOverlay(changed.filter((n) => !this.viewOf.has(n.id)), [...old.keys()].filter((id) => !this.closure.has(id) && !this.viewOf.has(id)));
      const wp = pathsMap(this.work);
      const fresh = Object.entries(pkg.paths ?? {}).filter(([k]) => !wp.has(k));
      if (fresh.length) this.apply(() => { for (const [k, v] of fresh) wp.set(k, v); }, this.closureOrigin);
      return;
    }
    this.closure = new Map(list.map((n) => [n.id, n]));
    this.apply(() => {
      for (const id of old.keys()) if (!this.closure.has(id) && !this.owner.has(id)) nodesMap(this.work).delete(id);
      for (const id of this.closure.keys()) if (!this.owner.has(id)) this.syncIn(id);
      const wp = pathsMap(this.work);
      for (const [k, v] of Object.entries(pkg.paths ?? {})) if (!wp.has(k)) wp.set(k, v);
    }, this.closureOrigin);
  }

  /** Hülle um Knoten ergänzen bzw. Knoten daraus entfernen (Teil-Update vom Server) */
  updateClosure(delta: { upsert?: Node[]; remove?: NodeId[]; paths?: Record<string, string> }) {
    for (const n of delta.upsert ?? []) this.closure.set(n.id, n);
    for (const id of delta.remove ?? []) this.closure.delete(id);
    Object.assign(this.closurePaths, delta.paths ?? {});
    if (this.opts.closureOverlay) {
      this.opts.closureOverlay((delta.upsert ?? []).filter((n) => !this.viewOf.has(n.id)), (delta.remove ?? []).filter((id) => !this.viewOf.has(id)));
      const wp = pathsMap(this.work);
      const fresh = Object.entries(delta.paths ?? {}).filter(([k]) => !wp.has(k));
      if (fresh.length) this.apply(() => { for (const [k, v] of fresh) wp.set(k, v); }, this.closureOrigin);
      return;
    }
    this.apply(() => {
      for (const n of delta.upsert ?? []) if (!this.owner.has(n.id)) this.syncIn(n.id);
      for (const id of delta.remove ?? []) if (!this.owner.has(id)) this.syncIn(id);
      const wp = pathsMap(this.work);
      for (const [k, v] of Object.entries(delta.paths ?? {})) if (!wp.has(k)) wp.set(k, v);
    }, this.closureOrigin);
  }

  destroy() {
    this.workOff();
    this.headOff();
    for (const a of this.pages.values()) a.off();
    this.pages.clear();
  }

  // ---------- Übernehmen: Kopf/Seiten → Arbeits-Doc ----------

  private apply(fn: () => void, origin: unknown) {
    const was = this.applying;
    this.applying = true;
    try { this.work.transact(fn, origin); } finally { this.applying = was; }
  }

  private docOf(key: Key): Y.Doc | undefined {
    if (key === BRIDGE_HEAD) return this.head;
    return this.pages.get(key)?.doc ?? this.opts.loadPage?.(key);
  }

  /** lebendige Quelle eines Knotens: bisheriger Eigentümer zuerst, dann Kopf und angehängte Seiten */
  private liveSource(id: NodeId): { key: Key; map: Y.Map<unknown> } | undefined {
    const probe = (key: Key): Y.Map<unknown> | undefined => {
      const d = key === BRIDGE_HEAD ? this.head : this.pages.get(key)?.doc;
      if (!d) return undefined;
      if (key !== BRIDGE_HEAD && movedMap(d).has(id)) return undefined;
      return nodesMap(d).get(id);
    };
    const cur = this.owner.get(id);
    if (cur) { const m = probe(cur); if (m) return { key: cur, map: m }; }
    for (const key of [BRIDGE_HEAD, ...this.pages.keys()]) {
      if (key === cur) continue;
      const m = probe(key);
      if (m) return { key, map: m };
    }
    return undefined;
  }

  /** Stand eines Knotens im Arbeits-Doc an seine Quelle angleichen (innerhalb einer Transaktion am Arbeits-Doc) */
  private syncIn(id: NodeId) {
    const wn = nodesMap(this.work);
    const src = this.liveSource(id);
    if (src) {
      this.owner.set(id, src.key);
      writeFromMap(wn, id, src.map);
      return;
    }
    this.owner.delete(id);
    const c = this.opts.closureOverlay ? undefined : this.closure.get(id);
    if (c) writeFromNode(wn, c);
    else if (wn.has(id)) wn.delete(id); // mit Überlagerung zeigt der Spiegel wieder den Stand der Hülle
  }

  private attachInbound(doc: Y.Doc, key: Key): () => void {
    const nodes = nodesMap(doc);
    const isHead = key === BRIDGE_HEAD;
    let ids: Set<NodeId> | undefined;
    let paths: Set<string> | undefined;
    let tables: Map<string, Set<string>> | undefined;
    let meta: Set<string> | undefined;
    let stats: Set<string> | undefined;
    const onNodes = (events: Y.YEvent<Y.AbstractType<unknown>>[]) => {
      if (this.forwarding) return;
      for (const e of events) {
        if (e.target === nodes) for (const k of (e as Y.YMapEvent<unknown>).keysChanged) (ids ??= new Set()).add(k);
        else if (typeof e.path[0] === "string") (ids ??= new Set()).add(e.path[0]);
      }
    };
    const onMoved = (e: { keysChanged: Set<string> }) => { if (!this.forwarding) for (const k of e.keysChanged) (ids ??= new Set()).add(k); };
    const onPaths = (e: { keysChanged: Set<string> }) => { if (!this.forwarding) for (const k of e.keysChanged) (paths ??= new Set()).add(k); };
    const onTable = (t: string) => (e: { keysChanged: Set<string> }) => {
      if (this.forwarding) return;
      tables ??= new Map();
      const s = tables.get(t) ?? new Set<string>();
      for (const k of e.keysChanged) s.add(k);
      tables.set(t, s);
    };
    const onMeta = (e: { keysChanged: Set<string> }) => { if (!this.forwarding) for (const k of e.keysChanged) (meta ??= new Set()).add(k); };
    const onStats = (e: { keysChanged: Set<string> }) => { if (!this.forwarding) for (const k of e.keysChanged) (stats ??= new Set()).add(k); };
    const onAfter = () => {
      const i = ids, p = paths, t = tables, m = meta, s = stats;
      ids = undefined; paths = undefined; tables = undefined; meta = undefined; stats = undefined;
      if (this.forwarding || (!i && !p && !t && !m && !s)) return;
      // Seite gelöscht (Seitenknoten aus dem Kopf entfernt): angehängtes Seiten-Doc abhängen
      if (isHead && i) for (const id of i) if (this.pages.has(id) && !nodes.has(id)) this.removePage(id);
      // Seite wird in Portionen angehängt: zurückgehaltene Schreibvorgänge behalten ihren Stand bis zum Weiterleiten
      const held = isHead || !this.attaching.has(key) ? undefined : this.deferred.get(key)?.ids;
      this.apply(() => {
        for (const id of i ?? []) if (!held?.has(id)) this.syncIn(id);
        const wp = pathsMap(this.work), dp = pathsMap(doc);
        for (const k of p ?? []) { const v = dp.get(k); if (v !== undefined && !wp.has(k)) wp.set(k, v); }
        for (const [tn, keys] of t ?? []) {
          const src = doc.getMap<unknown>(tn), dst = this.work.getMap<unknown>(tn);
          for (const k of keys) { const v = src.get(k); if (v === undefined) { if (dst.has(k)) dst.delete(k); } else if (json(dst.get(k)) !== json(v)) dst.set(k, v); }
        }
        const wm = metaMap(this.work), dm = metaMap(doc);
        for (const k of m ?? []) { if (SKIP_META.has(k)) continue; const v = dm.get(k); if (v === undefined) wm.delete(k); else if (json(wm.get(k)) !== json(v)) wm.set(k, v); }
        const ws = pageStatsMap(this.work), ds = pageStatsMap(doc);
        for (const k of s ?? []) { const v = ds.get(k); if (v === undefined) ws.delete(k); else ws.set(k, v); }
      }, this.inOrigin);
    };
    nodes.observeDeep(onNodes);
    doc.on("afterTransaction", onAfter);
    const offs: (() => void)[] = [() => nodes.unobserveDeep(onNodes), () => doc.off("afterTransaction", onAfter)];
    const pm = pathsMap(doc);
    pm.observe(onPaths);
    offs.push(() => pm.unobserve(onPaths));
    if (isHead) {
      const hs = TABLES.map((t) => [doc.getMap<unknown>(t), onTable(t)] as const);
      for (const [m, h] of hs) m.observe(h);
      metaMap(doc).observe(onMeta);
      pageStatsMap(doc).observe(onStats);
      offs.push(() => { for (const [m, h] of hs) m.unobserve(h); metaMap(doc).unobserve(onMeta); pageStatsMap(doc).unobserve(onStats); });
    } else {
      const mm = movedMap(doc);
      mm.observe(onMoved);
      offs.push(() => mm.unobserve(onMoved));
    }
    return () => { for (const o of offs) o(); };
  }

  // ---------- Weiterleiten: Arbeits-Doc → Kopf/Seiten ----------

  private attachWork(): () => void {
    const work = this.work;
    const nodes = nodesMap(work);
    let whole: Set<NodeId> | undefined;
    let fields: Map<NodeId, Set<string>> | undefined;
    let paths: Set<string> | undefined;
    let tables: Map<string, Set<string>> | undefined;
    let meta: Set<string> | undefined;
    const skip = () => this.applying;
    const onNodes = (events: Y.YEvent<Y.AbstractType<unknown>>[]) => {
      if (skip()) return;
      for (const e of events) {
        if (e.target === nodes) { for (const k of (e as Y.YMapEvent<unknown>).keysChanged) (whole ??= new Set()).add(k); continue; }
        const id = e.path[0];
        if (typeof id !== "string") continue;
        fields ??= new Map();
        const s = fields.get(id) ?? new Set<string>();
        if (e instanceof Y.YMapEvent) for (const k of e.keysChanged) s.add(k);
        fields.set(id, s);
      }
    };
    const onPaths = (e: { keysChanged: Set<string> }) => { if (!skip()) for (const k of e.keysChanged) (paths ??= new Set()).add(k); };
    const onTable = (t: string) => (e: { keysChanged: Set<string> }) => {
      if (skip()) return;
      tables ??= new Map();
      const s = tables.get(t) ?? new Set<string>();
      for (const k of e.keysChanged) s.add(k);
      tables.set(t, s);
    };
    const onMeta = (e: { keysChanged: Set<string> }) => { if (!skip()) for (const k of e.keysChanged) (meta ??= new Set()).add(k); };
    const onAfter = (tr: Y.Transaction) => {
      const w = whole, f = fields, p = paths, t = tables, m = meta;
      whole = undefined; fields = undefined; paths = undefined; tables = undefined; meta = undefined;
      if (this.applying || tr.origin === this.inOrigin || tr.origin === this.closureOrigin) return;
      if (!w && !f && !p && !t && !m) return;
      this.forward(tr.origin, w ?? new Set(), f ?? new Map(), p ?? new Set(), t ?? new Map(), m ?? new Set());
    };
    nodes.observeDeep(onNodes);
    work.on("afterTransaction", onAfter);
    const pm = pathsMap(work);
    pm.observe(onPaths);
    const hs = TABLES.map((t) => [work.getMap<unknown>(t), onTable(t)] as const);
    for (const [mp, h] of hs) mp.observe(h);
    metaMap(work).observe(onMeta);
    return () => {
      nodes.unobserveDeep(onNodes);
      work.off("afterTransaction", onAfter);
      pm.unobserve(onPaths);
      for (const [mp, h] of hs) mp.unobserve(h);
      metaMap(work).unobserve(onMeta);
    };
  }

  /** zuständiges Doc eines Knotens im Arbeits-Doc (Elternkette); undefined = keins (Client: zurücknehmen) */
  private desiredOwner(id: NodeId, memo: Map<NodeId, Key | null>): Key | undefined {
    const wn = nodesMap(this.work);
    const rootId = metaMap(this.work).get("rootId");
    const chain: NodeId[] = [];
    let found: Key | null | undefined;
    let cur: NodeId | null | undefined = id;
    for (let i = 0; cur && i < 10_000; i++) {
      const known = memo.get(cur);
      if (known !== undefined) { found = known; break; }
      chain.push(cur);
      const m = wn.get(cur);
      if (!m) {
        // nicht im Arbeits-Doc: Server fragt den Index (Knoten einer nicht angehängten Seite), sonst Kopf
        // (Client: Knoten einer angesehenen Seite gehören zu ihr, Strang W)
        if (this.mode === "server") { found = cur === id ? BRIDGE_HEAD : (this.opts.pageOfNode?.(cur) ?? BRIDGE_HEAD); }
        else found = this.viewOf.get(cur) ?? null;
        break;
      }
      if (cur !== id && this.isReadOnly(cur)) { found = this.mode === "server" ? (this.opts.pageOfNode?.(cur) ?? null) : null; break; }
      const p = m.get("parentId") as NodeId | null | undefined;
      // Wurzel, Seitenknoten und Knoten direkt unter der Wurzel bzw. ohne Eltern liegen im Kopf
      if (!p || cur === rootId || p === rootId) { found = BRIDGE_HEAD; break; }
      const pm = wn.get(p);
      if (pm && pm.get("type") === "page" && pm.get("parentId") === rootId) { found = p; break; }
      if (!pm && this.mode === "server") { found = this.opts.pageOfNode?.(p) ?? BRIDGE_HEAD; break; }
      cur = p;
    }
    const v = found ?? null;
    for (const c of chain) memo.set(c, v);
    return v ?? undefined;
  }

  private forward(origin: unknown, whole: Set<NodeId>, fields: Map<NodeId, Set<string>>, newPaths: Set<string>, tables: Map<string, Set<string>>, meta: Set<string>) {
    const wn = nodesMap(this.work);
    const memo = new Map<NodeId, Key | null>();
    type Plan = { writes: Map<NodeId, Set<string> | null>; deletes: Set<NodeId>; paths: Set<string> };
    const plans = new Map<Key, Plan>();
    const plan = (k: Key) => { let p = plans.get(k); if (!p) plans.set(k, (p = { writes: new Map(), deletes: new Set(), paths: new Set() })); return p; };
    const rejected = new Map<RejectReason, Set<NodeId>>();
    const reject = (id: NodeId, why: RejectReason) => { const s = rejected.get(why) ?? new Set<NodeId>(); s.add(id); rejected.set(why, s); };
    const attempts = new Map<NodeId, Partial<Node>>();
    const crossMoves: { id: NodeId; from: Key; to: Key }[] = [];
    const ids = new Set<NodeId>([...whole, ...fields.keys()]);
    const deferNow = new Set<NodeId>();
    const hidden: NodeId[] = [];
    const defer = (pageId: NodeId, id: NodeId) => {
      let d = this.deferred.get(pageId);
      if (!d) this.deferred.set(pageId, (d = { ids: new Set(), origin }));
      d.ids.add(id);
      deferNow.add(pageId);
    };
    for (const id of ids) {
      const wm = wn.get(id);
      const cur = this.owner.get(id);
      // Knoten einer angesehenen Seite (Strang W): zurückhalten, bis die Seite angehängt ist (auf eine andere Seite
      // umhängen geht nur über die Server-Operation)
      const vp = cur || this.mode !== "client" ? undefined : this.viewOf.get(id);
      // (ebenso noch nicht übernommene Knoten einer Seite, die gerade in Portionen angehängt wird)
      if (vp !== undefined && (!this.pages.has(vp) || this.attaching.has(vp))) {
        if (wm && this.desiredOwner(id, memo) !== vp) { reject(id, "crosspage"); continue; }
        defer(vp, id);
        // gelöscht: auch aus der Überlagerung nehmen (sonst zeigte der Spiegel wieder den Stand der Ansicht)
        if (!wm) hidden.push(id);
        continue;
      }
      if (!cur && this.closure.has(id) && this.mode === "client") {
        reject(id, "readonly");
        if (wm) { const d = nodeDiff(this.closure.get(id)!, readYNode(wm)); if (Object.keys(d).length) attempts.set(id, d); }
        continue;
      }
      if (!wm) {
        if (cur) { plan(cur).deletes.add(id); this.owner.delete(id); }
        else if (this.mode === "server") { const pg = this.opts.pageOfNode?.(id); if (pg) plan(pg).deletes.add(id); }
        continue;
      }
      const want = this.desiredOwner(id, memo);
      if (want === undefined) { reject(id, cur ? "crosspage" : "unknown"); continue; }
      // neuer (bzw. zurückgehaltener) Knoten auf einer angesehenen Seite (Strang W)
      if (!cur && this.mode === "client" && want !== BRIDGE_HEAD && !this.pages.has(want) && this.views.has(want)) { defer(want, id); continue; }
      if (cur && cur !== want) {
        if (this.mode === "client") { reject(id, "crosspage"); continue; }
        crossMoves.push({ id, from: cur, to: want });
        continue;
      }
      const f = whole.has(id) || !cur ? null : fields.get(id) ?? null;
      plan(want).writes.set(id, f);
      this.owner.set(id, want);
    }
    this.forwarding = true;
    try {
      // seitenübergreifendes Umhängen (Server): wie die Server-Operation, mit Grabsteinen in der Quelle
      if (crossMoves.length) this.applyCrossMoves(crossMoves, origin, plan);
      // Pfade: an jedes Doc, dessen geschriebene Knoten sie benutzen (und dort fehlen); übrige neue Pfade an den Kopf
      const wp = pathsMap(this.work);
      const usedNew = new Set<string>();
      for (const [k, p] of plans) {
        const d = this.docOf(k);
        if (!d) continue;
        const dp = pathsMap(d);
        for (const [id, f] of p.writes) {
          const m = wn.get(id);
          if (!m) continue;
          const vals = f ? [...f].map((x) => m.get(x)) : [m.toJSON()];
          for (const pid of collectPathIds(vals)) {
            if (newPaths.has(pid)) usedNew.add(pid);
            if (!dp.has(pid) && wp.has(pid)) p.paths.add(pid);
          }
        }
      }
      for (const k of newPaths) if (!usedNew.has(k) && wp.has(k)) plan(BRIDGE_HEAD).paths.add(k);
      for (const [k, p] of plans) {
        const d = this.docOf(k);
        if (!d) { for (const id of p.writes.keys()) reject(id, "unknown"); continue; }
        const dn = nodesMap(d), dp = pathsMap(d), dm = k === BRIDGE_HEAD ? undefined : movedMap(d);
        d.transact(() => {
          for (const id of p.deletes) { if (dn.has(id)) dn.delete(id); if (dm?.has(id)) dm.delete(id); }
          for (const [id, f] of p.writes) {
            const m = wn.get(id)!;
            if (dm?.has(id)) dm.delete(id); // Grabstein (z. B. zurückgeschoben) aufheben
            const target = dn.get(id);
            if (!target || f === null) writeFromMap(dn, id, m);
            else if (isCompactNodeMap(target)) for (const key of f) setNodeField(target, key, m.get(key));
            else for (const key of f) {
              const v = m.get(key);
              if (v === undefined) { if (target.has(key)) target.delete(key); }
              else if (json(target.get(key)) !== json(v)) target.set(key, v);
            }
          }
          for (const pid of p.paths) { const v = wp.get(pid); if (v !== undefined && !dp.has(pid)) dp.set(pid, v); }
          if (k === BRIDGE_HEAD) {
            for (const [tn, keys] of tables) {
              const src = this.work.getMap<unknown>(tn), dst = d.getMap<unknown>(tn);
              for (const key of keys) { const v = src.get(key); if (v === undefined) { if (dst.has(key)) dst.delete(key); } else if (json(dst.get(key)) !== json(v)) dst.set(key, v); }
            }
            const wmeta = metaMap(this.work), hmeta = metaMap(d);
            for (const key of meta) { if (SKIP_META.has(key)) continue; const v = wmeta.get(key); if (v === undefined) hmeta.delete(key); else if (json(hmeta.get(key)) !== json(v)) hmeta.set(key, v); }
          }
        }, origin);
      }
      // Tabellen/Metadaten ohne Knotenänderung
      if (!plans.has(BRIDGE_HEAD) && (tables.size || meta.size)) {
        const d = this.head;
        d.transact(() => {
          for (const [tn, keys] of tables) {
            const src = this.work.getMap<unknown>(tn), dst = d.getMap<unknown>(tn);
            for (const key of keys) { const v = src.get(key); if (v === undefined) { if (dst.has(key)) dst.delete(key); } else if (json(dst.get(key)) !== json(v)) dst.set(key, v); }
          }
          const wmeta = metaMap(this.work), hmeta = metaMap(d);
          for (const key of meta) { if (SKIP_META.has(key)) continue; const v = wmeta.get(key); if (v === undefined) hmeta.delete(key); else if (json(hmeta.get(key)) !== json(v)) hmeta.set(key, v); }
        }, origin);
      }
      this.forwarded++;
    } finally {
      this.forwarding = false;
    }
    if (hidden.length) this.opts.closureOverlay?.([], hidden);
    for (const pg of deferNow) this.opts.onDeferred?.(pg);
    if (rejected.size) {
      // zurücknehmen: Stand der Quelle (bzw. Hülle) wiederherstellen, neue Knoten ohne Seite entfernen
      const all = [...new Set([...rejected.values()].flatMap((s) => [...s]))];
      this.apply(() => { for (const id of all) this.syncIn(id); }, this.inOrigin);
      for (const [why, s] of rejected) this.opts.onReject?.([...s], why, why === "readonly" ? attempts : undefined);
    }
  }

  /** Server: Knoten wechseln die Seite (bzw. zwischen Kopf und Seite) */
  private applyCrossMoves(moves: { id: NodeId; from: Key; to: Key }[], origin: unknown, plan: (k: Key) => { writes: Map<NodeId, Set<string> | null> }) {
    const wn = nodesMap(this.work);
    const groups = new Map<string, { from: Key; to: Key; ids: NodeId[] }>();
    for (const m of moves) {
      const g = groups.get(`${m.from}\u0001${m.to}`) ?? { from: m.from, to: m.to, ids: [] };
      g.ids.push(m.id);
      groups.set(`${m.from}\u0001${m.to}`, g);
    }
    for (const g of groups.values()) {
      const src = this.docOf(g.from), dst = this.docOf(g.to);
      if (!src || !dst) continue;
      if (g.from !== BRIDGE_HEAD && g.to !== BRIDGE_HEAD) {
        // einzeln und von oben nach unten: Eltern, die im selben Zug wandern, liegen dann schon im Ziel
        const depth = (id: NodeId) => { let d = 0; for (let p = wn.get(id)?.get("parentId") as NodeId | undefined; p && d < 10_000; p = wn.get(p)?.get("parentId") as NodeId | undefined) d++; return d; };
        for (const id of [...g.ids].sort((a, b) => depth(a) - depth(b))) {
          if (this.owner.get(id) === g.to) continue; // schon mit einem Vorfahren gewandert
          const m = wn.get(id)!;
          const r = moveNodesToPage(src, dst, [{ id, parentId: m.get("parentId") as NodeId, position: m.get("position") as string }], { origin });
          for (const x of r.moved) this.owner.set(x, g.to);
        }
        for (const id of g.ids) plan(g.to).writes.set(id, null);
      } else {
        // Kopf ↔ Seite: Teilbaum übertragen
        const all = subtreeOf(src, g.ids);
        dst.transact(() => {
          const dn = nodesMap(dst), dp = pathsMap(dst), sp = pathsMap(src);
          for (const id of all) {
            const m = nodesMap(src).get(id);
            if (!m) continue;
            writeFromMap(dn, id, wn.get(id) ?? m);
            for (const pid of collectPathIds(readYNode(m))) { const v = sp.get(pid); if (v !== undefined && !dp.has(pid)) dp.set(pid, v); }
          }
        }, origin);
        src.transact(() => { const sn = nodesMap(src); for (const id of all) sn.delete(id); }, origin);
        for (const id of all) this.owner.set(id, g.to);
      }
    }
  }
}

/** Teilbaum (lebendige Knoten) unter den Wurzeln in einem Doc */
function subtreeOf(doc: Y.Doc, roots: NodeId[]): NodeId[] {
  const nodes = nodesMap(doc);
  const moved = doc.getMap("moved");
  const kids = new Map<NodeId, NodeId[]>();
  nodes.forEach((m, id) => {
    if (moved.has(id)) return;
    const p = m.get("parentId") as NodeId | null;
    if (!p) return;
    const l = kids.get(p);
    if (l) l.push(id); else kids.set(p, [id]);
  });
  const out: NodeId[] = [];
  const seen = new Set<NodeId>();
  const stack = [...roots];
  while (stack.length) {
    const id = stack.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    for (const c of kids.get(id) ?? []) stack.push(c);
  }
  return out;
}

function copyMap(m: Y.Map<unknown>): Y.Map<unknown> {
  const out = new Y.Map<unknown>();
  m.forEach((v, k) => out.set(k, v));
  return out;
}

/**
 * Knoten-Map im Ziel feldweise an eine Quell-Map angleichen (fehlende Map wird angelegt). Ist eine Seite kompakt
 * (compactnodes.ts, Schalter MOQLI_COMPACT_PAGES), werden Feldwerte übertragen statt der gespeicherten Form.
 */
function writeFromMap(dst: Y.Map<Y.Map<unknown>>, id: NodeId, src: Y.Map<unknown>) {
  if (isCompactNodeMap(src) || (dst.doc && isCompactDoc(dst.doc))) { writeNodeValues(dst, readYNode(src)); return; }
  const m = dst.get(id);
  if (!m) { dst.set(id, copyMap(src)); return; }
  for (const k of [...m.keys()]) if (!src.has(k)) m.delete(k);
  src.forEach((v, k) => { if (json(m.get(k)) !== json(v)) m.set(k, v); });
}

/** wie writeFromNode, im Format des Ziel-Docs */
function writeNodeValues(dst: Y.Map<Y.Map<unknown>>, n: Node) {
  const m = dst.get(n.id);
  const rec = n as unknown as Record<string, unknown>;
  if (!m) { dst.set(n.id, nodeYMapFor(dst.doc!, n)); return; }
  for (const k of [...m.keys()]) if (rec[k] === undefined) m.delete(k);
  for (const [k, v] of Object.entries(rec)) if (v !== undefined) setNodeField(m, k, v);
}

function writeFromNode(dst: Y.Map<Y.Map<unknown>>, n: Node) {
  const m = dst.get(n.id);
  const rec = n as unknown as Record<string, unknown>;
  if (!m) {
    const fresh = new Y.Map<unknown>();
    for (const [k, v] of Object.entries(rec)) if (v !== undefined) fresh.set(k, v);
    dst.set(n.id, fresh);
    return;
  }
  for (const k of [...m.keys()]) if (rec[k] === undefined) m.delete(k);
  for (const [k, v] of Object.entries(rec)) if (v !== undefined && json(m.get(k)) !== json(v)) m.set(k, v);
}

/** Felder, in denen `after` von `before` abweicht (undefined = in `after` entfernt) */
function nodeDiff(before: Node, after: Node): Partial<Node> {
  const a = before as unknown as Record<string, unknown>, b = after as unknown as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (k === "id") continue;
    if (json(a[k]) !== json(b[k])) out[k] = b[k];
  }
  return out as Partial<Node>;
}

/** Lesehilfe für Tests: Knoten aus dem Arbeits-Doc */
export const readWorkNode = (work: Y.Doc, id: NodeId): Node | undefined => { const m = nodesMap(work).get(id); return m ? readYNode(m) : undefined; };
