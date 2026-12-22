/**
 * Veraltete Komponenten, Variablen und Stile (Deprecation): wo eine Datei sie verwendet und das Umstellen auf
 * den angegebenen Ersatz. Kopien aus Bibliotheken auf internen Seiten zählen nicht als Verwendung.
 */
import type { Deprecation, MoqliDocument, Node, NodeId, Paint, StyleKind } from "./index.ts";
import { buildChildIndex, childrenOf } from "./index.ts";
import { parseVariantName, swapInstance } from "./components.ts";
import { applyStyle } from "./styles.ts";
import { resolveVariableColor } from "./modes.ts";
import { defaultModes } from "./variables.ts";
import { boundVariableIds, mapBoundVariables } from "./bindings.ts";
import { derivedValue } from "./lineage.ts";

export type DeprecatedKind = "component" | "variable" | "style";

export interface DeprecatedUse {
  kind: DeprecatedKind;
  /** ID des veralteten Eintrags (bei Komponenten: Komponente bzw. Set) */
  id: string;
  name: string;
  note?: string;
  /** ID des Ersatzes in dieser Datei (fehlt er, steht `replacementKey` für das Nachladen aus der Bibliothek) */
  replacement?: string;
  replacementKey?: string;
  /** Bibliothek, aus der der veraltete Eintrag stammt */
  libraryId?: string;
  /** verwendende Ebenen */
  nodes: NodeId[];
}

/** Veraltet-Markierung einer Komponente (oder ihres Sets) */
export function componentDeprecation(doc: MoqliDocument, componentId: NodeId): { holder: Node; deprecated: Deprecation } | undefined {
  const c = doc.nodes[componentId];
  if (!c) return undefined;
  if (c.deprecated) return { holder: c, deprecated: c.deprecated };
  const p = c.parentId ? doc.nodes[c.parentId] : undefined;
  return p?.type === "component-set" && p.deprecated ? { holder: p, deprecated: p.deprecated } : undefined;
}

/** Ebenen außerhalb interner Seiten (keine Bibliothekskopien) */
function visibleNodes(doc: MoqliDocument): Node[] {
  const internal = new Map<NodeId, boolean>();
  const isInternal = (n: Node): boolean => {
    const seen: NodeId[] = [];
    let cur: Node | undefined = n, r = false;
    for (let i = 0; cur && i < 1000; i++) {
      const known = internal.get(cur.id);
      if (known !== undefined) { r = known; break; }
      seen.push(cur.id);
      if (cur.type === "page") { r = !!cur.internal; break; }
      cur = cur.parentId ? doc.nodes[cur.parentId] : undefined;
    }
    for (const id of seen) internal.set(id, r);
    return r;
  };
  return Object.values(doc.nodes).filter((n) => !isInternal(n));
}

const paintVars = (list: Paint[] | undefined, out: Set<string>) => { for (const p of list ?? []) if (p.type === "solid" && p.variable) out.add(p.variable.variableId); };

/** Variablen, an die eine Ebene gebunden ist */
function nodeVariables(n: Node): Set<string> {
  const out = new Set<string>();
  paintVars(n.fills, out); paintVars(n.stroke?.paints, out);
  for (const o of n.component?.overrides ?? []) { paintVars(o.props.fills, out); paintVars(o.props.stroke?.paints, out); }
  for (const id of boundVariableIds(n)) out.add(id);
  return out;
}

/** Wo die Datei veraltete Komponenten, Variablen und Stile verwendet */
const usageCache = new WeakMap<MoqliDocument, DeprecatedUse[]>();
const HOLDERS = new Set<Node["type"]>(["instance", "component", "component-set", "page"]);
const countsForDeprecation = (n: Node) => HOLDERS.has(n.type) || nodeVariables(n).size > 0 || Object.values(n.styleRefs ?? {}).some(Boolean);
/**
 * Was ein Knoten zum Ergebnis beiträgt: Verweise (Komponente, Variablen, Stile) und bei Komponenten, Sets und Seiten
 * Name, Veraltet-Angabe, interne Seite und Bibliothek. Ändert sich nur anderes (Füllung ohne Variable, Lage, Name einer
 * gewöhnlichen Ebene …), gilt das Ergebnis weiter – früher rechnete jede Änderung in einer Komponente alles neu.
 */
function deprecationSignature(n: Node): string {
  if (!countsForDeprecation(n)) return "";
  const holder = HOLDERS.has(n.type) ? [n.deprecated ? n.name : "", n.deprecated, n.internal, n.library?.id] : [];
  return JSON.stringify([n.type, n.component?.componentId, [...nodeVariables(n)].sort(), n.styleRefs, holder]);
}

/**
 * Verwendungen veralteter Komponenten, Variablen und Stile. Durchsucht alle Knoten – im Editor je Stand gemerkt und
 * über Änderungen hinweg wiederverwendet, die nichts davon berühren (siehe lineage.ts). Ergebnis nicht verändern.
 */
export function deprecatedUsage(doc: MoqliDocument): DeprecatedUse[] {
  return derivedValue(usageCache, doc, scanDeprecatedUsage, {
    tables: ["variables", "styles"],
    // neue, gelöschte und verschobene Knoten ändern, was auf internen Seiten liegt
    relevant: (a, b) => !a || !b || a.parentId !== b.parentId || a.type !== b.type || deprecationSignature(a) !== deprecationSignature(b),
  });
}

function scanDeprecatedUsage(doc: MoqliDocument): DeprecatedUse[] {
  const uses = new Map<string, DeprecatedUse>();
  const at = (kind: DeprecatedKind, id: string, name: string, d: Deprecation, libraryId: string | undefined) => {
    const k = `${kind}:${id}`;
    let u = uses.get(k);
    if (!u) uses.set(k, (u = { kind, id, name, ...(d.note ? { note: d.note } : {}), ...(d.replacement ? { replacement: d.replacement } : {}), ...(d.replacementKey ? { replacementKey: d.replacementKey } : {}), ...(libraryId ? { libraryId } : {}), nodes: [] }));
    return u;
  };
  for (const n of visibleNodes(doc)) {
    if (n.type === "instance" && n.component) {
      const d = componentDeprecation(doc, n.component.componentId);
      if (d) at("component", d.holder.id, d.holder.name, d.deprecated, d.holder.library?.id).nodes.push(n.id);
    }
    for (const id of nodeVariables(n)) {
      const v = doc.variables[id];
      if (v?.deprecated) { const u = at("variable", v.id, v.name, v.deprecated, v.library?.id); if (!u.nodes.includes(n.id)) u.nodes.push(n.id); }
    }
    for (const id of Object.values(n.styleRefs ?? {})) {
      const s = id ? doc.styles?.[id] : undefined;
      if (s?.deprecated) { const u = at("style", s.id, s.name, s.deprecated, s.library?.id); if (!u.nodes.includes(n.id)) u.nodes.push(n.id); }
    }
  }
  return [...uses.values()].sort((a, b) => b.nodes.length - a.nodes.length || a.name.localeCompare(b.name));
}

/** Ersatzkomponente für eine Instanz: bei einem Set die Variante mit den meisten gleichen Eigenschaften */
function replacementComponent(doc: MoqliDocument, inst: Node, replacement: NodeId, children: Map<NodeId, Node[]>): NodeId | undefined {
  const r = doc.nodes[replacement];
  if (r?.type === "component") return r.id;
  if (r?.type !== "component-set") return undefined;
  const variants = childrenOf(doc, r.id, children).filter((c) => c.type === "component");
  const cur = inst.component ? doc.nodes[inst.component.componentId] : undefined;
  const want = cur ? parseVariantName(cur.name) : {};
  let best: { id: NodeId; score: number } | undefined;
  for (const v of variants) {
    const props = parseVariantName(v.name);
    const score = Object.entries(want).filter(([k, x]) => props[k] === x).length;
    if (!best || score > best.score) best = { id: v.id, score };
  }
  return best?.id;
}

export interface ReplaceDeprecatedResult {
  updates: Record<NodeId, Partial<Node>>;
  /** umgestellte Verwendungen */
  replaced: number;
  /** Ersatz nicht in der Datei (muss erst aus der Bibliothek übernommen werden) */
  missing: { kind: DeprecatedKind; id: string; name: string; replacementKey?: string; libraryId?: string }[];
  /** ohne Ersatz angegeben */
  withoutReplacement: number;
}

/**
 * Verwendungen veralteter Einträge auf ihren Ersatz umstellen: Instanzen tauschen (Varianten passend gewählt),
 * Variablenbindungen und Stile umhängen. `only` beschränkt auf diese veralteten Einträge (IDs).
 */
export function replaceDeprecated(doc: MoqliDocument, only?: string[]): ReplaceDeprecatedResult {
  const children = buildChildIndex(doc);
  const updates: Record<NodeId, Partial<Node>> = {};
  const merge = (id: NodeId, patch: Partial<Node>) => { updates[id] = { ...updates[id], ...patch }; };
  const res: ReplaceDeprecatedResult = { updates, replaced: 0, missing: [], withoutReplacement: 0 };
  const modes = defaultModes(doc);
  const varMap = new Map<string, string>();
  for (const u of deprecatedUsage(doc)) {
    if (only && !only.includes(u.id)) continue;
    if (!u.replacement) { res.withoutReplacement += u.nodes.length; continue; }
    const exists = u.kind === "component" ? !!doc.nodes[u.replacement] : u.kind === "variable" ? !!doc.variables[u.replacement] : !!doc.styles?.[u.replacement];
    if (!exists) { res.missing.push({ kind: u.kind, id: u.id, name: u.name, ...(u.replacementKey ? { replacementKey: u.replacementKey } : {}), ...(u.libraryId ? { libraryId: u.libraryId } : {}) }); continue; }
    if (u.kind === "component") {
      for (const id of u.nodes) {
        const inst = doc.nodes[id]!;
        const target = replacementComponent(doc, inst, u.replacement, children);
        if (!target) continue;
        const r = swapInstance(doc, id, target, children);
        if (typeof r === "string") continue;
        // Name folgt, wenn er der alten Komponente entsprach (wie beim Tauschen in Figma)
        const was = doc.nodes[inst.component!.componentId], set = doc.nodes[u.replacement]!;
        const rename = inst.name === was?.name || inst.name === u.name ? { name: set.type === "component-set" ? set.name : doc.nodes[target]!.name } : {};
        merge(r.id, { ...r.patch, ...rename });
        res.replaced++;
      }
    } else if (u.kind === "variable") varMap.set(u.id, u.replacement);
    else {
      for (const id of u.nodes) {
        const n = doc.nodes[id]!;
        for (const [kind, sid] of Object.entries(n.styleRefs ?? {}) as [StyleKind, string][]) {
          if (sid !== u.id) continue;
          const patch = applyStyle({ ...doc, nodes: { ...doc.nodes, [id]: { ...n, ...updates[id] } as Node } }, id, kind, u.replacement);
          if (patch) { merge(id, patch); res.replaced++; }
        }
      }
    }
  }
  if (varMap.size) {
    const swap = (list: Paint[] | undefined): Paint[] | undefined => {
      if (!list?.some((p) => p.type === "solid" && p.variable && varMap.has(p.variable.variableId))) return undefined;
      return list.map((p) => {
        if (p.type !== "solid" || !p.variable || !varMap.has(p.variable.variableId)) return p;
        const to = varMap.get(p.variable.variableId)!;
        res.replaced++;
        return { ...p, color: resolveVariableColor(doc, to, modes) ?? p.color, variable: { ...p.variable, variableId: to } };
      });
    };
    for (const n of visibleNodes(doc)) {
      const cur = { ...n, ...updates[n.id] } as Node;
      const patch: Partial<Node> = {};
      const f = swap(cur.fills), s = swap(cur.stroke?.paints);
      if (f) patch.fills = f;
      if (s && cur.stroke) patch.stroke = { ...cur.stroke, paints: s };
      if (cur.component?.overrides.some((o) => o.props.fills || o.props.stroke)) {
        let any = false;
        const overrides = cur.component.overrides.map((o) => {
          const of = swap(o.props.fills), os = swap(o.props.stroke?.paints);
          if (!of && !os) return o;
          any = true;
          return { ...o, props: { ...o.props, ...(of ? { fills: of } : {}), ...(os && o.props.stroke ? { stroke: { ...o.props.stroke, paints: os } } : {}) } };
        });
        if (any) patch.component = { ...cur.component, overrides };
      }
      const withPaints = { ...cur, ...patch } as Node;
      if (boundVariableIds(withPaints).some((v) => varMap.has(v))) Object.assign(patch, mapBoundVariables(withPaints, (v) => { if (!varMap.has(v)) return v; res.replaced++; return varMap.get(v)!; }));
      if (Object.keys(patch).length) merge(n.id, patch);
    }
  }
  return res;
}
