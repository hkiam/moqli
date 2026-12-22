/**
 * Welle 16.5/16.6: Animation exportieren – Video-Container (WebM/EBML, MP4/ISO-BMFF) ohne Abhängigkeiten,
 * Bildzeiten, gerade Videogröße, animiertes Dokument je Zeitpunkt, Lottie-Datei und Zielwahl im Dialog.
 */
import { describe, expect, it } from "vitest";
import { buildChildIndex, type MoqliDocument, type Node, type NodeMotion } from "@moqli/model";
import { animationLength, validateLottie } from "@moqli/io-code";
import { concat, ebmlSize, frameTimes, mp4Boxes, muxMp4, muxWebm, type VideoSample } from "../src/videomux.ts";
import { animatedAt, animatedFrames, lottieFile, motionTarget, videoSize } from "../src/motionexport.ts";

const node = (id: string, parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type: "rectangle", name: id, parentId, position: id, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 100, y: 50 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
} as Node);
const LIN = { curve: [0, 0, 1, 1] as [number, number, number, number] };
const fade: NodeMotion = { delay: 100, tracks: { opacity: [{ t: 0, value: 0, easing: LIN }, { t: 400, value: 1 }] } };
const view = (nodes: Node[]) => {
  const doc = {
    modelVersion: 1, name: "t", rootId: "page", paths: {}, assets: {}, styles: {}, variables: {}, variableCollections: {},
    nodes: Object.fromEntries([node("page", null, { type: "page" }), node("s1", "page", { type: "frame", name: "Start", transform: [1, 0, 0, 1, 0, 0] }), node("s2", "page", { type: "frame", name: "Ohne", transform: [1, 0, 0, 1, 300, 0] }), ...nodes].map((n) => [n.id, n])),
  } as unknown as MoqliDocument;
  return { doc, children: buildChildIndex(doc) };
};
const samples = (n: number, fps = 30): VideoSample[] => Array.from({ length: n }, (_, i) => ({ data: Uint8Array.from([i, i, i]), timestamp: Math.round((i * 1e6) / fps), key: i % 60 === 0 }));

/** EBML-Elemente der obersten Ebene eines Bereichs: [ID, Länge, Start der Nutzdaten] */
function ebml(b: Uint8Array, from = 0, to = b.length): { id: number; size: number; at: number }[] {
  const out: { id: number; size: number; at: number }[] = [];
  const vint = (o: number, keepMarker: boolean) => { const first = b[o]!; let len = 1; while (len <= 8 && !(first & (0x80 >> (len - 1)))) len++; let v = keepMarker ? first : first & (0xff >> len); for (let i = 1; i < len; i++) v = v * 256 + b[o + i]!; return { v, len }; };
  for (let o = from; o < to;) {
    const id = vint(o, true); const size = vint(o + id.len, false);
    out.push({ id: id.v, size: size.v, at: o + id.len + size.len });
    o += id.len + size.len + size.v;
  }
  return out;
}

describe("WebM", () => {
  it("EBML-Längen in kürzester Form", () => {
    expect([...ebmlSize(0)]).toEqual([0x80]);
    expect([...ebmlSize(126)]).toEqual([0xfe]);
    expect([...ebmlSize(127)]).toEqual([0x40, 0x7f]);
    expect([...ebmlSize(300)]).toEqual([0x41, 0x2c]);
  });
  it("Kopf, Segment mit Info, Spur und Clustern an Schlüsselbildern", () => {
    const w = muxWebm({ width: 320, height: 240, fps: 30, codec: "V_VP9" }, samples(90));
    const top = ebml(w);
    expect(top.map((e) => e.id)).toEqual([0x1a45dfa3, 0x18538067]);
    expect(new TextDecoder().decode(w)).toContain("webm");
    const seg = top[1]!;
    expect(seg.at + seg.size).toBe(w.length);
    const inner = ebml(w, seg.at, seg.at + seg.size);
    expect(inner.map((e) => e.id)).toEqual([0x1549a966, 0x1654ae6b, 0x1f43b675, 0x1f43b675]);
    expect(new TextDecoder().decode(w.slice(inner[1]!.at, inner[1]!.at + inner[1]!.size))).toContain("V_VP9");
    const blocks = inner.slice(2).flatMap((c) => ebml(w, c.at, c.at + c.size).filter((e) => e.id === 0xa3));
    expect(blocks).toHaveLength(90);
    // zweiter Cluster beginnt beim Schlüsselbild nach 2 s, Block mit Schlüsselbild-Flag
    const c2 = ebml(w, inner[3]!.at, inner[3]!.at + inner[3]!.size);
    expect(c2[0]!.id).toBe(0xe7);
    expect(w[c2[0]!.at]! * 256 + w[c2[0]!.at + 1]!).toBe(2000);
    expect(w[c2[1]!.at + 3]).toBe(0x80);
  });
});

describe("MP4", () => {
  const avcC = Uint8Array.from([1, 0x42, 0xc0, 0x1f, 0xff, 0xe0]);
  const s = samples(45);
  const m = muxMp4({ width: 320, height: 240, fps: 30, avcC }, s);
  const boxes = mp4Boxes(m);
  const find = (t: string) => boxes.find((b) => b.type === t)!;
  const dv = new DataView(m.buffer, m.byteOffset, m.byteLength);
  it("ftyp, moov vor mdat, vollständiger Spurbaum", () => {
    expect(boxes.filter((b) => b.depth === 0).map((b) => b.type)).toEqual(["ftyp", "moov", "mdat"]);
    for (const t of ["mvhd", "trak", "tkhd", "mdia", "mdhd", "hdlr", "minf", "vmhd", "dinf", "stbl", "stsd", "stts", "stss", "stsc", "stsz", "stco"]) expect(find(t), t).toBeDefined();
    expect(boxes.filter((b) => b.depth === 0).reduce((a, b) => a + b.size, 0)).toBe(m.length);
  });
  it("Chunk-Versatz zeigt auf die Bilddaten, Größen und Schlüsselbilder stimmen", () => {
    const stco = find("stco");
    const offset = dv.getUint32(stco.at + 16);
    expect(offset).toBe(find("mdat").at + 8);
    expect([...m.slice(offset, offset + 6)]).toEqual([0, 0, 0, 1, 1, 1]);
    const stsz = find("stsz");
    expect(dv.getUint32(stsz.at + 16)).toBe(45);
    expect(dv.getUint32(stsz.at + 20)).toBe(3);
    const stss = find("stss");
    expect(dv.getUint32(stss.at + 12)).toBe(1);
    expect(dv.getUint32(stss.at + 16)).toBe(1);
    const stts = find("stts");
    expect([dv.getUint32(stts.at + 16), dv.getUint32(stts.at + 20)]).toEqual([45, 3000]);
    const mvhd = find("mvhd");
    expect(dv.getUint32(mvhd.at + 24)).toBe(1500);
    expect(new TextDecoder().decode(m.slice(find("stsd").at, find("stsd").at + find("stsd").size))).toContain("avcC");
  });
  it("concat fügt Teile zusammen", () => expect([...concat([Uint8Array.from([1]), Uint8Array.from([2, 3])])]).toEqual([1, 2, 3]));
});

describe("Bilder und Größe", () => {
  it("Bildzeiten mit Endzustand, mindestens ein Bild", () => {
    expect(frameTimes(100, 30)).toEqual([0, 1000 / 30, 2000 / 30, 100]);
    expect(frameTimes(0, 60)).toEqual([0]);
    expect(frameTimes(1000, 24)).toHaveLength(25);
  });
  it("gerade Maße, Skalierung, Grenze 4096 px", () => {
    expect(videoSize(101, 51, 1)).toEqual({ width: 102, height: 52 });
    expect(videoSize(100, 50, 2)).toEqual({ width: 200, height: 100 });
    expect(videoSize(5000, 100, 2).width).toBe(4096);
  });
});

describe("Animiertes Dokument und Ziel", () => {
  const v = view([node("a", "s1", { motion: fade }), node("b", "s2")]);
  it("Zustand je Zeit mit Verzögerung, Kinderlisten nachgezogen", () => {
    expect(animatedAt(v, "s1", 0).doc.nodes["a"]!.opacity).toBe(0);
    const mid = animatedAt(v, "s1", 300);
    expect(mid.doc.nodes["a"]!.opacity).toBeCloseTo(0.5);
    expect(mid.children.get("s1")![0]!.opacity).toBeCloseTo(0.5);
    expect(animatedAt(v, "s2", 300)).toBe(v);
    expect(animationLength(v.doc, "s1")).toBe(500);
  });
  it("Frames mit Animation und Vorauswahl aus der Auswahl", () => {
    const frames = animatedFrames(v.doc, v.children, "page");
    expect(frames.map((f) => f.id)).toEqual(["s1"]);
    expect(motionTarget(v.doc, frames, ["a"])).toBe("s1");
    expect(motionTarget(v.doc, frames, ["b"])).toBe("s1");
    expect(motionTarget(v.doc, [], ["a"])).toBeUndefined();
  });
  it("Lottie-Datei: gültiges JSON, Name aus der Ebene", () => {
    const f = lottieFile(v.doc, "s1", "Start/Screen", 30);
    expect(f.name).toBe("Start-Screen.json");
    expect(f.type).toBe("application/json");
    const json = JSON.parse(new TextDecoder().decode(f.data));
    expect(validateLottie(json)).toEqual([]);
    expect(json.op).toBe(15);
  });
});
