/**
 * Moqli-Dokumentmodell v0.
 *
 * Grundsätze (siehe docs/04-architektur.md):
 * - Obermenge von Figmas Modell; Unbekanntes bleibt in `ext` (z. B. ext.figma) erhalten.
 * - Flache Knotentabelle mit Eltern-Verweis und Bruchindex-Position → CRDT-tauglich.
 * - Abgeleitete Daten (`derived`) sind Caches aus dem Import oder der Layout-Engine.
 *   Sie dürfen jederzeit neu berechnet werden und sind nie die Quelle der Wahrheit.
 */


export type NodeId = string;

export interface Color { r: number; g: number; b: number; a: number }
export interface Vec2 { x: number; y: number }
/** Affine 2x3-Matrix [a, b, c, d, e, f] wie in Canvas/SVG: x' = a·x + c·y + e, y' = b·x + d·y + f */
export type Matrix = [number, number, number, number, number, number];
export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

export type BlendMode =
  | "normal" | "darken" | "multiply" | "color-burn" | "lighten" | "screen" | "color-dodge"
  | "overlay" | "soft-light" | "hard-light" | "difference" | "exclusion"
  | "hue" | "saturation" | "color" | "luminosity" | "pass-through";

/** Verweis auf eine Variable (Token); `value` ist der zum Importzeitpunkt aufgelöste Wert. */
export interface VariableRef { variableId: string }

/** Farbstopp eines Verlaufs; `variable` bindet die Farbe an eine Farbvariable (Figma `stopsVar[].colorVar`), `color` ist aufgelöst */
export interface ColorStop { position: number; color: Color; variable?: VariableRef }

export type Paint =
  | { type: "solid"; color: Color; opacity: number; visible: boolean; blendMode: BlendMode; variable?: VariableRef }
  | {
      type: "linear-gradient" | "radial-gradient" | "angular-gradient" | "diamond-gradient";
      stops: ColorStop[];
      /** Transformiert den Einheits-Gradientenraum in den Knotenraum (normiert auf 0..1). */
      transform: Matrix;
      opacity: number; visible: boolean; blendMode: BlendMode;
    }
  | {
      type: "image";
      imageHash: string;
      scaleMode: "fill" | "fit" | "crop" | "tile";
      transform?: Matrix;
      scale?: number;
      /** Bildanpassungen wie in Figma, je −1 … 1 (0 = unverändert) */
      filters?: ImageFilters;
      /** Bewegtbild: Video oder Lottie-Animation; `imageHash` ist dann das Standbild (Editor, Export, Server) */
      media?: PaintMedia;
      opacity: number; visible: boolean; blendMode: BlendMode;
    }
  | {
      /** Musterfüllung (Figma „Pattern“): eine Ebene der Datei als Kachel wiederholt */
      type: "pattern";
      /** Quelle des Musters (beliebige Ebene, meist eine Komponente) */
      sourceId: NodeId;
      /** Anordnung: Raster, Sechseck mit versetzten Zeilen bzw. Spalten */
      tile: "rect" | "hex-h" | "hex-v";
      /** Größe der Kachel relativ zur Quelle (1 = Originalgröße) */
      scale: number;
      /** Abstand zwischen den Kacheln (px, nach der Skalierung) */
      spacing: Vec2;
      /** horizontale Ausrichtung des Musters in der Ebene */
      align: "start" | "center" | "end";
      opacity: number; visible: boolean; blendMode: BlendMode;
    };

/** Zelle eines Musters: Größe der wiederholten Fläche und Lage der Kacheln darin (ohne Ausrichtung) */
export function patternCell(p: Extract<Paint, { type: "pattern" }>, source: Vec2): { w: number; h: number; tiles: Vec2[] } {
  const tw = Math.max(0.01, source.x * p.scale), th = Math.max(0.01, source.y * p.scale);
  const sw = tw + Math.max(-tw + 0.01, p.spacing.x), sh = th + Math.max(-th + 0.01, p.spacing.y);
  // Sechseck: jede zweite Zeile (hex-h) bzw. Spalte (hex-v) um eine halbe Kachel versetzt → Zelle aus zwei Reihen
  if (p.tile === "hex-h") return { w: sw, h: sh * 2, tiles: [{ x: 0, y: 0 }, { x: sw / 2, y: sh }, { x: -sw / 2, y: sh }] };
  if (p.tile === "hex-v") return { w: sw * 2, h: sh, tiles: [{ x: 0, y: 0 }, { x: sw, y: sh / 2 }, { x: sw, y: -sh / 2 }] };
  return { w: sw, h: sh, tiles: [{ x: 0, y: 0 }] };
}

/** Versatz des Musters in der Ebene (horizontale Ausrichtung; vertikal beginnt es oben) */
export function patternOffset(p: Extract<Paint, { type: "pattern" }>, cellW: number, tileW: number, width: number): number {
  if (p.align === "start") return 0;
  const free = p.align === "center" ? (width - tileW) / 2 : width - tileW;
  return ((free % cellW) + cellW) % cellW;
}

/** Video bzw. Lottie in einer Bildfüllung: läuft im Prototyp und im Code-Export, sonst gilt das Standbild */
export interface PaintMedia {
  kind: "video" | "lottie";
  /** Asset (MP4/WebM bzw. Lottie-JSON) */
  hash: string;
  /** beim Erscheinen starten (Standard an) */
  autoplay?: boolean;
  /** wiederholen (Standard an) */
  loop?: boolean;
  /** Video ohne Ton (Standard an; mit Ton startet der Browser erst nach einer Berührung) */
  muted?: boolean;
  /** Geschwindigkeit (Standard 1) */
  speed?: number;
}

export interface ImageFilters { exposure?: number; contrast?: number; saturation?: number; temperature?: number; tint?: number; highlights?: number; shadows?: number }

export type Effect =
  /** `bindings`: Farbe, Unschärfe, Ausbreitung und Versatz an Variablen (Figma `colorVar`, `radiusVar` …); die Werte stehen aufgelöst daneben */
  | { type: "drop-shadow" | "inner-shadow"; color: Color; offset: Vec2; radius: number; spread: number; visible: boolean; blendMode: BlendMode; showBehindNode?: boolean; bindings?: import("./bindings.ts").EffectBindings }
  | {
    type: "layer-blur" | "background-blur"; radius: number; visible: boolean;
    /** Unschärfe an eine Zahlenvariable gebunden (`radius`) */
    bindings?: import("./bindings.ts").EffectBindings;
    /** Progressive Unschärfe: von `startRadius` am Punkt `start` bis `radius` am Punkt `end` (Anteile der Knotengröße) */
    progressive?: { startRadius: number; start: Vec2; end: Vec2 };
  }
  /** Rauschen über der Füllung: einfarbig, zweifarbig (Punkte und Grund) oder bunt; Korngröße in px, Dichte 0–1 */
  | { type: "noise"; noise: "mono" | "duo" | "multi"; color: Color; secondaryColor?: Color; size: number; density: number; opacity: number; visible: boolean; seed?: number }
  /**
   * Glas: der Hintergrund wird weichgezeichnet (`frost`), am Rand gebrochen (`refraction` 0–1, Tiefe `depth` in px)
   * und mit einem Lichtsaum versehen (Winkel in Grad, Stärke 0–1); `dispersion` 0–1 trennt die Farben am Rand
   */
  | { type: "glass"; frost: number; refraction: number; depth: number; dispersion: number; lightAngle: number; lightIntensity: number; visible: boolean };

/** Geometrie-Eintrag: Verweis auf SVG-Pfaddaten in `MoqliDocument.paths`, Knotenkoordinaten. */
export interface GeometryPath { pathId: string; windingRule: "nonzero" | "evenodd" }

export interface Stroke {
  paints: Paint[];
  weight: number;
  align: "inside" | "center" | "outside";
  join: "miter" | "round" | "bevel";
  cap: "none" | "round" | "square" | "arrow-lines" | "arrow-equilateral";
  /** Strichmuster: Strich, Lücke, … (px) */
  dashes?: number[];
  /** Enden einzeln (Linien und offene Pfade): Pfeilspitzen, Kreis, Raute; fehlt = `cap` an beiden Enden */
  ends?: { start?: StrokeEnd; end?: StrokeEnd };
  /** Stärke je Seite (Rechtecke, Rahmen; Figma „independent stroke weights“); fehlt = `weight` ringsum */
  sides?: StrokeSides;
}

export interface StrokeSides { top: number; right: number; bottom: number; left: number }

/**
 * Stärke je Seite eines Knotens: aus `stroke.sides`, sonst aus Figma-Rohdaten (ältere Importe); bei Instanzen
 * ohne eigene Angabe aus der Hauptkomponente. `undefined` = ringsum gleich (`stroke.weight`).
 */
export function strokeSides(n: Pick<Node, "stroke" | "ext" | "component">, doc?: { nodes: Record<string, Node> }): StrokeSides | undefined {
  const own = (m: Pick<Node, "stroke" | "ext">): StrokeSides | undefined => {
    if (m.stroke?.sides) return m.stroke.sides;
    const f = m.ext?.figma as Record<string, unknown> | undefined;
    if (!f?.["borderStrokeWeightsIndependent"]) return undefined;
    const v = (k: string) => (typeof f[k] === "number" ? (f[k] as number) : 0);
    return { top: v("borderTopWeight"), right: v("borderRightWeight"), bottom: v("borderBottomWeight"), left: v("borderLeftWeight") };
  };
  const mine = own(n);
  if (mine || !n.component || !doc) return mine;
  const main = doc.nodes[n.component.componentId];
  return main ? own(main) : undefined;
}

/** Linienende: wie `cap` oder Markierung (Pfeil offen/gefüllt, Kreis, Raute) */
export type StrokeEnd = "none" | "round" | "square" | "arrow-lines" | "arrow-equilateral" | "circle" | "diamond";

export type NodeType =
  | "document" | "page" | "frame" | "group" | "section"
  | "rectangle" | "ellipse" | "polygon" | "star" | "line" | "vector" | "boolean"
  | "text" | "component" | "component-set" | "instance"
  /** Exportbereich (Figma „Slice“): unsichtbar, exportiert, was auf der Seite darunter liegt */
  | "slice"
  /** Spec: Markdown-Dokument auf der Fläche (Anforderungen, Verweise auf Frames); wird nicht exportiert */
  | "spec";

export interface AutoLayout {
  direction: "horizontal" | "vertical";
  spacing: number;
  padding: { top: number; right: number; bottom: number; left: number };
  primaryAlign: "start" | "center" | "end" | "space-between";
  counterAlign: "start" | "center" | "end" | "baseline";
  primarySizing: "fixed" | "hug";
  counterSizing: "fixed" | "hug";
  wrap: boolean;
  /** Abstand zwischen umbrochenen Zeilen (sonst `spacing`) */
  counterSpacing?: number;
  /** Erstes Kind liegt oben (Figma „First on top“) */
  reverseZIndex?: boolean;
  /** Konturen außen bzw. mittig zählen zur Größe der Kinder (Figma „Strokes included in layout“) */
  strokesIncluded?: boolean;
}

/** Spur eines Grids: Anteil am freien Platz (fr), feste Größe (px) oder so groß wie der Inhalt */
export interface GridTrack { sizing: "flex" | "fixed" | "hug"; value: number }
export type GridAlign = "start" | "center" | "end";

/** Grid Auto Layout (wie Figma): Zeilen und Spalten, Abstände, Innenabstand; der Rahmen hat eine feste Größe */
export interface GridLayout {
  rows: GridTrack[];
  columns: GridTrack[];
  rowGap: number;
  columnGap: number;
  padding: { top: number; right: number; bottom: number; left: number };
}

/** Lage eines Kindes im Grid (Zeile/Spalte ab 0) und Ausrichtung in seiner Zelle */
export interface GridChild { row: number; column: number; rowSpan?: number; columnSpan?: number; horizontalAlign?: GridAlign; verticalAlign?: GridAlign }

/** Constraint je Achse: start = links/oben, end = rechts/unten, stretch = beide Kanten, scale = anteilig */
export type BooleanOp = "union" | "subtract" | "intersect" | "exclude";
export type Constraint = "start" | "center" | "end" | "stretch" | "scale";

export interface TextStyle {
  fontFamily: string;
  fontStyle: string;
  fontWeight?: number;
  textAlign?: "left" | "center" | "right" | "justify";
  verticalAlign?: "top" | "center" | "bottom";
  textCase?: "upper" | "lower" | "title";
  textDecoration?: "underline" | "strikethrough";
  /** Link (Figma „hyperlink“): URL oder `node:<id>` für einen Bildschirm der Datei */
  link?: string;
  fontSize: number;
  /** „auto“: natürliche Zeilenhöhe der Schrift × `value` (0 = 1), gerundet; „percent“: % der Schriftgröße; „px“ */
  lineHeight: { value: number; unit: "px" | "percent" | "auto" };
  letterSpacing: { value: number; unit: "px" | "percent" };
  /** OpenType-Features (Tag → an/aus), z. B. `{ tnum: true, liga: false }` */
  fontFeatures?: Record<string, boolean>;
  /** Achsen variabler Schriften (Tag → Wert), z. B. `{ wdth: 85, opsz: 24 }`; „wght“ folgt sonst dem Gewicht */
  fontVariations?: Record<string, number>;
}

/** Absatzformat (je Absatz, Index = Nummer des Absatzes im Text) */
export interface ParagraphStyle {
  list?: "ordered" | "unordered";
  /** Einzugsebene ab 1 */
  level?: number;
}

/** Text eines Knotens */
export interface TextData {
  characters: string;
  style: TextStyle;
  autoResize: "none" | "width-and-height" | "height" | "truncate";
  runs?: TextRun[];
  /** Text am Ende mit „…“ kürzen, wenn er nicht in die Höhe bzw. `maxLines` passt */
  truncate?: boolean;
  /** höchstens so viele Zeilen (nur mit `truncate`) */
  maxLines?: number;
  /** Abstand zwischen Absätzen in px */
  paragraphSpacing?: number;
  /** String-Schlüssel für Übersetzungen (z. B. „login.title“); bleibt beim Ändern des Textes erhalten */
  key?: string;
  /** Absatzformate; fehlende Einträge = normaler Absatz */
  paragraphs?: (ParagraphStyle | null)[];
  /** Schreibrichtung; fehlt = nach dem ersten starken Zeichen (Arabisch, Hebräisch … → rechts nach links) */
  direction?: "ltr" | "rtl";
  /** Text auf Pfad (Welle 17.4): der Text folgt diesem Pfad statt in Zeilen zu stehen (siehe textpath.ts) */
  path?: import("./textpath.ts").TextOnPath;
}

/**
 * Abschnitt mit eigenem Stil („Style Run“): Zeichen [start, end) in UTF-16-Einheiten von `characters`.
 * `style` überschreibt Felder des Grundstils (Absatzfelder wie Ausrichtung gelten nur am Grundstil),
 * `fills` ersetzt die Füllung des Knotens für diese Zeichen.
 */
export interface TextRun {
  start: number;
  end: number;
  style?: Partial<Omit<TextStyle, "textAlign" | "verticalAlign">>;
  fills?: Paint[];
}

/** Vorberechneter Glyphensatz (Import aus Figma oder eigene Textengine). */
export interface DerivedText {
  /** `char`: erstes Zeichen der Glyphe (nur bei Texten mit Style Runs, für die Füllung je Abschnitt) */
  /** `r`: Drehung der Glyphe um ihren Ursprung (Bogenmaß, im Uhrzeigersinn; Text auf Pfad), siehe `glyphMatrix` */
  glyphs: { pathId: string; x: number; y: number; fontSize: number; char?: number; r?: number }[];
  layoutSize: Vec2;
}

/** Code einer Code-Ebene: TSX mit `export default` (React), optional CSS (für `import styles from "./x.module.css"`) und Props */
export interface CodeLayer {
  source: string;
  css?: string;
  props?: Record<string, string | number | boolean>;
  /** Anbindung an ein Repository (GitLab): Änderungen laufen dann über den externen Coding-Agenten */
  repo?: CodeRepo;
}

/** Repository einer Code-Ebene: Adresse, Branch und Pfad der Komponente darin */
export interface CodeRepo {
  url: string;
  branch?: string;
  path?: string;
}

/** Nachricht im Chat einer Code-Ebene (gespeichert an der Ebene, nicht rückgängig zu machen) */
export interface CodeChatMessage {
  role: "user" | "assistant";
  content: string;
  /** Zeitpunkt (ms seit 1970) */
  at: number;
  /** Name der Person (Nutzernachrichten) bzw. Herkunft der Antwort („Coding-Agent“, Modellname) */
  by?: string;
  /** Antwort mit Codevorschlag: übernommen oder verworfen */
  proposal?: {
    source: string; css?: string; status: "open" | "applied" | "discarded"; commit?: string;
    /** Fingerabdruck des Codes vor dem Übernehmen (Welle 17.1): steht der Code wieder darauf (⌘Z), gilt der
     *  Vorschlag als „rückgängig gemacht“ und lässt sich erneut übernehmen */
    base?: string;
  };
}

export interface Node {
  id: NodeId;
  type: NodeType;
  name: string;
  parentId: NodeId | null;
  /** Bruchindex zur Sortierung unter Geschwistern. */
  position: string;
  visible: boolean;
  locked: boolean;
  opacity: number;
  blendMode: BlendMode;
  /** Relativ zum Elternknoten. */
  transform: Matrix;
  size: Vec2;
  fills: Paint[];
  stroke?: Stroke;
  effects: Effect[];
  /** Kinder werden auf die Kontur des Knotens beschnitten. */
  clipsContent: boolean;
  /** Knoten ist eine Maske für die folgenden Geschwister. */
  isMask: boolean;
  /** Art der Maske: fehlt = Alpha (Deckkraft der Füllung), „outline“ = nur die Form, „luminance“ = Helligkeit */
  maskType?: "outline" | "luminance";
  cornerRadius?: number | [number, number, number, number];
  autoLayout?: AutoLayout;
  /** Grid Auto Layout (statt `autoLayout`) */
  grid?: GridLayout;
  /** Zelle im Grid des Elternknotens */
  gridChild?: GridChild;
  /** Verhalten als Kind eines Auto-Layout-Elternknotens. */
  layoutChild?: { grow: number; alignSelf: "auto" | "stretch"; absolute: boolean };
  /** Verhalten bei Größenänderung des Elternrahmens (ohne Angabe: links/oben) */
  constraints?: { horizontal: Constraint; vertical: Constraint };
  /** Layout-Raster (Spalten, Zeilen, Quadratraster): Hilfslinien beim Gestalten, ändern nichts an der Darstellung */
  layoutGrids?: LayoutGrid[];
  /** Eckenglättung 0–1 (Figma „Corner smoothing“, 0,6 ≈ iOS) */
  cornerSmoothing?: number;
  /** Polygon und Stern: Ecken- bzw. Zackenzahl (3–60), Innenradius des Sterns als Anteil des Außenradius */
  polygon?: { points: number; innerRadius?: number };
  /** Ellipse: Bogen (Figma „Arc“) – Start und Ende im Bogenmaß (0 = rechts, im Uhrzeigersinn), Innenradius als Anteil (Ring) */
  arc?: { start: number; end: number; inner: number };
  /** Seitenverhältnis beim Ändern der Größe beibehalten */
  constrainProportions?: boolean;
  /** Mindest- und Höchstmaße (gelten, wenn Auto Layout die Größe bestimmt: Hug, Füllen, Strecken) */
  sizeLimits?: { minWidth?: number; maxWidth?: number; minHeight?: number; maxHeight?: number };
  /** Boolesche Verknüpfung der Kinder (Typ "boolean"); fehlt = Vereinigung */
  booleanOp?: BooleanOp;
  /** Prototyp: Interaktionen, Scrollverhalten, Startpunkt eines Ablaufs */
  prototype?: PrototypeInfo;
  /** Motion (Welle 16): Keyframe-Animation der Ebene – Spuren je Eigenschaft, Verzögerung, Wiederholen, Auslöser (siehe motion.ts) */
  motion?: import("./motion.ts").NodeMotion;
  /** Bildschirm eines Geräts (oberste Rahmen): Profil, Querformat, Statusleiste, Safe Area als Innenabstand */
  device?: import("./devices.ts").DeviceSetting;
  /** Instanz: Variante je Größenklasse (Kompakt, Regulär, Breit) – folgt der Breite des Bildschirms */
  adaptive?: import("./adaptive.ts").AdaptiveVariants;
  /** Bildschirm: Fassungen mit derselben Gruppe teilen Inhalte (Texte, Bilder), das Layout bleibt je Fassung */
  versionGroup?: string;
  /** Export-Einstellungen (wie in Figma: Größe, Suffix, Format) */
  exportSettings?: ExportSetting[];
  /** Daten von Plugins an der Ebene: Plugin-ID → Schlüssel → Text (jedes Plugin sieht nur seine eigenen) */
  pluginData?: Record<string, Record<string, string>>;
  /** Seitenhintergrund (nur für Seiten). */
  background?: Color;
  text?: TextData;
  component?: {
    componentId: NodeId; overrides: InstanceOverride[];
    /** Werte für Komponenten-Eigenschaften (Boolean, Text, Instance Swap) nach Eigenschafts-ID; fehlende = Standard */
    props?: Record<string, ComponentPropValue>;
  };
  /** Komponente bzw. Komponentenset: definierte Eigenschaften (Varianten-Eigenschaften stehen in den Variantennamen) */
  componentProps?: ComponentPropDef[];
  /** Komponente bzw. Komponentenset: Beschreibung und Doku-Links (erscheinen an Instanzen, im Dev Mode und im Export) */
  docs?: { description?: string; links?: string[] };
  /** Komponente bzw. Komponentenset: veraltet (mit Hinweis und Ersatz) */
  deprecated?: Deprecation;
  /** Instanz in einer Hauptkomponente: ihre Eigenschaften erscheinen an den Instanzen der äußeren Komponente (Figma „Expose nested instances“) */
  exposed?: boolean;
  /** Seite: Hilfslinien (Seitenkoordinaten; axis „x“ = senkrecht bei x = pos) */
  guides?: { axis: "x" | "y"; pos: number }[];
  /** Ebene in einer Komponente: Felder, die an eine Eigenschaft der Komponente gebunden sind (Eigenschafts-ID) */
  propRefs?: { visible?: string; characters?: string; swap?: string; slot?: string };
  /** Inhalt eines Slots: Kind einer Instanz, erscheint im Slot-Rahmen der Eigenschaft mit dieser ID */
  slotOf?: string;
  /** Verknüpfte Stile (ID in `doc.styles`); die Werte stehen zusätzlich aufgelöst am Knoten */
  styleRefs?: StyleRefs;
  /** Variablen-Mode je Collection für diese Ebene und alles darin (Figma „explicitVariableModes“); Seiten auch */
  variableModes?: Record<string, string>;
  /** an Zahlen-Variablen gebundene Felder (Radius, Abstände, Größen …); Werte stehen aufgelöst am Knoten */
  bindings?: import("./bindings.ts").NumberBindings;
  /** Datenbindung (Text, Bild, Sichtbarkeit, Instanz-Eigenschaften, Liste) */
  data?: import("./data.ts").DataBinding;
  /** erzeugte Listenzeile (ID der Liste); wird beim Einsetzen der Daten neu erzeugt */
  dataRow?: NodeId;
  /** Sichtbarkeit an eine Boolean-Variable gebunden (z. B. je Breakpoint); `visible` hält den Wert des Standard-Modes */
  visibleVariable?: string;
  /** Textinhalt an eine String- oder Zahlen-Variable gebunden; `text.characters` hält den Wert des Standard-Modes */
  textVariable?: string;
  /** Code-Ebene: eine interaktive React-Komponente, die an Stelle der gezeichneten Ebene läuft (das Design bleibt als Vorschau) */
  code?: CodeLayer;
  /** Spec-Ebene (Typ „spec“): Markdown-Inhalt; Verweise auf Ebenen als Link `moqli://node/<id>` */
  spec?: import("./spec.ts").SpecData;
  /** Chat-Verlauf der Code-Ebene (älteste zuerst) */
  codeChat?: CodeChatMessage[];
  /** Bearbeitbarer Pfad (Stift-Werkzeug) in Knotenkoordinaten; daraus wird `derived.fillGeometry` erzeugt */
  vector?: VectorPath;
  derived?: {
    fillGeometry?: GeometryPath[];
    strokeGeometry?: GeometryPath[];
    text?: DerivedText;
    /** Für Instanzen: abgeleitete Werte je Pfad innerhalb der Komponente. */
    instance?: InstanceOverride[];
  };
  /** Kopie aus einer Bibliothek (an der Komponente bzw. dem Set, nicht an den Kindern) */
  library?: LibraryRef;
  /** Abgelöste Instanz (Frame): von welcher Komponente sie stammt – für die Bibliotheksanalyse (Abkopplungen) */
  detachedFrom?: { componentId: NodeId; name: string; library?: { id: string; key: string }; at: string };
  /** Seite, die nicht in der Seitenliste erscheint (z. B. Kopien aus Bibliotheken) */
  internal?: boolean;
  /** Herstellerspezifische Rohdaten, die (noch) nicht abgebildet sind. */
  ext?: { figma?: Record<string, unknown> };
}

/** Herkunft einer Kopie aus einer Bibliothek: Bibliothek (Datei-ID), Schlüssel des Eintrags, übernommene Version */
export interface LibraryRef {
  id: string; key: string; version: number;
  /** Name der Bibliothek (an Collections, zur Anzeige) */
  name?: string;
  /**
   * Nur an Komponentensets, die ohne alle Varianten übernommen wurden: alle Varianten des Sets in der Bibliothek
   * (lokale ID und Name). Fehlende holt der Editor beim Umschalten nach.
   */
  variants?: { id: string; name: string }[];
}

/**
 * Veraltet-Markierung (Deprecation) an Komponenten, Variablen und Stilen: Nutzer sehen eine Warnung und können
 * auf den Ersatz umstellen. `replacement` ist die ID des Ersatzes in derselben Datei; in Kopien aus einer
 * Bibliothek nennt `replacementKey` zusätzlich dessen Bibliotheksschlüssel (zum Nachladen).
 */
export interface Deprecation { note?: string; replacement?: string; replacementKey?: string; since?: string }

/** Ankerpunkt mit optionalen Bézier-Griffen (absolut, Knotenkoordinaten) */
export interface VectorAnchor { x: number; y: number; in?: Vec2; out?: Vec2 }
/** Bearbeitbarer Pfad: erster Teilpfad in anchors/closed, weitere (z. B. Löcher eines Symbols) in subpaths */
export interface VectorPath { anchors: VectorAnchor[]; closed: boolean; subpaths?: { anchors: VectorAnchor[]; closed: boolean }[] }

/** Auslöser einer Prototyp-Interaktion (hover/press: nur solange gehalten, danach zurück) */
export type PrototypeTrigger = "click" | "hover" | "press" | "mouse-enter" | "mouse-leave" | "after-delay" | "drag" | "key"
  /** Gesten (Touch und Maus): Wischen in eine Richtung, langes Drücken, nach unten ziehen am Anfang einer Liste */
  | "swipe-left" | "swipe-right" | "swipe-up" | "swipe-down" | "long-press" | "pull-to-refresh";

export interface PrototypeTransition {
  type: "instant" | "dissolve" | "smart-animate" | "move-in" | "move-out" | "push" | "slide-in" | "slide-out";
  /** Sekunden */
  duration: number;
  /** move-in/push/slide-in: Seite, von der das Ziel kommt; move-out/slide-out: Seite, zu der das Alte geht */
  direction?: "left" | "right" | "top" | "bottom";
  /** Verlauf als cubic-bezier(x1, y1, x2, y2); ohne Angabe ease-out */
  easing?: [number, number, number, number];
  /** Feder statt Kurve (Dauer ergibt sich aus der Feder, `duration` ist dann nur ein Richtwert) */
  spring?: import("./protovars.ts").Spring;
  /** an Variablen gebunden: Dauer (Timing-Variable) bzw. Kurve (Easing-Variable); Werte stehen aufgelöst daneben */
  bindings?: { duration?: string; easing?: string };
}

export interface PrototypeAction {
  /**
   * navigate: zu Frame; change-to: Variante wechseln (target = Variante); overlay/swap-overlay: Frame als Overlay; back/close; url; scroll-to;
   * set-variable: Variable auf einen Ausdruck setzen; set-mode: Mode einer Collection wechseln; conditional: Wenn/Sonst-Zweige;
   * video: Video einer Ebene steuern (target = Ebene mit Videofüllung);
   * play-animation: Motion-Animationen der Ebene `target` und aller Ebenen darin (neu) abspielen (Welle 16)
   */
  type: "navigate" | "change-to" | "overlay" | "swap-overlay" | "back" | "close" | "url" | "scroll-to" | "set-variable" | "set-mode" | "conditional" | "keyboard" | "video" | "play-animation";
  target?: NodeId;
  /**
   * overlay/swap-overlay: Lage, Hintergrund und Schließen bei Klick außerhalb an der Aktion (wie in Figma); ersetzt die
   * Einstellungen „Als Overlay“ des Ziel-Frames, die ohne Angabe weiter gelten
   */
  overlay?: OverlaySettings;
  /** navigate: Scrollposition des Bildschirms auf dem Ziel beibehalten (statt oben zu beginnen) */
  preserveScroll?: boolean;
  /** scroll-to: Abstand des Ziels zur oberen linken Ecke des scrollenden Rahmens nach dem Scrollen */
  offset?: Vec2;
  /** video: abspielen, pausieren, umschalten, Ton an/aus/umschalten, vor- bzw. zurückspringen oder zu einer Zeit springen */
  video?: VideoCommand;
  /** video: Sekunden für „springen zu“ bzw. „vor“/„zurück“ */
  time?: number;
  /** overlay: als Sheet von unten mit Rastpunkten (Anteile der Bildschirmhöhe, z. B. [0.5, 0.95]), Griff, Wegwischen */
  sheet?: { detents: number[]; grabber?: boolean; dismissible?: boolean };
  /**
   * overlay/swap-overlay: anderer Frame je Größenklasse des Bildschirms (compact < 600 px, regular 600–1023 px,
   * wide ab 1024 px), z. B. Sheet auf dem iPhone, Popover auf dem iPad, Dialog am Desktop; siehe overlayFor
   */
  adaptive?: Partial<Record<"compact" | "regular" | "wide", NodeId>>;
  /** overlay: Sheet nur in diesen Größenklassen (fehlt = in allen); sonst Lage aus den Overlay-Einstellungen des Frames */
  sheetOn?: ("compact" | "regular" | "wide")[];
  /** keyboard: Bildschirmtastatur des Geräts zeigen, verbergen oder umschalten */
  keyboard?: "show" | "hide" | "toggle";
  url?: string;
  transition?: PrototypeTransition;
  /** set-variable */
  variableId?: string;
  value?: import("./protovars.ts").ProtoExpr;
  /** set-mode */
  collectionId?: string;
  modeId?: string;
  /** conditional: der erste Zweig, dessen Bedingung zutrifft (ohne Bedingung = Sonst) */
  branches?: { condition?: import("./protovars.ts").ProtoExpr; actions: PrototypeAction[] }[];
}

export type VideoCommand = "play" | "pause" | "toggle" | "mute" | "unmute" | "toggle-mute" | "forward" | "backward" | "seek";

export interface PrototypeInteraction {
  trigger: PrototypeTrigger;
  /** nach so vielen Sekunden (after-delay) */
  delay?: number;
  /** Taste (key): Belegung wie „Shift+a“, „Mod+Enter“, „ArrowRight“, „Space“, „Escape“ (Mod = ⌘ bzw. Strg) */
  key?: string;
  actions: PrototypeAction[];
}

export interface PrototypeInfo {
  interactions?: PrototypeInteraction[];
  /** Inhalt scrollt, wenn er über den Rahmen hinausgeht */
  scroll?: "vertical" | "horizontal" | "both";
  /** Kind eines scrollenden Rahmens: bleibt stehen (fixed) bzw. scrollt bis zum Rand und bleibt dann haften (sticky) */
  scrollBehavior?: "fixed" | "sticky";
  /** Startpunkt eines Ablaufs („Flow“) */
  start?: { name: string; description?: string };
  /** Seite: Gerät für die Präsentation (none = ohne Rahmen; fehlt = automatisch nach Breite) */
  device?: "phone" | "tablet" | "desktop" | "none";
  /** Seite: Hintergrund hinter dem Gerät beim Präsentieren (fehlt = dunkelgrau) */
  background?: Color;
  /** Bildschirm als Overlay geöffnet: Lage, Versatz, Hintergrund (null = keiner; Standard Schwarz 40 %), Schließen bei Klick außerhalb */
  overlay?: OverlaySettings;
}

/** „manual“: am Auslöser (unter seiner linken unteren Ecke) plus Versatz, z. B. für Menüs und Aufklapplisten */
export type OverlayPosition = "center" | "top-left" | "top-center" | "top-right" | "bottom-left" | "bottom-center" | "bottom-right" | "manual";
export interface OverlaySettings {
  position?: OverlayPosition;
  /** Versatz zur Lage in Einheiten des Bildschirms */
  offset?: Vec2;
  background?: Color | null;
  /** Standard: an */
  closeOnOutside?: boolean;
}

/** Eine Export-Einstellung: Maßstab („2x“) oder feste Breite/Höhe („512w“/„320h“), Dateinamens-Suffix, Format */
export interface ExportSetting {
  format: "png" | "jpg" | "webp" | "svg" | "pdf";
  constraint: { type: "scale" | "width" | "height"; value: number };
  suffix: string;
  /** Nur SVG (Figma „…“ an der Export-Zeile); fehlt = Standard */
  svg?: SvgExportSettings;
}

/** SVG-Optionen einer Export-Einstellung wie in Figma */
export interface SvgExportSettings {
  /** Text als Pfade (Standard: an); aus = `<text>`-Elemente, die die Schrift des Betrachters brauchen */
  outlineText?: boolean;
  /** `id`-Attribute aus den Ebenennamen */
  includeIds?: boolean;
  /** Konturen als `stroke` statt als Flächen, Zahlen auf zwei Nachkommastellen */
  simplifyStroke?: boolean;
}

export type ComponentPropValue = boolean | string;

/**
 * Komponenten-Eigenschaft (wie in Figma): Boolean schaltet Sichtbarkeit, Text setzt Inhalt, Instance Swap tauscht,
 * Slot macht einen Rahmen der Komponente zum freien Bereich, den jede Instanz mit eigenen Ebenen füllen kann.
 */
export interface ComponentPropDef {
  id: string;
  name: string;
  type: "boolean" | "text" | "instance-swap" | "slot";
  /** Standardwert; bei Instance Swap die ID der Komponente */
  default: ComponentPropValue;
  /** Instance Swap: bevorzugte Komponenten (erscheinen beim Tauschen zuerst) */
  preferred?: NodeId[];
  description?: string;
}

/**
 * Layout-Raster wie in Figma. Spalten/Zeilen: `stretch` verteilt `count` Bänder über die Fläche abzüglich `offset` als
 * Rand (Breite ergibt sich), `start`/`end` legt Bänder der Breite `size` ab `offset` vom Rand an, `center` mittig.
 * `grid`: Quadrate der Kantenlänge `size`.
 */
export interface LayoutGrid {
  pattern: "columns" | "rows" | "grid";
  visible: boolean;
  color: Color;
  alignment: "start" | "center" | "end" | "stretch";
  /** Anzahl der Bänder; fehlt = so viele, wie hineinpassen */
  count?: number;
  size: number;
  gutter: number;
  offset: number;
}

/** Override innerhalb einer Instanz; `path` = Folge von Override-Schlüsseln bis zum Zielknoten. */
export interface InstanceOverride {
  path: string[];
  /** `locked`: Ebene in der Instanz gesperrt (Schloss in der Ebenenliste, wie in Figma) */
  props: Partial<Pick<Node, "visible" | "locked" | "opacity" | "fills" | "transform" | "size" | "name" | "text" | "effects" | "stroke" | "derived" | "layoutGrids" | "cornerRadius" | "cornerSmoothing" | "visibleVariable" | "clipsContent" | "blendMode">> & {
    /** An Variablen gebundene Felder in der Instanz (ergänzen bzw. ersetzen die Bindungen der Komponente); den Wert halten die übrigen Felder */
    bindings?: Node["bindings"];
    /** Geänderte Konturfelder (Stärke, Lage, Seiten, Muster); die Farbe steht in `stroke` */
    strokeProps?: Partial<Pick<Stroke, "weight" | "align" | "sides" | "dashes" | "join" | "cap">>;
    /** Geänderte Auto-Layout-Felder (Abstände, Innenabstand, Ausrichtung, Richtung) */
    autoLayout?: Partial<AutoLayout>;
    /** Geänderte Textstil-Felder (Schrift, Schnitt, Größe, Zeilenhöhe …); gelten für den ganzen Text, auch über Style Runs */
    textStyle?: Partial<TextStyle>;
    /** Geänderte Textfelder (Größenverhalten, Kürzen, Absatzabstand) */
    textProps?: Partial<Pick<TextData, "autoResize" | "truncate" | "maxLines" | "paragraphSpacing">>;
    swapComponentId?: NodeId;
    /** Eigenschaftswerte einer verschachtelten Instanz, von der äußeren gesetzt */
    componentProps?: Record<string, ComponentPropValue>;
    /** Verhalten im Auto Layout der Instanz geändert (Füllen, Strecken, absolut) */
    layoutChild?: Partial<NonNullable<Node["layoutChild"]>>;
    /** Größenverhalten eines Auto-Layout-Rahmens geändert („Hug“ oder fest) */
    sizing?: { primary?: "hug" | "fixed"; counter?: "hug" | "fixed" };
    /**
     * Prototyp-Override (wie Figmas Reactions an Instanz-Kindknoten): ersetzt die Interaktionen, die die Ebene von der
     * Hauptkomponente erbt, vollständig; leere Liste = in dieser Instanz ohne Interaktion. Fehlt das Feld, gilt der Master.
     */
    prototype?: { interactions: PrototypeInteraction[] };
  };
}

export interface Variable {
  id: string;
  name: string;
  collectionId: string;
  /** timing: Dauer in ms (Zahl); easing: Kurve als cubic-bezier [x1, y1, x2, y2] (Prototyp und Motion) */
  type: "color" | "number" | "string" | "boolean" | "timing" | "easing";
  valuesByMode: Record<string, unknown>;
  description?: string;
  /** Name im Code je Plattform (`WEB`, `ANDROID`, `iOS`), z. B. `var(--color-primary)` */
  codeSyntax?: Record<string, string>;
  /**
   * Wo die Variable zum Binden angeboten wird (Figma „scopes“); fehlt = überall, leer = nirgends (nur für Aliase).
   * Werte wie in Figma: ALL_SCOPES, ALL_FILLS, FRAME_FILL, SHAPE_FILL, TEXT_FILL, STROKE_COLOR, EFFECT_COLOR, …
   */
  scopes?: VariableScope[];
  /** beim Veröffentlichen als Bibliothek ausblenden */
  hiddenFromPublishing?: boolean;
  /** Reihenfolge in der Collection (Figma `sortPosition`, Zeichenkettenvergleich); fehlt = nach den sortierten, nach Name */
  position?: string;
  /** veraltet (mit Hinweis und Ersatz) */
  deprecated?: Deprecation;
  /** Figma-Schlüssel (über Dateien hinweg gleich, verbindet Kopien mit ihrer Bibliothek) */
  key?: string;
  /** Kopie aus einer Figma-Bibliothek (deren Bibliotheksschlüssel), noch nicht mit einer Moqli-Bibliothek verknüpft */
  sourceLibrary?: string;
  /** ID in der Bibliotheksdatei (Figma `publishID` der Kopie) – verbindet auch ohne Figma-Schlüssel */
  sourceId?: string;
  /** Kopie aus einer Bibliothek */
  library?: LibraryRef;
  /** Wert aus einer Datenquelle (Feld eines Datensatzes, gilt für alle Modes) */
  data?: { source: string; field: string; record?: number; format?: import("./data.ts").DataFormat };
}

export type VariableScope =
  | "ALL_SCOPES" | "ALL_FILLS" | "FRAME_FILL" | "SHAPE_FILL" | "TEXT_FILL" | "STROKE_COLOR" | "EFFECT_COLOR"
  | "CORNER_RADIUS" | "WIDTH_HEIGHT" | "GAP" | "STROKE_FLOAT" | "OPACITY" | "EFFECT_FLOAT"
  | "FONT_FAMILY" | "FONT_STYLE" | "FONT_WEIGHT" | "FONT_SIZE" | "LINE_HEIGHT" | "LETTER_SPACING" | "PARAGRAPH_SPACING" | "PARAGRAPH_INDENT"
  | "TEXT_CONTENT";

export interface VariableCollection {
  id: string; name: string;
  /** Modes; in erweiterten Collections mit dem Mode der Eltern-Collection, von dem sie erben */
  modes: { id: string; name: string; parentModeId?: string }[];
  defaultModeId?: string; key?: string; library?: LibraryRef;
  /** Reihenfolge der Collections (Figma); fehlt = nach den sortierten, nach Name */
  position?: string;
  /** Kopie aus einer Figma-Bibliothek (deren Bibliotheksschlüssel); ihre Variablen gehören nicht zu dieser Datei */
  sourceLibrary?: string;
  /** darf in anderen Dateien erweitert werden (Figma „extendable“, für Marken); nur Hinweis */
  extendable?: boolean;
  /**
   * Erweiterte Collection (Mehrmarken, Figma „extended collections“): erbt alle Variablen und Modes der
   * Eltern-Collection und überschreibt nur einzelne Werte. Gebunden wird weiter an die Variablen der Eltern;
   * die Modes der Erweiterung lassen sich wie Modes der Eltern wählen.
   */
  extends?: string;
  /** Überschriebene Werte je Variable (der Eltern) und eigenem Mode */
  overrides?: Record<string, Record<string, unknown>>;
  /** Mode „Breite“: Mindestbreite in px je Mode (Breakpoints, aufsteigend ausgewertet) */
  breakpoints?: Record<string, number>;
}

/** Stilart → Feld am Knoten: `fill` Füllungen, `stroke` Konturfarben, `text` Textstil, `effect` Effekte, `grid` Layout-Raster */
export type StyleKind = "fill" | "stroke" | "text" | "effect" | "grid";
export type StyleRefs = Partial<Record<StyleKind, string>>;

/** Gespeicherter Stil (Figma „Styles“): Farb-, Text-, Effekt- oder Rasterstil */
export interface Style {
  id: string;
  name: string;
  type: "paint" | "text" | "effect" | "grid";
  description?: string;
  /** Sortierung in Listen (Bruchindex wie bei Knoten) */
  position?: string;
  paints?: Paint[];
  text?: TextStyle;
  /** Textstil: Absatzabstand in px (steht am Knoten in `text.paragraphSpacing`); fehlt = Abstand der Ebene bleibt */
  paragraphSpacing?: number;
  effects?: Effect[];
  /** Rasterstil: Layout-Raster */
  grids?: LayoutGrid[];
  /** veraltet (mit Hinweis und Ersatz) */
  deprecated?: Deprecation;
  /** Herkunft, z. B. Bibliotheksschlüssel aus Figma */
  key?: string;
  /** Kopie aus einer Figma-Bibliothek (deren Bibliotheksschlüssel), noch nicht mit einer Moqli-Bibliothek verknüpft */
  sourceLibrary?: string;
  /** ID in der Bibliotheksdatei (Figma `publishID` der Kopie) – verbindet auch ohne Figma-Schlüssel */
  sourceId?: string;
  /** Kopie aus einer Bibliothek */
  library?: LibraryRef;
}

export interface Asset { hash: string; mime: string; bytes: number }

export type ColorProfile = "srgb" | "display-p3";

export interface MoqliDocument {
  modelVersion: number;
  name: string;
  rootId: NodeId;
  nodes: Record<NodeId, Node>;
  /** Gemeinsame Pfade (z. B. Glyphen) nach ID, damit sie nur einmal gespeichert werden. */
  paths: Record<string, string>;
  variables: Record<string, Variable>;
  variableCollections: Record<string, VariableCollection>;
  /** Farb-, Text- und Effektstile (fehlt in älteren Dokumenten) */
  styles?: Record<string, Style>;
  assets: Record<string, Asset>;
  /** Sprachen der Datei nach Sprachcode (BCP 47); fehlt in Dateien ohne Lokalisierung */
  languages?: Record<string, import("./l10n.ts").Language>;
  /** Übersetzungen: Schlüssel → Sprachcode → ICU-Nachricht */
  translations?: Record<string, Record<string, string>>;
  /** Datenquellen nach ID (fehlt in Dateien ohne Daten) */
  dataSources?: Record<string, import("./data.ts").DataSource>;
  /** Kategorien der Dev-Mode-Annotationen (Welle 14.1); fehlt = eingebaute Kategorien, siehe annotationCategories() */
  annotationCategories?: Record<string, import("./annotationcategories.ts").StoredAnnotationCategory>;
  /**
   * Farbprofil der Datei: Farbwerte gelten als sRGB (Standard) oder als Display P3 (wie in Figma; auf
   * P3-Bildschirmen kräftigere Farben). Bilder bleiben sRGB.
   */
  colorProfile?: ColorProfile;
  /** `importer`: Stand des Figma-Imports (fehlt bei Importen vor Revision 2) – siehe FIGMA_IMPORTER_REVISION */
  source?: { format: "figma" | "sketch" | "penpot"; version: number; importedAt: string; importer?: number; meta?: Record<string, unknown> };
}

/**
 * Stand des Figma-Imports. Erhöhen, wenn ein Fehler nur durch erneutes Hochladen der .fig behoben wird; ältere
 * Dateien zeigen dann einen Hinweis. 2: Auto Layout ohne Größenangabe der Hauptachse wächst mit dem Inhalt.
 * 3: Variablen-Modes an Ebenen (Figma `variableModeBySetMap`).
 * Nicht angehoben für die Dev-Mode-Annotationen aus der .fig: Sie liegen in der Datenbank, nicht im Dokument (der
 * Hinweis prüft nur bearbeitete Dokumente, unbearbeitete werden ohnehin bei jedem Laden neu importiert) und fehlen
 * nur, wo die Datei überhaupt welche hat – ein Hinweis an allen bearbeiteten Dateien wäre meist falscher Alarm.
 */
export const FIGMA_IMPORTER_REVISION = 3;

/** Kinder eines Knotens, sortiert nach Bruchindex (Bytevergleich, wie Figma). */
export function childrenOf(doc: MoqliDocument, id: NodeId, index?: Map<NodeId, Node[]>): Node[] {
  if (index) return index.get(id) ?? [];
  return Object.values(doc.nodes)
    .filter((n) => n.parentId === id)
    .sort((a, b) => (a.position < b.position ? -1 : a.position > b.position ? 1 : 0));
}

/**
 * Oberste Ebenen einer Seite für Bildschirme: Kinder der Seite, Sections aufgelöst (auch verschachtelt) – Sections
 * gliedern nur, die Frames darin sind die Bildschirme. Sichtbarkeit prüft der Aufrufer.
 */
export function pageLayers(doc: MoqliDocument, pageId: NodeId, index?: Map<NodeId, Node[]>): Node[] {
  return childrenOf(doc, pageId, index).flatMap((n) => (n.type === "section" ? (n.visible ? pageLayers(doc, n.id, index) : []) : [n]));
}

export function buildChildIndex(doc: MoqliDocument): Map<NodeId, Node[]> {
  const map = new Map<NodeId, Node[]>();
  for (const n of Object.values(doc.nodes)) {
    if (n.parentId === null) continue;
    let list = map.get(n.parentId);
    if (!list) map.set(n.parentId, (list = []));
    list.push(n);
  }
  for (const list of map.values()) list.sort((a, b) => (a.position < b.position ? -1 : a.position > b.position ? 1 : 0));
  return map;
}

export function multiply(m: Matrix, n: Matrix): Matrix {
  return [
    m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}
export * from "./resolve.ts";
export * from "./modes.ts";
export * from "./geometry.ts";
export * from "./shapes.ts";
export * from "./order.ts";
export * from "./canvasorder.ts";
export * from "./crdt.ts";
export * from "./ydocview.ts";
export * from "./plugins.ts";
export * from "./media.ts";
export * from "./migrate.ts";
export * from "./glyphpack.ts";
export * from "./vector.ts";
export * from "./vectorops.ts";
export * from "./textpath.ts";
export * from "./variables.ts";
export * from "./protovars.ts";
export * from "./computed.ts";
export * from "./branching.ts";
export * from "./overrides.ts";
export { normalizeOverridePaths } from "./overridepaths.ts";
export { fixStaleVariablePaints } from "./stalepaints.ts";
export * from "./layout.ts";
export * from "./grid.ts";
export * from "./textruns.ts";
export * from "./constraints.ts";
export * from "./ops.ts";
export * from "./align.ts";
export * from "./materialize.ts";
export * from "./breakpoints.ts";
export * from "./components.ts";
export * from "./styles.ts";
export * from "./library.ts";
export * from "./libanalytics.ts";
export * from "./variableusage.ts";
export * from "./bindings.ts";
export * from "./responsive.ts";
export * from "./extended.ts";
export * from "./slots.ts";
export * from "./instancelayout.ts";
export * from "./playground.ts";
export * from "./partial.ts";
export * from "./pagedocs.ts";
export * from "./pagemirror.ts";
export * from "./crosspage.ts";
export * from "./usageindex.ts";
export * from "./pagebridge.ts";
export { sliceUpdate } from "./updatechunks.ts";
export * from "./compactnodes.ts";
export * from "./selectioncolors.ts";
export * from "./icu.ts";
export * from "./l10n.ts";
export * from "./data.ts";
export * from "./layoutgrid.ts";
export * from "./devices.ts";
export * from "./adaptive.ts";
export * from "./flowmap.ts";
export * from "./protoinstances.ts";
export * from "./gamepad.ts";
export * from "./deprecation.ts";
export * from "./lineage.ts";
export * from "./versioned.ts";
export * from "./motionvars.ts";
export * from "./motion.ts";
export * from "./spec.ts";
export * from "./annotationcategories.ts";
export * from "./filequeries.ts";
export * from "./wholefile.ts";
export * from "./bindingsync.ts";
export * from "./affectedvars.ts";
