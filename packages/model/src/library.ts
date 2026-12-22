/**
 * Bibliotheken: Eine Datei veröffentlicht Komponenten, Stile und Variablen als Schnappschuss
 * (`buildLibrary`). Andere Dateien übernehmen daraus Kopien (`importFromLibrary`) – Komponenten auf eine interne
 * Seite, Stile und Variablen in ihre Tabellen –, jeweils mit `library` (Bibliothek, Schlüssel, Version) markiert.
 * Instanzen zeigen auf die lokale Kopie; ein Update ersetzt die Kopien durch den neuen Stand (`refreshFromLibrary`),
 * IDs und Override-Schlüssel bleiben dabei gleich, damit Instanzen und ihre Overrides weiter passen.
 */
import type { Asset, LibraryRef, MoqliDocument, Node, NodeId, Paint, Style, TextRun, Variable, VariableCollection } from "./index.ts";
import { mapValueVariables, valueReferences } from "./computed.ts";
import { buildChildIndex } from "./index.ts";
import { overrideKey } from "./resolve.ts";
import { defaultVariantOf } from "./components.ts";
import { isFigmaLibraryCopy } from "./variables.ts";
import { boundVariableIds, mapBoundVariables } from "./bindings.ts";

export interface LibraryComponent {
  /** Schlüssel (Figma-componentKey oder `<Bibliothek>:<ID>`), über Versionen stabil */
  key: string;
  /** ID des Wurzelknotens in der Bibliothek */
  id: NodeId;
  name: string;
  type: "component" | "component-set";
  description?: string;
  /** nur als Abhängigkeit enthalten (Name mit „_“ oder „.“, Kopie aus anderer Bibliothek) */
  hidden?: boolean;
  /** Seite in der Bibliothek */
  page: string;
  /** Wurzel zuerst, dann alle Nachfahren */
  nodes: Node[];
}

export interface LibrarySnapshot {
  libraryId: string;
  name: string;
  version: number;
  publishedAt: string;
  description?: string;
  components: LibraryComponent[];
  styles: Style[];
  variables: Variable[];
  collections: VariableCollection[];
  paths: Record<string, string>;
  assets: Record<string, Asset>;
  /** vorgelagerte Bibliotheken, deren Kopien diese Bibliothek enthält (Kette, z. B. Fluent → Bausteine) */
  upstream?: UpstreamLibrary[];
}

export interface UpstreamLibrary { id: string; name: string; version: number }

const isHiddenName = (name: string) => name.startsWith("_") || name.startsWith(".");

/** Schlüssel einer Komponente bzw. eines Sets */
export function componentKeyOf(n: Node, libraryId: string): string {
  return n.library?.key ?? (typeof n.ext?.figma?.["componentKey"] === "string" ? String(n.ext.figma["componentKey"]) : `${libraryId}:${n.id}`);
}

function subtree(id: NodeId, doc: MoqliDocument, children: Map<NodeId, Node[]>): Node[] {
  const out: Node[] = [];
  const walk = (n: Node) => { out.push(n); for (const c of children.get(n.id) ?? []) walk(c); };
  const root = doc.nodes[id];
  if (root) walk(root);
  return out;
}

/** Wurzel der Veröffentlichung: Set einer Variante, sonst die Komponente selbst */
function publishRoot(doc: MoqliDocument, id: NodeId): Node | undefined {
  const n = doc.nodes[id];
  if (!n) return undefined;
  const p = n.parentId ? doc.nodes[n.parentId] : undefined;
  return n.type === "component" && p?.type === "component-set" ? p : n.type === "component" || n.type === "component-set" ? n : undefined;
}

function pageOfNode(doc: MoqliDocument, id: NodeId): Node | undefined {
  let cur = doc.nodes[id];
  for (let i = 0; cur && i < 1000; i++) { if (cur.type === "page") return cur; cur = cur.parentId ? doc.nodes[cur.parentId] : undefined; }
  return undefined;
}

/** Komponenten-IDs, auf die Knoten verweisen (Instanzen, Tausch-Overrides, Instance-Swap-Eigenschaften) */
function referencedComponents(nodes: Node[]): NodeId[] {
  const out: NodeId[] = [];
  for (const n of nodes) {
    if (n.component) {
      out.push(n.component.componentId);
      // Werte von Instance-Swap-Eigenschaften (an der Instanz bzw. für verschachtelte gesetzt) sind ebenfalls Komponenten;
      // Text-Werte filtern die Aufrufer weg, weil sie keine Komponente treffen
      for (const v of Object.values(n.component.props ?? {})) if (typeof v === "string" && v) out.push(v);
      for (const o of n.component.overrides) {
        if (o.props.swapComponentId) out.push(o.props.swapComponentId);
        for (const v of Object.values(o.props.componentProps ?? {})) if (typeof v === "string" && v) out.push(v);
      }
    }
    if (n.deprecated?.replacement) out.push(n.deprecated.replacement);
    for (const d of n.componentProps ?? []) if (d.type === "instance-swap") { if (typeof d.default === "string" && d.default) out.push(d.default); out.push(...(d.preferred ?? [])); }
  }
  return out;
}

const scan = (json: string, re: RegExp) => { const out = new Set<string>(); for (const m of json.matchAll(re)) out.add(m[1]!); return out; };

/** Schnappschuss der veröffentlichten Inhalte einer Datei */
export function buildLibrary(doc: MoqliDocument, libraryId: string, name: string, version: number, publishedAt = new Date().toISOString(), description?: string): LibrarySnapshot {
  const children = buildChildIndex(doc);
  const roots = new Map<NodeId, { node: Node; hidden: boolean }>();
  for (const n of Object.values(doc.nodes)) {
    const root = publishRoot(doc, n.id);
    if (!root || root.id !== n.id) continue;
    // innerhalb anderer Komponenten liegende Komponenten gehören zu deren Inhalt
    let p = n.parentId ? doc.nodes[n.parentId] : undefined, nested = false;
    for (let i = 0; p && i < 1000; i++) { if (p.type === "component" || p.type === "component-set" || p.type === "instance") { nested = true; break; } p = p.parentId ? doc.nodes[p.parentId] : undefined; }
    if (nested) continue;
    const page = pageOfNode(doc, n.id);
    const hidden = isHiddenName(n.name) || !!n.library || !!page?.internal;
    if (!hidden) roots.set(n.id, { node: n, hidden });
  }
  // Abhängigkeiten (auch versteckte Komponenten) nachziehen
  const queue = [...roots.keys()];
  while (queue.length) {
    const id = queue.pop()!;
    for (const ref of referencedComponents(subtree(id, doc, children))) {
      const r = publishRoot(doc, ref);
      if (r && !roots.has(r.id)) { roots.set(r.id, { node: r, hidden: true }); queue.push(r.id); }
    }
  }
  const keyed = (n: Node): Node => {
    const rep = n.deprecated?.replacement ? publishRoot(doc, n.deprecated.replacement) : undefined;
    return rep ? { ...n, deprecated: { ...n.deprecated, replacementKey: componentKeyOf(rep, libraryId) } } : n;
  };
  const components: LibraryComponent[] = [...roots.values()].map(({ node, hidden }) => {
    const desc = node.docs?.description ?? node.ext?.figma?.["description"];
    return {
      key: componentKeyOf(node, libraryId), id: node.id, name: node.name, type: node.type as "component",
      ...(typeof desc === "string" && desc ? { description: desc } : {}), ...(hidden ? { hidden: true } : {}),
      page: pageOfNode(doc, node.id)?.name ?? "", nodes: subtree(node.id, doc, children).map(keyed),
    };
  }).sort((a, b) => Number(!!a.hidden) - Number(!!b.hidden) || a.name.localeCompare(b.name));
  const json = JSON.stringify(components);
  const paths: Record<string, string> = {};
  for (const id of scan(json, /"pathId":"([^"]+)"/g)) if (doc.paths[id] !== undefined) paths[id] = doc.paths[id]!;
  const repKey = <T extends { deprecated?: import("./index.ts").Deprecation }>(x: T, key: (id: string) => string | undefined): T =>
    x.deprecated?.replacement && key(x.deprecated.replacement) ? { ...x, deprecated: { ...x.deprecated, replacementKey: key(x.deprecated.replacement) } } : x;
  const styleKey = (id: string) => { const s = doc.styles?.[id]; return s ? s.library?.key ?? s.key ?? `${libraryId}:${s.id}` : undefined; };
  const varKey = (id: string) => { const v = doc.variables[id]; return v ? v.library?.key ?? `${libraryId}:${v.id}` : undefined; };
  const styles = Object.values(doc.styles ?? {}).map((s) => repKey(s, styleKey));
  const assets: Record<string, Asset> = {};
  for (const h of scan(json + JSON.stringify(styles), /"imageHash":"([^"]+)"/g)) if (doc.assets[h]) assets[h] = doc.assets[h]!;
  const upstream = upstreamLibraries(doc, libraryId);
  // Kopien aus fremden Figma-Bibliotheken gehören nicht zu dieser Bibliothek – nur mitnehmen, was Veröffentlichtes braucht
  const isCopy = (v: Variable) => !!v.sourceLibrary && !v.library;
  const copies = new Set(Object.values(doc.variables).filter(isCopy).map((v) => v.id));
  const keep = new Set(Object.values(doc.variables).filter((v) => !isCopy(v)).map((v) => v.id));
  if (copies.size) {
    const need = (text: string) => { const found: string[] = []; for (const id of scan(text, /"([^"]+)"/g)) if (copies.has(id) && !keep.has(id)) { keep.add(id); found.push(id); } return found; };
    let q = need(json + JSON.stringify(styles) + JSON.stringify([...keep].map((id) => doc.variables[id]!.valuesByMode)));
    while (q.length) q = need(JSON.stringify(q.map((id) => doc.variables[id]!.valuesByMode)));
  }
  const variables = Object.values(doc.variables).filter((v) => keep.has(v.id));
  const usedCols = new Set(variables.map((v) => v.collectionId));
  const collections = Object.values(doc.variableCollections).filter((c) => usedCols.has(c.id) || !isFigmaLibraryCopy(doc, c.id) || Object.values(doc.variableCollections).some((e) => e.extends === c.id && usedCols.has(e.id)));
  return {
    libraryId, name, version, publishedAt, ...(description ? { description } : {}),
    components, styles, variables: variables.map((v) => repKey(v, varKey)), collections, paths, assets,
    ...(upstream.length ? { upstream } : {}),
  };
}

/** Bibliotheken, aus denen ein Dokument Kopien enthält (ohne `self`), mit der ältesten verwendeten Version */
export function upstreamLibraries(doc: MoqliDocument, self?: string): UpstreamLibrary[] {
  const out: UpstreamLibrary[] = [];
  for (const [id, u] of libraryUsage(doc)) {
    if (id === self) continue;
    const page = doc.nodes[libraryPageId(id)];
    out.push({ id, name: page?.name.replace(/^Bibliothek: /, "") ?? "", version: u.version });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** Was eine Datei aus Bibliotheken verwendet (Kopien mit `library`) */
export function libraryUsage(doc: MoqliDocument): Map<string, { version: number; components: string[]; styles: string[]; variables: string[] }> {
  const out = new Map<string, { version: number; components: string[]; styles: string[]; variables: string[] }>();
  const at = (r: LibraryRef) => {
    let e = out.get(r.id);
    if (!e) out.set(r.id, (e = { version: r.version, components: [], styles: [], variables: [] }));
    e.version = Math.min(e.version, r.version);
    return e;
  };
  for (const n of Object.values(doc.nodes)) if (n.library && n.type !== "page") at(n.library).components.push(n.library.key);
  for (const s of Object.values(doc.styles ?? {})) if (s.library) at(s.library).styles.push(s.library.key);
  for (const v of Object.values(doc.variables)) if (v.library) at(v.library).variables.push(v.library.key);
  return out;
}

/**
 * Versionskonflikt bei einer Kette: Eine Bibliothek bringt Kopien einer vorgelagerten Bibliothek in einer anderen
 * Version mit, als die Datei schon hat. Je Datei gilt eine Version: die festgehaltene, sonst die höhere.
 */
export interface LibraryConflict {
  libraryId: string; name: string;
  /** Version in der Datei bzw. mitgebrachte Version */
  have: number; incoming: number;
  kept: "have" | "incoming"; reason: "pinned" | "newer" | "older";
}

export interface LibraryImportOptions {
  /** festgehaltene Versionen je Bibliothek (Kopien dieser Bibliotheken werden nicht ersetzt) */
  pinned?: Record<string, number>;
  /**
   * Komponentensets vollständig übernehmen (alle Varianten samt Abhängigkeiten). Standard: nur gebrauchte
   * Varianten – die verlangten (`want.variants`), sonst die erste, dazu die schon vorhandenen – und nur deren
   * Abhängigkeiten. Fehlende Varianten lassen sich jederzeit nachholen.
   */
  fullSets?: boolean;
}

/** Ergebnis einer Übernahme: zu schreibende Einträge und zu löschende Knoten */
export interface LibraryImport {
  nodes: Node[];
  remove: NodeId[];
  styles: Record<string, Style>;
  variables: Record<string, Variable>;
  collections: Record<string, VariableCollection>;
  paths: Record<string, string>;
  assets: Record<string, Asset>;
  /** lokale ID je Komponenten-Schlüssel (bei Sets: das Set) */
  components: Record<string, NodeId>;
  /** Versionskonflikte vorgelagerter Bibliotheken (Kette) */
  conflicts?: LibraryConflict[];
}

/** Präfix lokaler IDs für Kopien aus einer Bibliothek (gleich über Versionen) */
export const libraryPrefix = (libraryId: string) => `L${libraryId.replace(/-/g, "").slice(0, 8)}~`;
/** ID ohne Präfix einer übernommenen Kopie („Lbcccab3e~21:7950“ → „21:7950“) */
export const stripLibraryPrefix = (id: string) => id.replace(/^L[0-9a-f]{8}~/, "");
export const libraryPageId = (libraryId: string) => `${libraryPrefix(libraryId)}page`;

/**
 * Inhalte einer Bibliothek übernehmen: gewünschte Komponenten (Schlüssel), Stile und Variablen (IDs in der
 * Bibliothek) samt allem, worauf sie verweisen. Bereits vorhandene Kopien werden ersetzt.
 */
export function importFromLibrary(doc: MoqliDocument, snap: LibrarySnapshot, want: { components?: string[]; styles?: string[]; variables?: string[]; /** je Set-Schlüssel: gewünschte Varianten (IDs in der Bibliothek) */ variants?: Record<string, NodeId[]> }, opts: LibraryImportOptions = {}): LibraryImport {
  const pre = libraryPrefix(snap.libraryId);
  const ref = (key: string): LibraryRef => ({ id: snap.libraryId, key, version: snap.version });
  // Kopien vorgelagerter Bibliotheken (Kette): behalten ID und Herkunft, damit dieselbe Komponente nur einmal in
  // der Datei liegt – egal, über welche Stufe sie kommt
  const foreign = (r: LibraryRef | undefined): r is LibraryRef => !!r && r.id !== snap.libraryId;
  const upNodes = new Set<NodeId>(), upStyles = new Set<string>(), upVars = new Set<string>(), upCols = new Set<string>();
  const upVersion = new Map<string, number>();
  const noteUp = (r: LibraryRef) => upVersion.set(r.id, Math.min(upVersion.get(r.id) ?? r.version, r.version));
  for (const c of snap.components) { const r = c.nodes[0]?.library; if (foreign(r)) { noteUp(r); for (const n of c.nodes) upNodes.add(n.id); } }
  for (const x of snap.styles) if (foreign(x.library)) { noteUp(x.library); upStyles.add(x.id); }
  for (const x of snap.variables) if (foreign(x.library)) { noteUp(x.library); upVars.add(x.id); }
  for (const x of snap.collections) if (foreign(x.library)) { noteUp(x.library); upCols.add(x.id); }
  const local = (id: string) => (upNodes.has(id) || upStyles.has(id) || upVars.has(id) || upCols.has(id) ? id : `${pre}${id}`);
  // je vorgelagerter Bibliothek: vorhandene Kopien ersetzen oder behalten (festgehalten bzw. neuer)
  const have = libraryUsage(doc);
  const conflicts: LibraryConflict[] = [];
  const keepExisting = new Set<string>();
  for (const [id, incoming] of upVersion) {
    const cur = have.get(id)?.version, pin = opts.pinned?.[id];
    const name = snap.upstream?.find((u) => u.id === id)?.name ?? "";
    if (cur === undefined) {
      if (pin !== undefined && pin !== incoming) conflicts.push({ libraryId: id, name, have: pin, incoming, kept: "incoming", reason: "pinned" });
      continue;
    }
    if (pin !== undefined) { keepExisting.add(id); if (cur !== incoming) conflicts.push({ libraryId: id, name, have: cur, incoming, kept: "have", reason: "pinned" }); }
    else if (cur > incoming) { keepExisting.add(id); conflicts.push({ libraryId: id, name, have: cur, incoming, kept: "have", reason: "newer" }); }
    else if (cur < incoming) conflicts.push({ libraryId: id, name, have: cur, incoming, kept: "incoming", reason: "older" });
  }
  /** vorhandene Kopie einer festgehaltenen bzw. neueren vorgelagerten Bibliothek nicht anfassen */
  const skip = (r: LibraryRef | undefined, localId: string, table: Record<string, unknown>) => foreign(r) && keepExisting.has(r.id) && table[localId] !== undefined;

  // Komponenten mit Abhängigkeiten – bei Sets nur die gebrauchten Varianten (Standard)
  const entryOfNode = new Map<NodeId, LibraryComponent>();
  for (const c of snap.components) for (const n of c.nodes) entryOfNode.set(n.id, c);
  /** je Set: Variante (ID in der Bibliothek) je Knoten unterhalb einer Variante */
  const variantOf = new Map<NodeId, NodeId>();
  const variantsOfSet = new Map<string, Node[]>();
  for (const c of snap.components) {
    if (c.type !== "component-set") continue;
    const vs = c.nodes.filter((n) => n.parentId === c.id && n.type === "component");
    variantsOfSet.set(c.id, vs);
    const top = new Set(vs.map((v) => v.id));
    for (const n of c.nodes) {
      if (n.id === c.id) continue;
      if (top.has(n.id)) variantOf.set(n.id, n.id);
      else if (n.parentId && variantOf.has(n.parentId)) variantOf.set(n.id, variantOf.get(n.parentId)!);
    }
  }
  /** „all“ oder gewünschte Varianten je Komponente (nach ID: Figma-Dateien enthalten dieselbe Komponente mehrfach mit gleichem Schlüssel) */
  const need = new Map<string, "all" | Set<NodeId>>();
  const queue: LibraryComponent[] = [];
  const add = (c: LibraryComponent, variant?: NodeId) => {
    const cur = need.get(c.id);
    if (cur === "all") return;
    if (c.type !== "component-set" || opts.fullSets) { need.set(c.id, "all"); queue.push(c); return; }
    const set = cur ?? new Set<NodeId>();
    const vs = variantsOfSet.get(c.id) ?? [];
    // schon vorhandene Varianten einer früheren Teil-Übernahme bleiben (und werden mit aktualisiert) – auch bei
    // Sets, die nur als Abhängigkeit mitkommen; sonst löschte das Ersetzen der Kopie die übrigen Varianten
    const kept = cur ? [] : vs.filter((v) => doc.nodes[local(v.id)]).map((v) => v.id);
    for (const v of kept) set.add(v);
    const pick = variant && vs.some((v) => v.id === variant) ? variant : kept.length ? undefined : vs[0]?.id;
    const grew = !!pick && !set.has(pick);
    if (grew) set.add(pick!);
    need.set(c.id, set);
    if (grew || kept.length) queue.push(c);
  };
  // gewünschte Schlüssel: bei mehrfachen Kopien die, die die gewünschten Varianten enthält, sonst die erste
  const wanted = new Set<string>();
  for (const c of snap.components) {
    if (!want.components?.includes(c.key)) continue;
    const vs = want.variants?.[c.key]?.filter((v) => variantsOfSet.get(c.id)?.some((x) => x.id === v));
    if (vs?.length) { wanted.add(c.key); for (const v of vs) add(c, v); }
  }
  for (const c of snap.components) {
    if (!want.components?.includes(c.key) || wanted.has(c.key)) continue;
    wanted.add(c.key);
    add(c);
  }
  const included = (c: LibraryComponent) => { const w = need.get(c.id); return w === "all" ? c.nodes : c.nodes.filter((n) => n.id === c.id || (w?.has(variantOf.get(n.id) ?? "") ?? false)); };
  while (queue.length) {
    const c = queue.pop()!;
    for (const id of referencedComponents(included(c))) {
      const e = entryOfNode.get(id);
      if (!e) continue;
      // Verweis auf eine Variante → genau diese, auf das Set → die erste
      add(e, variantOf.get(id) === id ? id : undefined);
    }
  }
  const comps = new Map<string, LibraryComponent>();
  for (const c of snap.components) if (need.has(c.id)) comps.set(c.id, { ...c, nodes: included(c) });
  const nodeIds = new Set<NodeId>();
  for (const c of comps.values()) for (const n of c.nodes) nodeIds.add(n.id);
  const mapNode = (id: string) => (nodeIds.has(id) ? local(id) : id);

  // Stile und Variablen, auch die von Knoten verwendeten
  const styleById = new Map(snap.styles.map((s) => [s.id, s]));
  const varById = new Map(snap.variables.map((v) => [v.id, v]));
  const styleIds = new Set(want.styles ?? []);
  const varIds = new Set(want.variables ?? []);
  const nodeJson = JSON.stringify([...comps.values()].map((c) => c.nodes));
  for (const id of scan(nodeJson, /"(?:fill|stroke|text|effect)":"([^"]+)"/g)) if (styleById.has(id)) styleIds.add(id);
  for (const id of scan(nodeJson + JSON.stringify([...styleIds].map((i) => styleById.get(i))), /"variableId":"([^"]+)"/g)) if (varById.has(id)) varIds.add(id);
  for (const c of comps.values()) for (const n of c.nodes) for (const id of boundVariableIds(n)) if (varById.has(id)) varIds.add(id);
  // Alias-Ziele
  for (const q = [...varIds]; q.length;) {
    const v = varById.get(q.pop()!);
    for (const val of Object.values(v?.valuesByMode ?? {})) {
      for (const a of valueReferences(val)) if (varById.has(a) && !varIds.has(a)) { varIds.add(a); q.push(a); }
    }
  }
  const mapVar = (id: string) => (varIds.has(id) ? local(id) : id);
  const mapStyle = (id: string) => (styleIds.has(id) ? local(id) : id);
  const mapPaints = (ps: Paint[] | undefined) => ps?.map((p) => (p.type === "solid" && p.variable ? { ...p, variable: { variableId: mapVar(p.variable.variableId) } } : p));

  const out: LibraryImport = { nodes: [], remove: [], styles: {}, variables: {}, collections: {}, paths: {}, assets: {}, components: {} };
  const pageId = libraryPageId(snap.libraryId);
  if ([...comps.values()].some((c) => !foreign(c.nodes[0]?.library)) && !doc.nodes[pageId]) {
    out.nodes.push({
      id: pageId, type: "page", name: `Bibliothek: ${snap.name}`, parentId: doc.rootId, position: "~", internal: true,
      visible: true, locked: false, opacity: 1, blendMode: "normal", transform: [1, 0, 0, 1, 0, 0], size: { x: 0, y: 0 }, fills: [], effects: [], clipsContent: false, isMask: false,
    });
  }
  const mapProps = (props: Record<string, unknown> | undefined) => props && Object.fromEntries(Object.entries(props).map(([k, v]) => [k, typeof v === "string" ? mapNode(v) : v])) as Record<string, string | boolean>;

  // Seiten für Kopien vorgelagerter Bibliotheken
  for (const c of comps.values()) {
    const r = c.nodes[0]?.library;
    if (!foreign(r)) continue;
    const pid = libraryPageId(r.id);
    if (doc.nodes[pid] || out.nodes.some((n) => n.id === pid)) continue;
    out.nodes.push({
      id: pid, type: "page", name: `Bibliothek: ${snap.upstream?.find((u) => u.id === r.id)?.name || "vorgelagert"}`, parentId: doc.rootId, position: "~", internal: true,
      visible: true, locked: false, opacity: 1, blendMode: "normal", transform: [1, 0, 0, 1, 0, 0], size: { x: 0, y: 0 }, fills: [], effects: [], clipsContent: false, isMask: false,
    });
  }

  // Kinderindex einmal für alle ersetzten Kopien (bisher je Komponente neu: bei Tausenden Kopien quadratisch)
  let childIndex: Map<NodeId, Node[]> | undefined;
  for (const c of comps.values()) {
    const keep = new Set<NodeId>();
    const up = c.nodes[0]?.library;
    out.components[c.key] ??= local(c.id);
    if (skip(up, local(c.id), doc.nodes)) continue;
    c.nodes.forEach((n, i) => {
      const { prototype: _p, ...rest } = n;
      const m: Node = { ...rest, id: local(n.id), parentId: i === 0 ? (foreign(up) ? libraryPageId(up.id) : pageId) : mapNode(n.parentId ?? "") };
      // Override-Schlüssel bleiben die der Bibliothek, damit Overrides an Instanzen weiter passen
      m.ext = { ...n.ext, figma: { ...(n.ext?.figma ?? {}), overrideKey: overrideKey(n) } };
      if (i === 0) {
        m.library = foreign(up) ? up : ref(c.key);
        const all = variantsOfSet.get(c.id);
        // Teil-Übernahme eines Sets: alle Varianten merken, damit der Editor fehlende anbieten und nachholen kann
        // Teil-Set einer vorgelagerten Bibliothek: dessen Liste aller Varianten gilt (der Schnappschuss kennt nur einige)
        if (foreign(up) && up.variants) m.library = up;
        else if (all && need.get(c.id) !== "all" && c.nodes.length - 1 < (snap.components.find((x) => x.id === c.id)?.nodes.length ?? 0) - 1) m.library = { ...m.library, variants: all.map((v) => ({ id: local(v.id), name: v.name })) };
        else if (m.library.variants) { const { variants: _v, ...r } = m.library; m.library = r; }
      } else delete m.library;
      if (n.fills.length) m.fills = mapPaints(n.fills)!;
      if (n.stroke) m.stroke = { ...n.stroke, paints: mapPaints(n.stroke.paints)! };
      if (n.styleRefs) m.styleRefs = Object.fromEntries(Object.entries(n.styleRefs).map(([k, v]) => [k, mapStyle(v!)]));
      if (n.component) {
        const props = mapProps(n.component.props);
        m.component = {
          componentId: mapNode(n.component.componentId),
          overrides: n.component.overrides.map((o) => ({
            ...o,
            props: {
              ...o.props,
              ...(o.props.swapComponentId ? { swapComponentId: mapNode(o.props.swapComponentId) } : {}),
              ...(o.props.fills ? { fills: mapPaints(o.props.fills)! } : {}),
              ...(o.props.stroke ? { stroke: { ...o.props.stroke, paints: mapPaints(o.props.stroke.paints)! } } : {}),
              ...(o.props.componentProps ? { componentProps: mapProps(o.props.componentProps)! } : {}),
            },
          })),
          ...(props ? { props } : {}),
        };
      }
      Object.assign(m, mapBoundVariables(m, mapVar));
      if (n.deprecated?.replacement) m.deprecated = { ...n.deprecated, replacement: mapNode(n.deprecated.replacement) };
      if (n.componentProps) m.componentProps = n.componentProps.map((d) => (d.type === "instance-swap" ? { ...d, default: typeof d.default === "string" ? mapNode(d.default) : d.default, ...(d.preferred ? { preferred: d.preferred.map(mapNode) } : {}) } : d));
      out.nodes.push(m);
      keep.add(m.id);
    });
    // bei einem Update: nicht mehr vorhandene Ebenen der alten Kopie entfernen
    const old = doc.nodes[local(c.id)];
    if (old) {
      const children = (childIndex ??= buildChildIndex(doc));
      // Varianten eines vorgelagerten Sets, die dieser Schnappschuss gar nicht mitbringt (Teil-Set), hat die Datei
      // anderswoher (direkt aus der vorgelagerten Bibliothek) – sie bleiben samt Inhalt
      const known = new Set((variantsOfSet.get(c.id) ?? []).map((v) => local(v.id)));
      const foreignVariant = (n: Node) => foreign(up) && n.parentId === old.id && n.type === "component" && !known.has(n.id);
      const spared = new Set<NodeId>();
      for (const n of subtree(old.id, doc, children)) {
        if (keep.has(n.id)) continue;
        if (foreignVariant(n) || (n.parentId && spared.has(n.parentId))) { spared.add(n.id); continue; }
        out.remove.push(n.id);
      }
    }
  }

  for (const id of styleIds) {
    const s = styleById.get(id)!;
    if (skip(s.library, local(id), doc.styles ?? {})) continue;
    const { sourceLibrary: _sl, ...sr } = s;
    out.styles[local(id)] = { ...sr, id: local(id), ...(s.paints ? { paints: mapPaints(s.paints)! } : {}), ...(s.deprecated?.replacement ? { deprecated: { ...s.deprecated, replacement: local(s.deprecated.replacement) } } : {}), library: foreign(s.library) ? s.library : ref(s.key ?? `${snap.libraryId}:${s.id}`) };
  }
  const colIds = new Set<string>();
  for (const id of varIds) {
    const v = varById.get(id)!;
    colIds.add(v.collectionId);
    if (skip(v.library, local(id), doc.variables)) continue;
    const values = Object.fromEntries(Object.entries(v.valuesByMode).map(([m, val]) => [m, mapValueVariables(val, mapVar)]));
    const { sourceLibrary: _vl, ...vr } = v;
    out.variables[local(id)] = { ...vr, id: local(id), collectionId: local(v.collectionId), valuesByMode: values, ...(v.deprecated?.replacement ? { deprecated: { ...v.deprecated, replacement: local(v.deprecated.replacement) } } : {}), library: foreign(v.library) ? v.library : ref(`${snap.libraryId}:${v.id}`) };
  }
  // Erweiterungen (Marken) der übernommenen Collections kommen mit; Überschreibungen nur für übernommene Variablen
  const snapCols = new Map(snap.collections.map((c) => [c.id, c]));
  const rootOf = (c: VariableCollection) => { let x = c; for (let i = 0; x.extends && snapCols.has(x.extends) && i < 16; i++) x = snapCols.get(x.extends)!; return x.id; };
  const mapVal = (val: unknown) => mapValueVariables(val, mapVar);
  for (const c of snap.collections) {
    if (!colIds.has(rootOf(c))) continue;
    if (skip(c.library, local(c.id), doc.variableCollections)) continue;
    const overrides = c.overrides ? Object.fromEntries(Object.entries(c.overrides).filter(([vid]) => varIds.has(vid)).map(([vid, o]) => [local(vid), Object.fromEntries(Object.entries(o).map(([m, val]) => [m, mapVal(val)]))])) : undefined;
    const { overrides: _o, ...rest } = c;
    out.collections[local(c.id)] = { ...rest, id: local(c.id), ...(c.extends ? { extends: local(c.extends) } : {}), ...(overrides && Object.keys(overrides).length ? { overrides } : {}), library: foreign(c.library) ? c.library : { ...ref(`${snap.libraryId}:${c.id}`), name: snap.name } };
  }
  if (conflicts.length) out.conflicts = conflicts;

  const json = JSON.stringify(out.nodes) + JSON.stringify(out.styles);
  for (const p of scan(json, /"pathId":"([^"]+)"/g)) if (snap.paths[p] !== undefined && doc.paths[p] === undefined) out.paths[p] = snap.paths[p]!;
  for (const h of scan(json, /"imageHash":"([^"]+)"/g)) if (snap.assets[h] && !doc.assets[h]) out.assets[h] = snap.assets[h]!;
  return out;
}

/**
 * Bei einem Update ausgelassene Einträge (Review mit Häkchen): Komponenten nach Schlüssel, Stile und Variablen nach
 * ID in der Bibliothek. Braucht eine übernommene Komponente einen ausgelassenen Eintrag, kommt er trotzdem mit.
 */
export interface LibraryRefreshSkip { components?: string[]; styles?: string[]; variables?: string[] }

/** Alle aus einer Bibliothek übernommenen Inhalte auf den Stand des Schnappschusses bringen (ohne `skip`) */
export function refreshFromLibrary(doc: MoqliDocument, snap: LibrarySnapshot, opts: LibraryImportOptions & { skip?: LibraryRefreshSkip } = {}): LibraryImport {
  const u = libraryUsage(doc).get(snap.libraryId);
  const pre = libraryPrefix(snap.libraryId);
  const strip = (id: string) => (id.startsWith(pre) ? id.slice(pre.length) : id);
  // Instanzen (und Tausch-Overrides), deren Komponente in der Datei fehlt – etwa nach einem fehlerhaften früheren
  // Abgleich –, holen ihre Komponente bzw. Variante aus der Bibliothek nach
  const entryOf = new Map<NodeId, LibraryComponent>();
  for (const c of snap.components) for (const n of c.nodes) if (n.id === c.id || n.parentId === c.id) entryOf.set(n.id, c);
  const components = new Set(u?.components ?? []);
  const variants: Record<string, NodeId[]> = {};
  const repair = (id: string | undefined) => {
    if (!id || doc.nodes[id]) return;
    const libId = entryOf.has(id) ? id : strip(id);
    const c = entryOf.get(libId);
    if (!c) return;
    components.add(c.key);
    if (c.type === "component-set" && libId !== c.id) (variants[c.key] ??= []).push(libId);
  };
  for (const n of Object.values(doc.nodes)) {
    if (n.type !== "instance" || !n.component) continue;
    repair(n.component.componentId);
    for (const o of n.component.overrides) repair(o.props.swapComponentId);
  }
  // Sets mit nachzuholenden Varianten: auch die vorhandenen Varianten wieder angeben (sonst käme nur die neue)
  for (const key of Object.keys(variants)) {
    const c = snap.components.find((x) => x.key === key)!;
    for (const n of c.nodes) if (n.parentId === c.id && n.type === "component" && (doc.nodes[n.id] || doc.nodes[`${pre}${n.id}`])) variants[key]!.push(n.id);
  }
  const skipC = new Set(opts.skip?.components ?? []), skipS = new Set(opts.skip?.styles ?? []), skipV = new Set(opts.skip?.variables ?? []);
  const { skip: _skip, ...importOpts } = opts;
  return importFromLibrary(doc, snap, {
    components: [...components].filter((k) => !skipC.has(k)),
    ...(Object.keys(variants).length ? { variants } : {}),
    styles: Object.values(doc.styles ?? {}).filter((s) => s.library?.id === snap.libraryId).map((s) => strip(s.id)).filter((id) => !skipS.has(id)),
    variables: Object.values(doc.variables).filter((v) => v.library?.id === snap.libraryId).map((v) => strip(v.id)).filter((id) => !skipV.has(id)),
  }, importOpts);
}

/** Standardvariante eines Sets (oben links, wie Figma) bzw. die Komponente selbst (zum Einfügen einer Instanz) */
export function defaultVariant(doc: MoqliDocument, id: NodeId): NodeId | undefined {
  const n = doc.nodes[id];
  if (n?.type === "component") return id;
  if (n?.type !== "component-set") return undefined;
  return defaultVariantOf(doc, id)?.id;
}

/** Ergebnis von `linkFigmaLibrary`: Übernahme plus umgebogene Verweise und entfernte Figma-Kopien */
export interface FigmaLibraryLink extends LibraryImport {
  dropStyles: string[];
  dropVariables: string[];
  dropCollections: string[];
  stats: { components: number; styles: number; variables: number; references: number };
}

const isComp = (n: Node | undefined): n is Node => !!n && (n.type === "component" || n.type === "component-set");
const figmaLib = (n: Node) => (typeof n.ext?.figma?.["sourceLibraryKey"] === "string" ? String(n.ext.figma["sourceLibraryKey"]) : undefined);

/** Kopien über ihre Quell-ID zuordnen (je Figma-Bibliothek nur, wenn mindestens die Hälfte ihrer Kopien passt) */
function bySourceId<T extends { id: string; name: string; type: string; sourceLibrary?: string; sourceId?: string; library?: LibraryRef }>(copies: T[], snapById: Map<string, T>, out: Map<string, T>) {
  const byLib = new Map<string, { copy: T; hit?: T }[]>();
  for (const c of copies) {
    if (!c.sourceLibrary || c.library || out.has(c.id)) continue;
    const t = c.sourceId ? snapById.get(c.sourceId) : undefined;
    const l = byLib.get(c.sourceLibrary) ?? [];
    l.push({ copy: c, ...(t && t.type === c.type && t.name === c.name ? { hit: t } : {}) });
    byLib.set(c.sourceLibrary, l);
  }
  for (const list of byLib.values()) {
    const hits = list.filter((x) => x.hit);
    if (!hits.length || hits.length < list.length / 2) continue;
    for (const x of hits) out.set(x.copy.id, x.hit!);
  }
}

/**
 * Welche Figma-Kopien einer importierten Datei zu einer Bibliothek gehören. Komponenten werden über die Figma-ID
 * der Quelle (Override-Schlüssel der Kopie = ID in der Bibliotheksdatei) bzw. den componentKey zugeordnet – und
 * nur für Figma-Bibliotheken, deren Kopien überwiegend passen; Stile und Variablen über ihren Figma-Schlüssel.
 */
export function matchFigmaLibrary(doc: MoqliDocument, snap: LibrarySnapshot) {
  // Quell-ID bzw. componentKey → Eintrag (auch für Varianten eines Sets)
  const byId = new Map<string, LibraryComponent>();
  const byKey = new Map<string, LibraryComponent>();
  for (const c of snap.components) {
    byKey.set(c.key, c);
    for (const n of c.nodes) {
      if (!isComp(n)) continue;
      byId.set(n.id, c);
      if (!byId.has(overrideKey(n))) byId.set(overrideKey(n), c);
      const k = n.ext?.figma?.["componentKey"];
      if (typeof k === "string") byKey.set(k, c);
    }
  }
  const find = (n: Node) => {
    const ck = n.ext?.figma?.["componentKey"];
    return byId.get(overrideKey(n)) ?? (typeof ck === "string" ? byKey.get(ck) : undefined);
  };
  const children = buildChildIndex(doc);
  const cand = new Map<string, { root: Node; entry?: LibraryComponent }[]>();
  for (const n of Object.values(doc.nodes)) {
    if (n.library || !isComp(n) || publishRoot(doc, n.id)?.id !== n.id) continue;
    const variants = n.type === "component-set" ? (children.get(n.id) ?? []).filter((k) => k.type === "component") : [];
    const lk = figmaLib(n) ?? variants.map(figmaLib).find(Boolean);
    if (!lk) continue;
    let entry = find(n);
    if (entry && entry.type !== n.type) entry = undefined;
    for (const v of variants) { if (entry) break; const e = find(v); if (e?.type === "component-set") entry = e; }
    const l = cand.get(lk) ?? [];
    l.push({ root: n, ...(entry ? { entry } : {}) });
    cand.set(lk, l);
  }
  const components = new Map<NodeId, LibraryComponent>();
  const figmaLibraries: string[] = [];
  for (const [lk, list] of cand) {
    const hits = list.filter((c) => c.entry && c.entry.name === c.root.name).length;
    if (hits === 0 || hits < list.length / 2) continue;
    figmaLibraries.push(lk);
    for (const c of list) if (c.entry) components.set(c.root.id, c.entry);
  }
  const styleByKey = new Map(snap.styles.filter((s) => s.key).map((s) => [s.key!, s]));
  const styles = new Map<string, Style>();
  for (const s of Object.values(doc.styles ?? {})) { const t = s.sourceLibrary && !s.library && s.key ? styleByKey.get(s.key) : undefined; if (t && t.type === s.type) styles.set(s.id, t); }
  const varByKey = new Map(snap.variables.filter((v) => v.key).map((v) => [v.key!, v]));
  const variables = new Map<string, Variable>();
  for (const v of Object.values(doc.variables)) { const t = v.sourceLibrary && !v.library && v.key ? varByKey.get(v.key) : undefined; if (t && t.type === v.type) variables.set(v.id, t); }
  // Ohne Figma-Schlüssel (die Bibliothek wurde als Datei importiert): über die ID in der Quelldatei (publishID) mit
  // gleichem Namen und Typ – nur für Figma-Bibliotheken, deren Kopien überwiegend so passen
  bySourceId(Object.values(doc.variables), new Map(snap.variables.map((v) => [v.id, v])), variables);
  bySourceId(Object.values(doc.styles ?? {}), new Map(snap.styles.map((s) => [s.id, s])), styles);
  return { components, styles, variables, figmaLibraries };
}

/**
 * Figma-Kopien einer importierten Datei durch Kopien aus der Moqli-Bibliothek ersetzen: Instanzen, Tausch-Overrides,
 * Stil- und Variablenverweise zeigen danach auf die Bibliothekskopien (die Updates bekommen), die alten Kopien
 * werden entfernt. Overrides bleiben gültig, weil beide Seiten die Figma-IDs der Quelle als Schlüssel tragen.
 */
export function linkFigmaLibrary(doc: MoqliDocument, snap: LibrarySnapshot): FigmaLibraryLink {
  return relinkCopies(doc, snap, matchFigmaLibrary(doc, snap), true);
}

/** Zuordnung alter Kopien zu Einträgen einer Bibliothek */
interface CopyMatch { components: Map<NodeId, LibraryComponent>; styles: Map<string, Style>; variables: Map<string, Variable> }

/**
 * Inhalte einer anderen Bibliothek übernehmen und alle Verweise von den bisherigen Kopien darauf umhängen
 * („Bibliothek tauschen“, z. B. Marke A → Marke B). Zuordnung über Namen: Komponenten und Sets (Varianten über ihren
 * Namen), Stile über Name und Art, Variablen über Collection- und Variablennamen.
 */
export function swapLibrary(doc: MoqliDocument, fromLibraryId: string, snap: LibrarySnapshot): FigmaLibraryLink {
  const low = (s: string) => s.trim().toLowerCase();
  const comps = new Map<string, LibraryComponent>();
  for (const c of [...snap.components].reverse()) comps.set(`${c.type}:${low(c.name)}`, c); // sichtbare gewinnen
  const components = new Map<NodeId, LibraryComponent>();
  for (const n of Object.values(doc.nodes)) {
    if (n.library?.id !== fromLibraryId || !isComp(n)) continue;
    const e = comps.get(`${n.type}:${low(n.name)}`);
    if (e) components.set(n.id, e);
  }
  const styleBy = new Map(snap.styles.map((st) => [`${st.type}:${low(st.name)}`, st]));
  const styles = new Map<string, Style>();
  for (const st of Object.values(doc.styles ?? {})) { const t = st.library?.id === fromLibraryId ? styleBy.get(`${st.type}:${low(st.name)}`) : undefined; if (t) styles.set(st.id, t); }
  const colName = new Map(snap.collections.map((c) => [c.id, low(c.name)]));
  const varBy = new Map(snap.variables.map((v) => [`${colName.get(v.collectionId)}/${low(v.name)}:${v.type}`, v]));
  const variables = new Map<string, Variable>();
  for (const v of Object.values(doc.variables)) {
    if (v.library?.id !== fromLibraryId) continue;
    const t = varBy.get(`${low(doc.variableCollections[v.collectionId]?.name ?? "")}/${low(v.name)}:${v.type}`);
    if (t) variables.set(v.id, t);
  }
  return relinkCopies(doc, snap, { components, styles, variables }, false);
}

/** Ergebnis von `matchLocalVariables`: welche lokale Variable auf welche Bibliotheksvariable passt und warum nicht */
export interface LocalVariableMatch {
  /** lokale Variablen-ID → Bibliotheksvariable (Werte in allen Modes gleich) */
  variables: Map<string, Variable>;
  /** gleicher Name, aber andere Werte – bleiben lokal */
  mismatched: { id: string; name: string; collection: string; mode: string; local: unknown; library: unknown }[];
  /** kein gleichnamiges Gegenstück in der Bibliothek */
  unmatched: { id: string; name: string; collection: string }[];
}

/** Wert einer Variablen in einem Mode (über den Namen; fehlt er, der Standard-Mode), Aliase aufgelöst */
function resolveByModeName(vars: Record<string, Variable>, cols: Record<string, VariableCollection>, id: string, modeName: string): unknown {
  let v = vars[id];
  for (let i = 0; v && i < 30; i++) {
    const c = cols[v.collectionId];
    const mode = c?.modes.find((m) => m.name.trim().toLowerCase() === modeName.trim().toLowerCase()) ?? c?.modes.find((m) => m.id === c.defaultModeId) ?? c?.modes[0];
    const val = mode && mode.id in v.valuesByMode ? v.valuesByMode[mode.id] : Object.values(v.valuesByMode)[0];
    if (val && typeof val === "object" && "alias" in val) { v = vars[(val as { alias: string }).alias]; continue; }
    return val;
  }
  return undefined;
}

const sameValue = (a: unknown, b: unknown): boolean => {
  if (typeof a === "number" && typeof b === "number") return Math.abs(a - b) < 1e-3;
  if (a && b && typeof a === "object" && typeof b === "object" && "r" in a && "r" in b) {
    const x = a as { r: number; g: number; b: number; a?: number }, y = b as typeof x;
    return (["r", "g", "b"] as const).every((k) => Math.round(x[k] * 255) === Math.round(y[k] * 255)) && Math.abs((x.a ?? 1) - (y.a ?? 1)) < 0.01;
  }
  return a === b;
};

/**
 * Lokale Variablen (nicht aus einer Bibliothek übernommen) einer Bibliothek zuordnen – über Variablennamen und Typ, die
 * Collection darf anders heißen (Kopien aus verschiedenen Kits: „Color“, „Mode: Web“, „Theme“ …). Zugeordnet wird nur,
 * wenn die aufgelösten Werte in jedem Mode der lokalen Collection gleich sind (Mode über den Namen, sonst der Standard-
 * Mode der Bibliothek); passen mehrere gleichnamige Bibliotheksvariablen, gewinnt die erste mit gleichen Werten.
 */
export function matchLocalVariables(doc: MoqliDocument, snap: LibrarySnapshot, opts: { collections?: string[] } = {}): LocalVariableMatch {
  const low = (s: string) => s.trim().toLowerCase();
  const libVars: Record<string, Variable> = Object.fromEntries(snap.variables.map((v) => [v.id, v]));
  const libCols: Record<string, VariableCollection> = Object.fromEntries(snap.collections.map((c) => [c.id, c]));
  const byName = new Map<string, Variable[]>();
  for (const v of snap.variables) { const k = `${v.type}:${low(v.name)}`; byName.set(k, [...(byName.get(k) ?? []), v]); }
  const out: LocalVariableMatch = { variables: new Map(), mismatched: [], unmatched: [] };
  const onlyCols = opts.collections && new Set(opts.collections);
  for (const v of Object.values(doc.variables)) {
    const col = doc.variableCollections[v.collectionId];
    if (v.library || !col || col.library) continue;
    if (onlyCols && !onlyCols.has(col.id) && !onlyCols.has(col.name)) continue;
    const cands = byName.get(`${v.type}:${low(v.name)}`) ?? [];
    if (!cands.length) { out.unmatched.push({ id: v.id, name: v.name, collection: col.name }); continue; }
    let first: LocalVariableMatch["mismatched"][number] | undefined;
    const hit = cands.find((t) => col.modes.every((m) => {
      const a = resolveByModeName(doc.variables, doc.variableCollections, v.id, m.name), b = resolveByModeName(libVars, libCols, t.id, m.name);
      if (sameValue(a, b)) return true;
      first ??= { id: v.id, name: v.name, collection: col.name, mode: m.name, local: a, library: b };
      return false;
    }));
    if (hit) out.variables.set(v.id, hit); else out.mismatched.push(first!);
  }
  return out;
}

/**
 * Lokale Variablen an eine Bibliothek anbinden: Bindungen, Aliase und Stile zeigen danach auf die übernommenen
 * Bibliotheksvariablen, die lokalen Kopien und leer gewordene Collections fallen weg. Ausdrücklich gesetzte Modes je
 * Ebene wandern zur Bibliotheks-Collection (Mode über den Namen), wenn alle Variablen einer lokalen Collection in
 * dieselbe Bibliotheks-Collection gehen.
 */
export function bindLocalVariables(doc: MoqliDocument, snap: LibrarySnapshot, match: LocalVariableMatch = matchLocalVariables(doc, snap)): FigmaLibraryLink {
  const r = relinkCopies(doc, snap, { components: new Map(), styles: new Map(), variables: match.variables }, false);
  const pre = libraryPrefix(snap.libraryId);
  const libCols = new Map(snap.collections.map((c) => [c.id, c]));
  // lokale Collection → Bibliotheks-Collection, wenn eindeutig
  const targets = new Map<string, Set<string>>();
  for (const [id, t] of match.variables) { const c = doc.variables[id]!.collectionId; targets.set(c, (targets.get(c) ?? new Set()).add(t.collectionId)); }
  const colMap = new Map<string, VariableCollection>();
  for (const [c, set] of targets) if (set.size === 1) { const t = libCols.get([...set][0]!); if (t) colMap.set(c, t); }
  if (colMap.size) {
    const dropped = new Set(r.dropCollections);
    const byId = new Map(r.nodes.map((n, i) => [n.id, i]));
    for (const n of Object.values(doc.nodes)) {
      if (!n.variableModes || !Object.keys(n.variableModes).some((c) => colMap.has(c))) continue;
      const base = byId.has(n.id) ? r.nodes[byId.get(n.id)!]! : n;
      const modes: Record<string, string> = {};
      for (const [c, m] of Object.entries(base.variableModes ?? {})) {
        const t = colMap.get(c);
        if (!t) { modes[c] = m; continue; }
        const name = doc.variableCollections[c]?.modes.find((x) => x.id === m)?.name;
        const tm = name ? t.modes.find((x) => x.name.trim().toLowerCase() === name.trim().toLowerCase()) : undefined;
        if (tm) modes[pre + t.id] = tm.id;
        // lokale Festlegung bleibt, solange es die Collection noch gibt (dort verbliebene Variablen brauchen sie)
        if (!tm || !dropped.has(c)) modes[c] = m;
      }
      const next = { ...base, variableModes: modes };
      if (byId.has(n.id)) r.nodes[byId.get(n.id)!] = next; else { byId.set(n.id, r.nodes.length); r.nodes.push(next); r.stats.references++; }
    }
  }
  return r;
}

function relinkCopies(doc: MoqliDocument, snap: LibrarySnapshot, m: CopyMatch, bySource: boolean): FigmaLibraryLink {
  const imp = importFromLibrary(doc, snap, {
    components: [...new Set([...m.components.values()].map((c) => c.key))],
    styles: [...new Set([...m.styles.values()].map((s) => s.id))],
    variables: [...new Set([...m.variables.values()].map((v) => v.id))],
  });
  const pre = libraryPrefix(snap.libraryId);
  const children = buildChildIndex(doc);
  // alte Komponenten-IDs → neue (Varianten über ihre Quell-ID)
  const nodeMap = new Map<NodeId, NodeId>();
  const keyMap = new Map<string, string>();
  const drop = new Set<NodeId>();
  for (const [rootId, entry] of m.components) {
    // Quell-ID → ID in der Bibliothek (ist die Bibliothek selbst eine Figma-Kopie, über deren Override-Schlüssel)
    const ids = new Map<string, NodeId>();
    if (bySource) for (const n of entry.nodes) if (isComp(n)) { ids.set(n.id, n.id); if (!ids.has(overrideKey(n))) ids.set(overrideKey(n), n.id); }
    // Ebenen der alten Kopie den neuen zuordnen (gleiche Quell-ID, sonst gleicher Name/Typ bzw. Stelle) – hat
    // die Bibliothek einen anderen Stand, bekommen Overrides so die neuen Schlüssel
    const entryKids = new Map<NodeId, Node[]>();
    for (const n of entry.nodes.slice(1)) { const l = entryKids.get(n.parentId ?? "") ?? []; l.push(n); entryKids.set(n.parentId ?? "", l); }
    for (const l of entryKids.values()) l.sort((a, b) => (a.position < b.position ? -1 : a.position > b.position ? 1 : 0));
    const entryKeys = new Set(entry.nodes.map(overrideKey));
    const pair = new Map<NodeId, Node>();
    const walk = (o: Node, e: Node) => {
      pair.set(o.id, e);
      if (overrideKey(o) !== overrideKey(e) && (!bySource || !entryKeys.has(overrideKey(o))) && !keyMap.has(overrideKey(o))) keyMap.set(overrideKey(o), overrideKey(e));
      const free: (Node | undefined)[] = [...(entryKids.get(e.id) ?? [])];
      (children.get(o.id) ?? []).forEach((c, i) => {
        let j = bySource ? free.findIndex((x) => x && overrideKey(x) === overrideKey(c)) : -1;
        if (j < 0) j = free.findIndex((x) => x && x.type === c.type && x.name === c.name);
        if (j < 0 && free[i]?.type === c.type) j = i;
        if (j >= 0) { const t = free[j]!; free[j] = undefined; walk(c, t); }
      });
    };
    walk(doc.nodes[rootId]!, entry.nodes[0]!);
    const old = subtree(rootId, doc, children);
    let complete = true;
    for (const n of old) {
      if (!isComp(n)) continue;
      const p = pair.get(n.id);
      const to = n.id === rootId ? entry.id : ids.get(overrideKey(n)) ?? (p && isComp(p) ? p.id : undefined);
      if (to) nodeMap.set(n.id, pre + to); else complete = false;
    }
    if (complete) for (const n of old) drop.add(n.id);
  }
  const mk = (path: string[]) => path.map((k) => keyMap.get(k) ?? k);
  const styleMap = new Map([...m.styles].map(([id, s]) => [id, pre + s.id]));
  const varMap = new Map([...m.variables].map(([id, v]) => [id, pre + v.id]));
  const mn = (id: string) => nodeMap.get(id) ?? id;
  const mapPaints = (ps: Paint[] | undefined) => ps?.map((p) => (p.type === "solid" && p.variable && varMap.has(p.variable.variableId) ? { ...p, variable: { variableId: varMap.get(p.variable.variableId)! } } : p));
  const mapProps = (props: Record<string, string | boolean> | undefined) => props && Object.fromEntries(Object.entries(props).map(([k, v]) => [k, typeof v === "string" ? mn(v) : v]));
  // Textabschnitte mit eigener Füllung (Style Runs) an der Ebene und in Text-Overrides
  const mapText = <T extends { runs?: TextRun[] }>(t: T | undefined): T | undefined =>
    t?.runs?.some((r) => r.fills?.some((p) => p.type === "solid" && p.variable && varMap.has(p.variable.variableId)))
      ? { ...t, runs: t.runs.map((r) => (r.fills ? { ...r, fills: mapPaints(r.fills)! } : r)) } : t;

  let references = 0;
  const fresh = new Set(imp.nodes.map((n) => n.id));
  for (const n of Object.values(doc.nodes)) {
    if (drop.has(n.id) || fresh.has(n.id)) continue;
    const before = JSON.stringify(n);
    const c: Node = { ...n };
    if (n.fills.length) c.fills = mapPaints(n.fills)!;
    if (n.stroke) c.stroke = { ...n.stroke, paints: mapPaints(n.stroke.paints)! };
    if (n.text) c.text = mapText(n.text);
    if (n.styleRefs) c.styleRefs = Object.fromEntries(Object.entries(n.styleRefs).map(([k, v]) => [k, styleMap.get(v!) ?? v]));
    if (n.component) {
      const props = mapProps(n.component.props);
      c.component = {
        ...n.component, componentId: mn(n.component.componentId),
        overrides: n.component.overrides.map((o) => ({
          ...o, path: mk(o.path),
          props: {
            ...o.props,
            ...(o.props.swapComponentId ? { swapComponentId: mn(o.props.swapComponentId) } : {}),
            ...(o.props.fills ? { fills: mapPaints(o.props.fills)! } : {}),
            ...(o.props.text ? { text: mapText(o.props.text) } : {}),
            ...(o.props.stroke ? { stroke: { ...o.props.stroke, paints: mapPaints(o.props.stroke.paints)! } } : {}),
            ...(o.props.componentProps ? { componentProps: mapProps(o.props.componentProps)! } : {}),
          },
        })),
        ...(props ? { props } : {}),
      };
    }
    if (n.componentProps) c.componentProps = n.componentProps.map((d) => (d.type === "instance-swap" ? { ...d, default: typeof d.default === "string" ? mn(d.default) : d.default, ...(d.preferred ? { preferred: d.preferred.map(mn) } : {}) } : d));
    if (boundVariableIds(c).some((v) => varMap.has(v))) Object.assign(c, mapBoundVariables(c, (v) => varMap.get(v) ?? v));
    if (n.derived?.instance && keyMap.size) c.derived = { ...n.derived, instance: n.derived.instance.map((o) => ({ ...o, path: mk(o.path) })) };
    if (JSON.stringify(c) !== before) { imp.nodes.push(c); references++; }
  }
  // Stile und Variablen, die auf ersetzte Variablen zeigen
  for (const s of Object.values(doc.styles ?? {})) {
    if (styleMap.has(s.id) || !s.paints) continue;
    const paints = mapPaints(s.paints)!;
    if (JSON.stringify(paints) !== JSON.stringify(s.paints)) imp.styles[s.id] = { ...s, paints };
  }
  for (const v of Object.values(doc.variables)) {
    if (varMap.has(v.id)) continue;
    let changed = false;
    const values = Object.fromEntries(Object.entries(v.valuesByMode).map(([k, val]) => {
      if (!valueReferences(val).some((a) => varMap.has(a))) return [k, val];
      changed = true;
      return [k, mapValueVariables(val, (a) => varMap.get(a) ?? a)];
    }));
    if (changed) imp.variables[v.id] = { ...v, valuesByMode: values };
  }
  imp.remove.push(...[...drop].filter((id) => !drop.has(doc.nodes[id]?.parentId ?? "")));
  // interne Seiten, die dadurch leer werden (z. B. die Seite der bisherigen Bibliothek)
  for (const p of Object.values(doc.nodes)) {
    if (p.type !== "page" || !p.internal || fresh.has(p.id)) continue;
    const kids = children.get(p.id) ?? [];
    if (kids.length && kids.every((k) => drop.has(k.id))) imp.remove.push(p.id);
  }
  // Collections, deren Variablen alle ersetzt wurden
  const dropCollections = [...new Set([...varMap.keys()].map((id) => doc.variables[id]!.collectionId))]
    .filter((c) => !imp.collections[c] && !Object.values(doc.variables).some((v) => v.collectionId === c && !varMap.has(v.id)));
  return {
    ...imp, dropStyles: [...styleMap.keys()], dropVariables: [...varMap.keys()], dropCollections,
    stats: { components: [...m.components.keys()].filter((id) => drop.has(id)).length, styles: styleMap.size, variables: varMap.size, references },
  };
}

/** Wie oft eine Datei Komponenten einer Bibliothek verwendet (Instanzen außerhalb der Bibliothekskopien), je Schlüssel */
export function libraryInstanceCounts(doc: MoqliDocument, libraryId: string): Map<string, { name: string; instances: number }> {
  const children = buildChildIndex(doc);
  const owner = new Map<NodeId, Node>(); // Komponente/Variante → Wurzel der Bibliothekskopie
  for (const n of Object.values(doc.nodes)) {
    if (n.library?.id !== libraryId || !isComp(n)) continue;
    for (const x of subtree(n.id, doc, children)) if (isComp(x)) owner.set(x.id, n);
  }
  const out = new Map<string, { name: string; instances: number }>();
  for (const r of new Set(owner.values())) out.set(r.library!.key, { name: r.name, instances: 0 });
  const pageId = libraryPageId(libraryId);
  for (const n of Object.values(doc.nodes)) {
    if (n.type !== "instance" || !n.component) continue;
    const r = owner.get(n.component.componentId);
    if (!r) continue;
    // Instanzen innerhalb der Bibliothekskopien zählen nicht (gehören zur Bibliothek)
    let p = n.parentId ? doc.nodes[n.parentId] : undefined, inside = false;
    for (let i = 0; p && i < 1000; i++) { if (p.id === pageId || p.library?.id === libraryId) { inside = true; break; } p = p.parentId ? doc.nodes[p.parentId] : undefined; }
    if (!inside) out.get(r.library!.key)!.instances++;
  }
  return out;
}

const normName = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

/** Komponente eines Schnappschusses über Schlüssel, ID, vollen Namen oder letzten Namensteil (ohne versteckte) */
export function findLibraryComponent(snap: LibrarySnapshot, key: string, opts: { hidden?: boolean } = {}): LibraryComponent | undefined {
  key = stripLibraryPrefix(key);
  const visible = snap.components.filter((c) => !c.hidden);
  const byKey = visible.find((c) => c.key === key || c.id === key);
  if (byKey) return byKey;
  // ID einer Variante: ihr Set (welche Variante, sagt libraryVariantId)
  const bySet = (opts.hidden ? snap.components : visible).find((c) => c.type === "component-set" && libraryVariantId(c, key));
  if (bySet) return bySet;
  const k = normName(key);
  const hit = visible.find((c) => normName(c.name) === k) ?? visible.find((c) => normName(c.name.split("/").at(-1)!) === k);
  if (hit || !opts.hidden) return hit;
  // Tausch-Ziele dürfen auch versteckte Abhängigkeiten sein („.Search“ aus einer vorgelagerten Bibliothek)
  const bare = (x: string) => normName(x).replace(/^[._]+/, "");
  const hidden = snap.components.filter((c) => c.hidden);
  return hidden.find((c) => c.key === key || c.id === key)
    ?? hidden.find((c) => bare(c.name) === bare(key) || bare(c.name.split("/").at(-1)!) === bare(key));
}

/** Ist `key` (mit oder ohne Präfix) eine Variante des Sets? Dann ihre ID in der Bibliothek */
export function libraryVariantId(c: LibraryComponent, key: string): NodeId | undefined {
  const id = stripLibraryPrefix(key);
  return c.type === "component-set" && id !== c.id && c.nodes.some((n) => n.id === id && n.type === "component" && n.parentId === c.id) ? id : undefined;
}

/** Übernahme aus einer Bibliothek auf ein Dokument legen (ohne Original zu ändern) – für Vorschau und Planung */
export function withLibraryImport(doc: MoqliDocument, r: LibraryImport): MoqliDocument {
  const nodes = { ...doc.nodes };
  for (const id of r.remove) delete nodes[id];
  for (const n of r.nodes) nodes[n.id] = n;
  return {
    ...doc, nodes,
    paths: { ...doc.paths, ...r.paths },
    assets: { ...doc.assets, ...r.assets },
    styles: { ...doc.styles, ...r.styles },
    variables: { ...doc.variables, ...r.variables },
    variableCollections: { ...doc.variableCollections, ...r.collections },
  };
}

// ---------- Versionen vergleichen (Versionshinweise, Wirkungsanalyse) ----------

export interface LibraryChange {
  key: string; name: string; kind: "component" | "style" | "variable"; change: "added" | "removed" | "changed"; breaking?: string;
  /** in dieser Version als veraltet markiert (mit Hinweis) */
  deprecated?: string;
}
export interface LibraryDiff {
  changes: LibraryChange[];
  /** Nutzer müssen etwas anpassen: Entferntes, entfallene Varianten oder Eigenschaften */
  breaking: boolean;
  counts: { added: number; changed: number; removed: number };
  /** kurze Zusammenfassung für Versionshinweise */
  summary: string;
}

/** neu veraltet: Hinweis (ggf. leer), sonst undefined */
function newlyDeprecated(a: { deprecated?: import("./index.ts").Deprecation; name: string } | undefined, b: { deprecated?: import("./index.ts").Deprecation } | undefined): string | undefined {
  if (!b?.deprecated || a?.deprecated) return undefined;
  return b.deprecated.note ?? "";
}

/** Varianten eines Sets als „Eigenschaft=Wert“ (aus den Namen der Varianten) */
function variantPairs(c: LibraryComponent): Set<string> {
  const out = new Set<string>();
  if (c.type !== "component-set") return out;
  for (const n of c.nodes) {
    if (n.parentId !== c.id || n.type !== "component") continue;
    for (const part of n.name.split(",")) { const [k, v] = part.split("="); if (k && v) out.add(`${k.trim()}=${v.trim()}`); }
  }
  return out;
}
const propNames = (c: LibraryComponent) => new Set((c.nodes[0]?.componentProps ?? []).map((d) => `${d.name} (${d.type})`));
/** Inhalt ohne Versionsangaben (die ändern sich bei jeder Veröffentlichung) */
const sig = (x: unknown) => JSON.stringify(x, (k, v) => (k === "library" || k === "version" ? undefined : v));

/**
 * Unterschiede zwischen zwei Ständen einer Bibliothek (ohne versteckte Abhängigkeiten): neue, geänderte und
 * entfernte Komponenten, Stile und Variablen. „Bricht“: Entferntes sowie entfallene Varianten oder Eigenschaften.
 */
export function diffLibraries(prev: LibrarySnapshot | undefined, next: LibrarySnapshot): LibraryDiff {
  const changes: LibraryChange[] = [];
  const own = (s: LibrarySnapshot | undefined) => new Map((s?.components ?? []).filter((c) => !c.hidden).map((c) => [c.key, c]));
  const a = own(prev), b = own(next);
  for (const [key, c] of b) {
    const o = a.get(key);
    if (!o) { changes.push({ key, name: c.name, kind: "component", change: "added" }); continue; }
    if (sig(o.nodes) === sig(c.nodes)) continue;
    const dep = newlyDeprecated(o.nodes[0], c.nodes[0]);
    const lostVariants = [...variantPairs(o)].filter((x) => !variantPairs(c).has(x));
    const lostProps = [...propNames(o)].filter((x) => !propNames(c).has(x));
    const breaking = [lostVariants.length ? `Varianten entfallen: ${lostVariants.join(", ")}` : "", lostProps.length ? `Eigenschaften entfallen: ${lostProps.join(", ")}` : ""].filter(Boolean).join("; ");
    changes.push({ key, name: c.name, kind: "component", change: "changed", ...(breaking ? { breaking } : {}), ...(dep !== undefined ? { deprecated: dep } : {}) });
  }
  for (const [key, c] of a) if (!b.has(key)) changes.push({ key, name: c.name, kind: "component", change: "removed", breaking: "entfernt" });
  const table = <T extends { id: string; name: string; library?: LibraryRef; deprecated?: import("./index.ts").Deprecation }>(kind: "style" | "variable", x: T[] | undefined, y: T[]) => {
    const mine = (l: T[] | undefined) => new Map((l ?? []).filter((v) => !v.library || v.library.id === next.libraryId).map((v) => [v.id, v]));
    const m1 = mine(x), m2 = mine(y);
    for (const [id, v] of m2) {
      const o = m1.get(id);
      if (!o) changes.push({ key: id, name: v.name, kind, change: "added" });
      else if (sig(o) !== sig(v)) {
        const dep = newlyDeprecated(o, v);
        changes.push({ key: id, name: v.name, kind, change: "changed", ...(o.name !== v.name ? { breaking: `umbenannt (vorher „${o.name}“)` } : {}), ...(dep !== undefined ? { deprecated: dep } : {}) });
      }
    }
    for (const [id, v] of m1) if (!m2.has(id)) changes.push({ key: id, name: v.name, kind, change: "removed", breaking: "entfernt" });
  };
  table("style", prev?.styles, next.styles);
  table("variable", prev?.variables.filter((v) => !v.hiddenFromPublishing), next.variables.filter((v) => !v.hiddenFromPublishing));
  const counts = { added: 0, changed: 0, removed: 0 };
  for (const c of changes) counts[c.change]++;
  const label = { component: ["Komponente", "Komponenten"], style: ["Stil", "Stile"], variable: ["Variable", "Variablen"] } as const;
  const part = (change: LibraryChange["change"], verb: string) => {
    const by = (["component", "style", "variable"] as const).map((k) => [k, changes.filter((c) => c.change === change && c.kind === k).length] as const).filter(([, n]) => n);
    return by.length ? `${verb}: ${by.map(([k, n]) => `${n} ${label[k][n === 1 ? 0 : 1]}`).join(", ")}` : "";
  };
  const deps = changes.filter((c) => c.deprecated !== undefined).length;
  const summary = !prev ? "Erste Veröffentlichung" : [part("added", "Neu"), part("changed", "Geändert"), part("removed", "Entfernt"), deps ? `Veraltet: ${deps}` : ""].filter(Boolean).join(" · ") || "Keine inhaltlichen Änderungen";
  return { changes, breaking: changes.some((c) => c.breaking), counts, summary };
}

// ---------- Teil-Übernahmen von Komponentensets: fehlende Varianten nachholen ----------

const variantProps = (name: string) => {
  const out = new Map<string, string>();
  for (const part of name.split(",")) { const i = part.indexOf("="); if (i > 0) out.set(normName(part.slice(0, i)), normName(part.slice(i + 1))); }
  return out;
};

/** Variante (aus einer Liste mit Namen wie „Größe=L, Zustand=Hover“), die möglichst viele gewünschte Werte trifft */
export function bestVariant<T extends { name: string }>(list: T[], want: Record<string, string>): T | undefined {
  let best: { v: T; score: number } | undefined;
  for (const v of list) {
    const p = variantProps(v.name);
    const score = Object.entries(want).filter(([k, x]) => p.get(normName(k)) === normName(x)).length;
    if (!best || score > best.score) best = { v, score };
  }
  return best?.v;
}

/** Variante eines Sets im Schnappschuss zu gewünschten Werten (ID in der Bibliothek) */
export function libraryVariantFor(c: LibraryComponent, want: Record<string, string> | undefined): NodeId | undefined {
  if (c.type !== "component-set" || !want || !Object.keys(want).length) return undefined;
  return bestVariant(c.nodes.filter((n) => n.parentId === c.id && n.type === "component"), want)?.id;
}

/** ID in der Bibliothek zu einer lokalen Kopie */
export const libraryNodeId = (libraryId: string, localId: string) => (localId.startsWith(libraryPrefix(libraryId)) ? localId.slice(libraryPrefix(libraryId).length) : localId);

/** Lokales Set (Teil-Übernahme) und die fehlende Variante, die `want` am besten trifft */
export function missingVariant(doc: MoqliDocument, setOrVariantId: NodeId, want: Record<string, string>): { libraryId: string; key: string; variant: NodeId; localId: NodeId } | undefined {
  const n = doc.nodes[setOrVariantId];
  const set = n?.type === "component-set" ? n : n?.parentId ? doc.nodes[n.parentId] : undefined;
  const lib = set?.type === "component-set" ? set.library : undefined;
  if (!lib?.variants?.length) return undefined;
  const current = n?.type === "component" ? Object.fromEntries(variantProps(n.name)) : {};
  const v = bestVariant(lib.variants, { ...current, ...Object.fromEntries(Object.entries(want).map(([k, x]) => [normName(k), x])) });
  if (!v || doc.nodes[v.id]) return undefined;
  return { libraryId: lib.id, key: lib.key, variant: libraryNodeId(lib.id, v.id), localId: v.id };
}

/** noch nicht übernommene Variante (lokale ID aus `library.variants` eines Sets): Bibliothek, Set-Schlüssel, ID in der Bibliothek */
export function pendingVariant(doc: MoqliDocument, localId: NodeId): { libraryId: string; key: string; variant: NodeId; version: number } | undefined {
  if (doc.nodes[localId]) return undefined;
  for (const n of Object.values(doc.nodes)) {
    const lib = n.type === "component-set" ? n.library : undefined;
    if (lib?.variants?.some((v) => v.id === localId)) return { libraryId: lib.id, key: lib.key, variant: libraryNodeId(lib.id, localId), version: lib.version };
  }
  return undefined;
}
