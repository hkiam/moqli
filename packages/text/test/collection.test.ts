import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { collectionSize, extractFace, isCollection, postscriptName, readFont, singleFace } from "../src/index.ts";

const req = createRequire(import.meta.url);
const interDir = dirname(req.resolve("@expo-google-fonts/inter/package.json", { paths: [join(import.meta.dirname, "../../../apps/server")] }));
const regular = new Uint8Array(readFileSync(join(interDir, "400Regular/Inter_400Regular.ttf")));
const semi = new Uint8Array(readFileSync(join(interDir, "600SemiBold/Inter_600SemiBold.ttf")));

/** Sammlung aus Einzelschriften bauen: Kopf, dann jede Schrift mit um ihren Platz verschobenen Tabellenzeigern */
function makeCollection(fonts: Uint8Array[]): Uint8Array {
  const head = 12 + 4 * fonts.length;
  const out = new Uint8Array(head + fonts.reduce((s, f) => s + f.length, 0));
  const dv = new DataView(out.buffer);
  out.set([0x74, 0x74, 0x63, 0x66]); dv.setUint32(4, 0x00010000); dv.setUint32(8, fonts.length);
  let at = head;
  fonts.forEach((f, i) => {
    dv.setUint32(12 + 4 * i, at);
    out.set(f, at);
    const n = dv.getUint16(at + 4);
    for (let k = 0; k < n; k++) { const r = at + 12 + 16 * k + 8; dv.setUint32(r, dv.getUint32(r) + at); }
    at += f.length;
  });
  return out;
}

describe("Schriftsammlungen", () => {
  const ttc = makeCollection([regular, semi]);
  it("erkennt Sammlungen und löst Schnitte heraus", () => {
    expect(isCollection(ttc)).toBe(true);
    expect(isCollection(regular)).toBe(false);
    expect(collectionSize(ttc)).toBe(2);
    expect(readFont(extractFace(ttc, 0)).info).toMatchObject({ family: "Inter", weight: 400 });
    expect(readFont(extractFace(ttc, 1)).info).toMatchObject({ family: "Inter", weight: 600 });
  });
  it("wählt den Schnitt über den PostScript-Namen", () => {
    expect(postscriptName(regular)).toBe("Inter-Regular");
    expect(readFont(singleFace(ttc, "Inter-SemiBold")).info.weight).toBe(600);
    expect(singleFace(regular)).toBe(regular);
  });
  const sys = "/System/Library/Fonts/Avenir Next.ttc";
  it.skipIf(!existsSync(sys))("liest eine echte Systemsammlung (macOS)", () => {
    const bytes = new Uint8Array(readFileSync(sys));
    expect(collectionSize(bytes)).toBeGreaterThan(1);
    expect(readFont(singleFace(bytes, "AvenirNext-Bold")).info).toMatchObject({ family: "Avenir Next", weight: 700 });
  });
});
