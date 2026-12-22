/**
 * Prototyp bearbeiten (Inspektor): Interaktionen der gewählten Ebene mit Auslöser und Aktionen – Navigieren,
 * Overlays, Varianten, Scrollen, Links, Variable setzen (Ausdruck), Mode wechseln, Wenn/Sonst – samt Übergang
 * (Art, Richtung, Dauer, Verlauf oder Feder). Dazu Scrollen und Scrollverhalten, Startpunkt eines Ablaufs und
 * Textinhalt an einer Variable.
 */
import { ColorPicker } from "./ColorPicker.tsx";
import { TransitionPreview } from "./TransitionPreview.tsx";
import type { PreviewKind } from "./transitionpreview.ts";
import { useCommitOnUnmount } from "./PropertiesEditor.tsx";
import { parseNumExpr } from "./numexpr.ts";
import { bindingFromEvent, formatBinding } from "./shortcuts.ts";
import { useEffect, useMemo, useRef, useState } from "react";
import { bezier } from "./animate.ts";
import { variantChoices } from "./prototype.ts";
import { findFrame, frameGroups, useWholeFileFrames, type FrameGroup } from "./wholefileframes.ts";
import { moveItem, type LinkRef } from "./protolinks.ts";
import { BindButton, BoundChip } from "./BindPopover.tsx";
import { bindVariables } from "./bindpick.ts";
import { Button, Checkbox, Input, Select } from "@fluentui/react-components";
import { AddRegular, DeleteRegular, ReOrderDotsVerticalRegular } from "@fluentui/react-icons";
import {
  ExprError, formatExpr, SIZE_CLASSES, type SizeClass, parseExpr, SPRING_PRESETS, EASING_PRESETS, SHEET_DETENTS, springEasing,
  type Color, type MoqliDocument, type Node, type OverlayPosition, type OverlaySettings, type PrototypeAction, type VideoCommand, type PrototypeInfo, type PrototypeInteraction, type PrototypeTransition, type PrototypeTrigger, type ProtoExpr, type Spring,
  GAMEPAD_BUTTONS, GAMEPAD_LABEL, gamepadBinding, isGamepadBinding, bindTransition, easingLabel, type TransitionField,
} from "@moqli/model";

const TRIGGERS: [PrototypeTrigger, string][] = [
  ["click", "Klick"], ["hover", "Hover (solange)"], ["press", "Drücken (solange)"], ["mouse-enter", "Maus hinein"], ["mouse-leave", "Maus hinaus"],
  ["after-delay", "Nach Verzögerung"], ["drag", "Ziehen"],
  ["swipe-left", "Wischen nach links"], ["swipe-right", "Wischen nach rechts"], ["swipe-up", "Wischen nach oben"], ["swipe-down", "Wischen nach unten"],
  ["long-press", "Lange drücken"], ["pull-to-refresh", "Ziehen zum Aktualisieren"], ["key", "Taste"],
];
const ACTIONS: [PrototypeAction["type"], string][] = [
  ["navigate", "Navigieren zu"], ["change-to", "Variante wechseln"], ["overlay", "Overlay öffnen"], ["swap-overlay", "Overlay tauschen"],
  ["close", "Overlay schließen"], ["back", "Zurück"], ["scroll-to", "Scrollen zu"], ["url", "Link öffnen"],
  ["set-variable", "Variable setzen"], ["set-mode", "Mode wechseln"], ["conditional", "Wenn … sonst"], ["keyboard", "Tastatur"], ["video", "Video steuern"],
  ["play-animation", "Animation abspielen"],
];
/** Video-Aktionen wie in Figma; „vor“, „zurück“ und „springen zu“ mit Sekunden */
const VIDEO_COMMANDS: [VideoCommand, string][] = [
  ["play", "Abspielen"], ["pause", "Pausieren"], ["toggle", "Abspielen/Pausieren"], ["mute", "Stumm"], ["unmute", "Ton an"], ["toggle-mute", "Ton umschalten"],
  ["forward", "Vorspringen"], ["backward", "Zurückspringen"], ["seek", "Springen zu"],
];
const TIMED = new Set<VideoCommand>(["forward", "backward", "seek"]);
const TRANSITIONS: [PrototypeTransition["type"], string][] = [
  ["instant", "Sofort"], ["dissolve", "Auflösen"], ["smart-animate", "Smart Animate"], ["move-in", "Hineinbewegen"], ["move-out", "Hinausbewegen"],
  ["push", "Schieben"], ["slide-in", "Hineingleiten"], ["slide-out", "Hinausgleiten"],
];
const DIRECTIONAL = new Set(["move-in", "move-out", "push", "slide-in", "slide-out"]);
/** Verläufe zur Auswahl (Kurven und Federn); auch für die Motion-Zeitleiste (Welle 16.2) */
export const EASINGS: [string, string, [number, number, number, number] | Spring][] = [
  ["ease-out", "Abbremsen", [0, 0, 0.58, 1]], ["ease-in", "Beschleunigen", [0.42, 0, 1, 1]], ["ease-in-out", "Beschleunigen und abbremsen", [0.42, 0, 0.58, 1]],
  ["linear", "Linear", [0, 0, 1, 1]], ["back-out", "Überschwingen", [0.45, 1.45, 0.8, 1]],
  ["gentle", "Feder: sanft", SPRING_PRESETS.gentle], ["quick", "Feder: schnell", SPRING_PRESETS.quick], ["bouncy", "Feder: federnd", SPRING_PRESETS.bouncy], ["slow", "Feder: langsam", SPRING_PRESETS.slow],
  ["ios-default", "iOS: Standardkurve", EASING_PRESETS["ios-default"]],
  ["ios-smooth", "iOS: Feder weich", SPRING_PRESETS["ios-smooth"]], ["ios-snappy", "iOS: Feder knackig", SPRING_PRESETS["ios-snappy"]], ["ios-bouncy", "iOS: Feder federnd", SPRING_PRESETS["ios-bouncy"]],
  ["material-standard-curve", "Material: Standard", EASING_PRESETS["material-standard"]], ["material-emphasized", "Material: betont (verlangsamen)", EASING_PRESETS["material-emphasized-decelerate"]],
  ["material-standard", "Material: Feder Standard", SPRING_PRESETS["material-standard"]], ["material-fast", "Material: Feder schnell", SPRING_PRESETS["material-fast"]], ["material-expressive", "Material: Feder expressiv", SPRING_PRESETS["material-expressive"]],
];
/** Rastpunkte für Sheets: Anteile der Bildschirmhöhe */
const SHEET_OPTIONS: [string, string][] = [
  [`${SHEET_DETENTS.medium},${SHEET_DETENTS.large}`, "Mittel und groß"], [`${SHEET_DETENTS.medium}`, "Mittel"], [`${SHEET_DETENTS.large}`, "Groß"], ["0.3,0.6,0.92", "Klein, mittel, groß"],
];
const NEEDS_TRANSITION = new Set(["navigate", "change-to", "overlay", "swap-overlay", "scroll-to"]);

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const easingKey = (t: PrototypeTransition | undefined) => {
  if (!t) return "ease-out";
  const hit = EASINGS.find(([, , v]) => (Array.isArray(v) ? !t.spring && same(v, t.easing ?? [0, 0, 0.58, 1]) : !!t.spring && same(v, t.spring)));
  return hit?.[0] ?? (t.spring ? "custom-spring" : "custom");
};

/** Gewählte Verbindung auf der Fläche (Welle 12.2): diese Interaktion bzw. Aktion hervorheben */
export type ProtoFocus = LinkRef;

interface Ctx {
  doc: MoqliDocument;
  /** oberste Frames aller Seiten (Ziele für Navigation und Overlays); große Dateien: nicht geladene Seiten vom Server */
  frames: FrameGroup[];
  /** Varianten für „Variante wechseln“: Set der Instanz bzw. Set, in dem die Ebene als Variante liegt */
  variants: { set: string; name: string; variants: Node[] }[];
  /** Ebenen im aktuellen Bildschirm (Ziele für Scrollen) */
  layers: Node[];
  /** oberster Frame über der Ebene (Ziel „Animation abspielen“ für den ganzen Bildschirm) */
  screen?: Node | undefined;
  readOnly: boolean;
  /** hervorgehobene Aktion (Pfad wie LinkRef.path) in der Interaktion, die gerade gezeichnet wird */
  focusPath?: number[] | undefined;
  /** große Datei, Liste aller Seiten nicht verfügbar (älterer Server): Ziele nur aus geladenen Seiten */
  framesPartial?: boolean;
}

/** Ziel-Bildschirme gruppiert nach Seite; nicht geladene Seiten gekennzeichnet, unbekanntes Ziel bleibt wählbar */
function FrameOptions({ ctx, current }: { ctx: Ctx; current: string | undefined }) {
  const known = !current || findFrame(ctx.frames, current);
  return <>
    {!known && <option value={current}>{ctx.doc.nodes[current!]?.name ?? "Bildschirm auf einer anderen Seite"}</option>}
    {ctx.frames.map((g) => <optgroup key={g.pageId} label={g.loaded ? g.page : `${g.page} (nicht geladen)`}>{g.frames.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}</optgroup>)}
  </>;
}

/** Ebene in einer Instanz: ihre Interaktionen sind ein Prototyp-Override der Instanz (wie Figmas Reactions an Instanz-Kindknoten) */
export interface ProtoInstanceInfo {
  /** äußerste Instanz (Adresse vor „;“) und ihr Name */
  anchor: string;
  name: string;
  /** Interaktionen in dieser Instanz überschrieben (sonst von der Komponente geerbt) */
  overridden: boolean;
  /** Override entfernen: die Ebene erbt wieder die Interaktionen der Komponente */
  onReset?(): void;
}

export function PrototypeSection({ doc, node, onChange, readOnly = false, focus, instance }: { doc: MoqliDocument; node: Node; onChange(patch: Partial<Node>): void; readOnly?: boolean; focus?: ProtoFocus; instance?: ProtoInstanceInfo }) {
  const proto = node.prototype ?? {};
  const parent = node.parentId ? doc.nodes[node.parentId] : undefined;
  // große Datei, seitenweise geöffnet: Bildschirme nicht geladener Seiten vom Server (Strang Q)
  const whole = useWholeFileFrames();
  const ctx = useMemo<Ctx>(() => {
    const children = new Map<string, Node[]>();
    for (const n of Object.values(doc.nodes)) if (n.parentId) children.set(n.parentId, [...(children.get(n.parentId) ?? []), n]);
    const frames = frameGroups(doc, whole.active ? whole : undefined);
    // Varianten: an Instanzen die ihres Sets, an Varianten im Set (und Ebenen darin) die des Sets – wie in Figma
    const variants = variantChoices(doc, node, children).filter((g) => g.variants.length > 1);
    // Bildschirm: oberster Frame über der Ebene (in Instanzen: über der Instanz, nicht über der Hauptkomponente)
    let top: Node | undefined = instance ? doc.nodes[instance.anchor] : node;
    while (top?.parentId && doc.nodes[top.parentId]?.type !== "page") top = doc.nodes[top.parentId];
    const layers: Node[] = [];
    const walk = (id: string) => { for (const c of children.get(id) ?? []) { if (layers.length > 400) return; layers.push(c); walk(c.id); } };
    if (top) walk(top.id);
    return { doc, frames, variants, layers, screen: top, readOnly, ...(whole.active && whole.index === null ? { framesPartial: true } : {}) };
  }, [doc, node, readOnly, instance?.anchor, whole.index]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (p: Partial<PrototypeInfo>) => {
    const next: PrototypeInfo = { ...proto, ...p };
    for (const k of Object.keys(next) as (keyof PrototypeInfo)[]) if (next[k] === undefined || (Array.isArray(next[k]) && !(next[k] as unknown[]).length)) delete next[k];
    onChange({ prototype: Object.keys(next).length ? next : undefined });
  };
  const interactions = proto.interactions ?? [];
  const setInteraction = (i: number, x: PrototypeInteraction | undefined) => set({ interactions: x ? interactions.map((y, k) => (k === i ? x : y)) : interactions.filter((_, k) => k !== i) });
  const isScreen = parent?.type === "page" && ["frame", "component", "instance", "section"].includes(node.type);
  const canScroll = ["frame", "component", "instance"].includes(node.type);
  const inScroller = !!parent?.prototype?.scroll;
  const textVars = Object.values(doc.variables).filter((v) => v.type === "string" || v.type === "number");
  // gewählte Verbindung: Karte der Interaktion in den sichtbaren Bereich holen
  const focusEl = useRef<HTMLDivElement>(null);
  const focusKey = focus ? `${focus.interaction}:${focus.path.join(",")}` : "";
  useEffect(() => { if (focusKey) focusEl.current?.scrollIntoView({ block: "nearest" }); }, [focusKey]);

  return (
    <section className="edit-props proto-edit" aria-label="Prototyp">
      <h3>Prototyp</h3>
      {instance && (
        <p className="hint proto-origin">
          {instance.overridden
            ? <>In „{instance.name}“ überschrieben – gilt nur in dieser Instanz.{!readOnly && instance.onReset && <> <button type="button" className="link" onClick={instance.onReset}>Auf Komponente zurücksetzen</button></>}</>
            : interactions.length
              ? <>Von der Komponente geerbt. Änderungen gelten nur in „{instance.name}“; für alle Instanzen an der Komponente setzen.</>
              : <>Ebene in „{instance.name}“: Interaktionen hier gelten nur in dieser Instanz.</>}
        </p>
      )}
      {interactions.map((x, i) => (
        <div key={i} className={focus?.interaction === i ? "proto-card focused" : "proto-card"} ref={focus?.interaction === i ? focusEl : undefined}>
          <div className="row">
            <Select size="small" aria-label="Auslöser" value={x.trigger} disabled={readOnly} onChange={(_, d) => setInteraction(i, { ...x, trigger: d.value as PrototypeTrigger, ...(d.value === "after-delay" ? { delay: x.delay ?? 0.8 } : { delay: undefined }), ...(d.value === "key" ? { key: x.key ?? "ArrowRight" } : { key: undefined }) })}>
              {TRIGGERS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              {!TRIGGERS.some(([k]) => k === x.trigger) && <option value={x.trigger}>{x.trigger}</option>}
            </Select>
            {x.trigger === "after-delay" && <NumInput label="Sekunden" value={x.delay ?? 0.8} min={0} step={0.1} disabled={readOnly} onCommit={(delay) => setInteraction(i, { ...x, delay })} />}
            <div className="spacer" />
            {!readOnly && <Button size="small" appearance="subtle" icon={<DeleteRegular />} aria-label="Interaktion entfernen" onClick={() => setInteraction(i, undefined)} />}
          </div>
          {x.trigger === "key" && (
            <div className="row key-row">
              <Input size="small" className="key-capture" readOnly={readOnly} value={x.key ? formatBinding(x.key) : ""} placeholder="Taste drücken" aria-label="Taste (zum Ändern drücken)"
                title="Feld anklicken und die Taste bzw. Kombination drücken" onKeyDown={(e) => {
                  if (readOnly || e.key === "Tab") return;
                  e.preventDefault(); e.stopPropagation();
                  const b = bindingFromEvent(e.nativeEvent);
                  if (b) setInteraction(i, { ...x, key: b });
                }} />
              {!readOnly && (
                <select className="pad-pick" aria-label="Gamepad-Taste" title="Taste am Gamepad statt Tastatur" value={isGamepadBinding(x.key) ? x.key : ""}
                  onChange={(e) => setInteraction(i, { ...x, key: e.target.value || "ArrowRight" })}>
                  <option value="">Tastatur</option>
                  {GAMEPAD_BUTTONS.map((b) => <option key={b} value={gamepadBinding(b)}>Gamepad {GAMEPAD_LABEL[b]}</option>)}
                </select>
              )}
            </div>
          )}
          <ActionList ctx={focus?.interaction === i ? { ...ctx, focusPath: focus.path } : ctx} actions={x.actions} onChange={(actions) => setInteraction(i, { ...x, actions })} />
        </div>
      ))}
      {!interactions.length && <p className="hint">Keine Interaktionen.</p>}
      {!readOnly && <Button size="small" icon={<AddRegular />} onClick={() => set({ interactions: [...interactions, { trigger: "click", actions: [{ type: "navigate" }] }] })}>Interaktion</Button>}

      {!instance && <>
      <h4>Verhalten</h4>
      {canScroll && (
        <label className="numfield wide"><span>Scrollen</span>
          <Select size="small" value={proto.scroll ?? ""} disabled={readOnly} onChange={(_, d) => set({ scroll: (d.value || undefined) as PrototypeInfo["scroll"] })}>
            <option value="">Kein Scrollen</option><option value="vertical">Vertikal</option><option value="horizontal">Horizontal</option><option value="both">Beide Richtungen</option>
          </Select>
        </label>
      )}
      {inScroller && (
        <label className="numfield wide"><span>Beim Scrollen</span>
          <Select size="small" value={proto.scrollBehavior ?? ""} disabled={readOnly} onChange={(_, d) => set({ scrollBehavior: (d.value || undefined) as PrototypeInfo["scrollBehavior"] })}>
            <option value="">Scrollt mit</option><option value="fixed">Fixiert</option><option value="sticky">Klebt am Rand</option>
          </Select>
        </label>
      )}
      {isScreen && (
        <label className="numfield wide"><span>Ablauf</span>
          <TextInput value={proto.start?.name ?? ""} placeholder="Startpunkt (Name)" disabled={readOnly} onCommit={(name) => set({ start: name.trim() ? { ...(proto.start ?? {}), name: name.trim() } : undefined })} />
        </label>
      )}
      {isScreen && proto.start && (
        <label className="numfield wide"><span>Beschreibung</span>
          <TextInput value={proto.start.description ?? ""} placeholder="Wofür steht der Ablauf?" disabled={readOnly}
            onCommit={(d) => set({ start: { name: proto.start!.name, ...(d.trim() ? { description: d.trim() } : {}) } })} />
        </label>
      )}
      {isScreen && <OverlayFields value={proto.overlay} readOnly={readOnly} onChange={(overlay) => set({ overlay })} />}
      {/* „Sichtbar, wenn“ steht seit Welle 7.3 im Design-Bereich (Abschnitt „Ebene“) */}
      {node.type === "text" && (
        <label className="numfield wide"><span>Text aus Variable</span>
          <Select size="small" value={node.textVariable ?? ""} disabled={readOnly} onChange={(_, d) => onChange({ textVariable: d.value || undefined })}>
            <option value="">–</option>
            {textVars.map((v) => <option key={v.id} value={v.id}>{varLabel(doc, v.id)}</option>)}
          </Select>
        </label>
      )}
      </>}
    </section>
  );
}

const POSITIONS: [OverlayPosition, string][] = [
  ["center", "Mitte"], ["top-left", "Oben links"], ["top-center", "Oben mittig"], ["top-right", "Oben rechts"],
  ["bottom-left", "Unten links"], ["bottom-center", "Unten mittig"], ["bottom-right", "Unten rechts"], ["manual", "Manuell (am Auslöser)"],
];
const DIM: Color = { r: 0, g: 0, b: 0, a: 0.4 };

/**
 * Einstellungen, wenn dieser Bildschirm als Overlay erscheint (am Ziel-Frame) bzw. an der Aktion „Overlay öffnen“ (wie
 * in Figma, Welle 12.3). An der Aktion bleiben auch Standardwerte stehen – sie ersetzen dort die Angaben des Frames.
 */
function OverlayFields({ value, readOnly, onChange, title = "Als Overlay", explicit = false, open, footer }: { value: OverlaySettings | undefined; readOnly: boolean; onChange(v: OverlaySettings | undefined): void; title?: string; explicit?: boolean; open?: boolean; footer?: React.ReactNode }) {
  const v = value ?? {};
  const bg = v.background === undefined ? DIM : v.background;
  const put = (p: Partial<OverlaySettings>) => {
    const next: OverlaySettings = { ...v, ...p };
    if (next.offset && !next.offset.x && !next.offset.y) delete next.offset;
    if (!explicit) {
      if (next.position === "center") delete next.position;
      if (next.closeOnOutside !== false) delete next.closeOnOutside;
      if (next.background !== null && next.background && same(next.background, DIM)) delete next.background;
    }
    for (const k of Object.keys(next) as (keyof OverlaySettings)[]) if (next[k] === undefined) delete next[k];
    onChange(Object.keys(next).length ? next : undefined);
  };
  return (
    <details className="overlay-settings" open={open ?? !!value}>
      <summary>{title}</summary>
      <label className="numfield wide"><span>Lage</span>
        <Select size="small" value={v.position ?? "center"} disabled={readOnly} onChange={(_, d) => put({ position: d.value as OverlayPosition })}>
          {POSITIONS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </Select>
      </label>
      <div className="row">
        <NumInput label="Versatz X" value={v.offset?.x ?? 0} min={-10000} step={1} disabled={readOnly} onCommit={(x) => put({ offset: { x, y: v.offset?.y ?? 0 } })} />
        <NumInput label="Y" value={v.offset?.y ?? 0} min={-10000} step={1} disabled={readOnly} onCommit={(y) => put({ offset: { x: v.offset?.x ?? 0, y } })} />
      </div>
      <div className="row">
        <Checkbox label="Hintergrund" checked={!!bg} disabled={readOnly} onChange={(_, d) => put({ background: d.checked ? DIM : null })} />
        {bg && <ColorPicker value={bg} label="Hintergrundfarbe" disabled={readOnly} onChange={(c) => put({ background: { ...c, a: bg.a } })} />}
        {bg && <NumInput label="Deckkraft %" value={Math.round(bg.a * 100)} min={0} step={5} disabled={readOnly} onCommit={(a) => put({ background: { ...bg, a: Math.max(0, Math.min(100, a)) / 100 } })} />}
      </div>
      <Checkbox label="Schließen bei Klick außerhalb" checked={v.closeOnOutside !== false} disabled={readOnly} onChange={(_, d) => put({ closeOnOutside: !!d.checked })} />
      {footer}
    </details>
  );
}

const varLabel = (doc: MoqliDocument, id: string) => {
  const v = doc.variables[id];
  if (!v) return id;
  return `${doc.variableCollections[v.collectionId]?.name ?? ""}/${v.name}`;
};

/**
 * Aktionen eines Auslösers (bzw. eines Wenn/Sonst-Zweigs). Mehrere lassen sich am Griff links ziehen und so umsortieren
 * (Welle 12.3) – ein Rückgängig-Schritt je Verschieben.
 */
function ActionList({ ctx, actions, onChange, depth = 0 }: { ctx: Ctx; actions: PrototypeAction[]; onChange(a: PrototypeAction[]): void; depth?: number }) {
  const [drag, setDrag] = useState<{ from: number; over?: number }>();
  const sortable = !ctx.readOnly && actions.length > 1;
  // nur die Aktion am Anfang des Pfads gehört zu dieser Liste; tiefer liegende reicht der Zweig weiter
  const [head, branch, ...rest] = ctx.focusPath ?? [];
  const drop = (to: number) => {
    if (!drag) return;
    const target = to > drag.from ? to - 1 : to;
    setDrag(undefined);
    if (target !== drag.from) onChange(moveItem(actions, drag.from, target));
  };
  return (
    <div className="proto-actions">
      {actions.map((a, i) => (
        <div key={i} className={`proto-action-slot${drag?.over === i && drag.from !== i && drag.from !== i - 1 ? " drop-before" : ""}${drag?.from === i ? " dragging" : ""}`}
          onDragOver={drag ? (e) => { e.preventDefault(); e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); const over = e.clientY > r.top + r.height / 2 ? i + 1 : i; if (over !== drag.over) setDrag({ ...drag, over }); } : undefined}
          onDrop={drag ? (e) => { e.preventDefault(); e.stopPropagation(); drop(drag.over ?? i); } : undefined}>
          {sortable && (
            <span className="proto-grip" draggable role="button" aria-label={`Aktion ${i + 1} verschieben`} title="Ziehen zum Umsortieren (⌥↑/⌥↓ mit Fokus)" tabIndex={0}
              onDragStart={(e) => { e.stopPropagation(); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", String(i)); setDrag({ from: i }); }}
              onDragEnd={() => setDrag(undefined)}
              onKeyDown={(e) => {
                if (!e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
                e.preventDefault(); e.stopPropagation();
                const to = e.key === "ArrowUp" ? i - 1 : i + 1;
                if (to >= 0 && to < actions.length) onChange(moveItem(actions, i, to));
              }}><ReOrderDotsVerticalRegular /></span>
          )}
          <ActionEditor ctx={head === i ? { ...ctx, focusPath: branch === undefined ? [] : [branch, ...rest] } : { ...ctx, focusPath: undefined }} action={a} depth={depth}
            onChange={(x) => onChange(x ? actions.map((y, k) => (k === i ? x : y)) : actions.filter((_, k) => k !== i))} />
        </div>
      ))}
      {drag && <div className={`proto-action-end${drag.over === actions.length && drag.from !== actions.length - 1 ? " drop-before" : ""}`}
        onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); if (drag.over !== actions.length) setDrag({ ...drag, over: actions.length }); }}
        onDrop={(e) => { e.preventDefault(); e.stopPropagation(); drop(actions.length); }} />}
      {!ctx.readOnly && <Button size="small" appearance="subtle" icon={<AddRegular />} onClick={() => onChange([...actions, { type: "navigate" }])}>Aktion</Button>}
    </div>
  );
}

function ActionEditor({ ctx, action: a, onChange, depth }: { ctx: Ctx; action: PrototypeAction; onChange(a: PrototypeAction | undefined): void; depth: number }) {
  const { doc, readOnly } = ctx;
  const setType = (type: PrototypeAction["type"]) => {
    if (type === "conditional") onChange({ type, branches: [{ condition: { lit: true }, actions: [] }, { actions: [] }] });
    else if (type === "set-variable") { const v = Object.values(doc.variables).find((x) => x.type !== "color"); onChange({ type, ...(v ? { variableId: v.id, value: v.type === "number" ? { op: "+", args: [{ var: v.id }, { lit: 1 }] } : v.type === "boolean" ? { op: "!", args: [{ var: v.id }] } : { lit: "" } } : {}) }); }
    else if (type === "set-mode") { const c = Object.values(doc.variableCollections).find((x) => x.modes.length > 1); onChange({ type, ...(c ? { collectionId: c.id, modeId: c.modes[0]!.id } : {}) }); }
    else if (type === "video") { const v = ctx.layers.find(hasVideo); onChange({ type, video: "toggle", ...(v ? { target: v.id } : {}) }); }
    else if (type === "play-animation") { const v = ctx.layers.find((n) => n.motion) ?? ctx.screen; onChange({ type, ...(v ? { target: v.id } : {}) }); }
    else onChange({ type, ...(a.target && type !== "change-to" ? { target: a.target } : {}), ...(a.transition && NEEDS_TRANSITION.has(type) ? { transition: a.transition } : {}) });
  };
  const videos = a.type === "video" ? ctx.layers.filter(hasVideo) : [];
  // Ziel im Dokument bzw. (nicht geladene Seite) aus der Liste des Servers: Name und Overlay-Einstellungen
  const targetNode = a.target ? doc.nodes[a.target] : undefined;
  const targetEntry = a.target && !targetNode ? findFrame(ctx.frames, a.target) : undefined;
  const targetFrame = targetNode ? { name: targetNode.name, overlay: targetNode.prototype?.overlay } : targetEntry;
  const frameSelect = (
    <>
      <Select size="small" aria-label="Ziel" value={a.target ?? ""} disabled={readOnly} onChange={(_, d) => onChange({ ...a, target: d.value || undefined })}>
        <option value="">– Ziel wählen –</option>
        <FrameOptions ctx={ctx} current={a.target} />
      </Select>
      {targetEntry && !targetEntry.loaded && <p className="hint proto-target-away" data-testid="proto-target-away">Ziel auf der Seite „{targetEntry.page}“ (nicht geladen) – beim Abspielen lädt Moqli die Seite nach.</p>}
      {ctx.framesPartial && <p className="hint" data-testid="proto-targets-partial">Große Datei: Ziele nur aus geladenen Seiten – die Liste aller Seiten ist gerade nicht verfügbar. Weitere Seiten öffnen, um deren Bildschirme als Ziel zu wählen.</p>}
    </>
  );
  return (
    <div className={`proto-action depth-${Math.min(depth, 3)}${ctx.focusPath?.length === 0 ? " focused" : ""}`}>
      <div className="row">
        <Select size="small" aria-label="Aktion" value={a.type} disabled={readOnly} onChange={(_, d) => setType(d.value as PrototypeAction["type"])}>
          {ACTIONS.map(([k, l]) => <option key={k} value={k} disabled={k === "conditional" && depth >= 3}>{l}</option>)}
        </Select>
        <div className="spacer" />
        {!readOnly && <Button size="small" appearance="subtle" icon={<DeleteRegular />} aria-label="Aktion entfernen" onClick={() => onChange(undefined)} />}
      </div>
      {(a.type === "navigate" || a.type === "overlay" || a.type === "swap-overlay") && frameSelect}
      {(a.type === "overlay" || a.type === "swap-overlay") && a.target && (
        <details className="proto-adaptive" open={!!a.adaptive}>
          <summary>Je Breite anderer Frame</summary>
          <p className="hint">Wie adaptive Instanzen: z. B. Sheet auf dem Telefon, Popover auf dem Tablet. Ohne Angabe gilt das Ziel bzw. seine Gerätefassung in der passenden Breite.</p>
          {SIZE_CLASSES.map((c) => (
            <div key={c.id} className="row">
              <span className="proto-adaptive-label" title={c.hint}>{c.name}</span>
              <Select size="small" aria-label={`Frame für ${c.name}`} value={a.adaptive?.[c.id] ?? ""} disabled={readOnly}
                onChange={(_, d) => {
                  const next = { ...a.adaptive, [c.id]: d.value || undefined };
                  for (const k of Object.keys(next) as SizeClass[]) if (!next[k]) delete next[k];
                  onChange(Object.keys(next).length ? { ...a, adaptive: next } : (({ adaptive: _x, ...rest }) => rest)(a));
                }}>
                <option value="">wie Ziel</option>
                <FrameOptions ctx={ctx} current={a.adaptive?.[c.id]} />
              </Select>
            </div>
          ))}
        </details>
      )}
      {a.type === "overlay" && (
        <div className="row proto-sheet">
          <Checkbox label="Als Sheet von unten" checked={!!a.sheet} disabled={readOnly}
            onChange={(_, d) => onChange(d.checked
              ? { ...a, sheet: { detents: [SHEET_DETENTS.medium, SHEET_DETENTS.large], grabber: true, dismissible: true }, transition: { type: "move-in", direction: "bottom", duration: 0.4, spring: SPRING_PRESETS["ios-smooth"] } }
              : (({ sheet: _s, ...rest }) => rest)(a))} />
          {a.sheet && (
            <Select size="small" aria-label="Rastpunkte" value={a.sheet.detents.join(",")} disabled={readOnly} onChange={(_, d) => onChange({ ...a, sheet: { ...a.sheet!, detents: d.value.split(",").map(Number) } })}>
              {SHEET_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              {!SHEET_OPTIONS.some(([v]) => v === a.sheet!.detents.join(",")) && <option value={a.sheet!.detents.join(",")}>{a.sheet!.detents.map((x) => `${Math.round(x * 100)} %`).join(" · ")}</option>}
            </Select>
          )}
          {a.sheet && <Checkbox label="Wegwischen" checked={a.sheet.dismissible !== false} disabled={readOnly} onChange={(_, d) => onChange({ ...a, sheet: { ...a.sheet!, dismissible: !!d.checked } })} />}
          {a.sheet && <Checkbox label="Nur auf dem Telefon (Kompakt)" checked={a.sheetOn?.length === 1 && a.sheetOn[0] === "compact"} disabled={readOnly}
            onChange={(_, d) => onChange(d.checked ? { ...a, sheetOn: ["compact"] } : (({ sheetOn: _x, ...rest }) => rest)(a))} />}
        </div>
      )}
      {(a.type === "overlay" || a.type === "swap-overlay") && a.target && !(a.sheet && !a.sheetOn) && (
        <OverlayFields title="Overlay-Einstellungen" explicit open={!!a.overlay} readOnly={readOnly}
          value={a.overlay ?? targetFrame?.overlay}
          onChange={(overlay) => onChange(overlay ? { ...a, overlay } : (({ overlay: _o, ...rest }) => rest)(a))}
          footer={<div className="row">
            <span className="hint">{a.overlay ? "Gilt für diese Aktion." : `Ohne eigene Angaben gelten die Einstellungen von „${targetFrame?.name ?? "Ziel"}“.`}</span>
            {a.overlay && !readOnly && <Button size="small" appearance="subtle" onClick={() => onChange((({ overlay: _o, ...rest }) => rest)(a))}>Wie Ziel-Frame</Button>}
          </div>} />
      )}
      {a.type === "navigate" && (
        <Checkbox label="Scrollposition beibehalten" checked={!!a.preserveScroll} disabled={readOnly}
          onChange={(_, d) => onChange(d.checked ? { ...a, preserveScroll: true } : (({ preserveScroll: _p, ...rest }) => rest)(a))} />
      )}
      {a.type === "video" && (
        <>
          <Select size="small" aria-label="Video-Ebene" value={a.target ?? ""} disabled={readOnly} onChange={(_, d) => onChange({ ...a, target: d.value || undefined })}>
            <option value="">– Video-Ebene wählen –</option>
            {a.target && !videos.some((n) => n.id === a.target) && <option value={a.target}>{doc.nodes[a.target]?.name ?? a.target}</option>}
            {videos.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}
          </Select>
          {!videos.length && <p className="hint">In diesem Bildschirm gibt es keine Ebene mit Video-Füllung.</p>}
          <div className="row">
            <Select size="small" aria-label="Video-Aktion" value={a.video ?? "toggle"} disabled={readOnly}
              onChange={(_, d) => { const video = d.value as VideoCommand; const { time: _t, ...rest } = a; onChange(TIMED.has(video) ? { ...rest, video, time: a.time ?? (video === "seek" ? 0 : 5) } : { ...rest, video }); }}>
              {VIDEO_COMMANDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </Select>
            {TIMED.has(a.video ?? "toggle") && <NumInput label="s" value={a.time ?? 0} min={0} step={1} disabled={readOnly} onCommit={(time) => onChange({ ...a, time })} />}
          </div>
        </>
      )}
      {a.type === "play-animation" && (() => {
        // Welle 16.3: Ebenen mit Animation im Bildschirm; der ganze Bildschirm spielt alle darin
        const animated = ctx.layers.filter((n) => n.motion);
        return (
          <>
            <Select size="small" aria-label="Animierte Ebene" value={a.target ?? ""} disabled={readOnly} onChange={(_, d) => onChange({ ...a, target: d.value || undefined })}>
              <option value="">– Ebene wählen –</option>
              {ctx.screen && <option value={ctx.screen.id}>Ganzer Bildschirm ({ctx.screen.name})</option>}
              {a.target && a.target !== ctx.screen?.id && !animated.some((n) => n.id === a.target) && <option value={a.target}>{doc.nodes[a.target]?.name ?? a.target}</option>}
              {animated.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}
            </Select>
            <p className="hint">{animated.length ? "Spielt die Animation der Ebene und aller Ebenen darin von vorn – auch solche mit Auslöser „Über Interaktion“." : "In diesem Bildschirm hat noch keine Ebene eine Animation (Abschnitt „Animation“ bzw. Zeitleiste)."}</p>
          </>
        );
      })()}
      {a.type === "keyboard" && (
        <Select size="small" aria-label="Tastatur" value={a.keyboard ?? "toggle"} disabled={readOnly} onChange={(_, d) => onChange({ ...a, keyboard: d.value as "show" | "hide" | "toggle" })}>
          <option value="show">Einblenden</option><option value="hide">Ausblenden</option><option value="toggle">Umschalten</option>
        </Select>
      )}
      {a.type === "change-to" && (
        ctx.variants.length
          ? <Select size="small" aria-label="Variante" value={a.target ?? ""} disabled={readOnly} onChange={(_, d) => onChange({ ...a, target: d.value || undefined })}>
              <option value="">– Variante wählen –</option>
              {a.target && !ctx.variants.some((g) => g.variants.some((n) => n.id === a.target)) && <option value={a.target}>{doc.nodes[a.target]?.name ?? a.target}</option>}
              {ctx.variants.length === 1
                ? ctx.variants[0]!.variants.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)
                : ctx.variants.map((g) => <optgroup key={g.set} label={g.name}>{g.variants.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}</optgroup>)}
            </Select>
          : <p className="hint">{a.target ? `Variante ${doc.nodes[a.target]?.name ?? a.target}` : "Nur an Varianten eines Komponentensets, ihren Ebenen und an Instanzen mit Varianten."}</p>
      )}
      {a.type === "scroll-to" && (
        <Select size="small" aria-label="Ebene" value={a.target ?? ""} disabled={readOnly} onChange={(_, d) => onChange({ ...a, target: d.value || undefined })}>
          <option value="">– Ebene wählen –</option>
          {a.target && !ctx.layers.some((n) => n.id === a.target) && <option value={a.target}>{doc.nodes[a.target]?.name ?? a.target}</option>}
          {ctx.layers.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}
        </Select>
      )}
      {a.type === "scroll-to" && a.target && (
        <div className="row" title="Abstand des Ziels zur oberen linken Ecke des scrollenden Rahmens">
          <NumInput label="Versatz X" value={a.offset?.x ?? 0} min={-10000} step={1} disabled={readOnly} onCommit={(x) => onChange(withOffset(a, { x, y: a.offset?.y ?? 0 }))} />
          <NumInput label="Y" value={a.offset?.y ?? 0} min={-10000} step={1} disabled={readOnly} onCommit={(y) => onChange(withOffset(a, { x: a.offset?.x ?? 0, y }))} />
        </div>
      )}
      {a.type === "url" && <TextInput value={a.url ?? ""} placeholder="https://…" disabled={readOnly} onCommit={(url) => onChange({ ...a, url: url.trim() || undefined })} />}
      {a.type === "set-variable" && (
        <>
          <Select size="small" aria-label="Variable" value={a.variableId ?? ""} disabled={readOnly} onChange={(_, d) => onChange({ ...a, variableId: d.value || undefined })}>
            <option value="">– Variable wählen –</option>
            {Object.values(doc.variables).filter((v) => v.type !== "color").map((v) => <option key={v.id} value={v.id}>{varLabel(doc, v.id)}</option>)}
          </Select>
          <ExprInput doc={doc} label="Wert" value={a.value} disabled={readOnly} placeholder="z. B. {Zähler} + 1" onCommit={(value) => onChange({ ...a, value })} />
        </>
      )}
      {a.type === "set-mode" && (() => {
        const c = a.collectionId ? doc.variableCollections[a.collectionId] : undefined;
        return (
          <div className="row">
            <Select size="small" aria-label="Collection" value={a.collectionId ?? ""} disabled={readOnly} onChange={(_, d) => { const nc = doc.variableCollections[d.value]; onChange({ ...a, collectionId: d.value || undefined, modeId: nc?.modes[0]?.id }); }}>
              <option value="">– Collection –</option>
              {Object.values(doc.variableCollections).filter((x) => x.modes.length > 1).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </Select>
            {c && (
              <Select size="small" aria-label="Mode" value={a.modeId ?? ""} disabled={readOnly} onChange={(_, d) => onChange({ ...a, modeId: d.value })}>
                {c.modes.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </Select>
            )}
          </div>
        );
      })()}
      {a.type === "conditional" && (
        <div className="proto-branches">
          {(a.branches ?? []).map((b, i, all) => {
            const setBranch = (x: typeof b | undefined) => onChange({ ...a, branches: x ? all.map((y, k) => (k === i ? x : y)) : all.filter((_, k) => k !== i) });
            return (
              <div key={i} className="proto-branch">
                <div className="row">
                  <strong>{b.condition ? (i === 0 ? "Wenn" : "Sonst wenn") : "Sonst"}</strong>
                  <div className="spacer" />
                  {!readOnly && all.length > 1 && <Button size="small" appearance="subtle" icon={<DeleteRegular />} aria-label="Zweig entfernen" onClick={() => setBranch(undefined)} />}
                </div>
                {b.condition && <ExprInput doc={doc} label="Bedingung" value={b.condition} disabled={readOnly} placeholder="z. B. {Zähler} > 3" onCommit={(condition) => setBranch({ ...b, condition })} />}
                <ActionList ctx={{ ...ctx, focusPath: ctx.focusPath?.[0] === i ? ctx.focusPath.slice(1) : undefined }} actions={b.actions} depth={depth + 1} onChange={(actions) => setBranch({ ...b, actions })} />
              </div>
            );
          })}
          {!readOnly && (
            <div className="row">
              <Button size="small" appearance="subtle" icon={<AddRegular />} onClick={() => {
                const all = a.branches ?? [];
                const elseAt = all.findIndex((b) => !b.condition);
                const nb = { condition: { lit: true } as ProtoExpr, actions: [] };
                onChange({ ...a, branches: elseAt < 0 ? [...all, nb] : [...all.slice(0, elseAt), nb, ...all.slice(elseAt)] });
              }}>Sonst wenn</Button>
              {!(a.branches ?? []).some((b) => !b.condition) && <Button size="small" appearance="subtle" icon={<AddRegular />} onClick={() => onChange({ ...a, branches: [...(a.branches ?? []), { actions: [] }] })}>Sonst</Button>}
            </div>
          )}
        </div>
      )}
      {NEEDS_TRANSITION.has(a.type) && <TransitionEditor doc={ctx.doc} value={a.transition} disabled={readOnly} onChange={(transition) => onChange({ ...a, transition })}
        preview={a.type === "overlay" || a.type === "swap-overlay" ? "open" : "screen"} targetName={a.target ? targetFrame?.name : undefined} />}
    </div>
  );
}

const hasVideo = (n: Node) => n.fills.some((p) => p.type === "image" && p.media?.kind === "video");
const withOffset = (a: PrototypeAction, o: { x: number; y: number }): PrototypeAction => (o.x || o.y ? { ...a, offset: o } : (({ offset: _o, ...rest }) => rest)(a));

function TransitionEditor({ doc, value, disabled, onChange, preview, targetName }: { doc: MoqliDocument; value: PrototypeTransition | undefined; disabled: boolean; onChange(t: PrototypeTransition | undefined): void; preview: PreviewKind; targetName: string | undefined }) {
  const t = value ?? { type: "instant" as const, duration: 0.3 };
  // Timing- und Easing-Variablen (Welle 9.7): Dauer bzw. Kurve binden
  const timingVars = useMemo(() => bindVariables(doc, "timing"), [doc.variables, doc.variableCollections]); // eslint-disable-line react-hooks/exhaustive-deps
  const easingVars = useMemo(() => bindVariables(doc, "easing"), [doc.variables, doc.variableCollections]); // eslint-disable-line react-hooks/exhaustive-deps
  const bind = (field: TransitionField, id: string | undefined) => onChange(bindTransition(doc, t, field, id));
  const boundEasing = t.bindings?.easing, boundDuration = t.bindings?.duration;
  // „Eigene …“ bleibt offen, auch wenn die Werte gerade einer Vorgabe entsprechen
  const [own, setOwn] = useState<"custom" | "custom-spring">();
  const derived = easingKey(value);
  const key = own && (own === "custom-spring") === !!t.spring ? own : derived;
  return (
    <div className="proto-transition">
      <div className="row">
        <Select size="small" aria-label="Übergang" value={t.type} disabled={disabled} onChange={(_, d) => {
          const type = d.value as PrototypeTransition["type"];
          onChange(type === "instant" ? undefined : { ...t, type, duration: t.duration || 0.3, ...(DIRECTIONAL.has(type) ? { direction: t.direction ?? "left" } : { direction: undefined }) });
        }}>
          {TRANSITIONS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </Select>
        {DIRECTIONAL.has(t.type) && (
          <Select size="small" aria-label="Richtung" value={t.direction ?? "left"} disabled={disabled} onChange={(_, d) => onChange({ ...t, direction: d.value as PrototypeTransition["direction"] })}>
            <option value="left">von links</option><option value="right">von rechts</option><option value="top">von oben</option><option value="bottom">von unten</option>
          </Select>
        )}
      </div>
      {t.type !== "instant" && (
        <div className="row">
          {boundEasing
            ? <span className="proto-bound"><BoundChip kind="easing" label="Verlauf" variables={easingVars} current={boundEasing} onPick={(id) => bind("easing", id)} onUnbind={() => bind("easing", undefined)} {...(t.easing ? { value: easingLabel(t.easing) } : {})} /></span>
            : <>
          <Select size="small" aria-label="Verlauf" value={key} disabled={disabled} onChange={(_, d) => {
            // Eigene Kurve bzw. Feder: vom aktuellen Wert ausgehen
            const e = d.value === "custom" ? (t.spring ? [0.25, 0.1, 0.25, 1] : t.easing ?? [0, 0, 0.58, 1])
              : d.value === "custom-spring" ? t.spring ?? { mass: 1, stiffness: 300, damping: 20 }
              : EASINGS.find(([k]) => k === d.value)?.[2];
            if (!e) return;
            setOwn(d.value === "custom" || d.value === "custom-spring" ? d.value : undefined);
            const { easing: _e, spring: _s, ...rest } = t;
            onChange(Array.isArray(e) ? { ...rest, easing: e as [number, number, number, number] } : { ...rest, spring: e as Spring });
          }}>
            {EASINGS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            <option value="custom">Eigene Kurve …</option>
            <option value="custom-spring">Eigene Feder …</option>
          </Select>
          {!disabled && <BindButton kind="easing" label="Verlauf" variables={easingVars} onPick={(id) => bind("easing", id)} />}
          </>}
          {!t.spring && (boundDuration
            ? <span className="proto-bound"><BoundChip kind="timing" label="Dauer" variables={timingVars} current={boundDuration} onPick={(id) => bind("duration", id)} onUnbind={() => bind("duration", undefined)} value={`${Math.round(t.duration * 1000)} ms`} /></span>
            : <>
              <NumInput label="ms" value={Math.round(t.duration * 1000)} min={0} step={50} disabled={disabled} onCommit={(ms) => onChange({ ...t, duration: Math.max(0, ms) / 1000 })} />
              {!disabled && <BindButton kind="timing" label="Dauer" variables={timingVars} onPick={(id) => bind("duration", id)} />}
            </>)}
        </div>
      )}
      {t.type !== "instant" && key === "custom" && !boundEasing && (
        <BezierEditor value={t.easing ?? [0, 0, 0.58, 1]} disabled={disabled} onChange={(easing) => onChange({ ...t, easing })} />
      )}
      {t.type !== "instant" && key === "custom-spring" && t.spring && (
        <SpringEditor value={t.spring} disabled={disabled} onChange={(spring) => onChange({ ...t, spring })} />
      )}
      {t.type !== "instant" && <TransitionPreview transition={t} kind={preview} targetName={targetName} />}
    </div>
  );
}

type Bez = [number, number, number, number];
const CW = 160, CH = 120, PAD = 24;

/**
 * Eigene Kurve wie in Figma: zwei Griffe in einem Feld ziehen (x zwischen 0 und 1, y darf über- und unterschwingen)
 * oder die vier Werte eintippen. Gezeichnet wird der Verlauf über die Zeit.
 */
export function BezierEditor({ value, disabled, onChange }: { value: Bez; disabled: boolean; onChange(v: Bez): void }) {
  const [drag, setDrag] = useState<{ i: 0 | 1; v: Bez }>();
  const svg = useRef<SVGSVGElement>(null);
  const v = drag?.v ?? value;
  const X = (x: number) => PAD + x * CW, Y = (y: number) => PAD + (1 - y) * CH;
  const fromEvent = (e: React.PointerEvent): { x: number; y: number } => {
    const r = svg.current!.getBoundingClientRect();
    const sx = (e.clientX - r.left) * ((CW + 2 * PAD) / r.width), sy = (e.clientY - r.top) * ((CH + 2 * PAD) / r.height);
    const round = (n: number) => Math.round(n * 100) / 100;
    return { x: round(Math.max(0, Math.min(1, (sx - PAD) / CW))), y: round(Math.max(-1, Math.min(2, 1 - (sy - PAD) / CH))) };
  };
  const move = (e: React.PointerEvent) => {
    if (!drag) return;
    const p = fromEvent(e);
    setDrag({ ...drag, v: drag.i === 0 ? [p.x, p.y, v[2], v[3]] : [v[0], v[1], p.x, p.y] });
  };
  const f = bezier(v);
  const path = Array.from({ length: 41 }, (_, k) => k / 40).map((t, k) => `${k ? "L" : "M"}${X(t).toFixed(1)} ${Y(f(t)).toFixed(1)}`).join(" ");
  const set = (k: number, n: number) => { const next = [...value] as Bez; next[k] = k % 2 ? n : Math.max(0, Math.min(1, n)); onChange(next); };
  return (
    <div className="proto-curve">
      <svg ref={svg} viewBox={`0 0 ${CW + 2 * PAD} ${CH + 2 * PAD}`} role="img" aria-label="Eigene Kurve"
        onPointerMove={move} onPointerUp={() => { if (drag) { onChange(drag.v); setDrag(undefined); } }}>
        <rect x={PAD} y={PAD} width={CW} height={CH} className="proto-curve-box" />
        <line x1={X(0)} y1={Y(0)} x2={X(v[0])} y2={Y(v[1])} className="proto-curve-arm" />
        <line x1={X(1)} y1={Y(1)} x2={X(v[2])} y2={Y(v[3])} className="proto-curve-arm" />
        <path d={path} className="proto-curve-line" />
        {([0, 1] as const).map((i) => (
          <circle key={i} cx={X(v[i * 2]!)} cy={Y(v[i * 2 + 1]!)} r={6} className="proto-curve-handle" aria-label={i ? "Griff 2" : "Griff 1"}
            onPointerDown={(e) => { if (disabled) return; (e.target as Element).setPointerCapture(e.pointerId); setDrag({ i, v }); }} />
        ))}
      </svg>
      <div className="row">
        {(["x1", "y1", "x2", "y2"] as const).map((l, k) => <NumInput key={l} label={l} value={value[k]!} min={k % 2 ? -1 : 0} step={0.05} disabled={disabled} onCommit={(n) => set(k, n)} />)}
      </div>
      <code className="proto-curve-css">cubic-bezier({v.join(", ")})</code>
    </div>
  );
}

/** Eigene Feder: Masse, Steifigkeit, Dämpfung, mit Verlauf und daraus folgender Dauer */
export function SpringEditor({ value, disabled, onChange }: { value: Spring; disabled: boolean; onChange(v: Spring): void }) {
  const { ease, duration } = springEasing(value);
  const X = (x: number) => PAD + x * CW, Y = (y: number) => PAD + (1 - y / 1.5) * CH;
  const path = Array.from({ length: 61 }, (_, k) => k / 60).map((t, k) => `${k ? "L" : "M"}${X(t).toFixed(1)} ${Y(ease(t * duration)).toFixed(1)}`).join(" ");
  return (
    <div className="proto-curve">
      <svg viewBox={`0 0 ${CW + 2 * PAD} ${CH + 2 * PAD}`} role="img" aria-label={`Feder, Dauer ${Math.round(duration * 1000)} ms`}>
        <rect x={PAD} y={PAD} width={CW} height={CH} className="proto-curve-box" />
        <line x1={X(0)} y1={Y(1)} x2={X(1)} y2={Y(1)} className="proto-curve-arm" />
        <path d={path} className="proto-curve-line" />
      </svg>
      <div className="row">
        <NumInput label="Masse" value={value.mass} min={0.1} step={0.1} disabled={disabled} onCommit={(mass) => onChange({ ...value, mass })} />
        <NumInput label="Steifigkeit" value={value.stiffness} min={1} step={10} disabled={disabled} onCommit={(stiffness) => onChange({ ...value, stiffness })} />
        <NumInput label="Dämpfung" value={value.damping} min={0} step={1} disabled={disabled} onCommit={(damping) => onChange({ ...value, damping })} />
      </div>
      <span className="hint">Dauer ca. {Math.round(duration * 1000)} ms</span>
    </div>
  );
}

function ExprInput({ doc, label, value, onCommit, disabled, placeholder }: { doc: MoqliDocument; label: string; value: ProtoExpr | undefined; onCommit(e: ProtoExpr): void; disabled: boolean; placeholder: string }) {
  const shown = value ? formatExpr(value, doc) : "";
  const [text, setText] = useState(shown);
  const [error, setError] = useState<string>();
  useEffect(() => { setText(shown); setError(undefined); }, [shown]);
  const edited = useCommitOnUnmount(() => commit());
  const commit = () => {
    edited.current = false;
    if (text === shown) return;
    try { onCommit(parseExpr(text, doc)); setError(undefined); } catch (e) { setError(e instanceof ExprError ? e.message : String(e)); }
  };
  return (
    <div className="proto-expr">
      <Input size="small" aria-label={label} value={text} placeholder={placeholder} disabled={disabled} className={error ? "invalid" : ""}
        onChange={(_, d) => { edited.current = true; setText(d.value); }} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") commit(); }} />
      {error && <span className="proto-error" role="alert">{error}</span>}
    </div>
  );
}

function TextInput({ value, onCommit, placeholder, disabled }: { value: string; onCommit(v: string): void; placeholder: string; disabled: boolean }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const edited = useCommitOnUnmount(() => commit());
  const commit = () => { edited.current = false; if (text !== value) onCommit(text); };
  return <Input size="small" value={text} placeholder={placeholder} disabled={disabled} onChange={(_, d) => { edited.current = true; setText(d.value); }} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") commit(); }} />;
}

function NumInput({ label, value, onCommit, min, step, disabled }: { label: string; value: number; onCommit(v: number): void; min: number; step: number; disabled: boolean }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const edited = useCommitOnUnmount(() => commit());
  const commit = () => { edited.current = false; const e = parseNumExpr(text); const v = e && (e.kind === "abs" ? e.value : e.apply(value)); if (v !== undefined && v >= min && v !== value) onCommit(v); else setText(String(value)); };
  return (
    <label className="proto-num"><Input size="small" type="text" inputMode="decimal" aria-label={label} value={text} disabled={disabled} step={step}
      onChange={(_, d) => { edited.current = true; setText(d.value); }} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") commit(); }} /><span>{label}</span></label>
  );
}
