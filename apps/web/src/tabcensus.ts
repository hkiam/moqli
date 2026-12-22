/**
 * Offene Moqli-Tabs dieses Browsers zählen (Review 28.11.2026, Verbindungshinweis): Jeder Tab antwortet auf eine Frage
 * über einen `BroadcastChannel` (wie die Glocke, sharedevents.ts) und sagt dabei, ob er eine Datei geöffnet hat (Editor
 * mit Live-Strom: hält eine eigene Dauerverbindung). Der Hinweis „Das Laden wartet auf eine freie Verbindung“ nennt so
 * die Zahl, statt nur zu vermuten. Ohne `BroadcastChannel` bleibt die Zahl unbekannt.
 */
import type { ChannelLike } from "./sharedevents.ts";

const CHANNEL = "moqli-tabs";
interface Ask { t: "ask"; id: string; from: string }
interface Answer { t: "answer"; id: string; file: boolean }

export interface TabCount { others: number; withFiles: number }

/** Kennung dieses Tabs: Fragen und Antworten laufen über zwei Kanäle im selben Tab – die eigene Antwort zählt nicht */
const TAB = Math.random().toString(36).slice(2);

/** geöffnete Dateien dieses Tabs (live.ts meldet seinen Live-Strom an) */
let openFiles = 0;
/** Datei mit Live-Strom geöffnet; die Rückgabe meldet sie wieder ab */
export function markFileOpen(): () => void {
  openFiles++;
  let done = false;
  return () => { if (!done) { done = true; openFiles--; } };
}

const browserChannel = (): ChannelLike | undefined =>
  typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(CHANNEL) as unknown as ChannelLike : undefined;

/** Auf Fragen anderer Tabs antworten (einmal je Tab starten); die Rückgabe beendet das */
export function answerTabCensus(channel: (() => ChannelLike | undefined) = browserChannel, hasFile: () => boolean = () => openFiles > 0, tab = TAB): () => void {
  const ch = channel();
  if (!ch) return () => {};
  ch.onmessage = (e) => {
    const m = e.data as Ask;
    if (m && m.t === "ask" && typeof m.id === "string" && m.from !== tab) ch.postMessage({ t: "answer", id: m.id, file: hasFile() } satisfies Answer);
  };
  return () => { ch.onmessage = null; ch.close(); };
}

/** Andere offene Moqli-Tabs zählen (Antworten innerhalb von `ms`); undefined ohne `BroadcastChannel` */
export function countTabs(ms = 400, channel: (() => ChannelLike | undefined) = browserChannel, tab = TAB): Promise<TabCount | undefined> {
  const ch = channel();
  if (!ch) return Promise.resolve(undefined);
  const id = Math.random().toString(36).slice(2);
  const out: TabCount = { others: 0, withFiles: 0 };
  ch.onmessage = (e) => {
    const m = e.data as Answer;
    if (!m || m.t !== "answer" || m.id !== id) return;
    out.others++;
    if (m.file) out.withFiles++;
  };
  ch.postMessage({ t: "ask", id, from: tab } satisfies Ask);
  return new Promise((resolve) => setTimeout(() => { ch.onmessage = null; ch.close(); resolve(out); }, ms));
}
