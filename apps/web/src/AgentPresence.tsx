/**
 * Agenten von außen sichtbar (Welle 10.5): Agenten, die über MCP bzw. die API an der Datei arbeiten, erscheinen
 * - auf der Fläche mit eigenem Cursor (Bot-Symbol, Name, Status) am Bereich, an dem sie arbeiten (gestrichelt umrandet),
 * - in einer Statuszeile oben auf der Fläche („Claude baut Screen „Anmelden““, Klick zeigt den Bereich),
 * - im Kopf bei den Avataren.
 * Vorschläge bleiben im Review; das hier ist nur Anzeige. Abgelaufene Agenten blendet der Browser auch selbst aus.
 */
import { useEffect, useState, useSyncExternalStore } from "react";
import { Tooltip } from "@fluentui/react-components";
import { BotRegular } from "@fluentui/react-icons";
import type { ViewStore } from "./CanvasView.tsx";
import type { AgentActivity } from "./live.ts";

/** noch gültige Agenten (Server-Zeit und Uhr des Browsers können etwas abweichen: großzügig) */
function useActive(agents: AgentActivity[]): AgentActivity[] {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!agents.length) return;
    const t = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(t);
  }, [agents.length]);
  return agents.filter((a) => a.expires + 5000 > now);
}

/** Text der Statuszeile: „Claude baut Screen …“ */
export const agentLine = (a: Pick<AgentActivity, "name" | "status">) => `${a.name} ${a.status}`;

export function AgentCursors({ store, agents, pageId, onFocus }: { store: ViewStore; agents: AgentActivity[]; pageId: string | undefined; onFocus?(a: AgentActivity): void }) {
  const v = useSyncExternalStore(store.subscribe, store.get);
  const active = useActive(agents);
  if (!active.length) return null;
  const here = active.filter((a) => a.pageId === pageId && a.rect);
  return (
    <>
      <div className="pins agent-cursors" aria-hidden>
        {here.map((a) => {
          const r = a.rect!;
          const x = (r.x - v.x) * v.zoom, y = (r.y - v.y) * v.zoom, w = r.w * v.zoom, h = r.h * v.zoom;
          return (
            <div key={a.id}>
              <div className="agent-area" style={{ transform: `translate(${x}px, ${y}px)`, width: w, height: h, borderColor: a.color }} />
              {/* Cursor zeigt in den Bereich (oben, etwas eingerückt) */}
              <div className="live-cursor agent-cursor" style={{ transform: `translate(${x + Math.min(w * 0.5, 48)}px, ${y + Math.min(h * 0.25, 24)}px)`, color: a.color }}>
                <svg width="18" height="18" viewBox="0 0 18 18"><path d="M1 1l6 15 2.2-6.3L15.5 7.5z" fill="currentColor" stroke="white" strokeWidth="1.2" strokeLinejoin="round" /></svg>
                <span style={{ background: a.color }}><BotRegular className="agent-bot" /><b>{a.name}</b> {a.status}</span>
              </div>
            </div>
          );
        })}
      </div>
      <div className="agent-status-bar" role="status" aria-live="polite">
        {active.map((a) => (
          <button key={a.id} type="button" className="agent-status" style={{ borderColor: a.color }} disabled={!a.rect} onClick={() => onFocus?.(a)}
            title={a.rect ? (a.pageId === pageId ? "Bereich zeigen" : "Zur Seite wechseln und Bereich zeigen") : undefined}>
            <span className="agent-dot" style={{ background: a.color }}><BotRegular /></span>
            <span><b>{a.name}</b> {a.status}</span>
          </button>
        ))}
      </div>
    </>
  );
}

export function AgentAvatars({ agents, onFocus }: { agents: AgentActivity[]; onFocus?(a: AgentActivity): void }) {
  const active = useActive(agents);
  return (
    <>
      {active.map((a) => (
        <Tooltip key={a.id} relationship="label" content={`Agent ${agentLine(a)}${a.rect ? " · Klicken, um den Bereich zu zeigen" : ""}`}>
          <button type="button" className="ghost bare agent-avatar-btn" style={{ color: a.color }} onClick={() => onFocus?.(a)} aria-label={`Agent ${agentLine(a)}`}>
            <span className="avatar agent" style={{ background: a.color, width: 26, height: 26 }}><BotRegular /></span>
          </button>
        </Tooltip>
      ))}
    </>
  );
}
