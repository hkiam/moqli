/**
 * Eigenschaften des ausgewählten Knotens bearbeiten (nur im Bearbeitungsmodus, nicht in Instanzen).
 * Jede Änderung geht als Feldänderung ins Live-Dokument; Undo fasst schnelle Folgen zusammen.
 */
import { TextPathSection } from "./TextPathSection.tsx";
import { ColorPicker } from "./ColorPicker.tsx";
import { withShortcut } from "./shortcuts.ts";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { canRotate, strokeSides, vectorOpen, type StrokeEnd, DEVICE_GROUP_LABEL, DEVICE_PROFILES, deviceProfile, deviceSize, type DeviceSetting, FIELD_SCOPE, fillScopeOf, type NumberField, type FontField, FONT_FIELD_SCOPE, NOT_IN_INSTANCE, styleTypeOf, variableInScope, type VariableScope, type Color, type Node, type Paint, type Style, type StyleKind, type TextStyle, type OverrideGroupId } from "@moqli/model";
import { BindButton, BoundChip, UndoStep, type UndoStepFn } from "./BindPopover.tsx";
import type { BindVariable } from "./bindpick.ts";
import { Button, Checkbox, Input, Menu, MenuDivider, MenuItem, MenuList, MenuPopover, MenuTrigger, Popover, PopoverSurface, PopoverTrigger, Select, Textarea, ToggleButton } from "@fluentui/react-components";
import { AddRegular, BorderOutsideRegular, ArrowResetRegular, PhoneLaptopRegular, DeleteRegular, LinkDismissRegular, LinkRegular, LockClosedRegular, LockOpenRegular, TextAlignCenterRegular, TextAlignLeftRegular, TextAlignRightRegular, TextAlignJustifyRegular, AlignTopRegular, AlignCenterVerticalRegular, AlignBottomRegular, TextCaseUppercaseRegular, TextCaseLowercaseRegular, TextCaseTitleRegular, TextUnderlineRegular, TextStrikethroughRegular, TextBulletListLtrRegular, TextNumberListLtrRegular, ArrowRotateClockwiseRegular, FlipHorizontalRegular, FlipVerticalRegular, StyleGuideRegular } from "@fluentui/react-icons";
import { askText } from "./ui.tsx";
import type { TextChange } from "./textedit.ts";
import { LayoutSection } from "./LayoutSection.tsx";
import { FontSizePresets, LetterSpacingField, TextFontPicker } from "./FontPicker.tsx";
import { effectsText, Fold, PaintSummary, useOpenFold } from "./Fold.tsx";
import { BlendMenu, blendLabel, EffectList, PaintList } from "./PaintEditor.tsx";
import { colorToHex, hexToColor, INSPECTOR_ROTATE_COMMAND, normalizeDeg, RESIZABLE, rotationOf, withRotation, type MixedKey } from "./editing.ts";
import { clampNum, commitNumInput, parseNumExpr } from "./numexpr.ts";
import { useScrub } from "./scrub.ts";

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Felder der vier Ecken (oben links, oben rechts, unten rechts, unten links) */
const CORNER_FIELDS = ["radiusTopLeft", "radiusTopRight", "radiusBottomRight", "radiusBottomLeft"] as const satisfies readonly NumberField[];

/** Zahlenvariable zum Binden: Name mit Collection und aufgelöster Wert im Standard-Mode */
export interface NumberVariable extends BindVariable { value: number }

/** Darf die Variable an einem Feld mit diesem Scope gebunden werden? (keine Scopes = überall) */
const inScope = (v: { scopes?: VariableScope[] | undefined }, scope: VariableScope) => !v.scopes?.length || v.scopes.includes("ALL_SCOPES") || v.scopes.includes(scope);

/**
 * Bindungen des bearbeiteten Knotens – NumField mit `field` bietet darüber Variablen an. In Instanzen sind es die
 * eigenen Bindungen des Overrides; `allows` schließt Felder aus, die dort nicht gehen (Min/Max).
 */
interface NumberBinding { bindings: Node["bindings"]; variables: NumberVariable[]; onBind(field: NumberField, variableId: string | undefined): void | Promise<void>; allows?(field: NumberField): boolean }
const BindingContext = createContext<NumberBinding | undefined>(undefined);

/** Bindung eines einzelnen Zahlenfelds (aus dem Knoten über `field` oder direkt, z. B. an einem Effekt) */
export interface NumberBindTo { boundId?: string | undefined; variables: NumberVariable[]; onBind(variableId: string | undefined): void | Promise<void> }

/** Bindung des Felds `field` am bearbeiteten Knoten (passende Scopes), undefined ohne Bindungsmöglichkeit */
export function useFieldBinding(field: NumberField | undefined): NumberBindTo | undefined {
  const ctx = useContext(BindingContext);
  if (!field || !ctx || (ctx.allows && !ctx.allows(field))) return undefined;
  return { boundId: ctx.bindings?.[field], variables: ctx.variables.filter((v) => inScope(v, FIELD_SCOPE[field])), onBind: (id) => ctx.onBind(field, id) };
}

/** Gebundenes Zahlenfeld: Feldname und Chip (Wechseln per Klick, Lösen daneben bzw. im Popover bei `compact`) */
export function BoundNumber({ label, b, value, compact, className }: { label: string; b: NumberBindTo & { boundId: string }; value: number | undefined; compact?: boolean; className?: string }) {
  return (
    <div className={`numfield${className ? ` ${className}` : ""}`}>
      <span>{label}</span>
      <BoundChip kind="number" label={label} variables={b.variables} current={b.boundId} value={value !== undefined ? String(r2(value)) : undefined} compact={!!compact}
        onPick={(id) => b.onBind(id)} onUnbind={() => b.onBind(undefined)} />
    </div>
  );
}

/** Variablen-Symbol an einem Zahlenfeld (erscheint beim Überfahren) */
export function NumberBindButton({ label, b }: { label: string; b: NumberBindTo | undefined }) {
  return b ? <BindButton kind="number" label={label} variables={b.variables} onPick={(id) => b.onBind(id)} /> : null;
}

/**
 * Zahlenfeld, das erst bei Enter oder Verlassen übernimmt; ↑/↓ ändern um 1 (⇧ 10). Mit `field` an Zahlen-Variablen
 * bindbar (bzw. über `bindTo` direkt); gebunden zeigt es den Namen der Variable mit Lösen, ein Klick wechselt sie.
 * Versteht Rechenausdrücke (numexpr.ts) und Ziehen am Feldnamen (scrub.ts). `extra` liegt wie das Bindungssymbol im Feld.
 */
export function NumField({ label, value, onCommit, onEach, min, max, suffix, field, mixed, bindTo, extra }: { label: string; value: number; onCommit(v: number): void; /** gemischt: Wert je Ebene aus ihrem eigenen Wert rechnen (`+16`, `*2`, Ziehen) */ onEach?: ((fn: (old: number) => number) => void) | undefined; min?: number; max?: number; suffix?: string; field?: NumberField | undefined; /** unterschiedliche Werte in der Mehrfachauswahl */ mixed?: boolean | undefined; bindTo?: NumberBindTo | undefined; extra?: React.ReactNode }) {
  const fromField = useFieldBinding(bindTo ? undefined : field);
  const b = bindTo ?? fromField;
  if (b?.boundId) return <BoundNumber label={label} b={b as NumberBindTo & { boundId: string }} value={value} />;
  return <NumInput label={label} value={value} mixed={!!mixed} onCommit={onCommit} {...(onEach ? { onEach } : {})} {...(min !== undefined ? { min } : {})} {...(max !== undefined ? { max } : {})} {...(suffix !== undefined ? { suffix } : {})}
    bind={<>{extra}<NumberBindButton label={label} b={b} /></>} />;
}

/**
 * Wechselt die Auswahl, wird der Inspektor neu aufgebaut; das fokussierte Feld verschwindet dann ohne „blur“
 * (React ruft onBlur für abgebaute Felder nicht mehr auf). Eine angefangene Eingabe wird deshalb beim Abbau übernommen.
 * Rückgabe: Merker „bearbeitet“ – bei Eingabe setzen, beim Übernehmen oder Zurücksetzen löschen.
 */
export function useCommitOnUnmount(commit: () => void) {
  const edited = useRef(false);
  const fn = useRef(commit);
  fn.current = commit;
  useEffect(() => () => { if (edited.current) { edited.current = false; fn.current(); } }, []);
  return edited;
}

function NumInput({ label, value, onCommit, onEach, min, max, suffix, bind, mixed = false }: { label: string; value: number; onCommit(v: number): void; onEach?(fn: (old: number) => number): void; min?: number; max?: number; suffix?: string; bind?: React.ReactNode; mixed?: boolean }) {
  // gemischt: leeres Feld mit Platzhalter; eine Eingabe gilt dann für alle (auch wenn sie dem gezeigten Wert gleicht),
  // ein relativer Ausdruck (`+16`, `*2`) je Ebene mit ihrem eigenen Wert
  const shown = mixed ? "" : String(r2(value));
  const [text, setText] = useState(shown);
  useEffect(() => setText(shown), [shown]);
  const edited = useCommitOnUnmount(() => commit(text));
  const commit = (raw: string) => {
    edited.current = false;
    const r = commitNumInput(raw, { value, mixed, min, max, suffix });
    if (r.kind === "set") onCommit(r.value);
    else if (r.kind === "each" && onEach) onEach(r.fn);
    else setText(shown);
  };
  const scrub = useScrub(label !== "" && (!mixed || onEach) ? {
    value: () => (mixed ? 0 : value),
    before: () => { if (!edited.current) return undefined; const r = commitNumInput(text, { value, mixed, min, max, suffix }); commit(text); return r.kind === "set" && !mixed ? r.value : undefined; },
    set: (v) => { const c = clampNum(v, min, max); if (c !== value) { setText(String(r2(c))); onCommit(c); } },
    ...(mixed && onEach ? { add: (d: number) => onEach((old) => clampNum(r2(old + d), min, max)) } : {}),
  } : undefined);
  return (
    <label className="numfield">
      <span {...scrub} className={scrub.onPointerDown ? "scrub" : undefined}>{label}</span>
      <Input size="small" value={text} aria-label={label} {...(mixed ? { placeholder: "Gemischt" } : {})} contentAfter={suffix} onChange={(_, d) => { edited.current = true; setText(d.value); }} onBlur={() => commit(text)}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit(text);
          else if (e.key === "Escape") { edited.current = false; setText(shown); }
          else if ((e.key === "ArrowUp" || e.key === "ArrowDown") && (!mixed || onEach)) {
            e.preventDefault(); e.stopPropagation();
            const step = (e.shiftKey ? 10 : 1) * (e.key === "ArrowUp" ? 1 : -1);
            if (mixed) onEach!((old) => clampNum(r2(old + step), min, max));
            else commit(String(r2(value + step)));
          }
        }} />
      {bind}
    </label>
  );
}

/** Farbvariable zum Binden: Name mit Collection und aufgelöste Farbe im Standard-Mode */
export interface ColorVariable extends BindVariable { color: Color }

export function ColorField({ label, paint, onChange, variables }: { label: string; paint: Extract<Paint, { type: "solid" }>; onChange(p: Paint): void; variables?: ColorVariable[] | undefined }) {
  const hex = colorToHex(paint.color);
  const [text, setText] = useState(hex);
  useEffect(() => setText(hex), [hex]);
  const set = (h: string) => { const c = hexToColor(h, paint.color.a); if (c) { const { variable: _v, ...rest } = paint; onChange({ ...rest, color: c }); } };
  const bind = (id: string) => {
    const { variable: _v, ...rest } = paint;
    const v = variables?.find((x) => x.id === id);
    onChange(v ? { ...rest, color: v.color, variable: { variableId: v.id } } : rest);
  };
  return (
    <div className="colorfield">
      <ColorPicker value={paint.color} label={label} onChange={(c) => { const { variable: _v, ...rest } = paint; onChange({ ...rest, color: { ...c, a: paint.color.a } }); }} />
      {paint.variable
        ? <BoundChip kind="color" label={label} variables={variables} current={paint.variable.variableId} value={hex} onPick={bind} onUnbind={() => bind("")} />
        : <>
            <Input size="small" value={text} aria-label={`${label} (Hex)`} onChange={(_, d) => setText(d.value)}
              onBlur={() => (hexToColor(text) ? set(text) : setText(hex))} onKeyDown={(e) => { if (e.key === "Enter") set(text); e.stopPropagation(); }} />
            <BindButton kind="color" label={label} variables={variables} onPick={bind} />
          </>}
    </div>
  );
}

const SOLID_DEFAULT: Extract<Paint, { type: "solid" }> = { type: "solid", color: { r: 0.85, g: 0.85, b: 0.85, a: 1 }, opacity: 1, visible: true, blendMode: "normal" };

/** Was der Text-Abschnitt braucht: verfügbare Schriften, Ersatzschrift-Hinweis, Änderung mit Neusetzen */
export interface TextEditing {
  /** `local`: Schrift nur auf diesem Gerät (andere sehen die Ersatzschrift) */
  families: { family: string; local?: boolean; styles: { style: string; weight: number; italic: boolean }[] }[];
  /** gesetzte Ersatzschrift je Familie, z. B. { "Segoe UI": "Inter Regular" } */
  fallback: Record<string, string>;
  /** Änderung übernehmen; die Promise endet nach dem Neusatz (Rückgängig-Schritt beim Binden) */
  onChange(change: TextChange): void | Promise<void>;
  /** Text-Variablen für Schrift und Schnitt (Name mit Collection, Wert im Standard-Mode) */
  fontVariables?: (BindVariable & { value: string })[];
  /** Schrift bzw. Schnitt an eine Text-Variable binden oder lösen (undefined) */
  onBindFont?(field: FontField, variableId: string | undefined): void;
  /** Achsen der variablen Schrift dieses Stils (leer bei statischen Schriften) */
  axes?(style: TextStyle): { tag: string; name: string; min: number; default: number; max: number }[];
  /** in der Datei verwendete Familien (Schriftwahl: Gruppe „In dieser Datei“) */
  fileFamilies?: string[] | undefined;
  /** Familie als CSS-Schrift laden, damit die Schriftwahl sie in ihrer Schrift zeigt */
  loadPreview?: ((family: string) => Promise<void>) | undefined;
  /** Live-Vorschau der Schriftwahl als ein Rückgängig-Schritt; `end(true)` nimmt sie ganz zurück (fehlt in Instanzen) */
  previewStep?: (() => { end(discard?: boolean): void }) | undefined;
}

/** Stile der Datei und was man mit ihnen tun kann */
export interface StyleEditing {
  styles: Style[];
  /** Stil anwenden (`styleId`) oder lösen (undefined) */
  onApply(kind: StyleKind, styleId: string | undefined): void;
  /** neuen Stil aus den Werten der Ebene anlegen und verknüpfen */
  onCreate(kind: StyleKind): void;
  /** Stilverwaltung öffnen */
  onManage?(): void;
  /** Werte eines Stils bearbeiten (Popover am Feld; Änderungen gelten für alle Ebenen mit dem Stil) */
  editor?(styleId: string): React.ReactNode;
}

/** „Stil bearbeiten“ im Stil-Menü öffnet das Popover am Chip derselben Art */
const EDIT_STYLE_EVENT = "moqli:edit-style";
const openStyleEditor = (kind: StyleKind) => window.dispatchEvent(new CustomEvent(EDIT_STYLE_EVENT, { detail: kind }));

/** Stil-Zeile unter einer Überschrift: verknüpfter Stil mit Lösen, sonst Auswahl */
/**
 * Stil an einem Abschnitt: verknüpft als Chip mit Lösen; sonst nichts im Abschnitt – gewählt wird über das Stil-Symbol
 * im Abschnittskopf (`StyleMenu`, wie Figma UI3). `inline` zeigt ungebunden einen beschrifteten Knopf (Rasterstil).
 */
function StyleRow({ node, kind, s, inline }: { node: Node; kind: StyleKind; s: StyleEditing; inline?: boolean }) {
  const id = node.styleRefs?.[kind];
  const cur = id ? s.styles.find((x) => x.id === id) : undefined;
  const [open, setOpen] = useState(false);
  const editable = !!(cur && s.editor);
  useEffect(() => {
    if (!editable) return;
    const on = (e: Event) => { if ((e as CustomEvent<StyleKind>).detail === kind) setOpen(true); };
    window.addEventListener(EDIT_STYLE_EVENT, on);
    return () => window.removeEventListener(EDIT_STYLE_EVENT, on);
  }, [editable, kind]);
  if (id) return (
    <div className="style-row linked">
      {editable
        ? <Popover open={open} onOpenChange={(_, d) => setOpen(d.open)} positioning={{ position: "before", align: "top", fallbackPositions: ["below-end", "above-end", "after-top"] }} withArrow={false} trapFocus>
            <PopoverTrigger disableButtonEnhancement>
              <button type="button" className="style-chip edit" title={`${cur!.description ? `${cur!.description}\n` : ""}Klick: Stil bearbeiten`} aria-label={`${STYLE_LABEL[kind]}: Stil „${cur!.name}“ bearbeiten`}><StyleSwatch style={cur} />{cur!.name}</button>
            </PopoverTrigger>
            <PopoverSurface className="style-popover" aria-label={`Stil „${cur!.name}“ bearbeiten`} onKeyDown={(e) => { if (e.key !== "Escape") e.stopPropagation(); }}
              // Esc schließt auch aus einem Feld heraus (das Feld setzt seinen Wert vorher selbst zurück)
              onKeyDownCapture={(e) => { if (e.key === "Escape") setTimeout(() => setOpen(false), 0); }}>
              <div className="style-popover-head"><StyleSwatch style={cur} /><strong>{cur!.name}</strong>
                {s.onManage && <Button size="small" appearance="subtle" onClick={() => { setOpen(false); s.onManage!(); }}>Stile …</Button>}
              </div>
              {s.editor!(cur!.id)}
            </PopoverSurface>
          </Popover>
        : <span className="style-chip" title={cur?.description ?? (cur ? undefined : "Stil fehlt in dieser Datei")}><StyleSwatch style={cur} />{cur?.name ?? "Stil fehlt"}</span>}
      {s.onManage && !editable && <Button size="small" appearance="subtle" onClick={s.onManage}>Stile …</Button>}
      <Button size="small" appearance="subtle" icon={<LinkDismissRegular />} title="Stil lösen" aria-label={`${STYLE_LABEL[kind]}: Stil lösen`} onClick={() => s.onApply(kind, undefined)} />
    </div>
  );
  return inline ? <div className="style-row"><StyleMenu kind={kind} s={s} labeled /></div> : null;
}

/** Stil-Symbol im Abschnittskopf: Stile dieser Art mit Vorschau, „Neuer Stil aus dieser Ebene …“, „Stile verwalten …“ */
export function StyleMenu({ node, kind, s, labeled }: { node?: Node; kind: StyleKind; s: StyleEditing; labeled?: boolean }) {
  const list = s.styles.filter((x) => x.type === styleTypeOf(kind));
  const linked = !!node?.styleRefs?.[kind];
  const label = `Stil für ${STYLE_LABEL[kind]}`;
  return (
    <Menu>
      <MenuTrigger disableButtonEnhancement>
        {labeled
          ? <Button size="small" icon={<StyleGuideRegular />} aria-label={label}>Stil …</Button>
          : <Button size="small" appearance="subtle" className={`style-menu${linked ? " on" : ""}`} icon={<StyleGuideRegular />} aria-label={label} title={linked ? `${label} (verknüpft)` : label} />}
      </MenuTrigger>
      <MenuPopover>
        <MenuList className="style-menu-list">
          {list.length ? list.map((x) => (
            <MenuItem key={x.id} icon={<StyleSwatch style={x} />} onClick={() => s.onApply(kind, x.id)} {...(node?.styleRefs?.[kind] === x.id ? { secondaryContent: "✓" } : {})}>{x.name}</MenuItem>
          )) : <MenuItem disabled>Noch keine {STYLE_LABEL[kind] === "Text" ? "Textstile" : "Stile dieser Art"}</MenuItem>}
          <MenuDivider />
          {linked && s.editor && s.styles.some((x) => x.id === node?.styleRefs?.[kind]) && <MenuItem onClick={() => openStyleEditor(kind)}>Stil bearbeiten …</MenuItem>}
          <MenuItem icon={<AddRegular />} onClick={() => s.onCreate(kind)}>Neuer Stil aus dieser Ebene …</MenuItem>
          {s.onManage && <MenuItem onClick={s.onManage}>Stile verwalten …</MenuItem>}
        </MenuList>
      </MenuPopover>
    </Menu>
  );
}

const STYLE_LABEL: Record<StyleKind, string> = { fill: "Füllung", stroke: "Kontur", text: "Text", effect: "Effekte", grid: "Raster" };

/** Kleines Vorschaufeld eines Stils */
export function StyleSwatch({ style }: { style?: Style }) {
  if (!style) return null;
  if (style.type === "text") return <span className="style-swatch text" aria-hidden>Ag</span>;
  if (style.type === "effect") return <span className="style-swatch effect" aria-hidden />;
  if (style.type === "grid") return <span className="style-swatch grid" aria-hidden />;
  const p = style.paints?.find((x) => x.visible);
  const bg = p?.type === "solid" ? `rgba(${Math.round(p.color.r * 255)},${Math.round(p.color.g * 255)},${Math.round(p.color.b * 255)},${p.color.a * p.opacity})` : p ? "linear-gradient(135deg,#888,#eee)" : "transparent";
  return <span className="style-swatch" style={{ background: bg }} aria-hidden />;
}

/** Overrides einer Instanz bzw. einer Ebene darin */
export interface OverrideInfo {
  /** Ebene liegt in einer Instanz: nur überschreibbare Felder (Sichtbarkeit, Deckkraft, Farben, Name, Text) */
  inInstance: boolean;
  /** Anzahl überschriebener Felder (an dieser Ebene und darunter) */
  count: number;
  /** an genau dieser Ebene überschriebene Felder */
  own: string[];
  /** eigene Bindungen des Overrides an dieser Ebene (Zahlen in Instanzen) */
  bindings?: Node["bindings"];
  /** an dieser Ebene überschriebene Eigenschaften (zum Zurücksetzen je Eigenschaft) */
  groups?: { id: OverrideGroupId; label: string }[];
  onReset(): void;
  /** Overrides einzelner Eigenschaften an dieser Ebene zurücksetzen (ein Rückgängig-Schritt) */
  onResetGroups?(ids: OverrideGroupId[]): void;
}

/** Wahrheitswert-Variable für „Sichtbar, wenn“ */
export type BooleanVariable = BindVariable & { value?: boolean };

export function PropertiesEditor({ node, parent, kids, onChange, onChangeOther, text, colorVariables, numberVariables, booleanVariables, onBindNumber, onBindInstanceNumber, undoStep, overrides, styling, layerModes, mixed: mixedVals, onApplyAll, alignBar, onCommand }: { /** Wahrheitswert-Variablen für „Sichtbar, wenn“ */ booleanVariables?: BooleanVariable[] | undefined; /** Zahl an einer Ebene in einer Instanz binden (Override) */ onBindInstanceNumber?: ((field: NumberField, variableId: string | undefined) => void | Promise<void>) | undefined; /** Rückgängig-Schritt um eine Bindung */ undoStep?: UndoStepFn | undefined; /** Ausrichten und Verteilen (oben im Abschnitt „Position“) */ alignBar?: React.ReactNode; /** Befehl aus dem Befehlsverzeichnis ausführen (Drehen um 90°, Spiegeln) */ onCommand?(id: string): void; /** Mehrfachauswahl: Werte, die sich unterscheiden */ mixed?: Set<MixedKey>; /** Mehrfachauswahl: Wert je Ebene setzen (bei gemischten Werten), in einem Rückgängig-Schritt */ onApplyAll?(patch: (m: Node) => Partial<Node>): void; /** Variablen-Modes an der Ebene: Collections und die geerbte Auswahl */ layerModes?: LayerModes; node: Node; parent?: Node; kids?(): Node[]; onChange(patch: Partial<Node>): void; onChangeOther?(id: string, patch: Partial<Node>): void; text?: TextEditing; colorVariables?: ColorVariable[]; numberVariables?: NumberVariable[]; onBindNumber?(field: NumberField, variableId: string | undefined): void | Promise<void>; overrides?: OverrideInfo; styling?: StyleEditing }) {
  const n = node;
  const mx = (k: MixedKey) => !!mixedVals?.has(k);
  // gemischter Wert: je Ebene setzen (sonst wie gewohnt an der Hauptebene, die Übertragung macht der Aufrufer)
  const setAll = (k: MixedKey, fn: (m: Node) => Partial<Node>) => (mx(k) && onApplyAll ? onApplyAll(fn) : onChange(fn(n)));
  // Zahlenfeld über alle gewählten Ebenen: absolut gleich für alle, relativ (`+16`, `*2`, Ziehen) je Ebene aus ihrem Wert
  const each = (k: MixedKey, get: (m: Node) => number, put: (m: Node, v: number) => Partial<Node>) => ({
    mixed: mx(k), value: get(n),
    onCommit: (v: number) => setAll(k, (m) => put(m, v)),
    onEach: (fn: (old: number) => number) => setAll(k, (m) => put(m, fn(get(m)))),
  });
  const inst = !!overrides?.inInstance;
  const mark = (k: string) => (overrides?.own.includes(k) ? " overridden" : "");
  // Zurücksetzen je Abschnitt: nur die Eigenschaften, die an dieser Ebene überschrieben sind
  const resetFor = (...ids: OverrideGroupId[]) => {
    const hit = ids.filter((id) => overrides?.groups?.some((g) => g.id === id));
    return hit.length && overrides?.onResetGroups ? () => overrides.onResetGroups!(hit) : undefined;
  };
  // Text: B/H wie in Figma – B ändern macht „feste Breite“ (Höhe wächst mit), H ändern macht „feste Größe“
  const resizable = RESIZABLE.has(n.type) || !!n.vector || n.type === "text";
  const textFix = (m: Node, axis: "x" | "y"): Partial<Node> => m.type !== "text" || !m.text ? {} : { text: { ...m.text, autoResize: axis === "y" || m.text.autoResize === "none" ? "none" : "height" } };
  // Slice (Welle 8.3): nur Lage, Größe und Export – er zeichnet nichts
  // Spec (Welle 10.1): Karte mit festem Aussehen – wie beim Slice nur Lage, Größe und Export
  const slice = n.type === "slice" || n.type === "spec";
  const rectLike = ["frame", "component", "section", "rectangle"].includes(n.type);
  const corners: [number, number, number, number] = Array.isArray(n.cornerRadius) ? n.cornerRadius : [n.cornerRadius ?? 0, n.cornerRadius ?? 0, n.cornerRadius ?? 0, n.cornerRadius ?? 0];
  const radius = corners[0];
  const [eachCorner, setEachCorner] = useState(false);
  // je Ecke gebunden: die vier Felder zeigen, auch wenn die Werte gleich sind
  const mixed = corners.some((c) => c !== corners[0]) || CORNER_FIELDS.some((f) => !!(inst ? overrides?.bindings : n.bindings)?.[f]);
  const isLine = n.type === "line";
  const keys = useInspectorKeys(onCommand);
  // nur Variablen anbieten, deren Scope zur Stelle passt
  const scoped = (scope: VariableScope) => colorVariables?.filter((v) => variableInScope(v, scope));
  const fillVars = scoped(fillScopeOf(n)), strokeVars = scoped("STROKE_COLOR"), effectColorVars = scoped("EFFECT_COLOR");
  const effectNumberVars = numberVariables?.filter((v) => inScope(v, "EFFECT_FLOAT"));

  // in Instanzen bindet ein Override (eigene Bindungen der Ebene); Mindest- und Höchstmaße lassen sich dort nicht überschreiben
  const binding: NumberBinding | undefined = !numberVariables ? undefined
    : inst ? (onBindInstanceNumber ? { bindings: overrides?.bindings, variables: numberVariables, onBind: onBindInstanceNumber, allows: (f) => !NOT_IN_INSTANCE.has(f) } : undefined)
    : onBindNumber ? { bindings: n.bindings, variables: numberVariables, onBind: onBindNumber } : undefined;
  const isScreen = parent?.type === "page" && ["frame", "component", "instance", "section"].includes(n.type);

  return (
    <UndoStep.Provider value={undoStep ?? ((fn) => { void fn(); })}>
    <BindingContext.Provider value={binding}>
    {/* Abschnitte wie Figma UI3: Ebene, Position, Layout, Darstellung, Füllung, Kontur, Effekte (Export darunter im Inspektor) */}
    <Fold id="edit-layer" title={inst ? "Ebene in Instanz" : "Ebene"} summary={`${n.visible ? "" : "verborgen"}${n.locked ? `${n.visible ? "" : " · "}gesperrt` : ""}` || undefined}>
    <section className="edit-props" {...keys}>
      {overrides && (
        <div className="override-info">
          <span className="hint">{overrides.inInstance ? "In Instanz – Änderungen werden Overrides." : "Instanz"}{overrides.count > 0 ? ` ${overrides.count} überschrieben.` : ""}</span>
          {overrides.count > 0 && (overrides.groups?.length && overrides.onResetGroups
            ? (
              <Menu>
                <MenuTrigger disableButtonEnhancement><Button size="small" appearance="subtle" icon={<ArrowResetRegular />}>Zurücksetzen</Button></MenuTrigger>
                <MenuPopover>
                  <MenuList>
                    {overrides.groups.map((g) => <MenuItem key={g.id} onClick={() => overrides.onResetGroups!([g.id])}>{g.label} zurücksetzen</MenuItem>)}
                    <MenuDivider />
                    <MenuItem onClick={overrides.onReset}>Alle Änderungen zurücksetzen</MenuItem>
                  </MenuList>
                </MenuPopover>
              </Menu>
            )
            : <Button size="small" appearance="subtle" icon={<ArrowResetRegular />} onClick={overrides.onReset}>Zurücksetzen</Button>)}
        </div>
      )}
      <div className={mark("name")}><NameField value={n.name} onCommit={(name) => onChange({ name })} /></div>
      {n.type === "text" && n.text && (inst || text) && (
        <div className={mark("text")}>
          <TextContent value={n.text.characters} onCommit={(characters) => (inst ? onChange({ text: { ...n.text!, characters } }) : text!.onChange({ characters }))} />
        </div>
      )}
      {!inst && (n.type === "frame" || n.type === "component") && (!parent || parent.type === "page") && <DeviceField node={n} onChange={onChange} />}
      {!inst && n.type === "boolean" && (
        <label className="numfield wide"><span>Verknüpfung</span>
          <Select size="small" value={n.booleanOp ?? "union"} aria-label="Verknüpfung (boolesch)" onChange={(_, d) => {
            const { fillGeometry: _f, strokeGeometry: _s, ...rest } = n.derived ?? {};
            onChange({ booleanOp: d.value === "union" ? undefined : d.value as "subtract", ...(n.derived ? { derived: Object.keys(rest).length ? rest : undefined } : {}) });
          }}>
            <option value="union">Vereinigen</option><option value="subtract">Subtrahieren</option><option value="intersect">Schnittmenge</option><option value="exclude">Ausschließen</option>
          </Select>
        </label>
      )}
      {/* Masken wirken innerhalb von Rahmen und Gruppen (auf der Seite selbst: über „Als Maske verwenden“) */}
      {!inst && !slice && parent && parent.type !== "page" && (
        <div className="row mask-row">
          <Checkbox label="Als Maske" checked={n.isMask} onChange={(_, d) => onChange({ isMask: !!d.checked, ...(d.checked ? {} : { maskType: undefined }) })} />
          {n.isMask && (
            <Select size="small" value={n.maskType ?? "alpha"} aria-label="Art der Maske" onChange={(_, d) => onChange({ maskType: d.value === "alpha" ? undefined : d.value as "outline" })}>
              <option value="alpha">Alpha</option><option value="outline">Kontur</option><option value="luminance">Luminanz</option>
            </Select>
          )}
        </div>
      )}
      <div className="row">
        <span className={mark("visible")}><Checkbox label="Sichtbar" checked={mx("visible") ? "mixed" : n.visible} onChange={(_, d) => setAll("visible", () => ({ visible: !!d.checked }))} /></span>
        {!inst && <Checkbox label="Gesperrt" checked={mx("locked") ? "mixed" : n.locked} onChange={(_, d) => setAll("locked", () => ({ locked: !!d.checked }))} />}
      </div>
      {!inst && !isScreen && booleanVariables && <VisibleWhen node={n} variables={booleanVariables} onChange={onChange} />}
      {!inst && layerModes && MODE_TYPES.has(n.type) && <LayerModeRows node={n} m={layerModes} onChange={onChange} />}
    </section>
    </Fold>
    {!inst && <Fold id="edit-position" title="Position" summary={mx("x") || mx("y") ? "Gemischt" : `${r2(n.transform[4])}, ${r2(n.transform[5])}${rotationOf(n.transform) ? ` · ${r2(rotationOf(n.transform))}°` : ""}`}>
    <section className="edit-props" {...keys}>
      {alignBar}
      <div className="grid2">
        <NumField label="X" {...each("x", (m) => m.transform[4], (m, x) => ({ transform: [m.transform[0], m.transform[1], m.transform[2], m.transform[3], x, m.transform[5]] }))} />
        <NumField label="Y" {...each("y", (m) => m.transform[5], (m, y) => ({ transform: [m.transform[0], m.transform[1], m.transform[2], m.transform[3], m.transform[4], y] }))} />
        <NumField label="Drehung" suffix="°" {...each("rotation", (m) => rotationOf(m.transform), (m, d) => ({ transform: withRotation(m.transform, m.size, normalizeDeg(d)) }))} />
        {onCommand && (
          <div className="transform-buttons" role="group" aria-label="Drehen und Spiegeln">
            <Button size="small" appearance="subtle" icon={<ArrowRotateClockwiseRegular />} aria-label="Um 90° nach rechts drehen" title="Um 90° nach rechts drehen" onClick={() => onCommand(INSPECTOR_ROTATE_COMMAND)} />
            <Button size="small" appearance="subtle" icon={<FlipHorizontalRegular />} aria-label="Waagerecht spiegeln" title={withShortcut("Waagerecht spiegeln", "arrange.flipH")} onClick={() => onCommand("arrange.flipH")} />
            <Button size="small" appearance="subtle" icon={<FlipVerticalRegular />} aria-label="Senkrecht spiegeln" title={withShortcut("Senkrecht spiegeln", "arrange.flipV")} onClick={() => onCommand("arrange.flipV")} />
          </div>
        )}
      </div>
    </section>
    </Fold>}
    {(resizable || !inst || !!n.autoLayout) && <Fold id="edit-layout" title="Layout" marked={!!(mark("size") || mark("autoLayout") || mark("layoutChild") || mark("sizing"))} onReset={resetFor("layout")} summary={`${mx("width") || mx("height") ? "Gemischt" : `${r2(n.size.x)} × ${r2(n.size.y)}`}${n.autoLayout ? ` · Auto Layout ${n.autoLayout.direction === "horizontal" ? "→" : "↓"}` : n.grid ? " · Grid" : ""}`}>
      <section className="edit-props" {...keys}>
        {resizable && (
          <div className="grid2 size-row">
            <NumField label={isLine ? "Länge" : "B"} field="width" min={1} {...each("width", (m) => m.size.x, (m, x) => ({ size: { x, y: m.constrainProportions && m.size.x > 0 ? Math.round(m.size.y * x / m.size.x * 100) / 100 : m.size.y }, ...textFix(m, "x") }))} />
            {!isLine && <NumField label="H" field="height" min={1} {...each("height", (m) => m.size.y, (m, y) => ({ size: { x: m.constrainProportions && m.size.y > 0 ? Math.round(m.size.x * y / m.size.y * 100) / 100 : m.size.x, y }, ...textFix(m, "y") }))} />}
            {n.type !== "text" && !isLine && !inst && (
              <label className="numfield"><span>Verhältnis</span>
                <ToggleButton size="small" appearance="subtle" checked={!!n.constrainProportions} icon={n.constrainProportions ? <LockClosedRegular /> : <LockOpenRegular />}
                  aria-label="Verhältnis (Seitenverhältnis beibehalten)" title="Seitenverhältnis beibehalten" onClick={() => onChange({ constrainProportions: n.constrainProportions ? undefined : true })} />
              </label>
            )}
          </div>
        )}
        {!inst && !resizable && n.type !== "text" && <p className="hint">Größe ist für diesen Ebenentyp noch nicht bearbeitbar.</p>}
        {(!inst || !!n.autoLayout) && <LayoutSection node={n} parent={parent} kids={kids ?? (() => [])} onChange={onChange} {...(onChangeOther ? { onChangeOther } : {})} {...(text ? { onText: text.onChange } : {})} gridStyle={styling && (n.type === "frame" || n.type === "component" || n.type === "instance") ? <StyleRow node={n} kind="grid" s={styling} inline /> : undefined} />}
      </section>
    </Fold>}
    {!slice && <Fold id="edit-appearance" title="Darstellung" marked={!!(mark("opacity") || mark("blendMode") || mark("cornerRadius") || mark("cornerSmoothing"))} onReset={resetFor("opacity", "blendMode", "cornerRadius")}
      summary={`${mx("opacity") ? "Gemischt" : `${Math.round(n.opacity * 100)} %`}${rectLike && (radius > 0 || mixed) ? ` · Radius ${mixed ? "je Ecke" : r2(radius)}` : ""}${n.blendMode !== "normal" && n.blendMode !== "pass-through" ? ` · ${blendLabel(n.blendMode)}` : ""}`}
      action={<BlendMenu label="Mischmodus der Ebene" mixed={mx("blendMode")} value={n.blendMode} passThrough={n.type === "frame" || n.type === "group" || n.type === "component" || n.type === "instance"} onChange={(blendMode) => setAll("blendMode", () => ({ blendMode }))} />}>
    <section className="edit-props" {...keys}>
      <div className="grid2">
        <div className={inst ? mark("opacity") : undefined}><NumField label="Deckkraft" field="opacity" min={0} max={100} suffix="%" {...each("opacity", (m) => Math.round(m.opacity * 100), (_m, o) => ({ opacity: o / 100 }))} /></div>
        {rectLike && !(eachCorner || mixed) && <NumField label="Radius" field="radius" min={0} {...each("radius", (m) => (Array.isArray(m.cornerRadius) ? m.cornerRadius[0] : m.cornerRadius ?? 0), (_m, r) => ({ cornerRadius: r }))} />}
        {rectLike && (
          <label className="numfield"><span>Ecken</span>
            <ToggleButton size="small" appearance="subtle" checked={eachCorner || mixed} icon={<BorderOutsideRegular />}
              aria-label="Eckenradius je Ecke" title="Eckenradius je Ecke (oben links, oben rechts, unten rechts, unten links)"
              onClick={() => { if (eachCorner || mixed) { setEachCorner(false); if (mixed) onChange({ cornerRadius: Math.max(...corners) }); } else setEachCorner(true); }} />
          </label>
        )}
        {rectLike && (eachCorner || mixed) && (["↖", "↗", "↘", "↙"] as const).map((l, k) => (
          <NumField key={l} label={l} field={CORNER_FIELDS[k]} value={corners[k]!} min={0} onCommit={(r) => { const next = [...corners] as [number, number, number, number]; next[k] = r; onChange({ cornerRadius: next.every((c) => c === next[0]) ? next[0] : next }); }} />
        ))}
        {rectLike && (radius > 0 || !!n.cornerSmoothing) && <NumField label="Glättung" value={Math.round((n.cornerSmoothing ?? 0) * 100)} min={0} max={100} suffix="%" onCommit={(v) => onChange({ cornerSmoothing: v > 0 ? v / 100 : undefined })} />}
        {!inst && (n.type === "polygon" || n.type === "star") && <NumField label={n.type === "star" ? "Zacken" : "Ecken"} value={n.polygon?.points ?? (n.type === "star" ? 5 : 3)} min={3} max={60} onCommit={(v) => onChange({ polygon: { ...n.polygon, points: Math.round(v) } })} />}
        {!inst && n.type === "star" && <NumField label="Innenradius" value={Math.round((n.polygon?.innerRadius ?? 0.382) * 100)} min={1} max={100} suffix="%" onCommit={(v) => onChange({ polygon: { points: n.polygon?.points ?? 5, innerRadius: v / 100 } })} />}
        {!inst && n.type === "ellipse" && (() => {
          // Bogen wie in Figma: Start (Grad), Bogen (Anteil am Vollkreis), Innenradius (Ring)
          const a = n.arc ?? { start: 0, end: Math.PI * 2, inner: 0 };
          const sweep = Math.round(((a.end - a.start) / (Math.PI * 2)) * 1000) / 10;
          const set = (next: { start?: number; sweep?: number; inner?: number }) => {
            const start = next.start ?? a.start, sw = Math.max(0, Math.min(100, next.sweep ?? sweep)) / 100, inner = Math.max(0, Math.min(99.9, next.inner ?? a.inner * 100)) / 100;
            const arc = { start, end: start + sw * Math.PI * 2, inner };
            onChange({ arc: inner === 0 && sw >= 1 ? undefined : arc });
          };
          return <>
            <NumField label="Start" value={Math.round((a.start * 180) / Math.PI * 10) / 10} suffix="°" onCommit={(d) => set({ start: (normalizeDeg(d) * Math.PI) / 180 })} />
            <NumField label="Bogen" value={sweep} min={0} max={100} suffix="%" onCommit={(v) => set({ sweep: v })} />
            <NumField label="Innen" value={Math.round(a.inner * 1000) / 10} min={0} max={99.9} suffix="%" onCommit={(v) => set({ inner: v })} />
          </>;
        })()}
      </div>
    </section>
    </Fold>}
    {n.type === "text" && n.text && text && <Fold id="edit-text" title="Text" marked={!!(mark("textStyle") || mark("textProps"))} onReset={resetFor("textStyle")} action={styling && !inst ? <StyleMenu node={n} kind="text" s={styling} /> : undefined} summary={`${n.text.style.fontFamily} ${n.text.style.fontStyle} ${r2(n.text.style.fontSize)}`}>
      <section className="edit-props" {...keys}>
        <TextSection node={n} t={text} inInstance={inst} {...(styling && !inst ? { styleRow: <StyleRow node={n} kind="text" s={styling} /> } : {})} />
      </section>
    </Fold>}
    {n.type === "text" && n.text?.path && text && !inst && <Fold id="edit-textpath" title="Text auf Pfad" summary={`Start ${Math.round(n.text.path.offset)} px${n.text.path.flip ? " · gespiegelt" : ""}`}>
      <section className="edit-props" {...keys}>
        <TextPathSection tp={n.text.path} onChange={text.onChange} />
      </section>
    </Fold>}
    {!slice && <Fold id="edit-fills" title={n.type === "text" ? "Textfarbe" : "Füllung"} summary={mx("fills") ? "Gemischt" : <PaintSummary paints={n.fills} />} marked={!!mark("fills")} onReset={resetFor("fills")} action={styling && !inst ? <StyleMenu node={n} kind="fill" s={styling} /> : undefined}>
      <section className="edit-props" {...keys}>
        {mx("fills") && onApplyAll && <MixedRow what="Füllungen" onApply={() => onApplyAll(() => ({ fills: n.fills }))} />}
        {styling && !inst && <StyleRow node={n} kind="fill" s={styling} />}
        <PaintList label={n.type === "text" ? "Textfarbe" : "Füllung"} paints={n.fills} variables={fillVars} canvasKind="fills" onChange={(fills) => onChange({ fills })} />
      </section>
    </Fold>}
    {n.type !== "text" && !slice && <Fold id="edit-stroke" title="Kontur" summary={mx("stroke") ? "Gemischt" : n.stroke ? <PaintSummary paints={n.stroke.paints} prefix={`${r2(n.stroke.weight)} px`} /> : "keine"} marked={!!(mark("stroke") || mark("strokeProps"))} onReset={resetFor("stroke")} action={styling && !inst && n.stroke ? <StyleMenu node={n} kind="stroke" s={styling} /> : undefined}>
      <section className="edit-props" {...keys}>
        {mx("stroke") && onApplyAll && <MixedRow what="Konturen" onApply={() => onApplyAll(() => ({ stroke: n.stroke }))} />}
        {n.stroke
          ? <>
              {styling && !inst && <StyleRow node={n} kind="stroke" s={styling} />}
              <PaintList label="Kontur" paints={n.stroke.paints} variables={strokeVars} fixed={inst} canvasKind="stroke"
                onChange={(paints) => onChange({ stroke: paints.length || inst ? { ...n.stroke!, paints } : undefined })} />
              <StrokeWeightRows node={n} onChange={(stroke) => onChange({ stroke })} />
              {!inst && <StrokeDetails node={n} onChange={(stroke) => onChange({ stroke })} />}
            </>
          : <Button size="small" icon={<AddRegular />} title={inst ? "Neue Kontur nur an dieser Instanz (Override)" : undefined} onClick={() => onChange({ stroke: { paints: [{ ...SOLID_DEFAULT, color: { r: 0, g: 0, b: 0, a: 1 } }], weight: 1, align: "inside", join: "miter", cap: "none" } })}>Kontur</Button>}
      </section>
    </Fold>}
    {!slice && <Fold id="edit-effects" title="Effekte" summary={mx("effects") ? "Gemischt" : effectsText(n.effects)} marked={!!mark("effects")} onReset={resetFor("effects")} action={styling && !inst ? <StyleMenu node={n} kind="effect" s={styling} /> : undefined}>
      <section className="edit-props" {...keys}>
        {mx("effects") && onApplyAll && <MixedRow what="Effekte" onApply={() => onApplyAll(() => ({ effects: n.effects }))} />}
        {styling && !inst && <StyleRow node={n} kind="effect" s={styling} />}
        <EffectList effects={n.effects} colorVariables={effectColorVars} numberVariables={effectNumberVars} onChange={(effects) => onChange({ effects })} />
      </section>
    </Fold>}
    </BindingContext.Provider>
    </UndoStep.Provider>
  );
}

/**
 * ⌘Z/⇧⌘Z/⌘Y in einem Feld, in das seit dem Fokus bzw. seit Enter/Esc nicht getippt wurde, gilt dem Dokument (wie in
 * Figma: Wert eingeben, Enter, ⌘Z nimmt die Änderung zurück). Wurde getippt, bleibt es beim Text-Rückgängig des Felds.
 */
export function fieldUndoCommand(e: Pick<React.KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">, typed: boolean): "edit.undo" | "edit.redo" | undefined {
  if (typed || !(e.metaKey || e.ctrlKey) || e.altKey) return undefined;
  const k = e.key.toLowerCase();
  if (k === "z") return e.shiftKey ? "edit.redo" : "edit.undo";
  if (k === "y" && !e.shiftKey) return "edit.redo";
  return undefined;
}

/** Tastenbehandlung des Inspektors: Kürzel durchlassen bzw. zurückhalten, ⌘Z in unveränderten Feldern ans Dokument */
function useInspectorKeys(onCommand: ((id: string) => void) | undefined) {
  const typed = useRef(new WeakSet<EventTarget>()).current;
  const isField = (t: EventTarget) => t instanceof HTMLInputElement ? !["checkbox", "radio", "range", "color", "button"].includes(t.type) : t instanceof HTMLTextAreaElement;
  return {
    onFocus: (e: React.FocusEvent) => { typed.delete(e.target); },
    onInput: (e: React.FormEvent) => { if (isField(e.target)) typed.add(e.target); },
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === "Enter" || e.key === "Escape") typed.delete(e.target);
      const cmd = onCommand && isField(e.target) ? fieldUndoCommand(e, typed.has(e.target)) : undefined;
      if (cmd) { e.preventDefault(); e.stopPropagation(); onCommand!(cmd); return; }
      stopInspectorKeys(e);
    },
  };
}

/**
 * Tasten im Inspektor nicht an die Fläche weitergeben, solange sie dort etwas bedeuten: in Eingabefeldern, Auswahllisten,
 * Schiebereglern und Menüs, dazu Enter, Leertaste, Pfeile, Tab, Esc und Entf auf Knöpfen. Kürzel aus Buchstaben und
 * Ziffern, auch mit ⌘/⌃/⌥/⇧ (Rückgängig, ⌥1–4, ⌥L …), erreichen nach einem Klick auf einen Knopf die Fläche – wie in
 * Figma, wo ein Klick ins Panel die Kürzel nicht abschaltet.
 */
export function stopInspectorKeys(e: React.KeyboardEvent) {
  const target = e.target as Partial<Element> | null;
  const owns = !!target?.closest?.("input, textarea, select, [contenteditable], [role=slider], [role=listbox], [role=menu], [role=menuitem], [role=option], [role=combobox]");
  // ⌥ ergibt auf dem Mac Sonderzeichen als key (⌥L = „@“), daher auch die Tastenposition
  const shortcut = /^[a-z0-9]$/i.test(e.key) || /^(Key[A-Z]|Digit\d)$/.test(e.code ?? "");
  if (!owns && shortcut) return;
  e.stopPropagation();
}

/** Hinweis bei unterschiedlichen Werten in der Mehrfachauswahl, mit „Für alle übernehmen“ */
function MixedRow({ what, onApply }: { what: string; onApply(): void }) {
  return (
    <div className="mixed-row">
      <span className="hint">Gemischte {what}</span>
      <Button size="small" appearance="subtle" title={`Die unten gezeigten ${what} der Hauptebene auf alle gewählten Ebenen übertragen`} onClick={onApply}>Für alle übernehmen</Button>
    </div>
  );
}

const END_LABEL: [StrokeEnd, string][] = [["none", "Ohne"], ["round", "Rund"], ["square", "Eckig"], ["arrow-lines", "Pfeil"], ["arrow-equilateral", "Dreieck"], ["circle", "Kreis"], ["diamond", "Raute"]];

/** Strichart (durchgezogen, gestrichelt, gepunktet), Enden, Ecken und – bei offenen Pfaden – Markierungen an den Enden */
const SIDE_NAMES = { top: "Oben", right: "Rechts", bottom: "Unten", left: "Links" } as const;
type Side = keyof typeof SIDE_NAMES;
/** Rechteckige Formen, deren Kontur je Seite gesetzt werden kann */
const SIDED = new Set(["rectangle", "frame", "component", "instance"]);

/**
 * Stärke und Lage der Kontur; bei Rechtecken und Rahmen zusätzlich „Seiten“ wie in Figma: alle, eine Seite oder
 * individuell (vier Felder). Eine Seite allein heißt: nur sie hat die Stärke, die anderen 0.
 */
const SIDE_FIELD = { top: "strokeTop", right: "strokeRight", bottom: "strokeBottom", left: "strokeLeft" } as const satisfies Record<string, NumberField>;

function StrokeWeightRows({ node: n, onChange }: { node: Node; onChange(stroke: NonNullable<Node["stroke"]>): void }) {
  const st = n.stroke!;
  const sides = SIDED.has(n.type) ? strokeSides(n) : undefined;
  const nonzero = sides ? (Object.keys(SIDE_NAMES) as Side[]).filter((k) => sides[k] > 0) : [];
  // „Individuell“ bleibt gewählt, auch wenn die Werte gerade wie eine einzelne Seite aussehen
  const [custom, setCustom] = useState<string | undefined>(undefined);
  const derived: "all" | Side | "custom" = !sides ? "all" : nonzero.length === 1 ? nonzero[0]! : "custom";
  const mode = custom === n.id && sides ? "custom" : derived;
  const weight = mode === "all" || mode === "custom" ? st.weight : sides![mode];
  const setMode = (m: string) => {
    setCustom(m === "custom" ? n.id : undefined);
    const { sides: _old, ...rest } = st;
    if (m === "all") return onChange({ ...rest, weight });
    if (m === "custom") return onChange({ ...rest, sides: sides ?? { top: weight, right: weight, bottom: weight, left: weight } });
    onChange({ ...rest, weight, sides: { top: 0, right: 0, bottom: 0, left: 0, [m]: weight } });
  };
  const setWeight = (w: number) => {
    if (mode === "all") return onChange({ ...st, weight: w });
    onChange({ ...st, weight: w, sides: { top: 0, right: 0, bottom: 0, left: 0, [mode]: w } });
  };
  return <>
    <div className="grid2">
      {mode !== "custom" && <NumField label="Stärke" field={mode === "all" ? "strokeWeight" : SIDE_FIELD[mode]} value={weight} min={0} onCommit={setWeight} />}
      <label className="numfield"><span>Lage</span>
        <Select size="small" value={st.align} aria-label="Lage der Kontur" onChange={(_, d) => onChange({ ...st, align: d.value as "inside" })}>
          <option value="inside">Innen</option><option value="center">Mittig</option><option value="outside">Außen</option>
        </Select>
      </label>
      {SIDED.has(n.type) && <label className="numfield"><span>Seiten</span>
        <Select size="small" value={mode} aria-label="Seiten der Kontur" onChange={(_, d) => setMode(d.value)}>
          <option value="all">Alle</option>
          {(Object.keys(SIDE_NAMES) as Side[]).map((k) => <option key={k} value={k}>{SIDE_NAMES[k]}</option>)}
          <option value="custom">Individuell</option>
        </Select>
      </label>}
    </div>
    {mode === "custom" && sides && <div className="grid2">
      {(["top", "bottom", "left", "right"] as Side[]).map((k) => (
        <NumField key={k} label={SIDE_NAMES[k]} field={SIDE_FIELD[k]} value={sides[k]} min={0}
          onCommit={(w) => { const next = { ...sides, [k]: w }; onChange({ ...st, weight: Math.max(next.top, next.right, next.bottom, next.left), sides: next }); }} />
      ))}
    </div>}
  </>;
}

function StrokeDetails({ node: n, onChange }: { node: Node; onChange(stroke: NonNullable<Node["stroke"]>): void }) {
  const st = n.stroke!;
  const w = Math.max(1, st.weight);
  const kind = !st.dashes?.length ? "solid" : st.dashes[0]! <= w * 0.01 + 0.01 && st.cap === "round" ? "dots" : "dashed";
  const open = n.type === "line" || (!!n.vector && vectorOpen(n.vector));
  const set = (patch: Partial<NonNullable<Node["stroke"]>>) => onChange({ ...st, ...patch });
  const ends = st.ends ?? {};
  return (
    <div className="grid2">
      <label className="numfield"><span>Strich</span>
        <Select size="small" value={kind} aria-label="Strich (Art)" title="Strichart" onChange={(_, d) => {
          if (d.value === "solid") { const { dashes: _d, ...rest } = st; onChange(rest); }
          else if (d.value === "dashed") set({ dashes: [w * 4, w * 4], cap: st.cap === "round" ? "none" : st.cap });
          else set({ dashes: [0.01, w * 2.5], cap: "round" });
        }}>
          <option value="solid">Durchgezogen</option><option value="dashed">Gestrichelt</option><option value="dots">Gepunktet</option>
        </Select>
      </label>
      {kind === "dashed" && <>
        <NumField label="Strich" value={r2(st.dashes![0]!)} min={0.5} onCommit={(v) => set({ dashes: [v, st.dashes![1] ?? v] })} />
        <NumField label="Lücke" value={r2(st.dashes![1] ?? st.dashes![0]!)} min={0.5} onCommit={(v) => set({ dashes: [st.dashes![0]!, v] })} />
      </>}
      {kind === "dots" && <NumField label="Abstand" value={r2(st.dashes![1] ?? w * 2.5)} min={0.5} onCommit={(v) => set({ dashes: [0.01, v] })} />}
      <label className="numfield"><span>Enden</span>
        <Select size="small" value={st.cap === "round" || st.cap === "square" ? st.cap : "none"} aria-label="Enden" title="Linienenden" onChange={(_, d) => set({ cap: d.value as "none" })}>
          <option value="none">Ohne</option><option value="round">Rund</option><option value="square">Eckig</option>
        </Select>
      </label>
      <label className="numfield"><span>Ecken</span>
        <Select size="small" value={st.join} aria-label="Ecken" title="Linienverbindungen" onChange={(_, d) => set({ join: d.value as "miter" })}>
          <option value="miter">Spitz</option><option value="round">Rund</option><option value="bevel">Abgeschrägt</option>
        </Select>
      </label>
      {open && (["start", "end"] as const).map((k) => (
        <label key={k} className="numfield"><span>{k === "start" ? "Anfang" : "Ende"}</span>
          <Select size="small" value={ends[k] ?? "none"} aria-label={k === "start" ? "Anfang (Markierung)" : "Ende (Markierung)"} title={k === "start" ? "Markierung am Anfang" : "Markierung am Ende"}
            onChange={(_, d) => { const next = { ...ends, [k]: d.value as StrokeEnd }; if (next[k] === "none") delete next[k]; const { ends: _e, ...rest } = st; onChange(Object.keys(next).length ? { ...rest, ends: next } : rest); }}>
            {END_LABEL.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </Select>
        </label>
      ))}
    </div>
  );
}

/** Weitere Rahmengrößen ohne Gerät */
const FRAME_PRESETS = [{ name: "A4", w: 595, h: 842 }, { name: "Folie 16:9", w: 1920, h: 1080 }, { name: "Social 1080²", w: 1080, h: 1080 }];

/** Gerät eines Bildschirms (oberste Rahmen): Profil, Hoch-/Querformat, Statusleiste, Safe Area als Innenabstand */
function DeviceField({ node: n, onChange }: { node: Node; onChange(p: Partial<Node>): void }) {
  const dev = n.device;
  const prof = deviceProfile(dev?.profile);
  const set = (next: DeviceSetting | undefined, extra: Partial<Node> = {}) => {
    const size = next ? deviceSize(next) : undefined;
    onChange({ device: next, ...(size ? { size } : {}), ...extra });
  };
  return (
    <div className="device-field">
      <label className="numfield wide"><span>Gerät</span>
        <Select size="small" value={dev?.profile ?? ""} aria-label="Gerät des Bildschirms" title="Bildschirm eines Geräts: Größe, Safe Areas, Statusleiste und Gerätehülle im Prototyp" onChange={(_, d) => {
          if (d.value.startsWith("size:")) { const f = FRAME_PRESETS.find((x) => x.name === d.value.slice(5)); if (f) onChange({ device: undefined, size: { x: f.w, y: f.h } }); return; }
          if (!d.value) { onChange({ device: undefined }); return; }
          const p = deviceProfile(d.value)!;
          set({ ...dev, profile: p.id, landscape: dev?.landscape && canRotate(p) ? true : undefined }, /^(Frame|Rahmen)( \d+)?$/.test(n.name) || deviceProfile(dev?.profile)?.name === n.name ? { name: p.name } : {});
        }}>
          <option value="">{dev ? "Kein Gerät" : "Gerät oder Größe wählen …"}</option>
          {(["phone", "tablet", "desktop"] as const).map((g) => <optgroup key={g} label={DEVICE_GROUP_LABEL[g]}>{DEVICE_PROFILES.filter((p) => p.group === g).map((p) => <option key={p.id} value={p.id}>{p.name} – {p.width} × {p.height}</option>)}</optgroup>)}
          <optgroup label="Sonstiges">{FRAME_PRESETS.map((f) => <option key={f.name} value={`size:${f.name}`}>{f.name} – {f.w} × {f.h}</option>)}</optgroup>
        </Select>
      </label>
      {dev && prof && (
        <div className="row device-row">
          {canRotate(prof) && <ToggleButton size="small" appearance="subtle" checked={!!dev.landscape} icon={<PhoneLaptopRegular />} title={withShortcut("Hoch- oder Querformat", "frame.landscape")} aria-label="Querformat" onClick={() => set({ ...dev, landscape: dev.landscape ? undefined : true })}>{dev.landscape ? "Quer" : "Hoch"}</ToggleButton>}
          {prof.statusBar > 0 && (
            <Select size="small" value={dev.statusBar ?? "dark"} aria-label="Statusleiste" title="Statusleiste: dunkle Schrift (heller Grund), helle Schrift (dunkler Grund) oder ausgeblendet" onChange={(_, d) => set({ ...dev, statusBar: d.value === "dark" ? undefined : d.value as "light" })}>
              <option value="dark">Statusleiste dunkel</option><option value="light">Statusleiste hell</option><option value="hidden">ohne Statusleiste</option>
            </Select>
          )}
          {n.autoLayout && <Checkbox label="Safe Area als Abstand" title="Auto Layout nimmt mindestens die Safe Area als Innenabstand (im Code: env(safe-area-inset-*))" checked={!!dev.safePadding} onChange={(_, d) => set({ ...dev, safePadding: d.checked ? true : undefined })} />}
        </div>
      )}
    </div>
  );
}

function NameField({ value, onCommit }: { value: string; onCommit(v: string): void }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const edited = useCommitOnUnmount(() => commit());
  const commit = () => { edited.current = false; const t = text.trim(); if (t && t !== value) onCommit(t); else setText(value); };
  return (
    <label className="numfield wide namefield-row"><span>Name</span>
      <Input size="small" className="namefield" value={text} aria-label="Name der Ebene" title="Name der Ebene (in der Ebenenliste) – nicht der angezeigte Text" onChange={(_, d) => { edited.current = true; setText(d.value); }} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") commit(); }} />
    </label>
  );
}

const MODES: [NonNullable<Node["text"]>["autoResize"], string][] = [["width-and-height", "Automatische Breite"], ["height", "Automatische Höhe"], ["none", "Feste Größe"]];

/** Häufige OpenType-Features (Tag, Bezeichnung) */
const OT_FEATURES: [string, string][] = [["tnum", "Tabellenziffern"], ["zero", "Null mit Strich"], ["case", "Großschrift-Formen"], ["dlig", "Zusatzligaturen"], ["salt", "Stilalternativen"], ["ss01", "Stilsatz 1"], ["ss02", "Stilsatz 2"]];
/** Listentyp, wenn alle Absätze gleich formatiert sind */
function listOf(tx: NonNullable<Node["text"]>): "ordered" | "unordered" | undefined {
  const n = (tx.characters.match(/\r\n|\r|\n|\u2028/g)?.length ?? 0) + 1;
  const first = tx.paragraphs?.[0]?.list;
  for (let i = 1; i < n; i++) if (tx.paragraphs?.[i]?.list !== first) return undefined;
  return first;
}

/** Schrift/Schnitt: gebunden als Variable mit Lösen (Klick wechselt), sonst Auswahl plus Binden an eine Text-Variable */
function FontBound({ node, t, field, label, children }: { node: Node; t: TextEditing; field: FontField; label: string; children: React.ReactNode }) {
  const boundId = node.bindings?.[field];
  const options = t.onBindFont ? (t.fontVariables ?? []).filter((v) => inScope(v, FONT_FIELD_SCOPE[field])) : [];
  const bind = (id: string | undefined) => t.onBindFont!(field, id);
  if (boundId && t.onBindFont) {
    return (
      <div className="numfield wide"><span>{label}</span>
        <BoundChip kind="string" label={label} variables={options} current={boundId} value={node.text?.style[field]} onPick={bind} onUnbind={() => bind(undefined)} />
      </div>
    );
  }
  return (
    <label className="numfield wide"><span>{label}</span>
      {children}
      <BindButton kind="string" label={label} variables={options} onPick={bind} />
    </label>
  );
}

function TextSection({ node, t, styleRow, inInstance }: { node: Node; t: TextEditing; styleRow?: React.ReactNode; /** Ebene in einer Instanz: Änderungen werden Overrides, Listen gibt es dort nicht */ inInstance?: boolean }) {
  const tx = node.text!;
  const st = tx.style;
  const fam = t.families.find((f) => f.family.toLowerCase() === st.fontFamily.toLowerCase());
  const styles = fam?.styles ?? [];
  const setStyle = (style: Partial<TextStyle>) => t.onChange({ style });
  const lh = st.lineHeight;
  const align = st.textAlign ?? "left";
  // Zeilenhöhe und Laufweite haben eigene Felder (Einheiten); gebunden zeigen sie wie Zahlenfelder den Chip
  const lhBind = useFieldBinding("lineHeight"), lsBind = useFieldBinding("letterSpacing");
  const sizeBound = !!useFieldBinding("fontSize")?.boundId;
  return (
    <>
      {styleRow}
      <div className="grid2 text-props">
        <FontBound node={node} t={t} field="fontFamily" label="Schrift">
          <TextFontPicker st={st} t={t} onStyle={setStyle} />
        </FontBound>
        <FontBound node={node} t={t} field="fontStyle" label="Schnitt">
          <Select size="small" value={st.fontStyle} aria-label="Schnitt" onChange={(_, d) => { const x = styles.find((y) => y.style === d.value); setStyle({ fontStyle: d.value, ...(x ? { fontWeight: x.weight } : {}) }); }}>
            {!styles.some((x) => x.style === st.fontStyle) && <option value={st.fontStyle}>{st.fontStyle}</option>}
            {styles.map((x) => <option key={x.style} value={x.style}>{x.style}</option>)}
          </Select>
        </FontBound>
        <div className="size-field">
          <NumField label="Größe" field="fontSize" value={st.fontSize} min={1} max={1000} onCommit={(v) => setStyle({ fontSize: v })} />
          {!sizeBound && <FontSizePresets value={st.fontSize} onPick={(v) => setStyle({ fontSize: v })} />}
        </div>
        {lhBind?.boundId ? <BoundNumber label="Zeile" b={lhBind as NumberBindTo & { boundId: string }} value={lh.unit === "auto" ? undefined : lh.value} />
          : <LineHeightField value={lh} onCommit={(v) => setStyle({ lineHeight: v })} bind={<NumberBindButton label="Zeilenhöhe" b={lhBind} />} />}
        {lsBind?.boundId ? <BoundNumber label="Laufweite" b={lsBind as NumberBindTo & { boundId: string }} value={st.letterSpacing.value} />
          : <LetterSpacingField value={st.letterSpacing} fontSize={st.fontSize} onCommit={(v) => setStyle({ letterSpacing: v })} bind={<NumberBindButton label="Laufweite" b={lsBind} />} />}
      </div>
      <div className="row">
        {([["left", "Linksbündig", <TextAlignLeftRegular key="i" />], ["center", "Zentriert", <TextAlignCenterRegular key="i" />], ["right", "Rechtsbündig", <TextAlignRightRegular key="i" />], ["justify", "Blocksatz", <TextAlignJustifyRegular key="i" />]] as const).map(([a, label, icon]) => (
          <ToggleButton key={a} size="small" appearance="subtle" icon={icon} aria-label={label} title={label} checked={align === a} onClick={() => setStyle({ textAlign: a })} />
        ))}
        <span className="sep" />
        {([["top", "Oben ausrichten", <AlignTopRegular key="i" />], ["center", "Vertikal zentrieren", <AlignCenterVerticalRegular key="i" />], ["bottom", "Unten ausrichten", <AlignBottomRegular key="i" />]] as const).map(([a, label, icon]) => (
          <ToggleButton key={a} size="small" appearance="subtle" icon={icon} aria-label={label} title={tx.autoResize === "none" || tx.autoResize === "truncate" ? label : `${label} (wirkt bei fester Größe)`} checked={(st.verticalAlign ?? "top") === a} onClick={() => setStyle({ verticalAlign: a })} />
        ))}
      </div>
      <div className="row">
        {([["upper", "GROSSBUCHSTABEN", <TextCaseUppercaseRegular key="i" />], ["lower", "kleinbuchstaben", <TextCaseLowercaseRegular key="i" />], ["title", "Wortanfänge Groß", <TextCaseTitleRegular key="i" />]] as const).map(([c, label, icon]) => (
          <ToggleButton key={c} size="small" appearance="subtle" icon={icon} aria-label={label} title={label} checked={st.textCase === c} onClick={() => setStyle({ textCase: st.textCase === c ? undefined : c })} />
        ))}
        <span className="sep" />
        {([["underline", "Unterstrichen", <TextUnderlineRegular key="i" />], ["strikethrough", "Durchgestrichen", <TextStrikethroughRegular key="i" />]] as const).map(([d, label, icon]) => (
          <ToggleButton key={d} size="small" appearance="subtle" icon={icon} aria-label={label} title={label} checked={st.textDecoration === d} onClick={() => setStyle({ textDecoration: st.textDecoration === d ? undefined : d })} />
        ))}
        <span className="sep" />
        <ToggleButton size="small" appearance="subtle" icon={<LinkRegular />} aria-label="Link" title={st.link ? `Link: ${st.link}` : "Link setzen (markierten Text bzw. ganzes Textfeld)"} checked={!!st.link}
          onClick={async () => { const v = await askText({ title: "Link", label: "Adresse (https://…), leer = Link entfernen", value: st.link ?? "https://", confirm: "Übernehmen" }); if (v === undefined) return; const u = v.trim(); setStyle({ link: u && u !== "https://" ? (/^[a-z]+:/i.test(u) ? u : `https://${u}`) : undefined }); }} />
      </div>
      <div className="row">
        <Select size="small" value={tx.autoResize === "truncate" ? "none" : tx.autoResize} aria-label="Größenmodus" onChange={(_, d) => t.onChange({ autoResize: d.value as "none" })}>
          {MODES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </Select>
      </div>
      <div className="row">
        {!inInstance && <ToggleButton size="small" appearance="subtle" icon={<TextBulletListLtrRegular />} aria-label="Aufzählung" title="Aufzählung" checked={listOf(tx) === "unordered"} onClick={() => t.onChange({ list: listOf(tx) === "unordered" ? null : "unordered" })} />}
        {!inInstance && <ToggleButton size="small" appearance="subtle" icon={<TextNumberListLtrRegular />} aria-label="Nummerierung" title="Nummerierung" checked={listOf(tx) === "ordered"} onClick={() => t.onChange({ list: listOf(tx) === "ordered" ? null : "ordered" })} />}
        <Checkbox label="Kürzen" checked={!!tx.truncate || tx.autoResize === "truncate"} title="Überlänge am Ende mit … abschneiden"
          onChange={(_, d) => t.onChange({ block: { truncate: !!d.checked, ...(d.checked ? {} : { maxLines: undefined }) }, ...(!d.checked && tx.autoResize === "truncate" ? { autoResize: "none" as const } : {}) })} />
      </div>
      <div className="grid2 text-props">
        <NumField label="Absatzabstand" field="paragraphSpacing" value={tx.paragraphSpacing ?? 0} min={0} max={1000} onCommit={(v) => t.onChange({ block: { paragraphSpacing: v || undefined } })} />
        {(tx.truncate || tx.autoResize === "truncate") && <NumField label="Max. Zeilen" value={tx.maxLines ?? 0} min={0} max={1000} onCommit={(v) => t.onChange({ block: { maxLines: Math.round(v) || undefined } })} />}
      </div>
      <StringKeyField value={tx.key} onCommit={(key) => t.onChange({ block: { key } })} />
      <details className="ot-features">
        <summary>OpenType-Features</summary>
        <div className="grid2">
          {OT_FEATURES.map(([tag, label]) => (
            <Checkbox key={tag} size="medium" label={label} title={tag} checked={st.fontFeatures?.[tag] ?? false} onChange={(_, d) => {
              const ff = { ...st.fontFeatures };
              if (d.checked) ff[tag] = true; else delete ff[tag];
              setStyle({ fontFeatures: Object.keys(ff).length ? ff : undefined });
            }} />
          ))}
        </div>
      </details>
      {(() => {
        const axes = t.axes?.(st) ?? [];
        if (!axes.length) return null;
        const weight = st.fontWeight ?? 400;
        return (
          <details className="ot-features" open={!!st.fontVariations}>
            <summary>Variable Achsen</summary>
            <div className="grid2">
              {axes.map((a) => (
                <NumField key={a.tag} label={a.name} value={st.fontVariations?.[a.tag] ?? (a.tag === "wght" ? Math.max(a.min, Math.min(a.max, weight)) : a.default)} min={a.min} max={a.max}
                  onCommit={(v) => {
                    const fv = { ...st.fontVariations };
                    const base = a.tag === "wght" ? weight : a.default;
                    if (Math.abs(v - base) < 1e-6) delete fv[a.tag]; else fv[a.tag] = Math.max(a.min, Math.min(a.max, v));
                    setStyle({ fontVariations: Object.keys(fv).length ? fv : undefined });
                  }} />
              ))}
            </div>
          </details>
        );
      })()}
      {fam?.local && <p className="hint">„{fam.family}“ ist eine Schrift dieses Geräts. Andere sehen geänderte Texte mit Ersatzschrift, bis die Verwaltung sie für die Organisation hochlädt.</p>}
      {!fam && <p className="hint">„{st.fontFamily}“ ist in dieser Organisation nicht vorhanden{t.fallback[st.fontFamily] ? ` – gesetzt wird mit ${t.fallback[st.fontFamily]}` : ""}. Unter Verwaltung › Schriften lässt sie sich hochladen.</p>}
    </>
  );
}

/** String-Schlüssel für Übersetzungen (Buchstaben, Ziffern, Punkt, Unterstrich, Bindestrich) */
function StringKeyField({ value, onCommit }: { value: string | undefined; onCommit(key: string | undefined): void }) {
  const [text, setText] = useState(value ?? "");
  useEffect(() => setText(value ?? ""), [value]);
  const valid = /^[A-Za-z0-9_.-]{0,120}$/.test(text.trim());
  const commit = () => { const k = text.trim(); if (!valid) { setText(value ?? ""); return; } if ((k || undefined) !== value) onCommit(k || undefined); };
  return (
    <label className="numfield wide string-key"><span>Schlüssel</span>
      <Input size="small" value={text} placeholder="z. B. login.title" aria-label="Schlüssel (für Übersetzungen)" aria-invalid={!valid}
        title="String-Schlüssel für Übersetzungen – bleibt beim Ändern des Textes erhalten" onChange={(_, d) => setText(d.value)} onBlur={commit}
        onKeyDown={(e) => { if (e.key === "Enter") commit(); if (e.key === "Escape") setText(value ?? ""); e.stopPropagation(); }} />
    </label>
  );
}

/** Zeilenhöhe: Zahl = Pixel, „auto“ = natürliche Zeilenhöhe der Schrift, „150%“ = Prozent der Schriftgröße */
export function LineHeightField({ value, onCommit, bind }: { value: TextStyle["lineHeight"]; onCommit(v: TextStyle["lineHeight"]): void; bind?: React.ReactNode }) {
  const show = value.unit === "auto" ? (value.value && value.value !== 1 ? `auto × ${r2(value.value)}` : "auto") : value.unit === "percent" ? `${r2(value.value)}%` : String(r2(value.value));
  const [text, setText] = useState(show);
  useEffect(() => setText(show), [show]);
  const commit = () => {
    const s = text.trim().toLowerCase().replace(",", ".");
    if (s === show.toLowerCase()) return;
    if (s.startsWith("auto")) onCommit({ unit: "auto", value: 0 });
    else {
      // Rechenausdrücke wie in den Zahlenfeldern; relativ (`+4`, `*1,5`) in der bisherigen Einheit
      const e = parseNumExpr(s, { suffix: "%" });
      const unit = s.includes("%") ? "percent" : e?.kind === "rel" && value.unit !== "auto" ? value.unit : "px";
      const v = !e ? undefined : e.kind === "abs" ? e.value : value.unit === unit ? e.apply(value.value) : undefined;
      if (v !== undefined && v > 0) onCommit({ unit, value: v }); else setText(show);
    }
  };
  return (
    <label className="numfield">
      <span>Zeile</span>
      <Input size="small" value={text} aria-label="Zeile (Zeilenhöhe)" title="Zahl = Pixel, auto oder Prozent der Schriftgröße (z. B. 150%)" onChange={(_, d) => setText(d.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") commit(); }} />
      {bind}
    </label>
  );
}

/** Textinhalt einer Textebene (in Instanzen als Override); übernimmt beim Verlassen oder ⌘/Strg+Enter */
const EDIT_TEXT_EVENT = "moqli:edit-text";
let pendingTextFocus = 0;
/** Feld „Text“ im Inspektor fokussieren – auch wenn es erst gleich (nach dem Wählen) entsteht */
export function focusTextField() {
  pendingTextFocus = Date.now();
  window.dispatchEvent(new Event(EDIT_TEXT_EVENT));
}
function TextContent({ value, onCommit }: { value: string; onCommit(v: string): void }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const ref = useRef<HTMLTextAreaElement>(null);
  const openFold = useOpenFold();
  // Doppelklick auf einen Text in einer Instanz: Abschnitt aufklappen, Feld fokussieren, alles markieren
  useEffect(() => {
    const focus = () => {
      if (Date.now() - pendingTextFocus > 1500) return;
      pendingTextFocus = 0;
      openFold("edit-layer");
      // nach dem Loslassen der Maus (die Zeichenfläche holt sich sonst den Fokus zurück)
      setTimeout(() => { ref.current?.focus(); ref.current?.select(); ref.current?.scrollIntoView({ block: "nearest" }); }, 60);
    };
    focus();
    window.addEventListener(EDIT_TEXT_EVENT, focus);
    return () => window.removeEventListener(EDIT_TEXT_EVENT, focus);
  }, [openFold]);
  const edited = useCommitOnUnmount(() => commit());
  // beim Verwerfen löst blur() noch im selben Ereignis commit mit dem alten Eingabestand aus
  const discarding = useRef(false);
  const commit = () => { edited.current = false; if (discarding.current) { discarding.current = false; return; } if (text !== value) onCommit(text); };
  return (
    <label className="numfield wide text-content"><span>Text</span>
      <Textarea ref={ref} size="small" resize="vertical" aria-label="Textinhalt" title="Angezeigter Text – übernehmen mit ⌘/Strg+Enter, Esc oder beim Verlassen; verwerfen mit ⇧Esc" value={text} onChange={(_, d) => { edited.current = true; setText(d.value); }} onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) commit();
          // ⇧Esc verwirft die Eingabe; Esc übernimmt wie beim Bearbeiten auf der Fläche und gibt die Tastatur an die Fläche zurück
          if (e.key === "Escape" && e.shiftKey) { e.preventDefault(); e.stopPropagation(); edited.current = false; setText(value); discarding.current = true; ref.current?.blur(); discarding.current = false; return; }
          if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); commit(); ref.current?.blur(); }
        }} />
    </label>
  );
}

/**
 * „Sichtbar, wenn“ (Figma: Variable an der Sichtbarkeit der Ebene): bindet die Sichtbarkeit an eine
 * Wahrheitswert-Variable – „Variable setzen“ blendet die Ebene im Prototyp ein und aus. Ungebunden: „Immer“.
 */
function VisibleWhen({ node: n, variables, onChange }: { node: Node; variables: BooleanVariable[]; onChange(patch: Partial<Node>): void }) {
  const label = "Sichtbar, wenn";
  // Binden übernimmt den Wert der Variable (Standard-Mode) als Sichtbarkeit
  const bind = (id: string | undefined) => {
    const v = id ? variables.find((x) => x.id === id) : undefined;
    onChange({ visibleVariable: v?.id, ...(typeof v?.value === "boolean" ? { visible: v.value } : {}) });
  };
  if (!n.visibleVariable && !variables.length) return null;
  return (
    <div className="numfield wide visible-when" title="Ebene an eine Wahrheitswert-Variable binden – „Variable setzen“ blendet sie im Prototyp ein und aus">
      <span>{label}</span>
      {n.visibleVariable
        ? <BoundChip kind="boolean" label={label} variables={variables} current={n.visibleVariable} value={n.visible ? "wahr" : "falsch"} onPick={bind} onUnbind={() => bind(undefined)} />
        : <>
            <span className="bound unbound">Immer</span>
            <BindButton kind="boolean" label={label} variables={variables} onPick={bind} />
          </>}
    </div>
  );
}

export interface LayerModes { collections: { id: string; name: string; defaultId?: string | undefined; modes: { id: string; name: string }[] }[]; inherited: Record<string, string> }
const MODE_TYPES = new Set<Node["type"]>(["frame", "group", "component", "component-set", "instance", "section"]);

/** Variablen-Mode je Collection für die Ebene und alles darin; „Automatisch“ erbt vom Elternelement bzw. der Seite */
function LayerModeRows({ node, m, onChange }: { node: Node; m: LayerModes; onChange(patch: Partial<Node>): void }) {
  const set = (cid: string, mid: string) => {
    const next = { ...(node.variableModes ?? {}) };
    if (mid) next[cid] = mid; else delete next[cid];
    onChange({ variableModes: Object.keys(next).length ? next : undefined });
  };
  return (
    <div className="layer-modes">
      {m.collections.map((c) => {
        const inh = c.modes.find((x) => x.id === (m.inherited[c.id] ?? c.defaultId))?.name ?? "Standard";
        return (
          <label key={c.id} className="numfield wide" title="Variablen-Mode für diese Ebene und alles darin (wie in Figma „Variablen-Mode anwenden“)">
            <span>Mode {c.name}</span>
            <Select size="small" aria-label={`Variablen-Mode ${c.name}`} value={node.variableModes?.[c.id] ?? ""} onChange={(_, d) => set(c.id, d.value)}>
              <option value="">Automatisch ({inh})</option>
              {c.modes.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </Select>
          </label>
        );
      })}
    </div>
  );
}
