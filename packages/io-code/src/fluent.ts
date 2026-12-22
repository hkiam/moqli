/**
 * Fluent UI 2 (React, @fluentui/react-components v9) aus einem Frame:
 *  - Instanzen aus dem Fluent-2-Kit (Button, Input, Checkbox, Switch, Badge, Avatar, TabList, MessageBar …) werden
 *    zu den passenden Fluent-Komponenten mit Props aus den Varianten (Style → appearance, Size → size,
 *    State=Disabled → disabled) und Texten aus der Instanz.
 *  - Übrige Ebenen werden zu <div>/<Text> mit Stilen aus makeStyles. Variablen, deren Name zu einem Fluent-Token passt
 *    (z. B. „Neutral/Background/1/Rest“ → tokens.colorNeutralBackground1, „Horizontal/L“ → tokens.spacingHorizontalL),
 *    werden zu tokens.*; die übrigen bleiben CSS-Variablen mit Rückfallwert (eigene Tokens, Export über export_tokens).
 *  - Texte mit festgelegtem Schlüssel (assign_text_keys) laufen über t("schlüssel") (i18n: "keys"), sonst als Literal.
 *  - Komponenten mit Code-Link (link_code, „Repo verbinden“) – etwa eigene Acme-Bausteine auf Fluent-Basis – werden
 *    importiert und mit Props aufgerufen statt ausgeschrieben; sie gehen den Fluent-Komponenten des Kits vor.
 */
import {
  componentPropDefs, componentPropValues, foldAscii, parseVariantName, type MoqliDocument, type Node, type ResolvedNode, type Variable,
} from "@moqli/model";
import { FLUENT_TOKENS } from "./fluent-tokens.ts";
import { fontWeightOf } from "./native.ts";
import { colorToCss, componentIdent, nodeToCss, propIdent, variableCssName, type CssProps, type ReactOptions } from "./index.ts";

export interface FluentOptions {
  componentName?: string;
  /** Texte: "keys" nutzt t() für Texte mit festgelegtem Schlüssel (assign_text_keys), "off" nur Literale */
  i18n?: "keys" | "off";
  /** Hinweise je Adresse (Annotationen, Anforderungen) als Kommentare */
  notes?: Record<string, string[]>;
  /** Verknüpfter Code je Komponenten- oder Komponentensatz-ID (auch Bibliothekskopien unter ihrer ID) */
  codeLinks?: ReactOptions["codeLinks"];
  /** Wurzel: feste Größe des Frames (Standard) oder fließend (volle Breite bis zur Frame-Breite, mindestens Bildschirmhöhe) */
  root?: "fixed" | "fluid";
  /**
   * Verhalten an Ebenen (Projekt-Export): Anweisungen beim Klicken je Ebene (z. B. nav.go("detail")), dazu Importe und
   * Hooks der Komponente. Nicht bedienbare Elemente (Flächen, Texte) bekommen Rolle, Fokus und Tastatur dazu.
   */
  actions?: { onClick(n: Node): string | undefined; imports: string[]; hooks: string[] };
}

export interface FluentResult {
  name: string;
  tsx: string;
  /** verwendete Fluent-Komponenten */
  components: string[];
  /** Variablen ohne Fluent-Token (bleiben var(--…)) */
  customTokens: string[];
  /** Instanzen aus dem Kit, die nach Fluent übersetzt wurden, und solche, die als Ebenen ausgeschrieben sind */
  mapped: number;
  unmapped: string[];
  /** importierte Komponenten mit Code-Link (Name → Pfad) */
  linked: Record<string, string | null>;
  warnings: string[];
}

// ---------- Tokens ----------

const norm = (s: string) => foldAscii(s).toLowerCase().replace(/[^a-z0-9]/g, "");
const TOKEN_INDEX = (() => {
  const m = new Map<string, string>();
  for (const t of FLUENT_TOKENS) {
    const n = norm(t);
    m.set(n, t);
    // ohne Gruppenpräfix: colorNeutralBackground1 → neutralbackground1, spacingHorizontalL → horizontall
    const short = n.replace(/^(color|spacing|fontsize|fontweight|lineheight|fontfamily|borderradius|strokewidth|shadow|duration|curve)/, "");
    if (short && !m.has(`~${short}`)) m.set(`~${short}`, t);
  }
  return m;
})();

/** Fluent-Token zu einer Variable (Code-Syntax WEB oder Name), sonst undefined */
export function fluentToken(v: Pick<Variable, "name" | "codeSyntax">): string | undefined {
  const raw = (v.codeSyntax?.["WEB"] ?? "").replace(/^var\(--([^,)]+).*$/, "$1") || v.name;
  const parts = raw.split(/[/.]/).map((p) => p.trim()).filter(Boolean);
  const candidates = new Set<string>();
  const add = (ps: string[]) => { const j = norm(ps.join("")); if (j) { candidates.add(j); candidates.add(j.replace(/rest$/, "")); } };
  add(parts);
  add(parts.filter((p) => !/^rest$/i.test(p)));
  // Fluent nummeriert die erste Stufe bei Marke und manchen Neutraltönen nicht (colorBrandBackground, …Hover)
  add(parts.filter((p) => !/^rest$/i.test(p) && p !== "1"));
  // Statusfarben: „Success/Background/3/Rest“ → colorStatusSuccessBackground3
  add(["status", ...parts.filter((p) => !/^rest$/i.test(p))]);
  // „Fluent/…“, „Global/…“ als Sammelpräfix
  if (parts.length > 2) add(parts.slice(1).filter((p) => !/^rest$/i.test(p)));
  for (const c of candidates) {
    const hit = TOKEN_INDEX.get(c) ?? TOKEN_INDEX.get(`~${c}`);
    if (hit) return hit;
  }
  return undefined;
}

// ---------- Stile ----------

const camelProp = (k: string) => k.startsWith("--") ? k : k.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());

/** Kurzschreibweisen auflösen, die Griffel (makeStyles) nicht annimmt */
function expand(css: CssProps): CssProps {
  const out: CssProps = {};
  const sides = (v: string) => { const p = v.split(/\s+(?![^(]*\))/); return [p[0]!, p[1] ?? p[0]!, p[2] ?? p[0]!, p[3] ?? p[1] ?? p[0]!] as const; };
  for (const [k, v] of Object.entries(css)) {
    if (k === "padding" || k === "margin") { const [t, r, b, l] = sides(v); Object.assign(out, { [`${k}-top`]: t, [`${k}-right`]: r, [`${k}-bottom`]: b, [`${k}-left`]: l }); }
    else if (k === "inset") { const [t, r, b, l] = sides(v); Object.assign(out, { top: t, right: r, bottom: b, left: l }); }
    else if (k === "border-radius") { const [a, b, c, d] = sides(v); Object.assign(out, { "border-top-left-radius": a, "border-top-right-radius": b, "border-bottom-right-radius": c, "border-bottom-left-radius": d }); }
    else if (k === "gap") { const p = v.split(/\s+(?![^(]*\))/); Object.assign(out, { "row-gap": p[0]!, "column-gap": p[1] ?? p[0]! }); }
    else if (k === "overflow") { const p = v.split(/\s+/); Object.assign(out, { "overflow-x": p[0]!, "overflow-y": p[1] ?? p[0]! }); }
    else if (k === "flex") {
      const p = v.split(/\s+/);
      if (p.length === 3) Object.assign(out, { "flex-grow": p[0]!, "flex-shrink": p[1]!, "flex-basis": p[2]! });
      else if (/^\d/.test(p[0]!)) Object.assign(out, { "flex-grow": p[0]!, "flex-shrink": "1", "flex-basis": p[1] ?? "0%" });
      else out[k] = v;
    } else if (k === "border" || /^border-(top|right|bottom|left)$/.test(k)) {
      const m = v.match(/^(\S+)\s+(\S+)\s+(.+)$/);
      const ss = k === "border" ? ["top", "right", "bottom", "left"] : [k.slice(7)];
      if (m) for (const s of ss) Object.assign(out, { [`border-${s}-width`]: m[1]!, [`border-${s}-style`]: m[2]!, [`border-${s}-color`]: m[3]! });
      else out[k] = v;
    } else if (k === "background" && !/url\(|gradient\(/.test(v)) out["background-color"] = v;
    else if (k === "background") out["background-image"] = v;
    else out[k] = v;
  }
  return out;
}

class Styles {
  private readonly classes = new Map<string, string>();
  private readonly used = new Set<string>();
  readonly customTokens = new Set<string>();
  constructor(private readonly tokenOf: Map<string, string | undefined>) {}

  /** Wert als JS-Ausdruck: tokens.x, `…${tokens.x}…` oder "…" */
  value(v: string): string {
    let hasToken = false;
    const replaced = v.replace(/var\((--[\w-]+)(?:,\s*([^()]*(?:\([^()]*\))?[^()]*))?\)/g, (all, name: string) => {
      const t = this.tokenOf.get(name);
      if (t) { hasToken = true; return `\${tokens.${t}}`; }
      if (this.tokenOf.has(name)) this.customTokens.add(name);
      return all;
    });
    if (!hasToken) return JSON.stringify(v);
    const single = replaced.match(/^\$\{(tokens\.\w+)\}$/);
    return single ? single[1]! : `\`${replaced.replace(/`/g, "\\`")}\``;
  }

  add(base: string, css: CssProps): string | undefined {
    const entries = Object.entries(expand(css));
    if (!entries.length) return undefined;
    let key = base.replace(/^\w/, (c) => c.toLowerCase()) || "box";
    if (/^\d/.test(key)) key = `s${key}`;
    for (let i = 2; this.used.has(key); i++) key = `${key.replace(/\d+$/, "")}${i}`;
    this.used.add(key);
    this.classes.set(key, entries.map(([k, v]) => `    ${/^[a-zA-Z]\w*$/.test(camelProp(k)) ? camelProp(k) : JSON.stringify(camelProp(k))}: ${this.value(v)},`).join("\n"));
    return key;
  }

  get size() { return this.classes.size; }
  source(): string { return [...this.classes].map(([k, body]) => `  ${k}: {\n${body}\n  },`).join("\n"); }
}

// ---------- Komponenten des Kits ----------

interface Inst {
  /** Varianten nach normalisiertem Namen: style → "primary" */
  v: Record<string, string>;
  /** Text- und Boolean-Eigenschaften nach normalisiertem Namen */
  p: Record<string, string | boolean>;
  /** sichtbare Texte der Instanz in Reihenfolge */
  texts: string[];
  r: ResolvedNode;
}

type Attr = [string, string | boolean | number | undefined];
interface Ctx {
  styles: Styles; used: Set<string>; opts: FluentOptions; doc: MoqliDocument; warnings: string[];
  text(r: ResolvedNode | undefined, fallback: string): string;
  render(r: ResolvedNode, depth: number, parent?: Node): string;
}

const attrs = (list: Attr[]) => list.filter(([, v]) => v !== undefined && v !== false && v !== "").map(([k, v]) =>
  v === true ? ` ${k}` : typeof v === "number" ? ` ${k}={${v}}` : String(v).startsWith("{") ? ` ${k}=${v}` : ` ${k}=${JSON.stringify(v)}`).join("");
/**
 * Länge eines Trenners aus dem Entwurf: Fluents Divider wächst sonst im Flex-Container (senkrecht über die ganze
 * Spalte) bzw. fällt in einer linksbündigen Spalte auf Breite 0. Steht er auf „Füllen“/„Strecken“, bleibt er flexibel.
 */
const dividerLength = (n: Node, vertical: boolean): Attr | undefined => {
  const lc = n.layoutChild;
  if (lc && (lc.grow > 0 || lc.alignSelf === "stretch")) return undefined;
  const len = Math.round(vertical ? n.size.y : n.size.x);
  // flexGrow 0: Fluent setzt am Divider flex-grow 1, das schlägt die Länge im Flex-Container
  return len > 0 ? ["style", `{{ ${vertical ? "height" : "width"}: "${len}px", flexGrow: 0 }}`] : undefined;
};
const lower = (s: string | undefined) => (s ?? "").toLowerCase().replace(/\s*\(.*\)\s*/g, "").trim();
const has = (s: string | undefined, re: RegExp) => re.test(s ?? "");

const APPEARANCE: Record<string, string | undefined> = { primary: "primary", secondary: undefined, outline: "outline", subtle: "subtle", transparent: "transparent" };
const sizeOf = (s: string | undefined, allowed = ["small", "medium", "large"]) => { const x = lower(s).split(/[\s-]/)[0]; return x && allowed.includes(x) && x !== "medium" ? x : undefined; };
const disabled = (i: Inst) => has(i.v["state"], /disabled/i) || i.v["disabled"] === "On" || undefined;
const firstText = (i: Inst, ...keys: string[]) => { for (const k of keys) { const v = i.p[norm(k)]; if (typeof v === "string" && v.trim()) return v; } return i.texts[0] ?? ""; };

/** Fluent-Umsetzung je Komponentenset (Name normalisiert, auch letzter Pfadteil) */
const KIT: Record<string, (i: Inst, c: Ctx) => string> = {
  button: (i, c) => button("Button", i, c),
  menubutton: (i, c) => button("MenuButton", i, c),
  splitbutton: (i, c) => button("SplitButton", i, c),
  compoundbutton: (i, c) => {
    c.used.add("CompoundButton");
    return `<CompoundButton${attrs([["appearance", APPEARANCE[lower(i.v["style"])]], ["size", sizeOf(i.v["size"])], ["disabled", disabled(i)], ["secondaryContent", i.texts[1]]])}>${c.text(textNode(i.r), i.texts[0] ?? "")}</CompoundButton>`;
  },
  input: (i, c) => field("Input", i, c),
  searchbox: (i, c) => { c.used.add("SearchBox"); return `<SearchBox${attrs([["placeholder", i.texts[0]], ["appearance", inputAppearance(i.v["style"] ?? i.v["appearance"])], ["size", sizeOf(i.v["size"])], ["disabled", disabled(i)]])} />`; },
  spinbutton: (i, c) => { c.used.add("SpinButton"); return `<SpinButton${attrs([["appearance", inputAppearance(i.v["style"])], ["size", sizeOf(i.v["size"], ["small"])], ["disabled", disabled(i)]])} />`; },
  textarea: (i, c) => field("Textarea", i, c),
  checkbox: (i, c) => {
    c.used.add("Checkbox");
    const s = lower(i.v["status"]);
    return `<Checkbox${attrs([["label", i.p["label"] === false ? undefined : i.texts[0]], ["defaultChecked", s === "checked" ? true : s === "indeterminate" ? "{\"mixed\"}" : undefined], ["shape", lower(i.v["style"]) === "circular" ? "circular" : undefined], ["disabled", disabled(i)]])} />`;
  },
  switch: (i, c) => {
    c.used.add("Switch");
    const l = lower(i.v["layout"]);
    return `<Switch${attrs([["label", l === "switch" ? undefined : i.texts[0]], ["labelPosition", /before/.test(l) ? "before" : /above/.test(l) ? "above" : undefined], ["defaultChecked", lower(i.v["checked"]) === "true" || undefined], ["disabled", disabled(i)]])} />`;
  },
  radio: (i, c) => { c.used.add("Radio"); return `<Radio${attrs([["value", norm(i.texts[0] ?? "option") || "option"], ["label", i.texts[0]], ["labelPosition", /below/i.test(i.v["layout"] ?? "") ? "below" : undefined], ["disabled", disabled(i)]])} />`; },
  link: (i, c) => { c.used.add("Link"); return `<Link${attrs([["appearance", lower(i.v["style"]) === "subtle" ? "subtle" : undefined], ["inline", i.p["inlinestyle"] === true || undefined], ["disabled", disabled(i)]])}>${c.text(textNode(i.r), firstText(i, "Text"))}</Link>`; },
  label: (i, c) => { c.used.add("Label"); return `<Label${attrs([["weight", /semibold/i.test(i.v["type"] ?? "") ? "semibold" : undefined], ["size", sizeOf(i.v["size"])], ["required", i.p["required"] === true || undefined], ["disabled", i.v["disabled"] === "On" || undefined]])}>${c.text(textNode(i.r), firstText(i, "Text"))}</Label>`; },
  badgecircular: (i, c) => badge(i, c, "circular"),
  badgerectangular: (i, c) => badge(i, c, "rounded"),
  badge: (i, c) => badge(i, c),
  presencebadge: (i, c) => { c.used.add("PresenceBadge"); return `<PresenceBadge${attrs([["status", PRESENCE[lower(i.v["status"])] ?? "unknown"]])} />`; },
  avatar: (i, c) => {
    c.used.add("Avatar");
    const size = Number(i.v["size"]);
    const color = lower(i.v["color"]);
    return `<Avatar${attrs([["initials", lower(i.v["layout"]) === "initials" ? firstText(i, "Text") : undefined], ["size", Number.isFinite(size) && size !== 32 ? size : undefined], ["color", color === "brand" ? "brand" : color.startsWith("shared") ? "colorful" : undefined]])} />`;
  },
  divider: (i, c) => {
    c.used.add("Divider");
    const content = lower(i.v["layout"]) === "with content" ? i.texts[0] : undefined;
    const a = lower(i.v["style"]);
    return content
      ? `<Divider${attrs([["appearance", a === "default" ? undefined : a], ["alignContent", { start: "start", end: "end" }[lower(i.v["contentalign"])] ], ["inset", lower(i.v["inset"]) === "inset" || undefined]])}>${c.text(textNode(i.r), content)}</Divider>`
      : (() => {
        const vertical = lower(i.v["orientation"]) === "vertical" || i.r.node.size.y > i.r.node.size.x * 2;
        return `<Divider${attrs([["vertical", vertical || undefined], ["appearance", a === "default" || !a ? undefined : a], ["inset", lower(i.v["inset"]) === "inset" || undefined], dividerLength(i.r.node, vertical) ?? ["style", undefined]])} />`;
      })();
  },
  spinner: (i, c) => {
    c.used.add("Spinner");
    const l = lower(i.v["layout"]);
    const size = lower(i.v["size"]).replace(/\s+/g, "-");
    return `<Spinner${attrs([["size", size && size !== "medium" ? size : undefined], ["appearance", lower(i.v["style"]) === "subtle" ? "inverted" : undefined], ["label", i.texts[0]], ["labelPosition", /before/.test(l) ? "before" : /above/.test(l) ? "above" : /below/.test(l) ? "below" : undefined]])} />`;
  },
  staticprogressbar: (i, c) => progress(i, c),
  animatedprogressbar: (i, c) => progress(i, c),
  progressbar: (i, c) => progress(i, c),
  messagebar: (i, c) => {
    for (const x of ["MessageBar", "MessageBarBody", "MessageBarTitle"]) c.used.add(x);
    const intent = { info: undefined, success: "success", warning: "warning", error: "error" }[lower(i.v["style"])];
    const title = typeof i.p["titletext"] === "string" ? i.p["titletext"] : undefined;
    const body = firstText(i, "Text", "Text - 1 line");
    return `<MessageBar${attrs([["intent", intent], ["layout", i.v["multiline"] === "On" ? "multiline" : undefined]])}>\n  <MessageBarBody>${title ? `<MessageBarTitle>${c.text(undefined, title)}</MessageBarTitle>` : ""}${c.text(undefined, body)}</MessageBarBody>\n</MessageBar>`;
  },
  dropdown: (i, c) => {
    c.used.add("Dropdown"); c.used.add("Option");
    const opts = i.texts.slice(1, 12);
    return `<Dropdown${attrs([["placeholder", i.texts[0]], ["appearance", { outline: undefined, transparent: "underline", "fill lighter": "filled-lighter", "fill darker": "filled-darker" }[lower(i.v["appearance"])]], ["size", sizeOf(i.v["size"])]])}>${opts.map((o) => `\n  <Option>${o.replace(/[<>{}]/g, "")}</Option>`).join("")}${opts.length ? "\n" : ""}</Dropdown>`;
  },
  field: (i, c) => {
    c.used.add("Field");
    // Steuerelement im Feld (Input, Dropdown …) mitnehmen
    const control = findInstance(i.r, c.doc, (n) => !!KIT[n] && n !== "field" && n !== "label");
    const inner = control ? c.render(control, 1) : "<Input />";
    if (!control) c.used.add("Input");
    const label = i.p["label"] === false ? undefined : i.texts[0];
    return `<Field${attrs([["label", label], ["size", sizeOf(i.v["size"])], ["hint", i.p["helpertext"] === true ? i.texts.at(-1) : undefined]])}>\n  ${inner.replace(/\n/g, "\n  ")}\n</Field>`;
  },
  horizontaltablist: (i, c) => tabList(i, c, false),
  verticaltablist: (i, c) => tabList(i, c, true),
  horizontaltab: (i, c) => tab(i, c),
  verticaltab: (i, c) => tab(i, c),
  tab: (i, c) => tab(i, c),
  card: (i, c) => {
    c.used.add("Card");
    const a = { "filled default": undefined, subtle: "subtle", outline: "outline", "filled alt": "filled-alternative" }[lower(i.v["style"])];
    const kids = i.r.children.filter((x) => x.node.visible).map((x) => c.render(x, 1, i.r.node)).filter(Boolean);
    return `<Card${attrs([["appearance", a], ["size", sizeOf(i.v["size"])]])}>\n  ${kids.join("\n").replace(/\n/g, "\n  ")}\n</Card>`;
  },
  persona: (i, c) => {
    c.used.add("Persona");
    const t = (k: string, layer?: string) => (layer && i.p[norm(layer)] === false ? undefined : typeof i.p[norm(k)] === "string" ? i.p[norm(k)] as string : undefined);
    const l = lower(i.v["layout"]);
    return `<Persona${attrs([["name", t("Primary text") ?? i.texts[0]], ["secondaryText", t("Secondary text", "Secondary layer")], ["tertiaryText", t("Tertiary text", "Tertiary layer")], ["quaternaryText", t("Quaternary text", "Quaternary layer")], ["textPosition", /before/.test(l) ? "before" : /below/.test(l) ? "below" : undefined], ["size", { huge: "huge", "extra-large": "extra-large", large: "large", small: "small", "extra-small": "extra-small" }[lower(i.v["size"])]]])} />`;
  },
  slider: (i, c) => { c.used.add("Slider"); return `<Slider${attrs([["size", sizeOf(i.v["size"], ["small"])], ["disabled", disabled(i)]])} />`; },
  skeleton: (i, c) => { c.used.add("Skeleton"); c.used.add("SkeletonItem"); return `<Skeleton><SkeletonItem${attrs([["shape", lower(i.v["shape"]) === "circle" ? "circle" : undefined]])} /></Skeleton>`; },
  infobutton: (i, c) => { c.used.add("InfoButton"); return `<InfoButton${attrs([["size", sizeOf(i.v["size"])], ["info", i.texts[0]]])} />`; },
  accordion: (i, c) => {
    for (const x of ["Accordion", "AccordionItem", "AccordionHeader", "AccordionPanel"]) c.used.add(x);
    const open = lower(i.v["expanded"]) === "true";
    return `<Accordion collapsible${open ? ` defaultOpenItems="item"` : ""}>\n  <AccordionItem value="item">\n    <AccordionHeader${attrs([["size", { large: "large", larger: "extra-large" }[lower(i.v["size"])]], ["expandIconPosition", lower(i.v["chevron"]) === "right" ? "end" : undefined]])}>${c.text(textNode(i.r), i.texts[0] ?? "")}</AccordionHeader>\n    <AccordionPanel>${i.texts.slice(1).map((t) => c.text(undefined, t)).join(" ")}</AccordionPanel>\n  </AccordionItem>\n</Accordion>`;
  },
  toolbar: (i, c) => {
    c.used.add("Toolbar");
    const kids = i.r.children.filter((x) => x.node.visible).map((x) => c.render(x, 1, i.r.node)).filter(Boolean);
    return `<Toolbar${attrs([["size", sizeOf(i.v["size"])]])}>\n  ${kids.join("\n").replace(/\n/g, "\n  ")}\n</Toolbar>`;
  },
};
const PRESENCE: Record<string, string> = { available: "available", away: "away", busy: "busy", "do not disturb": "do-not-disturb", offline: "offline", oof: "out-of-office", blocked: "blocked", unknown: "unknown" };

function button(tag: string, i: Inst, c: Ctx): string {
  c.used.add(tag);
  const iconOnly = /icon only/i.test(i.v["layout"] ?? "");
  const label = firstText(i, "Text");
  const a = attrs([["appearance", APPEARANCE[lower(i.v["style"])]], ["size", sizeOf(i.v["size"])], ["disabled", disabled(i)],
    ["icon", iconOnly || /icon before/i.test(i.v["layout"] ?? "") ? `{<${iconFor(i, c)} />}` : undefined], ["aria-label", iconOnly ? label || iconLabel(c.doc, i.r) : undefined]]);
  return iconOnly ? `<${tag}${a} />` : `<${tag}${a}>${c.text(textNode(i.r), label)}</${tag}>`;
}

/** Beschriftung für Symbol-Knöpfe ohne Text: Name des Symbols („Grid Dots“) statt eines generischen Ebenennamens */
function iconLabel(doc: MoqliDocument, r: ResolvedNode): string {
  const icon = findIcon(doc, r);
  if (icon) return icon.replace(/(Regular|Filled)$/, "").replace(/([a-z])([A-Z0-9])/g, "$1 $2");
  return /^(fluent )?button\s*\d*$/i.test(r.node.name) ? "Aktion" : r.node.name;
}

/** Symbol aus einem Vektor in der Instanz (Name wie ic_fluent_add_24_regular, „Add“ oder Symbolname) */
function iconFor(i: Inst, c: Ctx): string {
  const nested = findIcon(c.doc, i.r);
  if (nested) { c.used.add(`icon:${nested}`); return nested; }
  let name = "";
  const walk = (r: ResolvedNode) => { if (name) return; const n = r.node; if (n.visible && (n.type === "vector" || n.type === "instance" || n.type === "boolean") && r !== i.r && !/^(vector|union|icon|shape)\s*\d*$/i.test(n.name)) { name = n.name; return; } r.children.forEach(walk); };
  walk(i.r);
  const id = fluentIconName(name);
  c.used.add(`icon:${id}`);
  return id;
}

function findIcon(doc: MoqliDocument, r: ResolvedNode): string | undefined {
  for (const x of r.children) {
    if (!x.node.visible) continue;
    const hit = iconInstance(doc, x) ?? findIcon(doc, x);
    if (hit) return hit;
  }
  return undefined;
}

/** Name eines Symbols aus @fluentui/react-icons */
export function fluentIconName(raw: string): string {
  const m = raw.match(/ic_fluent_([a-z0-9_]+?)_(\d+)_(regular|filled)/i);
  const base = m ? m[1]! : raw.replace(/\b(regular|filled|\d+)\b/gi, "");
  // eigene Umwandlung: componentIdent benennt reservierte Wörter um (delete → DeleteProp)
  const p = foldAscii(base).split(/[^A-Za-z0-9]+/).filter(Boolean).map((w) => w[0]!.toUpperCase() + w.slice(1)).join("").replace(/^Icon(?=[A-Z])/, "").replace(/^\d+/, "") || "Circle";
  return `${p}${m?.[3] && /filled/i.test(m[3]) ? "Filled" : "Regular"}`;
}

const inputAppearance = (s: string | undefined) => ({ outline: undefined, "filled darker": "filled-darker", "filled lighter": "filled-lighter", underline: "underline" } as Record<string, string | undefined>)[lower(s)];

function field(tag: "Input" | "Textarea", i: Inst, c: Ctx): string {
  c.used.add(tag);
  const placeholder = i.p["placeholdertext"] === false || i.p["showplaceholder"] === false ? undefined : typeof i.p["placeholdertext"] === "string" ? i.p["placeholdertext"] : undefined;
  const entered = (i.p["enteredtext"] === true || i.p["showentered"] === true) && typeof i.p["enteredtext"] === "string" ? i.p["enteredtext"] : undefined;
  return `<${tag}${attrs([["appearance", inputAppearance(i.v["style"])], ["size", sizeOf(i.v["size"])], ["placeholder", placeholder ?? (entered ? undefined : i.texts[0])], ["defaultValue", entered], ["disabled", disabled(i)], ["readOnly", has(i.v["state"], /read only/i) || undefined]])} />`;
}

function badge(i: Inst, c: Ctx, shape?: string): string {
  c.used.add("Badge");
  const color = lower(i.v["color"]).replace(/\s+/g, "-").replace("severe-warning", "severe");
  const size = { large: "large", "larger+largest": "extra-large" }[lower(i.v["size"])];
  const text = /icon only/i.test(i.v["layout"] ?? "") ? "" : i.texts[0] ?? "";
  const a = attrs([["appearance", lower(i.v["style"]) === "filled" ? undefined : lower(i.v["style"]) || undefined], ["shape", shape === "circular" ? undefined : shape], ["color", color && color !== "brand" ? color : undefined], ["size", size]]);
  return text ? `<Badge${a}>${c.text(textNode(i.r), text)}</Badge>` : `<Badge${a} />`;
}

function progress(i: Inst, c: Ctx): string {
  c.used.add("ProgressBar");
  const color = { success: "success", error: "error", warning: "warning" }[lower(i.v["state"])];
  const indeterminate = lower(i.v["style"]) === "indeterminate";
  const w = i.r.node.size.x;
  let value: number | undefined;
  if (!indeterminate) {
    const fill = i.r.children.flatMap((x) => [x, ...x.children]).find((x) => x.node.visible && x.node.size.x < w - 0.5 && x.node.size.x > 0);
    value = fill ? Math.round((fill.node.size.x / w) * 100) / 100 : 0.5;
  }
  return `<ProgressBar${attrs([["value", value], ["color", color], ["thickness", lower(i.v["size"]) === "large" ? "large" : undefined]])} />`;
}

function tabList(i: Inst, c: Ctx, vertical: boolean): string {
  c.used.add("TabList"); c.used.add("Tab");
  const tabs: { value: string; label: string; selected: boolean; r: ResolvedNode }[] = [];
  const walk = (r: ResolvedNode) => {
    if (!r.node.visible) return;
    if (r !== i.r && r.node.type === "instance") {
      const x = instInfo(c.doc, r);
      if (x && /tab$/.test(x.set)) { const label = x.inst.texts[0] ?? r.node.name; tabs.push({ value: norm(label) || `tab${tabs.length + 1}`, label, selected: /yes|true/i.test(x.inst.v["selected"] ?? ""), r }); return; }
    }
    r.children.forEach(walk);
  };
  walk(i.r);
  const sel = tabs.find((t) => t.selected)?.value;
  return `<TabList${attrs([["vertical", vertical || undefined], ["size", sizeOf(i.v["size"], ["small"])], ["defaultSelectedValue", sel]])}>${tabs.map((t) => `\n  <Tab value=${JSON.stringify(t.value)}>${c.text(textNode(t.r), t.label)}</Tab>`).join("")}\n</TabList>`;
}

function tab(i: Inst, c: Ctx): string {
  c.used.add("Tab");
  return `<Tab value=${JSON.stringify(norm(i.texts[0] ?? "tab") || "tab")}>${c.text(textNode(i.r), i.texts[0] ?? "")}</Tab>`;
}

function textNode(r: ResolvedNode): ResolvedNode | undefined {
  if (r.node.type === "text") return r.node.visible ? r : undefined;
  for (const x of r.children) { if (!x.node.visible) continue; const t = textNode(x); if (t) return t; }
  return undefined;
}

function collectTexts(r: ResolvedNode, out: string[] = []): string[] {
  if (!r.node.visible) return out;
  if (r.node.type === "text" && r.node.text?.characters.trim()) out.push(r.node.text.characters);
  for (const x of r.children) collectTexts(x, out);
  return out;
}

/** Komponentenset einer Instanz (normalisiert, letzter Pfadteil) und ihre Werte */
function instInfo(doc: MoqliDocument, r: ResolvedNode): { set: string; display: string; inst: Inst } | undefined {
  const n = r.node;
  if (n.type !== "instance" || !n.component) return undefined;
  const comp = doc.nodes[n.component.componentId];
  if (!comp) return undefined;
  const parent = comp.parentId ? doc.nodes[comp.parentId] : undefined;
  const isVariant = parent?.type === "component-set";
  const display = (isVariant ? parent!.name : comp.name);
  const v: Record<string, string> = {};
  if (isVariant) for (const part of comp.name.split(",")) { const [k, val] = part.split("=").map((x) => x?.trim()); if (k && val !== undefined) v[norm(k)] = val; }
  const p: Record<string, string | boolean> = {};
  const defs = componentPropDefs(doc, comp.id);
  for (const d of defs) {
    const val = n.component.props?.[d.id] ?? d.default;
    if (d.type === "text" || d.type === "boolean") p[norm(d.name.replace(/#.*$/, ""))] = val;
  }
  const last = display.split("/").pop()!;
  return { set: norm(last), display, inst: { v, p, texts: collectTexts(r).slice(0, 20), r } };
}

/** Symbol-Instanz: klein, ohne Text, nur Formen (z. B. „Search“, „Person Feedback“ aus einer Symbolbibliothek) */
function iconInstance(doc: MoqliDocument, r: ResolvedNode): string | undefined {
  const n = r.node;
  if (n.type !== "instance" || n.size.x > 48 || n.size.y > 48) return undefined;
  // dünne Linien sind Trenner, keine Symbole
  if (Math.min(n.size.x, n.size.y) <= 2) return undefined;
  let shapes = 0, other = false;
  const walk = (x: ResolvedNode) => {
    if (!x.node.visible) return;
    // Text, Bilder und Komponenten des Kits (z. B. ein Button) machen daraus kein Symbol
    if (x.node.type === "text" || x.node.fills.some((f) => f.visible && f.type === "image")) other = true;
    else if (x !== r && x.node.type === "instance" && KIT[instInfo(doc, x)?.set ?? ""]) other = true;
    else if (["vector", "boolean", "star", "polygon", "line", "ellipse", "rectangle"].includes(x.node.type)) shapes++;
    x.children.forEach(walk);
  };
  r.children.forEach(walk);
  if (n.fills.some((f) => f.visible && f.type === "image")) return undefined;
  if (other || !shapes) return undefined;
  const info = instInfo(doc, r);
  // Name des Symbols: Pfadteile ohne Allgemeines („App Switch/Default“ → App Switch); in Symbolsets mit einer
  // Variante ist deren Wert der Name („BusinessObjects Icons“, Typ=Akte → Akte)
  const variants = info ? Object.values(info.inst.v) : [];
  const generic = /^(default|regular|filled|rest|\d+|small|medium|large|on|off|true|false)$/i;
  const segs = (info ? info.display : n.name).split("/").map((x) => x.trim()).filter((x) => x && !generic.test(x));
  const raw = info && /icons?$/i.test(segs.at(-1) ?? "") && variants.length === 1 && !generic.test(variants[0]!) ? variants[0]! : segs.at(-1) ?? n.name;
  const filled = info && /filled/i.test(Object.values(info.inst.v).join(" "));
  const base = fluentIconName((/^(icon|symbol|glyph)$/i.test(raw) ? n.name : raw).replace(/^[.\s]+|\[[^\]]*\]/g, ""));
  return filled ? base.replace(/Regular$/, "Filled") : base;
}

function findInstance(r: ResolvedNode, doc: MoqliDocument, ok: (set: string) => boolean): ResolvedNode | undefined {
  for (const x of r.children) {
    if (!x.node.visible) continue;
    const info = instInfo(doc, x);
    if (info && ok(info.set)) return x;
    const deeper = findInstance(x, doc, ok);
    if (deeper) return deeper;
  }
  return undefined;
}

// ---------- Komponenten mit Code-Link ----------

type Link = NonNullable<ReactOptions["codeLinks"]>[string];

/** Aufruf einer verknüpften Komponente: Props aus der Zuordnung („Repo verbinden“) oder aus Varianten und Eigenschaften */
function linkedJsx(doc: MoqliDocument, r: ResolvedNode, link: Link & { component: string }, text: (v: string) => string): string {
  const n = r.node;
  const compId = n.component!.componentId;
  const comp = doc.nodes[compId]!;
  const set = comp.parentId ? doc.nodes[comp.parentId] : undefined;
  const variant = set?.type === "component-set" ? parseVariantName(comp.name) : {};
  const values = componentPropValues(doc, compId, n.component!.props);
  const defs = componentPropDefs(doc, compId);
  const out: string[] = [];
  let children: string | undefined;
  const lit = (v: string) => (/["{}<>\n]/.test(v) ? `{${JSON.stringify(v)}}` : JSON.stringify(v));
  const bool = (prop: string, on: boolean, def: unknown) => { if (def === on || (def === undefined && !on)) return; out.push(on ? ` ${prop}` : ` ${prop}={false}`); };
  if (link.props) {
    for (const [key, m] of Object.entries(link.props)) {
      if (key.startsWith("variant:")) {
        const v = variant[key.slice(8)];
        if (v === undefined) continue;
        const cv = m.values?.[v] ?? (m.boolean ? undefined : v);
        if (cv === undefined) continue;
        if (m.boolean) bool(m.prop, cv === "true", m.default);
        else if (m.default !== cv) out.push(` ${m.prop}=${lit(cv)}`);
      } else if (m.kind === "boolean") { const v = values.get(key); if (typeof v === "boolean") bool(m.prop, v, m.default); }
      else if (m.kind === "text") {
        const v = values.get(key);
        if (typeof v !== "string") continue;
        if (m.prop === "children") children = v; else if (m.default !== v) out.push(` ${m.prop}=${lit(v)}`);
      }
    }
  } else {
    // ohne Zuordnung: Varianten als Props (Standardvariante entfällt), Text/Boolean nur bei Abweichung vom Standard
    const first = set?.type === "component-set" ? doc.nodes[Object.values(doc.nodes).find((x) => x.parentId === set.id && x.type === "component")?.id ?? ""] : undefined;
    const base = first ? parseVariantName(first.name) : {};
    for (const [k, v] of Object.entries(variant)) {
      if (base[k] === v) continue;
      if (/^(true|false)$/i.test(v)) bool(propIdent(k), /^true$/i.test(v), false); else out.push(` ${propIdent(k)}=${lit(v)}`);
    }
    for (const d of defs) {
      const v = values.get(d.id);
      if (v === d.default) continue;
      const name = propIdent(d.name.replace(/#.*$/, ""));
      if (d.type === "text" && typeof v === "string") out.push(` ${name}=${lit(v)}`);
      if (d.type === "boolean" && typeof v === "boolean") out.push(v ? ` ${name}` : ` ${name}={false}`);
    }
  }
  return children !== undefined ? `<${link.component}${out.join("")}>${text(children)}</${link.component}>` : `<${link.component}${out.join("")} />`;
}

/** Importzeilen der verknüpften Komponenten, je Modulpfad zusammengefasst */
function linkedImports(linked: Map<string, string | undefined>): string[] {
  const by = new Map<string, { names: string[]; missing: boolean }>();
  for (const [c, path] of linked) {
    const mod = (path ?? `./components/${c}`).replace(/\.(tsx?|jsx?)$/, "");
    const e = by.get(mod) ?? { names: [], missing: !path };
    e.names.push(c);
    by.set(mod, e);
  }
  return [...by].sort(([a], [b]) => a.localeCompare(b)).map(([mod, e]) => `import { ${e.names.sort().join(", ")} } from "${mod}";${e.missing ? " // TODO: Pfad im Code-Link fehlt" : ""}`);
}

// ---------- Typografie ----------

const SIZE_SCALE: [number, string][] = [[10, "100"], [12, "200"], [14, "300"], [16, "400"], [20, "500"], [24, "600"], [28, "700"], [32, "800"], [40, "900"], [68, "1000"]];
const fluentSize = (px: number) => SIZE_SCALE.reduce((best, cur) => Math.abs(cur[0] - px) < Math.abs(best[0] - px) ? cur : best)[1];

// ---------- Erzeugung ----------

const jsxText = (s: string) => /[{}<>]/.test(s) || s !== s.trim() ? `{${JSON.stringify(s)}}` : s.replace(/\n/g, " ");

export function generateFluent(doc: MoqliDocument, tree: ResolvedNode, opts: FluentOptions = {}): FluentResult {
  const tokenOf = new Map<string, string | undefined>();
  for (const v of Object.values(doc.variables)) tokenOf.set(variableCssName(v), fluentToken(v));
  const styles = new Styles(tokenOf);
  const used = new Set<string>(["makeStyles"]);
  const warnings: string[] = [];
  const unmapped = new Set<string>();
  let mapped = 0;
  let usesT = false;
  const linked = new Map<string, string | undefined>();
  const linkOf = (n: Node): (Link & { component: string }) | undefined => {
    const compId = n.component?.componentId;
    if (!compId) return undefined;
    const setId = doc.nodes[compId]?.parentId;
    const l = opts.codeLinks?.[compId] ?? (setId ? opts.codeLinks?.[setId] : undefined);
    return l?.component ? l as Link & { component: string } : undefined;
  };
  const i18n = opts.i18n ?? "keys";

  const ctx: Ctx = {
    styles, used, opts, doc, warnings,
    text(r, fallback) {
      const key = r?.node.text?.key;
      if (i18n !== "off" && key) { usesT = true; return `{t(${JSON.stringify(key)})}`; }
      return jsxText(fallback);
    },
    render: (r, depth, parent) => render(r, depth, parent),
  };

  const comment = (r: ResolvedNode, pad: string) => (opts.notes?.[r.address] ?? []).map((n) => `${pad}{/* ${n.replace(/\*\//g, "* /").replace(/\n/g, `\n${pad}   `)} */}\n`).join("");

  let usesActions = false;
  function render(r: ResolvedNode, depth: number, parent?: Node): string {
    const n = r.node;
    if (!n.visible || n.type === "spec" || n.type === "slice") return "";
    const out = render0(r, depth, parent);
    const act = opts.actions?.onClick(n);
    if (!act || !out) return out;
    usesActions = true;
    // an das erste Element hängen (Kommentarzeilen davor bleiben stehen); Flächen und Texte werden bedienbar
    return out.replace(/(^|\n)<([A-Za-z][\w.]*)/, (_m, pre: string, tag: string) => {
      const inert = tag === "div" || tag === "Text" || tag === "span" || tag === "img";
      const keys = inert ? ` role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); ${act}; } }}` : "";
      return `${pre}<${tag} onClick={() => { ${act}; }}${keys}`;
    });
  }

  function render0(r: ResolvedNode, depth: number, parent?: Node): string {
    const n = r.node;
    const notes = comment(r, "");
    const info = instInfo(doc, r);
    if (info) {
      // eigener Code geht vor: Komponente importieren statt ausschreiben
      const link = linkOf(n);
      if (link && depth > 0) {
        const prev = linked.get(link.component);
        if (prev && link.path && prev !== link.path) warnings.push(`${link.component} ist mit zwei Pfaden verknüpft (${prev}, ${link.path})`);
        linked.set(link.component, prev ?? link.path);
        return notes + linkedJsx(doc, r, link, (v) => jsxText(v));
      }
      const fn = KIT[info.set];
      if (fn) { mapped++; return notes + fn(info.inst, ctx); }
      if (/divider|separator|trenner/i.test(info.display) && !r.children.some((x) => x.node.visible && x.node.type === "text")) { used.add("Divider"); mapped++; const vertical = n.size.y > n.size.x; return `${notes}<Divider${attrs([["vertical", vertical || undefined], dividerLength(n, vertical) ?? ["style", undefined]])} />`; }
      const icon = iconInstance(doc, r);
      if (icon) { used.add(`icon:${icon}`); mapped++; return `${notes}<${icon} />`; }
      unmapped.add(info.display);
    }
    let css = nodeToCss(doc, n, { ...(parent ? { parent } : {}), isRoot: depth === 0 });
    if (depth === 0 && opts.root === "fluid") {
      const { width, height, ...rest } = css;
      css = { ...rest, width: "100%", ...(width ? { "max-width": width } : {}), ...(height ? { "min-height": "100dvh" } : {}), "margin-left": "auto", "margin-right": "auto", "box-sizing": "border-box" };
    }
    if (n.type === "text" && n.text) {
      used.add("Text");
      const t = n.text;
      const { "font-size": _fs, "font-weight": _fw, "font-family": _ff, "line-height": _lh, ...rest } = css;
      void _fs; void _fw; void _ff; void _lh;
      const cls = styles.add(n.name.length < 30 ? componentIdent(n.name) : "text", rest);
      const w = fontWeightOf(t.style.fontStyle, t.style.fontWeight);
      const weight = w >= 700 ? "bold" : w >= 600 ? "semibold" : undefined;
      const size = fluentSize(t.style.fontSize ?? 14);
      const block = t.autoResize !== "width-and-height";
      const body = ctx.text(r, t.characters);
      return `${notes}<Text${attrs([["as", block ? "p" : undefined], ["size", size === "300" ? undefined : Number(size)], ["weight", weight], ["className", cls ? `{styles.${cls}}` : undefined], ["block", block || undefined]])}>${body}</Text>`;
    }
    // Linie: Fläche ohne Höhe (bzw. Breite) mit Kontur – Farbe gebunden als Variable/Token
    if (n.type === "line" && n.stroke?.paints.some((x) => x.type === "solid" && x.visible !== false)) {
      const paint = n.stroke.paints.find((x): x is Extract<typeof x, { type: "solid" }> => x.type === "solid" && x.visible !== false)!;
      const hex = colorToCss(paint.color, paint.opacity ?? 1);
      const v = paint.variable?.variableId ? doc.variables[paint.variable.variableId] : undefined;
      const color = v ? `var(${variableCssName(v)}, ${hex})` : hex;
      const vertical = n.size.y > n.size.x;
      // Kontur der Linie selbst setzen (nodeToCss zeichnet sie als Rahmen ringsum)
      const rest = Object.fromEntries(Object.entries(css).filter(([k]) => k !== "width" && k !== "height" && !/^(border|outline)(?!-radius)/.test(k)));
      const side = vertical ? "left" : "top";
      const cls = styles.add(componentIdent(n.name) || "line", { ...rest, [vertical ? "height" : "width"]: `${Math.round(vertical ? n.size.y : n.size.x)}px`, [vertical ? "width" : "height"]: "0", [`border-${side}-width`]: `${n.stroke.weight}px`, [`border-${side}-style`]: n.stroke.dashes?.length ? "dashed" : "solid", [`border-${side}-color`]: color });
      return `${notes}<div${cls ? ` className={styles.${cls}}` : ""} role="presentation" />`;
    }
    if (n.type === "vector" || n.type === "boolean" || n.type === "star" || n.type === "polygon" || n.type === "line") {
      const icon = fluentIconName(n.name);
      if (/ic_fluent_|icon|symbol/i.test(n.name) || n.size.x <= 32 && n.size.y <= 32 && !/^(vector|shape|union|line|path|subtract|intersect|exclude|ellipse|rectangle|polygon|star)\s*\d*$/i.test(n.name)) { used.add(`icon:${icon}`); return `${notes}<${icon} />`; }
      const cls = styles.add(componentIdent(n.name) || "shape", css);
      warnings.push(`„${n.name}“ ist eine Form; als Platzhalter ausgegeben (Grafik als SVG exportieren)`);
      return `${notes}<div${cls ? ` className={styles.${cls}}` : ""} role="img" aria-label=${JSON.stringify(n.name)} />`;
    }
    const kids = r.children.map((c) => render(c, depth + 1, n)).filter(Boolean);
    const cls = styles.add(depth === 0 ? "root" : componentIdent(n.name) || "box", css);
    const head = info ? `{/* ${info.display.replace(/\*\//g, "")} */}\n` : "";
    if (!kids.length) return `${notes}${head}<div${cls ? ` className={styles.${cls}}` : ""} />`;
    return `${notes}${head}<div${cls ? ` className={styles.${cls}}` : ""}>\n  ${kids.join("\n").replace(/\n/g, "\n  ")}\n</div>`;
  }

  const name = opts.componentName ?? (componentIdent(tree.node.name) || "Screen");
  const jsx = render(tree, 0);
  const icons = [...used].filter((u) => u.startsWith("icon:")).map((u) => u.slice(5)).sort();
  const comps = [...used].filter((u) => !u.startsWith("icon:") && (styles.size || u !== "makeStyles"));
  if (styles.size) comps.push("tokens");
  const lines = [
    `import { ${comps.sort((a, b) => a.localeCompare(b)).join(", ")} } from "@fluentui/react-components";`,
    ...(icons.length ? [`import { ${icons.join(", ")} } from "@fluentui/react-icons";`] : []),
    ...linkedImports(linked),
    ...(usesT ? [`import { useTranslation } from "react-i18next";`] : []),
    ...(usesActions ? opts.actions!.imports : []),
    "",
    ...(styles.size ? [`const useStyles = makeStyles({\n${styles.source()}\n});`, ""] : []),
    `/** ${tree.node.name.replace(/\*\//g, "")} (aus Moqli, Fluent UI 2) */`,
    `export function ${name}() {`,
    ...(styles.size ? [`  const styles = useStyles();`] : []),
    ...(usesT ? [`  const { t } = useTranslation();`] : []),
    ...(usesActions ? opts.actions!.hooks.map((h) => `  ${h}`) : []),
    `  return (`,
    `    ${jsx.replace(/\n/g, "\n    ")}`,
    `  );`,
    `}`,
    "",
  ];
  const custom = [...styles.customTokens].sort();
  if (custom.length) warnings.push(`${custom.length} Variablen ohne Fluent-Token bleiben CSS-Variablen (Datei über export_tokens): ${custom.slice(0, 8).join(", ")}${custom.length > 8 ? " …" : ""}`);
  if (unmapped.size) warnings.push(`Ohne Fluent-Entsprechung ausgeschrieben: ${[...unmapped].slice(0, 8).join(", ")}${unmapped.size > 8 ? " …" : ""}`);
  return { name, tsx: lines.join("\n"), linked: Object.fromEntries([...linked].map(([c, p]) => [c, p ?? null])), components: comps.filter((c) => c !== "makeStyles" && c !== "tokens"), customTokens: custom, mapped, unmapped: [...unmapped], warnings: [...new Set(warnings)] };
}
