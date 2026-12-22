/**
 * Gemerkte Server-Vorgänge für Rückgängig (docs/19, Strang X): „Felder setzen“ (livefields.ts, Strang U) und „Ersetzen
 * auf allen Seiten“ (livefind.ts, Strang M) merken sich je Vorgang alter und neuer Wert der geänderten Ebenen. Bis
 * Strang X lebten sie nur im Speicher – nach einem Neustart oder Entladen meldete Rückgängig 409 bzw. 410.
 *
 * Jetzt liegen sie zusätzlich klein im Objektspeicher neben den übrigen Live-Blobs:
 *
 *   files/<id>/live/ops/<art>-<opId>.json.gz   ein Vorgang (gzip-JSON)
 *   files/<id>/live/ops/<art>.json             Reihenfolge der Vorgänge (älteste zuerst; begrenzt auf `max`)
 *
 * Der Speicher bleibt der schnelle Weg; fehlt ein Vorgang dort (Neustart), wird er aus dem Objektspeicher gelesen.
 * Gültig bleibt ein Vorgang wie bisher nur für Ebenen, die noch den gesetzten Wert haben – das prüfen die Aufrufer beim
 * Zurücknehmen. Verwirft jemand den Live-Stand (neue Version, Zurücksetzen), gehen die Vorgänge mit `live/` verloren.
 */
import { randomUUID } from "node:crypto";
import { promisify } from "node:util";
import { gunzip as gunzipCb, gzip as gzipCb } from "node:zlib";
import type { BlobStore } from "./blobs.ts";
import { liveDir } from "./livepaged.ts";

const OP_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const FILE_ID = /^[0-9a-f-]{36}$/;
/** Platzhalter für `undefined` (Feld fehlt) – JSON kennt es nicht, Rückgängig braucht es aber („Feld entfernen“) */
const UNDEF = { $undef: 1 };
// im Thread-Pool packen (Umkehrungen kreuzseitiger Vorgänge können einen Y-Stand enthalten, Strang AC)
const gzip = promisify(gzipCb);
const gunzip = promisify(gunzipCb);

/**
 * `undefined` in Objekten/Listen als Platzhalter ablegen (sonst fiele der Schlüssel beim Serialisieren weg); Bytes
 * (`Uint8Array`, z. B. der Y-Stand einer gelöschten Seite) als `{ $bin: base64 }`
 */
function encode(v: unknown): unknown {
  if (v === undefined) return UNDEF;
  if (v instanceof Uint8Array) return { $bin: Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString("base64") };
  if (Array.isArray(v)) return v.map(encode);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, encode(x)]));
  return v;
}
function decode(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(decode);
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    if (o["$undef"] === 1 && Object.keys(o).length === 1) return undefined;
    if (typeof o["$bin"] === "string" && Object.keys(o).length === 1) return new Uint8Array(Buffer.from(o["$bin"], "base64"));
    return Object.fromEntries(Object.entries(o).map(([k, x]) => [k, decode(x)]));
  }
  return v;
}

/** Vorgang im Speicher; `stored`: auch im Objektspeicher abgelegt (fehlt er dort später, wurde `live/` verworfen) */
interface MemOp<T> { op: T; stored: boolean }

/** Entnommener Vorgang: erst nach erfolgreichem Anwenden verbrauchen (`done`), sonst freigeben (`release`) */
export interface ClaimedOp<T> { op: T; done(): Promise<void>; release(): void }

/** Dauerhaft gemerkte Vorgänge einer Art (je Datei die letzten `max`) */
export class ServerOps<T> {
  private readonly mem = new Map<string, Map<string, MemOp<T>>>();
  /** gerade angewendete Vorgänge (Datei/Vorgang) – ein zweites Rückgängig desselben Schritts zugleich meldet „unbekannt“ */
  private readonly busy = new Set<string>();
  private readonly chains = new Map<string, Promise<unknown>>();
  /** Zähler für Tests: aus dem Objektspeicher gelesene Vorgänge */
  readonly stats = { restored: 0 };

  constructor(private readonly kind: string, private readonly max: number) {}

  private opKey(fileId: string, opId: string) { return `${liveDir(fileId)}ops/${this.kind}-${opId}.json.gz`; }
  private orderKey(fileId: string) { return `${liveDir(fileId)}ops/${this.kind}.json`; }

  /** Schreibvorgänge je Datei nacheinander (Reihenfolge-Blob) */
  private serial<R>(fileId: string, fn: () => Promise<R>): Promise<R> {
    const prev = this.chains.get(fileId) ?? Promise.resolve();
    const run = prev.then(fn, fn);
    const tail = run.catch(() => undefined);
    this.chains.set(fileId, tail);
    void tail.then(() => { if (this.chains.get(fileId) === tail) this.chains.delete(fileId); });
    return run;
  }

  /**
   * Reihenfolge immer aus dem Objektspeicher (klein): Verwirft der Live-Stand `live/` (neue Version, Zurücksetzen,
   * Formatwechsel), ist sie dort weg – eine im Speicher gemerkte Liste nennte sonst Vorgänge, die es nicht mehr gibt.
   */
  private async readOrder(blobs: BlobStore, fileId: string): Promise<string[]> {
    let list: string[] = [];
    const b = await blobs.get(this.orderKey(fileId)).catch(() => undefined);
    if (b) { try { list = (JSON.parse(Buffer.from(b).toString("utf8")) as unknown[]).filter((x): x is string => typeof x === "string" && OP_ID.test(x)); } catch { /* unlesbar: neu beginnen */ } }
    return list;
  }

  /**
   * Vorgang merken (Speicher und Objektspeicher); liefert seine Nummer. Scheitert das Ablegen, bleibt der Vorgang im
   * Speicher (Rückgängig geht bis zum Neustart) – die Änderung ist ja schon geschrieben, ein Fehler hier darf die
   * Antwort nicht scheitern lassen (der Aufrufer wiederholte sonst einen schon angewendeten Schritt).
   */
  async remember(blobs: BlobStore, fileId: string, op: T, opts: { opId?: string; /** ablegen (Standard) */ persist?: boolean; /** auch hier im Speicher merken (Standard; aus, wenn der Aufrufer selbst merkt) */ memory?: boolean } = {}): Promise<string> {
    const opId = opts.opId ?? randomUUID();
    const entry: MemOp<T> = { op, stored: false };
    if (opts.memory !== false) {
      let m = this.mem.get(fileId);
      if (!m) this.mem.set(fileId, (m = new Map()));
      m.set(opId, entry);
      while (m.size > this.max) m.delete(m.keys().next().value!);
    }
    if (!FILE_ID.test(fileId) || opts.persist === false) return opId;
    try {
      await this.serial(fileId, async () => {
        await blobs.put(this.opKey(fileId, opId), await gzip(JSON.stringify(encode(op))), "application/gzip");
        entry.stored = true;
        const list = await this.readOrder(blobs, fileId);
        list.push(opId);
        const gone = list.splice(0, Math.max(0, list.length - this.max));
        await blobs.put(this.orderKey(fileId), Buffer.from(JSON.stringify(list)), "application/json");
        for (const id of gone) await blobs.removePrefix(this.opKey(fileId, id)).catch(() => {});
      });
    } catch (e) {
      console.warn(`Server-Vorgang ${this.kind} für ${fileId} nicht abgelegt (Rückgängig nur bis zum Neustart):`, (e as Error).message);
    }
    return opId;
  }

  /** Gibt es den Vorgang (Speicher oder Objektspeicher)? */
  async has(blobs: BlobStore, fileId: string, opId: string): Promise<boolean> {
    if (this.mem.get(fileId)?.has(opId)) return true;
    if (!FILE_ID.test(fileId) || !OP_ID.test(opId)) return false;
    return !!(await blobs.get(this.opKey(fileId, opId)).catch(() => undefined));
  }

  /** Vorgang lesen, ohne ihn zu verbrauchen; undefined, wenn unbekannt oder mit `live/` verworfen */
  private async peek(blobs: BlobStore, fileId: string, opId: string, storedOnly = false): Promise<T | undefined> {
    const hit = this.mem.get(fileId)?.get(opId);
    if (!FILE_ID.test(fileId) || !OP_ID.test(opId)) return storedOnly ? undefined : hit?.op;
    if (hit && !hit.stored) return storedOnly ? undefined : hit.op;
    const b = await blobs.get(this.opKey(fileId, opId)).catch(() => undefined);
    if (!b) { this.mem.get(fileId)?.delete(opId); return undefined; }
    if (hit) return hit.op;
    try { const op = decode(JSON.parse((await gunzip(b)).toString("utf8"))) as T; this.stats.restored++; return op; } catch { return undefined; }
  }

  /**
   * Vorgang zum Anwenden entnehmen: verbraucht wird er erst mit `done()` nach erfolgreichem Schreiben; scheitert das
   * Schreiben, gibt `release()` ihn wieder frei (Rückgängig bleibt möglich). Undefined, wenn unbekannt bzw. gerade in
   * Arbeit.
   */
  async claim(blobs: BlobStore, fileId: string, opId: string, opts: { /** nur abgelegte Vorgänge (nicht nur im Speicher gemerkte) */ storedOnly?: boolean } = {}): Promise<ClaimedOp<T> | undefined> {
    const key = `${fileId}/${opId}`;
    if (this.busy.has(key)) return undefined;
    this.busy.add(key);
    let op: T | undefined;
    try { op = await this.peek(blobs, fileId, opId, !!opts.storedOnly); } catch (e) { this.busy.delete(key); throw e; }
    if (op === undefined) { this.busy.delete(key); return undefined; }
    return {
      op,
      release: () => { this.busy.delete(key); },
      done: async () => {
        this.mem.get(fileId)?.delete(opId);
        try {
          if (FILE_ID.test(fileId) && OP_ID.test(opId)) await this.serial(fileId, async () => {
            await blobs.removePrefix(this.opKey(fileId, opId)).catch(() => {});
            const list = await this.readOrder(blobs, fileId);
            const i = list.indexOf(opId);
            if (i >= 0) { list.splice(i, 1); await blobs.put(this.orderKey(fileId), Buffer.from(JSON.stringify(list)), "application/json"); }
          });
        } catch (e) {
          console.warn(`Server-Vorgang ${this.kind} für ${fileId} nicht aus der Ablage entfernt:`, (e as Error).message);
        } finally { this.busy.delete(key); }
      },
    };
  }

  /** Vorgang entnehmen (er wird dabei verbraucht); undefined, wenn unbekannt */
  async take(blobs: BlobStore, fileId: string, opId: string): Promise<T | undefined> {
    const c = await this.claim(blobs, fileId, opId);
    if (!c) return undefined;
    await c.done();
    return c.op;
  }

  /** Alle Vorgänge dieser Art einer Datei verwerfen (Speicher und Ablage) */
  async clear(blobs: BlobStore, fileId: string): Promise<void> {
    const mem = this.mem.get(fileId);
    const ids = new Set(mem?.keys() ?? []);
    this.mem.delete(fileId);
    if (!FILE_ID.test(fileId)) return;
    await this.serial(fileId, async () => {
      for (const id of await this.readOrder(blobs, fileId)) ids.add(id);
      for (const id of ids) await blobs.removePrefix(this.opKey(fileId, id)).catch(() => {});
      await blobs.removePrefix(this.orderKey(fileId)).catch(() => {});
    });
  }

  /** Nur den Speicher leeren – wie nach einem Neustart (Tests) */
  forgetMemory() { this.mem.clear(); }
  /** Speicher einer Datei leeren (Admin „Live-Stand verwerfen wie bei einem Neustart“); abgelegte Vorgänge bleiben */
  forgetFile(fileId: string) { this.mem.delete(fileId); }
}
