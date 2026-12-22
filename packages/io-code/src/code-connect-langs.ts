/**
 * Code Connect über React hinaus (Welle 14.2): Eine Komponente der Datei bekommt je Sprache – React, React Native,
 * SwiftUI, Jetpack Compose und Fluent UI v9 – einen eigenen Code-Schnipsel. Varianten und Komponenten-Eigenschaften
 * werden dabei auf Props bzw. Parameter abgebildet:
 *
 * 1. Zuordnung der Sprache (`snippets[lang].props`) geht vor,
 * 2. sonst die React-Zuordnung aus „Repo verbinden“ (`props`, Prop-Name und Werte),
 * 3. sonst die Namenskonvention (camelCase; Werte als Enum-Fall `.primary` bzw. `ButtonVariant.Primary`).
 *
 * Mit einer Vorlage (`template`) schreibt das Team den Schnipsel selbst – wie Figma Code Connect: `{{prop}}` setzt den
 * Wert der Prop in der Schreibweise der Sprache ein, `{{props}}` alle abweichenden Props, `{{children}}` den Inhalt.
 */
import { componentPropDefs, componentPropValues, defaultVariantOf, parseVariantName, variantInfo, type MoqliDocument, type Node, type NodeId } from "@moqli/model";
import type { PropMap } from "./code-connect.ts";
import { camelIdent, pascalIdent } from "./native.ts";

export type ConnectLang = "react" | "react-native" | "swiftui" | "compose" | "fluent";

export const CONNECT_LANGS: { id: ConnectLang; label: string }[] = [
  { id: "react", label: "React" },
  { id: "react-native", label: "React Native" },
  { id: "swiftui", label: "SwiftUI" },
  { id: "compose", label: "Jetpack Compose" },
  { id: "fluent", label: "Fluent UI v9" },
];

/** Zuordnung einer Moqli-Eigenschaft in einer Sprache: Name im Code und (bei Varianten) Wert je Moqli-Wert */
export interface LangPropMapping { prop: string; values?: Record<string, string> }

/** Code-Schnipsel einer Komponente in einer Sprache */
export interface LangSnippet {
  /** Name der Komponente bzw. View/Composable */
  component?: string;
  /** Import-Zeile(n), z. B. `import { Button } from "@fluentui/react-components"` */
  import?: string;
  /** eigene Vorlage mit `{{prop}}`, `{{props}}`, `{{children}}` */
  template?: string;
  /** Schlüssel wie in PropMap: `variant:<Name>` bzw. ID der Komponenten-Eigenschaft */
  props?: Record<string, LangPropMapping>;
}

export type LangSnippets = Partial<Record<ConnectLang, LangSnippet>>;

/** Code-Link einer Komponente, soweit Code Connect ihn braucht */
export interface ConnectLink { component?: string | undefined; path?: string | undefined; props?: PropMap | undefined; snippets?: LangSnippets | undefined }

/** Eigenschaft einer Komponente (Variante oder Komponenten-Eigenschaft) */
export interface ConnectProp {
  key: string;
  name: string;
  kind: "variant" | "boolean" | "text" | "slot" | "instance";
  /** Varianten: mögliche Werte */
  values?: string[];
  /** Standardwert (Variante: Wert der Standardvariante) */
  default?: string | boolean;
}

const BOOL_TRUE = new Set(["true", "yes", "ja", "on", "an"]);
const BOOL_FALSE = new Set(["false", "no", "nein", "off", "aus"]);
const isBoolValues = (vs: string[]) => vs.length > 0 && vs.length <= 2 && vs.every((v) => BOOL_TRUE.has(v.toLowerCase()) || BOOL_FALSE.has(v.toLowerCase()));

/** Komponente bzw. Set, an dem der Code-Link hängt, und die Variante, deren Werte gelten */
export function connectHolder(doc: MoqliDocument, n: Node): { holderId: NodeId; compId: NodeId } | undefined {
  const compId = n.type === "instance" ? n.component?.componentId : n.type === "component" ? n.id : n.type === "component-set" ? defaultVariantOf(doc, n.id)?.id : undefined;
  if (n.type === "component-set") return compId ? { holderId: n.id, compId } : undefined;
  if (!compId) return undefined;
  const comp = doc.nodes[compId];
  const parent = comp?.parentId ? doc.nodes[comp.parentId] : undefined;
  return { holderId: parent?.type === "component-set" ? parent.id : compId, compId };
}

/** Eigenschaften der Komponente in Code-Connect-Reihenfolge: erst Varianten, dann Komponenten-Eigenschaften */
export function connectProps(doc: MoqliDocument, holderId: NodeId): ConnectProp[] {
  const holder = doc.nodes[holderId];
  if (!holder) return [];
  const out: ConnectProp[] = [];
  const info = variantInfo(doc, holderId);
  if (info) {
    const def = parseVariantName(defaultVariantOf(doc, info.setId)?.name ?? "");
    for (const p of info.props) out.push({ key: `variant:${p.name}`, name: p.name, kind: "variant", values: p.values, ...(def[p.name] !== undefined ? { default: def[p.name]! } : {}) });
  }
  const defs = holder.type === "component-set" ? (holder.componentProps ?? []) : componentPropDefs(doc, holderId);
  const kind = { boolean: "boolean", text: "text", slot: "slot", "instance-swap": "instance" } as const;
  for (const d of defs) out.push({ key: d.id, name: d.name, kind: kind[d.type], ...(typeof d.default === "string" || typeof d.default === "boolean" ? { default: d.default } : {}) });
  return out;
}

/** Wirksame Werte einer Instanz (bzw. der Komponente selbst): Schlüssel wie in ConnectProp */
export function connectValues(doc: MoqliDocument, n: Node, compId: NodeId): Map<string, string | boolean> {
  const out = new Map<string, string | boolean>();
  const comp = doc.nodes[compId];
  if (comp?.parentId && doc.nodes[comp.parentId]?.type === "component-set") for (const [k, v] of Object.entries(parseVariantName(comp.name))) out.set(`variant:${k}`, v);
  for (const [k, v] of componentPropValues(doc, compId, n.type === "instance" ? n.component?.props : undefined)) if (typeof v === "string" || typeof v === "boolean") out.set(k, v);
  return out;
}

type Arg =
  | { prop: string; type: "string"; value: string }
  | { prop: string; type: "bool"; value: boolean }
  /** Enum-Wert: `code` = ausdrücklich zugeordnet (wörtlich), sonst der Moqli-Wert */
  | { prop: string; type: "enum"; value: string; code?: string }
  /** getauschte Komponente */
  | { prop: string; type: "component"; value: string }
  | { prop: string; type: "children"; value: string };

/** Zuordnung je Eigenschaft in der Sprache (Vorrang: Sprache, React-Zuordnung, Konvention) */
export function langMapping(link: ConnectLink | undefined, lang: ConnectLang, p: ConnectProp): LangPropMapping & { from: "lang" | "react" | "name"; boolean?: boolean } {
  const own = link?.snippets?.[lang]?.props?.[p.key];
  const react = link?.props?.[p.key];
  const boolVariant = p.kind === "variant" && (react?.boolean || isBoolValues(p.values ?? []));
  if (own?.prop) return { ...own, from: "lang", ...(boolVariant ? { boolean: true } : {}) };
  if (react) {
    // Swift und Kotlin kennen kein `children`: dort heißt der Inhalt wie die Eigenschaft
    const prop = react.prop === "children" && (lang === "swiftui" || lang === "compose") ? "children" : react.prop;
    const jsxValues = lang === "react" || lang === "react-native" || lang === "fluent";
    return { prop, from: "react", ...(jsxValues && react.values && !react.boolean ? { values: react.values } : {}), ...(boolVariant ? { boolean: true } : {}) };
  }
  return { prop: camelIdent(p.name, "prop"), from: "name", ...(boolVariant ? { boolean: true } : {}) };
}

export interface ConnectSnippet {
  lang: ConnectLang;
  component: string;
  /** mit Komponente bzw. Schnipsel in dieser Sprache verbunden (sonst Vorschlag nach Namen) */
  connected: boolean;
  /** aus einer eigenen Vorlage */
  template: boolean;
  imports: string[];
  code: string;
}

const isJsx = (l: ConnectLang) => l === "react" || l === "react-native" || l === "fluent";
const q = (s: string) => JSON.stringify(s);

/** Komponentenname in der Sprache: eigener Name, sonst der React-Name (JSX-Sprachen) bzw. der Name der Komponente */
export function langComponent(doc: MoqliDocument, holderId: NodeId, link: ConnectLink | undefined, lang: ConnectLang): { name: string; connected: boolean } {
  const own = link?.snippets?.[lang]?.component?.trim();
  if (own) return { name: own, connected: true };
  if (link?.component && lang !== "fluent") return { name: link.component, connected: lang === "react" };
  const holder = doc.nodes[holderId];
  return { name: pascalIdent(holder?.name.split("/").at(-1) ?? "Component", "Component"), connected: false };
}

function defaultImports(lang: ConnectLang, component: string, link: ConnectLink | undefined): string[] {
  if (lang === "fluent") return [`import { ${component} } from "@fluentui/react-components";`];
  if ((lang === "react" || lang === "react-native") && link?.path) return [`import { ${component} } from ${q(link.path.replace(/\.[jt]sx?$/, "").replace(/\/index$/, ""))};`];
  return [];
}

/** Wert eines Arguments in der Schreibweise der Sprache */
function valueOf(a: Arg, lang: ConnectLang, component: string): string {
  switch (a.type) {
    case "string": case "children": return q(a.value);
    case "bool": return isJsx(lang) ? `{${a.value}}` : String(a.value);
    case "component": return isJsx(lang) ? `{<${a.value} />}` : lang === "compose" ? `{ ${a.value}() }` : `${a.value}()`;
    case "enum":
      if (a.code !== undefined) return isJsx(lang) ? q(a.code) : a.code;
      if (isJsx(lang)) return q(a.value);
      if (lang === "swiftui") return `.${camelIdent(a.value, "value")}`;
      return `${component}${pascalIdent(a.prop, "Prop")}.${pascalIdent(a.value, "Value")}`;
  }
}

/** Ein Argument für die Prop-Liste („variant="primary"“, „isOn: true“, „enabled = false“) */
function argText(a: Arg, lang: ConnectLang, component: string): string {
  if (isJsx(lang)) {
    if (a.type === "bool") return a.value ? a.prop : `${a.prop}={false}`;
    return `${a.prop}=${valueOf(a, lang, component)}`;
  }
  return lang === "swiftui" ? `${a.prop}: ${valueOf(a, lang, component)}` : `${a.prop} = ${valueOf(a, lang, component)}`;
}

/** Argumente einer Instanz: nur Werte, die vom Standard abweichen (Inhalt immer) */
function argsOf(doc: MoqliDocument, n: Node, holderId: NodeId, compId: NodeId, link: ConnectLink | undefined, lang: ConnectLang): { args: Arg[]; all: Map<string, Arg> } {
  const values = connectValues(doc, n, compId);
  const args: Arg[] = [];
  const all = new Map<string, Arg>();
  for (const p of connectProps(doc, holderId)) {
    const m = langMapping(link, lang, p);
    const v = values.get(p.key);
    let a: Arg | undefined;
    if (p.kind === "variant" && typeof v === "string") {
      if (m.boolean) a = { prop: m.prop, type: "bool", value: BOOL_TRUE.has((m.values?.[v] ?? v).toLowerCase()) };
      else {
        // React-Zuordnung: der Code-Wert ersetzt den Moqli-Wert; eigene Zuordnung der Sprache gilt wörtlich
        const code = m.values?.[v];
        a = code !== undefined && m.from === "react" ? { prop: m.prop, type: "enum", value: code } : { prop: m.prop, type: "enum", value: v, ...(code !== undefined ? { code } : {}) };
      }
    } else if (p.kind === "boolean" && typeof v === "boolean") a = { prop: m.prop, type: "bool", value: v };
    else if (p.kind === "text" && typeof v === "string") a = m.prop === "children" ? { prop: m.prop, type: "children", value: v } : { prop: m.prop, type: "string", value: v };
    else if (p.kind === "instance" && typeof v === "string" && doc.nodes[v]) {
      const t = doc.nodes[v]!;
      const holder = t.parentId && doc.nodes[t.parentId]?.type === "component-set" ? doc.nodes[t.parentId]! : t;
      a = { prop: m.prop, type: "component", value: pascalIdent(holder.name.split("/").at(-1) ?? "Component", "Component") };
    }
    if (!a) continue;
    all.set(p.name, a);
    all.set(m.prop, a);
    if (a.type === "children") { args.push(a); continue; }
    const def = p.default;
    if (def !== undefined && v === def && n.type === "instance") continue;
    if (n.type !== "instance" && p.kind !== "variant") continue; // Komponente selbst: nur Varianten zeigen
    args.push(a);
  }
  return { args, all };
}

function render(lang: ConnectLang, component: string, args: Arg[]): string {
  const children = args.find((a) => a.type === "children");
  const rest = args.filter((a) => a.type !== "children").map((a) => argText(a, lang, component));
  // mehrzeilig erst, wenn die Zeile zu lang würde
  const long = rest.length > 1 && component.length + rest.join(", ").length > 64;
  if (isJsx(lang)) {
    const open = long ? `<${component}\n${rest.map((r) => `  ${r}`).join("\n")}\n` : `<${component}${rest.map((r) => ` ${r}`).join("")}`;
    if (!children) return `${open}${long ? "/>" : " />"}`;
    const text = /[{}<>]/.test(children.value) ? `{${q(children.value)}}` : children.value;
    return `${open}>${text}</${component}>`;
  }
  const call = long ? `${component}(\n${rest.map((r) => `    ${r}`).join(",\n")}\n)` : `${component}(${rest.join(", ")})`;
  if (!children) return call;
  const body = `Text(${q(children.value)})`;
  return `${rest.length ? call : component} {\n    ${body}\n}`;
}

/** Vorlage füllen: `{{prop}}` (Code- oder Moqli-Name), `{{props}}`, `{{children}}`, `{{component}}` */
function fillTemplate(tpl: string, lang: ConnectLang, component: string, args: Arg[], all: Map<string, Arg>): string {
  const children = args.find((a) => a.type === "children");
  const sep = isJsx(lang) ? " " : ", ";
  return tpl.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_, raw: string) => {
    const key = raw.trim();
    if (key === "component") return component;
    if (key === "props") return args.filter((a) => a.type !== "children").map((a) => argText(a, lang, component)).join(sep);
    if (key === "children") return children?.value ?? "";
    const a = all.get(key);
    if (!a) return "";
    // Inhalt und Texte in der Vorlage ohne Anführungszeichen, damit sie frei gesetzt werden können
    if (a.type === "children" || a.type === "string") return a.value;
    if (a.type === "bool") return String(a.value);
    const v = valueOf(a, lang, component);
    return isJsx(lang) && v.startsWith("{") ? v.slice(1, -1) : isJsx(lang) && a.type === "enum" ? JSON.parse(v) as string : v;
  });
}

/**
 * Code-Schnipsel für eine Instanz (oder die Komponente selbst) in einer Sprache. undefined, wenn die Ebene keine
 * Komponente ist.
 */
export function codeConnectSnippet(doc: MoqliDocument, n: Node, link: ConnectLink | undefined, lang: ConnectLang): ConnectSnippet | undefined {
  const h = connectHolder(doc, n);
  if (!h) return undefined;
  const { name: component, connected } = langComponent(doc, h.holderId, link, lang);
  const own = link?.snippets?.[lang];
  const imports = own?.import?.trim() ? own.import.trim().split("\n").map((l) => l.trim()).filter(Boolean) : defaultImports(lang, component, link);
  const { args, all } = argsOf(doc, n, h.holderId, h.compId, link, lang);
  const tpl = own?.template?.trim();
  const code = tpl ? fillTemplate(tpl, lang, component, args, all) : render(lang, component, args);
  return { lang, component, connected: connected || !!tpl, template: !!tpl, imports, code };
}

/** Schnipsel samt Imports als Text zum Kopieren */
export function snippetText(s: ConnectSnippet): string {
  return s.imports.length ? `${s.imports.join("\n")}\n\n${s.code}` : s.code;
}

/** Leere Einträge entfernen (für das Speichern): Sprachen ohne Inhalt, Props ohne Namen */
export function cleanSnippets(s: LangSnippets): LangSnippets | undefined {
  const out: LangSnippets = {};
  for (const [lang, v] of Object.entries(s) as [ConnectLang, LangSnippet][]) {
    const props = Object.fromEntries(Object.entries(v.props ?? {}).filter(([, m]) => m.prop.trim()).map(([k, m]) => [k, { prop: m.prop.trim(), ...(m.values && Object.keys(m.values).length ? { values: m.values } : {}) }]));
    const e: LangSnippet = {
      ...(v.component?.trim() ? { component: v.component.trim() } : {}),
      ...(v.import?.trim() ? { import: v.import.trim() } : {}),
      ...(v.template?.trim() ? { template: v.template.trim() } : {}),
      ...(Object.keys(props).length ? { props } : {}),
    };
    if (Object.keys(e).length) out[lang] = e;
  }
  return Object.keys(out).length ? out : undefined;
}
