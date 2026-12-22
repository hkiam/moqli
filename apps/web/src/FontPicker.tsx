/**
 * Schriftwahl als Combobox: Feld mit Popover, Suchfeld (Fokus beim Öffnen), virtualisierte Liste mit den Gruppen
 * „Zuletzt verwendet“, „In dieser Datei“ und „Alle Schriften“. Jede Familie erscheint in ihrer eigenen Schrift, sobald
 * sie geladen ist; nachgeladen werden nur die sichtbaren Einträge, gedrosselt und höchstens zwei gleichzeitig.
 * ↑/↓ zeigen die Familie schon live (wenn der Aufrufer eine Vorschau anbietet), Enter übernimmt, Esc stellt zurück.
 *
 * Außerdem: Laufweite in px oder % und das Menü mit Figmas Vorgabegrößen.
 */
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Button, Input, Menu, MenuItemRadio, MenuList, MenuPopover, MenuTrigger, Popover, PopoverSurface, PopoverTrigger } from "@fluentui/react-components";
import { CheckmarkRegular, ChevronDownRegular, SearchRegular } from "@fluentui/react-icons";
import type { TextStyle } from "@moqli/model";
import { cssFamily } from "./fonts.ts";
import { bestStyle, convertLetterSpacing, FONT_SIZE_PRESETS, fontRows, letterSpacingText, loadRecent, parseLetterSpacing, rememberFont, type LetterSpacing, type PickFamily } from "./fontpick.ts";
import { useCommitOnUnmount, type TextEditing } from "./PropertiesEditor.tsx";

const ROW = 28;
const LIST_HEIGHT = 320;
const OVERSCAN = 6;
/** Wartezeit nach dem Scrollen, bevor sichtbare Schriften geladen werden */
const LOAD_DELAY = 180;
/** Wartezeit der Live-Vorschau beim Durchgehen mit ↑/↓ (gedrückt gehaltene Taste setzt nicht jede Familie) */
const PREVIEW_DELAY = 120;
const LOAD_PARALLEL = 2;

// Schriften, die als CSS-Schrift bereitstehen (FontService.ensure legt sie als `moqli-<Familie>` an) – über alle Felder geteilt
const loadedPreview = new Set<string>();
const failedPreview = new Set<string>();
function scanLoaded() {
  try {
    document.fonts.forEach((f) => {
      if (f.status !== "loaded") return;
      const fam = f.family.replace(/^["']|["']$/g, "");
      if (fam.startsWith("moqli-")) loadedPreview.add(fam.slice(6));
    });
  } catch { /* ohne FontFaceSet */ }
}

export function FontPicker({ value, families, inFile, label = "Schrift", loadPreview, onPreview, onCommit, onCancel, disabled }: {
  value: string;
  families: PickFamily[];
  /** in der Datei verwendete Familien (Gruppe „In dieser Datei“) */
  inFile?: string[] | undefined;
  label?: string;
  /** Familie als CSS-Schrift laden (für die Vorschau in der Liste); ohne: nur schon geladene Schriften erscheinen in ihrer Schrift */
  loadPreview?: ((family: string) => Promise<void>) | undefined;
  /** Live-Vorschau beim Durchgehen mit ↑/↓; ohne gilt erst Enter bzw. Klick */
  onPreview?: ((family: string) => void) | undefined;
  onCommit(family: string): void;
  /** Schließen ohne Wahl nach einer Vorschau: zurückstellen */
  onCancel?: (() => void) | undefined;
  disabled?: boolean;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [recent, setRecent] = useState<string[]>([]);
  const [active, setActive] = useState(-1);
  const [scrollTop, setScrollTop] = useState(0);
  const [, setLoadRev] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const isOpen = useRef(false);
  const previewed = useRef(false);
  const previewTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const current = families.find((f) => f.family.toLowerCase() === value.toLowerCase());
  const missing = !current;
  const rows = useMemo(() => (open ? fontRows(families, { query, recent, ...(inFile ? { inFile } : {}) }) : []), [open, families, query, recent, inFile]);

  const scrollTo = (i: number) => {
    const el = listRef.current;
    if (!el || i < 0) return;
    if (i * ROW < el.scrollTop) el.scrollTop = i * ROW;
    else if ((i + 1) * ROW > el.scrollTop + LIST_HEIGHT) el.scrollTop = (i + 1) * ROW - LIST_HEIGHT;
  };
  const firstFont = (list = rows) => list.findIndex((r) => r.kind === "font");

  const show = () => {
    if (isOpen.current || disabled) return;
    isOpen.current = true;
    previewed.current = false;
    scanLoaded();
    const rec = loadRecent();
    setRecent(rec);
    setQuery("");
    const list = fontRows(families, { recent: rec, ...(inFile ? { inFile } : {}) });
    const at = list.findIndex((r) => r.kind === "font" && r.family.toLowerCase() === value.toLowerCase());
    const i = at >= 0 ? at : firstFont(list);
    setActive(i);
    const top = Math.max(0, i * ROW - LIST_HEIGHT / 2 + ROW / 2);
    setScrollTop(top);
    setOpen(true);
    requestAnimationFrame(() => { if (listRef.current) listRef.current.scrollTop = top; });
  };
  const close = (pick?: string) => {
    if (!isOpen.current) return;
    isOpen.current = false;
    clearTimeout(previewTimer.current);
    setOpen(false);
    if (pick !== undefined) { setRecent(rememberFont(pick)); onCommit(pick); }
    else if (previewed.current) onCancel?.();
    previewed.current = false;
  };
  useEffect(() => () => { if (isOpen.current) { clearTimeout(previewTimer.current); if (previewed.current) onCancel?.(); } }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const move = (delta: number) => {
    if (!rows.length) return;
    let i = active < 0 ? (delta > 0 ? -1 : rows.length) : active;
    const step = delta > 0 ? 1 : -1;
    let left = Math.abs(delta);
    let last = active;
    while (left > 0) {
      i += step;
      if (i < 0 || i >= rows.length) break;
      if (rows[i]!.kind === "font") { last = i; left--; }
    }
    if (last < 0 || last === active) return;
    setActive(last);
    scrollTo(last);
    const r = rows[last]!;
    if (onPreview && r.kind === "font") {
      clearTimeout(previewTimer.current);
      previewTimer.current = setTimeout(() => { if (!isOpen.current) return; previewed.current = true; onPreview(r.family); }, PREVIEW_DELAY);
    }
  };

  // sichtbare Einträge (ohne Überhang) in ihrer Schrift: nach kurzer Ruhe nachladen, höchstens zwei gleichzeitig
  const start = Math.max(0, Math.floor(scrollTop / ROW) - OVERSCAN);
  const end = Math.min(rows.length, Math.ceil((scrollTop + LIST_HEIGHT) / ROW) + OVERSCAN);
  const visibleKey = open && loadPreview ? rows.slice(Math.floor(scrollTop / ROW), Math.ceil((scrollTop + LIST_HEIGHT) / ROW))
    .flatMap((r) => (r.kind === "font" && !loadedPreview.has(r.family) && !failedPreview.has(r.family) ? [r.family] : [])).join("\n") : "";
  useEffect(() => {
    if (!visibleKey || !loadPreview) return;
    let off = false;
    const timer = setTimeout(() => {
      const queue = [...new Set(visibleKey.split("\n"))];
      const next = async (): Promise<void> => {
        const fam = queue.shift();
        if (!fam || off) return;
        try { await loadPreview(fam); loadedPreview.add(fam); } catch { failedPreview.add(fam); }
        if (!off) setLoadRev((n) => n + 1);
        return next();
      };
      for (let k = 0; k < LOAD_PARALLEL; k++) void next();
    }, LOAD_DELAY);
    return () => { off = true; clearTimeout(timer); };
  }, [visibleKey, loadPreview]);

  const activeRow = rows[active];
  const optionId = (i: number) => `${id}-o${i}`;
  return (
    <Popover open={open} onOpenChange={(_, d) => (d.open ? show() : close())} positioning="below-start" withArrow={false} trapFocus>
      <PopoverTrigger disableButtonEnhancement>
        <button type="button" className={`font-picker-trigger${missing ? " missing" : ""}`} disabled={disabled} aria-haspopup="listbox" aria-expanded={open}
          aria-label={`${label}: ${value}${missing ? " (fehlt)" : ""}`} title={missing ? `„${value}“ fehlt in dieser Organisation` : value}>
          <span className="font-picker-value">{value}{missing ? " (fehlt)" : current?.local ? " (lokal)" : ""}</span>
          <ChevronDownRegular />
        </button>
      </PopoverTrigger>
      <PopoverSurface className="font-picker" aria-label={label}>
        <Input size="small" autoFocus value={query} placeholder="Schrift suchen …" contentBefore={<SearchRegular />} role="combobox" aria-label={`${label} suchen`}
          aria-expanded aria-controls={`${id}-list`} aria-autocomplete="list" {...(activeRow?.kind === "font" ? { "aria-activedescendant": optionId(active) } : {})}
          onChange={(_, d) => {
            setQuery(d.value);
            const list = fontRows(families, { query: d.value, recent, ...(inFile ? { inFile } : {}) });
            const i = firstFont(list);
            setActive(i);
            if (listRef.current) listRef.current.scrollTop = 0;
            setScrollTop(0);
          }}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); move(e.key === "ArrowDown" ? 1 : -1); }
            else if (e.key === "PageDown" || e.key === "PageUp") { e.preventDefault(); move((e.key === "PageDown" ? 1 : -1) * Math.floor(LIST_HEIGHT / ROW - 1)); }
            else if (e.key === "Enter") { e.preventDefault(); if (activeRow?.kind === "font") close(activeRow.family); }
            else if (e.key === "Escape") { e.preventDefault(); close(); }
          }} />
        <div ref={listRef} id={`${id}-list`} role="listbox" aria-label={label} className="font-picker-list" style={{ height: Math.min(LIST_HEIGHT, Math.max(ROW, rows.length * ROW)) }}
          onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}>
          <div style={{ height: rows.length * ROW, position: "relative" }}>
            {rows.slice(start, end).map((r, k) => {
              const i = start + k;
              if (r.kind === "header") return <div key={`h${i}`} role="presentation" className="font-picker-header" style={{ top: i * ROW, height: ROW }}>{r.label}</div>;
              const sel = r.family.toLowerCase() === value.toLowerCase();
              return (
                <div key={`f${i}`} id={optionId(i)} role="option" aria-selected={i === active} className={`font-picker-option${i === active ? " active" : ""}`}
                  style={{ top: i * ROW, height: ROW, ...(loadedPreview.has(r.family) ? { fontFamily: `"${cssFamily(r.family)}", var(--fontFamilyBase)` } : {}) }}
                  onMouseDown={(e) => e.preventDefault()} onMouseMove={() => { if (active !== i) setActive(i); }} onClick={() => close(r.family)}>
                  <span className="font-picker-check">{sel && <CheckmarkRegular />}</span>
                  <span className="font-picker-name">{r.family}</span>
                  {r.local && <small className="muted">lokal</small>}
                </div>
              );
            })}
          </div>
          {!rows.length && <p className="hint font-picker-empty">Keine Schrift gefunden.</p>}
        </div>
      </PopoverSurface>
    </Popover>
  );
}

/**
 * Schriftwahl im Text-Abschnitt des Inspektors: wählt in der neuen Familie den Schnitt, der Gewicht und Kursiv am
 * nächsten kommt. Die Live-Vorschau läuft als ein Rückgängig-Schritt (`previewStep`); Esc nimmt ihn ganz zurück,
 * auch gelöste Stil-Verknüpfungen. Ohne `previewStep` (Text in Instanzen) gilt erst die Wahl.
 */
export function TextFontPicker({ st, t, onStyle }: { st: TextStyle; t: TextEditing; onStyle(style: Partial<TextStyle>): void }) {
  const session = useRef<{ step: { end(discard?: boolean): void }; last?: string; weight: number; italic: boolean }>(undefined);
  const pick = (family: string, weight = st.fontWeight ?? 400, italic = /italic/i.test(st.fontStyle)) => {
    const f = t.families.find((x) => x.family === family);
    if (!f) return;
    const best = bestStyle(f.styles, weight, italic);
    onStyle({ fontFamily: f.family, ...(best ? { fontStyle: best.style, fontWeight: best.weight } : {}) });
  };
  const fam = t.families.find((f) => f.family.toLowerCase() === st.fontFamily.toLowerCase());
  return (
    <FontPicker value={fam?.family ?? st.fontFamily} families={t.families} inFile={t.fileFamilies} loadPreview={t.loadPreview}
      onPreview={t.previewStep ? (family) => {
        // Gewicht und Kursiv vom Anfang merken, sonst „verliert“ eine Familie ohne Bold das Bold für alle folgenden
        const s = (session.current ??= { step: t.previewStep!(), weight: st.fontWeight ?? 400, italic: /italic/i.test(st.fontStyle) });
        s.last = family;
        pick(family, s.weight, s.italic);
      } : undefined}
      onCommit={(family) => {
        const s = session.current;
        session.current = undefined;
        if (s) { if (s.last !== family) pick(family, s.weight, s.italic); s.step.end(false); }
        else if (family !== fam?.family) pick(family);
      }}
      onCancel={() => { const s = session.current; session.current = undefined; s?.step.end(true); }} />
  );
}

/** Laufweite in px oder % der Schriftgröße: „2px“ bzw. „5%“ setzen die Einheit, der Umschalter rechnet um */
export function LetterSpacingField({ value, fontSize, onCommit, label = "Laufweite", bind }: { value: LetterSpacing; fontSize: number; onCommit(v: LetterSpacing): void; label?: string; /** Variablen-Symbol (Binden) im Feld */ bind?: React.ReactNode }) {
  const shown = letterSpacingText(value);
  const [text, setText] = useState(shown);
  useEffect(() => setText(shown), [shown, value.unit]);
  const edited = useCommitOnUnmount(() => commit(text));
  const commit = (raw: string) => {
    edited.current = false;
    const p = parseLetterSpacing(raw, value.unit);
    if (!p || (p.value === value.value && p.unit === value.unit)) { setText(shown); return; }
    onCommit(p);
  };
  const other = value.unit === "px" ? "percent" : "px";
  const unitLabel = value.unit === "px" ? "px" : "%";
  return (
    <label className="numfield">
      <span>{label}</span>
      <Input size="small" value={text} aria-label={`${label} in ${unitLabel}`} title="Zahl in der gezeigten Einheit, oder mit Einheit: 2px bzw. 5%"
        contentAfter={<button type="button" className="unit-toggle" aria-label={`Einheit der ${label}: ${unitLabel}, wechseln zu ${other === "px" ? "px" : "%"}`} title={`In ${other === "px" ? "Pixel" : "Prozent der Schriftgröße"} umrechnen`}
          onClick={(e) => { e.preventDefault(); edited.current = false; onCommit(convertLetterSpacing(value, other, fontSize)); }}>{unitLabel}</button>}
        onChange={(_, d) => { edited.current = true; setText(d.value); }} onBlur={() => commit(text)}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit(text);
          else if (e.key === "Escape") { edited.current = false; setText(shown); }
          else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
            e.preventDefault(); e.stopPropagation();
            // px in Zehnteln (Laufweiten sind klein), % in ganzen Schritten; ⇧ zehnfach
            const step = (value.unit === "px" ? 0.1 : 1) * (e.shiftKey ? 10 : 1) * (e.key === "ArrowUp" ? 1 : -1);
            edited.current = false;
            onCommit({ value: Math.round((value.value + step) * 100) / 100, unit: value.unit });
          }
        }} />
      {bind}
    </label>
  );
}

/** Menü mit Figmas Vorgabegrößen neben dem Feld „Größe“ */
export function FontSizePresets({ value, onPick }: { value: number; onPick(size: number): void }) {
  return (
    <Menu checkedValues={{ size: [String(value)] }} onCheckedValueChange={(_, d) => { const n = Number(d.checkedItems[0]); if (n > 0) onPick(n); }} positioning="below-end">
      <MenuTrigger disableButtonEnhancement>
        <Button size="small" appearance="subtle" className="size-presets" icon={<ChevronDownRegular />} aria-label="Vorgabegrößen" title="Vorgabegrößen" />
      </MenuTrigger>
      <MenuPopover>
        <MenuList className="size-presets-list">
          {FONT_SIZE_PRESETS.map((n) => <MenuItemRadio key={n} name="size" value={String(n)}>{n}</MenuItemRadio>)}
        </MenuList>
      </MenuPopover>
    </Menu>
  );
}
