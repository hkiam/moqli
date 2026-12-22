/**
 * Gebundene Werte auf nicht geladenen Seiten nachziehen (docs/19, Strang Q und Y). Moqli speichert an Variablen
 * gebundene Werte aufgelöst an den Ebenen; ändert jemand beim seitenweisen Bearbeiten eine Variable, gleicht der Editor
 * nur die geladenen Seiten ab. Die übrigen Seiten zieht der Server nach:
 *
 *   POST /api/files/:id/live/bindings { skip?, variables?, collections?, all? } → { nodes, texts, pages }
 *
 * - `skip`: Seiten, die der Browser selbst abgleicht (geladen).
 * - `variables`/`collections`: geänderte Variablen bzw. Collections (Strang Y, Entscheidung 27.11.2026): nur Knoten,
 *   die an davon betroffene Variablen gebunden sind (`affectedFilter`), ziehen nach – wie in Figma. Abweichende Werte
 *   anderer Bindungen (Altbestand) bleiben unangetastet.
 * - `all: true`: ausdrücklich alle gebundenen Werte abgleichen („Gebundene Werte abgleichen“, Prüfregel
 *   `stale-binding`). Ohne `variables`, `collections` und `all` (ältere Clients) gilt ebenfalls „alle“ wie bisher.
 *
 * Gerechnet wird mit `bindingSyncChanges` aus dem Modell (dieselben Funktionen wie im Editor, Texte mit den
 * Server-Schriften). Welche Seiten das braucht, sagt ein Index je Seite (gemerkt je Version): benutzte Variablen,
 * Komponenten mit gebundenen Texten, Instanzen. Geplant wird auf dem Seitenpaket dieser Seiten, geschrieben über
 * `LiveDocs.changeScoped` – nur Kopf und Seiten mit geänderten Ebenen, ohne Gesamtsicht. Der Abgleich ist idempotent
 * (abgeleitete Werte): Der Editor ruft ihn nach jeder eigenen Variablenänderung, auch nach Rückgängig.
 */
import type * as Y from "yjs";
import { z } from "zod";
import {
  addPaths, affectedVariables, bindingSyncChanges, nodeVariableRefs, updateNodes,
  type MoqliDocument, type Node, type NodeId, type VariableFilter,
} from "@moqli/model";
import type { Principal } from "./access.ts";
import { childIndexOf, liveDocument } from "./livedocument.ts";
import type { PageContent } from "./livepages.ts";
import type { Services } from "./services.ts";
import type { Query } from "./queries.ts";

export interface LiveBindingsResult {
  /** geänderte Ebenen */
  nodes: number;
  /** neu gesetzte Texte */
  texts: number;
  /** Seiten mit Änderungen */
  pages: NodeId[];
}

export interface LiveBindingsRequest {
  /** Seiten, die der Browser selbst abgleicht */
  skip?: NodeId[] | undefined;
  /** geänderte Variablen (auch neue bzw. gelöschte) */
  variables?: string[] | undefined;
  /** geänderte Collections (Modes, Standard-Mode, Erweiterung) */
  collections?: string[] | undefined;
  /** alle gebundenen Werte abgleichen (ausdrücklich) */
  all?: boolean | undefined;
}

/** Seite je Knoten (Seiten sind die Kinder der Wurzel) */
function pageIndex(doc: MoqliDocument): Map<NodeId, NodeId> {
  const children = childIndexOf(doc);
  const out = new Map<NodeId, NodeId>();
  for (const page of children.get(doc.rootId) ?? []) {
    if (page.type !== "page") continue;
    const stack: Node[] = [...(children.get(page.id) ?? [])];
    while (stack.length) { const n = stack.pop()!; out.set(n.id, page.id); for (const c of children.get(n.id) ?? []) stack.push(c); }
  }
  return out;
}

/** Schriftfamilien der Texte (vorab laden, der Textsatz läuft danach synchron in der Dateisperre) */
function families(nodes: Iterable<Node>, out = new Set<string>()): Set<string> {
  for (const n of nodes) if (n.text) { out.add(n.text.style.fontFamily); for (const r of n.text.runs ?? []) if (r.style?.fontFamily) out.add(r.style.fontFamily); }
  return out;
}

/**
 * Bindungs-Index einer Seite (gemerkt je Version, nur IDs): benutzte Variablen, Variablen gebundener Texte in
 * Komponenten (deren Instanzen setzen ihre Texte neu) und Instanzen samt der Komponente, in der sie liegen.
 */
export interface PageBindingRefs {
  pageId: NodeId;
  /** alle Variablen, an die Ebenen der Seite gebunden sind */
  vars: string[];
  /** Variable → Komponenten der Seite mit einem daran gebundenen Text */
  textVars: Record<string, NodeId[]>;
  /** benutzte Komponenten: [Komponente der Seite, in der die Instanz liegt („“ = keine), benutzte Komponente] */
  uses: [NodeId, NodeId][];
  /** Schriftfamilien der Texte */
  fonts: string[];
}

export const BINDING_REFS_KEY = "binding-refs-y1";

export function pageBindingRefs(c: Pick<PageContent, "pageId" | "nodes">): PageBindingRefs {
  const vars = new Set<string>();
  const textVars: Record<string, NodeId[]> = {};
  const uses: [NodeId, NodeId][] = [];
  const ownerOf = new Map<NodeId, NodeId>();
  /** nächste Komponente über dem Knoten (auch der Knoten selbst), „“ = keine */
  const owner = (n: Node): NodeId => {
    const hit = ownerOf.get(n.id);
    if (hit !== undefined) return hit;
    const chain: NodeId[] = [];
    let found = "";
    for (let cur: Node | undefined = n, i = 0; cur && i < 10_000; cur = cur.parentId ? c.nodes[cur.parentId] : undefined, i++) {
      const known = ownerOf.get(cur.id);
      if (known !== undefined) { found = known; break; }
      chain.push(cur.id);
      if (cur.type === "component") { found = cur.id; break; }
    }
    for (const id of chain) ownerOf.set(id, found);
    return found;
  };
  for (const n of Object.values(c.nodes)) {
    const refs = nodeVariableRefs(n);
    for (const v of refs) vars.add(v);
    if (n.component) uses.push([owner(n), n.component.componentId]);
    if (n.text && refs.length) {
      const o = owner(n);
      if (o) for (const v of new Set(refs)) (textVars[v] ??= []).push(o);
    }
  }
  return { pageId: c.pageId, vars: [...vars], textVars, uses, fonts: [...families(Object.values(c.nodes))] };
}

/**
 * Seiten, deren Ebenen der Abgleich ändern kann: Seiten mit Bindungen an betroffene Variablen, dazu Seiten mit
 * Instanzen (auch verschachtelt) von Komponenten, deren gebundene Texte sich ändern (Glyphen der Instanzen).
 */
export function bindingPages(refs: PageBindingRefs[], vars: VariableFilter | undefined): Set<NodeId> {
  const pages = new Set<NodeId>();
  const comps: NodeId[] = [];
  for (const r of refs) {
    if (vars ? r.vars.some(vars) : r.vars.length) pages.add(r.pageId);
    for (const [v, list] of Object.entries(r.textVars)) if (!vars || vars(v)) comps.push(...list);
  }
  if (!comps.length) return pages;
  const usedBy = new Map<NodeId, { page: NodeId; owner: NodeId }[]>();
  for (const r of refs) for (const [o, c] of r.uses) { const l = usedBy.get(c); const e = { page: r.pageId, owner: o }; if (l) l.push(e); else usedBy.set(c, [e]); }
  const seen = new Set<NodeId>(comps);
  while (comps.length) {
    const c = comps.pop()!;
    for (const u of usedBy.get(c) ?? []) {
      pages.add(u.page);
      if (u.owner && !seen.has(u.owner)) { seen.add(u.owner); comps.push(u.owner); }
    }
  }
  return pages;
}

/** Filter der Variablen für eine Anfrage; undefined = alle (ausdrücklicher Abgleich bzw. ältere Clients) */
function filterFor(doc: Pick<MoqliDocument, "variables" | "variableCollections">, req: LiveBindingsRequest): VariableFilter | undefined {
  if (req.all || (!req.variables && !req.collections)) return undefined;
  const set = affectedVariables(doc, { variables: req.variables ?? [], collections: req.collections ?? [] });
  return (id) => set.has(id);
}

export async function liveBindings(s: Pick<Services, "access" | "live" | "fonts">, p: Principal, fileId: string, req: LiveBindingsRequest = {}): Promise<LiveBindingsResult> {
  const { orgId } = await s.access.requireFile(p, fileId, "write");
  const omit = new Set(req.skip ?? []);
  const refs = await s.live.mapPages(fileId, BINDING_REFS_KEY, pageBindingRefs);
  if (!refs) {
    // nicht seitenweise (kleine Datei): wie bisher über das ganze Dokument
    const before = await liveDocument(s.live, fileId);
    const vars = filterFor(before, req);
    const layoutText = await s.fonts.importLayouter(orgId, families(Object.values(before.nodes)));
    return write(s, p, fileId, vars, omit, layoutText, undefined);
  }
  const vars = filterFor(refs.head, req);
  const pages = bindingPages(refs.pages, vars);
  for (const pg of omit) pages.delete(pg);
  if (!pages.size) return { nodes: 0, texts: 0, pages: [] };
  const fonts = new Set<string>();
  for (const r of refs.pages) if (pages.has(r.pageId)) for (const f of r.fonts) fonts.add(f);
  const layoutText = await s.fonts.importLayouter(orgId, families(Object.values(refs.head.nodes), fonts));
  return write(s, p, fileId, vars, omit, layoutText, [...pages]);
}

async function write(s: Pick<Services, "live">, p: Principal, fileId: string, vars: VariableFilter | undefined, omit: Set<NodeId>,
  layoutText: Awaited<ReturnType<Services["fonts"]["importLayouter"]>>, pages: NodeId[] | undefined): Promise<LiveBindingsResult> {
  const allowed = pages ? new Set(pages) : undefined;
  return s.live.changeScoped(p, fileId, (doc) => {
    const pageOf = pageIndex(doc);
    const only = (id: NodeId) => {
      const pg = pageOf.get(id);
      return !!pg && !omit.has(pg) && (!allowed || allowed.has(pg));
    };
    const r = bindingSyncChanges(doc, { only, layoutText, ...(vars ? { vars } : {}) });
    const changed = [...new Set(Object.keys(r.updated).map((id) => pageOf.get(id)!))];
    return { state: { r, pages: changed }, nodes: Object.keys(r.updated) };
  }, (ydoc: Y.Doc, doc, { r, pages: changed }) => {
    const nodes = Object.fromEntries(Object.entries(r.updated).filter(([id]) => doc.nodes[id]));
    if (Object.keys(nodes).length) {
      ydoc.transact(() => {
        addPaths(ydoc, r.paths, "server");
        updateNodes(ydoc, nodes, "server");
      }, "server");
    }
    return { nodes: Object.keys(nodes).length, texts: r.texts, pages: changed };
  }, pages ? { read: { pages } } : {});
}

/**
 * „Gebundene Werte abgleichen“ für Agenten (MCP/REST): alle an Variablen gebundenen Werte der Datei an die aktuellen
 * Variablen angleichen – die ausdrückliche Korrektur zur Prüfregel `stale-binding` (lint_file). Variablenänderungen
 * selbst ziehen nur die daran gebundenen Ebenen nach (Strang Y).
 */
const syncInput = { fileId: z.uuid().describe("Datei-ID") };
export const bindingQueries = [
  ((q: Query<typeof syncInput>) => q)({
    name: "sync_bindings",
    title: "Gebundene Werte abgleichen",
    description: "Gleicht alle an Variablen gebundenen Werte der Datei (Farben, Zahlen, Schrift, Sichtbarkeit, Übergänge, auch in Instanzen; Texte werden neu gesetzt) an die aktuellen Variablenwerte an. Gedacht für Befunde der Prüfregel stale-binding (lint_file): Werte aus einem älteren Stand, die nicht mehr zur Variable passen. Variablenänderungen (propose_changes variables, Breakpoints, Tokens) ziehen die gebundenen Ebenen der geänderten Variablen selbst nach. Antwort: geänderte Ebenen, neu gesetzte Texte, Seiten. Braucht Scope write.",
    input: syncInput,
    action: "write",
    async run(ctx, { fileId }) {
      const r = await liveBindings(ctx, ctx.principal, fileId, { all: true });
      return { json: { nodes: r.nodes, texts: r.texts, pages: r.pages } };
    },
  }),
];
