/**
 * Kompakte Übertragung vorberechneter Glyphen (`derived.text.glyphs`).
 *
 * Große Figma-Dateien bringen für jede Instanz die Glyphen ihrer Texte mit; meist sind es dieselben Folgen
 * (gleiche Beschriftung in vielen Instanzen). Gepackt steht jede verschiedene Folge einmal in `glyphRuns`
 * (je Glyphe ein Tupel `[pathId, x, y, fontSize, char?]`), an den Knoten nur ihr Index. Beim Entpacken teilen
 * sich gleiche Folgen dasselbe Array – das spart neben Übertragung und Parse-Zeit auch Speicher.
 * Glyphen gelten wie das ganze Dokument als unveränderlich; geteilte Arrays werden nie an Ort und Stelle geändert.
 */
import type { DerivedText, MoqliDocument, Node } from "./index.ts";

type Glyph = DerivedText["glyphs"][number];
type GlyphTuple = [string, number, number, number] | [string, number, number, number, number];
type Derived = NonNullable<Node["derived"]>;

/** Gepacktes Dokument: wie MoqliDocument, `glyphs` an den Knoten sind Indizes in `glyphRuns` */
export type PackedDocument = MoqliDocument & { glyphRuns: GlyphTuple[][] };

export function isPackedDocument(doc: MoqliDocument): doc is PackedDocument {
  return Array.isArray((doc as Partial<PackedDocument>).glyphRuns);
}

/** Alle Stellen mit vorberechneten Glyphen eines Knotens umschreiben (Text, Overrides in Instanzen, verschachtelt) */
function mapNode(n: Node, text: (t: DerivedText) => DerivedText): Node {
  const derived = n.derived ? mapDerived(n.derived, text) : undefined;
  const overrides = n.component?.overrides;
  const newOv = overrides?.map((o) => (o.props.derived ? { ...o, props: { ...o.props, derived: mapDerived(o.props.derived, text) } } : o));
  if (derived === n.derived && (!overrides || newOv!.every((o, i) => o === overrides[i]))) return n;
  return { ...n, ...(derived ? { derived } : {}), ...(newOv && n.component ? { component: { ...n.component, overrides: newOv } } : {}) };
}

function mapDerived(d: Derived, text: (t: DerivedText) => DerivedText): Derived {
  const t = d.text ? text(d.text) : undefined;
  const inst = d.instance?.map((o) => (o.props.derived ? { ...o, props: { ...o.props, derived: mapDerived(o.props.derived, text) } } : o));
  const instSame = !d.instance || inst!.every((o, i) => o === d.instance![i]);
  if (t === d.text && instSame) return d;
  return { ...d, ...(t ? { text: t } : {}), ...(inst && !instSame ? { instance: inst } : {}) };
}

const tuple = (g: Glyph): GlyphTuple => (g.char === undefined ? [g.pathId, g.x, g.y, g.fontSize] : [g.pathId, g.x, g.y, g.fontSize, g.char]);

/** Gleiche Glyphenfolgen einmal ablegen; Knoten verweisen per Index */
export function packGlyphs(doc: MoqliDocument): MoqliDocument | PackedDocument {
  if (isPackedDocument(doc)) return doc;
  const packer = glyphPacker();
  const nodes: MoqliDocument["nodes"] = {};
  for (const [id, n] of Object.entries(doc.nodes)) nodes[id] = packer.pack(n);
  // `glyphRuns` zuerst: so erkennt der Server gepackte Dokumente am Anfang des JSON, ohne alles zu entpacken
  return packer.any ? ({ glyphRuns: packer.runs, ...doc, nodes } as PackedDocument) : doc;
}

/**
 * Packen Knoten für Knoten mit gemeinsamer Tabelle (wie `packGlyphs`): `pack` liefert den Knoten mit Indizes, `runs`
 * die bisher gesammelten Folgen. Ein zweiter Durchlauf über dieselben Knoten liefert dieselben Indizes – so lässt
 * sich ein gepacktes Dokument Seite für Seite schreiben (erst alle Knoten packen, dann `runs`, dann die Knoten).
 */
export function glyphPacker(): { pack(n: Node): Node; readonly runs: GlyphTuple[][]; readonly any: boolean } {
  const runs: GlyphTuple[][] = [];
  const index = new Map<string, number>();
  let any = false;
  return {
    runs,
    get any() { return any; },
    pack: (n) => mapNode(n, (t) => {
      if (!Array.isArray(t.glyphs) || !t.glyphs.length) return t;
      const list = t.glyphs.map(tuple);
      const key = JSON.stringify(list);
      let i = index.get(key);
      if (i === undefined) { i = runs.length; runs.push(list); index.set(key, i); }
      any = true;
      return { ...t, glyphs: i as unknown as Glyph[] };
    }),
  };
}

/** Verweise wieder durch Glyphen ersetzen; gleiche Folgen teilen sich ein Array */
export function unpackGlyphs(doc: MoqliDocument): MoqliDocument {
  if (!isPackedDocument(doc)) return doc;
  const unpack = glyphUnpacker(doc.glyphRuns);
  const nodes: MoqliDocument["nodes"] = {};
  for (const [id, n] of Object.entries(doc.nodes)) nodes[id] = unpack(n);
  const { glyphRuns: _runs, ...rest } = doc;
  return { ...rest, nodes };
}

/**
 * Entpacken Knoten für Knoten (Laden in Portionen, docs/19 Phase 1.2): gleiches Ergebnis wie `unpackGlyphs`, gleiche
 * Glyphenfolgen und Geometrie-Verweise teilen sich über alle Portionen hinweg ein Array. Ändert die Knoten wie
 * `unpackGlyphs` an Ort und Stelle (Geometrie) und ist deshalb nur für frisch übertragene Knoten gedacht.
 */
export function glyphUnpacker(glyphRuns: PackedDocument["glyphRuns"]): (n: Node) => Node {
  const cache: (Glyph[] | undefined)[] = [];
  const run = (i: number): Glyph[] => (cache[i] ??= (glyphRuns[i] ?? []).map(([pathId, x, y, fontSize, char]) => (char === undefined ? { pathId, x, y, fontSize } : { pathId, x, y, fontSize, char })));
  const share = geometrySharer();
  return (n) => {
    const out = mapNode(n, (t) => (typeof t.glyphs === "number" ? { ...t, glyphs: run(t.glyphs) } : t));
    share(out);
    return out;
  };
}

type Geometry = NonNullable<Derived["fillGeometry"]>;

/**
 * Gleiche Geometrie-Verweise (`fillGeometry`/`strokeGeometry`) teilen sich ein Array. Instanzen tragen sie in
 * `derived.instance` je Kind mit; in großen Dateien sind es Hunderttausende, aber nur wenige Tausend verschiedene.
 * Ändert die Objekte an Ort und Stelle und ist deshalb nur für frisch übertragene Dokumente gedacht (unpackGlyphs).
 */
function geometrySharer(): (n: Node) => void {
  // meist genau ein Pfad: nach pathId je Füllregel nachschlagen, sonst über einen zusammengesetzten Schlüssel
  const one = { nonzero: new Map<string, Geometry>(), evenodd: new Map<string, Geometry>() };
  const many = new Map<string, Geometry>();
  const share = (g: Geometry | undefined): Geometry | undefined => {
    if (!Array.isArray(g) || !g.length) return g;
    let map: Map<string, Geometry>, key: string;
    if (g.length === 1 && one[g[0]!.windingRule]) { map = one[g[0]!.windingRule]; key = g[0]!.pathId; }
    else { map = many; key = g.map((p) => `${p.pathId}\u0000${p.windingRule}`).join("\u0001"); }
    const hit = map.get(key);
    if (hit) return hit;
    map.set(key, g);
    return g;
  };
  const derived = (d: Derived | undefined): void => {
    if (!d) return;
    if (d.fillGeometry) d.fillGeometry = share(d.fillGeometry);
    if (d.strokeGeometry) d.strokeGeometry = share(d.strokeGeometry);
    for (const o of d.instance ?? []) derived(o.props.derived);
  };
  return (n) => {
    derived(n.derived);
    for (const o of n.component?.overrides ?? []) derived(o.props.derived);
  };
}
