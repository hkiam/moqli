/**
 * Szene einer Seite für den Viewer:
 * - je oberstem Knoten ein aufgezeichnetes SkPicture (einmal aufnehmen, bei jedem Frame nur abspielen)
 * - flache Trefferliste aller sichtbaren Knoten inkl. Instanz-Inhalten mit Weltkoordinaten
 */
import type { Canvas, CanvasKit, SkPicture as Picture } from "canvaskit-wasm";
import { multiply, resolveTree, type Matrix, type MoqliDocument, type Node, type ResolvedNode } from "@moqli/model";
import { drawNode, drawNodeSplit, drawNodeSteps, largestFontSize, ROOT_DRAW_STATE, type DrawState, type RenderContext } from "@moqli/render";
import { componentRefs, onlyUnseenChange, topsUsingComponents } from "./componentrefs.ts";
import { patternSourcesOf } from "./editing.ts";

export interface Rect { x: number; y: number; w: number; h: number }

export interface Hit {
  address: string;
  node: Node;
  /** Elternknoten im aufgelösten Baum (für Code und CSS im Kontext). */
  parent: Node | undefined;
  resolved: ResolvedNode;
  world: Matrix;
  bounds: Rect;
  depth: number;
  /** Adresse des obersten Frames (für relative Maße). */
  topAddress: string;
  /** ausgeblendet (selbst oder ein Vorfahr): nicht gezeichnet, nicht auf der Fläche anklickbar, aber in der Ebenenliste wählbar */
  hidden?: boolean;
}

export interface PageScene {
  /** `clip`: nur diesen Bereich zeigen (Fokusansicht auf eine verschachtelte Ebene) */
  pictures: { picture: Picture; bounds: Rect; top: string; clip?: Rect }[];
  /** sichtbare Ebenen (Trefferprüfung, Auswahlrahmen) */
  hits: Hit[];
  /** alle Ebenen, auch ausgeblendete (Auswahl aus der Ebenenliste wie in Figma; `hidden` markiert sie) */
  byAddress: Map<string, Hit>;
  bounds: Rect;
  dispose(): void;
}

function aabb(m: Matrix, w: number, h: number): Rect {
  const xs = [m[4], m[0] * w + m[4], m[2] * h + m[4], m[0] * w + m[2] * h + m[4]];
  const ys = [m[5], m[1] * w + m[5], m[3] * h + m[5], m[1] * w + m[3] * h + m[5]];
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

const union = (a: Rect | undefined, b: Rect): Rect => {
  if (!a) return { ...b };
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
};

/** Bereich inkl. Schatten-Überstand, damit Bilder beim Abspielen nicht abgeschnitten werden. */
function inflate(r: Rect, n: Node): Rect {
  let pad = 0;
  for (const e of n.effects) {
    if (e.visible && e.type === "drop-shadow") pad = Math.max(pad, e.radius * 1.5 + Math.abs(e.offset.x) + Math.abs(e.offset.y) + e.spread);
    if (e.visible && e.type === "layer-blur") pad = Math.max(pad, Math.max(e.radius, e.progressive?.startRadius ?? 0) * 1.5);
  }
  return { x: r.x - pad, y: r.y - pad, w: r.w + 2 * pad, h: r.h + 2 * pad };
}

/**
 * Detailstufen (docs/19 „Stand Strang AA“): Bei kleinem Zoom rastert das Übersichtsraster einen Frame aus einer
 * vereinfachten Aufzeichnung – Ebenen unter einem halben Gerätepixel entfallen, unlesbar kleine Texte werden Balken, Schatten und
 * Unschärfen mit einem Rand unter 2 Gerätepixeln entfallen (sie kosten je eine eigene Zeichenebene).
 * Gilt nur für Rasterstufen bis `maxScale` (darüber volle Genauigkeit) und nur, wenn der Frame genug Ebenen hat und
 * die vereinfachte Fassung deutlich weniger zeichnet. `maxScale` = 2^-1,5 ≈ 0,354 liegt genau auf einer Rasterstufe
 * (`rasterScale`: halbe Zweierpotenzen), die Stufen 0,354 / 0,177 / 0,088 / … also auch: Mit 0,35 lag die Rasterstufe 0,088
 * knapp über der Stufe 0,0875 und nahm die Aufzeichnung für 0,175 – bei großen Frames über dem Anteil `maxShare`, also das
 * volle Bild je Kachel (≈ 1,2 s, T353; Strang AD).
 */
export const DETAIL = { maxScale: Math.SQRT1_2 / 2, minPx: 0.5, textPx: 2, effectPx: 2, minLayers: 200, maxShare: 0.6, perPicture: 3 };

/**
 * Vereinfachte Aufzeichnung eines Bildes für eine Stufe: `picture` fertig (`null`: lohnt sich nicht), `run`: Aufzeichnung
 * in Arbeit (schrittweise, Strang AG) mit dem Render-Kontext, aus dem sie zeichnet
 */
interface DetailEntry {
  share: number;
  picture?: Picture | null;
  run?: { rec: InstanceType<CanvasKit["PictureRecorder"]>; steps: Generator<void, void>; pathCache: RenderContext["pathCache"] };
}

/** vereinfachte Aufzeichnungen je Bild und Rasterstufe; werden mit dem Bild freigegeben */
const details = new WeakMap<Picture, Map<number, DetailEntry>>();

/** angefangene Aufzeichnung verwerfen (eigene Pfade gibt der Generator im `finally` frei) */
function abortDetail(e: DetailEntry): void {
  if (!e.run) return;
  const { rec, steps } = e.run;
  delete e.run;
  steps.return();
  rec.delete();
}

/** Bild samt seiner vereinfachten Aufzeichnungen und Teilbilder freigeben */
function freePicture(p: Picture): void {
  const d = details.get(p);
  if (d) { for (const x of d.values()) { abortDetail(x); x.picture?.delete(); } details.delete(p); }
  const c = composites.get(p);
  if (c) { releaseComposite(c); composites.delete(p); }
  p.delete();
}

/**
 * Teilbilder großer Frames (Strang AI): Ein Frame mit vielen Ebenen wird nicht am Stück aufgezeichnet, sondern als
 * eigene Ebene (Transformation, Füllung, Beschnitt, Kontur – `drawNodeSplit`) plus je einer Gruppe seiner Kinder ein
 * eigenes Bild, das die Aufzeichnung des Frames nur abspielt. Große Kinder (Abschnitte) werden ebenso zerlegt. Ändert
 * sich eine Ebene, zeichnet die Szene nur die Gruppe neu auf, die sie enthält, und setzt die Bilder darüber aus den
 * übrigen (unveränderten) Teilbildern neu zusammen – bei 8.000 Ebenen wenige ms statt ≈ 1 s. Abspielen ist pixelgleich:
 * Die Teilbilder enthalten genau die Befehle, die sonst an derselben Stelle der Aufzeichnung stünden (Leinwandzustand
 * des Elternknotens gilt beim Abspielen wie beim Zeichnen; der Renderer liest den Zustand der Leinwand nie).
 */
interface Group {
  /** IDs der Kinder in Zeichenreihenfolge, `|`-getrennt (Wiederverwendung nur bei gleicher Gruppe) */
  key: string;
  ids: string[];
  picture: Picture;
  /** zerlegtes Kind (Gruppe aus genau einem Kind): dessen Teilbilder, für das Fortschreiben darunter */
  sub?: Composite;
  /** beim Aufzeichnen fehlende Bilder (kommen sie an, wird die Gruppe neu aufgezeichnet) */
  missing?: Set<string>;
  /** Anzahl Zusammensetzungen, die die Gruppe halten (alte und neue Szene teilen sich unveränderte Gruppen) */
  refs: number;
  /** vereinfachte Fassungen für Detailstufen (Strang AM), Schlüssel Stufe und Maßstab der Eltern (`lodKey`) */
  lod?: Map<string, Picture>;
}
interface Composite {
  /** Modes für die Kinder (JSON): ändern sie sich, gilt keine Gruppe mehr */
  modes: string;
  groups: Group[];
}

/** Teilbilder je Bild eines obersten Frames; werden mit ihm freigegeben */
const composites = new WeakMap<Picture, Composite>();

function releaseComposite(c: Composite): void {
  for (const g of c.groups) releaseGroup(g);
  c.groups.length = 0;
}
function releaseGroup(g: Group): void {
  if (--g.refs > 0) return;
  g.picture.delete();
  if (g.lod) { for (const p of g.lod.values()) p.delete(); g.lod.clear(); }
  if (g.sub) releaseComposite(g.sub);
}

/**
 * Grenzen der Zerlegung (Ebenen = sichtbare Treffer im Teilbaum): oberste Frames ab `top` Ebenen, darin Kinder ab
 * `child` Ebenen als eigene Zerlegung; übrige Kinder in Gruppen bis etwa `run` Ebenen. Gruppen enden zusätzlich
 * nach einem Kind, dessen ID-Hash durch `cut` teilbar ist – so verschiebt eine neue bzw. gelöschte Ebene nur die
 * Grenzen ihrer eigenen Gruppe, nicht aller folgenden.
 */
export const SPLIT = { top: 2000, child: 400, run: 150, cut: 8 };
/** Vergleichsschalter `localStorage["moqli.teilbilder"]="0"`: ohne Teilbilder (E2E `E2E_TEILBILDER=0`) */
const SPLIT_SWITCH = (() => { try { return globalThis.localStorage?.getItem("moqli.teilbilder") ?? ""; } catch { return ""; } })();

/**
 * Frame- und Teilbilder mit räumlichem Index aufzeichnen (Strang AI): `beginRecording(..., true)` legt einen R-Baum über
 * die Zeichenbefehle und verkleinert den Cull-Rahmen auf den Inhalt. Beim Abspielen spielt Skia dann nur Befehle im
 * sichtbaren Bereich ab; ohne Index legte jede Ebene mit Deckkraft oder Schatten auch außerhalb des Bildschirms eine
 * Zwischenebene in Bildschirmgröße an (`saveLayer` ohne Grenzen) – bei 8.000 Ebenen ≈ 1,3 s je Bild mit Grafikkarte, auch
 * bei 200 % Zoom. Vergleich ohne: `localStorage["moqli.rtree"]="0"`.
 */
export const RECORD = { bounds: (() => { try { return globalThis.localStorage?.getItem("moqli.rtree") !== "0"; } catch { return true; } })() };

/** Zähler (E2E: `window.__moqliSplit`): neu aufgezeichnete bzw. übernommene Gruppen, Zusammensetzungen */
export const splitCounts = { recorded: 0, reused: 0, composed: 0, hitsSplit: 0 };
try { (globalThis as { __moqliSplit?: typeof splitCounts }).__moqliSplit = splitCounts; } catch { /* ohne globalThis */ }

/** Zähler der vereinfachten Aufzeichnungen (E2E: `window.__moqliDetail`): fertig, Schritte, längster Schritt, abgebrochen */
export const detailCounts = { recorded: 0, steps: 0, longestStepMs: 0, aborted: 0, recordMs: 0, groupsRecorded: 0, groupsReused: 0 };

interface TopPart {
  /** ID des obersten Knotens (auch bei ausgeblendeten Teilen ohne Bild) */
  top: string;
  picture?: { picture: Picture; bounds: Rect; top: string };
  hits: Hit[]; hidden: Hit[]; bounds?: Rect;
  /** Bilder, die beim Aufzeichnen fehlten: kommen sie an, wird nur dieser Frame neu aufgezeichnet (refreshPageScene) */
  missing?: Set<string>;
  /** Knoten beim Aufzeichnen und Treffer je direktem Kind (Strang AI: nur geänderte Kinder neu einsammeln) */
  raw?: Node;
  segs?: HitSeg[];
  /**
   * aus `base` fortgeschrieben: nur diese Treffer sind gegenüber `base` weg bzw. neu (Adressindex der Szene, Strang AI);
   * wird beim Zusammensetzen der Szene gelöscht (sonst hielte jeder Teil seine Vorgänger fest)
   */
  delta?: TopDelta;
}

interface TopDelta { base: TopPart; gone: Hit[]; hidden: Hit[]; hits: Hit[] }

/** Treffer eines direkten Kindes eines obersten Frames (sichtbare, ausgeblendete), aufgelöster Teilbaum */
interface HitSeg {
  id: string;
  r: ResolvedNode;
  hits: Hit[];
  hidden: Hit[];
  /** Ebenen je Adresse im Teilbaum (sichtbare Treffer), erst bei Bedarf gezählt */
  weights?: Map<string, number>;
  /**
   * Treffer je Kind dieses Kindes (Strang AN): großes Kind, das schon einmal geändert wurde – `hits`/`hidden` sind dann
   * die Treffer des Kindes selbst gefolgt von denen der `kids` (dieselben Objekte), `r` ist aus deren `r` zusammengesetzt
   */
  kids?: HitSeg[];
}

/** interne Felder einer Szene (für schrittweise Aktualisierung) */
type SceneInternals = PageScene & {
  parts?: Map<string, TopPart>; list?: TopPart[]; owned?: Set<Picture>; ctx?: RenderContext; pageId?: string; doc?: MoqliDocument; indexMoved?: boolean;
  /** Beginn der Treffer jedes Teils in `hits` (Länge `list.length + 1`), für das Fortschreiben in der Nachfolgerin */
  starts?: number[];
};

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

/** Tiefensuche über einen aufgelösten Teilbaum (siehe `collectHits`); `prune` gemerkt je Einsammeln */
function hitWalker(topAddress: string) {
  /** Baum ohne ausgeblendete Ebenen (nur neue Hüllen, keine erneute Auflösung) */
  const pruned = new Map<ResolvedNode, ResolvedNode>();
  const prune = (r: ResolvedNode): ResolvedNode => {
    let out = pruned.get(r);
    if (out) return out;
    const kids = r.children.filter((c) => c.node.visible);
    out = { ...r, children: kids.map(prune) };
    pruned.set(r, out);
    return out;
  };
  const walk = (r: ResolvedNode, parentWorld: Matrix, parent: Node | undefined, depth: number, hiddenAbove: boolean, hits: Hit[], hidden: Hit[]) => {
    const world = multiply(parentWorld, r.node.transform);
    const off = hiddenAbove || !r.node.visible;
    const h: Hit = { address: r.address, node: r.node, parent, resolved: off ? r : prune(r), world, bounds: aabb(world, r.node.size.x, r.node.size.y), depth, topAddress };
    if (off) hidden.push({ ...h, hidden: true }); else hits.push(h);
    const kids = r.node.autoLayout?.reverseZIndex && !r.children.some((c) => c.node.isMask) ? [...r.children].reverse() : r.children;
    for (const c of kids) walk(c, world, r.node, depth + 1, off, hits, hidden);
  };
  return { prune, walk };
}

/**
 * Treffer eines obersten Knotens (Tiefensuche, Kinder nach Eltern → später gezeichnet = weiter oben). Einmal mit
 * ausgeblendeten Ebenen auflösen; sichtbare Treffer bekommen einen Baum ohne die ausgeblendeten (wie bisher für
 * Code, Export und Auswahl), ausgeblendete kommen getrennt (nur zum Wählen aus der Ebenenliste).
 */
export function collectHits(ctx: Pick<RenderContext, "doc" | "children">, n: Node): { hits: Hit[]; hidden: Hit[] } {
  const { hits, hidden } = runNow(collectTop(ctx, n));
  return { hits, hidden };
}

/** Treffer am Stück (Instanzen und ausgeblendete oberste Knoten) */
function collectWhole(ctx: Pick<RenderContext, "doc" | "children">, n: Node): { hits: Hit[]; hidden: Hit[] } {
  const hits: Hit[] = [], hidden: Hit[] = [];
  const tree = resolveTree(ctx.doc, n.id, { children: ctx.children, includeHidden: true });
  if (!tree) return { hits, hidden };
  hitWalker(tree.address).walk(tree, IDENTITY, undefined, 0, false, hits, hidden);
  return { hits, hidden };
}

/** gleicher linearer Teil (Drehung, Skalierung) – Verschiebung darf sich unterscheiden */
const sameLinear = (a: Matrix, b: Matrix) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3];

/**
 * Treffer eines Kindes um (dx, dy) verschieben (der Frame wurde verschoben): neue Weltmatrix und neuer Rahmen je Treffer,
 * die Treffer-Objekte bleiben (Adressindex unverändert). Alte Matrizen werden nicht verändert – wer sie hält (z. B. der
 * Anfang eines Ziehvorgangs), rechnet weiter mit dem Stand von damals.
 */
function shiftSeg(s: HitSeg, dx: number, dy: number): void {
  for (const list of [s.hits, s.hidden]) for (const h of list) {
    const w = h.world;
    h.world = [w[0], w[1], w[2], w[3], w[4] + dx, w[5] + dy];
    h.bounds = { x: h.bounds.x + dx, y: h.bounds.y + dy, w: h.bounds.w, h: h.bounds.h };
  }
}

interface Collected { hits: Hit[]; hidden: Hit[]; segs?: HitSeg[]; delta?: TopDelta }

/**
 * Treffer eines obersten Knotens je direktem Kind (Strang AI): gleiches Ergebnis wie am Stück, aber jedes Kind wird
 * für sich aufgelöst (außerhalb von Instanzen ist ein Teilbaum unabhängig vom Weg dorthin) und gibt danach ab (`yield`,
 * Aufbau in Portionen). Mit `old`/`dirty`: Kinder, in deren Teilbaum sich nichts geändert hat, behalten ihre Treffer
 * (der Frame selbst darf sich ändern; wird er nur verschoben, wandern ihre Treffer mit).
 */
function* collectTop(ctx: Pick<RenderContext, "doc" | "children">, n: Node, old?: TopPart, dirty?: Set<string>): Generator<void, Collected> {
  if (n.type === "instance" || !n.visible) return collectWhole(ctx, n);
  const top = resolveTree(ctx.doc, n.id, { children: ctx.children, includeHidden: true, maxDepth: 0, root: n });
  if (!top?.node.visible) return collectWhole(ctx, n);
  const world = multiply(IDENTITY, top.node.transform);
  const w = hitWalker(top.address);
  const reuse = old?.segs && old.raw && dirty && sameLinear(old.raw.transform, n.transform) ? new Map(old.segs.map((s) => [s.id, s])) : undefined;
  // Frame verschoben: übernommene Treffer mitverschieben statt neu einzusammeln
  const dx = reuse ? n.transform[4] - old!.raw!.transform[4] : 0, dy = reuse ? n.transform[5] - old!.raw!.transform[5] : 0;
  const segs: HitSeg[] = [];
  const gone: Hit[] = [], addedHits: Hit[] = [], addedHidden: Hit[] = [];
  for (const k of ctx.children.get(n.id) ?? []) {
    const prev = reuse?.get(k.id);
    if (prev && !dirty!.has(k.id)) {
      reuse!.delete(k.id);
      // Elternknoten der Kinder ist der (ggf. geänderte) Frame selbst
      const first = prev.r.node.visible ? prev.hits[0] : prev.hidden[0];
      if (first) first.parent = top.node;
      if (dx || dy) shiftSeg(prev, dx, dy);
      segs.push(prev);
      continue;
    }
    if (prev) reuse!.delete(k.id);
    const got = yield* collectSeg(ctx, w, k, prev, world, top.node, 1, dirty);
    if (got.seg) segs.push(got.seg);
    for (const h of got.gone) gone.push(h);
    for (const h of got.hits) addedHits.push(h);
    for (const h of got.hidden) addedHidden.push(h);
    yield;
  }
  const pruned: ResolvedNode = { ...top, children: segs.flatMap((s) => (s.r.node.visible ? [s.hits[0]!.resolved] : [])) };
  const topHit: Hit = { address: top.address, node: top.node, parent: undefined, resolved: pruned, world, bounds: aabb(world, top.node.size.x, top.node.size.y), depth: 0, topAddress: top.address };
  const hits: Hit[] = [topHit], hidden: Hit[] = [];
  const order = top.node.autoLayout?.reverseZIndex && !segs.some((s) => s.r.node.isMask) ? [...segs].reverse() : segs;
  for (const s of order) {
    for (const h of s.hits) hits.push(h);
    for (const h of s.hidden) hidden.push(h);
  }
  if (!reuse || !old?.segs) return { hits, hidden, segs };
  // Adressindex: nur der Frame selbst, ersetzte und weggefallene Treffer
  if (old.hits[0]) gone.push(old.hits[0]);
  for (const s of reuse.values()) { for (const h of s.hits) gone.push(h); for (const h of s.hidden) gone.push(h); }
  const delta: TopDelta = { base: old, gone, hidden: addedHidden, hits: [topHit, ...addedHits] };
  return { hits, hidden, segs, delta };
}

/** Treffer eines Kindes neu bzw. fortgeschrieben: neuer Teil, weggefallene und neue Treffer (für den Adressindex) */
interface SegResult { seg?: HitSeg; gone: Hit[]; hits: Hit[]; hidden: Hit[] }

/**
 * bisherige Treffer eines Kindes (Tiefe `depth`) nach seinen eigenen Kindern aufteilen: Die Teilbäume liegen in
 * `hits` bzw. `hidden` am Stück und beginnen jeweils mit einem Treffer der Tiefe `depth + 1`
 */
function splitSeg(s: HitSeg, depth: number): Map<string, HitSeg> | undefined {
  const out = new Map<string, HitSeg>();
  for (const c of s.r.children) out.set(c.node.id, { id: c.node.id, r: c, hits: [], hidden: [] });
  // sichtbare: der Teilbaum eines Kindes folgt am Stück auf seinen eigenen Treffer
  let cur: HitSeg | undefined;
  for (let i = 1; i < s.hits.length; i++) {
    const h = s.hits[i]!;
    if (h.depth === depth + 1) cur = out.get(h.node.id);
    if (!cur) return undefined;
    cur.hits.push(h);
  }
  // ausgeblendete: auch unter sichtbaren Kindern (ohne eigenen Treffer davor) – Zuordnung über die Adressen der Teilbäume
  if (s.hidden.length) {
    const owner = new Map<string, HitSeg>();
    const mark = (r: ResolvedNode, seg: HitSeg): void => { owner.set(r.address, seg); for (const c of r.children) mark(c, seg); };
    for (const seg of out.values()) mark(seg.r, seg);
    for (const h of s.hidden) {
      const seg = owner.get(h.address);
      if (!seg) return undefined;
      seg.hidden.push(h);
    }
  }
  // Kinder ohne Treffer (nicht aufgelöst) fallen weg
  for (const [id, seg] of out) if (!seg.hits.length && !seg.hidden.length) out.delete(id);
  return out;
}

/**
 * Treffer des Kindes `k` (Tiefe `depth`, Strang AI/AN). Ohne `prev` bzw. bei kleinen Kindern neu eingesammelt. Ein
 * großes, geändertes Kind (ab `SPLIT.child` Treffern, keine Instanz, vorher und jetzt sichtbar, gleicher linearer Teil
 * der Weltmatrix) wird in seine Kinder aufgeteilt: unveränderte behalten ihre Treffer (verschoben, wenn das Kind
 * verschoben wurde), geänderte rekursiv genauso – eine Änderung tief in einem Bildschirm, dessen Inhalt in einem
 * einzigen Container liegt, sammelt so nur den Pfad zu ihr neu ein statt aller Ebenen des Containers.
 */
function* collectSeg(ctx: Pick<RenderContext, "doc" | "children">, w: ReturnType<typeof hitWalker>, k: Node, prev: HitSeg | undefined, parentWorld: Matrix, parent: Node, depth: number, dirty: Set<string> | undefined): Generator<void, SegResult> {
  const world = multiply(parentWorld, k.transform);
  const was = prev?.hits[0];
  const split = prev && dirty && was && prev.r.node.visible && k.visible && k.type !== "instance" && prev.r.node.type !== "instance" && prev.hits.length >= SPLIT.child && sameLinear(was.world, world)
    ? prev.kids ? new Map(prev.kids.map((s) => [s.id, s])) : splitSeg(prev, depth) : undefined;
  if (split && prev && dirty && was) {
    const self = resolveTree(ctx.doc, k.id, { children: ctx.children, includeHidden: true, maxDepth: 0, root: k });
    if (self?.node.visible) {
      const old = split;
      splitCounts.hitsSplit++;
      const dx = world[4] - was.world[4], dy = world[5] - was.world[5];
      const kids: HitSeg[] = [];
      const gone: Hit[] = [was], hits: Hit[] = [], hidden: Hit[] = [];
      for (const c of ctx.children.get(k.id) ?? []) {
        const p = old.get(c.id);
        if (p) old.delete(c.id);
        if (p && !dirty.has(c.id)) {
          const first = p.r.node.visible ? p.hits[0] : p.hidden[0];
          if (first) first.parent = self.node;
          if (dx || dy) shiftSeg(p, dx, dy);
          kids.push(p);
          continue;
        }
        const got = yield* collectSeg(ctx, w, c, p, world, self.node, depth + 1, dirty);
        if (got.seg) kids.push(got.seg);
        for (const h of got.gone) gone.push(h);
        for (const h of got.hits) hits.push(h);
        for (const h of got.hidden) hidden.push(h);
      }
      for (const p of old.values()) { for (const h of p.hits) gone.push(h); for (const h of p.hidden) gone.push(h); }
      const r: ResolvedNode = { ...self, children: kids.map((s) => s.r) };
      const pruned: ResolvedNode = { ...self, children: kids.flatMap((s) => (s.r.node.visible ? [s.hits[0]!.resolved] : [])) };
      const own: Hit = { address: self.address, node: self.node, parent, resolved: pruned, world, bounds: aabb(world, self.node.size.x, self.node.size.y), depth, topAddress: was.topAddress };
      const seg: HitSeg = { id: k.id, r, hits: [own], hidden: [], kids };
      const order = self.node.autoLayout?.reverseZIndex && !kids.some((s) => s.r.node.isMask) ? [...kids].reverse() : kids;
      for (const s of order) { for (const h of s.hits) seg.hits.push(h); for (const h of s.hidden) seg.hidden.push(h); }
      hits.unshift(own);
      return { seg, gone, hits, hidden };
    }
  }
  const r = resolveTree(ctx.doc, k.id, { children: ctx.children, includeHidden: true, maxDepth: 64 - depth, root: k });
  const gone: Hit[] = [];
  if (prev) { for (const h of prev.hits) gone.push(h); for (const h of prev.hidden) gone.push(h); }
  if (!r) return { gone, hits: [], hidden: [] };
  const seg: HitSeg = { id: k.id, r, hits: [], hidden: [] };
  w.walk(r, parentWorld, parent, depth, false, seg.hits, seg.hidden);
  return { seg, gone, hits: seg.hits, hidden: seg.hidden };
}

/** Ebenen je Adresse im Teilbaum eines Kindes (sichtbare Treffer; Teilbäume liegen in der Liste am Stück) */
function segWeights(s: HitSeg): Map<string, number> {
  if (s.weights) return s.weights;
  const m = new Map<string, number>();
  const open: { address: string; depth: number; start: number }[] = [];
  const close = (i: number, depth: number) => {
    while (open.length && open[open.length - 1]!.depth >= depth) { const o = open.pop()!; m.set(o.address, i - o.start); }
  };
  s.hits.forEach((h, i) => { close(i, h.depth); open.push({ address: h.address, depth: h.depth, start: i }); });
  close(s.hits.length, -1);
  s.weights = m;
  return m;
}

const HUGE = 1e8;
/** einfacher Hash einer ID (Gruppengrenzen) */
function idHash(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Kinder in Gruppen teilen (siehe `SPLIT`); große Kinder bilden je eine eigene Gruppe */
function groupsOf(list: Node[], weight: (id: string) => number): Node[][] {
  const out: Node[][] = [];
  let run: Node[] = [], sum = 0;
  for (const k of list) {
    const kw = weight(k.id);
    if (kw >= SPLIT.run) {
      if (run.length) out.push(run);
      out.push([k]);
      run = []; sum = 0;
      continue;
    }
    run.push(k); sum += kw;
    if (sum >= SPLIT.run || idHash(k.id) % SPLIT.cut === 0) { out.push(run); run = []; sum = 0; }
  }
  if (run.length) out.push(run);
  return out;
}

/** Arbeitsstand beim Zerlegen: geänderte Teilbäume (`undefined`: nichts übernehmen) und offene Sammlungen fehlender Bilder */
interface SplitRun { dirty?: Set<string>; steps: boolean; sinks: Set<string>[] }

/**
 * Knoten `n` mit Teilbildern seiner Kinder auf `canvas` zeichnen (siehe `Group`). `old`: bisherige Zerlegung desselben
 * Knotens – Gruppen gleicher Zusammensetzung ohne Änderung darin werden übernommen. `weight`: Ebenen je Kind,
 * `deeper(id)`: Gewichte unterhalb des Kindes `id`. Ergebnis `undefined`, wenn der Knoten nicht zerlegt wurde (keine
 * Kinder, Masken unter den Kindern).
 */
function* composeNode(ctx: RenderContext, canvas: Canvas, n: Node, state: DrawState, old: Composite | undefined, weight: (id: string) => number, deeper: (id: string) => (id: string) => number, run: SplitRun): Generator<void, Composite | undefined> {
  const { ck } = ctx;
  let made: Composite | undefined;
  let complete = false;
  try {
    yield* drawNodeSplit(ctx, canvas, n, state, function* (list, cs) {
      const modes = JSON.stringify(cs.modes ?? null);
      const dirty = run.dirty;
      const prev = old && dirty && old.modes === modes ? new Map(old.groups.map((g) => [g.key, g])) : undefined;
      const comp: Composite = { modes, groups: [] };
      made = comp;
      for (const members of groupsOf(list, weight)) {
        const key = members.map((m) => m.id).join("|");
        const was = prev?.get(key);
        let g: Group;
        if (was && !members.some((m) => dirty!.has(m.id)) && !(was.missing && [...was.missing].some((h) => ctx.images.has(h)))) {
          was.refs++;
          splitCounts.reused++;
          if (was.missing) for (const s of run.sinks) for (const h of was.missing) s.add(h);
          g = was;
        } else {
          const missing = new Set<string>();
          const outer = ctx.onMissingImage;
          const gctx: RenderContext = { ...ctx, onMissingImage: (h) => { missing.add(h); outer?.(h); } };
          const rec = new ck.PictureRecorder();
          let sub: Composite | undefined;
          let picture: Picture;
          try {
            const c = rec.beginRecording(ck.LTRBRect(-HUGE, -HUGE, HUGE, HUGE), RECORD.bounds);
            const one = members.length === 1 ? members[0]! : undefined;
            if (one && one.type !== "instance" && one.type !== "boolean" && weight(one.id) >= SPLIT.child && (ctx.children.get(one.id)?.length ?? 0) > 1) {
              const inner = deeper(one.id);
              run.sinks.push(missing);
              try { sub = yield* composeNode(gctx, c, one, cs, was?.sub, inner, () => inner, run); } finally { run.sinks.pop(); }
            } else {
              for (const m of members) {
                if (run.steps) yield* drawNodeSteps(gctx, c, m, cs);
                else drawNode(gctx, c, m, cs);
              }
            }
            picture = rec.finishRecordingAsPicture();
          } catch (e) {
            if (sub) releaseComposite(sub);
            throw e;
          } finally {
            rec.delete();
          }
          splitCounts.recorded++;
          g = { key, ids: members.map((m) => m.id), picture, refs: 1, ...(sub ? { sub } : {}), ...(missing.size ? { missing } : {}) };
        }
        comp.groups.push(g);
        canvas.drawPicture(g.picture);
        yield;
      }
    });
    complete = true;
    if (made) splitCounts.composed++;
    return made;
  } finally {
    if (!complete && made) releaseComposite(made);
  }
}

/** Schlüssel der vereinfachten Fassung einer Gruppe: Stufe und Maßstab der Eltern (bestimmt, was entfällt) */
function lodKey(scale: number, cs: DrawState): string { return `${scale}|${cs.lodScale ?? 1}`; }

/**
 * Vereinfachte Fassung eines zerlegten Knotens (Strang AM): wie `drawNodeSteps` mit LOD-Kontext, aber die Kinder je
 * Gruppe der Zerlegung `comp` als eigenes Bild, das an der Gruppe bleibt. Nach einer Änderung sind alle übrigen Gruppen
 * unverändert übernommen (gleiches Objekt) – ihre vereinfachten Fassungen auch; neu aufgezeichnet wird nur die geänderte
 * Gruppe (bei 8.000 Ebenen wenige ms statt ≈ 0,5 s). Passt die Zerlegung nicht zu den Kindern (andere Modes,
 * andere Reihenfolge), werden die Kinder direkt gezeichnet. Pixelgleich zu `drawNodeSteps` aus denselben Gründen wie
 * die Teilbilder (`Group`).
 */
function* composeDetail(ctx: RenderContext, canvas: Canvas, n: Node, state: DrawState, comp: Composite, scale: number): Generator<void, void> {
  const { ck } = ctx;
  yield* drawNodeSplit(ctx, canvas, n, state, function* (list, cs) {
    const ids = list.map((k) => k.id).join("|");
    if (comp.modes !== JSON.stringify(cs.modes ?? null) || comp.groups.map((g) => g.key).join("|") !== ids) {
      for (const k of list) yield* drawNodeSteps(ctx, canvas, k, cs);
      return;
    }
    const byId = new Map(list.map((k) => [k.id, k]));
    const key = lodKey(scale, cs);
    for (const g of comp.groups) {
      let p = g.lod?.get(key);
      if (p) detailCounts.groupsReused++;
      else {
        const rec = new ck.PictureRecorder();
        try {
          const c = rec.beginRecording(ck.LTRBRect(-HUGE, -HUGE, HUGE, HUGE), RECORD.bounds);
          const one = g.sub && g.ids.length === 1 ? byId.get(g.ids[0]!) : undefined;
          if (one && g.sub) yield* composeDetail(ctx, c, one, cs, g.sub, scale);
          else for (const id of g.ids) yield* drawNodeSteps(ctx, c, byId.get(id)!, cs);
          p = rec.finishRecordingAsPicture();
        } finally {
          rec.delete();
        }
        // die Gruppe kann inzwischen freigegeben sein (Szene abgelöst): dann das Bild nicht an ihr ablegen
        if (g.refs > 0) {
          g.lod ??= new Map();
          g.lod.set(key, p);
          // wenige Fassungen je Gruppe (die älteste fällt)
          for (const k of g.lod.keys()) { if (g.lod.size <= DETAIL.perPicture) break; if (k !== key) { g.lod.get(k)!.delete(); g.lod.delete(k); } }
        }
        detailCounts.groupsRecorded++;
      }
      canvas.drawPicture(p);
      if (g.refs <= 0) p.delete();
      yield;
    }
  });
}

/** Übernahme beim Neuaufzeichnen eines obersten Knotens: bisheriger Teil und geänderte Teilbäume (leer: nur Bilder kamen an) */
interface TopReuse { part: TopPart; dirty: Set<string> }

/**
 * Obersten Knoten aufzeichnen; `keep`: Treffer davon übernehmen (nur Bilder haben sich geändert). `steps`: unterbrechbar
 * (Abgabe vor jeder Ebene, für den Aufbau in Portionen – ein Frame mit 8.000 Ebenen kostet am Stück ≈ 1 s, Strang AG);
 * sonst am Stück ohne den (kleinen) Aufwand der Generatoren. Bricht der Aufrufer ab, wird die Aufzeichnung verworfen.
 * Große Frames (ab `SPLIT.top` Ebenen) werden zerlegt (Teilbilder, Strang AI); mit `reuse` nur Geändertes neu.
 */
function* buildTop(ctx: RenderContext, n: Node, keep: TopPart | undefined, steps: boolean, reuse?: TopReuse): Generator<void, TopPart> {
  if (!n.visible) return { top: n.id, hits: [], hidden: keep?.hidden ?? collectHits(ctx, n).hidden };
  const { ck } = ctx;
  // Treffer zuerst: ihre Zahl entscheidet über die Zerlegung
  const col: Collected = keep ? { hits: keep.hits, hidden: keep.hidden, ...(keep.segs ? { segs: keep.segs } : {}) } : yield* collectTop(ctx, n, reuse?.part, reuse?.dirty);
  const bounds = inflate(aabb(n.transform, n.size.x, n.size.y), n);
  const rec = new ck.PictureRecorder();
  let picture: { picture: Picture; bounds: Rect; top: string };
  let comp: Composite | undefined;
  const missing = new Set<string>();
  try {
    const canvas = rec.beginRecording(ck.XYWHRect(bounds.x, bounds.y, bounds.w, bounds.h), RECORD.bounds);
    const outer = ctx.onMissingImage;
    const c: RenderContext = { ...ctx, onMissingImage: (h) => { missing.add(h); outer?.(h); } };
    const segs = col.segs;
    if (segs && col.hits.length >= SPLIT.top && !ctx.outline && SPLIT_SWITCH !== "0") {
      const bySeg = new Map(segs.map((s) => [s.id, s]));
      const old = reuse?.part.picture ? composites.get(reuse.part.picture.picture) : undefined;
      const run: SplitRun = { ...(reuse ? { dirty: reuse.dirty } : {}), steps, sinks: [missing] };
      // Gewichte: direkte Kinder aus ihren Treffern, darunter aus dem Teilbaum des jeweiligen Kindes
      const deeper = (id: string) => { const s = bySeg.get(id); const m = s ? segWeights(s) : undefined; return (x: string) => m?.get(x) ?? 1; };
      comp = yield* composeNode(c, canvas, n, { ...ROOT_DRAW_STATE }, old, (id) => bySeg.get(id)?.hits.length ?? 1, deeper, run);
    } else if (steps) yield* drawNodeSteps(c, canvas, n, { ...ROOT_DRAW_STATE });
    else drawNode(c, canvas, n, { ...ROOT_DRAW_STATE });
    picture = { picture: rec.finishRecordingAsPicture(), bounds, top: n.id };
  } catch (e) {
    if (comp) releaseComposite(comp);
    throw e;
  } finally {
    rec.delete();
  }
  if (comp) composites.set(picture.picture, comp);
  return {
    top: n.id, picture, hits: col.hits, hidden: col.hidden, bounds: aabb(n.transform, n.size.x, n.size.y), raw: n,
    ...(col.segs ? { segs: col.segs } : {}), ...(col.delta ? { delta: col.delta } : {}), ...(missing.size ? { missing } : {}),
  };
}

/**
 * Adressindex der Szene. Mit `old`: den Index der Vorgängerin übernehmen und fortschreiben – nur die Treffer ersetzter
 * Teile werden entfernt bzw. eingetragen (Bibliotheksseite mit 70.000 Ebenen: ≈ 1 statt ≈ 30 ms je Einzeländerung;
 * schon das Kopieren der Map kostet ≈ 25 ms). Die Vorgängerin hat zu dem Zeitpunkt ihre Bilder bereits abgegeben
 * (`takeOver`) und wird nur noch freigegeben; ihr Index zeigt bis dahin den neuen Stand, Freigeben leert ihn nicht.
 */
function addressIndex(parts: TopPart[], hits: Hit[], old?: SceneInternals, replaced?: Replaced): Map<string, Hit> {
  if (old?.list && !old.indexMoved && old.byAddress.size) {
    let fresh: TopPart[], gone: TopPart[];
    if (replaced) ({ fresh, gone } = replaced);
    else {
      const now = new Set(parts), before = new Set(old.list);
      fresh = parts.filter((p) => !before.has(p));
      gone = old.list.filter((p) => !now.has(p));
    }
    // nur fortschreiben, wenn wenige Teile ersetzt wurden (sonst ist neu Aufbauen nicht teurer)
    if (fresh.length + gone.length <= Math.max(8, parts.length / 20)) {
      const m = old.byAddress;
      old.indexMoved = true;
      // aus einem weggefallenen Teil fortgeschrieben (Strang AI): nur dessen geänderte Treffer austauschen
      const goneSet = new Set(gone);
      const viaDelta = new Set(fresh.flatMap((p) => (p.delta && goneSet.has(p.delta.base) ? [p.delta.base] : [])));
      const drop = (list: Hit[]) => { for (const h of list) if (m.get(h.address) === h) m.delete(h.address); };
      for (const p of gone) if (!viaDelta.has(p)) { drop(p.hidden); drop(p.hits); }
      for (const p of fresh) if (p.delta && viaDelta.has(p.delta.base)) drop(p.delta.gone);
      for (const p of fresh) for (const h of p.delta && viaDelta.has(p.delta.base) ? p.delta.hidden : p.hidden) m.set(h.address, h);
      for (const p of fresh) for (const h of p.delta && viaDelta.has(p.delta.base) ? p.delta.hits : p.hits) m.set(h.address, h);
      return m;
    }
  }
  const m = new Map<string, Hit>();
  for (const p of parts) for (const h of p.hidden) m.set(h.address, h);
  for (const h of hits) m.set(h.address, h);
  return m;
}

/** an derselben Stelle ersetzte Teile gegenüber der Vorgängerin (Index, neu, alt) */
interface Replaced { at: number[]; fresh: TopPart[]; gone: TopPart[] }

/**
 * Teile, die gegenüber der Vorgängerin an derselben Stelle ersetzt wurden – nur wenn die Reihenfolge sonst gleich ist
 * (gleiche Anzahl, übrige Teile identisch) und die Vorgängerin ihre Treffer-Grenzen kennt; sonst `undefined`
 */
function replacedParts(parts: TopPart[], old?: SceneInternals): Replaced | undefined {
  const list = old?.list, starts = old?.starts;
  if (!list || !starts || list.length !== parts.length || starts.length !== list.length + 1 || old.hits.length !== starts[list.length]) return undefined;
  const r: Replaced = { at: [], fresh: [], gone: [] };
  for (let i = 0; i < parts.length; i++) {
    if (parts[i] === list[i]) continue;
    r.at.push(i); r.fresh.push(parts[i]!); r.gone.push(list[i]!);
    if (r.at.length > 64) return undefined;
  }
  return r;
}

/** Treffer aller Teile; mit wenigen ersetzten Teilen aus den Treffern der Vorgängerin fortgeschrieben (Kopie + Ersetzen) */
function flatHits(parts: TopPart[], old: SceneInternals | undefined, replaced: Replaced | undefined): Hit[] {
  if (replaced && old?.starts && replaced.fresh.every((p) => p.hits.length <= 20_000)) {
    // Bibliotheksseite mit 70.000 Ebenen: Kopieren kostet einen Bruchteil des Einsammelns Teil für Teil
    const hits = old.hits.slice();
    for (let k = replaced.at.length - 1; k >= 0; k--) {
      const i = replaced.at[k]!;
      hits.splice(old.starts[i]!, old.starts[i + 1]! - old.starts[i]!, ...replaced.fresh[k]!.hits);
    }
    return hits;
  }
  const hits: Hit[] = [];
  for (const p of parts) for (const h of p.hits) hits.push(h);
  return hits;
}

function assemble(parts: TopPart[], owned: Set<Picture>, ctx: RenderContext, pageId: string, old?: SceneInternals): PageScene {
  const pictures: PageScene["pictures"] = [];
  const byTop = new Map<string, TopPart>();
  const starts: number[] = new Array(parts.length + 1);
  let pageBounds: Rect | undefined, n = 0;
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]!;
    // auch Teile ohne Bild (ausgeblendete oberste Ebenen): sonst würden sie bei jeder Änderung neu gesammelt und zählten
    // im Adressindex als ersetzt (Review-Korrekturen Darstellung)
    byTop.set(p.top, p);
    if (p.picture) pictures.push(p.picture);
    starts[i] = n;
    n += p.hits.length;
    if (p.bounds) pageBounds = union(pageBounds, p.bounds);
  }
  starts[parts.length] = n;
  // Einzeländerung: Treffer und Adressindex aus der Vorgängerin fortschreiben statt alle Teile zu durchlaufen (Strang AD)
  const replaced = replacedParts(parts, old);
  const hits = flatHits(parts, old, replaced);
  const scene: SceneInternals = {
    pictures, hits, starts,
    byAddress: addressIndex(parts, hits, old, replaced),
    bounds: pageBounds ?? { x: 0, y: 0, w: 1000, h: 800 },
    parts: byTop,
    list: parts, owned, ctx, pageId,
    // Stand beim Aufzeichnen (der Kontext kann später an Ort und Stelle umgestellt werden, siehe scenereuse.ts)
    doc: ctx.doc,
    dispose: () => { for (const p of owned) freePicture(p); owned.clear(); },
  };
  // Vorgänger nicht festhalten (der Adressindex ist fortgeschrieben)
  for (const p of parts) delete p.delta;
  return scene;
}

/**
 * Abgelöste Szene freigeben: Bilder löschen (soweit noch ihre) und eigene Trefferlisten, Teile und Kontext leeren
 * (Strang U). Alte Render-Closures des Viewers (gemerkte Rückrufe, Effekt-Aufräumer) halten den Render-Kontext mit
 * `scene` fest – ohne das Leeren bliebe eine frühere Seite (bei 100k Ebenen ≈ 80 MB) im Speicher. Die geleerten Listen
 * gehören nur dieser Szene; Teile (`TopPart`) teilt sie mit ihrer Nachfolgerin, die bleiben unberührt.
 */
export function releaseScene(s: PageScene): void {
  s.dispose();
  const w = s as SceneInternals;
  w.hits.length = 0;
  w.pictures.length = 0;
  if (!w.indexMoved) w.byAddress.clear();
  w.parts?.clear();
  if (w.list) w.list.length = 0;
  delete w.ctx;
  delete w.doc;
}

/** Grundlage, aus der eine Szene aufgezeichnet wurde (Kontext und Dokumentstand); `undefined` bei abgeleiteten Szenen */
export function sceneBase(s: PageScene | undefined): { ctx: RenderContext; doc: MoqliDocument; pageId: string } | undefined {
  const w = s as SceneInternals | undefined;
  return w?.ctx && w.doc && w.pageId ? { ctx: w.ctx, doc: w.doc, pageId: w.pageId } : undefined;
}

/**
 * Knotenobjekte der Szene umbinden (Strang W): Beim Anhängen einer angesehenen Seite tauscht der Spiegel die Objekte der
 * Ansicht still gegen inhaltsgleiche aus dem Y.Doc (`DocMirror.onSwap`). Treffer, aufgelöste Bäume und der
 * Kinderindex des Render-Kontexts zeigen danach auf die neuen Objekte – die alten werden frei, ohne neu aufzuzeichnen.
 */
export function rebindScene(s: PageScene, swapped: Map<Node, Node>): void {
  const w = s as SceneInternals;
  const seen = new Set<ResolvedNode>();
  const tree = (r: ResolvedNode) => {
    if (seen.has(r)) return;
    seen.add(r);
    const n = swapped.get(r.node);
    if (n) r.node = n;
    for (const c of r.children) tree(c);
  };
  const hit = (h: Hit) => {
    const n = swapped.get(h.node);
    if (n) h.node = n;
    const p = h.parent && swapped.get(h.parent);
    if (p) h.parent = p;
    tree(h.resolved);
  };
  for (const part of w.list ?? []) { part.hits.forEach(hit); part.hidden.forEach(hit); }
  // eigene Kopien der Treffer (ausgeblendete) liegen im Adressverzeichnis
  for (const h of w.byAddress.values()) hit(h);
  for (const list of w.ctx?.children.values() ?? []) for (let i = 0; i < list.length; i++) { const n = swapped.get(list[i]!); if (n) list[i] = n; }
}

/** Gewicht einer Ebene mit Schatten bzw. Unschärfe (eigene Zeichenebene, beim Abspielen ein Vielfaches einer Fläche) */
const LAYER_COST = 10;

/**
 * Geschätzter Anteil der Abspielkosten eines Frames bei `scale` gegenüber voller Genauigkeit: Ebenen unter `minPx`
 * entfallen, kleine Texte zählen als Balken wenig, Schatten und Unschärfen mit einem Rand unter `effectPx` Gerätepixeln entfallen (wie
 * `RenderContext.lod` im Renderer).
 */
function detailShare(part: TopPart, scale: number): number {
  const min = DETAIL.minPx / scale, text = DETAIL.textPx / scale;
  let full = 0, kept = 0;
  for (const h of part.hits) {
    const fx = h.node.effects.filter((e) => e.visible && e.type !== "noise" && e.type !== "glass");
    full += 1 + LAYER_COST * fx.length;
    if (Math.max(h.bounds.w, h.bounds.h) < min) continue;
    // Maßstab der Ebene in Seitenmaßen (Breite des Rahmens gegenüber der Knotengröße)
    const k = h.bounds.w / Math.max(1e-6, h.node.size.x) || 1;
    const size = h.node.type === "text" ? largestFontSize(h.node.derived?.text?.glyphs) : 0;
    kept += size && size * k < text ? 0.1 : 1;
    for (const e of fx) {
      const ext = e.type === "drop-shadow" || e.type === "inner-shadow" ? e.radius + Math.abs(e.offset.x) + Math.abs(e.offset.y) + Math.abs(e.spread) : "radius" in e ? e.radius : 0;
      if (ext * k * scale >= DETAIL.effectPx) kept += LAYER_COST;
    }
  }
  return kept / Math.max(1, full);
}

/**
 * Stufe der vereinfachten Aufzeichnung für eine Rasterstufe: kleinste `maxScale / 2^k`, die noch ≥ `scale` ist (mit
 * Rundungsspielraum: Rasterstufen und Detailstufen fallen jede zweite Rasterstufe zusammen)
 */
export function detailLevel(scale: number): number {
  let l = DETAIL.maxScale;
  while (l / 2 >= scale * (1 - 1e-9) && l > 1e-4) l /= 2;
  return l;
}

/**
 * Vereinfachte Aufzeichnung eines obersten Frames für eine Rasterstufe (frameraster.ts `RasterDetail`); `undefined`,
 * wenn sie sich nicht lohnt (Stufe zu groß, zu wenige Ebenen, kaum Ersparnis) oder die Szene schon abgelöst ist.
 */
export function sceneDetail(scene: PageScene, top: string, scale: number): { share: number; picture(): Picture | undefined; step(ms: number): Picture | undefined | null } | undefined {
  if (scale > DETAIL.maxScale * (1 + 1e-9)) return undefined;
  // feste Stufen (je Halbierung von `maxScale` eine): Zwischenstufen beim Zoomen teilen sich eine Aufzeichnung
  // (≈ 0,5 s bei 8.000 Ebenen); aufgezeichnet wird für die nächstgrößere Stufe, also nie gröber als nötig
  scale = detailLevel(scale);
  const w = scene as SceneInternals;
  const part = w.parts?.get(top);
  const base = part?.picture?.picture;
  if (!part || !base || !w.ctx || !w.pageId || part.hits.length < DETAIL.minLayers) return undefined;
  let byScale = details.get(base);
  if (!byScale) details.set(base, (byScale = new Map()));
  let d = byScale.get(scale);
  if (!d) {
    const share = detailShare(part, scale);
    d = share > DETAIL.maxShare ? { share: 1, picture: null } : { share };
    byScale.set(scale, d);
    // nur wenige Stufen je Bild behalten (die älteste fällt)
    if (byScale.size > DETAIL.perPicture) for (const [k, v] of byScale) { if (k === scale) continue; abortDetail(v); v.picture?.delete(); byScale.delete(k); if (byScale.size <= DETAIL.perPicture) break; }
  }
  if (d.picture === null) return undefined;
  const entry = d, ctx = w.ctx, pageId = w.pageId, owner = byScale;
  /**
   * Aufzeichnen fortsetzen, höchstens ≈ `ms` (Strang AG): Bei 8.000 Ebenen dauert die vereinfachte Fassung ≈ 0,5–1 s;
   * am Stück blockierte das beim Zoomen. Die Aufzeichnung bleibt zwischen den Schritten offen (`drawNodeSteps`).
   * `null`: noch nicht fertig (das Übersichtsraster zeigt solange die vorhandene Stufe bzw. den Platzhalter).
   */
  const step = (ms: number): Picture | undefined | null => {
    if (entry.picture !== undefined) return entry.picture ?? undefined;
    // abgelöst (Bild freigegeben bzw. Stufe verdrängt): nichts mehr aufzeichnen
    if (details.get(base) !== owner || owner.get(scale) !== entry) { abortDetail(entry); return undefined; }
    // Render-Kontext mit anderen Ressourcen (neu geladenes Dokument): von vorn, sonst zeichnete sie mit freigegebenen Pfaden
    if (entry.run && entry.run.pathCache !== ctx.pathCache) { abortDetail(entry); detailCounts.aborted++; }
    if (!entry.run) {
      const n = topsOf(ctx, pageId).find((x) => x.id === top);
      if (!n) { entry.picture = null; return undefined; }
      // angefangene Aufzeichnungen anderer Stufen desselben Bildes verwerfen (sonst blieben bis zu `perPicture` offen,
      // samt WASM-Speicher; Review Strang AG) – sie beginnen bei Bedarf von vorn
      for (const v of owner.values()) if (v !== entry && v.run) { abortDetail(v); detailCounts.aborted++; }
      const { ck } = ctx;
      const b = part.picture!.bounds;
      const rec = new ck.PictureRecorder();
      const canvas = rec.beginRecording(ck.XYWHRect(b.x, b.y, b.w, b.h), RECORD.bounds);
      const { onMissingImage: _ignored, ...rest } = ctx;
      const lctx: RenderContext = { ...rest, lod: { scale, minPx: DETAIL.minPx, textPx: DETAIL.textPx, effectPx: DETAIL.effectPx } };
      // zerlegter Frame: vereinfachte Fassung aus den Gruppen (nur Geändertes neu, Strang AM)
      const comp = composites.get(base);
      const steps = comp ? (function* () { yield* composeDetail(lctx, canvas, n, { ...ROOT_DRAW_STATE }, comp, scale); })() : drawNodeSteps(lctx, canvas, n, { ...ROOT_DRAW_STATE });
      entry.run = { rec, steps, pathCache: ctx.pathCache };
    }
    const run = entry.run;
    const t0 = performance.now(), end = t0 + ms;
    let done = false;
    try {
      for (;;) {
        if (run.steps.next().done) { done = true; break; }
        if (performance.now() >= end) break;
      }
    } catch (err) {
      // Fehler beim Aufzeichnen: halbe Aufzeichnung verwerfen, die Stufe entfällt (Raster aus dem vollen Bild) – sonst
      // hinge ein beendeter Generator am Eintrag und der nächste Schritt merkte sich die halbe Aufzeichnung (Review AG)
      abortDetail(entry);
      entry.picture = null;
      detailCounts.aborted++;
      console.warn("Detailstufe: Aufzeichnen fehlgeschlagen", err);
      return undefined;
    }
    const used = performance.now() - t0;
    detailCounts.steps++;
    detailCounts.recordMs += used;
    if (used > detailCounts.longestStepMs) detailCounts.longestStepMs = used;
    if (!done) return null;
    delete entry.run;
    entry.picture = run.rec.finishRecordingAsPicture();
    run.rec.delete();
    detailCounts.recorded++;
    return entry.picture;
  };
  return { share: entry.share, picture: () => step(Infinity) ?? undefined, step };
}

/** Ein oberster Knoten der Seite: übernehmen (`keep`) oder neu aufzeichnen (Treffer ggf. aus `hitsFrom`) */
interface TopPlan { n: Node; keep?: TopPart; hitsFrom?: TopPart; reuse?: TopReuse }

/**
 * Aufzeichnen Knoten für Knoten; gibt nach jedem neu aufgezeichneten Knoten ab (`yield`), mit `steps` auch vor jeder Ebene
 * darin (Strang AG), damit der Aufbau in Portionen laufen kann. Bricht der Aufrufer ab (`return()`), werden die neu
 * aufgezeichneten Bilder freigegeben.
 */
function* recordParts(ctx: RenderContext, plan: TopPlan[], steps = false): Generator<void, TopPart[]> {
  const parts: TopPart[] = [];
  const fresh: Picture[] = [];
  let complete = false;
  try {
    for (const p of plan) {
      if (p.keep) { parts.push(p.keep); continue; }
      const part = yield* buildTop(ctx, p.n, p.hitsFrom, steps, p.reuse);
      sceneCounts.recorded++;
      if (part.picture) fresh.push(part.picture.picture);
      parts.push(part);
      yield;
    }
    complete = true;
    return parts;
  } finally {
    if (!complete) for (const pic of fresh) freePicture(pic);
  }
}

function runNow<T>(gen: Generator<void, T>): T {
  for (;;) { const r = gen.next(); if (r.done) return r.value; }
}

/** Abgabe an die Ereignisschleife (Eingaben und Zeichnen kommen dazwischen), ohne die Drosselung von setTimeout */
function yieldToMain(): Promise<void> {
  const s = (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler;
  if (s?.yield) return s.yield();
  if (typeof MessageChannel === "undefined") return new Promise((r) => setTimeout(r, 0));
  return new Promise((r) => { const ch = new MessageChannel(); ch.port1.onmessage = () => { ch.port1.close(); r(); }; ch.port2.postMessage(0); });
}

/** in Portionen von höchstens ≈ `sliceMs` ausführen; `undefined` nach Abbruch (dann ist aufgeräumt) */
async function runSliced<T>(gen: Generator<void, T>, sliceMs: number, cancelled?: () => boolean): Promise<T | undefined> {
  let t = performance.now();
  for (;;) {
    const r = gen.next();
    if (r.done) return r.value;
    if (performance.now() - t > sliceMs) {
      await yieldToMain();
      if (cancelled?.()) { gen.return(undefined as T); return undefined; }
      t = performance.now();
    }
  }
}

const topsOf = (ctx: RenderContext, pageId: string) => ctx.children.get(pageId) ?? [];
const allOwned = (parts: TopPart[]) => new Set(parts.flatMap((p) => (p.picture ? [p.picture.picture] : [])));

/**
 * Zähler für Messungen (E2E: `window.__moqliScene`): ganze Aufbauten einer Seite (`builds`, auch in Portionen),
 * schrittweise Aktualisierungen (`updates`, nur geänderte Frames) und Wechsel der Grundlage ohne Neuaufbau (`reused`,
 * scenereuse.ts) samt Zeit für den Inhaltsvergleich.
 */
export const sceneCounts = { builds: 0, updates: 0, reused: 0, compareMs: 0, recorded: 0 };
try { (globalThis as { __moqliScene?: typeof sceneCounts }).__moqliScene = sceneCounts; } catch { /* ohne globalThis */ }

export function buildPageScene(ctx: RenderContext, pageId: string): PageScene {
  sceneCounts.builds++;
  const parts = runNow(recordParts(ctx, topsOf(ctx, pageId).map((n) => ({ n }))));
  return assemble(parts, allOwned(parts), ctx, pageId);
}

/** Zeitscheibe für den Aufbau in Portionen */
const SLICE_MS = 40;
/** ab so vielen Ebenen baut der Viewer eine Szene auch bei Änderungen in Portionen neu auf (statt am Stück) */
export const BIG_SCENE = 5000;

function updatePlan(old: SceneInternals, ctx: RenderContext, pageId: string, dirtyTops: Set<string>, keepHits: boolean, local: Set<string> | undefined): TopPlan[] {
  return topsOf(ctx, pageId).map((n) => {
    const prevPart = old.parts!.get(n.id);
    // übernehmen: Bild gehört noch der alten Szene bzw. ausgeblendeter Teil ohne Bild (Treffer bleiben gültig)
    const reusable = prevPart && (prevPart.picture ? old.owned!.has(prevPart.picture.picture) : !n.visible && !prevPart.hits.length);
    const keep = !dirtyTops.has(n.id) && reusable ? prevPart : undefined;
    if (keep) return { n, keep };
    // Änderung liegt im Frame: nur die geänderten Teilbäume neu (Teilbilder und Treffer, Strang AI)
    const reuse = local && prevPart && reusable && prevPart.picture ? { part: prevPart, dirty: local } : undefined;
    return { n, ...(keepHits && prevPart ? { hitsFrom: prevPart } : {}), ...(reuse ? { reuse } : {}) };
  });
}

/**
 * Geänderte Teilbäume (Strang AI): geänderte Knoten samt aller Vorfahren, vorher und nachher (Verschieben zwischen
 * Rahmen betrifft beide). Ändert sich etwas in einer Komponente, zählen auch ihre Instanzen (verschachtelt über
 * umgebende Komponenten, wie `dirtyTops`) samt Vorfahren dazu (Strang AL; vorher zeichnete jeder betroffene große
 * Frame ganz neu auf). Ändert sich an der Komponente nur, was Instanzen nicht zeigen (Name …), bleiben sie stehen.
 * `undefined`, wenn sich eine Änderung nicht Teilbäumen zuordnen lässt – Seite (Modes), Quelle einer Musterfüllung –,
 * dann zeichnen die betroffenen Frames ganz neu auf.
 */
export function changedSubtrees(prev: MoqliDocument, next: MoqliDocument, ids: Iterable<string>, pageId: string, children?: Map<string, Node[]>): Set<string> | undefined {
  const out = new Set<string>();
  const sources = new Set([...patternSourcesOf(prev), ...patternSourcesOf(next)]);
  const components = [new Set<string>(), new Set<string>()];
  // je Stand schon bis oben erfasst (mit bzw. ohne Komponenten), damit viele Änderungen im selben Ast nicht je Knoten hochlaufen
  const walked = [[new Set<string>(), new Set<string>()], [new Set<string>(), new Set<string>()]];
  for (const id of ids) {
    if (id === pageId) return undefined;
    const unseen = onlyUnseenChange(prev.nodes[id], next.nodes[id]);
    for (const [i, d] of [prev, next].entries()) {
      // geändertes Set selbst (Eigenschaften aller Varianten) vor dem Hochlaufen erfassen – der Lauf bricht an schon
      // erfassten Knoten ab, z. B. wenn vorher eine Variante desselben Sets geändert wurde (Review Strang AL)
      if (!unseen && d.nodes[id]?.type === "component-set") components[i]!.add(id);
      const seen = walked[i]![unseen ? 0 : 1]!;
      let cur = d.nodes[id];
      for (let k = 0; cur && k < 10_000; k++) {
        if (sources.has(cur.id)) return undefined;
        if (cur.type === "page" || cur.type === "document") break;
        if (seen.has(cur.id)) break;
        seen.add(cur.id);
        if (!unseen && cur.type === "component") components[i]!.add(cur.id);
        out.add(cur.id);
        cur = cur.parentId ? d.nodes[cur.parentId] : undefined;
      }
    }
  }
  for (const [i, d] of [prev, next].entries()) {
    if (!components[i]!.size) continue;
    const tops = topsUsingComponents(d, componentRefs(d), components[i]!, pageId, { children, stop: (id) => sources.has(id), path: out });
    if (tops === "all") return undefined;
  }
  return out;
}

/** Übernommene Bilder gehen von der alten Szene auf die neue über (die alte löscht beim Freigeben nur noch ersetzte) */
function takeOver(old: SceneInternals, parts: TopPart[], plan: TopPlan[]): Set<Picture> {
  const owned = new Set<Picture>();
  parts.forEach((p, i) => {
    if (!p.picture) return;
    if (plan[i]!.keep) old.owned!.delete(p.picture.picture);
    owned.add(p.picture.picture);
  });
  return owned;
}

/** Geänderte Knoten seit der Szene (`prev`/`next`: Dokumentstände vorher und nachher, ohne Mode-Überlagerung) */
export interface SceneChange { prev: MoqliDocument; next: MoqliDocument; ids: Iterable<string> }

/**
 * Szene nach Änderungen: nur die obersten Knoten in `dirtyTops` neu aufzeichnen, den Rest übernehmen. Mit `changed`
 * zeichnen große Frames nur die geänderten Teilbilder neu auf (Strang AI).
 * Die alte Szene gibt die übernommenen Bilder ab (ihr dispose löscht nur noch die ersetzten).
 * `keepHits`: Treffer der neu aufgezeichneten Knoten übernehmen (nur Bilder haben sich geändert).
 */
export function updatePageScene(prev: PageScene, ctx: RenderContext, pageId: string, dirtyTops: Set<string>, opts: { keepHits?: boolean; changed?: SceneChange } = {}): PageScene {
  const old = prev as SceneInternals;
  if (!old.parts || !old.owned) return buildPageScene(ctx, pageId);
  sceneCounts.updates++;
  const c = opts.changed;
  const local = c && SPLIT_SWITCH !== "0" ? changedSubtrees(c.prev, c.next, c.ids, pageId, ctx.children) : undefined;
  const plan = updatePlan(old, ctx, pageId, dirtyTops, !!opts.keepHits, local);
  const parts = runNow(recordParts(ctx, plan));
  return assemble(parts, takeOver(old, parts, plan), ctx, pageId, old);
}

/**
 * Müsste `updatePageScene` einen großen Frame (ab `SPLIT.top` Ebenen) ganz neu aufzeichnen (≈ 1 s bei 8.000 Ebenen)?
 * So bei Änderungen, die sich keinem Teilbaum zuordnen lassen (Komponente, Modes der Seite) oder an Frames ohne
 * Teilbilder (Instanz als oberster Knoten). Dann zeichnet der Viewer in Portionen auf (`SceneBuild.update`, Strang AI).
 */
export function heavyUpdate(scene: PageScene, pageId: string, dirtyTops: Set<string>, changed?: SceneChange): boolean {
  if (SPLIT_SWITCH === "0") return false;
  const w = scene as SceneInternals;
  let local: Set<string> | undefined | null = null;
  for (const id of dirtyTops) {
    const p = w.parts?.get(id);
    if (!p?.picture || p.hits.length < SPLIT.top) continue;
    if (local === null) local = changed ? changedSubtrees(changed.prev, changed.next, changed.ids, pageId) : undefined;
    if (!local || !composites.get(p.picture.picture)) return true;
  }
  return false;
}

/** Gleiche Darstellungsgrundlage (Dokument, Kindindex, Hooks, Modes); Bildtabelle und Caches zählen nicht */
function sameInputs(a: RenderContext, b: RenderContext): boolean {
  if (a === b) return true;
  const skip = new Set(["images", "imageCache", "pathCache", "stats"]);
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (!skip.has(k) && (a as unknown as Record<string, unknown>)[k] !== (b as unknown as Record<string, unknown>)[k]) return false;
  }
  return true;
}

/** Frames, denen beim Aufzeichnen Bilder fehlten, die jetzt da sind; `undefined`, wenn sich die Grundlage geändert hat */
function arrivedImages(prev: PageScene, ctx: RenderContext, pageId: string): Set<string> | undefined {
  const old = prev as SceneInternals;
  if (!old.parts || !old.owned || !old.ctx || old.pageId !== pageId || !sameInputs(old.ctx, ctx)) return undefined;
  const dirty = new Set<string>();
  for (const [top, p] of old.parts) if (p.missing && [...p.missing].some((h) => ctx.images.has(h))) dirty.add(top);
  return dirty;
}

/**
 * Treffer an einem Punkt: der tiefste Knoten, dessen Rahmen den Punkt enthält.
 * `maxDepth` begrenzt die Tiefe (Figma-ähnlich: Klick wählt erst die Ebene unter dem obersten Frame,
 * nach dem Hineingehen per Doppelklick Ebenen auf derselben Tiefe).
 */
export function hitTest(scene: PageScene, x: number, y: number, opts: { maxDepth: number }): Hit | undefined {
  let best: Hit | undefined;
  for (const h of scene.hits) {
    const b = h.bounds;
    if (x < b.x || y < b.y || x > b.x + b.w || y > b.y + b.h) continue;
    if (h.depth > opts.maxDepth) continue;
    if (!best || h.depth >= best.depth) best = h;
  }
  return best;
}

export type { CanvasKit };

/**
 * Fokusansicht (Dev Mode): nur eine Ebene mit ihrem Inhalt zeichnen und anklickbar machen. Liegt sie verschachtelt,
 * wird das Bild ihres obersten Frames auf ihren Rahmen beschnitten; Tiefen zählen ab der Ebene (Klick wählt ihre Kinder).
 * Die Bilder gehören weiter der Seitenszene (dispose tut nichts).
 */
export function focusScene(scene: PageScene, address: string): PageScene | undefined {
  const focus = scene.byAddress.get(address);
  if (!focus) return undefined;
  const inside = new Set<string>();
  const walk = (r: ResolvedNode) => { inside.add(r.address); for (const c of r.children) walk(c); };
  walk(focus.resolved);
  const hits = scene.hits.filter((h) => inside.has(h.address)).map((h) => ({ ...h, depth: h.depth - focus.depth, topAddress: focus.address }));
  const pic = scene.pictures.find((p) => p.top === focus.topAddress);
  const nested = focus.address !== focus.topAddress;
  return {
    pictures: pic ? [nested ? { ...pic, clip: focus.bounds } : pic] : [],
    hits,
    byAddress: new Map(hits.map((h) => [h.address, h])),
    bounds: focus.bounds,
    dispose: () => {},
  };
}


/**
 * Arbeitsstand eines laufenden Aufbaus: Teile in Seitenreihenfolge; `fresh` sind neu aufgezeichnete Bilder (gehören
 * dem Aufbau), alle anderen gehören noch der angezeigten Szene `base` und gehen erst beim Übernehmen über.
 */
interface Work { ctx: RenderContext; pageId: string; parts: TopPart[]; fresh: Set<Picture>; base?: SceneInternals }

/** Frames neu aufzeichnen, denen Bilder fehlten, die jetzt in `ctx` da sind (Treffer bleiben); `false` nach Abbruch */
async function catchUpImages(w: Work, ctx: RenderContext, cancelled: () => boolean, sliceMs: number): Promise<boolean> {
  const tops = topsOf(ctx, w.pageId);
  if (tops.length !== w.parts.length) return true;
  const plan: TopPlan[] = tops.map((n, i) => {
    const p = w.parts[i]!;
    const dirty = p.picture && p.missing && [...p.missing].some((h) => ctx.images.has(h));
    // zerlegte Frames: nur Teilbilder neu, denen Bilder fehlten (Strang AI)
    return dirty ? { n, hitsFrom: p, reuse: { part: p, dirty: new Set<string>() } } : { n, keep: p };
  });
  if (plan.every((p) => p.keep)) return true;
  const parts = await runSliced(recordParts(ctx, plan, true), sliceMs, cancelled);
  if (!parts) return false;
  plan.forEach((p, i) => {
    if (p.keep) return;
    const before = w.parts[i]!.picture?.picture;
    if (before && w.fresh.delete(before)) freePicture(before);
    const now = parts[i]!.picture?.picture;
    if (now) w.fresh.add(now);
  });
  w.parts = parts;
  w.ctx = ctx;
  return true;
}

/** Arbeitsstand verwerfen: nur die eigenen Bilder freigeben */
function discard(w: Work) {
  for (const p of w.fresh) freePicture(p);
  w.fresh.clear();
}

/** Arbeitsstand als Szene übernehmen; `undefined`, wenn die Basis-Szene ihre Bilder inzwischen abgegeben hat */
function commit(w: Work): PageScene | undefined {
  const pics = w.parts.flatMap((p) => (p.picture ? [p.picture.picture] : []));
  const borrowed = pics.filter((p) => !w.fresh.has(p));
  if (borrowed.length && (!w.base?.owned || borrowed.some((p) => !w.base!.owned!.has(p)))) { discard(w); return undefined; }
  for (const p of borrowed) w.base!.owned!.delete(p);
  return assemble(w.parts, new Set(pics), w.ctx, w.pageId, w.base);
}

/** `bumps` zählt erneute Anstöße (z. B. neue Bilder bei unverändertem Kontext) */
interface BuildJob { kind: "build" | "refresh"; pageId: string; ctx: RenderContext; latest: RenderContext; bumps: number; base?: PageScene; cancelled: boolean }

/**
 * Laufender Seitenaufbau im Viewer (docs/19, 1.5). `start` baut eine Seite in Portionen auf; `refresh` zeichnet nach
 * ankommenden Bildern nur die betroffenen Frames neu auf, ebenfalls in Portionen, während die bisherige Szene stehen
 * bleibt. Ein erneuter Anstoß mit derselben Darstellungsgrundlage startet nicht neu: was in der Zwischenzeit ankam,
 * wird am Ende nachgezogen. Eine andere Seite oder Grundlage bricht den laufenden Aufbau ab.
 */
export class SceneBuild {
  private job: BuildJob | undefined;

  /** `sliceMs`: Zeitscheibe je Portion (Tests: 0 = nach jedem obersten Knoten abgeben) */
  constructor(private readonly sliceMs = SLICE_MS) {}

  /** Seite neu aufbauen (keine Szene sichtbar); `done` bekommt die fertige Szene */
  start(ctx: RenderContext, pageId: string, done: (scene: PageScene, ms: number) => void): void {
    const j = this.job;
    if (j && j.kind === "build" && j.pageId === pageId && sameInputs(j.ctx, ctx)) { j.latest = ctx; j.bumps++; return; }
    this.cancel();
    sceneCounts.builds++;
    const job: BuildJob = { kind: "build", pageId, ctx, latest: ctx, bumps: 0, cancelled: false };
    this.job = job;
    const cancelled = () => job.cancelled;
    void (async () => {
      // erst „Bereite Seite vor …“ zeichnen lassen
      await new Promise((r) => setTimeout(r, 16));
      if (job.cancelled) return;
      const t0 = performance.now();
      const parts = await runSliced(recordParts(ctx, topsOf(ctx, pageId).map((n) => ({ n })), true), this.sliceMs, cancelled);
      if (!parts) return;
      const w: Work = { ctx, pageId, parts, fresh: allOwned(parts) };
      const scene = await this.finish(job, w);
      if (scene) done(scene, performance.now() - t0);
    })();
  }

  /**
   * Änderung, für die `heavyUpdate` gilt: wie `updatePageScene`, aber in Portionen; die bisherige Szene `cur` bleibt bis
   * dahin sichtbar (Strang AI). Läuft als Aufbau (`building`): Weitere Änderungen sammelt der Viewer und zieht sie danach
   * nach. `done` bekommt die neue Szene (die übernommenen Bilder gehen von `cur` auf sie über).
   */
  update(cur: PageScene, ctx: RenderContext, pageId: string, dirtyTops: Set<string>, changed: SceneChange | undefined, done: (scene: PageScene) => void): void {
    this.cancel();
    const old = cur as SceneInternals;
    if (!old.parts || !old.owned) { this.start(ctx, pageId, done); return; }
    sceneCounts.updates++;
    const local = changed && SPLIT_SWITCH !== "0" ? changedSubtrees(changed.prev, changed.next, changed.ids, pageId, ctx.children) : undefined;
    const plan = updatePlan(old, ctx, pageId, dirtyTops, false, local);
    const job: BuildJob = { kind: "build", pageId, ctx, latest: ctx, bumps: 0, base: cur, cancelled: false };
    this.job = job;
    void (async () => {
      const parts = await runSliced(recordParts(ctx, plan, true), this.sliceMs, () => job.cancelled);
      if (!parts) return;
      const fresh = new Set(parts.flatMap((p, i) => (!plan[i]!.keep && p.picture ? [p.picture.picture] : [])));
      const scene = await this.finish(job, { ctx, pageId, parts, fresh, base: old });
      if (scene) done(scene);
    })();
  }

  /**
   * Gleiche Seite, Szene `cur` wird angezeigt: Frames mit inzwischen angekommenen Bildern neu aufzeichnen; `done` nur,
   * wenn sich etwas geändert hat. `false`, wenn sich die Darstellungsgrundlage geändert hat – dann baut der Aufrufer
   * selbst neu auf.
   */
  refresh(cur: PageScene, ctx: RenderContext, pageId: string, done: (scene: PageScene) => void): boolean {
    const dirty = arrivedImages(cur, ctx, pageId);
    if (!dirty) { this.cancel(); return false; }
    const j = this.job;
    if (j && j.kind === "refresh" && j.base === cur && sameInputs(j.ctx, ctx)) { j.latest = ctx; j.bumps++; return true; }
    if (!dirty.size) return true;
    this.cancel();
    const job: BuildJob = { kind: "refresh", pageId, ctx, latest: ctx, bumps: 0, base: cur, cancelled: false };
    this.job = job;
    const base = cur as SceneInternals;
    void (async () => {
      const w: Work = { ctx: base.ctx!, pageId, parts: [...base.list!], fresh: new Set(), base };
      const scene = await this.finish(job, w);
      if (scene) done(scene);
    })();
    return true;
  }

  /** Bilder nachziehen (auch solche, die währenddessen ankommen), dann übernehmen */
  private async finish(job: BuildJob, w: Work): Promise<PageScene | undefined> {
    const cancelled = () => job.cancelled;
    for (;;) {
      const seen = job.bumps;
      if (!(await catchUpImages(w, job.latest, cancelled, this.sliceMs)) || job.cancelled) { discard(w); return undefined; }
      if (job.bumps === seen) break; // in der Zwischenzeit kein neuer Anstoß
    }
    if (this.job === job) this.job = undefined;
    return commit(w);
  }

  /** Läuft gerade ein Aufbau (nicht nur Bilder nachziehen) dieser Seite? */
  building(pageId: string): boolean {
    return this.job?.kind === "build" && this.job.pageId === pageId;
  }

  /**
   * Laufenden Aufbau anstoßen, ohne die Grundlage zu wechseln (z. B. Bilder kamen an, während Live-Änderungen gesammelt
   * und erst nach dem Übernehmen nachgezogen werden): am Ende werden die Bilder noch einmal geprüft.
   */
  bump(): void {
    if (this.job) this.job.bumps++;
  }

  /** laufenden Aufbau abbrechen (Seitenwechsel, Szene aus anderem Weg, Abbau des Viewers) */
  cancel(): void {
    if (this.job) this.job.cancelled = true;
    this.job = undefined;
  }
}

const gridsCache = new WeakMap<object, boolean>();
const hitsWithGrids = (hits: Hit[]) => hits.some((h) => !!h.node.layoutGrids?.length);
/**
 * Zeigt eine sichtbare Ebene der Szene Layout-Raster? Je Szene und je oberstem Teil gemerkt – sonst lief das je Rendern
 * des Editors über alle Treffer (70.000 Ebenen ≈ 30 ms), nach einer Änderung zählen nur die neu aufgezeichneten Teile.
 */
export function sceneHasLayoutGrids(scene: PageScene | undefined): boolean {
  if (!scene) return false;
  let v = gridsCache.get(scene);
  if (v === undefined) {
    const list = (scene as SceneInternals).list;
    v = list ? list.some((p) => { let g = gridsCache.get(p); if (g === undefined) gridsCache.set(p, (g = hitsWithGrids(p.hits))); return g; }) : hitsWithGrids(scene.hits);
    gridsCache.set(scene, v);
  }
  return v;
}
