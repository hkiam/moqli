/**
 * Musterquellen über alle Seiten (docs/19, Strang Q). Musterfüllungen zeigen eine andere Ebene als Kachel; beim
 * seitenweisen Bearbeiten großer Dateien kennt der Browser nur die geladenen Seiten. Quellen und Verwendungen der
 * übrigen Seiten nennt der Server aus dem Live-Stand (`GET …/index/patterns?live=1`):
 *
 * - **Auswahl der Quelle** (Inspektor): auch Komponenten und kleine Ebenen nicht geladener Seiten, gekennzeichnet.
 * - **Löschen einer Quelle:** Hinweis, wenn Musterfüllungen sie verwenden – auch auf nicht geladenen Seiten.
 */
import { useEffect, useState } from "react";
import { patternSourceList, patternUses, type MoqliDocument, type Node, type NodeId } from "@moqli/model";
import { api, type PatternIndex } from "./api.ts";
import type { PatternSource } from "./PaintEditor.tsx";

/** höchstens so viele Quellen in der Auswahlliste */
export const PATTERN_LIST_MAX = 400;

/** Liste vom Server beim seitenweisen Bearbeiten (einmal beim Start, `refresh` holt sie neu); null = nicht verfügbar */
export function useWholeFilePatterns(enabled: boolean, fileId: string): { index: PatternIndex | null | undefined; refresh(): void } {
  const [rev, setRev] = useState(0);
  const [index, setIndex] = useState<PatternIndex | null>();
  useEffect(() => {
    if (!enabled) { setIndex(undefined); return; }
    let off = false;
    api.fileIndex.patterns(fileId, true).then((r) => { if (!off) setIndex(r); }, () => { if (!off) setIndex(null); });
    return () => { off = true; };
  }, [enabled, fileId, rev]);
  return { index: enabled ? index : undefined, refresh: () => setRev((r) => r + 1) };
}

/**
 * Quellen für die Auswahl: aus dem Dokument (geladene Seiten samt Hülle) und – große Dateien – aus der Liste des
 * Servers für nicht geladene Seiten (`away`; `shown`, wenn die Quelle schon in der Hülle liegt), nach Namen sortiert.
 */
export function mergedPatternSources(doc: MoqliDocument, whole?: { index: PatternIndex | null | undefined; isLoaded(pageId: string): boolean }): PatternSource[] {
  // aus der Hülle (Seite nicht geladen, Strang U): wird angezeigt, bleibt aber „nicht geladen“
  const out: PatternSource[] = patternSourceList(doc).map((s) => ({ id: s.id, name: s.name, page: s.page, ...(whole && s.pageId && !whole.isLoaded(s.pageId) ? { away: true, shown: true } : {}) }));
  if (whole?.index) {
    const have = new Set(out.map((s) => s.id));
    for (const p of whole.index.pages) {
      if (whole.isLoaded(p.id)) continue;
      for (const s of p.sources) if (!have.has(s.id)) { have.add(s.id); out.push({ id: s.id, name: s.name, page: p.name, away: true }); }
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name)).slice(0, PATTERN_LIST_MAX);
}

/** Knoten in den Teilbäumen unter `ids` (inklusive) */
function subtrees(children: Map<NodeId, Node[]>, ids: NodeId[]): Set<NodeId> {
  const out = new Set<NodeId>();
  const stack = [...ids];
  while (stack.length) { const id = stack.pop()!; if (out.has(id)) continue; out.add(id); for (const c of children.get(id) ?? []) stack.push(c.id); }
  return out;
}

export interface DeletedSourceUse { id: NodeId; name: string; uses: number; pages: string[] }

/**
 * Gelöschte Ebenen, die Quelle von Musterfüllungen sind: Verwendungen im Dokument (ohne die gelöschten Ebenen selbst)
 * plus – große Dateien – auf nicht geladenen Seiten laut Liste des Servers (`remote`, mit Seitennamen).
 */
export function deletedPatternSources(before: MoqliDocument, children: Map<NodeId, Node[]>, ids: NodeId[], remote?: { index: PatternIndex; isLoaded(pageId: string): boolean }): DeletedSourceUse[] {
  const gone = subtrees(children, ids);
  const local = patternUses(Object.values(before.nodes).filter((n) => !gone.has(n.id)));
  const pageName = (id: NodeId) => { let n = before.nodes[id]; for (let i = 0; n && i < 1000; i++) { if (n.type === "page") return n.name; n = n.parentId ? before.nodes[n.parentId] : undefined; } return undefined; };
  const users = new Map<NodeId, Set<string>>();
  for (const n of Object.values(before.nodes)) {
    if (gone.has(n.id)) continue;
    for (const p of [...n.fills, ...(n.stroke?.paints ?? [])]) if (p.type === "pattern" && gone.has(p.sourceId)) { const s = users.get(p.sourceId) ?? new Set(); const pg = pageName(n.id); if (pg) s.add(pg); users.set(p.sourceId, s); }
  }
  const out: DeletedSourceUse[] = [];
  for (const id of gone) {
    let uses = local[id] ?? 0;
    const pages = new Set(users.get(id) ?? []);
    for (const p of remote?.index.pages ?? []) {
      if (remote!.isLoaded(p.id)) continue;
      const k = p.uses[id] ?? 0;
      if (k) { uses += k; pages.add(p.name); }
    }
    if (uses) out.push({ id, name: before.nodes[id]?.name ?? id, uses, pages: [...pages] });
  }
  return out;
}

/** Kann eine gelöschte Ebene Musterquelle sein, die der Server kennen muss? (Komponenten, Ebenen direkt auf Seiten) */
export function mayBePatternSource(before: MoqliDocument, children: Map<NodeId, Node[]>, ids: NodeId[]): boolean {
  for (const id of subtrees(children, ids)) {
    const n = before.nodes[id];
    if (n && (n.type === "component" || before.nodes[n.parentId ?? ""]?.type === "page")) return true;
  }
  return false;
}

/** Hinweistext nach dem Löschen */
export function deletedSourcesText(list: DeletedSourceUse[]): string {
  const total = list.reduce((n, s) => n + s.uses, 0);
  const pages = [...new Set(list.flatMap((s) => s.pages))];
  const who = list.length === 1 ? `„${list[0]!.name}“ war Quelle` : `${list.length} gelöschte Ebenen waren Quellen`;
  const where = pages.length ? ` – auf ${pages.length === 1 ? "der Seite" : "den Seiten"} ${pages.slice(0, 3).map((p) => `„${p}“`).join(", ")}${pages.length > 3 ? ` und ${pages.length - 3} weiteren` : ""}` : "";
  return `${who} von Musterfüllungen (${total} ${total === 1 ? "Ebene" : "Ebenen"}${where}). Diese Füllungen bleiben leer, bis eine andere Quelle gewählt wird.`;
}
