/**
 * „Felder setzen“ beim seitenweisen Bearbeiten (docs/19, Strang U): Der Browser hält Komponenten anderer Seiten nur als
 * Hülle (einfache Objekte). Ändert jemand Felder einer solchen Ebene (z. B. „Übertragen“ in die Hauptkomponente auf der
 * internen Bibliotheksseite), schreibt der Server sie direkt in das Seiten-Doc – der Browser muss die Seite (bis zu
 * 70.000 Ebenen) dafür nicht laden. Die Änderung kommt über die neu geladene Hülle (`yclosure`) zurück; Instanzen auf
 * allen Seiten ziehen nach (`LiveDocs.changeNodes`).
 *
 *   POST /api/files/:id/live/ops  { op: "set-fields", nodes: [{ id, set?, unset? }], paths?, label?, pin? }
 *                                 → { opId, label, pages, nodes, skipped }
 *   POST /api/files/:id/live/ops  { op: "undo", opId }  → wie oben (Gegenvorgang; dessen opId stellt wieder her)
 *
 * Nur bestehende Ebenen. Seit Strang AA auch Umhängen und Anordnen (`parentId`, `position`) innerhalb derselben Seite –
 * z. B. Kinder einer Komponente auf der Bibliotheksseite –, ohne dass der Browser die Seite lädt; der neue Elternknoten
 * muss auf derselben Seite liegen und darf nicht in der Ebene selbst stecken. Typwechsel und andere Seiten (`type`,
 * `id`, Verschieben zwischen Seiten) bleiben dem Bearbeiten auf der geladenen Seite bzw. „Auf Seite verschieben“
 * vorbehalten. Gemerkt werden je Vorgang alter und neuer Wert jedes Felds;
 * Rückgängig setzt nur Felder zurück, die noch den gesetzten Wert haben (was jemand anders inzwischen geändert hat,
 * bleibt). Die Vorgänge liegen im Speicher und seit Strang X klein im Objektspeicher (serverops.ts, je Datei die letzten
 * 100) – Rückgängig funktioniert so auch nach einem Neustart; nur ein unbekannter bzw. verbrauchter Vorgang meldet 409.
 */
import type * as Y from "yjs";
import { collectPathIds, hasLiveNode, movedMap, nodesMap, pathsMap, readYNode, setNodeFields, type Node, type NodeId } from "@moqli/model";
import { httpError, type Principal } from "./access.ts";
import { ServerOps } from "./serverops.ts";
import type { Services } from "./services.ts";

/** Felder, die nur auf der geladenen Seite geändert werden (Struktur) */
export const STRUCTURAL_FIELDS: readonly string[] = ["id", "parentId", "position", "type"];
/** Struktur, die der Server innerhalb einer Seite selbst setzt (Strang AA) */
const PLACEMENT_FIELDS: readonly string[] = ["parentId", "position"];
/** gemerkte Vorgänge je Datei */
const MAX_OPS = 100;
/** Herkunft der Schreibvorgänge in den Seiten-Docs */
const ORIGIN = "fields";
/** Herkunft des Nachziehens der Instanzen über Seiten (livedoc.ts `runFollow`) */
const FOLLOW_ORIGIN = "follow";

export interface SetFieldsRequest {
  op: "set-fields";
  nodes: { id: NodeId; set?: Record<string, unknown> | undefined; unset?: string[] | undefined }[];
  /** Pfade, die die neuen Werte benutzen (Glyphen, Geometrie) – werden ergänzt, wo sie im Seiten-Doc fehlen */
  paths?: Record<string, string> | undefined;
  /** Beschriftung des Rückgängig-Eintrags */
  label?: string | undefined;
  /**
   * Ebenen, die beim Nachziehen der Instanzen ihren Stand behalten (auch beim Rückgängig): „Übertragen“ gleicht die
   * Instanz an die Komponente an; nähme Rückgängig die Komponente zurück, zöge die Instanz sonst mit und verlöre ihre
   * eigene Änderung.
   */
  pin?: NodeId[] | undefined;
}

export interface SetFieldsResult {
  opId: string;
  label: string;
  /** beteiligte Seiten */
  pages: NodeId[];
  /** geänderte Ebenen */
  nodes: number;
  /** übersprungene Ebenen (gibt es nicht mehr bzw. beim Zurücknehmen inzwischen anders geändert) */
  skipped: number;
}

/** Änderung einer Ebene: Felder vorher → nachher (undefined = Feld fehlt) */
interface FieldChange { id: NodeId; from: Record<string, unknown>; to: Record<string, unknown> }
interface StoredOp { label: string; changes: FieldChange[]; paths: Record<string, string>; pin: NodeId[] }
/** gemerkte Vorgänge (Speicher + Objektspeicher, Strang X) */
export const fieldOps = new ServerOps<StoredOp>("fields", MAX_OPS);

/** Speicher leeren wie nach einem Neustart (Tests; abgelegte Vorgänge bleiben) */
export function clearLiveFields() { fieldOps.forgetMemory(); }

/** Gehört die Vorgangsnummer zu „Felder setzen“ (sonst: seitenübergreifender Vorgang in LiveDocs)? */
export function isFieldsOp(s: Pick<Services, "blobs">, fileId: string, opId: string) { return fieldOps.has(s.blobs, fileId, opId); }

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Änderungen schreiben; `expect`: nur Felder, die noch diesen Wert haben (Zurücknehmen). Liefert die tatsächlich
 * geschriebenen Änderungen (mit dem Wert vorher) und die Zahl übersprungener Ebenen.
 */
async function write(s: Services, p: Principal, fileId: string, wanted: { id: NodeId; to: Record<string, unknown>; expect?: Record<string, unknown> }[], paths: Record<string, string>, pin: NodeId[] = []) {
  const pins: Pinned[] = [];
  let r: { result: { applied: FieldChange[]; skipped: number }; pages: NodeId[] } | undefined;
  try {
    r = await s.live.changeNodes(p, fileId, [...wanted.map((w) => w.id), ...pin], (docOf) => {
      const applied: FieldChange[] = [];
      let skipped = 0;
      checkPlacement(wanted, docOf);
      for (const w of wanted) {
        const doc = docOf(w.id);
        const m = doc ? nodesMap(doc).get(w.id) : undefined;
        if (!doc || !m || movedMap(doc).has(w.id)) { skipped++; continue; }
        const cur = readYNode(m) as unknown as Record<string, unknown>;
        const from: Record<string, unknown> = {}, to: Record<string, unknown> = {};
        let stale = false;
        for (const [k, v] of Object.entries(w.to)) {
          if (w.expect && !same(cur[k], w.expect[k])) { stale = true; continue; }
          if (same(cur[k], v)) continue;
          from[k] = cur[k]; to[k] = v;
        }
        if (stale) skipped++;
        if (!Object.keys(to).length) continue;
        doc.transact(() => {
          // benutzte Pfade, die im Seiten-Doc fehlen (neue Glyphen, Geometrie)
          const pm = pathsMap(doc);
          for (const pid of collectPathIds(Object.values(to))) { const d = paths[pid]; if (d !== undefined && !pm.has(pid)) pm.set(pid, d); }
          setNodeFields(doc, w.id, to as Partial<Node>, ORIGIN);
        }, ORIGIN);
        // gemerkt wird der tatsächliche Wert (z. B. Pflichtlisten werden beim Entfernen leer statt undefiniert)
        const now = readYNode(m) as unknown as Record<string, unknown>;
        for (const k of Object.keys(to)) to[k] = now[k];
        applied.push({ id: w.id, from, to });
      }
      // festgehaltene Ebenen: Stand NACH den eigenen Änderungen (auch eine festgehaltene Ebene kann selbst geändert
      // werden), dazu mitschreiben, welche Felder das Nachziehen danach setzt
      for (const id of pin) { const doc = docOf(id); const m = doc ? nodesMap(doc).get(id) : undefined; if (m) pins.push(watchFollow(id, m)); }
      return { applied, skipped };
    });
    if (!r) throw httpError(409, "Die Datei wird nicht seitenweise bearbeitet – bitte neu laden.");
    if (pins.length) await keepPinned(s, p, fileId, pins);
  } finally { for (const x of pins) x.stop(); }
  return { ...r.result, pages: r.pages };
}

/** Typen, die Ebenen aufnehmen (wie das Umhängen im Ebenen-Panel, apps/web layerops.ts) */
const PARENT_TYPES = new Set<Node["type"]>(["page", "frame", "group", "section", "boolean", "component", "component-set"]);

/**
 * Umhängen nur innerhalb der Seite, unter Ebenen, die Kinder haben können, und ohne Zyklus – auch über mehrere
 * Ebenen derselben Anfrage („A unter B“ und „B unter A“). Vor dem ersten Schreiben geprüft: ganz oder gar nicht.
 */
function checkPlacement(wanted: { id: NodeId; to: Record<string, unknown> }[], docOf: (id: NodeId) => Y.Doc | undefined) {
  /** geplante Elternknoten dieser Anfrage (je Seiten-Doc) */
  const planned = new Map<Y.Doc, Map<NodeId, string>>();
  const moves: { id: NodeId; doc: Y.Doc }[] = [];
  for (const w of wanted) {
    if (!("parentId" in w.to)) continue;
    const parent = w.to["parentId"];
    if (typeof parent !== "string" || !parent) throw httpError(400, "Eine Ebene braucht einen Elternknoten.");
    const doc = docOf(w.id);
    const m = doc ? nodesMap(doc).get(w.id) : undefined;
    if (!doc || !m || movedMap(doc).has(w.id)) continue;
    if (parent === (readYNode(m) as Node).parentId) continue;
    if (!hasLiveNode(doc, parent)) throw httpError(400, "Umhängen geht hier nur innerhalb derselben Seite – zwischen Seiten über „Auf Seite verschieben“.");
    const pt = (readYNode(nodesMap(doc).get(parent)!) as Node).type;
    if (!PARENT_TYPES.has(pt)) throw httpError(400, `Unter eine Ebene vom Typ ${pt} lassen sich keine Ebenen hängen.`);
    let pl = planned.get(doc);
    if (!pl) planned.set(doc, (pl = new Map()));
    pl.set(w.id, parent);
    moves.push({ id: w.id, doc });
  }
  for (const { id, doc } of moves) {
    const nodes = nodesMap(doc), pl = planned.get(doc)!;
    const parentOf = (x: string) => pl.get(x) ?? (nodes.get(x) ? (readYNode(nodes.get(x)!) as Node).parentId : undefined);
    for (let cur: string | null | undefined = pl.get(id), i = 0; cur && i < 10_000; i++) {
      if (cur === id) throw httpError(400, "Eine Ebene lässt sich nicht in sich selbst verschieben.");
      cur = parentOf(cur);
    }
  }
}

/** Festgehaltene Ebene: Stand nach den eigenen Änderungen und vom Nachziehen gesetzte Felder (mit dem gesetzten Wert) */
interface Pinned { id: NodeId; before: Record<string, unknown>; followed: Map<string, unknown>; stop(): void }

/** Mitschreiben, welche Felder das Nachziehen der Instanzen (Herkunft „follow“, livedoc.ts `runFollow`) setzt */
function watchFollow(id: NodeId, m: Y.Map<unknown>): Pinned {
  const followed = new Map<string, unknown>();
  const before = readYNode(m) as unknown as Record<string, unknown>;
  const fn = (ev: Y.YMapEvent<unknown>) => {
    if (ev.transaction.origin !== FOLLOW_ORIGIN) return;
    const now = readYNode(m) as unknown as Record<string, unknown>;
    for (const k of ev.keysChanged) if (!STRUCTURAL_FIELDS.includes(k)) followed.set(k, now[k]);
  };
  m.observe(fn);
  return { id, before, followed, stop: () => m.unobserve(fn) };
}

/**
 * Nach dem Nachziehen: Felder festgehaltener Ebenen, die das Nachziehen gesetzt hat, auf den Stand vor dem Nachziehen
 * zurücksetzen – nur, wo noch der nachgezogene Wert steht (was jemand anders inzwischen geändert hat, bleibt).
 */
async function keepPinned(s: Services, p: Principal, fileId: string, pins: Pinned[]) {
  await s.live.settle(fileId);
  for (const x of pins) x.stop();
  const todo = pins.filter((x) => x.followed.size);
  if (!todo.length) return;
  await s.live.changeNodes(p, fileId, todo.map((x) => x.id), (docOf) => {
    for (const { id, before, followed } of todo) {
      const doc = docOf(id);
      const m = doc ? nodesMap(doc).get(id) : undefined;
      if (!doc || !m) continue;
      const cur = readYNode(m) as unknown as Record<string, unknown>;
      const back: Record<string, unknown> = {};
      for (const [k, v] of followed) if (same(cur[k], v) && !same(cur[k], before[k])) back[k] = before[k];
      if (Object.keys(back).length) doc.transact(() => setNodeFields(doc, id, back as Partial<Node>, ORIGIN), ORIGIN);
    }
  });
}

/** Felder von Ebenen setzen (auch auf nicht geladenen Seiten) – eigener Rückgängig-Schritt */
export async function liveSetFields(s: Services, p: Principal, fileId: string, req: SetFieldsRequest): Promise<SetFieldsResult> {
  await s.access.requireFile(p, fileId, "write");
  const wanted: { id: NodeId; to: Record<string, unknown> }[] = [];
  for (const n of req.nodes) {
    const to: Record<string, unknown> = { ...n.set };
    for (const k of n.unset ?? []) to[k] = undefined;
    if ((n.unset ?? []).includes("parentId")) throw httpError(400, "Eine Ebene braucht einen Elternknoten (parentId lässt sich nicht entfernen).");
    const bad = Object.keys(to).filter((k) => STRUCTURAL_FIELDS.includes(k) && !PLACEMENT_FIELDS.includes(k));
    if (bad.length) throw httpError(400, `Typ oder Kennung einer Ebene ändern geht nur auf ihrer geladenen Seite (${bad.join(", ")}).`);
    if ("position" in to && typeof to["position"] !== "string") throw httpError(400, "Die Reihenfolge einer Ebene fehlt.");
    if (Object.keys(to).length) wanted.push({ id: n.id, to });
  }
  const label = req.label?.trim() || "Ebenen auf einer anderen Seite ändern";
  const paths = req.paths ?? {};
  const pin = [...new Set(req.pin ?? [])];
  const w = await write(s, p, fileId, wanted, paths, pin);
  const opId = await fieldOps.remember(s.blobs, fileId, { label, changes: w.applied.map((c) => ({ id: c.id, from: c.to, to: c.from })), paths, pin });
  return { opId, label, pages: w.pages, nodes: w.applied.length, skipped: w.skipped };
}

/** Gemerkten Vorgang umkehren (Rückgängig bzw. Wiederholen); liefert den Gegenvorgang */
export async function liveSetFieldsUndo(s: Services, p: Principal, fileId: string, opId: string): Promise<SetFieldsResult> {
  await s.access.requireFile(p, fileId, "write");
  const claimed = await fieldOps.claim(s.blobs, fileId, opId);
  if (!claimed) throw httpError(409, "Dieser Schritt lässt sich nicht mehr rückgängig machen (schon zurückgenommen oder zu lange her).");
  const stored = claimed.op;
  // gemerkt ist der Gegenvorgang: `from` = Wert, den die Ebene jetzt haben sollte, `to` = Wert danach. Verbraucht wird
  // er erst nach dem Schreiben – scheitert es, bleibt Rückgängig möglich.
  let w: Awaited<ReturnType<typeof write>>;
  try { w = await write(s, p, fileId, stored.changes.map((c) => ({ id: c.id, to: c.to, expect: c.from })), stored.paths, stored.pin); }
  catch (e) { claimed.release(); throw e; }
  await claimed.done();
  const next = await fieldOps.remember(s.blobs, fileId, { label: stored.label, changes: w.applied.map((c) => ({ id: c.id, from: c.to, to: c.from })), paths: stored.paths, pin: stored.pin });
  return { opId: next, label: stored.label, pages: w.pages, nodes: w.applied.length, skipped: w.skipped };
}
