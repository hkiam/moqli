/**
 * Abgelegter Komponenten-Index seitenweiser Live-Stände (`files/<id>/live/index.json.gz`) in Abschnitten (Strang T).
 *
 * Bisher ein JSON-Wert `{ seq, snapshot }`: Bei 100k Knoten kosteten Entpacken, `JSON.parse` und `fromJSON` am Stück
 * ≈ 170 ms im Hauptthread (erste Hülle nach einem Neustart), das Speichern ähnlich viel. Jetzt NDJSON: Zeile 0
 * `{ v: 2, seq, chunks }`, danach je Zeile höchstens `INDEX_CHUNK` Einträge – gelesen und geschrieben mit Abgabe an die
 * Ereignisschleife zwischen den Abschnitten, gepackt im Thread-Pool. Die alte Form bleibt lesbar.
 */
import { promisify } from "node:util";
import { gunzip as gunzipCb, gzip as gzipCb, gzipSync } from "node:zlib";
import { ComponentUsageIndex, type UsageEntry, type UsageSnapshot } from "@moqli/model";
import { yieldLoop } from "./livesnapshot.ts";

const gunzip = promisify(gunzipCb);
const gzip = promisify(gzipCb);

/** Knoten je Zeile */
export const INDEX_CHUNK = 5000;

function* indexLines(seq: number, ix: ComponentUsageIndex): Generator<string> {
  const chunks = [...ix.entryChunks(INDEX_CHUNK)];
  yield JSON.stringify({ v: 2, seq, chunks: chunks.length });
  for (const c of chunks) yield JSON.stringify(c);
}

/** Index ablegen, am Stück (Worker beim Aufteilen) */
export function encodeIndexSync(seq: number, ix: ComponentUsageIndex): Uint8Array {
  return gzipSync([...indexLines(seq, ix)].join("\n"));
}

/** Index ablegen, in Portionen (Hauptthread) */
export async function encodeIndex(seq: number, ix: ComponentUsageIndex): Promise<Uint8Array> {
  const lines: string[] = [];
  let t = performance.now();
  const chunks: Record<string, UsageEntry>[] = [];
  for (const c of ix.entryChunks(INDEX_CHUNK)) {
    chunks.push(c);
    if (performance.now() - t > 15) { await yieldLoop(); t = performance.now(); }
  }
  lines.push(JSON.stringify({ v: 2, seq, chunks: chunks.length }));
  for (const c of chunks) {
    lines.push(JSON.stringify(c));
    if (performance.now() - t > 15) { await yieldLoop(); t = performance.now(); }
  }
  return gzip(lines.join("\n"));
}

/** Nur die Nummer des letzten Updates, die der abgelegte Index kennt (Kopfzeile, ohne die Einträge zu lesen) */
export async function indexSeq(gz: Uint8Array): Promise<number> {
  const raw = await gunzip(gz);
  const first = raw.indexOf(10);
  return (JSON.parse(raw.toString("utf8", 0, first < 0 ? raw.length : first)) as { seq: number }).seq;
}

/** Abgelegten Index lesen (neue und alte Form) */
export async function decodeIndex(gz: Uint8Array): Promise<{ seq: number; ix: ComponentUsageIndex }> {
  const raw = await gunzip(gz);
  const first = raw.indexOf(10);
  if (first < 0) {
    // alte Form: ein JSON-Wert (bzw. neue Form ohne Einträge)
    const j = JSON.parse(raw.toString("utf8")) as { v?: number; seq: number; snapshot?: UsageSnapshot };
    return { seq: j.seq, ix: j.v === 2 ? new ComponentUsageIndex() : ComponentUsageIndex.fromJSON(j.snapshot!) };
  }
  const head = JSON.parse(raw.toString("utf8", 0, first)) as { v: number; seq: number; chunks: number };
  if (head.v !== 2) throw new Error("Index unlesbar");
  const ix = new ComponentUsageIndex();
  let at = first;
  for (let i = 0; i < head.chunks; i++) {
    const end = raw.indexOf(10, at + 1);
    const line = raw.toString("utf8", at + 1, end < 0 ? raw.length : end);
    ix.putEntries(JSON.parse(line) as Record<string, UsageEntry>);
    at = end;
    if (i + 1 < head.chunks) await yieldLoop();
  }
  return { seq: head.seq, ix };
}
