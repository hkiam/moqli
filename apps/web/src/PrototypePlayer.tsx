/**
 * Prototyp abspielen: Bildschirme (oberste Frames) mit ihren Interaktionen – Navigieren, Varianten wechseln
 * (Klick, Hover, Drücken, nach Verzögerung), Overlays, Zurück, Links und Scrollen.
 * Übergänge laufen animiert: Auflösen, Hineinschieben, Schieben, Gleiten und Smart Animate – auch für Zurück,
 * Overlays und das Zurückspringen nach Hover und Drücken.
 */
import { matchBinding } from "./shortcuts.ts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, Dropdown, Menu, MenuDivider, MenuGroup, MenuGroupHeader, MenuItem, MenuItemRadio, MenuList, MenuPopover, MenuTrigger, Option, Popover, PopoverSurface, PopoverTrigger, Tooltip } from "@fluentui/react-components";
import { askText, notify } from "./ui.tsx";
import type { Thread } from "./Comments.tsx";
import { pinPosition } from "./commentpos.ts";
import { ChevronDownRegular, CommentRegular, OpenRegular, ArrowDownloadRegular, ArrowLeftRegular, ArrowResetRegular, DismissRegular, FullScreenMaximizeRegular, FullScreenMinimizeRegular, LinkRegular, QrCodeRegular, RecordRegular, RecordStopRegular, WeatherMoonRegular, WeatherSunnyRegular, TimelineRegular } from "@fluentui/react-icons";
import { QrCode, reachableFromPhone } from "./QrCode.tsx";
import { drawDeviceChrome } from "./devicechrome.ts";
import { cropRect, PrototypeRecorder, videoMime, type RecordKind } from "./recording.ts";
import type { Canvas, Surface } from "canvaskit-wasm";
import { boundsOfAddress, buildChildIndex, defaultModes, overlayFor, deviceChrome, isGamepadBinding, newlyPressed, planActions, SPRING_PRESETS, prototypeVariableDoc, resolveVariableAny, springEasing, type BreakpointTextLayouter, type Color, type ModeSelection, type MoqliDocument, type PaintMedia, type Node, type NodeId, type OverlaySettings, type PrototypeAction, type PrototypeTransition, type PrototypeTrigger, type ProtoValue } from "@moqli/model";
import { layouter } from "./BreakpointView.tsx";
import { CodeLayerBox, liveCodeLayers, matrixCss } from "./CodeLayer.tsx";
import type { FontService } from "./fonts.ts";
import { drawNode, ROOT_DRAW_STATE, type RenderContext } from "@moqli/render";
import { applyState, uprightScreens, chainAt, clickSuppressed, dragDirection, startsDrag, swipeTrigger, TAP_SLOP, deviceFor, deviceFrame, type DeviceFrame, type DeviceKind, findInteraction, interactionSource, interactionsOf, navigationScreen, screenHits, screensOf, scrollRange, textLink, variantHost, variantTarget, type ProtoHit, type ProtoState, type Rect } from "./prototype.ts";
import { applyCanvasProfile } from "./colorprofile.ts";
import { MediaPlayer } from "./media.ts";
import { PRESENT_BACKGROUND } from "./protosettings.ts";
import { preservedScroll, scrollTarget, videoMediaOf } from "./protoplay.ts";
import { clampPan, hotspotRects, placeScreen, PLAYER_SIZES, type PlayerSize } from "./playerview.ts";
import { PinCard } from "./PlayerComments.tsx";
import "./prototype12.css";
import { actionPlays, appearPlays, motionRunning, motionView, pageHasMotion, prefersReducedMotion, type Plays } from "./motionplay.ts";
import { bezier, DEFAULT_EASING, matchLayers, reverseTransition, sideVector, snapshot, transitionKind, tween, type Snapshot, type TransitionKind, type Tween } from "./animate.ts";

interface Props {
  ctx: RenderContext;
  pageId: NodeId;
  /** Start-Bildschirm (sonst erster Ablauf bzw. erster Frame) */
  start?: NodeId;
  onClose: () => void;
  /** Aufzeichnung für Usability-Tests: Bildschirmwechsel (oberstes Overlay bzw. Bildschirm) und Klicks (Frame-Koordinaten) */
  onTrack?: (e: TrackEvent) => void;
  /** Testmodus: eigener Inhalt links in der Leiste statt Ablauf und Bildschirmname, kein Schließen */
  bar?: React.ReactNode;
  /** Schriften, um an Variablen gebundene Texte neu zu setzen (ohne: alter Text bleibt stehen) */
  fonts?: FontService;
  /** Download der Seite als React-Projekt (ZIP), wenn die Rolle das erlaubt */
  exportUrl?: string;
  /** Code-Ziele mit Projekten (z. B. Fluent UI 2) zusätzlich im Menü App */
  codeProjects?: { id: string; name: string }[];
  /** eingebettet (iframe): kein Schließen, Link und QR-Code; stattdessen „In Moqli öffnen“ */
  embedded?: boolean;
  /** Aufnehmen als Video/GIF anbieten (Exportsperre der Datei; Standard ja) */
  canRecord?: boolean;
  /** Kommentare im Prototyp: Fäden der Seite anzeigen, neue per Klick setzen (Seitenkoordinaten) */
  comments?: {
    threads: Thread[]; onAdd?: (x: number, y: number, nodeAddress: string | undefined, body: string) => Promise<void>;
    /** Antwort auf einen Faden (Welle 12.5); ohne nur ansehen */
    onReply?: (threadId: string, body: string) => Promise<void>;
  };
  /** Basisadresse der Assets (z. B. /api/files/<id>), um Videos und Lottie abzuspielen; ohne bleibt das Standbild */
  assetBase?: string;
}

/** Laufzeitwerte des Prototyps: gesetzte Variablen und gewählte Modes (bleiben beim Navigieren erhalten) */
interface Runtime { vars: Map<string, ProtoValue>; modes: ModeSelection }
const emptyRuntime = (): Runtime => ({ vars: new Map(), modes: {} });

export type TrackEvent = { type: "screen"; screen: NodeId } | { type: "click"; screen: NodeId; x: number; y: number; hit: boolean };

interface Layer { id: NodeId; scale: number; ox: number; oy: number; hits: ProtoHit[]; rect: Rect; /** Overlay als Sheet von unten */ sheet?: { grabber: boolean }; /** Overlay: Abdunkeln dahinter (null = keins) */ backdrop?: Color | null; /** Overlay: Klick außerhalb schließt nicht */ keepOnOutside?: boolean }
/** Sheet-Overlay: Rastpunkte (Anteile der Bildschirmhöhe), aktueller Rastpunkt, Griff, Wegwischen */
interface SheetState { detents: number[]; index: number; grabber: boolean; dismissible: boolean }
/** laufende Zeigergeste: Kante (zurück), Sheet ziehen, Scrollen, Wischen, „Ziehen“ (Auslöser) */
interface Gesture {
  x0: number; y0: number; t0: number; dx: number; dy: number;
  at: { layer: Layer; chain: ProtoHit[] } | undefined;
  mode?: "edge" | "sheet" | "scroll" | "swipe" | "drag";
  scroll?: { id: NodeId; dir: "vertical" | "horizontal" | "both"; start: { x: number; y: number }; range: { x: number; y: number } };
  /** Überziehen am Anfang einer Liste (Ziehen zum Aktualisieren), in Bildschirm-Einheiten */
  pull: number;
  long?: number;
  consumed: boolean;
}

/** Wert federnd von `from` nach `to` führen (für Einrasten und Tastatur) */
function springValue(from: number, to: number, set: (v: number) => void, spring = SPRING_PRESETS["ios-snappy"]): () => void {
  const { ease, duration } = springEasing(spring);
  const t0 = performance.now();
  let raf = 0;
  const step = (now: number) => {
    const p = Math.min(1, (now - t0) / (duration * 1000));
    set(from + (to - from) * ease(p));
    if (p < 1) raf = requestAnimationFrame(step);
  };
  raf = requestAnimationFrame(step);
  return () => cancelAnimationFrame(raf);
}
/** Varianten-Änderungen einer Aktion samt Übergang (für das Zurückspringen nach Hover und Drücken) */
interface Undo { changes: [string, NodeId | undefined][]; tr?: PrototypeTransition }
interface Shown { view: RenderContext; layers: Layer[]; device: DeviceFrame | undefined }
interface Smart { from: Snapshot; to: Snapshot; match: Map<NodeId, NodeId> }
interface Anim {
  from: Shown; to: Shown; tr: PrototypeTransition; start: number; ease: (t: number) => number;
  kind: TransitionKind;
  /** Smart Animate: je Ebenen-Index die aufgelösten Bäume und ihre Zuordnung */
  smart?: Map<number, Smart>;
}
interface LayerOpts { dx?: number; dy?: number; alpha?: number; dim?: number; clip?: boolean; root?: Node; leaving?: Tween["leaving"]; fromRc?: RenderContext }

/** Übergang zwischen zwei gezeigten Ständen vorbereiten (undefined: sofort) */
function startAnim(from: Shown, to: Shown, tr: PrototypeTransition): Anim | undefined {
  // Feder: Dauer und Verlauf aus der Feder
  const spring = tr.spring ? springEasing(tr.spring) : undefined;
  if (spring) tr = { ...tr, duration: spring.duration };
  if (tr.type === "instant" || !(tr.duration > 0) || !from.layers.length || !to.layers.length) return undefined;
  const kind = transitionKind(from.layers.map((l) => l.id), to.layers.map((l) => l.id));
  let smart: Map<number, Smart> | undefined;
  if (tr.type === "smart-animate" && (kind === "screen" || kind === "state")) {
    smart = new Map();
    const pairs = kind === "screen" ? [[0, from.layers[0]!.id, to.layers[0]!.id] as const] : to.layers.map((l, i) => [i, l.id, l.id] as const);
    for (const [i, a, b] of pairs) {
      // unveränderte Ebenen nicht auflösen
      if (kind === "state" && from.view.doc === to.view.doc) continue;
      const f = snapshot(from.view.doc, a, from.view.children), t = snapshot(to.view.doc, b, to.view.children);
      smart.set(i, { from: f, to: t, match: matchLayers(f, t) });
    }
  }
  return { from, to, tr, kind, smart, start: performance.now(), ease: spring?.ease ?? bezier(tr.easing ?? DEFAULT_EASING) };
}

const DEVICES: [DeviceKind | "auto", string][] = [["auto", "Gerät automatisch"], ["phone", "Smartphone"], ["tablet", "Tablet"], ["desktop", "Browserfenster"], ["none", "Ohne Rahmen"]];

const emptyState = (): ProtoState => ({ variants: new Map(), scroll: new Map() });

/** Exportziele für die gespielte Seite */
const EXPORTS = [
  { id: "react", label: "React (Web, PWA)", hint: "Vite · TS" },
  { id: "expo", label: "React Native (Expo)", hint: "iOS · Android" },
  { id: "swiftui", label: "SwiftUI", hint: "iPhone · iPad" },
  { id: "compose", label: "Jetpack Compose", hint: "Android" },
] as const;

function download(url: string) {
  const a = document.createElement("a");
  a.href = url; a.download = ""; document.body.append(a); a.click(); a.remove();
}

export function PrototypePlayer({ ctx: ctxIn, pageId, start, onClose, onTrack, bar, fonts, exportUrl, codeProjects, embedded, canRecord = true, comments, assetBase }: Props) {
  /** Kommentarmodus (C): Pins zeigen, Klick setzt einen neuen Kommentar */
  const [commentMode, setCommentMode] = useState(false);
  const [openPin, setOpenPin] = useState<string>();
  // gespiegelte oder gedrehte Bildschirme aufrecht zeigen (der Player rechnet mit reiner Verschiebung)
  const ctx = useMemo(() => uprightScreens(ctxIn, pageId), [ctxIn, pageId]);
  const { frames, flows } = useMemo(() => screensOf(ctx, pageId), [ctx, pageId]);
  // Start auf einer inneren Ebene (Link, Auswahl): deren Bildschirm
  const first = (start ? navigationScreen(ctx, start)?.screen : undefined) ?? flows[0]?.id ?? frames[0]?.id;
  const [screen, setScreen] = useState<NodeId | undefined>(first);
  const [history, setHistory] = useState<NodeId[]>([]);
  /** Übergänge zu den Einträgen in `history` bzw. zu offenen Overlays (für den Rückweg) */
  const historyTr = useRef<(PrototypeTransition | undefined)[]>([]);
  const [overlays, setOverlays] = useState<NodeId[]>([]);
  /** Auslöser je Overlay (Lage „Manuell“): Ebene, in der er lag, und sein Rechteck in deren Einheiten */
  const [anchors, setAnchors] = useState<Map<NodeId, { layer: number; rect: { x: number; y: number; w: number; h: number } }>>(new Map());
  const overlayTr = useRef(new Map<NodeId, PrototypeTransition>());
  const [overlaySettings, setOverlaySettings] = useState<Map<NodeId, OverlaySettings>>(() => new Map());
  const [sheets, setSheets] = useState<Map<NodeId, SheetState>>(() => new Map());
  /** Versatz des obersten Sheets beim Ziehen und Einrasten (Bildschirm-Einheiten, positiv = nach unten) */
  const [sheetDy, setSheetDy] = useState(0);
  const sheetAnim = useRef<() => void>(undefined);
  /** Bildschirmtastatur: 0 verborgen … 1 ganz eingeblendet */
  const [kb, setKb] = useState(0);
  const kbNow = useRef(0);
  const kbWant = useRef(0);
  const kbAnim = useRef<() => void>(undefined);
  const setKeyboard = useCallback((mode: "show" | "hide" | "toggle") => {
    const to = mode === "toggle" ? (kbWant.current ? 0 : 1) : mode === "show" ? 1 : 0;
    if (to === kbWant.current) return;
    kbWant.current = to;
    kbAnim.current?.();
    kbAnim.current = springValue(kbNow.current, to, (v) => { kbNow.current = v; setKb(v); }, SPRING_PRESETS["ios-smooth"]);
  }, []);
  const [state, setState] = useState<ProtoState>(emptyState);
  const [size, setSize] = useState({ w: 0, h: 0, dpr: 1 });
  const pageDevice = ctx.doc.nodes[pageId]?.prototype?.device;
  // Gerät und Hintergrund stehen im Dokument an der Seite (Welle 12.1); die Auswahl im Player gilt nur für diese Sitzung
  const [deviceChoice, setDeviceChoice] = useState<DeviceKind | "auto">(pageDevice ?? "auto");
  useEffect(() => setDeviceChoice(pageDevice ?? "auto"), [pageDevice]);
  const chooseDevice = (d: DeviceKind | "auto") => setDeviceChoice(d);
  const stageBg = ctx.doc.nodes[pageId]?.prototype?.background ?? PRESENT_BACKGROUND;
  // Größe auf der Bühne (Welle 12.5): Passend, Breite füllen, 100 % – je Browser gemerkt
  const [sizeMode, setSizeMode] = useState<PlayerSize>(() => {
    try { const v = localStorage.getItem("moqli.proto.size"); if (PLAYER_SIZES.some(([k]) => k === v)) return v as PlayerSize; } catch { /* privat */ }
    return "fit";
  });
  const chooseSize = (m: PlayerSize) => { setSizeMode(m); try { localStorage.setItem("moqli.proto.size", m); } catch { /* privat */ } };
  /** Verschiebung bei Überstand (Mausrad außerhalb von Scrollbereichen), gilt für den Bildschirm, auf dem sie entstand */
  const [pan, setPan] = useState<{ screen?: NodeId; mode?: PlayerSize; x: number; y: number }>({ x: 0, y: 0 });
  const panMax = useRef({ x: 0, y: 0 });
  const wrap = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const [fullscreen, setFullscreen] = useState(false);
  useEffect(() => {
    const on = () => setFullscreen(document.fullscreenElement === root.current);
    document.addEventListener("fullscreenchange", on);
    return () => { document.removeEventListener("fullscreenchange", on); if (document.fullscreenElement && document.fullscreenElement === root.current) document.exitFullscreen().catch(() => {}); };
  }, []);
  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else void root.current?.requestFullscreen?.().catch(() => {});
  }, []);
  const canvasEl = useRef<HTMLCanvasElement>(null);
  const profileRef = useRef(ctx.doc.colorProfile);
  profileRef.current = ctx.doc.colorProfile;
  /** Systemleisten des Geräts (Statusleiste, Aussparung, Home-Indikator) über dem Bildschirm */
  const chromeEl = useRef<HTMLCanvasElement>(null);
  /** Laufende Aufnahme (Video/GIF); der Player meldet ihr jedes gezeichnete Bild */
  const [recorder, setRecorder] = useState<PrototypeRecorder>();
  const captureRef = useRef<PrototypeRecorder | undefined>(undefined);
  captureRef.current = recorder;
  const surface = useRef<Surface | null>(null);
  // Bewegtbilder (Video, Lottie) in Bildfüllungen; wird ein Bewegtbild bereit, zeichnet der Player neu
  const [mediaRev, setMediaRev] = useState(0);
  // im Effekt angelegt (nicht useMemo): StrictMode räumt einmal zusätzlich auf, ein entsorgter Player bliebe sonst stehen
  const [media, setMedia] = useState<MediaPlayer>();
  useEffect(() => {
    if (!assetBase) return;
    const m = new MediaPlayer(ctx.ck, async (h) => {
      const res = await fetch(`${assetBase}/assets/${h}`);
      if (!res.ok) throw new Error(`Asset ${h} fehlt`);
      return res.blob();
    }, () => setMediaRev((x) => x + 1), (w, h) => ctx.ck.MakeSurface(w, h)); // Lottie auf der CPU: eine zweite GPU-Fläche stört die WebGL-Fläche des Players
    setMedia(m);
    return () => { m.dispose(); setMedia(undefined); };
  }, [ctx.ck, assetBase]);
  const stateRef = useRef(state);
  stateRef.current = state;

  // Variablen und Modes: gebundene Farben, Zahlen, Sichtbarkeit und Texte nachziehen
  const [runtime, setRuntime] = useState<Runtime>(emptyRuntime);
  const runtimeRef = useRef(runtime);
  runtimeRef.current = runtime;
  const varResult = useMemo(() => prototypeVariableDoc(ctx.doc, runtime.vars, runtime.modes), [ctx.doc, runtime]);
  const [textLay, setTextLay] = useState<{ doc: MoqliDocument; lay: BreakpointTextLayouter }>();
  const textIds = Object.keys(varResult.texts);
  useEffect(() => {
    if (!fonts || !textIds.length || !screen) return;
    let off = false;
    void layouter(fonts, varResult.doc, screen, ctx.children).then((lay) => { if (!off && lay) setTextLay({ doc: varResult.doc, lay }); });
    return () => { off = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fonts, varResult, screen]);
  const varCtx = useMemo((): RenderContext => {
    const texts = varResult.texts;
    if (varResult.doc === ctx.doc && !Object.keys(texts).length) return ctx;
    const lay = textLay?.doc === varResult.doc ? textLay.lay : undefined;
    const doc = { ...varResult.doc, paths: { ...varResult.doc.paths } };
    const prev = ctx.textHook;
    const textHook = Object.keys(texts).length ? (n: Node): Node => {
      const base = prev ? prev(n) : n;
      const chars = texts[n.id];
      if (chars === undefined || !base.text) return base;
      const next: Node = { ...base, text: { ...base.text, characters: chars, runs: undefined } };
      const r = lay?.(next);
      if (!r) return base;
      Object.assign(doc.paths, r.paths);
      return { ...next, size: r.size, derived: { ...(base.derived ?? {}), text: r.derived } };
    } : prev;
    return { ...ctx, doc, children: buildChildIndex(doc), ...(textHook ? { textHook } : {}) };
  }, [ctx, varResult, textLay]);

  const view = useMemo(() => applyState(varCtx, state), [varCtx, state]);
  // Kommentar-Pins an der aktuellen Lage ihrer Ebene (Altkommentare: gespeicherte Position)
  const pinAt = useMemo(() => {
    const m = new Map<string, { x: number; y: number }>();
    for (const t of comments?.threads ?? []) {
      const at = pinPosition(t.root, (a) => boundsOfAddress(view.doc, a, view.children));
      if (at) m.set(t.root.id, at);
    }
    return m;
  }, [comments?.threads, view]);

  // Hell/Dunkel: Collection mit einem hellen und einem dunklen Mode (z. B. „Thema“: Hell, Dunkel)
  const theme = useMemo(() => {
    for (const c of Object.values(ctx.doc.variableCollections)) {
      const dark = c.modes.find((m) => /dunkel|dark|nacht|night/i.test(m.name));
      const light = c.modes.find((m) => /hell|light|tag|day/i.test(m.name));
      if (dark && light) return { collectionId: c.id, light: light.id, dark: dark.id, defaultId: c.defaultModeId ?? c.modes[0]!.id };
    }
    return undefined;
  }, [ctx.doc.variableCollections]);
  const isDark = !!theme && (runtime.modes[theme.collectionId] ?? theme.defaultId) === theme.dark;
  const toggleTheme = useCallback(() => {
    if (!theme) return;
    const rt = runtimeRef.current;
    const cur = rt.modes[theme.collectionId] ?? theme.defaultId;
    const next: Runtime = { vars: rt.vars, modes: { ...rt.modes, [theme.collectionId]: cur === theme.dark ? theme.light : theme.dark } };
    runtimeRef.current = next;
    setRuntime(next);
  }, [theme]);

  // Gerät und Rahmen für den aktuellen Bildschirm
  const device: DeviceFrame | undefined = useMemo(() => {
    const base = screen ? view.doc.nodes[screen] : undefined;
    return base ? deviceFrame(deviceFor(deviceChoice, base.size.x, base.device), base.size.x, base.size.y, base.device) : undefined;
  }, [view, screen, deviceChoice]);

  // Bildschirm samt Rahmen einpassen (höchstens 100 %); Overlays mittig im Bildschirm
  const layers = useMemo((): Layer[] => {
    if (!screen || !size.w || !device) return [];
    const base = view.doc.nodes[screen];
    if (!base) return [];
    const pad = 24, d = device.inset;
    const fullW = base.size.x + d.left + d.right, fullH = base.size.y + d.top + d.bottom;
    const place = placeScreen(sizeMode, size, { w: fullW, h: fullH }, pad, pan.screen === screen && pan.mode === sizeMode ? pan : { x: 0, y: 0 });
    panMax.current = place.maxPan;
    const scale = place.scale;
    const bx = place.x + d.left * scale;
    const by = place.y + d.top * scale;
    const screenRect = { x: bx, y: by, w: base.size.x * scale, h: base.size.y * scale };
    const out: Layer[] = [];
    for (const [i, id] of [screen, ...overlays].entries()) out.push(...((): Layer[] => {
      const n = view.doc.nodes[id];
      if (!n) return [];
      const sh = i > 0 ? sheets.get(id) : undefined;
      if (sh) {
        // Sheet: unten am Bildschirm, Höhe aus dem Rastpunkt (beim Ziehen verschoben)
        const units = Math.max(0, (sh.detents[sh.index] ?? 0.5) * base.size.y - (i === overlays.length ? sheetDy : 0));
        const hh = Math.min(units, base.size.y) * scale;
        const oy = screenRect.y + screenRect.h - hh;
        const ox = screenRect.x + (screenRect.w - n.size.x * scale) / 2;
        return [{ id, scale, ox, oy, hits: screenHits(view, id), rect: { x: screenRect.x, y: oy, w: screenRect.w, h: hh }, sheet: { grabber: sh.grabber } }];
      }
      const w = n.size.x * scale, h = n.size.y * scale;
      if (i === 0) return [{ id, scale, ox: bx, oy: by, hits: screenHits(view, id), rect: { x: bx, y: by, w, h } }];
      // Overlay: Lage und Versatz aus den Einstellungen des Ziel-Frames
      const ov = overlaySettings.get(id) ?? n.prototype?.overlay;
      const anchor = ov?.position === "manual" ? anchors.get(id) : undefined, from = anchor ? out[anchor.layer] : undefined;
      const pos = ov?.position === "manual" && !from ? "center" : ov?.position ?? "center";
      const ax = pos.endsWith("left") ? 0 : pos.endsWith("right") ? screenRect.w - w : (screenRect.w - w) / 2;
      const ay = pos.startsWith("top") ? 0 : pos.startsWith("bottom") ? screenRect.h - h : (screenRect.h - h) / 2;
      // Manuell: unter dem Auslöser, linksbündig, in der Ebene, in der er lag
      const ox = from ? from.ox + (anchor!.rect.x + (ov?.offset?.x ?? 0)) * from.scale : screenRect.x + ax + (ov?.offset?.x ?? 0) * scale;
      const oy = from ? from.oy + (anchor!.rect.y + anchor!.rect.h + (ov?.offset?.y ?? 0)) * from.scale : screenRect.y + ay + (ov?.offset?.y ?? 0) * scale;
      return [{ id, scale, ox, oy, hits: screenHits(view, id), rect: { x: ox, y: oy, w, h }, ...(ov?.background !== undefined ? { backdrop: ov.background } : {}), ...(ov?.closeOnOutside === false ? { keepOnOutside: true } : {}) }];
    })());
    return out;
  }, [view, screen, overlays, size, device, sheets, sheetDy, anchors, overlaySettings, sizeMode, pan]);
  const layersRef = useRef<Layer[]>([]);
  layersRef.current = layers;

  useEffect(() => {
    const c = chromeEl.current;
    if (!c) return;
    const dpr = size.dpr || 1;
    c.width = Math.round(size.w * dpr); c.height = Math.round(size.h * dpr);
    c.style.width = `${size.w}px`; c.style.height = `${size.h}px`;
    const g = c.getContext("2d");
    if (!g) return;
    g.clearRect(0, 0, c.width, c.height);
    const base = layers[0], node = base ? view.doc.nodes[base.id] : undefined;
    const setting = device?.setting;
    if (!base || !node || !setting) return;
    const chrome = deviceChrome({ ...setting, ...(isDark && !setting.statusBar ? { statusBar: "light" as const } : {}) }, node.size.x, node.size.y);
    if (!chrome) return;
    g.setTransform(dpr * base.scale, 0, 0, dpr * base.scale, base.ox * dpr, base.oy * dpr);
    drawDeviceChrome(g, chrome, node.size.x, node.size.y);
  }, [layers, device, size, view, isDark]);

  // ---------- Zeichnen ----------
  useEffect(() => {
    const el = wrap.current!;
    const resize = () => {
      const dpr = window.devicePixelRatio || 1;
      const w = el.clientWidth, h = el.clientHeight;
      const c = canvasEl.current;
      if (!c) return; // Player wird gerade abgebaut
      c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
      c.style.width = `${w}px`; c.style.height = `${h}px`;
      surface.current?.delete();
      surface.current = ctx.ck.MakeWebGLCanvasSurface(c) ?? ctx.ck.MakeSWCanvasSurface(c);
      applyCanvasProfile(c, profileRef.current);
      setSize({ w, h, dpr });
    };
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    resize();
    return () => { ro.disconnect(); surface.current?.delete(); surface.current = null; };
  }, [ctx.ck]);
  // Farbprofil wechselt (vor dem Zeichnen-Effekt, der danach neu zeichnet)
  useEffect(() => { if (canvasEl.current && surface.current) applyCanvasProfile(canvasEl.current, ctx.doc.colorProfile); }, [ctx.doc.colorProfile]);

  // ---------- Übergänge ----------
  /** Übergang der nächsten Zustandsänderung (von einer Aktion gesetzt, beim Zeichnen verbraucht) */
  const pending = useRef<{ tr: PrototypeTransition; at: number } | undefined>(undefined);
  const animate = (tr: PrototypeTransition | undefined) => { pending.current = tr ? { tr, at: performance.now() } : undefined; };
  const shown = useRef<Shown | undefined>(undefined);
  const anim = useRef<Anim | undefined>(undefined);
  // ---------- Motion (Welle 16.3): Animationen beim Erscheinen und über „Animation abspielen“ ----------
  const plays = useRef<Plays>(new Map());
  const shownIds = useRef<NodeId[]>([]);
  const [motionRev, setMotionRev] = useState(0);
  const hasMotion = useMemo(() => pageHasMotion(ctx, pageId), [ctx, pageId]);
  // Bewegung reduzieren (Systemeinstellung) überspringt Animationen; im Player umschaltbar, je Browser gemerkt
  const [skipMotion, setSkipMotion] = useState<boolean>(() => {
    try { const v = localStorage.getItem("moqli.proto.motion"); if (v === "skip" || v === "play") return v === "skip"; } catch { /* privat */ }
    return prefersReducedMotion();
  });
  const skipRef = useRef(skipMotion);
  skipRef.current = skipMotion;
  const toggleMotion = () => setSkipMotion((v) => {
    try { localStorage.setItem("moqli.proto.motion", v ? "play" : "skip"); } catch { /* privat */ }
    plays.current = new Map(); shownIds.current = []; setMotionRev((x) => x + 1);
    return !v;
  });
  const withMotion = (sh: Shown, t: number): Shown => (plays.current.size ? { ...sh, view: motionView(sh.view, plays.current, t) } : sh);

  useEffect(() => {
    const s = surface.current;
    if (!s) return;
    const now: Shown = { view, layers, device };
    const prev = shown.current;
    // Gleicher Stand (z. B. doppelter Effekt im Entwicklungsmodus): laufenden Übergang weiterzeichnen
    if (!prev || prev.view !== view || prev.layers !== layers || prev.device !== device || !shownIds.current.length) {
      const p = pending.current;
      pending.current = undefined;
      const tr = p && prev && performance.now() - p.at < 1000 ? p.tr : undefined;
      const t0 = performance.now();
      // Ausgang mit dem gerade gezeigten Animationsstand; neu erscheinende Animationen starten nach dem Übergang und
      // stehen bis dahin auf ihrem ersten Bild (Smart Animate landet so ohne Sprung darauf)
      const from = prev && tr ? withMotion(prev, t0) : undefined;
      const wait = tr && tr.type !== "instant" ? (tr.spring ? springEasing(tr.spring).duration : tr.duration) * 1000 : 0;
      const ids = layers.map((l) => l.id);
      plays.current = appearPlays(view, ids, shownIds.current, plays.current, t0 + wait, skipRef.current);
      shownIds.current = ids;
      anim.current = from && tr ? startAnim(from, withMotion(now, t0), tr) : undefined;
      shown.current = now;
    }
    const { ck } = ctx;
    const drawChrome = (canvas: Canvas, base: Layer | undefined, dev: DeviceFrame | undefined) => {
      if (!base || !dev || dev.kind === "none") return;
      const s0 = base.scale, d = dev.inset;
      const outer = ck.XYWHRect(base.rect.x - d.left * s0, base.rect.y - d.top * s0, base.rect.w + (d.left + d.right) * s0, base.rect.h + (d.top + d.bottom) * s0);
      const p = new ck.Paint();
      p.setAntiAlias(true);
      canvas.save();
      canvas.scale(size.dpr, size.dpr);
      p.setColor(dev.kind === "desktop" ? ck.Color4f(0.2, 0.2, 0.22, 1) : ck.Color4f(0.05, 0.05, 0.06, 1));
      canvas.drawRRect(ck.RRectXY(outer, dev.outerRadius * s0, dev.outerRadius * s0), p);
      p.setStyle(ck.PaintStyle.Stroke);
      p.setStrokeWidth(1);
      p.setColor(ck.Color4f(0.36, 0.36, 0.4, 1));
      canvas.drawRRect(ck.RRectXY(outer, dev.outerRadius * s0, dev.outerRadius * s0), p);
      p.setStyle(ck.PaintStyle.Fill);
      if (dev.kind === "desktop" && dev.window === "windows") {
        // Fensterknöpfe rechts: Minimieren, Maximieren, Schließen
        const cy = outer[1]! + (d.top * s0) / 2, u = Math.max(4, d.top * s0 * 0.16);
        p.setColor(ck.Color4f(0.85, 0.85, 0.87, 1));
        p.setStyle(ck.PaintStyle.Stroke); p.setStrokeWidth(Math.max(1, s0));
        const right = outer[2]! - 18 * s0;
        canvas.drawLine(right - 2 * u, cy - u, right, cy + u, p); canvas.drawLine(right, cy - u, right - 2 * u, cy + u, p);
        canvas.drawRect(ck.XYWHRect(right - 6 * u, cy - u, 2 * u, 2 * u), p);
        canvas.drawLine(right - 11 * u, cy, right - 9 * u, cy, p);
        p.setStyle(ck.PaintStyle.Fill);
      } else if (dev.kind === "desktop") {
        // Fensterknöpfe und Adresszeile
        const cy = outer[1]! + (d.top * s0) / 2, r = Math.max(3, d.top * s0 * 0.14);
        [[1, 0.37, 0.34], [1, 0.74, 0.18], [0.16, 0.79, 0.25]].forEach(([cr, cg, cb], k) => {
          p.setColor(ck.Color4f(cr!, cg!, cb!, 1));
          canvas.drawCircle(outer[0]! + 14 * s0 + r + k * (r * 3.2), cy, r, p);
        });
        if (dev.window !== "macos") {
          const bw = Math.min(outer[2]! - outer[0]! - 160 * s0, 640 * s0);
          p.setColor(ck.Color4f(0.12, 0.12, 0.13, 1));
          const barH = d.top * s0 * 0.56;
          canvas.drawRRect(ck.RRectXY(ck.XYWHRect((outer[0]! + outer[2]!) / 2 - bw / 2, cy - barH / 2, bw, barH), barH / 2, barH / 2), p);
        }
      }
      canvas.restore();
      p.delete();
    };
    const drawNotch = (canvas: Canvas, base: Layer | undefined, dev: DeviceFrame | undefined) => {
      if (!base || dev?.kind !== "phone" || dev.setting) return;
      const s0 = base.scale;
      const w = Math.min(base.rect.w * 0.3, 126 * s0), h = Math.max(8, base.rect.w * 0.075);
      const p = new ck.Paint();
      p.setAntiAlias(true);
      p.setColor(ck.Color4f(0, 0, 0, 1));
      canvas.save();
      canvas.scale(size.dpr, size.dpr);
      canvas.drawRRect(ck.RRectXY(ck.XYWHRect(base.rect.x + base.rect.w / 2 - w / 2, base.rect.y + h * 0.45, w, h), h / 2, h / 2), p);
      canvas.restore();
      p.delete();
    };
    const screenClip = (base: Layer | undefined, dev: DeviceFrame | undefined) =>
      base ? ck.RRectXY(ck.XYWHRect(base.rect.x, base.rect.y, base.rect.w, base.rect.h), (dev?.screenRadius ?? 0) * base.scale, (dev?.screenRadius ?? 0) * base.scale) : undefined;

    /** Eine Ebene (Bildschirm oder Overlay) zeichnen, optional verschoben, halbtransparent oder als Zwischenstand */
    const drawLayer = (canvas: Canvas, rc: RenderContext, l: Layer, i: number, clip: Float32Array | undefined, o: LayerOpts = {}) => {
      const n = o.root ?? rc.doc.nodes[l.id];
      if (!n) return;
      canvas.save();
      canvas.scale(size.dpr, size.dpr);
      if (o.clip && clip) canvas.clipRRect(clip, ck.ClipOp.Intersect, true);
      const dim = i > 0 ? (o.dim ?? 1) : (o.dim ?? 0);
      const back = l.backdrop === undefined ? { r: 0, g: 0, b: 0, a: 0.4 } : l.backdrop;
      if (dim > 0.001 && clip && back) {
        const p = new ck.Paint();
        p.setColor(ck.Color4f(back.r, back.g, back.b, back.a * dim));
        canvas.drawRRect(clip, p);
        p.delete();
      }
      if (l.sheet) {
        // Sheet: Fläche mit runden oberen Ecken, Inhalt darin beschnitten
        const r = 12 * l.scale;
        const rr = ck.RRectXY(ck.XYWHRect(l.rect.x + (o.dx ?? 0), l.rect.y + (o.dy ?? 0), l.rect.w, l.rect.h + r), r, r);
        canvas.clipRRect(rr, ck.ClipOp.Intersect, true);
        const p = new ck.Paint();
        p.setAlphaf(1);
        p.setColor(isDark ? ck.Color4f(0.11, 0.11, 0.12, 1) : ck.Color4f(1, 1, 1, 1));
        canvas.drawRRect(rr, p);
        p.delete();
      }
      const alpha = o.alpha ?? 1;
      if (alpha > 0.001) {
        canvas.save();
        canvas.translate(l.ox + (o.dx ?? 0), l.oy + (o.dy ?? 0));
        canvas.scale(l.scale, l.scale);
        if (i === 0 && device?.screenRadius) canvas.clipRRect(ck.RRectXY(ck.XYWHRect(0, 0, n.size.x, n.size.y), device.screenRadius, device.screenRadius), ck.ClipOp.Intersect, true);
        else canvas.clipRect(ck.XYWHRect(0, 0, n.size.x, n.size.y), ck.ClipOp.Intersect, true);
        if (alpha < 0.999) { const p = new ck.Paint(); p.setAlphaf(alpha); canvas.saveLayer(p); p.delete(); }
        canvas.translate(-n.transform[4], -n.transform[5]);
        drawNode(rc, canvas, n, { ...ROOT_DRAW_STATE });
        if (o.leaving && o.fromRc) {
          canvas.translate(n.transform[4], n.transform[5]);
          for (const { world, node } of o.leaving) {
            canvas.save();
            canvas.concat([world[0], world[2], world[4], world[1], world[3], world[5], 0, 0, 1]);
            drawNode(o.fromRc, canvas, node, { ...ROOT_DRAW_STATE });
            canvas.restore();
          }
        }
        canvas.restore();
        if (l.sheet?.grabber) {
          const p = new ck.Paint();
          p.setAntiAlias(true);
          p.setColor(isDark ? ck.Color4f(1, 1, 1, 0.3) : ck.Color4f(0, 0, 0, 0.22));
          const gw = 36 * l.scale, gh = 5 * l.scale;
          canvas.drawRRect(ck.RRectXY(ck.XYWHRect(l.rect.x + (o.dx ?? 0) + l.rect.w / 2 - gw / 2, l.rect.y + (o.dy ?? 0) + 5 * l.scale, gw, gh), gh / 2, gh / 2), p);
          p.delete();
        }
      }
      canvas.restore();
    };

    /** Bildschirmtastatur unten im Bildschirm (iOS bzw. Android), k = 0…1 eingeblendet */
    const drawKeyboard = (canvas: Canvas, base: Layer | undefined, dev: DeviceFrame | undefined, k: number) => {
      if (!base || k <= 0.001) return;
      const s0 = base.scale;
      const android = /android|pixel|galaxy/i.test(dev?.setting?.profile ?? "");
      const tablet = dev?.kind === "tablet";
      const H = (tablet ? 313 : android ? 270 : 291) * s0;
      const x = base.rect.x, w = base.rect.w, y = base.rect.y + base.rect.h - H * k;
      canvas.save();
      canvas.scale(size.dpr, size.dpr);
      const clip = screenClip(base, dev);
      if (clip) canvas.clipRRect(clip, ck.ClipOp.Intersect, true);
      const p = new ck.Paint();
      p.setAntiAlias(true);
      p.setColor(isDark ? ck.Color4f(0.17, 0.17, 0.18, 1) : android ? ck.Color4f(0.93, 0.93, 0.95, 1) : ck.Color4f(0.82, 0.83, 0.86, 1));
      canvas.drawRect(ck.XYWHRect(x, y, w, H), p);
      const rows = [10, 9, 7];
      const pad = 3 * s0, gap = 6 * s0;
      const bottom = (tablet ? 8 : 34) * s0;
      const rowH = (H - bottom - 8 * s0 - gap * 3) / 4;
      const keyW = (w - 2 * pad - gap * 9) / 10;
      const key = (kx: number, ky: number, kw: number, special = false) => {
        p.setColor(isDark ? (special ? ck.Color4f(0.27, 0.27, 0.28, 1) : ck.Color4f(0.42, 0.42, 0.44, 1)) : special ? ck.Color4f(0.68, 0.7, 0.74, 1) : ck.Color4f(1, 1, 1, 1));
        canvas.drawRRect(ck.RRectXY(ck.XYWHRect(kx, ky, kw, rowH), 5 * s0, 5 * s0), p);
      };
      rows.forEach((n, r) => {
        const ky = y + 8 * s0 + r * (rowH + gap);
        const rowW = n * keyW + (n - 1) * gap;
        let kx = x + (w - rowW) / 2;
        if (r === 2) { key(x + pad, ky, keyW * 1.3, true); key(x + w - pad - keyW * 1.3, ky, keyW * 1.3, true); }
        for (let i = 0; i < n; i++) { key(kx, ky, keyW); kx += keyW + gap; }
      });
      const ky = y + 8 * s0 + 3 * (rowH + gap);
      key(x + pad, ky, keyW * 2.4, true);
      key(x + pad + keyW * 2.4 + gap, ky, w - 2 * pad - keyW * 4.8 - 2 * gap);
      key(x + w - pad - keyW * 2.4, ky, keyW * 2.4, true);
      canvas.restore();
      p.delete();
    };
    // varCtx trägt den Text-Hook für an Variablen gebundene Texte
    const mediaFrame = media ? (m: PaintMedia) => media.frame(m) : undefined;
    const rcOf = (v: Shown["view"]): RenderContext => ({ ...varCtx, doc: v.doc, children: v.children, ...(mediaFrame ? { mediaFrame } : {}) });
    const drawAll = (canvas: Canvas, sh: Shown, o: (i: number) => LayerOpts = () => ({})) => {
      const rc = rcOf(sh.view), clip = screenClip(sh.layers[0], sh.device);
      sh.layers.forEach((l, i) => drawLayer(canvas, rc, l, i, clip, o(i)));
    };

    /** Ein Übergangsbild bei Fortschritt t (0…1, mit Verlaufskurve) */
    const drawAnim = (canvas: Canvas, a: Anim, t: number) => {
      const { from, to, tr } = a;
      const base = to.layers[0] ?? from.layers[0];
      const W = base?.rect.w ?? 0, H = base?.rect.h ?? 0;
      const [vx, vy] = sideVector(tr.direction ?? (tr.type === "move-out" || tr.type === "slide-out" ? "left" : "right"));
      const off = (k: number) => ({ dx: vx * W * k, dy: vy * H * k, clip: true });
      const toRc = rcOf(to.view), fromRc = rcOf(from.view);
      const clip = screenClip(to.layers[0], to.device);
      const top = (sh: Shown) => sh.layers.length - 1;
      if (a.kind === "screen") {
        drawChrome(canvas, to.layers[0], to.device);
        if (a.smart) {
          to.layers.forEach((l, i) => {
            const sm = a.smart!.get(i);
            if (sm) { const tw = tween(sm.from, sm.to, sm.match, t); drawLayer(canvas, { ...ctx, doc: tw.doc, children: tw.children }, l, i, clip, { root: tw.doc.nodes[tw.rootId], leaving: tw.leaving, fromRc: { ...ctx, doc: sm.from.doc, children: sm.from.children }, clip: true }); }
            else drawLayer(canvas, toRc, l, i, clip, { alpha: t, dim: t, clip: true });
          });
        } else if (tr.type === "dissolve" || tr.type === "smart-animate") {
          drawAll(canvas, from, () => ({ clip: true }));
          to.layers.forEach((l, i) => drawLayer(canvas, toRc, l, i, clip, { alpha: t, dim: t, clip: true }));
        } else if (tr.type === "move-out" || tr.type === "slide-out") {
          // das Alte geht zur Seite; beim Gleiten kommt das Ziel abgedunkelt ein Stück nach (Abdunklung liegt unter dem Alten)
          drawAll(canvas, to, () => tr.type === "slide-out" ? off(-(1 - t) * 0.3) : { clip: true });
          from.layers.forEach((l, i) => drawLayer(canvas, fromRc, l, i, clip, { ...off(t), dim: i === 0 ? (tr.type === "slide-out" ? 0.5 * (1 - t) : 0) : 1 }));
        } else {
          // move-in, push, slide-in: das Ziel kommt von der Seite
          // beim Gleiten weicht das Alte ein Stück aus und wird abgedunkelt (Abdunklung liegt unter dem Ziel)
          const old = tr.type === "push" ? off(-t) : tr.type === "slide-in" ? off(-t * 0.3) : { clip: true };
          from.layers.forEach((l, i) => drawLayer(canvas, fromRc, l, i, clip, old));
          to.layers.forEach((l, i) => drawLayer(canvas, toRc, l, i, clip, { ...off(1 - t), dim: i === 0 ? (tr.type === "slide-in" ? 0.5 * t : 0) : 1 }));
        }
        drawNotch(canvas, to.layers[0], to.device);
        return;
      }
      drawChrome(canvas, to.layers[0], to.device);
      if (a.kind === "open") {
        // darunterliegende Ebenen stehen, das neue Overlay kommt hinzu
        const k = top(to);
        to.layers.forEach((l, i) => {
          if (i < k) drawLayer(canvas, toRc, l, i, clip);
          else if (tr.type === "move-in" || tr.type === "push" || tr.type === "slide-in") drawLayer(canvas, toRc, l, i, clip, { ...off(1 - t), dim: t });
          else drawLayer(canvas, toRc, l, i, clip, { alpha: t, dim: t });
        });
      } else if (a.kind === "close") {
        drawAll(canvas, to);
        const k = top(from), l = from.layers[k]!;
        if (tr.type === "move-out" || tr.type === "slide-out") drawLayer(canvas, fromRc, l, k, clip, { ...off(t), dim: 1 - t });
        else drawLayer(canvas, fromRc, l, k, clip, { alpha: 1 - t, dim: 1 - t });
      } else {
        // gleicher Bildschirm, andere Varianten oder Scrollstände
        to.layers.forEach((l, i) => {
          const sm = a.smart?.get(i);
          if (sm) { const tw = tween(sm.from, sm.to, sm.match, t); drawLayer(canvas, { ...ctx, doc: tw.doc, children: tw.children }, l, i, clip, { root: tw.doc.nodes[tw.rootId], leaving: tw.leaving, fromRc: { ...ctx, doc: sm.from.doc, children: sm.from.children } }); return; }
          const fl = from.layers[i];
          if (fl) drawLayer(canvas, fromRc, fl, i, clip);
          drawLayer(canvas, toRc, l, i, clip, { alpha: fl ? t : 1, dim: 0 });
        });
      }
      drawNotch(canvas, to.layers[0], to.device);
    };

    let raf = 0;
    const frame = (time: number) => {
      const canvas = s.getCanvas();
      canvas.clear(ck.Color4f(stageBg.r, stageBg.g, stageBg.b, 1));
      const a = anim.current;
      if (a) {
        const p = Math.min(1, Math.max(0, (time - a.start) / (a.tr.duration * 1000)));
        drawAnim(canvas, a, a.ease(p));
        s.flush();
        media?.endFrame();
        captureRef.current?.capture();
        if (p < 1) { raf = requestAnimationFrame(frame); return; }
        anim.current = undefined;
        raf = requestAnimationFrame(frame);
        return;
      }
      drawChrome(canvas, layers[0], device);
      drawAll(canvas, withMotion(now, time));
      drawKeyboard(canvas, layers[0], device, kb);
      drawNotch(canvas, layers[0], device);
      s.flush();
      // läuft ein Video, eine Lottie- oder eine Motion-Animation, gleich das nächste Bild
      const playing = media?.endFrame();
      captureRef.current?.capture();
      if (playing || motionRunning(view.doc, plays.current, time)) raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [ctx, varCtx, view, layers, size, device, kb, isDark, recorder, media, mediaRev, stageBg, motionRev]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- Aktionen ----------
  /** Zu einer Ebene scrollen: nächster scrollender Vorfahr, Ziel an dessen Oberkante (`fresh`: nach Bildschirmwechsel, ohne alten Versatz) */
  const scrollToNode = useCallback((target: NodeId, tr: PrototypeTransition | undefined, fresh = false, offset?: { x: number; y: number }) => {
    let n = view.doc.nodes[target];
    let dy = 0, dx = 0;
    while (n?.parentId) {
      dx += n.transform[4]; dy += n.transform[5];
      const p = view.doc.nodes[n.parentId];
      if (!p) break;
      if (p.prototype?.scroll) {
        const off = fresh ? { x: 0, y: 0 } : stateRef.current.scroll.get(p.id) ?? { x: 0, y: 0 };
        const range = scrollRange(ctx, p.id, p.prototype.scroll);
        const next = scrollTarget(dx, dy, off, range, offset);
        // nach einem Bildschirmwechsel gilt dessen Übergang
        if (!fresh) animate(tr);
        setState((s) => ({ ...s, scroll: new Map(s.scroll).set(p.id, next) }));
        return;
      }
      n = p;
    }
  }, [view, ctx]);

  const go = useCallback((target: NodeId, push = true, tr?: PrototypeTransition, preserveScroll = false) => {
    // innere Ebenen, Abschnitte, Seiten: zum Bildschirm, in dem sie liegen (sonst zeigte der Player nur den Ausschnitt)
    const nav = view.doc.nodes[target] ? navigationScreen(view, target) : undefined;
    if (!nav) return;
    if (nav.inner && nav.screen === screen) { scrollToNode(nav.inner, tr); return; }
    animate(tr);
    if (push && screen) { setHistory((h) => [...h, screen]); historyTr.current.push(tr); }
    setScreen(nav.screen);
    setOverlays([]);
    // „Scrollposition beibehalten“ (Welle 12.3): Scrollstand des alten Bildschirms übernehmen
    const kept = preserveScroll && screen && !nav.inner ? preservedScroll(view, stateRef.current.scroll, screen, nav.screen) : undefined;
    setState(kept?.size ? { variants: new Map(), scroll: kept } : emptyState());
    if (nav.inner) scrollToNode(nav.inner, undefined, true);
    // wie auf dem Gerät: beim Bildschirmwechsel geht die Tastatur zu
    setKeyboard("hide");
  }, [view, screen, setKeyboard, scrollToNode]);

  /** oberstes Overlay schließen – mit dem umgekehrten Übergang, mit dem es kam */
  const closeOverlay = useCallback(() => {
    const top = overlays[overlays.length - 1];
    if (!top) return;
    const tr = overlayTr.current.get(top);
    animate(tr && reverseTransition(tr));
    setOverlays((o) => o.slice(0, -1));
    if (sheets.has(top)) { setSheets((m) => { const n = new Map(m); n.delete(top); return n; }); sheetAnim.current?.(); setSheetDy(0); }
  }, [overlays, sheets]);

  const back = useCallback(() => {
    if (overlays.length) { closeOverlay(); return; }
    const prev = history[history.length - 1];
    if (!prev) return;
    const tr = historyTr.current.pop();
    animate(tr && reverseTransition(tr));
    setHistory((h) => h.slice(0, -1));
    setScreen(prev);
    setState(emptyState());
    setKeyboard("hide");
  }, [overlays, history, closeOverlay, setKeyboard]);

  const restart = useCallback(() => {
    // Animationen beim Erscheinen laufen nach dem Neustart wieder von vorn
    shownIds.current = [];
    setHistory([]);
    historyTr.current = [];
    setOverlays([]);
    setSheets(new Map());
    setSheetDy(0);
    setKeyboard("hide");
    setState(emptyState());
    runtimeRef.current = emptyRuntime();
    setRuntime(runtimeRef.current);
    setScreen(first);
  }, [first, setKeyboard]);

  /**
   * Aktionen ausführen; gibt die Varianten-Änderungen zurück (für Hover/Drücken: Rückweg). `source`: Variante, in der
   * die Interaktion definiert ist – „Variante wechseln“ löst das Ziel damit über die Varianteneigenschaften auf.
   */
  const run = useCallback((input: PrototypeAction[], chain: ProtoHit[], source?: NodeId): Undo => {
    const undo: Undo = { changes: [] };
    // Bedingungen und Variablen zuerst (mit den Werten zu diesem Zeitpunkt)
    const rt = runtimeRef.current;
    const plan = planActions(input, ctx.doc, (id) => (rt.vars.has(id) ? rt.vars.get(id) : resolveVariableAny(ctx.doc, id, { ...defaultModes(ctx.doc), ...rt.modes })));
    const modes = plan.actions.filter((a) => a.type === "set-mode" && a.collectionId && a.modeId);
    if (plan.values.size || modes.length) {
      const next: Runtime = { vars: new Map([...rt.vars, ...plan.values]), modes: { ...rt.modes } };
      for (const a of modes) next.modes[a.collectionId!] = a.modeId!;
      runtimeRef.current = next;
      setRuntime(next);
    }
    const actions = plan.actions;
    for (const a of actions) {
      switch (a.type) {
        case "navigate": if (a.target) go(a.target, true, a.transition, !!a.preserveScroll); return undo;
        case "back": back(); return undo;
        case "close": closeOverlay(); break;
        case "overlay": case "swap-overlay": {
          // Frame und Sheet je Größenklasse des Bildschirms (iPhone: Sheet, iPad: Popover …)
          const base = screen ? view.doc.nodes[screen] : undefined;
          const pick = overlayFor(view.doc, a, base?.size.x ?? 0);
          if (!pick.target) break;
          animate(a.transition);
          if (a.transition) overlayTr.current.set(pick.target, a.transition); else overlayTr.current.delete(pick.target);
          const t = pick.target, swap = a.type === "swap-overlay";
          // Auslöser merken (Lage „Manuell“): Treffer liegen in Seitenkoordinaten, die Ebene beginnt am Rahmen
          const top = layersRef.current.length - 1, trig = chain[0], frame = top >= 0 ? ctx.doc.nodes[layersRef.current[top]!.id] : undefined;
          // Beim Tauschen bleibt der Auslöser des ersetzten Overlays (der neue liegt in der Ebene, die verschwindet)
          const replaced = swap ? overlays[overlays.length - 1] : undefined;
          if (replaced) setAnchors((m) => { const n = new Map(m), old = m.get(replaced); if (old) n.set(t, old); else n.delete(t); return n; });
          else if (trig && frame) setAnchors((m) => new Map(m).set(t, { layer: top, rect: { ...trig.bounds, x: trig.bounds.x - frame.transform[4], y: trig.bounds.y - frame.transform[5] } }));
          setOverlays((o) => [...(swap ? o.slice(0, -1) : o), t]);
          // Overlay-Einstellungen an der Aktion (Welle 12.3) gehen denen des Ziel-Frames vor
          setOverlaySettings((m) => { const n = new Map(m); if (a.overlay) n.set(t, a.overlay); else n.delete(t); return n; });
          const sheet = a.type === "overlay" ? pick.sheet : undefined;
          setSheets((m) => {
            const n = new Map(m);
            if (swap && overlays.length) n.delete(overlays[overlays.length - 1]!);
            if (sheet) n.set(t, { detents: sheet.detents.length ? [...sheet.detents].sort((x, y) => x - y) : [0.5], index: 0, grabber: sheet.grabber !== false, dismissible: sheet.dismissible !== false });
            else n.delete(t);
            return n;
          });
          setSheetDy(0);
          break;
        }
        case "keyboard": setKeyboard(a.keyboard ?? "toggle"); break;
        case "url": if (a.url && /^https?:\/\//i.test(a.url)) window.open(a.url, "_blank", "noopener,noreferrer"); break;
        case "change-to": {
          if (!a.target) break;
          const host = variantHost(view.doc, chain, a.target);
          const to = host?.node.component && variantTarget(view.doc, host.node.component.componentId, a.target, source, view.children);
          if (!host || !to) break;
          undo.changes.push([host.address, stateRef.current.variants.get(host.address)]);
          undo.tr = a.transition;
          animate(a.transition);
          setState((s) => ({ ...s, variants: new Map(s.variants).set(host.address, to) }));
          break;
        }
        case "scroll-to": if (a.target) scrollToNode(a.target, a.transition, false, a.offset); break;
        case "video": { const m = a.target ? videoMediaOf(view.doc.nodes[a.target]) : undefined; if (m) media?.control(m, a.video ?? "toggle", a.time); break; }
        case "play-animation": if (a.target) { plays.current = actionPlays(view, a.target, plays.current, performance.now(), skipRef.current); setMotionRev((x) => x + 1); } break;
      }
    }
    return undo;
  }, [view, go, back, closeOverlay, ctx, overlays, setKeyboard, screen, scrollToNode, media]);

  /** Hover/Drücken beendet: Varianten zurück, mit demselben Übergang */
  const revert = (undo: Undo) => {
    if (!undo.changes.length) return;
    animate(undo.tr);
    setState((s) => {
      const variants = new Map(s.variants);
      for (const [address, prev] of [...undo.changes].reverse()) { if (prev) variants.set(address, prev); else variants.delete(address); }
      return { ...s, variants };
    });
  };

  // ---------- Eingabe ----------
  const locate = (e: { clientX: number; clientY: number }): { layer: Layer; chain: ProtoHit[] } | undefined => {
    const r = wrap.current!.getBoundingClientRect();
    const px = e.clientX - r.left, py = e.clientY - r.top;
    const layer = layers[layers.length - 1];
    if (!layer) return undefined;
    const n = view.doc.nodes[layer.id]!;
    const x = (px - layer.ox) / layer.scale + n.transform[4];
    const y = (py - layer.oy) / layer.scale + n.transform[5];
    const inFrame = px >= layer.rect.x && py >= layer.rect.y && px <= layer.rect.x + layer.rect.w && py <= layer.rect.y + layer.rect.h;
    return { layer, chain: inFrame ? chainAt(layer.hits, x, y) : [] };
  };

  const fire = (trigger: PrototypeTrigger, chain: ProtoHit[]) => {
    const found = findInteraction(view.doc, chain, trigger);
    if (!found) return undefined;
    return { address: found.hit.address, undo: run(found.interaction.actions, chain.slice(found.index), interactionSource(view.doc, found.hit, found.interaction)) };
  };

  const hovered = useRef<{ address: string; undo: Undo } | undefined>(undefined);
  const pressed = useRef<{ address: string; undo: Undo } | undefined>(undefined);
  const under = useRef<Set<string>>(new Set());
  const [pointer, setPointer] = useState(false);
  /** Zähler für das Aufblinken der Hotspots nach einem Fehlklick (0 = aus) */
  const [flash, setFlash] = useState(0);

  // ---------- Gesten ----------
  const gesture = useRef<Gesture | undefined>(undefined);
  const suppressClick = useRef(false);
  const sheetHeights = (id: NodeId) => {
    const sh = sheets.get(id), base = screen ? view.doc.nodes[screen] : undefined;
    if (!sh || !base) return undefined;
    return { sh, cur: (sh.detents[sh.index] ?? 0.5) * base.size.y, max: Math.max(...sh.detents) * base.size.y, all: sh.detents.map((d) => d * base.size.y) };
  };
  /** Sheet loslassen: zum nächsten Rastpunkt federn oder wegwischen */
  const settleSheet = (id: NodeId, dy: number, velocity: number) => {
    const h = sheetHeights(id);
    if (!h) return;
    const now = h.cur - dy;
    if (h.sh.dismissible && (now < h.all[0]! * 0.6 || (velocity > 1.2 && dy > 0 && h.sh.index === 0))) { sheetAnim.current?.(); setSheetDy(0); closeOverlay(); return; }
    // Schwung: schnelles Ziehen springt zum nächsten Rastpunkt in Zugrichtung
    const aim = now - Math.sign(dy) * Math.min(Math.abs(velocity), 2) * 120;
    let best = 0;
    h.all.forEach((v, i) => { if (Math.abs(v - aim) < Math.abs(h.all[best]! - aim)) best = i; });
    const start = h.all[best]! - now;
    setSheets((m) => new Map(m).set(id, { ...h.sh, index: best }));
    setSheetDy(start);
    sheetAnim.current?.();
    sheetAnim.current = springValue(start, 0, setSheetDy);
  };

  /** nächster Container der Kette, der in Zugrichtung scrollen kann (Index innen = 0) */
  const scrollerIn = (chain: ProtoHit[], vertical: boolean) => {
    for (let i = 0; i < chain.length; i++) {
      const h = chain[i]!, dir = h.node.prototype?.scroll;
      if (!dir || h.address.includes(";") || (vertical ? dir === "horizontal" : dir === "vertical")) continue;
      const range = scrollRange(ctx, h.node.id, dir);
      if (vertical ? range.y : range.x) return { index: i, id: h.node.id, dir, range };
    }
    return undefined;
  };

  const dragMove = (g: Gesture, e: React.PointerEvent) => {
    g.dx = e.clientX - g.x0; g.dy = e.clientY - g.y0;
    const dist = Math.hypot(g.dx, g.dy);
    if (dist > 10 && g.long) { clearTimeout(g.long); g.long = undefined; }
    if (g.consumed || g.mode === "edge" || g.mode === "drag") return;
    const top = layers[layers.length - 1];
    // „Ziehen“: erst nach einer kleinen Bewegung, solange kein näherer Scroller und kein Wischen die Geste beansprucht
    const chain = g.at?.chain ?? [];
    const drag = !g.mode ? findInteraction(view.doc, chain, "drag") : undefined;
    if (drag && startsDrag({ dx: g.dx, dy: g.dy, mode: g.mode, drag: drag.index,
      scroll: scrollerIn(chain, Math.abs(g.dy) > Math.abs(g.dx))?.index, swipe: findInteraction(view.doc, chain, dragDirection(g.dx, g.dy))?.index })) {
      g.mode = "drag";
      if (g.long) { clearTimeout(g.long); g.long = undefined; }
      fire("drag", chain);
      return;
    }
    if (!g.mode && dist > TAP_SLOP) {
      const vertical = Math.abs(g.dy) > Math.abs(g.dx);
      const sc = scrollerIn(chain, vertical);
      if (sc) {
        g.mode = "scroll";
        g.scroll = { id: sc.id, dir: sc.dir, start: stateRef.current.scroll.get(sc.id) ?? { x: 0, y: 0 }, range: sc.range };
      }
      // auf einem Sheet ohne scrollenden Inhalt: das Sheet selbst ziehen
      if (!g.mode) g.mode = top?.sheet && vertical ? "sheet" : "swipe";
    }
    if (g.mode === "sheet" && top) {
      const h = sheetHeights(top.id);
      if (!h) return;
      const dy = g.dy / top.scale;
      // nach oben über den höchsten Rastpunkt hinaus nur gebremst
      setSheetDy(dy < h.cur - h.max ? (h.cur - h.max) + (dy - (h.cur - h.max)) * 0.25 : dy);
      return;
    }
    if (g.mode === "scroll" && g.scroll && g.at) {
      const sc = g.scroll, k = g.at.layer.scale;
      const rawY = sc.start.y - g.dy / k;
      const next = {
        x: sc.dir === "vertical" ? sc.start.x : Math.min(sc.range.x, Math.max(0, sc.start.x - g.dx / k)),
        y: sc.dir === "horizontal" ? sc.start.y : Math.min(sc.range.y, Math.max(0, rawY)),
      };
      g.pull = sc.dir !== "horizontal" && rawY < 0 ? -rawY : 0;
      setState((st) => ({ ...st, scroll: new Map(st.scroll).set(sc.id, next) }));
    }
  };

  const onMove = (e: React.PointerEvent) => {
    const g = gesture.current;
    if (g && e.buttons) { dragMove(g, e); return; }
    const at = locate(e);
    const chain = at?.chain ?? [];
    const now = new Set(chain.map((h) => h.address));
    // Hover endet, sobald der Zeiger den auslösenden Knoten verlässt
    if (hovered.current && !now.has(hovered.current.address)) { revert(hovered.current.undo); hovered.current = undefined; }
    // Betreten / Verlassen
    const prev = under.current;
    under.current = now;
    for (const a of prev) if (!now.has(a)) {
      const h = layers[layers.length - 1]?.hits.find((x) => x.address === a);
      const i = h && interactionsOf(view.doc, h.node).find((x) => x.trigger === "mouse-leave");
      if (h && i) run(i.actions, [h, ...[...h.parents].reverse()], interactionSource(view.doc, h, i));
    }
    for (let i = chain.length - 1; i >= 0; i--) {
      const h = chain[i]!;
      if (prev.has(h.address)) continue;
      const enter = interactionsOf(view.doc, h.node).find((x) => x.trigger === "mouse-enter");
      if (enter) run(enter.actions, chain.slice(i), interactionSource(view.doc, h, enter));
    }
    if (!hovered.current) {
      const found = findInteraction(view.doc, chain, "hover");
      if (found) hovered.current = { address: found.hit.address, undo: run(found.interaction.actions, chain.slice(found.index), interactionSource(view.doc, found.hit, found.interaction)) };
    }
    setPointer(["click", "press", "drag", "long-press", "swipe-left", "swipe-right", "swipe-up", "swipe-down"].some((t) => !!findInteraction(view.doc, chain, t as PrototypeTrigger)));
  };

  const onDown = (e: React.PointerEvent) => {
    // Kommentar-Pins und -Karten: keine Geste (die Zeigererfassung der Bühne lenkte sonst den Klick auf die Bühne um)
    if ((e.target as HTMLElement).closest?.(".proto-pin-wrap")) return;
    const r = wrap.current!.getBoundingClientRect();
    const px = e.clientX - r.left, py = e.clientY - r.top;
    const at = locate(e);
    const g: Gesture = { x0: e.clientX, y0: e.clientY, t0: performance.now(), dx: 0, dy: 0, at, pull: 0, consumed: false };
    const base = layers[0], top = layers[layers.length - 1];
    suppressClick.current = false;
    // Griffzone eines Sheets; Wischen vom linken Rand zurück (Telefon, Tablet)
    if (top?.sheet && py >= top.rect.y && py <= top.rect.y + 24 * top.scale) g.mode = "sheet";
    else if (base && !overlays.length && history.length && (device?.kind === "phone" || device?.kind === "tablet") && px >= base.rect.x - 4 && px - base.rect.x < 20) g.mode = "edge";
    if (at && findInteraction(view.doc, at.chain, "long-press")) {
      g.long = window.setTimeout(() => {
        if (gesture.current !== g || Math.hypot(g.dx, g.dy) > 10) return;
        g.consumed = true;
        if (pressed.current) { revert(pressed.current.undo); pressed.current = undefined; }
        fire("long-press", at.chain);
      }, 500);
    }
    gesture.current = g;
    try { (e.currentTarget as Element).setPointerCapture(e.pointerId); } catch { /* ohne Erfassung */ }
    if (at) pressed.current = fire("press", at.chain);
  };
  const onUp = () => {
    if (pressed.current) { revert(pressed.current.undo); pressed.current = undefined; }
    const g = gesture.current;
    gesture.current = undefined;
    if (!g) return;
    if (g.long) clearTimeout(g.long);
    const moved = Math.hypot(g.dx, g.dy) > TAP_SLOP;
    if (clickSuppressed(g.dx, g.dy, g.mode, g.consumed)) suppressClick.current = true;
    if (g.consumed || g.mode === "drag") return;
    const base = layers[0], top = layers[layers.length - 1];
    const dt = Math.max(1, performance.now() - g.t0);
    if (g.mode === "edge") { if (base && (g.dx > base.rect.w * 0.3 || (g.dx > 40 && g.dx / dt > 0.5))) back(); return; }
    if (g.mode === "sheet" && top) { settleSheet(top.id, g.dy / top.scale, g.dy / dt); return; }
    if (!moved || !g.at) return;
    if (g.mode === "scroll") { if (g.pull > 60) fire("pull-to-refresh", g.at.chain); return; }
    const trig = swipeTrigger(g.dx, g.dy);
    if (trig && !fire(trig, g.at.chain) && trig === "swipe-down" && Math.abs(g.dy) > 60) fire("pull-to-refresh", g.at.chain);
  };

  const onClick = (e: React.MouseEvent) => {
    if (suppressClick.current) { suppressClick.current = false; return; }
    const at = locate(e);
    if (!at) return;
    // Kommentarmodus: Klick setzt einen Kommentar statt Interaktionen auszulösen
    if (commentMode) {
      if ((e.target as HTMLElement).closest?.(".proto-pin, .proto-pin-card")) return;
      if (openPin) { setOpenPin(undefined); return; }
      const add = comments?.onAdd;
      if (!add || !at.chain.length) return;
      const r = wrap.current!.getBoundingClientRect(), n = view.doc.nodes[at.layer.id]!;
      const x = (e.clientX - r.left - at.layer.ox) / at.layer.scale + n.transform[4], y = (e.clientY - r.top - at.layer.oy) / at.layer.scale + n.transform[5];
      const target = at.chain[0]!.address;
      void askText({ title: "Kommentar", label: `Zu „${at.chain[0]!.node.name}“ auf ${n.name}`, value: "", confirm: "Senden" }).then((body) => {
        if (body?.trim()) add(Math.round(x), Math.round(y), target, body.trim()).then(() => notify("Kommentar gesendet"), (err: Error) => notify(err.message, "error"));
      });
      return;
    }
    const track = (hit: boolean) => {
      if (!trackRef.current) return;
      const r = wrap.current!.getBoundingClientRect();
      trackRef.current({ type: "click", screen: at.layer.id, x: (e.clientX - r.left - at.layer.ox) / at.layer.scale, y: (e.clientY - r.top - at.layer.oy) / at.layer.scale, hit });
    };
    // Klick außerhalb eines Overlays schließt es
    if (overlays.length && !at.chain.length) {
      if (layers[layers.length - 1]?.keepOnOutside) { track(false); return; }
      track(true); closeOverlay(); return;
    }
    // nur Klick: „Ziehen“ löst erst eine Bewegung nach dem Drücken aus (dragMove)
    let hit = !!fire("click", at.chain);
    // Links in Texten (ohne eigene Interaktion): Bildschirm der Datei bzw. Adresse in neuem Tab
    const link = !hit ? textLink(at.chain) : undefined;
    if (link?.startsWith("node:")) { const id = link.slice(5); if (view.doc.nodes[id]) { go(id); hit = true; } }
    else if (link && /^(https?:|mailto:|tel:)/i.test(link)) { window.open(link, "_blank", "noopener,noreferrer"); hit = true; }
    // Fehlklick: klickbare Stellen kurz aufblinken lassen (wie Figma); nicht in Usability-Tests
    if (!hit && !onTrack) setFlash((f) => f + 1);
    track(hit);
  };

  // Aufzeichnung: sichtbarer Bildschirm (oberstes Overlay zählt als eigener Bildschirm)
  const trackRef = useRef(onTrack);
  trackRef.current = onTrack;
  const visible = overlays[overlays.length - 1] ?? screen;
  useEffect(() => { if (visible) trackRef.current?.({ type: "screen", screen: visible }); }, [visible]);

  const onWheel = (e: React.WheelEvent) => {
    const at = locate(e);
    if (!at) return;
    for (const h of at.chain) {
      const dir = h.node.prototype?.scroll;
      if (!dir || h.address.includes(";")) continue;
      const range = scrollRange(ctx, h.node.id, dir);
      if (!range.x && !range.y) continue;
      const off = state.scroll.get(h.node.id) ?? { x: 0, y: 0 };
      const next = {
        x: Math.min(range.x, Math.max(0, off.x + (dir === "vertical" ? 0 : e.deltaX))),
        y: Math.min(range.y, Math.max(0, off.y + (dir === "horizontal" ? 0 : e.deltaY))),
      };
      if (next.x === off.x && next.y === off.y) continue;
      setState((s) => ({ ...s, scroll: new Map(s.scroll).set(h.node.id, next) }));
      return;
    }
    // nichts zu scrollen: steht der Bildschirm über (Breite füllen, 100 %), die Bühne verschieben
    const max = panMax.current;
    if (!max.x && !max.y) return;
    setPan((p) => {
      const cur = p.screen === screen && p.mode === sizeMode ? p : { x: 0, y: 0 };
      const next = clampPan({ x: cur.x + (e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX), y: cur.y + (e.shiftKey && !e.deltaX ? 0 : e.deltaY) }, max);
      return next.x === cur.x && next.y === cur.y && p.screen === screen ? p : { screen, mode: sizeMode, ...next };
    });
  };

  // ---------- Nach Verzögerung ----------
  const timers = useRef(new Map<string, number>());
  useEffect(() => {
    const want = new Map<string, { delay: number; actions: PrototypeAction[]; chain: ProtoHit[]; source?: NodeId }>();
    for (const l of layers) {
      for (const h of l.hits) {
        const i = interactionsOf(view.doc, h.node).find((x) => x.trigger === "after-delay");
        if (!i) continue;
        const key = `${l.id}|${h.address}@${h.node.component?.componentId ?? ""}`;
        want.set(key, { delay: (i.delay ?? 0.8) * 1000, actions: i.actions, chain: [h, ...[...h.parents].reverse()], source: interactionSource(view.doc, h, i) });
      }
    }
    for (const [k, t] of timers.current) if (!want.has(k)) { clearTimeout(t); timers.current.delete(k); }
    for (const [k, w] of want) {
      if (timers.current.has(k)) continue;
      timers.current.set(k, window.setTimeout(() => { timers.current.delete(k); runRef.current(w.actions, w.chain, w.source); }, w.delay));
    }
  }, [layers, view]);
  const runRef = useRef(run);
  runRef.current = run;
  useEffect(() => () => { for (const t of timers.current.values()) clearTimeout(t); }, []);

  // ---------- Tastatur ----------
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      // Bedienleiste und Ablaufauswahl bekommen ihre Tasten; alles andere nicht an den Editor dahinter durchreichen
      if ((e.target as HTMLElement).closest?.(".proto-bar, [role=listbox]") && e.key !== "Escape") return;
      // Antwortfeld am Kommentar: Tasten bleiben dort, Esc schließt nur den Kommentar
      // (nicht anhalten: im Erfassungsschritt am Fenster käme die Taste sonst nicht im Feld an; der Editor übergeht Felder)
      if ((e.target as HTMLElement).closest?.(".proto-pin-card")) { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setOpenPin(undefined); } return; }
      // Dialoge über dem Player (z. B. Kommentar schreiben) bekommen alle Tasten selbst, auch Escape
      const dlg = (e.target as HTMLElement).closest?.("[role=dialog], [role=alertdialog]");
      if (dlg && dlg !== root.current) return;
      e.stopPropagation();
      // Tastenauslöser des Prototyps haben Vorrang (oberstes Overlay zuerst), danach die Bedientasten
      if (!e.repeat && !(e.target instanceof HTMLElement && (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)))) {
        for (const l of [...layers].reverse()) {
          for (const h of l.hits) {
            const i = interactionsOf(view.doc, h.node).find((x) => x.trigger === "key" && !!x.key && matchBinding(e, x.key));
            if (i) { e.preventDefault(); runRef.current(i.actions, [h, ...[...h.parents].reverse()], interactionSource(view.doc, h, i)); return; }
          }
        }
      }
      if (e.key === "Escape") { e.preventDefault(); if (overlays.length) closeOverlay(); else if (!bar) onClose(); }
      else if (e.key === "ArrowLeft" || e.key === "Backspace") { e.preventDefault(); back(); }
      else if (e.key === "r" || e.key === "R") restart();
      else if (e.key === "f" || e.key === "F") toggleFullscreen();
      else if (e.key === "d" || e.key === "D") toggleTheme();
      else if ((e.key === "c" || e.key === "C") && comments) { setCommentMode((m) => !m); setOpenPin(undefined); }
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [overlays, back, restart, onClose, toggleFullscreen, closeOverlay, bar, toggleTheme, layers, view, comments]);

  // ---------- Aufnahme (Video/GIF) ----------
  const [recSeconds, setRecSeconds] = useState(0);
  const startRecording = (kind: RecordKind) => {
    const base = layers[0], c = canvasEl.current;
    if (!base || !c || !device) return;
    const d = device.inset, sc = base.scale;
    const outer = { x: base.rect.x - d.left * sc, y: base.rect.y - d.top * sc, w: base.rect.w + (d.left + d.right) * sc, h: base.rect.h + (d.top + d.bottom) * sc };
    try {
      const r = new PrototypeRecorder(kind, cropRect(outer, 16, size.dpr || 1, c), () => [canvasEl.current, chromeEl.current]);
      setRecSeconds(0);
      setRecorder(r);
    } catch (e) { notify((e as Error).message, "error"); }
  };
  const stopRecording = useCallback(async (save = true) => {
    const r = captureRef.current;
    if (!r) return;
    setRecorder(undefined);
    if (!save) { r.cancel(); return; }
    try {
      const { blob, ext } = await r.stop();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = `${(view.doc.nodes[screen ?? ""]?.name ?? "Prototyp").replace(/[\\/:*?"<>|]+/g, "-")}.${ext}`;
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      notify(`Aufnahme gespeichert (${ext.toUpperCase()}, ${(blob.size / 1024 / 1024).toFixed(1)} MB).`);
    } catch (e) { notify((e as Error).message, "error"); }
  }, [view, screen]);
  // Laufzeit anzeigen; GIF nach 60 s, Video nach 5 min von selbst beenden
  useEffect(() => {
    if (!recorder) return;
    const t = window.setInterval(() => {
      const sec = Math.floor((performance.now() - recorder.started) / 1000);
      setRecSeconds(sec);
      if (sec >= (recorder.kind === "gif" ? 60 : 300)) void stopRecording();
    }, 250);
    return () => window.clearInterval(t);
  }, [recorder, stopRecording]);
  // Player schließen bricht eine laufende Aufnahme ab
  useEffect(() => () => captureRef.current?.cancel(), []);

  // ---------- Gamepad ----------
  // Tasten als Tastenauslöser „Gamepad:A“ usw.; nur abfragen, solange der Prototyp solche Auslöser hat
  const hasPad = useMemo(() => layers.some((l) => l.hits.some((h) => interactionsOf(view.doc, h.node).some((x) => x.trigger === "key" && isGamepadBinding(x.key)))), [layers, view]);
  useEffect(() => {
    if (!hasPad || !("getGamepads" in navigator)) return;
    const prev = new Map<number, boolean[]>();
    let raf = 0;
    const poll = () => {
      for (const b of newlyPressed(navigator.getGamepads(), prev)) {
        let done = false;
        for (const l of [...layers].reverse()) {
          for (const h of l.hits) {
            const i = interactionsOf(view.doc, h.node).find((x) => x.trigger === "key" && x.key === b);
            if (i) { runRef.current(i.actions, [h, ...[...h.parents].reverse()], interactionSource(view.doc, h, i)); done = true; break; }
          }
          if (done) break;
        }
      }
      raf = requestAnimationFrame(poll);
    };
    raf = requestAnimationFrame(poll);
    return () => cancelAnimationFrame(raf);
  }, [hasPad, layers, view]);

  const current = screen ? ctx.doc.nodes[screen] : undefined;
  const flowOf = flows.find((f) => f.id === (history[0] ?? screen));

  return (
    <div ref={root} className="proto-player" role="dialog" aria-modal="true" aria-label="Prototyp" data-screen={screen} data-overlays={overlays.join(" ")}
      data-variants={[...state.variants].map(([a, c]) => `${a}=${c}`).join(" ")}>
      <div className="proto-bar">
        {bar}
        {!bar && flows.length > 0 && (
          <Dropdown size="small" aria-label="Ablauf" placeholder="Ablauf wählen" value={flowOf?.prototype?.start?.name ?? ""} selectedOptions={flowOf ? [flowOf.id] : []}
            onOptionSelect={(_, d) => { if (d.optionValue) { setHistory([]); historyTr.current = []; go(d.optionValue, false); } }}>
            {flows.map((f) => <Option key={f.id} value={f.id}>{f.prototype!.start!.name}</Option>)}
          </Dropdown>
        )}
        {!bar && <span className="proto-title">{current?.name ?? "Kein Frame"}</span>}
        <div className="spacer" />
        {/* Größe und Gerät in einem Menü (Welle 12.5, wie Figmas Optionen im Präsentieren) */}
        <Menu checkedValues={{ size: [sizeMode], device: [deviceChoice] }}
          onCheckedValueChange={(_, d) => { const v = d.checkedItems[0]; if (!v) return; if (d.name === "size") chooseSize(v as PlayerSize); else chooseDevice(v as DeviceKind | "auto"); }}>
          <MenuTrigger disableButtonEnhancement>
            <Button size="small" appearance="subtle" className="proto-size" aria-label="Größe und Gerät" icon={<ChevronDownRegular />} iconPosition="after">
              {PLAYER_SIZES.find(([k]) => k === sizeMode)![1]} · {DEVICES.find(([k]) => k === deviceChoice)![1]}
            </Button>
          </MenuTrigger>
          <MenuPopover>
            <MenuList>
              <MenuGroup>
                <MenuGroupHeader>Größe</MenuGroupHeader>
                {PLAYER_SIZES.map(([k, label]) => <MenuItemRadio key={k} name="size" value={k}>{label}</MenuItemRadio>)}
              </MenuGroup>
              <MenuDivider />
              <MenuGroup>
                <MenuGroupHeader>Gerät</MenuGroupHeader>
                {DEVICES.map(([k, label]) => <MenuItemRadio key={k} name="device" value={k}>{label}</MenuItemRadio>)}
              </MenuGroup>
            </MenuList>
          </MenuPopover>
        </Menu>
        {theme && (
          <Tooltip content={isDark ? "Hell anzeigen (D)" : "Dunkel anzeigen (D)"} relationship="label">
            <Button size="small" appearance="subtle" icon={isDark ? <WeatherSunnyRegular /> : <WeatherMoonRegular />} onClick={toggleTheme} aria-pressed={isDark} />
          </Tooltip>
        )}
        {hasMotion && (
          <Tooltip content={skipMotion ? `Animationen werden übersprungen${prefersReducedMotion() ? " (Systemeinstellung „Bewegung reduzieren“)" : ""} – klicken zum Abspielen` : "Animationen spielen – klicken, um sie zu überspringen (reduzierte Bewegung)"} relationship="label">
            <Button size="small" appearance="subtle" icon={<TimelineRegular />} aria-pressed={!skipMotion} aria-label="Animationen abspielen" onClick={toggleMotion}>{skipMotion ? "Bewegung reduziert" : ""}</Button>
          </Tooltip>
        )}
        <Tooltip content={fullscreen ? "Vollbild beenden (F)" : "Vollbild (F)"} relationship="label">
          <Button size="small" appearance="subtle" icon={fullscreen ? <FullScreenMinimizeRegular /> : <FullScreenMaximizeRegular />} onClick={toggleFullscreen} />
        </Tooltip>
        <Tooltip content="Zurück (←)" relationship="label">
          <Button size="small" appearance="subtle" icon={<ArrowLeftRegular />} disabled={!history.length && !overlays.length} onClick={back} />
        </Tooltip>
        <Tooltip content="Neu starten (R)" relationship="label">
          <Button size="small" appearance="subtle" icon={<ArrowResetRegular />} onClick={restart} />
        </Tooltip>
        {!embedded && (canRecord || recorder) && (recorder ? (
          <Tooltip content="Aufnahme beenden und speichern" relationship="label">
            <Button size="small" appearance="primary" className="rec-stop" icon={<RecordStopRegular />} onClick={() => void stopRecording()}>
              {`${Math.floor(recSeconds / 60)}:${String(recSeconds % 60).padStart(2, "0")}`}
            </Button>
          </Tooltip>
        ) : (
          <Menu>
            <MenuTrigger disableButtonEnhancement>
              <Tooltip content="Prototyp als Video oder GIF aufnehmen" relationship="label">
                <Button size="small" appearance="subtle" icon={<RecordRegular />} aria-label="Aufnehmen" />
              </Tooltip>
            </MenuTrigger>
            <MenuPopover>
              <MenuList>
                <MenuItem disabled={!videoMime()} secondaryContent={videoMime()?.includes("mp4") ? "MP4" : "WebM"} onClick={() => startRecording("video")}>Video aufnehmen</MenuItem>
                <MenuItem secondaryContent="bis 60 s" onClick={() => startRecording("gif")}>GIF aufnehmen</MenuItem>
              </MenuList>
            </MenuPopover>
          </Menu>
        ))}
        {!bar && exportUrl && (
          <Menu>
            <MenuTrigger disableButtonEnhancement>
              <Tooltip content="Seite als lauffähiges App-Projekt herunterladen" relationship="label">
                <Button size="small" appearance="subtle" icon={<ArrowDownloadRegular />}>App</Button>
              </Tooltip>
            </MenuTrigger>
            <MenuPopover>
              <MenuList>
                {EXPORTS.flatMap((e) => [
                  <MenuItem key={e.id} secondaryContent={e.hint} onClick={() => download(e.id === "react" ? exportUrl : exportUrl.replace("/export/react?", `/export/native?platform=${e.id}&`))}>{e.label}</MenuItem>,
                  // Web-Ziele aus Plugins (z. B. Fluent UI 2) gleich hinter React
                  ...(e.id === "react" ? (codeProjects ?? []).map((t) => (
                    <MenuItem key={`t:${t.id}`} secondaryContent="Vite · PWA" onClick={() => download(exportUrl.replace("/export/react?", `/export/code/${encodeURIComponent(t.id)}?`))}>{t.name}</MenuItem>
                  )) : []),
                ])}
              </MenuList>
            </MenuPopover>
          </Menu>
        )}
        {comments && !embedded && (
          <Tooltip content={commentMode ? "Kommentare ausblenden (C)" : comments.onAdd ? "Kommentare zeigen und setzen (C)" : "Kommentare zeigen (C)"} relationship="label">
            <Button size="small" appearance={commentMode ? "primary" : "subtle"} icon={<CommentRegular />} aria-pressed={commentMode} aria-label="Kommentare"
              onClick={() => { setCommentMode((m) => !m); setOpenPin(undefined); }}>{comments.threads.filter((t) => !t.root.resolved).length || ""}</Button>
          </Tooltip>
        )}
        {embedded && (
          <Tooltip content="In Moqli öffnen (neuer Tab)" relationship="label">
            <Button size="small" appearance="subtle" icon={<OpenRegular />} aria-label="In Moqli öffnen" onClick={() => window.open(prototypeLink(pageId, screen), "_blank", "noopener")} />
          </Tooltip>
        )}
        {!bar && !embedded && (
          <Tooltip content="Link zum Prototyp ab diesem Bildschirm kopieren" relationship="label">
            <Button size="small" appearance="subtle" icon={<LinkRegular />} aria-label="Prototyp-Link kopieren" onClick={() => {
              const u = prototypeLink(pageId, screen);
              void navigator.clipboard.writeText(u).then(() => notify("Prototyp-Link kopiert – öffnet direkt die Präsentation ab diesem Bildschirm."), () => notify(u));
            }} />
          </Tooltip>
        )}
        {!bar && !embedded && <PhoneQr link={prototypeLink(pageId, screen)} />}
        {!bar && !embedded && (
          <Tooltip content="Schließen (Esc)" relationship="label">
            <Button size="small" appearance="subtle" icon={<DismissRegular />} onClick={onClose} />
          </Tooltip>
        )}
      </div>
      <div ref={wrap} className="proto-stage" style={{ cursor: commentMode && comments?.onAdd ? "crosshair" : pointer ? "pointer" : "default" }}
        onPointerMove={onMove} onPointerDown={onDown} onPointerUp={onUp} onPointerCancel={onUp} onPointerLeave={() => { onUp(); if (hovered.current) { revert(hovered.current.undo); hovered.current = undefined; } under.current = new Set(); }}
        onClick={onClick} onWheel={onWheel}>
        <canvas ref={canvasEl} />
        <canvas ref={chromeEl} className="proto-chrome" aria-hidden />
        {/* Code-Ebenen laufen als echte Komponenten über dem Bildschirm (Scrollversatz der Eltern abgezogen) */}
        {layers.map((l, i) => liveCodeLayers(view.doc, l.hits.map((h) => ({ ...h, depth: h.parents.length }))).map((c) => {
          const hit = l.hits.find((h) => h.address === c.address);
          let sx = 0, sy = 0;
          for (const p of hit?.parents ?? []) { const o = state.scroll.get(p.node.id); if (o && !p.address.includes(";")) { sx += o.x; sy += o.y; } }
          return <CodeLayerBox key={`${i}:${l.id}:${c.address}`} layer={c} transform={matrixCss(c.world, l.scale, l.ox - sx * l.scale, l.oy - sy * l.scale)} interactive />;
        }))}
        {commentMode && comments && layers.map((l) => {
          const f = view.doc.nodes[l.id];
          if (!f) return null;
          const fx = f.transform[4], fy = f.transform[5];
          return comments.threads.filter((t) => { const p = pinAt.get(t.root.id); return !t.root.resolved && !!p && p.x >= fx && p.y >= fy && p.x <= fx + f.size.x && p.y <= fy + f.size.y; }).map((t, i) => {
            const p = pinAt.get(t.root.id)!;
            const left = l.ox + (p.x - fx) * l.scale, top = l.oy + (p.y - fy) * l.scale;
            return (
              <div key={`${l.id}:${t.root.id}`} className="proto-pin-wrap" style={{ left, top }}>
                <button className={`proto-pin${openPin === t.root.id ? " open" : ""}`} aria-label={`Kommentar von ${t.root.author?.name ?? "Gast"}`} onClick={(e) => { e.stopPropagation(); setOpenPin(openPin === t.root.id ? undefined : t.root.id); }}>{i + 1}</button>
                {openPin === t.root.id && <PinCard thread={t} {...(comments.onReply ? { onReply: comments.onReply } : {})} />}
              </div>
            );
          });
        })}
        {flash > 0 && (() => {
          // Fehlklick: Hotspots der obersten Ebene blinken kurz auf
          const l = layers[layers.length - 1], f = l ? view.doc.nodes[l.id] : undefined;
          if (!l || !f) return null;
          const rects = hotspotRects(l.hits, (h) => interactionsOf(view.doc, h.node).some((i) => i.trigger !== "after-delay" && i.trigger !== "key"), l, { x: f.transform[4], y: f.transform[5] });
          return (
            <div key={flash} className="proto-hotspots" aria-hidden onAnimationEnd={() => setFlash(0)}>
              {rects.map((r, i) => <i key={i} style={{ left: r.x, top: r.y, width: r.w, height: r.h }} />)}
            </div>
          );
        })()}
        {!current && <p className="proto-empty">Auf dieser Seite gibt es keine Frames.</p>}
      </div>
    </div>
  );
}

/** QR-Code des Prototyp-Links: auf dem eigenen Telefon testen (Vollbild über „Zum Home-Bildschirm“) */
function PhoneQr({ link }: { link: string }) {
  const ok = reachableFromPhone(link);
  return (
    <Popover withArrow positioning="below-end">
      <PopoverTrigger disableButtonEnhancement>
        <Tooltip content="Auf dem Telefon testen (QR-Code)" relationship="label">
          <Button size="small" appearance="subtle" icon={<QrCodeRegular />} aria-label="QR-Code für das Telefon" />
        </Tooltip>
      </PopoverTrigger>
      <PopoverSurface className="phone-qr">
        <QrCode value={link} size={196} label="QR-Code zum Prototyp" />
        <p>Mit der Kamera scannen: Der Prototyp startet ab diesem Bildschirm. Für Vollbild im Browser „Zum Home-Bildschirm“ wählen.</p>
        {!ok && <p className="warn">Diese Adresse ({new URL(link).host}) ist nur auf diesem Rechner erreichbar. Moqli über die Netzwerkadresse oder den Server-Namen öffnen, dann passt auch der Code.</p>}
        <p className="muted">Auf dem Telefon mit demselben Konto anmelden.</p>
      </PopoverSurface>
    </Popover>
  );
}

/** Link, der die Datei auf dieser Seite öffnet und gleich ab dem Bildschirm präsentiert */
export function prototypeLink(pageId: string, screen: string | undefined): string {
  const u = new URL(location.href);
  u.search = "";
  u.hash = "";
  u.searchParams.set("page", pageId);
  u.searchParams.set("present", screen ?? "1");
  return u.toString();
}
