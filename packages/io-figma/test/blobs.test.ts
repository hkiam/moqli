import { describe, expect, it } from "vitest";
import { decodePathBlob, decodeVectorNetworkBlob, networkToPaths, pathToSvg } from "../src/blobs.ts";

function encode(cmds: [number, ...number[]][]): Uint8Array {
  const size = cmds.reduce((s, c) => s + 1 + (c.length - 1) * 4, 0);
  const buf = new Uint8Array(size);
  const view = new DataView(buf.buffer);
  let o = 0;
  for (const [op, ...vals] of cmds) { buf[o++] = op; for (const v of vals) { view.setFloat32(o, v, true); o += 4; } }
  return buf;
}

describe("Pfad-Blobs", () => {
  it("dekodiert alle Befehlsarten", () => {
    const blob = encode([[1, 0, 0], [2, 10, 0], [3, 10, 5, 5, 10], [4, 0, 10, 0, 5, 0, 2.5], [0]]);
    expect(decodePathBlob(blob)).toEqual([["M", 0, 0], ["L", 10, 0], ["Q", 10, 5, 5, 10], ["C", 0, 10, 0, 5, 0, 2.5], ["Z"]]);
  });

  it("erzeugt SVG-Pfaddaten und lässt ein führendes Z weg (Glyphen)", () => {
    expect(pathToSvg([["Z"], ["M", 0, 0], ["L", 1.23456, -0.0001], ["Z"]])).toBe("M0 0L1.235 0Z");
  });

  it("meldet unbekannte Befehle und abgeschnittene Daten", () => {
    expect(() => decodePathBlob(new Uint8Array([9]))).toThrow(/Unbekannter Pfadbefehl/);
    expect(() => decodePathBlob(new Uint8Array([1, 0, 0]))).toThrow(/abgeschnitten/);
  });
});

/** Vektornetz-Blob: Punkte, Segmente (Index, Tangenten), Regionen mit Schleifen */
function encodeNetwork(v: [number, number][], seg: [number, number, number, number, number, number][], regions: { odd?: boolean; loops: number[][] }[]): Uint8Array {
  const words: ["u" | "f", number][] = [["u", v.length], ["u", seg.length], ["u", regions.length]];
  for (const [x, y] of v) words.push(["u", 0], ["f", x], ["f", y]);
  for (const [a, tax, tay, b, tbx, tby] of seg) words.push(["u", 0], ["u", a], ["f", tax], ["f", tay], ["u", b], ["f", tbx], ["f", tby]);
  for (const r of regions) { words.push(["u", r.odd ? 0 : 1], ["u", r.loops.length]); for (const l of r.loops) { words.push(["u", l.length]); for (const i of l) words.push(["u", i]); } }
  const buf = new Uint8Array(words.length * 4), view = new DataView(buf.buffer);
  words.forEach(([t, x], i) => (t === "u" ? view.setUint32(i * 4, x, true) : view.setFloat32(i * 4, x, true)));
  return buf;
}

describe("Vektornetz", () => {
  it("wird zu Flächen und offenen Linien, auch mit rückwärts laufenden Segmenten", () => {
    // Dreieck 0-1-2 (Segment 2 läuft rückwärts 0→2) und offene Kurve 3→4
    const blob = encodeNetwork([[0, 0], [10, 0], [10, 10], [20, 0], [30, 0]],
      [[0, 0, 0, 1, 0, 0], [1, 0, 0, 2, 0, 0], [0, 0, 0, 2, 0, 0], [3, 0, 5, 4, 0, 5]],
      [{ loops: [[0, 1, 2]] }]);
    const net = decodeVectorNetworkBlob(blob);
    expect(networkToPaths(net)).toEqual([
      { windingRule: "NONZERO", d: "M0 0L10 0L10 10L0 0Z" },
      { windingRule: "NONE", d: "M20 0C20 5 30 5 30 0" },
    ]);
    // Normgröße → Knotengröße
    expect(networkToPaths(net, { x: 2, y: 1 })[0]!.d).toBe("M0 0L20 0L20 10L0 0Z");
  });
});
