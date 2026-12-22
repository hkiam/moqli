/**
 * Lesen des .fig-Containers.
 *
 * Aufbau (reverse-engineered, nicht offiziell dokumentiert):
 *   .fig = ZIP { canvas.fig, meta.json, thumbnail.png, images/<sha1> }
 *   canvas.fig = Prelude (8 Byte ASCII) + Version (u32 LE) + Chunks
 *   Chunk      = Länge (u32 LE) + Daten (Deflate roh oder Zstd)
 *   Chunk 0    = Kiwi-Binärschema, Chunk 1 = Message nach diesem Schema
 *
 * Ältere Exporte sind kein ZIP, sondern direkt die canvas.fig-Bytes.
 */
import { unzipSync, inflateSync } from "fflate";
import { decompress as zstdDecompress } from "fzstd";

export type FigKind = "design" | "figjam" | "slides" | "unknown";

const PRELUDES: Record<string, FigKind> = {
  "fig-kiwi": "design",
  "fig-jam.": "figjam",
  "fig-deck": "slides",
};

export interface FigArchive {
  kind: FigKind;
  prelude: string;
  version: number;
  /** Dekomprimierte Chunks; [0] = Schema, [1] = Message, weitere optional. */
  chunks: Uint8Array[];
  /** Kompressionsverfahren je Chunk – nützlich für Diagnose und späteres Schreiben. */
  compression: ("deflate" | "zstd" | "none")[];
  meta: Record<string, unknown> | undefined;
  thumbnail: Uint8Array | undefined;
  /** Bilder nach Hash (Dateiname im ZIP ohne "images/"). */
  images: Map<string, Uint8Array>;
}

const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04];
const ZSTD_MAGIC = [0x28, 0xb5, 0x2f, 0xfd];

function startsWith(bytes: Uint8Array, magic: number[]): boolean {
  return magic.every((b, i) => bytes[i] === b);
}

export function decompressChunk(data: Uint8Array): { bytes: Uint8Array; method: "deflate" | "zstd" | "none" } {
  if (startsWith(data, ZSTD_MAGIC)) return { bytes: zstdDecompress(data), method: "zstd" };
  try {
    return { bytes: inflateSync(data), method: "deflate" };
  } catch {
    return { bytes: data, method: "none" };
  }
}

export function readCanvas(canvas: Uint8Array): Pick<FigArchive, "kind" | "prelude" | "version" | "chunks" | "compression"> {
  if (canvas.length < 12) throw new Error("canvas.fig ist zu kurz");
  const prelude = new TextDecoder("latin1").decode(canvas.subarray(0, 8));
  const kind = PRELUDES[prelude] ?? "unknown";
  if (kind === "unknown") throw new Error(`Unbekanntes Prelude "${prelude}" – keine Figma-Datei?`);
  const view = new DataView(canvas.buffer, canvas.byteOffset, canvas.byteLength);
  const version = view.getUint32(8, true);

  const chunks: Uint8Array[] = [];
  const compression: FigArchive["compression"] = [];
  let offset = 12;
  while (offset + 4 <= canvas.length) {
    const len = view.getUint32(offset, true);
    offset += 4;
    if (offset + len > canvas.length) throw new Error(`Chunk ${chunks.length} überschreitet Dateiende`);
    const { bytes, method } = decompressChunk(canvas.subarray(offset, offset + len));
    chunks.push(bytes);
    compression.push(method);
    offset += len;
  }
  if (chunks.length < 2) throw new Error(`Erwartet mindestens 2 Chunks, gefunden ${chunks.length}`);
  return { kind, prelude, version, chunks, compression };
}

export function readFigArchive(file: Uint8Array): FigArchive {
  if (!startsWith(file, ZIP_MAGIC)) {
    return { ...readCanvas(file), meta: undefined, thumbnail: undefined, images: new Map() };
  }
  const entries = unzipSync(file);
  const canvas = entries["canvas.fig"];
  if (!canvas) throw new Error("ZIP enthält keine canvas.fig");

  const images = new Map<string, Uint8Array>();
  for (const [name, data] of Object.entries(entries)) {
    if (name.startsWith("images/") && data.length > 0) images.set(name.slice("images/".length), data);
  }
  const metaRaw = entries["meta.json"];
  const meta = metaRaw ? (JSON.parse(new TextDecoder().decode(metaRaw)) as Record<string, unknown>) : undefined;

  return { ...readCanvas(canvas), meta, thumbnail: entries["thumbnail.png"], images };
}
