/**
 * Zeitleiste (Welle 16.2) – reine Logik ohne React: Zeitachse, Auswahl von Keyframes über mehrere Ebenen,
 * Verschieben, Löschen, Kopieren/Einfügen, Keyframe am Abspielkopf setzen. Alle Funktionen liefern Patches
 * (`{ [nodeId]: { motion } }`), die der Editor als genau einen Rückgängig-Schritt schreibt.
 *
 * Zeiten auf der Zeitleiste zählen ab dem Auslösen der Animation: ein Keyframe liegt bei `delay + t` (ms).
 */
import {
  applyMotion, effectiveKeyframes, motionBase, motionCycle, motionNodes, moveKeyframes, pasteKeyframes, removeKeyframes, sampleAnimation, setKeyframe,
  type KeyframeRef, type MoqliDocument, type MotionKeyframe, type MotionProp, type MotionValue, type Node, type NodeId, type NodeMotion,
} from "@moqli/model";

/** Keyframe auf der Zeitleiste: Ebene, Eigenschaft, Index in der Spur */
export interface TimelineRef { nodeId: NodeId; prop: MotionProp; index: number }
export type MotionPatch = Record<NodeId, { motion: NodeMotion | undefined }>;

export const sameRef = (a: TimelineRef, b: TimelineRef) => a.nodeId === b.nodeId && a.prop === b.prop && a.index === b.index;

/** Zeit lesbar: „0,35 s“ bzw. „1,2 s“ */
export function formatMs(ms: number): string {
  const s = Math.max(0, ms) / 1000;
  return `${s.toFixed(2).replace(".", ",")} s`;
}

/** Länge der Zeitleiste: späteste Ende (Verzögerung + Durchlauf) der Ebenen, mindestens 1 s, auf halbe Sekunden aufgerundet */
export function timelineEnd(doc: MoqliDocument, ids: NodeId[]): number {
  let end = 0;
  for (const id of ids) {
    const m = doc.nodes[id]?.motion;
    if (m) end = Math.max(end, (m.delay ?? 0) + motionCycle(doc, m));
  }
  return Math.max(1000, Math.ceil(end / 500) * 500);
}

/** Wiederholt eine der Ebenen (Schleife, hin und zurück)? Dann spielt die Zeitleiste in Schleife */
export const timelineLoops = (doc: MoqliDocument, ids: NodeId[]) => ids.some((id) => { const r = doc.nodes[id]?.motion?.repeat; return r === "loop" || r === "alternate"; });

/** Nächste Abspielzeit: weiter um dt, am Ende von vorn (Schleife) bzw. anhalten (`done`) */
export function advance(t: number, dt: number, end: number, loop: boolean): { t: number; done: boolean } {
  const next = t + dt;
  if (next < end) return { t: next, done: false };
  return loop ? { t: end > 0 ? next % end : 0, done: false } : { t: end, done: true };
}

/** Abstand der Skalenstriche (ms) für eine Zoomstufe (px je Sekunde): etwa alle 60–120 px eine Beschriftung */
export function tickStep(pxPerSec: number): number {
  const steps = [10, 20, 50, 100, 200, 250, 500, 1000, 2000, 5000];
  return steps.find((s) => (s / 1000) * pxPerSec >= 60) ?? 5000;
}

/** Zeit einrasten: auf 10 ms, in der Nähe (±tol ms) an Ziele wie den Abspielkopf */
export function snapTime(t: number, targets: number[] = [], tol = 0): number {
  for (const x of targets) if (Math.abs(t - x) <= tol) return x;
  return Math.max(0, Math.round(t / 10) * 10);
}

/** Ebenen der Zeitleiste: animierte Ebenen im Bildschirm, dazu gewählte (auch ohne Animation) */
export function timelineNodes(doc: MoqliDocument, scope: NodeId | undefined, selected: NodeId[], children?: Map<NodeId, Node[]>): Node[] {
  if (!scope || !doc.nodes[scope]) return [];
  const out = motionNodes(doc, scope, children);
  const inScope = (id: NodeId) => { for (let n = doc.nodes[id]; n; n = n.parentId ? doc.nodes[n.parentId] : undefined) if (n.id === scope) return true; return false; };
  for (const id of selected) { const n = doc.nodes[id]; if (n && n.type !== "page" && !out.includes(n) && inScope(id)) out.push(n); }
  return out;
}

/** Keyframes einer Spur mit Zeit auf der Zeitleiste (Verzögerung + wirksame Zeit, Timing-Variablen aufgelöst) */
export function trackTimes(doc: MoqliDocument, n: Node, prop: MotionProp): { index: number; at: number; kf: MotionKeyframe }[] {
  const m = n.motion, kfs = m?.tracks[prop];
  if (!m || !kfs?.length) return [];
  // effectiveKeyframes sortiert; Spuren sind bereits sortiert gespeichert, die Indizes bleiben gleich
  const eff = effectiveKeyframes(doc, kfs);
  return eff.map((k, index) => ({ index, at: (m.delay ?? 0) + k.t, kf: kfs[index]! }));
}

/** Wert einer Eigenschaft zur Zeitleistenzeit T: animiert, sonst der Wert der Ebene */
export function valueAt(doc: MoqliDocument, n: Node, prop: MotionProp, T: number): MotionValue | undefined {
  const v = sampleAnimation(doc, n.id, T)[prop];
  if (v !== undefined) return v;
  return motionBase(n)[prop];
}

const byNode = (refs: TimelineRef[]) => {
  const m = new Map<NodeId, KeyframeRef[]>();
  for (const r of refs) m.set(r.nodeId, [...(m.get(r.nodeId) ?? []), { prop: r.prop, index: r.index }]);
  return m;
};

/** Keyframe an der Zeitleistenzeit T setzen (Wert: übergeben oder der aktuelle an dieser Stelle) */
export function keyframeAt(doc: MoqliDocument, nodeId: NodeId, prop: MotionProp, T: number, value?: MotionValue): MotionPatch {
  const n = doc.nodes[nodeId];
  if (!n) return {};
  const v = value ?? valueAt(doc, n, prop, T);
  if (v === undefined) return {};
  const t = Math.max(0, T - (n.motion?.delay ?? 0));
  return { [nodeId]: { motion: setKeyframe(n.motion, prop, t, v) } };
}

/** Keyframe der Spur an T (±tol ms), sonst undefined */
export function keyframeIndexAt(doc: MoqliDocument, n: Node, prop: MotionProp, T: number, tol = 1): number | undefined {
  return trackTimes(doc, n, prop).find((k) => Math.abs(k.at - T) <= tol)?.index;
}

/** ◆ an einer Spur: Keyframe am Abspielkopf entfernen, falls dort einer liegt, sonst mit dem aktuellen Wert setzen */
export function toggleKeyframeAt(doc: MoqliDocument, nodeId: NodeId, prop: MotionProp, T: number): MotionPatch {
  const n = doc.nodes[nodeId];
  if (!n) return {};
  const i = keyframeIndexAt(doc, n, prop, T);
  if (i === undefined) return keyframeAt(doc, nodeId, prop, T);
  return { [nodeId]: { motion: n.motion ? removeKeyframes(n.motion, [{ prop, index: i }]) : undefined } };
}

/** Gewählte Keyframes löschen */
export function deleteSelection(doc: MoqliDocument, sel: TimelineRef[]): MotionPatch {
  const out: MotionPatch = {};
  for (const [id, refs] of byNode(sel)) {
    const m = doc.nodes[id]?.motion;
    if (m) out[id] = { motion: removeKeyframes(m, refs) };
  }
  return out;
}

/** Gewählte Keyframes um dt ms verschieben (keiner vor 0); liefert die neue Auswahl */
export function moveSelection(doc: MoqliDocument, sel: TimelineRef[], dt: number): { patch: MotionPatch; sel: TimelineRef[] } {
  // gemeinsame Grenze: der früheste gewählte Keyframe aller Ebenen landet höchstens bei 0
  let d = Math.round(dt);
  for (const r of sel) { const k = doc.nodes[r.nodeId]?.motion?.tracks[r.prop]?.[r.index]; if (k) d = Math.max(d, -k.t); }
  const patch: MotionPatch = {};
  const next: TimelineRef[] = [];
  for (const [id, refs] of byNode(sel)) {
    const m = doc.nodes[id]?.motion;
    if (!m) continue;
    const r = moveKeyframes(m, refs, d);
    patch[id] = { motion: r.motion };
    next.push(...r.refs.map((x) => ({ nodeId: id, ...x })));
  }
  return { patch, sel: next };
}

/** Zwischenablage der Zeitleiste: Keyframes mit Zeitleistenzeit */
export interface MotionClip { items: { nodeId: NodeId; prop: MotionProp; at: number; kf: MotionKeyframe }[] }

export function copySelection(doc: MoqliDocument, sel: TimelineRef[]): MotionClip {
  const items: MotionClip["items"] = [];
  for (const r of sel) {
    const n = doc.nodes[r.nodeId];
    const k = n && trackTimes(doc, n, r.prop).find((x) => x.index === r.index);
    if (k) items.push({ nodeId: r.nodeId, prop: r.prop, at: k.at, kf: k.kf });
  }
  return { items };
}

/**
 * Kopierte Keyframes am Abspielkopf T einfügen (Abstände bleiben). Stammen sie von einer Ebene und ist genau eine
 * andere gewählt, landen sie dort (Animation übertragen), sonst an ihren Ebenen.
 */
export function pasteClip(doc: MoqliDocument, clip: MotionClip, T: number, target?: NodeId): MotionPatch {
  if (!clip.items.length) return {};
  const t0 = Math.min(...clip.items.map((i) => i.at));
  const single = new Set(clip.items.map((i) => i.nodeId)).size === 1;
  const groups = new Map<NodeId, MotionClip["items"]>();
  for (const it of clip.items) {
    const id = single && target && doc.nodes[target] ? target : it.nodeId;
    if (!doc.nodes[id]) continue;
    groups.set(id, [...(groups.get(id) ?? []), it]);
  }
  const out: MotionPatch = {};
  for (const [id, items] of groups) {
    const n = doc.nodes[id]!;
    const delay = n.motion?.delay ?? 0;
    const at = Math.max(0, T - delay);
    out[id] = { motion: pasteKeyframes(n.motion, items.map((i) => ({ prop: i.prop, kf: { ...i.kf, t: i.at - t0 } })), at) };
  }
  return out;
}

/** Dokument mit allen Animationen des Bildschirms zur Zeitleistenzeit T (Abspielkopf; das Dokument bleibt unverändert) */
export function previewAt(doc: MoqliDocument, ids: NodeId[], T: number): MoqliDocument {
  return applyMotion(doc, ids.map((nodeId) => ({ nodeId, start: 0 })), T);
}

/**
 * Kinderlisten zu einem Dokument mit geänderten Knoten nachziehen (gleiche Struktur, andere Knotenobjekte): nur die
 * Listen der betroffenen Eltern werden kopiert.
 */
export function patchChildren(children: Map<NodeId, Node[]>, doc: MoqliDocument, ids: NodeId[]): Map<NodeId, Node[]> {
  let out: Map<NodeId, Node[]> | undefined;
  const copied = new Set<NodeId>();
  for (const id of ids) {
    const n = doc.nodes[id];
    if (!n?.parentId) continue;
    const list = (out ?? children).get(n.parentId);
    const i = list ? list.findIndex((x) => x.id === id) : -1;
    if (!list || i < 0 || list[i] === n) continue;
    out ??= new Map(children);
    if (!copied.has(n.parentId)) { out.set(n.parentId, [...list]); copied.add(n.parentId); }
    out.get(n.parentId)![i] = n;
  }
  return out ?? children;
}

/** Bildschirm der Zeitleiste: oberster Frame der Ebene (direkt unter Seite bzw. Abschnitt) */
export function scopeOf(doc: MoqliDocument, id: NodeId | undefined): NodeId | undefined {
  let n = id ? doc.nodes[id] : undefined;
  while (n?.parentId) {
    const p = doc.nodes[n.parentId];
    if (!p) return undefined;
    if (p.type === "page" || p.type === "section") return n.type === "section" ? undefined : n.id;
    n = p;
  }
  return undefined;
}

/** Die Animationen des Bildschirms (Ebenen-IDs) – für die Vorschau */
export const scopeMotionIds = (doc: MoqliDocument, scope: NodeId | undefined, children?: Map<NodeId, Node[]>) => (scope && doc.nodes[scope] ? motionNodes(doc, scope, children).map((n) => n.id) : []);
