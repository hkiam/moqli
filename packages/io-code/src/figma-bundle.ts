/**
 * Austauschformat „Moqli → Figma“: ein JSON-Paket, das das Figma-Plugin („Moqli“, Modus „Aus Moqli importieren“)
 * Knoten für Knoten in Figma aufbaut. Alle Werte stehen schon in Figma-Schreibweise (Paints, Effekte, Matrizen,
 * Auto-Layout-Felder), damit das Plugin nur noch zuweisen muss. Nur Typen – auch vom Plugin genutzt.
 */

export const FIGMA_BUNDLE_FORMAT = "moqli-figma-import";

export type FMatrix = [[number, number, number], [number, number, number]];
export interface FRGB { r: number; g: number; b: number }
export interface FRGBA extends FRGB { a: number }
export type FBlend = "PASS_THROUGH" | "NORMAL" | "DARKEN" | "MULTIPLY" | "COLOR_BURN" | "LIGHTEN" | "SCREEN" | "COLOR_DODGE" | "OVERLAY" | "SOFT_LIGHT" | "HARD_LIGHT" | "DIFFERENCE" | "EXCLUSION" | "HUE" | "SATURATION" | "COLOR" | "LUMINOSITY";

export type FPaint =
  | { type: "SOLID"; color: FRGB; opacity: number; visible: boolean; blendMode: FBlend; variableId?: string }
  | { type: "GRADIENT_LINEAR" | "GRADIENT_RADIAL" | "GRADIENT_ANGULAR" | "GRADIENT_DIAMOND"; gradientStops: { position: number; color: FRGBA }[]; gradientTransform: FMatrix; opacity: number; visible: boolean; blendMode: FBlend }
  | { type: "IMAGE"; imageHash: string; scaleMode: "FILL" | "FIT" | "CROP" | "TILE"; scalingFactor?: number; imageTransform?: FMatrix; opacity: number; visible: boolean; blendMode: FBlend };

export type FEffect =
  | { type: "DROP_SHADOW" | "INNER_SHADOW"; color: FRGBA; offset: { x: number; y: number }; radius: number; spread: number; visible: boolean; blendMode: FBlend; showShadowBehindNode?: boolean }
  | { type: "LAYER_BLUR" | "BACKGROUND_BLUR"; radius: number; visible: boolean; blurType?: "NORMAL" | "PROGRESSIVE"; startRadius?: number; startOffset?: { x: number; y: number }; endOffset?: { x: number; y: number } }
  | { type: "NOISE"; noiseType: "MONOTONE" | "DUOTONE" | "MULTITONE"; color: FRGBA; secondaryColor?: FRGBA; noiseSize: number; density: number; opacity?: number; blendMode: FBlend; visible: boolean }
  | { type: "GLASS"; radius: number; refraction: number; depth: number; dispersion: number; lightAngle: number; lightIntensity: number; visible: boolean };

export type FLineHeight = { unit: "AUTO" } | { unit: "PIXELS" | "PERCENT"; value: number };
export interface FLetterSpacing { unit: "PIXELS" | "PERCENT"; value: number }
export interface FFontName { family: string; style: string }

export interface FTextStyle {
  fontName: FFontName; fontSize: number; lineHeight: FLineHeight; letterSpacing: FLetterSpacing;
  textCase?: "ORIGINAL" | "UPPER" | "LOWER" | "TITLE"; textDecoration?: "NONE" | "UNDERLINE" | "STRIKETHROUGH"; paragraphSpacing?: number;
}

export interface FTextRange {
  start: number; end: number;
  fontName?: FFontName; fontSize?: number; fills?: FPaint[]; letterSpacing?: FLetterSpacing; lineHeight?: FLineHeight;
  textCase?: FTextStyle["textCase"]; textDecoration?: FTextStyle["textDecoration"];
}

export interface FText extends FTextStyle {
  characters: string;
  textAlignHorizontal: "LEFT" | "CENTER" | "RIGHT" | "JUSTIFIED";
  textAlignVertical: "TOP" | "CENTER" | "BOTTOM";
  textAutoResize: "NONE" | "WIDTH_AND_HEIGHT" | "HEIGHT" | "TRUNCATE";
  maxLines?: number;
  ranges: FTextRange[];
}

export interface FLayout {
  layoutMode: "HORIZONTAL" | "VERTICAL";
  itemSpacing: number; counterAxisSpacing?: number;
  paddingTop: number; paddingRight: number; paddingBottom: number; paddingLeft: number;
  primaryAxisAlignItems: "MIN" | "CENTER" | "MAX" | "SPACE_BETWEEN";
  counterAxisAlignItems: "MIN" | "CENTER" | "MAX" | "BASELINE";
  primaryAxisSizingMode: "FIXED" | "AUTO"; counterAxisSizingMode: "FIXED" | "AUTO";
  layoutWrap: "NO_WRAP" | "WRAP"; itemReverseZIndex?: boolean;
}

export type FTransition = {
  type: "DISSOLVE" | "SMART_ANIMATE" | "MOVE_IN" | "MOVE_OUT" | "PUSH" | "SLIDE_IN" | "SLIDE_OUT";
  direction?: "LEFT" | "RIGHT" | "TOP" | "BOTTOM"; matchLayers?: boolean;
  duration: number; easing: { type: "EASE_OUT" } | { type: "CUSTOM_CUBIC_BEZIER"; easingFunctionCubicBezier: { x1: number; y1: number; x2: number; y2: number } };
};
export type FAction =
  | { type: "BACK" } | { type: "CLOSE" } | { type: "URL"; url: string }
  | { type: "NODE"; destinationId: string; navigation: "NAVIGATE" | "OVERLAY" | "SWAP" | "SCROLL_TO" | "CHANGE_TO"; transition: FTransition | null; preserveScrollPosition?: boolean };
export interface FReaction { trigger: { type: "ON_CLICK" | "ON_HOVER" | "ON_PRESS" | "ON_DRAG" | "MOUSE_ENTER" | "MOUSE_LEAVE" | "AFTER_TIMEOUT"; timeout?: number }; actions: FAction[] }

export interface FStrokeProps {
  strokes?: FPaint[]; strokeWeight?: number; strokeAlign?: "INSIDE" | "CENTER" | "OUTSIDE"; strokeJoin?: "MITER" | "BEVEL" | "ROUND";
  strokeCap?: "NONE" | "ROUND" | "SQUARE" | "ARROW_LINES" | "ARROW_EQUILATERAL"; dashPattern?: number[];
}

/** Override in einer Instanz; leerer `path` = die Instanz selbst */
export interface FOverride extends FStrokeProps {
  path: string[];
  name?: string; characters?: string; fontName?: FFontName; fontSize?: number;
  visible?: boolean; opacity?: number; fills?: FPaint[]; effects?: FEffect[]; swapComponentId?: string; layoutGrids?: FLayoutGrid[];
  width?: number; height?: number; transform?: FMatrix;
  child?: FNode["child"];
  sizing?: { primary?: "FIXED" | "AUTO"; counter?: "FIXED" | "AUTO" };
  /** Eigenschaftswerte einer verschachtelten Instanz (nach Eigenschafts-ID im Paket) */
  properties?: Record<string, FPropValue>;
  /** Prototyp-Override: Reactions der Ebene in dieser Instanz (ersetzen die der Hauptkomponente; leer = keine) */
  reactions?: FReaction[];
}

/** Layout-Raster in Figma-Schreibweise; ohne `count` = automatisch (im Plugin `Infinity`) */
export type FLayoutGrid =
  | { pattern: "COLUMNS" | "ROWS"; alignment: "MIN" | "MAX" | "CENTER" | "STRETCH"; gutterSize: number; count?: number; sectionSize?: number; offset?: number; visible: boolean; color: FRGBA }
  | { pattern: "GRID"; sectionSize: number; visible: boolean; color: FRGBA };

export type FPropValue = boolean | string;
/** Komponenten-Eigenschaft; bei INSTANCE_SWAP ist `default` die Komponenten-ID im Paket */
export interface FPropDef { id: string; name: string; type: "BOOLEAN" | "TEXT" | "INSTANCE_SWAP"; default: FPropValue; preferred?: string[]; description?: string }

export type FNodeType = "FRAME" | "GROUP" | "SECTION" | "RECTANGLE" | "ELLIPSE" | "LINE" | "VECTOR" | "BOOLEAN_OPERATION" | "TEXT" | "COMPONENT" | "COMPONENT_SET" | "INSTANCE";

export interface FNode extends FStrokeProps {
  /** Moqli-ID (Ziel für Reaktionen und Instanzen) */
  id: string;
  /** Override-Schlüssel innerhalb von Komponenten */
  key: string;
  type: FNodeType;
  name: string;
  visible: boolean; locked: boolean; opacity: number; blendMode: FBlend;
  width: number; height: number;
  /** relativ zum Elternknoten wie Figmas `relativeTransform` */
  transform: FMatrix;
  fills?: FPaint[];
  effects?: FEffect[];
  cornerRadius?: number; radii?: [number, number, number, number]; cornerSmoothing?: number;
  layoutGrids?: FLayoutGrid[];
  /** Seitenverhältnis sperren */
  lockAspectRatio?: boolean;
  /** Mindest- und Höchstmaße (Figma erlaubt sie nur in und an Auto-Layout-Rahmen) */
  sizeLimits?: { minWidth?: number; maxWidth?: number; minHeight?: number; maxHeight?: number };
  clipsContent?: boolean;
  isMask?: boolean; maskType?: "ALPHA" | "VECTOR" | "LUMINANCE";
  constraints?: { horizontal: "MIN" | "CENTER" | "MAX" | "STRETCH" | "SCALE"; vertical: "MIN" | "CENTER" | "MAX" | "STRETCH" | "SCALE" };
  layout?: FLayout;
  child?: { layoutPositioning?: "ABSOLUTE"; layoutGrow?: number; layoutAlign?: "STRETCH" | "INHERIT" };
  text?: FText;
  vectorPaths?: { windingRule: "NONZERO" | "EVENODD" | "NONE"; data: string }[];
  booleanOperation?: "UNION" | "SUBTRACT" | "INTERSECT" | "EXCLUDE";
  /** Instanz: ID der Komponente im Paket */
  componentId?: string;
  overrides?: FOverride[];
  /** Instanz: Werte der Komponenten-Eigenschaften (nach Eigenschafts-ID im Paket) */
  properties?: Record<string, FPropValue>;
  /** Komponente/Variantenset: definierte Eigenschaften */
  propertyDefs?: FPropDef[];
  /** Ebene in einer Komponente: an Eigenschaften gebundene Felder (Eigenschafts-ID im Paket) */
  propertyRefs?: { visible?: string; characters?: string; mainComponent?: string };
  /** verknüpfte Stile (IDs im Paket) */
  styles?: { fill?: string; stroke?: string; text?: string; effect?: string };
  reactions?: FReaction[];
  description?: string;
  children?: FNode[];
}

export interface FPage { id: string; name: string; background?: FRGBA; nodes: FNode[]; flows: { nodeId: string; name: string; description?: string }[] }

export interface FCollection { id: string; name: string; modes: { id: string; name: string }[]; defaultModeId: string }
export interface FVariable {
  id: string; name: string; collectionId: string; type: "COLOR" | "FLOAT" | "STRING" | "BOOLEAN";
  valuesByMode: Record<string, FRGBA | number | string | boolean | { aliasId: string }>;
  description?: string; scopes?: string[]; codeSyntax?: Record<string, string>;
}
export interface FStyle { id: string; name: string; type: "PAINT" | "TEXT" | "EFFECT"; description?: string; paints?: FPaint[]; text?: FTextStyle; effects?: FEffect[] }

export interface FigmaBundle {
  format: typeof FIGMA_BUNDLE_FORMAT;
  version: 1;
  name: string;
  exportedAt: string;
  pages: FPage[];
  /** Bilder nach Moqli-Hash, Base64 */
  images: Record<string, string>;
  collections: FCollection[];
  variables: FVariable[];
  styles: FStyle[];
  /** was nicht oder nur angenähert übertragen wird */
  warnings: string[];
}
