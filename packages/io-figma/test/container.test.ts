import { deflateSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { readCanvas, readFigArchive } from "../src/container.ts";

function canvas(prelude: string, version: number, chunks: Uint8Array[]): Uint8Array {
  const parts = [new TextEncoder().encode(prelude), new Uint8Array(new Uint32Array([version]).buffer)];
  for (const c of chunks) { const d = deflateSync(c); parts.push(new Uint8Array(new Uint32Array([d.length]).buffer), d); }
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

describe(".fig-Container", () => {
  it("liest Prelude, Version und Deflate-Chunks", () => {
    const c = readCanvas(canvas("fig-kiwi", 106, [new Uint8Array([1, 2, 3]), new Uint8Array([4, 5])]));
    expect(c.kind).toBe("design");
    expect(c.version).toBe(106);
    expect(c.compression).toEqual(["deflate", "deflate"]);
    expect(Array.from(c.chunks[1]!)).toEqual([4, 5]);
  });

  it("erkennt FigJam und lehnt Fremddateien ab", () => {
    expect(readCanvas(canvas("fig-jam.", 1, [new Uint8Array(1), new Uint8Array(1)])).kind).toBe("figjam");
    expect(() => readCanvas(canvas("notafig!", 1, [new Uint8Array(1), new Uint8Array(1)]))).toThrow(/Prelude/);
  });

  it("liest das ZIP-Format mit Bildern und meta.json", () => {
    const zip = zipSync({
      "canvas.fig": canvas("fig-kiwi", 100, [new Uint8Array(1), new Uint8Array(1)]),
      "meta.json": new TextEncoder().encode(JSON.stringify({ file_name: "Test" })),
      "images/abc": new Uint8Array([0x89, 0x50]),
    });
    const a = readFigArchive(zip);
    expect(a.meta?.["file_name"]).toBe("Test");
    expect([...a.images.keys()]).toEqual(["abc"]);
  });
});
