/**
 * Live-Sitzung im Browser: Y.Doc der Datei, Abgleich mit dem Server (GET/POST /api/files/:id/sync),
 * fremde Änderungen kommen über die SSE-Ereignisse (`yupdate`). Eigene Änderungen werden gebündelt
 * verschickt; Undo/Redo nur für eigene Änderungen.
 *
 * Seitenweise (große Dateien, docs/19a 3.4): Kopf-Y.Doc und die Y.Docs der geöffneten Seiten; der Editor arbeitet
 * unverändert auf `ydoc` (Arbeits-Doc), die `PageDocBridge` verteilt seine Änderungen auf Kopf und Seiten und
 * übernimmt deren Updates. Abgleich je Doc über `/sync/:docId`, Ereignisse `ydoc`/`yclosure`; Rückgängig je Seite
 * (PagedUndo); Ebene auf andere Seite, Seite duplizieren/löschen über `/live/ops`.
 *
 * Hülle (Strang F, ADR 0007 Option F): Komponenten anderer Seiten liegen nur als einfache Objekte vor (Spiegel-
 * Überlagerung, nicht im Arbeits-Doc) – Y.Doc und Abo gibt es nur für Seiten, die bearbeitet werden. Wird eine Ebene der
 * Hülle bearbeitet (z. B. „Übertragen“ in die Hauptkomponente), lädt die Sitzung erst dann deren Seite als Y.Doc und
 * wendet die Änderung danach an. Komponenten nicht geladener Seiten zum Einfügen kommen ebenfalls als Hülle
 * (`loadNodes`), ohne ihre Seite (z. B. die interne Bibliotheksseite) zu laden.
 *
 * Felder setzen (Strang U): Ändert jemand nur Felder von Hüllenknoten (z. B. „Übertragen“ in die Hauptkomponente auf der
 * internen Bibliotheksseite), schreibt der Server sie direkt ins Seiten-Doc (`/live/ops` „set-fields“); der Browser zeigt
 * die Änderung sofort in der Überlagerung und bekommt den Stand über die neu geladene Hülle. Rückgängig gehört zum Schritt
 * der Transaktion (Instanz + Hauptkomponente = ein Schritt). Die Seite wird nur für strukturelle Änderungen (umhängen,
 * anordnen) geladen.
 *
 * Angesehene Seiten (Strang W): Auch die gezeigte Seite liegt zunächst nur als einfache Objekte vor (`/live/view`,
 * Lade-Worker), ohne Seiten-Y.Doc und ohne Kopie im Arbeits-Doc. Ihr Seiten-Doc wird angehängt, sobald Bearbeiten
 * wahrscheinlich ist (`prepareEdit`: Auswahl, Werkzeug, Einfügen) bzw. spätestens bei der ersten Änderung – die Brücke
 * hält sie bis dahin sichtbar zurück und leitet sie danach als ein Rückgängig-Schritt weiter. Fremde Änderungen an einer
 * angesehenen Seite (Ereignis `ydoc`) hängen sie ebenfalls an: Wer gleichzeitig mit anderen auf einer Seite ist, bearbeitet
 * dort wahrscheinlich auch, und das Y.Doc wendet die Updates exakt an (statt die ganze Ansicht je Änderung neu zu holen).
 * Älterer Server ohne `/live/view` (404): wie bisher gleich anhängen. Schalter `localStorage["moqli.ansicht"]="ydoc"`.
 *
 * Zuschauer (Strang AH): Kann der Server Knoten-Updates (`/live/info` → `viewPatches`), abonniert die Sitzung angesehene
 * Seiten als `view:<Seite>` und bekommt fremde Änderungen als geänderte Knoten (`yview`, `applyViewPatch`) – ohne Seiten-Doc.
 * Fortlaufende Nummern je Seite (`seq`/`prev`) zeigen verpasste Updates (dann Ansicht neu holen) bzw. solche, die die
 * Ansicht schon enthält. Angehängte Seiten ohne eigene Änderungen werden nach einer Ruhezeit wieder zur Ansicht
 * (`releaseIdle`, `localStorage["moqli.ruhezeit"]` in Sekunden, Standard `IDLE_RELEASE_S`, 0 = nie). Schalter zum Vergleich:
 * `localStorage["moqli.zuschauer"]="0"` (fremde Änderungen wie bisher über das angehängte Seiten-Doc).
 */
import { changedVariableEntries, collectPathIds, decodeUpdate, DocMirror, encodeUpdate, nodesMap, PageDocBridge, setMissingNodeSource, setNodeFields, withNodeFields, Y, type Node } from "@moqli/model";
import { PagedUndo, type OpSlot, type UndoLike } from "./pagedundo.ts";
import { applyChunks, fetchSliced, slicedAttachAllowed, SYNC_SLICED_MIN_NODES, yieldToMain, type SlicedStats } from "./syncloader.ts";
import { watchedFetch } from "./loadwatch.ts";

export type SyncState = "synced" | "saving" | "offline" | "error";

export const LOCAL = "local";

/** Tabellen, deren eigene Änderungen Rückgängig erfasst */
const UNDO_TABLES = ["nodes", "variables", "variableCollections", "styles", "languages", "translations", "dataSources", "annotationCategories"];

export interface LivePageInfo { id: string; name: string; internal: boolean; nodes: number }
/**
 * Formate, die dieser Client lesen kann (Kopfzeile `x-moqli-formats`): `compact1` = kompaktes Knotenformat der
 * Seiten-Docs (compactnodes.ts, Strang R). Ältere Clients senden nichts und bekommen solche Docs nicht (409).
 */
const CLIENT_FORMATS = "compact1";

/** Meldung bei 409: die des Servers, wenn er das Format gewechselt hat (Strang Z), sonst die allgemeine */
const CONFLICT_MESSAGE = "Die Datei wird inzwischen anders bearbeitet – bitte neu laden";
async function conflictMessage(r: Response): Promise<string> {
  try {
    const j = await r.json() as { error?: string; code?: string };
    return j.code === "format-changed" && j.error ? j.error : CONFLICT_MESSAGE;
  } catch { return CONFLICT_MESSAGE; }
}

export interface LiveInfo { paged: 0 | 1; baseVersion: number; changed: boolean; pages: LivePageInfo[]; /** Knoten-Updates für Zuschauer (Strang AH) */ viewPatches?: 1 }

/**
 * Schalter zum Eingrenzen und Messen (Strang F): `localStorage["moqli.huelle"]="ydoc"` hält die Hülle wie bisher im
 * Arbeits-Doc, lädt die Seite einer Komponente zum Einfügen ganz und behält verlassene Seiten.
 * `localStorage["moqli.seitenbudget"]` = Ebenen verlassener, nicht bearbeiteter Seiten, die geladen bleiben (Standard
 * `PAGE_BUDGET`; 0 = jede solche Seite beim Verlassen freigeben).
 */
function setting(key: string): string | null { try { return localStorage.getItem(key); } catch { return null; } }
export const PAGE_BUDGET = 5000;
/** Ruhezeit (s), nach der eine angehängte Seite ohne eigene Änderungen wieder nur angesehen wird (Strang AH) */
export const IDLE_RELEASE_S = 120;
/** So lange ohne Antwort auf `/live/info`, bis der Editor „Datei wird für das Bearbeiten vorbereitet …“ zeigt (ms) */
export const PREPARING_MS = 1500;

/** Knoten-Update einer angesehenen Seite (Ereignis `yview`, Strang AH) */
export interface ViewPatch { pageId: string; seq: number; prev: number; reload?: boolean; upsert?: Node[]; remove?: string[]; paths?: Record<string, string> }

/**
 * Seite im Live-Stand als einfache Objekte (`/live/view`, Strang W); undefined = Server kennt das nicht (älter). `seq`:
 * letztes darin enthaltene Knoten-Update (Strang AH)
 */
export type ViewLoader = (fileId: string, pageId: string) => Promise<{ nodes: Record<string, Node>; paths: Record<string, string>; seq?: number } | undefined>;

/** Ansicht ohne Lade-Worker (Tests, Telefon-Spiegelung) */
const fetchView: ViewLoader = async (fileId, pageId) => {
  const r = await watchedFetch(`/api/files/${fileId}/live/view/${encodeURIComponent(pageId)}`, { credentials: "same-origin" });
  if (r.status === 404 || r.status === 405) return undefined;
  if (!r.ok) throw new Error(`Seite nicht ladbar (${r.status})`);
  return (await r.json()) as { nodes: Record<string, Node>; paths: Record<string, string>; seq?: number };
};

/** Seitenübergreifender Vorgang (Server, atomar) */
export type CrossPageRequest =
  | { op: "move"; from: string; to: string; items: { id: string; parentId?: string; position?: string }[] }
  | { op: "move-component"; from: string; to: string; componentId: string; parentId?: string; position?: string }
  | { op: "duplicate-page"; pageId: string; name?: string }
  | { op: "delete-page"; pageId: string };
export interface CrossPageResult { opId: string; label: string; pages: string[]; pageId?: string; moved?: string[] }
/** Felder von Ebenen (auch nicht geladener Seiten) auf dem Server setzen (Strang U) */
type SetFieldsRequest = { op: "set-fields"; nodes: { id: string; set?: Record<string, unknown>; unset?: string[] }[]; paths?: Record<string, string>; label?: string; pin?: string[] };
/** Felder, deren Änderung die Seite der Ebene zum Bearbeiten lädt (Struktur) – alle anderen setzt der Server */
const STRUCTURAL = new Set(["id", "parentId", "position", "type"]);
/** Meldung, wenn eigene Änderungen vor einem Server-Vorgang nicht beim Server ankommen (der Vorgang unterbleibt) */
const UNSENT = "Eigene Änderungen sind noch nicht beim Server (offline?) – bitte gleich noch einmal versuchen.";
/** Änderungen an Hüllenknoten so kurz nacheinander gehören zu einem Rückgängig-Schritt (wie `captureTimeout`) */
const FIELD_MERGE_MS = 400;

/** Gesammelte Feldänderungen an Hüllenknoten einer Seite, die der Server setzt */
interface FieldBatch { pageId: string; name: string; changes: Map<string, Partial<Node>>; slot: OpSlot; sent: boolean; pin: Set<string> }

export class LiveSession {
  readonly ydoc = new Y.Doc();
  mirror!: DocMirror;
  readonly undo: UndoLike;
  baseVersion = 0;
  state: SyncState = "synced";
  /** Gibt es Änderungen seit der letzten Version? */
  changed = false;
  error: string | undefined;
  /** seitenweise: Kopf + Seiten-Docs (sonst ein Y.Doc für die ganze Datei) */
  readonly paged: boolean;
  /** seitenweise: Hülle als einfache Objekte, Seiten ohne eigene Bearbeitung beim Verlassen freigeben (Strang F) */
  readonly lightPages: boolean;
  /** Seiten laut Server beim Öffnen (Namen, Ebenenzahl) */
  pages: LivePageInfo[] = [];
  /** abgelehnte eigene Änderung (Hülle, andere Seite) – für einen Hinweis im Editor */
  onReject: ((ids: string[], reason: "readonly" | "crosspage" | "unknown") => void) | undefined;
  /** Fehler eines seitenübergreifenden Vorgangs beim Rückgängigmachen */
  onUndoError: ((e: Error) => void) | undefined;
  /**
   * seitenweise: Eine Ebene der Hülle wurde bearbeitet – ihre Seite wird jetzt als Y.Doc geladen („loading“), danach ist
   * die Änderung angewendet („ready“) bzw. ging nicht („failed“ mit Meldung)
   */
  onPageEdit: ((e: { pageId: string; name: string; phase: "loading" | "ready" | "failed"; message?: string }) => void) | undefined;
  /**
   * seitenweise: Felder von Ebenen einer nicht geladenen Seite hat der Server gesetzt („saved“, `joined`: Teil eines
   * Schritts mit eigenen Änderungen, z. B. „Übertragen“) bzw. nicht („failed“ mit Meldung) – Strang U
   */
  onServerEdit: ((e: { pageId: string; name: string; phase: "saved" | "failed"; joined: boolean; message?: string }) => void) | undefined;
  /**
   * seitenweise: eigene Änderung an Variablen bzw. Collections (auch Rückgängig/Wiederholen) – der Editor lässt dann die
   * gebundenen Werte der nicht geladenen Seiten auf dem Server nachziehen (Strang Q); nur Einträge, deren Inhalt sich
   * wirklich geändert hat (Strang Y: nur daran gebundene Ebenen ziehen nach)
   */
  onVariablesChanged: ((changed: { variables: string[]; collections: string[] }) => void) | undefined;
  private outbox = new Map<string, Uint8Array[]>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private sending = false;
  /** laufender Sendedurchgang (bis der Ausgang leer ist bzw. ein Fehler kam); true = alles angekommen */
  private round: Promise<boolean> | undefined;
  /** ein einziger Wiederholungs-Timer nach Sendefehlern (wachsender Abstand) */
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private retries = 0;
  /** nach 413: nicht mehr automatisch senden (Update passt nicht ins Limit), bis neu geladen wird */
  private blocked = false;
  private stateListeners = new Set<() => void>();
  private closed = false;
  // seitenweise
  private head: Y.Doc | undefined;
  private bridge: PageDocBridge | undefined;
  private docs = new Map<string, Y.Doc>();
  private closures = new Map<string, Node[]>();
  /** je geladener Seite zusätzlich nachgeladene Knoten anderer Seiten (Hülle, z. B. Komponenten zum Einfügen) */
  private extraRoots = new Map<string, Set<string>>();
  private loading = new Map<string, Promise<void>>();
  /** Änderungen an Hüllenknoten, die nach dem Laden ihrer Seite angewendet werden (je Seite) */
  private replays = new Map<string, Map<string, Partial<Node>>>();
  /** Feldänderungen an Hüllenknoten für den Server, in Reihenfolge (Strang U) */
  private fieldQueue: FieldBatch[] = [];
  /** Ebenen, die beim nächsten „Felder setzen“ (und dessen Rückgängig) nicht nachgezogen werden sollen (`pinFields`) */
  private fieldPin: string[] = [];
  private fieldSending = false;
  /** Seiten, deren Änderung in der laufenden Transaktion zurückgehalten wurde (bis zum nächsten Mikrotask) */
  private deferredNow = new Set<string>();
  /** schon nachgefragte Musterquellen (gelöschte nicht immer wieder anfragen) */
  private patternTried = new Set<string>();
  /** zuletzt gezeigte Seiten, neueste zuerst (Freigeben verlassener Seiten) */
  private shown: string[] = [];
  private readonly pageBudget: number;
  /** seitenweise: gezeigte Seiten zuerst nur als einfache Objekte, Seiten-Doc erst zum Bearbeiten (Strang W) */
  readonly lightView: boolean;
  /** angesehene Seiten (ohne Seiten-Doc) bzw. solche, deren Ansicht gerade lädt */
  private views = new Set<string>();
  private viewing = new Map<string, Promise<void>>();
  /** Server ohne `/live/view`: gleich anhängen */
  private noViews = false;
  private loadView: ViewLoader = fetchView;
  /** Updates für Seiten, deren Seiten-Doc gerade lädt (das Abo steht vor dem Laden, siehe `attachPage`) */
  private early = new Map<string, Uint8Array[]>();
  /** Seiten, deren Ansicht gerade lädt und für die schon eine fremde Änderung kam (danach anhängen) */
  private viewDirty = new Set<string>();
  /** zuletzt an den Server geschickte Abo-Liste; laufende Anfrage und die danach noch nötige (eine zur Zeit) */
  private subSent = new Set<string>();
  private subRunning: Promise<void> | undefined;
  private subAgain: Promise<void> | undefined;
  /** Server verteilt Knoten-Updates an Zuschauer (Abo `view:`, Strang AH) */
  private viewPatches = false;
  /** je angesehener Seite: Nummer des letzten enthaltenen Knoten-Updates; null = das nächste gilt (Seite eben abgehängt) */
  private viewSeq = new Map<string, number | null>();
  /** Seiten, deren Ansicht gerade (neu) lädt: Knoten-Updates bis dahin sammeln */
  private viewLoading = new Set<string>();
  private viewQueued = new Map<string, ViewPatch[]>();
  /** Seiten im Übergang Seiten-Doc → Ansicht (beide Abos, bis das Doc frei ist) */
  private releasing = new Set<string>();
  /**
   * Antwort des Servers auf die letzte Abo-Liste (Review 28.11.): je abonnierter Ansicht die Nummer des letzten
   * Knoten-Updates, im Übergang Seiten-Doc → Ansicht dazu der Zustandsvektor des Seiten-Docs (Base64)
   */
  private subViews = new Map<string, { seq: number; sv?: string }>();
  /** Seite mit einer Auswahl (Editor): wird nicht nach der Ruhezeit abgegeben (Review 28.11.) */
  private selectedPage: string | undefined;
  /** letzte eigene Tätigkeit je angehängter Seite (Bearbeiten wahrscheinlich, eigene Änderung, Anhängen) */
  private lastUse = new Map<string, number>();
  private readonly idleMs: number;
  private idleTimer: ReturnType<typeof setInterval> | undefined;
  /** Messpunkte (Tests, E2E über `window.__moqliLive`): Anhängen je Seite in ms, zurückgehaltene Änderungen */
  readonly stats = { attachMs: [] as { pageId: string; ms: number; deferred: boolean }[], views: 0, sliced: [] as SlicedStats[], viewPatches: 0, viewReloads: 0, released: [] as string[] };

  private constructor(private readonly fileId: string, private readonly clientId: string, paged: boolean) {
    this.paged = paged;
    this.lightPages = paged && setting("moqli.huelle") !== "ydoc";
    this.lightView = this.lightPages && setting("moqli.ansicht") !== "ydoc";
    const b = Number(setting("moqli.seitenbudget") ?? PAGE_BUDGET);
    this.pageBudget = Number.isFinite(b) && b >= 0 ? b : PAGE_BUDGET;
    const idle = Number(setting("moqli.ruhezeit") ?? IDLE_RELEASE_S);
    this.idleMs = Number.isFinite(idle) && idle >= 0 ? idle * 1000 : IDLE_RELEASE_S * 1000;
    this.undo = paged
      ? new PagedUndo(LOCAL, 400, (e) => this.onUndoError?.(e))
      : new Y.UndoManager(UNDO_TABLES.map((t) => this.ydoc.getMap(t)), { trackedOrigins: new Set([LOCAL]), captureTimeout: 400 });
  }

  /** Format des Live-Stands (seitenweise ab 20.000 Ebenen bzw. per Schalter je Datei) */
  static async info(fileId: string): Promise<LiveInfo | undefined> {
    const r = await watchedFetch(`/api/files/${fileId}/live/info`, { credentials: "same-origin" });
    return r.ok ? ((await r.json()) as LiveInfo) : undefined;
  }

  /**
   * `info` mit Meldung, wenn die Antwort länger als `PREPARING_MS` braucht (Review 28.11.): Teilt der Server eine große
   * Datei gerade im Hintergrund auf bzw. stellt sie um, wartet `/live/info` darauf – der Editor sagt dann, was passiert.
   */
  static async slowInfo(fileId: string, onPreparing?: () => void, ms = PREPARING_MS): Promise<LiveInfo | undefined> {
    const t = onPreparing ? setTimeout(onPreparing, ms) : undefined;
    try { return await LiveSession.info(fileId).catch(() => undefined); } finally { if (t) clearTimeout(t); }
  }

  /** Eigene Änderungen an einem Doc sammeln (erst nach dem ersten Laden, siehe `listen`) */
  private collect(docId: string, doc: Y.Doc) {
    doc.on("update", (u: Uint8Array, origin: unknown) => {
      if (origin === "remote" || origin === "load") return;
      if (docId.startsWith("page:")) this.lastUse.set(docId.slice(5), Date.now());
      const a = this.outbox.get(docId) ?? [];
      a.push(u);
      this.outbox.set(docId, a);
      this.schedule();
    });
  }

  /**
   * Eigene Änderungen sammeln. Erst nach dem ersten Laden anmelden: Solange jemand auf „update“ hört, kodiert Yjs
   * jede Transaktion als Update – beim Laden großer Dateien den ganzen Stand (Sekunden im Hauptthread), nur damit
   * er hier verworfen wird.
   */
  private listen() { this.collect("", this.ydoc); }

  /**
   * `pageId`: zuerst zu öffnende Seite (seitenweise); `loadView`: Ansicht einer Seite laden (Viewer: über den
   * Lade-Worker, Strang W; sonst direkt)
   */
  static async open(fileId: string, clientId: string, opts: { pageId?: string | undefined; loadView?: ViewLoader; onPreparing?: () => void } = {}): Promise<LiveSession> {
    const info = await LiveSession.slowInfo(fileId, opts.onPreparing);
    if (!info?.paged) {
      const s = new LiveSession(fileId, clientId, false);
      await s.pull("load");
      s.listen();
      s.mirror = new DocMirror(s.ydoc);
      return s;
    }
    const s = new LiveSession(fileId, clientId, true);
    if (opts.loadView) s.loadView = opts.loadView;
    s.pages = info.pages;
    s.viewPatches = s.lightView && info.viewPatches === 1 && setting("moqli.zuschauer") !== "0";
    s.baseVersion = info.baseVersion;
    s.changed = info.changed;
    const head = await s.loadDoc("head");
    s.head = head;
    s.bridge = new PageDocBridge(s.ydoc, head, {
      mode: "client",
      onReject: (ids, reason, attempts) => s.rejected(ids, reason, attempts),
      // Hülle als einfache Objekte (Spiegel-Überlagerung) statt im Arbeits-Doc
      ...(s.lightPages ? { closureOverlay: (upsert: Node[], remove: string[]) => s.mirror?.setOverlay(upsert, remove) } : {}),
      // Änderung auf einer nur angesehenen Seite (Strang W): Seite jetzt anhängen, die Brücke hält sie bis dahin zurück
      onDeferred: (pageId) => s.deferredOn(pageId),
    });
    if (s.lightView) (s.undo as PagedUndo).gate = () => s.deferredReady();
    // Schreiben auf einen Hüllenknoten: erst im Arbeits-Doc anlegen, die Brücke nimmt es zurück und meldet es (`rejected`)
    if (s.lightPages) setMissingNodeSource(s.ydoc, (id) => s.bridge?.readOnlyNode(id));
    (s.undo as PagedUndo).add("head", head, UNDO_TABLES);
    // eigene Variablenänderungen (Bearbeiten, Rückgängig) melden; fremde kommen als „remote“ und gleicht ihr Absender ab
    for (const t of ["variables", "variableCollections"] as const) {
      const map = head.getMap(t);
      map.observe((e) => {
        const o = e.transaction.origin;
        if (o === "remote" || o === "load") return;
        // nur Änderungen, die aufgelöste Werte ändern können (Werte, Modes, Standard-Mode – nicht Name, Scopes …)
        const before: Record<string, never> = {}, after: Record<string, never> = {};
        for (const [k, c] of e.changes.keys) { if (c.oldValue !== undefined) before[k] = c.oldValue as never; const v = map.get(k); if (v !== undefined) after[k] = v as never; }
        const ids = [...e.changes.keys.keys()];
        const c = t === "variables"
          ? changedVariableEntries({ variables: before, variableCollections: {} }, { variables: after, variableCollections: {} }, { variables: ids, collections: [] })
          : changedVariableEntries({ variables: {}, variableCollections: before }, { variables: {}, variableCollections: after }, { variables: [], collections: ids });
        if (c.variables.length || c.collections.length) s.onVariablesChanged?.(c);
      });
    }
    // Seiten, die ein anderer gelöscht hat: Doc und Rückgängig-Schritte verwerfen
    head.getMap("nodes").observe((e) => {
      for (const k of e.keysChanged) if (s.docs.has(`page:${k}`) && !head.getMap("nodes").has(k)) s.dropPage(k);
    });
    const first = opts.pageId && info.pages.some((p) => p.id === opts.pageId) ? opts.pageId : info.pages.find((p) => !p.internal)?.id ?? info.pages[0]?.id;
    if (first) { await s.openPage(first); s.shown = [first]; }
    // die erste Seite ist schon vor dem Laden abonniert
    if (s.subscriptionChanged() || !first) await s.subscribe();
    s.mirror = new DocMirror(s.ydoc);
    s.mirror.setOverlay(s.bridge.overlayNodes());
    // eigene Musterfüllung mit einer Quelle, die der Browser nicht hat (andere Seite): Quelle in die Hülle holen (Strang U)
    if (s.lightPages) s.mirror.subscribe((doc, changed, origin) => { if (origin === LOCAL && changed.size) s.fetchPatternSources(doc, changed); });
    // ruhende angehängte Seiten wieder nur ansehen (Strang AH)
    if (s.viewPatches && s.idleMs > 0) s.idleTimer = setInterval(() => { void s.releaseIdle(); }, Math.min(15_000, Math.max(1000, s.idleMs / 2)));
    return s;
  }

  /** Stand eines Docs holen (neu oder fehlende Updates) */
  private async syncDoc(docId: string, doc: Y.Doc, origin: "load" | "remote") {
    const sv = encodeUpdate(Y.encodeStateVector(doc));
    const url = `/api/files/${this.fileId}/sync/${encodeURIComponent(docId)}?sv=${encodeURIComponent(sv)}`;
    // große Seite erstmals laden: im Worker holen und zerlegen, in Abschnitten anwenden (Strang AA)
    const pid = docId.startsWith("page:") ? docId.slice(5) : undefined;
    if (origin === "load" && pid && (this.pages.find((p) => p.id === pid)?.nodes ?? 0) >= SYNC_SLICED_MIN_NODES) {
      const s = await fetchSliced(url, { "x-moqli-formats": CLIENT_FORMATS });
      // 409: unten noch einmal am Stück holen – die Meldung des Servers (z. B. Format gewechselt) steht im Rumpf
      if (s && s.status !== 409) {
        if (s.status < 200 || s.status >= 300) throw new Error(`Live-Dokument nicht ladbar (${s.status})`);
        this.baseVersion = s.baseVersion;
        this.changed = s.changed;
        const chunks = s.chunks.length;
        const r = await applyChunks(doc, s.chunks, origin);
        this.stats.sliced.push({ docId, chunks, ...r });
        return;
      }
    }
    const r = await watchedFetch(url, { credentials: "same-origin", headers: { "x-moqli-formats": CLIENT_FORMATS } });
    if (r.status === 409) throw new Error(await conflictMessage(r));
    if (!r.ok) throw new Error(`Live-Dokument nicht ladbar (${r.status})`);
    this.baseVersion = Number(r.headers.get("x-moqli-base-version") ?? 0);
    this.changed = r.headers.get("x-moqli-changed") === "1";
    Y.applyUpdate(doc, new Uint8Array(await r.arrayBuffer()), origin);
  }

  private async loadDoc(docId: string): Promise<Y.Doc> {
    const doc = new Y.Doc();
    await this.syncDoc(docId, doc, "load");
    this.docs.set(docId, doc);
    this.collect(docId, doc);
    return doc;
  }

  private async attachPage(pageId: string) {
    const docId = `page:${pageId}`;
    if (this.docs.has(docId)) return;
    let p = this.loading.get(docId);
    if (!p) {
      p = (async () => {
        // erst abonnieren, dann laden: Updates während des Ladens sammeln und danach anwenden (doppelt angewandte
        // schaden nicht) – sonst gingen fremde Änderungen zwischen Laden und Abo verloren
        this.early.set(docId, []);
        const t0 = performance.now();
        let doc: Y.Doc;
        try {
          await this.subscribed(docId);
          doc = await this.loadDoc(docId);
        } catch (e) { this.early.delete(docId); throw e; }
        if (this.closed) return;
        const t1 = performance.now();
        for (const u of this.early.get(docId) ?? []) Y.applyUpdate(doc, u, "remote");
        this.early.delete(docId);
        const deferred = !!this.bridge?.hasDeferred(pageId);
        (this.undo as PagedUndo).add(docId, doc, ["nodes"]);
        // große angesehene Seite: Knoten in Portionen ins Arbeits-Doc (Strang AD, eine Aufgabe am Stück ≈ 0,5 s bei 21k)
        let attached = true;
        if (this.bridge!.viewedPages.includes(pageId) && nodesMap(doc).size >= SYNC_SLICED_MIN_NODES && slicedAttachAllowed()) {
          // die auslösende Änderung sofort senden (der Sende-Timer käme erst nach den Portionen dran)
          attached = await this.bridge!.addPageSliced(pageId, doc, { pause: yieldToMain, onForwarded: () => { void this.flush(); } });
        } else this.bridge!.addPage(pageId, doc);
        if (this.closed) return;
        // währenddessen abgehängt (z. B. Seite von jemand anderem gelöscht, Review 28.11.): Sitzung räumt sie ebenso ab
        if (!attached) {
          if (this.docs.get(docId) === doc) this.dropPage(pageId);
          this.views.delete(pageId);
          this.viewSeq.delete(pageId);
          this.viewQueued.delete(pageId);
          this.bridge?.setView(pageId, undefined);
          if (this.subscriptionChanged()) void this.subscribe();
          throw new Error("Die Seite gibt es inzwischen nicht mehr");
        }
        this.views.delete(pageId);
        this.viewSeq.delete(pageId);
        this.viewQueued.delete(pageId);
        this.lastUse.set(pageId, Date.now());
        this.stats.attachMs.push({ pageId, ms: Math.round(performance.now() - t0), deferred });
        try { performance.measure(`moqli:seite-anhängen n=${nodesMap(doc).size} laden=${Math.round(t1 - t0)}ms anhängen=${Math.round(performance.now() - t1)}ms${deferred ? " zurückgehalten" : ""}`, { start: t0, end: performance.now() }); } catch { /* ohne User Timing */ }
        // Abo sicherstellen (z. B. inzwischen mit einer Liste ohne diese Seite überschrieben); Abo der Ansicht endet
        if (this.subscriptionChanged()) void this.subscribe();
        // Hülle der Ansicht ist schon da
        if (!this.closures.has(pageId)) await this.loadClosure(pageId);
      })().finally(() => this.loading.delete(docId));
      this.loading.set(docId, p);
    }
    return p;
  }

  /** Seite zeigen: als Ansicht (Strang W) bzw. – ohne Ansichten – gleich mit Seiten-Doc */
  private async openPage(pageId: string) {
    if (this.lightView && !this.noViews) {
      await this.viewPage(pageId);
      if (this.views.has(pageId) || this.docs.has(`page:${pageId}`)) return;
    }
    await this.attachPage(pageId);
  }

  /** Seite als einfache Objekte laden (Live-Stand) samt Hülle, ohne Seiten-Doc */
  private viewPage(pageId: string): Promise<void> {
    if (this.docs.has(`page:${pageId}`) || this.views.has(pageId)) return Promise.resolve();
    let p = this.viewing.get(pageId);
    if (!p) {
      this.viewing.set(pageId, Promise.resolve()); // gilt schon für die Abo-Liste (vor dem ersten await)
      p = (async () => {
        // erst abonnieren (die Liste enthält ladende Ansichten), dann laden – fremde Änderungen dazwischen hängen danach an
        // (mit Knoten-Updates, Strang AH: werden gesammelt und danach angewendet)
        await this.subscribed(this.viewSub(pageId));
        this.viewLoading.add(pageId);
        const [v] = await Promise.all([this.loadView(this.fileId, pageId), this.closures.has(pageId) ? undefined : this.loadClosure(pageId)]);
        if (!v) { this.noViews = true; return; }
        if (this.closed || this.docs.has(`page:${pageId}`) || this.loading.has(`page:${pageId}`)) return;
        const nodes = Object.values(v.nodes).filter((n) => n.id !== pageId);
        this.bridge!.setView(pageId, nodes, v.paths);
        this.views.add(pageId);
        this.stats.views++;
        if (this.viewPatches) { this.viewSeq.set(pageId, v.seq ?? 0); this.viewLoading.delete(pageId); this.drainViewPatches(pageId); }
        if (this.viewDirty.has(pageId)) void this.attachPage(pageId).catch(() => {});
      })().finally(() => { this.viewing.delete(pageId); this.viewDirty.delete(pageId); this.viewLoading.delete(pageId); if (!this.views.has(pageId)) this.viewQueued.delete(pageId); });
      this.viewing.set(pageId, p);
    }
    return p;
  }

  /** Ansicht einer Seite neu holen (nach Verbindungsabbruch bzw. Server-Vorgängen); unveränderte Knoten bleiben */
  private async refreshView(pageId: string, held = false) {
    // Knoten-Updates während des Ladens sammeln (Strang AH); nur ein Neuladen zur Zeit (`held`: schon vorgemerkt, `pull`)
    if (!held) {
      if (this.viewLoading.has(pageId)) return;
      this.viewLoading.add(pageId);
    }
    try {
      const v = await this.loadView(this.fileId, pageId);
      if (!v || this.closed || !this.views.has(pageId) || this.docs.has(`page:${pageId}`)) return;
      this.bridge!.setView(pageId, Object.values(v.nodes).filter((n) => n.id !== pageId), v.paths);
      // mit zurückgehaltenen Schreibvorgängen bleibt die Ansicht (Vergleichsstand) – das Anhängen bringt den Stand mit
      if (this.viewPatches && !this.bridge!.hasDeferred(pageId)) this.viewSeq.set(pageId, v.seq ?? 0);
    } finally {
      this.viewLoading.delete(pageId);
      this.drainViewPatches(pageId);
    }
  }

  /** Abo einer angesehenen Seite: Knoten-Updates (Strang AH) bzw. – älterer Server – Updates des Seiten-Docs */
  private viewSub(pageId: string) { return this.viewPatches ? `view:${pageId}` : `page:${pageId}`; }

  /**
   * Knoten-Update einer angesehenen Seite (SSE `yview`, Strang AH): in die Ansicht übernehmen. Lädt die Ansicht gerade,
   * wird es gesammelt; angehängte bzw. ladende Seiten-Docs bringen den Stand selbst mit.
   */
  applyViewPatch(e: ViewPatch) {
    if (!this.paged || this.closed || !this.viewPatches) return;
    const pg = e.pageId;
    // Übergang Seiten-Doc → Ansicht: sammeln, nach dem Abhängen gelten die neueren (Review 28.11.)
    if (this.releasing.has(pg) && this.docs.has(`page:${pg}`)) {
      const q = this.viewQueued.get(pg) ?? [];
      q.push(e);
      this.viewQueued.set(pg, q);
      return;
    }
    if (this.docs.has(`page:${pg}`) || this.loading.has(`page:${pg}`)) return;
    if (this.viewLoading.has(pg) || this.viewing.has(pg)) {
      const q = this.viewQueued.get(pg) ?? [];
      q.push(e);
      this.viewQueued.set(pg, q);
      return;
    }
    if (this.views.has(pg)) this.applyViewPatchNow(pg, e);
  }

  private applyViewPatchNow(pg: string, e: ViewPatch) {
    const cur = this.viewSeq.get(pg);
    // schon in der Ansicht enthalten
    if (typeof cur === "number" && e.seq <= cur) return;
    // verpasst (Lücke), unbekannter Stand bzw. zu viele Knoten: Ansicht neu holen
    if (e.reload || cur === undefined || (cur !== null && e.prev !== cur)) {
      this.stats.viewReloads++;
      void this.refreshView(pg).catch(() => {});
      return;
    }
    if (!this.bridge!.patchView(pg, e.upsert ?? [], e.remove ?? [], e.paths)) return;
    this.viewSeq.set(pg, e.seq);
    this.stats.viewPatches++;
  }

  /** gesammelte Knoten-Updates nach dem Laden der Ansicht anwenden (ältere, schon enthaltene fallen weg) */
  private drainViewPatches(pg: string) {
    const q = this.viewQueued.get(pg);
    if (!q || this.viewLoading.has(pg)) return;
    this.viewQueued.delete(pg);
    if (!this.views.has(pg) || this.docs.has(`page:${pg}`)) return;
    // löst ein Update ein Neuladen aus, sammeln sich die übrigen wieder (applyViewPatch)
    for (const e of q) { if (this.viewLoading.has(pg)) this.applyViewPatch(e); else this.applyViewPatchNow(pg, e); }
  }

  /** Darf die angehängte Seite wieder zur Ansicht werden (keine eigenen Änderungen, nichts unterwegs, ruht lange genug)? */
  private releasable(pg: string, now: number): boolean {
    const docId = `page:${pg}`;
    return this.docs.has(docId) && pg !== this.selectedPage && !this.loading.has(docId) && !this.replays.has(pg) && !this.outbox.get(docId)?.length
      && !(this.undo as PagedUndo).uses(docId) && !this.bridge!.hasDeferred(pg) && now - (this.lastUse.get(pg) ?? 0) >= this.idleMs;
  }

  /**
   * Angehängte Seiten, die seit der Ruhezeit nicht bearbeitet wurden (keine eigenen Änderungen bzw. Rückgängig-Schritte),
   * wieder nur ansehen (Strang AH): Seiten-Doc frei, fremde Änderungen kommen als Knoten-Updates. Übergang ohne Lücke:
   * erst beide Abos (Seiten-Doc und Ansicht), dann abhängen, dann nur noch die Ansicht. Liefert die freigegebenen Seiten.
   */
  async releaseIdle(now = Date.now()): Promise<string[]> {
    if (!this.viewPatches || this.closed || this.idleMs <= 0 || this.releasing.size) return [];
    const todo = this.attachedPages().filter((pg) => this.releasable(pg, now));
    if (!todo.length) return [];
    for (const pg of todo) this.releasing.add(pg);
    const out: string[] = [];
    try {
      await this.subscribe();
      for (const pg of todo) {
        // Abo der Ansicht muss beim Server sein, sonst gingen fremde Änderungen verloren
        if (this.closed || !this.subSent.has(`view:${pg}`) || !this.releasable(pg, now)) continue;
        const docId = `page:${pg}`;
        const doc = this.docs.get(docId)!;
        // Enthält das Doc alle Updates bis zur Nummer, ab der die Ansicht abonniert ist? Ein Update kurz vor dem Abo kann
        // als `ydoc` noch unterwegs sein (Review 28.11.) – dann später noch einmal versuchen
        const sub = this.subViews.get(pg);
        const covered = sub?.sv !== undefined ? coversStateVector(doc, sub.sv) : undefined;
        if (covered === false) continue;
        if (!this.bridge!.detachToView(pg, (id) => this.mirror?.doc.nodes[id])) continue;
        this.docs.delete(docId);
        this.outbox.delete(docId);
        (this.undo as PagedUndo).remove(docId);
        doc.destroy();
        this.views.add(pg);
        this.lastUse.delete(pg);
        this.stats.released.push(pg);
        out.push(pg);
        if (covered) {
          // Stand des Docs = Ansicht bis `seq`; gesammelte neuere Knoten-Updates anwenden
          this.viewSeq.set(pg, sub!.seq);
          this.drainViewPatches(pg);
        } else {
          // Server ohne Angaben: Stand ungewiss – Ansicht neu holen (selten)
          this.viewSeq.delete(pg);
          this.viewQueued.delete(pg);
          void this.refreshView(pg).catch(() => {});
        }
      }
    } finally {
      for (const pg of todo) { this.releasing.delete(pg); if (this.docs.has(`page:${pg}`)) this.viewQueued.delete(pg); }
      if (!this.closed && this.subscriptionChanged()) void this.subscribe();
    }
    return out;
  }

  private dropView(pageId: string) {
    if (!this.views.has(pageId) || this.bridge?.hasDeferred(pageId)) return;
    this.views.delete(pageId);
    this.viewSeq.delete(pageId);
    this.viewQueued.delete(pageId);
    this.bridge?.setView(pageId, undefined);
    this.closures.delete(pageId);
    this.extraRoots.delete(pageId);
    this.shown = this.shown.filter((p) => p !== pageId);
    this.bridge?.setClosure({ nodes: this.closureUnion() });
  }

  /**
   * Bearbeiten ist wahrscheinlich (Auswahl, Zeichenwerkzeug, Einfügen): Seiten-Doc der gezeigten (bzw. genannten) Seite
   * im Hintergrund anhängen, damit die erste Änderung ohne Wartezeit gilt (Strang W). Ohne Wirkung für schon angehängte
   * Seiten; Fehler meldet erst das Bearbeiten selbst.
   */
  prepareEdit(pageId: string | undefined = this.shown[0]): Promise<void> {
    if (!pageId || this.closed || !this.paged) return Promise.resolve();
    this.lastUse.set(pageId, Date.now());
    if (this.docs.has(`page:${pageId}`)) return Promise.resolve();
    const v = this.viewing.get(pageId);
    if (!this.views.has(pageId) && !v) return Promise.resolve();
    return (v ?? Promise.resolve()).then(() => this.attachPage(pageId)).catch(() => {});
  }

  /**
   * Auswahl im Editor (Review 28.11.): Eine Seite mit ausgewählten Ebenen bleibt angehängt – wer ausgewählt lässt und
   * später im Inspektor ändert, soll nicht erneut aufs Anhängen warten. `undefined` = keine Auswahl.
   */
  setSelection(pageId: string | undefined) {
    if (pageId === this.selectedPage) return;
    // Ende einer Auswahl zählt als Tätigkeit: die Ruhezeit beginnt dann neu
    if (this.selectedPage) this.lastUse.set(this.selectedPage, Date.now());
    this.selectedPage = pageId;
  }

  /** Brücke hält eine Änderung an einer angesehenen Seite zurück: anhängen (Zustand „speichert“, bis sie gesendet ist) */
  private deferredOn(pageId: string) {
    this.setState("saving");
    // „Felder setzen“ aus derselben Transaktion gehört zum Schritt, der beim Anhängen entsteht (`setFieldsOnServer`)
    this.deferredNow.add(pageId);
    queueMicrotask(() => this.deferredNow.delete(pageId));
    // danach senden – bzw. „gespeichert“ zeigen, falls die zurückgehaltene Änderung nichts mehr ändert
    void this.attachPage(pageId).then(() => this.flush(), (e: Error) => {
      this.onPageEdit?.({ pageId, name: this.pages.find((p) => p.id === pageId)?.name ?? "Seite", phase: "failed", message: `Änderung ließ sich nicht speichern – die Seite ließ sich nicht laden: ${e.message}` });
      this.setState("error", e.message);
    });
  }

  /**
   * Rückgängig wartet, bis zurückgehaltene Änderungen in ihrem Seiten-Doc stehen (sonst nähme es einen älteren Schritt).
   * Lässt sich die Seite nicht laden, scheitert das Warten – Rückgängig fällt dann aus (Meldung über `onUndoError`).
   */
  private deferredReady(): Promise<void> | undefined {
    if (!this.bridge?.hasDeferred()) return undefined;
    const waits = this.bridge.viewedPages.filter((pg) => this.bridge!.hasDeferred(pg)).map((pg) => this.attachPage(pg));
    return Promise.all(waits).then(() => {}, (e: Error) => { throw new Error(`Rückgängig ging nicht – die Seite ließ sich nicht laden: ${e.message}`); });
  }

  private dropPage(pageId: string) {
    const docId = `page:${pageId}`;
    const doc = this.docs.get(docId);
    if (!doc) return;
    this.docs.delete(docId);
    this.closures.delete(pageId);
    this.extraRoots.delete(pageId);
    this.shown = this.shown.filter((p) => p !== pageId);
    this.outbox.delete(docId);
    (this.undo as PagedUndo).remove(docId);
    this.bridge?.removePage(pageId);
    // Hülle ohne die der freigegebenen Seite (Knoten, die andere Seiten brauchen, bleiben)
    if (this.lightPages) this.bridge?.setClosure({ nodes: this.closureUnion() });
    doc.destroy();
  }

  /** Hüllen aller geladenen Seiten zusammen */
  private closureUnion(): Node[] {
    const all = new Map<string, Node>();
    for (const list of this.closures.values()) for (const n of list) all.set(n.id, n);
    return [...all.values()];
  }

  /**
   * Verlassene Seiten freigeben (Strang F: Arbeits-Doc nur für Seiten, die bearbeitet werden): Seiten ohne eigene
   * Rückgängig-Schritte und ohne ungesendete Änderungen bleiben nur, solange sie zusammen höchstens `pageBudget` Ebenen
   * haben (zuletzt gezeigte zuerst). Die aktuelle Seite und Seiten, die gerade laden, bleiben immer.
   */
  private releaseLeftPages(current: string) {
    if (!this.lightPages) return false;
    let budget = this.pageBudget;
    let dropped = false;
    const held = [...this.attachedPages(), ...this.views];
    const order = [...this.shown.filter((p) => held.includes(p)), ...held.filter((p) => !this.shown.includes(p))];
    for (const pg of order) {
      if (pg === current || this.loading.has(`page:${pg}`)) continue;
      // Ansicht (Strang W): einfache Objekte, zählen wie Seiten gegen das Budget
      if (this.views.has(pg)) {
        const n = this.pages.find((p) => p.id === pg)?.nodes ?? 0;
        if (n <= budget) { budget -= n; continue; }
        if (this.bridge?.hasDeferred(pg)) continue;
        this.dropView(pg);
        dropped = true;
        continue;
      }
      const docId = `page:${pg}`;
      const doc = this.docs.get(docId);
      if (!doc || this.loading.has(docId) || this.replays.has(pg) || this.outbox.get(docId)?.length || (this.undo as PagedUndo).uses(docId)) continue;
      const n = doc.getMap("nodes").size;
      if (n <= budget) { budget -= n; continue; }
      this.dropPage(pg);
      dropped = true;
    }
    return dropped;
  }

  /** Abhängigkeitshülle einer geöffneten Seite (Komponenten anderer Seiten) laden bzw. neu laden */
  private async loadClosure(pageId: string) {
    const extra = [...(this.extraRoots.get(pageId) ?? [])];
    const q = extra.length ? `?with=${encodeURIComponent(extra.join(","))}` : "";
    const r = await fetch(`/api/files/${this.fileId}/closure/${encodeURIComponent(pageId)}${q}`, { credentials: "same-origin" });
    if (!r.ok) return;
    const pkg = (await r.json()) as { nodes: Node[]; paths: Record<string, string> };
    this.closures.set(pageId, pkg.nodes);
    this.bridge?.setClosure({ nodes: this.closureUnion(), paths: pkg.paths });
  }

  /**
   * Abo-Liste: Docs, angesehene Seiten (fremde Änderungen daran hängen ihr Seiten-Doc an, Strang W) und Seiten, deren
   * Seiten-Doc bzw. Ansicht gerade lädt (der Server ersetzt die Liste je Anfrage ganz)
   */
  private subscriptionDocs(): string[] {
    const out = new Set<string>(this.docs.keys());
    for (const d of this.early.keys()) out.add(d);
    for (const p of this.views) out.add(this.viewSub(p));
    for (const p of this.viewing.keys()) out.add(this.viewSub(p));
    // Übergang Seiten-Doc → Ansicht (Strang AH): beide, bis das Doc frei ist
    for (const p of this.releasing) { out.add(`page:${p}`); out.add(`view:${p}`); }
    return [...out];
  }

  /**
   * Abo melden. Eine Anfrage zur Zeit: Läuft schon eine, folgt danach genau eine weitere mit dem dann aktuellen Stand
   * (sonst könnte eine ältere Liste als letzte ankommen und die neuere überschreiben).
   */
  private subscribe(): Promise<void> {
    if (this.closed) return Promise.resolve();
    if (this.subRunning) return (this.subAgain ??= this.subRunning.then(() => { this.subAgain = undefined; return this.subscribe(); }));
    const docs = this.subscriptionDocs();
    this.subSent = new Set(docs);
    const run = fetch(`/api/files/${this.fileId}/live/subscribe`, {
      method: "POST", credentials: "same-origin", headers: { "content-type": "application/json", "x-requested-with": "moqli" },
      body: JSON.stringify({ clientId: this.clientId, docs }),
    }).then(async (r) => {
      if (!r.ok) { this.subSent = new Set(); return; }
      const j = await r.json().catch(() => undefined) as { views?: Record<string, { seq: number; sv?: string }> } | undefined;
      this.subViews = new Map(Object.entries(j?.views ?? {}));
    }, () => { this.subSent = new Set(); })
      .finally(() => { this.subRunning = undefined; });
    this.subRunning = run;
    return run;
  }

  /**
   * Seite öffnen (seitenweise: Seiten-Doc und Hülle nachladen; vorher eigene Änderungen am Kopf senden). Danach werden
   * verlassene Seiten ohne eigene Bearbeitung freigegeben (`releaseLeftPages`); auch für schon geladene Seiten aufrufen.
   */
  async showPage(pageId: string) {
    if (!this.paged || this.closed) return;
    this.shown = [pageId, ...this.shown.filter((p) => p !== pageId)];
    const loaded = this.hasPage(pageId);
    if (!loaded) {
      await this.flush();
      await this.openPage(pageId);
    }
    // inzwischen schon die nächste Seite gewählt: die gibt frei
    if (this.shown[0] === pageId) this.releaseLeftPages(pageId);
    // abonniert ist die Seite schon vor dem Laden; freigegebene abmelden
    if (this.subscriptionChanged()) await this.subscribe();
  }

  /** Doc abonniert (bzw. die Anfrage, die es enthält, beim Server angekommen) – vor dem Laden */
  private subscribed(docId: string): Promise<void> {
    if (!this.subSent.has(docId)) return this.subscribe();
    return this.subRunning ?? Promise.resolve();
  }

  /** Weicht die gewünschte Abo-Liste von der zuletzt gemeldeten ab? */
  private subscriptionChanged(): boolean {
    const want = this.subscriptionDocs();
    return want.length !== this.subSent.size || want.some((d) => !this.subSent.has(d));
  }

  /** Seiten mit Seiten-Doc (zum Bearbeiten angehängt) */
  private attachedPages(): string[] { return [...this.docs.keys()].filter((k) => k.startsWith("page:")).map((k) => k.slice(5)); }

  /** Geladene Seiten: mit Seiten-Doc oder als Ansicht (seitenweise; sonst leer) – ihre Ebenen kennt der Browser */
  loadedPages(): string[] { return [...this.attachedPages(), ...[...this.views].filter((p) => !this.docs.has(`page:${p}`))]; }

  /** Seite geladen – mit Seiten-Doc oder als Ansicht (bzw. nicht seitenweise)? */
  hasPage(pageId: string) { return !this.paged || this.docs.has(`page:${pageId}`) || this.views.has(pageId); }

  /** Seite zum Bearbeiten angehängt (Seiten-Doc da; bzw. nicht seitenweise)? */
  isAttached(pageId: string) { return !this.paged || this.docs.has(`page:${pageId}`); }

  /** Ebene liegt in der Hülle (Komponente einer anderen Seite) – nur lesen */
  isReadOnly(id: string) { return !!this.bridge?.isReadOnly(id); }

  /**
   * Knoten anderer Seiten schreibgeschützt nachladen (Hülle der aktuellen Seite um diese Teilbäume samt Abhängigkeiten
   * erweitern), ohne deren Seite als Y.Doc zu laden – z. B. eine Komponente der internen Bibliotheksseite zum Einfügen.
   * Sie bleiben bei jedem Neuladen der Hülle dabei.
   */
  async loadNodes(pageId: string, ids: string[], homePage?: string) {
    if (!this.paged || this.closed || !ids.length) return;
    // wie bisher (Schalter „moqli.huelle“): die ganze Seite der Knoten laden
    if (!this.lightPages) { if (homePage) await this.showPage(homePage); return; }
    if (!this.hasPage(pageId)) await this.openPage(pageId);
    const set = this.extraRoots.get(pageId) ?? new Set<string>();
    const before = set.size;
    for (const id of ids) set.add(id);
    this.extraRoots.set(pageId, set);
    if (set.size !== before || ids.some((id) => !this.mirror?.doc.nodes[id])) await this.loadClosure(pageId);
  }

  /** Musterquellen geänderter Knoten, die weder auf geladenen Seiten noch in der Hülle liegen, als Hülle nachladen */
  private fetchPatternSources(doc: { nodes: Record<string, Node | undefined> }, changed: Set<string>) {
    const page = this.shown[0];
    if (!page) return;
    const missing = new Set<string>();
    for (const id of changed) {
      const n = doc.nodes[id];
      if (!n) continue;
      for (const p of [...(n.fills ?? []), ...(n.stroke?.paints ?? [])]) if (p.type === "pattern" && !doc.nodes[p.sourceId] && !this.patternTried.has(`${page}\u0001${p.sourceId}`)) missing.add(p.sourceId);
    }
    if (!missing.size) return;
    for (const m of missing) this.patternTried.add(`${page}\u0001${m}`);
    void this.loadNodes(page, [...missing]).catch(() => {});
  }

  /** Seite, auf der ein angezeigter Knoten liegt (über die Elternkette im Spiegel, auch für Hüllenknoten) */
  private shownPageOf(id: string): string | undefined {
    const doc = this.mirror?.doc;
    if (!doc) return undefined;
    let n = doc.nodes[id];
    for (let i = 0; n && i < 10_000; i++) {
      if (n.parentId === doc.rootId) return n.type === "page" ? n.id : undefined;
      n = n.parentId ? doc.nodes[n.parentId] : undefined;
    }
    return undefined;
  }

  /**
   * Abgelehnte eigene Änderung (Brücke). Änderungen an der Hülle sind das erste Bearbeiten einer anderen Seite: Seite als
   * Y.Doc laden und die Änderung danach als eigenen Schritt anwenden (Strang F). Alles andere meldet `onReject`.
   */
  private rejected(ids: string[], reason: "readonly" | "crosspage" | "unknown", attempts?: Map<string, Partial<Node>>) {
    if (!this.lightPages || reason !== "readonly" || !attempts || this.closed) { this.onReject?.(ids, reason); return; }
    const byPage = new Map<string, Map<string, Partial<Node>>>();
    const structural = new Set<string>();
    const rest: string[] = [];
    for (const id of ids) {
      // ohne versuchte Werte: nichts geändert (z. B. derselbe Wert noch einmal geschrieben)
      const f = attempts.get(id);
      if (!f) continue;
      const pg = this.shownPageOf(id);
      if (!pg) { rest.push(id); continue; }
      const m = byPage.get(pg) ?? new Map<string, Partial<Node>>();
      m.set(id, f);
      byPage.set(pg, m);
      if (Object.keys(f).some((k) => STRUCTURAL.has(k)) && !this.placementOnPage(id, f, pg)) structural.add(pg);
    }
    if (rest.length) this.onReject?.(rest, reason);
    for (const [pg, changes] of byPage) {
      // Struktur (Typ, neue Ebenen, über Seiten hinweg) bzw. Seite lädt schon: auf der Seite bearbeiten; sonst setzt der
      // Server die Felder – seit Strang AA auch Umhängen und Anordnen innerhalb der Seite
      if (structural.has(pg) || this.replays.has(pg) || this.docs.has(`page:${pg}`)) void this.editOnPage(pg, changes);
      else this.setFieldsOnServer(pg, changes);
    }
  }

  /**
   * Nur umhängen bzw. anordnen innerhalb derselben Seite (Strang AA)? Dann setzt der Server `parentId`/`position` ohne
   * Laden der Seite. Der neue Elternknoten muss angezeigt sein (Hülle), auf derselben Seite liegen und nicht in der Ebene
   * selbst stecken; neue Ebenen (Typ, Kennung) gehen weiter über das Laden der Seite.
   */
  private placementOnPage(id: string, f: Partial<Node>, pg: string): boolean {
    const doc = this.mirror?.doc;
    if (!doc?.nodes[id] || Object.keys(f).some((k) => STRUCTURAL.has(k) && k !== "parentId" && k !== "position")) return false;
    if ("position" in f && typeof f.position !== "string") return false;
    if (!("parentId" in f) || f.parentId === doc.nodes[id]!.parentId) return true;
    const parent = f.parentId;
    if (typeof parent !== "string" || this.shownPageOf(parent) !== pg) return false;
    for (let cur: string | null | undefined = parent, i = 0; cur && i < 10_000; i++) {
      if (cur === id) return false;
      cur = doc.nodes[cur]?.parentId;
    }
    return true;
  }

  /**
   * Für die nächste Änderung an Ebenen nicht geladener Seiten: diese Ebenen (z. B. die Instanz bei „Übertragen“) zieht der
   * Server nicht mit der geänderten Komponente nach – auch nicht beim Rückgängig, sonst verlöre die Instanz dabei ihre
   * Änderung. Gilt nur für die unmittelbar folgende Schreibaktion.
   */
  pinFields(ids: string[]) {
    this.fieldPin = ids;
    queueMicrotask(() => { this.fieldPin = []; });
  }

  /**
   * Felder von Hüllenknoten über den Server setzen (Strang U), ohne die Seite zu laden: gleich in der Überlagerung zeigen,
   * Rückgängig-Platz in derselben Transaktion reservieren (synchron!), senden in Reihenfolge. Schnelle Folgen ohne eigene
   * Änderungen (z. B. Regler) werden zusammengefasst, solange sie noch nicht gesendet sind.
   */
  private setFieldsOnServer(pageId: string, changes: Map<string, Partial<Node>>) {
    const undo = this.undo as PagedUndo;
    const last = this.fieldQueue[this.fieldQueue.length - 1];
    let batch: FieldBatch;
    if (last && !last.sent && last.pageId === pageId && !last.slot.joined && !undo.inBurst()) {
      batch = last;
      for (const [id, f] of changes) batch.changes.set(id, { ...batch.changes.get(id), ...f });
    } else {
      const name = this.pages.find((p) => p.id === pageId)?.name ?? (this.mirror?.doc.nodes[pageId]?.name ?? "Seite");
      // eigene Änderung derselben Transaktion auf einer angesehenen Seite (z. B. Instanz bei „Übertragen“): ihr Schritt
      // entsteht erst beim Anhängen – der Server-Vorgang gehört dazu (sonst lägen zwei Schritte in falscher Reihenfolge)
      const held = undo.inBurst() ? undefined : [...this.deferredNow][0];
      batch = { pageId, name, changes: new Map(changes), slot: undo.reserveOp(FIELD_MERGE_MS, held && `page:${held}`), sent: false, pin: new Set() };
      this.fieldQueue.push(batch);
    }
    for (const id of this.fieldPin.splice(0)) batch.pin.add(id);
    // sofort zeigen; der Server bestätigt über die Hülle (bzw. es wird zurückgesetzt)
    const shown: Node[] = [];
    for (const [id, f] of changes) { const n = this.mirror?.overlayNode(id); if (n) shown.push(withNodeFields(n, f)); }
    if (shown.length) this.mirror?.setOverlay(shown);
    void this.sendFields();
  }

  /** Feldänderungen nacheinander senden (vorher eigene Änderungen, damit der Server den aktuellen Stand sieht) */
  private async sendFields() {
    if (this.fieldSending) return;
    this.fieldSending = true;
    try {
      for (let b = this.fieldQueue[0]; b && !this.closed; b = this.fieldQueue[0]) {
        b.sent = true;
        const ids = [...b.changes.keys()];
        try {
          // erst die eigenen Änderungen (Reihenfolge wie bearbeitet, z. B. Instanz vor Hauptkomponente bei „Übertragen“)
          if (!(await this.ownChangesSent())) throw new Error(UNSENT);
          const nodes: SetFieldsRequest["nodes"] = [];
          const used = new Set<string>();
          for (const [id, f] of b.changes) {
            const set: Record<string, unknown> = {}, unset: string[] = [];
            for (const [k, v] of Object.entries(f)) { if (v === undefined) unset.push(k); else set[k] = v; }
            nodes.push({ id, ...(Object.keys(set).length ? { set } : {}), ...(unset.length ? { unset } : {}) });
            collectPathIds(set, used);
          }
          const paths: Record<string, string> = {};
          const wp = this.ydoc.getMap<string>("paths");
          for (const pid of used) { const d = wp.get(pid) ?? this.mirror?.doc.paths[pid]; if (d !== undefined) paths[pid] = d; }
          const label = `Änderung auf der Seite „${b.name}“`;
          const r = await this.postOp({ op: "set-fields", nodes, paths, label, ...(b.pin.size ? { pin: [...b.pin] } : {}) });
          b.slot.resolve({ opId: r.opId, label: r.label, run: async (opId) => {
            // erst die lokalen Schritte desselben Rückgängig-Schritts zum Server (z. B. Instanz bei „Übertragen“), sonst
            // zöge der Server die Instanz beim Zurücknehmen der Komponente mit, bevor sie ihre Änderung zurückhat
            if (!(await this.ownChangesSent())) throw new Error(UNSENT);
            const x = await this.postOp({ op: "undo", opId });
            await this.refreshClosures(ids);
            return x;
          } });
          await this.refreshClosures(ids);
          this.onServerEdit?.({ pageId: b.pageId, name: b.name, phase: "saved", joined: b.slot.joined });
        } catch (e) {
          b.slot.fail();
          // gezeigte Änderung zurücknehmen: Stand der Hülle
          const back = ids.map((id) => this.bridge?.readOnlyNode(id)).filter((n): n is Node => !!n);
          if (back.length) this.mirror?.setOverlay(back);
          this.onServerEdit?.({ pageId: b.pageId, name: b.name, phase: "failed", joined: b.slot.joined, message: `Änderung auf der Seite „${b.name}“ ließ sich nicht speichern: ${(e as Error).message}` });
        }
        this.fieldQueue.shift();
      }
    } finally { this.fieldSending = false; }
  }

  /** Hüllen der geladenen Seiten neu laden, die einen dieser Knoten enthalten */
  private async refreshClosures(ids: string[]) {
    const want = new Set(ids);
    const pages = [...this.closures].filter(([, list]) => list.some((n) => want.has(n.id))).map(([pg]) => pg);
    for (const pg of pages) if (this.hasPage(pg)) await this.loadClosure(pg).catch(() => {});
  }

  /** Seite zum Bearbeiten laden (Y.Doc + Abo) und gesammelte Änderungen an ihren Ebenen anwenden */
  private async editOnPage(pageId: string, changes: Map<string, Partial<Node>>) {
    const queued = this.replays.get(pageId);
    if (queued) { for (const [id, f] of changes) queued.set(id, { ...queued.get(id), ...f }); return; }
    this.replays.set(pageId, new Map(changes));
    const name = this.pages.find((p) => p.id === pageId)?.name ?? (this.mirror?.doc.nodes[pageId]?.name ?? "Seite");
    this.onPageEdit?.({ pageId, name, phase: "loading" });
    try {
      await this.flush();
      // abonniert wird vor dem Laden (attachPage)
      await this.attachPage(pageId);
    } catch (e) {
      this.replays.delete(pageId);
      this.onPageEdit?.({ pageId, name, phase: "failed", message: `Seite „${name}“ ließ sich nicht laden: ${(e as Error).message}` });
      return;
    }
    const todo = this.replays.get(pageId)!;
    this.replays.delete(pageId);
    if (this.closed) return;
    const nodes = this.ydoc.getMap("nodes");
    const gone = [...todo.keys()].filter((id) => !nodes.has(id));
    this.undo.stopCapturing();
    this.ydoc.transact(() => { for (const [id, f] of todo) if (nodes.has(id)) setNodeFields(this.ydoc, id, f, LOCAL); }, LOCAL);
    this.undo.stopCapturing();
    if (gone.length === todo.size) this.onPageEdit?.({ pageId, name, phase: "failed", message: "Die Ebene gibt es inzwischen nicht mehr – die Änderung wurde nicht angewendet." });
    else this.onPageEdit?.({ pageId, name, phase: "ready" });
  }

  /** Seite einer Ebene (seitenweise), sonst undefined */
  pageOf(id: string) { return this.bridge?.pageOf(id); }

  /** Fehlendes vom Server holen (beim Start und nach Verbindungsabbrüchen). */
  async pull(origin: "load" | "remote" = "remote") {
    if (this.paged) {
      // erst abonnieren (der Server vergisst das Abo bei einem Verbindungsabbruch), dann den Stand holen: Updates
      // dazwischen kommen über die Ereignisse – Knoten-Updates der Ansichten werden bis zum Neuladen gesammelt (Review 28.11.)
      const views = [...this.views].filter((pg) => !this.viewLoading.has(pg));
      for (const pg of views) this.viewLoading.add(pg);
      try {
        await this.subscribe();
        for (const [docId, doc] of this.docs) await this.syncDoc(docId, doc, "remote");
      } catch (e) {
        for (const pg of views) { this.viewLoading.delete(pg); this.drainViewPatches(pg); }
        throw e;
      }
      // angesehene Seiten: Ansicht neu holen (Ereignisse können verloren sein)
      for (const pg of views) await this.refreshView(pg, true).catch(() => {});
      return;
    }
    const sv = encodeUpdate(Y.encodeStateVector(this.ydoc));
    const r = await fetch(`/api/files/${this.fileId}/sync?sv=${encodeURIComponent(sv)}`, { credentials: "same-origin" });
    if (!r.ok) throw new Error(`Live-Dokument nicht ladbar (${r.status})`);
    this.baseVersion = Number(r.headers.get("x-moqli-base-version") ?? 0);
    this.changed = r.headers.get("x-moqli-changed") === "1";
    Y.applyUpdate(this.ydoc, new Uint8Array(await r.arrayBuffer()), origin);
  }

  /** Update eines anderen Clients (SSE `yupdate`) – seitenweise kommt alles über `ydoc` */
  applyRemote(update: string, from: string | null) {
    if (from === this.clientId || this.paged) return; // eigenes Echo
    Y.applyUpdate(this.ydoc, decodeUpdate(update), "remote");
  }

  /** Update eines Docs (SSE `ydoc`) */
  applyDoc(docId: string, update: string, from: string | null) {
    if (!this.paged || from === this.clientId) return;
    const doc = this.docs.get(docId);
    if (doc) { Y.applyUpdate(doc, decodeUpdate(update), "remote"); return; }
    // Seiten-Doc lädt gerade: nach dem Laden anwenden (doppelt angewandte Updates schaden nicht)
    const early = this.early.get(docId);
    if (early) { early.push(decodeUpdate(update)); return; }
    // mit Knoten-Updates (Strang AH) kommen Änderungen angesehener Seiten als `yview` (hier nur Reste eines Übergangs)
    if (this.viewPatches) return;
    // fremde Änderung an einer angesehenen Seite (Strang W): Seiten-Doc anhängen, es bringt den Stand samt Änderung mit
    const pg = docId.startsWith("page:") ? docId.slice(5) : undefined;
    if (pg && this.views.has(pg)) void this.attachPage(pg).catch(() => {});
    // Ansicht lädt noch (vielleicht ohne diese Änderung): danach anhängen
    else if (pg && this.viewing.has(pg)) this.viewDirty.add(pg);
  }

  /** Hülle einer geöffneten Seite hat sich geändert (SSE `yclosure`) */
  reloadClosure(pageId: string) {
    if (this.paged && this.hasPage(pageId)) void this.loadClosure(pageId).catch(() => {});
  }

  /**
   * Seitenübergreifender Vorgang auf dem Server (atomar); das Ergebnis kommt als Update der Docs zurück. Eigener
   * Rückgängig-Schritt. Vorher eigene Änderungen senden, damit der Server den aktuellen Stand verschiebt.
   */
  async crossPage(req: CrossPageRequest): Promise<CrossPageResult> {
    if (!(await this.ownChangesSent())) throw new Error(UNSENT);
    const r = await this.postOp(req);
    (this.undo as PagedUndo).pushOp({ opId: r.opId, label: r.label, run: (opId) => this.postOp({ op: "undo", opId }) });
    await this.pull();
    return r;
  }

  /**
   * Anderer Vorgang auf dem Server mit eigenem Rückgängig-Schritt (z. B. Ersetzen über alle Seiten, Strang M): erst
   * eigene Änderungen senden, dann `run`; `undo(opId)` kehrt ihn um und liefert die Nummer des Gegenvorgangs.
   */
  async serverOp<R extends { opId: string; label: string }>(run: () => Promise<R>, undo: (opId: string) => Promise<{ opId: string }>): Promise<R> {
    if (!(await this.ownChangesSent())) throw new Error(UNSENT);
    const r = await run();
    if (this.undo instanceof PagedUndo) {
      this.undo.pushOp({ opId: r.opId, label: r.label, run: async (opId) => { const x = await undo(opId); void this.pull().catch(() => {}); return x; } });
    }
    await this.pull();
    return r;
  }

  private async postOp(body: CrossPageRequest | SetFieldsRequest | { op: "undo"; opId: string }): Promise<CrossPageResult> {
    const r = await fetch(`/api/files/${this.fileId}/live/ops`, {
      method: "POST", credentials: "same-origin", headers: { "content-type": "application/json", "x-requested-with": "moqli" }, body: JSON.stringify(body),
    });
    if (!r.ok) {
      const msg = ((await r.json().catch(() => ({}))) as { error?: string; message?: string });
      throw new Error(msg.error ?? msg.message ?? `Vorgang fehlgeschlagen (${r.status})`);
    }
    const out = (await r.json()) as CrossPageResult;
    // betroffene Seiten, die schon offen sind: Stand holen (die Ereignisse kommen zusätzlich) – nur diese, nicht alle
    if (body.op === "undo") void this.syncPages(out.pages ?? []).catch(() => {});
    return out;
  }

  /** Kopf und die genannten geladenen Seiten abgleichen (Seiten-Doc bzw. Ansicht neu holen) */
  private async syncPages(pages: string[]) {
    const head = this.docs.get("head");
    if (head) await this.syncDoc("head", head, "remote");
    for (const pg of new Set(pages)) {
      const doc = this.docs.get(`page:${pg}`);
      if (doc) await this.syncDoc(`page:${pg}`, doc, "remote");
      else if (this.views.has(pg)) await this.refreshView(pg).catch(() => {});
    }
  }

  private setState(s: SyncState, error?: string) {
    if (this.state === s && this.error === error) return;
    this.state = s; this.error = error;
    for (const l of this.stateListeners) l();
  }

  /** Stand laut Server (Ereignis `livestate`) */
  setChanged(changed: boolean, baseVersion?: number) {
    if (this.changed === changed && (baseVersion === undefined || baseVersion === this.baseVersion)) return;
    this.changed = changed;
    if (baseVersion !== undefined) this.baseVersion = baseVersion;
    for (const l of this.stateListeners) l();
  }

  onState(fn: () => void) { this.stateListeners.add(fn); return () => { this.stateListeners.delete(fn); }; }

  private schedule(delay = 60) {
    // offline bleibt sichtbar, bis der Wiederholungs-Timer durchkommt
    if (!this.retryTimer) this.setState("saving");
    if (this.timer || this.sending || this.retryTimer) return;
    this.timer = setTimeout(() => { this.timer = undefined; void this.send(); }, delay);
  }

  private hasOutbox() { for (const a of this.outbox.values()) if (a.length) return true; return false; }

  /**
   * Gesammelte Änderungen senden und warten, bis der Ausgang leer ist (auch ein schon laufendes Senden) bzw. ein
   * Versuch scheiterte. Ein Aufruf versucht es auch während der Wartezeit nach einem Fehler sofort; danach wiederholt
   * nur der eine Wiederholungs-Timer.
   */
  async flush(): Promise<void> { await this.flushed(); }

  /**
   * Vor einem Server-Vorgang: zurückgehaltene Änderungen an angesehenen Seiten erst anhängen (`deferredReady`), dann alle
   * eigenen Änderungen senden. Liefert, ob alles beim Server ist – sonst unterbleibt der Vorgang (Reihenfolge).
   */
  private async ownChangesSent(): Promise<boolean> {
    const wait = this.deferredReady();
    if (wait) { try { await wait; } catch { return false; } }
    return this.flushed();
  }

  /** wie `flush`; liefert, ob alle eigenen Änderungen beim Server sind */
  private async flushed(): Promise<boolean> {
    if (this.timer) { clearTimeout(this.timer); this.timer = undefined; }
    // höchstens wenige Durchgänge: während eines laufenden Durchgangs können neue Änderungen dazukommen
    for (let i = 0; i < 20; i++) {
      if (this.closed) return false;
      if (this.round) { if (!(await this.round)) return false; continue; }
      if (!this.hasOutbox()) { this.settled(); return true; }
      if (this.blocked) return false;
      if (!(await this.send(true))) return false;
    }
    return !this.hasOutbox() && !this.sending;
  }

  /** nichts mehr zu senden: Zustand „gespeichert“ (solange nichts zurückgehalten wird) */
  private settled() { if (!this.hasOutbox() && !this.sending && !this.bridge?.hasDeferred()) this.setState("synced"); }

  /**
   * Sendedurchgang starten (bzw. den laufenden liefern): je Doc gebündelt, bis der Ausgang leer ist. Ohne `force` wartet
   * er nach einem Fehler auf den Wiederholungs-Timer. Ergebnis: alles angekommen?
   */
  private send(force = false): Promise<boolean> {
    if (this.round) return this.round;
    if (this.closed || this.blocked || !this.hasOutbox()) { this.settled(); return Promise.resolve(!this.hasOutbox()); }
    if (this.retryTimer) {
      if (!force) return Promise.resolve(false);
      clearTimeout(this.retryTimer);
      this.retryTimer = undefined;
    }
    const round = this.sendAll().finally(() => { if (this.round === round) this.round = undefined; });
    this.round = round;
    return round;
  }

  private async sendAll(): Promise<boolean> {
    this.sending = true;
    try {
      while (this.hasOutbox() && !this.closed) {
        // Kopf zuerst (neue Seiten müssen dem Server bekannt sein, bevor ihr Inhalt kommt)
        const docId = this.outbox.get("head")?.length ? "head" : [...this.outbox.keys()].find((k) => this.outbox.get(k)!.length)!;
        const batch = this.outbox.get(docId)!.splice(0);
        const update = batch.length === 1 ? batch[0]! : Y.mergeUpdates(batch);
        const url = docId ? `/api/files/${this.fileId}/sync/${encodeURIComponent(docId)}` : `/api/files/${this.fileId}/sync`;
        const requeue = () => { const a = this.outbox.get(docId) ?? []; a.unshift(update); this.outbox.set(docId, a); };
        let r: Response;
        try {
          const packed = await gzipBytes(update);
          r = await fetch(url, packed ? {
            method: "POST", credentials: "same-origin",
            headers: { "content-type": "application/octet-stream", "x-moqli-encoding": "gzip", "x-moqli-client": this.clientId, "x-requested-with": "moqli", "x-moqli-formats": CLIENT_FORMATS },
            body: packed,
          } : {
            method: "POST", credentials: "same-origin",
            headers: { "content-type": "application/json", "x-requested-with": "moqli", "x-moqli-formats": CLIENT_FORMATS },
            body: JSON.stringify({ update: encodeUpdate(update), clientId: this.clientId }),
          });
          if (r.status !== 403 && r.status !== 413 && r.status !== 409 && !r.ok) throw new Error(`HTTP ${r.status}`);
        } catch (e) {
          // später erneut, mit wachsendem Abstand – ein einziger Timer, egal wie oft gesendet wird
          requeue();
          this.setState("offline", (e as Error).message);
          if (!this.retryTimer && !this.closed) {
            const wait = Math.min(10_000, 500 * 2 ** this.retries++);
            this.retryTimer = setTimeout(() => { this.retryTimer = undefined; void this.send(); }, wait);
          }
          return false;
        }
        if (r.status === 403) { this.setState("error", "Keine Berechtigung zum Bearbeiten"); return false; }
        // zu groß: Wiederholen hilft nicht – Änderung behalten und deutlich melden
        if (r.status === 413) { requeue(); this.blocked = true; this.setState("error", "Änderung zu groß zum Speichern – bitte neu laden"); return false; }
        // Format gewechselt (seitenweise ↔ ganze Datei): Wiederholen hilft nicht
        if (r.status === 409) { requeue(); this.blocked = true; this.setState("error", await conflictMessage(r)); return false; }
        this.retries = 0;
        this.changed = true;
      }
    } finally { this.sending = false; }
    if (this.state === "offline") this.setState("saving");
    this.settled();
    return !this.hasOutbox();
  }

  get pending() { return this.hasOutbox() || this.sending || this.fieldQueue.length > 0 || !!this.bridge?.hasDeferred(); }

  /**
   * Alles Ausstehende senden und warten, bis es angekommen ist (höchstens `ms`) – vor einem Neustart des Bearbeitens,
   * z. B. nach einem Formatwechsel (Strang Z: der Server übersetzt Änderungen vom alten Stand). Liefert, ob nichts
   * mehr aussteht.
   */
  async drain(ms = 8000): Promise<boolean> {
    const until = Date.now() + ms;
    if (this.timer) { clearTimeout(this.timer); this.timer = undefined; }
    void this.send(true);
    while (this.pending && !this.blocked && !this.closed && Date.now() < until) {
      if (this.timer) { clearTimeout(this.timer); this.timer = undefined; }
      // nach einem Fehler sendet der Wiederholungs-Timer (kein eigener Zyklus je Durchlauf)
      if (!this.round && this.hasOutbox()) void this.send();
      await new Promise((res) => setTimeout(res, 50));
    }
    return !this.pending;
  }

  destroy() {
    this.closed = true;
    if (this.idleTimer) clearInterval(this.idleTimer);
    setMissingNodeSource(this.ydoc, undefined);
    if (this.timer) clearTimeout(this.timer);
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.mirror?.destroy();
    this.undo.destroy();
    this.bridge?.destroy();
    for (const d of this.docs.values()) d.destroy();
    this.ydoc.destroy();
  }
}

/** Enthält das Doc alle Einträge des Zustandsvektors (Base64, vom Server)? */
function coversStateVector(doc: Y.Doc, sv: string): boolean {
  try {
    const mine = Y.decodeStateVector(Y.encodeStateVector(doc));
    for (const [client, clock] of Y.decodeStateVector(decodeUpdate(sv))) if ((mine.get(client) ?? 0) < clock) return false;
    return true;
  } catch { return false; }
}

/** Bytes mit gzip packen (Browser-CompressionStream); ohne Unterstützung undefined */
async function gzipBytes(data: Uint8Array): Promise<ArrayBuffer | undefined> {
  if (typeof CompressionStream === "undefined") return undefined;
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Response(stream).arrayBuffer();
}
