/** Live-Verbindung zu einer Datei: Präsenz und Kommentar-Ereignisse (Server-Sent Events). */
import { useEffect, useMemo, useRef, useState } from "react";
import { api, type Comment } from "./api.ts";
import { bellFeed } from "./sharedevents.ts";
import { markFileOpen } from "./tabcensus.ts";
import type { Node } from "@moqli/model";

export interface Presence {
  clientId: string;
  user: { id: string; name: string } | null;
  color: string;
  pageId?: string;
  selection?: string;
  following?: string;
  spotlight?: boolean;
  /** Telefon-Spiegelung (zeigt den Bildschirm einer anderen Verbindung derselben Person) */
  mirror?: boolean;
  /** letzte Änderung (Server-Zeit) */
  at?: number;
}

/** Agent (MCP/API), der gerade an der Datei arbeitet (Welle 10.5) – vom Server, läuft nach `expires` ab */
export interface AgentActivity {
  id: string; name: string; color: string; status: string;
  pageId?: string; nodeId?: string; rect?: { x: number; y: number; w: number; h: number };
  at: number; expires: number;
}

/** Sichtbarer Bereich einer anderen Verbindung, der man folgt */
export interface RemoteView { clientId: string; pageId: string; x: number; y: number; w: number; h: number }
export type ViewOut = Omit<RemoteView, "clientId">;

export type CommentEvent = { type: "created" | "updated"; comment: Comment } | { type: "deleted"; comment: { id: string; threadId: string | null } };

export interface RoundtripEvent { event: "version.created" | "dev_status.changed" | "code.linked" | "comment.created" | "a11y.changed" | "annotation.changed" | "review.requested" | "review.decided" | "review.updated" | "changeset" | "library"; version?: number; [k: string]: unknown }

export interface SyncEvent { type: "update"; update: string; clientId: string | null }
/** seitenweise (docs/19a 3.4): Update eines Docs bzw. geänderte Hülle einer Seite */
export interface DocSyncEvent { type: "ydoc"; docId: string; update: string; clientId: string | null }
export interface ClosureEvent { type: "yclosure"; pageId: string }
/**
 * Knoten-Update einer angesehenen Seite (Strang AH, Abo `view:`): geänderte Knoten als einfache Objekte, entfernte als
 * Kennungen; `seq`/`prev` fortlaufend je Seite, `reload` = Ansicht neu holen
 */
export interface ViewPatchEvent { type: "yview"; pageId: string; seq: number; prev: number; reload?: boolean; upsert?: Node[]; remove?: string[]; paths?: Record<string, string> }
export interface LiveStateEvent {
  type: "livestate"; changed: boolean; baseVersion?: number; reset?: boolean;
  /** Format gewechselt (seitenweise bzw. wieder eine Datei) */ paged?: boolean;
  /** Knotenformat der Seiten-Docs gewechselt (`compact1` bzw. `v1`, Strang Z) */ format?: string;
}

/** Zeigerpositionen der anderen (Live-Cursor) – eigener kleiner Speicher, damit nicht der ganze Viewer neu rendert */
export interface RemoteCursor { clientId: string; pageId: string; x: number; y: number; at: number; /** Cursor-Chat */ chat?: string }
export function createCursorStore() {
  let list: RemoteCursor[] = [];
  const listeners = new Set<() => void>();
  return {
    get: () => list,
    set(c: { clientId: string; pageId: string | null; x?: number; y?: number; chat?: string }) {
      const rest = list.filter((o) => o.clientId !== c.clientId);
      list = c.pageId !== null && c.x !== undefined && c.y !== undefined ? [...rest, { clientId: c.clientId, pageId: c.pageId, x: c.x, y: c.y, at: Date.now(), ...(c.chat ? { chat: c.chat } : {}) }] : rest;
      for (const l of listeners) l();
    },
    subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; },
  };
}
export type CursorStore = ReturnType<typeof createCursorStore>;

/** Wechsel der gefolgten Person in eine andere Datei (`next`: ihre Verbindung dort) */
export interface Handoff { clientId: string; fileId: string; pageId?: string; nodeId?: string; next: string; spotlight?: boolean }

export function useLive(fileId: string, state: { pageId: string | undefined; selection: string | undefined; following?: string | undefined; spotlight?: boolean; mirror?: boolean }, onComment: (e: CommentEvent) => void, onRoundtrip?: (e: RoundtripEvent) => void, onSync?: (e: SyncEvent | DocSyncEvent | ClosureEvent | ViewPatchEvent | LiveStateEvent | { type: "connected" }) => void, onView?: (v: RemoteView) => void, opts: { clientId?: string; onHandoff?: (h: Handoff) => void } = {}) {
  // vorgegebene Verbindung: die gefolgte Person kommt aus einer anderen Datei, die Folgenden kennen diese ID schon
  const clientId = useMemo(() => opts.clientId ?? crypto.randomUUID(), []); // eslint-disable-line react-hooks/exhaustive-deps
  const handoffCb = useRef(opts.onHandoff);
  handoffCb.current = opts.onHandoff;
  const [presence, setPresence] = useState<Presence[]>([]);
  const [agents, setAgents] = useState<AgentActivity[]>([]);
  const [connected, setConnected] = useState(false);
  const cursors = useMemo(() => createCursorStore(), []);
  // Eigene Zeigerposition: höchstens alle 50 ms, die jeweils neueste gewinnt
  const cursorOut = useRef<{ pending?: { pageId: string; x: number; y: number } | null; timer?: number; last?: { pageId: string; x: number; y: number } | null; chat?: string }>({});
  const sendCursor = useMemo(() => (pos: { pageId: string; x: number; y: number } | null) => {
    const c = cursorOut.current;
    c.pending = pos;
    c.last = pos;
    if (c.timer) return;
    const flush = () => {
      const p = c.pending;
      c.timer = undefined;
      if (p === undefined) return;
      c.pending = undefined;
      api.cursor(fileId, { clientId, ...(p ?? {}), ...(p && c.chat ? { chat: c.chat } : {}) }).catch(() => {});
      c.timer = window.setTimeout(flush, 50);
    };
    flush();
  }, [fileId, clientId]);
  /** Cursor-Chat: Text am eigenen Zeiger (leer = beenden); geht mit jeder Zeigerposition mit */
  const sendChat = useMemo(() => (text: string | undefined) => {
    cursorOut.current.chat = text?.slice(0, 160) || undefined;
    const last = cursorOut.current.last;
    if (last) sendCursor(last);
  }, [sendCursor]);
  // Eigene Ansicht für Folgende: höchstens alle 80 ms, die neueste gewinnt
  const viewOut = useRef<{ pending?: ViewOut; timer?: number }>({});
  const sendView = useMemo(() => (v: ViewOut) => {
    const c = viewOut.current;
    c.pending = v;
    if (c.timer) return;
    const flush = () => {
      const p = c.pending;
      c.timer = undefined;
      if (!p) return;
      c.pending = undefined;
      api.view(fileId, { clientId, ...p }).catch(() => {});
      c.timer = window.setTimeout(flush, 80);
    };
    flush();
  }, [fileId, clientId]);
  const viewCb = useRef(onView);
  viewCb.current = onView;
  const latest = useRef(state);
  latest.current = state;
  const commentCb = useRef(onComment);
  commentCb.current = onComment;
  const rtCb = useRef(onRoundtrip);
  rtCb.current = onRoundtrip;
  const syncCb = useRef(onSync);
  syncCb.current = onSync;

  const send = () => {
    const { pageId, selection, following, spotlight, mirror } = latest.current;
    api.presence(fileId, { clientId, ...(pageId ? { pageId } : {}), ...(selection ? { selection } : {}), ...(following ? { following } : {}), ...(spotlight ? { spotlight } : {}), ...(mirror ? { mirror } : {}) }).catch(() => {});
  };

  useEffect(() => {
    // bell=1: Glocken-Ereignisse kommen mit (Strang AB) – führt dieser Tab die Glocke, braucht er keine zweite Verbindung
    const es = new EventSource(`/api/files/${fileId}/live?clientId=${clientId}&bell=1`);
    // Quelle für die Glocke erst ab dem ersten `bell.hello`; endet der Strom endgültig, gibt der Tab sie ab (Review 28.11.)
    const relay = bellFeed.attach();
    const unmark = markFileOpen();
    const detach = () => { relay.detach(); unmark(); };
    es.addEventListener("bell.hello", () => relay.open());
    es.addEventListener("error", () => { if (es.readyState === EventSource.CLOSED) relay.detach(); });
    for (const t of ["hello", "notification", "read"]) es.addEventListener(`bell.${t}`, (e) => bellFeed.emit(t, (e as MessageEvent<string>).data));
    es.addEventListener("hello", () => { setConnected(true); send(); syncCb.current?.({ type: "connected" }); });
    es.addEventListener("yupdate", (e) => { const d = JSON.parse((e as MessageEvent<string>).data) as { update: string; clientId: string | null }; syncCb.current?.({ type: "update", ...d }); });
    es.addEventListener("ydoc", (e) => { const d = JSON.parse((e as MessageEvent<string>).data) as { docId: string; update: string; clientId: string | null }; syncCb.current?.({ type: "ydoc", ...d }); });
    es.addEventListener("yview", (e) => syncCb.current?.({ type: "yview", ...(JSON.parse((e as MessageEvent<string>).data) as Omit<ViewPatchEvent, "type">) }));
    es.addEventListener("yclosure", (e) => { const d = JSON.parse((e as MessageEvent<string>).data) as { pageId: string }; syncCb.current?.({ type: "yclosure", pageId: d.pageId }); });
    es.addEventListener("livestate", (e) => syncCb.current?.({ type: "livestate", ...(JSON.parse((e as MessageEvent<string>).data) as Omit<LiveStateEvent, "type">) }));
    es.addEventListener("presence", (e) => setPresence(JSON.parse((e as MessageEvent<string>).data) as Presence[]));
    es.addEventListener("agents", (e) => setAgents(JSON.parse((e as MessageEvent<string>).data) as AgentActivity[]));
    es.addEventListener("cursor", (e) => cursors.set(JSON.parse((e as MessageEvent<string>).data) as { clientId: string; pageId: string | null; x?: number; y?: number; chat?: string }));
    es.addEventListener("view", (e) => viewCb.current?.(JSON.parse((e as MessageEvent<string>).data) as RemoteView));
    es.addEventListener("handoff", (e) => handoffCb.current?.(JSON.parse((e as MessageEvent<string>).data) as Handoff));
    es.addEventListener("comment", (e) => commentCb.current(JSON.parse((e as MessageEvent<string>).data) as CommentEvent));
    es.addEventListener("roundtrip", (e) => rtCb.current?.(JSON.parse((e as MessageEvent<string>).data) as RoundtripEvent));
    es.addEventListener("library", (e) => rtCb.current?.({ event: "library", ...(JSON.parse((e as MessageEvent<string>).data) as { libraryId: string; version: number }) }));
    es.addEventListener("changeset", (e) => rtCb.current?.({ event: "changeset", ...(JSON.parse((e as MessageEvent<string>).data) as { id: string; status: string }) }));
    es.onerror = () => setConnected(false);
    return () => { detach(); es.close(); };
  }, [fileId, clientId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (connected) send(); }, [state.pageId, state.selection, state.following, state.spotlight, state.mirror, connected]); // eslint-disable-line react-hooks/exhaustive-deps

  return { clientId, presence, agents, connected, cursors, sendCursor, sendView, sendChat, myCursor: () => cursorOut.current.last };
}
