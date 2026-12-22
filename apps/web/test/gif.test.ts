import { describe, expect, it } from "vitest";
import { encodeGif, lzwEncode, quantize, type GifFrame } from "../src/gif.ts";

/** Minimaler GIF-Decoder für den Test: liefert je Bild Verzögerung, Palette und Farbindizes */
function decode(bytes: Uint8Array) {
  const td = new TextDecoder();
  expect(td.decode(bytes.subarray(0, 6))).toBe("GIF89a");
  const width = bytes[6]! | (bytes[7]! << 8), height = bytes[8]! | (bytes[9]! << 8);
  let p = 13, delay = 0, loop = false;
  const frames: { delay: number; palette: Uint8Array; indices: number[] }[] = [];
  const subBlocks = () => { const parts: number[] = []; while (bytes[p]) { const n = bytes[p++]!; for (let i = 0; i < n; i++) parts.push(bytes[p++]!); } p++; return parts; };
  for (;;) {
    const b = bytes[p++];
    if (b === 0x3b) break;
    if (b === 0x21) {
      const label = bytes[p++];
      if (label === 0xf9) { delay = (bytes[p + 2]! | (bytes[p + 3]! << 8)) * 10; p += 1 + bytes[p]!; p++; }
      else if (label === 0xff) { const n = bytes[p++]!; if (td.decode(bytes.subarray(p, p + n)) === "NETSCAPE2.0") loop = true; p += n; subBlocks(); }
      else subBlocks();
      continue;
    }
    expect(b).toBe(0x2c);
    const w = bytes[p + 4]! | (bytes[p + 5]! << 8), h = bytes[p + 6]! | (bytes[p + 7]! << 8), packed = bytes[p + 8]!;
    p += 9;
    const size = 2 << (packed & 7);
    const palette = bytes.slice(p, p + size * 3);
    p += size * 3;
    const min = bytes[p++]!;
    const data = subBlocks();
    // LZW dekodieren
    const clear = 1 << min, eoi = clear + 1;
    let codeSize = min + 1, pos = 0;
    const read = () => { let v = 0; for (let i = 0; i < codeSize; i++, pos++) v |= ((data[pos >> 3]! >> (pos & 7)) & 1) << i; return v; };
    let dict: number[][] = [];
    const reset = () => { dict = Array.from({ length: eoi + 1 }, (_, i) => [i]); codeSize = min + 1; };
    reset();
    const out: number[] = [];
    let prev: number[] | undefined;
    for (;;) {
      const code = read();
      if (code === clear) { reset(); prev = undefined; continue; }
      if (code === eoi) break;
      let entry = dict[code];
      if (!entry) entry = [...prev!, prev![0]!];
      out.push(...entry);
      if (prev) dict.push([...prev, entry[0]!]);
      prev = entry;
      if (dict.length === 1 << codeSize && codeSize < 12) codeSize++;
    }
    expect(out.length).toBe(w * h);
    frames.push({ delay, palette, indices: out });
  }
  return { width, height, loop, frames };
}

const frame = (w: number, h: number, color: (x: number, y: number) => [number, number, number], delay = 100): GifFrame => {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const [r, g, b] = color(x, y); data.set([r, g, b, 255], (y * w + x) * 4); }
  return { data, width: w, height: h, delay };
};

describe("GIF-Encoder", () => {
  it("kodiert Bilder verlustfrei bei wenigen Farben", () => {
    const a = frame(37, 23, (x, y) => (x < 18 ? [255, 0, 0] : y < 10 ? [0, 128, 255] : [250, 250, 250]), 120);
    const b = frame(37, 23, (x) => (x % 2 ? [0, 0, 0] : [255, 255, 255]), 80);
    const gif = decode(encodeGif([a, b]));
    expect(gif).toMatchObject({ width: 37, height: 23, loop: true });
    expect(gif.frames.map((f) => f.delay)).toEqual([120, 80]);
    for (const [k, src] of [a, b].entries()) {
      const f = gif.frames[k]!;
      for (let i = 0; i < 37 * 23; i++) {
        const j = f.indices[i]! * 3;
        expect([f.palette[j], f.palette[j + 1], f.palette[j + 2]]).toEqual([src.data[i * 4], src.data[i * 4 + 1], src.data[i * 4 + 2]]);
      }
    }
  });
  it("übersteht volle Codetabellen (viele Farben, großes Bild)", () => {
    const f = frame(300, 200, (x, y) => [(x * 7) & 255, (y * 13) & 255, (x * y) & 255]);
    const gif = decode(encodeGif([f]));
    expect(gif.frames[0]!.indices.length).toBe(300 * 200);
    // Index stimmt mit der Quantisierung überein
    expect(gif.frames[0]!.indices).toEqual([...quantize(f.data).indices]);
  });
  it("LZW: leere Eingabe und Wiederholungen", () => {
    expect(lzwEncode(new Uint8Array(0)).length).toBeGreaterThan(0);
    expect(lzwEncode(new Uint8Array(5000)).length).toBeLessThan(200);
  });
  it("legt gleiche aufeinanderfolgende Bilder zusammen", () => {
    const a = frame(4, 4, () => [1, 2, 3], 100), b = frame(4, 4, () => [9, 9, 9], 100);
    const gif = decode(encodeGif([a, { ...a, data: a.data.slice() }, b, a]));
    expect(gif.frames.map((f) => f.delay)).toEqual([200, 100, 100]);
  });
});
