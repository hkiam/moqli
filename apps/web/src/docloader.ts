/**
 * Ladeschicht für Dokumente und Seitenpakete (docs/19, Phase 1.2): Abrufen, Einlesen und Umwandeln laufen im
 * Lade-Worker (docworker.ts); der Hauptthread bekommt das Dokument in Portionen und entpackt die Glyphen Portion für
 * Portion. So bleibt der Tab beim Öffnen großer Dateien bedienbar – keine einzelne Aufgabe dauert lange.
 *
 * Ohne Worker (Tests, jsdom, ältere Umgebungen), nach einem Fehler des Workers oder mit
 * `localStorage["moqli.docworker"] = "0"` lädt `fallback` wie bisher im Hauptthread ("clone": Portionen strukturiert
 * geklont statt als JSON-Text, nur zum Vergleichen). HTTP-Fehler meldet der Worker
 * zurück; `httpError` macht daraus denselben Fehler wie `request` (Abmeldung bei 401, Protokoll).
 *
 * Messpunkte für Leistungstests (`performance.measure`, Präfix „moqli:“): `moqli:dokument-worker …` bzw.
 * `moqli:dokument-hauptthread …` mit Knotenzahl und Zeiten.
 */
import { glyphUnpacker, type MoqliDocument, type Node } from "@moqli/model";
import { loads, type Transfer } from "./loadwatch.ts";

export interface DocRequest { method: "GET" | "POST"; url: string; body?: unknown; cache?: RequestCache }

/** Auftrag an den Worker: Knoten je Portion und Übertragungsart (JSON-Text oder strukturiert geklont) */
export type DocWorkerIn = DocRequest & { id: number; chunk: number; mode: "json" | "clone" };
export type DocWorkerOut =
  | { id: number; t: "headers" }
  | { id: number; t: "http"; status: number; statusText: string; data: { error?: string; code?: string } }
  | { id: number; t: "fail"; name: string; message: string }
  | { id: number; t: "head"; head: Omit<MoqliDocument, "nodes">; total: number }
  | { id: number; t: "nodes"; json: string }
  | { id: number; t: "nodes"; part: MoqliDocument["nodes"] }
  | { id: number; t: "done"; ms: { fetch: number; worker: number } };

/** Knoten je Portion: ≈ 2–4 MB JSON, im Hauptthread deutlich unter 50 ms je Portion */
export const DOC_CHUNK = 2000;

export type HttpErrorHandler = (method: string, url: string, status: number, statusText: string, data: { error?: string; code?: string }) => Error;

interface Pending {
  req: DocRequest;
  resolve: (d: MoqliDocument) => void;
  reject: (e: unknown) => void;
  t0: number;
  /** Wartezeitmessung (loadwatch.ts): Antwort-Header, Ende des Rumpfs (Strang AH) */
  transfer: Transfer;
  head?: Omit<MoqliDocument, "nodes">;
  nodes: Record<string, Node>;
  unpack?: (n: Node) => Node;
  /** Zeit im Hauptthread (Portionen einlesen und entpacken) */
  mainMs: number;
  count: number;
  longest: number;
}

/** Entwicklungsschalter `localStorage["moqli.docworker"]`: "0" = ohne Worker, "clone" = Portionen strukturiert klonen */
function devSetting(): string | null {
  try { return localStorage.getItem("moqli.docworker"); } catch { return null; }
}

/** Worker erlaubt? (Umgebung und Entwicklungsschalter) */
function workerAllowed(): boolean {
  return typeof Worker !== "undefined" && devSetting() !== "0";
}

function measure(name: string, start: number) {
  try { performance.measure(name, { start, end: performance.now() }); } catch { /* ohne User Timing */ }
}

/**
 * Lader mit Worker und Rückfall. `fallback` lädt im Hauptthread (wie bisher `request(…).then(migrateDocument)`),
 * `httpError` übersetzt HTTP-Fehler des Workers. `mode` und `chunk` nur für Messungen und Tests.
 */
export function createDocLoader(o: {
  fallback: (r: DocRequest) => Promise<MoqliDocument>;
  httpError: HttpErrorHandler;
  chunk?: number;
  mode?: "json" | "clone";
}): (r: DocRequest) => Promise<MoqliDocument> {
  let worker: Worker | undefined;
  let broken = false;
  let next = 0;
  const pending = new Map<number, Pending>();

  const onMain = (r: DocRequest) => {
    const t0 = performance.now();
    return o.fallback(r).then((d) => { measure(`moqli:dokument-hauptthread n=${Object.keys(d.nodes).length}`, t0); return d; });
  };

  /** Worker fällt aus (Skript lädt nicht, Absturz): offene Aufträge im Hauptthread wiederholen, ab jetzt ohne Worker */
  const fail = () => {
    broken = true;
    worker?.terminate();
    worker = undefined;
    const open = [...pending.values()];
    pending.clear();
    for (const p of open) { p.transfer.done(); onMain(p.req).then(p.resolve, p.reject); }
  };

  const onMessage = (e: MessageEvent<DocWorkerOut>) => {
    const m = e.data;
    const p = pending.get(m.id);
    if (!p) return;
    const t = performance.now();
    // Rumpf gelesen, sobald der Worker etwas anderes als die Header meldet (Kopf, Fehler, Ende)
    if (m.t === "headers") { p.transfer.headers(); return; }
    p.transfer.done();
    switch (m.t) {
      case "http":
        pending.delete(m.id);
        p.reject(o.httpError(p.req.method, p.req.url, m.status, m.statusText, m.data));
        return;
      case "fail": {
        pending.delete(m.id);
        const err = new Error(m.message);
        err.name = m.name;
        p.reject(err);
        return;
      }
      case "head": {
        p.head = m.head;
        const runs = (m.head as { glyphRuns?: Parameters<typeof glyphUnpacker>[0] }).glyphRuns;
        if (Array.isArray(runs)) p.unpack = glyphUnpacker(runs);
        break;
      }
      case "nodes": {
        const part = "json" in m ? (JSON.parse(m.json) as MoqliDocument["nodes"]) : m.part;
        const unpack = p.unpack;
        for (const id in part) p.nodes[id] = unpack ? unpack(part[id]!) : part[id]!;
        break;
      }
      case "done": {
        pending.delete(m.id);
        if (!p.head) { p.reject(new Error("Dokument unvollständig übertragen")); return; }
        const { glyphRuns: _runs, ...rest } = p.head as Omit<MoqliDocument, "nodes"> & { glyphRuns?: unknown };
        const doc = { ...rest, nodes: p.nodes } as MoqliDocument;
        const ms = performance.now() - t;
        p.mainMs += ms; p.count++; p.longest = Math.max(p.longest, ms);
        measure(`moqli:dokument-worker n=${Object.keys(p.nodes).length} portionen=${p.count} haupt=${Math.round(p.mainMs)}ms längste=${Math.round(p.longest)}ms abruf=${m.ms.fetch}ms worker=${m.ms.worker}ms`, p.t0);
        p.resolve(doc);
        return;
      }
    }
    const ms = performance.now() - t;
    p.mainMs += ms; p.count++; p.longest = Math.max(p.longest, ms);
  };

  return (r) => {
    if (broken || !workerAllowed()) return onMain(r);
    if (!worker) {
      try {
        worker = new Worker(new URL("./docworker.ts", import.meta.url), { type: "module", name: "moqli-dokument" });
      } catch { broken = true; return onMain(r); }
      worker.onmessage = onMessage;
      worker.onerror = (e) => { e.preventDefault?.(); fail(); };
      worker.onmessageerror = () => fail();
    }
    const id = ++next;
    return new Promise<MoqliDocument>((resolve, reject) => {
      pending.set(id, { req: r, resolve, reject, t0: performance.now(), transfer: loads.transfer(r.url.split("?")[0]!), nodes: {}, mainMs: 0, count: 0, longest: 0 });
      worker!.postMessage({ ...r, id, chunk: o.chunk ?? DOC_CHUNK, mode: o.mode ?? (devSetting() === "clone" ? "clone" : "json") } satisfies DocWorkerIn);
    });
  };
}
