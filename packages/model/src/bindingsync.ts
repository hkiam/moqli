/**
 * Gebundene Werte an die aktuellen Variablen angleichen – ohne Browser (docs/19, Strang Q). Moqli speichert an
 * Variablen gebundene Werte aufgelöst am Knoten (Farben, Zahlen, Sichtbarkeit, Übergänge, Texte samt Glyphen);
 * gezeichnet wird mit diesen Werten (nur andere Modes werden beim Zeichnen aufgelöst). Ändert sich eine Variable,
 * zieht der Editor die Werte der geladenen Ebenen nach (`syncBoundNow` im Viewer). Beim seitenweisen Bearbeiten
 * großer Dateien rechnet der Server mit dieser Funktion denselben Abgleich für die übrigen Seiten:
 *
 * - Farben, Zahlen, Sichtbarkeit, Übergänge und Overrides in Instanzen – dieselben Modellfunktionen wie im Browser,
 * - Texte mit gebundener Schrift bzw. Größe neu setzen (`layoutText`, Server-Schriften), ebenso Texte in Instanzen,
 *   deren Glyphen davon stammen,
 * - Auto Layout der betroffenen Ebenen nachziehen (`reflow`).
 *
 * `only` begrenzt auf Knoten, die geschrieben werden dürfen (z. B. die nicht geladenen Seiten); gerechnet wird gegen
 * das ganze Dokument (Komponenten anderer Seiten, Tabellen). `vars` begrenzt auf Bindungen an betroffene Variablen
 * (`affectedFilter`, Strang Y); ohne `vars` werden alle gebundenen Werte abgeglichen (ausdrücklicher Abgleich).
 */
import type { MoqliDocument, Node, NodeId } from "./index.ts";
import { buildChildIndex } from "./index.ts";
import { colorBindingChanges, defaultModes } from "./variables.ts";
import { numberBindingChanges } from "./bindings.ts";
import { booleanBindingChanges, hasOverrideBindings, instanceTextAddresses, overrideBindingChanges, overrideBindingPatch, responsivePatch } from "./responsive.ts";
import { transitionBindingChanges } from "./motionvars.ts";
import { reflow } from "./layout.ts";
import { resolveTree } from "./resolve.ts";
import { overridesAt, setOverride, splitAddress } from "./overrides.ts";
import type { TextLayouter } from "./ops.ts";
import { nodeVariableRefs, type VariableFilter } from "./affectedvars.ts";

export interface BindingSync {
  /** Änderungen je Knoten (zusammengeführt, inklusive Text-Layout und Auto Layout) */
  updated: Record<NodeId, Partial<Node>>;
  /** neue Glyphenpfade der neu gesetzten Texte */
  paths: Record<string, string>;
  /** neu gesetzte Texte (Ebenen und Texte in Instanzen) */
  texts: number;
}

const merge = (into: Record<NodeId, Partial<Node>>, from: Record<NodeId, Partial<Node>>, only: (id: NodeId) => boolean) => {
  for (const [id, p] of Object.entries(from)) if (only(id)) into[id] = { ...into[id], ...p };
};

const withPatches = (doc: MoqliDocument, patches: Record<NodeId, Partial<Node>>): MoqliDocument => {
  if (!Object.keys(patches).length) return doc;
  const nodes = { ...doc.nodes };
  for (const [id, p] of Object.entries(patches)) if (nodes[id]) nodes[id] = { ...nodes[id]!, ...p };
  return { ...doc, nodes };
};

/** Abgleich der gebundenen Werte (siehe Dateikopf); ohne `layoutText` bleiben Glyphen von Texten unverändert */
export function bindingSyncChanges(doc: MoqliDocument, opts: { only?: (id: NodeId) => boolean; layoutText?: TextLayouter; vars?: VariableFilter } = {}): BindingSync {
  const only = opts.only ?? (() => true);
  const vars = opts.vars;
  const updated: Record<NodeId, Partial<Node>> = {};
  merge(updated, colorBindingChanges(doc, vars), only);
  merge(updated, numberBindingChanges(doc, undefined, vars), only);
  merge(updated, booleanBindingChanges(doc, undefined, vars), only);
  merge(updated, transitionBindingChanges(doc, vars), only);
  // Overrides auf dem Stand nach den übrigen Werten prüfen (beide schreiben `component`)
  let cur = withPatches(doc, updated);
  let children = buildChildIndex(cur);
  const ov = overrideBindingChanges(cur, defaultModes(cur), children, vars);
  merge(updated, ov.nodes, only);
  cur = withPatches(doc, updated);

  const paths: Record<string, string> = {};
  let texts = 0;
  const lay = opts.layoutText;
  // Texte mit gebundener Schrift bzw. Textgröße neu setzen
  const textIds = new Set<NodeId>();
  if (lay) {
    const modes = defaultModes(cur);
    for (const n of Object.values(cur.nodes)) {
      if (!n.text || !only(n.id)) continue;
      const rp = n.bindings ? responsivePatch(cur, n, modes, vars) : undefined;
      const touched = updated[n.id]?.text !== undefined;
      if (!touched && !rp?.text) continue;
      const next: Node = { ...n, ...(rp?.text ? rp.patch : {}) };
      const r = lay(next);
      if (!r) continue;
      Object.assign(paths, r.paths);
      updated[n.id] = { ...updated[n.id], text: next.text, size: r.size, derived: { ...n.derived, text: r.derived } };
      textIds.add(n.id);
      texts++;
    }
    cur = withPatches(doc, updated);
    children = buildChildIndex(cur);
    // Texte in Instanzen: Glyphen als abgeleitete Werte der Instanz
    const addresses = new Set(ov.texts);
    for (const a of instanceTextAddresses(cur, textIds, children)) addresses.add(a);
    const byInst = new Map<NodeId, Set<string>>();
    for (const a of addresses) { const sp = splitAddress(a); if (sp && only(sp.instanceId)) { const s = byInst.get(sp.instanceId) ?? new Set(); s.add(a); byInst.set(sp.instanceId, s); } }
    for (const [instId, want] of byInst) {
      const inst = cur.nodes[instId];
      if (!inst?.component) continue;
      let list = inst.derived?.instance;
      const stack = [resolveTree(cur, instId, { includeHidden: true, children })];
      while (stack.length) {
        const r = stack.pop();
        if (!r) continue;
        if (want.has(r.address) && r.node.text) {
          const t = lay(r.node);
          const sp = splitAddress(r.address);
          if (t && sp) {
            Object.assign(paths, t.paths);
            list = setOverride(list, sp.path, { derived: { ...(overridesAt(list, sp.path).derived ?? {}), text: t.derived! }, size: t.size });
            texts++;
          }
        }
        stack.push(...r.children);
      }
      if (list !== inst.derived?.instance) updated[instId] = { ...updated[instId], derived: { ...(updated[instId]?.derived ?? inst.derived), instance: list } };
    }
    cur = withPatches(doc, updated);
  }
  // Auto Layout der geänderten Ebenen und ihrer Eltern
  if (Object.keys(updated).length) merge(updated, reflow(cur, Object.keys(updated), buildChildIndex(cur)), only);
  return { updated, paths, texts };
}

/** Ändert `patch` am Knoten wirklich etwas? (Rundungen wie Deckkraft in Prozent zählen nicht) */
const changes = (n: Node, patch: Partial<Node> | undefined): boolean =>
  !!patch && Object.entries(patch).some(([k, v]) => JSON.stringify(v) !== JSON.stringify((n as unknown as Record<string, unknown>)[k]));

/**
 * Gebundene Werte eines Knotens, die nicht zum aktuellen Wert ihrer Variable passen (Standard-Modes) – Altbestand, den
 * Moqli seit Strang Y nicht mehr still mitrepariert (Prüfregel `stale-binding`, „Gebundene Werte abgleichen“). Liefert
 * die Variablen dieser Bindungen. Geprüft werden Zahlen (auch Text), Schrift, Sichtbarkeit, Farben und Effekte (auch
 * Farben in Overrides), Übergänge und – an Instanzen – Zahlen- und Sichtbarkeitsbindungen in Overrides (Strang AC; dafür
 * wird die Komponente aufgelöst, `children` = Kindindex des Dokuments, fehlt = bei Bedarf gebildet).
 */
export function staleBindingVariables(doc: MoqliDocument, n: Node, modes = defaultModes(doc), children?: () => Map<NodeId, Node[]>): string[] {
  const refs = [...new Set(nodeVariableRefs(n))];
  if (!refs.length) return [];
  const one: MoqliDocument = { ...doc, nodes: { [n.id]: n } };
  const withOverrides = hasOverrideBindings(n);
  const kids = withOverrides ? (children ?? (() => buildChildIndex(doc))) : undefined;
  let built: Map<NodeId, Node[]> | undefined;
  const stale = (vars?: VariableFilter) => changes(n, responsivePatch(doc, n, modes, vars)?.patch)
    || changes(n, colorBindingChanges(one, vars)[n.id]) || changes(n, transitionBindingChanges(one, vars)[n.id])
    || (!!kids && !!overrideBindingPatch(doc, n, modes, built ??= kids(), vars));
  if (!stale()) return [];
  return refs.filter((v) => stale((id) => id === v));
}

/**
 * Patch, der die gebundenen Werte eines Knotens abgleicht (ohne Textsatz – Texte setzt der Aufrufer neu), auch
 * Override-Bindungen an Instanzen
 */
export function syncBindingPatch(doc: MoqliDocument, n: Node, modes = defaultModes(doc), children?: () => Map<NodeId, Node[]>): Partial<Node> | undefined {
  const one: MoqliDocument = { ...doc, nodes: { [n.id]: n } };
  const patch: Partial<Node> = { ...responsivePatch(doc, n, modes)?.patch, ...colorBindingChanges(one)[n.id], ...transitionBindingChanges(one)[n.id] };
  if (hasOverrideBindings(n)) {
    // Overrides auf dem Stand nach den übrigen Werten (Farben in Overrides schreiben ebenfalls `component`)
    const cur = { ...n, ...patch };
    const ov = overrideBindingPatch(doc, cur, modes, (children ?? (() => buildChildIndex(doc)))());
    if (ov) Object.assign(patch, ov.patch);
  }
  return changes(n, patch) ? patch : undefined;
}
