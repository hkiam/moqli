/**
 * Zeichenfläche: CanvasKit (WebGL) für den Inhalt, 2D-Canvas darüber für Auswahl und Hover.
 *
 * Bedienung (Figma-nah):
 *   Mausrad / Trackpad → verschieben, ⌘/Strg + Rad oder Pinch → zoomen
 *   Leertaste + Ziehen oder mittlere Maustaste → verschieben
 *   Klick → Ebene wählen, ⌘/Strg + Klick → tiefste Ebene, Doppelklick → eine Ebene tiefer
 *   ⇧1 alles zeigen, ⇧2 Auswahl zeigen, ⇧0 100 %, + / − zoomen, Esc Auswahl aufheben
 * Beim Bearbeiten zusätzlich: ⇧ + Klick erweitert die Auswahl, Ziehen auf leerer Fläche wählt per Rahmen,
 * Griffe skalieren, knapp außerhalb der Ecken wird gedreht (⇧ in 15°-Schritten), Formwerkzeuge ziehen neue Ebenen auf
 * (⇧ Quadrat, ⌥ vom Mittelpunkt). Verschieben und Skalieren rasten an Geschwistern und Elternrahmen ein
 * (Smart Guides); ⌘/Strg während des Ziehens schaltet das Einrasten ab.
 */
import { applyCanvasProfile } from "./colorprofile.ts";
import { previewPlan, type PixelPreview } from "./pixelpreview.ts";
import { useCallback, useEffect, useImperativeHandle, useRef, useState, type ReactNode, type Ref } from "react";
import type { CanvasKit, Image, SkPicture, Surface } from "canvaskit-wasm";
import { FrameRaster, rasterScale, wantsRaster, type RasterBackend, type RasterDraw } from "./frameraster.ts";
import { changedRegions, COMPOSITE_MIN_DRAWS, drawExtent, imageIds, overlaps } from "./rastercomposite.ts";
import { bendSegment, convertibleToVector, deleteAndHeal, deletePoints, moveAnchors, pointsInRect, pullHandles, togglePoint, type PointRef, mapVector, smoothStroke, deviceChrome, layoutGridBands, measure, nearestOnVector, splitSegment, subpathsOf, withSubpath, toggleSmooth, vectorToSvg, type Color, type ColorProfile, type Matrix, type Measure, type Paint, type SmartSpacing, type SpacingHandle, type VectorAnchor, type VectorPath } from "@moqli/model";
type GradientType = Extract<Paint, { stops: unknown }>["type"];
import { detailCounts, hitTest, sceneDetail, type Hit, type PageScene, type Rect } from "./scene.ts";
import { drawDeviceChrome } from "./devicechrome.ts";
import { arcHandles, dragArc, type Arc, type ArcHandle } from "./arcedit.ts";
import { drawTextPathOverlay, offsetAt, startHandleHit, type TextPathTarget } from "./textpath-tool.ts";
import { draggedRadius, radiiOf, radiusHandleAt, radiusHandlePoints, showRadiusHandles, withRadius, type CornerRadius } from "./radiushandles.ts";
import { marqueeSelection, startsMarquee } from "./marquee.ts";
import { sizeBadge } from "./LayoutSection.tsx";
import { SELECTION_BOX, selectionBoxHit } from "./selectionbox.ts";
import { dragRect, HANDLE_POS, HANDLES, invert, isLineTool, RESIZABLE, rotationOf, snapAngle, type CanvasTool, type DrawTool, type Handle } from "./editing.ts";
import { gradientFromHandles, gradientHandles, moveGradientHandle, type GradientHandles } from "./gradienthandles.ts";
import { snapMove, snapPoint, union, type Guide } from "./snap.ts";
import { DEFAULT_EDITOR_PREFS, pixelDelta, type EditorPrefs } from "./editorprefs.ts";
import { corners as cropCorners, dragCrop, type CropHandle, type CropRect } from "./imagecrop.ts";
import { commandFor } from "./shortcuts.ts";
import { isDark } from "./theme.ts";
import { barSpan, dragDelta, dragHandle, handleAt as alHandleAt, MIN_BAR_SPAN, handleBar, handleLabel, sameHandle, type AlHandle } from "./alhandles.ts";
import type { AutoLayout, TextOnPath } from "@moqli/model";
import { flagRect, inRect, linkCurve, pickLink, sameRef, type LinkRef } from "./protolinks.ts";
import { clampZoom, fitView } from "./fitview.ts";

export interface View { x: number; y: number; zoom: number }
export interface CanvasHandle {
  fit(rect?: Rect): void; setZoom(z: number): void; centerOn(x: number, y: number): void;
  /** Auf die ganze Auswahl zoomen (gemeinsamer Rahmen aller gewählten Ebenen); false = nichts gewählt */
  fitSelection(): boolean;
  /** Bereich genau so zeigen, dass er ganz sichtbar ist und mittig liegt (Beobachtungsmodus) */
  show(rect: Rect): void;
  /** Sichtbarer Bereich in Seitenkoordinaten */
  visible(): Rect | undefined;
  /** Bild der Zeichenfläche samt Markierungen (PNG als data:-URL) */
  snapshot(): string | undefined;
  /** Ebene hervorheben wie beim Überfahren (Zeile der Ebenenliste unter dem Zeiger); zeichnet nur die Markierungen neu */
  highlight(address: string | undefined): void;
  /** Gewählte Punkte der Punktbearbeitung (Vektor-Leiste) lesen bzw. setzen */
  vectorPoints(): PointRef[];
  setVectorPoints(list: PointRef[]): void;
}

/** Sichtbereich für Ebenen über der Zeichenfläche (Kommentar-Pins), ohne React bei jedem Frame neu zu rendern. */
export function createViewStore() {
  let v: View = { x: 0, y: 0, zoom: 1 };
  const listeners = new Set<() => void>();
  return {
    get: () => v,
    set(next: View) { v = next; for (const l of listeners) l(); },
    subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; },
  };
}
export type ViewStore = ReturnType<typeof createViewStore>;

/** Wie die Status-Punkte im Entwicklungsbereich: bereit blau, in Arbeit gelb, umgesetzt grün, seit der Markierung geändert rot */
const FRAME_STATUS_COLOR = { ready: "#2563eb", in_progress: "#f59e0b", done: "#16a34a", changed: "#dc2626" } as const;

interface Props {
  ck: CanvasKit;
  scene: PageScene;
  background: Color;
  selected: string | undefined;
  /** Mehrfachauswahl (enthält `selected`) */
  selection?: string[];
  onSelect(address: string | undefined, additive?: boolean): void;
  /** Auswahl per Rahmen (oberste Ebenen bzw. Geschwister im aktuellen Frame) */
  onSelectMany?(addresses: string[]): void;
  onViewChange?(v: View): void;
  viewStore?: ViewStore;
  /** "comment": Klick setzt einen Kommentar statt zu wählen. */
  tool?: CanvasTool;
  /** Stift: fertiger Pfad in Seitenkoordinaten */
  /** Stiftpfad fertig (Seitenkoordinaten); `continueId`: ein bestehender offener Pfad wurde weitergezeichnet */
  onPen?(anchors: VectorAnchor[], closed: boolean, continueId?: string): void;
  onPlace?(x: number, y: number, hit: Hit | undefined): void;
  /** Ansichtsfilter: Simulation von Farbfehlsichtigkeit (nur die Zeichenfläche, nicht die Markierungen) */
  vision?: Vision;
  /** Zusätzliche Markierungen in Seitenkoordinaten (Prüfergebnisse, Fokusreihenfolge) */
  markers?: Marker[];
  /** Klick auf das Abzeichen eines Befunds */
  onMarker?(marker: Marker): void;
  /** Bearbeiten erlaubt: Ziehen verschiebt die getroffene Ebene */
  editable?: boolean;
  /** Wie im Dev Mode: ein Klick wählt sofort die innerste Ebene unter dem Zeiger (zum Messen statt Umbauen) */
  deepSelect?: boolean;
  /** Dev Mode (Welle 14.1): Abstände zur überfahrenen Ebene ohne ⌥ zeigen */
  measureHover?: boolean;
  /** Entwicklungsstatus oberster Frames (Knoten-ID → Status) als Punkt vor dem Namen */
  frameStatus?: Map<string, "ready" | "in_progress" | "done" | "changed">;
  /** Verschieben in Seitenkoordinaten (Abstand zum Start) */
  /** Verschieben; `copy` beim Start = mit ⌥ gezogen (Kopie bewegen, Original bleibt) */
  onMove?(address: string, dx: number, dy: number, phase: "start" | "move" | "end", copy?: boolean): void;
  /** Skalieren über einen Griff (Abstand zum Start in Seitenkoordinaten) */
  onResize?(address: string, handle: Handle, dx: number, dy: number, phase: "start" | "move" | "end", mods: { shift: boolean; alt: boolean; scale?: boolean }): void;
  /** Drehen um den Mittelpunkt: Winkel zum Start in Grad (Bildschirm, im Uhrzeigersinn positiv) */
  onRotate?(address: string, deltaDeg: number, phase: "start" | "move" | "end", mods: { shift: boolean }): void;
  /** Zeigerposition in Seitenkoordinaten (für Live-Cursor); undefined = Zeiger hat die Fläche verlassen */
  onPointer?(p: { x: number; y: number } | undefined): void;
  /** Form- oder Textwerkzeug: aufgezogenes Rechteck in Seitenkoordinaten; `dragged` false = einfacher Klick */
  onCreate?(tool: DrawTool, rect: Rect, dragged: boolean, line?: { a: { x: number; y: number }; b: { x: number; y: number } }): void;
  /** Doppelklick auf einen Text beim Bearbeiten */
  onEditText?(address: string): void;
  /** Layout-Raster der Rahmen anzeigen */
  layoutGrids?: boolean;
  /** Rechtsklick: getroffene Ebene (vorher gewählt, falls nicht in der Auswahl) und Punkt in Seitenkoordinaten */
  onContext?(address: string | undefined, e: React.MouseEvent, at: { x: number; y: number }): void;
  /** Wechselt dieser Schlüssel (z. B. die Seite), wird alles gezeigt; Änderungen am Inhalt zoomen nicht */
  fitKey?: string;
  /** Radiusgriffe (Welle 8.4): gewähltes Rechteck bzw. Frame mit Weltmatrix, Größe und aktuellem Radius */
  radiusEdit?: { world: Matrix; size: { x: number; y: number }; radius: CornerRadius };
  /** Radius gezogen: Start, jede Bewegung, Ende (ein Rückgängig-Schritt) */
  onRadius?(radius: CornerRadius, phase: "start" | "move" | "end"): void;
  /** gemerkter Ausschnitt für den neuen `fitKey` (Seite); ohne Treffer wird alles gezeigt (Welle 8.5) */
  restoreView?: () => View | undefined;
  /** Einstellungen der Arbeitsfläche (Welle 8.8): Einrasten, Maße, Mausrad */
  prefs?: Pick<EditorPrefs, "snapPixel" | "snapGeometry" | "snapObjects" | "dimensions" | "wheelZoom">;
  /** Punktbearbeitung eines Vektors (Enter bzw. Doppelklick): Pfad in Knotenkoordinaten, lokale und Weltmatrix */
  vectorEdit?: { id: string; transform: Matrix; world: Matrix; path: VectorPath };
  /** Geänderter Pfad (in Koordinaten von `transform`) bzw. undefined = Bearbeitung beenden */
  onVectorEdit?(path: VectorPath | undefined, transform?: Matrix): void;
  /** Verlauf auf der Fläche bearbeiten: Griffe für Anfang, Ende und Breite */
  gradientEdit?: { world: Matrix; size: { x: number; y: number }; type: GradientType; transform: Matrix; stops: { position: number; color: Color }[] };
  /** Bild zuschneiden: Bildrechteck im Knotenraum; Ecken skalieren, Ziehen im Bild verschiebt */
  cropEdit?: { world: Matrix; size: { x: number; y: number }; rect: CropRect };
  /** Neues Bildrechteck; `undefined` beendet das Zuschneiden */
  onCropEdit?(rect: CropRect | undefined): void;
  /** Ausgewählte Ellipse: Griffe für Bogen, Anfang und Innenradius */
  arcEdit?: { world: Matrix; size: { x: number; y: number }; arc: Arc };
  /** Neuer Bogen (live beim Ziehen) */
  onArcEdit?(arc: Arc): void;
  /** Text auf Pfad (Welle 17.4): Form unter dem Zeiger für das Textwerkzeug (Seitenkoordinaten) */
  textPathAt?(x: number, y: number, zoom: number): TextPathTarget | undefined;
  /** Klick mit dem Textwerkzeug auf eine Form: Text auf ihrem Pfad anlegen */
  onTextOnPath?(target: TextPathTarget): void;
  /** Gewählter Text auf Pfad: Pfad und Startpunkt-Griff */
  textPathEdit?: { world: Matrix; textPath: TextOnPath };
  /** Startpunkt ziehen (start/end klammern einen Rückgängig-Schritt) */
  onTextPathOffset?(offset: number, phase: "start" | "move" | "end"): void;
  /** Intelligente Auswahl: Abstandsgriffe zwischen aufgeräumten Ebenen */
  spacingEdit?: SmartSpacing | undefined;
  /** Abstand einer Achse ändern (live beim Ziehen; start/end klammern einen Rückgängig-Schritt) */
  onSpacing?(axis: "x" | "y", gap: number, phase: "start" | "move" | "end"): void;
  /** Umsortieren am Mittelpunkt: Ebene an Leseposition `from` nach `to`; `offset` = Zeigerweg (Seite); moved=false beim Klick ohne Ziehen */
  onReorder?(from: number, to: number, offset: { x: number; y: number }, phase: "start" | "move" | "end", moved?: boolean): void;
  /** Gewählter Auto-Layout-Rahmen: Griffe für Innenabstand und Abstand (Rahmenkoordinaten) */
  alEdit?: { id: string; world: Matrix; al: AutoLayout; handles: AlHandle[] } | undefined;
  /** Auto Layout ändern (live beim Ziehen eines Griffs; start/end klammern einen Rückgängig-Schritt) */
  onAlEdit?(patch: Partial<AutoLayout>, phase: "start" | "move" | "end"): void;
  /** Einfügestrich beim Ziehen ins Auto Layout (Seitenkoordinaten) */
  dropLine?: { a: { x: number; y: number }; b: { x: number; y: number } } | undefined;
  /** Neue Verlaufsmatrix (live beim Ziehen) bzw. undefined = Bearbeitung beenden */
  onGradientEdit?(transform: Matrix | undefined): void;
  /** Doppelklick auf einen Vektor beim Bearbeiten */
  onEditVector?(address: string): void;
  /** Lineale oben und links (⇧R); aus ihnen lassen sich Hilfslinien ziehen */
  rulers?: boolean;
  /** Hilfslinien der Seite (Seitenkoordinaten): axis „x“ = senkrechte Linie bei x = pos */
  pageGuides?: PageGuide[];
  /** Pixelraster bei hohem Zoom (ab 800 %) */
  pixelGrid?: boolean;
  /** Pixelvorschau: 1× oder 2× gerastert zeigen (0 = aus) */
  pixelPreview?: PixelPreview;
  /** Farbprofil der Datei (Display P3: WebGL-Puffer im P3-Farbraum) */
  colorProfile?: ColorProfile;
  /** Hilfslinien geändert (angelegt, verschoben, auf das Lineal zurückgezogen = gelöscht) */
  onGuides?(list: PageGuide[]): void;
  /** Prototyp-Verbindungen (Quelle → Zielbildschirm) als Pfeile */
  links?: ProtoLink[];
  /** Griff an der gewählten Ebene: auf einen Bildschirm ziehen legt eine Verbindung an (undefined = ins Leere) */
  onLink?(from: string, to: string | undefined): void;
  /** Welle 12.2: Klick auf einen Pfeil wählt die Verbindung; ihre Spitze auf einen Bildschirm ziehen hängt sie um, ins Leere löscht sie */
  onLinkPick?(ref: LinkRef): void;
  onLinkEnd?(ref: LinkRef, to: string | undefined): void;
  /** Startfähnchen der Abläufe (Adresse des Bildschirms, Name); Klick wählt den Bildschirm, Ziehen setzt den Start um */
  flows?: { address: string; name: string }[];
  onFlowMove?(from: string, to: string): void;
  children?: ReactNode;
  ref?: Ref<CanvasHandle>;
}

export interface PageGuide { axis: "x" | "y"; pos: number }
const RULER = 18;
/** Schrittweite der Linealbeschriftung: 1-2-5-Reihe, mindestens ~60 px Abstand auf dem Bildschirm */
export function rulerStep(zoom: number): number {
  const raw = 60 / zoom;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  for (const m of [1, 2, 5, 10]) if (p * m >= raw) return p * m;
  return p * 10;
}

const ACCENT = "#5b5bd6";

/**
 * Entwicklungsschalter `localStorage["moqli.raster"]`: "0" zeichnet immer direkt (Vergleich, Eingrenzen), "1" nutzt
 * das Übersichtsraster unter 100 % auch für kleine Seiten (Tests des Rasterwegs)
 */
const RASTER_SWITCH = (() => { try { return globalThis.localStorage?.getItem("moqli.raster") ?? undefined; } catch { return undefined; } })();
/** Gesamtbild abschaltbar (localStorage „moqli.composite“ = „0“) */
const COMPOSITE_SWITCH = (() => { try { return globalThis.localStorage?.getItem("moqli.composite") ?? undefined; } catch { return undefined; } })();

/**
 * Entwicklungsschalter `localStorage["moqli.detail"]`: `"0"` Übersichtsraster ohne Detailstufen (Vergleich, Strang AA),
 * `"ganz"` Detailstufen am Stück statt schrittweise aufzeichnen (Vergleich, Strang AG)
 */
const DETAIL_SWITCH = (() => { try { return globalThis.localStorage?.getItem("moqli.detail") ?? undefined; } catch { return undefined; } })();
/** Detailstufe eines Frames fürs Übersichtsraster (mit `"ganz"` ohne schrittweises Aufzeichnen) */
const detailOf = (scene: PageScene, top: string, scale: number) => {
  const d = sceneDetail(scene, top, scale);
  return d && DETAIL_SWITCH === "ganz" ? { share: d.share, picture: d.picture } : d;
};

/** Rastern eines Frame-Ausschnitts auf einer GPU-Oberfläche desselben Kontexts (frameraster.ts) */
function rasterBackend(ck: CanvasKit, s: Surface): RasterBackend<SkPicture, Image> {
  return {
    raster: (picture, scale, px, pad) => {
      const w = px.w + 2 * pad, h = px.h + 2 * pad;
      const off = s.makeSurface({ ...s.imageInfo(), width: w, height: h }) ?? ck.MakeSurface(w, h);
      if (!off) return null;
      const c = off.getCanvas();
      c.clear(ck.TRANSPARENT);
      c.translate(pad - px.x, pad - px.y);
      c.scale(scale, scale);
      c.drawPicture(picture);
      // jetzt ausführen, damit die Arbeit in dieses Zeitbudget fällt (und nicht beim nächsten Flush gesammelt)
      off.flush();
      const img = off.makeImageSnapshot();
      off.delete();
      return img;
    },
    free: (img) => img.delete(),
    cost: (picture) => picture.approximateBytesUsed(),
  };
}

export function CanvasView({ ck, scene, background, selected, selection, onSelect, onSelectMany, onViewChange, viewStore, tool: toolProp = "select", onPlace, vision = "normal", markers, onMarker, editable = false, deepSelect = false, measureHover = false, frameStatus, onMove, onResize, onRotate, onPointer, onCreate, onPen, onEditText, fitKey, restoreView, prefs = DEFAULT_EDITOR_PREFS, layoutGrids = false, onContext, links, onLink, onLinkPick, onLinkEnd, flows, onFlowMove, rulers = false, pixelGrid = false, pixelPreview = 0, colorProfile, pageGuides, onGuides, vectorEdit, onVectorEdit, onEditVector, gradientEdit, onGradientEdit, cropEdit, onCropEdit, arcEdit, onArcEdit, textPathAt, onTextOnPath, textPathEdit, onTextPathOffset, radiusEdit, onRadius, spacingEdit, onSpacing, onReorder, alEdit, onAlEdit, dropLine, children, ref }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const glCanvas = useRef<HTMLCanvasElement>(null);
  const overlay = useRef<HTMLCanvasElement>(null);
  const surface = useRef<Surface | null>(null);
  const view = useRef<View>({ x: 0, y: 0, zoom: 1 });
  const hover = useRef<Hit | undefined>(undefined);
  /** von außen hervorgehobene Ebene (Ebenenliste), als Adresse – die Szene kann sich darunter ändern */
  const listHover = useRef<string | undefined>(undefined);
  /** Verbindung ziehen: Quelle, Zeiger (Seitenkoordinaten), Zielbildschirm darunter */
  const linking = useRef<{ from: string; x: number; y: number; target?: Hit; /** Endpunkt einer vorhandenen Verbindung */ relink?: LinkRef; over?: boolean; sx?: number; sy?: number; moved?: boolean } | null>(null);
  /** Startfähnchen ziehen (Welle 12.1) */
  const flagDrag = useRef<{ from: string; sx: number; sy: number; x: number; y: number; moved: boolean; target?: Hit } | null>(null);
  /** ⌥/Alt gedrückt: Abstände zwischen Auswahl und Ebene unter dem Mauszeiger zeigen */
  const alt = useRef(false);
  const frame = useRef(0);
  // Übersichtsraster großer Seiten unter 100 %: Frames einzeln und schrittweise gerastert (frameraster.ts, docs/19)
  const raster = useRef<FrameRaster<SkPicture, Image> | null>(null);
  /** nächstes Zeichnen ohne Zeitbudget fertig rastern (Bildschirmfoto) */
  const completeDraw = useRef(false);
  /**
   * Gesamtbild des Übersichtsrasters bei vielen obersten Ebenen (rastercomposite.ts): bei gleichem Ausschnitt nur
   * geänderte Bereiche neu zusammensetzen, statt Tausende Rasterbilder je Bild zu zeichnen
   */
  const composite = useRef<{ surface: Surface; key?: string; draws?: RasterDraw<Image>[]; ids: (img: Image) => number } | null>(null);
  // Skalieren (K) bedient sich wie Auswählen, nur ziehen die Griffe proportional; Hand schwenkt bei jedem Ziehen
  const scaleTool = toolProp === "scale", hand = toolProp === "hand";
  const tool: Exclude<CanvasTool, "scale"> = toolProp === "scale" ? "select" : toolProp;
  const [panning, setPanning] = useState(false);
  const space = useRef(false);
  const size = useRef({ w: 0, h: 0, dpr: 1 });

  // ---------- Zeichnen ----------
  const measureHoverRef = useRef(measureHover);
  measureHoverRef.current = measureHover;
  /** Text auf Pfad: Ziel unter dem Zeiger (Textwerkzeug) und Ziehen am Startpunkt */
  const textPathHover = useRef<TextPathTarget | undefined>(undefined);
  const tpdrag = useRef(false);
  const tpPending = useRef<TextPathTarget | undefined>(undefined);
  const drawOverlay = useCallback(() => {
    const c = overlay.current;
    if (!c) return;
    const g = c.getContext("2d")!;
    const { w, h, dpr } = size.current;
    const v = view.current;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const toScreen = (r: Rect) => ({ x: (r.x - v.x) * v.zoom, y: (r.y - v.y) * v.zoom, w: r.w * v.zoom, h: r.h * v.zoom });

    // Pixelraster ab 800 %: eine Linie je Designeinheit
    if (pixelGrid && v.zoom >= 8) {
      g.strokeStyle = "rgba(128,128,128,0.22)"; g.lineWidth = 1; g.beginPath();
      const ox = (Math.ceil(v.x) - v.x) * v.zoom, oy = (Math.ceil(v.y) - v.y) * v.zoom;
      for (let x = ox; x < w; x += v.zoom) { const sx = Math.round(x) + 0.5; g.moveTo(sx, 0); g.lineTo(sx, h); }
      for (let y = oy; y < h; y += v.zoom) { const sy = Math.round(y) + 0.5; g.moveTo(0, sy); g.lineTo(w, sy); }
      g.stroke();
    }

    // Layout-Raster: Spalten und Zeilen als Bänder, Quadratraster als Linien – in der Lage des Rahmens
    if (layoutGrids) {
      for (const hit of scene.hits) {
        const list = hit.node.layoutGrids?.filter((lg) => lg.visible);
        if (!list?.length) continue;
        const s = toScreen(hit.bounds);
        if (s.x > w || s.y > h || s.x + s.w < 0 || s.y + s.h < 0 || s.w < 4) continue;
        const m = hit.world;
        g.save();
        g.setTransform(dpr * v.zoom, 0, 0, dpr * v.zoom, -v.x * v.zoom * dpr, -v.y * v.zoom * dpr);
        g.transform(m[0], m[1], m[2], m[3], m[4], m[5]);
        g.beginPath(); g.rect(0, 0, hit.node.size.x, hit.node.size.y); g.clip();
        for (const lg of list) {
          const col = `rgba(${Math.round(lg.color.r * 255)},${Math.round(lg.color.g * 255)},${Math.round(lg.color.b * 255)},${lg.color.a})`;
          if (lg.pattern === "grid") {
            // Linien erst ab 4 px Bildschirmabstand, sonst wird die Fläche zur Farbfläche
            if (lg.size * v.zoom < 4) continue;
            g.strokeStyle = col; g.lineWidth = 1 / v.zoom; g.beginPath();
            for (let x = lg.size; x < hit.node.size.x; x += lg.size) { g.moveTo(x, 0); g.lineTo(x, hit.node.size.y); }
            for (let y = lg.size; y < hit.node.size.y; y += lg.size) { g.moveTo(0, y); g.lineTo(hit.node.size.x, y); }
            g.stroke();
            continue;
          }
          g.fillStyle = col;
          for (const b of layoutGridBands(lg, hit.node.size)) g.fillRect(b.x, b.y, b.w, b.h);
        }
        g.restore();
      }
    }

    // Geräte-Bildschirme: Statusleiste, Aussparung, Home-Indikator; Safe Area, wenn der Bildschirm ausgewählt ist
    for (const hit of scene.hits) {
      if (hit.depth !== 0 || !hit.node.device) continue;
      const s = toScreen(hit.bounds);
      if (s.x > w || s.y > h || s.x + s.w < 0 || s.y + s.h < 0 || s.w < 30) continue;
      const chrome = deviceChrome(hit.node.device, hit.node.size.x, hit.node.size.y);
      if (!chrome) continue;
      const m = hit.world;
      g.save();
      g.setTransform(dpr * v.zoom, 0, 0, dpr * v.zoom, -v.x * v.zoom * dpr, -v.y * v.zoom * dpr);
      g.transform(m[0], m[1], m[2], m[3], m[4], m[5]);
      g.beginPath(); g.rect(0, 0, hit.node.size.x, hit.node.size.y); g.clip();
      drawDeviceChrome(g, chrome, hit.node.size.x, hit.node.size.y, { safe: selected === hit.address || (selection ?? []).includes(hit.address) });
      g.restore();
    }

    // Namen der obersten Frames
    g.font = "11px Inter, system-ui, sans-serif";
    g.fillStyle = "rgba(128,128,128,0.9)";
    for (const hit of scene.hits) {
      if (hit.depth !== 0 || hit.node.type === "text") continue;
      const s = toScreen(hit.bounds);
      if (s.w < 40 || s.x > w || s.y > h || s.x + s.w < 0 || s.y < -20) continue;
      const st = frameStatus?.get(hit.address);
      if (st) {
        g.fillStyle = FRAME_STATUS_COLOR[st];
        g.beginPath(); g.arc(s.x + 4, s.y - 9, 4, 0, Math.PI * 2); g.fill();
        g.fillStyle = "rgba(128,128,128,0.9)";
      }
      g.fillText(hit.node.name.slice(0, Math.max(4, Math.floor(s.w / 6) - (st ? 2 : 0))), s.x + (st ? 12 : 0), s.y - 5);
    }

    // Prüfmarkierungen: Befunde als Rahmen, Fokusreihenfolge als nummerierte Punkte
    for (const m of markers ?? []) {
      const s = toScreen(m.bounds);
      if (s.x > w || s.y > h || s.x + s.w < 0 || s.y + s.h < 0) continue;
      if (m.kind === "measure") {
        if (m.to) drawMeasures(g, v, measure(m.bounds, m.to), m.color ?? PINNED, m.label);
        continue;
      }
      if (m.kind === "note") {
        g.strokeStyle = m.color ?? PINNED; g.lineWidth = 1; g.setLineDash([2, 2]);
        g.strokeRect(Math.round(s.x) + 0.5, Math.round(s.y) + 0.5, Math.round(s.w), Math.round(s.h));
        g.setLineDash([]);
        const r = 9, cx = s.x + s.w, cy = s.y;
        g.fillStyle = m.color ?? PINNED; g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.fill();
        g.font = "600 10px Inter, system-ui, sans-serif"; g.fillStyle = "white"; g.textAlign = "center";
        g.fillText(m.label ?? "", cx, cy + 3.5); g.textAlign = "start";
        continue;
      }
      if (m.kind === "change") {
        // Vorschau eines Vorschlags: betroffene Ebene mit Schild („neu“, „geändert“)
        g.strokeStyle = CHANGE; g.lineWidth = 1.5; g.setLineDash([5, 3]);
        g.strokeRect(Math.round(s.x) - 1.5, Math.round(s.y) - 1.5, Math.round(s.w) + 3, Math.round(s.h) + 3);
        g.setLineDash([]);
        if (m.label) {
          g.font = "600 10px Inter, system-ui, sans-serif";
          const tw = g.measureText(m.label).width + 8, ty = s.y + s.h + 3;
          g.fillStyle = CHANGE; g.fillRect(Math.round(s.x) - 2, ty, tw, 15);
          g.fillStyle = "white"; g.fillText(m.label, Math.round(s.x) + 2, ty + 11);
        }
        continue;
      }
      if (m.kind === "focus") {
        const r = 9, cx = Math.max(r, s.x), cy = Math.max(r, s.y);
        g.fillStyle = m.dashed ? "rgba(15,108,189,0.75)" : "#0f6cbd";
        g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.fill();
        g.font = "600 10px Inter, system-ui, sans-serif"; g.fillStyle = "white"; g.textAlign = "center";
        g.fillText(m.label ?? "", cx, cy + 3.5); g.textAlign = "start";
        continue;
      }
      g.strokeStyle = MARKER[m.kind]; g.lineWidth = 1.5;
      g.setLineDash(m.kind === "error" ? [] : [4, 3]);
      g.strokeRect(Math.round(s.x) + 0.5, Math.round(s.y) + 0.5, Math.round(s.w), Math.round(s.h));
      g.setLineDash([]);
    }
    // Abzeichen der Befunde obenauf (Fehler und Warnungen mit Text), Zahl = Befunde an der Ebene
    for (const m of markers ?? []) {
      if (!m.message || (m.kind !== "error" && m.kind !== "warning")) continue;
      const s = toScreen(m.bounds);
      if (s.x > w || s.y > h || s.x + s.w < 0 || s.y + s.h < 0) continue;
      const c = badgeCenter(s, w);
      g.fillStyle = MARKER[m.kind]; g.beginPath(); g.arc(c.x, c.y, 8, 0, Math.PI * 2); g.fill();
      g.strokeStyle = "white"; g.lineWidth = 1.5; g.stroke();
      g.font = "700 10px Inter, system-ui, sans-serif"; g.fillStyle = "white"; g.textAlign = "center";
      g.fillText(m.label ?? "!", c.x, c.y + 3.5); g.textAlign = "start";
    }

    // Prototyp-Verbindungen: Bogen von der Quelle zum Zielbildschirm, die der Auswahl kräftig
    if (links?.length) {
      const chosen = new Set(selection ?? (selected ? [selected] : []));
      for (const pass of [false, true]) {
        for (const l of links) {
          const a = scene.byAddress.get(l.from), b = scene.byAddress.get(l.to);
          if (!a || !b) continue;
          const on = l.suggested ? !l.off || !!l.hot : chosen.has(l.from) || [...chosen].some((c) => l.from.startsWith(c + ";")) || chosen.has(l.to);
          if (on !== pass) continue;
          if (l.ref && linking.current?.relink && sameRef(l.ref, linking.current.relink)) continue; // wird gerade umgehängt
          drawLink(g, toScreen(a.bounds), toScreen(b.bounds), on || !!l.picked, l.kind, l.suggested, l.hot || l.picked, l.picked);
        }
      }
    }
    // Startfähnchen der Abläufe über dem Namen des Bildschirms
    for (const f of flows ?? []) {
      const hit = scene.byAddress.get(f.address);
      if (!hit) continue;
      const fd = flagDrag.current;
      drawFlag(g, flagRect(toScreen(hit.bounds), f.name), f.name, fd?.from === f.address && fd.moved ? 0.35 : 1);
    }
    const fd = flagDrag.current;
    if (fd?.moved) {
      const name = flows?.find((f) => f.address === fd.from)?.name ?? "";
      if (fd.target) {
        const t = toScreen(fd.target.bounds);
        g.strokeStyle = LINK; g.lineWidth = 2;
        g.strokeRect(Math.round(t.x) + 0.5, Math.round(t.y) + 0.5, Math.round(t.w), Math.round(t.h));
        drawFlag(g, flagRect(t, name), name, 0.9);
      } else {
        const q = toScreen({ x: fd.x, y: fd.y, w: 0, h: 0 });
        drawFlag(g, { ...flagRect({ x: q.x, y: q.y + 42, w: 0, h: 0 }, name) }, name, 0.6);
      }
    }
    const lk = linking.current;
    if (lk && (!lk.relink || lk.moved)) {
      const a = scene.byAddress.get(lk.from);
      if (a) {
        if (lk.target) {
          const t = toScreen(lk.target.bounds);
          g.strokeStyle = LINK; g.lineWidth = 2;
          g.strokeRect(Math.round(t.x) + 0.5, Math.round(t.y) + 0.5, Math.round(t.w), Math.round(t.h));
          drawLink(g, toScreen(a.bounds), t, true, "navigate");
        } else {
          const s0 = toScreen(a.bounds), q = toScreen({ x: lk.x, y: lk.y, w: 0, h: 0 });
          drawLink(g, s0, { x: q.x, y: q.y - 1, w: 1, h: 2 }, true, "navigate");
        }
      }
    }
    // Vorschau des Auswahlrahmens: was er beim Loslassen wählt
    if (rubber.current) {
      g.strokeStyle = ACCENT; g.lineWidth = 1;
      for (const a of rubberHits.current) {
        const h = scene.byAddress.get(a);
        if (!h) continue;
        const s = toScreen(h.bounds);
        g.strokeRect(Math.round(s.x) + 0.5, Math.round(s.y) + 0.5, Math.round(s.w), Math.round(s.h));
      }
    }
    const hv = hover.current;
    if (hv && hv.address !== selected && !rubber.current) {
      const s = toScreen(hv.bounds);
      g.strokeStyle = ACCENT; g.lineWidth = 1.5;
      g.strokeRect(Math.round(s.x) + 0.5, Math.round(s.y) + 0.5, Math.round(s.w), Math.round(s.h));
    }
    // Zeile der Ebenenliste unter dem Zeiger: gleicher Umriss wie beim Überfahren auf der Fläche
    const lh = listHover.current && listHover.current !== selected && listHover.current !== hv?.address ? scene.byAddress.get(listHover.current) : undefined;
    if (lh) {
      const s = toScreen(lh.bounds);
      g.strokeStyle = ACCENT; g.lineWidth = 1.5;
      g.strokeRect(Math.round(s.x) + 0.5, Math.round(s.y) + 0.5, Math.round(s.w), Math.round(s.h));
    }
    const sel = selected ? scene.byAddress.get(selected) : undefined;
    // Abstandsmessung (⌥; im Entwickeln-Modus schon beim Überfahren wie in Figma Dev Mode): rote Linien mit Maßen in Designeinheiten
    if ((alt.current || (measureHoverRef.current && hv && hv.address !== sel?.address)) && sel) {
      const target = hv && hv.address !== sel.address ? hv.bounds : scene.byAddress.get(sel.topAddress)?.bounds;
      if (target && target !== sel.bounds) {
        const t = toScreen(target);
        g.setLineDash([3, 3]); g.strokeStyle = MEASURE; g.lineWidth = 1;
        g.strokeRect(Math.round(t.x) + 0.5, Math.round(t.y) + 0.5, Math.round(t.w), Math.round(t.h));
        g.setLineDash([]);
        drawMeasures(g, v, measure(sel.bounds, target), MEASURE);
      }
    }
    for (const a of selection ?? []) {
      const o = a !== selected ? scene.byAddress.get(a) : undefined;
      if (!o) continue;
      const s = toScreen(o.bounds);
      g.strokeStyle = ACCENT; g.lineWidth = 1.5;
      g.strokeRect(Math.round(s.x) + 0.5, Math.round(s.y) + 0.5, Math.round(s.w), Math.round(s.h));
    }
    // Smart Guides
    if (guides.current.length) {
      g.strokeStyle = MEASURE; g.lineWidth = 1;
      g.beginPath();
      for (const gd of guides.current) {
        const p = Math.round(((gd.axis === "x" ? gd.pos - v.x : gd.pos - v.y)) * v.zoom) + 0.5;
        const a = ((gd.axis === "x" ? gd.from - v.y : gd.from - v.x)) * v.zoom, b = ((gd.axis === "x" ? gd.to - v.y : gd.to - v.x)) * v.zoom;
        if (gd.axis === "x") { g.moveTo(p, a); g.lineTo(p, b); } else { g.moveTo(a, p); g.lineTo(b, p); }
        // Abstandsmarke: Endstriche quer zur Linie
        if (gd.gap !== undefined) for (const q of [a, b]) { if (gd.axis === "x") { g.moveTo(p - 4, q); g.lineTo(p + 4, q); } else { g.moveTo(q, p - 4); g.lineTo(q, p + 4); } }
      }
      g.stroke();
      g.font = "600 10px Inter, system-ui, sans-serif";
      for (const gd of guides.current) {
        if (gd.gap === undefined) continue;
        const label = String(gd.gap);
        const tw = g.measureText(label).width + 8;
        const p = (gd.axis === "x" ? gd.pos - v.x : gd.pos - v.y) * v.zoom;
        const m = (((gd.from + gd.to) / 2) - (gd.axis === "x" ? v.y : v.x)) * v.zoom;
        const lx = gd.axis === "x" ? p + 6 : m - tw / 2, ly = gd.axis === "x" ? m - 8 : p + 6;
        g.fillStyle = MEASURE; g.beginPath(); g.roundRect(lx, ly, tw, 16, 3); g.fill();
        g.fillStyle = "white"; g.fillText(label, lx + 4, ly + 11.5);
      }
    }
    // Bleistift: Freihandlinie während des Zeichnens
    if (pencil.current && pencil.current.length > 1) {
      g.strokeStyle = ACCENT; g.lineWidth = 1.5; g.lineJoin = "round"; g.lineCap = "round";
      g.beginPath();
      pencil.current.forEach((q, i) => { const sx = (q.x - v.x) * v.zoom, sy = (q.y - v.y) * v.zoom; if (i) g.lineTo(sx, sy); else g.moveTo(sx, sy); });
      g.stroke();
    }
    // Punktbearbeitung: Pfad, Anker, Griffe des gewählten Ankers
    if (vectorEdit) {
      const vp = vdrag.current?.path ?? vectorEdit.path;
      const W = vdrag.current?.world ?? vectorEdit.world;
      const sc = (q: { x: number; y: number }) => ({ x: (W[0] * q.x + W[2] * q.y + W[4] - v.x) * v.zoom, y: (W[1] * q.x + W[3] * q.y + W[5] - v.y) * v.zoom });
      const scr = mapVector(vp, sc);
      g.strokeStyle = ACCENT; g.lineWidth = 1.5;
      g.stroke(new Path2D(vectorToSvg(scr)));
      const si = vsel.current, subs = subpathsOf(scr), sel = subs[vsub.current] ?? subs[0]!;
      const showHandles = (i: number) => {
        const a = sel.anchors[i];
        if (!a) return;
        for (const hnd of [a.in, a.out]) {
          if (!hnd) continue;
          g.strokeStyle = ACCENT; g.lineWidth = 1;
          g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(hnd.x, hnd.y); g.stroke();
          g.fillStyle = "white"; g.beginPath(); g.arc(hnd.x, hnd.y, 3.5, 0, Math.PI * 2); g.fill(); g.stroke();
        }
      };
      if (si !== null) { showHandles(si); showHandles(si - 1); showHandles(si + 1); }
      const chosen = new Set(vmulti.current.map((q) => `${q.sub}:${q.i}`));
      subs.forEach((s, k) => s.anchors.forEach((a, i) => {
        g.fillStyle = chosen.has(`${k}:${i}`) || (i === si && k === vsub.current) ? ACCENT : "white"; g.strokeStyle = ACCENT; g.lineWidth = 1.5;
        g.fillRect(a.x - 3.5, a.y - 3.5, 7, 7); g.strokeRect(a.x - 3.5, a.y - 3.5, 7, 7);
      }));
      // Auswahlrahmen für Punkte
      const vr = vrubber.current?.rect;
      if (vr) {
        const x0 = (vr.x - v.x) * v.zoom, y0 = (vr.y - v.y) * v.zoom;
        g.fillStyle = "rgba(91,91,214,0.08)"; g.fillRect(x0, y0, vr.w * v.zoom, vr.h * v.zoom);
        g.strokeStyle = ACCENT; g.lineWidth = 1; g.strokeRect(Math.round(x0) + 0.5, Math.round(y0) + 0.5, Math.round(vr.w * v.zoom), Math.round(vr.h * v.zoom));
      }
    }
    // Verlaufsgriffe: Achse mit Farbstopps, gestrichelte Breite, Griffe als Kreise
    if (gradientEdit) {
      const W = gradientEdit.world;
      const hs = gdrag.current?.handles ?? gradientHandles(gradientEdit.type, gradientEdit.transform, gradientEdit.size);
      const [A, B, C] = hs.map((q) => ({ x: (W[0] * q.x + W[2] * q.y + W[4] - v.x) * v.zoom, y: (W[1] * q.x + W[3] * q.y + W[5] - v.y) * v.zoom }));
      g.lineWidth = 1.5;
      for (const [col, wd] of [["rgba(0,0,0,.45)", 3], ["white", 1.5]] as const) {
        g.strokeStyle = col; g.lineWidth = wd; g.setLineDash([]);
        g.beginPath(); g.moveTo(A!.x, A!.y); g.lineTo(B!.x, B!.y); g.stroke();
        g.setLineDash([4, 3]); g.beginPath(); g.moveTo(A!.x, A!.y); g.lineTo(C!.x, C!.y); g.stroke();
      }
      g.setLineDash([]);
      const css = (c: Color) => `rgba(${Math.round(c.r * 255)},${Math.round(c.g * 255)},${Math.round(c.b * 255)},${c.a})`;
      for (const st of gradientEdit.stops) {
        const x = A!.x + (B!.x - A!.x) * st.position, y = A!.y + (B!.y - A!.y) * st.position;
        g.fillStyle = "white"; g.strokeStyle = "rgba(0,0,0,.35)"; g.lineWidth = 1;
        g.fillRect(x - 6, y - 6, 12, 12); g.strokeRect(x - 6.5, y - 6.5, 13, 13);
        g.fillStyle = css(st.color); g.fillRect(x - 4, y - 4, 8, 8);
      }
      [A, B, C].forEach((q, i) => {
        g.fillStyle = gdrag.current?.which === i ? ACCENT : "white"; g.strokeStyle = ACCENT; g.lineWidth = 1.5;
        g.beginPath(); g.arc(q!.x, q!.y, i === 2 ? 4 : 5, 0, Math.PI * 2); g.fill(); g.stroke();
      });
    }
    // Zuschneiden: ganzes Bild gestrichelt, Ecken als Griffe
    if (cropEdit) {
      const W = cropEdit.world;
      const r = cdrag.current?.rect ?? cropEdit.rect;
      const pts = cropCorners(r).map((q) => ({ x: (W[0] * q.x + W[2] * q.y + W[4] - v.x) * v.zoom, y: (W[1] * q.x + W[3] * q.y + W[5] - v.y) * v.zoom }));
      for (const [col, wd] of [["rgba(0,0,0,.45)", 3], ["white", 1.5]] as const) {
        g.strokeStyle = col; g.lineWidth = wd; g.setLineDash([5, 4]);
        g.beginPath(); pts.forEach((q, i) => (i ? g.lineTo(q.x, q.y) : g.moveTo(q.x, q.y))); g.closePath(); g.stroke();
      }
      g.setLineDash([]);
      pts.forEach((q, i) => {
        g.fillStyle = cdrag.current?.handle === i ? ACCENT : "white"; g.strokeStyle = ACCENT; g.lineWidth = 1.5;
        g.fillRect(Math.round(q.x) - 4.5, Math.round(q.y) - 4.5, 9, 9); g.strokeRect(Math.round(q.x) - 4.5, Math.round(q.y) - 4.5, 9, 9);
      });
    }
    // Bogengriffe der Ellipse
    if (arcEdit && !cropEdit && !gradientEdit && !vectorEdit) {
      const W = arcEdit.world;
      const hs = arcHandles(arcEdit.size, adrag.current?.arc ?? arcEdit.arc);
      const scr = (q: { x: number; y: number }) => ({ x: (W[0] * q.x + W[2] * q.y + W[4] - v.x) * v.zoom, y: (W[1] * q.x + W[3] * q.y + W[5] - v.y) * v.zoom });
      for (const [k, q] of [["inner", hs.inner], ["start", hs.start], ["end", hs.end]] as const) {
        if (!q) continue;
        const s = scr(q);
        g.fillStyle = adrag.current?.handle === k ? ACCENT : "white"; g.strokeStyle = ACCENT; g.lineWidth = 1.5;
        g.beginPath(); g.arc(s.x, s.y, k === "inner" ? 3.5 : 4.5, 0, Math.PI * 2); g.fill(); g.stroke();
      }
    }
    // Text auf Pfad: Vorschau für das Textwerkzeug, Pfad und Startpunkt des gewählten Texts
    if (textPathHover.current || (textPathEdit && !vectorEdit)) drawTextPathOverlay(g, v, ACCENT, textPathHover.current, vectorEdit ? undefined : textPathEdit, tpdrag.current);
    // Radiusgriffe innen an den Ecken, beim Ziehen mit Maß „Radius n“
    if (radiusVisible()) {
      const re = radiusEdit!, W = re.world, rd = radrag.current;
      const radius = rd ? rd.radius : re.radius;
      const scale = Math.hypot(W[0], W[1]) * v.zoom;
      const pts = radiusHandlePoints(re.size, radiiOf(radius), scale);
      const scr = (q: { x: number; y: number }) => ({ x: (W[0] * q.x + W[2] * q.y + W[4] - v.x) * v.zoom, y: (W[1] * q.x + W[3] * q.y + W[5] - v.y) * v.zoom });
      pts.forEach((q, i) => {
        const p = scr(q), hot = rd ? rd.corner === i || !rd.single : radiusHover.current === i;
        g.fillStyle = hot ? ACCENT : "white"; g.strokeStyle = ACCENT; g.lineWidth = 1.5;
        g.beginPath(); g.arc(p.x, p.y, 3.5, 0, Math.PI * 2); g.fill(); g.stroke();
      });
      if (rd) {
        const p = scr(pts[rd.corner]!), label = `Radius ${radiiOf(radius)[rd.corner]}`;
        g.font = "600 11px Inter, system-ui, sans-serif";
        const tw = g.measureText(label).width + 10;
        g.fillStyle = ACCENT; g.beginPath(); g.roundRect(p.x - tw / 2, p.y + 10, tw, 18, 3); g.fill();
        g.fillStyle = "white"; g.textAlign = "center"; g.fillText(label, p.x, p.y + 23); g.textAlign = "start";
      }
    }
    // Abstandsgriffe der intelligenten Auswahl (nicht während anderer Bearbeitungen oder beim Verschieben)
    const sd = sdrag.current;
    if (spacingEdit && !arcEdit && !cropEdit && !gradientEdit && !vectorEdit && !moving.current?.started && !resizing.current?.started) {
      for (const hd of spacingEdit.handles) {
        const sx = (hd.x - v.x) * v.zoom, sy = (hd.y - v.y) * v.zoom;
        const active = sd?.axis === hd.axis, hot = active || spacingHover.current === hd;
        const long = Math.max(10, Math.min(18, hd.len * v.zoom * 0.5));
        g.fillStyle = SPACING;
        if (hot) { g.globalAlpha = 0.14; g.fillRect(hd.axis === "x" ? sx - spacingEdit.gap.x * v.zoom / 2 : sx - hd.len * v.zoom / 2, hd.axis === "y" ? sy - spacingEdit.gap.y * v.zoom / 2 : sy - hd.len * v.zoom / 2, hd.axis === "x" ? spacingEdit.gap.x * v.zoom : hd.len * v.zoom, hd.axis === "y" ? spacingEdit.gap.y * v.zoom : hd.len * v.zoom); g.globalAlpha = 1; }
        g.beginPath();
        if (hd.axis === "x") g.roundRect(sx - 2, sy - long / 2, 4, long, 2); else g.roundRect(sx - long / 2, sy - 2, long, 4, 2);
        g.fill();
      }
      const lab = sd ? spacingEdit.handles.find((x) => x.axis === sd.axis) : spacingHover.current;
      if (lab) {
        g.font = "600 11px Inter, system-ui, sans-serif";
        const label = String(Math.round(sd ? sd.gap : lab.axis === "x" ? spacingEdit.gap.x : spacingEdit.gap.y));
        const anchor = sd ? sd.at : lab;
        const sx = (anchor.x - v.x) * v.zoom, sy = (anchor.y - v.y) * v.zoom;
        const tw = g.measureText(label).width + 8;
        g.fillStyle = SPACING; g.beginPath(); g.roundRect(sx - tw / 2, sy + 12, tw, 16, 3); g.fill();
        g.fillStyle = "white"; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(label, sx, sy + 20); g.textAlign = "start"; g.textBaseline = "alphabetic";
      }
      // Mittelpunkte zum Umsortieren; beim Ziehen Zielplatz markiert, gezogener Punkt am Zeiger
      if (onReorder && !sd) {
        const rd = rdrag.current;
        spacingEdit.slots.forEach((sl, k) => {
          if (rd && k === rd.from) return;
          const sx = (sl.x - v.x) * v.zoom, sy = (sl.y - v.y) * v.zoom, hot = reorderHover.current === k;
          g.fillStyle = "white"; g.strokeStyle = SPACING; g.lineWidth = 2;
          g.beginPath(); g.arc(sx, sy, hot ? 5 : 4, 0, Math.PI * 2); g.fill(); g.stroke();
        });
        if (rd) {
          const o = spacingEdit.slots[rd.from]!, t = rd.start0 ?? o;
          const sx = (t.x + rd.offset.x - v.x) * v.zoom, sy = (t.y + rd.offset.y - v.y) * v.zoom;
          g.fillStyle = SPACING; g.beginPath(); g.arc(sx, sy, 5, 0, Math.PI * 2); g.fill();
        }
      }
    }
    // Auto Layout: Innenabstände und Abstände als rosa Flächen, Griffstege, Maß beim Überfahren und Ziehen
    const ald = aldrag.current;
    if (alEdit && onAlEdit && !arcEdit && !cropEdit && !gradientEdit && !vectorEdit && !spacingEdit && !moving.current?.started && !resizing.current?.started) {
      const W = alEdit.world;
      const scr = (q: { x: number; y: number }) => ({ x: (W[0] * q.x + W[2] * q.y + W[4] - v.x) * v.zoom, y: (W[1] * q.x + W[3] * q.y + W[5] - v.y) * v.zoom });
      const hotH = ald?.handle ?? alHover.current?.handle;
      const poly = (r: { x: number; y: number; w: number; h: number }) => {
        const c = [scr({ x: r.x, y: r.y }), scr({ x: r.x + r.w, y: r.y }), scr({ x: r.x + r.w, y: r.y + r.h }), scr({ x: r.x, y: r.y + r.h })];
        g.beginPath(); g.moveTo(c[0]!.x, c[0]!.y); for (const q of c.slice(1)) g.lineTo(q.x, q.y); g.closePath();
      };
      const sc = Math.hypot(W[0], W[1]) * v.zoom;
      for (const hd of alEdit.handles) {
        const hot = sameHandle(hd, hotH);
        if (hd.rect.w > 0 && hd.rect.h > 0) { g.fillStyle = SPACING; g.globalAlpha = hot ? 0.24 : 0.08; poly(hd.rect); g.fill(); g.globalAlpha = 1; }
        // Steg quer zur Ziehachse, mittig in der Fläche (nur wenn der Rahmen groß genug zu sehen ist)
        const b = handleBar(hd, alEdit.al), span = barSpan(hd, alEdit.al) * sc;
        if (span < MIN_BAR_SPAN && !hot) continue;
        const c = scr(b), long = Math.max(8, Math.min(16, span * 0.4));
        const ang = Math.atan2(W[1], W[0]);
        g.save(); g.translate(c.x, c.y); g.rotate(ang);
        g.fillStyle = SPACING; g.beginPath();
        if (b.axis === "x") g.roundRect(-2, -long / 2, 4, long, 2); else g.roundRect(-long / 2, -2, long, 4, 2);
        g.fill(); g.restore();
      }
      if (hotH) {
        const hd = alEdit.handles.find((x) => sameHandle(x, hotH)) ?? hotH;
        const label = handleLabel(hd, alEdit.al, ald?.patch);
        const c = scr(handleBar(hd, alEdit.al));
        g.font = "600 11px Inter, system-ui, sans-serif";
        const tw = g.measureText(label).width + 8;
        g.fillStyle = SPACING; g.beginPath(); g.roundRect(c.x - tw / 2, c.y + 10, tw, 16, 3); g.fill();
        g.fillStyle = "white"; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(label, c.x, c.y + 18); g.textAlign = "start"; g.textBaseline = "alphabetic";
      }
    }
    // Einfügestrich beim Ziehen ins Auto Layout
    if (dropLine) {
      const a = { x: (dropLine.a.x - v.x) * v.zoom, y: (dropLine.a.y - v.y) * v.zoom }, b = { x: (dropLine.b.x - v.x) * v.zoom, y: (dropLine.b.y - v.y) * v.zoom };
      g.strokeStyle = ACCENT; g.lineWidth = 2; g.lineCap = "round";
      g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke(); g.lineCap = "butt";
    }
    // Hilfslinien der Seite (beim Ziehen die gezogene an ihrer neuen Stelle)
    const gd = guideDrag.current;
    const shownGuides = (pageGuides ?? []).map((q, i) => (gd && gd.index === i ? { ...q, pos: gd.pos } : q)).concat(gd && gd.index < 0 ? [{ axis: gd.axis, pos: gd.pos }] : []);
    if (shownGuides.length) {
      g.strokeStyle = MEASURE; g.lineWidth = 1;
      g.beginPath();
      for (const q of shownGuides) {
        const p = Math.round((q.pos - (q.axis === "x" ? v.x : v.y)) * v.zoom) + 0.5;
        if (q.axis === "x") { g.moveTo(p, 0); g.lineTo(p, h); } else { g.moveTo(0, p); g.lineTo(w, p); }
      }
      g.stroke();
      if (gd) {
        g.font = "600 11px Inter, system-ui, sans-serif";
        const label = String(Math.round(gd.pos));
        const sp = (gd.pos - (gd.axis === "x" ? v.x : v.y)) * v.zoom;
        const tw = g.measureText(label).width + 8;
        const lx = gd.axis === "x" ? sp + 4 : RULER + 4, ly = gd.axis === "x" ? RULER + 4 : sp - 20;
        g.fillStyle = MEASURE; g.beginPath(); g.roundRect(lx, ly, tw, 16, 3); g.fill();
        g.fillStyle = "white"; g.fillText(label, lx + 4, ly + 12);
      }
    }
    // Lineale: Beschriftung in Seitenkoordinaten, Auswahl als Band
    if (rulers) {
      const dark = isDark();
      const bg = getComputedStyle(c).getPropertyValue("--colorNeutralBackground2").trim() || (dark ? "#2b2b2b" : "#f5f5f5");
      const fg = getComputedStyle(c).getPropertyValue("--colorNeutralForeground3").trim() || "#888";
      g.fillStyle = bg; g.fillRect(0, 0, w, RULER); g.fillRect(0, 0, RULER, h);
      const sb = sel ? toScreen(sel.bounds) : undefined;
      if (sb) { g.fillStyle = "rgba(91, 91, 214, 0.22)"; g.fillRect(sb.x, 0, sb.w, RULER); g.fillRect(0, sb.y, RULER, sb.h); }
      const step = rulerStep(v.zoom);
      g.strokeStyle = fg; g.fillStyle = fg; g.lineWidth = 1; g.font = "10px Inter, system-ui, sans-serif";
      g.beginPath();
      for (let x = Math.floor(v.x / step) * step; (x - v.x) * v.zoom < w; x += step) {
        const sx = Math.round((x - v.x) * v.zoom) + 0.5;
        if (sx < RULER) continue;
        g.moveTo(sx, RULER - 6); g.lineTo(sx, RULER);
        g.fillText(String(Math.round(x * 100) / 100), sx + 3, 11);
        const half = Math.round((x + step / 2 - v.x) * v.zoom) + 0.5; g.moveTo(half, RULER - 3); g.lineTo(half, RULER);
      }
      for (let y = Math.floor(v.y / step) * step; (y - v.y) * v.zoom < h; y += step) {
        const sy = Math.round((y - v.y) * v.zoom) + 0.5;
        if (sy < RULER) continue;
        g.moveTo(RULER - 6, sy); g.lineTo(RULER, sy);
        g.save(); g.translate(11, sy - 3); g.rotate(-Math.PI / 2); g.fillText(String(Math.round(y * 100) / 100), 0, 0); g.restore();
        const half = Math.round((y + step / 2 - v.y) * v.zoom) + 0.5; g.moveTo(RULER - 3, half); g.lineTo(RULER, half);
      }
      g.stroke();
      g.strokeStyle = getComputedStyle(c).getPropertyValue("--colorNeutralStroke2").trim() || "#ddd";
      g.beginPath(); g.moveTo(0, RULER + 0.5); g.lineTo(w, RULER + 0.5); g.moveTo(RULER + 0.5, 0); g.lineTo(RULER + 0.5, h); g.stroke();
      g.fillStyle = bg; g.fillRect(0, 0, RULER, RULER);
    }
    // Stift: bisheriger Pfad, Gummiband zum Zeiger, Ankerpunkte
    const pp = pen.current;
    if (pp && pp.anchors.length) {
      const sc = (q: { x: number; y: number }) => ({ x: (q.x - v.x) * v.zoom, y: (q.y - v.y) * v.zoom });
      const scr = pp.anchors.map((a) => ({ ...sc(a), ...(a.in ? { in: sc(a.in) } : {}), ...(a.out ? { out: sc(a.out) } : {}) }));
      g.strokeStyle = ACCENT; g.lineWidth = 1.5;
      g.stroke(new Path2D(vectorToSvg({ anchors: pp.cursor && !pp.dragging ? [...scr, sc(pp.cursor)] : scr, closed: false })));
      const last = scr[scr.length - 1]!;
      g.lineWidth = 1;
      for (const h of [last.in, last.out]) {
        if (!h) continue;
        g.beginPath(); g.moveTo(last.x, last.y); g.lineTo(h.x, h.y); g.stroke();
        g.beginPath(); g.arc(h.x, h.y, 3, 0, Math.PI * 2); g.fillStyle = "white"; g.fill(); g.stroke();
      }
      scr.forEach((a, i) => {
        const hot = i === 0 && pp.closeHover;
        g.fillStyle = hot ? ACCENT : "white"; g.strokeStyle = ACCENT;
        g.fillRect(Math.round(a.x) - 3.5, Math.round(a.y) - 3.5, 7, 7); g.strokeRect(Math.round(a.x) - 3.5, Math.round(a.y) - 3.5, 7, 7);
      });
    }
    const ln = creating.current && isLineTool(creating.current.tool) ? creating.current : undefined;
    if (ln?.end) {
      const a = toScreen({ x: ln.x, y: ln.y, w: 0, h: 0 }), b = toScreen({ x: ln.end.x, y: ln.end.y, w: 0, h: 0 });
      g.strokeStyle = ACCENT; g.lineWidth = 1.5;
      g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke();
      const label = `${Math.round(Math.hypot(ln.end.x - ln.x, ln.end.y - ln.y))} · ${Math.round((Math.atan2(ln.end.y - ln.y, ln.end.x - ln.x) * -180) / Math.PI)}°`;
      g.font = "600 11px Inter, system-ui, sans-serif";
      const tw = g.measureText(label).width + 10;
      g.fillStyle = ACCENT; g.beginPath(); g.roundRect(b.x + 8, b.y + 8, tw, 18, 3); g.fill();
      g.fillStyle = "white"; g.fillText(label, b.x + 13, b.y + 21);
    }
    const box = rubber.current ?? (ln ? undefined : creating.current?.rect);
    if (box) {
      const s = toScreen(box);
      g.fillStyle = "rgba(91,91,214,0.08)"; g.fillRect(s.x, s.y, s.w, s.h);
      g.strokeStyle = ACCENT; g.lineWidth = 1;
      g.strokeRect(Math.round(s.x) + 0.5, Math.round(s.y) + 0.5, Math.round(s.w), Math.round(s.h));
      if (creating.current) {
        const label = `${Math.round(box.w)} × ${Math.round(box.h)}`;
        g.font = "600 11px Inter, system-ui, sans-serif";
        const tw = g.measureText(label).width + 10;
        g.fillStyle = ACCENT; g.beginPath(); g.roundRect(s.x + s.w / 2 - tw / 2, s.y + s.h + 6, tw, 18, 3); g.fill();
        g.fillStyle = "white"; g.fillText(label, s.x + s.w / 2 - tw / 2 + 5, s.y + s.h + 19);
      }
    }
    if (sel) {
      const s = toScreen(sel.bounds);
      g.strokeStyle = ACCENT; g.lineWidth = 2;
      // Umriss in Knotenrichtung (auch gedreht)
      const cs = cornerPoints(sel).map((c) => ({ x: Math.round((c.x - v.x) * v.zoom) + 0.5, y: Math.round((c.y - v.y) * v.zoom) + 0.5 }));
      g.beginPath(); cs.forEach((c, i) => (i ? g.lineTo(c.x, c.y) : g.moveTo(c.x, c.y))); g.closePath(); g.stroke();
      // Griffe zum Skalieren (in Knotenrichtung, auch bei gedrehten Ebenen)
      for (const hp of editable && (selection?.length ?? 1) <= 1 ? handlePoints(sel) : []) {
        const x = (hp.x - v.x) * v.zoom, y = (hp.y - v.y) * v.zoom;
        g.fillStyle = "white"; g.strokeStyle = ACCENT; g.lineWidth = 1;
        g.fillRect(Math.round(x) - 3.5, Math.round(y) - 3.5, 7, 7);
        g.strokeRect(Math.round(x) - 3.5, Math.round(y) - 3.5, 7, 7);
      }
      // Griff für Prototyp-Verbindungen (rechts mittig)
      const lh = onLink && (selection?.length ?? 1) <= 1 ? linkHandle(s) : undefined;
      if (lh) {
        g.fillStyle = "white"; g.strokeStyle = LINK; g.lineWidth = 2;
        g.beginPath(); g.arc(lh.x, lh.y, 6, 0, Math.PI * 2); g.fill(); g.stroke();
        g.strokeStyle = LINK; g.lineWidth = 1.5;
        g.beginPath(); g.moveTo(lh.x - 3, lh.y); g.lineTo(lh.x + 3, lh.y); g.moveTo(lh.x, lh.y - 3); g.lineTo(lh.x, lh.y + 3); g.stroke();
      }
      // Maßangabe (bei Mehrfachauswahl steht sie am gemeinsamen Rahmen)
      const label = (selection?.length ?? 1) > 1 ? "" : rotating.current ? `${rotationOf(sel.node.transform)}°` : prefs.dimensions ? sizeBadge(sel.node, sel.parent) : "";
      g.font = "600 11px Inter, system-ui, sans-serif";
      const tw = g.measureText(label).width + 10;
      const lx = s.x + s.w / 2 - tw / 2, ly = s.y + s.h + 6;
      if (label) {
        g.fillStyle = ACCENT;
        g.beginPath(); g.roundRect(lx, ly, tw, 18, 3); g.fill();
        g.fillStyle = "white"; g.fillText(label, lx + 5, ly + 13);
      }
    }
    // Mehrfachauswahl: gemeinsamer Rahmen mit Griffen und Maß
    const gh = groupHit();
    if (gh) {
      const s = toScreen(gh.bounds);
      g.strokeStyle = ACCENT; g.lineWidth = 1;
      g.strokeRect(Math.round(s.x) + 0.5, Math.round(s.y) + 0.5, Math.round(s.w), Math.round(s.h));
      for (const hp of handlePoints(gh)) {
        const x = (hp.x - v.x) * v.zoom, y = (hp.y - v.y) * v.zoom;
        g.fillStyle = "white"; g.strokeStyle = ACCENT; g.lineWidth = 1;
        g.fillRect(Math.round(x) - 3.5, Math.round(y) - 3.5, 7, 7);
        g.strokeRect(Math.round(x) - 3.5, Math.round(y) - 3.5, 7, 7);
      }
      const label = `${Math.round(gh.bounds.w * 100) / 100} × ${Math.round(gh.bounds.h * 100) / 100}`;
      g.font = "600 11px Inter, system-ui, sans-serif";
      const tw = g.measureText(label).width + 10;
      const lx = s.x + s.w / 2 - tw / 2, ly = s.y + s.h + 6;
      if (prefs.dimensions) {
        g.fillStyle = ACCENT; g.beginPath(); g.roundRect(lx, ly, tw, 18, 3); g.fill();
        g.fillStyle = "white"; g.fillText(label, lx + 5, ly + 13);
      }
    }
  }, [scene, selected, selection, markers, frameStatus, editable, layoutGrids, links, onLink, flows, rulers, pixelGrid, pageGuides, vectorEdit, gradientEdit, cropEdit, arcEdit, textPathEdit, radiusEdit, spacingEdit, alEdit, dropLine, prefs.dimensions]);

  const draw = useCallback(() => {
    frame.current = 0;
    const t0 = performance.now();
    const s = surface.current;
    if (!s) return;
    const canvas = s.getCanvas();
    const { w, h, dpr } = size.current;
    const v = view.current;
    const bg = ck.Color4f(background.r, background.g, background.b, 1);
    const vx0 = v.x, vy0 = v.y, vx1 = v.x + w / v.zoom, vy1 = v.y + h / v.zoom;
    const drawPictures = (c: typeof canvas, x0 = vx0, y0 = vy0, x1 = vx1, y1 = vy1) => {
      for (const p of scene.pictures) {
        const b = p.bounds;
        if (b.x > x1 || b.y > y1 || b.x + b.w < x0 || b.y + b.h < y0) continue; // außerhalb des Sichtbereichs
        if (p.clip) {
          c.save();
          c.clipRect(ck.XYWHRect(p.clip.x, p.clip.y, p.clip.w, p.clip.h), ck.ClipOp.Intersect, true);
          c.drawPicture(p.picture);
          c.restore();
        } else c.drawPicture(p.picture);
      }
    };
    canvas.save();
    canvas.clear(bg);
    canvas.scale(dpr * v.zoom, dpr * v.zoom);
    canvas.translate(-v.x, -v.y);
    // Pixelvorschau: erst grob rastern, dann ohne Glättung vergrößern
    const plan = previewPlan(pixelPreview, v, size.current);
    const off = plan && (s.makeSurface({ ...s.imageInfo(), width: plan.pw, height: plan.ph }) ?? ck.MakeSurface(plan.pw, plan.ph));
    const previewed = !!(plan && off);
    if (plan && off) {
      const oc = off.getCanvas();
      oc.clear(bg);
      oc.scale(plan.scale, plan.scale);
      oc.translate(-plan.ox, -plan.oy);
      drawPictures(oc);
      const img = off.makeImageSnapshot();
      canvas.drawImageRectOptions(img, ck.XYWHRect(0, 0, plan.pw, plan.ph), ck.XYWHRect(plan.ox, plan.oy, plan.pw / plan.scale, plan.ph / plan.scale), ck.FilterMode.Nearest, ck.MipmapMode.None, null);
      img.delete();
      off.delete();
    }
    // Große Seite unter 100 %: Frames aus dem schrittweise gefüllten Übersichtsraster statt alles direkt abzuspielen
    const fr = raster.current;
    const viewRect = { x: vx0, y: vy0, w: vx1 - vx0, h: vy1 - vy0 };
    const cached = !previewed && !!fr && RASTER_SWITCH !== "0" && v.zoom < 1 && wantsRaster(v.zoom, RASTER_SWITCH === "1" ? Infinity : fr.estimateMs(scene.pictures, viewRect));
    let stats: { pending: number; rastered: number; rasterMs: number; recording?: number; slowest?: object } | undefined;
    let compositeStats: "ganz" | number | undefined;
    let directCost = 0, t1 = 0;
    if (cached) {
      const res = fr.frame(scene.pictures, viewRect, rasterScale(v.zoom * dpr), { complete: completeDraw.current, ...(DETAIL_SWITCH !== "0" ? { detail: (p, sc) => detailOf(scene, p.top, sc) } : {}) });
      stats = res;
      const paint = new ck.Paint();
      const light = background.r * 0.3 + background.g * 0.59 + background.b * 0.11 > 0.5;
      paint.setColor(light ? ck.Color4f(0, 0, 0, 0.06) : ck.Color4f(1, 1, 1, 0.08));
      const drawOne = (c: typeof canvas, d: RasterDraw<Image>) => {
        const clip = d.clip, except = d.kind === "image" ? d.except : undefined;
        if (clip || except) {
          c.save();
          if (clip) c.clipRect(ck.XYWHRect(clip.x, clip.y, clip.w, clip.h), ck.ClipOp.Intersect, true);
          for (const r of except ?? []) c.clipRect(ck.XYWHRect(r.x, r.y, r.w, r.h), ck.ClipOp.Difference, false);
        }
        if (d.kind === "image") c.drawImageRectOptions(d.img, ck.XYWHRect(d.src.x, d.src.y, d.src.w, d.src.h), ck.XYWHRect(d.dst.x, d.dst.y, d.dst.w, d.dst.h), ck.FilterMode.Linear, ck.MipmapMode.None, null);
        else c.drawRect(ck.XYWHRect(d.rect.x, d.rect.y, d.rect.w, d.rect.h), paint);
        if (clip || except) c.restore();
      };
      const pw = Math.round(w * dpr), ph = Math.round(h * dpr);
      let comp = composite.current;
      if (res.draws.length >= COMPOSITE_MIN_DRAWS && COMPOSITE_SWITCH !== "0") {
        if (comp && (comp.surface.width() !== pw || comp.surface.height() !== ph)) { comp.surface.delete(); comp = composite.current = null; }
        if (!comp) {
          const sf = s.makeSurface({ ...s.imageInfo(), width: pw, height: ph });
          comp = composite.current = sf ? { surface: sf, ids: imageIds<Image>() } : null;
        }
      } else if (comp && res.draws.length < COMPOSITE_MIN_DRAWS / 2) {
        // deutlich unter der Schwelle: Gesamtbild-Oberfläche (bis ≈ 20 MB GPU-Speicher) freigeben statt sie zu halten;
        // knapp darunter bleibt sie, sonst würde sie beim Zoomen um die Schwelle ständig neu angelegt (Review-Korrekturen)
        comp.surface.delete();
        comp = composite.current = null;
      } else if (comp) comp.key = undefined;
      if (comp && res.draws.length >= COMPOSITE_MIN_DRAWS && COMPOSITE_SWITCH !== "0") {
        const key = `${vx0},${vy0},${v.zoom},${pw},${ph},${background.r},${background.g},${background.b}`;
        const regions = comp.key === key ? changedRegions(comp.draws, res.draws, comp.ids, viewRect) : "all";
        const cc = comp.surface.getCanvas();
        cc.save();
        cc.scale(dpr * v.zoom, dpr * v.zoom);
        cc.translate(-v.x, -v.y);
        if (regions === "all") {
          cc.clear(bg);
          for (const d of res.draws) drawOne(cc, d);
        } else {
          // je Bereich: auf ganze Gerätepixel erweitert (lineares Filtern reicht ≈ 1 px über den Rand), ohne Kantenglättung
          // geschnitten – innen dieselben Pixel wie beim vollständigen Zusammensetzen
          const px = 2 / (dpr * v.zoom);
          for (const r0 of regions) {
            const r = { x: r0.x - px, y: r0.y - px, w: r0.w + 2 * px, h: r0.h + 2 * px };
            cc.save();
            cc.clipRect(ck.XYWHRect(r.x, r.y, r.w, r.h), ck.ClipOp.Intersect, false);
            cc.clear(bg);
            for (const d of res.draws) if (overlaps(drawExtent(d), r)) drawOne(cc, d);
            cc.restore();
          }
        }
        cc.restore();
        comp.key = key;
        comp.draws = res.draws;
        const img = comp.surface.makeImageSnapshot();
        canvas.drawImageRectOptions(img, ck.XYWHRect(0, 0, pw, ph), ck.XYWHRect(vx0, vy0, pw / (dpr * v.zoom), ph / (dpr * v.zoom)), ck.FilterMode.Nearest, ck.MipmapMode.None, null);
        img.delete();
        compositeStats = regions === "all" ? "ganz" : regions.length;
      } else for (const d of res.draws) drawOne(canvas, d);
      paint.delete();
    } else if (!previewed) {
      // direktes Zeichnen (ab 100 % bzw. günstiger Sichtbereich): das Gesamtbild wird nicht gebraucht
      if (composite.current) { composite.current.surface.delete(); composite.current = null; }
      t1 = performance.now();
      if (fr) for (const p of scene.pictures) if (p.bounds.x <= vx1 && p.bounds.y <= vy1 && p.bounds.x + p.bounds.w >= vx0 && p.bounds.y + p.bounds.h >= vy0) directCost += fr.costOf(p.picture);
      drawPictures(canvas);
    }
    canvas.restore();
    s.flush();
    if (t1) {
      // direktes Zeichnen messen (Abspielen + Flush): lehrt die Schätzung, teure Sichtbereiche gehen dann aufs Raster
      const ms = performance.now() - t1;
      fr?.learn(directCost, ms);
    }
    drawOverlay();
    // Messwert für Leistungstests (ohne GPU-Synchronisation: Zeit für Aufzeichnung der Zeichenbefehle)
    const ms = performance.now() - t0;
    const win = window as unknown as { __moqliDrawMs?: number; __moqliDraw?: object; __moqliSlowDraws?: object[]; __moqliDetail?: object };
    win.__moqliDrawMs = ms;
    win.__moqliDraw = { ms, zoom: v.zoom, mode: cached ? "raster" : "direkt", pending: stats?.pending ?? 0, rastered: stats?.rastered ?? 0, rasterMs: stats?.rasterMs ?? 0, images: fr?.images ?? 0, slowest: stats?.slowest, ...(stats?.recording ? { recording: stats.recording } : {}), ...(compositeStats !== undefined ? { composite: compositeStats } : {}) };
    win.__moqliDetail = detailCounts;
    // langsame Bilder für die Ursachensuche (E2E „Leistung“): die letzten 20 über 50 ms
    if (ms > 50) { const l = (win.__moqliSlowDraws ??= []); l.push({ ...win.__moqliDraw, cost: directCost, at: Math.round(t0) }); l.splice(0, l.length - 20); }
    // fehlende Kacheln im nächsten Bild weiter rastern
    if (stats?.pending && !frame.current) frame.current = requestAnimationFrame(() => drawRef.current());
  }, [ck, scene, background, drawOverlay, pixelPreview]);

  // Immer die aktuelle Zeichenfunktion: ein bereits angemeldeter Frame darf keine alte (freigegebene) Szene zeichnen
  const drawRef = useRef(draw);
  drawRef.current = draw;
  const overlayRef = useRef(drawOverlay);
  overlayRef.current = drawOverlay;
  const requestDraw = useCallback(() => {
    if (!frame.current) frame.current = requestAnimationFrame(() => drawRef.current());
  }, []);
  useEffect(() => { requestDraw(); }, [draw, requestDraw]);

  // Rückruf über Ref, damit sich setView/fit nicht bei jedem Neuzeichnen des Elternteils ändern
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const viewChange = useRef(onViewChange);
  viewChange.current = onViewChange;
  const store = useRef(viewStore);
  store.current = viewStore;
  const setView = useCallback((v: View) => {
    view.current = v;
    viewChange.current?.(v);
    store.current?.set(v);
    requestDraw();
  }, [requestDraw]);

  const fit = useCallback((rect?: Rect) => {
    const { w, h } = size.current;
    // auf eine Auswahl höchstens 200 %: kleine Ebenen (Icons, Beschriftungen) bleiben im Zusammenhang sichtbar
    const v = fitView(rect ?? scene.bounds, w, h, !!rect);
    if (v) setView(v);
  }, [scene, setView]);

  /** ⇧2: gemeinsamer Rahmen der ganzen Auswahl, nicht nur der zuletzt gewählten Ebene */
  const fitSelection = useCallback((): boolean => {
    const addrs = selection?.length ? selection : selected ? [selected] : [];
    const box = union(addrs.flatMap((a) => { const h = scene.byAddress.get(a); return h ? [h.bounds] : []; }));
    if (box) fit(box);
    return !!box;
  }, [scene, selected, selection, fit]);

  const zoomAt = useCallback((factor: number, sx?: number, sy?: number) => {
    const v = view.current;
    const { w, h } = size.current;
    const px = sx ?? w / 2, py = sy ?? h / 2;
    const zoom = clampZoom(v.zoom * factor);
    const wx = v.x + px / v.zoom, wy = v.y + py / v.zoom;
    setView({ zoom, x: wx - px / zoom, y: wy - py / zoom });
  }, [setView]);

  useImperativeHandle(ref, () => ({
    vectorPoints: () => (vmulti.current.length ? [...vmulti.current] : vsel.current !== null ? [{ sub: vsub.current, i: vsel.current }] : []),
    setVectorPoints: (list) => { setVPoints(list); drawOverlay(); },
    fit,
    fitSelection,
    setZoom: (z) => zoomAt(z / view.current.zoom),
    centerOn: (x, y) => {
      const { w, h } = size.current;
      const v = view.current;
      setView({ ...v, x: x - w / 2 / v.zoom, y: y - h / 2 / v.zoom });
    },
    show: (r) => {
      const { w, h } = size.current;
      if (!w || !h || r.w <= 0 || r.h <= 0) return;
      const zoom = clampZoom(Math.min(w / r.w, h / r.h));
      setView({ zoom, x: r.x + r.w / 2 - w / 2 / zoom, y: r.y + r.h / 2 - h / 2 / zoom });
    },
    visible: () => {
      const { w, h } = size.current;
      const v = view.current;
      return w && h ? { x: v.x, y: v.y, w: w / v.zoom, h: h / v.zoom } : undefined;
    },
    snapshot: () => {
      const gl = glCanvas.current, ov = overlay.current;
      if (!gl || !ov || !gl.width || !gl.height) return undefined;
      // WebGL behält das Bild nur bis zum nächsten Frame: neu zeichnen (Übersichtsraster ohne Budget fertig) und sofort abgreifen
      completeDraw.current = true;
      try { drawRef.current(); } finally { completeDraw.current = false; }
      const c = document.createElement("canvas");
      c.width = gl.width; c.height = gl.height;
      const g = c.getContext("2d")!;
      g.drawImage(gl, 0, 0);
      g.drawImage(ov, 0, 0);
      return c.toDataURL("image/png");
    },
    highlight: (address) => {
      if (address === listHover.current) return;
      listHover.current = address;
      overlayRef.current();
    },
  }), [fit, zoomAt, setView]);

  // ---------- Größe und Oberfläche ----------
  const profileRef = useRef(colorProfile);
  profileRef.current = colorProfile;
  useEffect(() => { if (glCanvas.current && surface.current && applyCanvasProfile(glCanvas.current, colorProfile)) requestDraw(); }, [colorProfile, requestDraw]);
  useEffect(() => {
    const el = wrap.current!;
    const resize = () => {
      // nach dem Abbau (HMR, Seitenwechsel) kann der Beobachter noch einmal feuern
      if (!glCanvas.current || !overlay.current) return;
      const dpr = window.devicePixelRatio || 1;
      const w = el.clientWidth, h = el.clientHeight;
      size.current = { w, h, dpr };
      for (const c of [glCanvas.current!, overlay.current!]) {
        c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
        c.style.width = `${w}px`; c.style.height = `${h}px`;
      }
      composite.current?.surface.delete();
      composite.current = null;
      surface.current?.delete();
      // Rasterbilder gehören zur alten Oberfläche (GPU-Kontext): verwerfen, neue Oberfläche rastert sie schrittweise neu
      raster.current?.clear();
      const sf = surface.current = ck.MakeWebGLCanvasSurface(glCanvas.current!) ?? ck.MakeSWCanvasSurface(glCanvas.current!);
      raster.current = sf ? new FrameRaster(rasterBackend(ck, sf), { learned: raster.current?.learnedMsPerCost }) : null;
      applyCanvasProfile(glCanvas.current!, profileRef.current);
      requestDraw();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    resize();
    return () => { ro.disconnect(); raster.current?.clear(); raster.current = null; composite.current?.surface.delete(); composite.current = null; surface.current?.delete(); surface.current = null; };
  }, [ck, requestDraw]);

  // Neue Szene → alles zeigen (nur beim Szenenwechsel, nicht bei jeder neuen fit-Identität)
  const fitRef = useRef(fit);
  fitRef.current = fit;
  const fitOn = fitKey ?? scene;
  const restoreRef = useRef(restoreView);
  restoreRef.current = restoreView;
  // Wurde auf eine noch leere Seite eingepasst (z. B. gespeicherte Version leer, Inhalt kommt erst mit dem Live-Stand),
  // einmal nachziehen, sobald Inhalt da ist – solange niemand den Ausschnitt verändert hat
  const emptyFit = useRef<View | undefined>(undefined);
  useEffect(() => {
    emptyFit.current = undefined;
    const v = restoreRef.current?.();
    if (v) { setView(v); return; }
    fitRef.current();
    if (!scene.pictures.length) emptyFit.current = view.current;
  }, [fitOn]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!emptyFit.current || !scene.pictures.length) return;
    const untouched = view.current === emptyFit.current;
    emptyFit.current = undefined;
    if (untouched) fitRef.current();
  }, [scene]);
  useEffect(() => { requestDraw(); }, [selected, selection, requestDraw]);

  // ---------- Eingabe ----------
  const toWorld = (e: { clientX: number; clientY: number }) => {
    const r = wrap.current!.getBoundingClientRect();
    const v = view.current;
    return { sx: e.clientX - r.left, sy: e.clientY - r.top, x: v.x + (e.clientX - r.left) / v.zoom, y: v.y + (e.clientY - r.top) / v.zoom };
  };

  useEffect(() => {
    const el = wrap.current!;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const { sx, sy } = toWorld(e);
      // Einstellung „Zoom mit dem Mausrad“ (Welle 8.8): Rad zoomt, ⇧ + Rad verschiebt; sonst ⌘/Strg bzw. Zwei-Finger-Spreizen
      const zoom = prefsRef.current.wheelZoom ? !e.shiftKey : e.ctrlKey || e.metaKey;
      if (zoom) zoomAt(Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.01)), sx, sy);
      else {
        const v = view.current;
        // ⇧ + Rad (Maus ohne waagerechtes Rad): waagerecht verschieben
        const sideways = prefsRef.current.wheelZoom && e.shiftKey && !e.deltaX;
        setView({ ...v, x: v.x + (sideways ? e.deltaY : e.deltaX) / v.zoom, y: v.y + (sideways ? 0 : e.deltaY) / v.zoom });
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [zoomAt, setView]);

  /** Stift: Ankerpunkte (Seitenkoordinaten), Zeiger, Ziehen eines Griffs, Zeiger über dem ersten Punkt */
  const pen = useRef<{ anchors: VectorAnchor[]; cursor?: { x: number; y: number }; dragging: boolean; closeHover: boolean; continueId?: string } | null>(null);
  const penDone = useRef(onPen);
  penDone.current = onPen;
  /** Offenes Ende eines Pfads (nicht in Instanzen) unter dem Punkt: Ankerpunkte in Seitenkoordinaten, das Ende zuletzt */
  const openEndAt = (x: number, y: number): { id: string; anchors: VectorAnchor[] } | undefined => {
    if (!scene) return undefined;
    const tol = 8 / view.current.zoom;
    for (const h of [...scene.hits].reverse()) {
      const v = h.node.vector;
      if (h.node.type !== "vector" || !v || v.closed || v.subpaths?.length || v.anchors.length < 2 || h.address.includes(";") || h.node.locked) continue;
      const W = h.world;
      const page = mapVector(v, (q) => ({ x: W[0] * q.x + W[2] * q.y + W[4], y: W[1] * q.x + W[3] * q.y + W[5] })).anchors;
      const near = (a: VectorAnchor) => Math.hypot(a.x - x, a.y - y) <= tol;
      if (near(page[page.length - 1]!)) return { id: h.address, anchors: page };
      if (near(page[0]!)) return { id: h.address, anchors: page.reverse().map((a) => ({ x: a.x, y: a.y, ...(a.out ? { in: a.out } : {}), ...(a.in ? { out: a.in } : {}) })) };
    }
    return undefined;
  };
  /** Pfad abschließen (offen oder geschlossen); unter zwei Punkten wird verworfen */
  const finishPen = useCallback((closed: boolean) => {
    const p = pen.current;
    pen.current = null;
    if (p && p.anchors.length >= 2) penDone.current?.(p.anchors, closed, p.continueId);
    drawOverlay();
  }, [drawOverlay]);
  // Werkzeugwechsel (auch Esc) schließt einen angefangenen Pfad offen ab
  useEffect(() => () => { if (pen.current) finishPen(false); }, [tool, finishPen]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof Element && e.target.closest("input, textarea, select, [contenteditable]")) return;
      if (e.code === "Space") { space.current = e.type === "keydown"; setPanning(space.current); return; }
      if (e.key === "Alt") { const on = e.type === "keydown"; if (alt.current !== on) { alt.current = on; drawOverlay(); } e.preventDefault(); return; }
      if (e.type !== "keydown") return;
      if (pen.current && (e.key === "Enter" || e.key === "Escape")) { finishPen(false); if (e.key === "Enter") { e.preventDefault(); e.stopImmediatePropagation(); } return; }
      const cmd = commandFor(e, ["view.fitAll", "view.fitSelection", "view.zoom100", "view.zoomIn", "view.zoomOut", "select.none"]);
      if (cmd === "view.fitAll") fit();
      else if (cmd === "view.fitSelection") fitSelection();
      else if (cmd === "view.zoom100") zoomAt(1 / view.current.zoom);
      else if (cmd === "view.zoomIn") zoomAt(1.5);
      else if (cmd === "view.zoomOut") zoomAt(1 / 1.5);
      else if (cmd === "select.none") onSelect(undefined);
      else return;
      e.preventDefault();
    };
    const onBlur = () => { if (alt.current) { alt.current = false; drawOverlay(); } };
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKey);
    window.addEventListener("blur", onBlur);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener("keyup", onKey); window.removeEventListener("blur", onBlur); };
  }, [fit, fitSelection, zoomAt, onSelect, scene, selected, drawOverlay, finishPen]);

  const drag = useRef<{ x: number; y: number; vx: number; vy: number; moved: boolean } | null>(null);
  /** Verschieben: Start, Umriss der bewegten Ebenen und Fangziele (Smart Guides) */
  const pencil = useRef<{ x: number; y: number }[] | null>(null);
  const vsel = useRef<number | null>(null);
  /** Alle gewählten Punkte der Punktbearbeitung (⇧-Klick, Rahmen); `vsel`/`vsub` ist der zuletzt gewählte */
  const vmulti = useRef<PointRef[]>([]);
  /** Auswahlrahmen für Punkte: Start (Seite und Bildschirm), aktuelles Rechteck, ⇧ = hinzufügen */
  const vrubber = useRef<{ x: number; y: number; sx: number; sy: number; rect?: Rect; additive: boolean } | null>(null);
  /** Punktauswahl setzen; der letzte Punkt wird zum „aktiven“ (zeigt Griffe) */
  const setVPoints = (list: PointRef[]) => {
    vmulti.current = list;
    const last = list[list.length - 1];
    vsel.current = last ? last.i : null; vsub.current = last ? last.sub : 0;
  };
  /** Teilpfad, zu dem der gewählte Anker gehört */
  const vsub = useRef(0);
  const gdrag = useRef<{ which: 0 | 1 | 2; handles: GradientHandles } | null>(null);
  const cdrag = useRef<{ handle: CropHandle; start: CropRect; from: { x: number; y: number }; rect: CropRect } | null>(null);
  const adrag = useRef<{ handle: ArcHandle; arc: Arc } | null>(null);
  /** Bogengriff unter dem Zeiger */
  /** Radiusgriffe: gezogene Ecke, Startradius, Startpunkt (Knoten), aktueller Radius, ⌥ = nur diese Ecke */
  const radrag = useRef<{ corner: number; r0: number; from: { x: number; y: number }; radius: CornerRadius; single: boolean } | null>(null);
  const radiusHover = useRef<number | undefined>(undefined);
  function radiusVisible(): boolean {
    if (!radiusEdit || !editable || arcEdit || cropEdit || gradientEdit || vectorEdit || moving.current?.started || resizing.current?.started || rotating.current?.started) return false;
    const W = radiusEdit.world;
    return showRadiusHandles(radiusEdit.size, Math.hypot(W[0], W[1]) * view.current.zoom);
  }
  const radiusAt = (e: { clientX: number; clientY: number }): number => {
    if (!radiusVisible()) return -1;
    const W = radiusEdit!.world, z = view.current.zoom, scale = Math.hypot(W[0], W[1]) * z;
    return radiusHandleAt(radiusEdit!.size, radiiOf(radiusEdit!.radius), scale, vecToNode(W, toWorld(e)), 6 / Math.max(scale, 1e-6));
  };
  const arcHandleAt = (e: { clientX: number; clientY: number }): ArcHandle | undefined => {
    if (!arcEdit || cropEdit || gradientEdit || vectorEdit) return undefined;
    const p = toWorld(e), W = arcEdit.world, z = view.current.zoom;
    const hs = arcHandles(arcEdit.size, arcEdit.arc);
    const near = (q?: { x: number; y: number }) => !!q && Math.hypot(W[0] * q.x + W[2] * q.y + W[4] - p.x, W[1] * q.x + W[3] * q.y + W[5] - p.y) * z <= 7;
    return near(hs.end) ? "end" : near(hs.start) ? "start" : near(hs.inner) ? "inner" : undefined;
  };
  /** Ziehen am Abstandsgriff: Achse, Startpunkt (Seite), Abstand zu Beginn und jetzt, Griffposition fürs Maß */
  const sdrag = useRef<{ axis: "x" | "y"; from: number; gap0: number; gap: number; at: { x: number; y: number } } | null>(null);
  const spacingHover = useRef<SpacingHandle | undefined>(undefined);
  /** Umsortieren: gezogene Leseposition, Ziel, Zeigerweg; start0 = Mittelpunkt zu Beginn (Plätze verschieben sich live) */
  const rdrag = useRef<{ from: number; to: number; start: { x: number; y: number }; start0?: { x: number; y: number }; offset: { x: number; y: number }; slots: { x: number; y: number }[]; moved: boolean } | null>(null);
  const reorderHover = useRef<number | undefined>(undefined);
  /** Mittelpunkt (Leseposition) unter dem Zeiger, ≤ 7 px */
  const reorderAt = (e: { clientX: number; clientY: number }): number | undefined => {
    if (!spacingEdit || !onReorder || arcEdit || cropEdit || gradientEdit || vectorEdit) return undefined;
    const p = toWorld(e), z = view.current.zoom;
    const k = spacingEdit.slots.findIndex((sl) => Math.hypot(sl.x - p.x, sl.y - p.y) * z <= 7);
    return k >= 0 ? k : undefined;
  };
  /** Auto Layout: gezogener Griff, Startpunkt (Rahmenkoordinaten), Stand zu Beginn, aktuelle Änderung */
  const aldrag = useRef<{ handle: AlHandle; start: { x: number; y: number }; world: Matrix; al: AutoLayout; patch?: Partial<AutoLayout>; moved: boolean } | null>(null);
  const alHover = useRef<{ handle: AlHandle; onBar: boolean } | undefined>(undefined);
  /** Auto-Layout-Griff bzw. -Fläche unter dem Zeiger (Steg ±6 px) */
  const alAt = (e: { clientX: number; clientY: number }) => {
    if (!alEdit || !onAlEdit || !editable || arcEdit || cropEdit || gradientEdit || vectorEdit || spacingEdit) return undefined;
    const W = alEdit.world, sc = Math.hypot(W[0], W[1]) * view.current.zoom;
    if (sc <= 0) return undefined;
    return alHandleAt(alEdit.handles, alEdit.al, vecToNode(W, toWorld(e)), 6 / sc, MIN_BAR_SPAN / sc);
  };
  /** Abstandsgriff unter dem Zeiger */
  const spacingAt = (e: { clientX: number; clientY: number }): SpacingHandle | undefined => {
    if (!spacingEdit || !onSpacing || arcEdit || cropEdit || gradientEdit || vectorEdit) return undefined;
    const p = toWorld(e), z = view.current.zoom;
    return spacingEdit.handles.find((hd) => {
      const across = Math.abs((hd.axis === "x" ? p.x - hd.x : p.y - hd.y) * z), along = Math.abs((hd.axis === "x" ? p.y - hd.y : p.x - hd.x) * z);
      return across <= 5 && along <= 10;
    });
  };
  const vdrag = useRef<{ kind: "anchor" | "in" | "out" | "pull" | "bend"; i: number; sub: number; refs?: PointRef[]; t?: number; start: { x: number; y: number }; orig: VectorPath; path: VectorPath; world: Matrix; transform: Matrix; alt: boolean; moved: boolean } | null>(null);
  const guideDrag = useRef<{ index: number; axis: "x" | "y"; pos: number } | null>(null);
  /** `toggle`: ⇧ auf einer schon gewählten Ebene – ohne Ziehen nimmt der Klick sie aus der Auswahl */
  const moving = useRef<{ address: string; x: number; y: number; sx: number; sy: number; started: boolean; box?: Rect; targets: Rect[]; toggle?: boolean } | null>(null);
  const resizing = useRef<{ address: string; handle: Handle; x: number; y: number; started: boolean; point?: { x: number; y: number }; targets: Rect[] } | null>(null);
  const rotating = useRef<{ address: string; cx: number; cy: number; a0: number; started: boolean } | null>(null);
  const guides = useRef<Guide[]>([]);
  const creating = useRef<{ tool: DrawTool; x: number; y: number; sx: number; sy: number; rect?: Rect; end?: { x: number; y: number } } | null>(null);
  /** Auswahlrahmen: Start in Seitenkoordinaten, Tiefe der zu wählenden Ebenen, Elternadresse */
  const rubberStart = useRef<{ x: number; y: number; sx: number; sy: number; parent?: string; additive: boolean } | null>(null);
  const rubber = useRef<Rect | undefined>(undefined);
  /** Ebenen, die der Auswahlrahmen gerade wählen würde (Vorschau beim Ziehen) */
  const rubberHits = useRef<string[]>([]);

  /**
   * Gemeinsamer Rahmen einer Mehrfachauswahl (Figma: Griffe und Drehen für alle zusammen) als künstlicher Treffer;
   * nur aus echten, nicht gesperrten Ebenen
   */
  const groupHit = (): Hit | undefined => {
    if (!editable || (selection?.length ?? 0) < 2) return undefined;
    const hs = selection!.map((a) => scene.byAddress.get(a));
    if (hs.some((h) => !h || h.address.includes(";") || h.node.locked)) return undefined;
    const box = union(hs.map((h) => h!.bounds));
    return box ? selectionBoxHit(box, hs[0]!) : undefined;
  };
  /** Einzeln gewählte Ebene bzw. gemeinsamer Rahmen der Mehrfachauswahl: Ziel für Griffe und Drehen */
  const handleTarget = (): Hit | undefined => (selected && (selection?.length ?? 1) <= 1 ? scene.byAddress.get(selected) : groupHit());

  /** Griff unter dem Zeiger (nur bei einzeln gewählten, skalierbaren Ebenen) */
  const linkHandleAt = (e: { clientX: number; clientY: number }): boolean => {
    const sel = selected && (selection?.length ?? 1) <= 1 ? scene.byAddress.get(selected) : undefined;
    if (!sel) return false;
    const { sx, sy } = toWorld(e);
    const v = view.current;
    const hp = linkHandle({ x: (sel.bounds.x - v.x) * v.zoom, y: (sel.bounds.y - v.y) * v.zoom, w: sel.bounds.w * v.zoom, h: sel.bounds.h * v.zoom });
    return Math.hypot(hp.x - sx, hp.y - sy) <= 8;
  };
  /** Pfeile mit Bogen in Bildschirmkoordinaten (nur umhängbare, keine KI-Vorschläge) */
  const linkCurves = () => {
    const v = view.current;
    const toScreen = (r: Rect) => ({ x: (r.x - v.x) * v.zoom, y: (r.y - v.y) * v.zoom, w: r.w * v.zoom, h: r.h * v.zoom });
    return (links ?? []).flatMap((l) => {
      const a = scene.byAddress.get(l.from), b = scene.byAddress.get(l.to);
      return l.ref && !l.suggested && a && b ? [{ ...l, curve: linkCurve(toScreen(a.bounds), toScreen(b.bounds)) }] : [];
    });
  };
  const linkAt = (sx: number, sy: number) => {
    // gewählte Verbindung zuerst (ihre Spitze liegt oft auf anderen)
    const all = linkCurves();
    return pickLink(all.filter((l) => l.picked), sx, sy) ?? pickLink(all, sx, sy);
  };
  const flagAt = (sx: number, sy: number): string | undefined => {
    const v = view.current;
    for (const f of [...(flows ?? [])].reverse()) {
      const h = scene.byAddress.get(f.address);
      if (h && inRect(flagRect({ x: (h.bounds.x - v.x) * v.zoom, y: (h.bounds.y - v.y) * v.zoom, w: h.bounds.w * v.zoom, h: h.bounds.h * v.zoom }, f.name), sx, sy)) return f.address;
    }
    return undefined;
  };
  const protoCursorAt = (e: { clientX: number; clientY: number }): string => {
    const { sx, sy } = toWorld(e);
    if (flagAt(sx, sy)) return "grab";
    const pk = onLinkPick ? linkAt(sx, sy) : undefined;
    return pk ? (pk.end && onLinkEnd ? "move" : "pointer") : "";
  };
  const handleAt = (e: { clientX: number; clientY: number }): Handle | undefined => {
    const sel = handleTarget();
    if (!sel) return undefined;
    const { sx, sy } = toWorld(e);
    const v = view.current;
    for (const hp of handlePoints(sel)) if (Math.abs((hp.x - v.x) * v.zoom - sx) <= 6 && Math.abs((hp.y - v.y) * v.zoom - sy) <= 6) return hp.handle;
    return undefined;
  };

  /** Drehzone: knapp außerhalb einer Ecke der einzeln gewählten Ebene */
  const rotateAt = (e: { clientX: number; clientY: number }): boolean => {
    const sel = handleTarget();
    if (!sel || !handlePoints(sel).length) return false;
    const { x, y, sx, sy } = toWorld(e);
    const v = view.current;
    const inv = invert(sel.world);
    const lx = inv[0] * x + inv[2] * y + inv[4], ly = inv[1] * x + inv[3] * y + inv[5];
    if (lx >= 0 && ly >= 0 && lx <= sel.node.size.x && ly <= sel.node.size.y) return false;
    return cornerPoints(sel).some((c) => { const d = Math.hypot((c.x - v.x) * v.zoom - sx, (c.y - v.y) * v.zoom - sy); return d > 6 && d <= 20; });
  };

  /** Fangziele: Geschwister der Ebene (gleiche Tiefe, gleicher Elternknoten) und der Elternrahmen */
  const snapTargets = (addresses: string[]): Rect[] => {
    const first = scene.byAddress.get(addresses[0] ?? "");
    if (!first) return [];
    const skip = new Set(addresses);
    const pid = first.parent?.id;
    // Einstellungen (Welle 8.8): „Objekte“ = Nachbarebenen, „Geometrie“ = Elternrahmen und Hilfslinien
    const { snapObjects, snapGeometry } = prefsRef.current;
    const out = snapObjects ? scene.hits.filter((h) => h.depth === first.depth && h.parent?.id === pid && !skip.has(h.address)).map((h) => h.bounds) : [];
    const parent = pid ? scene.byAddress.get(pid) : undefined;
    if (parent && snapGeometry) out.push(parent.bounds);
    // Hilfslinien der Seite: nur ihre eine Achse zählt (NaN fällt beim Einrasten heraus)
    for (const q of snapGeometry ? pageGuides ?? [] : []) out.push(q.axis === "x" ? { x: q.pos, y: NaN, w: 0, h: NaN } : { x: NaN, y: q.pos, w: NaN, h: 0 });
    return out;
  };
  /** Punktbearbeitung: Seiten- ↔ Knotenkoordinaten und Treffer auf Anker/Griffe (Bildschirmabstand ≤ 6 px) */
  const vecToNode = (W: Matrix, p: { x: number; y: number }) => { const I = invert(W); return { x: I[0] * p.x + I[2] * p.y + I[4], y: I[1] * p.x + I[3] * p.y + I[5] }; };
  const vecHit = (p: { x: number; y: number }): { kind: "anchor" | "in" | "out"; i: number; sub: number } | undefined => {
    if (!vectorEdit) return undefined;
    const W = vectorEdit.world, v = view.current, tol = 6 / v.zoom;
    const w = (q: { x: number; y: number }) => ({ x: W[0] * q.x + W[2] * q.y + W[4], y: W[1] * q.x + W[3] * q.y + W[5] });
    const near = (q: { x: number; y: number }) => { const a = w(q); return Math.hypot(a.x - p.x, a.y - p.y) <= tol; };
    const si = vsel.current, subs = subpathsOf(vectorEdit.path), cur = vsub.current, list = subs[cur]?.anchors ?? [];
    for (const i of si === null ? [] : [si, si - 1, si + 1]) {
      const a = list[i];
      if (a?.in && near(a.in)) return { kind: "in", i, sub: cur };
      if (a?.out && near(a.out)) return { kind: "out", i, sub: cur };
    }
    for (let sub = 0; sub < subs.length; sub++) {
      const i = subs[sub]!.anchors.findIndex((a) => near(a));
      if (i >= 0) return { kind: "anchor", i, sub };
    }
    return undefined;
  };
  const commitVector = (path: VectorPath, transform: Matrix) => onVectorEdit?.(path, transform);
  // Tasten in der Punktbearbeitung: Entf löscht die gewählten Punkte (⇧: löschen und heilen), Pfeile verschieben, Esc/Enter beendet
  useEffect(() => {
    if (!vectorEdit) { setVPoints([]); return; }
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      // offene Menüs und Dialoge (Kontextmenü, „Versatz …“) behalten ihre Tasten
      if (t?.closest?.("[role=menu], [role=menuitem], [role=dialog], [role=alertdialog]")) return;
      if (e.key === "Escape" || e.key === "Enter") { e.preventDefault(); e.stopImmediatePropagation(); setVPoints([]); onVectorEdit?.(undefined); return; }
      const chosen = vmulti.current.length ? vmulti.current : vsel.current !== null ? [{ sub: vsub.current, i: vsel.current }] : [];
      if ((e.key === "Backspace" || e.key === "Delete") && chosen.length) {
        e.preventDefault(); e.stopImmediatePropagation();
        // ⇧: löschen und heilen (Kurve bleibt erhalten), sonst Punkte entfernen und Nachbarn gerade verbinden
        const next = e.shiftKey ? deleteAndHeal(vectorEdit.path, chosen) : deletePoints(vectorEdit.path, chosen);
        setVPoints([]);
        if (next) commitVector(next, vectorEdit.transform);
        return;
      }
      // Pfeiltasten verschieben die gewählten Punkte um 1 px (⇧: 10 px) auf der Seite
      const arrow = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, [number, number]>)[e.key];
      if (arrow && chosen.length && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault(); e.stopImmediatePropagation();
        const k = e.shiftKey ? 10 : 1, I = invert(vectorEdit.world);
        const dx = arrow[0] * k, dy = arrow[1] * k;
        commitVector(moveAnchors(vectorEdit.path, chosen, I[0] * dx + I[2] * dy, I[1] * dx + I[3] * dy), vectorEdit.transform);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [vectorEdit, onVectorEdit]); // eslint-disable-line react-hooks/exhaustive-deps

  // Verlaufsbearbeitung: Esc/Enter beendet
  useEffect(() => {
    if (!gradientEdit) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      // Enter an einem Farbstopp der Verlaufsleiste öffnet dessen Farbe; im offenen Farbwähler schließt Esc erst ihn
      if (e.key === "Enter" && t?.closest?.(".gradient-editor")) return;
      if (t?.closest?.(".color-picker")) return;
      if (e.key === "Escape" || e.key === "Enter") { e.preventDefault(); e.stopImmediatePropagation(); onGradientEdit?.(undefined); }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [gradientEdit, onGradientEdit]);

  // Zuschneiden: Esc/Enter beendet
  useEffect(() => {
    if (!cropEdit) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      if (e.key === "Escape" || e.key === "Enter") { e.preventDefault(); e.stopImmediatePropagation(); onCropEdit?.(undefined); }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [cropEdit, onCropEdit]);

  /** Hilfslinie unter dem Zeiger (Bildschirmabstand ≤ 3 px) */
  const guideAt = (p: { sx: number; sy: number }) => {
    const v = view.current;
    return (pageGuides ?? []).findIndex((q) => Math.abs(q.axis === "x" ? (q.pos - v.x) * v.zoom - p.sx : (q.pos - v.y) * v.zoom - p.sy) <= 3);
  };

  /** ⌘/Strg: beliebig tief; sonst Tiefe der aktuellen Auswahl (mindestens Kinder der obersten Frames). */
  const depthLimit = (e: { metaKey: boolean; ctrlKey: boolean }) => {
    if (e.metaKey || e.ctrlKey || deepSelect) return Infinity;
    const sel = selected ? scene.byAddress.get(selected) : undefined;
    return Math.max(1, sel?.depth ?? 1);
  };
  /**
   * Treffer für einen Klick: wie Figma wählt ein Klick in einen obersten Frame dessen Kind, eine oberste Komponente
   * oder Instanz aber erst als Ganzes; ist die Auswahl schon darin, geht es wie gewohnt eine Ebene tiefer.
   */
  const pickAt = (x: number, y: number, e: { metaKey: boolean; ctrlKey: boolean }) => {
    const hit = hitTest(scene, x, y, { maxDepth: depthLimit(e) });
    if (!hit || hit.depth === 0 || e.metaKey || e.ctrlKey || deepSelect) return hit;
    const top = scene.byAddress.get(hit.topAddress);
    if (!top || (top.node.type !== "component" && top.node.type !== "instance")) return hit;
    const sel = selected ? scene.byAddress.get(selected) : undefined;
    return sel && sel.topAddress === top.address ? hit : top;
  };

  /** Befund-Abzeichen unter dem Zeiger */
  const badgeAt = (e: { clientX: number; clientY: number }): Marker | undefined => {
    const el = wrap.current;
    if (!el || !markers?.length) return undefined;
    const r = el.getBoundingClientRect(), v = view.current;
    const px = e.clientX - r.left, py = e.clientY - r.top;
    for (let i = markers.length - 1; i >= 0; i--) {
      const m = markers[i]!;
      if (!m.message || (m.kind !== "error" && m.kind !== "warning")) continue;
      const c = badgeCenter({ x: (m.bounds.x - v.x) * v.zoom, y: (m.bounds.y - v.y) * v.zoom, w: m.bounds.w * v.zoom, h: m.bounds.h * v.zoom }, r.width);
      if (Math.hypot(px - c.x, py - c.y) <= 10) return m;
    }
    return undefined;
  };
  const [tip, setTip] = useState<{ x: number; y: number; text: string; kind: string }>();

  const onPointerDown = (e: React.PointerEvent) => {
    if (space.current || e.button === 1 || (hand && e.button === 0)) {
      (e.target as Element).setPointerCapture(e.pointerId);
      drag.current = { x: e.clientX, y: e.clientY, vx: view.current.x, vy: view.current.y, moved: false };
      return;
    }
    if (e.button !== 0) return;
    const badge = tool === "select" ? badgeAt(e) : undefined;
    if (badge) { setTip(undefined); onMarker?.(badge); return; }
    // Verlaufsgriffe ziehen; Klick daneben beendet die Verlaufsbearbeitung
    if (gradientEdit && tool === "select") {
      const p = toWorld(e), W = gradientEdit.world, z = view.current.zoom;
      const hs = gradientHandles(gradientEdit.type, gradientEdit.transform, gradientEdit.size);
      const which = [2, 1, 0].find((i) => { const q = hs[i]!; return Math.hypot(W[0] * q.x + W[2] * q.y + W[4] - p.x, W[1] * q.x + W[3] * q.y + W[5] - p.y) * z <= 8; }) as 0 | 1 | 2 | undefined;
      if (which !== undefined) {
        (e.target as Element).setPointerCapture(e.pointerId);
        gdrag.current = { which, handles: hs };
        drawOverlay();
        return;
      }
      onGradientEdit?.(undefined);
    }
    // Abstandsgriff ziehen: alle Lücken dieser Achse gleichzeitig
    const sh = tool === "select" && e.button === 0 ? spacingAt(e) : undefined;
    if (sh && spacingEdit) {
      (e.target as Element).setPointerCapture(e.pointerId);
      const p = toWorld(e), gap0 = sh.axis === "x" ? spacingEdit.gap.x : spacingEdit.gap.y;
      sdrag.current = { axis: sh.axis, from: sh.axis === "x" ? p.x : p.y, gap0, gap: gap0, at: { x: sh.x, y: sh.y } };
      onSpacing?.(sh.axis, gap0, "start");
      drawOverlay();
      return;
    }
    // Auto-Layout-Griff ziehen (am Steg): Innenabstand bzw. Abstand live ändern (Ecken zum Skalieren gehen vor)
    const alh = tool === "select" && !(editable && onResize && handleAt(e)) ? alAt(e) : undefined;
    // die ganze hervorgehobene Fläche ist Griff (wie Figma), nicht nur der Steg
    if (alh && alEdit) {
      (e.target as Element).setPointerCapture(e.pointerId);
      const p0 = toWorld(e);
      aldrag.current = { handle: alh.handle, start: { x: p0.x, y: p0.y }, world: alEdit.world, al: alEdit.al, moved: false };
      onAlEdit?.({}, "start");
      drawOverlay();
      return;
    }
    // Mittelpunkt ziehen: Ebene in der aufgeräumten Anordnung umsortieren
    const rk = tool === "select" && e.button === 0 && !e.shiftKey ? reorderAt(e) : undefined;
    if (rk !== undefined && spacingEdit) {
      (e.target as Element).setPointerCapture(e.pointerId);
      const sl = spacingEdit.slots[rk]!;
      rdrag.current = { from: rk, to: rk, start: toWorld(e), start0: { x: sl.x, y: sl.y }, offset: { x: 0, y: 0 }, slots: spacingEdit.slots.map((q) => ({ x: q.x, y: q.y })), moved: false };
      onReorder?.(rk, rk, { x: 0, y: 0 }, "start");
      drawOverlay();
      return;
    }
    // Radiusgriff ziehen (⌥: nur diese Ecke)
    const rh = tool === "select" ? radiusAt(e) : -1;
    if (rh >= 0 && radiusEdit) {
      (e.target as Element).setPointerCapture(e.pointerId);
      radrag.current = { corner: rh, r0: radiiOf(radiusEdit.radius)[rh]!, from: vecToNode(radiusEdit.world, toWorld(e)), radius: radiusEdit.radius, single: e.altKey };
      onRadius?.(radiusEdit.radius, "start");
      drawOverlay();
      return;
    }
    // Startpunkt eines Texts auf Pfad ziehen
    if (tool === "select" && editable && textPathEdit && onTextPathOffset && !vectorEdit && startHandleHit(textPathEdit.textPath, textPathEdit.world, view.current, toWorld(e))) {
      (e.target as Element).setPointerCapture(e.pointerId);
      tpdrag.current = true;
      onTextPathOffset(textPathEdit.textPath.offset, "start");
      drawOverlay();
      return;
    }
    // Bogengriff ziehen
    const ah = tool === "select" ? arcHandleAt(e) : undefined;
    if (ah && arcEdit) {
      (e.target as Element).setPointerCapture(e.pointerId);
      adrag.current = { handle: ah, arc: arcEdit.arc };
      drawOverlay();
      return;
    }
    // Zuschneiden: Ecke ziehen skaliert, Ziehen im Bild verschiebt; Klick daneben beendet
    if (cropEdit && tool === "select") {
      const p = toWorld(e), W = cropEdit.world, z = view.current.zoom;
      const q = vecToNode(W, p);
      const r = cropEdit.rect;
      const corner = cropCorners(r).findIndex((c) => Math.hypot(W[0] * c.x + W[2] * c.y + W[4] - p.x, W[1] * c.x + W[3] * c.y + W[5] - p.y) * z <= 8);
      const inside = q.x >= r.x && q.y >= r.y && q.x <= r.x + r.w && q.y <= r.y + r.h;
      if (corner >= 0 || inside) {
        (e.target as Element).setPointerCapture(e.pointerId);
        cdrag.current = { handle: corner >= 0 ? (corner as 0 | 1 | 2 | 3) : "move", start: r, from: q, rect: r };
        drawOverlay();
        return;
      }
      onCropEdit?.(undefined);
    }
    // Punktbearbeitung (Welle 8.4): Punkte wählen (⇧ fügt hinzu, Rahmen auf leerer Fläche), gewählte zusammen ziehen,
    // ⌘ biegt (am Punkt: Griffe herausziehen, auf dem Pfad: Segment biegen), ⌥-Klick schaltet glatt/Ecke,
    // Klick auf den Pfad fügt einen Punkt ein
    if (vectorEdit && tool === "select") {
      const p = toWorld(e);
      const hitV = vecHit(p);
      const W = vectorEdit.world;
      const mod = e.metaKey || e.ctrlKey;
      let path = vectorEdit.path, i = hitV?.i ?? -1, kind: NonNullable<typeof vdrag.current>["kind"] | undefined = hitV?.kind, sub = hitV?.sub ?? 0;
      let t: number | undefined;
      if (hitV?.kind === "anchor" && e.altKey) {
        setVPoints([{ sub: hitV.sub, i: hitV.i }]);
        commitVector(withSubpath(path, hitV.sub, toggleSmooth(subpathsOf(path)[hitV.sub]!, hitV.i)), vectorEdit.transform);
        return;
      }
      if (hitV?.kind === "anchor") {
        const ref = { sub: hitV.sub, i: hitV.i };
        const was = vmulti.current.some((q) => q.sub === ref.sub && q.i === ref.i);
        if (mod) { setVPoints([ref]); kind = "pull"; }
        else if (e.shiftKey) {
          setVPoints(togglePoint(vmulti.current, ref));
          if (was) { drawOverlay(); return; }
        } else if (!was) setVPoints([ref]);
        else { vsel.current = ref.i; vsub.current = ref.sub; }
      }
      if (!hitV) {
        const q = nearestOnVector(path, vecToNode(W, p));
        const scale = Math.hypot(W[0], W[1]) * view.current.zoom;
        if (q && q.dist * scale <= 5) {
          if (mod) { i = q.segment; kind = "bend"; sub = q.sub; t = q.t; }
          else {
            path = withSubpath(path, q.sub, splitSegment(subpathsOf(path)[q.sub]!, q.segment, q.t));
            i = q.segment + 1; kind = "anchor"; sub = q.sub;
            setVPoints([{ sub, i }]);
          }
        }
      }
      if (kind && i >= 0) {
        (e.target as Element).setPointerCapture(e.pointerId);
        vdrag.current = { kind, i, sub, ...(kind === "anchor" ? { refs: [...vmulti.current] } : {}), ...(t !== undefined ? { t } : {}), start: vecToNode(W, p), orig: path, path, world: W, transform: vectorEdit.transform, alt: e.altKey, moved: path !== vectorEdit.path };
        drawOverlay();
        return;
      }
      // leere Fläche: Auswahlrahmen für Punkte (ein Klick ohne Ziehen hebt die Auswahl auf bzw. beendet die Bearbeitung)
      (e.target as Element).setPointerCapture(e.pointerId);
      vrubber.current = { x: p.x, y: p.y, sx: p.sx, sy: p.sy, additive: e.shiftKey };
      return;
    }
    // Hilfslinie aus dem Lineal ziehen bzw. vorhandene verschieben
    if (onGuides && editable && (tool === "select" || rulers)) {
      const p = toWorld(e);
      const onTop = rulers && p.sy < RULER, onLeft = rulers && p.sx < RULER;
      const i = tool === "select" && !onTop && !onLeft ? guideAt(p) : -1;
      if ((onTop !== onLeft) || i >= 0) {
        (e.target as Element).setPointerCapture(e.pointerId);
        const axis = i >= 0 ? pageGuides![i]!.axis : onTop ? "y" : "x";
        guideDrag.current = { index: i, axis, pos: Math.round(axis === "x" ? p.x : p.y) };
        drawOverlay();
        return;
      }
      if (onTop || onLeft) return;
    }
    const { x, y } = toWorld(e);
    if (tool === "comment") { onPlace?.(x, y, hitTest(scene, x, y, { maxDepth: 0 })); return; }
    if (tool === "pencil") {
      if (!editable) return;
      (e.target as Element).setPointerCapture(e.pointerId);
      pencil.current = [{ x, y }];
      return;
    }
    if (tool === "pen") {
      if (!editable) return;
      (e.target as Element).setPointerCapture(e.pointerId);
      // Klick auf das offene Ende eines Pfads: dort weiterzeichnen (Figma „Continue path“)
      if (!pen.current) {
        const end = openEndAt(x, y);
        if (end) { pen.current = { anchors: end.anchors, dragging: false, closeHover: false, continueId: end.id, cursor: { x, y } }; drawOverlay(); return; }
      }
      const p = pen.current ?? (pen.current = { anchors: [], dragging: false, closeHover: false });
      if (p.closeHover && p.anchors.length >= 2) { finishPen(true); return; }
      const q = penPoint(p, { x, y }, e.shiftKey);
      p.anchors.push({ x: q.x, y: q.y });
      p.dragging = true;
      drawOverlay();
      return;
    }
    if (tool !== "select") {
      if (!editable || tool === "hand") return;
      // Textwerkzeug auf einem Pfad, einer Ellipse, Linie …: Text auf Pfad (Welle 17.4)
      const tpt = tool === "text" && onTextOnPath ? textPathAt?.(x, y, view.current.zoom) : undefined;
      // angelegt wird beim Loslassen (wie beim Textwerkzeug sonst), sonst nimmt der Klick dem Editor den Fokus
      if (tpt) { (e.target as Element).setPointerCapture(e.pointerId); textPathHover.current = undefined; tpPending.current = tpt; drawOverlay(); return; }
      (e.target as Element).setPointerCapture(e.pointerId);
      const p = toWorld(e);
      const px = prefsRef.current.snapPixel;
      creating.current = { tool, x: px ? Math.round(x) : x, y: px ? Math.round(y) : y, sx: p.sx, sy: p.sy };
      return;
    }
    // Griff für Prototyp-Verbindungen?
    if (onLink && selected && linkHandleAt(e)) {
      (e.target as Element).setPointerCapture(e.pointerId);
      linking.current = { from: selected, x, y };
      drawOverlay();
      return;
    }
    // Startfähnchen und Pfeile (Modus Prototyp, Welle 12.1/12.2)
    const pp = links?.length || flows?.length ? toWorld(e) : undefined;
    const flag = pp ? flagAt(pp.sx, pp.sy) : undefined;
    if (flag && pp) {
      (e.target as Element).setPointerCapture(e.pointerId);
      flagDrag.current = { from: flag, sx: pp.sx, sy: pp.sy, x, y, moved: false };
      return;
    }
    const pick = pp && onLinkPick ? linkAt(pp.sx, pp.sy) : undefined;
    if (pick && pp) {
      onLinkPick!(pick.link.ref!);
      if (pick.end && onLinkEnd) {
        (e.target as Element).setPointerCapture(e.pointerId);
        linking.current = { from: pick.link.from, x, y, relink: pick.link.ref!, sx: pp.sx, sy: pp.sy };
      }
      drawOverlay();
      return;
    }
    // Griff der Auswahl?
    const handle = editable && onResize ? handleAt(e) : undefined;
    if (handle) {
      (e.target as Element).setPointerCapture(e.pointerId);
      const sel = handleTarget()!;
      const group = sel.address === SELECTION_BOX ? selection! : [sel.address];
      // Einrasten nur bei ungedrehten Ebenen: dann bewegt der Griff genau eine Kante bzw. Ecke
      const straight = Math.abs(sel.world[1]) < 1e-6 && Math.abs(sel.world[2]) < 1e-6;
      const hp = handlePoints(sel).find((p) => p.handle === handle);
      resizing.current = { address: sel.address, handle, x, y, started: false, ...(straight && hp ? { point: { x: hp.x, y: hp.y } } : {}), targets: straight ? snapTargets(group) : [] };
      return;
    }
    // Drehen außerhalb der Ecken – nicht über dem Namen eines obersten Frames (der verschiebt)
    if (editable && onRotate && rotateAt(e) && !labelHit(x, y)) {
      (e.target as Element).setPointerCapture(e.pointerId);
      const sel = handleTarget()!;
      const m = sel.world, w = sel.node.size.x / 2, h = sel.node.size.y / 2;
      const cx = m[0] * w + m[2] * h + m[4], cy = m[1] * w + m[3] * h + m[5];
      rotating.current = { address: sel.address, cx, cy, a0: Math.atan2(y - cy, x - cx), started: false };
      return;
    }
    const picked = pickAt(x, y, e);
    // Hintergrund eines nicht gewählten obersten Frames mit Inhalt: Ziehen zieht einen Auswahlrahmen für seine Kinder auf,
    // ein Klick ohne Ziehen wählt den Frame (verschoben wird er über seinen Namen oder nach dem Wählen)
    if (editable && picked && !e.metaKey && !e.ctrlKey && startsMarquee(picked, scene.hits, selection ?? (selected ? [selected] : []))) {
      (e.target as Element).setPointerCapture(e.pointerId);
      const p = toWorld(e);
      rubberStart.current = { x, y, sx: p.sx, sy: p.sy, parent: picked.address, additive: e.shiftKey };
      return;
    }
    const hit = picked ?? labelHit(x, y);
    // ⇧: Ebene zur Auswahl nehmen (bzw. per Klick wieder heraus); ⇧-Ziehen verschiebt die Auswahl entlang einer Achse
    if (editable && e.shiftKey && hit) {
      const chosen = selection ?? (selected ? [selected] : []);
      const was = chosen.includes(hit.address);
      if (!was) onSelect(hit.address, true);
      if (onMove && !hit.address.includes(";") && !hit.node.locked) {
        (e.target as Element).setPointerCapture(e.pointerId);
        const { sx, sy } = toWorld(e);
        const group = was ? chosen : [...chosen, hit.address];
        const box = union(group.flatMap((a) => { const h = scene.byAddress.get(a); return h ? [h.bounds] : []; }));
        moving.current = { address: hit.address, x, y, sx, sy, started: false, ...(box ? { box } : {}), targets: snapTargets(group), ...(was ? { toggle: true } : {}) };
      } else if (was) onSelect(hit.address, true);
      return;
    }
    // Leere Fläche (oder ⇧ ohne Treffer): Auswahlrahmen
    if (editable && !hit) {
      (e.target as Element).setPointerCapture(e.pointerId);
      const p = toWorld(e);
      rubberStart.current = { x, y, sx: p.sx, sy: p.sy, additive: e.shiftKey };
      if (!e.shiftKey) onSelect(undefined);
      return;
    }
    // Klick auf eine Ebene der Mehrfachauswahl: alle zusammen verschieben
    if (!(editable && hit && selection?.includes(hit.address))) onSelect(hit?.address);
    // Verschieben: nur echte Knoten (nicht das Innenleben von Instanzen), nicht gesperrt
    if (editable && onMove && hit && !hit.address.includes(";") && !hit.node.locked) {
      (e.target as Element).setPointerCapture(e.pointerId);
      const { sx, sy } = toWorld(e);
      const group = selection?.includes(hit.address) ? selection : [hit.address];
      const box = union(group.flatMap((a) => { const h = scene.byAddress.get(a); return h ? [h.bounds] : []; }));
      moving.current = { address: hit.address, x, y, sx, sy, started: false, ...(box ? { box } : {}), targets: snapTargets(group) };
    }
  };

  /** Name eines obersten Frames über ihm (wie in Figma: Klick wählt, Ziehen verschiebt den Frame) */
  const labelHit = (x: number, y: number): Hit | undefined => {
    if (!scene) return undefined;
    const v = view.current;
    for (const hit of [...scene.hits].reverse()) {
      if (hit.depth !== 0 || hit.node.type === "text") continue;
      const b = hit.bounds, sw = b.w * v.zoom;
      if (sw < 40) continue;
      const len = Math.min(hit.node.name.length, Math.max(4, Math.floor(sw / 6)));
      const lw = Math.min(sw, len * 6.5 + 4) / v.zoom;
      if (x >= b.x && x <= b.x + lw && y < b.y && y >= b.y - 17 / v.zoom) return hit;
    }
    return undefined;
  };

  const onDoubleClick = (e: React.MouseEvent) => {
    const { x, y } = toWorld(e);
    const sel = selected ? scene.byAddress.get(selected) : undefined;
    // Text bearbeiten: Doppelklick auf einen (gewählten oder darin liegenden) Text
    if (editable && onEditText && tool === "select") {
      const deep = hitTest(scene, x, y, { maxDepth: Infinity });
      // Spec (Welle 10.1): Doppelklick öffnet den Markdown-Editor
      if (deep && (deep.node.type === "text" || deep.node.type === "spec") && !deep.node.locked && (!sel || deep.address === sel.address || isAncestorHit(scene, sel, deep))) {
        onSelect(deep.address);
        onEditText(deep.address);
        return;
      }
    }
    // Vektor: Punktbearbeitung
    if (editable && onEditVector && tool === "select" && !vectorEdit) {
      const deep = hitTest(scene, x, y, { maxDepth: Infinity });
      // Rechteck, Ellipse, Polygon, Stern und Linie werden dabei wie in Figma zu einem Pfad (Welle 8.4)
      if (deep && (deep.node.type === "vector" || convertibleToVector(deep.node)) && !deep.node.locked && !deep.address.includes(";") && (!sel || deep.address === sel.address || isAncestorHit(scene, sel, deep))) {
        onSelect(deep.address);
        onEditVector(deep.address);
        return;
      }
    }
    if (!sel) return;
    // eine Ebene tiefer unter dem Zeiger
    const candidates = scene.hits.filter((h) => h.depth === sel.depth + 1 && h.bounds.x <= x && h.bounds.y <= y && x <= h.bounds.x + h.bounds.w && y <= h.bounds.y + h.bounds.h && isChild(sel, h));
    const next = candidates[candidates.length - 1];
    if (next) onSelect(next.address);
  };

  /** Abstand des Griffs zum Start, eingerastet (ohne ⌘/Strg); setzt die Hilfslinien */
  const resizeDelta = (rz: NonNullable<typeof resizing.current>, e: React.PointerEvent) => {
    const p = toWorld(e);
    let dx = p.x - rz.x, dy = p.y - rz.y;
    guides.current = [];
    if (rz.point && !(e.metaKey || e.ctrlKey) && !e.altKey) {
      const [hx, hy] = HANDLE_POS[rz.handle];
      const s = snapPoint({ x: rz.point.x + dx, y: rz.point.y + dy }, rz.targets, 5 / view.current.zoom, { x: hx !== 0.5, y: hy !== 0.5 });
      dx += s.dx; dy += s.dy; guides.current = s.guides;
    }
    // ganze Pixel für die gezogene Kante (nur ungedrehte Ebenen haben einen Griffpunkt)
    if (rz.point && prefsRef.current.snapPixel) {
      const [hx, hy] = HANDLE_POS[rz.handle];
      if (hx !== 0.5) dx = pixelDelta(rz.point.x, dx);
      if (hy !== 0.5) dy = pixelDelta(rz.point.y, dy);
    }
    return { dx, dy };
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const here = toWorld(e);
    onPointer?.({ x: here.x, y: here.y });
    const pc = pencil.current;
    if (pc) {
      const l = pc[pc.length - 1]!;
      if (Math.hypot(here.x - l.x, here.y - l.y) * view.current.zoom >= 2) { pc.push({ x: here.x, y: here.y }); drawOverlay(); }
      return;
    }
    const rdr = rdrag.current;
    if (rdr) {
      rdr.offset = { x: here.x - rdr.start.x, y: here.y - rdr.start.y };
      if (!rdr.moved && Math.hypot(rdr.offset.x, rdr.offset.y) * view.current.zoom < 3) return;
      rdr.moved = true;
      // Ziel: Platz (Ausgangslage) mit dem nächsten Mittelpunkt zum gezogenen Punkt
      const c = { x: rdr.slots[rdr.from]!.x + rdr.offset.x, y: rdr.slots[rdr.from]!.y + rdr.offset.y };
      let to = rdr.from, best = Infinity;
      rdr.slots.forEach((sl, k) => { const d = Math.hypot(sl.x - c.x, sl.y - c.y); if (d < best) { best = d; to = k; } });
      rdr.to = to;
      onReorder?.(rdr.from, to, rdr.offset, "move");
      drawOverlay();
      return;
    }
    const ald = aldrag.current;
    if (ald) {
      // Weg seit Ziehbeginn über die Start-Matrix: keine Rückkopplung, wenn der Rahmen beim Ziehen mitwandert
      const patch = dragHandle(ald.handle, ald.al, dragDelta(ald.world, ald.start, here), { alt: e.altKey, shift: e.shiftKey });
      if (JSON.stringify(patch) !== JSON.stringify(ald.patch)) { ald.patch = patch; ald.moved = true; onAlEdit?.(patch, "move"); }
      drawOverlay();
      return;
    }
    const sdr = sdrag.current;
    if (sdr) {
      const gap = Math.max(0, Math.round(sdr.gap0 + (sdr.axis === "x" ? here.x : here.y) - sdr.from));
      if (gap !== sdr.gap) { sdr.gap = gap; onSpacing?.(sdr.axis, gap, "move"); }
      // Maß folgt dem Zeiger entlang der Achse
      sdr.at = sdr.axis === "x" ? { x: here.x, y: sdr.at.y } : { x: sdr.at.x, y: here.y };
      drawOverlay();
      return;
    }
    const rdg = radiusEdit && radrag.current;
    if (rdg) {
      const r = draggedRadius(radiusEdit.size, rdg.corner, rdg.r0, rdg.from, vecToNode(radiusEdit.world, here));
      rdg.single = rdg.single || e.altKey;
      const next = withRadius(radiusEdit.radius, rdg.corner, r, rdg.single);
      if (JSON.stringify(next) !== JSON.stringify(rdg.radius)) { rdg.radius = next; onRadius?.(next, "move"); }
      drawOverlay();
      return;
    }
    if (tpdrag.current && textPathEdit) {
      onTextPathOffset?.(offsetAt(textPathEdit.textPath, textPathEdit.world, here), "move");
      return;
    }
    const adr = arcEdit && adrag.current;
    if (adr) {
      adr.arc = dragArc(adr.arc, adr.handle, arcEdit.size, vecToNode(arcEdit.world, here), e.shiftKey);
      onArcEdit?.(adr.arc);
      drawOverlay();
      return;
    }
    const cdr = cropEdit && cdrag.current;
    if (cdr) {
      cdr.rect = dragCrop(cdr.start, cdr.handle, vecToNode(cropEdit.world, here), cdr.from);
      onCropEdit?.(cdr.rect);
      drawOverlay();
      return;
    }
    const gdr = gradientEdit && gdrag.current;
    if (gdr) {
      const q = vecToNode(gradientEdit.world, here);
      gdr.handles = moveGradientHandle(gdrag.current!.handles, gdr.which, q);
      onGradientEdit?.(gradientFromHandles(gradientEdit.type, gdr.handles, gradientEdit.size));
      drawOverlay();
      return;
    }
    const vd = vdrag.current;
    if (vd) {
      const q = vecToNode(vd.world, here);
      const dx = q.x - vd.start.x, dy = q.y - vd.start.y;
      const origSub = subpathsOf(vd.orig)[vd.sub]!;
      const anchors = origSub.anchors.map((a) => ({ ...a }));
      const a = anchors[vd.i]!;
      const add = (o: { x: number; y: number } | undefined) => (o ? { x: o.x + dx, y: o.y + dy } : undefined);
      if (vd.kind === "anchor") {
        // alle gewählten Punkte gemeinsam (mindestens der gezogene)
        const refs = vd.refs?.some((r) => r.sub === vd.sub && r.i === vd.i) ? vd.refs : [{ sub: vd.sub, i: vd.i }];
        vd.path = moveAnchors(vd.orig, refs, dx, dy);
        vd.moved = true;
        drawOverlay();
        return;
      } else if (vd.kind === "pull") {
        // ⌘ am Punkt: Griffe symmetrisch zum Zeiger herausziehen
        anchors[vd.i] = pullHandles(origSub.anchors[vd.i]!, q);
      } else if (vd.kind === "bend") {
        // ⌘ auf dem Pfad: Segment so biegen, dass die gegriffene Stelle dem Zeiger folgt
        vd.path = withSubpath(vd.orig, vd.sub, bendSegment(origSub, vd.i, vd.t ?? 0.5, { x: dx, y: dy }));
        vd.moved = true;
        drawOverlay();
        return;
      } else {
        const o = origSub.anchors[vd.i]!;
        const h = add(o[vd.kind])!;
        a[vd.kind] = h;
        // Gegengriff spiegeln (⌥: unabhängig)
        const other = vd.kind === "in" ? "out" : "in";
        if (!vd.alt && !e.altKey && o[other]) a[other] = { x: 2 * a.x - h.x, y: 2 * a.y - h.y };
      }
      vd.path = withSubpath(vd.orig, vd.sub, { anchors, closed: origSub.closed });
      vd.moved = true;
      drawOverlay();
      return;
    }
    const vr = vrubber.current;
    if (vr && vectorEdit) {
      if (!vr.rect && Math.hypot(here.sx - vr.sx, here.sy - vr.sy) < 3) return;
      vr.rect = dragRect(vr.x, vr.y, here.x, here.y, false, false);
      drawOverlay();
      return;
    }
    if (guideDrag.current) { guideDrag.current.pos = Math.round(guideDrag.current.axis === "x" ? here.x : here.y); drawOverlay(); return; }
    const pp = pen.current;
    if (pp) {
      const last = pp.anchors[pp.anchors.length - 1];
      if (pp.dragging && last) {
        // Ziehen nach dem Setzen: symmetrische Griffe
        const v = view.current;
        if (Math.hypot((here.x - last.x) * v.zoom, (here.y - last.y) * v.zoom) > 2) {
          const r2 = (n: number) => Math.round(n * 100) / 100;
          last.out = { x: r2(here.x), y: r2(here.y) };
          last.in = { x: r2(2 * last.x - here.x), y: r2(2 * last.y - here.y) };
        }
      } else {
        pp.cursor = penPoint(pp, here, e.shiftKey);
        const first = pp.anchors[0];
        const v = view.current;
        pp.closeHover = !!first && pp.anchors.length >= 2 && Math.hypot((here.x - first.x) * v.zoom, (here.y - first.y) * v.zoom) <= 8;
      }
      drawOverlay();
      return;
    }
    const rz = resizing.current;
    if (rz) {
      if (!rz.started) { rz.started = true; onResize?.(rz.address, rz.handle, 0, 0, "start", { shift: e.shiftKey || scaleTool, alt: e.altKey, scale: scaleTool }); }
      const d = resizeDelta(rz, e);
      onResize?.(rz.address, rz.handle, d.dx, d.dy, "move", { shift: e.shiftKey || scaleTool, alt: e.altKey, scale: scaleTool });
      return;
    }
    const ro = rotating.current;
    if (ro) {
      if (!ro.started) { ro.started = true; onRotate?.(ro.address, 0, "start", { shift: e.shiftKey }); }
      onRotate?.(ro.address, rotDelta(ro, here), "move", { shift: e.shiftKey });
      return;
    }
    const cr = creating.current;
    if (cr) {
      const p = toWorld(e);
      if (!cr.rect && Math.hypot(p.sx - cr.sx, p.sy - cr.sy) < 3) return;
      if (isLineTool(cr.tool)) {
        cr.end = e.shiftKey ? snapAngle({ x: cr.x, y: cr.y }, p) : { x: p.x, y: p.y };
        cr.rect = dragRect(cr.x, cr.y, cr.end.x, cr.end.y, false, false);
      } else cr.rect = dragRect(cr.x, cr.y, ...(prefsRef.current.snapPixel ? [Math.round(p.x), Math.round(p.y)] as const : [p.x, p.y] as const), e.shiftKey, e.altKey);
      drawOverlay();
      return;
    }
    const rs = rubberStart.current;
    if (rs) {
      const p = toWorld(e);
      if (!rubber.current && Math.hypot(p.sx - rs.sx, p.sy - rs.sy) < 3) return;
      rubber.current = dragRect(rs.x, rs.y, p.x, p.y, false, false);
      rubberHits.current = marqueeSelection(scene.hits, rubber.current, rs.parent);
      drawOverlay();
      return;
    }
    const lk = linking.current;
    if (lk) {
      const p = toWorld(e);
      lk.x = p.x; lk.y = p.y;
      const t = hitTest(scene, p.x, p.y, { maxDepth: 0 });
      const src = scene.byAddress.get(lk.from);
      lk.target = t && t.address !== src?.topAddress ? t : undefined;
      lk.over = !!t;
      if (lk.sx !== undefined && Math.hypot(p.sx - lk.sx, p.sy - (lk.sy ?? 0)) >= 3) lk.moved = true;
      drawOverlay();
      return;
    }
    const fdm = flagDrag.current;
    if (fdm) {
      const p = toWorld(e);
      if (!fdm.moved && Math.hypot(p.sx - fdm.sx, p.sy - fdm.sy) < 3) return;
      fdm.moved = true; fdm.x = p.x; fdm.y = p.y;
      const t = hitTest(scene, p.x, p.y, { maxDepth: 0 });
      fdm.target = t && t.address !== fdm.from && !t.address.includes(";") ? t : undefined;
      drawOverlay();
      return;
    }
    const m = moving.current;
    if (m) {
      const p = toWorld(e);
      if (!m.started) {
        if (Math.hypot(p.sx - m.sx, p.sy - m.sy) < 3) return;
        m.started = true;
        onMove?.(m.address, 0, 0, "start", e.altKey);
      }
      const d = moveDelta(m, p, e);
      onMove?.(m.address, d.dx, d.dy, "move");
      return;
    }
    const d = drag.current;
    if (d) {
      const v = view.current;
      d.moved = true;
      setView({ ...v, x: d.vx - (e.clientX - d.x) / v.zoom, y: d.vy - (e.clientY - d.y) / v.zoom });
      return;
    }
    const { x, y } = toWorld(e);
    const overHandle = editable && tool === "select" && onResize ? handleAt(e) : undefined;
    const sHover = tool === "select" && !e.buttons ? spacingAt(e) : undefined;
    if (sHover !== spacingHover.current) { spacingHover.current = sHover; drawOverlay(); }
    const aHover = tool === "select" && !e.buttons && !sHover ? alAt(e) : undefined;
    if (!sameHandle(aHover?.handle, alHover.current?.handle) || aHover?.onBar !== alHover.current?.onBar) { alHover.current = aHover; drawOverlay(); }
    const rHover = tool === "select" && !e.buttons && !sHover ? reorderAt(e) : undefined;
    if (rHover !== reorderHover.current) { reorderHover.current = rHover; drawOverlay(); }
    const radHover = tool === "select" && !e.buttons ? radiusAt(e) : -1;
    if ((radHover >= 0 ? radHover : undefined) !== radiusHover.current) { radiusHover.current = radHover >= 0 ? radHover : undefined; drawOverlay(); }
    const aBar = aHover && !overHandle && alEdit ? handleBar(aHover.handle, alEdit.al).axis : undefined;
    const cursor = sHover ? (sHover.axis === "x" ? "ew-resize" : "ns-resize") : aBar ? (aBar === "x" ? "ew-resize" : "ns-resize") : rHover !== undefined ? "grab" : radHover >= 0 ? "default" : tool === "select" && !e.buttons && arcHandleAt(e) ? "crosshair" : onLink && tool === "select" && linkHandleAt(e) ? "crosshair" : overHandle ? HANDLE_CURSOR[overHandle] : editable && tool === "select" && onRotate && rotateAt(e) && !labelHit(x, y) ? ROTATE_CURSOR : "";
    const protoCursor = !cursor && tool === "select" && !e.buttons && (links?.length || flows?.length) ? protoCursorAt(e) : "";
    if (wrap.current && wrap.current.style.cursor !== (protoCursor || cursor)) wrap.current.style.cursor = protoCursor || cursor;
    const badge = tool === "select" && !e.buttons ? badgeAt(e) : undefined;
    if (badge) {
      const r = wrap.current!.getBoundingClientRect();
      if (tip?.text !== badge.message) setTip({ x: e.clientX - r.left, y: e.clientY - r.top, text: badge.message!, kind: badge.kind });
      if (wrap.current) wrap.current.style.cursor = "pointer";
    } else if (tip) setTip(undefined);
    // Textwerkzeug über einem Pfad: Umriss und Startpunkt zeigen
    const tph = tool === "text" && editable && !e.buttons ? textPathAt?.(x, y, view.current.zoom) : undefined;
    if (tph?.address !== textPathHover.current?.address || (tph && textPathHover.current && tph.textPath.offset !== textPathHover.current.textPath.offset)) { textPathHover.current = tph; drawOverlay(); }
    if (tph && wrap.current) wrap.current.style.cursor = "text";
    const h = pickAt(x, y, e) ?? labelHit(x, y);
    if (e.altKey !== alt.current) alt.current = e.altKey;
    if (h?.address !== hover.current?.address || alt.current) { hover.current = h; drawOverlay(); }
  };

  /** Verschiebung zum Start, eingerastet (ohne ⌘/Strg); setzt die Hilfslinien */
  const moveDelta = (m: NonNullable<typeof moving.current>, p: { x: number; y: number }, e: React.PointerEvent) => {
    let dx = p.x - m.x, dy = p.y - m.y;
    guides.current = [];
    // ⇧: nur entlang der Achse mit der größeren Bewegung (wie in Figma)
    const lock = e.shiftKey ? (Math.abs(dx) >= Math.abs(dy) ? "x" : "y") : undefined;
    if (lock === "x") dy = 0; else if (lock === "y") dx = 0;
    if (m.box && !(e.metaKey || e.ctrlKey)) {
      const s = snapMove({ ...m.box, x: m.box.x + dx, y: m.box.y + dy }, m.targets, 5 / view.current.zoom);
      if (lock !== "y") dx += s.dx;
      if (lock !== "x") dy += s.dy;
      guides.current = s.guides.filter((gd) => !lock || gd.axis === lock);
    }
    // ganze Pixel für die linke bzw. obere Kante des bewegten Umrisses
    if (m.box && prefsRef.current.snapPixel) {
      if (lock !== "y") dx = pixelDelta(m.box.x, dx);
      if (lock !== "x") dy = pixelDelta(m.box.y, dy);
    }
    return { dx, dy };
  };

  const onPointerUp = (e: React.PointerEvent) => {
    drag.current = null;
    const pcu = pencil.current;
    if (pcu) {
      pencil.current = null;
      if (pcu.length >= 2) {
        const z = view.current.zoom, a = pcu[0]!, b = pcu[pcu.length - 1]!;
        const closed = pcu.length > 8 && Math.hypot(a.x - b.x, a.y - b.y) * z < 10;
        const v = smoothStroke(closed ? pcu.slice(0, -1) : pcu, 1.5 / z, closed);
        onPen?.(v.anchors, v.closed);
      }
      drawOverlay();
      return;
    }
    if (cdrag.current) { cdrag.current = null; drawOverlay(); return; }
    const tpp = tpPending.current;
    if (tpp) { tpPending.current = undefined; onTextOnPath?.(tpp); drawOverlay(); return; }
    if (tpdrag.current) {
      tpdrag.current = false;
      if (textPathEdit) onTextPathOffset?.(offsetAt(textPathEdit.textPath, textPathEdit.world, toWorld(e)), "end");
      drawOverlay();
      return;
    }
    const rdu = rdrag.current;
    if (rdu) { rdrag.current = null; onReorder?.(rdu.from, rdu.to, rdu.offset, "end", rdu.moved); drawOverlay(); return; }
    const adu = aldrag.current;
    if (adu) { aldrag.current = null; onAlEdit?.(adu.patch ?? {}, "end"); drawOverlay(); return; }
    const sdu = sdrag.current;
    if (sdu) { sdrag.current = null; onSpacing?.(sdu.axis, sdu.gap, "end"); drawOverlay(); return; }
    const radu = radrag.current;
    if (radu) { radrag.current = null; onRadius?.(radu.radius, "end"); drawOverlay(); return; }
    if (adrag.current) { adrag.current = null; drawOverlay(); return; }
    if (gdrag.current) { gdrag.current = null; drawOverlay(); return; }
    const vru = vrubber.current;
    if (vru) {
      vrubber.current = null;
      if (vectorEdit && vru.rect) {
        const W = vectorEdit.world;
        const hits = pointsInRect(vectorEdit.path, (q) => ({ x: W[0] * q.x + W[2] * q.y + W[4], y: W[1] * q.x + W[3] * q.y + W[5] }), vru.rect);
        setVPoints(vru.additive ? [...vmulti.current, ...hits.filter((h) => !vmulti.current.some((q) => q.sub === h.sub && q.i === h.i))] : hits);
      } else if (vmulti.current.length || vsel.current !== null) setVPoints([]);
      else onVectorEdit?.(undefined);
      drawOverlay();
      return;
    }
    const vdu = vdrag.current;
    if (vdu) {
      vdrag.current = null;
      if (vdu.moved) commitVector(vdu.path, vdu.transform);
      drawOverlay();
      return;
    }
    const gd = guideDrag.current;
    if (gd) {
      guideDrag.current = null;
      const p = toWorld(e);
      // zurück auf das Lineal bzw. aus der Fläche gezogen = entfernen
      const off = gd.axis === "x" ? p.sx < RULER : p.sy < RULER;
      const list = [...(pageGuides ?? [])];
      if (gd.index >= 0) { if (off) list.splice(gd.index, 1); else list[gd.index] = { axis: gd.axis, pos: gd.pos }; }
      else if (!off) list.push({ axis: gd.axis, pos: gd.pos });
      onGuides?.(list);
      drawOverlay();
      return;
    }
    const lk = linking.current;
    if (lk?.relink) {
      // Spitze umgehängt: auf einen Bildschirm = neues Ziel, ins Leere = Verbindung löschen (wie Figma); nur Klick = nichts
      linking.current = null;
      if (lk.moved && (lk.target || !lk.over)) onLinkEnd?.(lk.relink, lk.target?.address);
      drawOverlay();
      return;
    }
    if (lk) { linking.current = null; onLink?.(lk.from, lk.target?.address); drawOverlay(); return; }
    const fdu = flagDrag.current;
    if (fdu) {
      flagDrag.current = null;
      if (!fdu.moved) onSelect(fdu.from);
      else if (fdu.target) onFlowMove?.(fdu.from, fdu.target.address);
      drawOverlay();
      return;
    }
    if (pen.current) { pen.current.dragging = false; drawOverlay(); }
    const rz = resizing.current;
    resizing.current = null;
    if (rz?.started) { const d = resizeDelta(rz, e); onResize?.(rz.address, rz.handle, d.dx, d.dy, "end", { shift: e.shiftKey || scaleTool, alt: e.altKey, scale: scaleTool }); }
    const ro = rotating.current;
    rotating.current = null;
    if (ro?.started) onRotate?.(ro.address, rotDelta(ro, toWorld(e)), "end", { shift: e.shiftKey });
    if (guides.current.length || ro) { guides.current = []; drawOverlay(); }
    const cr = creating.current;
    creating.current = null;
    if (cr) {
      // Klick ohne Ziehen: Standardgröße 100 × 100
      if (isLineTool(cr.tool)) {
        // Klick ohne Ziehen: 100 px waagerecht
        const b = cr.end && Math.hypot(cr.end.x - cr.x, cr.end.y - cr.y) >= 2 ? cr.end : { x: cr.x + 100, y: cr.y };
        onCreate?.(cr.tool, dragRect(cr.x, cr.y, b.x, b.y, false, false), !!cr.end, { a: { x: cr.x, y: cr.y }, b });
      } else {
        const dragged = !!cr.rect && cr.rect.w >= 1 && cr.rect.h >= 1;
        onCreate?.(cr.tool, dragged ? cr.rect! : { x: cr.x, y: cr.y, w: 100, h: 100 }, dragged);
      }
      drawOverlay();
    }
    const rs = rubberStart.current, box = rubber.current;
    rubberStart.current = null; rubber.current = undefined; rubberHits.current = [];
    if (rs && box) {
      const picked = marqueeSelection(scene.hits, box, rs.parent);
      onSelectMany?.(rs.additive ? [...new Set([...(selection ?? []), ...picked])] : picked);
      drawOverlay();
    } else if (rs?.parent) onSelect(rs.parent, rs.additive);
    const m = moving.current;
    moving.current = null;
    if (m?.started) { const d = moveDelta(m, toWorld(e), e); guides.current = []; onMove?.(m.address, d.dx, d.dy, "end"); drawOverlay(); }
    else if (m?.toggle) onSelect(m.address, true);
    // Klick ohne Ziehen auf eine Ebene der Mehrfachauswahl wählt nur diese (wie in Figma); Ziehen verschiebt alle
    else if (m && (selection?.length ?? 0) > 1 && selection!.includes(m.address)) onSelect(m.address);
  };

  return (
    <div ref={wrap} className={`canvas-wrap${panning || hand ? " panning" : ""}${scaleTool ? " scaling" : ""}${tool === "comment" ? " commenting" : ""}${tool !== "select" && tool !== "comment" && !hand ? " drawing" : ""}`}
      onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp}
      onPointerLeave={() => { hover.current = undefined; setTip(undefined); onPointer?.(undefined); drawOverlay(); }} onDoubleClick={onDoubleClick}
      onContextMenu={(e) => {
        if (!onContext) return;
        const { x, y } = toWorld(e);
        const hit = tool === "pen" || tool === "pencil" || tool === "comment" ? undefined : pickAt(x, y, e);
        if (hit && !selection?.includes(hit.address) && hit.address !== selected) onSelect(hit.address);
        onContext(hit?.address, e, { x, y });
      }}>
      <canvas ref={glCanvas} style={vision !== "normal" ? { filter: `url(#vision-${vision})` } : undefined} />
      <canvas ref={overlay} className="overlay" />
      <VisionFilters />
      {tip && <div className={`marker-tip ${tip.kind}`} role="tooltip" style={{ left: tip.x + 14, top: tip.y + 12 }}>{tip.text}</div>}
      {children}
    </div>
  );
}

/** Nächster Stiftpunkt; ⇧ rastet die Richtung vom letzten Punkt in 45°-Schritten ein */
function penPoint(p: { anchors: VectorAnchor[] }, q: { x: number; y: number }, shift: boolean) {
  const r2 = (n: number) => Math.round(n * 100) / 100;
  const last = p.anchors[p.anchors.length - 1];
  if (!shift || !last) return { x: r2(q.x), y: r2(q.y) };
  const dx = q.x - last.x, dy = q.y - last.y, len = Math.hypot(dx, dy);
  const a = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
  return { x: r2(last.x + Math.cos(a) * len), y: r2(last.y + Math.sin(a) * len) };
}

/** Winkel zum Start in Grad (Bildschirm, im Uhrzeigersinn positiv) */
function rotDelta(ro: { cx: number; cy: number; a0: number }, p: { x: number; y: number }) {
  return (Math.atan2(p.y - ro.cy, p.x - ro.cx) - ro.a0) * 180 / Math.PI;
}

const ROTATE_CURSOR = `url("data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path d="M6 15a7 7 0 1 1 3 4.5" fill="none" stroke="white" stroke-width="4"/><path d="M6 15a7 7 0 1 1 3 4.5" fill="none" stroke="black" stroke-width="1.6"/><path d="M2.5 12.5 6 17l3.5-4.2z" fill="black" stroke="white" stroke-width="1"/></svg>')}") 12 12, crosshair`;

const HANDLE_CURSOR: Record<Handle, string> = { nw: "nwse-resize", se: "nwse-resize", ne: "nesw-resize", sw: "nesw-resize", n: "ns-resize", s: "ns-resize", e: "ew-resize", w: "ew-resize" };

/** Griffpunkte in Seitenkoordinaten; nur für bearbeitbare Formen außerhalb von Instanzen */
function handlePoints(h: Hit): { handle: Handle; x: number; y: number }[] {
  if (!(RESIZABLE.has(h.node.type) || h.node.type === "text" || h.node.vector) || h.address.includes(";") || h.node.locked) return [];
  const m = h.world, w = h.node.size.x, ht = h.node.size.y;
  return HANDLES.map((handle) => {
    const [fx, fy] = HANDLE_POS[handle];
    return { handle, x: m[0] * fx * w + m[2] * fy * ht + m[4], y: m[1] * fx * w + m[3] * fy * ht + m[5] };
  });
}

/** Ecken der Ebene in Seitenkoordinaten (im Uhrzeigersinn ab oben links) */
function cornerPoints(h: Hit): { x: number; y: number }[] {
  const m = h.world, w = h.node.size.x, ht = h.node.size.y;
  return [[0, 0], [w, 0], [w, ht], [0, ht]].map(([x, y]) => ({ x: m[0] * x! + m[2] * y! + m[4], y: m[1] * x! + m[3] * y! + m[5] }));
}

/** Liegt `child` (beliebig tief) unter `parent`? */
function isAncestorHit(scene: PageScene, parent: Hit, child: Hit): boolean {
  // im Inneren von Instanzen: Adressen „Instanz;Pfad/…“ beginnen mit der Adresse des Vorfahren
  if (child.address.includes(";") && (child.address.startsWith(`${parent.address};`) || child.address.startsWith(`${parent.address}/`))) return true;
  let cur: Hit | undefined = child;
  for (let i = 0; cur && i < 200; i++) {
    if (cur.parent?.id === parent.node.id) return true;
    cur = cur.parent ? scene.byAddress.get(cur.parent.id) : undefined;
  }
  return false;
}

function isChild(parent: Hit, child: Hit): boolean {
  return parent.resolved.children.some((c) => c.address === child.address);
}

const MEASURE = "#f24822";
/** Abstandsgriffe der intelligenten Auswahl (wie Figma in Pink) */
const SPACING = "#e93d82";
/** Angeheftete Annotationen und Maße */
const PINNED = "#8764b8";

/** Maßlinien mit Werten; bei angehefteten Maßen optional mit Beschriftung am ersten Wert. */
function drawMeasures(g: CanvasRenderingContext2D, v: View, list: Measure[], color: string, caption?: string) {
  list.forEach((m, i) => {
    const p1 = { x: (m.x1 - v.x) * v.zoom, y: (m.y1 - v.y) * v.zoom }, p2 = { x: (m.x2 - v.x) * v.zoom, y: (m.y2 - v.y) * v.zoom };
    g.strokeStyle = color; g.lineWidth = 1;
    g.beginPath(); g.moveTo(Math.round(p1.x) + 0.5, Math.round(p1.y) + 0.5); g.lineTo(Math.round(p2.x) + 0.5, Math.round(p2.y) + 0.5); g.stroke();
    // Endstriche
    const vert = m.axis === "y";
    for (const p of [p1, p2]) { g.beginPath(); if (vert) { g.moveTo(p.x - 3, p.y); g.lineTo(p.x + 3, p.y); } else { g.moveTo(p.x, p.y - 3); g.lineTo(p.x, p.y + 3); } g.stroke(); }
    const label = `${Math.round(m.value * 100) / 100}${caption && i === 0 ? ` · ${caption}` : ""}`;
    g.font = "600 11px Inter, system-ui, sans-serif";
    const tw = g.measureText(label).width + 8;
    const mx = (p1.x + p2.x) / 2, my = (p1.y + p2.y) / 2;
    const lx = vert ? mx + 4 : mx - tw / 2, ly = vert ? my - 9 : my + 4;
    g.fillStyle = color; g.beginPath(); g.roundRect(lx, ly, tw, 18, 3); g.fill();
    g.fillStyle = "white"; g.fillText(label, lx + 4, ly + 13);
  });
}

const MARKER = { error: "#d13438", warning: "#f7a400", info: "#8a8886" } as const;
const CHANGE = "#7c3aed";

export interface Marker { bounds: Rect; kind: "error" | "warning" | "info" | "focus" | "note" | "measure" | "change"; label?: string; dashed?: boolean; /** Ziel einer angehefteten Messung */ to?: Rect;
  /** Farbe der Annotationskategorie (Welle 14.1; sonst Violett) */
  color?: string;
  /** Befund: Text für den Hinweis am Abzeichen und die betroffene Ebene (Klick wählt sie) */
  message?: string; address?: string }

/** Prototyp-Verbindung: Quelle (Adresse) → Zielbildschirm (Adresse des obersten Frames) */
export interface ProtoLink {
  from: string; to: string; kind: "navigate" | "overlay" | "swap-overlay" | "change-to" | "scroll-to";
  /** KI-Vorschlag (Welle 10.3): gestrichelt in KI-Farbe; `off` = abgewählt (blass), `hot` = hervorgehoben */
  suggested?: boolean; off?: boolean; hot?: boolean;
  /** Welle 12.2: Lage der Aktion (nur eigene Knoten – lässt sich wählen, umhängen, löschen); `picked` = gewählte Verbindung */
  ref?: LinkRef; picked?: boolean;
}

const LINK = "#0d99ff";
/** Farbe vorgeschlagener Verbindungen (KI) */
const AI_LINK = "#9747ff";

/** Griff für Verbindungen: rechts mittig, etwas außerhalb (Bildschirmkoordinaten) */
function linkHandle(s: Rect): { x: number; y: number } {
  return { x: s.x + s.w + 12, y: s.y + s.h / 2 };
}

/** Bogen mit Pfeilspitze von der Quelle zum Ziel (Bildschirmkoordinaten); Overlays gestrichelt */
function drawLink(g: CanvasRenderingContext2D, a: Rect, b: Rect, on: boolean, kind: ProtoLink["kind"], suggested = false, hot = false, picked = false) {
  const { p0, c0, c1, p1, right } = linkCurve(a, b);
  g.save();
  g.globalAlpha = on ? 1 : 0.22;
  g.strokeStyle = suggested ? AI_LINK : LINK; g.fillStyle = suggested ? AI_LINK : LINK; g.lineWidth = hot ? 3 : on ? 2 : 1.5;
  if (suggested) g.setLineDash([5, 4]);
  else if (kind === "overlay" || kind === "swap-overlay") g.setLineDash([6, 4]);
  g.beginPath(); g.moveTo(p0.x, p0.y); g.bezierCurveTo(c0.x, c0.y, c1.x, c1.y, p1.x, p1.y); g.stroke();
  g.setLineDash([]);
  g.beginPath(); g.arc(p0.x, p0.y, 3.5, 0, Math.PI * 2); g.fill();
  const dir = right ? 1 : -1;
  g.beginPath(); g.moveTo(p1.x, p1.y); g.lineTo(p1.x - 8 * dir, p1.y - 5); g.lineTo(p1.x - 8 * dir, p1.y + 5); g.closePath(); g.fill();
  // gewählte Verbindung: Griff an der Spitze zum Umhängen
  if (picked) { g.fillStyle = "white"; g.lineWidth = 2; g.beginPath(); g.arc(p1.x, p1.y, 5, 0, Math.PI * 2); g.fill(); g.stroke(); }
  g.restore();
}

/** Startfähnchen eines Ablaufs: blaue Marke mit Dreieck und Name */
function drawFlag(g: CanvasRenderingContext2D, r: Rect, name: string, alpha = 1) {
  g.save();
  g.globalAlpha = alpha;
  g.fillStyle = LINK;
  g.beginPath(); g.roundRect(r.x, r.y, r.w, r.h, 4); g.fill();
  g.fillStyle = "white";
  g.beginPath(); g.moveTo(r.x + 7, r.y + 5); g.lineTo(r.x + 13, r.y + 9); g.lineTo(r.x + 7, r.y + 13); g.closePath(); g.fill();
  g.font = "600 11px Inter, system-ui, sans-serif";
  g.beginPath(); g.rect(r.x, r.y, r.w - 4, r.h); g.clip();
  g.fillText(name, r.x + 18, r.y + 13);
  g.restore();
}

/** Abzeichen eines Befunds: rechts oben an der Ebene (Bildschirmkoordinaten) */
function badgeCenter(s: Rect, w: number): { x: number; y: number } {
  return { x: Math.min(Math.max(s.x + s.w, 10), w - 10), y: Math.max(s.y, 10) };
}

// ---------- Simulation von Farbfehlsichtigkeit ----------

export type Vision = "normal" | "protanopia" | "deuteranopia" | "tritanopia" | "achromatopsia";

export const VISION_LABEL: Record<Vision, string> = {
  normal: "Normales Farbsehen",
  protanopia: "Protanopie (Rot-Blindheit)",
  deuteranopia: "Deuteranopie (Grün-Blindheit)",
  tritanopia: "Tritanopie (Blau-Blindheit)",
  achromatopsia: "Achromatopsie (keine Farben)",
};

/**
 * Matrizen nach Machado, Oliveira & Fernandes (2009), Schweregrad 1,0, im linearen RGB-Raum –
 * SVG-Filter rechnen standardmäßig linear (color-interpolation-filters="linearRGB").
 * Achromatopsie: relative Luminanz nach Rec. 709.
 */
const VISION_MATRIX: Record<Exclude<Vision, "normal">, number[]> = {
  protanopia: [0.152286, 1.052583, -0.204868, 0.114503, 0.786281, 0.099216, -0.003882, -0.048116, 1.051998],
  deuteranopia: [0.367322, 0.860646, -0.227968, 0.280085, 0.672501, 0.047413, -0.01182, 0.04294, 0.968881],
  tritanopia: [1.255528, -0.076749, -0.178779, -0.078411, 0.930809, 0.147602, 0.004733, 0.691367, 0.3039],
  achromatopsia: [0.2126, 0.7152, 0.0722, 0.2126, 0.7152, 0.0722, 0.2126, 0.7152, 0.0722],
};

function VisionFilters() {
  return (
    <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden>
      {Object.entries(VISION_MATRIX).map(([k, m]) => (
        <filter key={k} id={`vision-${k}`} colorInterpolationFilters="linearRGB">
          <feColorMatrix type="matrix" values={`${m.slice(0, 3).join(" ")} 0 0 ${m.slice(3, 6).join(" ")} 0 0 ${m.slice(6, 9).join(" ")} 0 0 0 0 0 1 0`} />
        </filter>
      ))}
    </svg>
  );
}
