/**
 * Prototyp in Instanzen (Welle 18, Designset-Agent): Interaktionen an Ebenen in Instanzen als Override der äußersten
 * Instanz (wie Figmas Reactions an Instanz-Kindknoten), ihre Herkunft (eigen, vom Master geerbt, überschrieben) und der
 * Verdrahtungsstand einer Datei (wer führt wohin, Sackgassen, Unerreichbares, widersprüchliche Ziele, Kopie-Verdacht).
 *
 * Semantik wie im Player (apps/web/src/prototype.ts): Eine Ebene in einer Instanz hat die Interaktionen ihrer Ebene in
 * der Hauptkomponente, solange die Instanz sie nicht überschreibt; ein Override ersetzt die Liste vollständig (leer =
 * keine). Instanzen selbst haben ihre eigenen Interaktionen und dazu die der Komponente für andere Auslöser.
 */
import type { InstanceOverride, MoqliDocument, Node, NodeId, PrototypeAction, PrototypeInteraction, PrototypeTrigger } from "./index.ts";
import { buildChildIndex } from "./index.ts";
import { resolveTree, type ResolvedNode } from "./resolve.ts";
import { overridesAt, setOverride, splitAddress } from "./overrides.ts";

/** own: an der Ebene selbst; inherited: von der Hauptkomponente; override: in dieser Instanz überschrieben */
export type InteractionOrigin = "own" | "inherited" | "override";

export interface EffectiveInteraction { interaction: PrototypeInteraction; origin: InteractionOrigin }

/** Prototyp-Override einer Ebene in einer Instanz (undefined = keiner, die Ebene folgt dem Master) */
export function instanceInteractionOverride(doc: MoqliDocument, address: string): PrototypeInteraction[] | undefined {
  const sp = splitAddress(address);
  const inst = sp ? doc.nodes[sp.instanceId] : undefined;
  if (!sp || !inst?.component) return undefined;
  return overridesAt(inst.component.overrides, sp.path).prototype?.interactions;
}

/**
 * Wirksame Interaktionen eines aufgelösten Knotens (wie der Player sie ausführt), je mit Herkunft. Ebenen in Instanzen:
 * `override`, wenn die äußerste Instanz sie überschreibt, sonst `inherited`. Instanzen erben dazu die Interaktionen
 * ihrer Komponente für Auslöser ohne eigene.
 */
export function effectiveInteractions(doc: MoqliDocument, r: { node: Node; address: string }): EffectiveInteraction[] {
  const own = r.node.prototype?.interactions ?? [];
  const inInstance = r.address.includes(";");
  const origin: InteractionOrigin = !inInstance ? "own" : instanceInteractionOverride(doc, r.address) ? "override" : "inherited";
  const out: EffectiveInteraction[] = own.map((interaction) => ({ interaction, origin }));
  if (r.node.type === "instance" && r.node.component) {
    for (const i of doc.nodes[r.node.component.componentId]?.prototype?.interactions ?? []) {
      if (!own.some((o) => o.trigger === i.trigger)) out.push({ interaction: i, origin: "inherited" });
    }
  }
  return out;
}

/**
 * Prototyp-Override an einer Ebene in einer Instanz setzen: Liste = ersetzt die geerbten Interaktionen (leer = keine),
 * null = Override entfernen (die Ebene erbt wieder vom Master). Ergebnis: neue Overrides der äußersten Instanz oder
 * eine Fehlermeldung.
 */
export function setInstanceInteractions(doc: MoqliDocument, address: string, interactions: PrototypeInteraction[] | null): { instanceId: NodeId; overrides: InstanceOverride[] } | string {
  const sp = splitAddress(address);
  if (!sp) return `${address} ist keine Ebene in einer Instanz („Instanz;Pfad“)`;
  const inst = doc.nodes[sp.instanceId];
  if (!inst) return `Instanz ${sp.instanceId} nicht gefunden`;
  if (inst.type !== "instance" || !inst.component) return `${inst.name} ist keine Instanz`;
  return { instanceId: inst.id, overrides: setOverride(inst.component.overrides, sp.path, { prototype: interactions ? { interactions } : undefined }) };
}

/** Navigationsziele einer Aktionsliste (auch in Wenn/Sonst-Zweigen und je Größenklasse) */
export function actionTargets(actions: PrototypeAction[], out: { kind: "navigate" | "overlay" | "swap-overlay"; target: NodeId; conditional: boolean }[] = [], conditional = false) {
  for (const a of actions) {
    if ((a.type === "navigate" || a.type === "overlay" || a.type === "swap-overlay") && a.target) {
      out.push({ kind: a.type, target: a.target, conditional });
      for (const t of Object.values(a.adaptive ?? {})) if (t && t !== a.target) out.push({ kind: a.type, target: t, conditional });
    }
    for (const b of a.branches ?? []) actionTargets(b.actions, out, true);
  }
  return out;
}

const hasBack = (actions: PrototypeAction[]): boolean => actions.some((a) => a.type === "back" || a.type === "close" || (a.branches ?? []).some((b) => hasBack(b.actions)));

/** Eine Ebene mit wirksamen Interaktionen in einem Bildschirm */
export interface ProtoLayer {
  address: string;
  node: Node;
  /** Namen vom Bildschirm bis zur Ebene (ohne Seite) */
  names: string[];
  /** oberster Rahmen (Bildschirm) */
  screen: NodeId;
  hidden: boolean;
  interactions: EffectiveInteraction[];
}

/**
 * Alle Ebenen mit wirksamen Interaktionen unter einem Knoten (aufgelöst, auch in Instanzen und ausgeblendete), in
 * Zeichenreihenfolge. `limit` begrenzt die Anzahl.
 */
export function prototypeLayers(doc: MoqliDocument, rootId: NodeId, opts: { children?: Map<NodeId, Node[]>; limit?: number } = {}): ProtoLayer[] {
  const children = opts.children ?? buildChildIndex(doc);
  const tree = resolveTree(doc, rootId, { children, includeHidden: true });
  const out: ProtoLayer[] = [];
  const limit = opts.limit ?? Infinity;
  const walk = (r: ResolvedNode, names: string[], hidden: boolean) => {
    if (out.length >= limit) return;
    const nm = [...names, r.node.name];
    const h = hidden || !r.node.visible;
    const list = effectiveInteractions(doc, r);
    if (list.length) out.push({ address: r.address, node: r.node, names: nm, screen: rootId, hidden: h, interactions: list });
    for (const c of r.children) walk(c, nm, h);
  };
  if (tree) walk(tree, [], false);
  return out;
}

/** Bildschirme einer Seite wie im Player: Rahmen, Komponenten und Instanzen direkt darunter oder in Abschnitten */
export function prototypeScreens(doc: MoqliDocument, pageId: NodeId, children: Map<NodeId, Node[]> = buildChildIndex(doc)): Node[] {
  const out: Node[] = [];
  const walk = (id: NodeId) => {
    for (const n of children.get(id) ?? []) {
      if (n.type === "section") walk(n.id);
      else if (n.type === "frame" || n.type === "component" || n.type === "instance") out.push(n);
    }
  };
  walk(pageId);
  return out;
}

export interface GraphEdge {
  from: NodeId; to: NodeId; kind: "navigate" | "overlay" | "swap-overlay"; trigger: PrototypeTrigger;
  /** Adresse und Namenspfad (ab dem Bildschirm) der auslösenden Ebene */
  via: string; viaPath: string; origin: InteractionOrigin; conditional: boolean;
}

export interface PrototypeGraph {
  pages: { id: NodeId; name: string }[];
  screens: {
    id: NodeId; name: string; page: NodeId; flow?: string; hidden?: boolean;
    out: GraphEdge[]; in: NodeId[];
    /** hat Zurück bzw. Overlay schließen */
    back: boolean;
  }[];
  /** verdrahtete Bildschirme (Ziel einer Verbindung oder Ablauf-Start) ohne ausgehende Navigation und ohne Zurück */
  deadEnds: NodeId[];
  /** oberste Frames ganz ohne Verbindung (kein Ein-, kein Ausgang, kein Start) – Doku, Komponenten, noch nicht verdrahtete Screens */
  isolated: NodeId[];
  /** von keinem Startpunkt erreichbar (null: keine Startpunkte) */
  unreachable: NodeId[] | null;
  /**
   * dieselbe Stelle (Namenspfad ab dem Bildschirm, in Instanzen zusätzlich der Override-Pfad `layer` – gleichnamige
   * Kacheln bleiben getrennt – und Auslöser) führt in verschiedenen Bildschirmen zu verschiedenen Zielen
   */
  conflicts: { viaPath: string; layer?: string; trigger: PrototypeTrigger; targets: { to: NodeId; screens: NodeId[] }[] }[];
  /** Bildschirme mit identischen eigenen bzw. überschriebenen Verbindungen (Kopie-Verdacht) */
  duplicates: { screens: NodeId[]; edges: number }[];
  /** Hebel „Navigation am Master“: Interaktionen in Komponenten gegenüber Overrides je Instanz */
  leverage: {
    /** Ebenen in Komponenten mit Navigation (wirken in jeder Instanz) */
    masterLayers: number;
    /** Verbindungen in den Bildschirmen, die vom Master kommen */
    inheritedEdges: number;
    /** Verbindungen aus Prototyp-Overrides in Instanzen */
    overrideEdges: number;
    /** Verbindungen an eigenen Ebenen (außerhalb von Instanzen) */
    ownEdges: number;
    /** Overrides je Master-Ebene: viele Overrides mit einem einzigen Ziel lassen sich an den Master verlegen */
    byMasterLayer: { masterLayer: NodeId; name: string; overrides: number; targets: number; movable: boolean }[];
  };
}

/** Verdrahtungsstand der Bildschirme auf den Seiten `pageIds` (Ziele auch auf anderen Seiten) */
export function prototypeGraph(doc: MoqliDocument, pageIds: NodeId[], children: Map<NodeId, Node[]> = buildChildIndex(doc)): PrototypeGraph {
  const pages = pageIds.map((id) => doc.nodes[id]).filter((p): p is Node => p?.type === "page");
  const screens: PrototypeGraph["screens"] = [];
  const byMaster = new Map<NodeId, { name: string; overrides: number; targets: Set<NodeId> }>();
  let inheritedEdges = 0, overrideEdges = 0, ownEdges = 0;
  for (const page of pages) {
    for (const s of prototypeScreens(doc, page.id, children)) {
      const out: GraphEdge[] = [];
      let back = false;
      const seen = new Set<string>();
      for (const l of prototypeLayers(doc, s.id, { children })) {
        if (l.hidden) continue;
        const viaPath = l.names.slice(1).join(" > ");
        for (const { interaction, origin } of l.interactions) {
          if (hasBack(interaction.actions)) back = true;
          for (const t of actionTargets(interaction.actions)) {
            if (t.target === s.id) continue;
            const key = `${l.address}|${interaction.trigger}|${t.kind}|${t.target}`;
            if (seen.has(key)) continue;
            seen.add(key);
            out.push({ from: s.id, to: t.target, kind: t.kind, trigger: interaction.trigger, via: l.address, viaPath, origin, conditional: t.conditional });
            if (origin === "inherited") inheritedEdges++; else if (origin === "override") overrideEdges++; else ownEdges++;
            if (origin === "override") {
              const m = byMaster.get(l.node.id) ?? { name: l.node.name, overrides: 0, targets: new Set<NodeId>() };
              m.overrides++;
              m.targets.add(t.target);
              byMaster.set(l.node.id, m);
            }
          }
        }
      }
      screens.push({ id: s.id, name: s.name, page: page.id, ...(s.prototype?.start ? { flow: s.prototype.start.name } : {}), ...(!s.visible ? { hidden: true } : {}), out, in: [], back });
    }
  }
  const byId = new Map(screens.map((s) => [s.id, s]));
  for (const s of screens) for (const e of s.out) { const t = byId.get(e.to); if (t && !t.in.includes(s.id)) t.in.push(s.id); }
  const wired = (s: PrototypeGraph["screens"][number]) => s.out.length > 0 || s.in.length > 0 || !!s.flow || s.back;
  const deadEnds = screens.filter((s) => (s.in.length || s.flow) && !s.out.length && !s.back && !s.hidden).map((s) => s.id);
  const isolated = screens.filter((s) => !wired(s) && !s.hidden).map((s) => s.id);
  // erreichbar ab den Startpunkten (Ziele auf anderen Seiten zählen mit, wenn sie im Umfang liegen)
  const starts = screens.filter((s) => s.flow);
  let unreachable: NodeId[] | null = null;
  if (starts.length) {
    const reached = new Set<NodeId>(starts.map((s) => s.id));
    const queue = [...reached];
    while (queue.length) {
      const id = queue.shift()!;
      for (const e of byId.get(id)?.out ?? []) if (!reached.has(e.to)) { reached.add(e.to); queue.push(e.to); }
    }
    unreachable = screens.filter((s) => !reached.has(s.id) && !s.hidden && wired(s)).map((s) => s.id);
  }
  // widersprüchliche Ziele: gleiche Stelle und Auslöser, verschiedene Ziele
  const layerKey = (e: GraphEdge) => (e.via.includes(";") ? e.via.slice(e.via.indexOf(";") + 1) : "");
  const spots = new Map<string, { viaPath: string; layer: string; trigger: PrototypeTrigger; targets: Map<NodeId, Set<NodeId>> }>();
  for (const s of screens) for (const e of s.out) {
    if (e.conditional) continue;
    const k = `${e.viaPath}|${layerKey(e)}|${e.trigger}|${e.kind}`;
    const spot = spots.get(k) ?? { viaPath: e.viaPath, layer: layerKey(e), trigger: e.trigger, targets: new Map() };
    const set = spot.targets.get(e.to) ?? new Set<NodeId>();
    set.add(s.id);
    spot.targets.set(e.to, set);
    spots.set(k, spot);
  }
  const conflicts = [...spots.values()].filter((x) => x.targets.size > 1)
    .map((x) => ({ viaPath: x.viaPath, ...(x.layer ? { layer: x.layer } : {}), trigger: x.trigger, targets: [...x.targets].map(([to, ss]) => ({ to, screens: [...ss] })) }));
  // Kopie-Verdacht: gleiche eigene bzw. überschriebene Verbindungen (geerbte vom Master sind gewollt gleich)
  const sigs = new Map<string, { screens: NodeId[]; edges: number }>();
  for (const s of screens) {
    const own = s.out.filter((e) => e.origin !== "inherited").map((e) => `${e.viaPath}|${layerKey(e)}|${e.trigger}|${e.kind}|${e.to}`).sort();
    if (!own.length) continue;
    const k = own.join("\n");
    const g = sigs.get(k) ?? { screens: [], edges: own.length };
    g.screens.push(s.id);
    sigs.set(k, g);
  }
  const duplicates = [...sigs.values()].filter((g) => g.screens.length > 1);
  // Ebenen in Komponenten mit Navigation
  let masterLayers = 0;
  const inComponent = (n: Node) => { for (let c: Node | undefined = n; c; c = c.parentId ? doc.nodes[c.parentId] : undefined) if (c.type === "component" || c.type === "component-set") return true; return false; };
  for (const n of Object.values(doc.nodes)) if (n.prototype?.interactions?.some((i) => actionTargets(i.actions).length) && inComponent(n)) masterLayers++;
  return {
    pages: pages.map((p) => ({ id: p.id, name: p.name })),
    screens, deadEnds, isolated, unreachable, conflicts, duplicates,
    leverage: {
      masterLayers, inheritedEdges, overrideEdges, ownEdges,
      byMasterLayer: [...byMaster].map(([id, m]) => ({ masterLayer: id, name: m.name, overrides: m.overrides, targets: m.targets.size, movable: m.overrides > 1 && m.targets.size === 1 }))
        .sort((a, b) => b.overrides - a.overrides),
    },
  };
}
