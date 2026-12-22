/**
 * Benachrichtigungen in Moqli (Welle 11.5): die Glocke im Editor und auf der Startseite.
 *
 * Quellen: Erwähnungen und Antworten in Kommentaren, Freigaben (angefordert, entschieden, zurückgezogen, Erinnerung)
 * und neue Versionen eingebundener Bibliotheken. Je Person gespeichert mit gelesen/ungelesen; neue Einträge und
 * Änderungen am Zähler gehen live über Server-Sent Events an alle offenen Tabs der Person (`/api/me/events`).
 * Liste und Zähler zeigen nur Einträge zu Dateien, die die Person noch lesen darf. Einträge älter als 90 Tage
 * räumt die Wartung weg.
 */
import { randomUUID } from "node:crypto";
import type { ServerResponse } from "node:http";
import { roleAllows, type Access, type Principal } from "./access.ts";
import type { Sql } from "./db.ts";

export type NotificationKind = "mention" | "reply" | "review" | "library";
export const NOTIFICATION_KINDS: NotificationKind[] = ["mention", "reply", "review", "library"];

export interface NotificationInput {
  kind: NotificationKind;
  title: string;
  body?: string | undefined;
  /** Pfad in Moqli, z. B. /file/…?comment=… */
  link: string;
  fileId?: string | undefined;
  actorId?: string | undefined;
}

export interface NotificationItem {
  id: string; kind: NotificationKind; title: string; body: string; link: string;
  file: { id: string; name: string } | null; actor: { id: string; name: string } | null;
  createdAt: string; read: boolean;
}

interface Row { id: string; kind: NotificationKind; title: string; body: string; link: string; file_id: string | null; file_name: string | null; actor_id: string | null; actor_name: string | null; created_at: Date; read_at: Date | null }

const KEEP_DAYS = 90;

export class Notifications {
  /** offene Verbindungen je Person mit Präfix der Ereignisnamen ("" = eigene Glocken-Verbindung, "bell." = Live-Strom einer Datei) */
  private readonly streams = new Map<string, Map<ServerResponse, string>>();
  private readonly timer: NodeJS.Timeout;

  constructor(private readonly d: { sql: Sql; access: Access; log?(msg: string, err?: unknown): void }) {
    this.timer = setInterval(() => { for (const set of this.streams.values()) for (const [res, prefix] of set) if (!prefix) res.write(": ping\n\n"); }, 25_000);
    this.timer.unref();
  }

  /**
   * Benachrichtigt Personen (außer `except`, meist wer die Aktion ausgelöst hat). Fehler landen nur im Protokoll –
   * eine Benachrichtigung darf die eigentliche Aktion nie scheitern lassen.
   */
  async add(userIds: string[], except: string | undefined, n: NotificationInput): Promise<void> {
    const ids = [...new Set(userIds)].filter((id) => id && id !== except);
    if (!ids.length) return;
    try {
      const users = await this.d.sql.query<{ id: string }>("select id from users where id = any($1::uuid[]) and not disabled", [ids]);
      for (const u of users) {
        const id = randomUUID();
        await this.d.sql.query(`insert into notifications (id, user_id, kind, title, body, link, file_id, actor_id) values ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [id, u.id, n.kind, n.title.slice(0, 300), (n.body ?? "").slice(0, 1000), n.link, n.fileId ?? null, n.actorId ?? null]);
        if (this.streams.get(u.id)?.size) {
          const [item] = await this.rows("n.id = $1", [id]);
          this.send(u.id, "notification", { notification: item ? this.item(item) : null, unread: await this.unread(u.id) });
        }
      }
    } catch (e) { this.d.log?.("Benachrichtigung fehlgeschlagen", e); }
  }

  private rows(where: string, args: unknown[], limit = 50) {
    return this.d.sql.query<Row>(`select n.id, n.kind, n.title, n.body, n.link, n.file_id, f.name as file_name, n.actor_id, a.name as actor_name, n.created_at, n.read_at
      from notifications n left join files f on f.id = n.file_id left join users a on a.id = n.actor_id
      where ${where} order by n.created_at desc limit ${Math.max(1, Math.min(200, Math.floor(limit)))}`, args);
  }

  private item(r: Row): NotificationItem {
    return {
      id: r.id, kind: r.kind, title: r.title, body: r.body, link: r.link,
      file: r.file_id ? { id: r.file_id, name: r.file_name ?? "" } : null, actor: r.actor_id ? { id: r.actor_id, name: r.actor_name ?? "" } : null,
      createdAt: new Date(r.created_at).toISOString(), read: !!r.read_at,
    };
  }

  /** Dateien, die die Person (nicht mehr) lesen darf: gelöscht oder ohne Recht */
  private async hidden(p: Principal, fileIds: string[]): Promise<Set<string>> {
    const out = new Set<string>();
    for (const id of new Set(fileIds)) if (!roleAllows((await this.d.access.fileRole(p, id))?.role, "read")) out.add(id);
    return out;
  }

  async list(p: Principal, opts: { limit?: number; unreadOnly?: boolean } = {}): Promise<{ items: NotificationItem[]; unread: number }> {
    const user = p.user!;
    const rows = await this.rows(`n.user_id = $1${opts.unreadOnly ? " and n.read_at is null" : ""}`, [user.id], opts.limit ?? 50);
    const hidden = await this.hidden(p, rows.flatMap((r) => (r.file_id ? [r.file_id] : [])));
    return { items: rows.filter((r) => !r.file_id || !hidden.has(r.file_id)).map((r) => this.item(r)), unread: await this.unread(user.id, p) };
  }

  /** Ungelesene (mit `p` nur zu Dateien, die die Person noch lesen darf) */
  async unread(userId: string, p?: Principal): Promise<number> {
    const rows = await this.d.sql.query<{ file_id: string | null; n: number }>("select file_id, count(*)::int as n from notifications where user_id = $1 and read_at is null group by file_id", [userId]);
    const hidden = p ? await this.hidden(p, rows.flatMap((r) => (r.file_id ? [r.file_id] : []))) : new Set<string>();
    return rows.reduce((a, r) => a + (r.file_id && hidden.has(r.file_id) ? 0 : r.n), 0);
  }

  /** Als gelesen markieren: bestimmte Einträge oder alle; meldet den neuen Zähler an alle Tabs */
  async markRead(p: Principal, sel: { ids?: string[] | undefined; all?: boolean | undefined; read?: boolean | undefined }): Promise<number> {
    const user = p.user!;
    const read = sel.read !== false;
    if (sel.all) await this.d.sql.query(`update notifications set read_at = ${read ? "now()" : "null"} where user_id = $1 and ${read ? "read_at is null" : "read_at is not null"}`, [user.id]);
    else if (sel.ids?.length) await this.d.sql.query(`update notifications set read_at = ${read ? "coalesce(read_at, now())" : "null"} where user_id = $1 and id = any($2::uuid[])`, [user.id, sel.ids]);
    const unread = await this.unread(user.id, p);
    this.send(user.id, "read", { unread, ...(sel.all ? { all: read } : { ids: sel.ids ?? [], read }) });
    return unread;
  }

  /** Live-Verbindung einer Person (SSE); Herzschlag hält Proxys offen */
  connect(userId: string, res: ServerResponse, unread: number) {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform", connection: "keep-alive", "x-accel-buffering": "no" });
    this.attach(userId, res, unread, "");
  }

  /**
   * Glocken-Ereignisse zusätzlich über eine schon offene SSE-Verbindung (Live-Strom einer Datei, `?bell=1`), damit ein
   * Editor-Tab keine zweite Dauerverbindung braucht (docs/19, Phase 6, Strang AB). Ereignisse heißen dort `bell.hello`,
   * `bell.notification`, `bell.read`; Kopfzeilen und Herzschlag gehören der anderen Verbindung.
   */
  attach(userId: string, res: ServerResponse, unread: number, prefix = "bell.") {
    let set = this.streams.get(userId);
    if (!set) this.streams.set(userId, (set = new Map()));
    set.set(res, prefix);
    res.write(`event: ${prefix}hello\ndata: ${JSON.stringify({ unread })}\n\n`);
    res.on("close", () => {
      const s = this.streams.get(userId);
      s?.delete(res);
      if (s && !s.size) this.streams.delete(userId);
    });
  }

  private send(userId: string, event: string, data: unknown) {
    const body = `data: ${JSON.stringify(data)}\n\n`;
    for (const [res, prefix] of this.streams.get(userId) ?? []) res.write(`event: ${prefix}${event}\n${body}`);
  }

  /** Wartung: alte Einträge löschen */
  async prune(): Promise<number> {
    const r = await this.d.sql.query<{ id: string }>(`delete from notifications where created_at < now() - interval '${KEEP_DAYS} days' returning id`);
    return r.length;
  }

  close() {
    clearInterval(this.timer);
    for (const set of this.streams.values()) for (const [res, prefix] of set) if (!prefix) res.end();
    this.streams.clear();
  }
}
