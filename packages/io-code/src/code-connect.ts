/**
 * Design ↔ Code zuordnen (wie Figma Code Connect): Komponenten der Datei mit eingelesenen React-Komponenten
 * (`scanReactComponents`) über den Namen verbinden und ihre Eigenschaften auf Props abbilden – Varianten auf
 * Union-Typen (Werte einzeln, „True/False“ auf boolean), Boolean auf boolean, Text auf string, Slot und Instance
 * Swap auf ReactNode. Ergebnis landet am Code-Link der Komponente; die Code-Erzeugung schreibt damit echte Props.
 */
import { componentPropDefs, variantInfo, type MoqliDocument, type Node, type NodeId } from "@moqli/model";
import type { CodeComponent, CodeProp } from "./react-scan.ts";

export interface PropMapping {
  /** Name der Prop im Code */
  prop: string;
  kind: "variant" | "boolean" | "text" | "slot" | "instance";
  /** Varianten: Moqli-Wert → Code-Wert (bei boolean-Props "true"/"false") */
  values?: Record<string, string>;
  /** Standardwert im Code (wird nicht ausgeschrieben) */
  default?: string | boolean | number;
  /** Prop ist im Code boolean (Variante „True/False“) */
  boolean?: boolean;
}

/** Schlüssel: `variant:<Name>` für Varianten-Eigenschaften, sonst die ID der Komponenten-Eigenschaft */
export type PropMap = Record<string, PropMapping>;

export interface CodeConnection {
  nodeId: NodeId;
  name: string;
  component: string;
  path: string;
  props: PropMap;
  /** Eigenschaften in Moqli ohne passende Prop */
  unmatched: string[];
  /** Pflicht-Props im Code ohne Gegenstück in Moqli */
  missing: string[];
}

export interface ConnectReport {
  connections: CodeConnection[];
  /** Komponenten der Datei ohne Code-Gegenstück */
  unconnected: { nodeId: NodeId; name: string }[];
  /** Code-Komponenten ohne Gegenstück in der Datei */
  unused: string[];
}

const norm = (s: string) => s.normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-zA-Z0-9]/g, "").toLowerCase();
const BOOL_TRUE = new Set(["true", "yes", "ja", "on", "an", "1"]);
const BOOL_FALSE = new Set(["false", "no", "nein", "off", "aus", "0"]);

/** Komponenten der Datei, die sich verbinden lassen: Sets und einzelne Komponenten (keine Varianten, keine Bibliothekskopien) */
export function connectableComponents(doc: MoqliDocument): Node[] {
  return Object.values(doc.nodes).filter((n) => {
    if (n.library || n.id.includes("~")) return false;
    if (n.type === "component-set") return true;
    return n.type === "component" && doc.nodes[n.parentId ?? ""]?.type !== "component-set";
  });
}

function mapProps(doc: MoqliDocument, node: Node, code: CodeComponent): { props: PropMap; unmatched: string[]; missing: string[] } {
  const props: PropMap = {};
  const unmatched: string[] = [];
  const used = new Set<string>();
  const byName = new Map(code.props.map((p) => [norm(p.name), p]));
  const take = (p: CodeProp | undefined) => (p && !used.has(p.name) ? (used.add(p.name), p) : undefined);

  // Varianten
  const info = variantInfo(doc, node.id);
  for (const vp of info?.props ?? []) {
    const p = take(byName.get(norm(vp.name)));
    if (!p) { unmatched.push(vp.name); continue; }
    const m: PropMapping = { prop: p.name, kind: "variant", ...(p.default !== undefined ? { default: p.default } : {}) };
    if (p.type === "boolean") {
      m.boolean = true;
      m.values = Object.fromEntries(vp.values.flatMap((v) => (BOOL_TRUE.has(norm(v)) ? [[v, "true"]] : BOOL_FALSE.has(norm(v)) ? [[v, "false"]] : [])));
    } else if (p.type === "enum" && p.values) {
      const byVal = new Map(p.values.map((v) => [norm(v), v]));
      m.values = Object.fromEntries(vp.values.flatMap((v) => { const c = byVal.get(norm(v)); return c !== undefined ? [[v, c]] : []; }));
      for (const v of vp.values) if (m.values[v] === undefined) unmatched.push(`${vp.name}=${v}`);
    }
    props[`variant:${vp.name}`] = m;
  }

  // Komponenten-Eigenschaften
  const defs = node.type === "component-set" ? (node.componentProps ?? []) : componentPropDefs(doc, node.id);
  const want: Record<string, CodeProp["type"][]> = { boolean: ["boolean"], text: ["string"], slot: ["node"], "instance-swap": ["node"] };
  const kind: Record<string, PropMapping["kind"]> = { boolean: "boolean", text: "text", slot: "slot", "instance-swap": "instance" };
  const later: typeof defs = [];
  for (const d of defs) {
    const p = byName.get(norm(d.name));
    if (p && want[d.type]!.includes(p.type) && !used.has(p.name)) { used.add(p.name); props[d.id] = { prop: p.name, kind: kind[d.type]!, ...(p.default !== undefined ? { default: p.default } : {}) }; }
    else later.push(d);
  }
  // Übrige: ein Slot bzw. ein Text ohne Namensgleichheit auf `children`, wenn frei und passend
  for (const d of later) {
    const children = code.props.find((p) => p.name === "children" && !used.has(p.name));
    if (children && ((d.type === "slot" && children.type === "node") || (d.type === "text" && (children.type === "node" || children.type === "string")))) {
      used.add("children");
      props[d.id] = { prop: "children", kind: kind[d.type]! };
      continue;
    }
    unmatched.push(d.name);
  }
  const missing = code.props.filter((p) => !p.optional && !used.has(p.name) && p.type !== "function").map((p) => p.name);
  return { props, unmatched, missing };
}

/** Komponenten der Datei mit Code-Komponenten verbinden (über den Namen, letzter Teil nach „/“) */
export function connectCodeComponents(doc: MoqliDocument, code: CodeComponent[]): ConnectReport {
  const byName = new Map<string, CodeComponent>();
  for (const c of code) if (!byName.has(norm(c.name))) byName.set(norm(c.name), c);
  const usedCode = new Set<string>();
  const connections: CodeConnection[] = [];
  const unconnected: ConnectReport["unconnected"] = [];
  for (const n of connectableComponents(doc)) {
    const last = n.name.split("/").at(-1)!.trim();
    const c = byName.get(norm(last)) ?? byName.get(norm(n.name));
    if (!c) { unconnected.push({ nodeId: n.id, name: n.name }); continue; }
    usedCode.add(c.name);
    connections.push({ nodeId: n.id, name: n.name, component: c.name, path: c.path, ...mapProps(doc, n, c) });
  }
  return { connections, unconnected, unused: code.filter((c) => !usedCode.has(c.name)).map((c) => c.name) };
}
