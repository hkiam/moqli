/**
 * Suche über Dateien, Projekte und Personen (Welle 11.1): Suchfeld der Startseite (⌘K setzt den Fokus)
 * und `useRemoteSearch` für weitere Quellen wie die Befehlspalette im Editor.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Spinner } from "@fluentui/react-components";
import { DocumentRegular, FolderRegular, PersonRegular, SearchRegular } from "@fluentui/react-icons";
import { api } from "./api.ts";
import { navigate } from "./router.ts";
import { createSearcher, SEARCH_GROUP_LABEL, searchHits, shouldSearch, type SearchHit, type SearchKind } from "./searchsource.ts";
import "./browser.css";

/** Entprellte Server-Suche: Treffer der letzten Eingabe; `loading`, solange eine Anfrage läuft */
export function useRemoteSearch(query: string): { hits: SearchHit[]; loading: boolean; error?: string | undefined } {
  const [state, setState] = useState<{ q: string; hits: SearchHit[]; error?: string | undefined }>({ q: "", hits: [] });
  const searcher = useMemo(() => createSearcher((q, signal) => api.search(q, signal), (q, r, error) => setState({ q, hits: searchHits(r), error })), []);
  useEffect(() => { searcher.run(query); }, [query, searcher]);
  useEffect(() => () => searcher.cancel(), [searcher]);
  return { hits: state.q === query ? state.hits : shouldSearch(query) ? state.hits : [], loading: shouldSearch(query) && state.q !== query, error: state.error };
}

export const SEARCH_ICON: Record<SearchKind, React.ReactNode> = { file: <DocumentRegular />, project: <FolderRegular />, person: <PersonRegular /> };

/** Suchfeld mit Trefferliste (Pfeiltasten, Enter, Escape) */
export function SearchBox() {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const { hits, loading, error } = useRemoteSearch(query);
  useEffect(() => { setActive(0); }, [hits]);

  // ⌘K / Strg+K setzt den Fokus ins Suchfeld (wie die Suche im Figma-Dateibrowser)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k") { e.preventDefault(); input.current?.focus(); input.current?.select(); setOpen(true); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const go = (h: SearchHit | undefined) => { if (!h) return; setOpen(false); setQuery(""); input.current?.blur(); navigate(h.href); };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setOpen(true); setActive((a) => Math.min(a + 1, hits.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
    else if (e.key === "Enter") { e.preventDefault(); go(hits[active]); }
    else if (e.key === "Escape") { e.preventDefault(); if (query) setQuery(""); else { setOpen(false); input.current?.blur(); } }
  };
  const show = open && shouldSearch(query);
  let lastKind: SearchKind | undefined;
  return (
    <div className="search-box" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOpen(false); }}>
      <SearchRegular className="search-icon" />
      <input ref={input} type="search" value={query} placeholder="Dateien, Projekte, Personen suchen" aria-label="Suchen"
        role="combobox" aria-expanded={show} aria-controls="search-results" aria-activedescendant={show && hits[active] ? `search-${hits[active]!.kind}-${hits[active]!.id}` : undefined}
        onFocus={() => setOpen(true)} onChange={(e) => { setQuery(e.target.value); setOpen(true); }} onKeyDown={onKey} />
      <kbd className="search-kbd" aria-hidden>⌘K</kbd>
      {show && (
        <ul id="search-results" role="listbox" className="search-results">
          {hits.map((h, i) => {
            const head = h.kind !== lastKind ? (lastKind = h.kind) : undefined;
            return [
              head && <li key={`h-${head}`} role="presentation" className="search-group">{SEARCH_GROUP_LABEL[head]}</li>,
              <li key={`${h.kind}-${h.id}`} id={`search-${h.kind}-${h.id}`} role="option" aria-selected={i === active} className={i === active ? "active" : ""}
                onMouseEnter={() => setActive(i)} onMouseDown={(e) => e.preventDefault()} onClick={() => go(h)}>
                <span className="search-kind">{SEARCH_ICON[h.kind]}</span>
                <span className="truncate">{h.label}</span>
                <small className="muted truncate">{h.detail}</small>
              </li>,
            ];
          })}
          {loading && !hits.length && <li role="presentation" className="search-empty"><Spinner size="extra-tiny" label="Suche …" /></li>}
          {!loading && !hits.length && <li role="presentation" className="search-empty">{error ?? `Nichts gefunden für „${query.trim()}“`}</li>}
        </ul>
      )}
    </div>
  );
}
