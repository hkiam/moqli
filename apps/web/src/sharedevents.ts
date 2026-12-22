/**
 * Eine Dauerverbindung für alle Tabs desselben Ursprungs (docs/19, Phase 6, Strang AB).
 *
 * Über HTTP/1.1 erlaubt der Browser je Server nur 6 Verbindungen. Hält jeder Tab seine eigene SSE-Verbindung (z. B.
 * die Glocke `/api/me/events`), reichen wenige offene Tabs, und ein neu geöffnetes Dokument wartet endlos auf eine
 * freie Verbindung. Deshalb hält nur **ein** Tab die Verbindung (Wahl über Web Locks: wer das exklusive Schloss hat,
 * führt; das Schloss bleibt gehalten, solange der Tab lebt) und verteilt die Ereignisse über `BroadcastChannel`; die
 * anderen Tabs hören nur den Kanal ab. Schließt der führende Tab, gibt der Browser das Schloss frei und der nächste
 * wartende Tab übernimmt. Ohne Web Locks oder `BroadcastChannel` öffnet jeder Tab wie bisher seine eigene Verbindung.
 *
 * `onResync` meldet, wann Ereignisse verpasst sein können und der Aufrufer seinen Stand neu laden sollte: nach einem
 * Wiederverbinden (zweites „hello“), nach einer Übernahme der Führung und bei einem „hello“ eines anderen (neuen bzw.
 * wiederverbundenen) führenden Tabs.
 *
 * Eingefrorene Tabs (Strang AH): Friert der Browser einen Tab ein (Ereignis `freeze`, z. B. Hintergrund-Tab mit
 * Energiesparen oder auf Mobilgeräten), gibt er Schloss und Verbindung ab bzw. verlässt die Warteschlange – ein
 * eingefrorener führender Tab hielte sonst das Schloss, ohne Ereignisse zu verteilen, und ein eingefrorener wartender Tab
 * bekäme die Führung, ohne sie ausüben zu können. Beim Fortsetzen (`resume`) bewirbt er sich neu und lädt seinen Stand
 * neu (verpasste Ereignisse).
 */

/** Ausschnitt aus `navigator.locks` */
export interface LockManagerLike {
  request(name: string, options: { ifAvailable?: boolean; signal?: AbortSignal }, cb: (lock: unknown) => Promise<unknown> | unknown): Promise<unknown>;
}
/** Ausschnitt aus `BroadcastChannel` */
export interface ChannelLike {
  postMessage(m: unknown): void;
  close(): void;
  onmessage: ((e: { data: unknown }) => void) | null;
}
/** Ausschnitt aus `EventSource` */
export interface SourceLike {
  addEventListener(type: string, listener: (e: { data: string }) => void): void;
  close(): void;
  /** Ereignisse einer schon laufenden Verbindung (createRelayFeed): jedes „hello“ heißt „neu laden“ */
  relayed?: boolean;
  /**
   * Meldet, dass die Quelle endgültig nichts mehr liefert (Review 28.11.: Live-Strom der Datei beendet bzw. eigene
   * Verbindung vom Server abgewiesen, `readyState` CLOSED) – der Tab gibt dann die Führung ab und bewirbt sich neu
   */
  onEnd?(cb: () => void): void;
}
/** Lebenszyklus der Seite (Page Lifecycle API: `freeze`/`resume` am Dokument) */
export interface LifecycleLike {
  onFreeze(cb: () => void): () => void;
  onResume(cb: () => void): () => void;
}
export interface SharedEventsEnv {
  locks?: LockManagerLike | undefined;
  channel?: ((name: string) => ChannelLike) | undefined;
  source: (url: string) => SourceLike;
  lifecycle?: LifecycleLike | undefined;
}

export type SharedRole = "leader" | "follower" | "alone";

export interface SharedEventsOptions {
  url: string;
  /** Name von Schloss und Kanal (z. B. je Person), damit sich nur passende Tabs zusammentun */
  key: string;
  /** Ereignisnamen der SSE-Verbindung; „hello“ zählt für `onResync` */
  events: string[];
  onEvent(type: string, data: string): void;
  onResync(): void;
  /** Rolle dieses Tabs (für Tests und Messpunkte) */
  onRole?(role: SharedRole): void;
  env: SharedEventsEnv;
}

interface Relay { t: string; d: string }
const isRelay = (m: unknown): m is Relay => !!m && typeof (m as Relay).t === "string" && typeof (m as Relay).d === "string";

/** Startet die geteilte Verbindung; die Rückgabe beendet sie (Schloss frei, Kanal zu) */
export function startSharedEvents(o: SharedEventsOptions): () => void {
  const { env } = o;
  let stopped = false;
  let source: SourceLike | undefined;
  let channel: ChannelLike | undefined;
  let release: (() => void) | undefined;
  const abort = typeof AbortController !== "undefined" ? new AbortController() : undefined;
  /** laufende Bewerbung um die Führung (Warteschlange bzw. gehaltenes Schloss); beim Einfrieren beendet */
  let campaign: AbortController | undefined;
  let frozen = false;

  /** endgültig beendete Quellen in Folge (wachsender Abstand bis zur nächsten Bewerbung); ein „hello“ setzt zurück */
  let ended = 0;
  /** Verbindung halten, bis `stop` bzw. Einfrieren – bei Führung gehört das Schloss so lange diesem Tab */
  const lead = (role: SharedRole, tookOver: boolean) => new Promise<void>((resolve) => {
    if (stopped || frozen) { resolve(); return; }
    release = resolve;
    o.onRole?.(role);
    const es = env.source(o.url);
    source = es;
    // weitergereicht: das erste „hello“ kann schon vorbei sein – lieber einmal zu oft neu laden als eine Lücke lassen
    let seen = !!es.relayed;
    for (const t of o.events) {
      es.addEventListener(t, (m) => {
        if (stopped) return;
        o.onEvent(t, m.data);
        channel?.postMessage({ t, d: m.data } satisfies Relay);
        if (t === "hello") { ended = 0; if (seen || tookOver) o.onResync(); seen = true; }
      });
    }
    // Quelle endgültig zu (Review 28.11.): Führung abgeben – sonst verstummte die Glocke in allen Tabs – und neu bewerben;
    // ein anderer Tab übernimmt, bzw. dieser Tab führt wieder, dann mit einer anderen (eigenen) Verbindung
    es.onEnd?.(() => {
      if (stopped || source !== es) return;
      resign();
      const wait = ended++ ? Math.min(60_000, 1000 * 2 ** ended) : 0;
      setTimeout(() => { if (!stopped && !frozen && !source && !campaign) rejoin(); }, wait);
    });
  });
  /** erneut bewerben (nach dem Ende der Quelle) */
  let rejoin = () => { void lead("alone", true); };

  /** Verbindung schließen und Schloss freigeben (bzw. Warteschlange verlassen) */
  const resign = () => {
    campaign?.abort();
    campaign = undefined;
    source?.close();
    source = undefined;
    const r = release;
    release = undefined;
    r?.();
  };
  let offLifecycle: (() => void)[] = [];
  const stop = () => {
    if (stopped) return;
    stopped = true;
    abort?.abort();
    resign();
    for (const off of offLifecycle) off();
    offLifecycle = [];
    if (channel) { channel.onmessage = null; channel.close(); }
  };

  const locks = env.locks;
  // erst nach den übrigen Effekten verbinden (der Live-Strom des Editors meldet sich dort ggf. als Quelle an)
  if (!locks || !env.channel || !abort) { queueMicrotask(() => void lead("alone", false)); return stop; }

  channel = env.channel(`moqli-events:${o.key}`);
  channel.onmessage = (e) => {
    // der führende Tab hat die Ereignisse selbst (eigene Nachrichten kommen ohnehin nicht zurück)
    if (stopped || source || !isRelay(e.data)) return;
    o.onEvent(e.data.t, e.data.d);
    if (e.data.t === "hello") o.onResync();
  };
  const name = `moqli-events:${o.key}`;
  /** um die Führung bewerben; `resumed`: nach dem Einfrieren (verpasste Ereignisse – Stand neu laden) */
  const run = (resumed: boolean) => {
    const c = new AbortController();
    campaign = c;
    let wait = false;
    // erst ohne Warten versuchen: so weiß der Tab, ob er sofort führt oder später übernimmt
    locks.request(name, { ifAvailable: true }, async (lock) => {
      if (!lock) { wait = true; return; }
      if (!c.signal.aborted) await lead("leader", resumed);
    }).then(() => {
      if (!wait || stopped || c.signal.aborted) return;
      o.onRole?.("follower");
      if (resumed) o.onResync();
      return locks.request(name, { signal: c.signal }, () => (c.signal.aborted ? undefined : lead("leader", true)));
    }).catch(() => { /* abgebrochen (Tab schließt, Komponente weg bzw. eingefroren) */ });
  };
  rejoin = () => run(true);
  run(false);
  if (env.lifecycle) {
    offLifecycle = [
      env.lifecycle.onFreeze(() => { if (stopped || frozen) return; frozen = true; resign(); }),
      env.lifecycle.onResume(() => { if (stopped || !frozen) return; frozen = false; run(true); }),
    ];
  }
  return stop;
}

/** Wartezeit auf das erste „hello“ eines eben geöffneten Live-Stroms, bevor der Tab eine eigene Verbindung öffnet (ms) */
export const RELAY_WAIT_MS = 5000;

/**
 * Ereignisse aus einer Verbindung, die der Tab ohnehin offen hat (Live-Strom der Datei im Editor, `?bell=1`), als
 * Quelle für `startSharedEvents`: Führt ein Editor-Tab, braucht er so keine zweite Dauerverbindung. `attach` meldet
 * eine solche Verbindung an, `open()` des Rückgabewerts „Verbindung steht“ (erstes `bell.hello`), `detach()` ihr Ende;
 * `emit` reicht ihre Ereignisse weiter.
 *
 * Review 28.11.: Verfügbar ist der Strom erst ab dem ersten „hello“ (vorher kann er hängen bzw. abgewiesen werden).
 * Endet er (Tab schließt die Datei, Server weist ab), melden die weitergereichten Quellen das (`onEnd`) – der führende Tab
 * gibt die Führung ab, statt die Glocke für alle Tabs verstummen zu lassen.
 */
export function createRelayFeed() {
  const listeners = new Set<(type: string, data: string) => void>();
  const ends = new Set<() => void>();
  const waiters = new Set<() => void>();
  let attached = 0;
  let open = 0;
  const changed = () => {
    for (const w of [...waiters]) w();
    if (!open) for (const e of [...ends]) e();
  };
  const feed = {
    attach(): { open(): void; detach(): void } {
      attached++;
      let isOpen = false, done = false;
      return {
        open() { if (done || isOpen) return; isOpen = true; open++; changed(); },
        detach() {
          if (done) return;
          done = true;
          attached--;
          if (isOpen) { isOpen = false; open--; }
          changed();
        },
      };
    },
    emit(type: string, data: string) { for (const l of listeners) l(type, data); },
    /** ein angemeldeter Strom steht (hat „hello“ geschickt) */
    get available() { return open > 0; },
    /** ein angemeldeter Strom verbindet noch */
    get pending() { return open === 0 && attached > 0; },
    source(): SourceLike {
      const byType = new Map<string, ((e: { data: string }) => void)[]>();
      const l = (type: string, data: string) => { for (const f of byType.get(type) ?? []) f({ data }); };
      listeners.add(l);
      let end: (() => void) | undefined;
      return {
        relayed: true,
        addEventListener: (type, f) => byType.set(type, [...(byType.get(type) ?? []), f]),
        close: () => { listeners.delete(l); if (end) ends.delete(end); },
        onEnd: (cb) => {
          end = () => { ends.delete(end!); listeners.delete(l); cb(); };
          ends.add(end);
        },
      };
    },
    /**
     * Quelle für die Führung: der stehende Strom, sonst – verbindet er noch – nach seinem ersten „hello“ (höchstens
     * `waitMs`), sonst `own()` (eigene Verbindung)
     */
    pick(own: () => SourceLike, waitMs = RELAY_WAIT_MS, later: (f: () => void, ms: number) => unknown = setTimeout, cancel: (h: unknown) => void = (h) => clearTimeout(h as ReturnType<typeof setTimeout>)): SourceLike {
      if (feed.available) return feed.source();
      if (!feed.pending) return own();
      // Strom verbindet noch: Zuhörer sammeln, dann an die gewählte Quelle hängen
      const pendingListeners: [string, (e: { data: string }) => void][] = [];
      const endCbs: (() => void)[] = [];
      let inner: SourceLike | undefined;
      let closed = false;
      const choose = () => {
        if (inner || closed) return;
        waiters.delete(check);
        cancel(timer);
        inner = feed.available ? feed.source() : own();
        for (const [t, f] of pendingListeners) inner.addEventListener(t, f);
        for (const cb of endCbs) inner.onEnd?.(cb);
      };
      const check = () => { if (feed.available || !feed.pending) choose(); };
      waiters.add(check);
      const timer = later(choose, waitMs);
      return {
        relayed: true,
        addEventListener: (t, f) => { if (inner) inner.addEventListener(t, f); else pendingListeners.push([t, f]); },
        close: () => { closed = true; waiters.delete(check); cancel(timer); inner?.close(); },
        onEnd: (cb) => { if (inner) inner.onEnd?.(cb); else endCbs.push(cb); },
      };
    },
  };
  return feed;
}

/** Glocken-Ereignisse aus dem Live-Strom der geöffneten Datei (live.ts) */
export const bellFeed = createRelayFeed();

/** eigene SSE-Verbindung; meldet ihr endgültiges Ende (vom Server abgewiesen: `readyState` CLOSED) */
function ownSource(url: string): SourceLike {
  const es = new EventSource(url);
  return {
    addEventListener: (t, f) => es.addEventListener(t, f as unknown as EventListener),
    close: () => es.close(),
    onEnd: (cb) => es.addEventListener("error", () => { if (es.readyState === EventSource.CLOSED) cb(); }),
  };
}

/** Umgebung im Browser; undefined ohne `EventSource` (dann keine Live-Ereignisse) */
export function browserEnv(feed?: ReturnType<typeof createRelayFeed>): SharedEventsEnv | undefined {
  if (typeof EventSource === "undefined") return undefined;
  const nav = typeof navigator !== "undefined" ? (navigator as Navigator & { locks?: LockManagerLike }) : undefined;
  return {
    locks: nav?.locks && typeof nav.locks.request === "function" ? nav.locks : undefined,
    channel: typeof BroadcastChannel !== "undefined" ? (n) => new BroadcastChannel(n) as unknown as ChannelLike : undefined,
    // eingefrorener Tab gibt die Führung ab (Strang AH)
    lifecycle: typeof document !== "undefined" ? {
      onFreeze: (cb) => { document.addEventListener("freeze", cb); return () => document.removeEventListener("freeze", cb); },
      onResume: (cb) => { document.addEventListener("resume", cb); return () => document.removeEventListener("resume", cb); },
    } : undefined,
    // Editor-Tab: Ereignisse aus dem schon offenen Live-Strom statt einer eigenen Verbindung
    source: (url) => (feed ? feed.pick(() => ownSource(url)) : ownSource(url)),
  };
}
