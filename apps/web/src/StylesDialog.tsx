/**
 * Stile der Datei verwalten (Farb-, Text-, Effekt- und Rasterstile): links die Arten, in der Mitte die Liste als
 * Ordnerbaum (Ordner über „/“ im Namen, auf-/zuklappen, Ziehen zum Sortieren und in Ordner, Ordner umbenennen),
 * rechts der gewählte Stil. Änderungen gehen sofort ins Live-Dokument; verknüpfte Ebenen ziehen nach.
 * `StyleEditor` bearbeitet einen Stil auch im Popover am Feld (Inspektor).
 */
import { useEffect, useMemo, useState } from "react";
import { resolveVariableValue, styleUses, type Color, type LayoutGrid, type MoqliDocument, type Style, type TextStyle } from "@moqli/model";
import { Button, Input, Select, Textarea, ToggleButton } from "@fluentui/react-components";
import { AddRegular, ChevronDown12Regular, ChevronRight12Regular, DeleteRegular, FolderRegular, TextCaseLowercaseRegular, TextCaseTitleRegular, TextCaseUppercaseRegular, TextStrikethroughRegular, TextUnderlineRegular } from "@fluentui/react-icons";
import { newId } from "./editing.ts";
import { EffectList, PaintList } from "./PaintEditor.tsx";
import { LayoutGridsEditor } from "./LayoutSection.tsx";
import { LineHeightField, NumField, StyleSwatch, type ColorVariable } from "./PropertiesEditor.tsx";
import { askText, confirmAction, EditHint, Modal } from "./ui.tsx";
import { openContextMenu } from "./ContextMenu.tsx";
import { FontPicker, LetterSpacingField } from "./FontPicker.tsx";
import { bestStyle } from "./fontpick.ts";
import { flattenTree, folderOf, moveInStyleTree, renameStyleFolder, stepStyle, styleTree, ungroupStyleFolder, type StyleDrag, type StyleDrop, type StyleTreeItem, type StyleWrite } from "./styletree.ts";

/** Schriftfamilien der Organisation für die Schriftwahl (wie im Inspektor) */
type Families = { family: string; local?: boolean; styles: { style: string; weight: number; italic: boolean }[] }[];
export interface FontChoice { families?: Families | undefined; fileFamilies?: string[] | undefined; loadFontPreview?: ((family: string) => Promise<void>) | undefined }

export type { StyleWrite };

const TYPES: [Style["type"], string][] = [["paint", "Farben"], ["text", "Text"], ["effect", "Effekte"], ["grid", "Raster"]];
const DEFAULTS: Record<Style["type"], Partial<Style>> = {
  paint: { paints: [{ type: "solid", color: { r: 0.2, g: 0.4, b: 0.9, a: 1 }, opacity: 1, visible: true, blendMode: "normal" }] },
  text: { text: { fontFamily: "Inter", fontStyle: "Regular", fontWeight: 400, fontSize: 16, lineHeight: { value: 0, unit: "auto" }, letterSpacing: { value: 0, unit: "px" } } },
  effect: { effects: [{ type: "drop-shadow", color: { r: 0, g: 0, b: 0, a: 0.25 }, offset: { x: 0, y: 4 }, radius: 8, spread: 0, visible: true, blendMode: "normal" }] },
  grid: { grids: [{ pattern: "columns", visible: true, color: { r: 1, g: 0, b: 0, a: 0.1 }, count: 12, size: 0, gutter: 20, offset: 20, alignment: "stretch" } satisfies LayoutGrid] },
};

/** Farbvariablen der Datei (für Farben in Stilen) */
export function useColorVariables(doc: MoqliDocument): ColorVariable[] {
  return useMemo<ColorVariable[]>(() => Object.values(doc.variables).filter((v) => v.type === "color").flatMap((v) => {
    const c = resolveVariableValue(doc, v.id);
    return c && typeof c === "object" && "r" in c ? [{ id: v.id, name: `${doc.variableCollections[v.collectionId]?.name ?? "?"} / ${v.name}`, color: c as Color }] : [];
  }).sort((a, b) => a.name.localeCompare(b.name)), [doc]);
}

/** zugeklappte Ordner je Stilart – bleiben beim Schließen des Dialogs erhalten */
const closedFolders = new Map<Style["type"], Set<string>>();

/** Stil vor dem Löschen bestätigen lassen, wenn Ebenen ihn verwenden */
export async function confirmRemoveStyle(doc: MoqliDocument, s: Style): Promise<boolean> {
  const uses = styleUses(doc, s.id).length;
  return uses === 0 || confirmAction({ title: `„${s.name}“ löschen?`, body: `${uses} Ebenen verwenden diesen Stil. Sie behalten ihre aktuellen Werte, die Verknüpfung geht verloren.`, confirm: "Löschen", danger: true });
}

export function StylesDialog({ doc, editable, open, onClose, onWrite, focus, onStartEdit, fontFamilies, fileFamilies, loadFontPreview }: {
  /** Schriftwahl statt Freitext (sobald die Familien geladen sind) */ fontFamilies?: Families | undefined; fileFamilies?: string[] | undefined; loadFontPreview?: ((family: string) => Promise<void>) | undefined;
  /** Bearbeiten einschalten (wenn erlaubt) */ onStartEdit?: (() => void) | undefined;
  doc: MoqliDocument; editable: boolean; open: boolean; onClose(): void; onWrite(w: StyleWrite): void; focus?: string;
}) {
  const colorVariables = useColorVariables(doc);
  const all = useMemo(() => Object.values(doc.styles ?? {}), [doc.styles]);
  const [type, setType] = useState<Style["type"]>("paint");
  const [filter, setFilter] = useState("");
  const [sel, setSel] = useState<string>();
  const [closed, setClosedState] = useState<Set<string>>(() => closedFolders.get("paint") ?? new Set());
  const [drag, setDrag] = useState<StyleDrag>();
  const [over, setOver] = useState<{ key: string; where: "before" | "after" | "into" }>();
  const [renaming, setRenaming] = useState<string>();
  useEffect(() => { setClosedState(closedFolders.get(type) ?? new Set()); }, [type]);
  const setClosed = (f: (s: Set<string>) => Set<string>) => setClosedState((s) => { const n = f(s); closedFolders.set(type, n); return n; });
  useEffect(() => {
    if (!open || !focus || !doc.styles?.[focus]) return;
    const s = doc.styles[focus]!;
    setType(s.type); setSel(focus);
    // Ordner des Stils aufklappen
    const f = folderOf(s.name);
    if (f) setClosedState(() => { const n = new Set([...(closedFolders.get(s.type) ?? [])].filter((p) => !(f === p || f.startsWith(`${p}/`)))); closedFolders.set(s.type, n); return n; });
  }, [open, focus]); // eslint-disable-line react-hooks/exhaustive-deps
  const ofType = useMemo(() => all.filter((s) => s.type === type), [all, type]);
  const q = filter.trim().toLowerCase();
  const rows = useMemo(() => flattenTree(styleTree(q ? ofType.filter((s) => s.name.toLowerCase().includes(q)) : ofType), closed, !!q), [ofType, q, closed]);
  const cur = sel ? doc.styles?.[sel] : undefined;

  const add = (folder = cur ? folderOf(cur.name) : "") => {
    const id = `st:${newId()}`;
    const n = ofType.length + 1;
    const name = `${folder || TYPES.find((t) => t[0] === type)![1]}/Stil ${n}`;
    // hinter den gewählten Stil bzw. ans Ende des Ordners
    const base = { id, name, type, ...DEFAULTS[type] } as Style;
    const placed = moveInStyleTree([...ofType, base], { style: id }, cur ? { parent: folderOf(name), after: cur.id } : { parent: folderOf(name) });
    onWrite({ ...placed, [id]: placed[id] ?? base });
    setSel(id);
  };
  const remove = async (s: Style) => {
    if (!(await confirmRemoveStyle(doc, s))) return;
    onWrite({ [s.id]: undefined });
    setSel(undefined);
  };
  const write = (s: Style) => onWrite({ [s.id]: s });
  const apply = (w: StyleWrite) => { if (Object.keys(w).length) onWrite(w); };
  const renameFolder = async (path: string, name?: string) => {
    const v = name ?? await askText({ title: "Ordner umbenennen", label: "Name (mit „/“ in einen anderen Ordner)", value: path.split("/").pop() ?? path, confirm: "Umbenennen" });
    if (v === undefined || !v.trim()) return;
    apply(renameStyleFolder(ofType, path, v));
  };
  const toFolder = async (s: Style) => {
    const v = await askText({ title: "Neuer Ordner", label: "Name des Ordners", value: "", confirm: "Verschieben" });
    if (!v?.trim()) return;
    const parent = [folderOf(s.name), v.trim()].filter(Boolean).join("/");
    apply(moveInStyleTree(ofType, { style: s.id }, { parent }));
  };

  /** Zielbestimmung beim Ziehen: obere/untere Hälfte eines Stils, bei Ordnern oberes Viertel = davor, sonst hinein */
  const dropAt = (it: StyleTreeItem, parent: string, e: React.DragEvent): { key: string; where: "before" | "after" | "into"; drop: StyleDrop } => {
    const r = e.currentTarget.getBoundingClientRect(), y = (e.clientY - r.top) / r.height;
    if (it.kind === "style") return y < 0.5 ? { key: it.style.id, where: "before", drop: { parent, before: it.style.id } } : { key: it.style.id, where: "after", drop: { parent, after: it.style.id } };
    const first = firstStyle(it);
    return y < 0.25 && first ? { key: it.path, where: "before", drop: { parent, before: first } } : { key: it.path, where: "into", drop: { parent: it.path } };
  };

  return (
    open ? <Modal title="Stile" onClose={onClose} wide>
            <div className="variables styles-dialog">
              <nav className="var-collections" aria-label="Stilarten">
                {TYPES.map(([t, label]) => (
                  <button key={t} type="button" className={t === type ? "on" : ""} onClick={() => { setType(t); setSel(undefined); }}>
                    {label} <small className="muted">{all.filter((s) => s.type === t).length}</small>
                  </button>
                ))}
              </nav>
              <div className="style-list">
                <div className="row">
                  <Input size="small" placeholder="Filtern …" value={filter} onChange={(_, d) => setFilter(d.value)} aria-label="Stile filtern" />
                  {editable && <Button size="small" icon={<AddRegular />} onClick={() => add()}>Stil</Button>}
                </div>
                <ul role="tree" aria-label="Stile" className="style-tree"
                  onKeyDown={(e) => {
                    // ⌥↑/⌥↓ verschiebt den gewählten Stil im Ordner
                    if (!editable || !sel || !e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
                    e.preventDefault();
                    apply(stepStyle(ofType, sel, e.key === "ArrowUp" ? -1 : 1));
                  }}
                  onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as globalThis.Node | null)) setOver(undefined); }}>
                  {rows.map(({ item: it, depth, parent }) => {
                    const key = it.kind === "folder" ? `f:${it.path}` : it.style.id;
                    const mark = over && over.key === (it.kind === "folder" ? it.path : it.style.id) ? ` drop-${over.where}` : "";
                    const dnd = editable && !q ? {
                      draggable: renaming !== (it.kind === "folder" ? it.path : undefined),
                      onDragStart: (e: React.DragEvent) => { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", it.kind === "folder" ? it.path : it.style.name); setDrag(it.kind === "folder" ? { folder: it.path } : { style: it.style.id }); },
                      onDragEnd: () => { setDrag(undefined); setOver(undefined); },
                      onDragOver: (e: React.DragEvent) => {
                        if (!drag) return;
                        e.preventDefault(); e.dataTransfer.dropEffect = "move";
                        const d = dropAt(it, parent, e);
                        if (over?.key !== d.key || over.where !== d.where) setOver({ key: d.key, where: d.where });
                      },
                      onDrop: (e: React.DragEvent) => {
                        if (!drag) return;
                        e.preventDefault();
                        const d = dropAt(it, parent, e);
                        setDrag(undefined); setOver(undefined);
                        apply(moveInStyleTree(ofType, drag, d.drop));
                        if (d.where === "into") setClosed((s) => { const n = new Set(s); n.delete(d.key); return n; });
                      },
                    } : {};
                    if (it.kind === "folder") {
                      const isOpen = !!q || !closed.has(it.path);
                      const toggle = () => setClosed((s) => { const n = new Set(s); if (n.has(it.path)) n.delete(it.path); else n.add(it.path); return n; });
                      return (
                        <li key={key} role="treeitem" aria-expanded={isOpen} className={`style-folder${mark}`} style={{ paddingLeft: 6 + depth * 14 }} {...dnd}
                          onClick={toggle} onDoubleClick={(e) => { if (editable) { e.stopPropagation(); setRenaming(it.path); } }}
                          onContextMenu={(e) => editable && openContextMenu(e, [
                            { header: it.path },
                            { label: "Umbenennen …", onClick: () => setRenaming(it.path) },
                            { label: "Neuer Stil in diesem Ordner", onClick: () => add(it.path) },
                            { label: "Ordner auflösen", onClick: () => apply(ungroupStyleFolder(ofType, it.path)) },
                          ])}>
                          {isOpen ? <ChevronDown12Regular /> : <ChevronRight12Regular />}<FolderRegular />
                          {renaming === it.path
                            ? <FolderName value={it.name} onDone={(v) => { setRenaming(undefined); if (v !== undefined && v.trim() && v.trim() !== it.name) void renameFolder(it.path, v); }} />
                            : <span>{it.name}</span>}
                          <small className="muted">{it.count}</small>
                        </li>
                      );
                    }
                    const s = it.style;
                    return (
                      <li key={key} role="treeitem" aria-selected={s.id === sel} className={`${s.id === sel ? "on" : ""}${mark}`} style={{ paddingLeft: 6 + depth * 14 + (depth ? 12 : 0) }} {...dnd}
                        title={s.name} onClick={() => setSel(s.id)}
                        onContextMenu={(e) => { setSel(s.id); if (editable) openContextMenu(e, [
                          { header: s.name },
                          { label: "In neuen Ordner …", onClick: () => void toFolder(s) },
                          folderOf(s.name) ? { label: "Aus dem Ordner nehmen", onClick: () => apply(moveInStyleTree(ofType, { style: s.id }, { parent: folderOf(folderOf(s.name)) })) } : null,
                          "-",
                          { label: "Löschen", danger: true, onClick: () => void remove(s) },
                        ]); }}>
                        <StyleSwatch style={s} /><span>{it.label}</span>
                        {s.type === "text" && s.text && <small className="muted">{s.text.fontFamily} {s.text.fontStyle} · {s.text.fontSize}</small>}
                      </li>
                    );
                  })}
                  {!rows.length && <li className="muted">Keine Stile.</li>}
                </ul>
                {editable && rows.length > 0 && !q && <p className="hint">Ziehen sortiert und verschiebt in Ordner, Doppelklick auf einen Ordner benennt ihn um.</p>}
              </div>
              <div className="style-detail">
                {cur
                  ? <StyleEditor key={cur.id} doc={doc} style={cur} editable={editable} onChange={write} onRemove={() => void remove(cur)} colorVariables={colorVariables} fonts={{ families: fontFamilies, fileFamilies, loadFontPreview }} />
                  : <p className="hint">{editable ? "Stil wählen oder anlegen. In der Ebene: „Stil …“ › „Neuer Stil aus dieser Ebene“." : "Stil wählen."}</p>}
              </div>
            </div>
            {!editable && <EditHint onStartEdit={onStartEdit} />}
    </Modal> : null
  );
}

const firstStyle = (f: StyleTreeItem): string | undefined => (f.kind === "style" ? f.style.id : f.children.reduce<string | undefined>((a, c) => a ?? firstStyle(c), undefined));

function FolderName({ value, onDone }: { value: string; onDone(v: string | undefined): void }) {
  const [text, setText] = useState(value);
  return (
    <Input size="small" autoFocus value={text} aria-label="Ordnername" onClick={(e) => e.stopPropagation()} onChange={(_, d) => setText(d.value)}
      onBlur={() => onDone(text)} onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") onDone(text); if (e.key === "Escape") onDone(undefined); }} />
  );
}

/** Werte eines Stils bearbeiten – im Stil-Dialog und im Popover am Feld (`compact`: ohne Name, Beschreibung, Löschen) */
export function StyleEditor({ doc, style: s, editable, onChange, onRemove, colorVariables, fonts, compact }: { doc: MoqliDocument; style: Style; editable: boolean; onChange(s: Style): void; onRemove?: (() => void) | undefined; colorVariables?: ColorVariable[]; fonts?: FontChoice; compact?: boolean }) {
  const uses = useMemo(() => styleUses(doc, s.id).length, [doc, s.id]);
  return (
    <fieldset disabled={!editable} className="style-editor">
      {!compact && <TextField label="Name" value={s.name} onCommit={(name) => name && onChange({ ...s, name })} />}
      {!compact && <TextField label="Beschreibung" value={s.description ?? ""} multiline onCommit={(d) => { const { description: _d, ...rest } = s; onChange(d ? { ...rest, description: d } : rest); }} />}
      <p className="hint">{uses === 1 ? "1 Ebene verwendet diesen Stil." : `${uses} Ebenen verwenden diesen Stil.`}{compact && uses > 1 ? " Änderungen gelten für alle." : ""}</p>
      {s.type === "paint" && <PaintList label="Farbe" paints={s.paints ?? []} variables={colorVariables} onChange={(paints) => onChange({ ...s, paints })} />}
      {s.type === "effect" && <EffectList effects={s.effects ?? []} onChange={(effects) => onChange({ ...s, effects })} />}
      {s.type === "grid" && <LayoutGridsEditor grids={s.grids ?? []} onChange={(grids) => onChange({ ...s, grids })} />}
      {s.type === "text" && s.text && <TextStyleFields t={s.text} paragraphSpacing={s.paragraphSpacing} fonts={editable ? fonts : undefined}
        onChange={(text) => onChange({ ...s, text })} onParagraphSpacing={(paragraphSpacing) => onChange({ ...s, paragraphSpacing })} />}
      {editable && onRemove && !compact && <Button size="small" appearance="subtle" icon={<DeleteRegular />} onClick={onRemove}>Stil löschen</Button>}
    </fieldset>
  );
}

function TextStyleFields({ t, onChange, fonts, paragraphSpacing, onParagraphSpacing }: { t: TextStyle; onChange(t: TextStyle): void; fonts?: FontChoice | undefined; paragraphSpacing: number | undefined; onParagraphSpacing(v: number): void }) {
  const families = fonts?.families;
  const fam = families?.find((f) => f.family.toLowerCase() === t.fontFamily.toLowerCase());
  const set = (p: Partial<TextStyle>) => {
    const next = { ...t, ...p };
    for (const k of Object.keys(p) as (keyof TextStyle)[]) if (p[k] === undefined) delete next[k];
    onChange(next);
  };
  return (
    <>
      <div className="grid2 text-props">
        {families
          ? <label className="numfield wide"><span>Schrift</span>
              <FontPicker value={fam?.family ?? t.fontFamily} families={families} inFile={fonts.fileFamilies} loadPreview={fonts.loadFontPreview} onCommit={(family) => {
                const f = families.find((x) => x.family === family);
                const best = f && bestStyle(f.styles, t.fontWeight ?? weightOf(t.fontStyle), /italic/i.test(t.fontStyle));
                onChange({ ...t, fontFamily: family, ...(best ? { fontStyle: best.style, fontWeight: best.weight } : {}) });
              }} />
            </label>
          : <TextField label="Schrift" value={t.fontFamily} onCommit={(fontFamily) => fontFamily && onChange({ ...t, fontFamily })} />}
        {fam
          ? <label className="numfield wide"><span>Schnitt</span>
              <Select size="small" value={t.fontStyle} aria-label="Schnitt" onChange={(_, d) => { const x = fam.styles.find((y) => y.style === d.value); onChange({ ...t, fontStyle: d.value, fontWeight: x?.weight ?? weightOf(d.value) }); }}>
                {!fam.styles.some((x) => x.style === t.fontStyle) && <option value={t.fontStyle}>{t.fontStyle}</option>}
                {fam.styles.map((x) => <option key={x.style} value={x.style}>{x.style}</option>)}
              </Select>
            </label>
          : <TextField label="Schnitt" value={t.fontStyle} onCommit={(fontStyle) => fontStyle && onChange({ ...t, fontStyle, fontWeight: weightOf(fontStyle) })} />}
        <NumField label="Größe" value={t.fontSize} min={1} max={1000} onCommit={(fontSize) => onChange({ ...t, fontSize })} />
        <LineHeightField value={t.lineHeight} onCommit={(lineHeight) => onChange({ ...t, lineHeight })} />
        <LetterSpacingField value={t.letterSpacing} fontSize={t.fontSize} onCommit={(letterSpacing) => onChange({ ...t, letterSpacing })} />
        <NumField label="Absatz" value={paragraphSpacing ?? 0} min={0} max={1000} onCommit={onParagraphSpacing} />
      </div>
      <div className="row" role="group" aria-label="Schreibung und Dekoration">
        {([["upper", "GROSSBUCHSTABEN", <TextCaseUppercaseRegular key="i" />], ["lower", "kleinbuchstaben", <TextCaseLowercaseRegular key="i" />], ["title", "Wortanfänge Groß", <TextCaseTitleRegular key="i" />]] as const).map(([c, label, icon]) => (
          <ToggleButton key={c} size="small" appearance="subtle" icon={icon} aria-label={label} title={label} checked={t.textCase === c} onClick={() => set({ textCase: t.textCase === c ? undefined : c })} />
        ))}
        <span className="sep" />
        {([["underline", "Unterstrichen", <TextUnderlineRegular key="i" />], ["strikethrough", "Durchgestrichen", <TextStrikethroughRegular key="i" />]] as const).map(([d, label, icon]) => (
          <ToggleButton key={d} size="small" appearance="subtle" icon={icon} aria-label={label} title={label} checked={t.textDecoration === d} onClick={() => set({ textDecoration: t.textDecoration === d ? undefined : d })} />
        ))}
      </div>
    </>
  );
}

const WEIGHTS: [RegExp, number][] = [[/thin|hairline/i, 100], [/extra ?light|ultra ?light/i, 200], [/light/i, 300], [/medium/i, 500], [/semi ?bold|demi ?bold/i, 600], [/extra ?bold|ultra ?bold/i, 800], [/black|heavy/i, 900], [/bold/i, 700]];
const weightOf = (style: string) => WEIGHTS.find(([re]) => re.test(style))?.[1] ?? 400;

function TextField({ label, value, onCommit, multiline }: { label: string; value: string; onCommit(v: string): void; multiline?: boolean }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const commit = () => { const v = text.trim(); if (v !== value) onCommit(v); };
  return (
    <label className="numfield wide"><span>{label}</span>
      {multiline
        ? <Textarea size="small" value={text} aria-label={label} onChange={(_, d) => setText(d.value)} onBlur={commit} />
        : <Input size="small" value={text} aria-label={label} onChange={(_, d) => setText(d.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") commit(); if (e.key === "Escape") setText(value); }} />}
    </label>
  );
}

/** Stil im Popover am Feld (Inspektor): nur Werte, Änderungen gehen an den Stil und damit an alle Ebenen */
export function StyleFieldEditor({ doc, id, onWrite, fonts }: { doc: MoqliDocument; id: string; onWrite(w: StyleWrite): void; fonts?: FontChoice }) {
  const colorVariables = useColorVariables(doc);
  const s = doc.styles?.[id];
  if (!s) return <p className="hint">Stil fehlt in dieser Datei.</p>;
  return <StyleEditor doc={doc} style={s} editable compact onChange={(x) => onWrite({ [x.id]: x })} colorVariables={colorVariables} {...(fonts ? { fonts } : {})} />;
}
