/**
 * Dateiweite Abfragen (docs/19, Phase 2.5): reine Funktionen über einem vollständigen Dokument, die der Browser bei
 * kleinen Dateien selbst ausführt und der Server für seitenweise geöffnete große Dateien (der Browser kennt dann nur
 * die geladenen Seiten). Beide Seiten rechnen mit denselben Funktionen – so sind die Ergebnisse gleich.
 *
 * - Komponentenkatalog (Assets-Panel, Palette): lokale Komponenten und Sets je Seite
 * - Komponentenverzeichnis für Prüfregeln (Namen, Größen) und Instanzen je Komponente
 * - Figma-Bibliothekskopien
 * - Suchen über Seiten (Texte und Ebenennamen)
 */
import { childrenOf, type MoqliDocument, type Node, type NodeId } from "./index.ts";
import { parseVariantName } from "./components.ts";

const hiddenName = (s: string) => s.startsWith("_") || s.startsWith(".");

// ---------- Komponentenkatalog ----------

export interface CatalogItem {
  /** Komponente bzw. Set */
  id: NodeId;
  name: string;
  type: "component" | "component-set";
  /** Seite, auf der die Komponente liegt */
  pageId: NodeId;
  /** Knoten für die Vorschau (erste Variante) */
  previewId: NodeId;
  /** Zahl der Varianten (0 bei einzelnen Komponenten) */
  variants: number;
  /** Varianten-Eigenschaften mit ihren Werten (aus den Variantennamen „Größe=S, Zustand=Aktiv“) */
  variantProps?: Record<string, string[]>;
  description?: string;
  /** veraltet: Hinweis (leer, wenn ohne Hinweis markiert) */
  deprecated?: string;
  /** aus einer Figma-Bibliothek importiert, aber noch nicht mit einer Moqli-Bibliothek verknüpft */
  figmaLibrary?: boolean;
}
export interface CatalogGroup { id: NodeId; name: string; items: CatalogItem[] }

function itemOf(n: Node, pageId: NodeId, variants: Node[]): CatalogItem {
  const props: Record<string, string[]> = {};
  for (const v of variants) for (const [k, x] of Object.entries(parseVariantName(v.name))) { const l = (props[k] ??= []); if (!l.includes(x)) l.push(x); }
  const description = n.docs?.description ?? (n.ext?.figma?.["description"] as string | undefined);
  return {
    id: n.id, name: n.name, type: n.type as CatalogItem["type"], pageId, previewId: variants[0]?.id ?? n.id, variants: variants.length,
    ...(Object.keys(props).length ? { variantProps: props } : {}),
    ...(description ? { description } : {}),
    ...(n.deprecated ? { deprecated: n.deprecated.note ?? "" } : {}),
    ...(n.ext?.figma?.["sourceLibraryKey"] ? { figmaLibrary: true } : {}),
  };
}

/**
 * Lokale Komponenten und Sets je Seite in Ebenenreihenfolge: ohne interne Seiten, übernommene Bibliothekskomponenten,
 * versteckte Namen („_…“, „.…“), Komponenten in Komponenten und Inhalte von Instanzen. Sets ohne Varianten fehlen.
 */
export function localComponentGroups(doc: MoqliDocument, children: Map<NodeId, Node[]>, internal: ReadonlySet<NodeId> = new Set()): CatalogGroup[] {
  const out: CatalogGroup[] = [];
  for (const page of childrenOf(doc, doc.rootId, children)) {
    if (page.type !== "page" || internal.has(page.id) || page.internal) continue;
    const items: CatalogItem[] = [];
    const walk = (id: NodeId) => {
      for (const n of children.get(id) ?? []) {
        if (n.library) continue;
        if (n.type === "component-set") {
          const vs = (children.get(n.id) ?? []).filter((c) => c.type === "component");
          if (vs.length && !hiddenName(n.name)) items.push(itemOf(n, page.id, vs));
          continue;
        }
        if (n.type === "component") {
          if (!hiddenName(n.name)) items.push(itemOf(n, page.id, []));
          continue;
        }
        if (n.type !== "instance") walk(n.id);
      }
    };
    walk(page.id);
    if (items.length) out.push({ id: page.id, name: page.name, items });
  }
  return out;
}

// ---------- Komponentenverzeichnis für Prüfregeln, Instanzen ----------

/** Komponente (auch Variante) mit den Feldern, die Prüfregeln brauchen (Name, Größe, Set, Bibliothek) */
export type ComponentStub = Pick<Node, "id" | "type" | "name" | "parentId" | "size" | "library">;

/** Alle Komponenten und Sets der Datei als schmale Einträge (auch aus Bibliotheken übernommene) */
export function componentStubs(doc: MoqliDocument): ComponentStub[] {
  const out: ComponentStub[] = [];
  for (const n of Object.values(doc.nodes)) {
    if (n.type !== "component" && n.type !== "component-set") continue;
    out.push({ id: n.id, type: n.type, name: n.name, parentId: n.parentId, size: n.size, ...(n.library ? { library: n.library } : {}) });
  }
  return out;
}

/** Instanzen je Komponente (Varianten zählen zusätzlich bei ihrem Set) */
export function instancesByComponent(doc: MoqliDocument): Map<NodeId, NodeId[]> {
  const out = new Map<NodeId, NodeId[]>();
  const add = (k: NodeId, id: NodeId) => { const l = out.get(k); if (l) l.push(id); else out.set(k, [id]); };
  for (const n of Object.values(doc.nodes)) {
    if (n.type !== "instance" || !n.component) continue;
    const c = n.component.componentId;
    add(c, n.id);
    const set = doc.nodes[c]?.parentId;
    if (set && doc.nodes[set]?.type === "component-set") add(set, n.id);
  }
  return out;
}

/** Zahl der Instanzen je Komponente bzw. Set (wie `instancesByComponent`) */
export function instanceCounts(doc: MoqliDocument): Map<NodeId, number> {
  return new Map([...instancesByComponent(doc)].map(([k, v]) => [k, v.length]));
}

// ---------- Figma-Bibliothekskopien ----------

/** Wie viele Komponenten, Stile und Variablen die Datei noch als unverknüpfte Kopien aus Figma-Bibliotheken enthält */
export function figmaCopies(doc: MoqliDocument): { components: number; styles: number; variables: number; total: number } {
  let components = 0;
  for (const n of Object.values(doc.nodes)) {
    if ((n.type === "component" || n.type === "component-set") && !n.library && n.ext?.figma?.["sourceLibraryKey"] && doc.nodes[n.parentId ?? ""]?.type !== "component-set") components++;
  }
  const styles = Object.values(doc.styles ?? {}).filter((s) => s.sourceLibrary && !s.library).length;
  const variables = Object.values(doc.variables).filter((v) => v.sourceLibrary && !v.library).length;
  return { components, styles, variables, total: components + styles + variables };
}

// ---------- Suchen ----------

export type FindTarget = "text" | "names";
export interface FindOptions { query: string; target: FindTarget; caseSensitive?: boolean; wholeWord?: boolean; regex?: boolean }
export interface FindHit { id: NodeId; name: string; value: string; ranges: [number, number][]; /** Seite (nur bei Suche über Seiten) */ pageId?: NodeId }

/** Suchausdruck; undefined bei leerer Suche oder ungültigem regulärem Ausdruck */
export function findPattern(o: FindOptions): RegExp | undefined {
  if (!o.query) return undefined;
  let src = o.regex ? o.query : o.query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (o.wholeWord) src = `(?<![\\p{L}\\p{N}_])(?:${src})(?![\\p{L}\\p{N}_])`;
  try { return new RegExp(src, `gu${o.caseSensitive ? "" : "i"}`); } catch { return undefined; }
}

/** Ebenen unterhalb der Wurzeln (ohne Inhalte von Instanzen), in Listenreihenfolge */
export function descendants(doc: MoqliDocument, children: Map<NodeId, Node[]>, roots: NodeId[]): Node[] {
  const out: Node[] = [];
  const walk = (id: NodeId) => {
    for (const c of children.get(id) ?? []) {
      out.push(c);
      if (c.type !== "instance") walk(c.id);
    }
  };
  for (const r of roots) {
    const n = doc.nodes[r];
    if (!n) continue;
    if (n.type !== "page") out.push(n);
    if (n.type !== "instance") walk(n.id);
  }
  return out;
}

const valueOf = (n: Node, target: FindTarget) => (target === "names" ? n.name : n.type === "text" ? n.text?.characters ?? "" : undefined);

export function findMatches(doc: MoqliDocument, children: Map<NodeId, Node[]>, roots: NodeId[], o: FindOptions): FindHit[] {
  const re = findPattern(o);
  if (!re) return [];
  const hits: FindHit[] = [];
  for (const n of descendants(doc, children, roots)) {
    const value = valueOf(n, o.target);
    if (value === undefined || !value) continue;
    const ranges: [number, number][] = [];
    for (const m of value.matchAll(re)) { if (m[0].length) ranges.push([m.index, m.index + m[0].length]); }
    if (ranges.length) hits.push({ id: n.id, name: n.name, value, ranges });
  }
  return hits;
}

/** Suche über ganze Seiten; jeder Treffer nennt seine Seite (Seitenreihenfolge wie angegeben) */
export function findInPages(doc: MoqliDocument, children: Map<NodeId, Node[]>, pageIds: NodeId[], o: FindOptions): FindHit[] {
  const out: FindHit[] = [];
  for (const p of pageIds) for (const h of findMatches(doc, children, [p], o)) out.push({ ...h, pageId: p });
  return out;
}
