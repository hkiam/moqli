/**
 * Laufzeit des exportierten React-Projekts (als Text, landet unverändert in src/moqli/runtime.tsx bzw. .css).
 * Führt die Interaktionen aus prototype.json aus: Ereignisdelegation über data-moqli, Navigation mit Verlauf,
 * Overlays, Zurück/Schließen, Links, Scrollen, Variablen setzen, Modes wechseln, Bedingungen, gebundene Texte,
 * „nach Verzögerung“. Übergänge als CSS-Animationen (Überblenden, Schieben, Hereingleiten).
 * Bewusst ohne Backticks und Template-Ausdrücke, damit der Text hier sicher eingebettet ist.
 */
export const PROJECT_RUNTIME = String.raw`/* Moqli-Prototyp-Laufzeit – erzeugt von Moqli, frei anpassbar */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ComponentType, type CSSProperties, type MouseEvent, type PointerEvent, type ReactNode } from "react";
import "./runtime.css";

export type Value = string | number | boolean | { r: number; g: number; b: number; a: number };
export type Expr = { lit: Value } | { var: string } | { op: string; args: Expr[] };
export interface Transition { type: string; duration: number; direction?: "left" | "right" | "top" | "bottom"; easing?: [number, number, number, number] }
export interface Action {
  type: string; target?: string; url?: string; transition?: Transition;
  variableId?: string; value?: Expr; collectionId?: string; modeId?: string;
  branches?: { condition?: Expr; actions: Action[] }[];
  /** overlay als Sheet von unten mit Rastpunkten (Anteile der Höhe) */
  sheet?: { detents: number[]; grabber?: boolean; dismissible?: boolean };
  /** overlay: anderer Bildschirm je Größenklasse des Fensters; Sheet nur in diesen Klassen */
  adaptive?: Partial<Record<SizeClass, string>>;
  sheetOn?: SizeClass[];
}
type SizeClass = "compact" | "regular" | "wide";
const CLASSES: SizeClass[] = ["compact", "regular", "wide"];

/** Overlay je Größenklasse des Fensters (< 600 px, bis 1023 px, breiter): Bildschirm und Sheet */
function overlayPick(a: Action, width: number): { target?: string; sheet?: Action["sheet"] } {
  const cls: SizeClass = width >= 1024 ? "wide" : width >= 600 ? "regular" : "compact";
  let target = a.target;
  if (a.adaptive) {
    const i = CLASSES.indexOf(cls);
    const order = [...CLASSES.slice(0, i + 1).reverse(), ...CLASSES.slice(i + 1)];
    target = order.map((c) => a.adaptive![c]).find(Boolean) ?? a.target;
  }
  return { target, sheet: a.sheet && (!a.sheetOn?.length || a.sheetOn.includes(cls)) ? a.sheet : undefined };
}
export interface Interaction { trigger: string; delay?: number; key?: string; actions: Action[] }
/** Bildschirm als Overlay: Lage, Versatz, Hintergrund (null = keiner), Schließen bei Klick außerhalb */
export interface OverlayData { position?: string; offset?: { x: number; y: number }; background?: string | null; closeOnOutside?: boolean }

/** Lage eines Overlays im Fenster (Flex-Ausrichtung) und sein Hintergrund */
function overlayStyle(ov: OverlayData | undefined, anchor?: { x: number; y: number }): { wrap: CSSProperties; box: CSSProperties } {
  const p = ov?.position ?? "center";
  // „manual“: unter der linken unteren Ecke des Auslösers (Fensterkoordinaten) plus Versatz
  if (p === "manual" && anchor) return {
    wrap: { alignItems: "flex-start", justifyContent: "flex-start", ...(ov && ov.background !== undefined ? { background: ov.background ?? "transparent" } : {}) },
    box: { margin: 0, left: anchor.x + (ov?.offset?.x ?? 0), top: anchor.y + (ov?.offset?.y ?? 0) },
  };
  const v = p.startsWith("top") ? "flex-start" : p.startsWith("bottom") ? "flex-end" : "center";
  const h = p.endsWith("left") ? "flex-start" : p.endsWith("right") ? "flex-end" : "center";
  return {
    wrap: { alignItems: v, justifyContent: h, ...(ov && ov.background !== undefined ? { background: ov.background ?? "transparent" } : {}) },
    // „manual“ ohne bekannten Auslöser (z. B. nach Verzögerung): mittig
    box: { margin: p === "center" || p === "manual" ? "auto" : 0, left: ov?.offset?.x ?? 0, top: ov?.offset?.y ?? 0 },
  };
}

export interface PrototypeData {
  title: string;
  start: string;
  flows: { name: string; screen: string }[];
  /** device: Bildschirm eines Geräts – füllt auf dem Gerät (bzw. installiert) den ganzen Bildschirm, Safe Area aus dem Profil für die Vorschau */
  screens: Record<string, { name: string; path?: string; width: number; height: number; device?: { group: string; fit: "screen" | "scroll"; safe: { top: number; right: number; bottom: number; left: number } }; overlay?: OverlayData }>;
  interactions: Record<string, { screen: string; list: Interaction[] }>;
  /** expr: berechneter Wert (Formel), wird nach jeder Änderung neu ausgerechnet */
  variables: Record<string, { name: string; type: string; value: Value; expr?: Expr }>;
  modes: Record<string, Record<string, Record<string, Value>>>;
  /** Instanzen, deren Variante wechselt: Startvariante und eigene Interaktionen */
  hosts?: Record<string, { component: string; own: Interaction[]; variants?: string[] }>;
  /** Props je Variante (für „Wechseln zu“) */
  variantProps?: Record<string, Record<string, Value>>;
  /** Interaktionen je Variante (gelten an der Instanz, solange sie diese Variante zeigt) */
  variantInteractions?: Record<string, Interaction[]>;
}

// ---------- Ausdrücke (wie im Moqli-Player) ----------

const isColor = (v: unknown): v is { r: number; g: number; b: number; a: number } => !!v && typeof v === "object" && "r" in v;
const num = (v: Value | undefined): number => (typeof v === "number" ? v : typeof v === "boolean" ? Number(v) : typeof v === "string" ? Number(v.replace(",", ".")) || 0 : 0);
const truthy = (v: Value | undefined): boolean => (typeof v === "string" ? v !== "" && v !== "false" && v !== "0" : typeof v === "number" ? v !== 0 : !!v);
const hex = (x: number) => Math.round(x * 255).toString(16).padStart(2, "0");
export function valueText(v: Value | undefined): string {
  if (v === undefined) return "";
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : String(Math.round(v * 100) / 100);
  if (typeof v === "boolean") return v ? "true" : "false";
  if (isColor(v)) return "#" + hex(v.r) + hex(v.g) + hex(v.b);
  return v;
}
/** Gamepad-Tasten in der Reihenfolge der Standardbelegung (wie GAMEPAD_BUTTONS im Modell) */
const GAMEPAD_BUTTONS = ["A", "B", "X", "Y", "LB", "RB", "LT", "RT", "View", "Menu", "LS", "RS", "Up", "Down", "Left", "Right", "Home"];
/** Tastenauslöser: Belegung wie „Shift+a“, „Mod+Enter“, „ArrowRight“, „Space“ (Mod = ⌘ auf dem Mac, sonst Strg) */
function keyMatches(e: KeyboardEvent, b: string | undefined): boolean {
  if (!b) return false;
  const parts = b.split("+");
  let key = parts.pop() ?? "";
  if (key === "") key = "+";
  const mods = new Set(parts.map((p) => p.toLowerCase()));
  const mac = /Mac|iPhone|iPad/.test(navigator.platform);
  const ctrl = mods.has("ctrl"), mod = mods.has("mod");
  const symbol = key.length === 1 && !/[a-z0-9]/i.test(key);
  if ((!symbol && e.shiftKey !== mods.has("shift")) || e.altKey !== mods.has("alt")) return false;
  if (mac ? e.metaKey !== mod || e.ctrlKey !== ctrl : e.metaKey || e.ctrlKey !== (mod || ctrl)) return false;
  const k = key === "Space" ? " " : key;
  if (k.length !== 1) return e.key === k;
  return e.key.toLowerCase() === k.toLowerCase() || e.code === "Key" + k.toUpperCase() || e.code === "Digit" + k;
}

function equal(a: Value | undefined, b: Value | undefined): boolean {
  if (isColor(a) && isColor(b)) return valueText(a) === valueText(b);
  if (typeof a === "number" || typeof b === "number") return num(a) === num(b);
  if (typeof a === "boolean" || typeof b === "boolean") return truthy(a) === truthy(b);
  return a === b;
}
export function evalExpr(e: Expr, get: (id: string) => Value | undefined): Value {
  if ("lit" in e) return e.lit;
  if ("var" in e) return get(e.var) ?? "";
  const x = () => evalExpr(e.args[0]!, get), y = () => evalExpr(e.args[1]!, get);
  switch (e.op) {
    case "+": { const a = x(), b = y(); return typeof a === "string" || typeof b === "string" ? valueText(a) + valueText(b) : num(a) + num(b); }
    case "-": return num(x()) - num(y());
    case "*": return num(x()) * num(y());
    case "/": { const d = num(y()); return d === 0 ? 0 : num(x()) / d; }
    case "==": return equal(x(), y());
    case "!=": return !equal(x(), y());
    case "<": return num(x()) < num(y());
    case "<=": return num(x()) <= num(y());
    case ">": return num(x()) > num(y());
    case ">=": return num(x()) >= num(y());
    case "&&": return truthy(x()) && truthy(y());
    case "||": return truthy(x()) || truthy(y());
    case "!": return !truthy(x());
    case "neg": return -num(x());
  }
  return "";
}
function coerce(type: string | undefined, v: Value): Value {
  if (type === "number" || type === "float") return num(v);
  if (type === "boolean") return truthy(v);
  if (type === "string") return valueText(v);
  return v;
}

// ---------- Übergänge ----------

function animation(t: Transition | undefined): { className: string; style: CSSProperties } {
  if (!t || t.type === "instant" || !t.duration) return { className: "", style: {} };
  const style: CSSProperties = { animationDuration: t.duration + "s", animationTimingFunction: t.easing ? "cubic-bezier(" + t.easing.join(",") + ")" : "ease-out" };
  if (t.type === "dissolve" || t.type === "smart-animate") return { className: "moqli-anim-fade", style };
  const dir = t.direction ?? "right";
  if (t.type === "move-out" || t.type === "slide-out") return { className: "moqli-anim-fade", style };
  return { className: "moqli-anim-from-" + dir, style };
}

// ---------- Navigation aus eigenem Code ----------

export interface MoqliApi {
  /** sichtbarer Bildschirm (ID) */
  screen: string;
  /** zu einem Bildschirm wechseln: ID, Pfad (z. B. "uebersicht") oder Name */
  navigate: (target: string, transition?: Transition) => void;
  /** Overlay öffnen bzw. schließen */
  openOverlay: (target: string, transition?: Transition) => void;
  closeOverlay: () => void;
  /** zurück (schließt zuerst ein Overlay) */
  back: () => void;
  /** Variablen des Prototyps lesen und setzen (ID oder Name) */
  vars: Record<string, Value>;
  setVar: (idOrName: string, value: Value) => void;
  /** Props einer Instanz mit der Variante, zu der die Laufzeit gewechselt hat */
  variant: <P extends object>(address: string, props: P) => P;
}
const MoqliContext = createContext<MoqliApi | undefined>(undefined);
/** Navigation und Variablen im eigenen Code, z. B. const { navigate } = useMoqli(); navigate("uebersicht") */
export function useMoqli(): MoqliApi {
  const api = useContext(MoqliContext);
  if (!api) throw new Error("useMoqli nur innerhalb von <Prototype>");
  return api;
}
/** In erzeugten Bildschirmen: Props von Instanzen, deren Variante per „Wechseln zu“ wechselt */
export function useVariant(): MoqliApi["variant"] {
  return useContext(MoqliContext)?.variant ?? ((_a, p) => p);
}
/** Verweis auf einen Bildschirm (ID, Pfad oder Name) */
export function ScreenLink({ to, children, className }: { to: string; children?: ReactNode; className?: string }) {
  const { navigate } = useMoqli();
  return <a href={"#/" + to} className={className} onClick={(e) => { e.preventDefault(); navigate(to); }}>{children}</a>;
}

// ---------- Prototyp ----------

interface Step { screen: string; transition?: Transition; sheet?: Action["sheet"]; /** linke untere Ecke des Auslösers (für Overlays „manual“) */ anchor?: { x: number; y: number } }

export function Prototype({ data, screens }: { data: PrototypeData; screens: Record<string, ComponentType> }) {
  // Fensterbreite und installierte App (Standalone) für Bildschirme eines Geräts
  const [viewport, setViewport] = useState(() => (typeof window === "undefined" ? 1024 : window.innerWidth));
  const standalone = typeof window !== "undefined" && (window.matchMedia?.("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true);
  useEffect(() => {
    const on = () => setViewport(window.innerWidth);
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  /** Bildschirm aus ID, Pfad oder Name */
  const lookup = useCallback((t: string): string | undefined => {
    if (data.screens[t]) return t;
    const k = t.replace(/^#?\/?/, "");
    return Object.keys(data.screens).find((id) => data.screens[id]!.path === k) ?? Object.keys(data.screens).find((id) => data.screens[id]!.name === t);
  }, [data]);
  const pathOf = (id: string) => "#/" + (data.screens[id]?.path ?? encodeURIComponent(id));
  const first = (): string => lookup(decodeURIComponent(location.hash.slice(1))) ?? data.start;
  /** Berechnete Variablen neu ausrechnen (mehrere Durchläufe, damit Formeln auf Formeln aufbauen können) */
  const computed = (values: Record<string, Value>): Record<string, Value> => {
    const list = Object.entries(data.variables).filter(([, v]) => v.expr);
    for (let pass = 0; pass < list.length; pass++) {
      let moved = false;
      for (const [id, v] of list) {
        const x = coerce(v.type, evalExpr(v.expr!, (k) => values[k]));
        if (x !== values[id]) { values[id] = x; moved = true; }
      }
      if (!moved) break;
    }
    return values;
  };
  const initialVars = () => computed(Object.fromEntries(Object.entries(data.variables).map(([id, v]) => [id, v.value])) as Record<string, Value>);
  const [stack, setStack] = useState<Step[]>(() => [{ screen: first() }]);
  const [overlays, setOverlays] = useState<Step[]>([]);
  const [vars, setVars] = useState<Record<string, Value>>(initialVars);
  /** Instanz-Adresse → aktuelle Variante (nach „Wechseln zu“) */
  const [variants, setVariants] = useState<Record<string, string>>({});
  /** Variante, die eine Instanz laut ihren Props zeigt (z. B. Listeneintrag mit status "Erledigt") */
  const shown = useRef<Record<string, string>>({});
  const root = useRef<HTMLDivElement>(null);
  const state = useRef({ stack, overlays, vars, variants });
  state.current = { stack, overlays, vars, variants };
  const hovered = useRef<{ el: Element; stack: Step[]; overlays: Step[] } | undefined>(undefined);
  const current = stack[stack.length - 1]!;

  // Adresse folgt dem Bildschirm (#/pfad); Zurück im Browser geht einen Schritt zurück
  useEffect(() => {
    const target = pathOf(current.screen);
    if (location.hash === target) return;
    if (stack.length > 1) history.pushState(null, "", target); else history.replaceState(null, "", target);
  }, [current.screen, stack.length]);
  useEffect(() => {
    const onPop = () => {
      const id = lookup(decodeURIComponent(location.hash.slice(1)));
      if (!id) return;
      setOverlays([]);
      setStack((st) => {
        const i = st.map((s) => s.screen).lastIndexOf(id);
        return i >= 0 ? st.slice(0, i + 1) : [...st, { screen: id }];
      });
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [lookup]);

  const run = useCallback((actions: Action[], from?: string, trigger?: Element) => {
    let { stack: st, overlays: ov } = state.current;
    const tr = trigger?.getBoundingClientRect();
    const anchor = tr ? { x: tr.left, y: tr.bottom } : undefined;
    const values = { ...state.current.vars };
    let changed = false;
    let switched: Record<string, string> | undefined;
    const get = (id: string) => values[id];
    const apply = (list: Action[], depth: number) => {
      for (const a of list) {
        if (a.type === "conditional") {
          if (depth > 8) continue;
          const b = (a.branches ?? []).find((x) => !x.condition || truthy(evalExpr(x.condition, get)));
          if (b) apply(b.actions, depth + 1);
        } else if (a.type === "set-variable" && a.variableId && a.value) {
          values[a.variableId] = coerce(data.variables[a.variableId]?.type, evalExpr(a.value, get));
          changed = true;
        } else if (a.type === "set-mode" && a.collectionId && a.modeId) {
          Object.assign(values, data.modes[a.collectionId]?.[a.modeId] ?? {});
          changed = true;
        } else if (a.type === "navigate" && a.target && data.screens[a.target]) {
          st = [...st, { screen: a.target, transition: a.transition }]; ov = [];
        } else if (a.type === "overlay" && overlayPick(a, window.innerWidth).target && data.screens[overlayPick(a, window.innerWidth).target!]) {
          const pick = overlayPick(a, window.innerWidth);
          ov = [...ov, { screen: pick.target!, transition: a.transition, sheet: pick.sheet, anchor }];
        } else if (a.type === "swap-overlay" && overlayPick(a, window.innerWidth).target && data.screens[overlayPick(a, window.innerWidth).target!]) {
          // beim Tauschen bleibt der Auslöser des ersetzten Overlays
          const t = overlayPick(a, window.innerWidth).target!;
          ov = ov.length ? [...ov.slice(0, -1), { screen: t, transition: a.transition, anchor: ov[ov.length - 1]!.anchor ?? anchor }] : [{ screen: t, transition: a.transition, anchor }];
        } else if (a.type === "close") {
          ov = ov.slice(0, -1);
        } else if (a.type === "back") {
          if (ov.length) ov = ov.slice(0, -1);
          else if (st.length > 1) st = st.slice(0, -1);
        } else if (a.type === "change-to" && a.target && from && data.hosts?.[from.split("#")[0]!] && data.variantProps?.[a.target]) {
          switched = { ...(switched ?? state.current.variants), [from]: a.target };
        } else if (a.type === "url" && a.url) {
          window.open(a.url, "_blank", "noopener");
        } else if (a.type === "scroll-to" && a.target) {
          const el = root.current?.querySelector('[data-moqli-id="' + CSS.escape(a.target) + '"], [data-moqli="' + CSS.escape(a.target) + '"]');
          el?.scrollIntoView({ behavior: "smooth", block: "start" });
        }
      }
    };
    apply(actions, 0);
    if (st !== state.current.stack) setStack(st);
    if (ov !== state.current.overlays) setOverlays(ov);
    if (changed) setVars(computed(values));
    if (switched) setVariants(switched);
  }, [data]);

  /** Interaktionen einer Ebene; bei wechselnden Instanzen die eigenen plus die der aktuellen Variante */
  const listFor = (id: string): Interaction[] | undefined => {
    // Einträge einer Liste: Adresse#Index – Interaktionen der Vorlage, Zustand je Eintrag
    const h = data.hosts?.[id.split("#")[0]!];
    if (!h) return data.interactions[id]?.list;
    const cur = state.current.variants[id] ?? shown.current[id] ?? h.component;
    const inherited = (data.variantInteractions?.[cur] ?? []).filter((i) => !h.own.some((o) => o.trigger === i.trigger));
    return [...h.own, ...inherited];
  };

  /** Innerste Ebene mit passendem Auslöser (von innen nach außen) */
  const find = (target: EventTarget | null, triggers: string[]): { el: Element; id: string; list: Interaction[] } | undefined => {
    let el = target instanceof Element ? target : null;
    while (el && el !== root.current) {
      const id = el.getAttribute("data-moqli");
      if (id) {
        const list = listFor(id)?.filter((i) => triggers.includes(i.trigger));
        if (list?.length) return { el, id, list };
      }
      el = el.parentElement;
    }
    return undefined;
  };
  const fire = (hit: { id: string; list: Interaction[]; el?: Element } | undefined) => { for (const i of hit?.list ?? []) run(i.actions, hit!.id, hit!.el); };

  // Gesten: Ziehen, Wischen, langes Drücken, Ziehen zum Aktualisieren (Touch und Maus)
  const gesture = useRef<{ x: number; y: number; t: number; target: EventTarget | null; long?: number; done?: boolean; dragged?: boolean } | undefined>(undefined);
  const suppress = useRef(false);
  const onPointerDown = (e: PointerEvent) => {
    const g = { x: e.clientX, y: e.clientY, t: Date.now(), target: e.target as EventTarget | null, long: undefined as number | undefined, done: false };
    const lp = find(e.target, ["long-press"]);
    if (lp) g.long = window.setTimeout(() => { if (gesture.current === g) { g.done = true; suppress.current = true; fire(lp); } }, 500);
    gesture.current = g;
  };
  const onPointerMove = (e: PointerEvent) => {
    const g = gesture.current;
    if (!g) return;
    const dist = Math.hypot(e.clientX - g.x, e.clientY - g.y);
    if (g.long && dist > 10) { clearTimeout(g.long); g.long = undefined; }
    // „Ziehen“ erst nach einer kleinen Bewegung (wie Figma); Wischen an derselben oder einer inneren Ebene geht vor
    if (g.done || g.dragged || dist < 4) return;
    const drag = find(g.target, ["drag"]);
    const dx = e.clientX - g.x, dy = e.clientY - g.y;
    const swipe = find(g.target, [Math.abs(dx) >= Math.abs(dy) ? (dx < 0 ? "swipe-left" : "swipe-right") : (dy < 0 ? "swipe-up" : "swipe-down")]);
    if (!drag || (swipe && (swipe.el === drag.el || drag.el.contains(swipe.el)))) return;
    g.dragged = true; suppress.current = true;
    if (g.long) { clearTimeout(g.long); g.long = undefined; }
    fire(drag);
  };
  const onPointerUp = (e: PointerEvent) => {
    const g = gesture.current;
    gesture.current = undefined;
    if (!g) return;
    if (g.long) clearTimeout(g.long);
    if (g.done || g.dragged) return;
    const dx = e.clientX - g.x, dy = e.clientY - g.y, ax = Math.abs(dx), ay = Math.abs(dy);
    if (Math.hypot(dx, dy) > 8) suppress.current = true;
    const trig = ax > 40 && ax > ay * 1.3 ? (dx < 0 ? "swipe-left" : "swipe-right") : ay > 40 && ay > ax * 1.3 ? (dy < 0 ? "swipe-up" : "swipe-down") : undefined;
    if (!trig) return;
    const hit = find(g.target, [trig]);
    if (hit) { fire(hit); return; }
    if (trig !== "swipe-down" || ay < 60) return;
    // Ziehen zum Aktualisieren: nur am Anfang der scrollenden Liste
    const pull = find(g.target, ["pull-to-refresh"]);
    let el = g.target instanceof Element ? g.target : null;
    while (el && el !== root.current && !(el.scrollHeight > el.clientHeight && getComputedStyle(el).overflowY !== "visible")) el = el.parentElement;
    if (pull && (!el || el === root.current || el.scrollTop <= 0)) fire(pull);
  };

  // Sheets: Griff ziehen, zum Rastpunkt einrasten oder nach unten wegwischen
  const [sheetIdx, setSheetIdx] = useState<Record<number, number>>({});
  const sheetDrag = useRef<{ i: number; y: number; el: HTMLElement; h: number } | undefined>(undefined);
  const onSheetDown = (i: number) => (e: PointerEvent) => {
    const el = (e.currentTarget as HTMLElement).parentElement!;
    sheetDrag.current = { i, y: e.clientY, el, h: el.getBoundingClientRect().height };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    el.style.transition = "none";
  };
  const onSheetMove = (e: PointerEvent) => {
    const d = sheetDrag.current;
    if (!d) return;
    const dy = e.clientY - d.y;
    d.el.style.height = Math.max(0, d.h - dy) + "px";
  };
  const onSheetUp = (o: Step) => (e: PointerEvent) => {
    const d = sheetDrag.current;
    sheetDrag.current = undefined;
    if (!d || !o.sheet) return;
    const stageH = root.current?.clientHeight ?? window.innerHeight;
    const now = (d.h - (e.clientY - d.y)) / stageH;
    d.el.style.transition = "";
    d.el.style.height = "";
    const detents = o.sheet.detents;
    if (o.sheet.dismissible !== false && now < detents[0]! * 0.6) { setOverlays((ov) => ov.slice(0, d.i)); return; }
    let best = 0;
    detents.forEach((v, k) => { if (Math.abs(v - now) < Math.abs(detents[best]! - now)) best = k; });
    setSheetIdx((m) => ({ ...m, [d.i]: best }));
  };

  const onClick = (e: MouseEvent) => {
    if (suppress.current) { suppress.current = false; return; }
    const backdrop = (e.target as Element).classList?.contains("moqli-overlay");
    if (backdrop) {
      const top = overlays[overlays.length - 1];
      if (top && data.screens[top.screen]?.overlay?.closeOnOutside === false) return;
      setOverlays((o) => o.slice(0, -1)); return;
    }
    fire(find(e.target, ["click"]));
  };
  const onMouseDown = (e: MouseEvent) => fire(find(e.target, ["press"]));
  const onMouseOver = (e: MouseEvent) => {
    const hit = find(e.target, ["mouse-enter", "hover"]);
    if (!hit || (e.relatedTarget instanceof Node && hit.el.contains(e.relatedTarget))) return;
    if (hit.list.some((i) => i.trigger === "hover")) hovered.current = { el: hit.el, stack: state.current.stack, overlays: state.current.overlays };
    fire(hit);
  };
  const onMouseOut = (e: MouseEvent) => {
    const h = hovered.current;
    if (h && !(e.relatedTarget instanceof Node && h.el.contains(e.relatedTarget)) && (e.target === h.el || h.el.contains(e.target as Node))) {
      hovered.current = undefined;
      setStack(h.stack); setOverlays(h.overlays);
    }
    const hit = find(e.target, ["mouse-leave"]);
    if (hit && !(e.relatedTarget instanceof Node && hit.el.contains(e.relatedTarget))) fire(hit);
  };

  // „Nach Verzögerung“ auf dem sichtbaren Bildschirm und den Overlays
  const visible = [current.screen, ...overlays.map((o) => o.screen)].join("|");
  useEffect(() => {
    const shown = new Set(visible.split("|"));
    const timers: number[] = [];
    for (const { screen, list } of Object.values(data.interactions)) {
      if (!shown.has(screen)) continue;
      for (const i of list) if (i.trigger === "after-delay") timers.push(window.setTimeout(() => run(i.actions), (i.delay ?? 0) * 1000));
    }
    return () => timers.forEach((t) => clearTimeout(t));
  }, [visible, data, run]);

  // Tastenauslöser: oberstes Overlay zuerst, dann der Bildschirm; nicht beim Tippen in Feldern
  useEffect(() => {
    const shown = visible.split("|").reverse();
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.repeat || (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)))) return;
      for (const screen of shown) {
        for (const entry of Object.values(data.interactions)) {
          if (entry.screen !== screen) continue;
          const i = entry.list.find((x) => x.trigger === "key" && keyMatches(e, x.key));
          if (i) { e.preventDefault(); run(i.actions); return; }
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [visible, data, run]);

  // Gamepad: Tastenauslöser mit Belegung „Gamepad:A“ usw. (Standardbelegung der Gamepad-API), steigende Flanke
  useEffect(() => {
    const shown = visible.split("|").reverse();
    const wanted = Object.values(data.interactions).some((e) => shown.includes(e.screen) && e.list.some((x) => x.trigger === "key" && x.key?.startsWith("Gamepad:")));
    if (!wanted || !("getGamepads" in navigator)) return;
    const prev = new Map<number, boolean[]>();
    let raf = 0;
    const poll = () => {
      for (const pad of navigator.getGamepads()) {
        if (!pad) continue;
        const before = prev.get(pad.index) ?? [];
        const now = pad.buttons.map((b) => b.pressed);
        prev.set(pad.index, now);
        now.forEach((p, i) => {
          if (!p || before[i] || i >= GAMEPAD_BUTTONS.length) return;
          const binding = "Gamepad:" + GAMEPAD_BUTTONS[i];
          for (const screen of shown) {
            for (const entry of Object.values(data.interactions)) {
              if (entry.screen !== screen) continue;
              const hit = entry.list.find((x) => x.trigger === "key" && x.key === binding);
              if (hit) { run(hit.actions); return; }
            }
          }
        });
      }
      raf = requestAnimationFrame(poll);
    };
    raf = requestAnimationFrame(poll);
    return () => cancelAnimationFrame(raf);
  }, [visible, data, run]);

  // Texte an Variablen
  useEffect(() => {
    root.current?.querySelectorAll("[data-text-var]").forEach((el) => {
      const id = el.getAttribute("data-text-var")!;
      if (id in vars) el.textContent = valueText(vars[id]);
    });
    // Sichtbarkeit an Wahrheitswert-Variablen
    root.current?.querySelectorAll("[data-visible-var]").forEach((el) => {
      const id = el.getAttribute("data-visible-var")!;
      // die Ebene liest „display: var(--token, …)“: none blendet aus, initial nimmt den Rückfallwert
      if (id in vars) (el as HTMLElement).style.setProperty(el.getAttribute("data-visible-css") ?? "--moqli-visible", truthy(vars[id]) ? "initial" : "none");
    });
  }, [vars, visible]);

  const restart = (screen = data.start) => { setStack([{ screen }]); setOverlays([]); setVars(initialVars()); setVariants({}); };
  const api = useMemo<MoqliApi>(() => ({
    screen: current.screen,
    navigate: (t, transition) => { const id = lookup(t); if (id) run([{ type: "navigate", target: id, transition }]); },
    openOverlay: (t, transition) => { const id = lookup(t); if (id) run([{ type: "overlay", target: id, transition }]); },
    closeOverlay: () => run([{ type: "close" }]),
    back: () => run([{ type: "back" }]),
    vars,
    setVar: (k, v) => {
      const id = data.variables[k] ? k : Object.keys(data.variables).find((x) => data.variables[x]!.name === k);
      if (id) setVars((o) => computed({ ...o, [id]: coerce(data.variables[id]!.type, v) }));
    },
    variant: (address, props) => {
      const cur = variants[address];
      if (cur && data.variantProps?.[cur]) return { ...props, ...data.variantProps[cur] };
      // ohne Wechsel: Variante aus den Props bestimmen (fehlende Werte wie in der ersten Variante)
      const list = data.hosts?.[address.split("#")[0]!]?.variants ?? [];
      const vp = data.variantProps ?? {};
      const given = props as Record<string, Value>;
      const def = vp[list[0] ?? ""] ?? {};
      const match = list.find((v) => Object.entries(vp[v] ?? {}).every(([k, x]) => (k in given ? given[k] : def[k]) === x));
      if (match) shown.current[address] = match;
      return props;
    },
  }), [current.screen, vars, variants, data, lookup, run]);
  const ids = Object.keys(data.screens);
  const Screen = screens[current.screen];
  const size = data.screens[current.screen];
  const anim = animation(current.transition);
  // Auf dem Gerät (schmales Fenster) oder installiert: Bildschirm füllt das Fenster, Safe Areas kommen vom Gerät
  const fill = !!size?.device && (standalone || size.device.group === "desktop" || viewport < size.width * 1.25);
  const safeVars = size?.device && !fill ? { "--moqli-safe-top": size.device.safe.top + "px", "--moqli-safe-right": size.device.safe.right + "px", "--moqli-safe-bottom": size.device.safe.bottom + "px", "--moqli-safe-left": size.device.safe.left + "px" } as CSSProperties : {};
  return (
    <MoqliContext.Provider value={api}>
    <div className={"moqli-stage" + (fill ? " moqli-stage-fill" : "")} ref={root} onClick={onClick} onMouseDown={onMouseDown} onMouseOver={onMouseOver} onMouseOut={onMouseOut}
      onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={() => { gesture.current = undefined; }}>
      <div key={stack.length + ":" + current.screen} className={"moqli-screen " + anim.className + (fill ? " moqli-fill" : "")} data-fit={fill ? size?.device?.fit : undefined}
        style={fill ? anim.style : { width: size?.width, height: size?.height, ...safeVars, ...anim.style }}>
        {Screen ? <Screen /> : null}
      </div>
      {overlays.map((o, i) => {
        const O = screens[o.screen];
        const a = animation(o.transition ?? { type: "dissolve", duration: 0.2 });
        const s = data.screens[o.screen];
        if (o.sheet) {
          const d = o.sheet.detents[sheetIdx[i] ?? 0] ?? 0.5;
          return (
            <div key={i + ":" + o.screen} className="moqli-overlay moqli-sheet-wrap">
              <div className="moqli-sheet" style={{ height: d * 100 + "%" }}>
                {o.sheet.grabber !== false && <div className="moqli-grabber" onPointerDown={onSheetDown(i)} onPointerMove={onSheetMove} onPointerUp={onSheetUp(o)} />}
                <div className="moqli-sheet-body" style={{ width: s?.width }}>{O ? <O /> : null}</div>
              </div>
            </div>
          );
        }
        const os = overlayStyle(s?.overlay, o.anchor);
        return (
          <div key={i + ":" + o.screen} className="moqli-overlay" style={os.wrap}>
            <div className={"moqli-overlay-box " + a.className} style={{ width: s?.width, height: s?.height, ...os.box, ...a.style }}>{O ? <O /> : null}</div>
          </div>
        );
      })}
      {!standalone && <div className="moqli-bar" onClick={(e) => e.stopPropagation()}>
        {data.flows.length > 1 && (
          <select aria-label="Ablauf" value="" onChange={(e) => e.target.value && restart(e.target.value)}>
            <option value="">Ablauf …</option>
            {data.flows.map((f) => <option key={f.screen} value={f.screen}>{f.name}</option>)}
          </select>
        )}
        {ids.length > 1 && (
          <select aria-label="Bildschirm" value={current.screen} onChange={(e) => api.navigate(e.target.value)}>
            {ids.map((id) => <option key={id} value={id}>{data.screens[id]!.name}</option>)}
          </select>
        )}
        <button type="button" onClick={() => restart()} title="Neu starten">↺</button>
      </div>}
    </div>
    </MoqliContext.Provider>
  );
}
`;

export const PROJECT_RUNTIME_CSS = `/* wie im Design: Größen schließen Innenabstand und Kontur ein, Texte ohne Außenabstand */
*, *::before, *::after { box-sizing: border-box; }
p { margin: 0; }
html, body, #root { margin: 0; height: 100%; }
body { font-family: system-ui, sans-serif; }
.moqli-stage { box-sizing: border-box; height: 100%; display: flex; background: #1f1f1f; overflow: auto; }
/* margin: auto zentriert, ohne große Bildschirme links abzuschneiden */
.moqli-screen { position: relative; flex: none; margin: auto; overflow: hidden; animation-fill-mode: both; }
.moqli-screen > * { position: relative !important; left: 0 !important; top: 0 !important; }
/* Bildschirme eines Geräts füllen auf dem Gerät das Fenster (Constraints und Auto Layout passen den Inhalt an) */
.moqli-stage-fill { background: none; }
.moqli-screen.moqli-fill { margin: 0; width: 100%; min-height: 100%; }
.moqli-screen.moqli-fill > * { width: 100% !important; }
.moqli-screen.moqli-fill[data-fit="screen"] > * { height: 100dvh !important; }
.moqli-overlay { position: fixed; inset: 0; display: flex; overflow: auto; background: rgba(0, 0, 0, 0.4); animation: moqli-fade 0.2s both; }
.moqli-overlay-box { position: relative; flex: none; margin: auto; overflow: hidden; animation-fill-mode: both; }
.moqli-overlay-box > * { position: relative !important; left: 0 !important; top: 0 !important; }
/* Sheets von unten (Rastpunkte, Griff, Wegwischen) */
.moqli-sheet-wrap { align-items: flex-end; justify-content: center; overflow: hidden; }
.moqli-sheet { position: relative; width: 100%; max-height: 100%; background: #fff; border-radius: 12px 12px 0 0; overflow: hidden; animation: moqli-from-bottom 0.35s cubic-bezier(0.25, 0.1, 0.25, 1) both; transition: height 0.35s cubic-bezier(0.2, 0, 0, 1); touch-action: none; display: flex; flex-direction: column; align-items: center; }
.moqli-grabber { flex: none; width: 100%; height: 22px; cursor: grab; position: relative; }
.moqli-grabber::after { content: ""; position: absolute; left: 50%; top: 6px; width: 36px; height: 5px; margin-left: -18px; border-radius: 3px; background: rgba(0, 0, 0, 0.22); }
.moqli-sheet-body { flex: 1; max-width: 100%; overflow: auto; }
.moqli-sheet-body > * { position: relative !important; left: 0 !important; top: 0 !important; }
@media (prefers-color-scheme: dark) { .moqli-sheet { background: #1c1c1e; } .moqli-grabber::after { background: rgba(255, 255, 255, 0.3); } }
[data-moqli-click] { cursor: pointer; }
[data-scroll="vertical"] { overflow-y: auto !important; }
[data-scroll="horizontal"] { overflow-x: auto !important; }
[data-scroll="both"] { overflow: auto !important; }
.moqli-bar { position: fixed; right: 12px; bottom: 12px; display: flex; gap: 6px; opacity: 0.6; }
.moqli-bar:hover { opacity: 1; }
.moqli-bar button, .moqli-bar select { font: inherit; padding: 4px 10px; border-radius: 6px; border: 1px solid #555; background: #2b2b2b; color: #eee; cursor: pointer; }
.moqli-anim-fade { animation-name: moqli-fade; }
.moqli-anim-from-left { animation-name: moqli-from-left; }
.moqli-anim-from-right { animation-name: moqli-from-right; }
.moqli-anim-from-top { animation-name: moqli-from-top; }
.moqli-anim-from-bottom { animation-name: moqli-from-bottom; }
@keyframes moqli-fade { from { opacity: 0; } }
@keyframes moqli-from-left { from { transform: translateX(-100%); } }
@keyframes moqli-from-right { from { transform: translateX(100%); } }
@keyframes moqli-from-top { from { transform: translateY(-100%); } }
@keyframes moqli-from-bottom { from { transform: translateY(100%); } }
`;

/** Lottie-Komponente des erzeugten Projekts (lottie-web, SVG-Renderer) */
export const PROJECT_LOTTIE = `// erzeugt von Moqli: Lottie-Animation einer Bildfüllung (lottie-web)
import { useEffect, useRef, type CSSProperties } from "react";
import lottie from "lottie-web";

export function MoqliLottie({ src, autoplay = true, loop = true, speed = 1, fit = "cover", style }: {
  src: string; autoplay?: boolean; loop?: boolean; speed?: number; fit?: "cover" | "contain"; style?: CSSProperties;
}) {
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!el.current) return;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const anim = lottie.loadAnimation({
      container: el.current, renderer: "svg", path: src, loop, autoplay: autoplay && !reduce,
      rendererSettings: { preserveAspectRatio: fit === "contain" ? "xMidYMid meet" : "xMidYMid slice" },
    });
    anim.setSpeed(speed);
    return () => anim.destroy();
  }, [src, autoplay, loop, speed, fit]);
  return <div ref={el} aria-hidden="true" style={style} />;
}
`;
