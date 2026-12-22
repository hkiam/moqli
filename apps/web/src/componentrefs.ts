/**
 * Wer verweist auf welche Komponente (docs/19, „Stand Einzeländerungen auf großen Seiten“)?
 *
 * Bisher galt jede Änderung in einer Komponente als „betrifft alles“: Die Szene der Seite wurde ganz neu aufgezeichnet
 * (Bibliotheksseite mit 21.000 Ebenen ≈ 1–2,5 s je Umbenennen, mit Software-WebGL zusätzlich Minuten fürs Neurastern
 * aller Frames), und das Auto Layout suchte die Instanzen der Komponente in allen Knoten der Datei. Hier steht einmal
 * je Dokumentstand ein Verweisindex (Komponente → Instanzen bzw. Komponenten, deren Eigenschaft sie als Standard
 * tauscht); er wird über Stände hinweg wiederverwendet, solange sich keine Instanz und keine Eigenschaftsdefinition
 * ändert (`derivedValue`). Daraus ergeben sich die obersten Frames einer Seite, die eine Änderung wirklich betrifft.
 */
import { derivedValue, type MoqliDocument, type Node, type NodeId } from "@moqli/model";

/** Komponente → Knoten, die sie darstellen (Instanzen; Komponenten mit Tausch-Eigenschaft, deren Standard sie ist) */
export type ComponentRefs = Map<NodeId, Set<NodeId>>;

/** Art einer Eigenschaft der Hauptkomponente (bei Varianten auch des Sets); `undefined`, wenn unbekannt */
function propType(doc: MoqliDocument, componentId: NodeId, propId: string): string | undefined {
  const main = doc.nodes[componentId];
  const def = main?.componentProps?.find((d) => d.id === propId)
    ?? (main?.parentId ? doc.nodes[main.parentId]?.componentProps?.find((d) => d.id === propId) : undefined);
  return def?.type;
}

/**
 * Komponenten, auf die ein Knoten verweist (Hauptkomponente, getauschte Komponenten, Tausch-Standards). Mit `doc`
 * entfallen Werte von Eigenschaften, die laut Definition an der Hauptkomponente (bzw. ihrem Set) Text sind: sonst
 * machte jeder getippte Buchstabe in einer Text-Eigenschaft den Index ungültig (Review-Korrekturen Darstellung). Ist
 * die Definition unbekannt (Hauptkomponente nicht geladen, Eigenschaften verschachtelter Instanzen), zählt der Wert
 * vorsichtshalber – ein Text-Wert im Index stört nicht, er trifft keine Komponente.
 */
export function referencedComponents(n: Node | undefined, doc?: MoqliDocument): NodeId[] {
  if (!n) return [];
  const out: NodeId[] = [];
  const c = n.component;
  const swapValue = (v: unknown, prop?: string): v is string => {
    if (typeof v !== "string" || !v) return false;
    const t = doc && prop && c ? propType(doc, c.componentId, prop) : undefined;
    return t !== "text" && t !== "boolean";
  };
  if (c) {
    out.push(c.componentId);
    for (const [k, v] of Object.entries(c.props ?? {})) if (swapValue(v, k)) out.push(v);
    for (const o of c.overrides) {
      if (o.props.swapComponentId) out.push(o.props.swapComponentId);
      // Eigenschaften verschachtelter Instanzen: Definition nicht ohne Weiteres bekannt, zählen also
      for (const v of Object.values(o.props.componentProps ?? {})) if (swapValue(v)) out.push(v);
    }
  }
  for (const d of n.componentProps ?? []) if (d.type === "instance-swap" && typeof d.default === "string") out.push(d.default);
  return out;
}

const refsCache = new WeakMap<MoqliDocument, ComponentRefs>();
const sameRefs = (a: Node | undefined, b: Node | undefined, doc: MoqliDocument) => {
  if (a === b) return true;
  // nur Verweise zählen; Feldänderungen ohne Verweise (Name, Füllung …) lassen den Index stehen
  if (!a?.component && !b?.component && !a?.componentProps && !b?.componentProps) return true;
  if (!a || !b) return false;
  if (a.component === b.component && a.componentProps === b.componentProps) return true;
  return referencedComponents(a, doc).join("\n") === referencedComponents(b, doc).join("\n");
};

/** Verweisindex eines Dokumentstands (gemerkt; neu gerechnet nur nach Änderungen an Verweisen) */
export function componentRefs(doc: MoqliDocument): ComponentRefs {
  return derivedValue(refsCache, doc, (d) => {
    const refs: ComponentRefs = new Map();
    for (const n of Object.values(d.nodes)) {
      if (!n.component && !n.componentProps) continue;
      for (const id of referencedComponents(n, d)) {
        let s = refs.get(id);
        if (!s) refs.set(id, (s = new Set()));
        s.add(n.id);
      }
    }
    return refs;
  }, { relevant: (a, b) => !sameRefs(a, b, doc) });
}

/** Felder, deren Änderung an einer Komponente ihre Instanzen nicht anders aussehen lässt */
const UNSEEN_IN_INSTANCES = new Set<string>(["name", "locked", "docs", "deprecated", "pluginData", "prototype"]);

/** Hat sich an `a` → `b` nur etwas geändert, das Instanzen nicht zeigen (z. B. der Name)? */
export function onlyUnseenChange(a: Node | undefined, b: Node | undefined): boolean {
  if (!a || !b || a.type !== b.type || a.parentId !== b.parentId || a.position !== b.position) return false;
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const x = (a as unknown as Record<string, unknown>)[k], y = (b as unknown as Record<string, unknown>)[k];
    if (x === y || UNSEEN_IN_INSTANCES.has(k)) continue;
    if (JSON.stringify(x) !== JSON.stringify(y)) return false;
  }
  return true;
}

/**
 * Oberste Knoten der Seite `pageId`, deren Darstellung von den Komponenten `components` abhängt: Knoten, die sie
 * darstellen (Instanzen, Tausch-Standards), und – weil eine Komponente mit einer solchen Instanz selbst anders aussieht –
 * rekursiv deren umgebende Komponenten (bei einem Set in `components`: alle seine Varianten). `stand` liefert die Knoten
 * (vorher bzw. nachher), `refs` den Verweisindex desselben Stands; „all“, sobald `stop` einen Knoten auf dem Weg meldet
 * (z. B. die Quelle einer Musterfüllung).
 */
export function topsUsingComponents(stand: MoqliDocument, refs: ComponentRefs, components: Iterable<NodeId>, pageId: string, opts: { children?: Map<NodeId, Node[]> | undefined; stop?: (id: NodeId) => boolean; path?: Set<NodeId> } = {}): Set<NodeId> | "all" {
  const { children, stop, path } = opts;
  const tops = new Set<NodeId>();
  const seen = new Set<NodeId>();
  const queue = [...components];
  const addComponent = (id: NodeId) => { if (!seen.has(id)) queue.push(id); };
  while (queue.length) {
    const cid = queue.pop()!;
    if (seen.has(cid)) continue;
    seen.add(cid);
    const c = stand.nodes[cid];
    // Set: Eigenschaften gelten für alle Varianten
    if (c?.type === "component-set") for (const v of children?.get(cid) ?? Object.values(stand.nodes).filter((n) => n.parentId === cid)) addComponent(v.id);
    for (const r of refs.get(cid) ?? []) {
      // nach oben: oberster Knoten auf dieser Seite, umgebende Komponenten und Sets
      let cur = stand.nodes[r];
      for (let i = 0; cur && i < 10_000; i++) {
        if (stop?.(cur.id)) return "all";
        // `path`: alle Knoten auf dem Weg (Teilbilder großer Frames, Strang AL)
        if (path && cur.type !== "page") path.add(cur.id);
        if (cur.type === "component") addComponent(cur.id);
        if (cur.parentId === pageId) { tops.add(cur.id); break; }
        if (cur.type === "page" || !cur.parentId) break;
        cur = stand.nodes[cur.parentId];
      }
    }
  }
  return tops;
}

/** Instanzen (und andere Verweise) der Komponenten `components` – über den Index statt über alle Knoten der Datei */
export function instancesOf(doc: MoqliDocument, components: Iterable<NodeId>): Node[] {
  const refs = componentRefs(doc);
  const out: Node[] = [];
  const seen = new Set<NodeId>();
  for (const c of components) for (const id of refs.get(c) ?? []) {
    const n = doc.nodes[id];
    if (n && !seen.has(id)) { seen.add(id); out.push(n); }
  }
  return out;
}
