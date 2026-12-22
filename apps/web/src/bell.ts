/**
 * Glocke (Welle 11.5) ohne React: Zustand der Benachrichtigungen, Live-Ereignisse vom Server einarbeiten,
 * gelesen markieren (sofort lokal, der Server bestätigt den Zähler).
 */

export type NotificationKind = "mention" | "reply" | "review" | "library";
export interface NotificationItem {
  id: string; kind: NotificationKind; title: string; body: string; link: string;
  file: { id: string; name: string } | null; actor: { id: string; name: string } | null;
  createdAt: string; read: boolean;
}

export const KIND_LABEL: Record<NotificationKind, string> = { mention: "Erwähnung", reply: "Antwort", review: "Freigabe", library: "Bibliothek" };

export type BellFilter = "all" | "unread";

export interface BellState { items: NotificationItem[]; unread: number; loaded: boolean }
export const EMPTY_BELL: BellState = { items: [], unread: 0, loaded: false };

/** Ereignisse aus `/api/me/events` */
export type BellEvent =
  | { type: "hello"; unread: number }
  | { type: "notification"; notification: NotificationItem | null; unread: number }
  | { type: "read"; unread: number; ids?: string[]; all?: boolean; read?: boolean };

export function applyBellEvent(s: BellState, e: BellEvent): BellState {
  switch (e.type) {
    case "hello": return { ...s, unread: e.unread };
    case "notification": {
      const n = e.notification;
      const items = n && !s.items.some((x) => x.id === n.id) ? [n, ...s.items].slice(0, 100) : s.items;
      return { ...s, items, unread: e.unread };
    }
    case "read": {
      const read = e.read !== false;
      const ids = new Set(e.ids ?? []);
      const items = e.all !== undefined ? s.items.map((x) => (x.read === e.all ? x : { ...x, read: e.all! })) : s.items.map((x) => (ids.has(x.id) ? { ...x, read } : x));
      return { ...s, items, unread: e.unread };
    }
  }
}

/** Lokal als gelesen markieren (bevor der Server antwortet) */
export function markLocal(s: BellState, sel: { ids?: string[]; all?: boolean }): BellState {
  const ids = new Set(sel.ids ?? []);
  let changed = 0;
  const items = s.items.map((x) => {
    if (x.read || !(sel.all || ids.has(x.id))) return x;
    changed++;
    return { ...x, read: true };
  });
  return { ...s, items, unread: sel.all ? 0 : Math.max(0, s.unread - changed) };
}

export function visibleItems(s: BellState, filter: BellFilter): NotificationItem[] {
  return filter === "unread" ? s.items.filter((x) => !x.read) : s.items;
}

/** Zähler am Symbol: ab 100 „99+“, ohne Ungelesene nichts */
export const badgeText = (n: number) => (n <= 0 ? "" : n > 99 ? "99+" : String(n));

/** SSE-Nachricht (Ereignisname und JSON) in ein BellEvent übersetzen; Unbekanntes liefert undefined */
export function parseBellEvent(type: string, data: string): BellEvent | undefined {
  let d: Record<string, unknown>;
  try { d = JSON.parse(data) as Record<string, unknown>; } catch { return undefined; }
  if (typeof d.unread !== "number") return undefined;
  if (type === "hello") return { type, unread: d.unread };
  if (type === "notification") return { type, unread: d.unread, notification: (d.notification ?? null) as NotificationItem | null };
  if (type === "read") return { type, unread: d.unread, ...(Array.isArray(d.ids) ? { ids: d.ids as string[] } : {}), ...(typeof d.all === "boolean" ? { all: d.all } : {}), ...(typeof d.read === "boolean" ? { read: d.read } : {}) };
  return undefined;
}
