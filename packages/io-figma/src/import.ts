/**
 * Abbildung Figma (Kiwi-Message) → Moqli-Dokumentmodell v0.
 *
 * Strategie für Phase 0/1: Figmas vorberechnete Geometrie (fillGeometry, strokeGeometry,
 * Glyphen, derivedSymbolData) wird übernommen. So rendert der Viewer treu, ohne Layout-Engine
 * und ohne installierte Schriften. Die semantischen Eigenschaften (Auto Layout, Textstil,
 * Overrides) werden parallel abgebildet, damit später bearbeitet werden kann.
 */
import {
  MODEL_VERSION, FIGMA_IMPORTER_REVISION, networkFillGeometry, type BlendMode, type Color, type Effect, type GeometryPath, type InstanceOverride,
  type Matrix, type MoqliDocument, type Node, type NodeType, type Paint, type Stroke, type Variable,
  type VariableCollection, type AutoLayout, type TextRun, type TextStyle, type ParagraphStyle, type PrototypeAction, type PrototypeTransition, type PrototypeInfo, type ProtoExpr, type ProtoOp, type Spring, SPRING_PRESETS, springEasing, type PrototypeInteraction, type ExportSetting, type PrototypeTrigger, type Constraint, type GridAlign, type GridChild, type GridLayout, type GridTrack, normalizeRuns,
  type Style, type StyleKind, type StyleRefs, styleMatches, normalizeScopes, type NumberBindings, type NumberField, type FontField, type EffectField, type EffectBindings, defaultModes, numberFieldValue, resolveVariableNumber, resolveVariableString,
  normalizeOverridePaths, fixStaleVariablePaints, type LayoutGrid, pathFrame, svgToVector, type TextOnPath,
} from "@moqli/model";
import { decodePathBlob, decodeVectorNetworkBlob, networkToPaths, pathToSvg } from "./blobs.ts";
import { decodeFig, type DecodedFig } from "./decode.ts";
import { applyComponentProps, type PropAssignment } from "./props.ts";
import { guidKey, type FigGUID, type FigNodeChange } from "./types.ts";
import { figmaAnnotations, type ImportedAnnotation } from "./annotations.ts";

export interface ImportReport {
  source: { kind: string; version: number; fileName?: string };
  nodeCount: number;
  nodesByType: Record<string, number>;
  skipped: { softDeleted: number; orphaned: number };
  pages: { id: string; name: string; internal: boolean; nodeCount: number }[];
  fonts: { family: string; style: string; uses: number }[];
  images: { referenced: number; missing: string[] };
  externalComponents: { componentId: string; uses: number }[];
  variables: number;
  /** Stile und Ebenen mit Stilverweis */
  styles?: { count: number; linkedNodes: number };
  /**
   * Texte mit veralteten Feldern am Knoten: Figma zeichnet mit dem verknüpften Textstil (`style`) bzw. mit anderer
   * Größe, als am Knoten steht (`glyphs`). Moqli übernimmt dann die Werte, mit denen Figma tatsächlich gesetzt hat.
   */
  staleTextStyles?: { style: number; glyphs: number };
  /** Figma-Felder, die nicht semantisch abgebildet wurden (bleiben in ext.figma). */
  unmappedFields: Record<string, number>;
  /** Warnungen als Text (dedupliziert, höchstens 200) – für bestehende Abnehmer; gruppiert siehe `issues` */
  warnings: string[];
  /**
   * Hinweise gruppiert nach Art (seit Importer-Revision mit Bericht): was beim Import übersprungen, verworfen oder
   * angenähert wurde, mit Anzahl und einigen Beispielebenen. Ältere Berichte haben das Feld nicht.
   */
  issues?: ImportIssue[];
  /** Dev-Mode-Annotationen und Maße: übernommen bzw. übersprungen (Ebene fehlt, Maß in Instanzen, leer) */
  annotations?: { imported: number; skipped: number };
  durationMs: number;
}

/** Bereich eines Import-Hinweises (für die Gruppierung im Bericht) */
export type ImportIssueCategory = "layers" | "prototype" | "paints" | "effects" | "other";

/** Ein Hinweis einer Art: z. B. „Ebenentyp Notizzettel übersprungen“, 3×, mit Beispielebenen */
export interface ImportIssue {
  category: ImportIssueCategory;
  /** Stabiler Schlüssel der Art, z. B. `layer:STICKY`, `prototype:no-target:navigate`, `paint:emoji` */
  code: string;
  /** `warning`: Inhalt fehlt oder wirkt anders; `info`: angenähert, meist ohne sichtbaren Unterschied */
  severity: "warning" | "info";
  /** Verständliche Beschreibung (deutsch) */
  message: string;
  /** Wie oft es vorkam */
  count: number;
  /** Bis zu fünf betroffene Figma-Ebenen mit Name und Seite */
  examples: { nodeId: string; name: string; page?: string }[];
}

export interface ImportResult {
  document: MoqliDocument;
  /** Dev-Mode-Annotationen und Maße der Datei (gespeichert werden sie in der Datenbank, nicht im Dokument) */
  annotations: ImportedAnnotation[];
  images: Map<string, Uint8Array>;
  report: ImportReport;
  /** Figmas eigenes Vorschaubild (kann veraltet sein). */
  thumbnail: Uint8Array | undefined;
}

/** Felder, die semantisch abgebildet werden oder reine Interna sind. */
const MAPPED = new Set([
  "guid", "phase", "parentIndex", "type", "name", "visible", "locked", "opacity", "blendMode", "transform", "size",
  "fillPaints", "strokePaints", "strokeWeight", "strokeAlign", "strokeJoin", "strokeCap", "dashPattern", "effects",
  "fillGeometry", "strokeGeometry", "frameMaskDisabled", "mask", "cornerRadius",
  "rectangleTopLeftCornerRadius", "rectangleTopRightCornerRadius", "rectangleBottomLeftCornerRadius", "rectangleBottomRightCornerRadius",
  "rectangleCornerRadiiIndependent", "textData", "derivedTextData", "fontSize", "fontName", "lineHeight", "letterSpacing",
  "textAutoResize", "symbolData", "derivedSymbolData", "stackMode", "stackSpacing", "stackHorizontalPadding",
  "stackVerticalPadding", "stackPaddingRight", "stackPaddingBottom", "stackPrimaryAlignItems", "stackCounterAlignItems",
  "stackPrimarySizing", "stackCounterSizing", "stackWrap", "stackCounterSpacing", "stackReverseZIndex", "isExposedInstance", "strokesIncludedInLayout", "isSoftDeleted", "resizeToFit",
  "isStateGroup", "editInfo", "derivedSymbolDataLayoutVersion", "textUserLayoutVersion", "textExplicitLayoutVersion",
  "textBidiVersion", "fontVersion", "internalOnly", "variableSetModes", "variableDataValues", "variableResolvedType",
  "variableSetID", "codeSyntax", "description", "symbolDescription", "overlayPositionType", "overlayBackgroundInteraction", "overlayBackgroundAppearance", "overrideKey", "stackChildPrimaryGrow", "stackChildAlignSelf",
  "stackPositioning", "backgroundColor", "textAlignHorizontal", "textAlignVertical", "textCase", "textDecoration",
  "textTruncation", "maxLines", "paragraphSpacing", "toggledOnOTFeatures", "toggledOffOTFeatures",
  "prototypeInteractions", "scrollDirection", "scrollBehavior", "prototypeStartingPoint", "prototypeDevice", "exportSettings", "maskType", "maskIsOutline",
  "gridRows", "gridColumns", "gridRowGap", "gridColumnGap", "gridRowAnchor", "gridColumnAnchor", "gridRowSpan", "gridColumnSpan",
  "gridColumnsSizing", "gridRowsSizing", "gridChildVerticalAlign", "gridChildHorizontalAlign",
  "horizontalConstraint", "verticalConstraint", "booleanOperation", "fontVariantCommonLigatures", "fontVariantContextualLigatures",
  "layoutGrids", "cornerSmoothing", "proportionsConstrained", "minSize", "maxSize",
]);

const NO_NODE = 4294967295;
/** Figma-Ebenentypen ohne Entsprechung in Moqli (deutsch für den Bericht) */
const LAYER_LABEL: Record<string, string> = {
  STICKY: "Notizzettel (FigJam)", CONNECTOR: "Verbinder (FigJam)", SHAPE_WITH_TEXT: "Form mit Text (FigJam)", STAMP: "Stempel (FigJam)",
  WASHI_TAPE: "Washi-Tape (FigJam)", HIGHLIGHT: "Markierung (FigJam)", CODE_BLOCK: "Codeblock", TABLE: "Tabelle", TABLE_CELL: "Tabellenzelle",
  WIDGET: "Widget", EMBED: "Einbettung", LINK_UNFURL: "Link-Vorschau", MEDIA: "Medien", SLICE: "Slice", SLIDE: "Folie (Slides)",
  SLIDE_GRID: "Folienraster (Slides)", SLIDE_ROW: "Folienreihe (Slides)", INTERACTIVE_SLIDE_ELEMENT: "Interaktives Folienelement", ASSISTED_LAYOUT: "Assistiertes Layout",
};
const TRIGGER: Record<string, PrototypeTrigger> = {
  ON_CLICK: "click", ON_HOVER: "hover", ON_PRESS: "press", MOUSE_DOWN: "press", MOUSE_ENTER: "mouse-enter", MOUSE_LEAVE: "mouse-leave",
  AFTER_TIMEOUT: "after-delay", ON_DRAG: "drag", DRAG: "drag", ON_KEY_DOWN: "key", MOUSE_UP: "click",
};
/** Figma-Übergang (z. B. MOVE_FROM_RIGHT, SLIDE_OUT_TO_LEFT) mit Dauer und Verlauf */
function transitionOf(a: Raw): PrototypeTransition | undefined {
  if (!a.transitionType) return undefined;
  const t = String(a.transitionType);
  const side = (/(?:FROM|TO)_(LEFT|RIGHT|TOP|BOTTOM)$/.exec(t)?.[1]?.toLowerCase()) as PrototypeTransition["direction"] | undefined;
  const type: PrototypeTransition["type"] = t === "INSTANT_TRANSITION" ? "instant" : t === "SMART_ANIMATE" || t === "SCROLL_ANIMATE" ? "smart-animate"
    : t.startsWith("MOVE_FROM") ? "move-in" : t.startsWith("MOVE_OUT") ? "move-out" : t.startsWith("PUSH") ? "push"
    : t.startsWith("SLIDE_FROM") ? "slide-in" : t.startsWith("SLIDE_OUT") ? "slide-out" : "dissolve";
  const out: PrototypeTransition = { type, duration: Number(a.transitionDuration ?? 0.3) };
  if (side) out.direction = side;
  // Verlauf: Bézier-Kurven direkt, Voreinstellungen nach Namen; Federn (SPRING) näherungsweise als ease-out
  const name = String(a.easingType ?? "");
  const f = a.easingFunction as number[] | undefined;
  const PRESET: Record<string, [number, number, number, number]> = {
    LINEAR: [0, 0, 1, 1], IN_CUBIC: [0.42, 0, 1, 1], OUT_CUBIC: [0, 0, 0.58, 1], INOUT_CUBIC: [0.42, 0, 0.58, 1], IN_AND_OUT_CUBIC: [0.42, 0, 0.58, 1],
    IN_BACK_CUBIC: [0.3, -0.05, 0.7, -0.5], OUT_BACK_CUBIC: [0.45, 1.45, 0.8, 1], INOUT_BACK_CUBIC: [0.7, -0.4, 0.4, 1.4],
  };
  if (/CUBIC|LINEAR/.test(name) && Array.isArray(f) && f.length === 4 && f.every((v) => Number.isFinite(v))) out.easing = f.map((v) => Math.round(v * 1000) / 1000) as PrototypeTransition["easing"];
  else if (PRESET[name]) out.easing = PRESET[name];
  const spring = springOf(a);
  if (spring) { out.spring = spring; out.duration = springEasing(spring).duration; }
  return out;
}
const NAVIGATION: Record<string, PrototypeAction["type"]> = { NAVIGATE: "navigate", SWAP_STATE: "change-to", OVERLAY: "overlay", SWAP: "swap-overlay", SCROLL_TO: "scroll-to" };

/** Verweise auf Variablen und Collections (aus dem Import) */
export interface VarRefs { variable(alias: Raw | undefined): string | undefined; collection(id: Raw | undefined): string | undefined }

const EXPR_OP: Record<string, ProtoOp> = {
  ADDITION: "+", SUBTRACTION: "-", MULTIPLY: "*", DIVIDE: "/", EQUALS: "==", NOT_EQUAL: "!=", LESS_THAN: "<", LESS_THAN_OR_EQUAL: "<=",
  GREATER_THAN: ">", GREATER_THAN_OR_EQUAL: ">=", AND: "&&", OR: "||",
};

/** Figma-VariableData (Wert, Variable oder Ausdruck) als Prototyp-Ausdruck */
function exprOf(d: Raw | undefined, refs: VarRefs, depth = 0): ProtoExpr | undefined {
  const v = d?.value;
  if (!v || depth > 20) return undefined;
  const type = String(d.dataType ?? "");
  if (type === "ALIAS" || (v.alias && !type)) { const id = refs.variable(v.alias); return id ? { var: id } : undefined; }
  if (type === "EXPRESSION" || v.expressionValue) {
    const e = v.expressionValue ?? {};
    const args = ((e.expressionArguments as Raw[] | undefined) ?? []).map((a) => exprOf(a, refs, depth + 1));
    if (args.some((a) => !a)) return undefined;
    const list = args as ProtoExpr[];
    const fn = String(e.expressionFunction ?? "");
    if (EXPR_OP[fn] && list.length >= 2) return list.slice(1).reduce<ProtoExpr>((acc, x) => ({ op: EXPR_OP[fn]!, args: [acc, x] }), list[0]!);
    if (fn === "NOT" && list[0]) return { op: "!", args: [list[0]] };
    if (fn === "NEGATE" && list[0]) return { op: "neg", args: [list[0]] };
    if (fn === "IS_TRUTHY" && list[0]) return { op: "!", args: [{ op: "!", args: [list[0]] }] };
    if (fn === "STRINGIFY" && list[0]) return { op: "+", args: [{ lit: "" }, list[0]] };
    return undefined;
  }
  if (type === "BOOLEAN" || typeof v.boolValue === "boolean") return { lit: !!v.boolValue };
  if (type === "FLOAT" || typeof v.floatValue === "number") return { lit: Number(v.floatValue ?? 0) };
  if (type === "STRING" || typeof v.textValue === "string") return { lit: String(v.textValue ?? "") };
  if (type === "COLOR" || v.colorValue) return { lit: color(v.colorValue) };
  return undefined;
}

/** Federn: Voreinstellungen nach Namen, eigene Federn aus easingFunction (Masse, Steifigkeit, Dämpfung) */
function springOf(a: Raw): Spring | undefined {
  const name = String(a.easingType ?? "");
  const f = a.easingFunction as number[] | undefined;
  if (name === "CUSTOM_SPRING" && Array.isArray(f) && f.length >= 3 && f.slice(0, 3).every((v) => Number.isFinite(v) && v > 0)) return { mass: f[0]!, stiffness: f[1]!, damping: f[2]! };
  if (name === "GENTLE_SPRING" || name === "SPRING") return SPRING_PRESETS.gentle;
  if (name === "SPRING_PRESET_ONE") return SPRING_PRESETS.quick;
  if (name === "SPRING_PRESET_TWO") return SPRING_PRESETS.bouncy;
  if (name === "SPRING_PRESET_THREE") return SPRING_PRESETS.slow;
  return undefined;
}

/** Verworfene bzw. unvollständige Prototyp-Angabe melden (Schlüssel der Art, verständliche Beschreibung, Wichtigkeit) */
export type PrototypeDrop = (code: string, message: string, severity: "warning" | "info") => void;

/** Aktionsarten mit Ziel (deutsch für Hinweise) */
const ACTION_LABEL: Partial<Record<PrototypeAction["type"], string>> = {
  navigate: "Navigieren zu", "change-to": "Ändern zu", overlay: "Overlay öffnen", "swap-overlay": "Overlay tauschen", "scroll-to": "Scrollen zu",
};
/** Figma-Auslöser, die Moqli nicht kennt (deutsch für Hinweise) */
const TRIGGER_LABEL: Record<string, string> = {
  ON_MEDIA_HIT: "Video erreicht Zeitpunkt", ON_MEDIA_END: "Video endet", ON_VOICE: "Sprache",
};

/** Eine Figma-Aktion (rekursiv für Bedingungen) */
function actionOf(a: Raw, refs: VarRefs, depth = 0, drop: PrototypeDrop = () => {}): PrototypeAction | undefined {
  const t = a.transitionNodeID && a.transitionNodeID.sessionID !== NO_NODE ? guidKey(a.transitionNodeID) : undefined;
  const transition = transitionOf(a);
  const ct = String(a.connectionType ?? "");
  if (ct === "SET_VARIABLE") {
    const variableId = refs.variable(a.targetVariable?.id ?? (a.targetVariableID ? { guid: a.targetVariableID } : undefined));
    const value = exprOf(a.targetVariableData, refs);
    if (variableId && value) return { type: "set-variable", variableId, value };
    drop(variableId ? "prototype:variable-value" : "prototype:variable", variableId
      ? "Prototyp-Aktion „Variable setzen“ verworfen: der Ausdruck nutzt eine Funktion, die Moqli nicht kennt"
      : "Prototyp-Aktion „Variable setzen“ verworfen: die Variable fehlt in der Datei (z. B. aus einer nicht eingebundenen Bibliothek)", "warning");
    return undefined;
  }
  if (ct === "SET_VARIABLE_MODE") {
    const collectionId = refs.collection(a.targetVariableSetID);
    const modeId = a.targetVariableModeID ? guidKey(a.targetVariableModeID) : undefined;
    if (collectionId && modeId) return { type: "set-mode", collectionId, modeId };
    drop("prototype:mode", "Prototyp-Aktion „Mode wechseln“ verworfen: die Variablensammlung oder der Mode fehlt in der Datei", "warning");
    return undefined;
  }
  if (ct === "CONDITIONAL") {
    if (depth > 8) { drop("prototype:conditional-depth", "Prototyp-Bedingung verworfen: zu tief verschachtelt (mehr als 8 Ebenen)", "warning"); return undefined; }
    const branches = ((a.conditionalActions as Raw[] | undefined) ?? []).map((b) => {
      const condition = b.condition ? exprOf(b.condition, refs) : undefined;
      if (b.condition && !condition) drop("prototype:condition", "Prototyp-Bedingung nicht lesbar: der Zweig gilt in Moqli immer (Ausdruck mit unbekannter Funktion oder fehlender Variable)", "warning");
      const actions = ((b.actions as Raw[] | undefined) ?? []).flatMap((x) => actionOf(x, refs, depth + 1, drop) ?? []);
      return { ...(condition ? { condition } : {}), actions };
    });
    return branches.length ? { type: "conditional", branches } : undefined;
  }
  let type: PrototypeAction["type"] | undefined;
  if (ct === "BACK") type = "back";
  else if (ct === "CLOSE") type = "close";
  else if (ct === "URL") type = "url";
  else if (ct === "INTERNAL_NODE") type = NAVIGATION[String(a.navigationType ?? "NAVIGATE")];
  // „Keine Aktion“ (NONE bzw. leer) ist auch in Figma wirkungslos
  if (!type) {
    if (ct && ct !== "NONE") {
      const what = ct === "INTERNAL_NODE" ? String(a.navigationType ?? "") : ct;
      drop(`prototype:action:${what}`, `Prototyp-Aktion „${what}“ wird nicht unterstützt und wurde verworfen`, "warning");
    }
    return undefined;
  }
  if (ACTION_LABEL[type] && !t) {
    drop(`prototype:no-target:${type}`, `Prototyp-Aktion „${ACTION_LABEL[type]}“ ohne Ziel verworfen (auch in Figma ohne Wirkung)`, "info");
    return undefined;
  }
  return { type, ...(t ? { target: t } : {}), ...(type === "url" && a.connectionURL ? { url: String(a.connectionURL) } : {}), ...(transition ? { transition } : {}) };
}

/** Prototyp-Angaben eines Figma-Knotens (Interaktionen, Scrollrichtung und -verhalten, Startpunkt) */
export function prototypeOf(n: Raw, refs: VarRefs, drop: PrototypeDrop = () => {}): PrototypeInfo | undefined {
  const out: PrototypeInfo = {};
  const interactions: PrototypeInteraction[] = [];
  for (const i of (n.prototypeInteractions as Raw[] | undefined) ?? []) {
    if (i.isDeleted || !i.event?.interactionType) continue;
    const it = String(i.event.interactionType);
    const trigger = TRIGGER[it];
    if (!trigger) {
      if (it !== "NONE") drop(`prototype:trigger:${it}`, `Prototyp-Auslöser „${TRIGGER_LABEL[it] ?? it}“ wird nicht unterstützt – die Interaktion wurde verworfen`, "warning");
      continue;
    }
    const actions = ((i.actions as Raw[] | undefined) ?? []).flatMap((a) => actionOf(a, refs, 0, drop) ?? []);
    const key = trigger === "key" ? keyBinding(i.event.keyTrigger?.keyCodes ?? i.event.keyCodes) : undefined;
    if (actions.length) interactions.push({ trigger, ...(trigger === "after-delay" ? { delay: Number(i.event.transitionTimeout ?? 0.8) } : {}), ...(key ? { key } : {}), actions });
  }
  if (interactions.length) out.interactions = interactions;
  // Als Overlay: Lage, Hintergrund und Schließen bei Klick außerhalb (am Ziel-Frame)
  const ovPos = OVERLAY_POSITION[String(n.overlayPositionType ?? "")];
  const ovBg = n.overlayBackgroundAppearance as Raw | undefined;
  if (ovPos || ovBg || n.overlayBackgroundInteraction !== undefined) {
    const overlay: NonNullable<PrototypeInfo["overlay"]> = {};
    if (ovPos && ovPos !== "center") overlay.position = ovPos;
    if (ovBg?.backgroundType === "NONE") overlay.background = null;
    else if (ovBg?.backgroundType === "SOLID_COLOR" && ovBg.backgroundColor) {
      const c = ovBg.backgroundColor as { r: number; g: number; b: number; a: number };
      if (!(c.r === 0 && c.g === 0 && c.b === 0 && Math.abs(c.a - 0.4) < 0.005)) overlay.background = { r: c.r, g: c.g, b: c.b, a: c.a };
    }
    if (n.overlayBackgroundInteraction === "NONE") overlay.closeOnOutside = false;
    if (Object.keys(overlay).length) out.overlay = overlay;
  }
  const dir = String(n.scrollDirection ?? "NONE");
  if (dir === "VERTICAL" || dir === "HORIZONTAL" || dir === "BOTH") out.scroll = dir.toLowerCase() as "vertical";
  if (n.scrollBehavior === "FIXED_WHEN_CHILD_OF_SCROLLING_FRAME") out.scrollBehavior = "fixed";
  else if (n.scrollBehavior === "STICKY_SCROLLS") out.scrollBehavior = "sticky";
  const dev = n.prototypeDevice as Raw | undefined;
  if (dev?.type === "PRESET") {
    const id = String(dev.presetIdentifier ?? "").toUpperCase();
    out.device = /IPAD|TABLET|SURFACE_PRO/.test(id) ? "tablet" : /MACBOOK|IMAC|DESKTOP|SURFACE_BOOK|DELL|HP_|LAPTOP/.test(id) ? "desktop" : "phone";
  } else if (dev?.type === "NONE" || dev?.type === "PRESENTATION") out.device = "none";
  if (n.prototypeStartingPoint?.name) out.start = { name: String(n.prototypeStartingPoint.name), ...(n.prototypeStartingPoint.description ? { description: String(n.prototypeStartingPoint.description) } : {}) };
  return Object.keys(out).length ? out : undefined;
}

/** Spuren eines Grids in Reihenfolge (IDs) */
function gridTrackIds(m: Raw | undefined): string[] {
  const entries = ((m?.entries as Raw[] | undefined) ?? []).filter((e) => e.id);
  return entries.sort((a, b) => (String(a.position) < String(b.position) ? -1 : String(a.position) > String(b.position) ? 1 : 0)).map((e) => guidKey(e.id));
}

/** Grid Auto Layout: Spuren mit Größe (FLEX = Anteil, FIXED = px, HUG = Inhalt), Abstände, Innenabstand */
function gridOf(n: Raw): GridLayout | undefined {
  if (n.stackMode !== "GRID") return undefined;
  const track = (sizing: Map<string, Raw>) => (id: string): GridTrack => {
    const f = (sizing.get(id)?.maxSizing ?? sizing.get(id)?.minSizing) as Raw | undefined;
    if (f?.type === "FIXED") return { sizing: "fixed", value: Number(f.value) || 0 };
    if (f?.type === "HUG") return { sizing: "hug", value: 0 };
    return { sizing: "flex", value: Number(f?.value) || 1 };
  };
  const sizes = (m: Raw | undefined) => new Map(((m?.entries as Raw[] | undefined) ?? []).filter((e) => e.id).map((e) => [guidKey(e.id), e.trackSize as Raw]));
  const rows = gridTrackIds(n.gridRows).map(track(sizes(n.gridRowsSizing)));
  const columns = gridTrackIds(n.gridColumns).map(track(sizes(n.gridColumnsSizing)));
  if (!rows.length || !columns.length) return undefined;
  return {
    rows, columns,
    rowGap: n.gridRowGap ?? n.stackCounterSpacing ?? 0, columnGap: n.gridColumnGap ?? n.stackSpacing ?? 0,
    padding: { left: n.stackHorizontalPadding ?? 0, top: n.stackVerticalPadding ?? 0, right: n.stackPaddingRight ?? 0, bottom: n.stackPaddingBottom ?? 0 },
  };
}

/** Zelle eines Kindes im Grid des Elternknotens (Anker als Spur-IDs → Index) */
function gridChildOf(n: Raw, parent: Raw | undefined): GridChild | undefined {
  if (parent?.stackMode !== "GRID" || !n.gridRowAnchor || !n.gridColumnAnchor) return undefined;
  const row = gridTrackIds(parent.gridRows).indexOf(guidKey(n.gridRowAnchor)), column = gridTrackIds(parent.gridColumns).indexOf(guidKey(n.gridColumnAnchor));
  if (row < 0 || column < 0) return undefined;
  const align = (a: unknown): GridAlign | undefined => (a === "CENTER" ? "center" : a === "MAX" ? "end" : a === "MIN" ? "start" : undefined);
  const h = align(n.gridChildHorizontalAlign), v = align(n.gridChildVerticalAlign);
  return {
    row, column,
    ...(n.gridRowSpan > 1 ? { rowSpan: n.gridRowSpan } : {}), ...(n.gridColumnSpan > 1 ? { columnSpan: n.gridColumnSpan } : {}),
    ...(h && h !== "start" ? { horizontalAlign: h } : {}), ...(v && v !== "start" ? { verticalAlign: v } : {}),
  };
}

/** Export-Einstellungen (imageType, constraint CONTENT_SCALE/WIDTH/HEIGHT, suffix) */
function exportSettingsOf(n: Raw): ExportSetting[] | undefined {
  const out: ExportSetting[] = [];
  for (const e of (n.exportSettings as Raw[] | undefined) ?? []) {
    const format = ({ PNG: "png", JPEG: "jpg", JPG: "jpg", WEBP: "webp", SVG: "svg", PDF: "pdf" } as const)[String(e.imageType) as "PNG"];
    if (!format) continue;
    const t = String(e.constraint?.type ?? "CONTENT_SCALE");
    const value = Number(e.constraint?.value ?? 1) || 1;
    const svg = String(e.imageType) === "SVG" ? { ...(e.svgOutlineText === false ? { outlineText: false } : {}), ...(e.svgIDMode === "ALWAYS" ? { includeIds: true } : {}), ...(e.svgSimplifyStroke === true ? { simplifyStroke: true } : {}) } : {};
    out.push({ format, constraint: { type: t === "CONTENT_WIDTH" ? "width" : t === "CONTENT_HEIGHT" ? "height" : "scale", value }, suffix: String(e.suffix ?? ""), ...(Object.keys(svg).length ? { svg } : {}) });
  }
  return out.length ? out : undefined;
}

/** Mindest- und Höchstmaße (Figma minSize/maxSize, leere Achse = keine Grenze) */
export function sizeLimitsOf(min: Raw | undefined, max: Raw | undefined): Node["sizeLimits"] {
  const out: NonNullable<Node["sizeLimits"]> = {};
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined);
  const set = (k: keyof typeof out, v: unknown) => { const x = num(v); if (x !== undefined) out[k] = x; };
  set("minWidth", min?.value?.x); set("minHeight", min?.value?.y); set("maxWidth", max?.value?.x); set("maxHeight", max?.value?.y);
  return Object.keys(out).length ? out : undefined;
}

/** Achsen variabler Schriften (Figma `fontVariations`: Tag als 32-Bit-Zahl oder Text, Wert) → `fontVariations` */
export function fontVariationsOf(o: Raw | undefined): Record<string, number> | undefined {
  const list = o?.fontVariations;
  if (!Array.isArray(list) || !list.length) return undefined;
  const out: Record<string, number> = {};
  for (const v of list as Raw[]) {
    const t = v.axisTag;
    const tag = typeof t === "number" ? String.fromCharCode((t >>> 24) & 255, (t >>> 16) & 255, (t >>> 8) & 255, t & 255) : typeof t === "string" ? t : undefined;
    if (tag && /^[\x20-\x7e]{4}$/.test(tag) && typeof v.value === "number") out[tag] = v.value;
  }
  return Object.keys(out).length ? out : undefined;
}

/** OpenType-Schalter (Figma: Großbuchstaben-Tags) → `fontFeatures` */
/** Link eines Texts: URL oder Verweis auf einen Knoten der Datei */
function hyperlinkOf(h: Raw | undefined): string | undefined {
  if (!h) return undefined;
  if (typeof h.url === "string" && h.url) return h.url;
  const g = h.guid;
  return g && typeof g.sessionID === "number" ? `node:${g.sessionID}:${g.localID}` : undefined;
}

/** Bildanpassungen (paintFilter, je −1 … 1); Figmas „Sättigung“ heißt im Format `vibrance` */
function imageFilters(f: Raw | undefined): { filters?: import("@moqli/model").ImageFilters } {
  if (!f) return {};
  const out: Record<string, number> = {};
  for (const [k, v] of [["exposure", f.exposure], ["contrast", f.contrast], ["saturation", f.saturation ?? f.vibrance], ["temperature", f.temperature], ["tint", f.tint], ["highlights", f.highlights], ["shadows", f.shadows]] as const) {
    if (typeof v === "number" && Math.abs(v) > 1e-4) out[k] = Math.max(-1, Math.min(1, v));
  }
  return Object.keys(out).length ? { filters: out } : {};
}

/** Figmas Layout-Raster (layoutGrids) → Moqli; numSections 2^31−1 bedeutet „Auto“ */
export function layoutGridsOf(list: Raw[] | undefined): LayoutGrid[] | undefined {
  if (!Array.isArray(list)) return undefined;
  return list.map((g): LayoutGrid => {
    const pattern = g.pattern === "GRID" ? "grid" : g.axis === "Y" ? "rows" : "columns";
    const alignment = ({ MIN: "start", CENTER: "center", MAX: "end", STRETCH: "stretch" } as const)[String(g.type) as "MIN"] ?? "stretch";
    const n = Number(g.numSections);
    const c = g.color ?? {};
    return {
      pattern, visible: g.visible !== false, color: { r: c.r ?? 1, g: c.g ?? 0, b: c.b ?? 0, a: c.a ?? 0.1 }, alignment,
      ...(Number.isFinite(n) && n > 0 && n < 100000 ? { count: n } : {}),
      size: Number(g.sectionSize) || 0, gutter: Number(g.gutterSize) || 0, offset: Number(g.offset) || 0,
    };
  });
}

function otFeatures(o: Raw): Record<string, boolean> | undefined {
  const out: Record<string, boolean> = {};
  for (const t of (o.toggledOnOTFeatures as string[] | undefined) ?? []) out[String(t).toLowerCase()] = true;
  for (const t of (o.toggledOffOTFeatures as string[] | undefined) ?? []) out[String(t).toLowerCase()] = false;
  // Figmas Schalter „Ligaturen“ im Textdialog (an = Standard der Schrift)
  if (o.fontVariantCommonLigatures === false) out["liga"] = false;
  if (o.fontVariantContextualLigatures === false) out["calt"] = false;
  return Object.keys(out).length ? out : undefined;
}

const BLEND: Record<string, BlendMode> = {
  NORMAL: "normal", DARKEN: "darken", MULTIPLY: "multiply", COLOR_BURN: "color-burn", LIGHTEN: "lighten",
  SCREEN: "screen", COLOR_DODGE: "color-dodge", OVERLAY: "overlay", SOFT_LIGHT: "soft-light", HARD_LIGHT: "hard-light",
  DIFFERENCE: "difference", EXCLUSION: "exclusion", HUE: "hue", SATURATION: "saturation", COLOR: "color",
  LUMINOSITY: "luminosity", PASS_THROUGH: "pass-through", LINEAR_BURN: "color-burn", LINEAR_DODGE: "color-dodge",
};

type Raw = Record<string, any>;

const blend = (b: unknown): BlendMode => BLEND[String(b ?? "NORMAL")] ?? "normal";
const color = (c: Raw | undefined): Color => ({ r: c?.r ?? 0, g: c?.g ?? 0, b: c?.b ?? 0, a: c?.a ?? 1 });
const figMatrix = (t: Raw | undefined): Matrix =>
  t ? [t.m00 ?? 1, t.m10 ?? 0, t.m01 ?? 0, t.m11 ?? 1, t.m02 ?? 0, t.m12 ?? 0] : [1, 0, 0, 1, 0, 0];

function invert(m: Matrix): Matrix {
  const [a, b, c, d, e, f] = m;
  const det = a * d - b * c;
  if (Math.abs(det) < 1e-12) return [1, 0, 0, 1, 0, 0];
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
}

export const hex = (bytes: Uint8Array): string => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

/** Alias eines Eintrags der variableConsumptionMap (Schriftschnitte liegen eine Ebene tiefer) */
function consumptionAlias(e: Raw): Raw | undefined {
  const v = e?.variableData?.value;
  return v?.alias ?? v?.fontStyleValue?.asString?.value?.alias;
}

/** Eckenradius eines Overrides (gemeinsam oder je Ecke; nur wenn vollständig bekannt) */
function overrideCorners(o: Raw): number | [number, number, number, number] | undefined {
  const keys = ["rectangleTopLeftCornerRadius", "rectangleTopRightCornerRadius", "rectangleBottomRightCornerRadius", "rectangleBottomLeftCornerRadius"];
  if (keys.some((k) => typeof o[k] === "number")) {
    const base = typeof o.cornerRadius === "number" ? o.cornerRadius : undefined;
    const c = keys.map((k) => (typeof o[k] === "number" ? o[k] as number : base));
    if (c.some((x) => x === undefined)) return base;
    const [a, b, d, e] = c as number[];
    return a === b && b === d && d === e ? a! : [a!, b!, d!, e!];
  }
  return typeof o.cornerRadius === "number" ? o.cornerRadius : undefined;
}

/** Abstände und Innenabstände eines Overrides (nur die überschriebenen Felder) */
function overrideAutoLayout(o: Raw): Partial<AutoLayout> | undefined {
  const padding: Partial<AutoLayout["padding"]> = {
    ...(typeof o.stackVerticalPadding === "number" ? { top: o.stackVerticalPadding } : {}),
    ...(typeof o.stackPaddingRight === "number" ? { right: o.stackPaddingRight } : {}),
    ...(typeof o.stackPaddingBottom === "number" ? { bottom: o.stackPaddingBottom } : {}),
    ...(typeof o.stackHorizontalPadding === "number" ? { left: o.stackHorizontalPadding } : {}),
  };
  const out: Partial<AutoLayout> = {
    ...(typeof o.stackSpacing === "number" ? { spacing: o.stackSpacing } : {}),
    ...(typeof o.stackCounterSpacing === "number" ? { counterSpacing: o.stackCounterSpacing } : {}),
    ...(Object.keys(padding).length ? { padding: padding as AutoLayout["padding"] } : {}),
  };
  return Object.keys(out).length ? out : undefined;
}

/** Konturstärke eines Overrides (ringsum bzw. je Seite) */
function overrideStrokeProps(o: Raw): Partial<Pick<Stroke, "weight" | "sides">> | undefined {
  const sideKeys = ["borderTopWeight", "borderRightWeight", "borderBottomWeight", "borderLeftWeight"];
  const out: Partial<Pick<Stroke, "weight" | "sides">> = typeof o.strokeWeight === "number" ? { weight: o.strokeWeight } : {};
  if (o.borderStrokeWeightsIndependent && sideKeys.every((k) => typeof o[k] === "number")) {
    const [top, right, bottom, left] = sideKeys.map((k) => o[k] as number) as [number, number, number, number];
    out.sides = { top, right, bottom, left };
    if (out.weight === undefined) out.weight = Math.max(top, right, bottom, left);
  }
  return Object.keys(out).length ? out : undefined;
}

/** Überschriebener Wert eines gebundenen Felds in einem Override (undefined = nicht überschrieben) */
function overrideFieldValue(p: InstanceOverride["props"], f: NumberField | FontField): number | string | undefined {
  const corner = { radiusTopLeft: 0, radiusTopRight: 1, radiusBottomRight: 2, radiusBottomLeft: 3 } as Record<string, number>;
  const pad = { paddingTop: "top", paddingRight: "right", paddingBottom: "bottom", paddingLeft: "left" } as Record<string, "top" | "right" | "bottom" | "left">;
  const side = { strokeTop: "top", strokeRight: "right", strokeBottom: "bottom", strokeLeft: "left" } as Record<string, "top" | "right" | "bottom" | "left">;
  const r = p.cornerRadius, t = p.textStyle;
  if (f === "radius") return typeof r === "number" ? r : r?.[0];
  if (f in corner) return typeof r === "number" ? r : r?.[corner[f]!];
  if (f === "spacing") return p.autoLayout?.spacing;
  if (f === "counterSpacing") return p.autoLayout?.counterSpacing;
  if (f in pad) return p.autoLayout?.padding?.[pad[f]!];
  if (f === "strokeWeight") return p.strokeProps?.weight;
  if (f in side) return p.strokeProps?.sides?.[side[f]!] ?? p.strokeProps?.weight;
  if (f === "width") return p.size?.x;
  if (f === "height") return p.size?.y;
  if (f === "opacity") return p.opacity === undefined ? undefined : Math.round(p.opacity * 10000) / 100;
  if (f === "fontFamily" || f === "fontStyle") return t?.[f];
  if (f === "fontSize") return t?.fontSize;
  if (f === "lineHeight") return t?.lineHeight && t.lineHeight.unit !== "auto" ? t.lineHeight.value : undefined;
  if (f === "letterSpacing") return t?.letterSpacing?.value;
  return undefined;
}

/** Figma-Felder der variableConsumptionMap → Moqli-Felder */
const FIGMA_NUMBER_FIELD: Record<string, NumberField | FontField> = {
  FONT_FAMILY: "fontFamily", FONT_STYLE: "fontStyle",
  CORNER_RADIUS: "radius", RECTANGLE_TOP_LEFT_CORNER_RADIUS: "radiusTopLeft", RECTANGLE_TOP_RIGHT_CORNER_RADIUS: "radiusTopRight",
  RECTANGLE_BOTTOM_RIGHT_CORNER_RADIUS: "radiusBottomRight", RECTANGLE_BOTTOM_LEFT_CORNER_RADIUS: "radiusBottomLeft",
  STACK_SPACING: "spacing", STACK_COUNTER_SPACING: "counterSpacing",
  STACK_PADDING_TOP: "paddingTop", STACK_PADDING_RIGHT: "paddingRight", STACK_PADDING_BOTTOM: "paddingBottom", STACK_PADDING_LEFT: "paddingLeft",
  WIDTH: "width", HEIGHT: "height", MIN_WIDTH: "minWidth", MAX_WIDTH: "maxWidth", MIN_HEIGHT: "minHeight", MAX_HEIGHT: "maxHeight",
  STROKE_WEIGHT: "strokeWeight", BORDER_TOP_WEIGHT: "strokeTop", BORDER_RIGHT_WEIGHT: "strokeRight", BORDER_BOTTOM_WEIGHT: "strokeBottom", BORDER_LEFT_WEIGHT: "strokeLeft", OPACITY: "opacity", FONT_SIZE: "fontSize", LINE_HEIGHT: "lineHeight", LETTER_SPACING: "letterSpacing", PARAGRAPH_SPACING: "paragraphSpacing",
};

/**
 * Variablen an einem Figma-Effekt (`colorVar`, `radiusVar`, `spreadVar`, `xVar`, `yVar`): `variable` löst den Verweis auf
 * (wie bei Füllungen). Farben behalten auch Verweise auf fehlende Bibliotheksvariablen (`ext:…`), Zahlen nur lokale.
 */
function effectBindingsOf(e: Raw, fields: EffectField[], variable: ((alias: Raw | undefined) => string | undefined) | undefined): EffectBindings | undefined {
  if (!variable) return undefined;
  const raw: Record<EffectField, Raw> = { color: e.colorVar, radius: e.radiusVar, spread: e.spreadVar, offsetX: e.xVar, offsetY: e.yVar };
  const out: EffectBindings = {};
  for (const f of fields) {
    const id = variable(raw[f]?.value?.alias);
    if (id && (f === "color" || !id.startsWith("ext:"))) out[f] = id;
  }
  return Object.keys(out).length ? out : undefined;
}

/** Figma-Effekte → Moqli (Schatten, gleichmäßige und progressive Unschärfe, Rauschen, Glas); `variable` übernimmt gebundene Variablen */
export function effectsOf(es: Raw[] | undefined, warnings: string[] = [], onUnsupported: (type: string) => void = () => {}, variable?: (alias: Raw | undefined) => string | undefined): Effect[] {
  return (es ?? []).flatMap((e): Effect[] => {
      const visible = e.visible ?? true;
      switch (e.type) {
        case "DROP_SHADOW": case "INNER_SHADOW": {
          const bindings = effectBindingsOf(e, ["color", "radius", "spread", "offsetX", "offsetY"], variable);
          return [{ type: e.type === "DROP_SHADOW" ? "drop-shadow" : "inner-shadow", color: color(e.color), offset: { x: e.offset?.x ?? 0, y: e.offset?.y ?? 0 }, radius: e.radius ?? 0, spread: e.spread ?? 0, visible, blendMode: blend(e.blendMode), showBehindNode: e.showShadowBehindNode, ...(bindings ? { bindings } : {}) }];
        }
        case "FOREGROUND_BLUR": case "BACKGROUND_BLUR": {
          const progressive = e.blurOpType === "PROGRESSIVE"
            ? { progressive: { startRadius: e.startRadius ?? 0, start: { x: e.startOffset?.x ?? 0.5, y: e.startOffset?.y ?? 0 }, end: { x: e.endOffset?.x ?? 0.5, y: e.endOffset?.y ?? 1 } } } : {};
          const bindings = effectBindingsOf(e, ["radius"], variable);
          return [{ type: e.type === "FOREGROUND_BLUR" ? "layer-blur" : "background-blur", radius: e.radius ?? 0, visible, ...progressive, ...(bindings ? { bindings } : {}) }];
        }
        case "NOISE": {
          const noise = e.noiseType === "MONOTONE" ? "mono" : e.noiseType === "DUOTONE" ? "duo" : "multi";
          return [{ type: "noise", noise, color: color(e.color), ...(noise === "duo" && e.secondaryColor ? { secondaryColor: color(e.secondaryColor) } : {}),
            size: e.noiseSize?.x ?? e.noiseSize ?? 1, density: e.density ?? 0.5, opacity: e.opacity ?? 1, visible, ...(typeof e.seed === "number" ? { seed: e.seed } : {}) }];
        }
        case "GLASS":
          return [{ type: "glass", frost: e.radius ?? 0, refraction: e.refractionIntensity ?? 0.5, depth: e.refractionRadius ?? 20, dispersion: e.chromaticAberration ?? 0,
            lightAngle: e.specularAngle ?? -45, lightIntensity: e.specularIntensity ?? 0.5, visible }];
        default: warnings.push(`Effekt ${e.type} nicht unterstützt`); onUnsupported(String(e.type)); return [];
      }
    });
}

export function importFig(file: Uint8Array): ImportResult {
  const t0 = performance.now();
  return importDecoded(decodeFig(file), t0);
}

export function importDecoded(decoded: DecodedFig, t0 = performance.now()): ImportResult {
  const { message, archive } = decoded;
  const raw = (message.nodeChanges ?? []) as (FigNodeChange & Raw)[];
  const blobs = message.blobs ?? [];
  const warnings: string[] = [];
  // ---- Hinweise je Art (für den gruppierten Bericht): Anzahl und Beispielebenen; `current` = gerade abgebildete Ebene ----
  const issueMap = new Map<string, { issue: Omit<ImportIssue, "examples">; ids: string[] }>();
  let current: string | undefined;
  /** Hinweis zählen; Warnungen (`warning`) kommen einmal je Art auch in die Textliste, außer `text: false` */
  const issue = (category: ImportIssue["category"], code: string, message: string, severity: ImportIssue["severity"] = "warning", opts: { node?: string | undefined; text?: boolean } = {}) => {
    let e = issueMap.get(code);
    if (!e) {
      e = { issue: { category, code, severity, message, count: 0 }, ids: [] };
      issueMap.set(code, e);
      if (severity === "warning" && opts.text !== false) warnings.push(message);
    }
    e.issue.count++;
    const node = "node" in opts ? opts.node : current;
    if (node && e.ids.length < 5 && !e.ids.includes(node)) e.ids.push(node);
  };
  const protoDrop: PrototypeDrop = (code, message, severity) => issue("prototype", code, message, severity);

  // ---- Pfade aus Blobs (lazy, dedupliziert über den Blob-Index) ----
  const paths: Record<string, string> = {};
  const pathId = (blobIndex: number): string => {
    const id = `b${blobIndex}`;
    if (!(id in paths)) {
      const blob = blobs[blobIndex];
      if (!blob) { warnings.push(`Blob ${blobIndex} fehlt`); issue("other", "geometry:missing", "Geometrie fehlt in der Datei – betroffene Formen bleiben leer", "warning", { text: false }); paths[id] = ""; }
      else {
        try { paths[id] = pathToSvg(decodePathBlob(blob.bytes)); }
        catch (e) { warnings.push(`Blob ${blobIndex}: ${(e as Error).message}`); issue("other", "geometry:invalid", "Geometrie nicht lesbar – betroffene Formen bleiben leer", "warning", { text: false }); paths[id] = ""; }
      }
    }
    return id;
  };
  const geometry = (g: Raw[] | undefined): GeometryPath[] | undefined =>
    g?.length ? g.map((x) => ({ pathId: pathId(x.commandsBlob), windingRule: x.windingRule === "ODD" ? "evenodd" : "nonzero" })) : undefined;

  // ---- Variablen ----
  const variables: Record<string, Variable> = {};
  const collections: Record<string, VariableCollection> = {};
  const varIdByGuid = new Map<string, string>();
  const varIdByKey = new Map<string, string>();
  /** Kopien aus Bibliotheken nach ihrer ID in der Bibliotheksdatei (Figma verweist teils darüber); mehrdeutige = null */
  const varIdByPublish = new Map<string, string | null>();
  const collIdByKey = new Map<string, string>();
  for (const n of raw) {
    if (n.type === "VARIABLE_SET") {
      const id = guidKey(n.guid);
      if (n.key) collIdByKey.set(n.key, id);
      collections[id] = {
        id, name: n.name ?? "",
        modes: (n.variableSetModes ?? []).map((m: Raw) => ({ id: guidKey(m.id), name: m.name })),
        ...(n.key ? { key: String(n.key) } : {}),
        ...(n.sortPosition ? { position: String(n.sortPosition) } : n.parentIndex?.position ? { position: String(n.parentIndex.position) } : {}),
        ...(n.sourceLibraryKey ? { sourceLibrary: String(n.sourceLibraryKey) } : {}),
        ...(n.isCollectionExtendable ? { extendable: true } : {}),
      };
    } else if (n.type === "VARIABLE") {
      const id = guidKey(n.guid);
      varIdByGuid.set(id, id);
      if (n.key) varIdByKey.set(n.key, id);
      if (n.publishID) { const p = guidKey(n.publishID); varIdByPublish.set(p, varIdByPublish.has(p) ? null : id); }
    }
  }
  const resolveVarRef = (alias: Raw | undefined): string | undefined => {
    if (!alias) return undefined;
    if (alias.guid) { const g = guidKey(alias.guid); return varIdByGuid.get(g) ?? varIdByPublish.get(g) ?? `ext:${g}`; }
    if (alias.assetRef?.key) return varIdByKey.get(alias.assetRef.key) ?? `ext:${alias.assetRef.key}`;
    return undefined;
  };
  /** Variable eines Eintrags der variableConsumptionMap (lokale ID; undefined, wenn sie in der Datei fehlt) */
  const consumedVar = (e: Raw): string | undefined => {
    const id = resolveVarRef(consumptionAlias(e));
    return id && !id.startsWith("ext:") ? id : undefined;
  };
  /** Zahlen-Variablen an Feldern (variableConsumptionMap); vier gleiche Ecken werden ein Radius, vier gleiche Seiten eine Konturstärke */
  const numberBindingsOf = (n: Raw): NumberBindings | undefined => {
    const out: NumberBindings = {};
    for (const e of n.variableConsumptionMap?.entries ?? []) {
      const f = FIGMA_NUMBER_FIELD[String(e.variableField)];
      const id = f ? consumedVar(e) : undefined;
      if (f && id) out[f] = id;
    }
    const c = [out.radiusTopLeft, out.radiusTopRight, out.radiusBottomRight, out.radiusBottomLeft];
    if (c[0] && c.every((x) => x === c[0])) { out.radius = c[0]; delete out.radiusTopLeft; delete out.radiusTopRight; delete out.radiusBottomRight; delete out.radiusBottomLeft; }
    const sd = [out.strokeTop, out.strokeRight, out.strokeBottom, out.strokeLeft];
    if (sd[0] && sd.every((x) => x === sd[0]) && !n.borderStrokeWeightsIndependent && (!out.strokeWeight || out.strokeWeight === sd[0])) {
      out.strokeWeight = sd[0]; delete out.strokeTop; delete out.strokeRight; delete out.strokeBottom; delete out.strokeLeft;
    }
    return Object.keys(out).length ? out : undefined;
  };
  const refs: VarRefs = {
    variable: resolveVarRef,
    collection: (c) => {
      if (!c) return undefined;
      if (c.guid) { const id = guidKey(c.guid); return collections[id] ? id : undefined; }
      if (c.assetRef?.key) return collIdByKey.get(c.assetRef.key);
      return undefined;
    },
  };
  const varValue = (v: Raw | undefined): unknown => {
    const val = v?.value ?? {};
    if (val.alias) return { alias: resolveVarRef(val.alias) };
    return val.colorValue ?? val.floatValue ?? val.textValue ?? val.boolValue ?? val;
  };
  for (const n of raw) {
    if (n.type !== "VARIABLE") continue;
    const id = guidKey(n.guid);
    const setRef = n.variableSetID;
    const collectionId = setRef?.guid ? guidKey(setRef.guid) : setRef?.assetRef?.key ? (collIdByKey.get(setRef.assetRef.key) ?? `ext:${setRef.assetRef.key}`) : "";
    const t = String(n.variableResolvedType ?? "").toLowerCase();
    variables[id] = {
      id, name: n.name ?? "", collectionId,
      type: t === "color" ? "color" : t === "float" ? "number" : t === "boolean" ? "boolean" : "string",
      valuesByMode: Object.fromEntries((n.variableDataValues?.entries ?? []).map((e: Raw) => [guidKey(e.modeID), varValue(e.variableData)])),
      ...(n.description ? { description: n.description } : {}),
      ...(n.sortPosition ? { position: String(n.sortPosition) } : {}),
      ...(n.key ? { key: String(n.key) } : {}),
      ...(n.sourceLibraryKey ? { sourceLibrary: String(n.sourceLibraryKey) } : {}),
      ...(n.sourceLibraryKey && n.publishID ? { sourceId: guidKey(n.publishID) } : {}),
      ...(n.codeSyntax?.entries?.length ? { codeSyntax: Object.fromEntries(n.codeSyntax.entries.map((e: Raw) => [e.platform, e.value])) } : {}),
    };
    const scopes = Array.isArray(n.variableScopes) ? normalizeScopes(n.variableScopes.map(String)) : undefined;
    if (scopes) variables[id]!.scopes = scopes;
    if (n.isPublishable === false && !n.sourceLibraryKey) variables[id]!.hiddenFromPublishing = true;
  }

  // ---- Paints, Effekte, Konturen ----
  let imageRefs = 0;
  const missingImages = new Set<string>();
  const paint = (p: Raw): Paint | undefined => {
    const base = { opacity: p.opacity ?? 1, visible: p.visible ?? true, blendMode: blend(p.blendMode) };
    switch (p.type) {
      case "SOLID": {
        const variableId = resolveVarRef(p.colorVar?.value?.alias);
        return { type: "solid", color: color(p.color), ...base, ...(variableId ? { variable: { variableId } } : {}) };
      }
      case "GRADIENT_LINEAR": case "GRADIENT_RADIAL": case "GRADIENT_ANGULAR": case "GRADIENT_DIAMOND": {
        const kind = ({ GRADIENT_LINEAR: "linear-gradient", GRADIENT_RADIAL: "radial-gradient", GRADIENT_ANGULAR: "angular-gradient", GRADIENT_DIAMOND: "diamond-gradient" } as const)[p.type as "GRADIENT_LINEAR"];
        return {
          type: kind, ...base,
          // `stopsVar` trägt dieselben Stopps samt Farbvariable (`colorVar`); ohne passende Länge gelten die einfachen `stops`
          stops: (p.stopsVar?.length && p.stopsVar.length === (p.stops ?? p.stopsVar).length ? p.stopsVar : p.stops ?? []).map((s: Raw) => {
            const variableId = resolveVarRef(s.colorVar?.value?.alias);
            return { position: s.position ?? 0, color: color(s.color), ...(variableId ? { variable: { variableId } } : {}) };
          }),
          // Figma: transform bildet normierten Knotenraum → Gradientenraum ab; Moqli speichert die Umkehrung.
          transform: invert(figMatrix(p.transform)),
        };
      }
      // Video-Füllung: Figmas lokale Kopie enthält das Video nicht, nur das Standbild
      case "VIDEO":
      case "IMAGE": {
        const hash = p.image?.hash instanceof Uint8Array ? hex(p.image.hash) : "";
        if (p.type === "VIDEO" || p.video) {
          if (!hash) { issue("paints", "paint:video-dropped", "Video-Füllung ohne Standbild verworfen – das Video lässt sich in Moqli neu einsetzen (Füllung → Bild/Video)"); return undefined; }
          issue("paints", "paint:video", "Video-Füllung nur als Standbild übernommen – das Video lässt sich in Moqli neu einsetzen (Füllung → Bild/Video)");
        }
        imageRefs++;
        if (hash && !archive.images.has(hash)) missingImages.add(hash);
        const mode = String(p.imageScaleMode ?? "FILL");
        return {
          type: "image", imageHash: hash, ...base,
          scaleMode: mode === "FIT" ? "fit" : mode === "TILE" ? "tile" : mode === "STRETCH" ? "crop" : "fill",
          ...(p.transform ? { transform: figMatrix(p.transform) } : {}),
          ...(p.scale !== undefined ? { scale: p.scale } : {}),
          ...imageFilters(p.paintFilter),
        };
      }
      // Musterfüllung: Quelle ist eine Ebene der Datei (fehlt sie, zeichnet der Renderer nichts)
      case "PATTERN": {
        if (!p.sourceNodeId) { warnings.push("Musterfüllung ohne Quelle"); issue("paints", "paint:pattern-source", "Musterfüllung ohne Quelle verworfen", "warning", { text: false }); return undefined; }
        const tile = String(p.patternTileType ?? "RECTANGULAR");
        const align = String(p.horizontalAlignment ?? "START");
        const sp = p.patternSpacing ?? (typeof p.spacing === "number" ? { x: p.spacing, y: p.spacing } : undefined);
        return {
          type: "pattern", sourceId: guidKey(p.sourceNodeId), ...base,
          tile: tile === "HORIZONTAL_HEXAGONAL" ? "hex-h" : tile === "VERTICAL_HEXAGONAL" ? "hex-v" : "rect",
          scale: typeof p.scale === "number" && p.scale > 0 ? p.scale : 1,
          spacing: { x: Number(sp?.x ?? 0) || 0, y: Number(sp?.y ?? 0) || 0 },
          align: align === "CENTER" ? "center" : align === "END" ? "end" : "start",
        };
      }
      // Emoji-Glyphen in Texten: Farbe kommt aus der Emoji-Schrift, Moqli zeichnet sie mit der Textfarbe
      case "EMOJI": issue("paints", "paint:emoji", "Farbige Emoji werden einfarbig in der Textfarbe gezeichnet", "info"); return undefined;
      default:
        warnings.push(`Paint-Typ ${p.type} nicht unterstützt`);
        issue("paints", `paint:${p.type}`, `Füllungsart ${p.type} wird nicht unterstützt und wurde verworfen`, "warning", { text: false });
        return undefined;
    }
  };
  const paints = (ps: Raw[] | undefined): Paint[] => (ps ?? []).map(paint).filter((p): p is Paint => !!p);
  const effects = (es: Raw[] | undefined): Effect[] => effectsOf(es, warnings, (type) => issue("effects", `effect:${type}`, `Effekt ${type} wird nicht unterstützt und wurde verworfen`, "warning", { text: false }), resolveVarRef);
  const stroke = (n: Raw): Stroke | undefined => {
    if (!n.strokePaints?.length) return undefined;
    return {
      paints: paints(n.strokePaints),
      weight: n.strokeWeight ?? 1,
      align: n.strokeAlign === "INSIDE" ? "inside" : n.strokeAlign === "OUTSIDE" ? "outside" : "center",
      join: n.strokeJoin === "ROUND" ? "round" : n.strokeJoin === "BEVEL" ? "bevel" : "miter",
      cap: n.strokeCap === "ROUND" ? "round" : n.strokeCap === "SQUARE" ? "square" : "none",
      ...(n.dashPattern?.length ? { dashes: n.dashPattern } : {}),
      ...(n.borderStrokeWeightsIndependent ? { sides: { top: n.borderTopWeight ?? 0, right: n.borderRightWeight ?? 0, bottom: n.borderBottomWeight ?? 0, left: n.borderLeftWeight ?? 0 } } : {}),
    };
  };
  /** `chars`: erstes Zeichen je Glyphe mitnehmen (nur bei Style Runs nötig) */
  const derivedText = (t: Raw | undefined, chars = false): NonNullable<Node["derived"]>["text"] =>
    t?.glyphs ? {
      layoutSize: { x: t.layoutSize?.x ?? 0, y: t.layoutSize?.y ?? 0 },
      glyphs: t.glyphs.map((g: Raw) => ({ pathId: pathId(g.commandsBlob), x: g.position?.x ?? 0, y: g.position?.y ?? 0, fontSize: g.fontSize ?? 0, ...(chars && typeof g.firstCharacter === "number" ? { char: g.firstCharacter } : {}) })),
    } : undefined;

  /** Textfelder eines Knotens oder Style-Overrides (nur vorhandene) */
  const textStyleOf = (o: Raw | undefined): Partial<TextStyle> => {
    if (!o) return {};
    const out: Partial<TextStyle> = {};
    if (o.fontName?.family) { const st = String(o.fontName.style ?? "Regular"); out.fontFamily = o.fontName.family; out.fontStyle = st; out.fontWeight = fontWeight(st); }
    if (typeof o.fontSize === "number") out.fontSize = o.fontSize;
    if (o.textCase) { if (o.textCase === "ORIGINAL") out.textCase = undefined; else out.textCase = o.textCase === "UPPER" ? "upper" : o.textCase === "LOWER" ? "lower" : "title"; }
    if (o.textDecoration) out.textDecoration = o.textDecoration === "UNDERLINE" ? "underline" : o.textDecoration === "STRIKETHROUGH" ? "strikethrough" : undefined;
    if (o.hyperlink) { const l = hyperlinkOf(o.hyperlink); if (l) out.link = l; }
    if (o.lineHeight) out.lineHeight = lineHeightOf(o.lineHeight);
    if (o.letterSpacing) out.letterSpacing = { value: o.letterSpacing.value ?? 0, unit: o.letterSpacing.units === "PIXELS" ? "px" : "percent" };
    const ff = otFeatures(o);
    if (ff) out.fontFeatures = ff;
    const fv = fontVariationsOf(o);
    if (fv) out.fontVariations = fv;
    return out;
  };
  const NO_STYLE = 4294967295;
  /** Verknüpfter Stil (Textstil, Farbstil) als Knoten */
  const styleNode = (ref: Raw | undefined) => (ref?.guid && ref.guid.sessionID !== NO_STYLE ? byId.get(guidKey(ref.guid)) : undefined);
  /** Style Runs aus Zeichen-Stil-IDs und Override-Tabelle */
  const textRuns = (n: Raw, base: TextStyle, baseFills: Paint[]): TextRun[] | undefined => {
    const ids: number[] | undefined = n.textData?.characterStyleIDs;
    const table: Raw[] | undefined = n.textData?.styleOverrideTable;
    if (!ids?.some((x) => x !== 0) || !table?.length) return undefined;
    const looks = new Map<number, Omit<TextRun, "start" | "end">>();
    for (const o of table) {
      const style = { ...textStyleOf(styleNode(o.styleIdForText)), ...textStyleOf(o) };
      const fillSrc0 = o.fillPaints ?? styleNode(o.styleIdForFill)?.fillPaints;
      const emoji = fillSrc0?.some((p: Raw) => p.type === "EMOJI");
      if (emoji) issue("paints", "paint:emoji", "Farbige Emoji werden einfarbig in der Textfarbe gezeichnet", "info");
      const fillSrc = emoji ? undefined : fillSrc0;
      looks.set(o.styleID, { ...(Object.keys(style).length ? { style } : {}), ...(fillSrc ? { fills: paints(fillSrc) } : {}) });
    }
    const runs: TextRun[] = [];
    for (let i = 0; i < ids.length;) {
      let j = i;
      while (j < ids.length && ids[j] === ids[i]) j++;
      const look = looks.get(ids[i]!);
      if (ids[i] !== 0 && look) runs.push({ start: i, end: j, ...look });
      i = j;
    }
    return normalizeRuns(runs, n.textData?.characters?.length ?? 0, base, baseFills);
  };

  // ---- Knoten ----
  const byId = new Map<string, Raw>();
  for (const n of raw) byId.set(guidKey(n.guid), n);

  // Softdeleted inkl. Nachfahren überspringen; Variablen sind keine Knoten.
  const skip = new Set<string>();
  const isSkipped = (id: string, seen = 0): boolean => {
    if (skip.has(id)) return true;
    const n = byId.get(id);
    if (!n || seen > 200) return false;
    if (n.isSoftDeleted || n.type === "VARIABLE" || n.type === "VARIABLE_SET") { skip.add(id); return true; }
    const p = n.parentIndex ? guidKey(n.parentIndex.guid) : undefined;
    if (p && isSkipped(p, seen + 1)) { skip.add(id); return true; }
    return false;
  };

  const nodes: Record<string, Node> = {};
  const nodesByType: Record<string, number> = {};
  const unmapped: Record<string, number> = {};
  const fonts = new Map<string, { family: string; style: string; uses: number }>();
  /** Texte, deren Felder am Knoten veraltet waren (korrigiert aus dem verknüpften Stil bzw. aus Figmas Glyphen) */
  const staleText = { style: 0, glyphs: 0 };
  const componentUses = new Map<string, number>();
  let softDeleted = 0, orphaned = 0;
  let rootId = "";
  /** Farbprofil der Datei (DOCUMENT.documentColorProfile: LEGACY/SRGB/DISPLAY_P3) */
  let colorProfile: MoqliDocument["colorProfile"];

  const mapType = (n: Raw): NodeType | undefined => {
    switch (n.type) {
      case "DOCUMENT": return "document";
      case "CANVAS": return "page";
      case "FRAME": return n.isStateGroup ? "component-set" : n.resizeToFit ? "group" : "frame";
      case "GROUP": return "group";
      case "SECTION": return "section";
      case "RECTANGLE": case "ROUNDED_RECTANGLE": return "rectangle";
      case "ELLIPSE": return "ellipse";
      case "REGULAR_POLYGON": return "polygon";
      case "STAR": return "star";
      case "LINE": return "line";
      case "VECTOR": case "BRUSH": return "vector";
      case "BOOLEAN_OPERATION": return "boolean";
      case "TEXT": case "TEXT_PATH": return "text";
      case "SYMBOL": return "component";
      case "INSTANCE": return "instance";
      default: return undefined;
    }
  };

  const propAssignments: PropAssignment[] = [];
  // Slot-Inhalte tragen einen Platzhalter-Schlüssel (0xFFFFFFFF) – dann gilt die eigene ID
  const overrideKeyOf = (n: Raw): string => { const k = n.overrideKey as FigGUID | undefined; return guidKey(k && k.sessionID !== 4294967295 ? k : n.guid); };
  const pathOf = (gp: Raw | undefined): string[] => (gp?.guids ?? []).map((g: FigGUID) => guidKey(g));

  for (const n of raw) {
    const id = guidKey(n.guid);
    if (isSkipped(id)) { if (n.isSoftDeleted) softDeleted++; continue; }
    current = id;
    const type = mapType(n);
    if (!type) {
      if (n.type !== "VARIABLE" && n.type !== "VARIABLE_SET") {
        warnings.push(`Knotentyp ${n.type} (${id}) übersprungen`);
        issue("layers", `layer:${n.type}`, `Ebenentyp „${LAYER_LABEL[String(n.type)] ?? n.type}“ wird nicht unterstützt und wurde samt Inhalt übersprungen`, "warning", { text: false });
      }
      continue;
    }
    const parentId = n.parentIndex ? guidKey(n.parentIndex.guid) : null;
    if (type === "document") { rootId = id; if (n.documentColorProfile === "DISPLAY_P3") colorProfile = "display-p3"; }
    else if (!parentId || !byId.has(parentId)) { orphaned++; issue("layers", "layer:orphaned", "Ebenen ohne Elternebene übersprungen (beschädigte oder unvollständige Datei)", "warning", { text: false }); continue; }

    nodesByType[type] = (nodesByType[type] ?? 0) + 1;
    const frameLike = type === "frame" || type === "component" || type === "component-set" || type === "instance";

    const node: Node = {
      id, type, name: n.name ?? "", parentId: type === "document" ? null : parentId,
      position: n.parentIndex?.position ?? "",
      visible: n.visible ?? true, locked: n.locked ?? false, opacity: n.opacity ?? 1,
      blendMode: blend(n.blendMode ?? (type === "group" || frameLike ? "PASS_THROUGH" : "NORMAL")),
      transform: figMatrix(n.transform), size: { x: n.size?.x ?? 0, y: n.size?.y ?? 0 },
      fills: paints(n.fillPaints), effects: effects(n.effects),
      clipsContent: frameLike && !n.frameMaskDisabled, isMask: !!n.mask,
    };
    if (n.mask && n.maskType === "OUTLINE") node.maskType = "outline";
    else if (n.mask && n.maskType === "LUMINANCE") node.maskType = "luminance";
    const st = stroke(n);
    if (st) node.stroke = st;
    if (n.rectangleCornerRadiiIndependent) {
      node.cornerRadius = [n.rectangleTopLeftCornerRadius ?? 0, n.rectangleTopRightCornerRadius ?? 0, n.rectangleBottomRightCornerRadius ?? 0, n.rectangleBottomLeftCornerRadius ?? 0];
    } else if (n.cornerRadius) node.cornerRadius = n.cornerRadius;
    if (typeof n.cornerSmoothing === "number" && n.cornerSmoothing > 0) node.cornerSmoothing = n.cornerSmoothing;
    // Polygon/Stern: Eckenzahl und Innenradius (für das Neuzeichnen nach Größenänderung)
    // Bogen bzw. Ring (Figma „arcData“); volle Ellipsen ohne Loch bleiben ohne Feld
    if (node.type === "ellipse" && n.arcData) {
      const a = { start: Number(n.arcData.startingAngle ?? 0), end: Number(n.arcData.endingAngle ?? Math.PI * 2), inner: Number(n.arcData.innerRadius ?? 0) };
      if (a.inner > 0 || Math.abs(a.end - a.start) < Math.PI * 2 - 1e-4) node.arc = a;
    }
    if ((node.type === "polygon" || node.type === "star") && typeof n.count === "number") node.polygon = { points: n.count, ...(node.type === "star" && typeof n.starInnerScale === "number" ? { innerRadius: n.starInnerScale } : {}) };
    if (n.proportionsConstrained) node.constrainProportions = true;
    if (type === "instance" && n.isExposedInstance) node.exposed = true;
    // Beschreibung einer Komponente bzw. eines Komponentensets
    if ((type === "component" || type === "component-set") && typeof n.symbolDescription === "string" && n.symbolDescription.trim()) node.docs = { description: n.symbolDescription.trim() };
    { const sl = sizeLimitsOf(n.minSize, n.maxSize); if (sl) node.sizeLimits = sl; }
    { const lg = layoutGridsOf(n.layoutGrids); if (lg?.length) node.layoutGrids = lg; }

    if (n.stackMode === "HORIZONTAL" || n.stackMode === "VERTICAL") {
      const hp = n.stackHorizontalPadding ?? 0, vp = n.stackVerticalPadding ?? 0;
      const align = (a: unknown): AutoLayout["primaryAlign"] => a === "CENTER" ? "center" : a === "MAX" ? "end" : a === "SPACE_EVENLY" || a === "SPACE_BETWEEN" ? "space-between" : "start";
      node.autoLayout = {
        direction: n.stackMode === "HORIZONTAL" ? "horizontal" : "vertical",
        spacing: n.stackSpacing ?? 0,
        // Fehlende Felder sind 0 (Kiwi-Standardwert), nicht der linke/obere Wert
        padding: { left: hp, top: vp, right: n.stackPaddingRight ?? 0, bottom: n.stackPaddingBottom ?? 0 },
        primaryAlign: align(n.stackPrimaryAlignItems),
        counterAlign: n.stackCounterAlignItems === "BASELINE" ? "baseline" : (align(n.stackCounterAlignItems) as AutoLayout["counterAlign"]),
        // Figma lässt den Standard der Hauptachse weg: fehlend = „Inhalt“ (nur FIXED wird gespeichert); die Querachse ist ohne Angabe fest
        primarySizing: n.stackPrimarySizing === undefined || String(n.stackPrimarySizing).startsWith("RESIZE_TO_FIT") ? "hug" : "fixed",
        counterSizing: String(n.stackCounterSizing ?? "").startsWith("RESIZE_TO_FIT") ? "hug" : "fixed",
        wrap: n.stackWrap === "WRAP",
        // Figma speichert den Zeilenabstand mitunter leer (NaN); dann gilt der Abstand
        ...(Number.isFinite(n.stackCounterSpacing) ? { counterSpacing: n.stackCounterSpacing } : {}),
        ...(n.stackReverseZIndex ? { reverseZIndex: true } : {}),
        ...(n.strokesIncludedInLayout ? { strokesIncluded: true } : {}),
      };
    }

    {
      const cmap = (v: unknown): Constraint => (v === "CENTER" ? "center" : v === "MAX" ? "end" : v === "STRETCH" ? "stretch" : v === "SCALE" ? "scale" : "start");
      const h = cmap(n.horizontalConstraint), v = cmap(n.verticalConstraint);
      if (h !== "start" || v !== "start") node.constraints = { horizontal: h, vertical: v };
    }
    if (type === "boolean") {
      const op = ({ INTERSECT: "intersect", SUBTRACT: "subtract", XOR: "exclude" } as const)[String(n.booleanOperation) as "XOR"];
      if (op) node.booleanOp = op;
    }
    {
      const proto = prototypeOf(n, refs, protoDrop);
      if (proto) node.prototype = proto;
      const ex = exportSettingsOf(n);
      if (ex) node.exportSettings = ex;
    }
    {
      const grid = gridOf(n);
      if (grid) node.grid = grid;
      const cell = n.parentIndex?.guid ? gridChildOf(n, byId.get(guidKey(n.parentIndex.guid))) : undefined;
      if (cell) node.gridChild = cell;
    }
    if (n.stackChildPrimaryGrow || n.stackChildAlignSelf === "STRETCH" || n.stackPositioning === "ABSOLUTE") {
      node.layoutChild = { grow: n.stackChildPrimaryGrow ?? 0, alignSelf: n.stackChildAlignSelf === "STRETCH" ? "stretch" : "auto", absolute: n.stackPositioning === "ABSOLUTE" };
    }
    if (type === "page" && n.backgroundColor) node.background = color(n.backgroundColor);
    if (type === "page" && n.internalOnly) node.internal = true;
    const bindings = numberBindingsOf(n);
    if (bindings) node.bindings = bindings;
    // Variablen-Mode an der Ebene (Seite, Abschnitt, Frame …); nur Collections und Modes, die es in der Datei gibt
    const modeEntries = (n.variableModeBySetMap?.entries ?? []) as Raw[];
    if (modeEntries.length) {
      const modes: Record<string, string> = {};
      for (const e of modeEntries) {
        const cid = refs.collection(e.variableSetID);
        const mid = e.variableModeID ? guidKey(e.variableModeID) : undefined;
        if (cid && mid && collections[cid]?.modes.some((m) => m.id === mid)) modes[cid] = mid;
      }
      if (Object.keys(modes).length) node.variableModes = modes;
    }
    // Sichtbarkeit an Boolean-Variable gebunden
    const vis = (n.variableConsumptionMap?.entries ?? []).find((e: Raw) => String(e.variableField) === "VISIBLE" && e.variableData?.value?.alias);
    const visId = vis ? consumedVar(vis) : undefined;
    if (visId) node.visibleVariable = visId;
    // Textinhalt an Variable gebunden
    const td = type === "text" ? (n.variableConsumptionMap?.entries ?? []).find((e: Raw) => String(e.variableField) === "TEXT_DATA" && e.variableData?.value?.alias) : undefined;
    const tdId = td ? resolveVarRef(td.variableData.value.alias) : undefined;
    if (tdId && !tdId.startsWith("ext:")) node.textVariable = tdId;

    if (type === "text") {
      const fixed = staleTextFields(n, styleNode(n.styleIdForText));
      if (fixed) staleText[fixed.via]++;
      const tn: Raw = fixed ? { ...n, ...fixed.fields } : n;
      const family = tn.fontName?.family ?? "", style = tn.fontName?.style ?? "";
      const fk = `${family}|${style}`;
      fonts.set(fk, { family, style, uses: (fonts.get(fk)?.uses ?? 0) + 1 });
      node.text = {
        characters: tn.textData?.characters ?? "",
        autoResize: tn.textAutoResize === "WIDTH_AND_HEIGHT" ? "width-and-height" : tn.textAutoResize === "HEIGHT" ? "height" : tn.textAutoResize === "TRUNCATE" ? "truncate" : "none",
        style: {
          fontFamily: family, fontStyle: style, fontSize: tn.fontSize ?? 12, fontWeight: fontWeight(style),
          ...(tn.textAlignHorizontal && tn.textAlignHorizontal !== "LEFT" ? { textAlign: String(tn.textAlignHorizontal).toLowerCase() as "center" } : {}),
          ...(tn.textAlignVertical && tn.textAlignVertical !== "TOP" ? { verticalAlign: tn.textAlignVertical === "CENTER" ? "center" as const : "bottom" as const } : {}),
          ...(tn.textCase && tn.textCase !== "ORIGINAL" ? { textCase: tn.textCase === "UPPER" ? "upper" as const : tn.textCase === "LOWER" ? "lower" as const : "title" as const } : {}),
          ...(tn.textDecoration && tn.textDecoration !== "NONE" ? { textDecoration: tn.textDecoration === "UNDERLINE" ? "underline" as const : "strikethrough" as const } : {}),
          lineHeight: lineHeightOf(tn.lineHeight),
          letterSpacing: { value: tn.letterSpacing?.value ?? 0, unit: tn.letterSpacing?.units === "PIXELS" ? "px" : "percent" },
          ...(hyperlinkOf(tn.hyperlink) ? { link: hyperlinkOf(tn.hyperlink)! } : {}),
        },
      };
      const ff = otFeatures(tn);
      if (ff) node.text.style.fontFeatures = ff;
      const fv = fontVariationsOf(tn);
      if (fv) node.text.style.fontVariations = fv;
      const runs = textRuns(tn, node.text.style, node.fills);
      if (runs) node.text.runs = runs;
      if (tn.textTruncation === "ENDING") node.text.truncate = true;
      if (typeof tn.maxLines === "number" && tn.maxLines > 0) node.text.maxLines = tn.maxLines;
      if (typeof tn.paragraphSpacing === "number" && tn.paragraphSpacing > 0) node.text.paragraphSpacing = tn.paragraphSpacing;
      const paras = (tn.textData?.lines as Raw[] | undefined)?.map((l): ParagraphStyle | null =>
        l.lineType === "ORDERED_LIST" || l.lineType === "UNORDERED_LIST"
          ? { list: l.lineType === "ORDERED_LIST" ? "ordered" : "unordered", ...(l.indentationLevel > 1 ? { level: l.indentationLevel } : {}) }
          : null);
      if (paras?.some(Boolean)) { while (!paras[paras.length - 1]) paras.pop(); node.text.paragraphs = paras; }
    }

    if (type === "instance" && n.symbolData?.symbolID) {
      const componentId = guidKey(n.symbolData.symbolID);
      componentUses.set(componentId, (componentUses.get(componentId) ?? 0) + 1);
      node.component = {
        componentId,
        overrides: (n.symbolData.symbolOverrides ?? []).map((o: Raw): InstanceOverride => {
          const props: InstanceOverride["props"] = {};
          if (o.visible !== undefined) props.visible = o.visible;
          if (o.opacity !== undefined) props.opacity = o.opacity;
          if (o.fillPaints) props.fills = paints(o.fillPaints);
          if (o.name !== undefined) props.name = o.name;
          if (o.size) props.size = { x: o.size.x, y: o.size.y };
          // Figmas Platzhalter (keine Komponente) ist kein Tausch – sonst überschriebe er den Tausch per Eigenschaft
          if (o.overriddenSymbolID && o.overriddenSymbolID.sessionID !== NO_NODE) props.swapComponentId = guidKey(o.overriddenSymbolID);
          if (o.stackChildAlignSelf !== undefined || o.stackChildPrimaryGrow !== undefined || o.stackPositioning !== undefined) {
            props.layoutChild = {
              ...(o.stackChildAlignSelf !== undefined ? { alignSelf: o.stackChildAlignSelf === "STRETCH" ? "stretch" as const : "auto" as const } : {}),
              ...(o.stackChildPrimaryGrow !== undefined ? { grow: o.stackChildPrimaryGrow } : {}),
              ...(o.stackPositioning !== undefined ? { absolute: o.stackPositioning === "ABSOLUTE" } : {}),
            };
          }
          if (o.stackPrimarySizing !== undefined || o.stackCounterSizing !== undefined) {
            const hug = (v: unknown) => (String(v).startsWith("RESIZE_TO_FIT") ? "hug" as const : "fixed" as const);
            props.sizing = { ...(o.stackPrimarySizing !== undefined ? { primary: hug(o.stackPrimarySizing) } : {}), ...(o.stackCounterSizing !== undefined ? { counter: hug(o.stackCounterSizing) } : {}) };
          }
          if (o.effects) props.effects = effects(o.effects);
          // Reactions an der Ebene in der Instanz (Prototyp-Override): ersetzen die der Hauptkomponente, leer = keine
          // (nur gelöschte Einträge = keine; ganz unlesbare lassen die der Hauptkomponente gelten)
          if (Array.isArray(o.prototypeInteractions)) {
            const list = prototypeOf({ prototypeInteractions: o.prototypeInteractions }, refs, protoDrop)?.interactions ?? [];
            if (list.length || !(o.prototypeInteractions as Raw[]).some((i) => !i.isDeleted)) props.prototype = { interactions: list };
          }
          if (o.layoutGrids) props.layoutGrids = layoutGridsOf(o.layoutGrids);
          if (o.strokePaints) { const s = stroke({ ...o, strokeWeight: o.strokeWeight ?? 1 }); if (s) props.stroke = s; }
          // Variablen-Bindungen in der Instanz (Zahlen, Schrift, Sichtbarkeit) samt der überschriebenen Werte
          const ob = numberBindingsOf(o);
          if (ob) props.bindings = ob;
          const ovis = (o.variableConsumptionMap?.entries ?? []).find((e: Raw) => String(e.variableField) === "VISIBLE");
          const ovisId = ovis ? consumedVar(ovis) : undefined;
          if (ovisId) props.visibleVariable = ovisId;
          const cr = overrideCorners(o);
          if (cr !== undefined) props.cornerRadius = cr;
          const al = overrideAutoLayout(o);
          if (al) props.autoLayout = al;
          const sp = overrideStrokeProps(o);
          if (sp) props.strokeProps = sp;
          if (o.componentPropAssignments?.length) propAssignments.push({ instanceId: node.id, path: pathOf(o.guidPath), assignments: o.componentPropAssignments });
          // Textstil in der Instanz geändert (Schrift, Größe, Zeilenhöhe, Laufweite, Groß-/Kleinschreibung, Dekoration)
          const ts: NonNullable<InstanceOverride["props"]["textStyle"]> = {
            ...(o.fontName?.family ? { fontFamily: o.fontName.family, fontStyle: o.fontName.style ?? "Regular", fontWeight: fontWeight(o.fontName.style ?? "Regular") } : {}),
            ...(typeof o.fontSize === "number" ? { fontSize: o.fontSize } : {}),
            ...(o.lineHeight ? { lineHeight: lineHeightOf(o.lineHeight) } : {}),
            ...(o.letterSpacing ? { letterSpacing: { value: o.letterSpacing.value ?? 0, unit: o.letterSpacing.units === "PIXELS" ? "px" as const : "percent" as const } } : {}),
            ...(o.textCase ? { textCase: o.textCase === "UPPER" ? "upper" as const : o.textCase === "LOWER" ? "lower" as const : o.textCase === "TITLE" ? "title" as const : undefined } : {}),
            ...(fontVariationsOf(o) ? { fontVariations: fontVariationsOf(o)! } : {}),
            ...(o.textDecoration ? { textDecoration: o.textDecoration === "UNDERLINE" ? "underline" as const : o.textDecoration === "STRIKETHROUGH" ? "strikethrough" as const : undefined } : {}),
          };
          if (Object.keys(ts).length) props.textStyle = ts;
          if (o.textData) props.text = { characters: o.textData.characters ?? "", autoResize: "none", style: { fontFamily: o.fontName?.family ?? "", fontStyle: o.fontName?.style ?? "", fontSize: o.fontSize ?? 0, lineHeight: { value: 0, unit: "auto" }, letterSpacing: { value: 0, unit: "px" } } };
          return { path: pathOf(o.guidPath), props };
        }),
      };
      const derived = (n.derivedSymbolData ?? []).map((e: Raw): InstanceOverride => {
        const props: InstanceOverride["props"] = {};
        if (e.transform) props.transform = figMatrix(e.transform);
        if (e.size) props.size = { x: e.size.x, y: e.size.y };
        if (e.effects) props.effects = effects(e.effects);
        const fg = geometry(e.fillGeometry), sg = geometry(e.strokeGeometry), tx = derivedText(e.derivedTextData);
        if (fg || sg || tx || e.strokeGeometry) props.derived = { ...(fg ? { fillGeometry: fg } : {}), ...(sg || e.strokeGeometry ? { strokeGeometry: sg ?? [] } : {}), ...(tx ? { text: tx } : {}) };
        return { path: pathOf(e.guidPath), props };
      });
      node.derived = { ...(node.derived ?? {}), instance: derived };
    }

    const fg = geometry(n.fillGeometry), sg = geometry(n.strokeGeometry), tx = derivedText(n.derivedTextData, !!node.text?.runs);
    if (fg || sg || tx) node.derived = { ...(node.derived ?? {}), ...(fg ? { fillGeometry: fg } : {}), ...(sg ? { strokeGeometry: sg } : {}), ...(tx ? { text: tx } : {}) };

    // Nicht abgebildete Felder aufbewahren (für spätere Abbildung und Rückexport).
    const ext: Record<string, unknown> = { overrideKey: overrideKeyOf(n), figmaType: n.type };
    for (const [k, v] of Object.entries(n)) {
      if (MAPPED.has(k)) continue;
      unmapped[k] = (unmapped[k] ?? 0) + 1;
      ext[k] = jsonSafe(v);
    }
    // Vektornetz: Pfade dort aufbewahren, wo Figma keine passende Geometrie gespeichert hat (Kinder boolescher
    // Formen, offene Linien mit Kontur) – für den Export nach Figma; der Blob-Index allein ist nach dem Import wertlos
    const vd = n.vectorData as Raw | undefined;
    if (vd && typeof vd.vectorNetworkBlob === "number" && ext["vectorData"]) {
      const { vectorNetworkBlob: _b, ...rest } = ext["vectorData"] as Record<string, unknown>;
      ext["vectorData"] = rest;
      const blob = blobs[vd.vectorNetworkBlob];
      if (blob) {
        try {
          const ns = vd.normalizedSize ?? n.size, size = n.size ?? ns;
          const p = networkToPaths(decodeVectorNetworkBlob(blob.bytes), { x: ns?.x ? size.x / ns.x : 1, y: ns?.y ? size.y / ns.y : 1 });
          // Text auf Pfad (Figma TEXT_PATH): Pfad aus dem Vektornetz, Startpunkt aus `textPathStart`
          if (n.type === "TEXT_PATH" && node.text && p[0]) {
            const tp = figmaTextPath(p[0].d, n.textPathStart as Raw | undefined);
            if (tp) node.text.path = tp;
          }
          if (p.length && (!fg || (node.stroke && p.some((x) => x.windingRule === "NONE")))) ext["vectorData"] = { ...rest, paths: p };
        } catch { /* unbekanntes Netzformat: ohne Pfade */ }
      }
    }
    node.ext = { figma: ext };
    // gefüllte Vektoren ohne Geometrie (Bibliothekskomponenten auf internen Seiten): aus dem Vektornetz zeichnen
    const net = networkFillGeometry(node);
    if (net) { node.derived = { ...(node.derived ?? {}), fillGeometry: net.fillGeometry }; Object.assign(paths, net.paths); }
    nodes[id] = node;
  }
  current = undefined;

  if (!rootId) throw new Error("Kein DOCUMENT-Knoten gefunden");

  // Komponenten-Properties (Texte, Sichtbarkeit, Austausch) ins Modell übernehmen
  applyComponentProps(nodes, propAssignments);

  // Stile: Stilknoten (interne Seite) als `styles`, Verweise der Ebenen als `styleRefs`
  const styles: Record<string, Style> = {};
  const styleByKey = new Map<string, string>();
  for (const n of raw) {
    if (!n.styleType || n.isSoftDeleted) continue;
    const id = guidKey(n.guid);
    current = id;
    const base = { id, name: String(n.name ?? ""), ...(n.styleDescription ? { description: String(n.styleDescription) } : {}), ...(n.sortPosition ? { position: String(n.sortPosition) } : {}), ...(n.key ? { key: String(n.key) } : {}), ...(n.sourceLibraryKey ? { sourceLibrary: String(n.sourceLibraryKey) } : {}), ...(n.sourceLibraryKey && n.publishID ? { sourceId: guidKey(n.publishID) } : {}) };
    let st: Style | undefined;
    if (n.styleType === "FILL") st = { ...base, type: "paint", paints: paints(n.fillPaints) };
    else if (n.styleType === "EFFECT") st = { ...base, type: "effect", effects: effects(n.effects) };
    else if (n.styleType === "GRID") st = { ...base, type: "grid", grids: layoutGridsOf(n.layoutGrids) ?? [] };
    else if (n.styleType === "TEXT") {
      const t = textStyleOf(n);
      st = { ...base, type: "text", text: { fontFamily: "Inter", fontStyle: "Regular", fontSize: 12, lineHeight: { value: 0, unit: "auto" }, letterSpacing: { value: 0, unit: "px" }, ...t } as TextStyle };
    }
    if (!st) continue;
    styles[id] = st;
    if (n.key) styleByKey.set(String(n.key), id);
  }
  current = undefined;
  const STYLE_FIELDS: [string, StyleKind][] = [
    ["styleIdForFill", "fill"], ["styleIdForStrokeFill", "stroke"], ["styleIdForText", "text"], ["styleIdForEffect", "effect"],
    ["inheritFillStyleID", "fill"], ["inheritFillStyleIDForStroke", "stroke"], ["inheritTextStyleID", "text"], ["inheritEffectStyleID", "effect"],
    ["styleIdForGrid", "grid"], ["inheritGridStyleID", "grid"],
  ];
  const styleRef = (r: Raw | undefined): string | undefined => {
    if (!r) return undefined;
    if (r.assetRef?.key) return styleByKey.get(String(r.assetRef.key));
    const g = r.guid ?? (typeof r.sessionID === "number" ? r : undefined);
    if (!g || g.sessionID === NO_STYLE) return undefined;
    const id = guidKey(g);
    return styles[id] ? id : undefined;
  };
  let styleRefCount = 0;
  if (Object.keys(styles).length) for (const n of raw) {
    const node = nodes[guidKey(n.guid)];
    if (!node || n.styleType) continue;
    const refs: StyleRefs = {};
    for (const [f, kind] of STYLE_FIELDS) {
      if (refs[kind]) continue;
      const s = styleRef(n[f]);
      // nur übernehmen, wenn die Werte passen (sonst wirken Variablen-Modes oder ein veralteter Bibliotheksstand)
      if (s && styleMatches(node, kind, styles[s]!)) refs[kind] = s;
    }
    if (Object.keys(refs).length) { node.styleRefs = refs; styleRefCount++; }
  }

  // Zahlenbindungen nur behalten, wenn der Wert im Standard-Mode passt (sonst wirken explizite Modes)
  {
    const probe = { variables, variableCollections: collections } as MoqliDocument;
    const modes = defaultModes(probe);
    for (const node of Object.values(nodes)) {
      if (!node.bindings) continue;
      for (const [f, id] of Object.entries(node.bindings) as [NumberField | FontField, string][]) {
        if (f === "fontFamily" || f === "fontStyle") {
          const v = resolveVariableString(probe, id, modes), a = node.text?.style[f];
          if (!node.text || (v !== undefined && a !== undefined && v.toLowerCase().replace(/\s+/g, "") !== a.toLowerCase().replace(/\s+/g, ""))) delete node.bindings[f];
          continue;
        }
        const v = resolveVariableNumber(probe, id, modes), a = numberFieldValue(node, f);
        if (v !== undefined && a !== undefined && Math.abs(v - a) > 0.01) delete node.bindings[f];
      }
      if (!Object.keys(node.bindings).length) delete node.bindings;
    }
    // in Overrides: nur prüfen, wo die Instanz den Wert selbst überschreibt
    for (const node of Object.values(nodes)) {
      for (const o of node.component?.overrides ?? []) {
        const b = o.props.bindings;
        if (!b) continue;
        for (const [f, id] of Object.entries(b) as [NumberField | FontField, string][]) {
          const a = overrideFieldValue(o.props, f);
          if (a === undefined) continue;
          if (typeof a === "string") {
            const v = resolveVariableString(probe, id, modes);
            if (v !== undefined && v.toLowerCase().replace(/\s+/g, "") !== a.toLowerCase().replace(/\s+/g, "")) delete b[f];
            continue;
          }
          const v = resolveVariableNumber(probe, id, modes);
          if (v !== undefined && Math.abs(v - a) > 0.01) delete b[f];
        }
        if (!Object.keys(b).length) delete o.props.bindings;
      }
    }
  }

  // Prototyp-Ziele, die es in der Datei nicht gibt (gelöschter Frame, Ziel in einer anderen Datei)
  {
    const check = (owner: string, list: PrototypeAction[]) => {
      for (const a of list) {
        if (a.target && !nodes[a.target]) issue("prototype", "prototype:target-missing", "Prototyp-Aktion zeigt auf ein Ziel, das in der Datei fehlt – sie bleibt erhalten, wirkt aber nicht", "warning", { node: owner });
        for (const b of a.branches ?? []) check(owner, b.actions);
      }
    };
    for (const node of Object.values(nodes)) for (const i of node.prototype?.interactions ?? []) check(node.id, i.actions);
  }

  // Hinweise: Beispielebenen mit Namen und Seite (über die Figma-Knoten, auch für übersprungene Ebenen)
  const rawPage = (id: string): string | undefined => {
    let cur = byId.get(id);
    for (let i = 0; cur && i < 500; i++) {
      if (cur.type === "CANVAS") return String(cur.name ?? "");
      cur = cur.parentIndex ? byId.get(guidKey(cur.parentIndex.guid)) : undefined;
    }
    return undefined;
  };
  const issues: ImportIssue[] = [...issueMap.values()].map(({ issue: i, ids }) => ({
    ...i,
    examples: ids.map((nodeId) => { const page = rawPage(nodeId); return { nodeId, name: String(byId.get(nodeId)?.name ?? ""), ...(page !== undefined ? { page } : {}) }; }),
  }));

  // Seitenübersicht
  const counts = new Map<string, number>();
  const pageOf = (id: string): string | undefined => {
    let cur = nodes[id];
    for (let i = 0; cur && i < 500; i++) { if (cur.type === "page") return cur.id; cur = cur.parentId ? nodes[cur.parentId] : undefined; }
    return undefined;
  };
  for (const id of Object.keys(nodes)) { const p = pageOf(id); if (p) counts.set(p, (counts.get(p) ?? 0) + 1); }
  const pages = Object.values(nodes).filter((n) => n.type === "page")
    .sort((a, b) => (a.position < b.position ? -1 : a.position > b.position ? 1 : 0))
    .map((p) => ({ id: p.id, name: p.name, internal: !!(byId.get(p.id)?.internalOnly), nodeCount: counts.get(p.id) ?? 0 }));

  const imported: MoqliDocument = {
    modelVersion: MODEL_VERSION,
    name: String(archive.meta?.["file_name"] ?? "Import"),
    rootId, nodes, paths,
    variables, variableCollections: collections,
    ...(Object.keys(styles).length ? { styles } : {}),
    ...(colorProfile ? { colorProfile } : {}),
    assets: Object.fromEntries([...archive.images].map(([hash, bytes]) => [hash, { hash, mime: sniffMime(bytes), bytes: bytes.length }])),
    source: { format: "figma", version: archive.version, importedAt: new Date().toISOString(), importer: FIGMA_IMPORTER_REVISION, ...(archive.meta ? { meta: archive.meta } : {}) },
  };

  // Figma-Override-Pfade (nur Instanz-Kette) auf volle Pfade bringen
  const normalized = fixStaleVariablePaints(normalizeOverridePaths(imported).doc).doc;
  // Dev-Mode-Annotationen und Maße (Ebenen in Instanzen über die vereinheitlichten Override-Pfade); eigene Kategorien ins Dokument
  const ann = figmaAnnotations(raw, normalized);
  const document: MoqliDocument = ann.categories ? { ...normalized, annotationCategories: ann.categories } : normalized;

  const report: ImportReport = {
    source: { kind: archive.kind, version: archive.version, ...(archive.meta?.["file_name"] ? { fileName: String(archive.meta["file_name"]) } : {}) },
    nodeCount: Object.keys(nodes).length,
    nodesByType,
    skipped: { softDeleted, orphaned },
    pages,
    fonts: [...fonts.values()].sort((a, b) => b.uses - a.uses),
    images: { referenced: imageRefs, missing: [...missingImages] },
    externalComponents: [...componentUses].filter(([id]) => !nodes[id]).map(([componentId, uses]) => ({ componentId, uses })).sort((a, b) => b.uses - a.uses),
    variables: Object.keys(variables).length,
    styles: { count: Object.keys(styles).length, linkedNodes: styleRefCount },
    ...(staleText.style || staleText.glyphs ? { staleTextStyles: staleText } : {}),
    unmappedFields: Object.fromEntries(Object.entries(unmapped).sort((a, b) => b[1] - a[1])),
    warnings: [...new Set(warnings)].slice(0, 200),
    issues,
    ...(ann.annotations.length || ann.skipped ? { annotations: { imported: ann.annotations.length, skipped: ann.skipped } } : {}),
    durationMs: Math.round(performance.now() - t0),
  };
  return { document, annotations: ann.annotations, images: archive.images, report, thumbnail: archive.thumbnail };
}

/** Schriftgewicht aus dem Stilnamen ("Semi Bold Italic" → 600). */
export function fontWeight(style: string): number {
  const s = style.toLowerCase().replace(/[\s_-]/g, "");
  const table: [string, number][] = [["thin", 100], ["hairline", 100], ["extralight", 200], ["ultralight", 200], ["light", 300],
    ["medium", 500], ["semibold", 600], ["demibold", 600], ["extrabold", 800], ["ultrabold", 800], ["black", 900], ["heavy", 900], ["bold", 700]];
  for (const [k, w] of table) if (s.includes(k)) return w;
  return 400;
}

/** Macht Kiwi-Werte JSON-tauglich: Bytes → {$bytes: hex}, uint64 (BigInt) → String. */
export function jsonSafe(v: unknown): unknown {
  if (v instanceof Uint8Array) return { $bytes: hex(v) };
  if (typeof v === "bigint") return v.toString();
  if (Array.isArray(v)) return v.map(jsonSafe);
  if (v && typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) out[k] = jsonSafe(x);
    return out;
  }
  return v;
}

function sniffMime(b: Uint8Array): string {
  if (b[0] === 0x89 && b[1] === 0x50) return "image/png";
  if (b[0] === 0xff && b[1] === 0xd8) return "image/jpeg";
  if (b[0] === 0x47 && b[1] === 0x49) return "image/gif";
  if (b[0] === 0x52 && b[1] === 0x49 && b[8] === 0x57) return "image/webp";
  if (b[0] === 0x3c) return "image/svg+xml";
  return "application/octet-stream";
}

/** Figma-Zeilenhöhe: PERCENT = % der natürlichen Zeilenhöhe (UI „Auto“ = 100), RAW = Faktor auf die Schriftgröße */
/** Häufigste Schriftgröße der gespeicherten Glyphen (Figmas tatsächlicher Satz) */
function glyphFontSize(d: Raw | undefined): number | undefined {
  const count = new Map<number, number>();
  for (const g of (d?.glyphs ?? []) as Raw[]) if (typeof g.fontSize === "number" && g.fontSize > 0) count.set(g.fontSize, (count.get(g.fontSize) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1])[0]?.[0];
}

const TEXT_FIELDS = ["fontName", "fontSize", "lineHeight", "letterSpacing", "textCase", "textDecoration", "fontVariantCommonLigatures", "fontVariantContextualLigatures", "fontVariations"] as const;

/**
 * Veraltete Textfelder erkennen. Ein Text mit Textstil trägt die Werte des Stils zusätzlich am Knoten; aus Bibliotheken
 * übernommene Texte haben dort aber oft alte Werte (z. B. Fira Sans 36 statt 48), während Figma mit dem Stil zeichnet.
 * Maßstab sind Figmas Glyphen: Passt der Stil zu ihrer Größe, gelten die Felder des Stils; gibt es keinen Stil, aber
 * eine andere Größe, gilt die Größe der Glyphen (Zeilenhöhe in Pixeln wird mitskaliert, Schrift aus `fontMetaData`).
 * Texte mit unterschiedlichen Größen in Abschnitten bleiben unberührt.
 */
export function staleTextFields(n: Raw, style: Raw | undefined): { fields: Raw; via: "style" | "glyphs" } | undefined {
  const glyph = glyphFontSize(n.derivedTextData);
  if (glyph === undefined) return undefined;
  const same = (a: number | undefined, b: number | undefined) => a !== undefined && b !== undefined && Math.abs(a - b) < 0.01;
  if (same(n.fontSize, glyph)) return undefined;
  // Abschnitte mit eigener Größe: Grundstil nicht anfassen
  const runs = (n.textData?.styleOverrideTable ?? []) as Raw[];
  if (runs.some((r) => typeof r.fontSize === "number")) return undefined;
  if (style && same(style.fontSize, glyph)) {
    const fields: Raw = {};
    for (const k of TEXT_FIELDS) if (style[k] !== undefined) fields[k] = style[k];
    return { fields, via: "style" };
  }
  const fields: Raw = { fontSize: glyph };
  if (n.lineHeight?.units === "PIXELS" && typeof n.fontSize === "number" && n.fontSize > 0) fields.lineHeight = { ...n.lineHeight, value: Math.round((n.lineHeight.value * glyph / n.fontSize) * 100) / 100 };
  const meta = (n.derivedTextData?.fontMetaData ?? []) as Raw[];
  const key = meta.length === 1 ? meta[0]!.key : undefined;
  if (key?.family && (key.family !== n.fontName?.family || key.style !== n.fontName?.style)) fields.fontName = { family: key.family, style: key.style ?? "Regular", postscript: key.postscript ?? "" };
  return { fields, via: "glyphs" };
}

function lineHeightOf(lh: { value?: number; units?: string } | undefined): { value: number; unit: "px" | "percent" | "auto" } {
  const v = lh?.value ?? 100;
  if (lh?.units === "PIXELS") return { value: v, unit: "px" };
  if (lh?.units === "RAW") return { value: Math.round(v * 10000) / 100, unit: "percent" };
  if (lh?.units === "PERCENT") return { value: v === 100 ? 0 : v / 100, unit: "auto" };
  return { value: 0, unit: "auto" };
}

const OVERLAY_POSITION: Record<string, NonNullable<NonNullable<PrototypeInfo["overlay"]>["position"]>> = {
  CENTER: "center", TOP_LEFT: "top-left", TOP_CENTER: "top-center", TOP_RIGHT: "top-right",
  BOTTOM_LEFT: "bottom-left", BOTTOM_CENTER: "bottom-center", BOTTOM_RIGHT: "bottom-right", MANUAL: "center",
};

/** Figma-Tastenauslöser (JS-Keycodes, Modifikatoren eingeschlossen) → Belegung wie „Shift+a“ */
const KEY_NAMES: Record<number, string> = {
  8: "Backspace", 9: "Tab", 13: "Enter", 27: "Escape", 32: "Space", 33: "PageUp", 34: "PageDown", 35: "End", 36: "Home",
  37: "ArrowLeft", 38: "ArrowUp", 39: "ArrowRight", 40: "ArrowDown", 46: "Delete",
};
export function keyBinding(codes: unknown): string | undefined {
  if (!Array.isArray(codes)) return undefined;
  const mods: string[] = [];
  let key: string | undefined;
  for (const c of codes.map(Number)) {
    if (c === 16) mods.push("Shift");
    else if (c === 17) mods.push("Ctrl");
    else if (c === 18) mods.push("Alt");
    else if (c === 91 || c === 93 || c === 224) mods.push("Mod");
    else if (KEY_NAMES[c]) key = KEY_NAMES[c];
    else if ((c >= 48 && c <= 57) || (c >= 65 && c <= 90)) key = String.fromCharCode(c).toLowerCase();
    else if (c >= 112 && c <= 123) key = `F${c - 111}`;
  }
  return key ? [...new Set(mods), key].join("+") : undefined;
}

/**
 * Text auf Pfad aus Figma (Welle 17.4): erster Teilpfad des Vektornetzes; `textPathStart.tValue` wird als
 * Segmentnummer plus Anteil im Segment gelesen (Annahme, das Feld ist nicht dokumentiert), `forward: false` = gespiegelt.
 */
export function figmaTextPath(d: string, start: Raw | undefined): TextOnPath | undefined {
  const v = svgToVector(d);
  if (!v || v.anchors.length < 2) return undefined;
  const curve = { anchors: v.anchors, closed: v.closed };
  const t = typeof start?.tValue === "number" && Number.isFinite(start.tValue) ? Math.max(0, start.tValue) : 0;
  const segs = curve.closed ? curve.anchors.length : curve.anchors.length - 1;
  const k = Math.min(Math.floor(t), segs), frac = k >= segs ? 0 : t - k;
  // Länge bis zum Anfang von Segment k plus Anteil des Segments
  const upTo = (i: number) => pathFrame({ anchors: curve.anchors.slice(0, i + 1), closed: false }).length;
  const lenK = upTo(k);
  const segLen = k < segs ? pathFrame({ anchors: [curve.anchors[k]!, curve.anchors[(k + 1) % curve.anchors.length]!], closed: false }).length : 0;
  const offset = Math.round((lenK + frac * segLen) * 100) / 100;
  return { path: curve, offset, ...(start?.forward === false ? { flip: true } : {}) };
}
