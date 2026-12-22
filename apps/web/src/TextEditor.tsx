/**
 * Text direkt auf der Zeichenfläche bearbeiten: ein durchsichtiges Eingabefeld liegt genau über dem Textknoten
 * (gleiche Matrix, Schrift, Zeilenhöhe, Laufweite). Sichtbar ist die echte Darstellung der Zeichenfläche,
 * die nach jeder Eingabe neu gesetzt wird; vom Feld sieht man nur Cursor und Markierung.
 * Esc oder ⌘/Strg+Enter übernimmt (wie in Figma), ebenso ein Klick daneben; ⇧Esc verwirft die ganze Bearbeitung.
 * Die Bearbeitung ist ein Rückgängig-Schritt: ⌘/Strg+Z danach stellt den Ausgangstext wieder her.
 *
 * Cursor und Markierung (Welle 8.2): Mit geladener Schrift (`lib`) zeichnet der Editor beide selbst – aus demselben
 * Satz wie der Renderer (`layoutText(…).caret`). So stimmen sie auch bei Abschnitten mit eigener Schrift und Größe,
 * bei Listen (Einzug) und im Blocksatz, wo das Textfeld des Browsers anders umbricht. Klicken, Ziehen, Doppel- und
 * Dreifachklick, ↑/↓ sowie Zeilenanfang/-ende rechnen ebenfalls mit diesem Satz; alles andere (Tippen, ←/→,
 * Wortsprünge, Kopieren, Eingabemethoden) bleibt beim Textfeld. Rechts-nach-links-Text nutzt weiter das Textfeld.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { TextHistory } from "./texthistory.ts";
import type { Matrix, Node } from "@moqli/model";
import { caretPos, indexAt, layoutText, lineEdge, moveLine, selectionRects, wordAt, type CaretLine, type FontLibrary } from "@moqli/text";
import type { ViewStore } from "./CanvasView.tsx";
import { cssFamily } from "./fonts.ts";
import { commandFor, matches } from "./shortcuts.ts";
import { pathBox, pathXAt, type PathLayout } from "./textpath-tool.ts";

/** Tastenkürzel für den Stil der Auswahl */
/** Textkürzel beim Bearbeiten: Auszeichnung (⌘B/I/U, ⇧⌘X) und die Befehle der Gruppe „Text“ (Welle 8.7) */
export type TextShortcut = "bold" | "italic" | "underline" | "strikethrough" | TextCommand;
/** Befehle der Gruppe „Text“, die auch beim Bearbeiten greifen; ⌘K setzt dort einen Link */
export const TEXT_COMMANDS = ["text.alignLeft", "text.alignCenter", "text.alignRight", "text.alignJustify", "text.listOrdered", "text.listUnordered", "text.sizeDown", "text.sizeUp", "text.link"] as const;
export type TextCommand = (typeof TEXT_COMMANDS)[number];

/** Bedienelemente, die das Bearbeiten nicht beenden (Inspektor und seine Aufklappmenüs) */
const KEEPS_EDITING = ".panel.right, [data-portal-node], .fui-Portal";

/** Zeilen des gesetzten Texts für den aktuellen Inhalt des Felds (undefined: Textfeld zeigt Cursor selbst) */
export function caretLines(lib: FontLibrary | undefined, node: Node, value: string): CaretLine[] | undefined {
  return caretLayout(lib, node, value)?.lines;
}

/** Wie `caretLines`, bei Text auf Pfad (Welle 17.4) mit der Lage der Zeile auf dem Pfad */
function caretLayout(lib: FontLibrary | undefined, node: Node, value: string): { lines: CaretLine[]; onPath?: PathLayout } | undefined {
  const t = node.text;
  if (!lib || !t) return undefined;
  // Runs können dem Inhalt kurz hinterherhinken (Eingaben warten ggf. auf die Schrift): auf den Inhalt kürzen
  const runs = t.runs?.filter((r) => r.start < value.length).map((r) => ({ ...r, end: Math.min(r.end, value.length) }));
  try {
    const r = layoutText(lib, { ...t, characters: value, ...(runs ? { runs } : {}) }, node.size);
    return r.direction === "rtl" ? undefined : { lines: r.caret, ...(r.onPath ? { onPath: r.onPath } : {}) };
  } catch { return undefined; }
}

export function TextEditor({ store, world, node, lineHeight, lib, onChange, onDone, onDiscard, onSelection, onShortcut, takeEarly }: {
  store: ViewStore; world: Matrix; node: Node; lineHeight: number;
  /** geladene Schriften: Cursor und Markierung nach dem Satz des Renderers */
  lib?: FontLibrary;
  /** Tasten, die vor dem Einblenden des Felds getippt wurden (werden angehängt statt verloren zu gehen) */
  takeEarly?(): string;
  onChange(characters: string): void; onDone(): void;
  /** Bearbeitung verwerfen (⇧Esc): Ausgangstext wiederherstellen */
  onDiscard?(): void;
  /** Auswahl im Text (UTF-16-Indizes) – für Stil je Abschnitt */
  onSelection?(range: [number, number]): void;
  onShortcut?(kind: TextShortcut, range: [number, number]): void;
}) {
  const v = useSyncExternalStore(store.subscribe, store.get);
  const ref = useRef<HTMLTextAreaElement>(null);
  const [value, setValue] = useState(node.text?.characters ?? "");
  const done = useRef(false);
  const finish = () => { if (!done.current) { done.current = true; onDone(); } };
  const discard = () => { if (!done.current) { done.current = true; (onDiscard ?? onDone)(); } };
  const [sel, setSel] = useState<[number, number]>([0, 0]);
  /** Rückgängig innerhalb der Bearbeitung in Tippschritten (wie Figma) */
  const history = useRef(new TextHistory());
  const lastSel = useRef<[number, number]>([0, 0]);
  const report = () => { const el = ref.current; if (el) { lastSel.current = [el.selectionStart, el.selectionEnd]; setSel((s) => (s[0] === el.selectionStart && s[1] === el.selectionEnd ? s : [el.selectionStart, el.selectionEnd])); onSelection?.([el.selectionStart, el.selectionEnd]); } };
  const laid = useMemo(() => caretLayout(lib, node, value), [lib, node, value]);
  const lines = laid?.lines;
  /** Text auf Pfad: Cursor und Markierung folgen dem Pfad */
  const onPath = node.text?.path && laid?.onPath ? { tp: node.text.path, at: laid.onPath } : undefined;
  /** x-Ziel für ↑/↓ (bleibt über mehrere Zeilen erhalten) */
  const goalX = useRef<number | undefined>(undefined);
  /** Ziehen mit der Maus: fester Anfang der Markierung */
  const drag = useRef<{ anchor: number; word?: [number, number] } | undefined>(undefined);
  // Markierung ändert sich auch ohne select-Ereignis (Tippen, Tasten): nach jeder Änderung neu lesen
  useEffect(() => {
    const on = () => { if (document.activeElement === ref.current) report(); };
    document.addEventListener("selectionchange", on);
    return () => document.removeEventListener("selectionchange", on);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  /** Markierung setzen: `focus` ist das bewegte Ende, `anchor` das feste */
  const place = (anchor: number, focus: number) => {
    const el = ref.current;
    if (!el) return;
    el.setSelectionRange(Math.min(anchor, focus), Math.max(anchor, focus), focus < anchor ? "backward" : "forward");
    report();
  };
  const anchorOf = (el: HTMLTextAreaElement) => (el.selectionDirection === "backward" ? el.selectionEnd : el.selectionStart);
  const focusOf = (el: HTMLTextAreaElement) => (el.selectionDirection === "backward" ? el.selectionStart : el.selectionEnd);
  /** Bildschirmpunkt → lokale Koordinaten des Textknotens (Umkehrung der Matrix des Felds, auch gedreht) */
  const toIndex = (clientX: number, clientY: number) => {
    const el = ref.current, box = el?.parentElement?.getBoundingClientRect();
    if (!lines || !box) return 0;
    const z = store.get().zoom, vx = store.get().x, vy = store.get().y, m = world;
    const [a, b, c, d] = [m[0] * z, m[1] * z, m[2] * z, m[3] * z];
    const px = clientX - box.left - (m[4] - vx) * z, py = clientY - box.top - (m[5] - vy) * z;
    const det = a * d - b * c || 1;
    const lx = (d * px - c * py) / det, ly = (a * py - b * px) / det;
    if (onPath && lines[0]) return indexAt(lines, pathXAt(onPath.tp, onPath.at, { x: lx, y: ly }), lines[0].baseline);
    return indexAt(lines, lx, ly);
  };
  // Klicken und Ziehen: Maus-Ereignisse (nur sie tragen die Klickzahl; preventDefault verhindert den Cursor des Felds)
  const onMouseDown = (e: React.MouseEvent<HTMLTextAreaElement>) => {
    const el = e.currentTarget;
    if (!lines || e.button !== 0) return;
    e.preventDefault();
    el.focus();
    goalX.current = undefined;
    const i = toIndex(e.clientX, e.clientY);
    if (e.detail >= 3) {
      // Dreifachklick: ganzer Absatz
      const s = value.lastIndexOf("\n", i - 1) + 1, n = value.indexOf("\n", i);
      place(s, n < 0 ? value.length : n);
      return;
    }
    if (e.detail === 2) { const w = wordAt(value, i); drag.current = { anchor: w[0], word: w }; place(w[0], w[1]); }
    else if (e.shiftKey) { drag.current = { anchor: anchorOf(el) }; place(drag.current.anchor, i); }
    else { drag.current = { anchor: i }; place(i, i); }
    const move = (ev: MouseEvent) => {
      const dr = drag.current;
      if (!dr) return;
      const k = toIndex(ev.clientX, ev.clientY);
      // nach Doppelklick wortweise erweitern
      if (dr.word) { const w = wordAt(value, k); if (k < dr.word[0]) place(dr.word[1], w[0]); else place(dr.word[0], Math.max(w[1], dr.word[1])); }
      else place(dr.anchor, k);
    };
    const up = () => { drag.current = undefined; window.removeEventListener("mousemove", move); window.removeEventListener("mouseup", up); };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };
  /** ↑/↓, Pos1/Ende und ⌘←/⌘→ nach den gesetzten Zeilen; true = behandelt */
  const lineKey = (e: React.KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (!lines || e.altKey || e.nativeEvent.isComposing) return false;
    const el = e.currentTarget, mac = /Mac|iP/.test(navigator.platform);
    const focus = focusOf(el), collapsed = el.selectionStart === el.selectionEnd;
    let to: number | undefined;
    if ((e.key === "ArrowUp" || e.key === "ArrowDown") && !e.metaKey && !e.ctrlKey) {
      // ohne ⇧ springt eine Markierung erst an ihr Ende in Richtung der Taste
      const from = e.shiftKey || collapsed ? focus : e.key === "ArrowUp" ? el.selectionStart : el.selectionEnd;
      const m = moveLine(lines, from, e.key === "ArrowUp" ? -1 : 1, value.length, goalX.current);
      goalX.current = m.goalX;
      to = m.index;
    } else if ((e.key === "Home" || e.key === "End") && !e.metaKey && !e.ctrlKey || mac && e.metaKey && !e.ctrlKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
      to = lineEdge(lines, focus, e.key === "Home" || e.key === "ArrowLeft" ? "start" : "end");
      goalX.current = undefined;
    }
    if (to === undefined) { goalX.current = undefined; return false; }
    e.preventDefault();
    place(e.shiftKey ? anchorOf(el) : to, to);
    return true;
  };
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    const early = takeEarly?.();
    if (early) {
      const nv = value + early;
      setValue(nv);
      onChange(nv);
      requestAnimationFrame(() => { el.setSelectionRange(nv.length, nv.length); report(); });
    } else { el.select(); report(); }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Fokus im Inspektor: Bearbeiten (und Auswahl) bleibt; beendet wird mit dem nächsten Klick außerhalb
  const away = useRef<(() => void) | undefined>(undefined);
  useEffect(() => () => away.current?.(), []);
  const onBlur = (e: React.FocusEvent<HTMLTextAreaElement>) => {
    const to = e.relatedTarget as Element | null;
    if (!to?.closest(KEEPS_EDITING)) { finish(); return; }
    const onDown = (ev: PointerEvent) => {
      const t = ev.target as Element | null;
      if (t === ref.current || t?.closest(KEEPS_EDITING)) return;
      away.current?.();
      finish();
    };
    document.addEventListener("pointerdown", onDown, true);
    away.current = () => { document.removeEventListener("pointerdown", onDown, true); away.current = undefined; };
  };
  // Das Feld darf nie scrollen: Inhalt und Darstellung auf der Zeichenfläche müssen deckungsgleich bleiben
  useLayoutEffect(() => { const el = ref.current; if (el) { el.scrollLeft = 0; el.scrollTop = 0; } });

  const t = node.text;
  if (!t) return null;
  const st = t.style;
  const z = v.zoom, m = world;
  const transform = `matrix(${m[0] * z}, ${m[1] * z}, ${m[2] * z}, ${m[3] * z}, ${(m[4] - v.x) * z}, ${(m[5] - v.y) * z})`;
  const caret = lines && sel[0] === sel[1] ? caretPos(lines, sel[0]) : undefined;
  const rects = lines && sel[0] !== sel[1] ? selectionRects(lines, sel[0], sel[1], st.fontSize / 4) : [];
  const autoW = t.autoResize === "width-and-height";
  const contentH = node.derived?.text?.layoutSize.y ?? lineHeight;
  const va = st.verticalAlign ?? "top";
  const fixedH = t.autoResize === "none" || t.autoResize === "truncate";
  const padTop = fixedH ? (va === "center" ? (node.size.y - contentH) / 2 : va === "bottom" ? node.size.y - contentH : 0) : 0;
  return (
    <div className="pins">
      {lines && (
        <div className="text-caret-layer" style={{ transform }} aria-hidden>
          {onPath && lines[0] ? <>
            {sel[0] !== sel[1] && Array.from({ length: Math.abs(sel[1] - sel[0]) }, (_, k) => {
              const i = Math.min(sel[0], sel[1]) + k, l = lines[0]!;
              const x0 = caretPos(lines, i)?.x ?? 0, x1 = caretPos(lines, i + 1)?.x ?? x0;
              if (x1 <= x0) return null;
              const b = pathBox(onPath.tp, onPath.at, x0, x1, l.top, l.height, l.baseline);
              return <div key={i} className="text-sel" style={{ left: 0, top: 0, width: b.w + 0.5, height: b.h, transformOrigin: "0 0", transform: `translate(${b.x}px, ${b.y}px) rotate(${b.angle}rad)` }} />;
            })}
            {caret && (() => {
              const l = lines[0]!, b = pathBox(onPath.tp, onPath.at, caret.x, caret.x, l.top, l.height, l.baseline);
              return <div key={`${sel[0]}|${value.length}`} className="text-caret" style={{ left: 0, top: 0, height: b.h, width: Math.max(1, 1 / Math.hypot(m[0], m[1]) / z), transformOrigin: "0 0", transform: `translate(${b.x}px, ${b.y}px) rotate(${b.angle}rad)` }} />;
            })()}
          </> : <>
          {rects.map((r, i) => <div key={i} className="text-sel" style={{ left: r.x, top: r.y, width: r.w, height: r.h }} />)}
          {caret && <div key={`${sel[0]}|${value.length}`} className="text-caret" style={{ left: caret.x, top: caret.top, height: caret.height, width: Math.max(1, 1 / Math.hypot(m[0], m[1]) / z) }} />}
          </>}
        </div>
      )}
      <textarea ref={ref} className={lines ? "text-editor own-caret" : "text-editor"} value={value} spellCheck lang={document.documentElement.lang || "de"} aria-label="Text bearbeiten"
        style={{
          transform,
          // links ausgerichtet: Luft nach rechts, damit das Feld beim Tippen nie zu schmal ist
          width: onPath ? node.size.x : autoW && (st.textAlign ?? "left") === "left" ? Math.max(node.size.x, 2) + 4 * st.fontSize : node.size.x,
          height: Math.max(node.size.y, lineHeight),
          paddingTop: Math.max(0, padTop),
          fontFamily: `"${cssFamily(st.fontFamily)}", "${cssFamily("Inter")}", sans-serif`,
          fontWeight: st.fontWeight ?? 400,
          fontStyle: /italic/i.test(st.fontStyle) ? "italic" : "normal",
          fontSize: st.fontSize,
          lineHeight: `${lineHeight}px`,
          letterSpacing: st.letterSpacing.unit === "px" ? `${st.letterSpacing.value}px` : `${st.letterSpacing.value / 100}em`,
          textAlign: st.textAlign === "justify" ? "left" : (st.textAlign ?? "left"),
          textTransform: st.textCase === "upper" ? "uppercase" : st.textCase === "lower" ? "lowercase" : st.textCase === "title" ? "capitalize" : "none",
          whiteSpace: autoW ? "pre" : "pre-wrap",
        }}
        onChange={(e) => {
          history.current.change({ value, sel: lastSel.current }, e.target.value);
          setValue(e.target.value); onChange(e.target.value); report();
          history.current.settle(e.target.selectionStart);
        }}
        onScroll={(e) => { e.currentTarget.scrollLeft = 0; e.currentTarget.scrollTop = 0; }}
        onBlur={onBlur}
        onFocus={() => away.current?.()}
        onSelect={report}
        onPointerDown={(e) => e.stopPropagation()} onMouseDown={onMouseDown}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (lineKey(e)) return;
          if (e.key === "Escape" && e.shiftKey) { e.preventDefault(); discard(); return; }
          if (e.key === "Escape" || (e.key === "Enter" && (e.metaKey || e.ctrlKey))) { e.preventDefault(); finish(); return; }
          const mod = e.metaKey || e.ctrlKey;
          // ⌘Z / ⌘⇧Z (⌃Y): Tippschritte statt einzelner Zeichen; leer bleibt der Text, wie er ist
          const key = e.key.toLowerCase();
          if (mod && !e.altKey && (key === "z" || (key === "y" && !e.shiftKey))) {
            e.preventDefault();
            const el = e.currentTarget;
            const cur = { value, sel: [el.selectionStart, el.selectionEnd] as [number, number] };
            const s = key === "z" && !e.shiftKey ? history.current.undo(cur) : history.current.redo(cur);
            if (s) {
              setValue(s.value);
              onChange(s.value);
              requestAnimationFrame(() => { el.setSelectionRange(s.sel[0], s.sel[1]); report(); history.current.settle(s.sel[0]); });
            }
            return;
          }
          const kind = mod && !e.altKey ? (e.shiftKey ? ({ x: "strikethrough" } as const) : ({ b: "bold", i: "italic", u: "underline" } as const))[e.key.toLowerCase() as "b"] : undefined;
          if (kind && onShortcut) { e.preventDefault(); onShortcut(kind, [e.currentTarget.selectionStart, e.currentTarget.selectionEnd]); return; }
          // Ausrichten, Listen, Schriftgröße; ⌘K (sonst „Befehle und KI“) setzt im Text einen Link
          const cmd = onShortcut && ((commandFor(e.nativeEvent, TEXT_COMMANDS) as TextCommand | undefined) ?? (matches(e.nativeEvent, "edit.palette") ? "text.link" : undefined));
          if (cmd) { e.preventDefault(); onShortcut(cmd, [e.currentTarget.selectionStart, e.currentTarget.selectionEnd]); }
        }} />
    </div>
  );
}
