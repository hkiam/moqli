/**
 * Assets: Komponenten und Komponentensets dieser Datei und der aktivierten Bibliotheken, mit Vorschau und Suche.
 * Bearbeiten: Klick fügt eine Instanz in den gewählten Rahmen bzw. mittig in die Ansicht ein, Ziehen legt sie
 * an der Stelle ab (in Auto Layout an der markierten Stelle im Fluss), mit ⌥ auf eine Instanz ersetzt sie diese.
 * Ansicht: Klick zeigt die Komponente. Darunter je Quelle Stile und Variablen (Welle 9.6): Klick wendet den Stil auf
 * die Auswahl an bzw. bindet die Füllung an die Farbvariable, einen Farbstil auf eine Ebene ziehen setzt ihre Füllung.
 * Die Bibliotheksliste lädt neu, wenn eine Bibliothek veröffentlicht oder eingebunden wird (`rev`).
 */
import { openContextMenu } from "./ContextMenu.tsx";
import { memo, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { CanvasKit } from "canvaskit-wasm";
import { isPartial, localComponentGroups, pageOf, resolveVariableValue, type CatalogGroup, type Color, type LibrarySnapshot, type MoqliDocument, type Node, type Style, type Variable } from "@moqli/model";
import { createContext, disposeContext, renderToPng, type RenderContext } from "@moqli/render";
import { Input, Spinner } from "@fluentui/react-components";
import { ChevronDown12Regular, ChevronRight12Regular, Library16Regular, NumberSymbolRegular, Search16Regular, TextTRegular, ToggleLeftRegular } from "@fluentui/react-icons";
import { api, type ComponentIndex, type LibraryInfo } from "./api.ts";
import type { ViewStore } from "./CanvasView.tsx";
import { clickable, notify } from "./ui.tsx";
import { StyleSwatch } from "./PropertiesEditor.tsx";
import { assetStyleGroups, assetVariableGroups } from "./stylepick.ts";

export type AssetRef = { kind: "local"; id: string; name: string } | { kind: "library"; snap: LibrarySnapshot; key: string; name: string };
/** Stil bzw. Variable aus dieser Datei oder aus einer Bibliothek (wird beim Anwenden übernommen) */
export type StylePick = { kind: "local"; style: Style } | { kind: "library"; snap: LibrarySnapshot; style: Style };
export type VariablePick = { kind: "local"; variable: Variable } | { kind: "library"; snap: LibrarySnapshot; variable: Variable };
/** Was gerade aus dem Panel gezogen wird: Komponente oder Stil */
export type DragPayload = AssetRef | { kind: "style"; pick: StylePick };

/** Einfügemarke beim Ziehen (Weltkoordinaten): Zielrahmen und ggf. Stelle im Auto Layout */
export interface DropHint { box: { x: number; y: number; w: number; h: number }; line?: { x1: number; y1: number; x2: number; y2: number } }

const hiddenName = (s: string) => s.startsWith("_") || s.startsWith(".");

interface Item {
  key: string; name: string; type: "component" | "component-set"; /** Knoten für die Vorschau (erste Variante) */ previewId: string; variants: number; ref: AssetRef; /** veraltet: Hinweis */ deprecated?: string;
  /** Seite der Komponente (eigene Komponenten; im seitenweisen Modus auch ungeladene Seiten) */
  pageId?: string;
  description?: string;
}
interface Group { id: string; name: string; items: Item[] }

// ---------- Vorschaubilder ----------

/** Vorschauen nacheinander in kleinen Portionen rendern, damit die Oberfläche nicht stockt */
const queue: (() => void)[] = [];
let scheduled = false;
function enqueue(job: () => void) {
  queue.push(job);
  if (!scheduled) { scheduled = true; setTimeout(runQueue, 0); }
}
function runQueue() {
  const end = performance.now() + 12;
  while (queue.length && performance.now() < end) queue.shift()!();
  scheduled = queue.length > 0;
  if (scheduled) setTimeout(runQueue, 16);
}

type ThumbCache = Map<string, { node: Node; url: string }>;
const TW = 56, TH = 40;

const Thumb = memo(function Thumb({ ctx, id, cache, src }: { ctx: RenderContext; id: string; cache: ThumbCache; /** serverseitig gerendert (Katalog großer Dateien) */ src?: string | undefined }) {
  if (src) return <span className="asset-thumb" aria-hidden><img src={src} alt="" loading="lazy" draggable={false} /></span>;
  return <LocalThumb ctx={ctx} id={id} cache={cache} />;
});

const LocalThumb = memo(function LocalThumb({ ctx, id, cache }: { ctx: RenderContext; id: string; cache: ThumbCache }) {
  const node = ctx.doc.nodes[id];
  const hit = node ? cache.get(id) : undefined;
  const [url, setUrl] = useState(hit?.node === node ? hit?.url : undefined);
  useEffect(() => {
    if (!node) return;
    const c = cache.get(id);
    if (c?.node === node) { setUrl(c.url); return; }
    let cancelled = false;
    enqueue(() => {
      if (cancelled) return;
      const pageId = pageOf(ctx.doc, id);
      if (!pageId) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const scale = Math.min((TW * dpr) / Math.max(1, node.size.x), (TH * dpr) / Math.max(1, node.size.y), 2 * dpr);
      try {
        const png = renderToPng(ctx, { pageId, nodeId: id, region: { x: 0, y: 0, width: node.size.x, height: node.size.y }, scale, background: null });
        const next = URL.createObjectURL(new Blob([png as Uint8Array<ArrayBuffer>], { type: "image/png" }));
        const old = cache.get(id);
        if (old) URL.revokeObjectURL(old.url);
        cache.set(id, { node, url: next });
        setUrl(next);
      } catch { /* ohne Vorschau */ }
    });
    return () => { cancelled = true; };
  }, [ctx, id, node, cache]);
  return <span className="asset-thumb" aria-hidden>{url ? <img src={url} alt="" draggable={false} /> : null}</span>;
});

function useThumbCache(): ThumbCache {
  const cache = useMemo<ThumbCache>(() => new Map(), []);
  useEffect(() => () => { for (const c of cache.values()) URL.revokeObjectURL(c.url); cache.clear(); }, [cache]);
  return cache;
}

// ---------- Inhalte ----------

/** Eigene Komponenten je Seite (gleiche Funktion wie der Server-Katalog großer Dateien, filequeries.ts) */
function toGroups(groups: CatalogGroup[]): Group[] {
  return groups.map((g) => ({
    id: g.id, name: g.name,
    items: g.items.map((it) => ({
      key: it.id, name: it.name, type: it.type, previewId: it.previewId, variants: it.variants, pageId: it.pageId, ref: { kind: "local" as const, id: it.id, name: it.name },
      ...(it.deprecated !== undefined ? { deprecated: it.deprecated } : {}), ...(it.description ? { description: it.description } : {}),
    })),
  }));
}
function localGroups(doc: MoqliDocument, children: Map<string, Node[]>, internal: Set<string>): Group[] {
  return toGroups(localComponentGroups(doc, children, internal));
}

/** Dokument aus einem Bibliotheks-Snapshot, nur zum Zeichnen der Vorschauen */
function snapshotDoc(snap: LibrarySnapshot): MoqliDocument {
  const nodes: Record<string, Node> = {
    __d: { id: "__d", type: "document", name: snap.name, parentId: null, position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal", transform: [1, 0, 0, 1, 0, 0], size: { x: 0, y: 0 }, fills: [], effects: [], clipsContent: false, isMask: false },
    __p: { id: "__p", type: "page", name: "Bibliothek", parentId: "__d", position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal", transform: [1, 0, 0, 1, 0, 0], size: { x: 0, y: 0 }, fills: [], effects: [], clipsContent: false, isMask: false },
  };
  for (const c of snap.components) {
    for (const n of c.nodes) nodes[n.id] = n;
    // Wurzeln auf die Hilfsseite hängen (ihre Seite fehlt im Snapshot)
    const root = nodes[c.id];
    if (root && !(root.parentId && snap.components.some((o) => o.nodes.some((x) => x.id === root.parentId)))) nodes[c.id] = { ...root, parentId: "__p" };
  }
  return {
    modelVersion: 1, name: snap.name, rootId: "__d", nodes, paths: snap.paths, assets: snap.assets,
    variables: Object.fromEntries(snap.variables.map((v) => [v.id, v])), variableCollections: Object.fromEntries(snap.collections.map((c) => [c.id, c])),
    styles: Object.fromEntries(snap.styles.map((s) => [s.id, s])),
  };
}

function libraryGroups(snap: LibrarySnapshot, children: Map<string, Node[]>): Group[] {
  const by = new Map<string, Item[]>();
  for (const c of snap.components) {
    if (c.hidden || hiddenName(c.name)) continue;
    const vs = c.type === "component-set" ? (children.get(c.id) ?? []).filter((n) => n.type === "component") : [];
    if (c.type === "component-set" && !vs.length) continue;
    const list = by.get(c.page) ?? [];
    list.push({ key: c.key, name: c.name, type: c.type, previewId: vs[0]?.id ?? c.id, variants: vs.length, ref: { kind: "library", snap, key: c.key, name: c.name }, ...(c.nodes[0]?.deprecated ? { deprecated: c.nodes[0].deprecated.note ?? "" } : {}) });
    by.set(c.page, list);
  }
  return [...by].map(([page, items]) => ({ id: page, name: page || "Komponenten", items }));
}

// ---------- Panel ----------

/** aufgeklappte Gruppen je Datei – bleiben beim Wechsel zwischen „Ebenen“ und „Assets“ erhalten */
const openGroups = new Map<string, Set<string>>();

interface Props {
  fileId: string;
  /** Bearbeiten einschalten (wenn erlaubt und noch aus) */
  onStartEdit?: (() => void) | undefined;
  ck: CanvasKit;
  /** Zeichenkontext des aktuellen Stands (Vorschauen dieser Datei) */
  ctx: RenderContext;
  doc: MoqliDocument;
  children: Map<string, Node[]>;
  internalPages: Set<string>;
  editable: boolean;
  onInsert(ref: AssetRef): void;
  onDragAsset(ref: DragPayload | undefined): void;
  /** Komponente zeigen; `pageId` aus dem Katalog (Seite ist im seitenweisen Modus evtl. noch nicht geladen) */
  onShow(id: string, pageId?: string): void;
  /**
   * Katalog der ganzen Datei vom Server (seitenweise geöffnete große Dateien, docs/19 Phase 2.5): `undefined` = lädt
   * bzw. nicht nötig, `null` = nicht verfügbar (älterer Server) – dann nur die geladenen Seiten mit Hinweis.
   */
  catalog?: { index: ComponentIndex; previewUrl(id: string): string | undefined } | null | undefined;
  /** seitenweise bearbeitet: Katalog vom Server (gespeicherter Stand) plus neue Komponenten aus dem Live-Stand */
  mergeLocal?: boolean;
  /** Stil auf die Auswahl anwenden */
  onApplyStyle?(pick: StylePick): void;
  /** Füllung der Auswahl an eine Farbvariable binden */
  onBindVariable?(pick: VariablePick): void;
  /** Zähler: neu veröffentlichte oder eingebundene Bibliotheken – Liste neu laden */
  rev?: number;
}

export function AssetsPanel({ fileId, ck, ctx, doc, children, internalPages, editable, onInsert, onDragAsset, onShow, onStartEdit, onApplyStyle, onBindVariable, rev = 0, catalog, mergeLocal = false }: Props) {
  const [filter, setFilter] = useState("");
  const [open, setOpenState] = useState<Set<string>>(() => openGroups.get(fileId) ?? new Set());
  const setOpen = (f: (s: Set<string>) => Set<string>) => setOpenState((s) => { const n = f(s); openGroups.set(fileId, n); return n; });
  const [libs, setLibs] = useState<(LibraryInfo & { pinned?: number | null })[]>();
  const cache = useThumbCache();
  useEffect(() => {
    let off = false;
    api.libraries(fileId).then((l) => !off && setLibs(l.filter((x) => x.enabled && x.fileId !== fileId))).catch(() => !off && setLibs((cur) => cur ?? []));
    return () => { off = true; };
  }, [fileId, rev]);
  // große Datei seitenweise: Katalog aller Seiten vom Server; sonst (oder ohne Server-Katalog) aus dem Dokument
  const partial = isPartial(doc) || mergeLocal;
  const fromServer = partial && catalog ? catalog : undefined;
  const groups = useMemo(() => {
    if (!fromServer) return localGroups(doc, children, internalPages);
    const server = toGroups(fromServer.index.groups);
    if (!mergeLocal) return server;
    // Live-Stand: noch nicht gespeicherte Komponenten der geladenen Seiten ergänzen
    const known = new Set(server.flatMap((g) => g.items.map((it) => it.key)));
    for (const g of localGroups(doc, children, internalPages)) {
      const extra = g.items.filter((it) => !known.has(it.key));
      if (!extra.length) continue;
      const into = server.find((x) => x.id === g.id);
      if (into) into.items.push(...extra); else server.push({ ...g, items: extra });
    }
    return server;
  }, [fromServer, mergeLocal, doc, children, internalPages]);
  const q = filter.trim().toLowerCase();
  const toggle = (id: string) => setOpen((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const count = groups.reduce((s, g) => s + g.items.length, 0);
  // eigene Stile und Variablen (Kopien aus Bibliotheken stehen bei ihrer Bibliothek)
  const ownStyles = useMemo(() => Object.values(doc.styles ?? {}).filter((x) => !x.library), [doc.styles]);
  const ownVars = useMemo(() => Object.values(doc.variables).filter((v) => !v.library), [doc.variables]);
  const extras = { q, open, onToggle: toggle, editable, onDragAsset, ...(onApplyStyle ? { onApplyStyle } : {}), ...(onBindVariable ? { onBindVariable } : {}) };

  return (
    <div className="assets">
      <Input size="small" className="search" contentBefore={<Search16Regular />} placeholder="Assets suchen …" aria-label="Komponenten, Stile und Variablen suchen" value={filter} onChange={(_, d) => setFilter(d.value)} />
      <div className="asset-list">
        {!editable && <p className="hint">Klick zeigt die Komponente.{onStartEdit && <> Zum Einfügen <button type="button" className="link" onClick={onStartEdit}>Bearbeiten einschalten</button>.</>}</p>}
        <h4 className="asset-source">Diese Datei <small>{count}</small></h4>
        {partial && catalog === undefined && <Spinner size="tiny" label="Komponenten aller Seiten laden …" />}
        {partial && catalog === null && <p className="hint" data-testid="assets-partial">Große Datei: zeigt Komponenten der geladenen Seiten. Weitere Seiten öffnen, um deren Komponenten zu sehen; beim Bearbeiten erscheinen alle.</p>}
        {!count && (!partial || catalog !== undefined) && <p className="hint">{partial && !fromServer ? "Keine Komponenten auf den geladenen Seiten." : "Keine Komponenten in dieser Datei."}</p>}
        {groups.map((g) => (
          <AssetGroup key={g.id} id={`local:${g.id}`} defaultOpen={groups.length <= 3} group={g} q={q} open={open} onToggle={toggle} ctx={ctx} cache={cache}
            {...(fromServer ? { previewUrl: fromServer.previewUrl } : {})}
            editable={editable} onPick={(it) => (editable ? onInsert(it.ref) : onShow(it.key, it.pageId))} onDragAsset={onDragAsset} onShow={onShow} />
        ))}
        <StylesAndVariables id="local" doc={doc} styles={ownStyles} variables={ownVars} toStyle={(style) => ({ kind: "local", style })} toVariable={(variable) => ({ kind: "local", variable })} {...extras} />
        {libs === undefined ? <Spinner size="tiny" /> : libs.map((l) => (
          // neue Version: eigener Schlüssel, damit der Snapshot neu geladen wird
          <LibrarySource key={`${l.fileId}@${l.pinned ?? l.version}`} lib={l} ck={ck} onInsert={onInsert} {...extras} />
        ))}
      </div>
    </div>
  );
}

function LibrarySource({ lib, ck, q, open, onToggle, editable, onInsert, onDragAsset, onApplyStyle, onBindVariable }: {
  lib: LibraryInfo & { pinned?: number | null }; ck: CanvasKit; q: string; open: Set<string>; onToggle(id: string): void; editable: boolean; onInsert(ref: AssetRef): void; onDragAsset(ref: DragPayload | undefined): void;
  onApplyStyle?(pick: StylePick): void; onBindVariable?(pick: VariablePick): void;
}) {
  const key = `lib:${lib.fileId}`;
  const expanded = open.has(key) || !!q;
  const [data, setData] = useState<{ snap: LibrarySnapshot; ctx: RenderContext; groups: Group[] } | null>();
  const cache = useThumbCache();
  // Snapshot und Bilder erst beim Aufklappen (oder Suchen) laden
  // ohne Aufräumen je Lauf: setData(null) löst den Effekt erneut aus und würde sonst den eigenen Ladevorgang verwerfen
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    if (!expanded || data !== undefined) return;
    setData(null);
    (async () => {
      const snap = await api.librarySnapshot(lib.fileId, lib.pinned ?? undefined);
      const doc = snapshotDoc(snap);
      const images = await api.imagesFrom(`/api/files/${lib.fileId}`, doc);
      if (!alive.current) return;
      const ctx = createContext(ck, doc, images);
      setData({ snap, ctx, groups: libraryGroups(snap, ctx.children) });
    })().catch((e: Error) => { if (alive.current) { setData(undefined); notify(e.message, "error"); } });
  }, [expanded, data, lib.fileId, ck]);
  useEffect(() => () => { if (data) disposeContext(data.ctx); }, [data]);
  const total = lib.counts.components + (lib.counts.styles ?? 0) + (lib.counts.variables ?? 0);
  return (
    <>
      <h4 className="asset-source lib" {...clickable(() => onToggle(key))} aria-expanded={expanded}>
        {expanded ? <ChevronDown12Regular /> : <ChevronRight12Regular />}<Library16Regular /> {lib.name} <small>{total}</small>
      </h4>
      {expanded && (data === null || data === undefined) && <Spinner size="tiny" />}
      {expanded && data && data.groups.map((g) => (
        <AssetGroup key={g.id} id={`${key}:${g.id}`} group={g} q={q} open={open} onToggle={onToggle} ctx={data.ctx} cache={cache}
          editable={editable} onPick={(it) => editable && onInsert(it.ref)} onDragAsset={onDragAsset} />
      ))}
      {expanded && data && <StylesAndVariables id={key} doc={data.ctx.doc} styles={data.snap.styles} variables={data.snap.variables} q={q} open={open} onToggle={onToggle} editable={editable} onDragAsset={onDragAsset}
        toStyle={(style) => ({ kind: "library", snap: data.snap, style })} toVariable={(variable) => ({ kind: "library", snap: data.snap, variable })}
        {...(onApplyStyle ? { onApplyStyle } : {})} {...(onBindVariable ? { onBindVariable } : {})} />}
    </>
  );
}

function AssetGroup({ id, group, q, open, onToggle, ctx, cache, editable, onPick, onDragAsset, defaultOpen, onShow, previewUrl }: {
  id: string; group: Group; q: string; open: Set<string>; onToggle(id: string): void; ctx: RenderContext; cache: ThumbCache;
  /** Vorschaubilder vom Server (Katalog großer Dateien) */
  previewUrl?(id: string): string | undefined;
  /** offen, solange nicht zugeklappt (eigene Komponenten bei wenigen Seiten); der Merker steht dann für „zu“ */
  defaultOpen?: boolean;
  editable: boolean; onPick(it: Item): void; onDragAsset(ref: DragPayload | undefined): void;
  /** nur bei Komponenten dieser Datei: zur Hauptkomponente springen */
  onShow?(id: string, pageId?: string): void;
}) {
  const items = q ? group.items.filter((it) => it.name.toLowerCase().includes(q)) : group.items;
  if (!items.length) return null;
  const expanded = !!q || (defaultOpen ? !open.has(id) : open.has(id));
  return (
    <div className="asset-group">
      <div className="asset-group-head" {...clickable(() => onToggle(id))} aria-expanded={expanded}>
        {expanded ? <ChevronDown12Regular /> : <ChevronRight12Regular />}<span>{group.name}</span><small>{items.length}</small>
      </div>
      {expanded && (
        <ul role="list">
          {items.map((it) => (
            <li key={it.key} className="asset" title={`${editable ? `${it.name} – klicken zum Einfügen oder auf die Zeichenfläche ziehen, mit ⌥ auf eine Instanz: ersetzen` : it.name}${it.description ? `\n${it.description}` : ""}`}
              draggable={editable} data-asset={it.name}
              onDragStart={(e) => {
                e.dataTransfer.effectAllowed = "copy";
                e.dataTransfer.setData("text/plain", it.name);
                const img = e.currentTarget.querySelector("img");
                if (img) e.dataTransfer.setDragImage(img, img.width / 2, img.height / 2);
                onDragAsset(it.ref);
              }}
              onDragEnd={() => onDragAsset(undefined)}
              onContextMenu={(e) => openContextMenu(e, [
                { header: it.name },
                { label: "Instanz einfügen", disabled: !editable, onClick: () => onPick(it) },
                onShow && { label: it.type === "component-set" ? "Zum Komponentenset" : "Zur Hauptkomponente", onClick: () => onShow(it.key, it.pageId) },
                "-",
                { label: "Name kopieren", onClick: () => void navigator.clipboard.writeText(it.name) },
              ])}
              {...clickable(() => onPick(it))}>
              <Thumb ctx={ctx} id={it.previewId} cache={cache} src={previewUrl?.(it.previewId)} />
              <span className="name">{it.name}</span>
              {it.variants > 0 && <small>{it.variants} Varianten</small>}
              {it.deprecated !== undefined && <span className="badge-deprecated" title={it.deprecated || "Veraltet"}>veraltet</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Farbmuster bzw. Typsymbol einer Variable */
function VariableSwatch({ v, doc }: { v: Variable; doc: MoqliDocument }) {
  if (v.type === "color") {
    let c: Color | undefined;
    try { const x = resolveVariableValue(doc, v.id); if (x && typeof x === "object" && "r" in x) c = x as Color; } catch { /* unaufgelöst */ }
    return <span className="style-swatch" style={c ? { background: `rgba(${Math.round(c.r * 255)},${Math.round(c.g * 255)},${Math.round(c.b * 255)},${c.a})` } : undefined} aria-hidden />;
  }
  const Icon = v.type === "number" ? NumberSymbolRegular : v.type === "boolean" ? ToggleLeftRegular : TextTRegular;
  return <Icon className="asset-var-icon" aria-hidden />;
}

/**
 * Stile und Variablen einer Quelle (diese Datei oder eine Bibliothek) als aufklappbare Gruppen: Stile je Art, Variablen
 * je Collection. Klick wendet an bzw. bindet, Farbstile lassen sich auf Ebenen ziehen.
 */
function StylesAndVariables({ id, doc, styles, variables, q, open, onToggle, editable, onDragAsset, onApplyStyle, onBindVariable, toStyle, toVariable }: {
  id: string; doc: MoqliDocument; styles: Style[]; variables: Variable[]; q: string; open: Set<string>; onToggle(id: string): void; editable: boolean;
  onDragAsset(ref: DragPayload | undefined): void; onApplyStyle?(pick: StylePick): void; onBindVariable?(pick: VariablePick): void;
  toStyle(s: Style): StylePick; toVariable(v: Variable): VariablePick;
}) {
  const styleGroups = useMemo(() => assetStyleGroups(styles, q), [styles, q]);
  // eigene Variablen auch unveröffentlicht zeigen, aus Bibliotheken nur veröffentlichte
  const varGroups = useMemo(() => assetVariableGroups(variables, doc.variableCollections, q, { withHidden: id === "local" }), [variables, doc.variableCollections, q, id]);
  if (!styleGroups.length && !varGroups.length) return null;
  const head = (key: string, label: string, n: number) => {
    const k = `${id}:${key}`;
    // Stile und Variablen sind anfangs zu (der Merker steht für „auf“); beim Suchen offen
    const expanded = !!q || open.has(k);
    return { k, expanded, el: <div className="asset-group-head" {...clickable(() => onToggle(k))} aria-expanded={expanded}>{expanded ? <ChevronDown12Regular /> : <ChevronRight12Regular />}<span>{label}</span><small>{n}</small></div> };
  };
  const hint = editable ? "" : " – zum Anwenden Bearbeiten einschalten";
  return (
    <>
      {styleGroups.map((g) => {
        const h = head(`styles:${g.type}`, g.label, g.items.length);
        return (
          <div key={g.type} className="asset-group asset-styles">
            {h.el}
            {h.expanded && (
              <ul role="list">
                {g.items.map((st) => (
                  <li key={st.id} className="asset-row" data-style={st.name} title={`${st.name}${st.description ? `\n${st.description}` : ""}${editable ? `\nKlick: auf die Auswahl anwenden${st.type === "paint" ? ", ziehen: Füllung einer Ebene setzen" : ""}` : hint}`}
                    draggable={editable && st.type === "paint"}
                    onDragStart={(e) => { e.dataTransfer.effectAllowed = "copy"; e.dataTransfer.setData("text/plain", st.name); onDragAsset({ kind: "style", pick: toStyle(st) }); }}
                    onDragEnd={() => onDragAsset(undefined)}
                    {...clickable(() => { if (editable && onApplyStyle) onApplyStyle(toStyle(st)); })}>
                    <StyleSwatch style={st} />
                    <span className="name">{st.name}</span>
                    {st.type === "text" && st.text && <small>{st.text.fontSize}</small>}
                    {st.deprecated && <span className="badge-deprecated" title={st.deprecated.note || "Veraltet"}>veraltet</span>}
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
      {varGroups.map((g) => {
        const h = head(`vars:${g.id}`, `Variablen · ${g.name}`, g.items.length);
        return (
          <div key={g.id} className="asset-group asset-vars">
            {h.el}
            {h.expanded && (
              <ul role="list">
                {g.items.map((v) => (
                  <li key={v.id} className={`asset-row${v.type === "color" ? "" : " passive"}`} data-variable={v.name}
                    title={v.type === "color" ? `${v.name}${editable ? "\nKlick: Füllung der Auswahl an diese Variable binden" : hint}` : `${v.name} – binden am Feld im Inspektor`}
                    {...clickable(() => { if (editable && v.type === "color" && onBindVariable) onBindVariable(toVariable(v)); })}>
                    <VariableSwatch v={v} doc={doc} />
                    <span className="name">{v.name}</span>
                    {v.deprecated && <span className="badge-deprecated" title={v.deprecated.note || "Veraltet"}>veraltet</span>}
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
    </>
  );
}

/** Einfügemarke über der Zeichenfläche */
export function DropHintOverlay({ store, hint }: { store: ViewStore; hint: DropHint | undefined }) {
  const v = useSyncExternalStore(store.subscribe, store.get);
  if (!hint) return null;
  const s = (x: number, y: number) => ({ x: (x - v.x) * v.zoom, y: (y - v.y) * v.zoom });
  const a = s(hint.box.x, hint.box.y);
  const l = hint.line && { p: s(hint.line.x1, hint.line.y1), q: s(hint.line.x2, hint.line.y2) };
  return (
    <div className="pins drop-hint" aria-hidden>
      <div className="drop-box" style={{ left: a.x, top: a.y, width: hint.box.w * v.zoom, height: hint.box.h * v.zoom }} />
      {l && <div className="drop-line" style={{ left: Math.min(l.p.x, l.q.x) - 1, top: Math.min(l.p.y, l.q.y) - 1, width: Math.abs(l.q.x - l.p.x) + 2, height: Math.abs(l.q.y - l.p.y) + 2 }} />}
    </div>
  );
}
