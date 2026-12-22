/**
 * Kleiner GIF-Encoder (GIF89a, Endlosschleife) für Aufnahmen des Prototyps, ohne Abhängigkeiten.
 * Je Bild eine eigene Palette aus den häufigsten Farben (15 Bit vorsortiert, bis 256 Einträge) – passt zu
 * App-Oberflächen mit flächigen Farben; Verläufe bekommen leichte Stufen.
 */
export interface GifFrame {
  /** RGBA-Pixel (wie ImageData.data) */
  data: Uint8ClampedArray | Uint8Array;
  width: number;
  height: number;
  /** Anzeigedauer in Millisekunden (GIF rechnet in Hundertstelsekunden) */
  delay: number;
}

/** Palette (bis 256 Farben als [r,g,b,…]) und Farbindex je Pixel */
export function quantize(data: Uint8ClampedArray | Uint8Array): { palette: Uint8Array; indices: Uint8Array } {
  const n = data.length >> 2;
  const counts = new Uint32Array(32768);
  const key = (i: number) => ((data[i]! >> 3) << 10) | ((data[i + 1]! >> 3) << 5) | (data[i + 2]! >> 3);
  for (let i = 0; i < data.length; i += 4) counts[key(i)]!++;
  const used: number[] = [];
  for (let k = 0; k < 32768; k++) if (counts[k]) used.push(k);
  used.sort((a, b) => counts[b]! - counts[a]!);
  const top = used.slice(0, 256);
  // Farbe je Eimer: Mittelwert der Pixel darin (genauer als die Eimermitte)
  const sums = new Float64Array(32768 * 3);
  for (let i = 0; i < data.length; i += 4) { const k = key(i) * 3; sums[k] = sums[k]! + data[i]!; sums[k + 1] = sums[k + 1]! + data[i + 1]!; sums[k + 2] = sums[k + 2]! + data[i + 2]!; }
  const palette = new Uint8Array(256 * 3);
  top.forEach((k, j) => {
    const c = counts[k]!;
    palette[j * 3] = Math.round(sums[k * 3]! / c); palette[j * 3 + 1] = Math.round(sums[k * 3 + 1]! / c); palette[j * 3 + 2] = Math.round(sums[k * 3 + 2]! / c);
  });
  // Eimer → nächster Paletteneintrag (zwischengespeichert)
  const map = new Int16Array(32768).fill(-1);
  top.forEach((k, j) => { map[k] = j; });
  const nearest = (k: number) => {
    const r = ((k >> 10) & 31) * 8 + 4, g = ((k >> 5) & 31) * 8 + 4, b = (k & 31) * 8 + 4;
    let best = 0, bd = Infinity;
    for (let j = 0; j < top.length; j++) {
      const dr = palette[j * 3]! - r, dg = palette[j * 3 + 1]! - g, db = palette[j * 3 + 2]! - b;
      const d = 2 * dr * dr + 4 * dg * dg + 3 * db * db;
      if (d < bd) { bd = d; best = j; }
    }
    return best;
  };
  const indices = new Uint8Array(n);
  for (let p = 0, i = 0; p < n; p++, i += 4) {
    const k = key(i);
    let j = map[k]!;
    if (j < 0) { j = nearest(k); map[k] = j; }
    indices[p] = j;
  }
  return { palette, indices };
}

/** LZW-Kompression nach GIF (variable Codelänge bis 12 Bit), Ausgabe als Bytes ohne Unterblöcke */
export function lzwEncode(indices: Uint8Array, minCodeSize = 8): Uint8Array {
  const clear = 1 << minCodeSize, eoi = clear + 1;
  const out: number[] = [];
  let acc = 0, bits = 0;
  let codeSize = minCodeSize + 1, next = eoi + 1;
  const emit = (code: number) => {
    acc |= code << bits; bits += codeSize;
    while (bits >= 8) { out.push(acc & 0xff); acc >>>= 8; bits -= 8; }
  };
  const table = new Map<number, number>();
  emit(clear);
  if (!indices.length) { emit(eoi); if (bits > 0) out.push(acc & 0xff); return Uint8Array.from(out); }
  let prefix = indices[0]!;
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i]!;
    const key = (prefix << 8) | k;
    const hit = table.get(key);
    if (hit !== undefined) { prefix = hit; continue; }
    emit(prefix);
    if (next === 4096) {
      emit(clear);
      table.clear(); next = eoi + 1; codeSize = minCodeSize + 1;
    } else {
      if (next >= 1 << codeSize) codeSize++;
      table.set(key, next++);
    }
    prefix = k;
  }
  emit(prefix);
  emit(eoi);
  if (bits > 0) out.push(acc & 0xff);
  return Uint8Array.from(out);
}

/**
 * Schrittweises Schreiben: Jedes Bild wird sofort komprimiert (Speicher bleibt klein); ein Bild gleich dem
 * vorigen verlängert nur dessen Anzeigedauer.
 */
export class GifWriter {
  private parts: Uint8Array[] = [];
  private pending: GifFrame | undefined;
  constructor(readonly width: number, readonly height: number) {
    this.bytes(...new TextEncoder().encode("GIF89a"));
    this.bytes(...u16(width), ...u16(height), 0x70, 0, 0); // ohne globale Palette
    // Endlos wiederholen (NETSCAPE2.0)
    this.bytes(0x21, 0xff, 0x0b, ...new TextEncoder().encode("NETSCAPE2.0"), 0x03, 0x01, 0, 0, 0x00);
  }
  /** Anzahl geschriebener Bilder (ohne das zurückgehaltene) */
  frames = 0;
  add(f: GifFrame): void {
    if (f.width !== this.width || f.height !== this.height) throw new Error("Alle Bilder brauchen dieselbe Größe");
    const last = this.pending;
    if (last && sameData(last.data, f.data)) { last.delay += f.delay; return; }
    if (last) this.write(last);
    this.pending = { ...f, data: f.data.slice() };
  }
  finish(): Uint8Array {
    if (this.pending) { this.write(this.pending); this.pending = undefined; }
    if (!this.frames) throw new Error("Keine Bilder");
    this.bytes(0x3b);
    const total = this.parts.reduce((n, p) => n + p.length, 0);
    const out = new Uint8Array(total);
    let o = 0;
    for (const p of this.parts) { out.set(p, o); o += p.length; }
    return out;
  }
  private bytes(...b: number[]) { this.parts.push(Uint8Array.from(b)); }
  private write(f: GifFrame) {
    const { palette, indices } = quantize(f.data);
    const delay = Math.min(65535, Math.max(2, Math.round(f.delay / 10)));
    this.bytes(0x21, 0xf9, 0x04, 0x04, ...u16(delay), 0, 0x00); // Bild stehen lassen
    this.bytes(0x2c, 0, 0, 0, 0, ...u16(this.width), ...u16(this.height), 0x87); // eigene Palette mit 256 Einträgen
    this.parts.push(palette);
    this.bytes(8);
    const data = lzwEncode(indices, 8);
    for (let i = 0; i < data.length; i += 255) {
      const chunk = data.subarray(i, Math.min(data.length, i + 255));
      this.bytes(chunk.length);
      this.parts.push(chunk);
    }
    this.bytes(0x00);
    this.frames++;
  }
}

const u16 = (v: number) => [v & 0xff, (v >> 8) & 0xff];

/** Alle Bilder auf einmal (gleiche aufeinanderfolgende Bilder werden zusammengelegt) */
export function encodeGif(frames: GifFrame[]): Uint8Array {
  if (!frames.length) throw new Error("Keine Bilder");
  const w = new GifWriter(frames[0]!.width, frames[0]!.height);
  for (const f of frames) w.add(f);
  return w.finish();
}

function sameData(a: Uint8ClampedArray | Uint8Array, b: Uint8ClampedArray | Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
