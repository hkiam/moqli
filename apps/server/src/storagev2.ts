/**
 * Ablageformat v2 (docs/19 Abschnitt 5.3, Phase 2.2): ein Dokumentstand als Manifest plus inhaltsadressierte
 * Seiten-Blobs. Reine Funktionen ohne Speicherzugriff; das Schreiben und Lesen im Objektspeicher macht `FileStore`
 * (storage.ts), die Seitenpakete `pagepackage.ts`.
 *
 *   files/<id>/manifest.json.gz                  Manifest des aktuellen Stands
 *   files/<id>/versions/<n>/manifest.json.gz     Manifest einer früheren Version (verweist auf dieselben Blobs)
 *   files/<id>/v2/pages/<sha256>.ndjson.gz       Teilbaum einer Seite in Client-Form (ohne Figma-Rohdaten)
 *   files/<id>/v2/ext/<sha256>.json.gz           `ext` (Figma-Rohdaten) der Knoten einer Seite, nur Vollform
 *
 * Seiten-Blob (NDJSON, ein JSON-Wert je Zeile, gzip): Zeile 0 Kopf `{"v":1,"parts":<n>}`, danach je Teil eine Zeile
 * `{"glyphRuns"?, "nodes", "paths"}`. Ein Teil ist der Teilbaum eines direkten Kinds der Seite (Frame, Komponente,
 * Abschnitt …); Glyphen sind je Teil gepackt (glyphpack.ts), `paths` enthält die vom Teil benutzten Pfade. So lässt
 * sich ein einzelner Teil (z. B. eine Komponente auf der Bibliotheksseite) lesen, ohne die ganze Seite zu parsen.
 *
 * Die Prüfsumme ist SHA-256 über den unkomprimierten Inhalt: Unveränderte Seiten haben dieselbe Prüfsumme und werden
 * weder erneut komprimiert noch geschrieben; Versionen teilen sich die Blobs über ihre Manifeste.
 */
import { createHash } from "node:crypto";
import { buildChildIndex, collectPathsAndImages, nodeRefs, packGlyphs, unpackGlyphs, type MoqliDocument, type Node, type NodeId, type PackageOptions } from "@moqli/model";

/** Figma-Rohdaten, die auch der Browser braucht (Overrides, Bibliotheksschlüssel, Beschreibungen, seitenweise Strichstärken) */
export const CLIENT_EXT = ["overrideKey", "componentKey", "sourceLibraryKey", "description", "borderStrokeWeightsIndependent", "borderTopWeight", "borderRightWeight", "borderBottomWeight", "borderLeftWeight"];

/** Knoten für den Browser: ohne Figma-Rohdaten außer den nötigen Schlüsseln (idempotent) */
export function clientNode(n: Node): Node {
  if (!n.ext) return n;
  const f = n.ext.figma;
  const { ext: _ext, ...rest } = n;
  const keep = f ? Object.fromEntries(CLIENT_EXT.filter((k) => f[k] !== undefined).map((k) => [k, f[k]])) : {};
  return Object.keys(keep).length ? { ...rest, ext: { figma: keep } } : rest;
}

/** Dokument für den Browser: ohne Figma-Rohdaten außer den nötigen Schlüsseln. */
export function clientDocument(doc: MoqliDocument): MoqliDocument {
  const nodes: Record<string, Node> = {};
  for (const [id, n] of Object.entries(doc.nodes)) {
    // immer eine Kopie (wie bisher); Figma-Rohdaten wie in der Ablage v2 (clientNode)
    const { ext: _ext, ...rest } = n;
    nodes[id] = n.ext ? clientNode(n) : rest;
  }
  return { ...doc, nodes };
}

export const sha256 = (b: Uint8Array | string) => createHash("sha256").update(b).digest("hex");
export const SHA = /^[0-9a-f]{64}$/;

export interface V2Part {
  /** Wurzel des Teils (direktes Kind der Seite) */
  id: NodeId;
  /** alle Knoten des Teils (Tiefensuche) – Index Knoten → Seite/Teil */
  ids: NodeId[];
}

export interface V2Page {
  /** Seite (direktes Kind der Wurzel; meist type "page") */
  id: NodeId;
  /** Seitenknoten in Client-Form – gehört zum Kopf, damit jedes Paket alle Seiten flach kennt */
  node: Node;
  /** Prüfsumme des Seiten-Blobs */
  sha: string;
  /** Prüfsumme des ext-Blobs (nur Vollform und nur, wenn Knoten der Seite `ext` haben) */
  ext?: string;
  /** Knoten im Teilbaum (ohne Seitenknoten) */
  nodeCount: number;
  parts: V2Part[];
  /** von der Seite benutzt: Komponenten und andere Verweisziele (nodeRefs), Pfade, Bilder */
  uses: { components: NodeId[]; paths: string[]; images: string[] };
}

export interface ManifestV2 {
  format: "moqli-storage";
  version: 2;
  /** Vollform vorhanden (in Moqli bearbeitetes Dokument mit ext-Blobs) – sonst nur Client-Form, Vollform aus der .fig */
  native: boolean;
  /** Dokument ohne `nodes` und `paths`: Wurzel-ID, Name, Modellversion, Variablen, Sammlungen, Stile, Assets, Sprachen … */
  head: Omit<MoqliDocument, "nodes" | "paths">;
  /** Reihenfolge der Schlüssel im Dokument (damit Zusammengesetztes und Pakete auch byte-gleich serialisieren) */
  keys?: string[];
  /** Wurzelknoten (Client-Form) */
  root: Node;
  /** Knoten, die von der Wurzel aus nicht erreichbar sind (Client-Form; meist leer) */
  loose: Node[];
  /** Pfade, die kein Seitenteil benutzt, und Pfade von Stilen und Kopfknoten */
  paths: Record<string, string>;
  /** ext-Blob für Wurzel und lose Knoten */
  ext?: string;
  pages: V2Page[];
  index: { /** Komponente bzw. Komponentenset → Seite */ components: Record<NodeId, NodeId> };
  /** Prüfsummen der zugleich geschriebenen v1-Objekte (Rückfall, MOQLI_STORAGE_V1_COMPAT): nur bei Gleichheit gelesen */
  v1?: { client?: string; full?: string };
}

export interface V2Blob { sha: string; bytes: Uint8Array }
export interface V2Split { manifest: ManifestV2; pages: V2Blob[]; ext: V2Blob[] }

/** Inhalt einer Teil-Zeile */
interface PartLine { glyphRuns?: unknown[]; nodes: Record<NodeId, Node>; paths: Record<string, string> }
export interface V2PartData { nodes: Node[]; paths: Record<string, string> }

const enc = new TextEncoder();

/**
 * Dokument in Manifest und Blobs zerlegen. `doc` darf Voll- oder Client-Form sein (auch mit gepackten Glyphen);
 * mit `ext: true` werden die Figma-Rohdaten je Seite getrennt abgelegt (Vollform), sonst verworfen.
 */
export function splitDocument(input: MoqliDocument, opts: { ext: boolean }): V2Split {
  const pages: V2Blob[] = [], ext: V2Blob[] = [];
  const it = splitPages(input, opts);
  for (;;) {
    const r = it.next();
    if (r.done) { if (r.value.ext) ext.push(r.value.ext); return { manifest: r.value.manifest, pages, ext }; }
    if (r.value.blob) pages.push(r.value.blob);
    if (r.value.ext) ext.push(r.value.ext);
  }
}

/** Eine Seite aus `splitPages`: Eintrag im Manifest, Seiten-Blob und ext-Blob (fehlen bei übernommenen Seiten) */
export interface SplitPage { page: V2Page; blob?: V2Blob; ext?: V2Blob; reused?: true }

/**
 * Wie `splitDocument`, aber Seite für Seite (Strang X: Branch bzw. Ableitung anlegen ohne alle Seiten-Blobs zugleich im
 * Speicher). `reuse(top)` darf für eine unveränderte Seite ihren gespeicherten Eintrag liefern: Dann werden ihre Knoten
 * nur durchlaufen (Index, benutzte Komponenten), nicht serialisiert; Prüfsummen, Pfade und Bilder kommen aus dem
 * Eintrag. Passen Teile und Knoten nicht genau zum Eintrag, wird die Seite doch zerlegt. Das Ergebnis ist dasselbe wie
 * bei `splitDocument` (Test in `branch-x.test.ts`).
 */
export function* splitPages(input: MoqliDocument, opts: { ext: boolean }, reuse?: (top: Node) => V2Page | undefined): Generator<SplitPage, { manifest: ManifestV2; ext?: V2Blob }> {
  const doc = unpackGlyphs(input);
  const children = buildChildIndex(doc);
  const root = doc.nodes[doc.rootId];
  if (!root) throw new Error("Dokument ohne Wurzel");
  const seen = new Set<NodeId>([doc.rootId]);
  const usedByParts = new Set<string>();
  const headPaths = new Set<string>(), headImages = new Set<string>();
  const headExt: Record<NodeId, unknown> = {};
  const components: Record<NodeId, NodeId> = {};
  const pages: V2Page[] = [];
  const takeExt = (n: Node, into: Record<NodeId, unknown>) => { if (opts.ext && n.ext !== undefined) into[n.id] = n.ext; };

  collectPathsAndImages(root, headPaths, headImages);
  takeExt(root, headExt);
  for (const s of Object.values(doc.styles ?? {})) collectPathsAndImages(s, headPaths, headImages);

  /** Unveränderte Seite übernehmen: nur durchlaufen; undefined, wenn sie nicht genau zum Eintrag passt */
  const take = (top: Node, saved: V2Page): V2Page | undefined => {
    const mark: NodeId[] = [];
    const comps: [NodeId, NodeId][] = [];
    const usesC = new Set<NodeId>();
    const refs: NodeId[] = [];
    const kids = (children.get(top.id) ?? []).filter((c) => !seen.has(c.id));
    if (kids.length !== saved.parts.length) return undefined;
    const local = new Set<NodeId>();
    let count = 0;
    for (let qi = 0; qi < kids.length; qi++) {
      const want = saved.parts[qi]!;
      if (kids[qi]!.id !== want.id) return undefined;
      let k = 0;
      const stack = [kids[qi]!];
      while (stack.length) {
        const n = stack.pop()!;
        if (seen.has(n.id) || local.has(n.id)) continue;
        if (want.ids[k++] !== n.id) return undefined;
        local.add(n.id);
        mark.push(n.id);
        refs.length = 0;
        for (const r of nodeRefs(n, refs)) if (doc.nodes[r]) usesC.add(r);
        if (n.type === "component" || n.type === "component-set") comps.push([n.id, top.id]);
        const c = children.get(n.id);
        if (c) for (let i = c.length - 1; i >= 0; i--) stack.push(c[i]!);
      }
      if (k !== want.ids.length) return undefined;
      count += k;
    }
    for (const id of mark) seen.add(id);
    for (const [c, t] of comps) components[c] = t;
    for (const p of saved.uses.paths) usedByParts.add(p);
    return {
      id: top.id, node: clientNode(top), sha: saved.sha, nodeCount: count, parts: saved.parts,
      uses: { components: [...usesC], paths: saved.uses.paths, images: saved.uses.images },
    };
  };

  for (const top of children.get(doc.rootId) ?? []) {
    if (seen.has(top.id)) continue;
    seen.add(top.id);
    collectPathsAndImages(top, headPaths, headImages);
    const saved = reuse?.(top);
    const kept = saved && take(top, saved);
    if (kept) { pages.push(kept); yield { page: kept, reused: true }; continue; }
    const ext: Record<NodeId, unknown> = {};
    takeExt(top, ext);
    const parts: V2Part[] = [];
    const lines: string[] = [];
    const usesC = new Set<NodeId>(), usesP = new Set<string>(), usesI = new Set<string>();
    let count = 0;
    const refs: NodeId[] = [];
    for (const child of children.get(top.id) ?? []) {
      if (seen.has(child.id)) continue;
      const ids: NodeId[] = [];
      const nodes: Record<NodeId, Node> = {};
      const paths = new Set<string>();
      const stack = [child];
      while (stack.length) {
        const n = stack.pop()!;
        if (seen.has(n.id)) continue;
        seen.add(n.id);
        ids.push(n.id);
        nodes[n.id] = clientNode(n);
        takeExt(n, ext);
        collectPathsAndImages(n, paths, usesI);
        refs.length = 0;
        for (const r of nodeRefs(n, refs)) if (doc.nodes[r]) usesC.add(r);
        if (n.type === "component" || n.type === "component-set") components[n.id] = top.id;
        const kids = children.get(n.id);
        if (kids) for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]!);
      }
      count += ids.length;
      const pickedPaths: Record<string, string> = {};
      for (const p of paths) { usesP.add(p); usedByParts.add(p); if (doc.paths[p] !== undefined) pickedPaths[p] = doc.paths[p]!; }
      const packed = packGlyphs({ nodes } as MoqliDocument) as MoqliDocument & { glyphRuns?: unknown[] };
      const line: PartLine = { ...(packed.glyphRuns ? { glyphRuns: packed.glyphRuns } : {}), nodes: packed.nodes, paths: pickedPaths };
      lines.push(JSON.stringify(line));
      parts.push({ id: child.id, ids });
    }
    const bytes = enc.encode([JSON.stringify({ v: 1, parts: parts.length }), ...lines].join("\n"));
    lines.length = 0;
    const page: V2Page = {
      id: top.id, node: clientNode(top), sha: sha256(bytes), nodeCount: count, parts,
      uses: { components: [...usesC], paths: [...usesP], images: [...usesI] },
    };
    let extBlob: V2Blob | undefined;
    if (Object.keys(ext).length) {
      const e = enc.encode(JSON.stringify(ext));
      page.ext = sha256(e);
      extBlob = { sha: page.ext, bytes: e };
    }
    pages.push(page);
    yield { page, blob: { sha: page.sha, bytes }, ...(extBlob ? { ext: extBlob } : {}) };
  }

  const loose: Node[] = [];
  for (const n of Object.values(doc.nodes)) {
    if (seen.has(n.id)) continue;
    loose.push(clientNode(n));
    takeExt(n, headExt);
    collectPathsAndImages(n, headPaths, headImages);
    if (n.type === "component" || n.type === "component-set") components[n.id] = "";
  }
  const paths: Record<string, string> = {};
  for (const [k, v] of Object.entries(doc.paths ?? {})) if (!usedByParts.has(k) || headPaths.has(k)) paths[k] = v;
  const { nodes: _nodes, paths: _paths, ...head } = doc;
  const manifest: ManifestV2 = {
    format: "moqli-storage", version: 2, native: opts.ext, head, keys: Object.keys(doc), root: clientNode(root), loose, paths, pages,
    index: { components },
  };
  if (Object.keys(headExt).length) {
    const e = enc.encode(JSON.stringify(headExt));
    manifest.ext = sha256(e);
    return { manifest, ext: { sha: manifest.ext, bytes: e } };
  }
  return { manifest };
}

/**
 * Vollform zerlegen und prüfen, dass das mitgelieferte Browser-Dokument genau ihre Client-Form ist (so schreibt Moqli
 * seit jeher; ältere oder fremde Daten könnten abweichen). Wirft bei Abweichung – dann bleibt die Datei bei v1.
 */
export function splitChecked(full: MoqliDocument, client: MoqliDocument): V2Split {
  const a = splitDocument(full, { ext: true });
  const b = splitDocument(client, { ext: false });
  const shape = (s: V2Split) => JSON.stringify([s.pages.map((p) => p.sha), s.manifest.root, s.manifest.loose, s.manifest.paths, s.manifest.head, s.manifest.pages.map((p) => p.node)]);
  if (shape(a) !== shape(b)) throw new Error("Browser-Dokument passt nicht zum vollständigen Dokument");
  return a;
}

/** Alle Blob-Prüfsummen eines Manifests (für Aufräumen und Sicherung) */
export function manifestBlobs(m: ManifestV2): { pages: string[]; ext: string[] } {
  return { pages: m.pages.map((p) => p.sha), ext: [...m.pages.flatMap((p) => (p.ext ? [p.ext] : [])), ...(m.ext ? [m.ext] : [])] };
}

/** Dokument aus Kopf, Knoten und Pfaden in der ursprünglichen Schlüsselreihenfolge */
export function documentOf(m: ManifestV2, nodes: Record<NodeId, Node>, paths: Record<string, string>): MoqliDocument {
  const head = m.head as unknown as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const k of m.keys ?? [...Object.keys(head), "paths", "nodes"]) out[k] = k === "nodes" ? nodes : k === "paths" ? paths : head[k];
  for (const k of Object.keys(head)) if (!(k in out)) out[k] = head[k];
  out["nodes"] = nodes;
  out["paths"] = paths;
  return out as unknown as MoqliDocument;
}

/** Entpackter Seiten-Blob: Zeilen werden erst beim Zugriff geparst */
export class PageBlob {
  private readonly ends: number[] = [];
  constructor(readonly raw: Buffer) {
    let i = -1;
    while ((i = raw.indexOf(10, i + 1)) !== -1) this.ends.push(i);
    this.ends.push(raw.length);
  }
  get parts() { return this.ends.length - 1; }
  /** Teil `i` (0-basiert) mit entpackten Glyphen */
  part(i: number): V2PartData {
    if (i < 0 || i >= this.parts) throw new Error(`Seiten-Blob hat keinen Teil ${i}`);
    const line = JSON.parse(this.raw.toString("utf8", this.ends[i]! + 1, this.ends[i + 1]!)) as PartLine;
    const nodes = line.glyphRuns ? unpackGlyphs({ glyphRuns: line.glyphRuns, nodes: line.nodes } as unknown as MoqliDocument).nodes : line.nodes;
    return { nodes: Object.values(nodes), paths: line.paths };
  }
  /** grobe Heap-Schätzung eines geparsten Teils */
  partBytes(i: number) { return (this.ends[i + 1]! - this.ends[i]!) * 5; }
}

const withExt = (n: Node, ext: Record<NodeId, unknown> | undefined): Node => {
  const e = ext?.[n.id];
  if (e === undefined) return n.ext === undefined ? n : (({ ext: _e, ...rest }) => rest)(n);
  const { ext: _e, ...rest } = n;
  return { ...rest, ext: e as Node["ext"] };
};

export interface V2Loader {
  page(sha: string): Promise<PageBlob>;
  ext(sha: string): Promise<Record<NodeId, unknown>>;
}

/**
 * Ganzes Dokument aus Manifest und allen Seiten: Client-Form (wie `document.client.json.gz`, Glyphen entpackt) oder
 * Vollform mit `ext` (wie `document.json.gz`; nur bei `native`).
 */
export async function assembleDocument(m: ManifestV2, load: V2Loader, form: "client" | "full"): Promise<MoqliDocument> {
  const full = form === "full";
  if (full && !m.native) throw new Error("Ablage v2 enthält keine Vollform");
  const headExt = full && m.ext ? await load.ext(m.ext) : undefined;
  const nodes: Record<NodeId, Node> = {};
  const paths: Record<string, string> = {};
  nodes[m.root.id] = full ? withExt(m.root, headExt) : m.root;
  for (const p of m.pages) {
    const ext = full && p.ext ? await load.ext(p.ext) : undefined;
    nodes[p.id] = full ? withExt(p.node, ext) : p.node;
    const blob = await load.page(p.sha);
    for (let i = 0; i < blob.parts; i++) {
      const part = blob.part(i);
      for (const n of part.nodes) nodes[n.id] = full ? withExt(n, ext) : n;
      Object.assign(paths, part.paths);
    }
  }
  for (const n of m.loose) nodes[n.id] = full ? withExt(n, headExt) : n;
  Object.assign(paths, m.paths);
  return documentOf(m, nodes, paths);
}

/** Index Knoten → (Seite, Teil) eines Manifests, gemerkt je Manifest-Objekt */
const locIndexes = new WeakMap<ManifestV2, Map<NodeId, [number, number]>>();
export function locationIndex(m: ManifestV2): Map<NodeId, [number, number]> {
  let idx = locIndexes.get(m);
  if (!idx) {
    idx = new Map();
    m.pages.forEach((p, pi) => p.parts.forEach((part, qi) => { for (const id of part.ids) idx!.set(id, [pi, qi]); }));
    locIndexes.set(m, idx);
  }
  return idx;
}

/**
 * Quelle für ein Seitenpaket aus v2: Kopf, alle Seitenknoten, lose Knoten und genau die Teile, die die angefragten
 * Seiten/Knoten samt Abhängigkeitshülle brauchen. Die Hülle wird wie `dependencyClosure` berechnet; Verweise auf
 * noch nicht geladene Knoten laden deren Teil nach, bis nichts mehr fehlt. `pagePackage` auf dieser Quelle liefert
 * dasselbe Paket wie auf dem Volldokument (Orakeltest in apps/server/test/storage-v2.test.ts); nur die Knotenzahlen
 * je Seite kommen aus dem Manifest (`nodeCounts`).
 */
export async function packageSource(m: ManifestV2, loadPart: (page: number, part: number) => Promise<V2PartData>, pageIds: NodeId[], nodeIds: NodeId[], opts: PackageOptions = {}): Promise<{ doc: MoqliDocument; nodeCounts: Record<NodeId, number>; partsLoaded: number }> {
  const loc = locationIndex(m);
  const pageIdx = new Map(m.pages.map((p, i) => [p.id, i]));
  const nodes: Record<NodeId, Node> = { [m.root.id]: m.root };
  for (const p of m.pages) nodes[p.id] = p.node;
  for (const n of m.loose) nodes[n.id] = n;
  const paths: Record<string, string> = { ...m.paths };
  const loaded = new Set<string>();
  const want = new Set<string>();
  /** Teile, die den Teilbaum unter `id` enthalten (Seite: alle Teile, Wurzel: alles) */
  const partsFor = (id: NodeId) => {
    if (id === m.root.id) { m.pages.forEach((p, pi) => p.parts.forEach((_, qi) => want.add(`${pi}:${qi}`))); return; }
    const pi = pageIdx.get(id);
    if (pi !== undefined) { m.pages[pi]!.parts.forEach((_, qi) => want.add(`${pi}:${qi}`)); return; }
    const l = loc.get(id);
    if (l) want.add(`${l[0]}:${l[1]}`);
  };
  const flush = async () => {
    for (const k of want) {
      if (loaded.has(k)) continue;
      loaded.add(k);
      const [pi, qi] = k.split(":").map(Number) as [number, number];
      const part = await loadPart(pi, qi);
      for (const n of part.nodes) nodes[n.id] = n;
      Object.assign(paths, part.paths);
    }
    want.clear();
  };
  for (const id of [...pageIds, ...nodeIds]) partsFor(id);
  await flush();
  for (;;) {
    const doc = documentOf(m, nodes, paths);
    const children = buildChildIndex(doc);
    const roots = [...pageIds, ...nodeIds].filter((id) => nodes[id]);
    // Hülle wie dependencyClosure; fehlende Ziele (oder unvollständige Seiten-/Wurzel-Teilbäume) merken
    const own = new Set<NodeId>(), need = new Set<NodeId>(), seen = new Set<NodeId>();
    const queue: NodeId[] = [];
    const subtree = (id: NodeId, out: Set<NodeId>, q?: NodeId[]) => {
      const stack = [id];
      while (stack.length) {
        const x = stack.pop()!;
        if (out.has(x)) continue;
        out.add(x);
        q?.push(x);
        for (const c of children.get(x) ?? []) stack.push(c.id);
      }
    };
    for (const r of roots) subtree(r, own, queue);
    const refs: NodeId[] = [];
    while (queue.length) {
      const n = nodes[queue.pop()!];
      if (!n) continue;
      refs.length = 0;
      for (const ref of nodeRefs(n, refs)) {
        if (seen.has(ref)) continue;
        seen.add(ref);
        if (!nodes[ref] || ref === m.root.id || pageIdx.has(ref)) partsFor(ref);
        if (!nodes[ref]) continue;
        // `fullSets`: ganzes Set (liegt im selben Teil wie seine Varianten)
        const parent = opts.fullSets && nodes[ref]!.parentId ? nodes[nodes[ref]!.parentId!] : undefined;
        const root = parent?.type === "component-set" ? parent.id : ref;
        if (own.has(root) || need.has(root)) continue;
        const fresh: NodeId[] = [];
        const before = need.size;
        subtree(root, need, fresh);
        if (need.size > before) for (const x of fresh) if (!own.has(x)) queue.push(x);
      }
    }
    for (const k of [...want]) if (loaded.has(k)) want.delete(k);
    if (!want.size) return { doc, nodeCounts: Object.fromEntries(m.pages.map((p) => [p.id, p.nodeCount])), partsLoaded: loaded.size };
    await flush();
  }
}
