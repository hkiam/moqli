/**
 * Füllungen, Konturfarben und Effekte bearbeiten: mehrere Ebenen je Liste, Sichtbarkeit, Deckkraft, Mischmodus,
 * Farbverläufe (linear, radial, Winkel, Raute) mit Farbstopps und Winkel, Bildfüllungen (Skalierung) sowie Schatten
 * und Unschärfen.
 */
import { ColorPicker } from "./ColorPicker.tsx";
import { createContext, Fragment, useContext, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { Button, Checkbox, Menu, MenuDivider, MenuGroup, MenuGroupHeader, MenuItem, MenuItemRadio, MenuList, MenuPopover, MenuTrigger, Select, ToggleButton } from "@fluentui/react-components";
import { AddRegular, ArrowRotateClockwiseRegular, CropRegular, DeleteRegular, HandDrawRegular, EyeOffRegular, EyeRegular, ReOrderDotsVerticalRegular, VideoClipRegular, DropRegular, MoreHorizontalRegular } from "@fluentui/react-icons";
import { bindEffect, detachEditedEffect, mediaOptions, type BlendMode, type Color, type ColorStop, type Effect, type EffectField, type ImageFilters, type Matrix, type Paint, type PaintMedia } from "@moqli/model";
import { MEDIA_ACCEPT } from "./media.ts";
import { ColorField, NumField, type ColorVariable, type NumberBindTo, type NumberVariable } from "./PropertiesEditor.tsx";
import { BindButton, BoundChip } from "./BindPopover.tsx";
import { insertStop, insertStopInGap, MIN_STOPS, moveStop, nudgeStop, positionInBar, REMOVE_DISTANCE, removeStop, sortStops, type Stop, type StopEdit } from "./gradientstops.ts";
import { landedAt, moveItem, moveItemReversed, slotAt, stepSlot } from "./listorder.ts";

export const BLEND_MODES: [BlendMode, string][] = [
  ["normal", "Normal"], ["darken", "Abdunkeln"], ["multiply", "Multiplizieren"], ["color-burn", "Farbig nachbelichten"],
  ["lighten", "Aufhellen"], ["screen", "Negativ multiplizieren"], ["color-dodge", "Farbig abwedeln"],
  ["overlay", "Ineinanderkopieren"], ["soft-light", "Weiches Licht"], ["hard-light", "Hartes Licht"],
  ["difference", "Differenz"], ["exclusion", "Ausschluss"], ["hue", "Farbton"], ["saturation", "Sättigung"],
  ["color", "Farbe"], ["luminosity", "Luminanz"],
];

type Gradient = Extract<Paint, { stops: unknown }>;
type Solid = Extract<Paint, { type: "solid" }>;
const GRADIENTS = ["linear-gradient", "radial-gradient", "angular-gradient", "diamond-gradient"] as const;
const PAINT_TYPES: [Paint["type"], string][] = [
  ["solid", "Fläche"], ["linear-gradient", "Linear"], ["radial-gradient", "Radial"], ["angular-gradient", "Winkel"], ["diamond-gradient", "Raute"], ["image", "Bild"], ["pattern", "Muster"],
];
type Pattern = Extract<Paint, { type: "pattern" }>;
const PATTERN_TILES: [Pattern["tile"], string][] = [["rect", "Raster"], ["hex-h", "Sechseck waagerecht"], ["hex-v", "Sechseck senkrecht"]];

/** Mögliche Quellen für Musterfüllungen (vom Editor bereitgestellt): Komponenten und kleinere Ebenen auf den Seiten */
export interface PatternSource { id: string; name: string; page: string; /** auf einer nicht geladenen Seite (große Datei) */ away?: boolean; /** dennoch im Browser (Hülle), das Muster wird gezeichnet */ shown?: boolean }
export const PatternSources = createContext<(() => PatternSource[]) | undefined>(undefined);

/** Neue Musterfüllung aus einer Quelle (Deckkraft, Sichtbarkeit und Mischmodus der bisherigen Füllung bleiben) */
export function patternPaint(sourceId: string, from?: Paint): Pattern {
  return { type: "pattern", sourceId, tile: "rect", scale: 1, spacing: { x: 0, y: 0 }, align: "start", opacity: from?.opacity ?? 1, visible: from?.visible ?? true, blendMode: from?.blendMode ?? "normal" };
}

export const SOLID_DEFAULT: Solid = { type: "solid", color: { r: 0.85, g: 0.85, b: 0.85, a: 1 }, opacity: 1, visible: true, blendMode: "normal" };
const isGradient = (p: Paint): p is Gradient => (GRADIENTS as readonly string[]).includes(p.type);

/** Winkel eines Verlaufs (Grad) aus seiner Matrix */
export function gradientAngle(t: Matrix): number {
  return Math.round((Math.atan2(t[1], t[0]) * 180) / Math.PI);
}
/** Verlaufsmatrix: Drehung um die Mitte des Knotens */
export function rotatedGradient(deg: number): Matrix {
  const r = (deg * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
  const f = (v: number) => Math.round(v * 1e6) / 1e6;
  return [f(c), f(s), f(-s), f(c), f(0.5 - 0.5 * c + 0.5 * s), f(0.5 - 0.5 * s - 0.5 * c)];
}

/** Typ einer Füllung wechseln, Farben so weit möglich übernehmen */
export function convertPaint(p: Paint, type: Paint["type"]): Paint {
  if (p.type === type) return p;
  const base = { opacity: p.opacity, visible: p.visible, blendMode: p.blendMode };
  const first: Color = p.type === "solid" ? p.color : isGradient(p) ? p.stops[0]?.color ?? SOLID_DEFAULT.color : SOLID_DEFAULT.color;
  if (type === "solid") return { type, color: { ...first, a: 1 }, ...base };
  if (type === "image" || type === "pattern") return p;
  const stops = isGradient(p) ? p.stops : [{ position: 0, color: { ...first, a: 1 } }, { position: 1, color: { ...first, a: 0 } }];
  return { type, stops, transform: isGradient(p) ? p.transform : [1, 0, 0, 1, 0, 0], ...base };
}

/**
 * Verlauf auf der Fläche bearbeiten (vom Editor bereitgestellt). Die Griffe gelten einer Farbe der gewählten Ebene
 * (Füllung bzw. Kontur und Index); der Verlaufseditor schaltet sie beim Bedienen selbst ein und beim Schließen aus.
 */
export interface GradientCanvas {
  /** Farbe der gewählten Ebene, deren Griffe gerade auf der Fläche liegen */
  active?: { kind: "fills" | "stroke"; index: number };
  /** Griffe einschalten; `quiet` meldet nichts, wenn es nicht geht (z. B. bei Mehrfachauswahl) */
  start(kind: "fills" | "stroke", index: number, quiet?: boolean): void;
  stop(): void;
}
export const GradientOnCanvas = createContext<GradientCanvas | undefined>(undefined);
/** Ein Ziehvorgang im Inspektor ergibt genau einen Rückgängig-Schritt (vom Editor bereitgestellt) */
export const EditGesture = createContext<(() => { end(): void }) | undefined>(undefined);
/** Bild auf der Fläche zuschneiden (Index der Bildfüllung); vom Viewer bereitgestellt */
export const CropOnCanvas = createContext<((index: number) => void) | undefined>(undefined);

/** Hochgeladene Bildfüllung: Bild (bei Video und Lottie das Standbild), Bewegtbild und Pixelmaße */
export interface UploadedFill { imageHash: string; media?: PaintMedia; w: number; h: number }

/** Bild, Video oder Lottie hochladen (vom Editor bereitgestellt); nichts bei Abbruch/Fehler */
export const ImageUpload = createContext<((file: File) => Promise<UploadedFill | undefined>) | undefined>(undefined);

/** Datei wählen und hochladen (Bild bzw. Video/Lottie) */
function pickImage(upload: (file: File) => Promise<UploadedFill | undefined>, motion: boolean): Promise<UploadedFill | undefined> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = motion ? MEDIA_ACCEPT : "image/png,image/jpeg,image/gif,image/webp";
    input.onchange = () => { const f = input.files?.[0]; if (f) void upload(f).then(resolve); else resolve(undefined); };
    input.click();
  });
}

/** Wiedergabe eines Videos bzw. einer Lottie-Animation im Prototyp */
function MediaOptions({ media, onChange }: { media: PaintMedia; onChange(m: PaintMedia): void }) {
  const o = mediaOptions(media);
  const flag = (k: "autoplay" | "loop" | "muted", v: boolean) => { const { [k]: _old, ...rest } = media; onChange(v ? rest : { ...rest, [k]: false }); };
  return (
    <div className="media-options" role="group" aria-label={media.kind === "video" ? "Video" : "Lottie-Animation"}>
      <span className="hint"><VideoClipRegular /> {media.kind === "video" ? "Video" : "Lottie-Animation"} – spielt im Prototyp, sonst Standbild</span>
      <Checkbox size="medium" label="Automatisch abspielen" checked={o.autoplay} onChange={(_, d) => flag("autoplay", !!d.checked)} />
      <Checkbox size="medium" label="Wiederholen" checked={o.loop} onChange={(_, d) => flag("loop", !!d.checked)} />
      {media.kind === "video" && <Checkbox size="medium" label="Stumm" checked={o.muted} onChange={(_, d) => flag("muted", !!d.checked)} />}
      <NumField label="Tempo" value={Math.round(o.speed * 100)} min={10} max={400} suffix="%" onCommit={(v) => { const { speed: _s, ...rest } = media; const sp = Math.min(4, Math.max(0.1, v / 100)); onChange(sp === 1 ? rest : { ...rest, speed: sp }); }} />
    </div>
  );
}

const css = (c: Color) => `rgba(${Math.round(c.r * 255)}, ${Math.round(c.g * 255)}, ${Math.round(c.b * 255)}, ${c.a})`;

function Eye({ on, label, onToggle }: { on: boolean; label: string; onToggle(): void }) {
  return <Button size="small" appearance="subtle" icon={on ? <EyeRegular /> : <EyeOffRegular />} aria-label={on ? `${label} ausblenden` : `${label} einblenden`} title={on ? "Ausblenden" : "Einblenden"} onClick={onToggle} />;
}

/**
 * Zeilen einer Liste umsortieren: Ziehgriff (⋮⋮) mit Einfügestrich, am fokussierten Griff auch ⌥↑/⌥↓.
 * `move(from, slot)` zählt in Anzeige-Reihenfolge (siehe listorder.ts).
 */
function useReorder(count: number, move: (from: number, slot: number) => void) {
  const list = useRef<HTMLDivElement>(null);
  const grips = useRef<(HTMLButtonElement | null)[]>([]);
  const [drag, setDrag] = useState<{ from: number; slot: number; line: number }>();
  // Nach dem Verschieben per Tastatur bleibt der Fokus am Griff der verschobenen Zeile
  const refocus = useRef<number | undefined>(undefined);
  useEffect(() => { const k = refocus.current; if (k !== undefined) { refocus.current = undefined; grips.current[k]?.focus(); } });
  const rows = () => [...(list.current?.querySelectorAll<HTMLElement>(":scope > .paint-item") ?? [])].map((el) => el.getBoundingClientRect());
  const lineAt = (slot: number, r: DOMRect[]) => {
    if (!r.length || !list.current) return 0;
    // mitten in die Lücke zwischen zwei Zeilen (Abstand der Liste: 6 px)
    return (slot < r.length ? r[slot]!.top - 3 : r[r.length - 1]!.bottom + 3) - list.current.getBoundingClientRect().top;
  };
  const commit = (from: number, slot: number) => {
    const to = landedAt(from, slot, count);
    if (to === from) return;
    refocus.current = to;
    move(from, slot);
  };
  const grip = (d: number, label: string) => count > 1 && (
    <button type="button" className="reorder-grip" ref={(el) => { grips.current[d] = el; }} aria-label={`${label} ${d + 1} von ${count} verschieben`}
      title="Ziehen zum Umsortieren (⌥↑/⌥↓)" aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
      onPointerDown={(e) => { if (e.button !== 0) return; e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); e.currentTarget.focus(); setDrag({ from: d, slot: d, line: 0 }); }}
      onPointerMove={(e) => {
        if (drag?.from !== d) return;
        const r = rows(), slot = slotAt(e.clientY, r);
        if (slot !== drag.slot) setDrag({ from: d, slot, line: lineAt(slot, r) });
      }}
      onPointerUp={() => { if (drag?.from !== d) return; setDrag(undefined); commit(d, drag.slot); }}
      onPointerCancel={() => setDrag(undefined)}
      onKeyDown={(e) => {
        if (e.key === "Escape" && drag) { e.preventDefault(); e.stopPropagation(); setDrag(undefined); return; }
        if (!e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
        e.preventDefault(); e.stopPropagation();
        commit(d, stepSlot(d, e.key === "ArrowUp" ? -1 : 1));
      }}>
      <ReOrderDotsVerticalRegular />
    </button>
  );
  const line = drag && landedAt(drag.from, drag.slot, count) !== drag.from ? <div className="reorder-line" style={{ top: drag.line }} aria-hidden /> : null;
  return { list, grip, line, dragging: drag?.from };
}

/** Liste von Füllungen (oder Konturfarben); `fixed` verbietet Hinzufügen und Entfernen (Instanzen) */
export function PaintList({ label, paints, onChange, variables, fixed, canvasKind }: {
  label: string; paints: Paint[]; onChange(next: Paint[]): void; variables?: ColorVariable[]; fixed?: boolean;
  /** Verläufe lassen sich auf der Fläche bearbeiten (Füllung bzw. Kontur eines Knotens) */
  canvasKind?: "fills" | "stroke";
}) {
  const set = (i: number, p: Paint) => onChange(paints.map((q, k) => (k === i ? p : q)));
  const gc = useContext(GradientOnCanvas);
  const active = canvasKind && gc?.active?.kind === canvasKind ? gc.active.index : undefined;
  // eben in einen Verlauf umgewandelt: dessen Griffe gleich auf der Fläche zeigen
  const fresh = useRef<number | undefined>(undefined);
  useEffect(() => { const f = fresh.current; if (f !== undefined && (!paints[f] || isGradient(paints[f]!))) fresh.current = undefined; });
  const n = paints.length;
  // Umsortieren in Anzeige-Reihenfolge (oberste Zeile = letzte Farbe); laufende Verlaufsgriffe wandern mit
  const reorder = useReorder(fixed ? 0 : n, (from, slot) => {
    if (active !== undefined && canvasKind) {
      const shown = moveItem([...paints.keys()].reverse(), from, slot);
      const to = n - 1 - shown.indexOf(active);
      if (to !== active) gc?.start(canvasKind, to, true);
    }
    onChange([...moveItemReversed(paints, from, slot)]);
  });
  const remove = (i: number) => {
    if (active !== undefined && canvasKind) { if (active === i) gc?.stop(); else if (active > i) gc?.start(canvasKind, active - 1, true); }
    onChange(paints.filter((_, k) => k !== i));
  };
  const onCrop = useContext(CropOnCanvas);
  const upload = useContext(ImageUpload);
  const patternSources = useContext(PatternSources);
  /** Bild wählen und als Bildfüllung an Stelle i setzen (Skalierung, Deckkraft und Mischmodus bleiben) */
  const chooseImage = (i: number, motion = false) => {
    if (!upload) return;
    const p = paints[i]!;
    void pickImage(upload, motion).then((r) => {
      if (r) set(i, { type: "image", imageHash: r.imageHash, scaleMode: p.type === "image" ? p.scaleMode : "fill", opacity: p.opacity, visible: p.visible, blendMode: p.blendMode, ...(r.media ? { media: r.media } : {}) });
    });
  };
  return (
    <div className="paint-list" ref={reorder.list}>
      {/* Oberste Ebene zuerst wie in Figma */}
      {paints.map((p, i) => ({ p, i })).reverse().map(({ p, i }, row) => (
        <div key={i} className={`paint-item${p.visible ? "" : " hidden"}${reorder.dragging === row ? " dragging" : ""}`}>
          {/* Eine Zeile je Farbe wie in Figma UI3: Griff, Farbe (bzw. Art), Deckkraft, Art und Mischmodus hinter „…“, Auge, Entfernen */}
          <div className="row paint-row">
            {reorder.grip(row, label)}
            {p.type === "solid"
              ? <ColorField label={label} paint={p} variables={variables} onChange={(q) => set(i, q)} />
              : <span className="paint-kind" title={PAINT_TYPES.find(([k]) => k === p.type)?.[1]}><span className="paint-kind-swatch" style={{ background: paintCss(p) }} aria-hidden />{PAINT_TYPES.find(([k]) => k === p.type)?.[1]}</span>}
            <span className="paint-opacity"><NumField label="" value={Math.round(p.opacity * 100)} min={0} max={100} suffix="%" onCommit={(o) => set(i, { ...p, opacity: o / 100 })} /></span>
            <PaintMenu label={label} paint={p} types={PAINT_TYPES.filter(([k]) => (k !== "image" || p.type === "image" || (!!upload && !fixed)) && (k !== "pattern" || p.type === "pattern" || !!patternSources))}
              onType={(type) => {
                if (type === "image" && p.type !== "image") chooseImage(i);
                else if (type === "pattern" && p.type !== "pattern") { const first = patternSources?.()[0]; if (first) set(i, patternPaint(first.id, p)); }
                else { const q = convertPaint(p, type); if (isGradient(q) && !isGradient(p)) fresh.current = i; set(i, q); }
              }}
              onBlend={(blendMode) => set(i, { ...p, blendMode })} />
            <Eye on={p.visible} label={label} onToggle={() => set(i, { ...p, visible: !p.visible })} />
            {!fixed && <Button size="small" appearance="subtle" icon={<DeleteRegular />} aria-label={`${label} entfernen`} title="Entfernen" onClick={() => remove(i)} />}
          </div>
          {isGradient(p) && <GradientEditor label={label} paint={p} variables={variables} onChange={(q) => set(i, q)} autoStart={fresh.current === i}
            canvas={canvasKind && gc ? { active: active === i, start: (quiet) => gc.start(canvasKind, i, quiet), stop: gc.stop } : undefined} />}
          {p.type === "pattern" && <PatternEditor label={label} paint={p} sources={patternSources} onChange={(q) => set(i, q)} />}
          {p.type === "image" && (
            <label className="numfield wide"><span>Skalierung</span>
              <Select size="small" value={p.scaleMode} aria-label={`Skalierung (${label})`} title="Bildskalierung" onChange={(_, d) => set(i, { ...p, scaleMode: d.value as typeof p.scaleMode })}>
                <option value="fill">Füllen</option><option value="fit">Einpassen</option><option value="crop">Zuschneiden</option><option value="tile">Kacheln</option>
              </Select>
            </label>
          )}
          {p.type === "image" && p.scaleMode === "tile" && (
            <NumField label="Kachelgröße" value={Math.round((p.scale ?? 1) * 100)} min={1} max={1000} suffix="%" onCommit={(v) => set(i, { ...p, scale: Math.max(0.01, v / 100) })} />
          )}
          {p.type === "image" && canvasKind === "fills" && onCrop && !fixed && (
            <Button size="small" icon={<CropRegular />} onClick={() => onCrop(i)}>Auf der Fläche zuschneiden</Button>
          )}
          {p.type === "image" && <ImageAdjust filters={p.filters} onChange={(filters) => { const { filters: _f, ...rest } = p; set(i, filters ? { ...rest, filters } : rest); }} />}
          {p.type === "image" && p.media && <MediaOptions media={p.media} onChange={(media) => set(i, { ...p, media })} />}
          {p.type === "image" && upload && (
            <div className="paint-replace">
              <Button size="small" onClick={() => chooseImage(i)}>{p.media ? "Durch Bild ersetzen …" : "Bild ersetzen …"}</Button>
              {canvasKind === "fills" && !fixed && <Button size="small" icon={<VideoClipRegular />} onClick={() => chooseImage(i, true)}>{p.media ? "Ersetzen …" : "Video oder Lottie …"}</Button>}
            </div>
          )}
        </div>
      ))}
      {reorder.line}
      {!fixed && <Button size="small" icon={<AddRegular />} onClick={() => onChange([...paints, paints.length ? { ...SOLID_DEFAULT, color: { r: 0, g: 0, b: 0, a: 1 }, opacity: 0.2 } : SOLID_DEFAULT])}>{label}</Button>}
    </div>
  );
}

/** CSS-Hintergrund für die kleine Vorschau einer Farbe in der Zeile (Verlauf grob, Bild und Muster als Platzhalter) */
function paintCss(p: Paint): string {
  const c = (x: Color) => `rgba(${Math.round(x.r * 255)},${Math.round(x.g * 255)},${Math.round(x.b * 255)},${x.a})`;
  if (p.type === "solid") return c(p.color);
  if (isGradient(p)) return `linear-gradient(90deg, ${sortStops(p.stops).map((s) => `${c(s.color)} ${Math.round(s.position * 100)}%`).join(", ")})`;
  return "repeating-conic-gradient(#bbb 0 25%, #eee 0 50%) 0 0 / 8px 8px";
}

/** „…“ an einer Farbzeile: Art der Füllung und Mischmodus (wie im Farbwähler-Popover von Figma) */
function PaintMenu({ label, paint: p, types, onType, onBlend }: { label: string; paint: Paint; types: [Paint["type"], string][]; onType(t: Paint["type"]): void; onBlend(b: BlendMode): void }) {
  const special = p.blendMode !== "normal" && p.blendMode !== "pass-through";
  return (
    <Menu checkedValues={{ type: [p.type] }} onCheckedValueChange={(_, d) => {
      const v = d.checkedItems[0];
      if (d.name === "type" && v && v !== p.type) onType(v as Paint["type"]);
    }}>
      <MenuTrigger disableButtonEnhancement>
        <Button size="small" appearance="subtle" className={`blend-menu${special ? " on" : ""}`} icon={special ? <DropRegular /> : <MoreHorizontalRegular />}
          aria-label={`${label}: Art und Mischmodus`} title={`Art: ${types.find(([k]) => k === p.type)?.[1] ?? p.type} · Mischmodus: ${blendLabel(p.blendMode)}`} />
      </MenuTrigger>
      <MenuPopover>
        <MenuList>
          <MenuGroup><MenuGroupHeader>Art</MenuGroupHeader>
            {types.map(([k, l]) => <MenuItemRadio key={k} name="type" value={k}>{l}</MenuItemRadio>)}
          </MenuGroup>
          <MenuDivider />
          {/* Mischmodus als Untermenü: 16 Modi neben den Arten wären höher als der Bildschirm */}
          <Menu checkedValues={{ blend: [p.blendMode] }} onCheckedValueChange={(_, d) => { const v = d.checkedItems[0]; if (v) onBlend(v as BlendMode); }}>
            <MenuTrigger disableButtonEnhancement>
              <MenuItem icon={<DropRegular />} secondaryContent={blendLabel(p.blendMode)}>Mischmodus</MenuItem>
            </MenuTrigger>
            <MenuPopover>
              <MenuList className="blend-list">
                {BLEND_MODES.map(([v, l], i) => (
                  <Fragment key={v}>{BLEND_BREAKS.has(i) && <MenuDivider />}<MenuItemRadio name="blend" value={v}>{l}</MenuItemRadio></Fragment>
                ))}
              </MenuList>
            </MenuPopover>
          </Menu>
        </MenuList>
      </MenuPopover>
    </Menu>
  );
}

/** Musterfüllung: Quelle, Anordnung, Größe, Abstand und Ausrichtung (wie Figma) */
function PatternEditor({ label, paint: p, sources, onChange }: { label: string; paint: Pattern; sources: (() => PatternSource[]) | undefined; onChange(p: Pattern): void }) {
  const list = sources?.() ?? [];
  const cur = list.find((s) => s.id === p.sourceId);
  const known = !!cur;
  return (
    <div className="pattern-edit">
      <label className="numfield wide"><span>Quelle</span>
        <Select size="small" value={p.sourceId} aria-label={`Quelle (${label}, Muster)`} onChange={(_, d) => onChange({ ...p, sourceId: d.value })}>
          {!known && <option value={p.sourceId}>(Ebene {p.sourceId})</option>}
          {list.map((s) => <option key={s.id} value={s.id}>{s.name}{s.page ? ` · ${s.page}` : ""}{s.away ? " (nicht geladen)" : ""}</option>)}
        </Select>
      </label>
      {cur?.away && <p className="hint" data-testid="pattern-source-away" data-shown={cur.shown ? "1" : "0"}>Die Quelle liegt auf der Seite „{cur.page}“, die nicht geladen ist. {cur.shown ? "Das Muster wird trotzdem angezeigt." : "Das Muster wird nachgeladen …"}</p>}
      <label className="numfield wide"><span>Anordnung</span>
        <Select size="small" value={p.tile} aria-label={`Anordnung (${label}, Muster)`} onChange={(_, d) => onChange({ ...p, tile: d.value as Pattern["tile"] })}>
          {PATTERN_TILES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </Select>
      </label>
      <div className="grid2">
        <NumField label="Größe" value={Math.round(p.scale * 100)} min={1} max={1000} suffix="%" onCommit={(v) => onChange({ ...p, scale: Math.max(0.01, v / 100) })} />
        <label className="numfield"><span>Ausrichtung</span>
          <Select size="small" value={p.align} aria-label={`Ausrichtung (${label}, Muster)`} onChange={(_, d) => onChange({ ...p, align: d.value as Pattern["align"] })}>
            <option value="start">Links</option><option value="center">Mitte</option><option value="end">Rechts</option>
          </Select>
        </label>
        <NumField label="Abstand X" value={p.spacing.x} min={-1000} max={1000} onCommit={(v) => onChange({ ...p, spacing: { ...p.spacing, x: v } })} />
        <NumField label="Abstand Y" value={p.spacing.y} min={-1000} max={1000} onCommit={(v) => onChange({ ...p, spacing: { ...p.spacing, y: v } })} />
      </div>
    </div>
  );
}

const FILTERS: [keyof ImageFilters, string][] = [["exposure", "Belichtung"], ["contrast", "Kontrast"], ["saturation", "Sättigung"], ["temperature", "Temperatur"], ["tint", "Tönung"], ["highlights", "Lichter"], ["shadows", "Tiefen"]];

/** Bildanpassungen wie in Figma (−100 … 100 %) */
function ImageAdjust({ filters, onChange }: { filters: ImageFilters | undefined; onChange(f: ImageFilters | undefined): void }) {
  const on = !!filters && Object.values(filters).some((v) => v);
  return (
    <details className="image-adjust" open={on}>
      <summary>Anpassungen{on ? " ●" : ""}</summary>
      <div className="grid2">
        {FILTERS.map(([k, l]) => (
          <NumField key={k} label={l} value={Math.round((filters?.[k] ?? 0) * 100)} min={-100} max={100} suffix="%"
            onCommit={(v) => { const next = { ...filters, [k]: Math.max(-1, Math.min(1, v / 100)) }; if (!next[k]) delete next[k]; onChange(Object.keys(next).length ? next : undefined); }} />
        ))}
      </div>
      {on && <Button size="small" appearance="subtle" icon={<ArrowRotateClockwiseRegular />} onClick={() => onChange(undefined)}>Zurücksetzen</Button>}
    </details>
  );
}

export const blendLabel = (v: BlendMode) => (v === "pass-through" ? "Durchreichen" : BLEND_MODES.find(([m]) => m === v)?.[1] ?? v);

/**
 * Mischmodus hinter einem Symbol (wie Figma UI3): Menü mit allen Modi. Das Symbol ist hervorgehoben, wenn ein anderer
 * Modus als „Normal“ bzw. „Durchreichen“ gilt.
 */
export function BlendMenu({ label, value, onChange, passThrough, mixed }: { label: string; value: BlendMode; onChange(v: BlendMode): void; passThrough?: boolean; mixed?: boolean }) {
  const special = !mixed && value !== "normal" && value !== "pass-through";
  return (
    // lange Liste: im Fenster halten (Höhe begrenzen, dann scrollen) statt über den oberen Rand zu ragen
    <Menu positioning={{ autoSize: "height", flipBoundary: "window", overflowBoundary: "window" }} checkedValues={{ blend: mixed ? [] : [value] }} onCheckedValueChange={(_, d) => { const v = d.checkedItems[0]; if (v) onChange(v as BlendMode); }}>
      <MenuTrigger disableButtonEnhancement>
        <Button size="small" appearance="subtle" className={`blend-menu${special ? " on" : ""}`} icon={<DropRegular />} aria-label={`${label}: ${mixed ? "Gemischt" : blendLabel(value)}`} title={`${label}: ${mixed ? "Gemischt" : blendLabel(value)}`} />
      </MenuTrigger>
      <MenuPopover className="blend-popover">
        <MenuList className="blend-list">
          {passThrough && <MenuItemRadio name="blend" value="pass-through">Durchreichen</MenuItemRadio>}
          {BLEND_MODES.map(([v, l], i) => (
            <Fragment key={v}>{BLEND_BREAKS.has(i) && <MenuDivider />}<MenuItemRadio name="blend" value={v}>{l}</MenuItemRadio></Fragment>
          ))}
        </MenuList>
      </MenuPopover>
    </Menu>
  );
}
/** Gruppen wie in Figma: Normal | Abdunkeln | Aufhellen | Kontrast | Vergleich | Farbe */
const BLEND_BREAKS = new Set([1, 4, 7, 10, 12]);

/**
 * Verlaufseditor: bedienbare Leiste (Klick setzt einen Stopp mit der dort interpolierten Farbe, Stopps ziehen, weit
 * nach unten ziehen oder Entf/⌫ entfernt, ←/→ verschiebt um 1 %, mit ⇧ um 10 %, Doppelklick öffnet die Farbe),
 * darunter die Stoppzeilen für genaue Werte. Wer den Editor bedient, bekommt die Verlaufsgriffe auf der Fläche.
 */
function GradientEditor({ label, paint: p, onChange, canvas, autoStart, variables }: {
  label: string; paint: Gradient; onChange(p: Gradient): void;
  /** Farbvariablen für die Farbstopps (gleicher Scope wie die Füllung bzw. Kontur) */
  variables?: ColorVariable[] | undefined;
  /** Verlaufsgriffe auf der Fläche für diese Farbe */
  canvas?: { active: boolean; start(quiet?: boolean): void; stop(): void };
  /** eben in einen Verlauf umgewandelt: Griffe sofort einschalten */
  autoStart?: boolean;
}) {
  const stops = sortStops(p.stops);
  const [selected, setSelected] = useState(0);
  const sel = Math.min(selected, stops.length - 1);
  const [pickerOpen, setPickerOpen] = useState<number>();
  const angle = gradientAngle(p.transform);
  const gesture = useContext(EditGesture);
  const put = (r: StopEdit) => { setSelected(r.index); onChange({ ...p, stops: r.stops }); };
  const remove = (i: number) => { const r = removeStop(stops, i); if (r) put(r); };

  // Griffe auf der Fläche: beim Bedienen an, beim Schließen (Ausblenden des Editors) aus; der Umschalter übersteuert
  const live = useRef(canvas);
  live.current = canvas;
  const manualOff = useRef(false);
  const wake = (e: { target: EventTarget }) => {
    const c = live.current;
    if (!c || c.active || manualOff.current) return;
    if (e.target instanceof Element && e.target.closest("[data-canvas-toggle]")) return;
    c.start(true);
  };
  useEffect(() => {
    if (autoStart) live.current?.start(true);
    return () => { if (live.current?.active) live.current.stop(); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Ziehen in der Leiste: Ausgangslage fest, jede Bewegung rechnet von ihr aus (die Auswahl wandert beim Überholen mit)
  const track = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const handles = useRef<(HTMLDivElement | null)[]>([]);
  const drag = useRef<{ base: Stop[]; index: number; x: number; y: number; moved: boolean; step?: { end(): void } }>(undefined);
  const wantFocus = useRef(false);
  const [out, setOut] = useState(false);
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !bar.current) return;
    const hit = (e.target as Element).closest<HTMLElement>("[data-stop]");
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const step = gesture?.();
    if (hit) {
      const i = Number(hit.dataset.stop);
      setSelected(i);
      drag.current = { base: stops, index: i, x: e.clientX, y: e.clientY, moved: false, step };
    } else {
      const r = insertStop(stops, positionInBar(e.clientX, bar.current.getBoundingClientRect()));
      put(r);
      drag.current = { base: r.stops, index: r.index, x: e.clientX, y: e.clientY, moved: true, step };
    }
    wantFocus.current = true;
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || !bar.current) return;
    if (!d.moved && Math.abs(e.clientX - d.x) < 3 && Math.abs(e.clientY - d.y) < 3) return;
    d.moved = true;
    const r = bar.current.getBoundingClientRect();
    const away = e.clientY > r.bottom + REMOVE_DISTANCE && d.base.length > MIN_STOPS;
    setOut(away);
    put(away ? removeStop(d.base, d.index)! : moveStop(d.base, d.index, positionInBar(e.clientX, r)));
  };
  const endDrag = () => {
    const d = drag.current;
    if (!d) return;
    drag.current = undefined;
    setOut(false);
    d.step?.end();
  };
  // Fokus bleibt am gewählten Stopp, auch wenn er beim Verschieben einen anderen überholt
  useEffect(() => {
    const h = handles.current[sel];
    if (!h || document.activeElement === h) { if (h) wantFocus.current = false; return; }
    if (wantFocus.current || track.current?.contains(document.activeElement)) { wantFocus.current = false; h.focus(); }
  });
  const onStopKey = (i: number) => (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 10 : 1;
    if (e.key === "ArrowLeft" || e.key === "ArrowDown") put(nudgeStop(stops, i, -step));
    else if (e.key === "ArrowRight" || e.key === "ArrowUp") put(nudgeStop(stops, i, step));
    else if (e.key === "Home") put(moveStop(stops, i, 0));
    else if (e.key === "End") put(moveStop(stops, i, 1));
    else if (e.key === "Delete" || e.key === "Backspace") remove(i);
    else if (e.key === "Enter" || e.key === " ") setPickerOpen(i);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <div className="gradient-editor" onPointerDownCapture={wake} onFocusCapture={wake}>
      <div ref={track} className={`gradient-track${out ? " removing" : ""}`} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={endDrag} onPointerCancel={endDrag}
        title="Klicken setzt einen Farbstopp, Stopps ziehen; weit nach unten ziehen entfernt">
        <div ref={bar} className="gradient-bar" style={{ background: `linear-gradient(90deg, ${stops.map((s) => `${css(s.color)} ${s.position * 100}%`).join(", ")})` }} />
        {stops.map((s, i) => (
          <div key={i} ref={(el) => { handles.current[i] = el; }} data-stop={i} className={`gradient-stop${i === sel ? " selected" : ""}`}
            style={{ left: `${s.position * 100}%` }} role="slider" tabIndex={0} aria-label={`${label}: Farbstopp ${i + 1}`}
            aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(s.position * 100)} aria-valuetext={`${Math.round(s.position * 100)} %`}
            aria-keyshortcuts="ArrowLeft ArrowRight Shift+ArrowLeft Shift+ArrowRight Delete Enter"
            onFocus={() => setSelected(i)} onKeyDown={onStopKey(i)} onDoubleClick={() => setPickerOpen(i)}>
            <span style={{ background: css(s.color) }} />
          </div>
        ))}
      </div>
      {stops.map((s, i) => {
        const stopLabel = `${label}: Farbe von Stopp ${i + 1}`;
        const setStop = (q: ColorStop) => onChange({ ...p, stops: stops.map((x, k) => (k === i ? q : x)) });
        // Farbe von Hand: Bindung an die Variable lösen; Binden übernimmt die Farbe der Variable (Standard-Mode)
        const recolor = (c: Color) => { const { variable: _v, ...rest } = s; setStop({ ...rest, color: c }); };
        const bindStop = (id?: string) => { const v = id ? variables?.find((x) => x.id === id) : undefined; const { variable: _v, ...rest } = s; setStop(v ? { ...rest, color: v.color, variable: { variableId: v.id } } : rest); };
        return (
          <div key={i} className={`row stop${i === sel ? " selected" : ""}`} onPointerDownCapture={() => setSelected(i)} onFocusCapture={() => setSelected(i)}>
            <ColorPicker value={s.color} alpha label={stopLabel} open={pickerOpen === i} onOpenChange={(o) => setPickerOpen(o ? i : undefined)} onChange={recolor} />
            <NumField label="Pos" value={Math.round(s.position * 100)} min={0} max={100} suffix="%" onCommit={(v) => put(moveStop(stops, i, v / 100))} />
            {s.variable
              ? <BoundChip kind="color" label={stopLabel} variables={variables} current={s.variable.variableId} onPick={bindStop} onUnbind={() => bindStop()} />
              : <NumField label="α" value={Math.round(s.color.a * 100)} min={0} max={100} suffix="%" onCommit={(v) => recolor({ ...s.color, a: v / 100 })}
                  extra={<BindButton kind="color" label={stopLabel} variables={variables} onPick={bindStop} />} />}
            <Button size="small" appearance="subtle" icon={<DeleteRegular />} disabled={stops.length <= MIN_STOPS} aria-label={`${label}: Farbstopp ${i + 1} entfernen`} title="Farbstopp entfernen" onClick={() => remove(i)} />
          </div>
        );
      })}
      <div className="row">
        <Button size="small" appearance="subtle" icon={<AddRegular />} onClick={() => put(insertStopInGap(stops))}>Farbstopp</Button>
        {p.type !== "radial-gradient" && p.type !== "diamond-gradient" && <NumField label="Winkel" value={angle} suffix="°" onCommit={(v) => onChange({ ...p, transform: rotatedGradient(v) })} />}
        <Button size="small" appearance="subtle" icon={<ArrowRotateClockwiseRegular />} aria-label={`${label}: Verlauf um 90° drehen`} title="Um 90° drehen" onClick={() => onChange({ ...p, transform: rotatedGradient(angle + 90) })} />
        {canvas && <ToggleButton data-canvas-toggle size="small" appearance="subtle" icon={<HandDrawRegular />} checked={canvas.active}
          aria-label={`${label}: Verlaufsgriffe auf der Fläche`} title={canvas.active ? "Griffe auf der Fläche ausblenden (Esc)" : "Griffe auf der Fläche zeigen: Anfang, Ende und Breite ziehen"}
          onClick={() => { if (canvas.active) { manualOff.current = true; canvas.stop(); } else { manualOff.current = false; canvas.start(); } }} />}
      </div>
    </div>
  );
}

const EFFECT_TYPES: [Effect["type"], string][] = [["drop-shadow", "Schlagschatten"], ["inner-shadow", "Innenschatten"], ["layer-blur", "Ebenenunschärfe"], ["background-blur", "Hintergrundunschärfe"], ["noise", "Rauschen"], ["glass", "Glas"]];
const SHADOW_DEFAULT: Extract<Effect, { type: "drop-shadow" | "inner-shadow" }> = { type: "drop-shadow", color: { r: 0, g: 0, b: 0, a: 0.25 }, offset: { x: 0, y: 4 }, radius: 4, spread: 0, visible: true, blendMode: "normal" };
type Blur = Extract<Effect, { type: "layer-blur" | "background-blur" }>;
type Noise = Extract<Effect, { type: "noise" }>;
type Glass = Extract<Effect, { type: "glass" }>;
export const NOISE_DEFAULT: Noise = { type: "noise", noise: "mono", color: { r: 0, g: 0, b: 0, a: 0.25 }, size: 1, density: 0.5, opacity: 1, visible: true };
export const GLASS_DEFAULT: Glass = { type: "glass", frost: 4, refraction: 0.5, depth: 20, dispersion: 0.5, lightAngle: -45, lightIntensity: 0.5, visible: true };

/** Richtungen der progressiven Unschärfe (Start → Ende, Anteile der Größe) */
const BLUR_DIRECTIONS: [string, string, { start: { x: number; y: number }; end: { x: number; y: number } }][] = [
  ["down", "Oben → unten", { start: { x: 0.5, y: 0 }, end: { x: 0.5, y: 1 } }],
  ["up", "Unten → oben", { start: { x: 0.5, y: 1 }, end: { x: 0.5, y: 0 } }],
  ["right", "Links → rechts", { start: { x: 0, y: 0.5 }, end: { x: 1, y: 0.5 } }],
  ["left", "Rechts → links", { start: { x: 1, y: 0.5 }, end: { x: 0, y: 0.5 } }],
];
const directionOf = (p: NonNullable<Blur["progressive"]>) =>
  BLUR_DIRECTIONS.find(([, , d]) => Math.abs(d.start.x - p.start.x) < 0.01 && Math.abs(d.start.y - p.start.y) < 0.01 && Math.abs(d.end.x - p.end.x) < 0.01 && Math.abs(d.end.y - p.end.y) < 0.01)?.[0] ?? "custom";

export function convertEffect(e: Effect, type: Effect["type"]): Effect {
  if (e.type === type) return e;
  const visible = e.visible;
  const radius = "radius" in e ? e.radius : e.type === "glass" ? e.frost : 4;
  if (type === "noise") return { ...NOISE_DEFAULT, visible };
  if (type === "glass") return { ...GLASS_DEFAULT, frost: radius, visible };
  if (type === "layer-blur" || type === "background-blur") return { type, radius, visible, ...(e.type === "layer-blur" || e.type === "background-blur") && e.progressive ? { progressive: e.progressive } : {} };
  if (e.type === "drop-shadow" || e.type === "inner-shadow") return { ...e, type };
  return { ...SHADOW_DEFAULT, type, radius, visible };
}

const pct = (v: number) => Math.round(v * 100);

function BlurFields({ e, set, bindTo }: { e: Blur; set(e: Effect): void; bindTo?: ((f: EffectField) => NumberBindTo | undefined) | undefined }) {
  const p = e.progressive;
  return (
    <>
      <div className="row">
        <Select size="small" value={p ? "progressive" : "uniform"} aria-label="Unschärfe: Verlauf"
          onChange={(_, d) => set(d.value === "progressive" ? { ...e, progressive: { startRadius: 0, ...BLUR_DIRECTIONS[0]![2] } } : { type: e.type, radius: e.radius, visible: e.visible })}>
          <option value="uniform">Gleichmäßig</option>
          <option value="progressive">Progressiv</option>
        </Select>
        {p && <Select size="small" value={directionOf(p)} aria-label="Unschärfe: Richtung"
          onChange={(_, d) => { const dir = BLUR_DIRECTIONS.find(([k]) => k === d.value); if (dir) set({ ...e, progressive: { ...p, ...dir[2] } }); }}>
          {BLUR_DIRECTIONS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          {directionOf(p) === "custom" && <option value="custom">Eigene</option>}
        </Select>}
      </div>
      <div className="grid2">
        {p && <NumField label="Anfang" value={p.startRadius} min={0} onCommit={(startRadius) => set({ ...e, progressive: { ...p, startRadius } })} />}
        <NumField label={p ? "Ende" : "Unschärfe"} value={e.radius} min={0} onCommit={(radius) => set({ ...e, radius })} bindTo={bindTo?.("radius")} />
      </div>
    </>
  );
}

function NoiseFields({ e, set }: { e: Noise; set(e: Effect): void }) {
  const color = (label: string, c: Color, put: (c: Color) => void) => (
    <div className="row">
      <ColorField label={label} paint={{ ...SOLID_DEFAULT, color: c }} onChange={(p) => p.type === "solid" && put({ ...p.color, a: c.a })} />
      <span className="paint-opacity"><NumField label="" value={pct(c.a)} min={0} max={100} suffix="%" onCommit={(v) => put({ ...c, a: v / 100 })} /></span>
    </div>
  );
  return (
    <>
      <div className="row">
        <Select size="small" value={e.noise} aria-label="Rauschen: Art"
          onChange={(_, d) => { const noise = d.value as Noise["noise"]; set({ ...e, noise, ...(noise === "duo" && !e.secondaryColor ? { secondaryColor: { r: 1, g: 1, b: 1, a: 0.25 } } : {}) }); }}>
          <option value="mono">Einfarbig</option>
          <option value="duo">Zweifarbig</option>
          <option value="multi">Bunt</option>
        </Select>
      </div>
      {e.noise !== "multi" && color("Rauschfarbe", e.color, (c) => set({ ...e, color: c }))}
      {e.noise === "duo" && e.secondaryColor && color("Zweite Rauschfarbe", e.secondaryColor, (c) => set({ ...e, secondaryColor: c }))}
      <div className="grid2">
        <NumField label="Größe" value={e.size} min={0.25} onCommit={(size) => set({ ...e, size })} />
        <NumField label="Dichte" value={pct(e.density)} min={0} max={100} suffix="%" onCommit={(v) => set({ ...e, density: v / 100 })} />
        {e.noise === "multi" && <NumField label="Deckkraft" value={pct(e.opacity)} min={0} max={100} suffix="%" onCommit={(v) => set({ ...e, opacity: v / 100 })} />}
      </div>
    </>
  );
}

function GlassFields({ e, set }: { e: Glass; set(e: Effect): void }) {
  return (
    <div className="grid2">
      <NumField label="Licht" value={e.lightAngle} suffix="°" onCommit={(lightAngle) => set({ ...e, lightAngle })} />
      <NumField label="Lichtstärke" value={pct(e.lightIntensity)} min={0} max={100} suffix="%" onCommit={(v) => set({ ...e, lightIntensity: v / 100 })} />
      <NumField label="Brechung" value={pct(e.refraction)} min={0} max={100} suffix="%" onCommit={(v) => set({ ...e, refraction: v / 100 })} />
      <NumField label="Tiefe" value={e.depth} min={1} onCommit={(depth) => set({ ...e, depth })} />
      <NumField label="Streuung" value={pct(e.dispersion)} min={0} max={100} suffix="%" onCommit={(v) => set({ ...e, dispersion: v / 100 })} />
      <NumField label="Milchglas" value={e.frost} min={0} onCommit={(frost) => set({ ...e, frost })} />
    </div>
  );
}

/**
 * Effekte der Ebene. Schattenfarbe und die Zahlen (Versatz, Unschärfe, Ausbreitung; bei Unschärfe-Effekten der Radius)
 * lassen sich an Variablen binden (Scopes „Effekte“); eine Änderung von Hand löst die Bindung dieses Felds.
 */
export function EffectList({ effects, onChange, colorVariables, numberVariables }: { effects: Effect[]; onChange(next: Effect[]): void; colorVariables?: ColorVariable[] | undefined; numberVariables?: NumberVariable[] | undefined }) {
  const put = (i: number, e: Effect) => onChange(effects.map((q, k) => (k === i ? e : q)));
  const set = (i: number, e: Effect) => put(i, detachEditedEffect(effects[i], e));
  // Bindung eines Zahlenfelds am Effekt i (nur mit passenden Variablen oder wenn schon gebunden)
  const bindTo = (i: number, e: Effect) => (f: EffectField): NumberBindTo | undefined => {
    const boundId = "bindings" in e ? e.bindings?.[f] : undefined;
    if (!numberVariables?.length && !boundId) return undefined;
    return { boundId, variables: numberVariables ?? [], onBind: (id) => put(i, bindEffect(e, f, id, id ? numberVariables?.find((v) => v.id === id)?.value : undefined)) };
  };
  // Effekte zeigt der Inspektor in Modellreihenfolge (wie bisher), deshalb ohne Umkehrung
  const reorder = useReorder(effects.length, (from, slot) => onChange([...moveItem(effects, from, slot)]));
  return (
    <div className="paint-list" ref={reorder.list}>
      {effects.map((e, i) => (
        <div key={i} className={`paint-item${e.visible ? "" : " hidden"}${reorder.dragging === i ? " dragging" : ""}`}>
          <div className="row">
            {reorder.grip(i, "Effekt")}
            <Eye on={e.visible} label="Effekt" onToggle={() => set(i, { ...e, visible: !e.visible })} />
            <Select size="small" className="paint-type" value={e.type} aria-label="Effekt: Art" onChange={(_, d) => set(i, convertEffect(e, d.value as Effect["type"]))}>
              {EFFECT_TYPES.map(([t, l]) => <option key={t} value={t}>{l}</option>)}
            </Select>
            <Button size="small" appearance="subtle" icon={<DeleteRegular />} aria-label="Effekt entfernen" title="Entfernen" onClick={() => onChange(effects.filter((_, k) => k !== i))} />
          </div>
          {e.type === "drop-shadow" || e.type === "inner-shadow"
            ? <>
                <div className="row">
                  <ColorField label="Schattenfarbe" paint={{ ...SOLID_DEFAULT, color: e.color, ...(e.bindings?.color ? { variable: { variableId: e.bindings.color } } : {}) }} variables={colorVariables}
                    onChange={(p) => {
                      if (p.type !== "solid") return;
                      if (p.variable) { if (p.variable.variableId !== e.bindings?.color) put(i, bindEffect(e, "color", p.variable.variableId, p.color)); return; }
                      const unbound = e.bindings?.color ? bindEffect(e, "color", undefined) as typeof e : e;
                      const same = p.color.r === e.color.r && p.color.g === e.color.g && p.color.b === e.color.b;
                      put(i, same ? unbound : { ...unbound, color: { ...p.color, a: e.color.a } });
                    }} />
                  {!e.bindings?.color && <span className="paint-opacity"><NumField label="" value={Math.round(e.color.a * 100)} min={0} max={100} suffix="%" onCommit={(v) => set(i, { ...e, color: { ...e.color, a: v / 100 } })} /></span>}
                </div>
                <div className="grid2">
                  <NumField label="X" value={e.offset.x} onCommit={(x) => set(i, { ...e, offset: { ...e.offset, x } })} bindTo={bindTo(i, e)("offsetX")} />
                  <NumField label="Y" value={e.offset.y} onCommit={(y) => set(i, { ...e, offset: { ...e.offset, y } })} bindTo={bindTo(i, e)("offsetY")} />
                  <NumField label="Unschärfe" value={e.radius} min={0} onCommit={(radius) => set(i, { ...e, radius })} bindTo={bindTo(i, e)("radius")} />
                  <NumField label="Ausbreitung" value={e.spread} onCommit={(spread) => set(i, { ...e, spread })} bindTo={bindTo(i, e)("spread")} />
                </div>
              </>
            : e.type === "noise" ? <NoiseFields e={e} set={(x) => set(i, x)} />
            : e.type === "glass" ? <GlassFields e={e} set={(x) => set(i, x)} />
            : <BlurFields e={e as Blur} set={(x) => set(i, x)} bindTo={bindTo(i, e)} />}
        </div>
      ))}
      {reorder.line}
      <Button size="small" icon={<AddRegular />} onClick={() => onChange([...effects, SHADOW_DEFAULT])}>Effekt</Button>
    </div>
  );
}
