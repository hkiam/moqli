/**
 * Glocke (Welle 11.5) im Editor-Kopf und auf der Startseite: Ungelesen-Zähler, Liste mit Erwähnungen, Antworten,
 * Freigaben und Bibliotheks-Updates, „Alle als gelesen markieren“. Live über `/api/me/events` (SSE, eine Verbindung für alle Tabs: sharedevents.ts); ein Klick
 * markiert gelesen und öffnet das Ziel. Logik in `bell.ts`.
 */
import { useCallback, useEffect, useState } from "react";
import { Button, Popover, PopoverSurface, PopoverTrigger, Spinner, ToggleButton, Tooltip } from "@fluentui/react-components";
import { AlertRegular, BookRegular, CheckmarkCircleRegular, CheckmarkRegular, CommentRegular, MentionRegular } from "@fluentui/react-icons";
import { api } from "./api.ts";
import { applyBellEvent, badgeText, EMPTY_BELL, KIND_LABEL, markLocal, parseBellEvent, visibleItems, type BellFilter, type BellState, type NotificationKind } from "./bell.ts";
import { navigate } from "./router.ts";
import { useSession } from "./session.tsx";
import { bellFeed, browserEnv, startSharedEvents } from "./sharedevents.ts";
import { relTime } from "./ui.tsx";
import "./browser.css";

const KIND_ICON: Record<NotificationKind, React.ReactNode> = { mention: <MentionRegular />, reply: <CommentRegular />, review: <CheckmarkCircleRegular />, library: <BookRegular /> };

/** Zustand der Glocke mit Live-Aktualisierung (eine Verbindung für alle Tabs, sharedevents.ts) */
function useBell() {
  const [state, setState] = useState<BellState>(EMPTY_BELL);
  const userId = useSession().me.user?.id ?? "";
  const load = useCallback(() => api.notifications().then((r) => setState({ items: r.items, unread: r.unread, loaded: true })).catch(() => setState((s) => ({ ...s, loaded: true }))), []);
  useEffect(() => {
    void load();
    const env = browserEnv(bellFeed);
    if (!env) return;
    return startSharedEvents({
      url: "/api/me/events", key: `bell:${userId}`, events: ["hello", "notification", "read"], env,
      onEvent: (type, data) => { const e = parseBellEvent(type, data); if (e) setState((s) => applyBellEvent(s, e)); },
      // nach Verbindungsabbruch bzw. Wechsel des führenden Tabs: Liste neu holen (Einträge aus der Zwischenzeit)
      onResync: () => void load(),
      onRole: (role) => { (window as { __moqliBell?: { role: string } }).__moqliBell = { role }; },
    });
  }, [load, userId]);
  const markRead = useCallback((sel: { ids?: string[]; all?: boolean }) => {
    setState((s) => markLocal(s, sel));
    void api.markNotificationsRead(sel).then((r) => setState((s) => ({ ...s, unread: r.unread })), () => void load());
  }, [load]);
  return { state, markRead, reload: load };
}

export function NotificationBell({ size = "medium" }: { size?: "small" | "medium" }) {
  const { state, markRead, reload } = useBell();
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<BellFilter>("all");
  const list = visibleItems(state, filter);
  const badge = badgeText(state.unread);
  useEffect(() => { if (open) void reload(); }, [open, reload]);

  const go = (id: string, link: string, read: boolean) => {
    if (!read) markRead({ ids: [id] });
    setOpen(false);
    navigate(link);
  };
  const label = state.unread ? `Benachrichtigungen (${state.unread} ungelesen)` : "Benachrichtigungen";
  return (
    <Popover open={open} onOpenChange={(_, d) => setOpen(d.open)} positioning="below-end" trapFocus>
      <PopoverTrigger disableButtonEnhancement>
        <Tooltip content={label} relationship="label">
          <Button appearance="subtle" size={size} className="bell-button" aria-label={label}
            icon={<span className="bell-icon"><AlertRegular />{badge && <span className="bell-badge" aria-hidden>{badge}</span>}</span>} />
        </Tooltip>
      </PopoverTrigger>
      <PopoverSurface className="bell-surface" aria-label="Benachrichtigungen">
        <div className="bell-head">
          <strong>Benachrichtigungen</strong>
          <div className="spacer" />
          <ToggleButton size="small" appearance="subtle" checked={filter === "unread"} onClick={() => setFilter(filter === "unread" ? "all" : "unread")}>Nur ungelesene</ToggleButton>
          <Tooltip content="Alle als gelesen markieren" relationship="label">
            <Button size="small" appearance="subtle" icon={<CheckmarkRegular />} disabled={!state.unread} onClick={() => markRead({ all: true })} aria-label="Alle als gelesen markieren" />
          </Tooltip>
        </div>
        {!state.loaded ? <div className="bell-empty"><Spinner size="tiny" /></div> : list.length === 0 ? (
          <div className="bell-empty">
            <AlertRegular className="empty-icon" />
            <span>{filter === "unread" ? "Alles gelesen." : "Noch keine Benachrichtigungen. Hier erscheinen Erwähnungen, Antworten, Freigaben und Bibliotheks-Updates."}</span>
          </div>
        ) : (
          <ul className="bell-list">
            {list.map((n) => (
              <li key={n.id} className={n.read ? "" : "unread"}>
                <button type="button" onClick={() => go(n.id, n.link, n.read)}>
                  <span className={`bell-kind bell-${n.kind}`} title={KIND_LABEL[n.kind]}>{KIND_ICON[n.kind]}</span>
                  <span className="bell-text">
                    <span className="bell-title">{n.title}</span>
                    {n.body && <span className="bell-body">{n.body}</span>}
                    <small className="muted">{KIND_LABEL[n.kind]} · {relTime(n.createdAt)}</small>
                  </span>
                  {!n.read && <span className="bell-dot" aria-label="ungelesen" />}
                </button>
              </li>
            ))}
          </ul>
        )}
      </PopoverSurface>
    </Popover>
  );
}
