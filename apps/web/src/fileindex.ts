/**
 * Dateiweite Abfragen im seitenweisen Modus (docs/19, Phase 2.5): Der Browser kennt bei großen Dateien nur die
 * geladenen Seiten; Katalog, Bibliotheksnutzung, Instanzen, Texte, Suche und Prüfregeln über alle Seiten kommen vom
 * Server (`/api/files/:id/index/…`, gespeicherter Stand). Ergebnisse je Datei und Version gemerkt. Ein älterer Server
 * ohne diese Abfragen liefert `null` – die Oberfläche fällt dann auf die geladenen Seiten zurück und sagt das.
 */
import { useEffect, useState } from "react";
import { componentNameIndex, type LintContext } from "@moqli/io-code";
import type { ComponentStub, NodeId } from "@moqli/model";
import type { ComponentIndex } from "./api.ts";

const cache = new Map<string, Promise<unknown>>();
const MAX = 24;

/** Ergebnis je Datei, Version und Abfrage merken (gleichzeitige Aufrufe teilen sich die Anfrage) */
export function indexed<T>(fileId: string, version: number, what: string, load: () => Promise<T>): Promise<T> {
  const key = `${fileId}@${version}|${what}`;
  let p = cache.get(key) as Promise<T> | undefined;
  if (p) { cache.delete(key); cache.set(key, p); return p; }
  p = load();
  p.catch(() => { if (cache.get(key) === p) cache.delete(key); });
  cache.set(key, p);
  while (cache.size > MAX) cache.delete(cache.keys().next().value!);
  return p;
}

/** Merkspeicher leeren (Tests) */
export function clearIndexed() { cache.clear(); }

/**
 * Abfrage laden, solange `enabled`: `undefined` = lädt bzw. nicht gefragt, `null` = nicht verfügbar (Fehler, älterer
 * Server), sonst das Ergebnis.
 */
export function useIndexed<T>(enabled: boolean, fileId: string, version: number | undefined, what: string, load: () => Promise<T>): T | null | undefined {
  const [state, setState] = useState<{ key: string; value: T | null }>();
  const key = `${fileId}@${version}|${what}`;
  useEffect(() => {
    if (!enabled || version === undefined) return;
    let off = false;
    indexed(fileId, version, what, load).then((value) => { if (!off) setState({ key, value }); }, () => { if (!off) setState({ key, value: null }); });
    return () => { off = true; };
  }, [enabled, key]); // eslint-disable-line react-hooks/exhaustive-deps
  return enabled && state?.key === key ? state.value : undefined;
}

/**
 * Prüfregeln auf den geladenen Seiten mit dem Komponentenverzeichnis und den Instanzzahlen der ganzen Datei: dieselben
 * Befunde wie über das Volldokument (gleichnamige Komponenten anderer Seiten, Instanzen ausgeblendeter Komponenten).
 */
export function wholeFileLintContext(local: LintContext, idx: Pick<ComponentIndex, "components" | "instanceCounts">): LintContext {
  const byId = new Map<NodeId, ComponentStub>(idx.components.map((c) => [c.id, c]));
  return { ...local, componentNames: componentNameIndex(idx.components, (id) => byId.get(id)), instanceCounts: new Map(Object.entries(idx.instanceCounts)) };
}
