/**
 * Kompaktes Knotenformat für Seiten-Y.Docs (Strang R, docs/19 Phase 5, ADR 0007 – angenommen 27.11.2026, Standard seit
 * Strang Z; abschaltbar mit MOQLI_COMPACT_PAGES=0).
 *
 * Messung (docs/19 Phase 5): Ein Seiten-Y.Doc belegt im Heap ≈ 5× so viel wie dieselben Knoten als JS-Objekte. Der
 * größte Teil sind nicht die Werte, sondern die **Yjs-Einträge** (Item + IDs + Inhalt + Schlüssel, je Feld eines
 * Knotens einer) und die als Objektbaum dekodierten JSON-Werte. Das kompakte Format ändert deshalb nur, **wie** ein Feld
 * abgelegt wird – nicht die Granularität: Jeder Knoten bleibt eine Y.Map, jedes Feld ein eigener Schlüssel mit
 * „letzter Schreiber gewinnt“ je Feld (wie heute, ADR 0004).
 *
 *   A  `id` entfällt (steht schon im Schlüssel der Knotentabelle); Felder mit Standardwert (`STANDARD`) entfallen.
 *      Setzen auf den Standardwert = Schlüssel löschen.
 *   B  Objekt- und Listenwerte liegen als JSON-Text (Präfix U+0001) statt als dekodierter Objektbaum.
 *
 * Ein Seiten-Doc trägt das Format in `meta.compact` (= `COMPACT_FORMAT`). Ohne die Markierung bleibt alles wie bisher;
 * Kopf-Docs und Datei-Docs werden nie kompakt. Ein Doc wird nur beim Anlegen kompakt (Aufteilen aus dem gespeicherten
 * Stand) – nie durch Umschreiben eines bestehenden Docs –, der Rückweg ebenso (neu Aufteilen ohne Schalter).
 *
 * Semantik gegenüber heute: gleich, mit einer Ausnahme bei Gleichzeitigkeit – setzt A ein Feld auf den Standardwert
 * (Löschen) und B gleichzeitig auf einen anderen Wert, gewinnt immer B (heute: der Client mit der höheren ID). Beide
 * Replikate konvergieren in beiden Fällen.
 */
import * as Y from "yjs";
import type { Node, NodeId } from "./index.ts";

/** Formatstand (meta.compact eines Seiten-Docs) */
export const COMPACT_FORMAT = 1;

/** Standardwerte, die im kompakten Format nicht gespeichert werden (fehlt der Schlüssel, gilt dieser Wert) */
export const STANDARD: Readonly<Record<string, unknown>> = Object.freeze({
  visible: true, locked: false, opacity: 1, blendMode: "normal", clipsContent: false, isMask: false, effects: [], fills: [],
});
const STANDARD_JSON = new Map(Object.entries(STANDARD).map(([k, v]) => [k, JSON.stringify(v)]));
/** Markierung für JSON-Text (kommt in normalen Texten nicht vor; Texte, die doch damit beginnen, werden selbst als JSON abgelegt) */
const MARK = "\u0001";

/** Ist das Y.Doc im kompakten Format? */
export function isCompactDoc(yd: Y.Doc): boolean {
  return yd.getMap<unknown>("meta").get("compact") === COMPACT_FORMAT;
}

/** Kopf-Doc: Sind die Seiten-Docs der Datei kompakt? (neue Seiten folgen dem) */
export function compactPagesOf(head: Y.Doc): boolean {
  return head.getMap<unknown>("meta").get("compactPages") === COMPACT_FORMAT;
}

/** Ist die Y.Map Knoten eines kompakten Docs? (über das Doc, an dem sie hängt) */
export function isCompactNodeMap(m: Y.Map<unknown>): boolean {
  const d = m.doc;
  return !!d && isCompactDoc(d);
}

/** Feldwert → gespeicherter Wert im kompakten Format; `undefined` = Schlüssel entfällt (Standardwert bzw. kein Wert) */
export function encodeCompactField(key: string, value: unknown): unknown {
  if (value === undefined || key === "id") return undefined;
  const std = STANDARD_JSON.get(key);
  if (value !== null && typeof value === "object") {
    const json = JSON.stringify(value);
    return std === json ? undefined : MARK + json;
  }
  if (std !== undefined && std === JSON.stringify(value)) return undefined;
  if (typeof value === "string" && value.startsWith(MARK)) return MARK + JSON.stringify(value);
  return value;
}

/** Gespeicherter Wert → Feldwert (fehlend → Standardwert bzw. undefined) */
export function decodeCompactField(key: string, raw: unknown): unknown {
  if (raw === undefined) return key in STANDARD ? cloneStandard(key) : undefined;
  if (typeof raw === "string" && raw.startsWith(MARK)) return JSON.parse(raw.slice(1));
  return raw;
}

const cloneStandard = (key: string) => { const v = STANDARD[key]; return Array.isArray(v) ? [] : v; };

/** Neue Y.Map eines Knotens im kompakten Format */
export function compactNodeYMap(n: Node): Y.Map<unknown> {
  const m = new Y.Map<unknown>();
  for (const [k, v] of Object.entries(n)) { const e = encodeCompactField(k, v); if (e !== undefined) m.set(k, e); }
  return m;
}

/**
 * Übliche Reihenfolge der Grundfelder (wie Import und Editor sie anlegen): Gelesene Knoten haben dieselbe
 * Schlüsselreihenfolge wie im bisherigen Format, damit serialisierte Seiten (Prüfsummen der Ablage v2) gleich bleiben.
 */
const BASE_ORDER = ["type", "name", "parentId", "position", "visible", "locked", "opacity", "blendMode", "transform", "size", "fills", "effects", "clipsContent", "isMask"];

/**
 * Merkspeicher gelesener Knoten je Doc (Strang Z): Alle Knoten einer großen kompakten Seite zu lesen kostet vor allem
 * `JSON.parse` (Bibliotheksseite 70k: ≈ 0,6–1,3 s statt ≈ 80 ms im bisherigen Format, das die Werte schon dekodiert
 * hält). Der Server liest geänderte große Seiten wiederholt (Hülle, Nachziehen, Festschreiben, Agenten); mit
 * `rememberCompactReads` merkt er sich je Knoten-Map den dekodierten Knoten. Gültig ist der Eintrag, solange die
 * Map dieselben Yjs-Einträge mit demselben Löschstand hat (ein Schreiben ersetzt den Eintrag des Schlüssels, Löschen
 * markiert ihn) – Prüfen kostet so viel wie ein Durchlauf ohne Dekodieren. Nach `ttlMs` ohne Lesen wird alles
 * freigegeben (der Merkspeicher kostet etwa so viel wie die Knoten als Objekte, Bibliothek 100k ≈ 175 MB in Node).
 * Gelesene Knoten teilen ihre Objektwerte zwischen Aufrufen wie im bisherigen Format (`Y.Map.toJSON` liefert die
 * gespeicherten Objekte) – Leser dürfen sie nicht verändern.
 */
interface ReadMemo { nodes: WeakMap<Y.Map<unknown>, { items: unknown[]; dels: boolean[]; node: Node }>; ttl: number; last: number; timer?: ReturnType<typeof setTimeout> | undefined }
const readMemos = new WeakMap<Y.Doc, ReadMemo>();

/** Gelesene Knoten dieses (kompakten) Docs merken, bis `ttlMs` lang nicht gelesen wurde */
export function rememberCompactReads(yd: Y.Doc, ttlMs = 30_000): void {
  if (!readMemos.has(yd)) readMemos.set(yd, { nodes: new WeakMap(), ttl: ttlMs, last: 0 });
}

function touchMemo(memo: ReadMemo) {
  memo.last = Date.now();
  if (memo.timer) return;
  const arm = (ms: number) => {
    const t = setTimeout(() => {
      const idle = Date.now() - memo.last;
      if (idle >= memo.ttl) { memo.nodes = new WeakMap(); memo.timer = undefined; } else arm(memo.ttl - idle);
    }, ms);
    (t as { unref?: () => void }).unref?.();
    memo.timer = t;
  };
  arm(memo.ttl);
}

type ItemLike = { deleted: boolean };
const entriesOf = (m: Y.Map<unknown>) => (m as unknown as { _map: Map<string, ItemLike> })._map;

/** Knoten aus seiner kompakten Y.Map (ID aus dem Schlüssel; Standardwerte ergänzt, JSON-Texte gelesen) */
export function readCompactYNode(m: Y.Map<unknown>, id?: NodeId): Node {
  const memo = m.doc ? readMemos.get(m.doc) : undefined;
  if (!memo) return decodeCompactNode(m, id);
  touchMemo(memo);
  const map = entriesOf(m);
  const hit = memo.nodes.get(m);
  if (hit && hit.items.length === map.size) {
    let i = 0, ok = true;
    for (const it of map.values()) { if (hit.items[i] !== it || hit.dels[i] !== it.deleted) { ok = false; break; } i++; }
    if (ok) return (id === undefined || id === hit.node.id ? { ...hit.node } : { ...hit.node, id }) as Node;
  }
  const node = decodeCompactNode(m, id);
  const items: unknown[] = [], dels: boolean[] = [];
  for (const it of map.values()) { items.push(it); dels.push(it.deleted); }
  memo.nodes.set(m, { items, dels, node });
  return { ...node } as Node;
}

function decodeCompactNode(m: Y.Map<unknown>, id?: NodeId): Node {
  const out: Record<string, unknown> = { id: id ?? (m._item?.parentSub as string | undefined) ?? "" };
  for (const k of BASE_ORDER) { const v = decodeCompactField(k, m.get(k)); if (v !== undefined) out[k] = v; }
  m.forEach((raw, k) => { if (!(k in out)) out[k] = decodeCompactField(k, raw); });
  return out as unknown as Node;
}

/** Ein Feld lesen (berücksichtigt das Format des Docs) */
export function nodeField(m: Y.Map<unknown>, key: string): unknown {
  if (!isCompactNodeMap(m)) return m.get(key);
  if (key === "id") return m._item?.parentSub;
  return decodeCompactField(key, m.get(key));
}

/**
 * Ein Feld schreiben (berücksichtigt das Format): `undefined` löscht, im kompakten Format auch der Standardwert.
 * Schreibt nur, wenn sich der gespeicherte Wert ändert. Liefert true bei einer Änderung.
 */
export function setNodeField(m: Y.Map<unknown>, key: string, value: unknown): boolean {
  if (!isCompactNodeMap(m)) {
    if (value === undefined) { if (!m.has(key)) return false; m.delete(key); return true; }
    if (JSON.stringify(m.get(key)) === JSON.stringify(value)) return false;
    m.set(key, value);
    return true;
  }
  if (key === "id") return false;
  const e = encodeCompactField(key, value);
  if (e === undefined) { if (!m.has(key)) return false; m.delete(key); return true; }
  if (m.get(key) === e) return false;
  m.set(key, e);
  return true;
}

/** Neue Y.Map eines Knotens im Format des Ziel-Docs */
export function nodeYMapFor(target: Y.Doc, n: Node): Y.Map<unknown> {
  if (isCompactDoc(target)) return compactNodeYMap(n);
  const m = new Y.Map<unknown>();
  for (const [k, v] of Object.entries(n)) if (v !== undefined) m.set(k, v);
  return m;
}
