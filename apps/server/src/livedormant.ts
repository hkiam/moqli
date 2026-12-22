/**
 * Ruhende Seiten-Docs (ADR 0007 Option G, docs/19 Phase 5, Strang G): Seiten, an denen gerade niemand arbeitet, hält
 * der Server nicht als Y.Doc im Heap (Bibliotheksseite 100k ≈ 0,9 GB), sondern nur ihren Zustandsvektor und das Ende
 * des Abgleichs (Löschmenge). Der kodierte Stand selbst liegt als Basisstand in der Ablage
 * (`files/<id>/live/page-….yjs.gz`); hatte die Seite beim Einschlafen noch ausstehende Updates, verschmilzt ein
 * Worker Basisstand und Updates (`Y.mergeUpdates`) zum neuen Basisstand, danach gibt es keine ausstehenden mehr.
 *
 * Abgleich-Anfragen (`GET /sync/page:…`) beantwortet der Server aus dieser Form ohne Y.Doc:
 *   - leerer Zustandsvektor (Seite neu öffnen): der gepackte Basisstand, so wie er abgelegt ist;
 *   - Zustandsvektor des Clients ist mindestens so weit wie der eigene (Wiederverbinden ohne Neues): nur die Löschmenge;
 *   - sonst `Y.diffUpdate` über den Basisstand (im Worker).
 * Jeder Schreibzugriff baut das Y.Doc über `LiveDocs.pageEntry` wieder auf – große Stände in Abschnitten
 * (updatechunks.ts), vorbereitet im Worker. Geschrieben wird nie in die ruhende Form.
 *
 * Alles, was bei großen Seiten Sekunden kostet (Entpacken, Verschmelzen, Packen, Diff, Zerlegen), läuft über
 * `DormantWorkers` in einem Worker-Thread (Server) bzw. im Hauptthread (Tests, Rückfall); der Hauptthread wendet nur
 * Abschnitte von ≈ 1 MB an.
 */
import { Worker } from "node:worker_threads";
import { gunzipSync, gzipSync } from "node:zlib";
import { isCompactDoc, Y } from "@moqli/model";
import type { DocEntry } from "./livepaged.ts";
import { buildSnapshot } from "./livesnapshot.ts";
import { sliceUpdate } from "./updatechunks.ts";

/** Ruhezeit, nach der ein Seiten-Doc ohne Zugriff ruht (Sekunden, MOQLI_PAGE_IDLE_S; 0 = nie) */
export const PAGE_IDLE_S_DEFAULT = 60;

/** Ruhendes Seiten-Doc: so viel wie nötig, um Abgleich-Anfragen ohne Y.Doc zu beantworten */
export interface DormantDoc {
  /** Zustandsvektor des Stands */
  sv: Uint8Array;
  /** Antwort für Clients, die alle Einträge schon haben: kein Struct, nur die Löschmenge (bei Bedarf berechnet) */
  tail?: Uint8Array | undefined;
  /** gepackter ganzer Stand, gemerkt bis zum Speicherdruck (sonst aus der Ablage gelesen) */
  gz?: Uint8Array | undefined;
  /** Länge des ungepackten Stands (für die Entscheidung „gepackt senden“ und die Speicherschätzung beim Aufwachen) */
  size: number;
  /** Seiten-Doc im kompakten Knotenformat (ältere Clients bekommen es nicht) */
  compact: boolean;
  lastUse: number;
  /** Basisstand + ausstehende Updates werden gerade im Worker verschmolzen; danach steht der Stand in `gz` */
  merging?: Promise<void> | undefined;
  /** verdichteter Stand noch nicht abgelegt: `gz` ist die einzige Kopie (nicht freigeben) */
  unsaved?: boolean;
  /** Verdichten gescheitert: ruhende Form unbrauchbar, Seite wie bisher laden */
  broken?: boolean;
  /** Zyklen des Stands schon geprüft (beim Aufwachen keine volle Prüfung der Seite nötig) */
  checked?: boolean;
}

/** Geschätzter Heap eines ruhenden Eintrags: gemerkte Bytes (kein Y.Doc) */
export function dormantBytes(d: DormantDoc): number {
  return d.sv.length + (d.tail?.length ?? 0) + (d.gz?.length ?? 0) + 64;
}

/**
 * Ein geladenes Seiten-Doc zur Ruhe legen: nur der Zustandsvektor (billig). Die Löschmenge entsteht später im Worker
 * (beim Verdichten bzw. bei der ersten Anfrage) – im Hauptthread durchliefe sie alle Structs der Seite und stieße bei
 * 1 GB Heap die Speicherbereinigung an (Strang G: 0,2–0,3 s). Mit ausstehenden Updates muss der Aufrufer den Stand
 * verschmelzen lassen (`merging`).
 */
export function freezeEntry(e: DocEntry, now = Date.now()): DormantDoc {
  const sv = Y.encodeStateVector(e.ydoc);
  const gz = e.pending === 0 && e.full && e.full.gz !== e.full.update ? e.full.gz : undefined;
  return { sv, gz, size: e.encoded, compact: isCompactDoc(e.ydoc), lastUse: now, checked: !e.fullCycleCheck };
}

/** Hat der Client (Zustandsvektor `clientSv`) alle Einträge des Stands `own`? */
export function covers(clientSv: Uint8Array, own: Uint8Array): boolean {
  const c = Y.decodeStateVector(clientSv);
  for (const [client, clock] of Y.decodeStateVector(own)) if ((c.get(client) ?? 0) < clock) return false;
  return true;
}

// ---------- Rechenschritte (Worker bzw. Hauptthread) ----------

export type DormantTask =
  /** Basisstand (gzip) + Updates → Abschnitte zum Aufbauen eines Y.Doc */
  | { op: "load"; gz?: Uint8Array | undefined; updates: Uint8Array[]; slice: number }
  /** Basisstand (gzip) + Updates → neuer gepackter Basisstand */
  | { op: "merge"; gz?: Uint8Array | undefined; updates: Uint8Array[] }
  /** Zustandsvektor und Größe eines gepackten Stands */
  | { op: "inspect"; gz: Uint8Array }
  /** was einem Client mit Zustandsvektor `sv` fehlt; ab `gzipMin` Bytes auch gleich gepackt (nicht im Hauptthread) */
  | { op: "diff"; gz: Uint8Array; sv: Uint8Array; gzipMin?: number }
  /** Basisstand (gzip) + Updates → Abbild der Seite (livesnapshot.ts, Strang T) */
  | { op: "abbild"; gz?: Uint8Array | undefined; updates: Uint8Array[]; pageId: string; key: string };

export type DormantResult<T extends DormantTask> =
  T extends { op: "load" } ? { chunks: Uint8Array[]; size: number }
    : T extends { op: "merge" } ? { gz: Uint8Array; size: number; sv: Uint8Array; tail: Uint8Array }
      : T extends { op: "inspect" } ? { size: number; sv: Uint8Array }
        : T extends { op: "abbild" } ? { raw: Uint8Array; gz: Uint8Array; nodeCount: number }
          : { update: Uint8Array; gz?: Uint8Array };

const joinState = (gz: Uint8Array | undefined, updates: Uint8Array[]): Uint8Array => {
  const all = [...(gz ? [gunzipSync(gz)] : []), ...updates];
  if (!all.length) return Y.encodeStateAsUpdate(new Y.Doc());
  return all.length === 1 ? all[0]! : Y.mergeUpdates(all);
};

export function runDormantTask(t: DormantTask): unknown {
  switch (t.op) {
    case "load": {
      const u = joinState(t.gz, t.updates);
      return { chunks: sliceUpdate(u, t.slice) ?? [u], size: u.length };
    }
    case "merge": {
      const u = joinState(t.gz, t.updates);
      const sv = Y.encodeStateVectorFromUpdate(u);
      return { gz: gzipSync(u), size: u.length, sv, tail: Y.diffUpdate(u, sv) };
    }
    case "inspect": {
      const u = gunzipSync(t.gz);
      return { size: u.length, sv: Y.encodeStateVectorFromUpdate(u) };
    }
    case "diff": {
      const update = Y.diffUpdate(gunzipSync(t.gz), t.sv);
      return t.gzipMin !== undefined && update.length > t.gzipMin ? { update, gz: gzipSync(update) } : { update };
    }
    case "abbild": return buildSnapshot(joinState(t.gz, t.updates), t.pageId, t.key);
  }
}

/** Puffer der Ergebnisse, die übertragen statt kopiert werden */
export function resultBuffers(r: unknown): ArrayBuffer[] {
  const out: ArrayBuffer[] = [];
  // nur Puffer, die der Ansicht allein gehören (Node-Buffer aus dem gemeinsamen Pool werden kopiert)
  const add = (u: unknown) => {
    if (u instanceof Uint8Array && u.byteOffset === 0 && u.byteLength === u.buffer.byteLength && !out.includes(u.buffer as ArrayBuffer)) out.push(u.buffer as ArrayBuffer);
  };
  const o = r as Record<string, unknown>;
  for (const v of Object.values(o)) { if (Array.isArray(v)) v.forEach(add); else add(v); }
  return out;
}

/** Läuft der Prozess schon mit tsx (Server, CLI)? Sonst (Vitest) lädt der Worker tsx selbst (wie pagesplit.ts). */
const hasTsx = () => [...process.execArgv, process.env["NODE_OPTIONS"] ?? ""].some((a) => /tsx/.test(a));

/**
 * Ein dauerhafter Worker-Thread für die Rechenschritte ruhender Seiten (bei Bedarf gestartet, hält den Prozess nicht
 * am Leben, wenn nichts zu tun ist; stirbt er, scheitern die laufenden Aufträge und der nächste startet ihn neu).
 * Ohne `worker` rechnet der Hauptthread (Tests).
 */
export class DormantWorkers {
  private w: Worker | undefined;
  private seq = 0;
  private jobs = new Map<number, { res: (v: unknown) => void; rej: (e: Error) => void }>();
  constructor(private readonly opts: { worker: boolean; memoryMb?: number | undefined }) {}

  get inWorker() { return this.opts.worker; }

  async run<T extends DormantTask>(task: T): Promise<DormantResult<T>> {
    if (!this.opts.worker) return runDormantTask(task) as DormantResult<T>;
    const w = this.worker();
    const id = ++this.seq;
    const p = new Promise<unknown>((res, rej) => this.jobs.set(id, { res, rej }));
    w.ref();
    w.postMessage({ id, task });
    return p as Promise<DormantResult<T>>;
  }

  private worker(): Worker {
    if (this.w) return this.w;
    const w = new Worker(new URL("./livedormantworker.ts", import.meta.url), {
      ...(hasTsx() ? {} : { execArgv: [...process.execArgv, "--import", "tsx"] }),
      ...(this.opts.memoryMb ? { resourceLimits: { maxOldGenerationSizeMb: this.opts.memoryMb } } : {}),
    });
    w.on("message", (m: { id: number; result?: unknown; error?: string }) => {
      const j = this.jobs.get(m.id);
      this.jobs.delete(m.id);
      if (!this.jobs.size) w.unref();
      if (!j) return;
      if (m.error !== undefined) j.rej(new Error(m.error)); else j.res(m.result);
    });
    const fail = (e: Error) => {
      if (this.w === w) this.w = undefined;
      for (const j of this.jobs.values()) j.rej(e);
      this.jobs.clear();
    };
    w.once("error", fail);
    w.once("exit", (code) => fail(new Error(`Worker für ruhende Seiten beendet (Code ${code})`)));
    w.unref();
    this.w = w;
    return w;
  }

  close() { const w = this.w; this.w = undefined; void w?.terminate(); }
}

/** Ergebnis wie `LiveDocs.syncDoc`; `update` wird bei Bedarf entpackt (die Route sendet `gz` direkt) */
export interface DormantSync { update: Uint8Array; gz?: Uint8Array; size: number; stateVector: Uint8Array }

/** Voller Stand als Abgleich-Antwort: gepackt senden, ungepackt nur auf Anfrage (Aufrufe im Server, Tests) */
export function fullSync(gz: Uint8Array, size: number, sv: Uint8Array, gzipMin: number): DormantSync {
  let raw: Uint8Array | undefined;
  return {
    get update() { return (raw ??= gunzipSync(gz)); },
    ...(size > gzipMin ? { gz } : {}),
    size, stateVector: sv,
  };
}

/**
 * Abgleich aus der ruhenden Form. `base` liefert den gepackten Stand (gemerkt oder aus der Ablage).
 * Ergebnis gleich `Y.encodeStateAsUpdate(ydoc, sv)` angewendet auf einen Client mit Zustandsvektor `sv`.
 */
export async function dormantSync(d: DormantDoc, stateVector: Uint8Array | undefined, base: () => Promise<Uint8Array>, workers: DormantWorkers, gzipMin: number): Promise<DormantSync> {
  d.lastUse = Date.now();
  if (d.merging) await d.merging;
  if (!stateVector || Y.decodeStateVector(stateVector).size === 0) return fullSync(await base(), d.size, d.sv, gzipMin);
  if (covers(stateVector, d.sv)) {
    d.tail ??= (await workers.run({ op: "diff", gz: await base(), sv: d.sv })).update;
    return { update: d.tail, size: d.tail.length, stateVector: d.sv };
  }
  // großer Diff (Client weit zurück): im Worker gleich mitgepackt – gzipSync im Hauptthread blockierte sonst alle
  const { update, gz } = await workers.run({ op: "diff", gz: await base(), sv: stateVector, gzipMin });
  return { update, ...(gz ? { gz } : {}), size: update.length, stateVector: d.sv };
}
