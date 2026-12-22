/**
 * Suche über Dateien, Projekte und Personen (Welle 11.1) – ohne React, damit testbar.
 * Die Startseite und die Befehlspalette (⌘K) fragen den Server entprellt; ältere Antworten werden verworfen.
 */

export interface SearchResult {
  files: { id: string; name: string; projectId: string; project: string; updatedAt: string; version: number }[];
  projects: { id: string; name: string; orgId: string; fileCount: number }[];
  people: { id: string; name: string; email: string }[];
}

export type SearchKind = "file" | "project" | "person";
export interface SearchHit { kind: SearchKind; id: string; label: string; detail: string; href: string }

export const SEARCH_KIND_LABEL: Record<SearchKind, string> = { file: "Datei", project: "Projekt", person: "Person" };
export const SEARCH_GROUP_LABEL: Record<SearchKind, string> = { file: "Dateien", project: "Projekte", person: "Personen" };

/** Ab so vielen Zeichen fragt die Suche den Server */
export const SEARCH_MIN = 2;
/** Wartezeit nach der letzten Eingabe */
export const SEARCH_DELAY = 220;

export const shouldSearch = (q: string) => q.trim().length >= SEARCH_MIN;

/** Ziel für eine Person: Dateien, die sie angelegt hat (Startseite mit Filter) */
export const personHref = (id: string, name: string) => `/?person=${encodeURIComponent(id)}&name=${encodeURIComponent(name)}`;

/** Ergebnis als flache Liste in fester Reihenfolge: Dateien, Projekte, Personen */
export function searchHits(r: SearchResult | undefined): SearchHit[] {
  if (!r) return [];
  return [
    ...r.files.map((f) => ({ kind: "file" as const, id: f.id, label: f.name, detail: f.project, href: `/file/${f.id}` })),
    ...r.projects.map((p) => ({ kind: "project" as const, id: p.id, label: p.name, detail: `${p.fileCount} ${p.fileCount === 1 ? "Datei" : "Dateien"}`, href: `/project/${p.id}` })),
    ...r.people.map((u) => ({ kind: "person" as const, id: u.id, label: u.name, detail: u.email, href: personHref(u.id, u.name) })),
  ];
}

/**
 * Entprellte Suche: `run(q)` wartet `delay` ms auf weitere Eingaben, bricht die vorige Anfrage ab
 * und meldet nur das Ergebnis der letzten Eingabe. Zu kurze Eingaben melden sofort `undefined`.
 */
export function createSearcher(
  fetcher: (q: string, signal: AbortSignal) => Promise<SearchResult>,
  onResult: (q: string, r: SearchResult | undefined, error?: string) => void,
  delay = SEARCH_DELAY,
  timers: { set: (fn: () => void, ms: number) => unknown; clear: (h: unknown) => void } = { set: (fn, ms) => setTimeout(fn, ms), clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>) },
) {
  let timer: unknown, ctrl: AbortController | undefined, seq = 0;
  const cancel = () => { if (timer !== undefined) timers.clear(timer); timer = undefined; ctrl?.abort(); ctrl = undefined; };
  return {
    run(q: string) {
      cancel();
      const mine = ++seq;
      if (!shouldSearch(q)) { onResult(q, undefined); return; }
      timer = timers.set(() => {
        timer = undefined;
        const c = (ctrl = new AbortController());
        fetcher(q.trim(), c.signal).then(
          (r) => { if (mine === seq) onResult(q, r); },
          (e: Error) => { if (mine === seq && !c.signal.aborted) onResult(q, undefined, e.message); },
        );
      }, delay);
    },
    cancel() { seq++; cancel(); },
  };
}
