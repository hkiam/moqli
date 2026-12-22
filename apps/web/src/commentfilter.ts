/**
 * Kommentarliste (Welle 13.3): ungelesen, Filter (ungelesen, nur meine, aktuelle Seite, erledigte), Suche und
 * Sortierung – reine Logik ohne React, damit sie testbar bleibt.
 */
import type { Comment, CommentReads } from "./api.ts";

export interface ThreadLike { root: Comment; replies: Comment[] }

export type CommentSort = "newest" | "oldest" | "unread" | "page";
export const SORT_LABEL: Record<CommentSort, string> = { newest: "Neueste zuerst", oldest: "Älteste zuerst", unread: "Ungelesene zuerst", page: "Nach Seite" };

export interface CommentFilter {
  unread: boolean;
  /** Fäden, an denen ich beteiligt bin: begonnen, geantwortet oder erwähnt */
  mine: boolean;
  /** nur die aktuelle Seite */
  page: boolean;
  resolved: boolean;
}
export const NO_FILTER: CommentFilter = { unread: false, mine: false, page: false, resolved: false };

/** Filter und Sortierung der Kommentarliste – für die Sitzung gemerkt, damit sie das Schließen des Panels überstehen (Nachlese) */
export interface CommentView { filter: CommentFilter; sort: CommentSort }
const VIEW_KEY = "moqli.comments.view";
type Store = Pick<Storage, "getItem" | "setItem">;

/** Speicher der Sitzung (Browser-Tab); in privaten Fenstern oder ohne Browser `undefined` */
export function sessionStore(): Store | undefined {
  try { return typeof sessionStorage === "undefined" ? undefined : sessionStorage; } catch { return undefined; }
}

export function readCommentView(store: Store | undefined): CommentView {
  const fallback: CommentView = { filter: NO_FILTER, sort: "newest" };
  try {
    const raw = JSON.parse(store?.getItem(VIEW_KEY) ?? "null") as Partial<{ filter: Partial<Record<keyof CommentFilter, unknown>>; sort: unknown }> | null;
    if (!raw || typeof raw !== "object") return fallback;
    const f = raw.filter ?? {};
    return {
      filter: { unread: f.unread === true, mine: f.mine === true, page: f.page === true, resolved: f.resolved === true },
      sort: typeof raw.sort === "string" && Object.hasOwn(SORT_LABEL, raw.sort) ? raw.sort as CommentSort : "newest",
    };
  } catch { return fallback; }
}

export function writeCommentView(store: Store | undefined, view: CommentView): void {
  try { store?.setItem(VIEW_KEY, JSON.stringify(view)); } catch { /* Speicher voll oder gesperrt: dann eben nicht merken */ }
}

/** Zahl der aktiven Einschränkungen (für die Markierung am Filterknopf); „Erledigte zeigen“ erweitert und zählt nicht */
export const activeFilters = (f: CommentFilter) => Number(f.unread) + Number(f.mine) + Number(f.page);

/** Letzte Aktivität eines Fadens (neueste Antwort oder der Faden selbst) */
export function lastActivity(t: ThreadLike): string {
  let at = t.root.createdAt;
  for (const r of t.replies) if (r.createdAt > at) at = r.createdAt;
  return at;
}

/**
 * Ungelesen: jemand anderes hat nach meinem letzten Lesen (und nach dem Stichtag) geschrieben. Ohne Konto oder
 * ohne Stichtag ist nichts ungelesen.
 */
export function isUnread(t: ThreadLike, me: string | undefined, reads: CommentReads | undefined): boolean {
  if (!me || !reads?.since) return false;
  const seen = reads.reads[t.root.id];
  const after = seen && seen > reads.since ? seen : reads.since;
  return [t.root, ...t.replies].some((c) => c.author?.id !== me && c.createdAt > after);
}

export function unreadIds(threads: ThreadLike[], me: string | undefined, reads: CommentReads | undefined): Set<string> {
  return new Set(threads.filter((t) => isUnread(t, me, reads)).map((t) => t.root.id));
}

const involves = (t: ThreadLike, me: string) => [t.root, ...t.replies].some((c) => c.author?.id === me || c.mentions.includes(me));

/** Suche: Text aller Kommentare, Namen der Verfassenden und Dateinamen der Anhänge; mehrere Wörter müssen alle vorkommen */
export function matchesQuery(t: ThreadLike, query: string, pageName?: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = [pageName ?? "", ...[t.root, ...t.replies].flatMap((c) => [c.body, c.author?.name ?? "", c.agent?.name ?? "", ...(c.attachments ?? []).map((a) => a.name)])].join("\n").toLowerCase();
  return words.every((w) => hay.includes(w));
}

export interface ListOptions {
  filter: CommentFilter; query: string; sort: CommentSort;
  me: string | undefined; pageId: string | undefined; unread: Set<string>;
  /** Seiten in Dokumentreihenfolge (für „Nach Seite“ und die Suche nach Seitennamen) */
  pages: Map<string, string>;
}

export function listThreads<T extends ThreadLike>(threads: T[], o: ListOptions): T[] {
  const f = o.filter;
  const out = threads.filter((t) => (f.resolved || !t.root.resolved)
    && (!f.unread || o.unread.has(t.root.id))
    && (!f.mine || (!!o.me && involves(t, o.me)))
    && (!f.page || t.root.pageId === o.pageId)
    && matchesQuery(t, o.query, t.root.pageId ? o.pages.get(t.root.pageId) : undefined));
  const newest = (a: T, b: T) => lastActivity(b).localeCompare(lastActivity(a));
  const order = [...o.pages.keys()];
  const pageIndex = (t: T) => { const i = t.root.pageId ? order.indexOf(t.root.pageId) : -1; return i < 0 ? order.length : i; };
  const cmp: Record<CommentSort, (a: T, b: T) => number> = {
    newest,
    oldest: (a, b) => a.root.createdAt.localeCompare(b.root.createdAt),
    unread: (a, b) => Number(o.unread.has(b.root.id)) - Number(o.unread.has(a.root.id)) || newest(a, b),
    page: (a, b) => pageIndex(a) - pageIndex(b) || newest(a, b),
  };
  return out.sort(cmp[o.sort]);
}

/** Gruppen für „Nach Seite“: aufeinanderfolgende Fäden derselben Seite mit Überschrift */
export function groupByPage<T extends ThreadLike>(list: T[], pages: Map<string, string>): { pageId: string | null; name: string; threads: T[] }[] {
  const groups: { pageId: string | null; name: string; threads: T[] }[] = [];
  for (const t of list) {
    const id = t.root.pageId;
    const last = groups[groups.length - 1];
    if (last && last.pageId === id) last.threads.push(t);
    else groups.push({ pageId: id, name: (id && pages.get(id)) || "Ohne Seite", threads: [t] });
  }
  return groups;
}

/** Größe lesbar (Anhänge) */
export function fmtSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toLocaleString("de-DE", { maximumFractionDigits: 1 })} MB`;
}

export const isImage = (mime: string) => /^image\/(png|jpeg|gif|webp)$/.test(mime);
