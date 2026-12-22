/**
 * Layout im Inspektor, geordnet wie Figma UI3: Fluss (Richtung, Umbruch, Grid), Größe (Fest, Inhalt, Füllen; Min/Max),
 * Ausrichtung und Abstand („Auto“ im Abstandsfeld), Innenabstand, dahinter „Erweitert“
 * (Basislinie, Konturen zählen, Stapeln, Rasterstil). Dazu absolute Position im Auto Layout und Constraints. Neu berechnet wird über `reflow`.
 */
import { useId, useState, type ReactNode, type SyntheticEvent } from "react";
import type { AutoLayout, Constraint, GridAlign, GridChild, GridLayout, LayoutGrid, Node, NumberField } from "@moqli/model";
import { formatGridTracks, inFlow, parseGridTracks, suggestGrid } from "@moqli/model";
import { Button, Checkbox, Input, Menu, MenuItemRadio, MenuList, MenuPopover, MenuTrigger, Select, ToggleButton, Tooltip } from "@fluentui/react-components";
import { AddRegular, ArrowDownRegular, BorderAllRegular, ArrowRightRegular, ArrowWrapRegular, ChevronDownRegular, ChevronRightRegular, DeleteRegular, DismissRegular, EyeOffRegular, EyeRegular, GridRegular, SettingsRegular } from "@fluentui/react-icons";
import { BoundNumber, NumberBindButton, NumField, useCommitOnUnmount, useFieldBinding, type NumberBindTo } from "./PropertiesEditor.tsx";
import type { TextChange } from "./textedit.ts";
import { parseNumExpr } from "./numexpr.ts";

type Axis = "x" | "y";
type Mode = "fixed" | "hug" | "fill";
const CONTAINERS = new Set(["frame", "component"]);
const ALIGN: AutoLayout["primaryAlign"][] = ["start", "center", "end"];

/** Auto Layout aus der bisherigen Anordnung der Kinder vorschlagen (Richtung, Abstand, Innenabstand) */
export function suggestAutoLayout(n: Node, kids: Node[], parent?: Node): AutoLayout {
  const vis = kids.filter((k) => k.visible);
  // Wie in Figma: beide Achsen „Inhalt“ (Hug); ein leerer Rahmen behält seine Größe, bis Inhalt hineinkommt (reflow
  // legt Rahmen ohne Kinder im Fluss nicht neu). Bildschirme mit Gerätefassung bleiben in Gerätegröße.
  const keep = !!n.device && parent?.type === "page";
  const sizing = keep ? "fixed" : "hug";
  const box = (k: Node) => ({ x: k.transform[4], y: k.transform[5], w: k.size.x, h: k.size.y });
  const bs = vis.map(box);
  const spread = (f: (b: ReturnType<typeof box>) => number) => (bs.length ? Math.max(...bs.map(f)) - Math.min(...bs.map(f)) : 0);
  const direction = spread((b) => b.x + b.w / 2) > spread((b) => b.y + b.h / 2) ? "horizontal" : "vertical";
  const along = [...bs].sort((a, b) => (direction === "horizontal" ? a.x - b.x : a.y - b.y));
  const gaps = along.slice(1).map((b, i) => (direction === "horizontal" ? b.x - (along[i]!.x + along[i]!.w) : b.y - (along[i]!.y + along[i]!.h)));
  const median = gaps.length ? [...gaps].sort((a, b) => a - b)[Math.floor(gaps.length / 2)]! : bs.length ? 10 : 16;
  const inset = (f: (b: ReturnType<typeof box>) => number) => Math.max(0, Math.round(bs.length ? Math.min(...bs.map(f)) : 16));
  return {
    direction, spacing: Math.max(0, Math.round(median)),
    padding: { left: inset((b) => b.x), top: inset((b) => b.y), right: inset((b) => n.size.x - b.x - b.w), bottom: inset((b) => n.size.y - b.y - b.h) },
    primaryAlign: "start", counterAlign: "start", primarySizing: sizing, counterSizing: sizing, wrap: false,
  };
}

/** Größenverhalten einer Achse: Füllen (im Auto Layout des Elternknotens), Inhalt (Hug) oder fest */
export function sizingMode(n: Node, parent: Node | undefined, axis: Axis): Mode {
  const pal = parent?.autoLayout, al = n.autoLayout;
  if (pal && parent && inFlow(n, parent)) {
    const parentMain: Axis = pal.direction === "horizontal" ? "x" : "y";
    if (axis === parentMain ? (n.layoutChild?.grow ?? 0) > 0 : n.layoutChild?.alignSelf === "stretch") return "fill";
  }
  if (al) return (axis === (al.direction === "horizontal" ? "x" : "y") ? al.primarySizing : al.counterSizing) === "hug" ? "hug" : "fixed";
  if (n.text) return n.text.autoResize === "width-and-height" || (axis === "y" && n.text.autoResize === "height") ? "hug" : "fixed";
  return "fixed";
}

/** Maß mit Größenverhalten wie in Figmas Plakette: „120 Inhalt × 40“, „Füllen“ für gefüllte Achsen */
export function sizeBadge(n: Node, parent: Node | undefined): string {
  const r = (v: number) => Math.round(v * 100) / 100;
  const word = { fixed: "", hug: " Inhalt", fill: " Füllen" } as const;
  return `${r(n.size.x)}${word[sizingMode(n, parent, "x")]} × ${r(n.size.y)}${word[sizingMode(n, parent, "y")]}`;
}

type Limits = NonNullable<Node["sizeLimits"]>;
const LIMITS: [keyof Limits, string][] = [["minWidth", "Min. B"], ["maxWidth", "Max. B"], ["minHeight", "Min. H"], ["maxHeight", "Max. H"]];

/** Grenzen, die das Größenmenü einer Achse anbietet (wie Figma „Add min width …“) */
export const LIMITS_OF: Record<"x" | "y", [keyof Limits, string][]> = { x: [["minWidth", "Min. Breite"], ["maxWidth", "Max. Breite"]], y: [["minHeight", "Min. Höhe"], ["maxHeight", "Max. Höhe"]] };

/** Neue Grenze aus dem Größenmenü: startet bei der aktuellen Größe (auf 0,01 wie angezeigt), ändert also nichts */
export function addLimit(limits: Limits | undefined, k: keyof Limits, size: { x: number; y: number }): Limits {
  const v = k.endsWith("Width") ? size.x : size.y;
  // Min. abrunden, Max. aufrunden, damit die Grenze die aktuelle Größe nie verschiebt
  const r = k.startsWith("min") ? Math.floor(v * 100) / 100 : Math.ceil(v * 100) / 100;
  return { ...limits, [k]: r };
}

/**
 * Mindest- und Höchstmaße: nur gesetzte Grenzen erscheinen (hinzufügen über das Größenmenü), je mit Entfernen. Wirken,
 * wenn Auto Layout die Größe bestimmt.
 */
function SizeLimits({ limits, bound, onChange }: { limits: Limits | undefined; bound?: string[]; onChange(l: Limits | undefined): void }) {
  const set = (k: keyof Limits, input: HTMLInputElement) => {
    // leer = keine Grenze; sonst Rechenausdrücke wie in den übrigen Zahlenfeldern, relativ (`+16`) zum bisherigen Wert
    const raw = input.value, old = limits?.[k];
    const e = raw.trim() ? parseNumExpr(raw) : undefined;
    const v = !e ? undefined : e.kind === "abs" ? e.value : old !== undefined ? e.apply(old) : undefined;
    if (raw.trim() && (v === undefined || v < 0)) { input.value = old !== undefined ? String(old) : ""; return; }
    const next: Limits = { ...limits };
    if (v === undefined) delete next[k]; else next[k] = v;
    if (next[k] === limits?.[k]) return;
    onChange(Object.keys(next).length ? next : undefined);
  };
  const remove = (k: keyof Limits) => { const next: Limits = { ...limits }; delete next[k]; onChange(Object.keys(next).length ? next : undefined); };
  // gesetzte oder an eine Variable gebundene Grenzen; neue kommen über das Größenmenü
  const shown = LIMITS.filter(([k]) => limits?.[k] !== undefined || bound?.includes(k));
  if (!shown.length) return null;
  return (
    <div className="grid2 size-limits" title="Mindest- und Höchstmaße: gelten für Inhalt, Füllen und Strecken">
      {shown.map(([k, label]) => <SizeLimit key={k} k={k} label={label} value={limits?.[k]} set={set} onRemove={() => remove(k)} />)}
    </div>
  );
}

/** Ein Mindest- bzw. Höchstmaß; an eine Zahlen-Variable bindbar (gebunden: Chip, Lösen im Popover – das Raster ist eng) */
function SizeLimit({ k, label, value, set, onRemove }: { k: keyof Limits; label: string; value: number | undefined; set(k: keyof Limits, input: HTMLInputElement): void; onRemove(): void }) {
  const long = label.replace("B", "Breite").replace("H", "Höhe");
  // zugänglicher Name beginnt mit der sichtbaren Abkürzung (WCAG 2.5.3), danach ausgeschrieben
  const spoken = `${label} (${label.startsWith("Min") ? "minimale" : "maximale"} ${label.endsWith("B") ? "Breite" : "Höhe"})`;
  const b = useFieldBinding(k);
  if (b?.boundId) return <BoundNumber label={label} b={b as NumberBindTo & { boundId: string }} value={value} compact />;
  return (
    <label key={`${k}:${value ?? ""}`} className="numfield size-limit"><span>{label}</span>
      <Input size="small" defaultValue={value !== undefined ? String(value) : ""} placeholder="–" aria-label={spoken}
        onBlur={(e) => set(k, e.target)} onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} />
      <NumberBindButton label={long} b={b} />
      <Button size="small" appearance="subtle" icon={<DismissRegular />} aria-label={`${long} entfernen`} title="Grenze entfernen" onClick={onRemove} />
    </label>
  );
}

/**
 * Innenabstand wie in Figma: zwei Felder (waagerecht, senkrecht), bei ungleichen Seiten oder auf Wunsch alle vier.
 */
function PaddingFields({ padding, bound, onChange }: { padding: AutoLayout["padding"]; bound: boolean; onChange(p: Partial<AutoLayout["padding"]>): void }) {
  const uneven = padding.left !== padding.right || padding.top !== padding.bottom;
  const [split, setSplit] = useState(uneven || bound);
  const four = split || uneven || bound;
  return (
    <div className="padding-fields">
      {four
        ? <div className="grid4">
            {([["left", "Links"], ["top", "Oben"], ["right", "Rechts"], ["bottom", "Unten"]] as const).map(([k, label]) => (
              <NumField key={k} label={label[0]!} field={`padding${k[0]!.toUpperCase()}${k.slice(1)}` as NumberField} value={padding[k]} min={0} onCommit={(v) => onChange({ [k]: v })} />
            ))}
          </div>
        : <div className="grid2">
            <NumField label="↔" value={padding.left} min={0} onCommit={(v) => onChange({ left: v, right: v })} />
            <NumField label="↕" value={padding.top} min={0} onCommit={(v) => onChange({ top: v, bottom: v })} />
          </div>}
      <Tooltip content={four ? "Innenabstand waagerecht/senkrecht" : "Innenabstand je Seite"} relationship="label">
        <ToggleButton size="small" appearance="subtle" checked={four} disabled={uneven || bound} icon={<BorderAllRegular />} onClick={() => setSplit(!split)} />
      </Tooltip>
    </div>
  );
}

/** Eingabe im Abstandsfeld: „Auto“ (gleichmäßig verteilt, space-between) oder ein fester Wert */
export type GapInput = { kind: "auto" } | { kind: "fixed"; value: number };

/**
 * Eingabe im Abstandsfeld deuten wie in Figma: „auto“ (Groß-/Kleinschreibung egal) stellt auf Auto, eine Zahl oder
 * ein Rechenausdruck auf festen Abstand; relative Ausdrücke (`+8`) rechnen mit dem gespeicherten Abstand.
 * `undefined` bei ungültiger Eingabe.
 */
export function parseGapInput(raw: string, spacing: number): GapInput | undefined {
  const s = raw.trim();
  if (/^auto$/i.test(s)) return { kind: "auto" };
  const e = parseNumExpr(s);
  if (!e) return undefined;
  const v = e.kind === "abs" ? e.value : e.apply(spacing);
  return Number.isFinite(v) ? { kind: "fixed", value: Math.round(v * 100) / 100 } : undefined;
}

/** Änderung am Auto Layout für eine Abstandseingabe; leer, wenn sich nichts ändert */
export function applyGap(al: AutoLayout, g: GapInput): Partial<AutoLayout> {
  const auto = al.primaryAlign === "space-between";
  if (g.kind === "auto") return auto ? {} : { primaryAlign: "space-between" };
  // fester Abstand: aus Auto zurück auf „Anfang“ (wie bisher beim Abwählen von Auto)
  if (!auto && g.value === al.spacing) return {};
  return { ...(g.value !== al.spacing ? { spacing: g.value } : {}), ...(auto ? { primaryAlign: "start" as const } : {}) };
}

/**
 * Einstellungen unter „Erweitert“, die vom Standard abweichen (für den Punkt am Knopf und seine Beschriftung):
 * Text an Basislinie, Konturen zählen, Stapeln „Erstes oben“, verknüpfter Rasterstil.
 */
export function advancedDeviations(n: Pick<Node, "autoLayout" | "styleRefs">): string[] {
  const al = n.autoLayout, out: string[] = [];
  if (al?.counterAlign === "baseline") out.push("Text an Basislinie");
  if (al?.strokesIncluded) out.push("Konturen zählen");
  if (al?.reverseZIndex) out.push("Erstes oben");
  if (n.styleRefs?.grid) out.push("Rasterstil");
  return out;
}

/** Abstand zwischen den Kindern: Zahl (mit Variablenbindung, Rechenausdrücken, Ziehen) oder „Auto“; Auswahl im Menü daneben */
function GapField({ al, onChange }: { al: AutoLayout; onChange(p: Partial<AutoLayout>): void }) {
  const auto = al.primaryAlign === "space-between";
  const apply = (g: GapInput | undefined) => { if (!g) return false; const p = applyGap(al, g); if (Object.keys(p).length) onChange(p); return true; };
  // „auto“ im festen Zahlenfeld eintippen: vor dessen eigener Übernahme abfangen (es kennt nur Zahlen)
  const typedAuto = (e: SyntheticEvent) => {
    const t = e.target as HTMLInputElement;
    if (t.tagName === "INPUT" && /^\s*auto\s*$/i.test(t.value)) apply({ kind: "auto" });
  };
  return (
    <div className="gap-field" onKeyDownCapture={(e) => { if (e.key === "Enter") typedAuto(e); }} onBlurCapture={typedAuto}>
      {auto ? <AutoGapInput al={al} apply={apply} /> : <NumField label="Abstand" field="spacing" value={al.spacing} onCommit={(v) => apply({ kind: "fixed", value: v })} />}
      <Menu checkedValues={{ gap: [auto ? "auto" : "fixed"] }} onCheckedValueChange={(_, d) => apply(d.checkedItems[0] === "auto" ? { kind: "auto" } : { kind: "fixed", value: al.spacing })}>
        <MenuTrigger disableButtonEnhancement>
          <Button size="small" appearance="subtle" className="gap-menu" icon={<ChevronDownRegular />} aria-label="Abstand: Auto oder fester Wert" title="Auto oder fester Abstand" />
        </MenuTrigger>
        <MenuPopover>
          <MenuList>
            <MenuItemRadio name="gap" value="auto">Auto (gleichmäßig verteilen)</MenuItemRadio>
            <MenuItemRadio name="gap" value="fixed">{`Fester Abstand (${Math.round(al.spacing * 100) / 100})`}</MenuItemRadio>
          </MenuList>
        </MenuPopover>
      </Menu>
    </div>
  );
}

/** Abstandsfeld im Zustand „Auto“: zeigt „Auto“; eine Zahl (oder ↑/↓) stellt auf festen Abstand */
function AutoGapInput({ al, apply }: { al: AutoLayout; apply(g: GapInput | undefined): boolean }) {
  const [text, setText] = useState("Auto");
  const commit = (raw: string) => {
    edited.current = false;
    const g = parseGapInput(raw, al.spacing);
    if (!apply(g) || g?.kind === "auto") setText("Auto");
  };
  const edited = useCommitOnUnmount(() => commit(text));
  return (
    <label className="numfield"><span>Abstand</span>
      <Input size="small" value={text} aria-label="Abstand (Auto: gleichmäßig verteilt; Zahl für festen Abstand)" title="Auto: Kinder gleichmäßig verteilt. Zahl eingeben für festen Abstand."
        onChange={(_, d) => { edited.current = true; setText(d.value); }} onBlur={() => commit(text)}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit(text);
          else if (e.key === "Escape") { edited.current = false; setText("Auto"); }
          else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
            e.preventDefault(); e.stopPropagation();
            apply({ kind: "fixed", value: al.spacing + (e.shiftKey ? 10 : 1) * (e.key === "ArrowUp" ? 1 : -1) });
          }
        }} />
    </label>
  );
}

/** Aufklappzustand von „Erweitert“, über Auswahlwechsel hinweg (der Inspektor wird dabei neu aufgebaut) */
let advancedOpen = false;

/** „Erweitert“ wie Figmas „Advanced layout settings“: Knopf mit Punkt bei abweichenden Werten, Inhalt aufklappbar */
function AdvancedLayout({ deviations, children }: { deviations: string[]; children: ReactNode }) {
  const [open, setOpen] = useState(advancedOpen);
  const body = useId();
  const toggle = () => { advancedOpen = !open; setOpen(!open); };
  const hint = deviations.length ? `Abweichend: ${deviations.join(", ")}` : undefined;
  return (
    <div className="al-advanced">
      <button type="button" className="al-advanced-head" aria-expanded={open} aria-controls={body} title={hint ?? "Erweiterte Layout-Einstellungen"}
        aria-label={`Erweitert${deviations.length ? ` (${hint})` : ""}`} onClick={toggle}>
        <SettingsRegular aria-hidden />
        <span>Erweitert</span>
        {deviations.length > 0 && <span className="al-advanced-dot" aria-hidden />}
        {open ? <ChevronDownRegular aria-hidden className="al-advanced-chev" /> : <ChevronRightRegular aria-hidden className="al-advanced-chev" />}
      </button>
      <div id={body} className="al-advanced-body" hidden={!open}>{children}</div>
    </div>
  );
}

export function LayoutSection({ node: n, parent, kids, onChange, onChangeOther, onText, gridStyle }: {
  /** Zeile zum Verknüpfen eines Rasterstils */
  gridStyle?: ReactNode;
  node: Node; parent: Node | undefined; kids(): Node[];
  onChange(patch: Partial<Node>): void; onChangeOther?(id: string, patch: Partial<Node>): void; onText?(c: TextChange): void;
}) {
  const al = n.autoLayout;
  const grid = n.grid;
  const inGrid = !!parent?.grid && inFlow(n, parent);
  /** Auto Layout ↔ Grid: Abstände und Innenabstand bleiben, Kinder bekommen ihre Zelle aus der Anordnung */
  const toGrid = () => {
    const s = suggestGrid(n, kids(), al?.spacing ?? 10, al?.padding ?? { top: 10, right: 10, bottom: 10, left: 10 });
    onChange({ autoLayout: undefined, grid: s.grid });
    for (const [id, cell] of s.cells) onChangeOther?.(id, { gridChild: cell });
  };
  const toFlex = (direction: AutoLayout["direction"], wrap: boolean) => {
    const base = al ?? suggestAutoLayout(n, kids(), parent);
    onChange({ grid: undefined, autoLayout: { ...base, direction, wrap, ...(grid ? { spacing: grid.columnGap, padding: grid.padding } : {}) } });
  };
  const pal = parent?.autoLayout;
  const flow = !!pal && inFlow(n, parent);
  // Instanzen zeigen ihr Auto Layout wie in Figma; Werte sind Overrides, Hinzufügen, Entfernen und Grid gibt es dort nicht (Nachlese)
  const isInstance = n.type === "instance";
  const container = CONTAINERS.has(n.type) || (isInstance && !!al);
  const setAl = (p: Partial<AutoLayout>) => al && onChange({ autoLayout: { ...al, ...p } });
  const lc = { grow: 0, alignSelf: "auto" as const, absolute: false, ...n.layoutChild };

  // Größenverhalten je Achse
  const parentMain: Axis | undefined = pal ? (pal.direction === "horizontal" ? "x" : "y") : undefined;
  const ownMain: Axis | undefined = al ? (al.direction === "horizontal" ? "x" : "y") : undefined;
  const modeOf = (axis: Axis): Mode => sizingMode(n, parent, axis);
  const canHug = !!al || !!n.text;
  const setMode = (axis: Axis, mode: Mode) => {
    const patch: Partial<Node> = {};
    if (flow) {
      const main = axis === parentMain;
      const next = { ...lc, ...(main ? { grow: mode === "fill" ? 1 : 0 } : { alignSelf: mode === "fill" ? "stretch" as const : "auto" as const }) };
      patch.layoutChild = next;
    }
    if (al) {
      const key = axis === ownMain ? "primarySizing" : "counterSizing";
      patch.autoLayout = { ...al, [key]: mode === "hug" ? "hug" : "fixed" };
    }
    if (Object.keys(patch).length) onChange(patch);
    if (n.text && onText) {
      const ar = n.text.autoResize;
      const w = axis === "x" ? mode : modeOf("x"), h = axis === "y" ? mode : modeOf("y");
      const next = w === "hug" ? "width-and-height" : h === "hug" ? "height" : "none";
      if (next !== ar && !(ar === "truncate" && next === "none")) onText({ autoResize: next });
    }
  };
  const ModeSelect = ({ axis, label }: { axis: Axis; label: string }) => (
    <label className="numfield"><span>{label}</span>
      <Select size="small" value={modeOf(axis)} aria-label={`${label}: Größenverhalten`}
        onChange={(_, d) => d.value.startsWith("add:") ? onChange({ sizeLimits: addLimit(n.sizeLimits, d.value.slice(4) as keyof Limits, n.size) }) : setMode(axis, d.value as Mode)}>
        <option value="fixed">Fest</option>
        {canHug && <option value="hug">Inhalt</option>}
        {flow && <option value="fill">Füllen</option>}
        {LIMITS_OF[axis].some(([k]) => n.sizeLimits?.[k] === undefined) && (
          <optgroup label="Grenzen">
            {LIMITS_OF[axis].filter(([k]) => n.sizeLimits?.[k] === undefined).map(([k, l]) => <option key={k} value={`add:${k}`}>{l} hinzufügen</option>)}
          </optgroup>
        )}
      </Select>
    </label>
  );

  const showConstraints = !!parent && CONTAINERS.has(parent.type) && !flow && !inGrid && parent.type !== "instance";
  const c = n.constraints ?? { horizontal: "start" as Constraint, vertical: "start" as Constraint };
  const setC = (p: Partial<typeof c>) => { const next = { ...c, ...p }; onChange({ constraints: next.horizontal === "start" && next.vertical === "start" ? undefined : next }); };

  // Breite und Höhe mit Größenverhalten, Mindest- und Höchstmaße darunter
  const sizeFields = (al || flow) && (
    <div className="al-size" role="group" aria-label="Größe">
      <div className="grid2">
        <ModeSelect axis="x" label="Breite" />
        <ModeSelect axis="y" label="Höhe" />
      </div>
      <SizeLimits limits={n.sizeLimits} bound={Object.keys(n.bindings ?? {})} onChange={(sizeLimits) => onChange({ sizeLimits })} />
    </div>
  );

  if (!container && !flow && !pal && !showConstraints && !inGrid) return null;
  return (
    <>
      {container && (
        <>
          <h4 className="with-action">Auto Layout
            {isInstance ? null : al || grid
              ? <Button size="small" appearance="subtle" icon={<DeleteRegular />} aria-label="Auto Layout entfernen" title="Auto Layout entfernen" onClick={() => onChange({ autoLayout: undefined, grid: undefined })} />
              : <Button size="small" appearance="subtle" icon={<AddRegular />} aria-label="Auto Layout hinzufügen" title="Auto Layout hinzufügen" onClick={() => onChange({ autoLayout: suggestAutoLayout(n, kids(), parent) })} />}
          </h4>
          {al && (
            <div className="autolayout">
              {/* Fluss: Richtung, Umbruch, Grid */}
              <div className="row" role="group" aria-label="Fluss">
                {([["vertical", false, "Untereinander", <ArrowDownRegular key="i" />], ["horizontal", false, "Nebeneinander", <ArrowRightRegular key="i" />], ["horizontal", true, "Nebeneinander mit Umbruch", <ArrowWrapRegular key="i" />]] as const).map(([dir, wrap, label, icon]) => (
                  <ToggleButton key={label} size="small" appearance="subtle" icon={icon} aria-label={label} title={label} checked={al.direction === dir && al.wrap === wrap}
                    onClick={() => setAl({ direction: dir, wrap })} />
                ))}
                {!isInstance && <ToggleButton size="small" appearance="subtle" icon={<GridRegular />} aria-label="Grid" title="Grid" checked={false} onClick={toGrid} />}
              </div>
              {/* Größe direkt unter dem Fluss (wie Figma UI3) */}
              {sizeFields}
              {/* Ausrichtung und Abstand */}
              <div className="al-align">
                <AlignGrid al={al} onChange={setAl} />
                <div className="al-gaps">
                  <GapField al={al} onChange={setAl} />
                  {al.wrap && <NumField label="Zeilen" field="counterSpacing" value={al.counterSpacing ?? al.spacing} onCommit={(v) => setAl({ counterSpacing: v })} />}
                </div>
              </div>
              <PaddingFields padding={al.padding} bound={!!n.bindings && Object.keys(n.bindings).some((k) => k.startsWith("padding"))} onChange={(p) => setAl({ padding: { ...al.padding, ...p } })} />
            </div>
          )}
          {grid && <GridEditor grid={grid} onChange={(g) => onChange({ grid: { ...grid, ...g } })} onFlex={toFlex} />}
          {al && (
            <AdvancedLayout deviations={advancedDeviations(n)}>
              {al && <>
                {(al.direction === "horizontal" || al.counterAlign === "baseline") && <Checkbox label="Text an Basislinie" checked={al.counterAlign === "baseline"} title="Texte (auch in Kindern) stehen auf einer gemeinsamen Grundlinie"
                  onChange={(_, d) => setAl({ counterAlign: d.checked ? "baseline" : "start" })} />}
                <Checkbox label="Konturen zählen" checked={!!al.strokesIncluded} title="Konturen außen bzw. mittig zählen zur Größe der Kinder (Figma „Strokes included in layout“)"
                  onChange={(_, d) => setAl({ strokesIncluded: d.checked ? true : undefined })} />
                <label className="numfield wide"><span>Stapeln</span>
                  <Select size="small" value={al.reverseZIndex ? "first" : "last"} aria-label="Stapeln (Reihenfolge)" title="Stapelreihenfolge" onChange={(_, d) => setAl({ reverseZIndex: d.value === "first" ? true : undefined })}>
                    <option value="last">Letztes oben</option><option value="first">Erstes oben</option>
                  </Select>
                </label>
              </>}
              {gridStyle && <div className="al-advanced-style"><span>Rasterstil</span>{gridStyle}</div>}
            </AdvancedLayout>
          )}
          {!isInstance && <LayoutGridsEditor grids={n.layoutGrids ?? []} onChange={(list) => onChange({ layoutGrids: list.length ? list : undefined })} />}
          {/* Ohne Auto Layout gehört der Rasterstil zu den Layout-Rastern, statt allein hinter „Erweitert“ zu stehen */}
          {!al && gridStyle && <div className="al-advanced-style"><span>Rasterstil</span>{gridStyle}</div>}
        </>
      )}
      {inGrid && <GridChildEditor grid={parent!.grid!} cell={n.gridChild ?? { row: 0, column: 0 }} onChange={(gridChild) => onChange({ gridChild })} />}
      {!(container && al) && sizeFields}
      {(pal || parent?.grid) && (
        <Checkbox label="Absolut positioniert (außerhalb des Auto Layouts)" checked={lc.absolute}
          onChange={(_, d) => onChange({ layoutChild: { ...lc, absolute: !!d.checked } })} />
      )}
      {showConstraints && (
        <>
          <h4>Constraints</h4>
          <div className="grid2">
            <label className="numfield wide"><span>Horizontal</span>
              <Select size="small" value={c.horizontal} aria-label="Horizontal (Constraint)" onChange={(_, d) => setC({ horizontal: d.value as Constraint })}>
                <option value="start">Links</option><option value="end">Rechts</option><option value="stretch">Links und rechts</option><option value="center">Mitte</option><option value="scale">Skalieren</option>
              </Select>
            </label>
            <label className="numfield wide"><span>Vertikal</span>
              <Select size="small" value={c.vertical} aria-label="Vertikal (Constraint)" onChange={(_, d) => setC({ vertical: d.value as Constraint })}>
                <option value="start">Oben</option><option value="end">Unten</option><option value="stretch">Oben und unten</option><option value="center">Mitte</option><option value="scale">Skalieren</option>
              </Select>
            </label>
          </div>
        </>
      )}
    </>
  );
}

/** 3 × 3 Ausrichtung; Spalten = horizontal, Zeilen = vertikal (je nach Richtung Haupt- oder Querachse) */
function AlignGrid({ al, onChange }: { al: AutoLayout; onChange(p: Partial<AutoLayout>): void }) {
  const horiz = al.direction === "horizontal";
  const cross = al.counterAlign === "baseline" ? "start" : al.counterAlign;
  const col = horiz ? al.primaryAlign : cross, row = horiz ? cross : al.primaryAlign;
  const name = (x: string, y: string) => `${{ start: "Oben", center: "Mitte", end: "Unten" }[y]} ${{ start: "links", center: "mittig", end: "rechts" }[x]}`;
  return (
    <div className="align-grid" role="group" aria-label="Ausrichtung">
      {ALIGN.map((y) => ALIGN.map((x) => {
        const on = (col === x || (al.primaryAlign === "space-between" && horiz)) && (row === y || (al.primaryAlign === "space-between" && !horiz));
        return (
          <Tooltip key={`${x}${y}`} content={name(x, y)} relationship="label">
            <button className={on ? "on" : ""} aria-pressed={on}
              onClick={() => onChange(horiz
                ? { primaryAlign: al.primaryAlign === "space-between" ? "space-between" : x, counterAlign: y as AutoLayout["counterAlign"] }
                : { primaryAlign: al.primaryAlign === "space-between" ? "space-between" : y, counterAlign: x as AutoLayout["counterAlign"] })}>
              <span />
            </button>
          </Tooltip>
        );
      }))}
    </div>
  );
}

/** Grid eines Rahmens: Richtung zurück zu Auto Layout, Spuren als Text, Abstände, Innenabstand */
function GridEditor({ grid, onChange, onFlex }: { grid: GridLayout; onChange(p: Partial<GridLayout>): void; onFlex(direction: AutoLayout["direction"], wrap: boolean): void }) {
  const TrackField = ({ label, k }: { label: string; k: "columns" | "rows" }) => (
    <label className="numfield wide"><span>{label}</span>
      <Input size="small" defaultValue={formatGridTracks(grid[k])} key={formatGridTracks(grid[k])} aria-label={`${label} (z. B. 1fr 1fr 120px auto)`}
        title="Anteile (fr), feste Breiten (px) oder auto (Inhalt); repeat(3, 1fr) geht auch"
        onBlur={(e) => { const t = parseGridTracks(e.target.value); if (t) onChange({ [k]: t }); else e.target.value = formatGridTracks(grid[k]); }}
        onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} />
    </label>
  );
  return (
    <div className="autolayout">
      <div className="row">
        <ToggleButton size="small" appearance="subtle" icon={<ArrowDownRegular />} aria-label="Untereinander" title="Untereinander" checked={false} onClick={() => onFlex("vertical", false)} />
        <ToggleButton size="small" appearance="subtle" icon={<ArrowRightRegular />} aria-label="Nebeneinander" title="Nebeneinander" checked={false} onClick={() => onFlex("horizontal", false)} />
        <ToggleButton size="small" appearance="subtle" icon={<ArrowWrapRegular />} aria-label="Nebeneinander mit Umbruch" title="Nebeneinander mit Umbruch" checked={false} onClick={() => onFlex("horizontal", true)} />
        <ToggleButton size="small" appearance="subtle" icon={<GridRegular />} aria-label="Grid" title="Grid" checked />
        <span className="hint">{grid.columns.length} × {grid.rows.length}</span>
      </div>
      <TrackField label="Spalten" k="columns" />
      <TrackField label="Zeilen" k="rows" />
      <div className="grid2">
        <NumField label="Abstand Spalten" value={grid.columnGap} min={0} onCommit={(v) => onChange({ columnGap: v })} />
        <NumField label="Abstand Zeilen" value={grid.rowGap} min={0} onCommit={(v) => onChange({ rowGap: v })} />
      </div>
      <div className="grid4">
        {([["left", "Links"], ["top", "Oben"], ["right", "Rechts"], ["bottom", "Unten"]] as const).map(([k, label]) => (
          <NumField key={k} label={label[0]!} value={grid.padding[k]} min={0} onCommit={(v) => onChange({ padding: { ...grid.padding, [k]: v } })} />
        ))}
      </div>
    </div>
  );
}

/** Zelle eines Kindes im Grid (1-basiert angezeigt), Spannweite und Ausrichtung in der Zelle */
function GridChildEditor({ grid, cell, onChange }: { grid: GridLayout; cell: GridChild; onChange(c: GridChild | undefined): void }) {
  const set = (p: Partial<GridChild>) => {
    const next: GridChild = { ...cell, ...p };
    if (!next.rowSpan || next.rowSpan <= 1) delete next.rowSpan;
    if (!next.columnSpan || next.columnSpan <= 1) delete next.columnSpan;
    if (next.horizontalAlign === "start") delete next.horizontalAlign;
    if (next.verticalAlign === "start") delete next.verticalAlign;
    onChange(next);
  };
  const AlignSelect = ({ label, k, names }: { label: string; k: "horizontalAlign" | "verticalAlign"; names: [string, string, string] }) => (
    <label className="numfield"><span>{label}</span>
      <Select size="small" value={cell[k] ?? "start"} aria-label={`Ausrichtung in der Zelle ${label.toLowerCase()}`} onChange={(_, d) => set({ [k]: d.value as GridAlign })}>
        <option value="start">{names[0]}</option><option value="center">{names[1]}</option><option value="end">{names[2]}</option>
      </Select>
    </label>
  );
  return (
    <>
      <h4>Zelle im Grid</h4>
      <div className="grid2">
        <NumField label="Zeile" value={cell.row + 1} min={1} max={grid.rows.length} onCommit={(v) => set({ row: Math.round(v) - 1 })} />
        <NumField label="Spalte" value={cell.column + 1} min={1} max={grid.columns.length} onCommit={(v) => set({ column: Math.round(v) - 1 })} />
        <NumField label="Höhe (Zeilen)" value={cell.rowSpan ?? 1} min={1} max={grid.rows.length - cell.row} onCommit={(v) => set({ rowSpan: Math.round(v) })} />
        <NumField label="Breite (Spalten)" value={cell.columnSpan ?? 1} min={1} max={grid.columns.length - cell.column} onCommit={(v) => set({ columnSpan: Math.round(v) })} />
        <AlignSelect label="Horizontal" k="horizontalAlign" names={["Links", "Mitte", "Rechts"]} />
        <AlignSelect label="Vertikal" k="verticalAlign" names={["Oben", "Mitte", "Unten"]} />
      </div>
    </>
  );
}

/** Neues Layout-Raster wie in Figma: 12 Spalten, Abstand 20, Rand 0, rot mit 10 % Deckkraft */
const NEW_GRID: LayoutGrid = { pattern: "columns", visible: true, color: { r: 1, g: 0, b: 0, a: 0.1 }, alignment: "stretch", count: 12, size: 60, gutter: 20, offset: 0 };

/** Layout-Raster eines Rahmens: Spalten, Zeilen oder Quadratraster; Hilfslinien, die nichts an der Darstellung ändern */
export function LayoutGridsEditor({ grids, onChange }: { grids: LayoutGrid[]; onChange(list: LayoutGrid[]): void }) {
  const set = (i: number, p: Partial<LayoutGrid>) => onChange(grids.map((g, j) => (j === i ? { ...g, ...p } : g)));
  return (
    <>
      <h4 className="with-action">Layout-Raster
        <Button size="small" appearance="subtle" icon={<AddRegular />} aria-label="Layout-Raster hinzufügen" title="Layout-Raster hinzufügen" onClick={() => onChange([...grids, NEW_GRID])} />
      </h4>
      {grids.map((g, i) => (
        <div key={i} className="autolayout">
          <div className="row">
            <Select size="small" value={g.pattern} aria-label="Art des Rasters" onChange={(_, d) => set(i, { pattern: d.value as LayoutGrid["pattern"], ...(d.value === "grid" && !(g.size > 0) ? { size: 10 } : {}) })}>
              <option value="columns">Spalten</option><option value="rows">Zeilen</option><option value="grid">Raster</option>
            </Select>
            <span className="hint">{g.pattern === "grid" ? `${g.size} px` : g.count === undefined ? "Auto" : `${g.count}×`}</span>
            <Button size="small" appearance="subtle" icon={g.visible ? <EyeRegular /> : <EyeOffRegular />} aria-label={g.visible ? "Raster ausblenden" : "Raster einblenden"} title={g.visible ? "Raster ausblenden" : "Raster einblenden"} onClick={() => set(i, { visible: !g.visible })} />
            <Button size="small" appearance="subtle" icon={<DeleteRegular />} aria-label="Raster entfernen" title="Raster entfernen" onClick={() => onChange(grids.filter((_, j) => j !== i))} />
          </div>
          {g.pattern === "grid"
            ? <div className="grid2"><NumField label="Größe" value={g.size} min={1} onCommit={(v) => set(i, { size: v })} /></div>
            : (
              <div className="grid2">
                <label className="numfield"><span>Ausrichtung</span>
                  <Select size="small" value={g.alignment} aria-label="Ausrichtung des Rasters" onChange={(_, d) => set(i, { alignment: d.value as LayoutGrid["alignment"] })}>
                    <option value="stretch">Strecken</option>
                    <option value="start">{g.pattern === "columns" ? "Links" : "Oben"}</option>
                    <option value="center">Mitte</option>
                    <option value="end">{g.pattern === "columns" ? "Rechts" : "Unten"}</option>
                  </Select>
                </label>
                <label className="numfield"><span>Anzahl</span>
                  <Input size="small" key={String(g.count)} defaultValue={g.count === undefined ? "Auto" : String(g.count)} aria-label="Anzahl (Auto = so viele wie passen)"
                    onBlur={(e) => { const v = Math.round(Number(e.target.value)); if (/^auto$/i.test(e.target.value.trim()) && g.alignment !== "stretch") set(i, { count: undefined }); else if (v >= 1) set(i, { count: v }); else e.target.value = g.count === undefined ? "Auto" : String(g.count); }}
                    onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} />
                </label>
                {g.alignment !== "stretch" && <NumField label={g.pattern === "columns" ? "Breite" : "Höhe"} value={g.size} min={1} onCommit={(v) => set(i, { size: v })} />}
                <NumField label="Abstand" value={g.gutter} min={0} onCommit={(v) => set(i, { gutter: v })} />
                {g.alignment !== "center" && <NumField label={g.alignment === "stretch" ? "Rand" : "Versatz"} value={g.offset} min={0} onCommit={(v) => set(i, { offset: v })} />}
                <NumField label="Deckkraft" value={Math.round(g.color.a * 100)} min={0} max={100} suffix="%" onCommit={(v) => set(i, { color: { ...g.color, a: v / 100 } })} />
              </div>
            )}
        </div>
      ))}
    </>
  );
}
