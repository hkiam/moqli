/**
 * Override-Pfade vereinheitlichen. Figma adressiert Overrides über die Kette der Instanzen bis zum Ziel
 * („Instanz/Instanz/Ziel“) und lässt Rahmen und Gruppen dazwischen weg. Moqli adressiert Ebenen in Instanzen
 * über den vollständigen Pfad (jede Ebene ab der Komponente). Hier werden Ketten-Pfade in volle Pfade übersetzt;
 * schon vollständige Pfade bleiben, wie sie sind. Instanztausch auf dem Weg wird berücksichtigt.
 */
import type { InstanceOverride, MoqliDocument, Node, NodeId } from "./index.ts";
import { buildChildIndex } from "./index.ts";
import { componentPropValues } from "./resolve.ts";

const keyOf = (n: Node) => String(n.ext?.figma?.["overrideKey"] ?? n.id);

/** Ebenen eines Komponenten-Teilbaums (ohne in Instanzen hineinzugehen) nach Schlüssel, mit vollem Pfad */
type SubtreeIndex = Map<string, { node: Node; path: string[] }>;

export function normalizeOverridePaths(doc: MoqliDocument, children: Map<NodeId, Node[]> = buildChildIndex(doc)): { doc: MoqliDocument; changed: number } {
  const cache = new Map<NodeId, SubtreeIndex>();
  const indexOf = (rootId: NodeId): SubtreeIndex => {
    let m = cache.get(rootId);
    if (m) return m;
    m = new Map();
    const walk = (id: NodeId, prefix: string[]) => {
      for (const c of children.get(id) ?? []) {
        const k = keyOf(c);
        const p = [...prefix, k];
        if (!m!.has(k)) m!.set(k, { node: c, path: p });
        if (c.type !== "instance") walk(c.id, p);
      }
    };
    walk(rootId, []);
    cache.set(rootId, m);
    return m;
  };
  const componentOf = (n: Node) => (n.type === "instance" && n.component ? n.component.componentId : undefined);

  /** Vollständiger Pfad gültig? (jede Stufe ein direktes Kind, Instanzen öffnen ihre Komponente) */
  const fullValid = (compId: NodeId, path: string[], swaps: Map<string, NodeId>): boolean => {
    let at: NodeId | undefined = compId;
    for (let i = 0; i < path.length; i++) {
      const c: Node | undefined = (children.get(at!) ?? []).find((x) => keyOf(x) === path[i]);
      if (!c) return false;
      if (i === path.length - 1) return true;
      at = c.type === "instance" ? swaps.get(path.slice(0, i + 1).join("/")) ?? componentOf(c) : c.id;
      if (!at) return false;
    }
    return false;
  };

  /**
   * Ketten- oder Mischpfad übersetzen: jeder Schlüssel wird im Teilbaum der vorigen Stufe gesucht (ohne in
   * Instanzen hineinzugehen); eine Instanz öffnet ihre Komponente – getauscht per Override oder Eigenschaft.
   */
  const convert = (inst: Node, path: string[], chainSwaps: Map<string, NodeId>, chainProps: Map<string, Record<string, unknown>>): string[] | undefined => {
    let at: NodeId = inst.component!.componentId;
    let props = componentPropValues(doc, at, inst.component!.props);
    const out: string[] = [];
    for (let i = 0; i < path.length; i++) {
      const hit = indexOf(at).get(path[i]!);
      if (!hit) return undefined;
      out.push(...hit.path);
      if (i === path.length - 1) return out;
      const n = hit.node;
      if (n.type !== "instance") { at = n.id; continue; }
      const prefix = path.slice(0, i + 1).join("/");
      const byProp = n.propRefs?.swap !== undefined ? props.get(n.propRefs.swap) : undefined;
      const next = chainSwaps.get(prefix) ?? (typeof byProp === "string" && doc.nodes[byProp] ? byProp : undefined) ?? componentOf(n);
      if (!next || !doc.nodes[next]) return undefined;
      at = next;
      props = componentPropValues(doc, at, { ...n.component?.props, ...(chainProps.get(prefix) as Record<string, string | boolean> | undefined) });
    }
    return undefined;
  };

  let changed = 0;
  const nodes: MoqliDocument["nodes"] = {};
  for (const [id, n] of Object.entries(doc.nodes)) {
    nodes[id] = n;
    const compId = n.type === "instance" ? n.component?.componentId : undefined;
    if (!compId || !doc.nodes[compId]) continue;
    const lists = [n.component!.overrides, n.derived?.instance ?? []];
    if (!lists.some((l) => l.length)) continue;
    // Instanztausch: unter dem ursprünglichen (Ketten-)Pfad und nach Übersetzung unter dem vollen Pfad
    const chainSwaps = new Map<string, NodeId>();
    const chainProps = new Map<string, Record<string, unknown>>();
    for (const o of n.component!.overrides) {
      if (o.props.swapComponentId && doc.nodes[o.props.swapComponentId]) chainSwaps.set(o.path.join("/"), o.props.swapComponentId);
      if (o.props.componentProps) chainProps.set(o.path.join("/"), { ...chainProps.get(o.path.join("/")), ...o.props.componentProps });
    }
    const fullSwaps = new Map<string, NodeId>();
    for (const o of n.component!.overrides) {
      if (!o.props.swapComponentId) continue;
      const p = fullValid(compId, o.path, fullSwaps) ? o.path : convert(n, o.path, chainSwaps, chainProps);
      if (p) fullSwaps.set(p.join("/"), o.props.swapComponentId);
    }
    let touched = false;
    const fix = (list: InstanceOverride[]) => list.map((o) => {
      if (!o.path.length || fullValid(compId, o.path, fullSwaps)) return o;
      const p = convert(n, o.path, chainSwaps, chainProps);
      if (!p || p.join("/") === o.path.join("/")) return o;
      touched = true;
      changed++;
      return { ...o, path: p };
    });
    const overrides = fix(n.component!.overrides);
    const instance = n.derived?.instance ? fix(n.derived.instance) : undefined;
    if (touched) nodes[id] = { ...n, component: { ...n.component!, overrides }, ...(instance ? { derived: { ...n.derived, instance } } : {}) };
  }
  return { doc: changed ? { ...doc, nodes } : doc, changed };
}
