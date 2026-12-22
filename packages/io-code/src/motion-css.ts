/**
 * Motion als CSS (Welle 16.4): die Animation einer Ebene (`node.motion`, siehe packages/model/src/motion.ts) als
 * `@keyframes` und `animation`-Eigenschaft – für den Code-Reiter (CSS) und den React-Export (CSS-Module bzw. Tailwind).
 *
 * - Je Eigenschaftsgruppe ein `@keyframes`-Block, weil jede Spur eigene Zeiten und Verläufe hat; die Gruppen laufen
 *   über eine kommagetrennte `animation`-Liste gleichzeitig. Prozent = Zeit / Durchlauf, 0 % und 100 % sind immer da
 *   (sonst nähme CSS den gestalteten Wert).
 * - Lage, Drehung und Skalierung über die Einzel-Eigenschaften `translate`, `rotate` und `scale` (als Abstand zum
 *   gestalteten Wert, damit sie mit `left`/`top`/`transform` der Ebene zusammenspielen), Größe über `width`/`height`,
 *   Füllfarbe über `background-color` (Text: `color`), Eckenradius über `border-radius`.
 * - Verlauf je Segment als `animation-timing-function` am Keyframe, ab dem es gilt: Kurve → `cubic-bezier()` bzw.
 *   CSS-Name, Feder → `linear()` mit Stützstellen, Easing-Variable → `var(--name, cubic-bezier(…))` wie der
 *   Token-Export (Welle 9.7). Timing-Variablen sind in den Zeiten aufgelöst und stehen als Kommentar dabei.
 * - Haben X und Y unterschiedliche Keyframes, werden beide auf einen gemeinsamen Takt gesampelt (linear).
 * - Wiederholen → `infinite` (Schleife) bzw. `infinite alternate`, Verzögerung → `animation-delay`, immer
 *   `fill-mode: both` (vor dem Start gilt der erste Keyframe wie im Player). Auslöser „Animation abspielen“: die
 *   Animation steht pausiert und wird per Skript auf `running` gesetzt.
 */
import {
  effectiveKeyframes, formatEasing, foldAscii, motionBase, motionCycle, resolveVariableEasing, sampleTrack, springEasing,
  DEFAULT_MOTION_EASING, type Color, type MoqliDocument, type MotionEasing, type MotionKeyframe, type MotionProp, type MotionValue, type Node,
} from "@moqli/model";

export interface MotionCss {
  /** Eigenschaften am Element (`animation`, ggf. `animation-play-state`) */
  props: Record<string, string>;
  /** `@keyframes`-Blöcke (je Gruppe einer) */
  keyframes: string[];
  /** Hinweise (Timing-Variablen, Auslöser) */
  notes: string[];
}

type Group = "translate" | "rotate" | "scale" | "width" | "height" | "opacity" | "fill" | "radius";
const GROUPS: { key: Group; props: MotionProp[] }[] = [
  { key: "translate", props: ["x", "y"] }, { key: "rotate", props: ["rotation"] }, { key: "scale", props: ["scale"] },
  { key: "width", props: ["width"] }, { key: "height", props: ["height"] }, { key: "opacity", props: ["opacity"] },
  { key: "fill", props: ["fill"] }, { key: "radius", props: ["cornerRadius"] },
];

const r3 = (n: number) => String(Math.round(n * 1000) / 1000);
const r2 = (n: number) => String(Math.round(n * 100) / 100);
const pct = (t: number, cycle: number) => `${r3((t / cycle) * 100)}%`;
const hex = (c: Color) => {
  const to = (v: number) => Math.round(Math.max(0, Math.min(1, v)) * 255);
  return c.a >= 0.999 ? `#${[c.r, c.g, c.b].map((v) => to(v).toString(16).padStart(2, "0")).join("")}` : `rgba(${to(c.r)}, ${to(c.g)}, ${to(c.b)}, ${r2(c.a)})`;
};

/** Name für Keyframes aus dem Ebenennamen (Kleinbuchstaben, Bindestriche) */
export function motionIdent(name: string): string {
  const s = foldAscii(name).replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, "").toLowerCase();
  return /^[a-z]/.test(s) ? s : `layer-${s || "x"}`;
}

/** Feder als CSS `linear()` mit gleichmäßig verteilten Stützstellen (darf überschwingen) */
export function springLinear(ease: (p: number) => number, steps = 32): string {
  const vals: string[] = [];
  for (let i = 0; i <= steps; i++) vals.push(r3(i === 0 ? 0 : i === steps ? 1 : ease(i / steps)));
  return `linear(${vals.join(", ")})`;
}

/** Verlauf eines Segments als CSS-Timing-Funktion */
export function easingCss(doc: MoqliDocument, e: MotionEasing | undefined): string {
  if (!e) return formatEasing(DEFAULT_MOTION_EASING);
  if ("curve" in e) return formatEasing(e.curve);
  if ("spring" in e) return springLinear(springEasing(e.spring).ease);
  const v = doc.variables[e.variable];
  const b = resolveVariableEasing(doc, e.variable) ?? DEFAULT_MOTION_EASING;
  const fallback = `cubic-bezier(${b.map(r3).join(", ")})`;
  return v ? `var(${cssVarName(v)}, ${fallback})` : fallback;
}

/** wie variableCssName im Code-Export (Kopie, damit diese Datei ohne Zyklus mit index.ts auskommt) */
function cssVarName(v: { name: string; codeSyntax?: Record<string, string> | undefined }): string {
  const web = v.codeSyntax?.["WEB"];
  const raw = web ? web.replace(/^var\((--[^,)]+).*$/, "$1") : v.name;
  if (raw.startsWith("--")) return raw;
  return "--" + foldAscii(raw).replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, "").toLowerCase();
}

interface Stop { t: number; values: Partial<Record<MotionProp, MotionValue>>; timing?: string }

const sameEasing = (a: MotionKeyframe, b: MotionKeyframe) => JSON.stringify(a.easing ?? null) === JSON.stringify(b.easing ?? null);

/** Stützpunkte einer Gruppe: exakt, wenn nur eine Spur animiert oder alle denselben Takt haben; sonst gesampelt */
function groupStops(doc: MoqliDocument, tracks: [MotionProp, MotionKeyframe[]][], cycle: number): Stop[] {
  const eff = tracks.map(([p, k]) => [p, effectiveKeyframes(doc, k)] as const);
  const [, first] = eff[0]!;
  const aligned = eff.every(([, k]) => k.length === first.length && k.every((x, i) => Math.abs(x.t - first[i]!.t) < 0.5 && (i === k.length - 1 || sameEasing(x, first[i]!))));
  if (aligned) {
    return first.map((k, i) => ({
      t: k.t,
      values: Object.fromEntries(eff.map(([p, kk]) => [p, kk[i]!.value])),
      ...(i < first.length - 1 ? { timing: easingCss(doc, k.easing) } : {}),
    }));
  }
  // gemeinsamer Takt: alle Keyframe-Zeiten plus höchstens 1/60 s Abstand, linear dazwischen
  const times = new Set<number>([0, cycle]);
  for (const [, k] of eff) for (const x of k) times.add(x.t);
  const step = 1000 / 60;
  for (let t = 0; t < cycle; t += step) times.add(Math.round(t * 10) / 10);
  return [...times].filter((t) => t >= 0 && t <= cycle).sort((a, b) => a - b).map((t) => ({
    t, values: Object.fromEntries(tracks.map(([p, k]) => [p, sampleTrack(doc, k, t)!])), timing: "linear",
  }));
}

/**
 * Animation einer Ebene als CSS. `name` ist der Stamm der Keyframe-Namen (Standard: aus dem Ebenennamen);
 * undefined, wenn die Ebene keine Animation hat.
 */
export function motionCss(doc: MoqliDocument, n: Node, opts: { name?: string } = {}): MotionCss | undefined {
  const m = n.motion;
  if (!m) return undefined;
  const cycle = motionCycle(doc, m);
  if (cycle <= 0) return undefined;
  const base = motionBase(n);
  const stem = opts.name ?? motionIdent(n.name);
  const keyframes: string[] = [];
  const anims: string[] = [];
  const notes: string[] = [];
  const iter = m.repeat === "loop" ? " infinite" : m.repeat === "alternate" ? " infinite alternate" : "";
  const delay = m.delay ? ` ${Math.round(m.delay)}ms` : " 0ms";
  for (const g of GROUPS) {
    const tracks = g.props.flatMap((p) => { const k = m.tracks[p]; return k?.length ? [[p, k] as [MotionProp, MotionKeyframe[]]] : []; });
    if (!tracks.length) continue;
    const stops = groupStops(doc, tracks, cycle);
    const num = (s: Stop, p: Exclude<MotionProp, "fill">) => { const v = s.values[p]; return typeof v === "number" ? v : base[p]; };
    const decl = (s: Stop): string => {
      switch (g.key) {
        case "translate": return `translate: ${r2(num(s, "x") - base.x)}px ${r2(num(s, "y") - base.y)}px;`;
        case "rotate": return `rotate: ${r2(num(s, "rotation") - base.rotation)}deg;`;
        case "scale": return `scale: ${r3(num(s, "scale"))};`;
        case "width": return `width: ${r2(Math.max(0, num(s, "width")))}px;`;
        case "height": return `height: ${r2(Math.max(0, num(s, "height")))}px;`;
        case "opacity": return `opacity: ${r3(Math.max(0, Math.min(1, num(s, "opacity"))))};`;
        case "radius": return `border-radius: ${r2(Math.max(0, num(s, "cornerRadius")))}px;`;
        case "fill": { const c = s.values.fill; return typeof c === "object" ? `${n.type === "text" ? "color" : "background-color"}: ${hex(c)};` : ""; }
      }
    };
    const lines: string[] = [];
    const firstStop = stops[0]!, lastStop = stops[stops.length - 1]!;
    if (firstStop.t > 0) lines.push(`  0% { ${decl(firstStop)} animation-timing-function: linear; }`);
    stops.forEach((s, i) => {
      const tf = i < stops.length - 1 ? s.timing : undefined;
      lines.push(`  ${pct(s.t, cycle)} { ${decl(s)}${tf ? ` animation-timing-function: ${tf};` : ""} }`);
    });
    if (lastStop.t < cycle) lines.push(`  100% { ${decl(lastStop)} }`);
    const name = `${stem}-${g.key}`;
    keyframes.push(`@keyframes ${name} {\n${lines.join("\n")}\n}`);
    anims.push(`${name} ${Math.round(cycle)}ms linear${delay}${iter} both`);
    // Timing-Variablen: Zeiten sind aufgelöst, der Name steht dabei
    for (const [, k] of tracks) for (const x of k) if (x.timing && doc.variables[x.timing]) notes.push(`Segmentdauer aus Timing-Variable ${cssVarName(doc.variables[x.timing]!)} (aufgelöst)`);
  }
  if (!anims.length) return undefined;
  const props: Record<string, string> = { animation: anims.join(", ") };
  if (m.trigger === "action") {
    props["animation-play-state"] = "paused";
    notes.push("Auslöser „Animation abspielen“: animation-play-state per Skript auf running setzen");
  }
  return { props, keyframes, notes: [...new Set(notes)] };
}

/** Keyframes samt Hinweisen als ein CSS-Text (Code-Reiter) */
export function motionCssText(mc: MotionCss): string {
  return [...mc.notes.map((t) => `/* ${t.replace(/\*\//g, "* /")} */`), ...mc.keyframes].join("\n\n");
}
