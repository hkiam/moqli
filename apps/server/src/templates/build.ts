/**
 * Baukasten für Vorlagen: erzeugt Befehle (Op) für planOps – Rahmen mit Auto Layout, Texte mit Farbvariablen,
 * Icons als Vektoren, Komponenten mit Varianten und Eigenschaften. Verweise sind „$name“ (eindeutig je Builder).
 */
import type { Op, OpInteraction, OpProps } from "@moqli/model";
import { ICONS, type IconName } from "./icons.ts";

export type Ref = string;
export type Platform = "ios" | "android" | "desktop";

/** Stilname zum Gewicht (wie Figma) */
const STYLE: Record<number, string> = { 400: "Regular", 500: "Medium", 600: "Semi Bold", 700: "Bold" };

export interface TextOpts extends OpProps {
  size?: number;
  weight?: 400 | 500 | 600 | 700;
  /** Farbvariable im Thema (Name), Standard „Text“ */
  color?: string;
  /** füllt die Breite einer Spalte (strecken, automatische Höhe) */
  wide?: boolean;
  lh?: number;
}

export interface BoxOpts extends OpProps {
  dir?: "vertical" | "horizontal";
  gap?: number;
  pad?: number | [number, number] | [number, number, number, number];
  align?: "start" | "center" | "end";
  justify?: "start" | "center" | "end" | "space-between";
  /** Größe aus dem Inhalt (beide Achsen) bzw. nur quer */
  hug?: boolean;
  hugCross?: boolean;
  /** Farbvariable der Füllung; null = keine Füllung */
  bg?: string | null;
  radius?: number;
  /** im Auto Layout: Breite strecken bzw. wachsen */
  stretch?: boolean;
  grow?: boolean;
  /** Kontur in Farbvariable */
  border?: string;
  absolute?: boolean;
}

const padOf = (p: BoxOpts["pad"]) => {
  if (p === undefined) return 0;
  if (typeof p === "number") return p;
  if (p.length === 2) return { top: p[0], bottom: p[0], left: p[1], right: p[1] };
  return { top: p[0], right: p[1], bottom: p[2], left: p[3] };
};

export class Build {
  readonly ops: Op[] = [];
  private n = 0;
  constructor(private readonly tag = "t", readonly theme = "Thema") {}

  private ref(hint: string) { return `${this.tag}${hint.replace(/[^A-Za-z0-9]/g, "").slice(0, 10)}${(++this.n).toString(36)}`; }
  push(...ops: Op[]) { this.ops.push(...ops); }

  /** Verweis umbenennen (z. B. auf einen festen Namen, den frühere Interaktionen schon als Ziel nutzen) */
  alias(from: Ref, to: Ref) {
    const f = from.slice(1), t = to.slice(1);
    const json = JSON.stringify(this.ops).split(`"${from}"`).join(`"${to}"`).split(`"${f}"`).join(`"${t}"`);
    this.ops.splice(0, this.ops.length, ...(JSON.parse(json) as Op[]));
  }
  v(name: string) { return `${this.theme}/${name}`; }

  page(name: string): Ref {
    const r = this.ref("page");
    this.push({ op: "page", ref: r, name });
    return `$${r}`;
  }

  /** Rahmen (oder Komponente) mit optionalem Auto Layout */
  box(parent: Ref, o: BoxOpts = {}, type: "frame" | "component" = "frame"): Ref {
    const r = this.ref(o.name ?? "box");
    const { dir, gap, pad, align, justify, hug, hugCross, bg, radius, stretch, grow, border, absolute, ...rest } = o;
    const props: OpProps = { ...rest };
    if (dir) props.autoLayout = {
      direction: dir, spacing: gap ?? 0, padding: padOf(pad), counterAlign: align ?? "start", primaryAlign: justify ?? "start",
      primarySizing: hug ? "hug" : "fixed", counterSizing: hug || hugCross ? "hug" : "fixed",
    };
    if (bg === null) props.fill = null;
    else if (bg) props.fillVariable = this.v(bg);
    else if (type === "frame") props.fill = null;
    if (radius) props.cornerRadius = radius;
    if (border) { props.stroke = { color: "#000000", weight: 1, align: "inside" }; props.strokeVariable = this.v(border); }
    if (stretch || grow || absolute) props.layoutChild = { ...(stretch ? { alignSelf: "stretch" as const } : {}), ...(grow ? { grow: 1 } : {}), ...(absolute ? { absolute: true } : {}) };
    this.push({ op: "create", ref: r, type, parent, props });
    return `$${r}`;
  }

  component(parent: Ref, o: BoxOpts = {}): Ref { return this.box(parent, { bg: o.bg === undefined ? null : o.bg, ...o }, "component"); }

  text(parent: Ref, text: string, o: TextOpts = {}): Ref {
    const r = this.ref(o.name ?? "text");
    const { size, weight, color, wide, lh, ...rest } = o;
    const w = weight ?? 400;
    const props: OpProps = {
      name: o.name ?? text.slice(0, 30), text, fontFamily: "Inter", fontSize: size ?? 15, fontWeight: w, fontStyle: STYLE[w], fillVariable: this.v(color ?? "Text"),
      ...(lh ? { lineHeight: lh } : {}), ...rest,
    };
    if (wide) { props.layoutChild = { alignSelf: "stretch", ...(rest.layoutChild ?? {}) }; props.autoResize = "height"; }
    this.push({ op: "create", ref: r, type: "text", parent, props });
    return `$${r}`;
  }

  icon(parent: Ref, name: IconName, o: { size?: number; color?: string } & OpProps = {}): Ref {
    const r = this.ref(name);
    const { size, color, ...rest } = o;
    const s = size ?? 24;
    this.push({ op: "create", ref: r, type: "vector", parent, props: { name: `Icon ${name}`, width: s, height: s, path: ICONS[name], pathBox: [24, 24], fillVariable: this.v(color ?? "Text"), ...rest } });
    return `$${r}`;
  }

  rect(parent: Ref, o: OpProps & { color?: string; radius?: number; stretch?: boolean } = {}): Ref {
    const r = this.ref(o.name ?? "rect");
    const { color, radius, stretch, ...rest } = o;
    this.push({ op: "create", ref: r, type: "rectangle", parent, props: { ...(color ? { fillVariable: this.v(color) } : {}), ...(radius ? { cornerRadius: radius } : {}), ...(stretch ? { layoutChild: { alignSelf: "stretch" } } : {}), ...rest } });
    return `$${r}`;
  }

  ellipse(parent: Ref, o: OpProps & { color?: string } = {}): Ref {
    const r = this.ref(o.name ?? "ell");
    const { color, ...rest } = o;
    this.push({ op: "create", ref: r, type: "ellipse", parent, props: { ...(color ? { fillVariable: this.v(color) } : {}), ...rest } });
    return `$${r}`;
  }

  instance(parent: Ref, component: string, props: OpProps = {}): Ref {
    const r = this.ref(component.split("/").at(-1) ?? "inst");
    this.push({ op: "instance", ref: r, component, parent, props });
    return `$${r}`;
  }

  prop(component: Ref, name: string, type: "text" | "boolean", bind: Ref) { this.push({ op: "property", component, name, type, bind }); }

  variants(ids: Ref[], name: string): Ref {
    const r = this.ref(name);
    this.push({ op: "variants", ref: r, ids, name });
    return `$${r}`;
  }

  update(id: Ref, props: OpProps) { this.push({ op: "update", id, props }); }
  link(id: Ref, ...interactions: OpInteraction[]) { this.update(id, { interactions }); }
}
