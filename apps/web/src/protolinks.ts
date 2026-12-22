/**
 * Prototyp-Verbindungen auf der Fläche (Welle 12.2) – reine Logik ohne DOM: Pfeile aus den Interaktionen sammeln,
 * Geometrie des Bogens (Zeichnen und Treffer), Verbindung umhängen oder löschen, Startfähnchen der Abläufe.
 */
import type { MoqliDocument, Node, NodeId, PrototypeAction, PrototypeInfo, PrototypeInteraction } from "@moqli/model";

export interface Rect { x: number; y: number; w: number; h: number }
interface Pt { x: number; y: number }

/**
 * Lage einer Aktion im Prototyp eines Knotens: Interaktion und Pfad der Aktion – oberste Ebene `[i]`, in Wenn/Sonst-Zweigen
 * `[i, zweig, k, …]`. `node` ist die Adresse: Knoten-ID oder bei Ebenen in Instanzen „Instanz;Pfad“ (Prototyp-Override).
 */
export interface LinkRef { node: NodeId; interaction: number; path: number[] }

export type LinkKind = "navigate" | "overlay" | "swap-overlay";
export interface CollectedLink { from: string; to: string; kind: LinkKind; ref: LinkRef }

const LINKING = new Set(["navigate", "overlay", "swap-overlay"]);

export const sameRef = (a: LinkRef | undefined, b: LinkRef | undefined) =>
  !!a && !!b && a.node === b.node && a.interaction === b.interaction && a.path.length === b.path.length && a.path.every((x, i) => x === b.path[i]);

/**
 * Verbindungen der Seite: Navigieren und Overlays zu obersten Frames, auch in Wenn/Sonst-Zweigen. `ref.node` ist die
 * Adresse der Quelle – bei Ebenen in Instanzen wird Umhängen und Löschen zum Prototyp-Override dieser Instanz.
 */
export function collectLinks(hits: { address: string; node: Node }[], tops: Set<string>): CollectedLink[] {
  const out: CollectedLink[] = [];
  for (const h of hits) {
    const list = h.node.prototype?.interactions ?? [];
    list.forEach((it, i) => {
      const walk = (actions: PrototypeAction[], prefix: number[]) => actions.forEach((a, k) => {
        const path = [...prefix, k];
        if (LINKING.has(a.type) && a.target && tops.has(a.target)) out.push({ from: h.address, to: a.target, kind: a.type as LinkKind, ref: { node: h.address, interaction: i, path } });
        (a.branches ?? []).forEach((b, bi) => walk(b.actions, [...path, bi]));
      });
      walk(it.actions, []);
    });
  }
  return out;
}

/** Aktion an einem Pfad (siehe LinkRef) */
export function actionAt(actions: PrototypeAction[], path: number[]): PrototypeAction | undefined {
  const [k, b, ...rest] = path;
  const a = k === undefined ? undefined : actions[k];
  if (!a || b === undefined) return a;
  const branch = a.branches?.[b];
  return branch ? actionAt(branch.actions, rest) : undefined;
}

/** Aktion an einem Pfad ersetzen (undefined = entfernen); unbekannter Pfad: Liste unverändert */
export function updateActionAt(actions: PrototypeAction[], path: number[], f: (a: PrototypeAction) => PrototypeAction | undefined): PrototypeAction[] {
  const [k, b, ...rest] = path;
  if (k === undefined || !actions[k]) return actions;
  if (b === undefined) {
    const next = f(actions[k]);
    return next ? actions.map((x, i) => (i === k ? next : x)) : actions.filter((_, i) => i !== k);
  }
  const a = actions[k];
  const branch = a.branches?.[b];
  if (!branch) return actions;
  const inner = updateActionAt(branch.actions, rest, f);
  if (inner === branch.actions) return actions;
  return actions.map((x, i) => (i === k ? { ...a, branches: a.branches!.map((y, j) => (j === b ? { ...y, actions: inner } : y)) } : x));
}

const withInteractions = (proto: PrototypeInfo, interactions: PrototypeInteraction[]): PrototypeInfo | undefined => {
  const next: PrototypeInfo = { ...proto, interactions };
  if (!interactions.length) delete next.interactions;
  return Object.keys(next).length ? next : undefined;
};

/** Ziel einer Verbindung ändern (Endpunkt umhängen); undefined, wenn der Pfad nicht passt */
export function retargetLink(proto: PrototypeInfo | undefined, ref: LinkRef, to: NodeId): PrototypeInfo | undefined {
  const it = proto?.interactions?.[ref.interaction];
  if (!proto || !it || !actionAt(it.actions, ref.path)) return undefined;
  const actions = updateActionAt(it.actions, ref.path, (a) => {
    const { adaptive: _adaptive, ...rest } = a;
    // ein anderes Ziel: die Frames je Breite galten dem alten
    return { ...(a.target === to ? a : rest), target: to };
  });
  return { ...proto, interactions: proto.interactions!.map((x, i) => (i === ref.interaction ? { ...x, actions } : x)) };
}

/**
 * Verbindung löschen (Entf oder Loslassen im Leeren, wie in Figma): die Aktion fällt weg; bleibt die Interaktion ohne
 * Aktion, fällt sie mit. Ergebnis ist der neue Prototyp des Knotens (undefined = leer); `false`, wenn der Pfad nicht passt.
 */
export function removeLink(proto: PrototypeInfo | undefined, ref: LinkRef): PrototypeInfo | undefined | false {
  const it = proto?.interactions?.[ref.interaction];
  if (!proto || !it || !actionAt(it.actions, ref.path)) return false;
  const actions = updateActionAt(it.actions, ref.path, () => undefined);
  const list = actions.length ? proto.interactions!.map((x, i) => (i === ref.interaction ? { ...x, actions } : x)) : proto.interactions!.filter((_, i) => i !== ref.interaction);
  return withInteractions(proto, list);
}

/** Element einer Liste an eine andere Stelle schieben (Aktionen umsortieren); `to` ist der Index im Ergebnis */
export function moveItem<T>(list: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || from >= list.length) return list;
  const next = [...list];
  const [x] = next.splice(from, 1);
  next.splice(Math.max(0, Math.min(next.length, to)), 0, x!);
  return next;
}

// ---------- Geometrie (Bildschirmkoordinaten) ----------

export interface Curve { p0: Pt; c0: Pt; c1: Pt; p1: Pt; /** Ziel liegt rechts der Quelle */ right: boolean }

/** Bogen von der Quelle zum Ziel: rechts bzw. links aus der Mitte heraus, am Ziel oben in die Seitenkante */
export function linkCurve(a: Rect, b: Rect): Curve {
  const right = b.x + b.w / 2 >= a.x + a.w / 2;
  const p0 = { x: right ? a.x + a.w : a.x, y: a.y + a.h / 2 };
  const p1 = { x: right ? b.x : b.x + b.w, y: b.y + Math.min(b.h / 2, Math.max(12, Math.min(40, b.h * 0.1))) };
  const dx = Math.max(40, Math.abs(p1.x - p0.x) / 2) * (right ? 1 : -1);
  return { p0, c0: { x: p0.x + dx, y: p0.y }, c1: { x: p1.x - dx, y: p1.y }, p1, right };
}

export function curvePoint(c: Curve, t: number): Pt {
  const u = 1 - t;
  const a = u * u * u, b = 3 * u * u * t, d = 3 * u * t * t, e = t * t * t;
  return { x: a * c.p0.x + b * c.c0.x + d * c.c1.x + e * c.p1.x, y: a * c.p0.y + b * c.c0.y + d * c.c1.y + e * c.p1.y };
}

/** Abstand eines Punkts zum Bogen (abgetastet) */
export function curveDistance(c: Curve, x: number, y: number, steps = 32): number {
  let best = Infinity;
  let prev = c.p0;
  for (let i = 1; i <= steps; i++) {
    const p = curvePoint(c, i / steps);
    best = Math.min(best, segDist(prev, p, x, y));
    prev = p;
  }
  return best;
}

function segDist(a: Pt, b: Pt, x: number, y: number): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / l)) : 0;
  return Math.hypot(a.x + t * dx - x, a.y + t * dy - y);
}

/** Was liegt am Punkt: Endpunkt (Pfeilspitze) einer Verbindung oder der Bogen – der nächste innerhalb der Toleranz */
export function pickLink<T extends { curve: Curve }>(links: T[], x: number, y: number, tol = 6): { link: T; end: boolean } | undefined {
  let best: { link: T; end: boolean; d: number } | undefined;
  for (const l of links) {
    const de = Math.hypot(l.curve.p1.x - x, l.curve.p1.y - y);
    if (de <= tol + 3 && (!best || de < best.d || !best.end)) { best = { link: l, end: true, d: de }; continue; }
    if (best?.end) continue;
    const d = curveDistance(l.curve, x, y);
    if (d <= tol && (!best || d < best.d)) best = { link: l, end: false, d };
  }
  return best && { link: best.link, end: best.end };
}

// ---------- Startfähnchen ----------

/** Fähnchen eines Ablaufs über dem Namen des Bildschirms (Bildschirmkoordinaten): Höhe 18, Breite nach Name */
export function flagRect(frame: Rect, name: string): Rect {
  const w = Math.min(Math.max(frame.w, 60), 26 + Math.min(name.length, 28) * 6.4);
  return { x: frame.x, y: frame.y - 42, w, h: 18 };
}

export const inRect = (r: Rect, x: number, y: number) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;

/**
 * Startpunkt eines Ablaufs auf einen anderen Bildschirm ziehen: das Ziel übernimmt Name und Beschreibung; hatte es selbst
 * einen Startpunkt, tauschen beide. Ergebnis: Änderungen je Knoten (ein Schritt), undefined = nichts zu tun.
 */
export function moveFlowStart(doc: MoqliDocument, from: NodeId, to: NodeId): Record<NodeId, Partial<Node>> | undefined {
  const a = doc.nodes[from], b = doc.nodes[to];
  const start = a?.prototype?.start;
  if (!a || !b || !start || from === to) return undefined;
  const put = (n: Node, s: PrototypeInfo["start"]): Partial<Node> => {
    const next: PrototypeInfo = { ...(n.prototype ?? {}), ...(s ? { start: s } : {}) };
    if (!s) delete next.start;
    return { prototype: Object.keys(next).length ? next : undefined };
  };
  return { [from]: put(a, b.prototype?.start), [to]: put(b, start) };
}

/** Name für einen neuen Ablauf: „Ablauf 1“, „Ablauf 2“ … (erste freie Nummer) */
export function nextFlowName(names: string[]): string {
  const used = new Set(names.map((n) => n.trim().toLowerCase()));
  for (let i = 1; ; i++) if (!used.has(`ablauf ${i}`)) return `Ablauf ${i}`;
}
