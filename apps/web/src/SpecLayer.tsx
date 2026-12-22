/**
 * Spec-Ebenen (Welle 10.1): Markdown-Dokument auf der Fläche.
 * - SpecMarkdown: Markdown als HTML (Überschriften, Listen mit Haken, Tabellen, Code, Zitate, Links); Verweise
 *   `moqli://node/<id>` springen zur Ebene.
 * - SpecOverlay: Inhalte der Spec-Ebenen über der Zeichenfläche (an Ansicht und Zoom ausgerichtet; die Karte selbst
 *   zeichnet CanvasKit, darüber liegende Ebenen werden ausgeschnitten).
 * - SpecEditorDialog: Markdown links, Vorschau rechts; „@“ verlinkt Frames und Komponenten; Import einer .md-Datei.
 * - SpecSection: Abschnitt im Inspektor (bearbeiten, importieren, herunterladen, Gliederung, Verweise, Anforderungen).
 */
import { memo, useEffect, useMemo, useRef, useState, useSyncExternalStore, type JSX, type ReactNode } from "react";
import { Badge, Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Tooltip } from "@fluentui/react-components";
import {
  ArrowDownloadRegular, ArrowUploadRegular, CheckboxCheckedRegular, CodeRegular, DismissRegular, DocumentTextRegular, LinkRegular,
  TableRegular, TextBoldRegular, TextBulletListLtrRegular, TextHeader1Regular, TextHeader2Regular, TextItalicRegular, TextQuoteRegular, WarningRegular,
} from "@fluentui/react-icons";
import {
  brokenRefs, insertMention, isMarkdownFile, markdownFileName, mentionAt, parseMarkdown, parseNodeLink, specOutline, specRefs, specTaskList, specTitle, toggleTask,
  type Inline, type Matrix, type MoqliDocument, type Node, type NodeId, type SpecBlock,
} from "@moqli/model";
import type { ViewStore } from "./CanvasView.tsx";
import { holesClip, matrixCss, toLocal, type LiveCodeLayer } from "./CodeLayer.tsx";
import { RequirementsSection } from "./Requirements.tsx";
import { api } from "./api.ts";
import { CODE_TEMPLATE, filterCandidates, insertBlock, prefixLines, refCandidates, TABLE_TEMPLATE, wrapSelection, type RefCandidate, type TextEdit } from "./spec-edit.ts";
import { attempt, notify } from "./ui.tsx";
import "./spec.css";

// ---- Darstellung ----

interface RenderCtx { onJump?: ((id: NodeId) => void) | undefined; nameOf?: ((id: NodeId) => string | undefined) | undefined; onToggle?: ((line: number, checked: boolean) => void) | undefined }

function InlineView({ list, c }: { list: Inline[]; c: RenderCtx }): ReactNode {
  return list.map((x, i) => {
    switch (x.t) {
      case "text": return x.text;
      case "br": return <br key={i} />;
      case "code": return <code key={i}>{x.text}</code>;
      case "strong": return <strong key={i}><InlineView list={x.children} c={c} /></strong>;
      case "em": return <em key={i}><InlineView list={x.children} c={c} /></em>;
      case "del": return <del key={i}><InlineView list={x.children} c={c} /></del>;
      case "link": {
        const id = parseNodeLink(x.href);
        if (id) {
          const name = c.nameOf?.(id);
          const missing = !!c.nameOf && name === undefined;
          return (
            <a key={i} href={x.href} className={`spec-ref${missing ? " missing" : ""}`} title={missing ? "Ebene nicht gefunden" : `Zu „${name ?? id}“ springen`}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => { e.preventDefault(); e.stopPropagation(); if (!missing) c.onJump?.(id); }}>
              <InlineView list={x.children} c={c} />
            </a>
          );
        }
        const safe = /^(https?:|mailto:)/i.test(x.href);
        return safe
          ? <a key={i} href={x.href} target="_blank" rel="noreferrer noopener" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}><InlineView list={x.children} c={c} /></a>
          : <span key={i} className="spec-link-text"><InlineView list={x.children} c={c} /></span>;
      }
    }
  });
}

function BlocksView({ blocks, c }: { blocks: SpecBlock[]; c: RenderCtx }): ReactNode {
  return blocks.map((b, i) => {
    switch (b.t) {
      case "heading": { const H = `h${b.level}` as "h1"; return <H key={i}><InlineView list={b.content} c={c} /></H>; }
      case "paragraph": return <p key={i}><InlineView list={b.content} c={c} /></p>;
      case "hr": return <hr key={i} />;
      case "code": return <pre key={i} data-lang={b.lang || undefined}><code>{b.text}</code></pre>;
      case "quote": return <blockquote key={i}><BlocksView blocks={b.blocks} c={c} /></blockquote>;
      case "table": return (
        <table key={i}>
          <thead><tr>{b.head.map((h, k) => <th key={k} style={b.align[k] ? { textAlign: b.align[k] } : undefined}><InlineView list={h} c={c} /></th>)}</tr></thead>
          <tbody>{b.rows.map((r, j) => <tr key={j}>{r.map((cell, k) => <td key={k} style={b.align[k] ? { textAlign: b.align[k] } : undefined}><InlineView list={cell} c={c} /></td>)}</tr>)}</tbody>
        </table>
      );
      case "list": {
        const items = b.items.map((it, k) => (
          <li key={k} className={it.checked !== undefined ? "task" : undefined}>
            {it.checked !== undefined && (
              <input type="checkbox" checked={it.checked} readOnly={!c.onToggle} disabled={!c.onToggle} aria-label="Aufgabe erledigt"
                onPointerDown={(e) => e.stopPropagation()} onChange={(e) => c.onToggle?.(taskLine(b, k), e.currentTarget.checked)} />
            )}
            <InlineView list={it.content} c={c} />
            {it.children && <BlocksView blocks={it.children} c={c} />}
          </li>
        ));
        return b.ordered ? <ol key={i} start={b.start}>{items}</ol> : <ul key={i}>{items}</ul>;
      }
    }
  });
}

/** Zeile eines Listeneintrags: erster Eintrag in `line`, die weiteren über die Zeilen der Kinder hinweg gezählt */
function taskLine(b: Extract<SpecBlock, { t: "list" }>, k: number): number {
  // Zeilennummern einzelner Einträge stehen nicht im Block; im Editor genügt eine Suche über den Quelltext (siehe toggleAt)
  return b.line * 10000 + k;
}

/** Markdown als HTML; `onToggle` erhält die Zeile im Quelltext */
export const SpecMarkdown = memo(function SpecMarkdown({ markdown, onJump, nameOf, onToggle }: { markdown: string; onJump?: (id: NodeId) => void; nameOf?: (id: NodeId) => string | undefined; onToggle?: (markdown: string) => void }) {
  const blocks = useMemo(() => parseMarkdown(markdown), [markdown]);
  const c: RenderCtx = {
    onJump, nameOf,
    onToggle: onToggle ? (key, checked) => onToggle(toggleAt(markdown, Math.floor(key / 10000), key % 10000, checked)) : undefined,
  };
  return <div className="spec-md"><BlocksView blocks={blocks} c={c} /></div>;
});

/** k-ten Eintrag der Liste ab Zeile `line` abhaken (Einträge gleicher Einrückung) */
function toggleAt(md: string, line: number, k: number, checked: boolean): string {
  const lines = md.split("\n");
  const first = lines[line];
  if (first === undefined) return md;
  const indent = first.length - first.trimStart().length;
  let count = -1;
  for (let i = line; i < lines.length; i++) {
    const l = lines[i]!;
    const m = /^( *)([-*+]|\d{1,9}[.)])[ \t]/.exec(l);
    if (m && m[1]!.length === indent) { count++; if (count === k) return toggleTask(md, i, checked); }
    else if (l.trim() && (l.length - l.trimStart().length) < indent) break;
  }
  return md;
}

// ---- Fläche ----

export interface LiveSpec { address: string; world: Matrix; size: { x: number; y: number }; markdown: string; holes?: LiveCodeLayer["holes"] }
type Hit = { address: string; node: Node; world: Matrix; bounds?: { x: number; y: number; w: number; h: number }; depth?: number };

/** Spec-Ebenen der Szene (sichtbar, nicht in Instanzen) mit den Flächen später gezeichneter, überlappender Ebenen */
export function liveSpecs(hits: Iterable<Hit>): LiveSpec[] {
  const list = [...hits];
  const out: LiveSpec[] = [];
  for (let i = 0; i < list.length; i++) {
    const h = list[i]!;
    if (h.node.type !== "spec" || !h.node.spec || !h.node.visible || h.address.includes(";")) continue;
    const s: LiveSpec = { address: h.address, world: h.world, size: h.node.size, markdown: h.node.spec.markdown };
    if (h.bounds && h.depth !== undefined) {
      const b = h.bounds, holes: NonNullable<LiveSpec["holes"]> = [];
      for (let k = i + 1; k < list.length && holes.length < 64; k++) {
        const o = list[k]!;
        if (!o.bounds || !o.node.visible || o.depth === undefined || o.node.type === "page") continue;
        if ((o.node.type === "frame" || o.node.type === "group" || o.node.type === "section") && !o.node.fills.some((f) => f.visible)) continue;
        const ob = o.bounds;
        if (ob.x >= b.x + b.w || ob.x + ob.w <= b.x || ob.y >= b.y + b.h || ob.y + ob.h <= b.y) continue;
        holes.push(toLocal(h.world, ob));
      }
      if (holes.length) s.holes = holes;
    }
    out.push(s);
  }
  return out;
}

/** Inhalte der Specs über der Fläche; sehr klein gezoomt bleibt nur die gezeichnete Karte */
export function SpecOverlay({ store, specs, onJump, nameOf, hidden }: { store: ViewStore; specs: LiveSpec[]; onJump(id: NodeId): void; nameOf(id: NodeId): string | undefined; hidden?: string | undefined }) {
  const v = useSyncExternalStore(store.subscribe, store.get);
  if (!specs.length) return null;
  return (
    <div className="pins spec-layers">
      {specs.map((s) => (s.address === hidden || s.size.x * v.zoom < 48 ? null : (
        <div key={s.address} className="spec-layer" data-address={s.address}
          style={{ transform: matrixCss(s.world, v.zoom, -v.x * v.zoom, -v.y * v.zoom), width: s.size.x, height: s.size.y, clipPath: holesClip(s as unknown as LiveCodeLayer) }}>
          {s.markdown.trim()
            ? <SpecMarkdown markdown={s.markdown} onJump={onJump} nameOf={nameOf} />
            : <p className="spec-empty">Leere Spec – Doppelklick zum Schreiben</p>}
        </div>
      )))}
    </div>
  );
}

// ---- Editor ----

/** Textdatei wählen (öffnet den Dateidialog) */
export function pickMarkdownFile(): Promise<File | undefined> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".md,.markdown,.mdown,text/markdown,text/plain";
    input.onchange = () => resolve(input.files?.[0]);
    input.click();
  });
}

/** Markdown-Datei lesen (höchstens 1 MB) */
export async function readMarkdownFile(f: File): Promise<{ name: string; markdown: string }> {
  if (f.size > 1_000_000) throw new Error(`${f.name} ist zu groß (höchstens 1 MB)`);
  if (!isMarkdownFile(f) && !/\.txt$/i.test(f.name)) throw new Error(`${f.name} ist keine Markdown-Datei (.md)`);
  return { name: markdownFileName(f.name), markdown: (await f.text()).replace(/\r\n?/g, "\n") };
}

/** Spec als .md herunterladen */
export function downloadMarkdown(name: string, markdown: string): void {
  const url = URL.createObjectURL(new Blob([markdown], { type: "text/markdown;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `${name.replace(/[\\/:*?"<>|]+/g, "-").trim() || "Spec"}.md`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const TYPE_LABEL: Partial<Record<Node["type"], string>> = { frame: "Frame", section: "Section", component: "Komponente", "component-set": "Komponentenset", group: "Gruppe" };

/**
 * Markdown bearbeiten: links Quelltext mit Werkzeugleiste, rechts Vorschau. Schließen (Esc, ⌘↩, „Fertig“) übernimmt
 * die Änderung als einen Rückgängig-Schritt; „Verwerfen“ lässt die Spec unverändert.
 */
export function SpecEditorDialog({ doc, children, node, onSave, onClose, onJump }: {
  doc: MoqliDocument; children?: Map<NodeId, Node[]> | undefined; node: Node; onSave(markdown: string): void; onClose(): void; onJump(id: NodeId): void;
}) {
  const initial = node.spec?.markdown ?? "";
  const [text, setText] = useState(initial);
  const area = useRef<HTMLTextAreaElement>(null);
  const [mention, setMention] = useState<{ start: number; query: string }>();
  const [active, setActive] = useState(0);
  const candidates = useMemo(() => refCandidates(doc, children), [doc, children]);
  const hits = useMemo(() => (mention ? filterCandidates(candidates, mention.query) : []), [mention, candidates]);
  const nameOf = (id: NodeId) => doc.nodes[id]?.name;
  // Vorschau leicht verzögert (große Specs nicht bei jedem Tastendruck neu zerlegen)
  const [preview, setPreview] = useState(initial);
  useEffect(() => { const t = setTimeout(() => setPreview(text), 120); return () => clearTimeout(t); }, [text]);
  useEffect(() => { area.current?.focus(); area.current?.setSelectionRange(initial.length, initial.length); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const finish = (save: boolean) => { if (save && text !== initial) onSave(text); onClose(); };
  const apply = (e: TextEdit) => {
    setText(e.text);
    requestAnimationFrame(() => { const t = area.current; if (t) { t.focus(); t.setSelectionRange(e.start, e.end); } });
  };
  const sel = () => { const t = area.current!; return { s: t.selectionStart, e: t.selectionEnd }; };
  const wrap = (b: string, a = b, ph?: string) => { const { s, e } = sel(); apply(wrapSelection(text, s, e, b, a, ph)); };
  const prefix = (p: string | ((i: number) => string)) => { const { s, e } = sel(); apply(prefixLines(text, s, e, p)); };
  const block = (b: string, pick?: string) => { const { e } = sel(); apply(insertBlock(text, e, b, pick)); };
  const updateMention = (value: string, caret: number) => { const m = mentionAt(value, caret); setMention(m); setActive(0); };
  const choose = (c: RefCandidate) => {
    if (!mention) return;
    const r = insertMention(text, mention, c.id, c.name);
    setMention(undefined);
    apply({ text: r.text, start: r.caret, end: r.caret });
  };
  const startMention = () => {
    const { s, e } = sel();
    const before = text.slice(0, s);
    const lead = before && !/[\s(]$/.test(before) ? " " : "";
    const next = before + lead + "@" + text.slice(e);
    const caret = s + lead.length + 1;
    apply({ text: next, start: caret, end: caret });
    setMention({ start: caret - 1, query: "" }); setActive(0);
  };
  const importFile = async () => {
    const f = await pickMarkdownFile();
    if (!f) return;
    await attempt(async () => { const r = await readMarkdownFile(f); apply({ text: r.markdown, start: 0, end: 0 }); notify(`„${f.name}“ übernommen – „Verwerfen“ stellt den alten Text wieder her`, "info"); }, (m) => m && notify(m, "error"));
  };
  const broken = useMemo(() => brokenRefs(preview, (id) => !!doc.nodes[id]), [preview, doc]);

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const mod = e.metaKey || e.ctrlKey;
    if (mention && hits.length) {
      if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => (a + 1) % hits.length); return; }
      if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => (a - 1 + hits.length) % hits.length); return; }
      if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); choose(hits[Math.min(active, hits.length - 1)]!); return; }
    }
    if (mention && e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setMention(undefined); return; }
    if (mod && e.key === "Enter") { e.preventDefault(); finish(true); return; }
    if (mod && !e.shiftKey && e.key.toLowerCase() === "b") { e.preventDefault(); wrap("**"); return; }
    if (mod && !e.shiftKey && e.key.toLowerCase() === "i") { e.preventDefault(); wrap("*"); return; }
    if (mod && !e.shiftKey && e.key.toLowerCase() === "k") { e.preventDefault(); startMention(); return; }
    if (e.key === "Tab" && !mod) {
      e.preventDefault();
      const { s, e: end } = sel();
      if (s === end && !e.shiftKey) apply({ text: text.slice(0, s) + "  " + text.slice(end), start: s + 2, end: s + 2 });
      else prefix("  ");
    }
  };

  const tool = (label: string, icon: JSX.Element, run: () => void) => (
    <Tooltip content={label} relationship="label"><Button size="small" appearance="subtle" icon={icon} onClick={run} /></Tooltip>
  );

  return (
    <Dialog open onOpenChange={(_, d) => { if (!d.open) finish(true); }}>
      <DialogSurface className="modal spec-dialog" onKeyDown={(e) => { if (e.key !== "Escape") e.stopPropagation(); }}>
        <DialogBody>
          <DialogTitle action={<Button appearance="subtle" aria-label="Schließen" icon={<DismissRegular />} onClick={() => finish(true)} />}>Spec „{node.name}“</DialogTitle>
          <DialogContent className="spec-editor">
            <div className="spec-edit">
              <div className="spec-toolbar" role="toolbar" aria-label="Markdown">
                {tool("Überschrift 1", <TextHeader1Regular />, () => prefix("# "))}
                {tool("Überschrift 2", <TextHeader2Regular />, () => prefix("## "))}
                {tool("Fett (⌘B)", <TextBoldRegular />, () => wrap("**"))}
                {tool("Kursiv (⌘I)", <TextItalicRegular />, () => wrap("*"))}
                {tool("Liste", <TextBulletListLtrRegular />, () => prefix("- "))}
                {tool("Aufgabe", <CheckboxCheckedRegular />, () => prefix("- [ ] "))}
                {tool("Zitat", <TextQuoteRegular />, () => prefix("> "))}
                {tool("Tabelle", <TableRegular />, () => block(TABLE_TEMPLATE, "Spalte"))}
                {tool("Code", <CodeRegular />, () => block(CODE_TEMPLATE, "Code"))}
                {tool("Frame oder Komponente verlinken (@, ⌘K)", <LinkRegular />, startMention)}
                <span className="grow" />
                <Button size="small" appearance="subtle" icon={<ArrowUploadRegular />} onClick={() => void importFile()}>.md importieren</Button>
              </div>
              <div className="spec-src-wrap">
                <textarea ref={area} className="spec-src" aria-label="Markdown" value={text} spellCheck
                  onChange={(e) => { setText(e.target.value); updateMention(e.target.value, e.target.selectionStart); }}
                  onKeyDown={onKeyDown}
                  onClick={(e) => updateMention(text, e.currentTarget.selectionStart)}
                  onBlur={() => setTimeout(() => setMention(undefined), 150)} />
                {mention && (
                  <div className="spec-mention" role="listbox" aria-label="Ebenen verlinken">
                    {hits.length
                      ? hits.map((c, i) => (
                          <button key={c.id} type="button" role="option" aria-selected={i === active} className={i === active ? "active" : undefined}
                            onMouseDown={(e) => { e.preventDefault(); choose(c); }} onMouseEnter={() => setActive(i)}>
                            <span className="truncate">{c.name}</span><small className="muted">{TYPE_LABEL[c.type] ?? c.type} · {c.page}</small>
                          </button>
                        ))
                      : <div className="hint">Kein Frame und keine Komponente „{mention.query}“</div>}
                  </div>
                )}
              </div>
              <p className="hint">Markdown: # Überschrift, - Liste, - [ ] Aufgabe, | Tabelle |, ``` Code. „@“ verlinkt Frames und Komponenten. Schließen übernimmt (⌘↩).</p>
            </div>
            <div className="spec-preview">
              <div className="spec-preview-head">Vorschau{broken.length > 0 && <Badge size="small" appearance="tint" color="warning" icon={<WarningRegular />}>{broken.length} Verweis{broken.length === 1 ? "" : "e"} ohne Ziel</Badge>}</div>
              <div className="spec-preview-box"><SpecMarkdown markdown={preview} nameOf={nameOf} onJump={(id) => { finish(true); onJump(id); }} onToggle={(md) => setText(md)} /></div>
            </div>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => finish(false)}>Verwerfen</Button>
            <Button appearance="primary" onClick={() => finish(true)}>Fertig</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

// ---- Inspektor ----

/** Abschnitt „Spec“ im Inspektor */
export function SpecSection({ doc, node, fileId, onOpen, onChange, onJump, canWrite, canDevelop }: {
  doc: MoqliDocument; node: Node; fileId: string; onOpen?: (() => void) | undefined; onChange?: ((markdown: string) => void) | undefined; onJump(id: NodeId): void; canWrite: boolean; canDevelop: boolean;
}) {
  const md = node.spec?.markdown ?? "";
  const outline = useMemo(() => specOutline(md).filter((h) => h.level <= 3), [md]);
  const refs = useMemo(() => specRefs(md), [md]);
  const tasks = useMemo(() => specTaskList(md), [md]);
  const [reqKey, setReqKey] = useState(0);
  const [error, setError] = useState<string>();
  const importFile = async () => {
    const f = await pickMarkdownFile();
    if (!f || !onChange) return;
    await attempt(async () => { const r = await readMarkdownFile(f); onChange(r.markdown); notify(`„${f.name}“ importiert`); }, setError);
  };
  // Aufgaben der Spec als Anforderung mit Abnahmekriterien (daraus lassen sich Tickets anlegen, z. B. in Redmine)
  const toRequirement = () => void attempt(async () => {
    await api.query("save_requirement", { fileId, nodeId: node.id, title: specTitle(md) ?? node.name, story: "", criteria: tasks.map((t) => ({ text: t.text.slice(0, 1000), done: t.done })) });
    setReqKey((k) => k + 1);
    notify("Anforderung aus den Aufgaben angelegt");
  }, setError);
  return (
    <section className="spec-section">
      <div className="spec-actions">
        {onOpen && <Button size="small" icon={<DocumentTextRegular />} onClick={onOpen}>Bearbeiten</Button>}
        {onChange && <Button size="small" appearance="subtle" icon={<ArrowUploadRegular />} onClick={() => void importFile()}>.md importieren</Button>}
        <Tooltip content="Als Markdown-Datei herunterladen" relationship="label"><Button size="small" appearance="subtle" icon={<ArrowDownloadRegular />} onClick={() => downloadMarkdown(node.name, md)} /></Tooltip>
      </div>
      {error && <p className="hint error" role="alert">{error}</p>}
      {outline.length > 0 && (
        <div className="spec-outline">
          <div className="muted small">Gliederung</div>
          {outline.map((h, i) => <div key={i} className="truncate" style={{ paddingLeft: (h.level - 1) * 10 }}>{h.text}</div>)}
        </div>
      )}
      {tasks.length > 0 && <div className="muted small">Aufgaben: {tasks.filter((t) => t.done).length} von {tasks.length} erledigt</div>}
      <div className="spec-refs">
        <div className="muted small">Verweise{refs.length ? ` · ${refs.length}` : ""}</div>
        {refs.length === 0 && <p className="hint">Im Editor mit „@“ Frames und Komponenten verlinken; ein Klick auf den Verweis springt hin.</p>}
        {refs.map((r) => {
          const t = doc.nodes[r.id];
          return (
            <button key={r.id} type="button" className={`spec-ref-row${t ? "" : " missing"}`} disabled={!t} onClick={() => onJump(r.id)} title={t ? `Zu „${t.name}“ springen` : "Ebene nicht gefunden"}>
              <LinkRegular /><span className="truncate">{t?.name ?? r.label}</span>{!t && <Badge size="small" appearance="tint" color="warning">fehlt</Badge>}
            </button>
          );
        })}
      </div>
      {canWrite && tasks.length > 0 && <Button size="small" appearance="subtle" onClick={toRequirement}>Aufgaben als Anforderung übernehmen</Button>}
      <RequirementsSection key={`spec-req-${node.id}`} fileId={fileId} nodeId={node.id} name={node.name} canWrite={canWrite} canDevelop={canDevelop} refreshKey={reqKey} setError={setError} />
    </section>
  );
}
