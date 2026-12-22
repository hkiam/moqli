/**
 * Fingerabdrücke und Änderungsdiff zwischen Versionen einer Datei.
 *
 * Je Knoten werden kurze Hashes für fünf Aspekte gespeichert. Figma-Knoten-IDs bleiben über
 * Speicherstände stabil, deshalb lässt sich zuverlässig sagen, was hinzukam, wegfiel oder sich änderte –
 * und in welcher Hinsicht. Das ist die Grundlage für `get_changes` und „geändert seit Bereit“.
 */
import { createHash } from "node:crypto";
import type { MoqliDocument, Node } from "@moqli/model";

/** prototype: Interaktionen (auch Prototyp-Overrides in Instanzen), Ablauf-Start, Overlay-Einstellungen, Scrollen (ab Fingerabdruck Version 2) */
export type Aspect = "geometry" | "style" | "text" | "structure" | "component" | "prototype";
const ASPECTS: Aspect[] = ["geometry", "style", "text", "structure", "component", "prototype"];
/** Aspekt unterscheidet sich (fehlt er in einem älteren Fingerabdruck, gilt er als unverändert) */
const differs = (a: NodePrint, b: NodePrint, k: Aspect) => a.h[k] !== undefined && b.h[k] !== undefined && a.h[k] !== b.h[k];

export interface NodePrint {
  /** Name, Typ, Eltern, Seite, oberster Frame, nächste Komponente */
  n: string; t: Node["type"]; p: string | null; pg: string | null; top: string | null; c: string | null;
  /** Instanz von Komponente */
  i?: string;
  /** `prototype` fehlt in Fingerabdrücken der Version 1 */
  h: Record<Exclude<Aspect, "prototype">, string> & { prototype?: string };
}

export interface Digest {
  /** 2: mit Aspekt `prototype` */
  version: 1 | 2;
  nodes: Record<string, NodePrint>;
  variables: Record<string, { name: string; h: string }>;
}

const hash = (v: unknown) => createHash("sha1").update(JSON.stringify(v ?? null)).digest("base64url").slice(0, 12);
/** Hash „kein Prototyp“ (neue bzw. entfernte Ebenen ohne Interaktionen zählen nicht als Prototyp-Änderung) */
const NO_PROTO = hash([null, []]);

export function computeDigest(doc: MoqliDocument): Digest {
  const nodes: Record<string, NodePrint> = {};
  const info = new Map<string, { pg: string | null; top: string | null; c: string | null }>();
  const walk = (id: string): { pg: string | null; top: string | null; c: string | null } => {
    const known = info.get(id);
    if (known) return known;
    const n = doc.nodes[id];
    let r: { pg: string | null; top: string | null; c: string | null } = { pg: null, top: null, c: null };
    if (n) {
      if (n.type === "page") r = { pg: n.id, top: null, c: null };
      else if (n.type === "document") r = { pg: null, top: null, c: null };
      else {
        const up = n.parentId ? walk(n.parentId) : r;
        const parent = n.parentId ? doc.nodes[n.parentId] : undefined;
        r = {
          pg: up.pg,
          top: parent?.type === "page" ? n.id : up.top,
          c: n.type === "component" || n.type === "component-set" ? n.id : up.c,
        };
      }
    }
    info.set(id, r);
    return r;
  };
  const geom = (n: Node) => (n.derived?.fillGeometry ?? []).map((g) => doc.paths[g.pathId]);
  for (const n of Object.values(doc.nodes)) {
    const w = walk(n.id);
    nodes[n.id] = {
      n: n.name, t: n.type, p: n.parentId, pg: w.pg, top: w.top, c: w.c,
      ...(n.component ? { i: n.component.componentId } : {}),
      h: {
        geometry: hash([n.transform, n.size, n.cornerRadius, n.autoLayout, n.layoutChild, geom(n)]),
        style: hash([n.fills, n.stroke?.paints, n.stroke && { ...n.stroke, paints: undefined }, n.effects, n.opacity, n.blendMode, n.visible, n.clipsContent, n.isMask, n.background]),
        text: hash(n.text),
        structure: hash([n.name, n.parentId, n.position]),
        // Prototyp-Overrides zählen zum Aspekt prototype (ohne sie bleibt der Hash wie in Version 1)
        component: hash(n.component?.overrides.some((o) => o.props.prototype) ? { ...n.component, overrides: n.component.overrides.flatMap((o) => { if (!o.props.prototype) return [o]; const { prototype: _p, ...props } = o.props; return Object.keys(props).length ? [{ ...o, props }] : []; }) } : n.component),
        prototype: hash([n.prototype ?? null, (n.component?.overrides ?? []).filter((o) => o.props.prototype).map((o) => [o.path, o.props.prototype])]),
      },
    };
  }
  const variables: Digest["variables"] = {};
  for (const v of Object.values(doc.variables)) variables[v.id] = { name: v.name, h: hash([v.type, v.valuesByMode, v.codeSyntax, v.description]) };
  return { version: 2, nodes, variables };
}

export interface FrameChange {
  id: string; name: string; pageId: string | null; pageName: string | null; type: Node["type"];
  status: "added" | "removed" | "changed";
  added: number; removed: number; changed: number;
  aspects: Aspect[];
  /** Beispiele geänderter Ebenen (höchstens 20) */
  nodes: { id: string; name: string; type: Node["type"]; change: "added" | "removed" | "changed"; aspects?: Aspect[] }[];
}

export interface ChangeSet {
  from: number; to: number;
  summary: { frames: number; components: number; variables: number; nodesAdded: number; nodesRemoved: number; nodesChanged: number; /** Ebenen mit geänderten Klickpfaden */ prototype: number };
  /**
   * Ebenen mit geänderten Klickpfaden (Interaktionen, auch Prototyp-Overrides an Instanzen, Ablauf-Start, Overlay-Einstellungen,
   * Scrollen) bzw. neue/entfernte Ebenen mit Prototyp; höchstens 50. Nur zwischen Fingerabdrücken der Version 2.
   */
  prototype: { id: string; name: string; type: Node["type"]; change: "added" | "removed" | "changed"; frame: string | null }[];
  /** Oberste Frames mit Änderungen darin */
  frames: FrameChange[];
  /** Komponenten, deren Inhalt sich geändert hat (wirkt auf alle Instanzen) */
  components: { id: string; name: string; status: "added" | "removed" | "changed"; aspects: Aspect[]; usedInFrames: string[] }[];
  /** Frames, die sich nur über geänderte Komponenten mit ändern */
  indirect: { id: string; name: string; viaComponents: string[] }[];
  variables: { id: string; name: string; status: "added" | "removed" | "changed" }[];
}

/** Alle geänderten Knoten-IDs (direkt) – für „geändert seit“. */
export function changedNodeIds(a: Digest, b: Digest): Map<string, "added" | "removed" | "changed"> {
  const out = new Map<string, "added" | "removed" | "changed">();
  for (const [id, p] of Object.entries(b.nodes)) {
    const q = a.nodes[id];
    if (!q) out.set(id, "added");
    else if (ASPECTS.some((k) => differs(q, p, k))) out.set(id, "changed");
  }
  for (const id of Object.keys(a.nodes)) if (!b.nodes[id]) out.set(id, "removed");
  return out;
}

export function diffDigests(a: Digest, b: Digest, from: number, to: number): ChangeSet {
  const changed = changedNodeIds(a, b);
  const print = (id: string) => b.nodes[id] ?? a.nodes[id]!;
  const frames = new Map<string, FrameChange>();
  const comps = new Map<string, ChangeSet["components"][number]>();
  let nodesAdded = 0, nodesRemoved = 0, nodesChanged = 0;
  const prototype: ChangeSet["prototype"] = [];
  let prototypeCount = 0;

  for (const [id, kind] of changed) {
    const p = print(id);
    if (p.t === "page" || p.t === "document") continue;
    const aspects = kind === "changed" ? ASPECTS.filter((k) => differs(a.nodes[id]!, b.nodes[id]!, k)) : [];
    if (aspects.includes("prototype") || (kind !== "changed" && (b.nodes[id] ?? a.nodes[id])!.h.prototype !== undefined && (b.nodes[id] ?? a.nodes[id])!.h.prototype !== NO_PROTO)) {
      if (prototype.length < 50) prototype.push({ id, name: p.n, type: p.t, change: kind, frame: p.top });
      prototypeCount++;
    }
    // Reine Umsortierung bei Geschwistern (position) zählt, aber nur als Struktur
    if (kind === "added") nodesAdded++; else if (kind === "removed") nodesRemoved++; else nodesChanged++;

    const topId = p.top ?? id;
    const top = print(topId);
    let f = frames.get(topId);
    if (!f) {
      const topKind = changed.get(topId);
      const pg = top.pg ? print(top.pg) : undefined;
      f = { id: topId, name: top.n, pageId: top.pg, pageName: pg?.n ?? null, type: top.t, status: topKind === "added" || topKind === "removed" ? topKind : "changed", added: 0, removed: 0, changed: 0, aspects: [], nodes: [] };
      frames.set(topId, f);
    }
    f[kind]++;
    for (const k of aspects) if (!f.aspects.includes(k)) f.aspects.push(k);
    if (f.nodes.length < 20) f.nodes.push({ id, name: p.n, type: p.t, change: kind, ...(aspects.length ? { aspects } : {}) });

    if (p.c) {
      const cp = print(p.c);
      let c = comps.get(p.c);
      if (!c) {
        const ck = changed.get(p.c);
        c = { id: p.c, name: cp.n, status: ck === "added" || ck === "removed" ? ck : "changed", aspects: [], usedInFrames: [] };
        comps.set(p.c, c);
      }
      for (const k of aspects) if (!c.aspects.includes(k)) c.aspects.push(k);
    }
  }

  // Instanzen geänderter Komponenten (bei Varianten: die Variante) → Frames, die sich indirekt ändern
  const indirect = new Map<string, Set<string>>();
  for (const p of Object.values(b.nodes)) {
    if (!p.i) continue;
    const c = comps.get(p.i);
    if (!c || !p.top) continue;
    if (!c.usedInFrames.includes(p.top)) c.usedInFrames.push(p.top);
    if (!frames.has(p.top) && p.top !== c.id) {
      const s = indirect.get(p.top) ?? new Set<string>();
      s.add(c.name);
      indirect.set(p.top, s);
    }
  }

  const variables: ChangeSet["variables"] = [];
  for (const [id, v] of Object.entries(b.variables)) {
    const old = a.variables[id];
    if (!old) variables.push({ id, name: v.name, status: "added" });
    else if (old.h !== v.h || old.name !== v.name) variables.push({ id, name: v.name, status: "changed" });
  }
  for (const [id, v] of Object.entries(a.variables)) if (!b.variables[id]) variables.push({ id, name: v.name, status: "removed" });

  const frameList = [...frames.values()].sort((x, y) => (x.pageName ?? "").localeCompare(y.pageName ?? "") || x.name.localeCompare(y.name));
  return {
    from, to,
    summary: { frames: frameList.length, components: comps.size, variables: variables.length, nodesAdded, nodesRemoved, nodesChanged, prototype: prototypeCount },
    frames: frameList,
    prototype,
    components: [...comps.values()],
    indirect: [...indirect].map(([id, via]) => ({ id, name: b.nodes[id]?.n ?? id, viaComponents: [...via] })),
    variables,
  };
}

/** Hat sich der Knoten (oder etwas darin, oder eine benutzte Komponente) zwischen a und b geändert? */
export function nodeChanged(a: Digest, b: Digest, nodeId: string, changed = changedNodeIds(a, b)): boolean {
  if (!changed.size) return false;
  if (changed.has(nodeId)) return true;
  const comps = new Set<string>();
  for (const id of changed.keys()) { const p = b.nodes[id] ?? a.nodes[id]; if (p?.c) comps.add(p.c); }
  // Nachfahren von nodeId durchsuchen: für jeden geänderten Knoten die Elternkette prüfen
  const inside = (id: string, d: Digest) => {
    for (let cur: string | null | undefined = id, i = 0; cur && i < 200; cur = d.nodes[cur]?.p, i++) if (cur === nodeId) return true;
    return false;
  };
  for (const id of changed.keys()) if (inside(id, b) || inside(id, a)) return true;
  // benutzte Komponenten
  for (const [id, p] of Object.entries(b.nodes)) if (p.i && comps.has(p.i) && inside(id, b)) return true;
  return false;
}
