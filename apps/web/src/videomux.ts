/**
 * Video-Container für den Animations-Export (Welle 16.6), ohne Abhängigkeiten: kodierte Bilder (WebCodecs
 * `EncodedVideoChunk`, hier als Bytes mit Zeitstempel) in WebM (Matroska, VP8/VP9) bzw. MP4 (ISO-BMFF, H.264 im
 * AVCC-Format) verpacken. Alles im Speicher – Animationen sind kurz.
 *
 * WebM: EBML-Kopf, Segment mit Info (Zeitbasis 1 ms, Dauer), einer Videospur und Clustern, die an jedem Schlüsselbild
 * beginnen (SimpleBlock mit relativer Zeit). MP4: ftyp, moov vor mdat (schnelles Abspielen im Netz), eine Spur mit
 * avcC aus `decoderConfig.description`, ein Chunk, konstante Bilddauer (stts), Schlüsselbilder in stss.
 */

export interface VideoSample {
  data: Uint8Array;
  /** Zeitstempel in µs */
  timestamp: number;
  key: boolean;
}

export interface VideoTrack { width: number; height: number; fps: number }

// ---------- Bytes ----------

class Bytes {
  parts: Uint8Array[] = [];
  size = 0;
  push(b: Uint8Array | number[]) { const u = b instanceof Uint8Array ? b : Uint8Array.from(b); this.parts.push(u); this.size += u.length; return this; }
  u8(v: number) { return this.push([v & 0xff]); }
  u16(v: number) { return this.push([(v >> 8) & 0xff, v & 0xff]); }
  u24(v: number) { return this.push([(v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff]); }
  u32(v: number) { return this.push([(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff]); }
  str(s: string) { return this.push([...s].map((c) => c.charCodeAt(0) & 0xff)); }
  zeros(n: number) { return this.push(new Uint8Array(n)); }
  bytes(): Uint8Array { return concat(this.parts); }
}

export function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

// ---------- WebM ----------

/** EBML-Längenangabe (variable Länge, kürzeste Form) */
export function ebmlSize(n: number): Uint8Array {
  for (let len = 1; len <= 8; len++) {
    if (n < 2 ** (7 * len) - 1) {
      const out = new Uint8Array(len);
      let v = n;
      for (let i = len - 1; i >= 0; i--) { out[i] = v % 256; v = Math.floor(v / 256); }
      out[0]! |= 1 << (8 - len);
      return out;
    }
  }
  throw new Error("Element zu groß");
}

const idBytes = (id: number) => { const b: number[] = []; for (let v = id; v > 0; v = Math.floor(v / 256)) b.unshift(v % 256); return Uint8Array.from(b); };
const el = (id: number, body: Uint8Array) => concat([idBytes(id), ebmlSize(body.length), body]);
const uint = (id: number, v: number) => { const b: number[] = []; for (let x = v; x > 0 || !b.length; x = Math.floor(x / 256)) b.unshift(x % 256); return el(id, Uint8Array.from(b)); };
const text = (id: number, s: string) => el(id, new TextEncoder().encode(s));
const float = (id: number, v: number) => { const b = new Uint8Array(8); new DataView(b.buffer).setFloat64(0, v); return el(id, b); };

/** WebM aus VP8/VP9-Bildern (`codec`: "V_VP8" oder "V_VP9") */
export function muxWebm(track: VideoTrack & { codec: "V_VP8" | "V_VP9" }, samples: VideoSample[]): Uint8Array {
  const header = el(0x1a45dfa3, concat([uint(0x4286, 1), uint(0x42f7, 1), uint(0x42f2, 4), uint(0x42f3, 8), text(0x4282, "webm"), uint(0x4287, 2), uint(0x4285, 2)]));
  const frameMs = 1000 / track.fps;
  const durationMs = samples.length ? samples[samples.length - 1]!.timestamp / 1000 + frameMs : 0;
  const info = el(0x1549a966, concat([uint(0x2ad7b1, 1_000_000), text(0x4d80, "Moqli"), text(0x5741, "Moqli"), float(0x4489, durationMs)]));
  const video = el(0xe0, concat([uint(0xb0, track.width), uint(0xba, track.height)]));
  const entry = el(0xae, concat([uint(0xd7, 1), uint(0x73c5, 1), uint(0x83, 1), uint(0x9c, 0), text(0x86, track.codec), uint(0x23e383, Math.round(1e9 / track.fps)), video]));
  const tracks = el(0x1654ae6b, entry);
  const clusters: Uint8Array[] = [];
  let blocks: Uint8Array[] = [];
  let start = 0;
  const flush = () => { if (blocks.length) clusters.push(el(0x1f43b675, concat([uint(0xe7, start), ...blocks]))); blocks = []; };
  for (const s of samples) {
    const ms = Math.round(s.timestamp / 1000);
    if (!blocks.length || s.key || ms - start > 30000) { flush(); start = ms; }
    const rel = ms - start;
    const head = Uint8Array.from([0x81, (rel >> 8) & 0xff, rel & 0xff, s.key ? 0x80 : 0x00]);
    blocks.push(el(0xa3, concat([head, s.data])));
  }
  flush();
  const segment = el(0x18538067, concat([info, tracks, ...clusters]));
  return concat([header, segment]);
}

// ---------- MP4 ----------

const box = (type: string, ...body: Uint8Array[]) => { const b = new Bytes(); const inner = concat(body); b.u32(8 + inner.length).str(type).push(inner); return b.bytes(); };
const full = (type: string, version: number, flags: number, ...body: Uint8Array[]) => box(type, new Bytes().u8(version).u24(flags).bytes(), ...body);
const MATRIX = [0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000];
const matrix = () => { const b = new Bytes(); for (const v of MATRIX) b.u32(v); return b.bytes(); };

/**
 * MP4 aus H.264-Bildern im AVCC-Format; `avcC` ist `decoderConfig.description` des Encoders. Zeitbasis 90 kHz,
 * konstante Bilddauer.
 */
export function muxMp4(track: VideoTrack & { avcC: Uint8Array }, samples: VideoSample[]): Uint8Array {
  const scale = 90000, delta = Math.round(scale / track.fps);
  const n = samples.length;
  const durMedia = n * delta, durMovie = Math.round((n * 1000) / track.fps);
  const ftyp = box("ftyp", new Bytes().str("isom").u32(0x200).str("isomiso2avc1mp41").bytes());
  const moovFor = (offset: number) => {
    const mvhd = full("mvhd", 0, 0, new Bytes().u32(0).u32(0).u32(1000).u32(durMovie).u32(0x00010000).u16(0x0100).zeros(10).push(matrix()).zeros(24).u32(2).bytes());
    const tkhd = full("tkhd", 0, 3, new Bytes().u32(0).u32(0).u32(1).u32(0).u32(durMovie).zeros(8).u16(0).u16(0).u16(0).u16(0).push(matrix()).u32(track.width << 16).u32(track.height << 16).bytes());
    const mdhd = full("mdhd", 0, 0, new Bytes().u32(0).u32(0).u32(scale).u32(durMedia).u16(0x55c4).u16(0).bytes());
    const hdlr = full("hdlr", 0, 0, new Bytes().u32(0).str("vide").zeros(12).str("VideoHandler").u8(0).bytes());
    const vmhd = full("vmhd", 0, 1, new Bytes().u16(0).zeros(6).bytes());
    const dinf = box("dinf", full("dref", 0, 0, new Bytes().u32(1).bytes(), full("url ", 0, 1)));
    const avc1 = box("avc1", new Bytes().zeros(6).u16(1).zeros(16).u16(track.width).u16(track.height).u32(0x00480000).u32(0x00480000).u32(0).u16(1).zeros(32).u16(0x18).u16(0xffff).bytes(), box("avcC", track.avcC));
    const stsd = full("stsd", 0, 0, new Bytes().u32(1).bytes(), avc1);
    const stts = full("stts", 0, 0, new Bytes().u32(1).u32(n).u32(delta).bytes());
    const keys = samples.flatMap((s, i) => (s.key ? [i + 1] : []));
    const stssB = new Bytes().u32(keys.length); for (const k of keys) stssB.u32(k);
    const stss = full("stss", 0, 0, stssB.bytes());
    const stsc = full("stsc", 0, 0, new Bytes().u32(1).u32(1).u32(n).u32(1).bytes());
    const stszB = new Bytes().u32(0).u32(n); for (const s of samples) stszB.u32(s.data.length);
    const stsz = full("stsz", 0, 0, stszB.bytes());
    const stco = full("stco", 0, 0, new Bytes().u32(1).u32(offset).bytes());
    const stbl = box("stbl", stsd, stts, stss, stsc, stsz, stco);
    const minf = box("minf", vmhd, dinf, stbl);
    const mdia = box("mdia", mdhd, hdlr, minf);
    return box("moov", mvhd, box("trak", tkhd, mdia));
  };
  const size = moovFor(0).length;
  const moov = moovFor(ftyp.length + size + 8);
  const data = concat(samples.map((s) => s.data));
  const mdat = concat([new Bytes().u32(8 + data.length).str("mdat").bytes(), data]);
  return concat([ftyp, moov, mdat]);
}

/** Boxen eines MP4 auflisten (Typ, Lage, Größe) – für Tests und Fehlersuche; steigt in Container-Boxen ab */
export function mp4Boxes(b: Uint8Array, from = 0, to = b.length, depth = 0): { type: string; at: number; size: number; depth: number }[] {
  const out: { type: string; at: number; size: number; depth: number }[] = [];
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const CONTAINERS = new Set(["moov", "trak", "mdia", "minf", "stbl", "dinf"]);
  for (let o = from; o + 8 <= to;) {
    const size = dv.getUint32(o);
    const type = String.fromCharCode(b[o + 4]!, b[o + 5]!, b[o + 6]!, b[o + 7]!);
    if (size < 8) break;
    out.push({ type, at: o, size, depth });
    if (CONTAINERS.has(type)) out.push(...mp4Boxes(b, o + 8, o + size, depth + 1));
    o += size;
  }
  return out;
}

/** Bildzeiten (ms) für eine Animation der Länge `ms` bei `fps` – mindestens ein Bild, letztes Bild = Endzustand */
export function frameTimes(ms: number, fps: number): number[] {
  const n = Math.max(1, Math.round((ms * fps) / 1000) + 1);
  return Array.from({ length: n }, (_, i) => Math.min(ms, (i * 1000) / fps));
}
