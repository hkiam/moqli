/**
 * Binärformate innerhalb der Kiwi-Message.
 *
 * Pfad-Blob ("commandsBlob"): Folge aus Befehlsbyte + float32 LE Koordinaten.
 *   0 = Z (0 Werte), 1 = M (2), 2 = L (2), 3 = Q (4), 4 = C (6)
 * Wird für fillGeometry, strokeGeometry und Glyphen (in Em-Einheiten) verwendet.
 */
export type PathCommand =
  | ["Z"]
  | ["M", number, number]
  | ["L", number, number]
  | ["Q", number, number, number, number]
  | ["C", number, number, number, number, number, number];

const ARITY = [0, 2, 2, 4, 6] as const;
const NAMES = ["Z", "M", "L", "Q", "C"] as const;

export function decodePathBlob(bytes: Uint8Array): PathCommand[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out: PathCommand[] = [];
  let o = 0;
  while (o < bytes.length) {
    const op = bytes[o++]!;
    const arity = ARITY[op as 0];
    if (arity === undefined) throw new Error(`Unbekannter Pfadbefehl ${op} an Offset ${o - 1}`);
    if (o + arity * 4 > bytes.length) throw new Error("Pfad-Blob abgeschnitten");
    const values: number[] = [];
    for (let i = 0; i < arity; i++, o += 4) values.push(view.getFloat32(o, true));
    out.push([NAMES[op as 0], ...values] as PathCommand);
  }
  return out;
}

const fmt = (n: number): string => {
  const r = Math.round(n * 1000) / 1000;
  return Object.is(r, -0) ? "0" : String(r);
};

/** SVG-Pfaddaten; ein führendes Z (kommt bei Glyphen vor) wird weggelassen. */
export function pathToSvg(cmds: PathCommand[]): string {
  const parts: string[] = [];
  for (const [i, c] of cmds.entries()) {
    if (c[0] === "Z" && i === 0) continue;
    parts.push(c[0] + (c.length > 1 ? (c.slice(1) as number[]).map(fmt).join(" ") : ""));
  }
  return parts.join("");
}

/**
 * Vector-Network-Blob (für späteres Bearbeiten; Darstellung nutzt fillGeometry).
 * Aufbau: u32 vertexCount, segmentCount, regionCount, styleCount (?)
 *   Vertex:  u32 styleId, f32 x, f32 y
 *   Segment: u32 styleId, u32 start, f32 tsx, f32 tsy, u32 end, f32 tex, f32 tey
 *   Region:  u32 styleId|windingRule, u32 loopCount, je Loop: u32 n, n × u32 segmentIndex
 * Noch nicht vollständig verifiziert – siehe Test.
 */
export interface VectorNetwork {
  vertices: { x: number; y: number; style: number }[];
  segments: { start: number; end: number; tangentStart: [number, number]; tangentEnd: [number, number]; style: number }[];
  regions: { style: number; windingRule: "NONZERO" | "ODD"; loops: number[][] }[];
}

export function decodeVectorNetworkBlob(bytes: Uint8Array): VectorNetwork {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let o = 0;
  const u32 = () => { const x = v.getUint32(o, true); o += 4; return x; };
  const f32 = () => { const x = v.getFloat32(o, true); o += 4; return x; };
  const vertexCount = u32(), segmentCount = u32(), regionCount = u32();
  const vertices: VectorNetwork["vertices"] = [];
  for (let i = 0; i < vertexCount; i++) { const style = u32(); vertices.push({ style, x: f32(), y: f32() }); }
  const segments: VectorNetwork["segments"] = [];
  for (let i = 0; i < segmentCount; i++) {
    const style = u32();
    const start = u32(); const tangentStart: [number, number] = [f32(), f32()];
    const end = u32(); const tangentEnd: [number, number] = [f32(), f32()];
    segments.push({ style, start, end, tangentStart, tangentEnd });
  }
  const regions: VectorNetwork["regions"] = [];
  for (let i = 0; i < regionCount; i++) {
    const packed = u32();
    const loops: number[][] = [];
    const loopCount = u32();
    for (let l = 0; l < loopCount; l++) { const n = u32(); const loop: number[] = []; for (let k = 0; k < n; k++) loop.push(u32()); loops.push(loop); }
    regions.push({ style: packed >> 1, windingRule: packed & 1 ? "NONZERO" : "ODD", loops });
  }
  return { vertices, segments, regions };
}

/** Pfad eines Vektornetzes: geschlossene Flächen (mit Füllregel) oder offene Linienzüge (`windingRule` NONE) */
export interface NetworkPath { windingRule: "NONZERO" | "EVENODD" | "NONE"; d: string }

/**
 * Vektornetz → SVG-Pfade im Knotenraum. Flächen (Regionen) werden je Region zu einem Pfad mit allen Schleifen;
 * Segmente, die in keiner Region liegen, ergeben offene Linienzüge. `scale` rechnet von Figmas `normalizedSize`
 * auf die Knotengröße um.
 */
export function networkToPaths(net: VectorNetwork, scale: { x: number; y: number } = { x: 1, y: 1 }): NetworkPath[] {
  const pt = (x: number, y: number) => `${fmt(x * scale.x)} ${fmt(y * scale.y)}`;
  const vtx = (i: number) => net.vertices[i];
  /** Segment von `from` aus zeichnen (rückwärts, wenn es an `from` endet) */
  const seg = (s: VectorNetwork["segments"][number], reverse: boolean): string => {
    const a = vtx(reverse ? s.end : s.start)!, b = vtx(reverse ? s.start : s.end)!;
    const ta = reverse ? s.tangentEnd : s.tangentStart, tb = reverse ? s.tangentStart : s.tangentEnd;
    if (!ta[0] && !ta[1] && !tb[0] && !tb[1]) return `L${pt(b.x, b.y)}`;
    return `C${pt(a.x + ta[0], a.y + ta[1])} ${pt(b.x + tb[0], b.y + tb[1])} ${pt(b.x, b.y)}`;
  };
  const loop = (ids: number[]): string => {
    const segs = ids.map((i) => net.segments[i]).filter((s): s is VectorNetwork["segments"][number] => !!s && !!vtx(s.start) && !!vtx(s.end));
    if (!segs.length) return "";
    // Startpunkt: der Punkt des ersten Segments, der nicht am zweiten hängt
    const first = segs[0]!, second = segs[1];
    let at = second && (first.start === second.start || first.start === second.end) ? first.end : first.start;
    let d = `M${pt(vtx(at)!.x, vtx(at)!.y)}`;
    for (const s of segs) {
      const reverse = s.start !== at && s.end === at;
      if (s.start !== at && s.end !== at) { at = s.start; d += `M${pt(vtx(at)!.x, vtx(at)!.y)}`; }
      d += seg(s, reverse);
      at = reverse ? s.start : s.end;
    }
    return d + "Z";
  };
  const out: NetworkPath[] = [];
  const used = new Set<number>();
  for (const r of net.regions) {
    for (const l of r.loops) for (const i of l) used.add(i);
    const d = r.loops.map(loop).join("");
    if (d) out.push({ windingRule: r.windingRule === "ODD" ? "EVENODD" : "NONZERO", d });
  }
  // offene Linienzüge: aufeinanderfolgende Segmente verketten
  let d = "", at = -1;
  for (const [i, s] of net.segments.entries()) {
    if (used.has(i) || !vtx(s.start) || !vtx(s.end)) continue;
    const reverse = s.start !== at && s.end === at;
    if (s.start !== at && !reverse) d += `M${pt(vtx(s.start)!.x, vtx(s.start)!.y)}`;
    d += seg(s, reverse);
    at = reverse ? s.start : s.end;
  }
  if (d) out.push({ windingRule: "NONE", d });
  return out;
}
