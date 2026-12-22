/**
 * Live-Cursor der anderen auf derselben Seite: Pfeil in ihrer Farbe mit Namen. Liegt als Ebene über der
 * Zeichenfläche und rendert nur bei Zeiger- oder Ansichtsänderungen neu (nicht der ganze Viewer).
 */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { ViewStore } from "./CanvasView.tsx";
import type { CursorStore, Presence } from "./live.ts";

/** Nach so langer Ruhe wird ein Cursor ausgeblendet */
const IDLE_MS = 30_000;

export function LiveCursors({ store, cursors, presence, pageId, self }: { store: ViewStore; cursors: CursorStore; presence: Presence[]; pageId: string | undefined; self: string }) {
  const v = useSyncExternalStore(store.subscribe, store.get);
  const list = useSyncExternalStore(cursors.subscribe, cursors.get);
  // Ruhende Cursor regelmäßig ausblenden
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 5000); return () => clearInterval(t); }, []);
  const who = new Map(presence.map((p) => [p.clientId, p]));
  return (
    <div className="pins live-cursors" aria-hidden>
      {list.filter((c) => c.clientId !== self && c.pageId === pageId && who.has(c.clientId) && now - c.at < IDLE_MS).map((c) => {
        const p = who.get(c.clientId)!;
        return (
          <div key={c.clientId} className="live-cursor" style={{ transform: `translate(${(c.x - v.x) * v.zoom}px, ${(c.y - v.y) * v.zoom}px)`, color: p.color }}>
            <svg width="18" height="18" viewBox="0 0 18 18"><path d="M1 1l6 15 2.2-6.3L15.5 7.5z" fill="currentColor" stroke="white" strokeWidth="1.2" strokeLinejoin="round" /></svg>
            {c.chat
              ? <span className="cursor-chat" style={{ background: p.color }}><b>{p.user?.name ?? "Gast"}</b>{c.chat}</span>
              : <span style={{ background: p.color }}>{p.user?.name ?? "Gast"}</span>}
          </div>
        );
      })}
    </div>
  );
}

/**
 * Cursor-Chat (/): Eingabe am eigenen Zeiger; jeder Tastendruck geht live an die anderen. Enter lässt die Nachricht
 * noch ein paar Sekunden stehen, Esc oder Verlassen des Felds beendet sofort.
 */
export function CursorChatInput({ store, at, color, onText, onClose }: { store: ViewStore; at: { x: number; y: number }; color: string; onText(t: string | undefined): void; onClose(): void }) {
  const v = useSyncExternalStore(store.subscribe, store.get);
  const [text, setText] = useState("");
  const timer = useRef<number>(undefined);
  useEffect(() => () => { clearTimeout(timer.current); onText(undefined); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="pins" style={{ pointerEvents: "none" }}>
      <div className="live-cursor cursor-chat-input" style={{ transform: `translate(${(at.x - v.x) * v.zoom}px, ${(at.y - v.y) * v.zoom}px)` }}>
        <input autoFocus maxLength={160} value={text} placeholder="Nachricht …" aria-label="Cursor-Chat" style={{ background: color, pointerEvents: "auto" }}
          onChange={(e) => { setText(e.target.value); onText(e.target.value); clearTimeout(timer.current); }}
          onBlur={onClose}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Escape") onClose();
            if (e.key === "Enter") { const t = text; setText(""); if (t.trim()) { onText(t); clearTimeout(timer.current); timer.current = window.setTimeout(() => onText(undefined), 5000); } else onClose(); }
          }} />
      </div>
    </div>
  );
}
