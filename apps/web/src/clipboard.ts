/**
 * Kopieren und Einfügen von Ebenen. Die Zwischenablage trägt die Knoten samt Nachfahren, ihre Weltlage und die
 * benötigten Pfade (Geometrie, Glyphen) als JSON in einem HTML-Fragment – so geht es auch zwischen Dateien und
 * Browserfenstern. Bilder verweisen auf Hashes der Quelldatei und fehlen beim Einfügen in eine andere Datei.
 */
import { between, buildChildIndex, childrenOf, componentLibrary, multiply, resolveTree, type Matrix, type MoqliDocument, type Node, type NodeId, type ResolvedNode } from "@moqli/model";
import { invert, newId } from "./editing.ts";
import type { Rect } from "./scene.ts";

export interface ClipData {
  v: 1;
  /** Herkunftsdatei (für Hinweise auf fehlende Bilder/Komponenten) */
  fileId: string;
  /** Ausgangsknoten mit ihrer Weltmatrix und ihren Seitengrenzen */
  roots: { id: NodeId; world: Matrix; bounds: Rect }[];
  /** alle Knoten (Ausgangsknoten und Nachfahren), in Baumreihenfolge */
  nodes: Node[];
  paths: Record<string, string>;
  /** Komponenten (samt Nachfahren), auf die kopierte Instanzen verweisen – zum Auflösen, falls sie im Ziel fehlen */
  components?: Node[];
  /** Herkunft kopierter Bibliothekskomponenten (Komponenten-ID → Bibliothek und Schlüssel): Varianten tragen sie nur am Set */
  libraries?: Record<NodeId, { id: string; key: string }>;
}

const PATH_REF = /"pathId":"([^"]+)"/g;

/** Auswahl in Zwischenablage-Daten übersetzen; Knoten, deren Vorfahr mitkopiert wird, entfallen als Ausgangsknoten */
export function copyNodes(doc: MoqliDocument, fileId: string, roots: { id: NodeId; world: Matrix; bounds: Rect }[], children?: Map<NodeId, Node[]>): ClipData {
  const set = new Set(roots.map((r) => r.id));
  const top = roots.filter((r) => { let p = doc.nodes[r.id]?.parentId; while (p) { if (set.has(p)) return false; p = doc.nodes[p]?.parentId ?? null; } return !!doc.nodes[r.id]; });
  // in Ebenenreihenfolge (unten zuerst), damit das Einfügen die Stapelung erhält
  top.sort((a, b) => order(doc, a.id).localeCompare(order(doc, b.id)));
  const nodes: Node[] = [];
  const walk = (n: Node) => { nodes.push(n); for (const c of childrenOf(doc, n.id, children)) walk(c); };
  for (const r of top) walk(doc.nodes[r.id]!);
  // Verwendete Komponenten (auch verschachtelt und per Austausch), soweit nicht selbst kopiert
  const have = new Set(nodes.map((n) => n.id));
  const components: Node[] = [];
  const want = (n: Node) => [n.component?.componentId, ...(n.component?.overrides ?? []).map((o) => o.props.swapComponentId)].filter((x): x is string => !!x);
  const queue = nodes.flatMap(want);
  while (queue.length) {
    const id = queue.pop()!;
    const c = doc.nodes[id];
    if (!c || have.has(id)) continue;
    const add = (n: Node) => { if (have.has(n.id)) return; have.add(n.id); components.push(n); queue.push(...want(n)); for (const k of childrenOf(doc, n.id, children)) add(k); };
    add(c);
  }
  const paths: Record<string, string> = {};
  for (const m of JSON.stringify([nodes, components]).matchAll(PATH_REF)) { const d = doc.paths[m[1]!]; if (d !== undefined) paths[m[1]!] = d; }
  const libraries: Record<NodeId, { id: string; key: string }> = {};
  for (const c of components) { const l = c.type === "component" ? componentLibrary(doc, c) : undefined; if (l) libraries[c.id] = { id: l.id, key: l.key }; }
  return { v: 1, fileId, roots: top, nodes, paths, ...(components.length ? { components } : {}), ...(Object.keys(libraries).length ? { libraries } : {}) };
}

/**
 * Bibliothekskomponenten, die beim Einfügen im Ziel fehlen (wie Figma: die Instanz bleibt mit der Bibliothek verknüpft,
 * statt abgelöst zu werden). Je Bibliothek die Schlüssel zum Nachladen. Stammt die Komponente aus der Quelldatei selbst
 * (Kopie aus der Bibliothek), ist die Quelldatei der Kandidat – ob sie eine veröffentlichte Bibliothek ist, zeigt erst
 * ihr Schnappschuss.
 */
export function libraryNeeds(data: ClipData, target: MoqliDocument): Map<string, string[]> {
  const own = new Set(data.nodes.map((n) => n.id));
  const nodes: Record<NodeId, Node> = {};
  for (const n of [...data.nodes, ...(data.components ?? [])]) nodes[n.id] = n;
  const src = { nodes } as MoqliDocument;
  const out = new Map<string, Set<string>>();
  const add = (lib: string, key: string) => { let k = out.get(lib); if (!k) out.set(lib, (k = new Set())); k.add(key); };
  for (const n of data.nodes) {
    const id = n.type === "instance" ? n.component?.componentId : undefined;
    if (!id || own.has(id) || target.nodes[id]) continue;
    const comp = nodes[id];
    const lib = data.libraries?.[id] ?? componentLibrary(src, comp);
    if (lib) { add(lib.id, lib.key); continue; }
    if (!data.fileId || !comp) continue;
    const set = comp.parentId ? nodes[comp.parentId] : undefined;
    add(data.fileId, `${data.fileId}:${set?.type === "component-set" ? set.id : comp.id}`);
  }
  return new Map([...out].map(([k, v]) => [k, [...v]]));
}

/**
 * Instanzen, deren Komponente es im Ziel nicht gibt, in normale Ebenen auflösen (wie „Instanz lösen“):
 * die aufgelöste Komponente samt Overrides wird zu echten Knoten. Mit Komponente im Ziel bleibt die Instanz.
 */
export function detachMissing(data: ClipData, target: MoqliDocument): ClipData {
  const own = new Set(data.nodes.map((n) => n.id));
  const missing = (n: Node) => n.type === "instance" && !!n.component && !own.has(n.component.componentId) && !target.nodes[n.component.componentId];
  if (!data.nodes.some(missing)) return data;
  // Quelle zum Auflösen: kopierte Knoten plus mitgelieferte Komponenten
  const nodes: Record<NodeId, Node> = {};
  for (const n of [...data.nodes, ...(data.components ?? [])]) nodes[n.id] = n;
  const src: MoqliDocument = { modelVersion: target.modelVersion, name: "", rootId: "", nodes, paths: data.paths, variables: {}, variableCollections: {}, assets: {} };
  const index = buildChildIndex(src);
  const skip = new Set<NodeId>();
  const out: Node[] = [];
  const materialize = (r: ResolvedNode, parentId: NodeId | null, top: Node | undefined) => {
    const { component: _c, ...rest } = r.node;
    const n: Node = { ...rest, id: r.address, type: r.node.type === "instance" ? "frame" : r.node.type, parentId: parentId ?? r.node.parentId };
    if (n.derived?.instance) { const { instance: _i, ...d } = n.derived; n.derived = Object.keys(d).length ? d : undefined; }
    if (top) { n.position = top.position; n.transform = top.transform; if (top.layoutChild) n.layoutChild = top.layoutChild; }
    out.push(n);
    for (const c of r.children) materialize(c, n.id, undefined);
  };
  for (const n of data.nodes) {
    if (skip.has(n.parentId ?? "")) { skip.add(n.id); continue; }
    if (missing(n)) {
      const r = resolveTree(src, n.id, { children: index, includeHidden: true });
      if (r) { skip.add(n.id); materialize(r, n.parentId, n); continue; }
    }
    out.push(n);
  }
  // Die aufgelöste Instanz behält ihre ID (Adresse ohne Instanzrahmen), Ausgangsknoten bleiben gültig
  return { ...data, nodes: out, components: [] };
}

/** Sortierschlüssel über den ganzen Pfad (Positionen der Vorfahren), damit Ausgangsknoten verschiedener Eltern vergleichbar sind */
function order(doc: MoqliDocument, id: NodeId): string {
  const parts: string[] = [];
  for (let n = doc.nodes[id]; n && n.parentId; n = doc.nodes[n.parentId]) parts.unshift(n.position.padEnd(12, " "));
  return parts.join("/");
}

/**
 * Knoten zum Einfügen vorbereiten: neue IDs, Ausgangsknoten unter `parentId` hinter dem letzten Kind, Weltlage
 * erhalten (`offset` verschiebt in Seitenkoordinaten). In Auto-Layout-Eltern werden sie absolut positioniert.
 */
export function pasteNodes(data: ClipData, doc: MoqliDocument, parentId: NodeId, parentWorld: Matrix, children?: Map<NodeId, Node[]>, offset = { x: 0, y: 0 }): { nodes: Node[]; roots: NodeId[] } {
  const ids = new Map<NodeId, NodeId>();
  for (const n of data.nodes) ids.set(n.id, newId());
  const rootIds = new Set(data.roots.map((r) => r.id));
  const inv = invert(parentWorld);
  const list = childrenOf(doc, parentId, children);
  let last = list[list.length - 1]?.position ?? null;
  const auto = !!doc.nodes[parentId]?.autoLayout;
  const nodes = data.nodes.map((src) => {
    const n: Node = { ...structuredClone(src), id: ids.get(src.id)! };
    // Instanzen einer mitkopierten Komponente zeigen auf die Kopie
    if (n.component && ids.has(n.component.componentId)) n.component = { ...n.component, componentId: ids.get(n.component.componentId)! };
    if (rootIds.has(src.id)) {
      const w = data.roots.find((r) => r.id === src.id)!.world;
      const t = multiply(inv, [w[0], w[1], w[2], w[3], w[4] + offset.x, w[5] + offset.y]);
      n.transform = [t[0], t[1], t[2], t[3], Math.round(t[4] * 100) / 100, Math.round(t[5] * 100) / 100];
      n.parentId = parentId;
      last = between(last, null);
      n.position = last;
      if (auto) n.layoutChild = { grow: 0, alignSelf: "auto", absolute: true };
      else if (n.layoutChild?.absolute) delete n.layoutChild;
    } else n.parentId = ids.get(src.parentId!) ?? parentId;
    return n;
  });
  return { nodes, roots: data.roots.map((r) => ids.get(r.id)!) };
}

/** Fehlende Bezüge in der Zieldatei (Bilder, Komponenten), für einen Hinweis */
export function missingRefs(data: ClipData, doc: MoqliDocument): { images: number; components: number } {
  const own = new Set(data.nodes.map((n) => n.id));
  let images = 0, components = 0;
  for (const n of data.nodes) {
    for (const p of n.fills) if (p.type === "image" && !doc.assets[p.imageHash]) images++;
    if (n.component && !own.has(n.component.componentId) && !doc.nodes[n.component.componentId]) components++;
  }
  return { images, components };
}

// ---------- Austausch über die System-Zwischenablage ----------

const MARK = "data-moqli-clip";

export function toHtml(data: ClipData): string {
  const bytes = new TextEncoder().encode(JSON.stringify(data));
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `<meta charset="utf-8"><div ${MARK}="${btoa(bin)}"></div>`;
}

export function fromHtml(html: string): ClipData | undefined {
  const m = new RegExp(`${MARK}="([A-Za-z0-9+/=]+)"`).exec(html);
  return m ? decodeJson(m[1]!) : undefined;
}

function decodeJson(b64: string): ClipData | undefined {
  try {
    const bin = atob(b64);
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    const d = JSON.parse(new TextDecoder().decode(bytes)) as ClipData;
    return d.v === 1 && Array.isArray(d.nodes) ? d : undefined;
  } catch { return undefined; }
}

// ---------- Einfügen aus Figma ----------

/** Figma legt beim Kopieren ein fig-kiwi-Archiv (wie canvas.fig) Base64-kodiert in die HTML-Zwischenablage */
export function figmaClipboardBytes(html: string): Uint8Array | undefined {
  const start = html.indexOf("(figma)");
  const end = start < 0 ? -1 : html.indexOf("(/figma)", start);
  if (end < 0) return undefined;
  try {
    const bin = atob(html.slice(start + 7, end));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch { return undefined; }
}

/**
 * Aus einem importierten Figma-Clipboard-Dokument Zwischenablage-Daten machen: Ausgangsknoten sind die Kinder der
 * sichtbaren Seiten, Komponenten (meist auf Figmas interner Seite) werden zum Auflösen mitgegeben.
 */
export function clipFromDocument(doc: MoqliDocument, internalPages: Set<NodeId>): ClipData {
  const index = buildChildIndex(doc);
  const pages = childrenOf(doc, doc.rootId, index).filter((p) => p.type === "page" && !internalPages.has(p.id));
  const roots = pages.flatMap((p) => childrenOf(doc, p.id, index)).map((n) => {
    const t = n.transform, w = n.size.x, h = n.size.y;
    const xs = [t[4], t[0] * w + t[4], t[2] * h + t[4], t[0] * w + t[2] * h + t[4]];
    const ys = [t[5], t[1] * w + t[5], t[3] * h + t[5], t[1] * w + t[3] * h + t[5]];
    const x = Math.min(...xs), y = Math.min(...ys);
    return { id: n.id, world: t, bounds: { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y } };
  });
  return copyNodes(doc, "figma", roots, index);
}
