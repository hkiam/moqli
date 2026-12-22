/**
 * Hinweis statt stillem Hängen (docs/19, Phase 6, Strang AB): Erkennt, wenn Anfragen keine Antwort bekommen, weil der
 * Browser auf eine freie Verbindung zum Server wartet (über HTTP/1.1 höchstens 6 je Server; offene Moqli-Tabs halten
 * Dauerverbindungen).
 *
 * Gezählt wird die Zeit bis zu den **Antwort-Headern** (`fetch` löst dann auf), nicht bis zum Ende der Übertragung:
 * Eine große Datei, deren Daten schon fließen, gilt nicht als hängend. Wartet eine Anfrage länger als `thresholdMs`
 * auf ihre Header, prüft eine kleine Probe-Anfrage (`/api/health`), ob der Server überhaupt erreichbar ist: Antwortet
 * sie rasch, rechnet der Server nur lange (z. B. erstes Aufbereiten einer großen Datei) – kein Hinweis. Bleibt auch die
 * Probe ohne Antwort, wartet der Browser auf eine Verbindung – dann meldet `onChange(true)` den Hinweis.
 *
 * Strang AH: Auch Übertragungen, deren Rumpf die App selbst liest (Seiten-Abschnitte im Sync-Worker, Bilder, Lade-Worker),
 * melden sich hier an (`transfer`) – mit Ende des Rumpfs. Hält der Tab selbst mehrere Verbindungen mit fließenden Daten
 * (`streaming() >= OWN_BUSY`, z. B. viele Bilder über eine langsame Leitung), wartet die hängende Anfrage auf **eigene**
 * Übertragungen und nicht auf andere Tabs – dann kein Hinweis, auch wenn die Probe hinter ihnen ansteht.
 */

/** Übertragung mit eigenem Rumpf: `headers()` bei Antwort-Headern, `done()` am Ende (Rumpf gelesen, Fehler, Abbruch) */
export interface Transfer { headers(): void; done(): void }

export interface LoadWatch {
  /** Anfrage beginnt; die Rückgabe meldet „Antwort da“ (Header, Fehler oder Abbruch) */
  begin(label: string): () => void;
  /** Übertragung beginnt, deren Rumpf die App selbst liest: zählt bis `done()` als eigene Verbindung mit fließenden Daten */
  transfer(label: string): Transfer;
  /** Beginn der ältesten Anfrage ohne Antwort */
  oldest(): { label: string; start: number } | undefined;
  /** eigene Übertragungen mit Antwort-Headern, deren Rumpf noch läuft (belegen je eine Verbindung) */
  streaming(): number;
}

export function createLoadWatch(now: () => number = () => performance.now()): LoadWatch {
  let next = 0;
  const pending = new Map<number, { label: string; start: number }>();
  const flowing = new Set<number>();
  return {
    begin(label) {
      const id = ++next;
      pending.set(id, { label, start: now() });
      return () => { pending.delete(id); };
    },
    transfer(label) {
      const id = ++next;
      pending.set(id, { label, start: now() });
      let ended = false;
      return {
        headers() { if (ended || !pending.delete(id)) return; flowing.add(id); },
        done() { ended = true; pending.delete(id); flowing.delete(id); },
      };
    },
    oldest() {
      let o: { label: string; start: number } | undefined;
      for (const p of pending.values()) if (!o || p.start < o.start) o = p;
      return o;
    },
    streaming: () => flowing.size,
  };
}

/** Anfragen der App (api.ts, Lade-Worker, Sync-Worker, Bilder, Live-Start) */
export const loads = createLoadWatch();

/** `fetch` mit Zeitmessung bis zu den Antwort-Headern */
export async function watchedFetch(input: string, init?: RequestInit): Promise<Response> {
  const done = loads.begin(input.split("?")[0]!);
  try { return await fetch(input, init); } finally { done(); }
}

/**
 * Bytes holen (Bilder) mit Zeitmessung: Wartezeit bis zu den Headern, danach zählt die Übertragung bis zum Ende des
 * Rumpfs als eigene belegte Verbindung. `undefined` bei HTTP-Fehlern; Netzfehler werfen wie `fetch`.
 */
export async function watchedBytes(input: string, init?: RequestInit, watch: LoadWatch = loads): Promise<Uint8Array | undefined> {
  const t = watch.transfer(input.split("?")[0]!);
  try {
    const res = await fetch(input, init);
    t.headers();
    if (!res.ok) { await res.body?.cancel().catch(() => {}); return undefined; }
    return new Uint8Array(await res.arrayBuffer());
  } finally { t.done(); }
}

export const STALL_MS = 8000;
export const PROBE_TIMEOUT_MS = 4000;
/**
 * Ab so vielen eigenen Übertragungen mit fließenden Daten belegt der Tab die Verbindungen selbst (über HTTP/1.1 höchstens
 * 6 je Server, eine davon hält der Live-Strom): Warten andere Anfragen, liegt es an der eigenen Last (z. B. viele Bilder
 * über eine langsame Leitung), nicht an anderen Tabs. Halten andere Tabs fast alle Verbindungen, bleibt dem Tab
 * höchstens eine.
 */
export const OWN_BUSY = 2;

export interface StallWatchOptions {
  loads: LoadWatch;
  /** Probe-Anfrage; löst auf, sobald der Server antwortet (Header genügen) */
  probe(signal: AbortSignal): Promise<unknown>;
  onChange(stalled: boolean): void;
  thresholdMs?: number;
  probeTimeoutMs?: number;
  now?: () => number;
  setTimeout?: (f: () => void, ms: number) => unknown;
  clearTimeout?: (h: unknown) => void;
}

/**
 * Prüft bei jedem `tick` (z. B. sekündlich): Wartet eine Anfrage zu lange auf Antwort, startet eine Probe; deren
 * Ergebnis gilt, bis die wartende Anfrage antwortet oder eine neue zu lange wartet.
 */
export function createStallWatch(o: StallWatchOptions) {
  const threshold = o.thresholdMs ?? STALL_MS;
  const probeTimeout = o.probeTimeoutMs ?? PROBE_TIMEOUT_MS;
  const now = o.now ?? (() => performance.now());
  const later = o.setTimeout ?? ((f, ms) => setTimeout(f, ms));
  const cancel = o.clearTimeout ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
  let stalled = false;
  let probing: AbortController | undefined;
  /** Probe galt für Anfragen, die vor diesem Zeitpunkt begannen; danach erst wieder nach `threshold` prüfen */
  let probedAt = -Infinity;
  let disposed = false;

  const set = (v: boolean) => { if (v !== stalled) { stalled = v; o.onChange(v); } };

  const runProbe = () => {
    const ac = new AbortController();
    probing = ac;
    let settled = false;
    const finish = (reachable: boolean) => {
      if (settled) return;
      settled = true;
      cancel(timer);
      ac.abort();
      if (probing === ac) probing = undefined;
      if (disposed) return;
      probedAt = now();
      // nur melden, wenn noch immer eine Anfrage zu lange wartet – und nicht hinter eigenen Übertragungen (Strang AH)
      const old = o.loads.oldest();
      set(!reachable && !!old && now() - old.start >= threshold && o.loads.streaming() < OWN_BUSY);
    };
    const timer = later(() => finish(false), probeTimeout);
    // Fehler der Probe (z. B. offline) ist kein Warten auf eine Verbindung – dann kein Hinweis auf zu viele Tabs
    o.probe(ac.signal).then(() => finish(true), () => finish(true));
  };

  return {
    tick() {
      if (disposed) return;
      const old = o.loads.oldest();
      if (!old || now() - old.start < threshold) { set(false); return; }
      if (probing) return;
      // eine Probe je Wartezeit `threshold` – solange es hängt, regelmäßig nachsehen, ob es sich gelöst hat
      if (now() - probedAt >= threshold) runProbe();
    },
    get stalled() { return stalled; },
    dispose() { disposed = true; probing?.abort(); },
  };
}

/** Probe im Browser: kleinste Anfrage an den Server, ohne Zwischenspeicher */
export const healthProbe = (signal: AbortSignal) => fetch("/api/health", { cache: "no-store", signal });

/**
 * Text des Hinweises (Review 28.11.2026): Ob andere Tabs oder ein ausgelasteter Server die Verbindungen belegen, lässt
 * sich im Browser nicht sicher unterscheiden – deshalb vorsichtig formuliert, mit nächstem Schritt. Die Zahl offener
 * Moqli-Tabs (tabcensus.ts) nennt der Text, wenn sie bekannt ist; `unsaved`: eigene Änderungen sind noch nicht beim
 * Server (dann nicht neu laden, sondern erneut senden).
 */
export function connectionHintText(tabs: { others: number; withFiles: number } | undefined, unsaved: boolean): { title: string; body: string; tabs?: string; unsaved?: string; button: string } {
  const n = tabs?.others ?? 0;
  const files = !tabs?.withFiles ? "" : tabs.withFiles === n ? (n === 1 ? ", mit geöffneter Datei" : ", alle mit geöffneter Datei") : `, ${tabs.withFiles} davon mit geöffneter Datei`;
  const tabText = !tabs ? undefined
    : n === 0 ? "In diesem Browser ist gerade kein weiterer Moqli-Tab offen – vermutlich ist der Server ausgelastet."
    : `In diesem Browser ${n === 1 ? "ist gerade 1 weiterer Moqli-Tab" : `sind gerade ${n} weitere Moqli-Tabs`} offen${files}.`;
  return {
    title: "Das Laden wartet auf eine freie Verbindung",
    body: "Der Server ist ausgelastet, oder es sind viele Moqli-Tabs mit geöffneten Dateien offen. Andere Moqli-Tabs schließen oder kurz warten – das Laden geht dann von selbst weiter.",
    ...(tabText ? { tabs: tabText } : {}),
    ...(unsaved ? { unsaved: "Deine letzten Änderungen sind noch nicht gespeichert. Sie werden gesendet, sobald eine Verbindung frei ist – bitte die Seite nicht neu laden." } : {}),
    button: unsaved ? "Erneut senden" : "Erneut versuchen",
  };
}

/**
 * „Erneut versuchen“ im Hinweis: Neu laden nur ohne ausstehende Änderungen – sonst gingen sie verloren; dann erneut
 * senden (Review 28.11.2026). Zum Zeitpunkt des Klicks entscheiden, nicht beim Zeichnen.
 */
export function retryChoice(unsaved: boolean): "reload" | "send" { return unsaved ? "send" : "reload"; }

/**
 * Schutz beim Verlassen bzw. Neuladen der Seite (`beforeunload`), solange eigene Änderungen nicht beim Server sind: Der
 * Browser fragt dann nach. Liefert den Handler.
 */
export function unloadGuard(unsaved: () => boolean): (e: { preventDefault(): void; returnValue?: unknown }) => void {
  return (e) => {
    if (!unsaved()) return;
    e.preventDefault();
    // ältere Browser verlangen einen Rückgabewert
    e.returnValue = "";
  };
}
