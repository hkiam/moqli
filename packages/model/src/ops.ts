/**
 * Befehle für Änderungen von außen (Agenten über MCP, REST): Ebenen anlegen, ändern, verschieben, löschen.
 * Agentenfreundlich: Farben als Hex, Position und Größe als Zahlen, Verweise auf neu angelegte Ebenen über `$ref`.
 *
 * `planOps` rechnet die Befehle gegen ein Dokument durch, ohne es zu verändern, und liefert die Knotenänderungen
 * (für Vorschau und Anwenden). Text wird über einen Rückruf gesetzt (Schriften liegen beim Aufrufer), danach zieht
 * Auto Layout nach.
 */
import type { ComponentPropDef, ComponentPropValue, OverlayPosition, OverlaySettings, AutoLayout, Color, Constraint, Effect, ExportSetting, MoqliDocument, Node, NodeId, Paint, PrototypeAction, PrototypeInteraction, PrototypeTransition, PrototypeTrigger, Style, TextStyle, Variable, VariableCollection, VariableScope } from "./index.ts";
import { deviceProfile, deviceSize, type DeviceSetting } from "./devices.ts";
import { defaultVariantOf, swapInstance } from "./components.ts";
import { missingVariant, stripLibraryPrefix } from "./library.ts";
import { adaptiveOptions, adaptiveTarget, screenOf, sizeClassFor, type AdaptiveVariants, type SizeClass } from "./adaptive.ts";
import { pathHash, scaleSvgPath } from "./vector.ts";
import { buildChildIndex, childrenOf } from "./index.ts";
import { between } from "./order.ts";
import { canvasBox, canvasOverlaps, freeSpotRight, overlapKey, sortPositions, transformAt } from "./canvasorder.ts";
import { newSpecNode, SPEC_MAX_LENGTH, specTitle } from "./spec.ts";
import { reflow } from "./layout.ts";
import { editParagraphs, editRuns, normalizeRuns, styleRange, type RunStyle } from "./textruns.ts";
import { applyStyle, styleChanges, styleFromNode, styleOrError, styleUses } from "./styles.ts";
import { bindFont, bindNumber, fontStylePatch, isFontField, NUMBER_FIELDS, resolveVariableNumber, resolveVariableString, type NumberField } from "./bindings.ts";
import { constrain } from "./constraints.ts";
import { defaultModes, SCOPES_BY_TYPE, variableUses } from "./variables.ts";
import { resolveVariableColor } from "./modes.ts";
import { componentPropDefs, findByAddress, resolveTree, type ResolvedNode } from "./resolve.ts";
import { layoutInstance } from "./instancelayout.ts";
import { findSlotFrame, layoutSlot, parseSlotKey, slotDefs, slotDefsAt, touchedSlots } from "./slots.ts";
import { combineAsVariants, fitVariantSet, followComponent, variantCounterparts, instanceRootFields, parseVariantName, switchedRootFields } from "./components.ts";
import { clearOverrides, instancePatch, overridesAt, setOverride } from "./overrides.ts";
import { EASING_PRESETS, ExprError, parseExpr, SPRING_PRESETS, type Spring } from "./protovars.ts";

export type NodeRef = string;

/** Felder, die sich an Ebenen in Instanzen setzen lassen (werden zu Overrides der Instanz) */
export const LAYER_PROPS = ["reset", "swap", "variant", "properties", "name", "visible", "opacity", "fill", "fillVariable", "fillStyle", "stroke", "strokeVariable", "cornerRadius", "clipsContent", "shadow", "text", "textStyle", "fontFamily", "fontStyle", "fontWeight", "fontSize", "textAlign", "width", "height", "interactions"] as const;

/** Kurzformen für den Innenabstand (Auto-Layout): `padding` als Zahl oder { top, right, bottom, left }, dazu die vier Einzelwerte */
export const PADDING_PROPS = ["padding", "paddingTop", "paddingRight", "paddingBottom", "paddingLeft"] as const;

/** Alle Felder, die propose_changes in props versteht – andere werden gemeldet statt still ignoriert */
export const OP_PROP_KEYS: ReadonlySet<string> = new Set([
  "name", "x", "y", "width", "height", "rotation", "opacity", "visible", "locked", "fill", "fillVariable", "fillStyle", "textStyle",
  "stroke", "cornerRadius", "cornerSmoothing", "clipsContent", "text", "fontFamily", "fontStyle", "fontWeight", "fontSize", "lineHeight",
  "letterSpacing", "textAlign", "autoResize", "truncate", "maxLines", "stringKey", "autoLayout", "layoutChild", "exportSettings", "isMask",
  "maskType", "variant", "properties", "swap", "reset", "layers", "imageHash", "dataRow", "strokeVariable", "shadow", "backgroundBlur",
  "constraints", "device", "adaptive", "versionGroup", "path", "pathBox", "interactions", "flowStart", "overlaySettings", "scroll",
  "scrollBehavior", "markdown", "bindVariables", "runs", "description", "modes", ...PADDING_PROPS,
]);

export interface OpProps {
  name?: string;
  /** Nur Spec-Ebenen: Markdown-Inhalt (ersetzt den bisherigen) */
  markdown?: string;
  x?: number; y?: number; width?: number; height?: number;
  rotation?: number;
  opacity?: number;
  visible?: boolean;
  locked?: boolean;
  /** Füllfarbe "#rrggbb" oder "#rrggbbaa"; null entfernt alle Füllungen */
  fill?: string | null;
  /** Füllung an eine Farbvariable binden (ID oder „Collection/Name“ bzw. Name) */
  fillVariable?: string;
  /** Farbstil setzen (ID, Name wie „Brand/Primary“ oder eindeutiger letzter Teil); null löst die Verknüpfung */
  fillStyle?: string | null;
  /** Nur Textebenen: Textstil setzen (ID, Name wie „Heading/H1“ oder eindeutiger letzter Teil) – übernimmt Schrift, Größe, Zeilenhöhe …; null löst die Verknüpfung */
  textStyle?: string | null;
  stroke?: { color: string; weight?: number; align?: "inside" | "center" | "outside"; cap?: "none" | "round" | "square"; join?: "miter" | "round" | "bevel" } | null;
  cornerRadius?: number | [number, number, number, number];
  /** Eckenglättung 0–1 (0 entfernt sie) */
  cornerSmoothing?: number;
  clipsContent?: boolean;
  /** Kurzform für autoLayout.padding: Zahl für alle Seiten oder einzelne Seiten (nur mit Auto-Layout) */
  padding?: number | Partial<AutoLayout["padding"]>;
  paddingTop?: number; paddingRight?: number; paddingBottom?: number; paddingLeft?: number;
  /** Textinhalt (nur Textebenen) */
  text?: string;
  fontFamily?: string; fontStyle?: string; fontWeight?: number; fontSize?: number;
  lineHeight?: number | "auto";
  letterSpacing?: number;
  textAlign?: "left" | "center" | "right" | "justify";
  autoResize?: "width-and-height" | "height" | "none";
  /** Text am Ende mit „…“ kürzen, wenn er nicht in die Breite/Höhe bzw. maxLines passt; null bzw. false schaltet ab */
  truncate?: boolean;
  /** höchstens so viele Zeilen (mit truncate); null entfernt die Grenze */
  maxLines?: number | null;
  /** String-Schlüssel für Übersetzungen (nur Textebenen); null entfernt ihn */
  stringKey?: string | null;
  autoLayout?: (Partial<Omit<AutoLayout, "padding">> & { padding?: number | Partial<AutoLayout["padding"]> }) | null;
  layoutChild?: Partial<NonNullable<Node["layoutChild"]>> | null;
  /** Export-Einstellungen ersetzen; [] oder null entfernt sie */
  exportSettings?: ExportSetting[] | null;
  /** Ebene als Maske für die darüberliegenden Geschwister */
  isMask?: boolean;
  maskType?: "alpha" | "outline" | "luminance";
  /** Nur Instanzen: Variante wählen (Eigenschaft → Wert, z. B. { "Size": "L" }) */
  variant?: Record<string, string>;
  /**
   * Nur Instanzen: Komponenten-Eigenschaften nach Name oder ID – Text, Boolean oder Instance Swap
   * (Komponente als ID, Name bzw. Bibliotheks-ID oder { component, variant })
   */
  properties?: Record<string, string | boolean | SwapSpec>;
  /**
   * Nur verschachtelte Instanzen (in `layers` bzw. „Instanz;Pfad“): gegen eine andere Komponente tauschen; bei einem Set
   * bleiben passende Variantenwerte (z. B. Size, Theme) erhalten, `variant` legt sie fest
   */
  swap?: SwapSpec;
  /**
   * Nur Instanzen und Ebenen darin: Overrides zurücksetzen (wie „Änderungen zurücksetzen“ in Figma) – an einer Instanz
   * alle, an „Instanz;Pfad“ die der Ebene und darunter; gilt vor den übrigen Feldern desselben Befehls
   */
  reset?: boolean;
  /**
   * Nur Instanzen: Ebenen darin ändern (Overrides) – Schlüssel ist der Namenspfad ab der Instanz („Inhalt/Titel“)
   * oder der Override-Pfad einer Adresse; erlaubt sind die Felder in LAYER_PROPS
   */
  layers?: Record<string, OpProps>;
  /** Bild (Asset-Hash) in die Bildfüllungen setzen; ohne Bildfüllung kommt eine neue dazu */
  imageHash?: string;
  /** erzeugte Listenzeile einer Datenliste (ID der Liste); null entfernt die Markierung */
  dataRow?: string | null;
  /** Konturfarbe an eine Farbvariable binden */
  strokeVariable?: string;
  /** Schatten (Figma „Drop shadow“); null entfernt Effekte */
  shadow?: { x?: number; y?: number; blur?: number; spread?: number; color?: string } | null;
  /** Hintergrundunschärfe (Glas-Effekt) in px */
  backgroundBlur?: number;
  /** Verhalten bei Größenänderung des Elternrahmens */
  constraints?: { horizontal?: Constraint; vertical?: Constraint };
  /** Bildschirm eines Geräts (oberste Rahmen): Profil-ID wie „iphone-16“; setzt die Größe, wenn width/height fehlen; null entfernt */
  device?: (Partial<DeviceSetting> & { profile: string }) | null;
  /** Nur Instanzen: Variante je Größenklasse (compact < 600 px, regular 600–1023 px, wide ab 1024 px) als Variantenname („Form=Rail“) oder Komponenten-ID; null entfernt */
  adaptive?: Partial<Record<"compact" | "regular" | "wide", string>> | null;
  /** Oberste Rahmen: Gruppe verknüpfter Gerätefassungen (gleiche Gruppe = Texte und Bilder geteilt); null löst */
  versionGroup?: string | null;
  /** Nur bei create type vector: SVG-Pfad (`d`) in Knotenkoordinaten bzw. im Raster `pathBox` (wird auf die Größe skaliert) */
  path?: string;
  pathBox?: [number, number];
  /** Prototyp-Interaktionen; Ziele als ID oder „$ref“ (dürfen auch später im Satz angelegt werden); null entfernt */
  interactions?: OpInteraction[] | null;
  /** Startpunkt eines Ablaufs (Name); null entfernt */
  flowStart?: string | null;
  /** Oberste Rahmen: Darstellung, wenn der Rahmen als Overlay geöffnet wird (Lage, Versatz, Abdunkeln, Schließen bei Klick außerhalb); null entfernt */
  overlaySettings?: { position?: OverlayPosition; offset?: { x: number; y: number }; background?: string | null; closeOnOutside?: boolean } | null;
  /** Inhalt scrollt im Prototyp */
  scroll?: "vertical" | "horizontal" | "both" | null;
  /** Kind eines scrollenden Rahmens bleibt stehen (fixed) */
  scrollBehavior?: "fixed" | "sticky" | null;
  /**
   * Zahlenwerte an Number-Variablen binden (Wert wird übernommen): Feld → Variable (ID, „Collection/Name“ oder Name),
   * null löst. Felder wie NUMBER_FIELDS (radius, spacing, paddingTop …, width, height, strokeWeight, opacity, fontSize,
   * lineHeight, letterSpacing …), dazu Kurzformen (BIND_ALIASES): gap/itemSpacing, cornerRadius, padding (alle Seiten),
   * paddingHorizontal/paddingVertical; fontFamily/fontStyle an String-Variablen.
   */
  bindVariables?: Record<string, string | null>;
  /** Nur Text: Abschnitte (Runs) [start, end) mit eigener Schrift, Größe, Farbe, Auszeichnung oder Link */
  runs?: OpRun[];
  /** Nur Komponenten und Komponentensets: Beschreibung (`docs.description`, Figma „Description“); null oder "" entfernt sie */
  description?: string | null;
  /**
   * Variablen-Mode je Collection für diese Ebene und alles darin (Figma „explicitVariableModes“): Collection (ID oder
   * Name) → Mode (ID oder Name); null entfernt die Festlegung (die Ebene erbt wieder vom Elternteil)
   */
  modes?: Record<string, string | null>;
}

/** Abschnitt eines Textes mit eigenem Stil (Zeichenpositionen wie in JavaScript-Strings, end exklusiv) */
export interface OpRun {
  start: number; end: number;
  fontFamily?: string; fontStyle?: string; fontWeight?: number; fontSize?: number;
  lineHeight?: number | "auto"; letterSpacing?: number;
  textDecoration?: "underline" | "strikethrough"; textCase?: "upper" | "lower" | "title";
  /** URL oder node:<id> */
  link?: string;
  fill?: string; fillVariable?: string;
}

/** Kurzformen in bindVariables → Felder der Bindungen */
export const BIND_ALIASES: Record<string, NumberField[]> = {
  gap: ["spacing"], itemSpacing: ["spacing"], counterAxisSpacing: ["counterSpacing"], cornerRadius: ["radius"],
  topLeftRadius: ["radiusTopLeft"], topRightRadius: ["radiusTopRight"], bottomRightRadius: ["radiusBottomRight"], bottomLeftRadius: ["radiusBottomLeft"],
  padding: ["paddingTop", "paddingRight", "paddingBottom", "paddingLeft"], paddingHorizontal: ["paddingLeft", "paddingRight"], paddingVertical: ["paddingTop", "paddingBottom"],
  strokeWidth: ["strokeWeight"], minW: ["minWidth"], maxW: ["maxWidth"], minH: ["minHeight"], maxH: ["maxHeight"],
};

/**
 * Aktion in Befehlen: genau eines von navigate, overlay, swapOverlay, back, close, changeTo, url, setMode, scrollTo,
 * setVariable, keyboard, conditional, video, playAnimation – dazu Übergang und Zusatzfelder der Aktion.
 */
export interface OpAction {
  navigate?: NodeRef;
  overlay?: NodeRef;
  /** Overlay tauschen (das oberste offene Overlay durch dieses ersetzen) */
  swapOverlay?: NodeRef;
  /** mit overlay/swapOverlay: anderer Frame je Größenklasse (compact < 600 px, regular 600–1023 px, wide ab 1024 px) */
  overlayBySize?: Partial<Record<SizeClass, NodeRef>>;
  /** mit overlay: als Sheet von unten (Rastpunkte als Anteil der Höhe); `on` begrenzt auf Größenklassen */
  sheet?: { detents?: number[]; grabber?: boolean; dismissible?: boolean; on?: SizeClass[] };
  /** mit overlay/swapOverlay: Lage, Versatz, Abdunkeln, Schließen bei Klick außerhalb für diese Aktion (statt der des Ziel-Frames) */
  overlaySettings?: { position?: OverlayPosition; offset?: { x: number; y: number }; background?: string | null; closeOnOutside?: boolean };
  back?: boolean;
  close?: boolean;
  /** Variante wechseln: Variantenwerte ({ Status: "Aktiv" }) oder Komponenten-ID/„$ref“ */
  changeTo?: Record<string, string> | NodeRef;
  url?: string;
  /** Mode einer Collection wechseln, z. B. { collection: "Thema", mode: "Dunkel" } */
  setMode?: { collection: string; mode: string };
  /** zu einer Ebene scrollen (im scrollenden Rahmen), optional mit Abstand */
  scrollTo?: NodeRef;
  offset?: { x: number; y: number };
  /** Variable setzen: Name oder ID und Ausdruck als Text, z. B. { variable: "Zähler", value: "{Zähler} + 1" } */
  setVariable?: { variable: string; value: string };
  /** Bildschirmtastatur des Geräts */
  keyboard?: "show" | "hide" | "toggle";
  /** Wenn/Sonst: erster Zweig, dessen Bedingung (Ausdruck) zutrifft; ohne if = Sonst */
  conditional?: { if?: string; actions: OpAction[] }[];
  /** Video einer Ebene steuern */
  video?: { target: NodeRef; command: "play" | "pause" | "toggle" | "mute" | "unmute" | "toggle-mute" | "forward" | "backward" | "seek"; time?: number };
  /** Motion-Animationen einer Ebene (neu) abspielen */
  playAnimation?: NodeRef;
  /** navigate: Scrollposition beibehalten */
  preserveScroll?: boolean;
  transition?: PrototypeTransition["type"];
  direction?: PrototypeTransition["direction"];
  duration?: number;
  /** Verlauf: cubic-bezier [x1, y1, x2, y2] oder Voreinstellung (ease-out, ease-in, ease-in-out, linear, ios-default, material-…) */
  easing?: [number, number, number, number] | string;
  /** Feder statt Kurve: Voreinstellung (gentle, quick, bouncy, slow, ios-smooth, …) oder { mass, stiffness, damping } */
  spring?: string | { mass: number; stiffness: number; damping: number };
}

/**
 * Interaktion in Befehlen: Auslöser und entweder genau eine Aktion direkt am Eintrag (Kurzform) oder mehrere in
 * `actions` (werden nacheinander ausgeführt).
 */
export interface OpInteraction extends OpAction {
  trigger?: PrototypeTrigger;
  /** nach Sekunden (trigger after-delay) */
  delay?: number;
  /** Taste (trigger key), z. B. „ArrowRight“, „Shift+a“, „Mod+Enter“, „Escape“ */
  key?: string;
  actions?: OpAction[];
}

export type Op =
  /**
   * Neue Ebene. Auf oberster Ebene einer Seite ohne x/y in props (auch bei instance, clone und variants aus so
   * angelegten Komponenten): freier Platz in Zeile 1 rechts neben allem mit 100 px Abstand (canvasorder.ts), nach dem
   * Auto Layout am Ende des Satzes. Section (type section): nur auf Seiten oder in Sections; ohne width/height passt
   * sie sich am Ende des Satzes an ihre Kinder an (rechts/unten 40 px Rand), sonst wächst sie nicht mit.
   */
  | { op: "create"; ref?: string; type: "frame" | "component" | "rectangle" | "ellipse" | "text" | "vector" | "spec" | "section"; parent: NodeRef; index?: number; slot?: string; props?: OpProps; justification?: string }
  /**
   * Kinder einer Seite bzw. eines Containers in der Ebenenliste sortieren (nur Reihenfolge, nicht die Lage): nach Lage
   * (Zeilen von oben nach unten, darin links nach rechts) oder Name. asc = das erste Element steht oben in der Ebenenliste
   * (vorderste Ebene, im Modell zuletzt). Nicht in Auto-Layout-Rahmen (dort ist die Reihenfolge das Layout).
   */
  | { op: "sort"; parent: NodeRef; by: "position" | "name"; direction?: "asc" | "desc" }
  /** neue Seite (ref für spätere Befehle) */
  | { op: "page"; ref?: string; name: string; background?: string }
  /**
   * Variablen anlegen oder ändern: Collection (Name; fehlt = neu) mit Modes, Variablen nach Name mit Typ und Werten
   * je Mode (Farben als Hex); `breakpoints` macht die Collection zur Breite-Collection (Mindestbreite je Mode).
   */
  | { op: "variables"; collection: string; modes?: string[]; breakpoints?: Record<string, number>; variables?: Record<string, OpVariable>; delete?: boolean }
  /** Seite umbenennen, Hintergrund setzen (null entfernt) oder umsortieren (index unter den Seiten) */
  | { op: "updatePage"; id: NodeRef; name?: string; background?: string | null; index?: number }
  /** Seite löschen: confirmName = genauer Seitenname; nie die letzte Seite; interne Seiten und Komponenten, die außerhalb benutzt werden, nur mit force */
  | { op: "deletePage"; id: NodeRef; confirmName: string; force?: boolean }
  /** Komponenten-Eigenschaft ändern (Name oder ID): umbenennen, Standardwert, bevorzugte Komponenten, Beschreibung */
  | { op: "updateProperty"; component: NodeRef; name: string; newName?: string; default?: string | boolean | SwapSpec; preferred?: SwapSpec[] | null; description?: string | null }
  /** Komponenten-Eigenschaft löschen: Bindungen in der Komponente und Werte an Instanzen fallen weg */
  | { op: "deleteProperty"; component: NodeRef; name: string }
  /** Farb-, Text- oder Effektstil anlegen bzw. (gleicher Name und Typ) ändern – aus einer Ebene (from) oder aus Werten; delete löscht einen unbenutzten */
  | { op: "style"; type: "paint" | "text" | "effect"; name: string; from?: NodeRef; color?: string; text?: OpTextStyle; description?: string | null; delete?: boolean }
  /** Rahmen zur Komponente machen */
  | { op: "component"; id: NodeRef; justification?: string }
  /** Komponenten-Eigenschaft anlegen (am Set, wenn die Komponente eine Variante ist) und an eine Ebene darin binden */
  | { op: "property"; component: NodeRef; name: string; type: "text" | "boolean" | "instance-swap" | "slot"; default?: string | boolean | SwapSpec; bind?: NodeRef; preferred?: SwapSpec[] }
  /** Komponenten als Varianten zu einem Set kombinieren (Namen wie „Status=Offen“) */
  | { op: "variants"; ref?: string; ids: NodeRef[]; name?: string; justification?: string }
  | { op: "update"; id: NodeRef; props: OpProps }
  /** Instanz einer Komponente (ID oder Name; beim Set die Variante über `props.variant`) */
  | { op: "instance"; ref?: string; component: string; parent: NodeRef; index?: number; slot?: string; props?: OpProps }
  /** Ebene samt Inhalt kopieren; Kopien der Kinder heißen `$<ref>/<alte ID>` */
  | { op: "clone"; ref?: string; id: NodeRef; parent?: NodeRef; index?: number; slot?: string; props?: OpProps }
  | { op: "move"; id: NodeRef; parent: NodeRef; index?: number; slot?: string }
  | { op: "delete"; id: NodeRef };

export interface OpTextStyle { fontFamily: string; fontStyle?: string; fontWeight?: number; fontSize: number; lineHeight?: number | "auto"; letterSpacing?: number }

export interface OpVariable {
  /** Alias auf eine andere Variable (ID, „Collection/Name“ oder Name) für alle Modes */
  alias?: string;
  /** Alias je Mode (Name) */
  aliases?: Record<string, string>;
  /** Wo die Variable angeboten wird (Figma-Scopes wie ALL_SCOPES, GAP, CORNER_RADIUS, ALL_FILLS …); [] = nirgends */
  scopes?: string[];
  /** Name im Code je Plattform; null oder "" entfernt */
  codeSyntax?: Partial<Record<"WEB" | "ANDROID" | "iOS", string | null>>;
  /** neuer Name (Schlüssel bleibt der alte Name) */
  rename?: string;
  /** Variable löschen (nur, wenn nichts sie verwendet) */
  delete?: boolean;
  type?: Variable["type"];
  /** gleicher Wert für alle Modes */
  value?: string | number | boolean;
  /** Wert je Mode (Name) */
  values?: Record<string, string | number | boolean>;
  description?: string;
}

/** Textsatz durch den Aufrufer: liefert Größe, Glyphen und neue Pfade */
export type TextLayouter = (node: Node) => { size: Node["size"]; derived: NonNullable<Node["derived"]>["text"]; paths: Record<string, string> } | undefined;

export interface OpPlan {
  /** neue Knoten (vollständig) */
  created: Node[];
  /** Änderungen an bestehenden Knoten (inkl. Auto-Layout-Folgen) */
  updated: Record<NodeId, Partial<Node>>;
  deleted: NodeId[];
  paths: Record<string, string>;
  /** `ref` → neue Knoten-ID */
  refs: Record<string, NodeId>;
  /** betroffene Knoten (inkl. Auto-Layout-Folgen) */
  touched: NodeId[];
  /** von Befehlen direkt geänderte oder verschobene bestehende Knoten (für die Hervorhebung) */
  direct: NodeId[];
  /** neue oder geänderte Variablen und Collections (fehlt = keine) */
  variables?: Record<string, Variable>;
  variableCollections?: Record<string, VariableCollection>;
  /** gelöschte Variablen (IDs) */
  removedVariables?: string[];
  /** gelöschte (leere) Collections (IDs) */
  removedCollections?: string[];
  /** neue oder geänderte Stile */
  styles?: Record<string, Style>;
  /** gelöschte Stile (IDs) */
  removedStyles?: string[];
  /** Hinweise zu Befehlen, die angewendet werden, aber nichts bewirken (z. B. Eigenschaft ohne gebundene Ebene) */
  warnings?: string[];
}

export class OpError extends Error {
  constructor(readonly index: number, message: string) { super(`Befehl ${index + 1}: ${message}`); }
}

/** Ziel eines Instanztauschs: Komponente (ID, Name, Bibliotheks-ID) oder Set mit gewünschter Variante */
export type SwapSpec = string | { component: string; variant?: Record<string, string> };

/**
 * Tausch-Ziel fehlt in der Datei (bzw. die Variante eines teilweise übernommenen Sets): Der Server kann es aus
 * eingebundenen Bibliotheken übernehmen und den Satz erneut planen.
 */
export class MissingComponentError extends OpError {
  constructor(index: number, readonly components: { key: string; variant?: Record<string, string> }[], message: string) { super(index, message); }
}

const CONTAINERS = new Set<Node["type"]>(["frame", "component", "section", "page", "component-set"]);

const TRANSITIONS = new Set(["instant", "dissolve", "smart-animate", "move-in", "move-out", "push", "slide-in", "slide-out"]);
const PROTO_TRIGGERS = new Set<string>(["click", "hover", "press", "mouse-enter", "mouse-leave", "after-delay", "drag", "key", "swipe-left", "swipe-right", "swipe-up", "swipe-down", "long-press", "pull-to-refresh"]);
/** Verläufe nach Namen (wie set_interactions) */
const OP_EASINGS: Record<string, readonly number[]> = { "ease-out": [0, 0, 0.58, 1], "ease-in": [0.42, 0, 1, 1], "ease-in-out": [0.42, 0, 0.58, 1], linear: [0, 0, 1, 1], ...EASING_PRESETS };

export function parseColor(hex: string): Color | undefined {
  const m = /^#?([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(hex.trim());
  if (!m) return undefined;
  const v = parseInt(m[1]!, 16);
  return { r: ((v >> 16) & 255) / 255, g: ((v >> 8) & 255) / 255, b: (v & 255) / 255, a: m[2] ? parseInt(m[2], 16) / 255 : 1 };
}
const solid = (color: Color): Extract<Paint, { type: "solid" }> => ({ type: "solid", color: { ...color, a: 1 }, opacity: color.a, visible: true, blendMode: "normal" });

const normName = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

/** Komponente oder Set über ID, vollen Namen oder letzten Namensteil finden (lokale zuerst, ohne versteckte) */
export function findComponent(doc: MoqliDocument, key: string): Node | undefined {
  const isComp = (n: Node | undefined): n is Node => !!n && (n.type === "component" || n.type === "component-set");
  const byId = doc.nodes[key];
  if (isComp(byId)) return byId;
  // ID einer Bibliothekskomponente, mit oder ohne Präfix der Kopie („Lbcccab3e~21:7950“ bzw. „21:7950“, wie get_node und
  // list_components sie nennen): übernommene Kopie über ihre ID oder ihren Bibliotheksschlüssel – auch Varianten und
  // Komponenten aus Figma, deren Schlüssel ein Figma-Hash ist
  const plain = stripLibraryPrefix(key);
  const comps = Object.values(doc.nodes).filter(isComp);
  // Gleichstand (mehrere passende Komponenten): kleinste ID – unabhängig von der Reihenfolge der Knoten im Dokument, die
  // je nach Quelle (ganzes Dokument, Seitenpaket, Katalog) verschieden ist (docs/19, Strang V)
  const idOrder = (a: Node, b: Node) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  // übernommene Kopie: „L<Bibliothek>~<ID>“ (Varianten tragen kein eigenes library-Feld) oder Schlüssel „<Bibliothek>:<ID>“
  const byKey = comps.filter((n) => (n.id !== plain && stripLibraryPrefix(n.id) === plain) || n.library?.key.endsWith(`:${plain}`)).sort(idOrder)[0];
  if (byKey) return byKey;
  const all = Object.values(doc.nodes).filter((n) => (n.type === "component-set" || (n.type === "component" && doc.nodes[n.parentId ?? ""]?.type !== "component-set")));
  const k = normName(key);
  const rank = (n: Node) => (n.library ? 1 : 0) + (n.name.startsWith("_") || n.name.startsWith(".") ? 2 : 0);
  const pick = (list: Node[]) => list.sort((a, b) => rank(a) - rank(b) || idOrder(a, b))[0];
  const bare = (x: string) => normName(x).replace(/^[._]+/, "");
  return pick(all.filter((n) => normName(n.name) === k)) ?? pick(all.filter((n) => normName(n.name.split("/").at(-1)!) === k))
    // versteckte Sets („.Search“, „_Icon“) auch ohne Präfix
    ?? pick(all.filter((n) => bare(n.name) === bare(key) || bare(n.name.split("/").at(-1)!) === bare(key)));
}

/**
 * `findComponent` für viele Schlüssel über dasselbe Dokument (z. B. alle Zeichenketten eines Änderungssatzes gegen den
 * Komponentenkatalog): baut die Verzeichnisse einmal (ID, Bibliotheksschlüssel, Namen) statt je Schlüssel über alle
 * Knoten zu laufen. Liefert dieselbe Komponente wie `findComponent` (auch bei Gleichstand: Rang, dann kleinste ID).
 */
export function componentFinder(doc: MoqliDocument): (key: string) => Node | undefined {
  const isComp = (n: Node | undefined): n is Node => !!n && (n.type === "component" || n.type === "component-set");
  const idOrder = (a: Node, b: Node) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const rank = (n: Node) => (n.library ? 1 : 0) + (n.name.startsWith("_") || n.name.startsWith(".") ? 2 : 0);
  const bare = (x: string) => normName(x).replace(/^[._]+/, "");
  const add = (m: Map<string, Node[]>, k: string, n: Node) => { const l = m.get(k); if (!l) m.set(k, [n]); else if (l.at(-1) !== n) l.push(n); };
  /** ohne Präfix der Kopie → Komponenten (für „ID ohne Präfix“) */
  const byPlain = new Map<string, Node[]>();
  /** jedes Ende des Bibliotheksschlüssels nach einem Doppelpunkt → Komponenten */
  const byLibSuffix = new Map<string, Node[]>();
  const byName = new Map<string, Node[]>(), byLast = new Map<string, Node[]>(), byBare = new Map<string, Node[]>();
  for (const n of Object.values(doc.nodes)) {
    if (!isComp(n)) continue;
    add(byPlain, stripLibraryPrefix(n.id), n);
    const lk = n.library?.key;
    if (lk) for (let i = lk.indexOf(":"); i >= 0; i = lk.indexOf(":", i + 1)) add(byLibSuffix, lk.slice(i + 1), n);
    if (n.type === "component" && doc.nodes[n.parentId ?? ""]?.type === "component-set") continue;
    const last = n.name.split("/").at(-1)!;
    add(byName, normName(n.name), n);
    add(byLast, normName(last), n);
    add(byBare, bare(n.name), n);
    add(byBare, bare(last), n);
  }
  const pick = (list: Node[] | undefined) => (list?.length ? [...list].sort((a, b) => rank(a) - rank(b) || idOrder(a, b))[0] : undefined);
  return (key: string) => {
    const byId = doc.nodes[key];
    if (isComp(byId)) return byId;
    const plain = stripLibraryPrefix(key);
    const keyed = [...(byPlain.get(plain) ?? []).filter((n) => n.id !== plain), ...(byLibSuffix.get(plain) ?? [])];
    if (keyed.length) return keyed.sort(idOrder)[0];
    return pick(byName.get(normName(key))) ?? pick(byLast.get(normName(key))) ?? pick(byBare.get(bare(key)));
  };
}

/** Variante eines Sets, die möglichst viele der gewünschten Werte hat (Groß-/Kleinschreibung egal) */
function pickVariant(doc: MoqliDocument, set: Node, want: Record<string, string> | undefined, children: Map<NodeId, Node[]>): Node | undefined {
  const variants = childrenOf(doc, set.id, children).filter((c) => c.type === "component");
  // Gleichstand (oder ohne Angabe): die Variante, die der Standardvariante (oben links) am nächsten ist
  const def = defaultVariantOf(doc, set.id, children);
  const defProps = def ? parseVariantName(def.name) : {};
  let best: { n: Node; score: number; near: number } | undefined;
  for (const v of variants) {
    const props = parseVariantName(v.name);
    const lower = new Map(Object.entries(props).map(([k, x]) => [normName(k), normName(x)]));
    const score = Object.entries(want ?? {}).filter(([k, x]) => lower.get(normName(k)) === normName(x)).length;
    const near = v === def ? Infinity : Object.entries(defProps).filter(([k, x]) => props[k] === x).length;
    if (!best || score > best.score || (score === best.score && near > best.near)) best = { n: v, score, near };
  }
  return best?.n;
}

/**
 * Schriften, die beim Durchrechnen der Befehle gebraucht werden könnten: Texte in Komponenten, von denen Instanzen
 * entstehen oder deren Eigenschaften sich ändern, und bestehende Texte, die geändert werden (auch über `$ref/<ID>`).
 */
export function opFonts(doc: MoqliDocument, ops: Op[]): { family: string; style: string; weight?: number }[] {
  const out = new Map<string, { family: string; style: string; weight?: number }>();
  const add = (t: Node["text"]) => {
    if (!t) return;
    for (const st of [t.style, ...(t.runs ?? []).map((r) => r.style)]) if (st?.fontFamily) out.set(`${st.fontFamily}|${st.fontStyle ?? "Regular"}|${st.fontWeight ?? ""}`, { family: st.fontFamily, style: st.fontStyle ?? "Regular", ...(st.fontWeight ? { weight: st.fontWeight } : {}) });
  };
  const roots = new Set<NodeId>();
  for (const op of ops) {
    if (op.op === "instance") { const c = findComponent(doc, op.component); if (c) roots.add(c.id); }
    if (op.op === "property" && op.bind && !op.bind.startsWith("$")) add(doc.nodes[op.bind]?.text);
    if ((op.op === "update" || op.op === "create") && op.props?.runs) for (const r of op.props.runs) if (r.fontFamily) out.set(`${r.fontFamily}|${r.fontStyle ?? "Regular"}|${r.fontWeight ?? ""}`, { family: r.fontFamily, style: r.fontStyle ?? "Regular", ...(r.fontWeight ? { weight: r.fontWeight } : {}) });
    if (op.op === "style" && op.text?.fontFamily) out.set(`${op.text.fontFamily}|${op.text.fontStyle ?? "Regular"}|${op.text.fontWeight ?? ""}`, { family: op.text.fontFamily, style: op.text.fontStyle ?? "Regular", ...(op.text.fontWeight ? { weight: op.text.fontWeight } : {}) });
    if (op.op === "update") {
      const id = op.id.startsWith("$") ? op.id.split("/").slice(1).join("/") : op.id;
      const n = doc.nodes[id];
      add(n?.text);
      if (n?.type === "instance" && n.component && (op.props.properties || op.props.variant)) { const c = doc.nodes[n.component.componentId]; roots.add(c?.parentId && doc.nodes[c.parentId]?.type === "component-set" ? c.parentId : n.component.componentId); }
    }
  }
  if (roots.size) {
    for (const n of Object.values(doc.nodes)) {
      if (!n.text) continue;
      for (let p: Node | undefined = n, k = 0; p && k < 200; p = p.parentId ? doc.nodes[p.parentId] : undefined, k++) if (roots.has(p.id)) { add(n.text); break; }
    }
  }
  return [...out.values()];
}

/** Variable über ID, „Collection/Name“ oder eindeutigen Namen finden */
export function findVariable(doc: MoqliDocument, key: string) {
  if (doc.variables[key]) return doc.variables[key];
  const all = Object.values(doc.variables);
  const full = all.filter((v) => `${doc.variableCollections[v.collectionId]?.name ?? ""}/${v.name}` === key);
  if (full.length === 1) return full[0];
  const byName = all.filter((v) => v.name === key);
  return byName.length === 1 ? byName[0] : undefined;
}

/**
 * Farbvariable für fillVariable/strokeVariable oder ein Befehlsfehler, der sagt, warum nicht: unbekannt, kein Farbwert
 * oder mehrdeutig (gleicher Name in mehreren Collections, etwa lokal und aus einer Bibliothek) – dann mit den IDs.
 */
export function colorVariableOrError(doc: MoqliDocument, key: string): { variable: Variable } | { error: string } {
  const v = findVariable(doc, key);
  if (v) return v.type === "color" ? { variable: v } : { error: `Variable ${key} ist keine Farbvariable (${v.type})` };
  const colName = (x: Variable) => doc.variableCollections[x.collectionId]?.name ?? "";
  const hits = Object.values(doc.variables).filter((x) => x.name === key || `${colName(x)}/${x.name}` === key);
  if (hits.length > 1) {
    const list = hits.slice(0, 5).map((x) => `${colName(x)}/${x.name} = ${x.id}`).join(", ");
    return { error: `Farbvariable ${key} ist mehrdeutig (${hits.length} Treffer: ${list}${hits.length > 5 ? ", …" : ""}) – bitte die ID angeben` };
  }
  return { error: `Farbvariable ${key} nicht gefunden` };
}

export function planOps(doc: MoqliDocument, ops: Op[], opts: { newId(): NodeId; layoutText?: TextLayouter }): OpPlan {
  // Arbeitsstand: Änderungen werden auf eine flache Kopie gelegt, damit spätere Befehle sie sehen
  const nodes: Record<NodeId, Node> = { ...doc.nodes };
  const vars: Record<string, Variable> = { ...doc.variables };
  const cols: Record<string, VariableCollection> = { ...doc.variableCollections };
  const styles: Record<string, Style> = { ...(doc.styles ?? {}) };
  const work: MoqliDocument = { ...doc, nodes, variables: vars, variableCollections: cols, styles };
  const newVars: Record<string, Variable> = {};
  const newCols: Record<string, VariableCollection> = {};
  const removedVars = new Set<string>();
  const removedCols = new Set<string>();
  const newStyles: Record<string, Style> = {};
  const removedStyles = new Set<string>();
  /** Interaktionen werden am Ende aufgelöst (Ziele dürfen später im Satz entstehen) */
  const links: { i: number; id: NodeId; list: OpInteraction[]; /** Ebene in der Instanz `id` (Prototyp-Override) */ path?: string[] }[] = [];
  let index = buildChildIndex(work);
  /** Stand vor dem Satz (für neue Überlappungen auf oberster Ebene; refreshIndex ersetzt Listen, ändert sie nicht) */
  const index0 = index;
  /** neu auf oberster Ebene angelegt, ohne x/y: am Ende auf freien Platz */
  const autoPlace = new Set<NodeId>();
  /** sort-Befehle des Satzes: nach der Platzwahl am Ende noch einmal anwenden (die Lage steht erst dann fest) */
  const sorts: { parent: NodeId; by: "position" | "name"; direction: "asc" | "desc" }[] = [];
  const placed = new Set<NodeId>();
  /** Befehl, mit dem eine Ebene im Satz entstand: freier Platz zählt nur, was bis dahin da war (wie in Befehlsreihenfolge) */
  const bornAt = new Map<NodeId, number>();
  /** neue Sections ohne width/height: am Ende an die Kinder anpassen */
  const fitSections = new Set<NodeId>();
  const noXY = (p: OpProps | undefined) => p?.x === undefined && p?.y === undefined;
  /**
   * Kindindex nachführen statt je Befehl neu zu bauen (bei großen Dateien je Aufbau zig Millisekunden): geänderte
   * Knoten mit ihrem Elternknoten zum Zeitpunkt des letzten Stands; nur deren alte und neue Elternlisten werden neu
   * sortiert. Gleiche Positionen unter Geschwistern ordnet nur der volle Aufbau wie bisher – dann dieser.
   */
  const dirty = new Map<NodeId, NodeId | null | undefined>();
  const mark = (id: NodeId) => { if (!dirty.has(id)) dirty.set(id, nodes[id]?.parentId); };
  const refreshIndex = (): Map<NodeId, Node[]> => {
    if (!dirty.size) return index;
    const full = () => { dirty.clear(); return buildChildIndex(work); };
    if (dirty.size > 2000) return full();
    const parents = new Set<NodeId>();
    for (const [id, old] of dirty) {
      if (old) parents.add(old);
      const now = nodes[id]?.parentId;
      if (now) parents.add(now);
    }
    const next = new Map(index);
    for (const p of parents) {
      const list = (index.get(p) ?? []).filter((n) => !dirty.has(n.id));
      for (const id of dirty.keys()) { const n = nodes[id]; if (n && n.parentId === p) list.push(n); }
      list.sort((a, b) => (a.position < b.position ? -1 : a.position > b.position ? 1 : 0));
      for (let k = 1; k < list.length; k++) if (list[k - 1]!.position === list[k]!.position) return full();
      if (list.length) next.set(p, list); else next.delete(p);
    }
    dirty.clear();
    return next;
  };
  const created = new Map<NodeId, Node>();
  const updated: Record<NodeId, Partial<Node>> = {};
  const warnings: string[] = [];
  /**
   * Ist die Eigenschaft in der Komponente an eine Ebene gebunden (Text, Sichtbarkeit, Tausch)? Sonst bleibt ein gesetzter
   * Wert ohne Wirkung (z. B. Designsystem „Tree item“: „Primary text“ ohne Bindung an den Titel) – das wird gemeldet.
   */
  const warnUnbound = (i: number, componentId: NodeId, d: ComponentPropDef, where: string) => {
    if (d.type === "slot") return;
    const comp = nodes[componentId];
    if (!comp) return;
    const ids = new Set([d.id, ...(comp.componentProps ?? []).filter((x) => x.name === d.name).map((x) => x.id)]);
    const stack = [...childrenOf(work, componentId, index)];
    while (stack.length) {
      const k = stack.pop()!;
      if (k.propRefs && Object.values(k.propRefs).some((v) => v !== undefined && ids.has(v))) return;
      stack.push(...childrenOf(work, k.id, index));
    }
    const msg = `Befehl ${i + 1}: Eigenschaft „${d.name}“ an ${where} ist in der Komponente an keine Ebene gebunden und bewirkt nichts – Ebenen stattdessen über „Instanz;Pfad“ ändern`;
    if (!warnings.includes(msg)) warnings.push(msg);
  };
  const deleted = new Set<NodeId>();
  const paths: Record<string, string> = {};
  const refs: Record<string, NodeId> = {};
  const touched = new Set<NodeId>();
  const direct = new Set<NodeId>();

  const resolve = (i: number, r: NodeRef): NodeId => {
    // „$kopie/$ref“: Kopie einer Ebene, die im selben Satz mit ref angelegt wurde
    const nested = /^\$([^/]+)\/\$(.+)$/.exec(r);
    const id = nested ? refs[`${nested[1]}/${refs[nested[2]!] ?? ""}`] : r.startsWith("$") ? refs[r.slice(1)] : r;
    if (!id) throw new OpError(i, `Verweis ${r} ist unbekannt (ref zuerst mit create anlegen)`);
    if (!nodes[id] || deleted.has(id)) throw new OpError(i, `Ebene ${r} nicht gefunden`);
    return id;
  };
  const put = (id: NodeId, patch: Partial<Node>) => {
    mark(id);
    nodes[id] = { ...nodes[id]!, ...patch };
    if (created.has(id)) created.set(id, nodes[id]!);
    else updated[id] = { ...updated[id], ...patch };
    touched.add(id);
  };
  const positionAt = (parent: NodeId, at: number | undefined, self?: NodeId) => {
    const list = childrenOf(work, parent, index).filter((k) => k.id !== self && !deleted.has(k.id));
    const i = at === undefined || at < 0 || at > list.length ? list.length : at;
    return between(list[i - 1]?.position ?? null, list[i]?.position ?? null);
  };
  /** Slot einer Instanz (Name oder ID der Eigenschaft) als Ziel von create, instance, clone und move; merkt ihn zum Neulegen vor */
  const slots = new Set<string>();
  const slotTarget = (i: number, parent: NodeId, slot: string | undefined, sub = ""): { slotOf?: string; auto: boolean } => {
    if (slot === undefined) {
      if (!CONTAINERS.has(nodes[parent]!.type)) throw new OpError(i, `${nodes[parent]!.name} (${nodes[parent]!.type}) kann keine Ebenen aufnehmen${nodes[parent]!.type === "instance" && slotDefs(work, parent).length ? ` – Inhalt gehört in einen Slot (slot: ${slotDefs(work, parent).map((d) => `„${d.name}“`).join(", ")})` : ""}`);
      return { auto: !!nodes[parent]!.autoLayout };
    }
    if (nodes[parent]!.type !== "instance") throw new OpError(i, `slot nur mit einer Instanz als parent (${nodes[parent]!.name} ist ${nodes[parent]!.type})`);
    // Slot einer inneren Instanz: Pfad aus der Adresse („instanz;pfad“) oder „pfad|slot“
    const key = parseSlotKey(slot);
    const path = [sub, key.path].filter(Boolean).join("/");
    const defs = slotDefsAt(work, parent, path, index);
    if (path && !defs.length && !findByAddress(work, `${parent};${path}`, index)) throw new OpError(i, `Ebene ${parent};${path} nicht gefunden`);
    const d = defs.find((x) => x.id === key.propId) ?? defs.find((x) => normName(x.name) === normName(key.propId));
    const where = path ? `${nodes[parent]!.name};${path}` : nodes[parent]!.name;
    if (!d) throw new OpError(i, `Slot ${key.propId} gibt es an ${where} nicht (vorhanden: ${defs.map((x) => x.name).join(", ") || "keine"})`);
    const slotOf = path ? `${path}|${d.id}` : d.id;
    slots.add(`${parent}\u0000${slotOf}`);
    return { slotOf, auto: !!findSlotFrame(work, parent, slotOf, index)?.node.autoLayout };
  };
  /** Ziel für create, instance, clone und move: Knoten oder – mit slot – Adresse einer inneren Instanz („instanz;pfad“) */
  const parentRef = (i: number, r: NodeRef, slot: string | undefined): [NodeId, string] => {
    const cut = r.indexOf(";");
    if (cut < 0) return [resolve(i, r), ""];
    if (slot === undefined) throw new OpError(i, `${r} liegt in einer Instanz: Inhalt nur in einen Slot (slot angeben)`);
    return [resolve(i, r.slice(0, cut)), r.slice(cut + 1)];
  };
  const insideComponentOrInstance = (id: NodeId | null | undefined) => { for (let n = id ? nodes[id] : undefined; n; n = n.parentId ? nodes[n.parentId] : undefined) if (n.type === "component" || n.type === "component-set" || n.type === "instance") return true; return false; };
  /**
   * Komponente für einen Tausch: bei einem Set die Variante mit den gewünschten Werten; ohne Angabe bleiben Werte der
   * bisherigen Komponente erhalten, soweit das Set sie hat (Platzhalter „Size=24, Theme=Filled“ → Lupe in Filled)
   */
  const swapTarget = (i: number, spec: SwapSpec, current?: NodeId): Node => {
    const key = typeof spec === "string" ? spec : spec.component;
    const want = typeof spec === "string" ? undefined : spec.variant;
    const missing = () => new MissingComponentError(i, [{ key, ...(want ? { variant: want } : {}) }], `Komponente ${key} nicht gefunden`);
    if (!key) throw new OpError(i, "Tausch ohne Komponente");
    const target = key.startsWith("$") ? nodes[resolve(i, key)] : findComponent(work, key);
    if (!target) throw missing();
    if (target.type !== "component" && target.type !== "component-set") throw new OpError(i, `${target.name} ist keine Komponente`);
    const set = target.type === "component-set" ? target : undefined;
    if (!set) {
      if (want && Object.keys(want).length) throw new OpError(i, `${target.name} hat keine Varianten`);
      return target;
    }
    const cur = current ? nodes[current] : undefined;
    const carry = cur && cur.parentId && nodes[cur.parentId]?.type === "component-set" ? parseVariantName(cur.name) : {};
    const names = new Set(childrenOf(work, set.id, index).filter((c) => c.type === "component").flatMap((c) => Object.keys(parseVariantName(c.name)).map(normName)));
    const kept = Object.fromEntries(Object.entries(carry).filter(([k]) => names.has(normName(k))));
    const merged = { ...kept, ...(want ?? {}) };
    const matches = (v: Node, w: Record<string, string>) => {
      const props = new Map(Object.entries(parseVariantName(v.name)).map(([k, x]) => [normName(k), normName(x)]));
      return Object.entries(w).every(([k, x]) => props.get(normName(k)) === normName(x));
    };
    let v = pickVariant(work, set, merged, index);
    if (v && want && !matches(v, want)) v = pickVariant(work, set, want, index);
    // Variante nur in der Bibliothek (Teil-Übernahme): nachholen lassen
    if (!v || !matches(v, merged)) {
      const lib = missingVariant(work, set.id, merged);
      if (lib) throw new MissingComponentError(i, [{ key: set.id, variant: merged }], `Variante ${Object.entries(merged).map(([k, x]) => `${k}=${x}`).join(", ")} von ${set.name} ist noch nicht übernommen`);
    }
    if (!v) throw new OpError(i, `${set.name} enthält keine Varianten`);
    if (want && !matches(v, want)) {
      const bad = Object.entries(want).filter(([k, x]) => !matches(v!, { [k]: x }));
      throw new OpError(i, `Variante ${bad.map(([k, x]) => `${k}=${x}`).join(", ")} gibt es in ${set.name} nicht`);
    }
    return v;
  };
  /** Wert einer Komponenten-Eigenschaft prüfen; Instance Swap: Komponente auflösen (Werte der bisherigen Variante bleiben) */
  const propValue = (i: number, d: ComponentPropDef, value: string | boolean | SwapSpec, before: ComponentPropValue | undefined): string | boolean => {
    if (d.type === "boolean") { if (typeof value !== "boolean") throw new OpError(i, `${d.name} erwartet true oder false`); return value; }
    if (d.type === "text") { if (typeof value !== "string") throw new OpError(i, `${d.name} erwartet einen Text`); return value; }
    if (d.type === "instance-swap") {
      if (typeof value === "boolean" || (typeof value === "object" && (value === null || typeof value.component !== "string"))) throw new OpError(i, `${d.name} erwartet eine Komponente (ID, Name oder { component, variant })`);
      const cur = typeof before === "string" && nodes[before] ? before : typeof d.default === "string" ? d.default : undefined;
      return swapTarget(i, value, cur).id;
    }
    throw new OpError(i, `${d.name} (${d.type}) lässt sich so nicht setzen`);
  };
  const isAncestor = (a: NodeId, b: NodeId) => { for (let n: Node | undefined = nodes[b]; n; n = n.parentId ? nodes[n.parentId] : undefined) if (n.id === a) return true; return false; };

  const apply = (i: number, n: Node, p: OpProps): Partial<Node> => {
    const unknown = Object.keys(p).filter((k) => !OP_PROP_KEYS.has(k));
    if (unknown.length) throw new OpError(i, `Unbekannte Eigenschaft ${unknown.join(", ")} an ${n.name} (Innenabstand z. B. über padding oder autoLayout.padding)`);
    if (PADDING_PROPS.some((k) => p[k] !== undefined)) {
      // Kurzformen in autoLayout.padding übernehmen (Einzelwerte gehen vor dem Sammelwert)
      const { padding, paddingTop, paddingRight, paddingBottom, paddingLeft, ...others } = p;
      if (p.autoLayout === null || (!n.autoLayout && !p.autoLayout)) throw new OpError(i, `Innenabstand nur mit Auto-Layout (${n.name} hat keins – autoLayout mitgeben)`);
      for (const [k, v] of Object.entries({ padding, paddingTop, paddingRight, paddingBottom, paddingLeft })) {
        if (v === undefined) continue;
        const ok = (x: unknown) => typeof x === "number" && Number.isFinite(x) && x >= 0;
        if (k === "padding" && typeof v === "object" && v !== null ? !Object.values(v).every(ok) : !ok(v)) throw new OpError(i, `${k} erwartet eine Zahl ab 0`);
      }
      const base = p.autoLayout?.padding;
      const pad: Partial<AutoLayout["padding"]> = typeof base === "number" ? { top: base, right: base, bottom: base, left: base } : { ...base };
      if (typeof padding === "number") Object.assign(pad, { top: padding, right: padding, bottom: padding, left: padding });
      else if (padding) Object.assign(pad, padding);
      if (paddingTop !== undefined) pad.top = paddingTop;
      if (paddingRight !== undefined) pad.right = paddingRight;
      if (paddingBottom !== undefined) pad.bottom = paddingBottom;
      if (paddingLeft !== undefined) pad.left = paddingLeft;
      p = { ...others, autoLayout: { ...p.autoLayout, padding: pad } };
    }
    const out: Partial<Node> = {};
    const t = n.transform;
    if (p.name !== undefined) out.name = p.name;
    if (p.markdown !== undefined) {
      if (n.type !== "spec") throw new OpError(i, `markdown nur an Spec-Ebenen (${n.name} ist ${n.type})`);
      if (typeof p.markdown !== "string" || p.markdown.length > SPEC_MAX_LENGTH) throw new OpError(i, `markdown erwartet Text bis ${SPEC_MAX_LENGTH} Zeichen`);
      out.spec = { markdown: p.markdown };
      // Name folgt der ersten Überschrift, solange er nicht eigens gesetzt wurde
      if (p.name === undefined && (n.name === "Spec" || n.name === specTitle(n.spec?.markdown ?? ""))) out.name = specTitle(p.markdown) ?? n.name;
    }
    if (p.x !== undefined || p.y !== undefined) out.transform = [t[0], t[1], t[2], t[3], p.x ?? t[4], p.y ?? t[5]];
    if (p.width !== undefined || p.height !== undefined) {
      if ((p.width ?? 1) <= 0 || (p.height ?? 1) <= 0) throw new OpError(i, "Breite und Höhe müssen größer als 0 sein");
      out.size = { x: p.width ?? n.size.x, y: p.height ?? n.size.y };
    }
    if (p.rotation !== undefined) {
      // Drehung um den Mittelpunkt (Grad, gegen den Uhrzeigersinn wie in Figma)
      const size = out.size ?? n.size, base = out.transform ?? t;
      const cx = base[0] * size.x / 2 + base[2] * size.y / 2 + base[4], cy = base[1] * size.x / 2 + base[3] * size.y / 2 + base[5];
      const r = (-p.rotation * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
      out.transform = [c, s, -s, c, cx - (c * size.x / 2 - s * size.y / 2), cy - (s * size.x / 2 + c * size.y / 2)];
    }
    if (p.opacity !== undefined) out.opacity = Math.max(0, Math.min(1, p.opacity));
    if (p.visible !== undefined) out.visible = p.visible;
    if (p.locked !== undefined) out.locked = p.locked;
    if (p.clipsContent !== undefined) out.clipsContent = p.clipsContent;
    if (p.isMask !== undefined) out.isMask = p.isMask;
    if (p.maskType !== undefined) out.maskType = p.maskType === "alpha" ? undefined : p.maskType;
    if (p.exportSettings !== undefined) out.exportSettings = p.exportSettings?.length ? p.exportSettings : undefined;
    if (p.fill !== undefined) {
      if (p.fill === null) out.fills = [];
      else { const c = parseColor(p.fill); if (!c) throw new OpError(i, `Farbe ${p.fill} ist kein Hex-Wert`); out.fills = [solid(c)]; }
    }
    if (p.fillVariable !== undefined) {
      const found = colorVariableOrError(work, p.fillVariable);
      if ("error" in found) throw new OpError(i, found.error);
      const v = found.variable;
      const c = resolveVariableColor(work, v.id, defaultModes(work)) ?? { r: 0, g: 0, b: 0, a: 1 };
      out.fills = [{ ...solid(c), variable: { variableId: v.id } }];
    }
    if (p.stroke !== undefined) {
      if (p.stroke === null) out.stroke = undefined;
      else {
        const c = parseColor(p.stroke.color);
        if (!c) throw new OpError(i, `Konturfarbe ${p.stroke.color} ist kein Hex-Wert`);
        out.stroke = { paints: [solid(c)], weight: p.stroke.weight ?? n.stroke?.weight ?? 1, align: p.stroke.align ?? n.stroke?.align ?? "inside", join: p.stroke.join ?? n.stroke?.join ?? "miter", cap: p.stroke.cap ?? n.stroke?.cap ?? "none" };
      }
    }
    if (p.imageHash !== undefined) {
      if (!work.assets[p.imageHash]) throw new OpError(i, `Bild ${p.imageHash} gibt es in der Datei nicht`);
      const fills = out.fills ?? n.fills;
      out.fills = fills.some((f) => f.type === "image")
        ? fills.map((f) => (f.type === "image" ? { ...f, imageHash: p.imageHash! } : f))
        : [...fills, { type: "image", imageHash: p.imageHash, scaleMode: "fill", opacity: 1, visible: true, blendMode: "normal" }];
    }
    if (p.dataRow !== undefined) out.dataRow = p.dataRow ?? undefined;
    if (p.strokeVariable !== undefined) {
      const found = colorVariableOrError(work, p.strokeVariable);
      if ("error" in found) throw new OpError(i, found.error);
      const v = found.variable;
      const c = resolveVariableColor(work, v.id, defaultModes(work)) ?? { r: 0, g: 0, b: 0, a: 1 };
      const base = out.stroke ?? n.stroke ?? { paints: [], weight: 1, align: "inside" as const, join: "miter" as const, cap: "none" as const };
      out.stroke = { ...base, paints: [{ ...solid(c), variable: { variableId: v.id } }] };
    }
    if (p.shadow !== undefined || p.backgroundBlur !== undefined) {
      let effects: Effect[] = p.shadow === null ? [] : [...(out.effects ?? n.effects)];
      if (p.shadow) {
        const c = parseColor(p.shadow.color ?? "#00000026");
        if (!c) throw new OpError(i, `Schattenfarbe ${p.shadow.color} ist kein Hex-Wert`);
        effects = [...effects.filter((e) => e.type !== "drop-shadow"), { type: "drop-shadow", color: c, offset: { x: p.shadow.x ?? 0, y: p.shadow.y ?? 4 }, radius: p.shadow.blur ?? 12, spread: p.shadow.spread ?? 0, visible: true, blendMode: "normal" }];
      }
      if (p.backgroundBlur !== undefined) effects = [...effects.filter((e) => e.type !== "background-blur"), ...(p.backgroundBlur > 0 ? [{ type: "background-blur" as const, radius: p.backgroundBlur, visible: true }] : [])];
      out.effects = effects;
    }
    if (p.constraints !== undefined) out.constraints = { horizontal: "start", vertical: "start", ...n.constraints, ...p.constraints };
    if (p.device !== undefined) {
      if (p.device === null) out.device = undefined;
      else {
        if (!deviceProfile(p.device.profile)) throw new OpError(i, `Gerät ${p.device.profile} unbekannt`);
        const { profile, landscape, statusBar, safePadding } = { ...n.device, ...p.device };
        out.device = { profile, ...(landscape ? { landscape } : {}), ...(statusBar ? { statusBar } : {}), ...(safePadding ? { safePadding } : {}) };
        const sz = deviceSize(out.device);
        if (sz && p.width === undefined && p.height === undefined) out.size = sz;
      }
    }
    if (p.adaptive !== undefined) {
      if (p.adaptive === null) out.adaptive = undefined;
      else {
        if (n.type !== "instance") throw new OpError(i, "adaptive nur für Instanzen");
        const opts = adaptiveOptions({ ...work, nodes: { ...work.nodes, [n.id]: { ...n, ...out } } }, n.id);
        const a: AdaptiveVariants = {};
        for (const [cls, v] of Object.entries(p.adaptive)) {
          if (!["compact", "regular", "wide"].includes(cls)) throw new OpError(i, `Größenklasse ${cls} unbekannt (compact, regular, wide)`);
          const hit = opts.find((o) => o.id === v || o.name.toLowerCase() === String(v).toLowerCase() || o.name.split(",").some((part) => part.split("=")[1]?.trim().toLowerCase() === String(v).toLowerCase()));
          if (!hit) throw new OpError(i, `Variante ${v} nicht im Set (${opts.map((o) => o.name).join(", ")})`);
          a[cls as SizeClass] = hit.id;
        }
        out.adaptive = a;
        // gleich die Variante der Größenklasse des Bildschirms einsetzen
        const screen = screenOf(work, n.id);
        const target = screen ? adaptiveTarget(a, sizeClassFor(screen.size.x)) : undefined;
        if (target && target !== (out.component ?? n.component)?.componentId) {
          const r = swapInstance({ ...work, nodes: { ...work.nodes, [n.id]: { ...n, ...out } } }, n.id, target);
          if (typeof r !== "string") Object.assign(out, r.patch);
        }
      }
    }
    if (p.versionGroup !== undefined) out.versionGroup = p.versionGroup ?? undefined;
    if (p.description !== undefined) {
      if (n.type !== "component" && n.type !== "component-set") throw new OpError(i, `description nur an Komponenten und Komponentensets (${n.name} ist ${n.type})`);
      if (p.description !== null && typeof p.description !== "string") throw new OpError(i, "description erwartet Text oder null");
      const text = (p.description ?? "").trim();
      const { description: _old, ...rest } = n.docs ?? {};
      // aus Figma übernommene Beschreibung (ext.figma.description) gilt sonst weiter: leer setzen statt entfernen
      const figma = n.ext?.figma?.["description"];
      const next = text ? { ...rest, description: text } : typeof figma === "string" && figma.trim() ? { ...rest, description: "" } : rest;
      out.docs = Object.keys(next).length ? next : undefined;
    }
    if (p.modes !== undefined) {
      if (!p.modes || typeof p.modes !== "object") throw new OpError(i, "modes erwartet { Collection: Mode }");
      const next: Record<string, string> = { ...(out.variableModes ?? n.variableModes) };
      for (const [ck, mk] of Object.entries(p.modes)) {
        const col = Object.values(cols).find((c) => c.id === ck) ?? Object.values(cols).find((c) => normName(c.name) === normName(ck));
        if (!col) throw new OpError(i, `Collection ${ck} gibt es nicht (${Object.values(cols).map((c) => c.name).join(", ") || "keine"})`);
        if (mk === null) { delete next[col.id]; continue; }
        const mode = col.modes.find((m) => m.id === mk) ?? col.modes.find((m) => normName(m.name) === normName(mk));
        if (!mode) throw new OpError(i, `Mode ${mk} gibt es in ${col.name} nicht (${col.modes.map((m) => m.name).join(", ")})`);
        next[col.id] = mode.id;
      }
      out.variableModes = Object.keys(next).length ? next : undefined;
    }
    if (p.path !== undefined) {
      if (n.type !== "vector") throw new OpError(i, "path nur für Vektorebenen (create type vector)");
      const size = out.size ?? n.size;
      const box = p.pathBox ?? [size.x, size.y];
      const d = scaleSvgPath(p.path, size.x / box[0], size.y / box[1]);
      const pid = `op:${pathHash(d)}`;
      paths[pid] = d;
      out.derived = { ...n.derived, fillGeometry: [{ pathId: pid, windingRule: "evenodd" }] };
    }
    if (p.interactions !== undefined) {
      if (p.interactions === null) out.prototype = n.prototype?.interactions ? { ...n.prototype, interactions: undefined } : n.prototype;
      else links.push({ i, id: n.id, list: p.interactions });
    }
    if (p.flowStart !== undefined) out.prototype = { ...(out.prototype ?? n.prototype), start: p.flowStart ? { name: p.flowStart } : undefined };
    if (p.scroll !== undefined) out.prototype = { ...(out.prototype ?? n.prototype), scroll: p.scroll ?? undefined };
    if (p.overlaySettings !== undefined) {
      let ov: OverlaySettings | undefined;
      if (p.overlaySettings) {
        const { background, ...rest } = p.overlaySettings;
        ov = { ...(out.prototype ?? n.prototype)?.overlay, ...rest };
        if (background === null) ov.background = null;
        else if (background !== undefined) { const c = parseColor(background); if (!c) throw new OpError(i, `Farbe ${background} ist kein Hex-Wert`); ov.background = c; }
      }
      out.prototype = { ...(out.prototype ?? n.prototype), overlay: ov };
    }
    if (p.scrollBehavior !== undefined) out.prototype = { ...(out.prototype ?? n.prototype), scrollBehavior: p.scrollBehavior ?? undefined };
    if (p.cornerRadius !== undefined) out.cornerRadius = p.cornerRadius;
    if (p.cornerSmoothing !== undefined) out.cornerSmoothing = p.cornerSmoothing || undefined;
    if (p.autoLayout !== undefined) {
      if (p.autoLayout === null) out.autoLayout = undefined;
      else {
        const cur = n.autoLayout ?? { direction: "horizontal", spacing: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 }, primaryAlign: "start", counterAlign: "start", primarySizing: "hug", counterSizing: "hug", wrap: false } as AutoLayout;
        const { padding, ...rest } = p.autoLayout;
        const pad = typeof padding === "number" ? { top: padding, right: padding, bottom: padding, left: padding } : { ...cur.padding, ...padding };
        out.autoLayout = { ...cur, ...rest, padding: pad };
      }
    }
    if (p.swap !== undefined) {
      // oberste Instanz gegen eine andere Komponente tauschen (verschachtelte: über layers bzw. „Instanz;Pfad“)
      if (n.type !== "instance" || !n.component) throw new OpError(i, `swap nur für Instanzen (${n.name} ist ${n.type})`);
      const target = swapTarget(i, p.swap, n.component.componentId);
      const r = swapInstance({ ...work, nodes: { ...work.nodes, [n.id]: { ...n, ...out } } }, n.id, target.id, index);
      if (typeof r === "string") throw new OpError(i, r);
      Object.assign(out, r.patch);
      n = { ...n, ...out };
    }
    if (p.variant !== undefined || p.properties !== undefined) {
      if (n.type !== "instance" || !n.component) throw new OpError(i, `variant und properties nur für Instanzen (${n.name} ist ${n.type})`);
      let componentId = n.component.componentId;
      if (p.variant && Object.keys(p.variant).length) {
        const cur = nodes[componentId];
        const set = cur?.parentId ? nodes[cur.parentId] : undefined;
        if (set?.type !== "component-set") throw new OpError(i, `${n.name} hat keine Varianten`);
        const current = parseVariantName(cur!.name);
        const v = pickVariant(work, set, { ...current, ...p.variant }, index);
        if (v) componentId = v.id;
        const missing = Object.entries(p.variant).filter(([k, x]) => normName(parseVariantName(nodes[componentId]!.name)[Object.keys(parseVariantName(nodes[componentId]!.name)).find((q) => normName(q) === normName(k)) ?? k] ?? "") !== normName(x));
        if (missing.length) throw new OpError(i, `Variante ${missing.map(([k, x]) => `${k}=${x}`).join(", ")} gibt es in ${set.name} nicht`);
        if (componentId !== n.component.componentId) {
          const old = nodes[n.component.componentId], next = nodes[componentId]!;
          const resized = old && (Math.abs(old.size.x - n.size.x) > 0.5 || Math.abs(old.size.y - n.size.y) > 0.5);
          if (!resized && !out.size) out.size = { ...next.size };
          Object.assign(out, switchedRootFields(n, old, next));
        }
      }
      let props = n.component.props;
      if (p.properties) {
        const defs = componentPropDefs(work, componentId);
        props = { ...(props ?? {}) };
        for (const [key, value] of Object.entries(p.properties)) {
          const d = defs.find((x) => x.id === key) ?? defs.find((x) => normName(x.name.replace(/^[^\p{L}\p{N}]+/u, "")) === normName(key.replace(/^[^\p{L}\p{N}]+/u, "")));
          if (!d) throw new OpError(i, `Eigenschaft ${key} gibt es an ${n.name} nicht (vorhanden: ${defs.map((x) => x.name).join(", ") || "keine"})`);
          props[d.id] = propValue(i, d, value, props[d.id]);
          warnUnbound(i, componentId, d, n.name);
        }
      }
      out.component = { ...n.component, componentId, ...(props && Object.keys(props).length ? { props } : {}) };
      if (componentId !== n.component.componentId && n.derived?.instance) { const { instance: _x, ...rest } = n.derived; out.derived = Object.keys(rest).length ? rest : undefined; }
    }
    if (p.layoutChild !== undefined) out.layoutChild = p.layoutChild === null ? undefined : { grow: 0, alignSelf: "auto", absolute: false, ...n.layoutChild, ...p.layoutChild };
    // Text füllt die Breite (Füllen in einer Zeile, Strecken in einer Spalte) → feste Breite, automatische Höhe (wie Figma)
    const dir = n.parentId ? nodes[n.parentId]?.autoLayout?.direction : undefined;
    const lc = out.layoutChild ?? n.layoutChild;
    const fillsWidth = !!lc && !lc.absolute && ((dir === "horizontal" && lc.grow > 0) || (dir === "vertical" && lc.alignSelf === "stretch"));
    if (n.text && fillsWidth && p.autoResize === undefined && n.text.autoResize === "width-and-height" && p.layoutChild) p = { ...p, autoResize: "height" };
    const textProps = p.text !== undefined || p.fontFamily || p.fontStyle || p.fontWeight || p.fontSize || p.lineHeight !== undefined || p.letterSpacing !== undefined || p.textAlign || p.autoResize || p.stringKey !== undefined || p.truncate !== undefined || p.maxLines !== undefined;
    if (textProps) {
      if (n.type !== "text") throw new OpError(i, `Texteigenschaften nur für Textebenen (${n.name} ist ${n.type})`);
      const old = n.text!;
      const style: TextStyle = {
        ...old.style,
        ...(p.fontFamily ? { fontFamily: p.fontFamily } : {}),
        ...(p.fontStyle ? { fontStyle: p.fontStyle } : {}),
        ...(p.fontWeight ? { fontWeight: p.fontWeight } : {}),
        ...(p.fontSize ? { fontSize: p.fontSize } : {}),
        ...(p.lineHeight !== undefined ? { lineHeight: p.lineHeight === "auto" ? { value: 0, unit: "auto" as const } : { value: p.lineHeight, unit: "px" as const } } : {}),
        ...(p.letterSpacing !== undefined ? { letterSpacing: { value: p.letterSpacing, unit: "px" as const } } : {}),
        ...(p.textAlign ? { textAlign: p.textAlign } : {}),
      };
      // Breite gesetzt → feste Breite mit automatischer Höhe (wie in Figma)
      const autoResize = p.autoResize ?? (p.width !== undefined && old.autoResize === "width-and-height" ? "height" : old.autoResize);
      // Runs wandern mit dem Text; am ganzen Text gesetzte Felder gelten auch in den Runs
      const characters = p.text ?? old.characters;
      const changedKeys = Object.keys(style).filter((k) => JSON.stringify(style[k as keyof TextStyle]) !== JSON.stringify(old.style[k as keyof TextStyle]));
      const moved = editRuns(old.runs, old.characters, characters);
      const runs = normalizeRuns(moved?.map((r) => ({ ...r, ...(r.style ? { style: Object.fromEntries(Object.entries(r.style).filter(([k]) => !changedKeys.includes(k))) } : {}) })), characters.length, style);
      const { runs: _r, paragraphs: _p, key: oldKey, ...keep } = old;
      const key = p.stringKey === undefined ? oldKey : p.stringKey ?? undefined;
      const paragraphs = editParagraphs(old.paragraphs, old.characters, characters);
      out.text = { ...keep, characters, style, autoResize, ...(runs ? { runs } : {}), ...(paragraphs ? { paragraphs } : {}), ...(key ? { key } : {}) };
      // Kürzen: braucht eine feste Breite – ein Text mit automatischer Breite wächst sonst einfach mit
      if (p.truncate !== undefined) {
        if (p.truncate) {
          out.text.truncate = true;
          if (out.text.autoResize === "width-and-height") out.text.autoResize = out.text.maxLines || p.maxLines ? "height" : "none";
        } else delete out.text.truncate;
      }
      if (p.maxLines !== undefined) { if (p.maxLines) out.text.maxLines = Math.max(1, Math.round(p.maxLines)); else delete out.text.maxLines; }
    }
    if (p.runs !== undefined) {
      if (n.type !== "text" || !n.text) throw new OpError(i, `runs nur für Textebenen (${n.name} ist ${n.type})`);
      let text = out.text ?? n.text;
      for (const r of p.runs) {
        const len = text.characters.length;
        if (!Number.isInteger(r.start) || !Number.isInteger(r.end) || r.start < 0 || r.end > len || r.end <= r.start) throw new OpError(i, `Abschnitt ${r.start}–${r.end} liegt außerhalb des Textes (${len} Zeichen, end exklusiv)`);
        const style: RunStyle = {
          ...(r.fontFamily ? { fontFamily: r.fontFamily } : {}), ...(r.fontStyle ? { fontStyle: r.fontStyle } : {}),
          ...(r.fontWeight ? { fontWeight: r.fontWeight } : r.fontStyle ? { fontWeight: fontStylePatch({ fontStyle: r.fontStyle }).fontWeight! } : {}),
          ...(r.fontSize ? { fontSize: r.fontSize } : {}),
          ...(r.lineHeight !== undefined ? { lineHeight: r.lineHeight === "auto" ? { value: 0, unit: "auto" as const } : { value: r.lineHeight, unit: "px" as const } } : {}),
          ...(r.letterSpacing !== undefined ? { letterSpacing: { value: r.letterSpacing, unit: "px" as const } } : {}),
          ...(r.textDecoration ? { textDecoration: r.textDecoration } : {}), ...(r.textCase ? { textCase: r.textCase } : {}), ...(r.link ? { link: r.link } : {}),
        };
        let fills: Paint[] | undefined;
        if (r.fill) { const c = parseColor(r.fill); if (!c) throw new OpError(i, `Farbe ${r.fill} ist kein Hex-Wert`); fills = [solid(c)]; }
        if (r.fillVariable) {
          const found = colorVariableOrError(work, r.fillVariable);
          if ("error" in found) throw new OpError(i, found.error);
          fills = [{ ...solid(resolveVariableColor(work, found.variable.id, defaultModes(work)) ?? { r: 0, g: 0, b: 0, a: 1 }), variable: { variableId: found.variable.id } }];
        }
        if (!Object.keys(style).length && !fills) throw new OpError(i, `Abschnitt ${r.start}–${r.end} ohne Angaben (fontFamily, fontSize, fill …)`);
        const res = styleRange(text, r.start, r.end, { style, ...(fills ? { fills } : {}) });
        text = res.text;
        if (res.fills) out.fills = res.fills;
      }
      out.text = text;
    }
    if (p.bindVariables !== undefined) {
      if (!p.bindVariables || typeof p.bindVariables !== "object") throw new OpError(i, "bindVariables erwartet { Feld: Variable | null }");
      for (const [key, ref] of Object.entries(p.bindVariables)) {
        const fields: string[] = BIND_ALIASES[key] ?? [key];
        for (const f of fields) {
          const font = isFontField(f);
          if (!font && !NUMBER_FIELDS.includes(f as NumberField)) throw new OpError(i, `Feld ${key} lässt sich nicht an Variablen binden (möglich: ${[...NUMBER_FIELDS, ...Object.keys(BIND_ALIASES), "fontFamily", "fontStyle"].join(", ")})`);
          let vid: string | undefined;
          if (ref !== null) {
            if (typeof ref !== "string") throw new OpError(i, `bindVariables.${key} erwartet eine Variable oder null`);
            const v = findVariable(work, ref);
            if (!v) throw new OpError(i, `Variable ${ref} nicht gefunden oder mehrdeutig (ID oder „Collection/Name“ angeben)`);
            const want = font ? "string" : "number";
            if (v.type !== want) throw new OpError(i, `${key} braucht eine ${want === "number" ? "Zahlen" : "Text"}variable (${v.name} ist ${v.type})`);
            vid = v.id;
          }
          const cur: Node = { ...n, ...out };
          if (font) {
            Object.assign(out, bindFont(cur, f as "fontFamily" | "fontStyle", vid));
            const val = vid ? resolveVariableString(work, vid) : undefined;
            if (val && cur.text) out.text = { ...(out.text ?? cur.text), style: { ...(out.text ?? cur.text).style, ...fontStylePatch({ [f]: val }) } };
            continue;
          }
          const saved = nodes[n.id]!;
          nodes[n.id] = cur;
          let patch: Partial<Node> | undefined;
          try { patch = bindNumber(work, n.id, f as NumberField, vid); } finally { nodes[n.id] = saved; }
          if (patch) Object.assign(out, patch);
          // Textwerte setzt bindNumber nicht (sie brauchen einen Neusatz, den update danach anstößt)
          const num = vid ? resolveVariableNumber(work, vid) : undefined;
          if (num !== undefined && cur.text && (f === "fontSize" || f === "lineHeight" || f === "letterSpacing")) {
            const t = out.text ?? cur.text;
            const st = f === "fontSize" ? { fontSize: num } : f === "lineHeight" ? { lineHeight: { value: num, unit: "px" as const } } : { letterSpacing: { value: num, unit: "px" as const } };
            out.text = { ...t, style: { ...t.style, ...st } };
          }
        }
      }
    }
    // Stile (Text, Farbe): Werte und Verknüpfung wie im Editor; ein Textstil setzt alle Textwerte
    for (const [kind, key] of [["fill", p.fillStyle], ["text", p.textStyle]] as const) {
      if (key === undefined) continue;
      if (kind === "text" && n.type !== "text") throw new OpError(i, `textStyle nur für Textebenen (${n.name} ist ${n.type})`);
      // Ein Textstil setzt Schrift, Größe, Zeilenhöhe und Laufweite – gleichzeitig angegebene Werte gingen sonst still verloren
      if (kind === "text" && key !== null) {
        const clash = (["fontFamily", "fontStyle", "fontWeight", "fontSize", "lineHeight", "letterSpacing"] as const).filter((k) => p[k] !== undefined);
        if (clash.length) throw new OpError(i, `textStyle ${key} legt ${clash.join(", ")} selbst fest – entweder den Stil oder eigene Schriftwerte angeben (eigene Werte: textStyle weglassen bzw. null)`);
      }
      const cur: Node = { ...n, ...out };
      if (key === null) { const refs = { ...(cur.styleRefs ?? {}) }; delete refs[kind]; out.styleRefs = Object.keys(refs).length ? refs : undefined; continue; }
      const found = styleOrError(work, key, kind === "text" ? "text" : "paint");
      if ("error" in found) throw new OpError(i, found.error);
      const patch = applyStyle({ ...work, nodes: { ...work.nodes, [n.id]: cur } }, n.id, kind, found.style.id);
      if (patch) Object.assign(out, patch);
    }
    // Geänderte Form: vorberechnete Geometrie verwerfen (der Renderer erzeugt sie aus der Form)
    if ((out.size || out.cornerRadius !== undefined || p.cornerSmoothing !== undefined) && n.derived && (n.derived.fillGeometry || n.derived.strokeGeometry) && n.type !== "text") {
      const { fillGeometry: _f, strokeGeometry: _s, ...rest } = n.derived;
      out.derived = Object.keys(rest).length ? rest : undefined;
    }
    return out;
  };

  const setText = (id: NodeId) => {
    const n = nodes[id]!;
    if (n.type !== "text" || !opts.layoutText) return;
    const r = opts.layoutText(n);
    if (!r) return;
    Object.assign(paths, r.paths);
    put(id, { size: r.size, derived: { ...n.derived, text: r.derived } });
  };

  /**
   * Instanz neu legen. Texte darin, deren Breite sich dabei ändert (Füllen, Strecken, feste Breite der Zelle per
   * Override), werden mit der neuen Breite neu gesetzt – sonst bliebe der alte Umbruch bzw. das alte „…“ stehen.
   * Mit `swapped` (Adresse einer gerade getauschten Instanz) werden alle Texte darunter neu gesetzt: ihre Glyphen
   * gehörten zur alten Komponente (übernommene Texte, Text-Eigenschaften, Overrides innerer Komponenten).
   */
  /** Texte innerhalb einer Instanz (aufgelöst, nach Adresse) */
  const instanceTexts = (id: NodeId) => {
    const out = new Map<string, Node>();
    const tree = resolveTree(work, id, { includeHidden: true, children: index });
    const walk = (r: NonNullable<typeof tree>) => { for (const c of r.children) { if (c.node.type === "text" && c.address.includes(";")) out.set(c.address, c.node); walk(c); } };
    if (tree) walk(tree);
    return out;
  };

  /**
   * Instanz nach einer Änderung innen neu legen und Texte neu setzen, deren Breite sich ändert. `prior`: Texte vor der
   * Änderung – solche mit anderem Inhalt (z. B. über eine Eigenschaft einer verschachtelten Instanz) werden neu gesetzt.
   */
  const settleInstance = (id: NodeId, swapped?: string, prior?: Map<string, Node>) => {
    if (!opts.layoutText) { for (const [k, c] of Object.entries(layoutInstance(work, id, index))) put(k, c); return; }
    const texts = () => instanceTexts(id);
    for (let round = 0; round < 2; round++) {
      const before = round === 0 && prior ? prior : texts();
      for (const [k, c] of Object.entries(layoutInstance(work, id, index))) put(k, c);
      if (!nodes[id]?.component) return;
      let derived = nodes[id]!.derived?.instance, changed = false;
      for (const [address, t] of texts()) {
        const old = before.get(address);
        const force = round === 0 && ((swapped !== undefined && address.startsWith(`${swapped}/`)) || (!!prior && !!old?.text && !!t.text && old.text.characters !== t.text.characters));
        if (!force && (!old || !t.text || t.text.autoResize === "width-and-height" || Math.abs(old.size.x - t.size.x) < 0.01)) continue;
        if (!t.text) continue;
        const r = opts.layoutText(t);
        if (!r) continue;
        Object.assign(paths, r.paths);
        const path = address.split(";")[1]!.split("/");
        const height = t.text.autoResize === "height" ? r.size.y : t.size.y;
        const size = t.text.autoResize === "width-and-height" ? r.size : { x: t.size.x, y: height };
        derived = setOverride(derived, path, { derived: { ...(overridesAt(derived, path).derived ?? {}), text: r.derived! }, size });
        changed = changed || Math.abs(size.y - t.size.y) > 0.01 || Math.abs(size.x - t.size.x) > 0.01;
      }
      if (derived !== nodes[id]!.derived?.instance) put(id, { derived: { ...nodes[id]!.derived, instance: derived } });
      if (!changed) return;
    }
  };

  /** Texte in einer Instanz, die an gesetzte Text-Eigenschaften gebunden sind, neu setzen */
  const relayoutInstance = (id: NodeId) => {
    const inst = nodes[id];
    const values = inst?.component?.props;
    if (!opts.layoutText || !inst?.component || !values) { if (inst?.component) for (const [k, c] of Object.entries(layoutInstance(work, id, index))) put(k, c); return; }
    /** gebundene Texte setzen; mit `widths` nur die, deren Breite sich seitdem geändert hat. Liefert die Breiten. */
    const setBound = (widths?: Map<string, number>) => {
      const tree = resolveTree(work, id, { includeHidden: true, children: index });
      const cur = nodes[id]!;
      let derived = cur.derived?.instance;
      const seen = new Map<string, number>();
      const walk = (r: NonNullable<typeof tree>) => {
        for (const c of r.children) {
          const ref = c.node.propRefs?.characters;
          if (c.node.text && ref && typeof values[ref] === "string" && c.address.includes(";")) {
            seen.set(c.address, c.node.size.x);
            const was = widths?.get(c.address);
            const t = !widths || (was !== undefined && Math.abs(was - c.node.size.x) > 0.01 && c.node.text.autoResize !== "width-and-height") ? opts.layoutText!(c.node) : undefined;
            if (t) {
              Object.assign(paths, t.paths);
              const path = c.address.split(";")[1]!.split("/");
              derived = setOverride(derived, path, { derived: { ...(overridesAt(derived, path).derived ?? {}), text: t.derived! }, size: t.size });
            }
          }
          if (c.node.type !== "instance") walk(c);
        }
      };
      if (tree) walk(tree);
      if (derived !== cur.derived?.instance) put(id, { derived: { ...cur.derived, instance: derived } });
      return { seen, changed: derived !== cur.derived?.instance };
    };
    const first = setBound();
    // Auto Layout in der Instanz: ein Button wächst mit seiner Beschriftung
    for (const [k, c] of Object.entries(layoutInstance(work, id, index))) put(k, c);
    // Texte, die das Layout breiter oder schmaler gemacht hat (Füllen): mit der neuen Breite neu setzen, dann nachziehen
    if (first.seen.size && setBound(first.seen).changed) for (const [k, c] of Object.entries(layoutInstance(work, id, index))) put(k, c);
  };

  /** Ebene in einer Instanz über Namenspfad („Inhalt/Titel“) oder Override-Pfad finden */
  const layerIn = (i: number, instId: NodeId, key: string): ResolvedNode => {
    const byAddress = /^[^/]+(\/[^/]+)*$/.test(key) ? findByAddress(work, `${instId};${key}`, index) : undefined;
    if (byAddress) return byAddress;
    const tree = resolveTree(work, instId, { includeHidden: true, children: index });
    if (!tree) throw new OpError(i, `Instanz ${instId} nicht gefunden`);
    const norm = (x: string) => x.trim().toLowerCase();
    const find = (r: ResolvedNode, rest: string[]): ResolvedNode | undefined => {
      if (!rest.length) return r;
      // ein Segment darf auch der Override-Schlüssel (ID) der Ebene sein – gemischte Pfade wie „3589:11780/Text container/Label“
      for (const c of r.children.filter((x) => x.address.split(/[;/]/).pop() === rest[0])) { const hit = find(c, rest.slice(1)); if (hit) return hit; }
      // Namen dürfen selbst „/“ enthalten: längstes passendes Stück zuerst
      for (let k = rest.length; k > 0; k--) {
        const name = norm(rest.slice(0, k).join("/"));
        for (const c of r.children.filter((x) => norm(x.node.name) === name)) { const hit = find(c, rest.slice(k)); if (hit) return hit; }
      }
      return undefined;
    };
    const hit = find(tree, key.split("/"));
    if (!hit || hit === tree) {
      const names: string[] = [];
      const walk = (r: ResolvedNode, pre: string) => { for (const c of r.children) { const p = pre ? `${pre}/${c.node.name}` : c.node.name; if (names.length < 40) names.push(p); if (c.node.type !== "instance") walk(c, p); } };
      walk(tree, "");
      throw new OpError(i, `Ebene „${key}“ gibt es in ${nodes[instId]!.name} nicht (vorhanden: ${names.join(", ") || "keine"})`);
    }
    return hit;
  };

  /** Komponenten innerer Instanzen (Adresse → Komponente), um Tausch per Eigenschaft zu erkennen */
  const innerComponents = (id: NodeId) => {
    const out = new Map<string, NodeId>();
    const tree = resolveTree(work, id, { includeHidden: true, children: index });
    const walk = (r: ResolvedNode) => { for (const c of r.children) { if (c.node.component && c.address.includes(";")) out.set(c.address, c.node.component.componentId); walk(c); } };
    if (tree) walk(tree);
    return out;
  };
  /**
   * Nach einem Tausch per Eigenschaft: berechnete Größen der getauschten inneren Instanzen gehören zur alten Komponente
   * (z. B. „hug“ mit dem Innenabstand des Platzhalters) – entfernen, damit das Auslegen die neue Größe nimmt
   */
  const dropSwappedSizes = (id: NodeId, before: Map<string, NodeId>) => {
    let derived = nodes[id]?.derived?.instance;
    if (!derived) return;
    for (const [address, comp] of innerComponents(id)) {
      const was = before.get(address);
      if (!was || was === comp) continue;
      const k = address.split(";")[1]!;
      derived = derived.flatMap((o) => {
        if (o.path.join("/") !== k || !o.props.size) return [o];
        const { size: _s, ...keep } = o.props;
        return Object.keys(keep).length ? [{ path: o.path, props: keep }] : [];
      });
    }
    if (derived !== nodes[id]!.derived?.instance) put(id, { derived: { ...nodes[id]!.derived, instance: derived?.length ? derived : undefined } });
  };

  /** Ebenen in einer Instanz ändern: als Overrides an der äußersten Instanz, Texte neu gesetzt */
  const overrideLayers = (i: number, instId: NodeId, layers: Record<string, OpProps>) => {
    if (nodes[instId]?.type !== "instance") throw new OpError(i, `layers nur für Instanzen (${nodes[instId]?.name} ist ${nodes[instId]?.type})`);
    for (let [key, p] of Object.entries(layers)) {
      const bad = Object.keys(p).filter((k) => !(LAYER_PROPS as readonly string[]).includes(k));
      if (bad.length) throw new OpError(i, `In Instanzen lassen sich ${bad.join(", ")} nicht setzen (möglich: ${LAYER_PROPS.join(", ")})`);
      let hit = layerIn(i, instId, key);
      const [anchor, sub] = hit.address.split(";");
      const path = sub!.split("/");
      // Interaktionen: Prototyp-Override der Ebene (null = wieder vom Master erben); Ziele am Ende des Satzes aufgelöst
      if (p.interactions !== undefined) {
        const { interactions, ...others } = p;
        if (interactions === null) {
          const o = nodes[anchor!]!;
          put(o.id, { component: { ...o.component!, overrides: setOverride(o.component!.overrides, path, { prototype: undefined }) } });
          for (let k = links.length - 1; k >= 0; k--) if (links[k]!.id === anchor && links[k]!.path?.join("/") === sub) links.splice(k, 1);
        } else {
          for (let k = links.length - 1; k >= 0; k--) if (links[k]!.id === anchor && links[k]!.path?.join("/") === sub) links.splice(k, 1);
          links.push({ i, id: anchor!, path, list: interactions });
        }
        if (!Object.keys(others).length) continue;
        p = others;
      }
      if (p.reset) {
        // Overrides der Ebene und darunter entfernen (auch gespeicherte Textsätze), dann neu auslegen
        const o = nodes[anchor!]!;
        const inst = o.derived?.instance ? clearOverrides(o.derived.instance, path) : undefined;
        put(o.id, { component: { ...o.component!, overrides: clearOverrides(o.component!.overrides, path) }, ...(o.derived?.instance ? { derived: { ...o.derived, instance: inst!.length ? inst : undefined } } : {}) });
        settleInstance(anchor!);
        const { reset: _r, ...others } = p;
        if (!Object.keys(others).length) continue;
        p = others;
        hit = layerIn(i, instId, key);
      }
      // Tausch, Variante und Eigenschaften einer verschachtelten Instanz: zuerst, die übrigen Felder gelten danach
      const { swap, variant, properties, ...rest } = p;
      if (swap !== undefined || variant !== undefined || properties !== undefined) {
        if (hit.node.type !== "instance" || !hit.node.component) throw new OpError(i, `swap, variant und properties nur für Instanzen („${key}“ ist ${hit.node.type})`);
        const curId = hit.node.component.componentId;
        let target: NodeId | undefined, swappedAt: string | undefined;
        if (swap !== undefined) target = swapTarget(i, typeof swap === "string" && variant ? { component: swap, variant } : swap, curId).id;
        else if (variant && Object.keys(variant).length) {
          const cur = nodes[curId];
          const set = cur?.parentId ? nodes[cur.parentId] : undefined;
          if (set?.type !== "component-set") throw new OpError(i, `${hit.node.name} hat keine Varianten`);
          target = swapTarget(i, { component: set.id, variant }, curId).id;
        }
        if (target && target !== curId) {
          const r = swapInstance(work, hit.address, target, index);
          if (typeof r === "string") throw new OpError(i, r);
          put(r.id, r.patch);
          swappedAt = hit.address;
        }
        let prior: Map<string, Node> | undefined;
        if (properties) {
          prior = instanceTexts(anchor!);
          const compId = target ?? curId;
          const defs = componentPropDefs(work, compId);
          const outer0 = nodes[anchor!]!;
          const before = overridesAt(outer0.component!.overrides, path).componentProps ?? {};
          const values: Record<string, ComponentPropValue> = { ...before };
          const comps = innerComponents(anchor!);
          for (const [k, value] of Object.entries(properties)) {
            const d = defs.find((x) => x.id === k) ?? defs.find((x) => normName(x.name.replace(/^[^\p{L}\p{N}]+/u, "")) === normName(k.replace(/^[^\p{L}\p{N}]+/u, "")));
            if (!d) throw new OpError(i, `Eigenschaft ${k} gibt es an ${hit.node.name} nicht (vorhanden: ${defs.map((x) => x.name).join(", ") || "keine"})`);
            values[d.id] = propValue(i, d, value, values[d.id] ?? hit.node.component.props?.[d.id]);
            warnUnbound(i, compId, d, hit.node.name);
          }
          put(outer0.id, { component: { ...outer0.component!, overrides: setOverride(outer0.component!.overrides, path, { componentProps: values }) } });
          dropSwappedSizes(anchor!, comps);
        }
        settleInstance(anchor!, swappedAt, prior);
        if (!Object.keys(rest).length) continue;
        hit = layerIn(i, instId, key);
      }
      const outer = nodes[anchor!]!;
      const patch = apply(i, hit.node, rest);
      if (patch.text && rest.text !== undefined) patch.text = { ...patch.text, characters: rest.text };
      const { text, ...props } = instancePatch(hit.node, patch, overridesAt(outer.component!.overrides, path));
      const overrides = setOverride(outer.component!.overrides, path, { ...props, ...(text ? { text } : {}) });
      // neue Größe: die zuletzt berechnete (abgeleitete) Größe der Ebene gilt nicht mehr – sie ginge der neuen vor, und
      // die Kinder würden mit der alten Breite gelegt
      const prevDerived = outer.derived?.instance;
      const derivedNow = props.size && prevDerived ? prevDerived.flatMap((o) => {
        if (o.path.join("/") !== path.join("/") || !o.props.size) return [o];
        const { size: _s, ...keep } = o.props;
        return Object.keys(keep).length ? [{ path: o.path, props: keep }] : [];
      }) : prevDerived;
      put(outer.id, { component: { ...outer.component!, overrides }, ...(derivedNow !== prevDerived ? { derived: { ...outer.derived, instance: derivedNow?.length ? derivedNow : undefined } } : {}) });
      if (hit.node.type === "text" && opts.layoutText && (text || props.textStyle)) {
        const t = opts.layoutText({ ...hit.node, text: text ?? patch.text ?? hit.node.text });
        if (t) {
          Object.assign(paths, t.paths);
          const derived = setOverride(nodes[outer.id]!.derived?.instance, path, { derived: { ...(overridesAt(nodes[outer.id]!.derived?.instance, path).derived ?? {}), text: t.derived! }, size: t.size });
          put(outer.id, { derived: { ...nodes[outer.id]!.derived, instance: derived } });
        }
      }
      settleInstance(outer.id);
    }
  };

  ops.forEach((op, i) => {
    switch (op.op) {
      case "create": {
        const [parent, sub] = parentRef(i, op.parent, op.slot);
        const target0 = slotTarget(i, parent, op.slot, sub);
        // „$name“ beim Anlegen ist dasselbe wie „name“ (Modelle schreiben das gern so)
        const ref = op.ref?.replace(/^\$/, "");
        if (ref && refs[ref]) throw new OpError(i, `ref ${ref} ist schon vergeben`);
        if (op.type === "component" && insideComponentOrInstance(parent)) throw new OpError(i, "Komponenten lassen sich nicht in Komponenten anlegen");
        const id = opts.newId();
        const auto = target0.auto;
        if (op.type === "spec" && nodes[parent]?.type !== "page") throw new OpError(i, "Specs gehören direkt auf eine Seite (parent = Seiten-ID)");
        if (op.type === "section" && (op.slot !== undefined || (nodes[parent]?.type !== "page" && nodes[parent]?.type !== "section"))) throw new OpError(i, "Sections gehören auf eine Seite oder in eine Section (parent = Seiten-ID)");
        const base: Node = op.type === "spec" ? newSpecNode({ id, parentId: parent, position: positionAt(parent, op.index), x: 0, y: 0, markdown: "" }) : {
          ...(target0.slotOf ? { slotOf: target0.slotOf } : {}),
          id, type: op.type, name: op.props?.name ?? { frame: "Frame", component: "Komponente", rectangle: "Rechteck", ellipse: "Ellipse", text: "Text", vector: "Vektor", section: "Section" }[op.type], parentId: parent,
          position: positionAt(parent, op.index), visible: true, locked: false, opacity: 1, blendMode: "normal",
          transform: [1, 0, 0, 1, 0, 0], size: { x: 100, y: op.type === "text" ? 20 : 100 },
          fills: op.type === "text" || op.type === "vector" ? [solid({ r: 0, g: 0, b: 0, a: 1 })] : op.type === "frame" || op.type === "component" ? [solid({ r: 1, g: 1, b: 1, a: 1 })] : op.type === "section" ? [solid({ r: 1, g: 1, b: 1, a: 1 })] : [solid({ r: 0.85, g: 0.85, b: 0.85, a: 1 })],
          effects: [], clipsContent: op.type === "frame" || op.type === "component", isMask: false,
          // Section wie in Figma: weiße Fläche mit feinem Rand, damit sie sich von der Arbeitsfläche abhebt
          ...(op.type === "section" ? { stroke: { paints: [solid({ r: 0.8, g: 0.8, b: 0.8, a: 1 })], weight: 1, align: "inside" as const, join: "miter" as const, cap: "none" as const } } : {}),
          ...(op.type === "text" ? { text: { characters: "", autoResize: "width-and-height" as const, style: { fontFamily: "Inter", fontStyle: "Regular", fontWeight: 400, fontSize: 16, textAlign: "left" as const, verticalAlign: "top" as const, lineHeight: { value: 0, unit: "auto" as const }, letterSpacing: { value: 0, unit: "percent" as const } } } } : {}),
          ...(auto ? { layoutChild: { grow: 0, alignSelf: "auto" as const, absolute: false } } : {}),
        };
        mark(id);
        nodes[id] = base;
        created.set(id, base); bornAt.set(id, i);
        touched.add(id);
        if (ref) refs[ref] = id;
        index = refreshIndex();
        if (op.props) put(id, apply(i, base, op.props));
        setText(id);
        if (nodes[parent]?.type === "page" && noXY(op.props)) autoPlace.add(id);
        if (op.type === "section" && op.props?.width === undefined && op.props?.height === undefined) fitSections.add(id);
        break;
      }
      case "instance": {
        const [parent, sub] = parentRef(i, op.parent, op.slot);
        const into = slotTarget(i, parent, op.slot, sub);
        const target = findComponent(work, op.component.startsWith("$") ? resolve(i, op.component) : op.component);
        if (!target) throw new OpError(i, `Komponente ${op.component} nicht gefunden`);
        const comp = target.type === "component-set" ? pickVariant(work, target, op.props?.variant, index) : target;
        if (!comp) throw new OpError(i, `${target.name} enthält keine Varianten`);
        for (let a: Node | undefined = nodes[parent]; a; a = a.parentId ? nodes[a.parentId] : undefined) if (a.id === comp.id || a.id === target.id) throw new OpError(i, "Eine Komponente kann keine Instanz von sich selbst enthalten");
        const ref = op.ref?.replace(/^\$/, "");
        if (ref && refs[ref]) throw new OpError(i, `ref ${ref} ist schon vergeben`);
        const id = opts.newId();
        const base: Node = {
          id, type: "instance", name: target.name, parentId: parent, position: positionAt(parent, op.index), visible: true, locked: false, opacity: 1, blendMode: "normal",
          transform: [1, 0, 0, 1, 0, 0], size: { ...comp.size }, fills: [], effects: [], clipsContent: false, isMask: false,
          ...instanceRootFields(comp),
          component: { componentId: comp.id, overrides: [] },
          ...(into.slotOf ? { slotOf: into.slotOf } : {}),
          ...(into.auto ? { layoutChild: { grow: 0, alignSelf: "auto" as const, absolute: false } } : {}),
        };
        mark(id);
        nodes[id] = base;
        created.set(id, base); bornAt.set(id, i);
        touched.add(id);
        if (ref) refs[ref] = id;
        index = refreshIndex();
        if (op.props) { const { variant: _v, layers: _l, ...rest } = op.props; put(id, apply(i, base, rest)); }
        relayoutInstance(id);
        if (op.props?.layers) overrideLayers(i, id, op.props.layers);
        if (nodes[parent]?.type === "page" && op.slot === undefined && noXY(op.props)) autoPlace.add(id);
        break;
      }
      case "clone": {
        const src = resolve(i, op.id);
        const s0 = nodes[src]!;
        if (s0.type === "document" || s0.type === "page") throw new OpError(i, "Dokument und Seiten lassen sich so nicht kopieren");
        const [parent, sub] = op.parent ? parentRef(i, op.parent, op.slot) : [s0.parentId!, ""];
        // ohne parent bleibt eine Kopie von Slot-Inhalt im selben Slot
        const into = slotTarget(i, parent, op.slot ?? (!op.parent && s0.slotOf ? s0.slotOf : undefined), sub);
        if (isAncestor(src, parent)) throw new OpError(i, "Eine Ebene kann nicht in sich selbst kopiert werden");
        const ref = op.ref?.replace(/^\$/, "");
        if (ref && refs[ref]) throw new OpError(i, `ref ${ref} ist schon vergeben`);
        const map = new Map<NodeId, NodeId>();
        const queue: NodeId[] = [src];
        for (let k = 0; k < queue.length; k++) { map.set(queue[k]!, opts.newId()); for (const c of index.get(queue[k]!) ?? []) if (!deleted.has(c.id)) queue.push(c.id); }
        if (map.size > 5000) throw new OpError(i, "Zu viele Ebenen zum Kopieren");
        for (const [oldId, newId] of map) {
          const o = nodes[oldId]!;
          const copy: Node = { ...o, id: newId, parentId: oldId === src ? parent : map.get(o.parentId!)!, ...(oldId === src ? { position: positionAt(parent, op.index), slotOf: into.slotOf } : {}) };
          if (copy.slotOf === undefined) delete copy.slotOf;
          if (copy.type === "component" && oldId !== src) copy.type = "frame";
          // eine kopierte Hauptkomponente ist eine neue Komponente (ohne Bibliotheksbezug)
          if (copy.library) delete copy.library;
          mark(newId);
          nodes[newId] = copy;
          created.set(newId, copy); bornAt.set(newId, i);
          touched.add(newId);
        }
        const id = map.get(src)!;
        if (ref) { refs[ref] = id; for (const [oldId, newId] of map) if (oldId !== src) refs[`${ref}/${oldId}`] = newId; }
        index = refreshIndex();
        if (op.props) { const { layers, ...rest } = op.props; put(id, apply(i, nodes[id]!, rest)); if (layers && nodes[id]!.type === "instance") overrideLayers(i, id, layers); }
        if (nodes[parent]?.type === "page" && noXY(op.props)) autoPlace.add(id);
        break;
      }
      case "update": {
        // „Instanz;Pfad“: Ebene in einer Instanz (Namens- oder Override-Pfad)
        const semi = op.id.indexOf(";");
        if (semi > 0) { const inst = resolve(i, op.id.slice(0, semi)); overrideLayers(i, inst, { [op.id.slice(semi + 1)]: op.props }); direct.add(inst); break; }
        const id = resolve(i, op.id);
        const n = nodes[id]!;
        if (n.type === "document" || n.type === "page") throw new OpError(i, "Dokument und Seiten lassen sich so nicht ändern");
        direct.add(id);
        if (!noXY(op.props)) autoPlace.delete(id);
        if (op.props.width !== undefined || op.props.height !== undefined) fitSections.delete(id);
        if (op.props.reset) {
          if (n.type !== "instance" || !n.component) throw new OpError(i, `reset nur für Instanzen (${n.name} ist ${n.type})`);
          const { instance: _x, ...keep } = n.derived ?? {};
          put(id, { component: { ...n.component, overrides: [] }, derived: Object.keys(keep).length ? keep : undefined });
          relayoutInstance(id);
        }
        const comps = op.props.properties && n.type === "instance" ? innerComponents(id) : undefined;
        put(id, apply(i, nodes[id]!, op.props));
        if (comps) dropSwappedSizes(id, comps);
        if (op.props.properties || op.props.variant) relayoutInstance(id);
        if (op.props.layers) overrideLayers(i, id, op.props.layers);
        if (n.type === "text") setText(id);
        else {
          // Größe geändert: Kinder folgen ihren Constraints
          const now = nodes[id]!;
          if (now.size.x !== n.size.x || now.size.y !== n.size.y) {
            const c = constrain(work, id, n.size, now.size, index);
            Object.assign(paths, c.paths);
            for (const [cid, patch] of Object.entries(c.updated)) put(cid, patch);
            for (const t of c.texts) setText(t);
          }
        }
        break;
      }
      case "move": {
        const id = resolve(i, op.id);
        const [parent, sub] = parentRef(i, op.parent, op.slot);
        if (isAncestor(id, parent)) throw new OpError(i, "Eine Ebene kann nicht in sich selbst verschoben werden");
        const was = nodes[id]!;
        if (was.slotOf && was.parentId) slots.add(`${was.parentId}\u0000${was.slotOf}`);
        const into = slotTarget(i, parent, op.slot, sub);
        direct.add(id);
        const from = was.parentId;
        put(id, { parentId: parent, position: positionAt(parent, op.index, id), slotOf: into.slotOf });
        if (from) touched.add(from);
        index = refreshIndex();
        break;
      }
      case "sort": {
        const parent = resolve(i, op.parent);
        const p = nodes[parent]!;
        if (p.type !== "page" && !CONTAINERS.has(p.type) && p.type !== "group") throw new OpError(i, `${p.name} (${p.type}) hat keine sortierbaren Ebenen`);
        if (p.autoLayout || p.grid) throw new OpError(i, `${p.name} hat Auto Layout bzw. Grid – dort ist die Reihenfolge das Layout (umsortieren mit move index)`);
        if (op.by !== "position" && op.by !== "name") throw new OpError(i, "by ist position oder name");
        index = refreshIndex();
        const kids = childrenOf(work, parent, index).filter((k) => !deleted.has(k.id));
        for (const [id, patch] of Object.entries(sortPositions(kids, op.by, op.direction ?? "asc"))) { put(id, patch); direct.add(id); }
        index = refreshIndex();
        sorts.push({ parent, by: op.by, direction: op.direction ?? "asc" });
        break;
      }
      case "component": {
        const id = resolve(i, op.id);
        const n = nodes[id]!;
        if (n.type === "component") break;
        if (n.type !== "frame") throw new OpError(i, `Nur Rahmen werden zur Komponente (${n.name} ist ${n.type}) – Ebenen vorher in einen Rahmen legen`);
        if (insideComponentOrInstance(n.parentId)) throw new OpError(i, "Komponenten lassen sich nicht in Komponenten anlegen");
        direct.add(id);
        put(id, { type: "component" });
        break;
      }
      case "property": {
        const compId = resolve(i, op.component);
        index = refreshIndex();
        const comp = nodes[compId]!;
        if (comp.type !== "component" && comp.type !== "component-set") throw new OpError(i, `${comp.name} ist keine Komponente`);
        const holderNode = comp.type === "component" && comp.parentId && nodes[comp.parentId]?.type === "component-set" ? nodes[comp.parentId]! : comp;
        if ((holderNode.componentProps ?? []).some((d) => normName(d.name) === normName(op.name))) throw new OpError(i, `Eigenschaft ${op.name} gibt es an ${holderNode.name} schon`);
        let layer: Node | undefined;
        if (op.bind) {
          const lid = resolve(i, op.bind);
          layer = nodes[lid]!;
          if (!isAncestor(holderNode.id, lid) || lid === holderNode.id) throw new OpError(i, `${layer.name} liegt nicht in ${holderNode.name}`);
          for (let a = layer.parentId ? nodes[layer.parentId] : undefined; a && a.id !== holderNode.id; a = a.parentId ? nodes[a.parentId] : undefined) if (a.type === "instance") throw new OpError(i, "Ebenen in Instanzen lassen sich nicht binden");
          if (op.type === "text" && layer.type !== "text") throw new OpError(i, `Text-Eigenschaften binden an Textebenen (${layer.name} ist ${layer.type})`);
          if (op.type === "instance-swap" && (layer.type !== "instance" || !layer.component)) throw new OpError(i, `Instance-Swap-Eigenschaften binden an Instanzen (${layer.name} ist ${layer.type})`);
          if (op.type === "slot" && layer.type !== "frame") throw new OpError(i, `Slots binden an Rahmen (${layer.name} ist ${layer.type})`);
        }
        if (op.type === "slot") {
          // Slot (wie Figma): der gebundene Rahmen ist ein freier Bereich, den jede Instanz mit eigenen Ebenen füllt
          if (!layer) throw new OpError(i, `${op.name}: Slot braucht bind (den Rahmen, der zum Slot wird)`);
          if (layer.propRefs?.slot) throw new OpError(i, `${layer.name} ist schon ein Slot`);
          const pid = opts.newId();
          put(holderNode.id, { componentProps: [...(holderNode.componentProps ?? []), { id: pid, name: op.name, type: "slot", default: "" }] });
          direct.add(holderNode.id);
          const targets = [layer, ...(holderNode.type === "component-set" ? variantCounterparts(work, layer.id, index, deleted).filter((c) => c.type === "frame" && !c.propRefs?.slot) : [])];
          for (const t of targets) put(t.id, { propRefs: { ...nodes[t.id]!.propRefs, slot: pid } });
          break;
        }
        if (op.type === "instance-swap") {
          // Symbol-Eigenschaft (wie Figma „Instance swap“): Standard ist die gebundene Instanz oder ein Tausch-Ziel
          if (!layer) throw new OpError(i, `${op.name}: Instance-Swap braucht bind (die Instanz, die getauscht wird)`);
          if (op.default !== undefined && (typeof op.default === "boolean")) throw new OpError(i, `${op.name}: Standard muss eine Komponente sein`);
          const def = op.default !== undefined ? swapTarget(i, op.default as SwapSpec, layer.component!.componentId).id : layer.component!.componentId;
          // bevorzugt: wie in Figma das Set (ohne Variantenwunsch), sonst die gewählte Komponente
          const preferred = (op.preferred ?? []).map((x) => { const v = swapTarget(i, x); const set = v.parentId ? nodes[v.parentId] : undefined; return typeof x === "string" && set?.type === "component-set" ? set.id : v.id; });
          const pid = opts.newId();
          put(holderNode.id, { componentProps: [...(holderNode.componentProps ?? []), { id: pid, name: op.name, type: "instance-swap", default: def, ...(preferred.length ? { preferred } : {}) }] });
          direct.add(holderNode.id);
          const targets = [layer, ...(holderNode.type === "component-set" ? variantCounterparts(work, layer.id, index, deleted).filter((c) => c.type === "instance" && !c.propRefs?.swap) : [])];
          for (const t of targets) {
            put(t.id, { propRefs: { ...nodes[t.id]!.propRefs, swap: pid } });
            if (nodes[t.id]!.component?.componentId !== def) put(t.id, apply(i, nodes[t.id]!, { swap: def }));
          }
          break;
        }
        const fallback = op.type === "text" ? (layer?.text?.characters ?? "Text") : (layer?.visible ?? true);
        const def = op.default ?? fallback;
        if (op.type === "text" && typeof def !== "string") throw new OpError(i, `${op.name}: Standardwert muss ein Text sein`);
        if (op.type === "boolean" && typeof def !== "boolean") throw new OpError(i, `${op.name}: Standardwert muss true oder false sein`);
        const pid = opts.newId();
        put(holderNode.id, { componentProps: [...(holderNode.componentProps ?? []), { id: pid, name: op.name, type: op.type, default: def as string | boolean }] });
        direct.add(holderNode.id);
        if (layer) {
          const field = op.type === "text" ? "characters" : "visible";
          // in Sets auch die entsprechenden Ebenen der anderen Varianten (gleicher Namenspfad und Typ, noch ungebunden)
          const targets = [layer, ...(holderNode.type === "component-set" ? variantCounterparts(work, layer.id, index, deleted).filter((c) => !c.propRefs?.[field]) : [])];
          for (const t of targets) {
            put(t.id, { propRefs: { ...nodes[t.id]!.propRefs, [field]: pid } });
            // die Ebene zeigt den Standardwert (wie nach dem Anlegen im Editor)
            if (op.type === "text" && t.text && t.text.characters !== def) { put(t.id, apply(i, nodes[t.id]!, { text: def as string })); setText(t.id); }
            if (op.type === "boolean" && t.visible !== def) put(t.id, { visible: def as boolean });
          }
        }
        break;
      }
      case "variants": {
        const ids = op.ids.map((r) => resolve(i, r));
        index = refreshIndex(); // Lagen und Namen aus vorherigen Befehlen (clone mit props)
        const e = combineAsVariants(work, ids, index, opts.newId);
        if (typeof e === "string") throw new OpError(i, e);
        const ref = op.ref?.replace(/^\$/, "");
        if (ref && refs[ref]) throw new OpError(i, `ref ${ref} ist schon vergeben`);
        const set = e.created[0]!;
        if (op.name) set.name = op.name;
        mark(set.id);
        nodes[set.id] = set;
        created.set(set.id, set); bornAt.set(set.id, i);
        touched.add(set.id);
        if (ref) refs[ref] = set.id;
        for (const [id, patch] of Object.entries(e.updated)) { put(id, patch); direct.add(id); }
        // Varianten frisch ohne Lage angelegt: das Set sucht sich am Ende einen freien Platz
        if (nodes[set.parentId!]?.type === "page" && ids.every((x) => autoPlace.has(x))) autoPlace.add(set.id);
        index = refreshIndex();
        break;
      }
      case "page": {
        const ref = op.ref?.replace(/^\$/, "");
        if (ref && refs[ref]) throw new OpError(i, `ref ${ref} ist schon vergeben`);
        const id = opts.newId();
        const bg = op.background ? parseColor(op.background) : undefined;
        if (op.background && !bg) throw new OpError(i, `Farbe ${op.background} ist kein Hex-Wert`);
        const page: Node = {
          id, type: "page", name: op.name, parentId: doc.rootId, position: positionAt(doc.rootId, undefined), visible: true, locked: false, opacity: 1, blendMode: "normal",
          transform: [1, 0, 0, 1, 0, 0], size: { x: 0, y: 0 }, fills: [], effects: [], clipsContent: false, isMask: false, ...(bg ? { background: bg } : {}),
        };
        mark(id);
        nodes[id] = page;
        created.set(id, page);
        touched.add(id);
        if (ref) refs[ref] = id;
        index = refreshIndex();
        break;
      }
      case "variables": {
        // genauer Name bzw. ID vor ähnlichem Namen – „Global“ darf nicht „ Global“ treffen, wenn es beide gibt
        const own = Object.values(cols).filter((c) => !c.library);
        let col = own.find((c) => c.id === op.collection) ?? own.find((c) => c.name === op.collection);
        if (!col) {
          const similar = own.filter((c) => normName(c.name) === normName(op.collection));
          if (similar.length > 1) throw new OpError(i, `Collection „${op.collection}“ ist mehrdeutig (${similar.map((c) => `„${c.name}“ ${c.id}`).join(", ")}) – genauen Namen oder ID angeben`);
          col = similar[0];
        }
        if (op.delete) {
          if (!col) throw new OpError(i, `Collection „${op.collection}“ gibt es nicht`);
          const c = col;
          const left = Object.values(vars).filter((v) => v.collectionId === c.id && !(op.variables?.[v.name]?.delete));
          if (left.length) throw new OpError(i, `Collection „${c.name}“ enthält noch ${left.length} Variablen – erst löschen oder verschieben`);
        }
        if (!col) {
          const modes = (op.modes?.length ? op.modes : ["Standard"]).map((name) => ({ id: opts.newId(), name }));
          col = { id: opts.newId(), name: op.collection, modes, defaultModeId: modes[0]!.id };
        } else if (op.modes) {
          const missing = op.modes.filter((m) => !col!.modes.some((x) => normName(x.name) === normName(m)));
          if (missing.length) col = { ...col, modes: [...col.modes, ...missing.map((name) => ({ id: opts.newId(), name }))] };
        }
        if (op.breakpoints) {
          const bp: Record<string, number> = { ...col.breakpoints };
          for (const [m, w] of Object.entries(op.breakpoints)) { const mode = col.modes.find((x) => normName(x.name) === normName(m)); if (!mode) throw new OpError(i, `Mode ${m} gibt es in ${col.name} nicht`); bp[mode.id] = w; }
          col = { ...col, breakpoints: bp };
        }
        cols[col.id] = col; newCols[col.id] = col;
        const c = col;
        const modeId = (m: string) => { const mode = c.modes.find((x) => normName(x.name) === normName(m)); if (!mode) throw new OpError(i, `Mode ${m} gibt es in ${c.name} nicht`); return mode.id; };
        for (const [name, def] of Object.entries(op.variables ?? {})) {
          const old = Object.values(vars).find((v) => v.collectionId === c.id && v.name === name);
          if (def.delete) {
            if (!old) throw new OpError(i, `Variable ${name} gibt es in ${c.name} nicht`);
            const u = variableUses(work, old.id);
            if (u.paints + u.aliases + u.numbers + u.styles) throw new OpError(i, `Variable ${name} wird noch verwendet (${u.paints} Farben, ${u.numbers} weitere Bindungen, ${u.aliases} Aliase bzw. Ausdrücke, ${u.styles} Stile) – erst lösen`);
            delete vars[old.id]; delete newVars[old.id]; removedVars.add(old.id);
            continue;
          }
          if (!old && def.value === undefined && def.values === undefined && def.alias === undefined && def.aliases === undefined) {
            throw new OpError(i, `Variable ${name} gibt es in ${c.name} nicht – zum Anlegen value, values oder alias angeben`);
          }
          const aliasTarget = (key: string) => {
            const t = findVariable(work, key);
            if (!t) throw new OpError(i, `${name}: Alias-Ziel ${key} nicht gefunden oder mehrdeutig (ID oder „Collection/Name“ angeben)`);
            // keine Kreise: das Ziel darf nicht (über Aliase) auf diese Variable zeigen
            for (let cur: Variable | undefined = t, k = 0; cur && k < 50; k++) {
              if (old && cur.id === old.id) throw new OpError(i, `${name}: Alias auf ${key} ergäbe einen Kreis`);
              const next = Object.values(cur.valuesByMode).find((x) => x && typeof x === "object" && "alias" in x) as { alias: string } | undefined;
              cur = next ? vars[next.alias] : undefined;
            }
            return t;
          };
          const firstAlias = def.alias ?? Object.values(def.aliases ?? {})[0];
          const sample = def.value ?? Object.values(def.values ?? {})[0];
          const type: Variable["type"] = def.type ?? old?.type ?? (firstAlias !== undefined && sample === undefined ? aliasTarget(firstAlias).type : typeof sample === "number" ? "number" : typeof sample === "boolean" ? "boolean" : typeof sample === "string" && parseColor(sample) ? "color" : "string");
          const conv = (v: string | number | boolean) => {
            if (type === "color") { const col2 = typeof v === "string" ? parseColor(v) : undefined; if (!col2) throw new OpError(i, `${name}: ${String(v)} ist keine Farbe`); return col2; }
            if (type === "number" && typeof v !== "number") throw new OpError(i, `${name}: Zahl erwartet`);
            if (type === "boolean" && typeof v !== "boolean") throw new OpError(i, `${name}: true oder false erwartet`);
            return type === "string" ? String(v) : v;
          };
          const valuesByMode: Record<string, unknown> = { ...old?.valuesByMode };
          if (def.value !== undefined) for (const m of c.modes) valuesByMode[m.id] = conv(def.value);
          for (const [m, v] of Object.entries(def.values ?? {})) valuesByMode[modeId(m)] = conv(v);
          const alias = (key: string) => { const t = aliasTarget(key); if (t.type !== type) throw new OpError(i, `${name}: Alias-Ziel ${t.name} ist ${t.type}, erwartet ${type}`); return { alias: t.id }; };
          if (def.alias !== undefined) for (const m of c.modes) valuesByMode[m.id] = alias(def.alias);
          for (const [m, k] of Object.entries(def.aliases ?? {})) valuesByMode[modeId(m)] = alias(k);
          for (const m of c.modes) if (valuesByMode[m.id] === undefined) valuesByMode[m.id] = valuesByMode[c.defaultModeId ?? c.modes[0]!.id] ?? Object.values(valuesByMode)[0];
          const v: Variable = { ...(old ?? { id: opts.newId(), name, collectionId: c.id }), type, valuesByMode, ...(def.description ? { description: def.description } : {}) };
          if (def.rename !== undefined) {
            if (!def.rename.trim()) throw new OpError(i, `${name}: neuer Name darf nicht leer sein`);
            if (Object.values(vars).some((x) => x.collectionId === c.id && x.name === def.rename && x.id !== v.id)) throw new OpError(i, `${def.rename} gibt es in ${c.name} schon`);
            v.name = def.rename;
          }
          if (def.scopes !== undefined) {
            const allowed = new Set<string>(["ALL_SCOPES", ...SCOPES_BY_TYPE[type].map((x) => x.scope)]);
            const bad = def.scopes.filter((x) => !allowed.has(x));
            if (bad.length) throw new OpError(i, `${name}: Scope ${bad.join(", ")} passt nicht zu ${type} (möglich: ${[...allowed].join(", ")})`);
            v.scopes = def.scopes as VariableScope[];
          }
          if (def.codeSyntax !== undefined) {
            const cs: Record<string, string> = { ...v.codeSyntax };
            for (const [k, x] of Object.entries(def.codeSyntax)) {
              if (!["WEB", "ANDROID", "iOS"].includes(k)) throw new OpError(i, `${name}: codeSyntax kennt WEB, ANDROID und iOS (nicht ${k})`);
              if (x) cs[k] = x; else delete cs[k];
            }
            if (Object.keys(cs).length) v.codeSyntax = cs; else delete v.codeSyntax;
          }
          vars[v.id] = v; newVars[v.id] = v;
        }
        if (op.delete) { delete cols[c.id]; delete newCols[c.id]; removedCols.add(c.id); }
        break;
      }
      case "updatePage": {
        const id = resolve(i, op.id);
        const n = nodes[id]!;
        if (n.type !== "page") throw new OpError(i, `${n.name} ist keine Seite (${n.type})`);
        const patch: Partial<Node> = {};
        if (op.name !== undefined) { if (!op.name.trim()) throw new OpError(i, "Seitenname darf nicht leer sein"); patch.name = op.name; }
        if (op.background !== undefined) {
          if (op.background === null) patch.background = undefined;
          else { const bg = parseColor(op.background); if (!bg) throw new OpError(i, `Farbe ${op.background} ist kein Hex-Wert`); patch.background = bg; }
        }
        if (op.index !== undefined) patch.position = positionAt(doc.rootId, op.index, id);
        if (!Object.keys(patch).length) throw new OpError(i, "updatePage ohne Änderung (name, background oder index)");
        direct.add(id);
        put(id, patch);
        if (patch.position) index = refreshIndex();
        break;
      }
      case "deletePage": {
        const id = resolve(i, op.id);
        const n = nodes[id]!;
        if (n.type !== "page") throw new OpError(i, `${n.name} ist keine Seite (${n.type})`);
        if (op.confirmName !== n.name) throw new OpError(i, `confirmName muss genau „${n.name}“ lauten (Schutz vor versehentlichem Löschen)`);
        const pages = childrenOf(work, doc.rootId, index).filter((x) => x.type === "page" && !deleted.has(x.id));
        if (pages.length <= 1 || (!n.internal && pages.filter((x) => !x.internal && x.id !== id).length === 0)) throw new OpError(i, "Die letzte Seite lässt sich nicht löschen");
        if (n.internal && !op.force) throw new OpError(i, `${n.name} ist eine interne Seite (z. B. übernommene Bibliothekskomponenten) – nur mit force: true löschen`);
        const sub = new Set<NodeId>();
        const stack = [id];
        while (stack.length) { const x = stack.pop()!; sub.add(x); for (const k of index.get(x) ?? []) stack.push(k.id); }
        const comps = new Set([...sub].filter((x) => nodes[x]?.type === "component"));
        if (comps.size && !op.force) {
          const users = Object.values(nodes).filter((x) => x.type === "instance" && x.component && comps.has(x.component.componentId) && !sub.has(x.id) && !deleted.has(x.id));
          if (users.length) throw new OpError(i, `Auf ${n.name} liegen Komponenten mit ${users.length} Instanzen außerhalb der Seite (z. B. ${users.slice(0, 3).map((u) => `„${u.name}“ ${u.id}`).join(", ")}) – die Instanzen würden ihre Komponente verlieren; nur mit force: true löschen`);
        }
        for (const x of sub) deleted.add(x);
        break;
      }
      case "updateProperty":
      case "deleteProperty": {
        const compId = resolve(i, op.component);
        index = refreshIndex();
        const comp = nodes[compId]!;
        if (comp.type !== "component" && comp.type !== "component-set") throw new OpError(i, `${comp.name} ist keine Komponente`);
        const holder = comp.type === "component" && comp.parentId && nodes[comp.parentId]?.type === "component-set" ? nodes[comp.parentId]! : comp;
        const defs = holder.componentProps ?? [];
        const d = defs.find((x) => x.id === op.name) ?? defs.find((x) => normName(x.name) === normName(op.name));
        if (!d) {
          const axes = holder.type === "component-set" ? new Set(childrenOf(work, holder.id, index).flatMap((v) => Object.keys(parseVariantName(v.name)))) : new Set<string>();
          if ([...axes].some((a) => normName(a) === normName(op.name))) throw new OpError(i, `${op.name} ist eine Varianten-Eigenschaft – sie steht in den Variantennamen („${op.name}=…“); dort per update name ändern`);
          throw new OpError(i, `Eigenschaft ${op.name} gibt es an ${holder.name} nicht (vorhanden: ${defs.map((x) => x.name).join(", ") || "keine"})`);
        }
        direct.add(holder.id);
        // Ebenen der Komponente (bzw. aller Varianten), die an die Eigenschaft gebunden sind
        const bound: Node[] = [];
        const stack = [...childrenOf(work, holder.id, index)];
        while (stack.length) { const k = stack.pop()!; if (k.propRefs && Object.values(k.propRefs).includes(d.id)) bound.push(k); if (k.type !== "instance") stack.push(...childrenOf(work, k.id, index)); }
        if (op.op === "deleteProperty") {
          const rest = defs.filter((x) => x.id !== d.id);
          put(holder.id, { componentProps: rest.length ? rest : undefined });
          for (const k of bound) {
            const refs2 = Object.fromEntries(Object.entries(k.propRefs ?? {}).filter(([, v]) => v !== d.id));
            put(k.id, { propRefs: Object.keys(refs2).length ? refs2 : undefined });
          }
          const variants = new Set([holder.id, ...childrenOf(work, holder.id, index).map((v) => v.id)]);
          for (const inst of Object.values(nodes)) {
            if (inst.type !== "instance" || !inst.component?.props || inst.component.props[d.id] === undefined || !variants.has(inst.component.componentId) || deleted.has(inst.id)) continue;
            const { [d.id]: _gone, ...props } = inst.component.props;
            put(inst.id, { component: { ...inst.component, ...(Object.keys(props).length ? { props } : { props: undefined }) } });
            relayoutInstance(inst.id);
          }
          break;
        }
        const next: ComponentPropDef = { ...d };
        if (op.newName !== undefined) {
          if (!op.newName.trim()) throw new OpError(i, "newName darf nicht leer sein");
          if (defs.some((x) => x.id !== d.id && normName(x.name) === normName(op.newName!))) throw new OpError(i, `Eigenschaft ${op.newName} gibt es an ${holder.name} schon`);
          next.name = op.newName;
        }
        if (op.default !== undefined) {
          if (d.type === "slot") throw new OpError(i, "Slots haben keinen Standardwert");
          if (d.type === "instance-swap") next.default = swapTarget(i, op.default as SwapSpec, typeof d.default === "string" ? d.default : undefined).id;
          else next.default = propValue(i, d, op.default, undefined);
        }
        if (op.preferred !== undefined) {
          if (d.type !== "instance-swap") throw new OpError(i, "preferred nur bei Instance-Swap-Eigenschaften");
          if (op.preferred === null || !op.preferred.length) delete next.preferred;
          else next.preferred = op.preferred.map((x) => { const v = swapTarget(i, x); const set = v.parentId ? nodes[v.parentId] : undefined; return typeof x === "string" && set?.type === "component-set" ? set.id : v.id; });
        }
        if (op.description !== undefined) { if (op.description) next.description = op.description; else delete next.description; }
        put(holder.id, { componentProps: defs.map((x) => (x.id === d.id ? next : x)) });
        // gebundene Ebenen zeigen den neuen Standardwert (wie im Editor)
        if (op.default !== undefined) for (const k of bound) {
          if (d.type === "text" && k.propRefs?.characters === d.id && k.text && k.text.characters !== next.default) { put(k.id, apply(i, nodes[k.id]!, { text: next.default as string })); setText(k.id); }
          if (d.type === "boolean" && k.propRefs?.visible === d.id && k.visible !== next.default) put(k.id, { visible: next.default as boolean });
          if (d.type === "instance-swap" && k.propRefs?.swap === d.id && k.component?.componentId !== next.default) put(k.id, apply(i, nodes[k.id]!, { swap: next.default as string }));
        }
        break;
      }
      case "style": {
        const kind = op.type === "text" ? "text" as const : op.type === "effect" ? "effect" as const : "fill" as const;
        const existing = Object.values(styles).find((x) => x.type === op.type && x.name === op.name && !x.library);
        if (op.delete) {
          if (!existing) throw new OpError(i, `Stil ${op.name} (${op.type}) gibt es nicht`);
          const uses = styleUses(work, existing.id);
          if (uses.length) throw new OpError(i, `Stil ${op.name} wird von ${uses.length} Ebenen verwendet – vorher lösen (fillStyle bzw. textStyle: null)`);
          delete styles[existing.id]; delete newStyles[existing.id]; removedStyles.add(existing.id);
          break;
        }
        const sid = existing?.id ?? opts.newId();
        let st: Style | undefined;
        if (op.from) {
          const src = nodes[resolve(i, op.from)]!;
          st = styleFromNode(src, kind, sid, op.name);
          if (!st) throw new OpError(i, `${src.name} hat keine Werte für einen ${op.type === "text" ? "Textstil" : op.type === "effect" ? "Effektstil" : "Farbstil"}`);
        } else if (op.type === "paint") {
          const c = op.color ? parseColor(op.color) : undefined;
          if (!c) throw new OpError(i, `Farbstil ${op.name}: color (Hex) oder from angeben`);
          st = { id: sid, name: op.name, type: "paint", paints: [solid(c)] };
        } else if (op.type === "text") {
          const t = op.text;
          if (!t?.fontFamily || !t.fontSize) throw new OpError(i, `Textstil ${op.name}: text {fontFamily, fontSize, …} oder from angeben`);
          const fontStyle = t.fontStyle ?? "Regular";
          st = { id: sid, name: op.name, type: "text", text: {
            fontFamily: t.fontFamily, fontStyle, fontWeight: t.fontWeight ?? fontStylePatch({ fontStyle }).fontWeight!, fontSize: t.fontSize,
            lineHeight: t.lineHeight === undefined || t.lineHeight === "auto" ? { value: 0, unit: "auto" } : { value: t.lineHeight, unit: "px" },
            letterSpacing: { value: t.letterSpacing ?? 0, unit: "px" },
          } };
        } else throw new OpError(i, `Effektstil ${op.name}: from (Ebene mit Effekten) angeben`);
        const { id: _i, name: _n, type: _t, paints: _p, text: _x, effects: _e, grids: _g, paragraphSpacing: _ps, ...meta } = existing ?? ({} as Partial<Style>);
        const out: Style = { ...meta, ...st };
        if (op.description !== undefined) { if (op.description) out.description = op.description; else delete out.description; }
        styles[sid] = out; newStyles[sid] = out;
        // geänderter Stil: verknüpfte Ebenen folgen
        if (existing) {
          const ch = styleChanges(work, sid);
          for (const [nid, patch] of Object.entries(ch.updates)) put(nid, patch);
          for (const t of ch.texts) setText(t);
        }
        break;
      }
      case "delete": {
        const id = resolve(i, op.id);
        const n = nodes[id]!;
        if (n.type === "document" || n.type === "page") throw new OpError(i, "Dokument und Seiten lassen sich so nicht löschen (Seiten: deletePage)");
        const stack = [id];
        while (stack.length) {
          const x = stack.pop()!;
          deleted.add(x);
          for (const k of index.get(x) ?? []) stack.push(k.id);
        }
        if (n.parentId) touched.add(n.parentId);
        if (n.slotOf && n.parentId) slots.add(`${n.parentId}\u0000${n.slotOf}`);
        break;
      }
    }
  });

  /** Eine Aktion aus Befehlen (Kurzform am Eintrag oder Eintrag in actions bzw. in Zweigen) */
  const opAction = (i: number, x: OpAction, host: () => Node, depth = 0): PrototypeAction => {
    const kinds = (["navigate", "overlay", "swapOverlay", "back", "close", "url", "setMode", "changeTo", "scrollTo", "setVariable", "keyboard", "conditional", "video", "playAnimation"] as const).filter((k) => x[k] !== undefined && x[k] !== false);
    if (kinds.length > 1) throw new OpError(i, `Eine Aktion je Eintrag – hier ${kinds.join(", ")}; mehrere Aktionen als actions: [{…}, {…}]`);
    let transition: PrototypeTransition | undefined;
    if (x.transition) {
      if (!TRANSITIONS.has(x.transition)) throw new OpError(i, `Übergang ${x.transition} unbekannt`);
      transition = { type: x.transition, duration: x.duration ?? 0.3, ...(x.direction ? { direction: x.direction } : {}) };
      if (x.easing !== undefined) {
        const e = typeof x.easing === "string" ? OP_EASINGS[x.easing] : x.easing;
        if (!e || e.length !== 4 || e.some((v) => !Number.isFinite(v))) throw new OpError(i, `Verlauf ${String(x.easing)} unbekannt (${Object.keys(OP_EASINGS).join(", ")} oder [x1, y1, x2, y2])`);
        transition.easing = [e[0]!, e[1]!, e[2]!, e[3]!];
      }
      if (x.spring !== undefined) {
        const sp = typeof x.spring === "string" ? (SPRING_PRESETS as Record<string, Spring>)[x.spring] : x.spring;
        if (!sp || !(sp.mass > 0) || !(sp.stiffness > 0) || !(sp.damping >= 0)) throw new OpError(i, `Feder ${typeof x.spring === "string" ? x.spring : "?"} unbekannt (${Object.keys(SPRING_PRESETS).join(", ")} oder { mass, stiffness, damping })`);
        transition.spring = { mass: sp.mass, stiffness: sp.stiffness, damping: sp.damping };
      }
    }
    const expr = (text: string, what: string) => { try { return parseExpr(text, work); } catch (e) { throw new OpError(i, `${what}: ${e instanceof ExprError ? e.message : String(e)}`); } };
    const overlayExtras = (action: PrototypeAction) => {
      if (x.overlayBySize) {
        const by: Partial<Record<SizeClass, NodeId>> = {};
        for (const [cls, ref] of Object.entries(x.overlayBySize)) {
          if (!["compact", "regular", "wide"].includes(cls)) throw new OpError(i, `Größenklasse ${cls} unbekannt (compact, regular, wide)`);
          if (ref) by[cls as SizeClass] = resolve(i, ref);
        }
        if (Object.keys(by).length) action.adaptive = by;
      }
      if (x.sheet) {
        const { on, detents, ...rest } = x.sheet;
        if (detents?.some((d) => d <= 0 || d > 1)) throw new OpError(i, "Rastpunkte des Sheets liegen zwischen 0 und 1");
        action.sheet = { detents: detents?.length ? detents : [0.5, 0.95], ...rest };
        if (on?.length) action.sheetOn = on;
      }
      if (x.overlaySettings) {
        const { background, ...rest } = x.overlaySettings;
        const ov: OverlaySettings = { ...rest };
        if (background === null) ov.background = null;
        else if (background !== undefined) { const c = parseColor(background); if (!c) throw new OpError(i, `Farbe ${background} ist kein Hex-Wert`); ov.background = c; }
        action.overlay = ov;
      }
    };
    let action: PrototypeAction;
    if (x.navigate) action = { type: "navigate", target: resolve(i, x.navigate), ...(x.preserveScroll ? { preserveScroll: true } : {}) };
    else if (x.overlay) { action = { type: "overlay", target: resolve(i, x.overlay) }; overlayExtras(action); }
    else if (x.swapOverlay) { action = { type: "swap-overlay", target: resolve(i, x.swapOverlay) }; overlayExtras(action); }
    else if (x.back) action = { type: "back" };
    else if (x.close) action = { type: "close" };
    else if (x.url) action = { type: "url", url: x.url };
    else if (x.scrollTo) action = { type: "scroll-to", target: resolve(i, x.scrollTo), ...(x.offset ? { offset: { x: x.offset.x, y: x.offset.y } } : {}) };
    else if (x.keyboard) action = { type: "keyboard", keyboard: x.keyboard };
    else if (x.playAnimation) action = { type: "play-animation", target: resolve(i, x.playAnimation) };
    else if (x.video) action = { type: "video", target: resolve(i, x.video.target), video: x.video.command, ...(x.video.time !== undefined ? { time: x.video.time } : {}) };
    else if (x.setVariable) {
      const want = normName(x.setVariable.variable);
      const v = vars[x.setVariable.variable] ?? Object.values(vars).find((y) => normName(y.name) === want || normName(`${cols[y.collectionId]?.name ?? ""}/${y.name}`) === want);
      if (!v) throw new OpError(i, `Variable ${x.setVariable.variable} nicht gefunden`);
      if (v.type === "color") throw new OpError(i, "Farbvariablen lassen sich nicht setzen (setMode verwenden)");
      action = { type: "set-variable", variableId: v.id, value: expr(x.setVariable.value, "setVariable.value") };
    } else if (x.conditional) {
      if (depth > 8) throw new OpError(i, "Bedingungen zu tief verschachtelt (höchstens 8 Ebenen)");
      if (!x.conditional.length) throw new OpError(i, "conditional braucht mindestens einen Zweig");
      action = { type: "conditional", branches: x.conditional.map((b) => ({ ...(b.if?.trim() ? { condition: expr(b.if, "conditional.if") } : {}), actions: b.actions.map((a) => opAction(i, a, host, depth + 1)) })) };
    } else if (x.setMode) {
      const col = Object.values(cols).find((c) => c.id === x.setMode!.collection || normName(c.name) === normName(x.setMode!.collection));
      const mode = col?.modes.find((m) => m.id === x.setMode!.mode || normName(m.name) === normName(x.setMode!.mode));
      if (!col || !mode) throw new OpError(i, `Mode ${x.setMode.collection}/${x.setMode.mode} nicht gefunden`);
      action = { type: "set-mode", collectionId: col.id, modeId: mode.id };
    } else if (x.changeTo) {
      let target: NodeId | undefined;
      if (typeof x.changeTo === "string") target = resolve(i, x.changeTo);
      else {
        const n = host();
        const comp = n.type === "instance" ? nodes[n.component!.componentId] : n.type === "component" ? n : undefined;
        const set = comp?.parentId ? nodes[comp.parentId] : undefined;
        if (!comp || set?.type !== "component-set") throw new OpError(i, `changeTo mit Variantenwerten nur an Varianten oder ihren Instanzen (${n.name})`);
        target = pickVariant(work, set, { ...parseVariantName(comp.name), ...x.changeTo }, index)?.id;
      }
      if (!target) throw new OpError(i, "Variante für changeTo nicht gefunden");
      action = { type: "change-to", target };
    } else throw new OpError(i, "Interaktion ohne Aktion (navigate, overlay, swapOverlay, back, close, changeTo, url, setMode, scrollTo, setVariable, keyboard, conditional, video, playAnimation)");
    if (transition) action.transition = transition;
    return action;
  };

  // Interaktionen: Ziele auflösen (auch später im Satz angelegte)
  for (const { i, id, list, path } of links) {
    if (!nodes[id] || deleted.has(id)) continue;
    // Ebene, an der die Interaktion hängt (für „Variante wechseln“ mit Variantenwerten)
    const host = (): Node => (path ? findByAddress(work, `${id};${path.join("/")}`, index)?.node : undefined) ?? nodes[id]!;
    const interactions: PrototypeInteraction[] = list.map((x) => {
      if (x.trigger && !PROTO_TRIGGERS.has(x.trigger)) throw new OpError(i, `Auslöser ${x.trigger} unbekannt`);
      const actions = x.actions?.length ? x.actions.map((a) => opAction(i, a, host)) : [opAction(i, x, host)];
      const trigger = x.trigger ?? "click";
      return {
        trigger,
        ...(x.delay !== undefined ? { delay: x.delay } : {}),
        ...(trigger === "key" ? { key: x.key ?? "ArrowRight" } : {}),
        actions,
      };
    });
    if (path) {
      const o = nodes[id]!;
      if (!o.component) throw new OpError(i, `${o.name} ist keine Instanz`);
      put(id, { component: { ...o.component, overrides: setOverride(o.component.overrides, path, { prototype: { interactions } }) } });
    } else put(id, { prototype: { ...nodes[id]!.prototype, interactions } });
  }
  // Gelöschte aus dem Arbeitsstand entfernen, dann Auto Layout nachziehen
  for (const id of deleted) { mark(id); delete nodes[id]; created.delete(id); delete updated[id]; touched.delete(id); }
  index = refreshIndex();
  // Gestreckte Texte werden neu gesetzt; ändert sich dadurch ihre Höhe, muss das Layout noch einmal nachziehen
  const settle = (start: NodeId[]) => {
    let pending = start.filter((id) => nodes[id]);
    for (let round = 0; pending.length && round < 4; round++) {
      const flow = reflow(work, pending, index);
      pending = [];
      for (const [id, p] of Object.entries(flow)) {
        const prev = nodes[id]?.size;
        put(id, p);
        const n = nodes[id]!;
        // Instanz vom Elternrahmen vergrößert (Füllen, Strecken): Innenleben neu legen, sonst steht etwa die
        // Beschriftung eines gestreckten Knopfes noch an der Stelle der Anfangsbreite
        if (p.size && n.type === "instance" && n.component && prev && (prev.x !== p.size.x || prev.y !== p.size.y)) {
          relayoutInstance(id);
          const now = nodes[id]!.size;
          if (now.x !== p.size.x || now.y !== p.size.y) pending.push(id);
          continue;
        }
        if (!p.size || n.type !== "text" || n.text?.autoResize === "width-and-height") continue;
        const before = n.size;
        setText(id);
        if (Math.abs(nodes[id]!.size.y - before.y) > 0.01) pending.push(id);
      }
    }
  };
  settle([...touched]);
  // Slots: Inhalt neu legen, wenn er sich geändert hat (Auto Layout des Slot-Rahmens)
  for (const t of touchedSlots(work, touched)) slots.add(`${t.instanceId}\u0000${t.propId}`);
  if (slots.size) {
    index = refreshIndex();
    for (const key of slots) {
      const [inst, pid] = key.split("\u0000") as [NodeId, string];
      if (!nodes[inst] || deleted.has(inst)) continue;
      for (const [k, p] of Object.entries(layoutSlot(work, inst, pid, index))) {
        const prev = nodes[k]?.size;
        put(k, p);
        // vom Slot vergrößerte Instanz (Füllen, Strecken): Innenleben neu legen wie im Elternrahmen
        const n = nodes[k];
        if (p.size && prev && n?.type === "instance" && n.component && (prev.x !== p.size.x || prev.y !== p.size.y)) relayoutInstance(k);
      }
    }
    settle([...slots].map((k) => k.split("\u0000")[0]!).flatMap((inst) => (index.get(inst) ?? []).map((c) => c.id)));
  }
  // Geänderte Komponenten: ihre Instanzen folgen (Wurzelfelder wie Auto Layout und Größe, dann neu legen) – wie im Editor
  const comps = new Set<NodeId>();
  for (const id of touched) {
    for (let n = nodes[id], i = 0; n && i < 200; n = n.parentId ? nodes[n.parentId] : undefined, i++) {
      if (n.type === "instance" && n.id !== id) break;
      if (n.type === "component") { comps.add(n.id); break; }
    }
  }
  if (comps.size) {
    // in diesem Plan angelegte oder geänderte Instanzen mit Eigenschaften: Texte wurden vor dem Layout der Komponente
    // gesetzt (z. B. gestreckte Titel noch in Anfangsbreite) – jetzt mit den fertigen Maßen neu setzen
    const again: NodeId[] = [];
    for (const inst of Object.values(nodes)) {
      if (inst.type !== "instance" || !inst.component || !touched.has(inst.id) || !Object.keys(inst.component.props ?? {}).length) continue;
      if (!comps.has(inst.component.componentId)) continue;
      relayoutInstance(inst.id);
      again.push(inst.id);
    }
    if (again.length) settle(again);
    for (const inst of Object.values(nodes)) {
      if (inst.type !== "instance" || !inst.component || !comps.has(inst.component.componentId) || touched.has(inst.id)) continue;
      const before = doc.nodes[inst.component.componentId], comp = nodes[inst.component.componentId]!;
      const follow = before ? followComponent(inst, before, comp) : {};
      if (Object.keys(follow).length) put(inst.id, follow);
      relayoutInstance(inst.id);
    }
  }
  // Komponentensets wachsen mit ihren Varianten
  const sets = new Set([...touched].map((id) => nodes[id]).flatMap((n) => (n?.type === "component-set" ? [n.id] : n?.parentId && nodes[n.parentId]?.type === "component-set" ? [n.parentId] : [])));
  for (const sid of sets) for (const [id, p] of Object.entries(fitVariantSet(work, sid, index))) put(id, p);
  index = refreshIndex();
  // Neue Sections ohne Größe: an die Kinder anpassen (rechts/unten 40 px Rand; Kinder bleiben, wo sie sind)
  for (const id of fitSections) {
    const s = nodes[id];
    const kids = s ? childrenOf(work, id, index).filter((k) => k.visible) : [];
    if (!s || !kids.length) continue;
    const boxes = kids.map(canvasBox);
    put(id, { size: { x: Math.max(100, Math.round(Math.max(...boxes.map((b) => b.x + b.w)) + 40)), y: Math.max(100, Math.round(Math.max(...boxes.map((b) => b.y + b.h)) + 40)) } });
  }
  if (fitSections.size) index = refreshIndex();
  // Freier Platz für neue oberste Ebenen ohne x/y (in Reihenfolge des Anlegens; schon gesetzte zählen als Hindernis)
  for (const id of autoPlace) {
    const n = nodes[id];
    if (!n || !n.parentId || nodes[n.parentId]?.type !== "page") continue;
    const born = bornAt.get(id) ?? Infinity;
    const others = childrenOf(work, n.parentId, index).filter((k) => k.id !== id && k.type !== "slice" && (!autoPlace.has(k.id) || placed.has(k.id)) && (bornAt.get(k.id) ?? -1) <= born).map((k) => canvasBox(nodes[k.id] ?? k));
    const box = canvasBox(n);
    const spot = freeSpotRight(others, { x: box.w, y: box.h });
    placed.add(id);
    if (Math.abs(spot.x - box.x) < 0.01 && Math.abs(spot.y - box.y) < 0.01) continue;
    put(id, { transform: transformAt(n, spot) });
    index = refreshIndex();
  }
  if (placed.size) for (const so of sorts) {
    if (!nodes[so.parent] || deleted.has(so.parent)) continue;
    const kids = childrenOf(work, so.parent, index).filter((k) => !deleted.has(k.id));
    for (const [id, patch] of Object.entries(sortPositions(kids, so.by, so.direction))) put(id, patch);
    index = refreshIndex();
  }
  // Neue Überlappungen auf oberster Ebene (gewachsen, angelegt, verschoben): als Hinweis melden
  const tops = new Map<NodeId, Set<NodeId>>();
  for (const id of touched) {
    let n = nodes[id];
    for (let k = 0; n?.parentId && nodes[n.parentId]?.type !== "page" && k < 200; k++) n = nodes[n.parentId];
    if (!n?.parentId || nodes[n.parentId]?.type !== "page" || nodes[n.parentId]!.internal) continue;
    if (!tops.has(n.parentId)) tops.set(n.parentId, new Set());
    tops.get(n.parentId)!.add(n.id);
  }
  for (const [pageId, mine] of tops) {
    const before = new Set(canvasOverlaps(index0.get(pageId) ?? []).map((o) => overlapKey(o.below.id, o.above.id)));
    for (const o of canvasOverlaps(childrenOf(work, pageId, index))) {
      if (before.has(overlapKey(o.below.id, o.above.id)) || !(mine.has(o.below.id) || mine.has(o.above.id))) continue;
      const cause = (x: Node) => {
        const old = doc.nodes[x.id];
        if (!old) return `„${x.name}“ (neu)`;
        return old.size.x !== x.size.x || old.size.y !== x.size.y ? `„${x.name}“ (gewachsen von ${Math.round(old.size.x)} × ${Math.round(old.size.y)} auf ${Math.round(x.size.x)} × ${Math.round(x.size.y)})` : `„${x.name}“`;
      };
      const [mover, other] = mine.has(o.above.id) ? [o.above, o.below] : [o.below, o.above];
      warnings.push(`Überlappung auf oberster Ebene: ${cause(mover)} überdeckt jetzt ${cause(other)} um ${o.w} × ${o.h} px – verschieben (x/y), Größe begrenzen oder in eine eigene Section legen (lint_file: frame-overlap)`);
    }
  }
  return {
    created: [...created.values()], updated, deleted: [...deleted].filter((id) => doc.nodes[id]), paths, refs, touched: [...touched], direct: [...direct].filter((id) => !deleted.has(id) && !created.has(id)),
    ...(Object.keys(newVars).length ? { variables: newVars } : {}), ...(Object.keys(newCols).length ? { variableCollections: newCols } : {}),
    ...(removedVars.size ? { removedVariables: [...removedVars] } : {}), ...(removedCols.size ? { removedCollections: [...removedCols] } : {}),
    ...(Object.keys(newStyles).length ? { styles: newStyles } : {}), ...(removedStyles.size ? { removedStyles: [...removedStyles] } : {}),
    ...(warnings.length ? { warnings } : {}),
  };
}

/** Plan auf ein Dokument anwenden (Vorschau, Tests); das Original bleibt unverändert */
export function applyPlan(doc: MoqliDocument, plan: Pick<OpPlan, "created" | "updated" | "deleted" | "paths" | "variables" | "variableCollections"> & Partial<Pick<OpPlan, "removedVariables" | "removedCollections" | "styles" | "removedStyles">>): MoqliDocument {
  const nodes = { ...doc.nodes };
  for (const id of plan.deleted) delete nodes[id];
  for (const [id, p] of Object.entries(plan.updated)) if (nodes[id]) nodes[id] = { ...nodes[id]!, ...p };
  for (const n of plan.created) nodes[n.id] = n;
  const variables = { ...doc.variables, ...plan.variables };
  for (const id of plan.removedVariables ?? []) delete variables[id];
  const variableCollections = { ...doc.variableCollections, ...plan.variableCollections };
  for (const id of plan.removedCollections ?? []) delete variableCollections[id];
  const out: MoqliDocument = { ...doc, nodes, paths: { ...doc.paths, ...plan.paths }, variables, variableCollections };
  if (plan.styles || plan.removedStyles) {
    const styles = { ...doc.styles, ...plan.styles };
    for (const id of plan.removedStyles ?? []) delete styles[id];
    out.styles = styles;
  }
  return out;
}

/** Tabellen eines Plans (Variablen, Collections, Stile samt Löschungen) als Einträge für setTableEntries; undefined = löschen */
export function planTables(plan: Pick<OpPlan, "variables" | "variableCollections"> & Partial<Pick<OpPlan, "removedVariables" | "removedCollections" | "styles" | "removedStyles">>) {
  const out: { variableCollections?: Record<string, unknown>; variables?: Record<string, unknown>; styles?: Record<string, unknown> } = {};
  if (plan.variableCollections || plan.removedCollections?.length) out.variableCollections = { ...plan.variableCollections, ...Object.fromEntries((plan.removedCollections ?? []).map((id) => [id, undefined])) };
  if (plan.variables || plan.removedVariables?.length) out.variables = { ...plan.variables, ...Object.fromEntries((plan.removedVariables ?? []).map((id) => [id, undefined])) };
  if (plan.styles || plan.removedStyles?.length) out.styles = { ...plan.styles, ...Object.fromEntries((plan.removedStyles ?? []).map((id) => [id, undefined])) };
  return out;
}

/** Kurzbeschreibung eines Plans für Listen und Agenten */
export function summarizePlan(plan: OpPlan) {
  return { created: plan.created.length, updated: Object.keys(plan.updated).length, deleted: plan.deleted.length, ...(plan.variables ? { variables: Object.keys(plan.variables).length } : {}), ...(plan.removedVariables?.length ? { removedVariables: plan.removedVariables.length } : {}), ...(plan.removedCollections?.length ? { removedCollections: plan.removedCollections.length } : {}), ...(plan.styles ? { styles: Object.keys(plan.styles).length } : {}), ...(plan.removedStyles?.length ? { removedStyles: plan.removedStyles.length } : {}), ...(plan.warnings?.length ? { warnings: plan.warnings } : {}) };
}
