import { createContext, memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactElement, type ReactNode } from "react";
import type { MoqliDocument, Node, ResolvedNode } from "@moqli/model";
import { Input, Tab, TabList } from "@fluentui/react-components";
import {
  ChevronDown12Regular, ChevronRight12Regular, Circle16Regular, Cut16Regular, DocumentText16Regular, CircleHalfFill16Regular, Diamond16Regular, DocumentOnePage16Regular, LineHorizontal116Regular,
  NumberSymbol16Regular, Pen16Regular, PuzzlePiece16Regular, RectangleLandscape16Regular, Search16Regular, ShapeUnion16Regular,
  Add16Regular, SquareMultiple16Regular, Star16Regular, TextT16Regular, Triangle16Regular, Eye16Regular, EyeOff16Regular, LockClosed16Regular, LockOpen16Regular,
} from "@fluentui/react-icons";
import type { FileMeta } from "./api.ts";
import { clickable } from "./ui.tsx";
import { isPageDivider } from "./navigation.ts";
import { DRAG_EXPAND_MS, edgeScroll, instanceChildren, overrideMarks, parentNames, pathOf, revealKeys, scrollToShow, shortPath, toggleDeep, type OverrideMarks } from "./layertree.ts";

const ICON: Record<string, ReactElement> = {
  frame: <NumberSymbol16Regular />, group: <SquareMultiple16Regular />, section: <DocumentOnePage16Regular />, rectangle: <RectangleLandscape16Regular />,
  ellipse: <Circle16Regular />, polygon: <Triangle16Regular />, star: <Star16Regular />, line: <LineHorizontal116Regular />, vector: <Pen16Regular />,
  boolean: <ShapeUnion16Regular />, text: <TextT16Regular />, component: <PuzzlePiece16Regular />, "component-set": <PuzzlePiece16Regular />, instance: <Diamond16Regular />,
  slice: <Cut16Regular />, spec: <DocumentText16Regular />,
};

/** Tastatur im Ebenenbaum: ↑/↓ wählen, → aufklappen, ← zuklappen, Enter zoomt hin. */
function treeKeys(e: React.KeyboardEvent<HTMLDivElement>, onSelect: (id: string) => void, onToggle: (id: string, open?: boolean) => void, onZoomTo: (id: string) => void) {
  const rows = [...e.currentTarget.querySelectorAll<HTMLElement>("[data-layer-id]")];
  const cur = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>("[data-layer-id]");
  const i = cur ? rows.indexOf(cur) : -1;
  const id = cur?.dataset.layerId;
  const go = (j: number) => { const r = rows[Math.max(0, Math.min(rows.length - 1, j))]; if (r) { r.focus(); onSelect(r.dataset.layerId!); } };
  if (e.key === "ArrowDown") go(i + 1);
  else if (e.key === "ArrowUp") go(i - 1);
  else if (e.key === "Home") go(0);
  else if (e.key === "End") go(rows.length - 1);
  else if (e.key === "ArrowRight" && id && cur?.getAttribute("aria-expanded") === "false") onToggle(id, true);
  else if (e.key === "ArrowLeft" && id && cur?.getAttribute("aria-expanded") === "true") onToggle(id, false);
  // nur das blanke Enter – ⌥⌘↩ (Präsentieren) u. ä. gehen an den Editor
  else if (e.key === "Enter" && id && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) onZoomTo(id);
  else return;
  e.preventDefault();
}

/** Bearbeiten in der Ebenenliste (nur im Bearbeiten-Modus): Mehrfachauswahl, Umbenennen, Sichtbarkeit, Sperre, Ziehen */
export interface LayerEditing {
  selection: string[];
  onSelectMany(ids: string[]): void;
  onRename(id: string, name: string): void;
  /** Auge bzw. Schloss; `id` ist auch eine Adresse in einer Instanz („inst;a/b“) – dann als Override */
  onToggleVisible(id: string): void;
  onToggleLock(id: string): void;
  onDrop(ids: string[], targetId: string, where: "above" | "below" | "inside"): void;
}
const EditCtx = createContext<(LayerEditing & { rows(): string[] }) | undefined>(undefined);
/** Auswahl im Bearbeiten-Modus für die Zeilen: nur Zeilen, deren „gewählt“ sich ändert, rendern neu */
class SelectionStore {
  private ids = new Set<string>();
  private key = "";
  private notified = "";
  private listeners = new Set<() => void>();
  subscribe = (l: () => void) => { this.listeners.add(l); return () => { this.listeners.delete(l); }; };
  has = (id: string) => this.ids.has(id);
  /** neuen Stand übernehmen (beim Rendern; gemeldet wird erst nach dem Rendern, `notify`) */
  update(ids: readonly string[] | undefined) {
    const key = (ids ?? []).join("\n");
    if (key !== this.key) { this.key = key; this.ids = new Set(ids); }
  }
  notify() { if (this.notified === this.key) return; this.notified = this.key; for (const l of this.listeners) l(); }
}
const SelCtx = createContext<SelectionStore | undefined>(undefined);
const noSubscribe = () => () => {};
/** Für alle Zeilen gleich (stabil): Überfahren melden, ⌥-Klick auf den Pfeil */
interface RowActions { hover(id: string | undefined): void; toggleDeep(id: string): void }
const RowCtx = createContext<RowActions>({ hover: () => {}, toggleDeep: () => {} });
const DRAG_TYPE = "application/x-moqli-layers";
const DROP_INTO = new Set(["frame", "component", "section", "group"]);

interface Props {
  meta: FileMeta;
  doc: MoqliDocument;
  children: Map<string, Node[]>;
  pageId: string;
  onPage(id: string): void;
  selected: string | undefined;
  onSelect(address: string): void;
  onZoomTo(address: string): void;
  /** Inhalt des Reiters „Assets“ (Komponenten-Palette) */
  assets?: ReactNode;
  /** Rechtsklick auf eine Ebene bzw. eine Seite */
  onContext?(id: string, e: React.MouseEvent): void;
  onPageContext?(id: string, e: React.MouseEvent): void;
  editing?: LayerEditing;
  /** Seiten bearbeiten (nur im Bearbeiten-Modus): neu, umbenennen per Doppelklick, umsortieren per Ziehen */
  pageEditing?: PageEditing;
  /** Zeile unter dem Zeiger (undefined = keine): die Fläche hebt die Ebene hervor */
  onHover?(address: string | undefined): void;
  /** Wechselt der Wert, klappt die Liste ganz zu (⌥L) */
  collapseSignal?: number;
  /** gerade angelegte Datei: mit dem Reiter „Ebenen“ beginnen, auch wenn zuletzt „Assets“ offen war */
  fresh?: boolean;
}

export interface PageEditing {
  add(): void;
  rename(id: string, name: string): void;
  reorder(id: string, targetId: string, where: "above" | "below"): void;
  /** Seite, deren Name gerade in der Liste bearbeitet wird (neue Seite, „Umbenennen“; Welle 8.6) */
  renaming?: string | undefined;
  /** Bearbeiten des Namens beendet (übernommen oder abgebrochen) */
  doneRenaming?(): void;
}
const PAGE_DRAG = "application/x-moqli-page";

const TAB_KEY = "moqli.left.tab";

export function LayersPanel({ meta, doc, children, pageId, onPage, selected, onSelect: onSelectProp, onZoomTo: onZoomToProp, assets, onContext: onContextProp, onPageContext, editing, pageEditing, onHover, collapseSignal, fresh }: Props) {
  const treeRef = useRef<HTMLDivElement>(null);
  // Rückrufe an die Zeilen stabil halten (der Editor erzeugt sie z. B. mit jeder neuen Szene neu; sonst rendert jede
  // Zeile nach jeder Änderung neu)
  const latest = useRef({ onSelectProp, onZoomToProp, onContextProp });
  latest.current = { onSelectProp, onZoomToProp, onContextProp };
  const onSelect = useCallback((id: string) => latest.current.onSelectProp(id), []);
  const onZoomTo = useCallback((id: string) => latest.current.onZoomToProp(id), []);
  const hasContext = !!onContextProp;
  const onContext = useMemo(() => (hasContext ? (id: string, e: React.MouseEvent) => latest.current.onContextProp?.(id, e) : undefined), [hasContext]);
  // Kontext der Zeilen stabil: Der Editor baut `editing` nach jeder Änderung neu (Live-Stand, Szene) – jede Zeile
  // (Bibliotheksseite: Tausende) würde sonst bei jedem Tastendruck neu gerendert. Aufrufe und Auswahl lesen den jeweils
  // neuesten Stand; ob eine Zeile gewählt ist, meldet `selStore` nur den Zeilen, deren Zustand sich ändert.
  const editRef = useRef(editing);
  editRef.current = editing;
  const selStore = useMemo(() => new SelectionStore(), []);
  selStore.update(editing?.selection);
  useLayoutEffect(() => selStore.notify());
  const edit = useMemo<(LayerEditing & { rows(): string[] }) | undefined>(() => (editing ? {
    get selection() { return editRef.current?.selection ?? []; },
    onSelectMany: (ids) => editRef.current?.onSelectMany(ids),
    onRename: (id, name) => editRef.current?.onRename(id, name),
    onToggleVisible: (id) => editRef.current?.onToggleVisible(id),
    onToggleLock: (id) => editRef.current?.onToggleLock(id),
    onDrop: (ids, target, where) => editRef.current?.onDrop(ids, target, where),
    rows: () => [...(treeRef.current?.querySelectorAll<HTMLElement>("[data-layer-id]") ?? [])].map((r) => r.dataset.layerId!),
  } : undefined), [!!editing]); // eslint-disable-line react-hooks/exhaustive-deps
  const [filter, setFilter] = useState("");
  const [tab, setTab] = useState<"layers" | "assets">(() => { try { return !fresh && localStorage.getItem(TAB_KEY) === "assets" ? "assets" : "layers"; } catch { return "layers"; } });
  const pickTab = (t: "layers" | "assets") => { setTab(t); try { localStorage.setItem(TAB_KEY, t); } catch { /* ohne Speicher */ } };
  const showAssets = !!assets && tab === "assets";
  const [open, setOpen] = useState<Set<string>>(new Set());
  const pages = meta.pages.filter((p) => !p.internal);

  // Auswahl im Baum zeigen (auch nach Doppelklick auf der Fläche, Rückmeldungen vom 23.11.2026): Vorfahren und – bei
  // Ebenen in Instanzen – Instanz und Zwischenebenen aufklappen, dann zur Zeile scrollen. Bis die Zeile wirklich im Baum
  // steht, bleibt das Ziel vorgemerkt und wird nach jedem Rendern erneut versucht (Layout-Effekt, vor dem Zeichnen): Das
  // Aufklappen rendert erst danach, und bei seitenweise geladenen Dateien kommen Vorfahren bzw. Hüllen-Inhalte später.
  // Bisher scrollte ein einmaliges requestAnimationFrame – war der Browser beschäftigt, gab es die Zeile da noch nicht.
  const revealFor = useRef<string | undefined>(undefined);
  const pendingReveal = useRef<string | undefined>(undefined);
  const matches = useMemo(() => {
    if (!filter.trim()) return undefined;
    const q = filter.toLowerCase();
    const res: Node[] = [];
    const walk = (id: string) => { for (const c of children.get(id) ?? []) { if (c.name.toLowerCase().includes(q)) res.push(c); if (res.length < 300) walk(c.id); } };
    walk(pageId);
    return res;
  }, [filter, children, pageId]);

  useLayoutEffect(() => {
    if (selected !== revealFor.current) { revealFor.current = selected; pendingReveal.current = selected; }
    const target = pendingReveal.current, tree = treeRef.current;
    // Suche bzw. Assets: später, sobald der Baum wieder zu sehen ist
    if (!target || !tree || matches) return;
    const row = tree.querySelector<HTMLElement>(`[data-layer-id="${CSS.escape(target)}"]`);
    if (row) {
      pendingReveal.current = undefined;
      const t = tree.getBoundingClientRect(), r = row.getBoundingClientRect();
      const top = r.top - t.top + tree.scrollTop;
      const next = scrollToShow(tree.scrollTop, tree.clientHeight, top, top + r.height);
      if (next !== undefined) tree.scrollTop = next;
      return;
    }
    const need = revealKeys(doc, target, pageId).filter((k) => !open.has(k));
    if (need.length) setOpen((s) => { const n = new Set(s); for (const k of need) n.add(k); return n; });
  });

  const toggle = useCallback((id: string, want?: boolean) => setOpen((s) => {
    // von Hand auf- bzw. zugeklappt: eine noch offene Auswahl nicht wieder aufklappen
    pendingReveal.current = undefined;
    const on = want ?? !s.has(id);
    if (on === s.has(id)) return s;
    const n = new Set(s);
    if (on) n.add(id); else n.delete(id);
    return n;
  }), []);
  const selectedId = selected;

  // ⌥L: alles zuklappen (nicht beim ersten Anzeigen)
  const lastCollapse = useRef(collapseSignal);
  useEffect(() => {
    if (collapseSignal === lastCollapse.current) return;
    lastCollapse.current = collapseSignal;
    pendingReveal.current = undefined;
    setOpen(new Set());
  }, [collapseSignal]);

  // ⌥-Klick auf den Pfeil: Knoten samt allen Nachkommen auf- bzw. zuklappen (auch Ebenen in Instanzen)
  const treeData = useRef({ doc, children });
  treeData.current = { doc, children };
  const hoverRef = useRef(onHover);
  hoverRef.current = onHover;
  const rowActions = useMemo<RowActions>(() => ({
    hover: (id) => hoverRef.current?.(id),
    toggleDeep: (id) => setOpen((s) => {
      pendingReveal.current = undefined;
      const { doc: d, children: kids } = treeData.current;
      const want = !s.has(id);
      // aufgelöster Inhalt der Instanzen nach Adresse (nur beim Aufklappen nötig)
      const inner = new Map<string, ResolvedNode>();
      const withKids = (list: readonly ResolvedNode[]) => list.filter((r) => r.children.length > 0).map((r) => { inner.set(r.address, r); return r.address; });
      const kidsOf = (key: string): string[] => {
        const r = inner.get(key);
        if (r) return withKids(r.children);
        if (key.includes(";")) return [];
        const n = d.nodes[key];
        if (n?.type === "instance") {
          // zuklappen: die offenen Ebenen der Instanz, ohne sie aufzulösen
          if (!want) return [...s].filter((k) => k.startsWith(`${key};`));
          return n.component ? withKids(instanceChildren(d, key, kids)) : [];
        }
        return (kids.get(key) ?? []).filter((c) => (c.type === "instance" ? !!c.component : (kids.get(c.id)?.length ?? 0) > 0)).map((c) => c.id);
      };
      return toggleDeep(s, id, want, kidsOf);
    }),
  }), []);
  // Liste weg (Reiter, Seitenleiste): keine Hervorhebung auf der Fläche zurücklassen
  useEffect(() => () => hoverRef.current?.(undefined), []);

  // Ziehen: am oberen bzw. unteren Rand der Liste automatisch scrollen, solange der Zeiger dort bleibt
  const scrollAt = useRef<number | undefined>(undefined);
  const scrollRaf = useRef(0);
  const autoScroll = useCallback((y: number | undefined) => {
    scrollAt.current = y;
    if (y === undefined || scrollRaf.current) return;
    const tick = () => {
      const el = treeRef.current, at = scrollAt.current;
      const r = el?.getBoundingClientRect();
      const d = el && r && at !== undefined ? edgeScroll(at, r.top, r.bottom) : 0;
      if (!el || !d) { scrollRaf.current = 0; return; }
      el.scrollTop += d;
      scrollRaf.current = requestAnimationFrame(tick);
    };
    scrollRaf.current = requestAnimationFrame(tick);
  }, []);
  useEffect(() => () => cancelAnimationFrame(scrollRaf.current), []);

  return (
    <aside className="panel left">
      <section className="pages">
        <h3 className="pages-head">Seiten{pageEditing && <button type="button" className="icon-btn" aria-label="Neue Seite" title="Neue Seite" onClick={() => pageEditing.add()}><Add16Regular /></button>}</h3>
        <ul>
          {pages.map((p) => {
            // Variablen-Mode der Seite (z. B. „Dunkel“) als Hinweis
            const modes = Object.entries(doc.nodes[p.id]?.variableModes ?? {}).map(([c, id]) => doc.variableCollections[c]?.modes.find((x) => x.id === id)?.name).filter(Boolean).join(", ");
            return <PageRow key={p.id} id={p.id} name={p.name} count={p.nodeCount} modes={modes} active={p.id === pageId} onPage={onPage} onContext={onPageContext} editing={pageEditing} />;
          })}
        </ul>
      </section>
      <section className="layers">
        {assets
          ? (
            <TabList size="small" className="left-tabs" selectedValue={showAssets ? "assets" : "layers"} onTabSelect={(_, d) => pickTab(d.value as "layers" | "assets")}>
              <Tab value="layers">Ebenen</Tab>
              <Tab value="assets">Assets</Tab>
            </TabList>
          )
          : <h3>Ebenen</h3>}
        {showAssets ? assets : <>
        <Input size="small" className="search" contentBefore={<Search16Regular />} placeholder="Ebenen suchen …" aria-label="Ebenen suchen" value={filter} onChange={(_, d) => setFilter(d.value)} />
        <EditCtx.Provider value={edit}>
        <SelCtx.Provider value={selStore}>
        <RowCtx.Provider value={rowActions}>
        <div ref={treeRef} className="tree" role="tree" aria-label="Ebenen" aria-multiselectable={!!edit} onKeyDown={(e) => treeKeys(e, onSelect, toggle, onZoomTo)}
          onMouseLeave={() => rowActions.hover(undefined)}
          onDragOver={edit ? (e) => { if (e.dataTransfer.types.includes(DRAG_TYPE)) autoScroll(e.clientY); } : undefined}
          onDragLeave={edit ? (e) => { if (!(e.relatedTarget instanceof Element && e.currentTarget.contains(e.relatedTarget))) autoScroll(undefined); } : undefined}
          onDrop={edit ? () => autoScroll(undefined) : undefined} onDragEnd={edit ? () => autoScroll(undefined) : undefined}>
          {matches
            ? matches.map((n) => {
              // Pfad der Eltern: gleichnamige Treffer („Title“ ×200) unterscheiden
              const names = parentNames(doc, n.id, pageId);
              return <Row key={n.id} node={n} depth={0} hasKids={false} isOpen={false} selected={n.id === selectedId} onToggle={toggle} onSelect={onSelect} onZoomTo={onZoomTo} onContext={onContext}
                path={shortPath(names)} fullPath={[...names, n.name].join(" › ")} />;
            })
            : <Tree id={pageId} depth={0} doc={doc} children={children} open={open} selectedId={selectedId} onToggle={toggle} onSelect={onSelect} onZoomTo={onZoomTo} onContext={onContext} />}
        </div>
        </RowCtx.Provider>
        </SelCtx.Provider>
        </EditCtx.Provider>
        </>}
      </section>
    </aside>
  );
}

interface TreeProps { id: string; depth: number; doc: MoqliDocument; children: Map<string, Node[]>; open: Set<string>; selectedId: string | undefined; onToggle(id: string, open?: boolean): void; onSelect(id: string): void; onZoomTo(id: string): void; onContext?: ((id: string, e: React.MouseEvent) => void) | undefined }

function Tree({ id, depth, doc, children, open, ...rest }: TreeProps) {
  // Figma zeigt die oberste Ebene zuletzt gezeichnet zuerst
  const list = [...(children.get(id) ?? [])].reverse();
  return (
    <>
      {list.map((n) => {
        const hasKids = n.type === "instance" ? !!n.component : (children.get(n.id)?.length ?? 0) > 0;
        const isOpen = open.has(n.id);
        // zugeklappt hängt die Zeile nur an ihrem Knoten: Dokument, Index und Auswahl darunter nicht weitergeben, damit
        // `memo` unveränderte Zeilen überspringt (große Seiten: Tausende oberste Ebenen je Änderung)
        return <TreeItem key={n.id} n={n} depth={depth} hasKids={hasKids} isOpen={isOpen} selected={n.id === rest.selectedId}
          {...(hasKids && isOpen ? { doc, children, open, selectedId: rest.selectedId } : {})}
          onToggle={rest.onToggle} onSelect={rest.onSelect} onZoomTo={rest.onZoomTo} onContext={rest.onContext} />;
      })}
    </>
  );
}

const TreeItem = memo(function TreeItem({ n, depth, hasKids, isOpen, selected, doc, children, open, selectedId, ...rest }: {
  n: Node; depth: number; hasKids: boolean; isOpen: boolean; selected: boolean;
  doc?: MoqliDocument; children?: Map<string, Node[]>; open?: Set<string>; selectedId?: string | undefined;
} & Pick<TreeProps, "onToggle" | "onSelect" | "onZoomTo" | "onContext">) {
  const inst = n.type === "instance";
  const marks = inst ? overrideMarks(n) : undefined;
  const sub = { ...rest, selectedId };
  return (
    <div>
      <Row node={n} depth={depth} hasKids={hasKids} isOpen={isOpen} selected={selected} onToggle={rest.onToggle} onSelect={rest.onSelect} onZoomTo={rest.onZoomTo} onContext={rest.onContext}
        overridden={marks && marks.own.size ? `${marks.own.size} Ebene${marks.own.size === 1 ? "" : "n"} darin überschrieben` : undefined} />
      {hasKids && isOpen && doc && children && open && (inst
        ? <InstanceTree instance={n} depth={depth + 1} doc={doc} children={children} open={open} marks={marks!} {...sub} />
        : <Tree id={n.id} depth={depth + 1} doc={doc} children={children} open={open} {...sub} />)}
    </div>
  );
});

/** Inhalt einer Instanz (aufgelöst, mit Adressen „instanz;key/key“): ansehen und wählen, Overrides markiert */
function InstanceTree({ instance, depth, doc, children, open, marks, ...rest }: Omit<TreeProps, "id"> & { instance: Node; marks: OverrideMarks }) {
  const kids = useMemo(() => instanceChildren(doc, instance.id, children), [doc, instance, children]);
  return <InstanceRows list={kids} depth={depth} open={open} marks={marks} {...rest} />;
}

function InstanceRows({ list, depth, open, marks, ...rest }: { list: ResolvedNode[]; depth: number; open: Set<string>; marks: OverrideMarks } & Omit<TreeProps, "id" | "depth" | "doc" | "children" | "open">) {
  return (
    <>
      {[...list].reverse().map((r) => {
        const hasKids = r.children.length > 0;
        const isOpen = open.has(r.address);
        const path = pathOf(r.address);
        const own = marks.own.get(path);
        return (
          <div key={r.address}>
            <Row node={r.node} id={r.address} inner depth={depth} hasKids={hasKids} isOpen={isOpen} selected={r.address === rest.selectedId} onToggle={rest.onToggle} onSelect={rest.onSelect} onZoomTo={rest.onZoomTo} onContext={rest.onContext}
              overridden={own ? `Überschrieben: ${own.join(", ")}` : undefined} containsOverride={!own && !isOpen && marks.below.has(path)} />
            {hasKids && isOpen && <InstanceRows list={r.children} depth={depth + 1} open={open} marks={marks} {...rest} />}
          </div>
        );
      })}
    </>
  );
}

/** Eine Seite in der Liste: öffnen, im Bearbeiten-Modus per Doppelklick umbenennen und per Ziehen umsortieren */
function PageRow({ id, name, count, modes, active, onPage, onContext, editing }: { id: string; name: string; count: number; modes: string; active: boolean; onPage(id: string): void; onContext?: ((id: string, e: React.MouseEvent) => void) | undefined; editing?: PageEditing | undefined }) {
  const [renamingHere, setRenaming] = useState(false);
  // von außen angestoßen (neue Seite, Kontextmenü „Umbenennen“)
  const renaming = renamingHere || editing?.renaming === id;
  const divider = isPageDivider(name);
  const [over, setOver] = useState<"above" | "below">();
  const whereAt = (e: React.DragEvent) => { const r = e.currentTarget.getBoundingClientRect(); return e.clientY - r.top < r.height / 2 ? "above" as const : "below" as const; };
  return (
    <li className={`${active ? "active" : ""}${divider && !renaming ? " page-divider" : ""}${over ? ` drop-${over}` : ""}`} aria-current={active ? "page" : undefined}
      {...(divider ? { role: "separator", "aria-label": "Seitentrenner" } : clickable(() => { if (!renaming) onPage(id); }))}
      onContextMenu={onContext ? (e) => onContext(id, e) : undefined}
      onDoubleClick={editing ? () => setRenaming(true) : undefined}
      draggable={!!editing && !renaming}
      onDragStart={editing ? (e) => { e.dataTransfer.setData(PAGE_DRAG, id); e.dataTransfer.effectAllowed = "move"; } : undefined}
      onDragOver={editing ? (e) => { if (!e.dataTransfer.types.includes(PAGE_DRAG)) return; e.preventDefault(); e.dataTransfer.dropEffect = "move"; const w = whereAt(e); if (w !== over) setOver(w); } : undefined}
      onDragLeave={editing ? () => setOver(undefined) : undefined}
      onDrop={editing ? (e) => { const from = e.dataTransfer.getData(PAGE_DRAG); setOver(undefined); if (!from) return; e.preventDefault(); if (from !== id) editing.reorder(from, id, whereAt(e)); } : undefined}>
      {renaming && editing
        ? <input className="rename" autoFocus defaultValue={name} aria-label="Seitenname" onClick={(e) => e.stopPropagation()} onFocus={(e) => e.currentTarget.select()}
            onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") e.currentTarget.blur(); else if (e.key === "Escape") { e.currentTarget.value = name; e.currentTarget.blur(); } }}
            onBlur={(e) => { const v = e.currentTarget.value.trim(); setRenaming(false); editing.doneRenaming?.(); if (v && v !== name) editing.rename(id, v); }} />
        : divider ? <hr aria-hidden />
        : <span>{name}{modes && <span className="page-mode" title="Variablen-Mode der Seite">{modes}</span>}</span>}
      {!divider && <small>{count.toLocaleString("de-DE")}</small>}
    </li>
  );
}

const Row = memo(function Row({ node, id: rowId, inner, overridden, containsOverride, depth, hasKids, isOpen, selected: single, onToggle, onSelect, onZoomTo, onContext, path, fullPath }: {
  node: Node; /** Adresse der Zeile (Ebenen in Instanzen); sonst die Knoten-ID */ id?: string;
  /** Ebene in einer Instanz: wählen, Auge und Schloss (als Override); nicht umbenennen, ziehen oder mehrfach wählen */ inner?: boolean;
  /** Override-Hinweis (Tooltip) */ overridden?: string | undefined; /** zugeklappt, darunter ist etwas überschrieben */ containsOverride?: boolean;
  /** Suchtreffer: gekürzter Pfad der Eltern unter dem Namen, voller Pfad als Tooltip */ path?: string; fullPath?: string;
  depth: number; hasKids: boolean; isOpen: boolean; selected: boolean; onToggle(id: string, open?: boolean): void; onSelect(id: string): void; onZoomTo(id: string): void; onContext?: ((id: string, e: React.MouseEvent) => void) | undefined;
}) {
  const id = rowId ?? node.id;
  const ctx = useContext(EditCtx);
  const actions = useContext(RowCtx);
  const ed = inner ? undefined : ctx;
  const store = useContext(SelCtx);
  const inSelection = useSyncExternalStore(store?.subscribe ?? noSubscribe, () => !!store?.has(id));
  const selected = ed ? inSelection : single;
  const [renaming, setRenaming] = useState(false);
  const [over, setOver] = useState<"above" | "below" | "inside" | undefined>(undefined);
  // Ziehen: ein zugeklappter Container klappt nach kurzem Verweilen auf (wie in Figma)
  const expandTimer = useRef<number | undefined>(undefined);
  const stopExpand = () => { if (expandTimer.current !== undefined) { clearTimeout(expandTimer.current); expandTimer.current = undefined; } };
  useEffect(() => stopExpand, []);
  const canExpandOnDrag = hasKids && !isOpen && DROP_INTO.has(node.type);
  const click = (e: React.MouseEvent) => {
    if (!ed || !(e.shiftKey || e.metaKey || e.ctrlKey)) { onSelect(id); return; }
    if (e.shiftKey && ed.selection.length) {
      // Bereich von der zuletzt gewählten bis zu dieser Zeile (in Listenreihenfolge)
      const rows = ed.rows(), a = rows.indexOf(ed.selection[ed.selection.length - 1]!), b = rows.indexOf(id);
      if (a >= 0 && b >= 0) { const range = rows.slice(Math.min(a, b), Math.max(a, b) + 1); ed.onSelectMany([...ed.selection.filter((x) => !range.includes(x)), ...range]); return; }
    }
    ed.onSelectMany(selected ? ed.selection.filter((x) => x !== id) : [...ed.selection, id]);
  };
  const whereAt = (e: React.DragEvent): "above" | "below" | "inside" => {
    const r = e.currentTarget.getBoundingClientRect(), f = (e.clientY - r.top) / r.height;
    if (DROP_INTO.has(node.type) && f > 0.25 && f < 0.75) return "inside";
    return f < 0.5 ? "above" : "below";
  };
  return (
    <div className={`row${selected ? " selected" : ""}${node.visible ? "" : " hidden"}${node.locked ? " locked" : ""}${over ? ` drop-${over}` : ""}${path ? " with-path" : ""} t-${node.type}`} data-layer-id={id}
      role="treeitem" aria-selected={selected} aria-level={depth + 1} aria-expanded={hasKids ? isOpen : undefined} tabIndex={selected ? 0 : -1}
      style={{ paddingLeft: 6 + depth * 14 }} onClick={click} onDoubleClick={() => onZoomTo(id)} title={fullPath ?? node.name}
      onContextMenu={onContext ? (e) => onContext(id, e) : undefined}
      draggable={!!ed && !renaming}
      onDragStart={ed ? (e) => { const ids = selected ? ed.selection : [id]; e.dataTransfer.setData(DRAG_TYPE, JSON.stringify(ids)); e.dataTransfer.effectAllowed = "move"; } : undefined}
      onMouseEnter={() => actions.hover(id)}
      onDragOver={ed ? (e) => {
        if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
        e.preventDefault(); e.dataTransfer.dropEffect = "move";
        const w = whereAt(e);
        if (w !== over) setOver(w);
        // nur mitten über dem Container (dort gilt „hinein“) – am Rand will man davor oder dahinter ablegen
        if (w !== "inside" || !canExpandOnDrag) stopExpand();
        else if (expandTimer.current === undefined) expandTimer.current = window.setTimeout(() => { expandTimer.current = undefined; onToggle(id, true); }, DRAG_EXPAND_MS);
      } : undefined}
      onDragLeave={ed ? (e) => { if (e.relatedTarget instanceof Element && e.currentTarget.contains(e.relatedTarget)) return; stopExpand(); setOver(undefined); } : undefined}
      onDrop={ed ? (e) => { stopExpand(); const raw = e.dataTransfer.getData(DRAG_TYPE); setOver(undefined); if (!raw) return; e.preventDefault(); ed.onDrop(JSON.parse(raw) as string[], id, whereAt(e)); } : undefined}>
      <span className="twisty" aria-hidden title={hasKids ? "⌥-Klick: mit allen Unterebenen auf- bzw. zuklappen" : undefined}
        onClick={(e) => { e.stopPropagation(); if (!hasKids) return; if (e.altKey) actions.toggleDeep(id); else onToggle(id); }}>{hasKids ? (isOpen ? <ChevronDown12Regular /> : <ChevronRight12Regular />) : null}</span>
      <span className="icon" aria-hidden title={node.isMask ? "Maske" : undefined}>{node.isMask ? <CircleHalfFill16Regular /> : ICON[node.type] ?? null}</span>
      {renaming && ed
        ? <input className="rename" autoFocus defaultValue={node.name} aria-label="Ebenenname" onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}
            onFocus={(e) => e.currentTarget.select()}
            onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") e.currentTarget.blur(); else if (e.key === "Escape") { e.currentTarget.value = node.name; e.currentTarget.blur(); } }}
            onBlur={(e) => { const v = e.currentTarget.value.trim(); setRenaming(false); if (v && v !== node.name) ed.onRename(id, v); }} />
        : <span className="name" onDoubleClick={ed ? (e) => { e.stopPropagation(); setRenaming(true); } : undefined}>
            {path ? <><span className="name-text">{node.name || "(ohne Namen)"}</span><small className="row-path">{path}</small></> : node.name || "(ohne Namen)"}
          </span>}
      {overridden && <span className="ovr" role="img" aria-label={overridden} title={overridden} />}
      {containsOverride && <span className="ovr below" role="img" aria-label="Darunter überschrieben" title="Darunter ist etwas überschrieben" />}
      {/* Auge und Schloss auch in Instanzen: dort als Override der Instanz (wie in Figma) */}
      {ctx && <>
        <span className="row-act lock" role="button" aria-label={node.locked ? "Entsperren" : "Sperren"} title={node.locked ? "Entsperren" : "Sperren"}
          onClick={(e) => { e.stopPropagation(); ctx.onToggleLock(id); }} onDoubleClick={(e) => e.stopPropagation()}>{node.locked ? <LockClosed16Regular /> : <LockOpen16Regular />}</span>
        <span className="row-act eye" role="button" aria-label={node.visible ? "Ausblenden" : "Einblenden"} title={node.visible ? "Ausblenden" : "Einblenden"}
          onClick={(e) => { e.stopPropagation(); ctx.onToggleVisible(id); }} onDoubleClick={(e) => e.stopPropagation()}>{node.visible ? <Eye16Regular /> : <EyeOff16Regular />}</span>
      </>}
    </div>
  );
});
