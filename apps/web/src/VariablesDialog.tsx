/**
 * Variablen als eigene Vollbildansicht (wie Figmas Variablen-Fenster): Collections und Gruppenbaum links, Tabelle mit
 * Modes als Spalten, Suche über alle Collections. Farben, Zahlen, Texte, Wahrheitswerte, Timing (ms) und Easing
 * (Kurve); Aliase über das Bindungs-Popover, berechnete Werte (Formel mit „=“, z. B. `= {Abstand/Basis} * 2`).
 *
 * Bedienung wie in Figma: „Variable anlegen“ legt bei Bedarf die Collection an; Zeilen per Klick, ⇧-Klick (Bereich)
 * und ⌘-Klick wählen; Ziehen sortiert Variablen (auch in andere Gruppen) und Modes; Kontextmenü auf Zeilen, Gruppen
 * und Modes; Doppelklick benennt um; Entf löscht, ⌘D dupliziert, ⌘Z nimmt zurück, Esc schließt.
 * Erweiterte Collections (Marken) zeigen die Variablen ihrer Eltern; geänderte Werte werden Überschreibungen.
 * Logik (Gruppen, Sortieren, Duplizieren, Auswahl, Suche) steht in varview.ts.
 */
import "./varview.css";
import { ColorPicker } from "./ColorPicker.tsx";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactElement, type DragEvent, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from "react";
import {
  createsCycle, formatExpr, isExprValue, parseExpr, valueText, type ProtoValue, collectionFamily, extendCollection, extensionsOf, isOverridden, modeValue, rootCollectionId, setVariableOverride, syncExtensionModes,
  variableOverrideCount, resolveVariableValue, SCOPES_BY_TYPE, suggestCodeSyntax, variableUses, compareByPosition, libraryPageId, variableGroups, isFigmaLibraryCopy,
  EASING_CURVES, easingCurve, isBezier, parseEasing, type Bezier, type VariableScope, type Color, type MoqliDocument, type Variable, type VariableCollection,
} from "@moqli/model";
import { Button, Checkbox, Input, Menu, MenuItem, MenuList, MenuPopover, MenuTrigger } from "@fluentui/react-components";
import { AddRegular, ArrowImportRegular, BracesVariableRegular, ChevronDownRegular, ChevronRightRegular, DeleteRegular, DismissRegular, FolderRegular, LinkDismissRegular, ReOrderDotsVerticalRegular, SearchRegular } from "@fluentui/react-icons";
import { importTokens } from "@moqli/io-code";
import { colorToHex, hexToColor, newId } from "./editing.ts";
import { confirmAction, EditHint, notify } from "./ui.tsx";
import { openContextMenu, type MenuEntry } from "./ContextMenu.tsx";
import { BindPicker } from "./BindPopover.tsx";
import { bindVariables, type BindKind, type BindVariable } from "./bindpick.ts";
import {
  TYPE_LABEL, TYPE_ORDER, DEFAULT_VALUE, clickSelect, collectionVariables, createVariable, duplicateGroup, duplicateMode, duplicateVariables, groupOf, groupSelection, leafOf, moveToGroup, moveVariables,
  aliasCreatesCycle, renameGroup, reorderModes, searchVariables, uniqueName, variablesInGroup, type Selection,
} from "./varview.ts";

export interface VariableWrite {
  variables?: Record<string, Variable | undefined>;
  collections?: Record<string, VariableCollection | undefined>;
}

const isAlias = (v: unknown): v is { alias: string } => !!v && typeof v === "object" && "alias" in v;
const isColor = (v: unknown): v is Color => !!v && typeof v === "object" && "r" in v;
/** Hex mit Deckkraft (#rrggbbaa), wenn nicht voll deckend */
const hexWithAlpha = (c: Color) => (c.a < 1 ? `${colorToHex(c)}${Math.round(Math.max(0, Math.min(1, c.a)) * 255).toString(16).padStart(2, "0")}` : colorToHex(c));
/** Farbfeld; halbtransparente Farben über einem Schachbrett */
const Swatch = ({ c }: { c: Color }) => <span className={`swatch${c.a < 1 ? " alpha" : ""}`} style={{ "--swatch": `rgba(${Math.round(c.r * 255)}, ${Math.round(c.g * 255)}, ${Math.round(c.b * 255)}, ${c.a})` } as CSSProperties} />;
const isMod = (e: { metaKey: boolean; ctrlKey: boolean }) => e.metaKey || e.ctrlKey;
const isTyping = (t: EventTarget | null) => t instanceof Element && !!t.closest("input:not([type=checkbox]):not([type=color]), textarea, select, [contenteditable]");
const DRAG_VARS = "application/x-moqli-variables", DRAG_MODE = "application/x-moqli-mode", DRAG_GROUP = "application/x-moqli-group";

type Props = {
  doc: MoqliDocument; editable: boolean; open: boolean; onClose(): void; onWrite(w: VariableWrite): void;
  /** Bearbeiten einschalten (wenn erlaubt) */ onStartEdit?: () => void;
  /** ⌘Z / ⇧⌘Z in der Ansicht */ onUndo?: (redo: boolean) => void;
};

export function VariablesDialog(props: Props) {
  return props.open ? <VariablesView {...props} /> : null;
}

/** Ziel beim Ziehen: vor einer Zeile bzw. ans Ende einer Gruppe */
type DropAt = { beforeId: string | null; group: string; row?: string; after?: boolean } | undefined;

function VariablesView({ doc, editable, onClose, onWrite, onStartEdit, onUndo }: Props) {
  /** Name einer eingebundenen Bibliothek (Seite „Bibliothek: …“ der Kopien) */
  const libraryName = (ref: NonNullable<VariableCollection["library"]>) => ref.name ?? (doc.nodes[libraryPageId(ref.id)]?.name.replace(/^Bibliothek: /, "") || "Bibliothek");
  // Erweiterungen eingerückt unter ihren Eltern
  const collections = useMemo(() => {
    const all = Object.values(doc.variableCollections);
    const out: { c: VariableCollection; depth: number }[] = [];
    const add = (c: VariableCollection, depth: number) => { if (out.some((x) => x.c.id === c.id) || depth > 8) return; out.push({ c, depth }); for (const e of extensionsOf(doc, c.id)) add(e, depth + 1); };
    // eigene Collections zuerst, dann je eingebundener Bibliothek, zuletzt Kopien aus Figma-Bibliotheken (leere ausgeblendet)
    const roots = all.filter((x) => !x.extends || !doc.variableCollections[x.extends]).sort(compareByPosition);
    const section = (c: VariableCollection) => (c.library ? `lib:${libraryName(c.library)}` : isFigmaLibraryCopy(doc, c.id) ? "copy" : "");
    const sections = [...new Set(["", ...roots.map(section).filter((k) => k.startsWith("lib:")).sort(), "copy"])];
    const used = new Set(Object.values(doc.variables).map((v) => v.collectionId));
    for (const k of sections) for (const c of roots) if (section(c) === k && (k !== "copy" || used.has(c.id))) add(c, 0);
    return out.map((x) => ({ ...x, section: section(doc.variableCollections[rootCollectionId(doc, x.c.id)] ?? x.c) }));
    // an `doc` statt `doc.nodes`: die Knotentabelle des Live-Spiegels behält über Änderungen ihre Identität
  }, [doc.variableCollections, doc.variables, doc]); // eslint-disable-line react-hooks/exhaustive-deps
  const [colId, setColId] = useState<string>();
  const [query, setQuery] = useState("");
  /** gewählte Gruppe (Pfad, z. B. „Colors/Alpha“); "" = alle */
  const [group, setGroup] = useState("");
  /** aufgeklappte Variable (Details: Beschreibung, Scopes, Code-Syntax, Veraltet) */
  const [open1, setOpen1] = useState<string>();
  const [sel, setSel] = useState<Selection>({ ids: [] });
  /** Gruppe bzw. Variable, die gerade inline umbenannt wird */
  const [renaming, setRenaming] = useState<{ kind: "group" | "group-row" | "var" | "collection" | "mode"; id: string }>();
  const [dropAt, setDropAt] = useState<DropAt>();
  const [modeDrop, setModeDrop] = useState<string | null>();
  const [groupDrop, setGroupDrop] = useState<string>();
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const rootRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => { if (!colId || !doc.variableCollections[colId]) setColId(collections[0]?.c.id); }, [collections, colId, doc.variableCollections]);
  useEffect(() => { setGroup(""); setSel({ ids: [] }); }, [colId]);
  useEffect(() => { rootRef.current?.focus({ preventScroll: true }); }, []);
  // gelöschte Variablen aus der Auswahl nehmen
  useEffect(() => { if (sel.ids.some((id) => !doc.variables[id])) setSel((s) => ({ ...s, ids: s.ids.filter((id) => doc.variables[id]) })); }, [doc.variables, sel.ids]);

  const col = colId ? doc.variableCollections[colId] : undefined;
  const ext = !!col?.extends && !!doc.variableCollections[col.extends];
  /** Kopie aus einer Figma-Bibliothek: nur ansehen (die Werte gehören der Quelle) */
  const copy = !!col && isFigmaLibraryCopy(doc, rootCollectionId(doc, col.id));
  /** Collection aus einer eingebundenen Bibliothek (Erweiterungen davon sind eigene) */
  const fromLibrary = col?.library;
  const canEdit = editable && !copy && !fromLibrary;
  /** Collection, deren Variablen die Tabelle zeigt (bei Erweiterungen die oberste) */
  const varsOf = col ? rootCollectionId(doc, col.id) : undefined;
  const allVars = useMemo(() => (varsOf ? collectionVariables(doc, varsOf) : []), [doc.variables, varsOf]); // eslint-disable-line react-hooks/exhaustive-deps
  const groups = useMemo(() => variableGroups(allVars), [allVars]);
  const vars = useMemo(() => variablesInGroup(allVars, group), [allVars, group]);
  const searching = query.trim().length > 0;
  const results = useMemo(() => (searching ? searchVariables(doc, query, collections.filter((x) => !x.c.extends).map((x) => x.c.id)) : []), [searching, doc, query, collections]);
  const countOf = (c: VariableCollection) => (c.extends ? `${variableOverrideCount(c)} überschrieben` : String(Object.values(doc.variables).filter((v) => v.collectionId === c.id).length));
  /** Alias-Kandidaten je Typ (fürs Popover, einmal je Änderung der Variablen) */
  const candidates = useMemo(() => {
    const m = new Map<BindKind, BindVariable[]>();
    return (kind: BindKind) => { if (!m.has(kind)) m.set(kind, bindVariables(doc, kind)); return m.get(kind)!; };
  }, [doc.variables, doc.variableCollections]); // eslint-disable-line react-hooks/exhaustive-deps
  const empty = Object.keys(doc.variables).length === 0 && !collections.some((x) => !x.c.library);

  // ---- Schreiben ----

  /** Collections schreiben und ihre Erweiterungen (auch tiefer) an geänderte Modes angleichen */
  const writeCollections = (cols: Record<string, VariableCollection>, variables?: Record<string, Variable>) => {
    const out: Record<string, VariableCollection> = { ...cols };
    const queue = Object.values(cols);
    for (let i = 0; i < queue.length && i < 64; i++) {
      for (const e of extensionsOf(doc, queue[i]!.id)) { const synced = syncExtensionModes(queue[i]!, out[e.id] ?? e, () => `vm:${newId()}`); out[e.id] = synced; queue.push(synced); }
    }
    onWrite({ collections: out, ...(variables ? { variables } : {}) });
  };
  const writeVars = (variables: Record<string, Variable | undefined>) => { if (Object.keys(variables).length) onWrite({ variables }); };
  const writeVar = (v: Variable) => writeVars({ [v.id]: v });

  const extend = () => {
    if (!col) return;
    const id = `vc:${newId()}`;
    const n = extensionsOf(doc, col.id).length + 1;
    onWrite({ collections: { [id]: extendCollection(col, id, `${col.name} – Marke ${n}`, () => `vm:${newId()}`) } });
    setColId(id);
  };
  const removeCollection = async (c: VariableCollection) => {
    const family = collectionFamily(doc, c.id);
    const own = Object.values(doc.variables).filter((v) => v.collectionId === c.id);
    const used = own.reduce((k, v) => { const u = variableUses(doc, v.id); return k + u.paints + u.numbers + u.aliases + u.styles; }, 0);
    const body = [
      own.length ? `${own.length} Variablen gehen verloren${used ? ` (${used} Verwendungen; gebundene Ebenen behalten ihren Wert)` : ""}.` : "",
      family.length > 1 ? `${family.length - 1} Erweiterung(en) werden mitgelöscht.` : "",
      c.extends ? "Ebenen, die einen Mode dieser Erweiterung zeigen, fallen auf den Standard zurück." : "",
    ].filter(Boolean).join(" ");
    if (!(await confirmAction({ title: `„${c.name}“ löschen?`, body: body || "Die Collection ist leer.", confirm: "Löschen", danger: true }))) return;
    onWrite({ collections: Object.fromEntries(family.map((id) => [id, undefined])), variables: Object.fromEntries(own.map((v) => [v.id, undefined])) });
  };
  const addCollection = () => {
    const id = `vc:${newId()}`, mode = `vm:${newId()}`;
    onWrite({ collections: { [id]: { id, name: uniqueName(collections.map((x) => x.c.name), `Collection ${collections.length + 1}`), modes: [{ id: mode, name: "Mode 1" }], defaultModeId: mode } } });
    setColId(id);
    setRenaming({ kind: "collection", id });
  };
  /** „Variable anlegen“: legt bei Bedarf die Collection an, wählt die neue Variable und benennt sie um */
  const addVariable = (type: Variable["type"]) => {
    const r = createVariable(doc, type, { collectionId: canEdit && !ext ? colId : undefined, group, newId });
    onWrite(r.write);
    setQuery("");
    if (r.collectionId !== colId) setColId(r.collectionId);
    setTimeout(() => { setSel({ ids: [r.id], anchor: r.id }); setRenaming({ kind: "var", id: r.id }); });
  };
  const removeVariables = async (ids: string[]) => {
    const list = ids.map((id) => doc.variables[id]).filter((v): v is Variable => !!v && !v.library);
    if (!list.length) return;
    const uses = list.reduce((k, v) => { const u = variableUses(doc, v.id); return { paints: k.paints + u.paints, numbers: k.numbers + u.numbers, aliases: k.aliases + u.aliases, styles: k.styles + u.styles }; }, { paints: 0, numbers: 0, aliases: 0, styles: 0 });
    const title = list.length === 1 ? `„${list[0]!.name}“ löschen?` : `${list.length} Variablen löschen?`;
    if (uses.paints + uses.aliases + uses.numbers + uses.styles > 0 && !(await confirmAction({ title, body: `Verwendet: ${uses.paints} × als Farbe, ${uses.numbers} × gebunden, ${uses.aliases} × als Alias oder in Ausdrücken${uses.styles ? ` und in ${uses.styles} Stil(en)` : ""}. Gebundene Ebenen und Stile behalten ihren aktuellen Wert, Aliase zeigen ins Leere. ⌘Z macht es rückgängig.`, confirm: "Löschen", danger: true }))) return;
    writeVars(Object.fromEntries(list.map((v) => [v.id, undefined])));
    setSel({ ids: [] });
  };
  const duplicate = (ids: string[]) => {
    const r = duplicateVariables(doc, ids, newId);
    writeVars(r.variables);
    if (r.created.length) setTimeout(() => setSel({ ids: r.created, anchor: r.created[0] }));
  };
  const setDeprecated = (ids: string[], on: boolean) => {
    const out: Record<string, Variable> = {};
    for (const id of ids) {
      const v = doc.variables[id];
      if (!v || !!v.deprecated === on) continue;
      const { deprecated: _d, ...rest } = v;
      out[id] = on ? { ...rest, deprecated: { since: new Date().toISOString().slice(0, 10) } } : rest;
    }
    writeVars(out);
  };
  const newGroupFromSelection = (ids: string[]) => {
    const r = groupSelection(doc, ids);
    if (!r.path) return;
    writeVars(r.variables);
    setGroup("");
    setTimeout(() => setRenaming({ kind: "group", id: r.path }));
  };
  const addMode = () => {
    if (!col) return;
    const id = `vm:${newId()}`;
    const from = col.defaultModeId ?? col.modes[0]?.id;
    const variables: Record<string, Variable> = {};
    // neuer Mode übernimmt die Werte des Standard-Modes
    for (const v of Object.values(doc.variables)) if (v.collectionId === col.id) variables[v.id] = { ...v, valuesByMode: { ...v.valuesByMode, [id]: from ? v.valuesByMode[from] : DEFAULT_VALUE[v.type] } };
    writeCollections({ [col.id]: { ...col, modes: [...col.modes, { id, name: uniqueName(col.modes.map((m) => m.name), `Mode ${col.modes.length + 1}`) }] } }, variables);
    setTimeout(() => setRenaming({ kind: "mode", id }));
  };
  const removeMode = async (c: VariableCollection, modeId: string) => {
    if (c.modes.length < 2) return;
    const m = c.modes.find((x) => x.id === modeId);
    if (!(await confirmAction({ title: `Mode „${m?.name}“ löschen?`, body: "Die Werte dieses Modes gehen verloren.", confirm: "Löschen", danger: true }))) return;
    const variables: Record<string, Variable> = {};
    for (const v of Object.values(doc.variables)) if (v.collectionId === c.id) { const { [modeId]: _x, ...rest } = v.valuesByMode; variables[v.id] = { ...v, valuesByMode: rest }; }
    const modes = c.modes.filter((x) => x.id !== modeId);
    writeCollections({ [c.id]: { ...c, modes, defaultModeId: c.defaultModeId === modeId ? modes[0]!.id : c.defaultModeId ?? modes[0]!.id } }, variables);
  };
  const removeGroup = async (cid: string, path: string) => {
    const ids = Object.values(doc.variables).filter((v) => v.collectionId === cid && v.name.startsWith(`${path}/`)).map((v) => v.id);
    if (!(await confirmAction({ title: `Gruppe „${leafOf(path)}“ löschen?`, body: `${ids.length} Variablen werden gelöscht. ⌘Z macht es rückgängig.`, confirm: "Löschen", danger: true }))) return;
    writeVars(Object.fromEntries(ids.map((id) => [id, undefined])));
    if (group === path || group.startsWith(`${path}/`)) setGroup("");
  };

  // ---- Auswahl, Tastatur, Kontextmenüs ----

  const visibleIds = (searching ? results.flatMap((r) => r.vars) : vars).map((v) => v.id);
  const onRowClick = (id: string, e: ReactMouseEvent) => setSel(clickSelect(sel, id, visibleIds, { shift: e.shiftKey, toggle: isMod(e) }));
  const editableVar = (v: Variable | undefined) => !!v && editable && !v.library && !isFigmaLibraryCopy(doc, v.collectionId) && !doc.variableCollections[v.collectionId]?.library;

  const groupMenu = (cid: string, path: string): MenuEntry[] => [
    { label: "Umbenennen", hint: "Doppelklick", onClick: () => setRenaming({ kind: "group", id: path }) },
    { label: "Duplizieren", onClick: () => { const r = duplicateGroup(doc, cid, path, newId); writeVars(r.variables); } },
    { label: "Gruppe auflösen", onClick: () => { writeVars(renameGroup(doc, cid, path, "")); if (group === path) setGroup(groupOf(path)); } },
    groupOf(path) ? { label: "Auf oberste Ebene verschieben", onClick: () => writeVars(renameGroup(doc, cid, path, leafOf(path))) } : null,
    "-",
    { label: "Gruppe löschen", danger: true, onClick: () => void removeGroup(cid, path) },
  ];
  const rowMenu = (v: Variable): MenuEntry[] => {
    const ids = sel.ids.includes(v.id) ? sel.ids : [v.id];
    if (!sel.ids.includes(v.id)) setSel({ ids: [v.id], anchor: v.id });
    const list = ids.map((id) => doc.variables[id]).filter((x): x is Variable => !!x);
    const ok = list.every(editableVar) && !ext;
    const one = list.length === 1;
    const allDeprecated = list.every((x) => x.deprecated);
    const targets = variableGroups(collectionVariables(doc, v.collectionId)).map((g) => g.path);
    return [
      one && { label: "Details bearbeiten", onClick: () => setOpen1(v.id) },
      one && ok && { label: "Umbenennen", hint: "Doppelklick", onClick: () => setRenaming({ kind: "var", id: v.id }) },
      ok && { label: one ? "Duplizieren" : `${list.length} duplizieren`, hint: "⌘D", onClick: () => duplicate(ids) },
      ok && { label: "Neue Gruppe aus Auswahl", onClick: () => newGroupFromSelection(ids) },
      ok && list.every((x) => x.collectionId === v.collectionId) && {
        label: "In Gruppe verschieben", items: [
          { label: "Oberste Ebene", checked: list.every((x) => !groupOf(x.name)), onClick: () => writeVars(moveToGroup(doc, ids, "")) },
          ...targets.map((p): MenuEntry => ({ label: p.split("/").join(" / "), checked: list.every((x) => groupOf(x.name) === p), onClick: () => writeVars(moveToGroup(doc, ids, p)) })),
        ],
      },
      ok && { label: allDeprecated ? "Nicht mehr veraltet" : "Als veraltet markieren", onClick: () => setDeprecated(ids, !allDeprecated) },
      ok && "-",
      ok && { label: one ? "Löschen" : `${list.length} löschen`, hint: "Entf", danger: true, onClick: () => void removeVariables(ids) },
    ];
  };
  const modeMenu = (c: VariableCollection, modeId: string): MenuEntry[] => [
    { label: "Umbenennen", hint: "Doppelklick", onClick: () => setRenaming({ kind: "mode", id: modeId }) },
    { label: "Duplizieren", onClick: () => { const w = duplicateMode(doc, c, modeId, `vm:${newId()}`); if (w.collections) writeCollections(w.collections as Record<string, VariableCollection>, w.variables as Record<string, Variable>); } },
    { label: "Als Standard festlegen", checked: (c.defaultModeId ?? c.modes[0]?.id) === modeId, onClick: () => writeCollections({ [c.id]: { ...c, defaultModeId: modeId } }) },
    "-",
    { label: "Mode löschen", danger: true, disabled: c.modes.length < 2, onClick: () => void removeMode(c, modeId) },
  ];

  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (e.defaultPrevented || e.nativeEvent.isComposing) return;
    const typing = isTyping(e.target);
    if (isMod(e) && e.key.toLowerCase() === "z" && !typing && onUndo) { e.preventDefault(); onUndo(e.shiftKey); return; }
    if (isMod(e) && e.key.toLowerCase() === "f") { e.preventDefault(); searchRef.current?.focus(); searchRef.current?.select(); return; }
    if (typing) return;
    const editableSel = sel.ids.length > 0 && sel.ids.every((id) => editableVar(doc.variables[id])) && !ext;
    if ((e.key === "Delete" || e.key === "Backspace") && editableSel) { e.preventDefault(); void removeVariables(sel.ids); return; }
    if (isMod(e) && e.key.toLowerCase() === "d" && editableSel) { e.preventDefault(); duplicate(sel.ids); return; }
    if (isMod(e) && e.key.toLowerCase() === "a") { e.preventDefault(); setSel({ ids: visibleIds, anchor: visibleIds[0] }); return; }
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && visibleIds.length) {
      e.preventDefault();
      const cur = sel.anchor ? visibleIds.indexOf(sel.anchor) : -1;
      const next = visibleIds[Math.max(0, Math.min(visibleIds.length - 1, cur + (e.key === "ArrowDown" ? 1 : -1)))]!;
      setSel(e.shiftKey ? { ids: [...new Set([...sel.ids, next])], anchor: next } : { ids: [next], anchor: next });
      rootRef.current?.querySelector(`[data-var="${CSS.escape(next)}"]`)?.scrollIntoView({ block: "nearest" });
      return;
    }
    if (e.key === "Enter" && sel.ids.length === 1 && editableSel) { e.preventDefault(); setRenaming({ kind: "var", id: sel.ids[0]! }); return; }
    if (e.key === "Escape") {
      e.preventDefault();
      if (sel.ids.length) setSel({ ids: [] }); else onClose();
    }
  };

  // ---- Ziehen ----

  const dragVars = (e: DragEvent, v: Variable) => {
    const ids = sel.ids.includes(v.id) ? sel.ids.filter((id) => doc.variables[id]?.collectionId === v.collectionId) : [v.id];
    if (!sel.ids.includes(v.id)) setSel({ ids: [v.id], anchor: v.id });
    e.dataTransfer.setData(DRAG_VARS, JSON.stringify(ids));
    e.dataTransfer.effectAllowed = "move";
  };
  const dropVars = (e: DragEvent, at: NonNullable<DropAt>) => {
    const raw = e.dataTransfer.getData(DRAG_VARS);
    setDropAt(undefined); setGroupDrop(undefined);
    if (!raw) return;
    e.preventDefault();
    writeVars(moveVariables(doc, JSON.parse(raw) as string[], { beforeId: at.beforeId, group: at.group }));
  };
  /** Ziehen über einer Zeile: obere Hälfte = davor, untere = dahinter (vor der nächsten Zeile derselben Gruppe) */
  const overRow = (e: DragEvent, list: Variable[], i: number) => {
    if (!e.dataTransfer.types.includes(DRAG_VARS)) return;
    e.preventDefault();
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const after = e.clientY > r.top + r.height / 2;
    const v = list[i]!, next = list[i + 1];
    const beforeId = after ? (next && groupOf(next.name) === groupOf(v.name) ? next.id : null) : v.id;
    if (dropAt?.row !== v.id || dropAt.after !== after) setDropAt({ beforeId, group: groupOf(v.name), row: v.id, after });
  };
  const overGroup = (e: DragEvent, path: string) => {
    if (!e.dataTransfer.types.includes(DRAG_VARS) && !e.dataTransfer.types.includes(DRAG_GROUP)) return;
    e.preventDefault();
    if (groupDrop !== path) setGroupDrop(path);
  };
  const dropOnGroup = (e: DragEvent, cid: string, path: string) => {
    const g = e.dataTransfer.getData(DRAG_GROUP);
    if (g) {
      e.preventDefault(); setGroupDrop(undefined);
      // Gruppe in eine andere Gruppe (bzw. auf „Alle“ = oberste Ebene) verschieben
      writeVars(renameGroup(doc, cid, g, path ? `${path}/${leafOf(g)}` : leafOf(g)));
      return;
    }
    dropVars(e, { beforeId: null, group: path });
  };

  // ---- Darstellung ----

  const createMenu = (label: string, appearance: "primary" | "secondary" | "subtle" = "secondary") => (
    <Menu>
      <MenuTrigger disableButtonEnhancement><Button size="small" appearance={appearance} icon={<AddRegular />}>{label}</Button></MenuTrigger>
      <MenuPopover><MenuList>
        {TYPE_ORDER.map((t) => <MenuItem key={t} onClick={() => addVariable(t)}>{TYPE_LABEL[t]}</MenuItem>)}
      </MenuList></MenuPopover>
    </Menu>
  );

  const table = (c: VariableCollection, list: Variable[], opts: { search?: boolean }) => {
    const isExt = !!c.extends && !!doc.variableCollections[c.extends];
    const tEdit = editable && !c.library && !isFigmaLibraryCopy(doc, rootCollectionId(doc, c.id));
    const structural = tEdit && !isExt;
    const def = c.defaultModeId ?? c.modes[0]?.id;
    return (
      <table className="var-table varview-table" aria-label={`Variablen in ${c.name}`} aria-multiselectable>
        <thead>
          <tr>
            <th className="var-name-col">Name</th>
            {c.modes.map((m) => (
              <th key={m.id} className={`var-mode-col${modeDrop === m.id ? " drop-before" : ""}`} draggable={structural && renaming?.id !== m.id}
                onDragStart={(e) => { e.dataTransfer.setData(DRAG_MODE, m.id); e.dataTransfer.effectAllowed = "move"; }}
                onDragOver={(e) => { if (e.dataTransfer.types.includes(DRAG_MODE)) { e.preventDefault(); setModeDrop(m.id); } }}
                onDragLeave={() => setModeDrop(undefined)}
                onDrop={(e) => { const id = e.dataTransfer.getData(DRAG_MODE); setModeDrop(undefined); if (id) { e.preventDefault(); const next = reorderModes(c, id, m.id); if (next !== c) writeCollections({ [c.id]: next }); } }}
                onDoubleClick={() => structural && setRenaming({ kind: "mode", id: m.id })}
                onContextMenu={(e) => structural && openContextMenu(e, modeMenu(c, m.id))}
                title={structural ? "Ziehen zum Sortieren, Doppelklick zum Umbenennen, Rechtsklick für mehr" : undefined}>
                {renaming?.kind === "mode" && renaming.id === m.id
                  ? <TextCell autoFocus value={m.name} label="Name des Modes" onDone={() => setRenaming(undefined)} onCommit={(name) => writeCollections({ [c.id]: { ...c, modes: c.modes.map((x) => (x.id === m.id ? { ...x, name } : x)) } })} />
                  : <span className="var-mode-name">{m.name}{m.id === def && c.modes.length > 1 && <small className="muted"> Standard</small>}</span>}
                {structural && c.modes.length > 1 && <Button size="small" appearance="subtle" className="var-hover" icon={<DismissRegular />} aria-label={`Mode ${m.name} löschen`} title="Mode löschen" onClick={() => void removeMode(c, m.id)} />}
              </th>
            ))}
            {structural && !opts.search && <th className="var-add-col"><Button size="small" appearance="subtle" icon={<AddRegular />} onClick={addMode} title="Mode hinzufügen" aria-label="Mode hinzufügen" /></th>}
            {opts.search && <th className="var-add-col" />}
          </tr>
        </thead>
        <tbody onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropAt(undefined); }}>
          {list.map((v, i) => {
            const g = groupOf(v.name), prev = list[i - 1];
            const showGroup = !opts.search && g && g !== group && (!prev || groupOf(prev.name) !== g);
            const selected = sel.ids.includes(v.id);
            const draggable = structural && !opts.search && renaming?.id !== v.id;
            return [
              showGroup && (
                <tr key={`g:${v.id}`} className={`var-group-row${groupDrop === g ? " drop-into" : ""}`} onContextMenu={(e) => structural && openContextMenu(e, groupMenu(c.id, g))}
                  onDragOver={(e) => structural && overGroup(e, g)} onDragLeave={() => setGroupDrop(undefined)} onDrop={(e) => dropOnGroup(e, c.id, g)}>
                  <td colSpan={c.modes.length + 2} style={{ paddingLeft: 8 + (g.split("/").length - 1 - (group ? group.split("/").length : 0)) * 12 }}>
                    {renaming?.kind === "group-row" && renaming.id === g
                      ? <TextCell autoFocus value={leafOf(g)} label="Name der Gruppe" onDone={() => setRenaming(undefined)} onCommit={(name) => writeVars(renameGroup(doc, c.id, g, groupOf(g) ? `${groupOf(g)}/${name}` : name))} />
                      : <span onDoubleClick={() => structural && setRenaming({ kind: "group-row", id: g })}>{(group ? g.slice(group.length + 1) : g).split("/").join(" / ")}</span>}
                  </td>
                </tr>
              ),
              <tr key={v.id} data-var={v.id} aria-selected={selected}
                className={`var-row${selected ? " sel" : ""}${v.deprecated ? " deprecated" : ""}${dropAt?.row === v.id ? (dropAt.after ? " drop-after" : " drop-before") : ""}`}
                draggable={draggable} onDragStart={(e) => dragVars(e, v)} onDragOver={(e) => draggable && overRow(e, list, i)} onDrop={(e) => dropAt && dropVars(e, dropAt)}
                onContextMenu={(e) => openContextMenu(e, rowMenu(v))}>
                <td className="var-name-cell" onClick={(e) => { if (!isTyping(e.target) && !(e.target as Element).closest("button")) onRowClick(v.id, e); }}
                  onDoubleClick={(e) => { if (structural && !isTyping(e.target) && !(e.target as Element).closest("button")) setRenaming({ kind: "var", id: v.id }); }}>
                  {draggable && <ReOrderDotsVerticalRegular className="var-grip" aria-hidden />}
                  <Button size="small" appearance="subtle" icon={open1 === v.id ? <ChevronDownRegular /> : <ChevronRightRegular />} aria-label={`Details zu ${v.name}`} aria-expanded={open1 === v.id} title="Beschreibung, Scopes, Code-Syntax, Veraltet" onClick={() => setOpen1(open1 === v.id ? undefined : v.id)} />
                  {renaming?.kind === "var" && renaming.id === v.id
                    ? <TextCell autoFocus value={opts.search ? v.name : leafOf(v.name)} label="Name der Variable" onDone={() => { setRenaming(undefined); rootRef.current?.focus({ preventScroll: true }); }}
                        onCommit={(name) => writeVar({ ...v, name: opts.search ? name : g ? `${g}/${name}` : name })} />
                    : <span className="var-name" title={v.name}>{opts.search && g && <span className="muted">{g.split("/").join(" / ")} / </span>}{leafOf(v.name)}</span>}
                  <small className="muted var-type"> {TYPE_LABEL[v.type]}</small>
                  {v.deprecated && <span className="var-deprecated" title={v.deprecated.note ?? "Veraltet"}>veraltet</span>}
                </td>
                {c.modes.map((m) => (
                  <td key={m.id}>{isExt
                    ? <ValueCell doc={doc} v={v} modeId={m.id} editable={tEdit} overridden={isOverridden(c, v.id, m.id)} candidates={candidates}
                        onChange={(val) => onWrite({ collections: { [c.id]: setVariableOverride(c, v.id, m.id, val) } })}
                        onReset={() => onWrite({ collections: { [c.id]: setVariableOverride(c, v.id, m.id, undefined) } })} />
                    : <ValueCell doc={doc} v={v} modeId={m.id} editable={tEdit} candidates={candidates} onChange={(val) => writeVar({ ...v, valuesByMode: { ...v.valuesByMode, [m.id]: val } })} />}</td>
                ))}
                <td className="var-add-col">{structural && <Button size="small" appearance="subtle" className="var-hover" icon={<DeleteRegular />} aria-label={`${v.name} löschen`} title="Löschen (Entf)" onClick={() => void removeVariables(selected ? sel.ids : [v.id])} />}</td>
              </tr>,
              open1 === v.id && (
                <tr key={`${v.id}:details`} className="var-details-row">
                  <td colSpan={c.modes.length + 2}><VariableDetails doc={doc} v={v} editable={structural} candidates={candidates} onChange={writeVar} /></td>
                </tr>
              ),
            ];
          })}
        </tbody>
      </table>
    );
  };

  const groupTree = col && !searching && groups.length > 0 && (
    <div className="varview-groups" role="tree" aria-label={`Gruppen in ${col.name}`}>
      <button type="button" role="treeitem" aria-selected={!group} className={`bare var-group${!group ? " on" : ""}${groupDrop === "" ? " drop-into" : ""}`}
        onClick={() => setGroup("")} onDragOver={(e) => canEdit && !ext && overGroup(e, "")} onDragLeave={() => setGroupDrop(undefined)} onDrop={(e) => varsOf && dropOnGroup(e, varsOf, "")}>
        Alle Variablen<small className="muted"> {allVars.length}</small>
      </button>
      {groups.filter((g) => !g.path.split("/").slice(0, -1).some((_, i, a) => collapsed.has(a.slice(0, i + 1).join("/")))).map((g) => {
        const hasKids = groups.some((x) => x.path.startsWith(`${g.path}/`));
        const isOpen = !collapsed.has(g.path);
        return (
          <div key={g.path} role="treeitem" aria-selected={group === g.path} aria-expanded={hasKids ? isOpen : undefined}
            className={`var-group-item${group === g.path ? " on" : ""}${groupDrop === g.path ? " drop-into" : ""}`} style={{ paddingLeft: 4 + g.depth * 12 }}
            draggable={canEdit && !ext && renaming?.id !== g.path} onDragStart={(e) => { e.dataTransfer.setData(DRAG_GROUP, g.path); e.dataTransfer.effectAllowed = "move"; }}
            onDragOver={(e) => canEdit && !ext && overGroup(e, g.path)} onDragLeave={() => setGroupDrop(undefined)} onDrop={(e) => varsOf && dropOnGroup(e, varsOf, g.path)}
            onContextMenu={(e) => canEdit && !ext && varsOf && openContextMenu(e, groupMenu(varsOf, g.path))}>
            {hasKids
              ? <button type="button" className="bare var-twisty" aria-label={isOpen ? "Zuklappen" : "Aufklappen"} onClick={() => setCollapsed((s) => { const n = new Set(s); if (n.has(g.path)) n.delete(g.path); else n.add(g.path); return n; })}>{isOpen ? <ChevronDownRegular /> : <ChevronRightRegular />}</button>
              : <span className="var-twisty" />}
            {renaming?.kind === "group" && renaming.id === g.path && varsOf
              ? <TextCell autoFocus value={g.name} label="Name der Gruppe" onDone={() => setRenaming(undefined)} onCommit={(name) => { const to = groupOf(g.path) ? `${groupOf(g.path)}/${name}` : name; writeVars(renameGroup(doc, varsOf, g.path, to)); if (group === g.path) setGroup(to); }} />
              : <button type="button" className="bare var-group" title={g.path} onClick={() => setGroup(g.path)} onDoubleClick={() => canEdit && !ext && setRenaming({ kind: "group", id: g.path })}>
                  <FolderRegular aria-hidden /> {g.name}<small className="muted"> {g.count}</small>
                </button>}
          </div>
        );
      })}
    </div>
  );

  return (
    <div ref={rootRef} className="varview" role="dialog" aria-modal="true" aria-label="Variablen" tabIndex={-1} onKeyDown={onKeyDown}>
      <header className="varview-head">
        <h2>Variablen</h2>
        {!empty && <Input ref={searchRef} size="small" className="varview-search" value={query} placeholder="Alle Collections durchsuchen …" contentBefore={<SearchRegular />} aria-label="Variablen in allen Collections suchen"
          onChange={(_, d) => setQuery(d.value)} onKeyDown={(e) => {
            // Esc leert die Suche, ein zweites Esc gibt die Tastatur an die Ansicht zurück (danach schließt Esc)
            if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); if (query) setQuery(""); else rootRef.current?.focus({ preventScroll: true }); }
            else if (e.key === "ArrowDown" && visibleIds.length) { e.preventDefault(); setSel({ ids: [visibleIds[0]!], anchor: visibleIds[0] }); rootRef.current?.focus({ preventScroll: true }); }
          }} />}
        <span className="spacer" />
        {editable && !empty && createMenu("Variable anlegen", "primary")}
        <Button appearance="subtle" icon={<DismissRegular />} aria-label="Variablen schließen" title="Schließen (Esc)" onClick={onClose} />
      </header>
      {empty ? (
        <div className="varview-empty">
          <BracesVariableRegular className="varview-empty-icon" aria-hidden />
          <h3>Noch keine Variablen</h3>
          <p className="muted">Variablen speichern Farben, Zahlen, Texte, Wahrheitswerte, Dauern und Kurven – mit Modes wie Hell und Dunkel. Lege die erste an oder übernimm Design-Tokens (W3C-JSON, Tokens Studio).</p>
          {editable
            ? <div className="row">{createMenu("Variable anlegen", "primary")}<TokenImport doc={doc} onWrite={onWrite} appearance="secondary" /></div>
            : <EditHint onStartEdit={onStartEdit} />}
        </div>
      ) : (
        <div className="varview-body">
          <nav className="varview-side" aria-label="Collections">
            <div className="varview-side-head"><span>Collections</span>{editable && <Button size="small" appearance="subtle" icon={<AddRegular />} aria-label="Collection anlegen" title="Collection anlegen" onClick={addCollection} />}</div>
            <div className="var-collections">
              {collections.map(({ c, depth, section }, i) => {
                const isCopy = section === "copy";
                const own = editable && !c.library && !isCopy;
                return [
                  section && section !== collections[i - 1]?.section && (isCopy
                    ? <h4 key="copies" className="var-section" title="Variablen, die die Figma-Datei aus einer anderen Bibliothek verwendet. Sie gehören dort hin und lassen sich hier nur ansehen.">Aus Figma-Bibliotheken</h4>
                    : <h4 key={section} className="var-section" title="Eingebundene Bibliothek: Werte kommen von dort und ändern sich mit ihren Updates">{section.slice(4)}</h4>),
                  renaming?.kind === "collection" && renaming.id === c.id
                    ? <TextCell key={c.id} autoFocus value={c.name} label="Name der Collection" onDone={() => setRenaming(undefined)} onCommit={(name) => onWrite({ collections: { [c.id]: { ...c, name } } })} />
                    : <button key={c.id} type="button" className={`bare${c.id === colId && !searching ? " on" : ""}${isCopy ? " copy" : ""}`} style={depth ? { paddingLeft: 8 + depth * 12 } : undefined}
                        title={c.extends ? `Erweitert „${doc.variableCollections[c.extends]?.name ?? "?"}“` : c.extendable ? "Darf in anderen Dateien erweitert werden (Marken)" : undefined}
                        onClick={() => { setColId(c.id); setGroup(""); setQuery(""); }} onDoubleClick={() => own && setRenaming({ kind: "collection", id: c.id })}
                        onContextMenu={(e) => own && openContextMenu(e, [
                          { label: "Umbenennen", hint: "Doppelklick", onClick: () => setRenaming({ kind: "collection", id: c.id }) },
                          { label: "Erweitern (Marke)", onClick: () => { setColId(c.id); setTimeout(extend); } },
                          "-",
                          { label: "Collection löschen", danger: true, onClick: () => void removeCollection(c) },
                        ])}>
                        {depth ? "↳ " : ""}{c.name.trim() || "(ohne Namen)"}<small className="muted"> {countOf(c)}</small>
                      </button>,
                  c.id === colId && !searching && groupTree,
                ];
              })}
            </div>
            {editable && <div className="varview-side-foot"><TokenImport doc={doc} onWrite={onWrite} /></div>}
          </nav>
          <main className="varview-main">
            {searching ? (
              <>
                <p className="hint">{results.reduce((k, r) => k + r.vars.length, 0)} Treffer in {results.length} Collection(s) für „{query.trim()}“. Esc im Suchfeld leert die Suche.</p>
                {results.map((r) => { const c = doc.variableCollections[r.collectionId]!; return <section key={c.id} className="varview-result"><h3>{c.name}</h3>{table(c, r.vars, { search: true })}</section>; })}
                {!results.length && <p className="hint">Keine Variable passt.</p>}
              </>
            ) : col && (
              <>
                <div className="varview-toolbar">
                  <strong className="varview-title">{col.name.trim()}{group && <span className="muted"> / {group.split("/").join(" / ")}</span>}</strong>
                  <span className="spacer" />
                  {canEdit && !ext && sel.ids.length > 1 && <span className="muted small">{sel.ids.length} ausgewählt</span>}
                  {(canEdit || (editable && fromLibrary)) && <Button size="small" appearance="subtle" onClick={extend} title="Erweiterte Collection (z. B. eine Marke): erbt alle Variablen und Modes, überschreibt einzelne Werte">Erweitern</Button>}
                  {(canEdit || (editable && copy)) && <Button size="small" appearance="subtle" icon={<DeleteRegular />} aria-label={`Collection ${col.name} löschen`} title="Collection löschen" onClick={() => void removeCollection(col)} />}
                </div>
                {fromLibrary && <p className="hint">Aus der Bibliothek „{libraryName(fromLibrary)}“ (v{fromLibrary.version}): Werte ändern sich dort und kommen mit Updates (unter „Bibliotheken“). Für eigene Werte (z. B. eine Marke) „Erweitern“.</p>}
                {copy && <p className="hint">Kopie aus einer Figma-Bibliothek: Die Datei verwendet diese Variablen aus einer anderen Bibliothek. Werte lassen sich hier nicht ändern; unter „Bibliotheken“ lässt sich die Kopie mit der Moqli-Bibliothek verknüpfen, die sie liefert.</p>}
                {ext && <p className="hint">Erweitert „{doc.variableCollections[col.extends!]!.name}“: Variablen und Modes kommen von dort. Geänderte Werte werden hier überschrieben (fett), ↺ erbt wieder. Ebenen zeigen die Marke über die Mode-Auswahl.</p>}
                <div className="varview-scroll" onClick={(e) => { if (e.target === e.currentTarget) setSel({ ids: [] }); }}>
                  {table(col, vars, {})}
                  {!vars.length && <p className="hint">{group ? "Diese Gruppe ist leer." : "Noch keine Variablen in dieser Collection."}</p>}
                  {canEdit && !ext && <div className="varview-add">{createMenu(group ? `Variable in „${leafOf(group)}“` : "Variable anlegen", "subtle")}</div>}
                </div>
                {!editable && !copy && !fromLibrary && <EditHint onStartEdit={onStartEdit} />}
              </>
            )}
          </main>
        </div>
      )}
    </div>
  );
}

const PLATFORMS: [string, string][] = [["WEB", "Web"], ["ANDROID", "Android"], ["iOS", "iOS"]];

/** Beschreibung, Scopes (wo die Variable angeboten wird), Code-Syntax je Plattform, Veraltet mit Hinweis und Ersatz */
function VariableDetails({ doc, v, editable, candidates, onChange }: { doc: MoqliDocument; v: Variable; editable: boolean; candidates(kind: BindKind): BindVariable[]; onChange(v: Variable): void }) {
  const options = SCOPES_BY_TYPE[v.type];
  const all = !v.scopes;
  const has = (s: VariableScope) => all || v.scopes!.includes(s) || (!!options.find((o) => o.scope === s)?.group && v.scopes!.includes(options.find((o) => o.scope === s)!.group!));
  const setScopes = (next: VariableScope[] | undefined) => { const { scopes: _s, ...rest } = v; onChange(next ? { ...rest, scopes: next } : rest); };
  const toggle = (s: VariableScope, on: boolean) => {
    // aus „alle“ heraus: mit allen Einzel-Scopes beginnen
    let cur = all ? options.filter((o) => !o.group).map((o) => o.scope) : [...v.scopes!];
    const o = options.find((x) => x.scope === s)!;
    if (o.group && cur.includes(o.group)) cur = [...cur.filter((x) => x !== o.group), ...options.filter((x) => x.group === o.group).map((x) => x.scope)];
    if (!o.group && options.some((x) => x.group === s)) cur = cur.filter((x) => options.find((y) => y.scope === x)?.group !== s);
    cur = on ? [...new Set([...cur, s])] : cur.filter((x) => x !== s);
    // vollständige Gruppe wieder zusammenfassen
    for (const g of options.filter((x) => options.some((y) => y.group === x.scope))) {
      const kids = options.filter((y) => y.group === g.scope).map((y) => y.scope);
      if (kids.every((k) => cur.includes(k))) cur = [...cur.filter((x) => !kids.includes(x)), g.scope];
    }
    const full = options.filter((x) => !x.group).every((x) => cur.includes(x.scope));
    setScopes(full ? undefined : cur);
  };
  const setCode = (platform: string, value: string) => {
    const cs = { ...(v.codeSyntax ?? {}) };
    if (value) cs[platform] = value; else delete cs[platform];
    const { codeSyntax: _c, ...rest } = v;
    onChange(Object.keys(cs).length ? { ...rest, codeSyntax: cs } : rest);
  };
  const setDep = (d: Variable["deprecated"] | undefined) => { const { deprecated: _d, ...rest } = v; onChange(d ? { ...rest, deprecated: d } : rest); };
  const replacement = v.deprecated?.replacement ? doc.variables[v.deprecated.replacement] : undefined;
  return (
    <div className="var-details">
      <label className="numfield wide"><span>Beschreibung</span>
        {editable ? <TextCell value={v.description ?? ""} label="Beschreibung" allowEmpty onCommit={(d) => { const { description: _d, ...rest } = v; onChange(d ? { ...rest, description: d } : rest); }} /> : <span>{v.description}</span>}
      </label>
      {options.length > 0 && (
        <fieldset disabled={!editable} className="var-scopes">
          <legend>Anbieten für</legend>
          <Checkbox label="Alles" checked={all} onChange={(_, d) => setScopes(d.checked ? undefined : [])} />
          {options.map((o) => <Checkbox key={o.scope} className={o.group ? "indent" : ""} label={o.label} checked={has(o.scope)} onChange={(_, d) => toggle(o.scope, !!d.checked)} />)}
          {v.scopes?.length === 0 && <p className="hint">Wird nirgends angeboten – nur als Ziel von Aliasen.</p>}
        </fieldset>
      )}
      {(v.type === "timing" || v.type === "easing") && <p className="hint">{v.type === "timing" ? "Dauer in Millisekunden" : "Kurve (cubic-bezier)"} – bindbar an Übergänge im Prototyp (Dauer bzw. Verlauf).</p>}
      <fieldset disabled={!editable} className="var-code">
        <legend>Code-Syntax</legend>
        {PLATFORMS.map(([k, label]) => (
          <label key={k} className="numfield wide"><span>{label}</span>
            <TextCell value={v.codeSyntax?.[k] ?? ""} label={`Code-Syntax ${label}`} allowEmpty placeholder={suggestCodeSyntax(v)[k]} onCommit={(x) => setCode(k, x)} />
          </label>
        ))}
        {editable && <Button size="small" appearance="subtle" onClick={() => { const { codeSyntax: _c, ...rest } = v; onChange({ ...rest, codeSyntax: { ...suggestCodeSyntax(v), ...(v.codeSyntax ?? {}) } }); }}>Leere Felder vorschlagen</Button>}
      </fieldset>
      <fieldset disabled={!editable} className="var-deprecation">
        <legend>Veraltet</legend>
        <Checkbox label="Als veraltet markieren" checked={!!v.deprecated} onChange={(_, d) => setDep(d.checked ? { since: new Date().toISOString().slice(0, 10) } : undefined)} />
        {v.deprecated && <>
          <label className="numfield wide"><span>Hinweis</span>
            <TextCell value={v.deprecated.note ?? ""} label="Hinweis zur Veraltung" allowEmpty placeholder="z. B. „Nicht mehr verwenden, ersetzt durch …“" onCommit={(note) => { const { note: _n, ...rest } = v.deprecated!; setDep(note ? { ...rest, note } : rest); }} />
          </label>
          <div className="row"><span className="muted small">Ersatz</span>
            {editable
              ? <BindPicker kind={v.type as BindKind} label="Ersatz" variables={candidates(v.type as BindKind).filter((x) => x.id !== v.id)} current={replacement?.id}
                  onPick={(id) => setDep({ ...v.deprecated!, replacement: id })} onUnbind={() => { const { replacement: _r, ...rest } = v.deprecated!; setDep(rest); }} unbindLabel="Kein Ersatz">
                  <button type="button" className="bound bind-chip">{replacement ? leafOf(replacement.name) : "Variable wählen …"}</button>
                </BindPicker>
              : <span>{replacement?.name ?? "–"}</span>}
          </div>
          <p className="hint">Im Bindungs-Popover gekennzeichnet und ans Ende gestellt; „Prüfen“ zeigt die Verwendungen und stellt auf den Ersatz um.</p>
        </>}
      </fieldset>
      <Checkbox disabled={!editable} label="Beim Veröffentlichen ausblenden" checked={!!v.hiddenFromPublishing} onChange={(_, d) => { const { hiddenFromPublishing: _h, ...rest } = v; onChange(d.checked ? { ...rest, hiddenFromPublishing: true } : rest); }} />
    </div>
  );
}

/**
 * Einzeiliges Feld, das beim Verlassen und mit Enter übernimmt (Enter verlässt das Feld danach; der Wert wird nur
 * einmal übernommen), Esc verwirft. `onCommit` gibt false zurück, wenn der Wert abgelehnt wurde.
 */
function CommitInput({ value, onCommit, onDone, label, className, title, placeholder, autoFocus, contentBefore, contentAfter }: {
  value: string; onCommit(text: string): boolean | void; onDone?: () => void; label: string; className?: string; title?: string; placeholder?: string | undefined; autoFocus?: boolean;
  contentBefore?: ReactElement; contentAfter?: ReactElement;
}) {
  const [text, setText] = useState(value);
  /** zuletzt übernommener bzw. vom Dokument gelieferter Text – verhindert doppeltes Übernehmen (Enter, dann Verlassen) */
  const last = useRef(value);
  useEffect(() => { setText(value); last.current = value; }, [value]);
  const commit = () => {
    if (text === last.current) return;
    last.current = text;
    if (onCommit(text) === false) { setText(value); last.current = value; }
  };
  return (
    <Input size="small" appearance="underline" className={className} value={text} aria-label={label} title={title} autoFocus={autoFocus}
      {...(placeholder ? { placeholder } : {})} {...(contentBefore ? { contentBefore } : {})} {...(contentAfter ? { contentAfter } : {})}
      onFocus={(e) => { if (autoFocus) e.currentTarget.select(); }}
      onChange={(_, d) => setText(d.value)} onBlur={() => { commit(); onDone?.(); }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        // nach Enter bzw. Esc bekommt die Ansicht die Tastatur (Pfeile, Entf, Esc schließt)
        const leave = (el: HTMLInputElement) => { const root = el.closest<HTMLElement>(".varview"); el.blur(); root?.focus({ preventScroll: true }); };
        if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); commit(); leave(e.currentTarget); }
        else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setText(value); last.current = value; leave(e.currentTarget); }
      }} />
  );
}

function TextCell({ value, label, onCommit, onDone, allowEmpty, placeholder, autoFocus }: { value: string; label: string; onCommit(v: string): void; onDone?: () => void; allowEmpty?: boolean; placeholder?: string | undefined; autoFocus?: boolean }) {
  return <CommitInput value={value} label={label} placeholder={placeholder} autoFocus={!!autoFocus} {...(onDone ? { onDone } : {})} onCommit={(t) => { const x = t.trim(); if ((!x && !allowEmpty) || x === value) return false; onCommit(x); }} />;
}

/** Wert einer Variable in einem Mode: eigener Wert, Alias auf eine andere Variable gleichen Typs (Popover) oder Formel */
function ValueCell({ doc, v, modeId, editable, onChange, overridden, onReset, candidates }: { doc: MoqliDocument; v: Variable; modeId: string; editable: boolean; onChange(val: unknown): void; overridden?: boolean; onReset?(): void; candidates(kind: BindKind): BindVariable[] }) {
  // in Erweiterungen: Überschreibung oder geerbter Wert
  const raw = modeValue(doc, v, modeId);
  const reset = overridden && editable && onReset && <Button size="small" appearance="subtle" aria-label="Wieder erben" title="Überschreibung entfernen (wieder erben)" onClick={onReset}>↺</Button>;
  const cls = `var-value${overridden ? " overridden" : onReset ? " inherited" : ""}`;
  const resolved = resolveVariableValue(doc, v.id, modeId);
  const kind = v.type as BindKind;
  /** Formel übernehmen; false bei Fehler (Meldung erscheint) */
  const setExpr = (text: string): boolean => {
    try {
      const expr = parseExpr(text, doc);
      if (createsCycle(doc, v.id, expr)) { notify("Die Formel verweist auf sich selbst (Zirkelbezug).", "error"); return false; }
      onChange({ expr });
      return true;
    } catch (e) { notify((e as Error).message, "error"); return false; }
  };
  const fixed = (x: unknown) => (x !== undefined && !isAlias(x) && !isExprValue(x) ? x : structuredClone(DEFAULT_VALUE[v.type]));
  const pickAlias = (id: string) => {
    if (id === v.id || aliasCreatesCycle(doc, v.id, id)) { notify("Diese Variable verweist bereits auf die aktuelle – ein Alias ergäbe einen Kreis.", "error"); return; }
    onChange({ alias: id });
  };
  const aliasOptions = editable ? candidates(kind).filter((o) => o.id !== v.id) : [];
  const aliasButton = editable && aliasOptions.length > 0 && (
    <BindPicker kind={kind} label={`Alias für ${leafOf(v.name)}`} variables={aliasOptions} onPick={pickAlias}>
      <Button size="small" appearance="subtle" className="var-hover" icon={<BracesVariableRegular />} aria-label="Alias: auf andere Variable verweisen" title="Auf andere Variable verweisen (Alias)" />
    </BindPicker>
  );
  if (isExprValue(raw)) {
    return (
      <span className={cls}>
        <FormulaValue text={formatExpr(raw.expr, doc)} editable={editable} onCommit={setExpr} />
        <span className="muted small formula-result" title="Ergebnis in diesem Mode">{resolved === undefined ? "– (Fehler)" : `= ${valueText(resolved as ProtoValue)}`}</span>
        {editable && <Button size="small" appearance="subtle" className="var-hover" icon={<DismissRegular />} aria-label="Formel entfernen" title="Formel entfernen (Ergebnis als festen Wert behalten)" onClick={() => onChange(fixed(resolved))} />}
        {reset}
      </span>
    );
  }
  if (isAlias(raw)) {
    const target = doc.variables[raw.alias];
    const chip = <button type="button" className={`bound bind-chip alias-chip${target ? "" : " missing"}`} disabled={!editable} title={target ? `${doc.variableCollections[target.collectionId]?.name ?? "?"} / ${target.name}` : "Ziel fehlt"}>
      {v.type === "color" && isColor(resolved) && <Swatch c={resolved} />}<span>{target ? leafOf(target.name) : "Ziel fehlt"}</span>
    </button>;
    return (
      <span className={cls}>
        {editable
          ? <BindPicker kind={kind} label={`Alias für ${leafOf(v.name)}`} variables={aliasOptions} current={raw.alias} onPick={pickAlias} onUnbind={() => onChange(fixed(resolved))} unbindLabel="Alias entfernen">{chip}</BindPicker>
          : chip}
        {editable && <Button size="small" appearance="subtle" className="var-hover" icon={<LinkDismissRegular />} aria-label="Alias entfernen" title="Alias entfernen (aktuellen Wert behalten)" onClick={() => onChange(fixed(resolved))} />}
        {reset}
      </span>
    );
  }
  return (
    <span className={cls}>
      {v.type === "color" && <ColorValue value={isColor(raw) ? raw : { r: 0, g: 0, b: 0, a: 1 }} editable={editable} onChange={onChange} />}
      {(v.type === "number" || v.type === "timing") && <NumberValue value={typeof raw === "number" ? raw : 0} unit={v.type === "timing" ? "ms" : undefined} editable={editable} onChange={onChange} onFormula={setExpr} />}
      {v.type === "string" && (editable ? <TextValue value={typeof raw === "string" ? raw : ""} onChange={onChange} onFormula={setExpr} /> : <span>{String(raw ?? "")}</span>)}
      {v.type === "boolean" && <input type="checkbox" checked={raw === true} disabled={!editable} aria-label="Wert" onChange={(e) => onChange(e.target.checked)} />}
      {v.type === "easing" && <EasingValue value={isBezier(raw) ? raw : [0, 0, 0.58, 1]} editable={editable} onChange={onChange} />}
      {aliasButton}{reset}
    </span>
  );
}

function ColorValue({ value, editable, onChange }: { value: Color; editable: boolean; onChange(c: Color): void }) {
  const hex = colorToHex(value);
  if (!editable) return <><Swatch c={value} /><code>{hexWithAlpha(value)}</code></>;
  return (
    <>
      <ColorPicker value={value} alpha label="Farbe" onChange={onChange} />
      <CommitInput className="hex" value={hex} label="Farbe (Hex)" onCommit={(h) => { const c = hexToColor(h, value.a); if (!c) return false; onChange(c); }} />
      {value.a < 1 && <small className="muted">{Math.round(value.a * 100)} %</small>}
    </>
  );
}

/** Eingabe, die mit „=“ beginnt, wird zur Formel */
const formulaOf = (text: string) => (text.trim().startsWith("=") ? text.trim().slice(1) : undefined);

/** Zahl (bzw. Dauer in ms); Enter oder Verlassen übernimmt, „= …“ wird zur Formel */
function NumberValue({ value, unit, editable, onChange, onFormula }: { value: number; unit?: string | undefined; editable: boolean; onChange(n: number): void; onFormula(text: string): boolean }) {
  if (!editable) return <code>{value}{unit ? ` ${unit}` : ""}</code>;
  return <CommitInput className="num" value={String(value)} label={unit === "ms" ? "Dauer in ms" : "Zahl"} title={`${unit === "ms" ? "Dauer in Millisekunden" : "Zahl"} oder Formel mit =, z. B. = {Abstand} * 2`}
    {...(unit ? { contentAfter: <span className="muted small">{unit}</span> } : {})}
    onCommit={(text) => {
      const f = formulaOf(text);
      if (f !== undefined) return onFormula(f);
      const n = Number(text.trim().replace(",", ".").replace(/\s*ms$/i, ""));
      if (!Number.isFinite(n) || (unit === "ms" && n < 0)) return false;
      if (n !== value) onChange(n);
    }} />;
}

function TextValue({ value, onChange, onFormula }: { value: string; onChange(s: string): void; onFormula(text: string): boolean }) {
  return <CommitInput value={value} label="Text" title={'Text oder Formel mit =, z. B. = {Vorname} + " " + {Nachname}'}
    onCommit={(text) => { const f = formulaOf(text); if (f !== undefined) return onFormula(f); onChange(text); }} />;
}

/** Berechneter Wert: Formel mit {Variablen}, + - * /, Vergleichen, und/oder/nicht */
function FormulaValue({ text, editable, onCommit }: { text: string; editable: boolean; onCommit(text: string): boolean }) {
  if (!editable) return <code className="formula">= {text}</code>;
  return <CommitInput className="formula" value={text} label="Formel" contentBefore={<span className="muted">=</span>}
    title={'Formel: {Variable}, Zahlen, "Texte", + - * /, Vergleiche, und/oder/nicht'}
    onCommit={(d) => { const t = (formulaOf(d) ?? d).trim(); if (!t || t === text) return false; return onCommit(t); }} />;
}

/** Kurvenvorschau (klein) */
function CurvePreview({ b }: { b: Bezier }) {
  const W = 28, H = 20, P = 3;
  const x = (t: number) => P + t * (W - 2 * P), y = (t: number) => H - P - t * (H - 2 * P);
  return <svg className="var-curve" width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden><path d={`M${x(0)} ${y(0)} C${x(b[0])} ${y(b[1])} ${x(b[2])} ${y(b[3])} ${x(1)} ${y(1)}`} fill="none" stroke="currentColor" strokeWidth="1.5" /></svg>;
}

/** Kurve: Standardkurve wählen oder eigene als cubic-bezier eingeben */
function EasingValue({ value, editable, onChange }: { value: Bezier; editable: boolean; onChange(b: Bezier): void }) {
  const named = easingCurve(value);
  const [custom, setCustom] = useState(!named);
  useEffect(() => { if (!named) setCustom(true); }, [named]);
  const text = value.map((x) => Math.round(x * 1000) / 1000).join(", ");
  if (!editable) return <><CurvePreview b={value} /><code>{named?.label ?? `cubic-bezier(${text})`}</code></>;
  return (
    <>
      <CurvePreview b={value} />
      <select className="var-easing" aria-label="Kurve" value={custom ? "custom" : named?.key ?? "custom"}
        onChange={(e) => { if (e.target.value === "custom") { setCustom(true); return; } setCustom(false); const c = EASING_CURVES.find((x) => x.key === e.target.value); if (c) onChange([...c.value] as Bezier); }}>
        {EASING_CURVES.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
        <option value="custom">Eigene Kurve …</option>
      </select>
      {custom && <CommitInput className="bezier" value={text} label="Kurve als cubic-bezier" title="cubic-bezier(x1, y1, x2, y2) – x zwischen 0 und 1" placeholder="0.25, 0.1, 0.25, 1"
        onCommit={(t) => { const b = parseEasing(t); if (!b) { notify("Kurve als vier Zahlen eingeben, z. B. 0.25, 0.1, 0.25, 1 (x-Werte zwischen 0 und 1).", "error"); return false; } onChange(b); }} />}
    </>
  );
}

/**
 * Design-Tokens (DTCG-JSON, auch Tokens Studio) als Variablen übernehmen. Mehrere Dateien = je Datei ein Mode
 * (Dateiname), z. B. light.tokens.json und dark.tokens.json. `duration` wird Timing, `cubicBezier` Easing.
 */
function TokenImport({ doc, onWrite, appearance = "subtle" }: { doc: MoqliDocument; onWrite(w: VariableWrite): void; appearance?: "subtle" | "secondary" }) {
  const pick = () => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".json,application/json";
    input.multiple = true;
    input.onchange = () => void run([...(input.files ?? [])]);
    input.click();
  };
  const run = async (files: File[]) => {
    if (!files.length) return;
    let cur = doc;
    const all: VariableWrite = { variables: {}, collections: {} };
    let created = 0, updated = 0, skipped = 0;
    const warnings: string[] = [];
    for (const f of files) {
      const mode = files.length > 1 ? f.name.replace(/(\.tokens)?\.json$/i, "") : undefined;
      const r = importTokens(cur, await f.text(), { newId, ...(mode ? { mode } : {}) });
      created += r.created; updated += r.updated; skipped += r.skipped;
      warnings.push(...r.warnings.map((w) => (files.length > 1 ? `${f.name}: ${w}` : w)));
      Object.assign(all.variables!, r.variables);
      Object.assign(all.collections!, r.collections);
      cur = { ...cur, variables: { ...cur.variables, ...r.variables }, variableCollections: { ...cur.variableCollections, ...r.collections } };
    }
    if (!created && !updated) { notify(warnings[0] ?? "Keine Tokens gefunden.", "error"); return; }
    const newColls = Object.keys(all.collections!).filter((id) => !doc.variableCollections[id]).length;
    const body = <>
      <p>{created} Variablen neu, {updated} aktualisiert{newColls ? `, ${newColls} neue Collections` : ""}{skipped ? `, ${skipped} übersprungen` : ""}. Vorhandene Variablen gleichen Namens bekommen die neuen Werte, gebundene Ebenen ziehen nach.</p>
      {warnings.length > 0 && <><p>Hinweise ({warnings.length}):</p><ul className="small">{warnings.slice(0, 8).map((w) => <li key={w}>{w}</li>)}{warnings.length > 8 && <li>…</li>}</ul></>}
    </>;
    if (await confirmAction({ title: files.length > 1 ? `${files.length} Token-Dateien importieren?` : `„${files[0]!.name}“ importieren?`, body, confirm: "Importieren" })) {
      onWrite(all);
      notify(`${created + updated} Variablen aus Tokens übernommen. ⌘Z macht es rückgängig.`, "success");
    }
  };
  return <Button size="small" appearance={appearance} icon={<ArrowImportRegular />} onClick={pick} title="Design-Tokens (W3C/DTCG-JSON, Tokens Studio) als Variablen übernehmen; mehrere Dateien = je Datei ein Mode; duration → Timing, cubicBezier → Easing">Tokens importieren</Button>;
}
