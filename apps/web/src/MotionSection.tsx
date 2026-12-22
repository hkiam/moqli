/**
 * Abschnitt „Animation“ im Inspektor (Prototyp-Modus, Welle 16.2/16.3): Vorlagen mit einem Klick, Auslöser,
 * Wiederholen, Verzögerung und Dauer; je Eigenschaft der Wert am Abspielkopf mit ◆ zum Setzen bzw. Entfernen eines
 * Keyframes. Ein geänderter Wert setzt einen Keyframe am Abspielkopf (wie in After Effects bei aktiver Stoppuhr).
 * Jede Änderung ist genau ein Rückgängig-Schritt.
 */
import { useEffect, useState } from "react";
import { Button, Select } from "@fluentui/react-components";
import { TimelineRegular } from "@fluentui/react-icons";
import { applyPreset, MOTION_PRESETS, MOTION_PROPS, type Color, type MoqliDocument, type MotionPreset, type MotionProp, type Node, type NodeMotion } from "@moqli/model";
import { formatMs, keyframeAt, keyframeIndexAt, toggleKeyframeAt, valueAt } from "./motiontimeline.ts";

interface Props {
  doc: MoqliDocument;
  node: Node;
  /** Abspielkopf der Zeitleiste (ms) */
  time: number;
  readOnly?: boolean;
  onChange(patch: Partial<Node>): void;
  timelineOpen: boolean;
  onOpenTimeline(): void;
  /** Vorlage auf alle gewählten Ebenen anwenden (je Ebene von ihren eigenen Werten aus); ohne: nur diese Ebene */
  onPreset?(p: MotionPreset, direction: "bottom" | "top" | "left" | "right"): void;
  /** Zahl der gewählten Ebenen (für die Beschriftung der Vorlagen) */
  count?: number;
}

const hex = (c: Color) => `#${[c.r, c.g, c.b].map((x) => Math.round(Math.max(0, Math.min(1, x)) * 255).toString(16).padStart(2, "0")).join("")}`;
const fromHex = (s: string, a = 1): Color | undefined => {
  const m = /^#?([0-9a-f]{6})$/i.exec(s.trim());
  if (!m) return undefined;
  const v = parseInt(m[1]!, 16);
  return { r: ((v >> 16) & 255) / 255, g: ((v >> 8) & 255) / 255, b: (v & 255) / 255, a };
};
/** Anzeige je Eigenschaft: Deckkraft in %, Drehung in Grad, Skalierung als Faktor */
const shown = (p: MotionProp, v: number) => (p === "opacity" ? Math.round(v * 1000) / 10 : Math.round(v * 100) / 100);
const parsed = (p: MotionProp, s: string): number | undefined => {
  const n = Number(s.replace(",", ".").replace(/[%°×x\s]/g, ""));
  return Number.isFinite(n) ? (p === "opacity" ? Math.max(0, Math.min(100, n)) / 100 : n) : undefined;
};
const UNIT: Partial<Record<MotionProp, string>> = { opacity: "%", rotation: "°", scale: "×" };

export function MotionSection({ doc, node, time, readOnly = false, onChange, timelineOpen, onOpenTimeline, onPreset, count = 1 }: Props) {
  const m = node.motion;
  const [dir, setDir] = useState<"bottom" | "top" | "left" | "right">("bottom");
  const set = (next: NodeMotion | undefined) => onChange({ motion: next });
  const patch = (p: Partial<NodeMotion>) => {
    const next: NodeMotion = { ...(m ?? { tracks: {} }), ...p };
    for (const k of Object.keys(next) as (keyof NodeMotion)[]) if (next[k] === undefined) delete next[k];
    set(next);
  };
  const preset = (p: MotionPreset) => (onPreset ? onPreset(p, dir) : set(applyPreset(node, p, p === "slide-in" ? { direction: dir } : {})));
  const fromPatch = (r: Record<string, { motion: NodeMotion | undefined }>) => { const x = r[node.id]; if (x) set(x.motion); };
  const local = Math.max(0, time - (m?.delay ?? 0));
  return (
    <section className="edit-props motion-edit" aria-label="Animation">
      {!readOnly && (
        <>
          <div className="row">
            {MOTION_PRESETS.map((p) => <Button key={p.key} size="small" title={count > 1 ? `${p.hint} – für ${count} Ebenen` : p.hint} onClick={() => preset(p.key)}>{p.label}</Button>)}
            <Select size="small" aria-label="Richtung für Gleiten" value={dir} onChange={(_, d) => setDir(d.value as typeof dir)}>
              <option value="bottom">Gleiten von unten</option><option value="top">von oben</option><option value="left">von links</option><option value="right">von rechts</option>
            </Select>
          </div>
        </>
      )}
      {m && (
        <>
          <label className="numfield wide"><span>Auslöser</span>
            <Select size="small" value={m.trigger ?? "appear"} disabled={readOnly} onChange={(_, d) => patch({ trigger: d.value === "action" ? "action" : undefined })}>
              <option value="appear">Beim Erscheinen des Frames</option>
              <option value="action">Über Interaktion („Animation abspielen“)</option>
            </Select>
          </label>
          <label className="numfield wide"><span>Wiederholen</span>
            <Select size="small" value={m.repeat ?? "once"} disabled={readOnly} onChange={(_, d) => patch({ repeat: d.value === "once" ? undefined : d.value as NodeMotion["repeat"] })}>
              <option value="once">Einmal</option><option value="loop">Schleife</option><option value="alternate">Hin und zurück</option>
            </Select>
          </label>
          <div className="row">
            <MsField label="Verzögerung" value={m.delay ?? 0} disabled={readOnly} onCommit={(v) => patch({ delay: v || undefined })} />
            <MsField label="Dauer" value={m.duration ?? 0} placeholder="auto" disabled={readOnly} onCommit={(v) => patch({ duration: v || undefined })} />
          </div>
        </>
      )}
      <div className="mprops" role="group" aria-label={`Eigenschaften bei ${formatMs(time)}`}>
        {MOTION_PROPS.map((p) => {
          const v = valueAt(doc, node, p.key, time);
          const has = !!m?.tracks[p.key]?.length;
          const here = has && keyframeIndexAt(doc, node, p.key, time) !== undefined;
          if (v === undefined) return null;
          return [
            <span key={`${p.key}l`}>{p.label}{UNIT[p.key] ? ` (${UNIT[p.key]})` : ""}</span>,
            p.key === "fill"
              ? <ValueField key={`${p.key}v`} animated={has} disabled={readOnly} text={hex(v as Color)} onCommit={(s) => { const c = fromHex(s, (v as Color).a); if (c) fromPatch(keyframeAt(doc, node.id, p.key, time, c)); }} />
              : <ValueField key={`${p.key}v`} animated={has} disabled={readOnly} text={String(shown(p.key, v as number)).replace(".", ",")} onCommit={(s) => { const n = parsed(p.key, s); if (n !== undefined) fromPatch(keyframeAt(doc, node.id, p.key, time, n)); }} />,
            <button key={`${p.key}k`} type="button" className={`mkey${here ? " on" : has ? " has" : ""}`} disabled={readOnly} aria-pressed={here}
              title={here ? `Keyframe bei ${formatMs(time)} entfernen` : `Keyframe bei ${formatMs(time)} setzen`} onClick={() => fromPatch(toggleKeyframeAt(doc, node.id, p.key, time))}>{here ? "◆" : "◇"}</button>,
          ];
        })}
      </div>
      <p className="hint">Abspielkopf {formatMs(time)}{m?.delay ? ` (im Durchlauf ${formatMs(local)})` : ""}. Werte ändern setzt dort einen Keyframe.</p>
      <div className="row">
        {!timelineOpen && <Button size="small" icon={<TimelineRegular />} onClick={onOpenTimeline}>Zeitleiste öffnen</Button>}
        {m && !readOnly && <Button size="small" appearance="subtle" onClick={() => set(undefined)}>Animation entfernen</Button>}
      </div>
    </section>
  );
}

function ValueField({ text, onCommit, disabled, animated }: { text: string; onCommit(s: string): void; disabled: boolean; animated: boolean }) {
  const [v, setV] = useState(text);
  useEffect(() => setV(text), [text]);
  return <input className={animated ? "animated" : undefined} value={v} disabled={disabled} onChange={(e) => setV(e.target.value)}
    onBlur={() => { if (v !== text) onCommit(v); }} onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); if (e.key === "Escape") { setV(text); } }} />;
}

function MsField({ label, value, onCommit, disabled, placeholder }: { label: string; value: number; onCommit(v: number): void; disabled: boolean; placeholder?: string }) {
  const [v, setV] = useState(value ? String(value) : "");
  useEffect(() => setV(value ? String(value) : ""), [value]);
  return (
    <label className="numfield"><span>{label}</span>
      <input value={v} placeholder={placeholder ?? "0"} disabled={disabled} aria-label={`${label} in ms`} onChange={(e) => setV(e.target.value)}
        onBlur={() => { const n = Math.max(0, Math.round(Number(v.replace(",", ".")) || 0)); if (n !== value) onCommit(n); }}
        onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} /> ms
    </label>
  );
}
