/**
 * Werkzeugfenster „Suchen und Ersetzen“ (⌘F): Texte oder Ebenennamen auf der Seite, in der Auswahl oder auf allen
 * Seiten finden, Treffer auswählen bzw. anspringen, alles ersetzen – Ebenennamen mit Mustern ({name}, {n}, {nn},
 * {parent} …), mit leerer Suche als Stapel-Umbenennen der Auswahl.
 *
 * Große Dateien (seitenweise geöffnet, docs/19 Phase 2.5): „Alle Seiten“ sucht auf dem Server (`remote`, gespeicherte
 * Version), Treffer nennen ihre Seite, ein Klick lädt sie und springt hin. Beim seitenweisen Bearbeiten (Strang M,
 * `live`) kommen die Treffer der geladenen Seiten aus dem Browser und die der übrigen aus dem Live-Stand des Servers;
 * „Alle ersetzen“ ersetzt dann auf dem Server über alle Seiten in einem Schritt (Rückgängig über den Server).
 */
import { useEffect, useMemo, useState } from "react";
import { Button, Checkbox, Input, Radio, RadioGroup, Select, Spinner } from "@fluentui/react-components";
import type { MoqliDocument, Node, NodeId, Op } from "@moqli/model";
import { findInPages, findMatches, findPattern, replaceOps, type FindHit, type FindOptions, type FindTarget } from "./findreplace.ts";
import type { FileSearchResult, LiveReplaceResult } from "./api.ts";
import { Modal } from "./ui.tsx";

const MAX_LIST = 200;
type Scope = "page" | "selection" | "all";
type Found = Pick<FileSearchResult, "total" | "hits">;

/** Suchen und Ersetzen über alle Seiten beim seitenweisen Bearbeiten (Server, Live-Stand) */
export interface LiveWholeFile {
  /** im Browser geladene Seiten (dort sucht der Browser selbst) */
  loaded: NodeId[];
  find(o: FindOptions, skip: NodeId[]): Promise<Found>;
  replace(o: FindOptions, replacement: string): Promise<LiveReplaceResult>;
}

export function FindReplace({ doc, children, pageId, pages, selection, editable, remote, live, onSelect, onJump, onApply, onReplaced, onClose }: {
  doc: MoqliDocument; children: Map<NodeId, Node[]>; pageId: NodeId; selection: NodeId[]; editable: boolean;
  /** sichtbare Seiten in Reihenfolge (Bereich „Alle Seiten“) */
  pages: { id: NodeId; name: string }[];
  /** Suche über alle Seiten auf dem Server (Dokument enthält nur die geladenen Seiten) */
  remote?: ((o: FindOptions) => Promise<Found>) | undefined;
  /** seitenweises Bearbeiten: übrige Seiten im Live-Stand des Servers suchen und dort ersetzen */
  live?: LiveWholeFile | undefined;
  onSelect(ids: NodeId[]): void;
  /** Treffer auf einer (evtl. noch nicht geladenen) Seite anspringen */
  onJump(id: NodeId, pageId: NodeId): void;
  onApply(ops: Op[], message: string): void;
  /** Ersetzen über alle Seiten auf dem Server ist fertig (bzw. fehlgeschlagen) */
  onReplaced?(r: LiveReplaceResult | Error): void;
  onClose(): void;
}) {
  const [target, setTarget] = useState<FindTarget>("text");
  const [query, setQuery] = useState("");
  const [replacement, setReplacement] = useState("");
  const [caseSensitive, setCase] = useState(false);
  const [wholeWord, setWhole] = useState(false);
  const [regex, setRegex] = useState(false);
  const [scope, setScope] = useState<Scope>(selection.length ? "selection" : "page");
  const pageIds = pages.map((p) => p.id);
  const roots = scope === "selection" && selection.length ? selection : scope === "all" ? pageIds : [pageId];
  const opts: FindOptions = { query, target, caseSensitive, wholeWord, regex };
  const invalid = !!query && !findPattern(opts);
  // seitenweises Bearbeiten: geladene Seiten im Browser, übrige im Live-Stand des Servers
  const wholeLive = scope === "all" && !!live;
  const useRemote = scope === "all" && (!!remote || wholeLive);
  const loadedIds = live ? pageIds.filter((id) => live.loaded.includes(id)) : [];
  const skip = live ? live.loaded : [];
  const local = useMemo(() => (useRemote && !wholeLive ? [] : wholeLive ? findInPages(doc, children, loadedIds, opts) : scope === "all" ? findInPages(doc, children, pageIds, opts) : findMatches(doc, children, roots, opts)),
    [useRemote, wholeLive, doc, children, roots.join(","), loadedIds.join(","), query, target, caseSensitive, wholeWord, regex]); // eslint-disable-line react-hooks/exhaustive-deps
  // Server-Suche kurz verzögert (Tippen), letzte Anfrage gewinnt
  const [found, setFound] = useState<{ key: string; result?: Found; error?: string }>();
  const [busy, setBusy] = useState(false);
  const [rev, setRev] = useState(0);
  const key = JSON.stringify([opts, skip, rev]);
  useEffect(() => {
    if (!useRemote || !query || invalid) return;
    const ask = wholeLive ? (o: FindOptions) => live!.find(o, skip) : remote;
    if (!ask) return;
    let off = false;
    const t = setTimeout(() => {
      ask(opts).then((result) => { if (!off) setFound({ key, result }); }, (e: Error) => { if (!off) setFound({ key, error: e.message }); });
    }, 250);
    return () => { off = true; clearTimeout(t); };
  }, [useRemote, key]); // eslint-disable-line react-hooks/exhaustive-deps
  const remoteNow = useRemote && found?.key === key ? found : undefined;
  const order = new Map(pageIds.map((id, i) => [id, i]));
  const hits: FindHit[] = wholeLive
    ? [...local, ...(remoteNow?.result?.hits ?? [])].sort((a, b) => (order.get(a.pageId ?? "") ?? 0) - (order.get(b.pageId ?? "") ?? 0))
    : useRemote ? remoteNow?.result?.hits ?? [] : local;
  const total = wholeLive ? local.length + (remoteNow?.result?.total ?? 0) : useRemote ? remoteNow?.result?.total ?? 0 : hits.length;
  const count = hits.reduce((s, h) => s + h.ranges.length, 0);
  const batch = target === "names" && !query && selection.length > 0;
  const pageName = new Map(pages.map((p) => [p.id, p.name]));
  // auf anderen Seiten lassen sich Treffer nicht gemeinsam auswählen
  const selectable = hits.filter((h) => !h.pageId || h.pageId === pageId);

  const replace = () => {
    if (wholeLive && !batch) {
      setBusy(true);
      live!.replace(opts, replacement).then((r) => { onReplaced?.(r); setRev((x) => x + 1); }, (e: Error) => onReplaced?.(e)).finally(() => setBusy(false));
      return;
    }
    const r = replaceOps(doc, children, roots, opts, replacement, batch ? selection : undefined);
    if (!r.ops.length) return;
    onApply(r.ops, batch ? `${r.count} Ebene(n) umbenannt.` : `${r.count} Treffer in ${r.ops.length} Ebene(n) ersetzt.`);
  };
  const pick = (h: FindHit) => (h.pageId && h.pageId !== pageId ? onJump(h.id, h.pageId) : onSelect([h.id]));

  return (
    <Modal title="Suchen und Ersetzen" onClose={onClose}>
      <div className="find-replace">
        <RadioGroup layout="horizontal" value={target} onChange={(_, d) => setTarget(d.value as FindTarget)} aria-label="Suchen in">
          <Radio value="text" label="Texte" /><Radio value="names" label="Ebenennamen" />
        </RadioGroup>
        <Input autoFocus value={query} placeholder={target === "names" ? "Name oder Teil davon (leer = Auswahl umbenennen)" : "Text suchen"} aria-label="Suchen" onChange={(_, d) => setQuery(d.value)} />
        {editable && <Input value={replacement} placeholder={target === "names" ? "Ersetzen durch, z. B. Karte/{nn}" : "Ersetzen durch"} aria-label="Ersetzen durch" onChange={(_, d) => setReplacement(d.value)} />}
        <div className="find-opts">
          <Checkbox size="medium" checked={caseSensitive} label="Groß/klein" onChange={(_, d) => setCase(!!d.checked)} />
          <Checkbox checked={wholeWord} label="Ganzes Wort" onChange={(_, d) => setWhole(!!d.checked)} />
          <Checkbox checked={regex} label="Regulärer Ausdruck" onChange={(_, d) => setRegex(!!d.checked)} />
          <Select size="small" value={scope} aria-label="Bereich" onChange={(_, d) => setScope(d.value as Scope)}>
            <option value="page">Diese Seite</option>
            <option value="all">Alle Seiten</option>
            <option value="selection" disabled={!selection.length}>Auswahl</option>
          </Select>
        </div>
        {target === "names" && <p className="hint">Muster: {"{name}"} bisheriger Name, {"{n}"}/{"{nn}"} Nummer, {"{parent}"} Elternebene, {"{type}"}, {"{w}"}×{"{h}"}.</p>}
        {useRemote && !wholeLive && <p className="hint" data-testid="find-remote">Große Datei: Die Suche über alle Seiten läuft auf dem Server (gespeicherte Version). Ein Treffer lädt seine Seite. Ersetzen ist beim Bearbeiten möglich.</p>}
        {wholeLive && <p className="hint" data-testid="find-live">Große Datei: Seiten, die nicht geladen sind, durchsucht der Server (aktueller Stand). „Alle ersetzen“ ersetzt auf allen Seiten in einem Schritt – ⌘Z nimmt ihn zurück.</p>}
        {invalid && <p className="hint error">Ungültiger regulärer Ausdruck.</p>}
        {remoteNow?.error && <p className="hint error">{remoteNow.error}</p>}
        <div className="find-actions">
          <span className="hint">{batch ? `${selection.length} gewählte Ebene(n) umbenennen` : !query ? "Suchbegriff eingeben" : useRemote && !remoteNow && !invalid ? <Spinner size="extra-tiny" label="Suche …" /> : `${count} Treffer in ${total} Ebene(n)${scope === "all" ? ` auf ${new Set(hits.map((h) => h.pageId)).size} Seite(n)` : ""}`}</span>
          {selectable.length > 0 && <Button size="small" onClick={() => onSelect(selectable.map((h) => h.id))}>{scope === "all" ? "Alle auf dieser Seite auswählen" : "Alle auswählen"}</Button>}
          {editable && (!useRemote || wholeLive) && (hits.length > 0 || batch) && <Button size="small" appearance="primary" disabled={(batch && !replacement.trim()) || busy || (wholeLive && !remoteNow)} onClick={replace}>{busy ? "Ersetzt …" : batch ? "Umbenennen" : "Alle ersetzen"}</Button>}
        </div>
        <ul className="find-hits">
          {hits.slice(0, MAX_LIST).map((h) => (
            <li key={h.id}><button type="button" onClick={() => pick(h)} title={h.name} data-find-hit={h.id}>
              {(target === "text" || h.pageId) && <small>{h.pageId && scope === "all" ? `${pageName.get(h.pageId) ?? ""}${target === "text" ? ` · ${h.name}` : ""}` : h.name}</small>}
              <span>{snippet(h.value, h.ranges[0]!)}</span>
            </button></li>
          ))}
          {total > Math.min(hits.length, MAX_LIST) && <li className="hint">… und {total - Math.min(hits.length, MAX_LIST)} weitere</li>}
        </ul>
      </div>
    </Modal>
  );
}

/** Ausschnitt um den ersten Treffer, Treffer hervorgehoben */
function snippet(v: string, [a, b]: [number, number]) {
  const from = Math.max(0, a - 24), to = Math.min(v.length, b + 40);
  return <>{from > 0 && "…"}{v.slice(from, a)}<mark>{v.slice(a, b)}</mark>{v.slice(b, to)}{to < v.length && "…"}</>;
}
