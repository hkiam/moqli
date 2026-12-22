/**
 * Live-Ereignisse je Datei über Server-Sent Events: Präsenz (wer schaut gerade wo) und Kommentaränderungen.
 * Iteration 2: im Speicher eines Servers. Für mehrere Instanzen kommt Valkey Pub/Sub dahinter (gleiche Schnittstelle).
 */
import type { ServerResponse } from "node:http";

export interface PresenceInfo {
  /** Eine Verbindung (Browser-Tab). */
  clientId: string;
  user: { id: string; name: string } | null;
  color: string;
  pageId?: string | undefined;
  selection?: string | undefined;
  /** Verbindung, deren Ansicht diese gerade folgt (Beobachtungsmodus) */
  following?: string | undefined;
  /** Spotlight: alle anderen folgen dieser Verbindung (höchstens eine je Datei) */
  spotlight?: boolean | undefined;
  /** Telefon-Spiegelung: zeigt den Bildschirm einer anderen Verbindung derselben Person */
  mirror?: boolean | undefined;
  at: number;
}

/**
 * Ein Agent (MCP- bzw. API-Token), der gerade an der Datei arbeitet (Welle 10.5): erscheint auf der Fläche mit
 * eigenem Cursor und Statuszeile und im Kopf bei den Avataren. Verschwindet nach `expires` von selbst.
 */
export interface AgentActivity {
  id: string;
  name: string;
  color: string;
  /** „baut Screen Anmelden“, „prüft Kontraste“ … */
  status: string;
  pageId?: string | undefined;
  /** Ebene, an der er arbeitet, und ihr Bereich in Seitenkoordinaten (dorthin zeigt der Cursor) */
  nodeId?: string | undefined;
  rect?: { x: number; y: number; w: number; h: number } | undefined;
  at: number;
  expires: number;
}

/** Standarddauer und Obergrenze, bis ein Agent ohne neues Lebenszeichen verschwindet */
export const AGENT_TTL_MS = 60_000;
export const AGENT_MAX_TTL_MS = 10 * 60_000;
const AGENT_COLORS = ["#8e4ec6", "#12a594", "#d6409f", "#3e63dd"];

/** Sichtbarer Bereich einer Ansicht in Seitenkoordinaten */
export interface ViewRect { pageId: string; x: number; y: number; w: number; h: number }

interface Client { res: ServerResponse; presence: PresenceInfo; fileId: string }

const COLORS = ["#e5484d", "#f76b15", "#ffc53d", "#30a46c", "#12a594", "#0090ff", "#3e63dd", "#8e4ec6", "#d6409f"];
const colorFor = (s: string) => COLORS[[...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) % COLORS.length]!;

export class EventHub {
  private files = new Map<string, Map<string, Client>>();
  private agentsByFile = new Map<string, Map<string, AgentActivity & { timer: NodeJS.Timeout }>>();
  private timer: NodeJS.Timeout;

  constructor() {
    // Herzschlag hält Proxys offen; außerdem werden tote Verbindungen erkannt
    this.timer = setInterval(() => {
      for (const clients of this.files.values()) for (const c of clients.values()) c.res.write(": ping\n\n");
    }, 25_000);
    this.timer.unref();
  }

  connect(fileId: string, clientId: string, user: PresenceInfo["user"], res: ServerResponse) {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform", connection: "keep-alive", "x-accel-buffering": "no" });
    let clients = this.files.get(fileId);
    if (!clients) this.files.set(fileId, (clients = new Map()));
    clients.get(clientId)?.res.end();
    clients.set(clientId, { res, fileId, presence: { clientId, user, color: colorFor(user?.id ?? clientId), at: Date.now() } });
    res.write(`event: hello\ndata: ${JSON.stringify({ clientId })}\n\n`);
    if (this.agentsByFile.get(fileId)?.size) res.write(`event: agents\ndata: ${JSON.stringify(this.agents(fileId))}\n\n`);
    this.broadcastPresence(fileId);
    res.on("close", () => {
      const cs = this.files.get(fileId);
      if (cs?.get(clientId)?.res === res) cs.delete(clientId);
      if (cs && cs.size === 0) this.files.delete(fileId);
      this.broadcastPresence(fileId);
    });
  }

  updatePresence(fileId: string, clientId: string, patch: { pageId?: string | undefined; selection?: string | undefined; following?: string | undefined; spotlight?: boolean | undefined; mirror?: boolean | undefined }, userId: string | undefined): boolean {
    const c = this.files.get(fileId)?.get(clientId);
    if (!c || (c.presence.user?.id ?? undefined) !== userId) return false;
    // Sich selbst folgen ergibt keinen Sinn; ein neues Spotlight löst ein laufendes ab
    if (patch.following === clientId) patch = { ...patch, following: undefined };
    if (patch.spotlight) for (const [id, o] of this.files.get(fileId) ?? []) if (id !== clientId && o.presence.spotlight) o.presence = { ...o.presence, spotlight: undefined };
    c.presence = { ...c.presence, ...patch, at: Date.now() };
    this.broadcastPresence(fileId);
    return true;
  }

  /**
   * Zeigerposition an alle anderen Verbindungen der Datei (Live-Cursor). Ohne Datenbank: die Verbindung wurde beim
   * Aufbau geprüft, hier zählt nur, dass sie derselben Person gehört. `null` = Zeiger ist nicht über der Fläche.
   */
  cursor(fileId: string, clientId: string, userId: string | undefined, pos: { pageId: string; x: number; y: number; chat?: string } | null): boolean {
    const c = this.files.get(fileId)?.get(clientId);
    if (!c || (c.presence.user?.id ?? undefined) !== userId) return false;
    const msg = `event: cursor\ndata: ${JSON.stringify({ clientId, ...(pos ?? { pageId: null }) })}\n\n`;
    for (const [id, o] of this.files.get(fileId) ?? []) if (id !== clientId) o.res.write(msg);
    return true;
  }

  /**
   * Ansicht an alle, die dieser Verbindung folgen (Beobachtungsmodus, Spotlight). Wie der Cursor ohne Datenbank;
   * gesendet wird nur an Folgende, damit niemand die Ansicht anderer mitlesen muss.
   */
  view(fileId: string, clientId: string, userId: string | undefined, rect: ViewRect): boolean {
    const c = this.files.get(fileId)?.get(clientId);
    if (!c || (c.presence.user?.id ?? undefined) !== userId) return false;
    const msg = `event: view\ndata: ${JSON.stringify({ clientId, ...rect })}\n\n`;
    for (const [id, o] of this.files.get(fileId) ?? []) if (id !== clientId && o.presence.following === clientId) o.res.write(msg);
    return true;
  }

  /**
   * Wechsel in eine andere Datei an alle, die dieser Verbindung folgen (Beobachtungsmodus über Dateien hinweg): Ziel und
   * die Verbindung, mit der die gefolgte Person dort ankommt (`next`). Wie die Ansicht nur an Folgende.
   */
  handoff(fileId: string, clientId: string, userId: string | undefined, to: { fileId: string; pageId?: string | undefined; nodeId?: string | undefined; next: string; spotlight?: boolean | undefined }): boolean {
    const c = this.files.get(fileId)?.get(clientId);
    if (!c || (c.presence.user?.id ?? undefined) !== userId) return false;
    const msg = `event: handoff\ndata: ${JSON.stringify({ clientId, ...to })}\n\n`;
    for (const [id, o] of this.files.get(fileId) ?? []) if (id !== clientId && o.presence.following === clientId) o.res.write(msg);
    return true;
  }

  /** Agent meldet, woran er arbeitet (neu oder aktualisiert); läuft nach `ttlMs` ohne neue Meldung ab */
  agentActivity(fileId: string, a: { id: string; name: string; status: string; pageId?: string | undefined; nodeId?: string | undefined; rect?: AgentActivity["rect"] }, ttlMs = AGENT_TTL_MS): AgentActivity {
    let list = this.agentsByFile.get(fileId);
    if (!list) this.agentsByFile.set(fileId, (list = new Map()));
    const old = list.get(a.id);
    if (old) clearTimeout(old.timer);
    const ttl = Math.max(1000, Math.min(AGENT_MAX_TTL_MS, ttlMs));
    const now = Date.now();
    const color = old?.color ?? AGENT_COLORS[[...a.id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 3) % AGENT_COLORS.length]!;
    // ohne neue Lage bleibt die bisherige (Status ändern, ohne den Cursor zu verlieren)
    const keep = a.pageId === undefined && a.rect === undefined && old ? { pageId: old.pageId, nodeId: old.nodeId, rect: old.rect } : { pageId: a.pageId, nodeId: a.nodeId, rect: a.rect };
    const timer = setTimeout(() => this.agentDone(fileId, a.id), ttl);
    timer.unref();
    const entry = { id: a.id, name: a.name, color, status: a.status, ...keep, at: now, expires: now + ttl, timer };
    list.set(a.id, entry);
    this.emit(fileId, "agents", this.agents(fileId));
    const { timer: _t, ...out } = entry;
    return out;
  }

  /** Agent ist fertig (oder abgelaufen) */
  agentDone(fileId: string, id: string): boolean {
    const list = this.agentsByFile.get(fileId);
    const a = list?.get(id);
    if (!list || !a) return false;
    clearTimeout(a.timer);
    list.delete(id);
    if (!list.size) this.agentsByFile.delete(fileId);
    this.emit(fileId, "agents", this.agents(fileId));
    return true;
  }

  agents(fileId: string): AgentActivity[] {
    return [...(this.agentsByFile.get(fileId)?.values() ?? [])].map(({ timer: _t, ...a }) => a);
  }

  /** Offene Verbindungen (Browser-Tabs) einer Datei */
  connections(fileId: string): number {
    return this.files.get(fileId)?.size ?? 0;
  }

  presence(fileId: string): PresenceInfo[] {
    return [...(this.files.get(fileId)?.values() ?? [])].map((c) => c.presence);
  }

  emit(fileId: string, event: string, data: unknown) {
    const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const c of this.files.get(fileId)?.values() ?? []) c.res.write(msg);
  }

  /** Ereignis nur an bestimmte Verbindungen der Datei (Seiten-Y.Docs: nur an Abonnenten der Seite) */
  emitTo(fileId: string, clientIds: Iterable<string>, event: string, data: unknown) {
    const clients = this.files.get(fileId);
    if (!clients) return;
    const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const id of clientIds) clients.get(id)?.res.write(msg);
  }

  /** Verbindungen (Client-IDs) einer Datei */
  clientIds(fileId: string): string[] {
    return [...(this.files.get(fileId)?.keys() ?? [])];
  }

  /** Trennt Verbindungen einer Datei, z. B. nach dem Löschen oder Rechteentzug. */
  disconnect(fileId: string) {
    for (const c of this.files.get(fileId)?.values() ?? []) c.res.end();
    this.files.delete(fileId);
  }

  private broadcastPresence(fileId: string) {
    this.emit(fileId, "presence", this.presence(fileId));
  }

  close() {
    clearInterval(this.timer);
    for (const list of this.agentsByFile.values()) for (const a of list.values()) clearTimeout(a.timer);
    this.agentsByFile.clear();
    for (const id of [...this.files.keys()]) this.disconnect(id);
  }
}
