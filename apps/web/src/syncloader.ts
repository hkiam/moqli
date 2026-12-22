/**
 * Seiten-Doc in Abschnitten anhängen (docs/19 „Stand Strang AA“).
 *
 * Beim Anhängen einer großen Seite (Strang W) blockierte `Y.applyUpdate` des vollen Stands den Tab ≈ 1,2 s
 * (20k Ebenen, ≈ 64 MB Update). Jetzt holt ein Worker (syncworker.ts) den Stand und zerlegt ihn in Abschnitte von
 * ≈ 1 MB (`sliceUpdate`, wie der Server für ruhende Seiten, Strang G); der Hauptthread wendet sie nacheinander an und
 * gibt zwischendurch ab (≈ 20–40 ms je Abschnitt). Das neue Doc ist bis zum Ende niemandem bekannt, Zwischenstände
 * sieht also keiner. Ohne Worker (Tests, Schalter `localStorage["moqli.abschnitte"]="0"`) bzw. nach einem Fehler des
 * Workers lädt der Aufrufer wie bisher am Stück.
 */
import * as Y from "yjs";
import { loads, type Transfer } from "./loadwatch.ts";

export interface SyncWorkerIn { id: number; url: string; headers: Record<string, string>; maxBytes: number }
export interface SyncWorkerOut { id: number; status: number; baseVersion: number; changed: boolean; chunks: Uint8Array[]; error?: string }
/** Zwischenmeldung: Antwort-Header sind da (Wartezeitmessung, loadwatch.ts) */
export interface SyncWorkerHeaders { id: number; headers: true }

/** Größe eines Abschnitts (Bytes des Updates) */
export const SYNC_CHUNK_BYTES = 1 << 20;
/** erst ab dieser Seitengröße (Ebenen laut Seitenliste) lohnt der Umweg über den Worker */
export const SYNC_SLICED_MIN_NODES = 2000;
/**
 * Höchstdauer eines Auftrags: Antwortet der Worker so lange nicht (z. B. abgestürzt ohne `error`-Ereignis, etwa bei
 * Speichermangel), lädt der Aufrufer am Stück, statt dass das Anhängen still hängt. Großzügig – 20k Ebenen dauern ≈ 1–3 s.
 */
export const SYNC_WORKER_TIMEOUT_MS = 90_000;

/** Messwerte für E2E (`window.__moqliLive.stats.sliced`) */
export interface SlicedStats { docId: string; chunks: number; applyMs: number; longestMs: number }

function allowed(): boolean {
  if (typeof Worker === "undefined") return false;
  try { return globalThis.localStorage?.getItem("moqli.abschnitte") !== "0"; } catch { return true; }
}

/**
 * Knoten einer großen angesehenen Seite in Portionen ins Arbeits-Doc übernehmen (`PageDocBridge.addPageSliced`,
 * Strang AD)? Schalter `localStorage["moqli.portionen"]="0"` (am Stück wie bisher).
 */
export function slicedAttachAllowed(): boolean {
  try { return globalThis.localStorage?.getItem("moqli.portionen") !== "0"; } catch { return true; }
}

let worker: Worker | undefined;
let broken = false;
let seq = 0;
const waiting = new Map<number, { resolve: (r: SyncWorkerOut | undefined) => void; timer: ReturnType<typeof setTimeout>; transfer: Transfer }>();

/** Auftrag beenden (Antwort, Fehler, Zeitlimit) – jeder nur einmal */
function settle(id: number, r: SyncWorkerOut | undefined) {
  const w = waiting.get(id);
  if (!w) return;
  waiting.delete(id);
  clearTimeout(w.timer);
  w.transfer.done();
  w.resolve(r);
}

/** Worker unbrauchbar: offene Aufträge laden am Stück, ab jetzt ohne Worker */
function breakWorker() {
  broken = true;
  worker?.terminate();
  worker = undefined;
  for (const id of [...waiting.keys()]) settle(id, undefined);
}

function getWorker(): Worker | undefined {
  if (broken || !allowed()) return undefined;
  if (worker) return worker;
  try {
    worker = new Worker(new URL("./syncworker.ts", import.meta.url), { type: "module", name: "moqli-abschnitte" });
  } catch { broken = true; return undefined; }
  worker.onmessage = (e: MessageEvent<SyncWorkerOut | SyncWorkerHeaders>) => {
    const m = e.data;
    if ("headers" in m) { waiting.get(m.id)?.transfer.headers(); return; }
    settle(m.id, m.error ? undefined : m);
  };
  // Worker fällt aus bzw. eine Antwort ließ sich nicht übertragen (ohne Auftragsnummer)
  worker.onerror = breakWorker;
  worker.onmessageerror = breakWorker;
  return worker;
}

/**
 * Vollen Stand eines Docs über den Worker holen, in Abschnitten; `undefined` ohne Worker bzw. bei einem Fehler des
 * Workers (dann lädt der Aufrufer am Stück). HTTP-Fehler kommen mit `status` und ohne Abschnitte zurück.
 */
export function fetchSliced(url: string, headers: Record<string, string>): Promise<SyncWorkerOut | undefined> {
  const w = getWorker();
  if (!w) return Promise.resolve(undefined);
  const id = ++seq;
  return new Promise((resolve) => {
    // keine Antwort in der Zeit: Worker gilt als ausgefallen (eine späte Antwort wird ignoriert)
    // Wartezeit bis zu den Antwort-Headern zählt für den Hinweis „wartet auf eine freie Verbindung“ (Strang AH)
    waiting.set(id, { resolve, timer: setTimeout(breakWorker, SYNC_WORKER_TIMEOUT_MS), transfer: loads.transfer(url.split("?")[0]!) });
    w.postMessage({ id, url: new URL(url, location.href).href, headers, maxBytes: SYNC_CHUNK_BYTES } satisfies SyncWorkerIn);
  });
}

/** Abgabe an die Ereignisschleife (Eingaben und Zeichnen kommen dazwischen) */
export function yieldToMain(): Promise<void> {
  const s = (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler;
  if (s?.yield) return s.yield();
  return new Promise((r) => { const ch = new MessageChannel(); ch.port1.onmessage = () => { ch.port1.close(); r(); }; ch.port2.postMessage(0); });
}

/** Abschnitte nacheinander anwenden, zwischen den Abschnitten abgeben (nach höchstens ≈ `sliceMs`) */
export async function applyChunks(doc: Y.Doc, chunks: Uint8Array[], origin: unknown, sliceMs = 30): Promise<{ applyMs: number; longestMs: number }> {
  let applyMs = 0, longestMs = 0, t = performance.now();
  for (let i = 0; i < chunks.length; i++) {
    const a = performance.now();
    Y.applyUpdate(doc, chunks[i]!, origin);
    const ms = performance.now() - a;
    applyMs += ms;
    longestMs = Math.max(longestMs, ms);
    chunks[i] = new Uint8Array(0);
    if (i < chunks.length - 1 && performance.now() - t > sliceMs) { await yieldToMain(); t = performance.now(); }
  }
  return { applyMs: Math.round(applyMs), longestMs: Math.round(longestMs) };
}
