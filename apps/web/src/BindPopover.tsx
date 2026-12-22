/**
 * Bindungs-Popover für Farb-, Zahlen-, Text- und Wahrheitswert-Felder im Inspektor (wie Figma UI3): Suche (Fokus beim
 * Öffnen), Variablen nach Collection und Gruppen, je Zeile Farbmuster bzw. Wert, Bibliotheksvariablen gekennzeichnet,
 * oben „Zuletzt verwendet“. ↑/↓ wählen, Enter bindet, Esc schließt. Das Popover liegt als Portal neben dem Feld
 * (der Inspektor ist schmal) und verbreitert es nicht.
 *
 * Auslöser: `BindButton` (Variablen-Symbol am Feld) bzw. `BoundChip` (gebundenes Feld: Klick wechselt, daneben Lösen).
 * Jede Bindung und jede Lösung ist ein eigener Rückgängig-Schritt (`UndoStep`).
 */
import { createContext, useContext, useEffect, useId, useMemo, useRef, useState, type ReactElement } from "react";
import { Button, Input, Popover, PopoverSurface, PopoverTrigger } from "@fluentui/react-components";
import { BracesVariableRegular, CheckmarkRegular, ChevronDownRegular, ChevronRightRegular, LibraryRegular, LinkDismissRegular, SearchRegular } from "@fluentui/react-icons";
import type { Color } from "@moqli/model";
import { bindRows, bindValueText, initialActive, leafName, moveActive, readRecent, rememberRecent, type BindKind, type BindVariable } from "./bindpick.ts";

/**
 * Rückgängig-Schritt um eine Bindung: Aufnahme vorher und nachher trennen, damit Binden bzw. Lösen allein
 * zurückgenommen wird. Bei einer Promise (Neusatz eines Textes) erst nach deren Ende.
 */
export type UndoStepFn = (fn: () => void | Promise<void>) => void;
export const UndoStep = createContext<UndoStepFn>((fn) => { void fn(); });

const css = (c: Color) => `rgba(${Math.round(c.r * 255)},${Math.round(c.g * 255)},${Math.round(c.b * 255)},${c.a})`;
const KIND_WORD: Record<BindKind, string> = { color: "Farbvariable", number: "Zahlen-Variable", string: "Text-Variable", boolean: "Wahrheitswert-Variable", timing: "Timing-Variable", easing: "Easing-Variable" };

/** Farbmuster einer Variable (im Mode der Ebene, falls abweichend) */
function Swatch({ v }: { v: BindVariable }) {
  const c = v.shown ?? v.color;
  return <span className="bind-swatch" aria-hidden><span style={c ? { background: css(c) } : undefined} /></span>;
}

/**
 * Popover um einen Auslöser: wählt eine Variable; `current` ist markiert, „Lösen“ steht unten, wenn gebunden
 * (`unbindLabel` ersetzt den Text, z. B. „Alias entfernen“ in der Variablenansicht).
 */
export function BindPicker({ kind, label, variables, current, onPick, onUnbind, unbindLabel, children }: {
  kind: BindKind; label: string; variables: BindVariable[]; current?: string | undefined;
  onPick(id: string): void | Promise<void>; onUnbind?: (() => void | Promise<void>) | undefined; unbindLabel?: string; children: ReactElement;
}) {
  const step = useContext(UndoStep);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [recent, setRecent] = useState<string[]>([]);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [active, setActive] = useState(-1);
  const listRef = useRef<HTMLDivElement>(null);
  const id = useId();
  const rows = useMemo(() => (open ? bindRows(variables, { query, recent, collapsed }) : []), [open, variables, query, recent, collapsed]);

  const show = () => {
    const rec = readRecent(kind);
    setRecent(rec);
    setQuery("");
    setActive(initialActive(bindRows(variables, { recent: rec, collapsed }), current));
    setOpen(true);
  };
  const pick = (vid: string) => {
    setOpen(false);
    setRecent(rememberRecent(kind, vid));
    if (vid !== current) step(() => onPick(vid));
  };
  const unbind = () => { setOpen(false); if (onUnbind) step(onUnbind); };
  // aktive Zeile sichtbar halten
  useEffect(() => { if (open && active >= 0) listRef.current?.querySelector(`[data-row="${active}"]`)?.scrollIntoView({ block: "nearest" }); }, [open, active]);
  const toggle = (key: string) => setCollapsed((s) => { const n = new Set(s); if (n.has(key)) n.delete(key); else n.add(key); return n; });
  const activeRow = rows[active];
  const optionId = (i: number) => `${id}-o${i}`;
  const total = variables.length;

  return (
    <Popover open={open} onOpenChange={(_, d) => (d.open ? show() : setOpen(false))} positioning={{ position: "before", align: "top", fallbackPositions: ["below-end", "above-end", "after-top"] }} withArrow={false} trapFocus>
      <PopoverTrigger disableButtonEnhancement>{children}</PopoverTrigger>
      <PopoverSurface className="bind-popover" aria-label={`${label}: ${KIND_WORD[kind]} wählen`} onKeyDown={(e) => e.stopPropagation()}>
        <Input size="small" autoFocus value={query} placeholder="Variablen suchen …" contentBefore={<SearchRegular />} role="combobox" aria-label={`${KIND_WORD[kind]} suchen`}
          aria-expanded aria-controls={`${id}-list`} aria-autocomplete="list" {...(activeRow?.kind === "var" ? { "aria-activedescendant": optionId(active) } : {})}
          onChange={(_, d) => { setQuery(d.value); setActive(bindRows(variables, { query: d.value, recent, collapsed }).findIndex((r) => r.kind === "var")); }}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); setActive(moveActive(rows, active, e.key === "ArrowDown" ? 1 : -1)); }
            else if (e.key === "PageDown" || e.key === "PageUp") { e.preventDefault(); setActive(moveActive(rows, active, e.key === "PageDown" ? 8 : -8)); }
            else if (e.key === "Enter") { e.preventDefault(); if (activeRow?.kind === "var") pick(activeRow.v.id); }
            else if (e.key === "Escape") { e.preventDefault(); setOpen(false); }
          }} />
        <div ref={listRef} id={`${id}-list`} role="listbox" aria-label={label} className="bind-list">
          {rows.map((r, i) => r.kind === "header"
            ? (
              <button key={r.key} type="button" tabIndex={-1} className="bind-header" style={{ paddingLeft: 4 + r.depth * 12 }} aria-expanded={!r.collapsed}
                onMouseDown={(e) => e.preventDefault()} onClick={() => toggle(r.key)} title={r.collapsed ? "Aufklappen" : "Zuklappen"}>
                {r.collapsed ? <ChevronRightRegular /> : <ChevronDownRegular />}<span>{r.label}</span>{r.collapsed && <small>{r.count}</small>}
              </button>
            )
            : (
              <div key={r.key} id={optionId(i)} data-row={i} role="option" aria-selected={i === active} className={`bind-option${i === active ? " active" : ""}`}
                style={{ paddingLeft: 4 + r.depth * 12 }} title={`${r.v.name}${bindValueText(r.v) ? ` = ${bindValueText(r.v)}` : ""}${r.v.library ? " (Bibliothek)" : ""}${r.v.deprecated ? " – veraltet" : ""}`}
                onMouseDown={(e) => e.preventDefault()} onMouseMove={() => { if (active !== i) setActive(i); }} onClick={() => pick(r.v.id)}>
                {kind === "color" ? <Swatch v={r.v} /> : <BracesVariableRegular className="bind-kind" aria-hidden />}
                <span className={`bind-name${r.v.deprecated ? " deprecated" : ""}`}>{r.label}</span>
                {r.v.deprecated && <span className="bind-deprecated" aria-label="veraltet">veraltet</span>}
                {r.v.library && <LibraryRegular className="bind-lib" aria-label="aus Bibliothek" />}
                {kind !== "color" && <span className="bind-value">{bindValueText(r.v)}</span>}
                <span className="bind-check">{r.v.id === current && <CheckmarkRegular aria-label="gebunden" />}</span>
              </div>
            ))}
          {!rows.length && (
            <p className="hint bind-empty">{total ? `Keine Variable passt zu „${query.trim()}“.` : `Keine passende ${KIND_WORD[kind]} in dieser Datei. Variablen legst du unter „Variablen“ an.`}</p>
          )}
        </div>
        {current && onUnbind && (
          <div className="bind-foot">
            <Button size="small" appearance="subtle" icon={<LinkDismissRegular />} onClick={unbind}>{unbindLabel ?? "Variable lösen"}</Button>
          </div>
        )}
      </PopoverSurface>
    </Popover>
  );
}

/** Variablen-Symbol am Feld: öffnet das Popover; ohne passende Variablen nichts */
export function BindButton({ kind, label, variables, onPick }: { kind: BindKind; label: string; variables: BindVariable[] | undefined; onPick(id: string): void | Promise<void> }) {
  if (!variables?.length) return null;
  return (
    <BindPicker kind={kind} label={label} variables={variables} onPick={onPick}>
      <Button size="small" appearance="subtle" className="bind-trigger" icon={<BracesVariableRegular />} aria-label={`${label}: Variable binden`} title={`An ${KIND_WORD[kind]} binden`} />
    </BindPicker>
  );
}

/**
 * Gebundenes Feld: Chip mit dem Namen der Variable (Klick öffnet das Popover zum Wechseln) und daneben Lösen.
 * `compact` (enge Raster): ohne eigenen Lösen-Knopf – Lösen steht dann im Popover.
 */
export function BoundChip({ kind, label, variables, current, onPick, onUnbind, value, compact }: {
  kind: BindKind; label: string; variables: BindVariable[] | undefined; current: string;
  onPick(id: string): void | Promise<void>; onUnbind(): void | Promise<void>;
  /** aufgelöster Wert am Feld (Titel) */
  value?: string | undefined; compact?: boolean;
}) {
  const step = useContext(UndoStep);
  const v = variables?.find((x) => x.id === current);
  const name = v ? leafName(v) : "Variable fehlt";
  return (
    <>
      <BindPicker kind={kind} label={label} variables={variables ?? []} current={current} onPick={onPick} onUnbind={onUnbind}>
        <button type="button" className={`bound bind-chip${v ? "" : " missing"}`} aria-label={`${label}: gebunden an ${v?.name ?? "fehlende Variable"} – wechseln`}
          title={v ? `${v.name}${value !== undefined ? ` = ${value}` : ""}${v.library ? " (Bibliothek)" : ""} – klicken zum Wechseln` : "Variable fehlt in dieser Datei – klicken zum Wechseln"}>
          <span>{name}</span>
        </button>
      </BindPicker>
      {!compact && <Button size="small" appearance="subtle" icon={<LinkDismissRegular />} title="Variable lösen" aria-label={`${label}: Variable lösen`}
        onClick={(e) => { e.preventDefault(); step(onUnbind); }} />}
    </>
  );
}
