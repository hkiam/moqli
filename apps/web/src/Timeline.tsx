/**
 * Motion-Zeitleiste (Welle 16.2) im Prototyp-Modus: unten einblendbares Panel wie Figma Motion bzw. After Effects
 * light. Zeilen je Ebene und Eigenschaft, Keyframes als Rauten, Abspielkopf ziehen (die Fläche zeigt den Stand zu dem
 * Zeitpunkt, ohne das Dokument zu ändern), Keyframes setzen (◆), ziehen, mehrfach wählen (⇧), löschen, kopieren und
 * einfügen, Easing je Segment über ein Popover, Abspielen/Pause (Leertaste nur mit Fokus in der Zeitleiste), Zoom.
 * Jede Änderung ist ein Rückgängig-Schritt, Ziehen ebenfalls genau einer. Logik in `motiontimeline.ts`.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Button, Menu, MenuItem, MenuList, MenuPopover, MenuTrigger, Select, Tooltip } from "@fluentui/react-components";
import { AddRegular, DismissRegular, PauseRegular, PlayRegular, ZoomInRegular, ZoomOutRegular, ChevronDownRegular, ChevronRightRegular, ArrowPreviousRegular } from "@fluentui/react-icons";
import {
  applyPreset, MOTION_PRESETS, MOTION_PROPS, motionPropLabel, setKeyframeEasing,
  type MoqliDocument, type MotionEasing, type MotionPreset, type MotionProp, type Node, type NodeId, type Spring,
} from "@moqli/model";
import {
  advance, copySelection, deleteSelection, formatMs, keyframeIndexAt, moveSelection, pasteClip, sameRef, scopeMotionIds, scopeOf, snapTime, tickStep,
  timelineEnd, timelineLoops, timelineNodes, toggleKeyframeAt, trackTimes, type MotionClip, type MotionPatch, type TimelineRef,
} from "./motiontimeline.ts";
import { BezierEditor, EASINGS, SpringEditor } from "./PrototypeEditor.tsx";
import { bindVariables } from "./bindpick.ts";
import "./motion.css";

// ---------- Zustand (im Viewer) ----------

export interface MotionTimeline {
  open: boolean;
  setOpen(v: boolean | ((v: boolean) => boolean)): void;
  /** Abspielkopf in ms ab dem Auslösen */
  time: number;
  setTime(t: number): void;
  playing: boolean;
  setPlaying(p: boolean | ((p: boolean) => boolean)): void;
  /** Bildschirm (oberster Frame) der Zeitleiste */
  scope: NodeId | undefined;
  /** Vorschau für die Fläche: animierte Ebenen des Bildschirms und Zeit (nur bei offener Zeitleiste) */
  preview: { ids: NodeId[]; time: number } | undefined;
}

/**
 * Zustand der Zeitleiste. `onDirty` meldet die Ebenen, deren Darstellung sich durch den Abspielkopf ändert (vor dem
 * Neuaufbau der Szene, damit nur deren Bildschirm neu gezeichnet wird).
 */
export function useMotionTimeline({ active, doc, children, selected, onDirty }: { active: boolean; doc: MoqliDocument | undefined; children?: Map<NodeId, Node[]> | undefined; selected: string | undefined; onDirty(ids: NodeId[]): void }): MotionTimeline {
  const [open, setOpen] = useState(false);
  const [time, setTimeState] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [scope, setScope] = useState<NodeId>();
  // Bildschirm folgt der Auswahl (Ebenen in Instanzen: die Instanz); ohne Auswahl bleibt der letzte
  useEffect(() => {
    if (!doc || !selected) return;
    const s = scopeOf(doc, selected.split(";")[0]!);
    if (s) setScope((cur) => (cur === s ? cur : s));
  }, [doc, selected]);
  useEffect(() => { if (scope && doc && !doc.nodes[scope]) setScope(undefined); }, [doc, scope]);
  const ids = useMemo(() => (doc ? scopeMotionIds(doc, scope, children) : []), [doc, scope, children]);
  const on = open && active && !!scope;
  const preview = useMemo(() => (on && ids.length ? { ids, time } : undefined), [on, ids, time]);
  // geänderte Darstellung melden (auch beim Schließen: die zuletzt gezeigten Ebenen)
  const shown = useRef<NodeId[]>([]);
  const dirty = useRef(onDirty);
  dirty.current = onDirty;
  useLayoutEffect(() => {
    const all = [...new Set([...shown.current, ...(preview?.ids ?? [])])];
    shown.current = preview?.ids ?? [];
    if (all.length) dirty.current(all);
  }, [preview]);
  // Abspielen: Zeit weiterzählen, am Ende anhalten bzw. in Schleife
  const docRef = useRef(doc);
  docRef.current = doc;
  useEffect(() => {
    if (!playing || !on) return;
    let raf = 0, last = performance.now();
    const step = (now: number) => {
      const d = docRef.current;
      const end = d ? timelineEnd(d, ids) : 1000;
      const loop = !!d && timelineLoops(d, ids);
      const dt = now - last;
      last = now;
      let done = false;
      setTimeState((t) => { const r = advance(t, dt, end, loop); done = r.done; return r.t; });
      if (done) { setPlaying(false); return; }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [playing, on, ids]);
  useEffect(() => { if (!on) setPlaying(false); }, [on]);
  const setTime = useCallback((t: number) => setTimeState(Math.max(0, Math.round(t))), []);
  return { open: open && active, setOpen, time, setTime, playing, setPlaying, scope, preview };
}

// ---------- Panel ----------

interface Props {
  doc: MoqliDocument;
  tl: MotionTimeline;
  /** gewählte Ebenen (IDs ohne Instanz-Inhalt) */
  selectedIds: NodeId[];
  editable: boolean;
  /** Patch als genau einen Rückgängig-Schritt schreiben */
  write(patch: MotionPatch): void;
  select(id: NodeId): void;
}

const LABEL_W = 200;
const PAD = 12;
/** Zwischenablage der Zeitleiste (nur in diesem Tab, wie Keyframes in Figma) */
let clipboard: MotionClip | undefined;

export function Timeline({ doc, tl, selectedIds, editable, write, select }: Props) {
  const [pxPerSec, setPxPerSec] = useState(240);
  const [sel, setSel] = useState<TimelineRef[]>([]);
  const [collapsed, setCollapsed] = useState<Set<NodeId>>(new Set());
  const [drag, setDrag] = useState<{ x0: number; dt: number; moved: boolean } | undefined>();
  const [easing, setEasing] = useState<{ x: number; y: number; refs: TimelineRef[] } | undefined>();
  const root = useRef<HTMLDivElement>(null);
  const tracks = useRef<HTMLDivElement>(null);
  const nodes = useMemo(() => timelineNodes(doc, tl.scope, selectedIds), [doc, tl.scope, selectedIds]);
  const ids = useMemo(() => nodes.map((n) => n.id), [nodes]);
  const end = timelineEnd(doc, ids);
  const width = PAD * 2 + (end / 1000) * pxPerSec + 80;
  const X = (ms: number) => PAD + (ms / 1000) * pxPerSec;
  const msAt = (clientX: number) => {
    const r = tracks.current!.getBoundingClientRect();
    return ((clientX - r.left + tracks.current!.scrollLeft - LABEL_W - PAD) / pxPerSec) * 1000;
  };
  // Auswahl bereinigen, wenn Keyframes verschwinden (Rückgängig, andere Personen)
  useEffect(() => {
    setSel((s) => { const keep = s.filter((r) => !!doc.nodes[r.nodeId]?.motion?.tracks[r.prop]?.[r.index]); return keep.length === s.length ? s : keep; });
  }, [doc]);

  const commit = (patch: MotionPatch) => { if (editable && Object.keys(patch).length) write(patch); };

  // ----- Abspielkopf -----
  const scrub = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    tl.setPlaying(false);
    const at = (x: number) => tl.setTime(snapTime(msAt(x)));
    at(e.clientX);
    const move = (ev: PointerEvent) => at(ev.clientX);
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  // ----- Keyframes ziehen -----
  const startKey = (e: React.PointerEvent, ref: TimelineRef) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    root.current?.focus({ preventScroll: true });
    const isSel = sel.some((r) => sameRef(r, ref));
    const nextSel = e.shiftKey ? (isSel ? sel.filter((r) => !sameRef(r, ref)) : [...sel, ref]) : isSel ? sel : [ref];
    setSel(nextSel);
    if (!editable || (e.shiftKey && isSel)) return;
    const x0 = e.clientX;
    let state = { x0, dt: 0, moved: false };
    setDrag(state);
    const move = (ev: PointerEvent) => {
      const raw = ((ev.clientX - x0) / pxPerSec) * 1000;
      // am Abspielkopf einrasten (bezogen auf den angefassten Keyframe)
      const n = doc.nodes[ref.nodeId];
      const at = n ? trackTimes(doc, n, ref.prop).find((k) => k.index === ref.index)?.at ?? 0 : 0;
      const tol = (6 / pxPerSec) * 1000;
      const dt = ev.altKey ? Math.round(raw) : snapTime(at + raw, [tl.time], tol) - at;
      state = { x0, dt, moved: state.moved || Math.abs(ev.clientX - x0) > 2 };
      setDrag(state);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setDrag(undefined);
      if (!state.moved || !state.dt) return;
      const r = moveSelection(doc, nextSel, state.dt);
      commit(r.patch);
      setSel(r.sel);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  // ----- Tasten (nur mit Fokus in der Zeitleiste) -----
  const onKey = (e: React.KeyboardEvent) => {
    const t = e.target as HTMLElement;
    if (t.closest("input, select, textarea, .mt-easing")) return;
    const mod = e.metaKey || e.ctrlKey;
    let handled = true;
    if (e.key === " ") tl.setPlaying((p) => !p);
    else if ((e.key === "Delete" || e.key === "Backspace") && sel.length) { commit(deleteSelection(doc, sel)); setSel([]); }
    else if (mod && e.key.toLowerCase() === "c" && sel.length) clipboard = copySelection(doc, sel);
    else if (mod && e.key.toLowerCase() === "x" && sel.length) { clipboard = copySelection(doc, sel); commit(deleteSelection(doc, sel)); setSel([]); }
    else if (mod && e.key.toLowerCase() === "v" && clipboard) commit(pasteClip(doc, clipboard, tl.time, selectedIds.length === 1 ? selectedIds[0] : undefined));
    else if (mod && e.key.toLowerCase() === "a") setSel(nodes.flatMap((n) => MOTION_PROPS.flatMap((p) => trackTimes(doc, n, p.key).map((k) => ({ nodeId: n.id, prop: p.key, index: k.index })))));
    else if (e.key === "Escape" && (sel.length || easing)) { setSel([]); setEasing(undefined); }
    else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      const step = e.shiftKey ? 100 : 10, d = e.key === "ArrowLeft" ? -step : step;
      if (sel.length && editable) { const r = moveSelection(doc, sel, d); commit(r.patch); setSel(r.sel); } else tl.setTime(tl.time + d);
    } else if (e.key === "Home") tl.setTime(0);
    else if (e.key === "End") tl.setTime(end);
    else handled = false;
    if (handled) { e.preventDefault(); e.stopPropagation(); }
  };

  // ⌘/Strg + Mausrad zoomt die Zeitachse
  useEffect(() => {
    const el = tracks.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      setPxPerSec((z) => Math.max(40, Math.min(4000, z * Math.exp(-e.deltaY * 0.002))));
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, []);

  const preset = (p: MotionPreset, direction?: "left" | "right" | "top" | "bottom") => {
    const patch: MotionPatch = {};
    for (const id of selectedIds) { const n = doc.nodes[id]; if (n && n.type !== "page") patch[id] = { motion: applyPreset(n, p, direction ? { direction } : {}) }; }
    commit(patch);
  };
  const addTrack = (n: Node, prop: MotionProp) => commit(toggleKeyframeAt(doc, n.id, prop, tl.time));

  const tick = tickStep(pxPerSec);
  const ticks = Array.from({ length: Math.floor((end + 2000) / tick) + 1 }, (_, i) => i * tick);
  const scopeNode = tl.scope ? doc.nodes[tl.scope] : undefined;
  const offset = (r: TimelineRef) => (drag && sel.some((s) => sameRef(s, r)) ? (drag.dt / 1000) * pxPerSec : 0);

  const diamond = (n: Node, prop: MotionProp, k: { index: number; at: number }, summary = false) => {
    const ref = { nodeId: n.id, prop, index: k.index };
    const on = sel.some((r) => sameRef(r, ref));
    return (
      <button key={`${prop}:${k.index}`} type="button" className={`mt-key${on ? " on" : ""}${summary ? " sum" : ""}`} style={{ left: X(k.at) + offset(ref) }}
        aria-label={`Keyframe ${motionPropLabel(prop)} bei ${formatMs(k.at)}`} title={`${motionPropLabel(prop)} · ${formatMs(k.at)}`}
        onPointerDown={(e) => {
          if (summary) {
            // Raute der Ebenenzeile: alle Keyframes dieser Ebene zu dieser Zeit
            e.stopPropagation();
            const all = MOTION_PROPS.flatMap((p) => trackTimes(doc, n, p.key).filter((x) => Math.abs(x.at - k.at) < 1).map((x) => ({ nodeId: n.id, prop: p.key, index: x.index })));
            setSel(e.shiftKey ? [...sel, ...all.filter((a) => !sel.some((s) => sameRef(s, a)))] : all);
            root.current?.focus({ preventScroll: true });
            return;
          }
          startKey(e, ref);
        }}
        onDoubleClick={(e) => { if (!summary && editable) setEasing({ x: e.clientX, y: e.clientY, refs: sel.some((r) => sameRef(r, ref)) ? sel : [ref] }); }} />
    );
  };

  return (
    <div className="motion-timeline" ref={root} tabIndex={0} role="region" aria-label="Zeitleiste" onKeyDown={onKey}>
      <header className="mt-head">
        <Tooltip content={tl.playing ? "Pause (Leertaste)" : "Abspielen (Leertaste)"} relationship="label">
          <Button size="small" appearance="subtle" icon={tl.playing ? <PauseRegular /> : <PlayRegular />} onClick={() => { if (!tl.playing && tl.time >= end) tl.setTime(0); tl.setPlaying((p) => !p); }} />
        </Tooltip>
        <Tooltip content="Zum Anfang (Pos1)" relationship="label">
          <Button size="small" appearance="subtle" icon={<ArrowPreviousRegular />} onClick={() => tl.setTime(0)} />
        </Tooltip>
        <span className="mt-time" aria-live="off">{formatMs(tl.time)}</span>
        <span className="mt-scope" title="Bildschirm der Zeitleiste">{scopeNode ? scopeNode.name : "Ebene in einem Frame wählen"}</span>
        <div className="spacer" />
        {editable && (
          <Menu>
            <MenuTrigger disableButtonEnhancement>
              <Button size="small" appearance="subtle" disabled={!selectedIds.length}>Vorlagen</Button>
            </MenuTrigger>
            <MenuPopover>
              <MenuList>
                {MOTION_PRESETS.map((p) => p.key === "slide-in"
                  ? (["bottom", "top", "left", "right"] as const).map((d) => <MenuItem key={`${p.key}-${d}`} onClick={() => preset(p.key, d)}>{p.label} {d === "bottom" ? "von unten" : d === "top" ? "von oben" : d === "left" ? "von links" : "von rechts"}</MenuItem>)
                  : <MenuItem key={p.key} onClick={() => preset(p.key)} title={p.hint}>{p.label}</MenuItem>)}
              </MenuList>
            </MenuPopover>
          </Menu>
        )}
        {editable && <Button size="small" appearance="subtle" disabled={!sel.length} onClick={(e) => setEasing({ x: e.clientX, y: e.clientY, refs: sel })}>Verlauf …</Button>}
        <Tooltip content="Verkleinern (⌘ + Mausrad)" relationship="label"><Button size="small" appearance="subtle" icon={<ZoomOutRegular />} onClick={() => setPxPerSec((z) => Math.max(40, z / 1.5))} /></Tooltip>
        <Tooltip content="Vergrößern (⌘ + Mausrad)" relationship="label"><Button size="small" appearance="subtle" icon={<ZoomInRegular />} onClick={() => setPxPerSec((z) => Math.min(4000, z * 1.5))} /></Tooltip>
        <Tooltip content="Zeitleiste schließen" relationship="label"><Button size="small" appearance="subtle" icon={<DismissRegular />} onClick={() => tl.setOpen(false)} /></Tooltip>
      </header>
      <div className="mt-body" ref={tracks}>
        <div className="mt-grid" style={{ width: LABEL_W + width }}>
          <div className="mt-row mt-ruler">
            <div className="mt-label" />
            <div className="mt-lane" style={{ width }} onPointerDown={scrub}>
              {ticks.map((t) => <span key={t} className="mt-tick" style={{ left: X(t) }}>{t % 1000 === 0 ? `${t / 1000} s` : tick >= 100 ? `${(t / 1000).toFixed(tick >= 250 ? 2 : 1).replace(".", ",")}` : ""}</span>)}
              <span className="mt-end" style={{ left: X(end) }} />
            </div>
          </div>
          {!nodes.length && <p className="hint mt-empty">{tl.scope ? "Noch keine Animation. Ebene wählen und eine Vorlage anwenden oder im Inspektor unter „Animation“ mit ◆ Keyframes setzen." : "Wähle eine Ebene in einem Frame, um ihre Animation zu bearbeiten."}</p>}
          {nodes.map((n) => {
            const props = MOTION_PROPS.filter((p) => n.motion?.tracks[p.key]?.length);
            const open = !collapsed.has(n.id);
            const all = props.flatMap((p) => trackTimes(doc, n, p.key).map((k) => ({ ...k, prop: p.key })));
            const times = [...new Map(all.map((k) => [Math.round(k.at), k])).values()];
            const missing = MOTION_PROPS.filter((p) => !props.includes(p));
            return (
              <div key={n.id} className={`mt-node${selectedIds.includes(n.id) ? " selected" : ""}`}>
                <div className="mt-row mt-node-row">
                  <div className="mt-label">
                    <button type="button" className="mt-caret" aria-label={open ? "Einklappen" : "Aufklappen"} onClick={() => setCollapsed((s) => { const c = new Set(s); if (!c.delete(n.id)) c.add(n.id); return c; })}>{open ? <ChevronDownRegular /> : <ChevronRightRegular />}</button>
                    <button type="button" className="mt-name" onClick={() => select(n.id)} title={n.name}>{n.name}</button>
                    {editable && (
                      <Menu>
                        <MenuTrigger disableButtonEnhancement><Button size="small" appearance="subtle" icon={<AddRegular />} aria-label="Eigenschaft animieren" disabled={!missing.length} /></MenuTrigger>
                        <MenuPopover><MenuList>{missing.map((p) => <MenuItem key={p.key} onClick={() => addTrack(n, p.key)}>{p.label}</MenuItem>)}</MenuList></MenuPopover>
                      </Menu>
                    )}
                  </div>
                  <div className="mt-lane" style={{ width }} onPointerDown={(e) => { if (e.target === e.currentTarget) { setSel([]); scrub(e); } }}>
                    {n.motion?.delay ? <span className="mt-delay" style={{ left: X(0), width: X(n.motion.delay) - X(0) }} title={`Verzögerung ${formatMs(n.motion.delay)}`} /> : null}
                    {times.length > 1 && <span className="mt-bar" style={{ left: X(times[0]!.at), width: X(times[times.length - 1]!.at) - X(times[0]!.at) }} />}
                    {!open && times.map((k) => diamond(n, k.prop, k, true))}
                  </div>
                </div>
                {open && props.map((p) => {
                  const ks = trackTimes(doc, n, p.key);
                  const here = keyframeIndexAt(doc, n, p.key, tl.time) !== undefined;
                  return (
                    <div key={p.key} className="mt-row mt-prop-row">
                      <div className="mt-label">
                        <span className="mt-prop">{p.label}</span>
                        {editable && <button type="button" className={`mt-set${here ? " on" : ""}`} aria-pressed={here} title={here ? "Keyframe am Abspielkopf entfernen" : "Keyframe am Abspielkopf setzen"} onClick={() => commit(toggleKeyframeAt(doc, n.id, p.key, tl.time))}>◆</button>}
                      </div>
                      <div className="mt-lane" style={{ width }} onPointerDown={(e) => { if (e.target === e.currentTarget) { setSel([]); scrub(e); } }}>
                        {ks.slice(0, -1).map((k, i) => {
                          const next = ks[i + 1]!;
                          const ref = { nodeId: n.id, prop: p.key, index: k.index };
                          return <span key={`seg${k.index}`} className={`mt-seg${k.kf.easing ? " eased" : ""}`} style={{ left: X(k.at) + offset(ref), width: Math.max(0, X(next.at) - X(k.at) + offset({ ...ref, index: next.index }) - offset(ref)) }}
                            title={`Verlauf: ${easingName(k.kf.easing)}${k.kf.timing ? ` · Dauer aus Variable` : ""} (Klick zum Ändern)`}
                            onPointerDown={(e) => { e.stopPropagation(); if (editable) setEasing({ x: e.clientX, y: e.clientY, refs: [ref] }); }} />;
                        })}
                        {ks.map((k) => diamond(n, p.key, k))}
                      </div>
                    </div>
                  );
                })}
              </div>
            );
          })}
          <span className="mt-playhead" style={{ left: LABEL_W + X(tl.time) }} />
        </div>
      </div>
      {easing && <EasingPopover doc={doc} at={easing} onClose={() => setEasing(undefined)} onApply={(e, timing) => commit(easingPatch(doc, easing.refs, e, timing))} />}
    </div>
  );
}

function easingPatch(doc: MoqliDocument, refs: TimelineRef[], e: MotionEasing | undefined, timing: string | null | undefined): MotionPatch {
  const out: MotionPatch = {};
  const byNode = new Map<NodeId, TimelineRef[]>();
  for (const r of refs) byNode.set(r.nodeId, [...(byNode.get(r.nodeId) ?? []), r]);
  for (const [id, rs] of byNode) {
    const m = doc.nodes[id]?.motion;
    if (m) out[id] = { motion: setKeyframeEasing(m, rs.map((r) => ({ prop: r.prop, index: r.index })), e, timing) };
  }
  return out;
}

type Bez = [number, number, number, number];
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Name eines Verlaufs (für Tooltips) */
export function easingName(e: MotionEasing | undefined): string {
  if (!e) return "Standard (beschleunigen und abbremsen)";
  if ("variable" in e) return "Variable";
  const hit = EASINGS.find(([, , v]) => ("curve" in e ? Array.isArray(v) && same(v, e.curve) : !Array.isArray(v) && same(v, e.spring)));
  return hit?.[1] ?? ("curve" in e ? `cubic-bezier(${e.curve.join(", ")})` : "eigene Feder");
}

/** Auswahl im Popover: Schlüssel aus EASINGS, „default“, „custom“, „custom-spring“ oder „var:<id>“ */
function easingKey(e: MotionEasing | undefined): string {
  if (!e) return "default";
  if ("variable" in e) return `var:${e.variable}`;
  const hit = EASINGS.find(([, , v]) => ("curve" in e ? Array.isArray(v) && same(v, e.curve) : !Array.isArray(v) && same(v, e.spring)));
  return hit?.[0] ?? ("curve" in e ? "custom" : "custom-spring");
}

/**
 * Verlauf eines Segments (ab dem gewählten Keyframe): Vorgaben, eigene Kurve (Editor aus dem Prototyp), eigene Feder,
 * Easing-Variable; dazu die Segmentdauer aus einer Timing-Variable. Gilt für alle gewählten Keyframes.
 */
function EasingPopover({ doc, at, onApply, onClose }: { doc: MoqliDocument; at: { x: number; y: number; refs: TimelineRef[] }; onApply(e: MotionEasing | undefined, timing?: string | null): void; onClose(): void }) {
  const first = at.refs[0];
  const kf = first ? doc.nodes[first.nodeId]?.motion?.tracks[first.prop]?.[first.index] : undefined;
  const easingVars = useMemo(() => bindVariables(doc, "easing"), [doc.variables, doc.variableCollections]); // eslint-disable-line react-hooks/exhaustive-deps
  const timingVars = useMemo(() => bindVariables(doc, "timing"), [doc.variables, doc.variableCollections]); // eslint-disable-line react-hooks/exhaustive-deps
  const [own, setOwn] = useState<string>();
  const derived = easingKey(kf?.easing);
  const key = own && (own === "custom" ? kf?.easing && "curve" in kf.easing : own === "custom-spring" ? kf?.easing && "spring" in kf.easing : false) ? own : derived;
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const down = (e: PointerEvent) => { if (box.current && !box.current.contains(e.target as globalThis.Node)) onClose(); };
    const t = setTimeout(() => window.addEventListener("pointerdown", down), 0);
    return () => { clearTimeout(t); window.removeEventListener("pointerdown", down); };
  }, [onClose]);
  const pos = { left: Math.max(8, Math.min(window.innerWidth - 300, at.x - 140)), top: Math.max(8, at.y - 360) };
  if (!kf) return null;
  return (
    <div className="mt-easing proto-edit" ref={box} style={pos} role="dialog" aria-label="Verlauf des Segments" onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }}>
      <div className="row">
        <strong>Verlauf</strong>
        <span className="hint">{at.refs.length > 1 ? `${at.refs.length} Keyframes` : `${motionPropLabel(first!.prop)} · ab ${formatMs(kf.t)}`}</span>
        <div className="spacer" />
        <Button size="small" appearance="subtle" icon={<DismissRegular />} aria-label="Schließen" onClick={onClose} />
      </div>
      <Select size="small" aria-label="Verlauf" value={key} onChange={(_, d) => {
        const v = d.value;
        setOwn(v === "custom" || v === "custom-spring" ? v : undefined);
        if (v === "default") onApply(undefined);
        else if (v.startsWith("var:")) onApply({ variable: v.slice(4) });
        else if (v === "custom") onApply({ curve: kf.easing && "curve" in kf.easing ? kf.easing.curve : [0.42, 0, 0.58, 1] });
        else if (v === "custom-spring") onApply({ spring: kf.easing && "spring" in kf.easing ? kf.easing.spring : { mass: 1, stiffness: 300, damping: 20 } });
        else { const hit = EASINGS.find(([k]) => k === v); if (hit) onApply(Array.isArray(hit[2]) ? { curve: hit[2] as Bez } : { spring: hit[2] as Spring }); }
      }}>
        <option value="default">Standard (beschleunigen und abbremsen)</option>
        {EASINGS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        <option value="custom">Eigene Kurve …</option>
        <option value="custom-spring">Eigene Feder …</option>
        {easingVars.length > 0 && <optgroup label="Easing-Variablen">{easingVars.map((v) => <option key={v.id} value={`var:${v.id}`}>{v.name}</option>)}</optgroup>}
        {key.startsWith("var:") && !easingVars.some((v) => `var:${v.id}` === key) && <option value={key}>Variable fehlt</option>}
      </Select>
      {key === "custom" && kf.easing && "curve" in kf.easing && <BezierEditor value={kf.easing.curve} disabled={false} onChange={(curve) => onApply({ curve })} />}
      {key === "custom-spring" && kf.easing && "spring" in kf.easing && <SpringEditor value={kf.easing.spring} disabled={false} onChange={(spring) => onApply({ spring })} />}
      <label className="numfield wide"><span>Dauer</span>
        <Select size="small" aria-label="Dauer aus Timing-Variable" value={kf.timing ?? ""} onChange={(_, d) => onApply(kf.easing, d.value || null)}>
          <option value="">Bis zum nächsten Keyframe</option>
          {timingVars.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
        </Select>
      </label>
      {!timingVars.length && <p className="hint">Mit Timing-Variablen (Variablen › Timing) lässt sich die Dauer des Segments binden.</p>}
    </div>
  );
}
