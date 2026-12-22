/**
 * Auto Layout innerhalb von Instanzen: Ändert sich der Inhalt einer Instanz (Text-Override, Eigenschaft, Tausch,
 * Größenverhalten), legt Figma die Ebenen der Instanz neu – ein Button wächst mit seiner Beschriftung. Die Ebenen
 * der Komponente sind in der Instanz keine echten Knoten; ihre neuen Lagen und Größen werden abgeleitete Werte
 * der Instanz (`derived.instance`), die Größe der Instanz selbst ein gewöhnliches Feld.
 */
import type { MoqliDocument, Node, NodeId } from "./index.ts";
import { buildChildIndex } from "./index.ts";
import { reflow, inFlow } from "./layout.ts";
import { materializeTree } from "./materialize.ts";
import { constrain } from "./constraints.ts";
import { overridesAt, setOverride } from "./overrides.ts";
import { followComponent } from "./components.ts";

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Änderungen, die die Instanz neu legen (leer, wenn alles passt) */
export function layoutInstance(doc: MoqliDocument, instanceId: NodeId, children?: Map<NodeId, Node[]>): Record<NodeId, Partial<Node>> {
  const inst = doc.nodes[instanceId];
  if (inst?.type !== "instance" || !inst.component) return {};
  const index = children ?? buildChildIndex(doc);
  const nodes = materializeTree(doc, instanceId, { children: index });
  const root = nodes[instanceId];
  if (!root) return {};
  // Achsen, die der echte Elternknoten vorgibt (Füllen, Strecken), bleiben fest
  const parent = inst.parentId ? doc.nodes[inst.parentId] : undefined;
  if (root.autoLayout && parent?.autoLayout && inFlow(inst, parent)) {
    const pMain = parent.autoLayout.direction === "horizontal" ? "x" : "y";
    const forced = { x: false, y: false };
    if ((inst.layoutChild?.grow ?? 0) > 0 && parent.autoLayout.primarySizing === "fixed") forced[pMain] = true;
    if (inst.layoutChild?.alignSelf === "stretch") forced[pMain === "x" ? "y" : "x"] = true;
    const own = root.autoLayout.direction === "horizontal" ? "x" : "y";
    root.autoLayout = {
      ...root.autoLayout,
      ...(forced[own] ? { primarySizing: "fixed" as const } : {}),
      ...(forced[own === "x" ? "y" : "x"] ? { counterSizing: "fixed" as const } : {}),
    };
  }
  root.parentId = null;
  // Mindest-/Höchstmaße gelten wie an der Komponente, solange die Instanz keine eigenen hat
  const comp = doc.nodes[inst.component.componentId];
  if (!root.sizeLimits && comp?.sizeLimits) root.sizeLimits = comp.sizeLimits;
  const work = { ...doc, nodes } as MoqliDocument;
  const frames = Object.values(nodes).filter((n) => n.autoLayout || n.grid).map((n) => n.id);
  if (!frames.length) return {};
  const changes = reflow(work, frames, buildChildIndex(work));
  anchorAbsolute(doc, inst, index, nodes, changes);

  const out: Record<NodeId, Partial<Node>> = {};
  let derived = inst.derived?.instance;
  for (const [id, c] of Object.entries(changes)) {
    const at = id.indexOf(";");
    if (at < 0) {
      if (!doc.nodes[id]) continue;
      // Wurzel: nur die Größe; echte Slot-Inhalte wie sonst
      const patch: Partial<Node> = id === instanceId ? (c.size ? { size: c.size } : {}) : c;
      if (Object.keys(patch).length) out[id] = { ...out[id], ...patch };
      continue;
    }
    if (id.slice(0, at) !== instanceId) continue;
    const path = id.slice(at + 1).split("/");
    const cur = overridesAt(derived, path);
    const next = { ...(c.transform ? { transform: c.transform } : {}), ...(c.size ? { size: c.size } : {}) };
    if (Object.entries(next).every(([k, v]) => same((cur as Record<string, unknown>)[k], v))) continue;
    derived = setOverride(derived, path, next);
  }
  if (derived !== inst.derived?.instance) out[instanceId] = { ...out[instanceId], derived: { ...inst.derived, instance: derived } };
  return out;
}

/**
 * Kinder außerhalb des Flusses (absolut bzw. in Rahmen ohne Auto Layout) aus der Geometrie der Komponente neu
 * verankern: Ausgangspunkt sind die Größen ohne abgeleitete Werte der Instanz, Ziel die neu gelegten. So hängt die
 * Lage nicht davon ab, welche (womöglich veralteten) Werte die Instanz schon trägt.
 */
function anchorAbsolute(doc: MoqliDocument, inst: Node, index: Map<NodeId, Node[]>, nodes: Record<NodeId, Node>, changes: Record<NodeId, Partial<Node>>) {
  const { instance: _i, ...rest } = inst.derived ?? {};
  const bare: Node = { ...inst, derived: Object.keys(rest).length ? rest : undefined };
  // nur die Wurzel abgewandelt: nicht die ganze Knotentabelle kopieren (bei großen Dateien je Instanz zig Millisekunden)
  const base = materializeTree(doc, inst.id, { children: index, root: bare });
  // Ausgangsgröße der Instanz ist die ihrer Komponente
  const comp = inst.component ? doc.nodes[inst.component.componentId] : undefined;
  if (!comp || !base[inst.id]) return;
  base[inst.id] = { ...base[inst.id]!, size: comp.size };
  const baseDoc = { ...doc, nodes: base } as MoqliDocument;
  const baseIndex = buildChildIndex(baseDoc);
  const final = (id: NodeId): Node | undefined => (nodes[id] ? { ...nodes[id]!, ...changes[id] } : undefined);
  // von außen nach innen: äußere Verankerung zuerst, innere Rahmen rechnen dann mit ihrer neuen Größe
  const depth = (id: NodeId) => id.split("/").length + (id.includes(";") ? 1 : 0);
  const ids = Object.keys(base).sort((a, b) => depth(a) - depth(b));
  for (const id of ids) {
    const b = base[id]!, f = final(id);
    if (!f || b.type === "text" || b.type === "group") continue;
    const kids = baseIndex.get(id) ?? [];
    const loose = kids.filter((k) => !inFlow(k, b) && k.constraints && (k.constraints.horizontal !== "start" || k.constraints.vertical !== "start"));
    if (!loose.length) continue;
    // nur die eigenen Kinder: constrain liefert auch tiefere Ebenen gestreckter Rahmen, die kommen hier selbst dran
    const c = constrain({ ...baseDoc, nodes: { ...base, [id]: { ...b, type: "frame" } } } as MoqliDocument, id, b.size, f.size, baseIndex);
    for (const k of loose) {
      const p = c.updated[k.id];
      const cur = final(k.id);
      if (!cur) continue;
      const target = { transform: [...(p?.transform ?? k.transform)] as Node["transform"], size: { ...(p?.size ?? k.size) } };
      // Größe in der Instanz überschrieben, Lage nicht (z. B. breiterer Dialog in einer Überlagerung): mittig bzw. am Ende
      // verankerte Ebenen bleiben dort, statt an der linken bzw. oberen Kante der Komponente zu hängen
      const at = k.id.indexOf(";");
      const path = at >= 0 ? k.id.slice(at + 1).split("/") : undefined;
      const own = path ? overridesAt(inst.component?.overrides, path) : undefined;
      const orig = path ? doc.nodes[path[path.length - 1]!] : undefined;
      if (orig && own?.size && !own.transform && !p?.size) {
        for (const [axis, t] of [["x", 4], ["y", 5]] as const) {
          const con = axis === "x" ? k.constraints!.horizontal : k.constraints!.vertical;
          const dd = orig.size[axis] - k.size[axis];
          if (Math.abs(dd) < 0.01) continue;
          if (con === "center") target.transform[t] += dd / 2;
          else if (con === "end") target.transform[t] += dd;
        }
      }
      // Achsen ohne Strecken/Skalieren: eine neu berechnete eigene Größe (Auto-Layout „Hug“, z. B. ein Dialog, der mit
      // seinem getauschten Inhalt wächst) bleibt; die Lage folgt der Verankerung (Mitte bzw. Ende) mit dieser Größe
      for (const [axis, t] of [["x", 4], ["y", 5]] as const) {
        const con = axis === "x" ? k.constraints!.horizontal : k.constraints!.vertical;
        if (!changes[k.id]?.size || con === "stretch" || con === "scale" || Math.abs(cur.size[axis] - k.size[axis]) < 0.01) continue;
        const dd = k.size[axis] - cur.size[axis];
        if (con === "center") target.transform[t] += dd / 2;
        else if (con === "end") target.transform[t] += dd;
        target.size[axis] = cur.size[axis];
      }
      const patch: Partial<Node> = {};
      if (!same(cur.transform, target.transform)) patch.transform = target.transform;
      if (!same(cur.size, target.size)) patch.size = target.size;
      if (Object.keys(patch).length) changes[k.id] = { ...changes[k.id], ...patch };
    }
  }
}

/**
 * Instanz von Hand skaliert (Griffe, B/H, gestreckt im Elternrahmen): Die Ebenen der Komponente folgen ihren
 * Constraints, gerechnet vom bisherigen Stand der Instanz – samt der aus Figma übernommenen Lagen – zur neuen Größe,
 * wie bei einem Rahmen. Auto Layout darin legt danach layoutInstance. Liefert die Felder der Instanz (abgeleitete
 * Lagen), neue Pfade und die Adressen der Texte, die neu gesetzt werden müssen.
 */
export function resizeInstance(doc: MoqliDocument, instanceId: NodeId, to: { x: number; y: number }, children?: Map<NodeId, Node[]>): { patch: Partial<Node>; paths: Record<string, string>; texts: string[] } {
  const none = { patch: {}, paths: {}, texts: [] };
  const inst = doc.nodes[instanceId];
  if (inst?.type !== "instance" || !inst.component) return none;
  const nodes = materializeTree(doc, instanceId, { children: children ?? buildChildIndex(doc) });
  const root = nodes[instanceId];
  if (!root) return none;
  root.parentId = null;
  const work = { ...doc, nodes } as MoqliDocument;
  const c = constrain(work, instanceId, inst.size, to, buildChildIndex(work));
  let derived = inst.derived?.instance;
  const prefix = `${instanceId};`;
  for (const [id, p] of Object.entries(c.updated)) {
    if (!id.startsWith(prefix)) continue;
    // Vektornetze sind in Instanzen nicht überschreibbar: sie wachsen über ihre (mitskalierte) abgeleitete Geometrie
    const next: Pick<Partial<Node>, "transform" | "size" | "derived"> = {};
    if (p.transform) next.transform = p.transform;
    if (p.size) next.size = p.size;
    if ("derived" in p) next.derived = p.derived;
    if (Object.keys(next).length) derived = setOverride(derived, id.slice(prefix.length).split("/"), next);
  }
  return {
    patch: derived !== inst.derived?.instance ? { derived: { ...inst.derived, instance: derived } } : {},
    paths: c.paths,
    texts: c.texts.filter((t) => t.startsWith(prefix)),
  };
}

/** Instanzen je Komponente (IDs) – Index für followChangedComponents */
export function instanceIndex(doc: MoqliDocument): Map<NodeId, NodeId[]> {
  const out = new Map<NodeId, NodeId[]>();
  for (const n of Object.values(doc.nodes)) {
    if (n.type !== "instance" || !n.component) continue;
    let l = out.get(n.component.componentId);
    if (!l) out.set(n.component.componentId, (l = []));
    l.push(n.id);
  }
  return out;
}

export interface FollowOptions {
  /** Instanzen je Komponente im Stand `after` (sonst einmal über alle Knoten ermittelt), z. B. instanceIndexOfYDoc */
  instances?: Map<NodeId, NodeId[]>;
  /** Kinderindex von `after` (sonst neu aufgebaut), z. B. childIndexOfYDoc */
  children?: Map<NodeId, Node[]>;
}

/** Erste Komponente oberhalb eines Knotens (die Komponente, in der eine Instanz steckt) */
function hostComponent(doc: MoqliDocument, id: NodeId): NodeId | undefined {
  let p = doc.nodes[id]?.parentId;
  for (let i = 0; p && i < 1000; i++) {
    const n = doc.nodes[p];
    if (!n || n.type === "page" || n.type === "document") return undefined;
    if (n.type === "component") return n.id;
    p = n.parentId;
  }
  return undefined;
}

/**
 * Kinderindex mit geänderten Knoten: Listen, in denen ein geänderter Knoten steckt, zeigen dessen neuen Stand
 * (ohne die ganze Knotentabelle zu kopieren). Eltern und Position ändern sich beim Nachziehen nicht.
 */
function patchedIndex(base: Map<NodeId, Node[]>, patched: Map<NodeId, Node>): Map<NodeId, Node[]> {
  const out = new Map<NodeId, Node[]>();
  return new Proxy(base, {
    get(t, k) {
      if (k === "get") return (id: NodeId) => {
        const hit = out.get(id);
        if (hit) return hit;
        const l = t.get(id);
        if (!l || !patched.size || !l.some((n) => patched.has(n.id))) return l;
        const next = l.map((n) => patched.get(n.id) ?? n);
        out.set(id, next);
        return next;
      };
      const v = Reflect.get(t, k, t);
      return typeof v === "function" ? v.bind(t) : v;
    },
  });
}

/**
 * Komponenten wurden ersetzt (z. B. neue Bibliotheksversion übernommen): Instanzen folgen bei allen Wurzelfeldern,
 * die sie nicht selbst verändert haben, und werden neu gelegt – wie im Editor nach einer Änderung der Komponente.
 * `before` ist der Stand vor, `after` der nach der Änderung.
 *
 * Verschachtelt: Steckt eine betroffene Instanz in einer anderen Komponente (Knopf im Kartenkopf), hat sich auch
 * diese Komponente geändert – ihre Instanzen werden danach ebenfalls nachgezogen und neu gelegt (wie im Editor, der
 * Änderungen im Teilbaum einer Komponente an deren Instanzen weitergibt). Instanzen findet ein Index (`opts`), die
 * Knotentabelle wird nicht kopiert; `after` wird nur gezielt gelesen (geeignet für lazyDocumentOfYDoc).
 */
export function followChangedComponents(before: MoqliDocument, after: MoqliDocument, componentIds: Iterable<NodeId>, opts: FollowOptions = {}): Record<NodeId, Partial<Node>> {
  const ids = new Set(componentIds);
  const out: Record<NodeId, Partial<Node>> = {};
  if (!ids.size) return out;
  const index = opts.instances ?? instanceIndex(after);
  // geänderte Knoten über `after` gelegt (ohne Kopie der Knotentabelle)
  const patched = new Map<NodeId, Node>();
  const nodes = new Proxy(after.nodes, { get: (t, k) => (typeof k === "string" ? (patched.get(k) ?? t[k]) : Reflect.get(t, k)) });
  const work: MoqliDocument = { ...after, nodes };
  let base: Map<NodeId, Node[]> | undefined;
  const done = new Set<NodeId>(), seen = new Set<NodeId>();
  let level = [...ids];
  while (level.length) {
    const insts: Node[] = [];
    const next: NodeId[] = [];
    for (const cid of level) {
      if (done.has(cid)) continue;
      done.add(cid);
      for (const iid of index.get(cid) ?? []) {
        const inst = nodes[iid];
        if (seen.has(iid) || inst?.type !== "instance" || inst.component?.componentId !== cid) continue;
        seen.add(iid);
        insts.push(inst);
        const host = hostComponent(work, iid);
        if (host && !done.has(host)) next.push(host);
      }
    }
    if (!insts.length) break;
    for (const inst of insts) {
      const cid = inst.component!.componentId;
      const old = before.nodes[cid], comp = after.nodes[cid];
      if (!old || !comp || old === comp) continue;
      const p = followComponent(inst, old, comp);
      if (Object.keys(p).length) { out[inst.id] = { ...out[inst.id], ...p }; patched.set(inst.id, { ...inst, ...p }); }
    }
    base ??= opts.children ?? buildChildIndex(after);
    const children = patchedIndex(base, patched);
    for (const inst of insts) for (const [k, c] of Object.entries(layoutInstance(work, inst.id, children))) out[k] = { ...out[k], ...c };
    // nächste Ebene sieht die neu gelegten Instanzen
    for (const [k, c] of Object.entries(out)) { const n = after.nodes[k]; if (n) patched.set(k, { ...n, ...c }); }
    level = next;
  }
  return out;
}
