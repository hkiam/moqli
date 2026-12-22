/**
 * Automatisch ausgelöste KI-Agenten. Hört auf die Ereignisse, die auch an Webhooks gehen, und startet passende
 * Agenten im Hintergrund:
 *
 *   comment.mention   jemand schreibt „@Name“ in einen Kommentar – der Agent antwortet im selben Faden
 *                     (läuft mit den Rechten der Person, die ihn anspricht)
 *   version.created   eine Version wurde gespeichert – der Agent bearbeitet seine Aufgabe für die geänderten
 *                     Bildschirme (läuft mit den Rechten der Person, die ihn angelegt hat)
 *   review.requested  eine Freigabe wurde angefordert – ebenso, für den Frame der Freigabe
 *
 * Ergebnisse: die Antwort als Kommentar des Agenten, Änderungen als Vorschlag (Änderungssatz) zur Prüfung – nie
 * direkt in der Datei. Kommentare von Agenten lösen keine Agenten aus. Je Agent und Datei läuft höchstens ein Lauf
 * gleichzeitig, je Agent höchstens `hourlyLimit` Läufe pro Stunde. Jeder Lauf steht in `ai_agent_runs` und im Audit.
 */
import { randomUUID } from "node:crypto";
import type { Op } from "@moqli/model";
import type { Principal } from "./access.ts";
import { agentVisible, type AiInput, type AiResult } from "./ai.ts";
import type { Sql } from "./db.ts";
import type { CommentInput } from "./roundtrip.ts";
import type { AuditEntry } from "./services.ts";
import type { WebhookEvent } from "./webhooks.ts";

export const AGENT_TRIGGERS = ["comment.mention", "version.created", "review.requested"] as const;
export type AgentTrigger = (typeof AGENT_TRIGGERS)[number];

interface AgentRow {
  id: string; org_id: string; project_id: string | null; owner_id: string | null; scope: "private" | "project" | "org";
  name: string; can_edit: boolean; triggers: AgentTrigger[]; auto_prompt: string;
}
interface UserRow { id: string; email: string; name: string; is_admin: boolean; disabled: boolean }
interface CommentLike { id: string; threadId: string | null; body: string; pageId: string | null; nodeAddress: string | null; agent?: { id: string | null; name: string } | null; author?: { id: string; name: string } | null }

export interface AgentRunnerDeps {
  sql: Sql;
  ai: { run(p: Principal, fileId: string, input: AiInput): Promise<AiResult> };
  comments: { createComment(p: Principal, fileId: string, b: CommentInput, agent?: { id: string; name: string }): Promise<unknown> };
  changeSets: { propose(p: Principal, fileId: string, input: { title: string; description?: string | undefined; ops: Op[] }): Promise<{ changeSet: { id: string; title: string } }> };
  audit(p: Principal, e: AuditEntry): Promise<void>;
  log(msg: string, err?: unknown): void;
  /** erste Seite der Datei: Ort für Kommentare ohne Ebene (z. B. Freigabe der ganzen Datei) */
  firstPage(fileId: string): Promise<string | undefined>;
  hourlyLimit?: number;
}

/** Agent, der in einem Kommentar mit „@Name“ angesprochen wird (längster Name zuerst; auch mitten im Text) */
export function agentMention<T extends { name: string }>(body: string, agents: T[]): { agent: T; rest: string } | undefined {
  const lower = body.toLowerCase();
  for (const a of [...agents].sort((x, y) => y.name.length - x.name.length)) {
    const needle = `@${a.name.toLowerCase()}`;
    let at = lower.indexOf(needle);
    while (at >= 0) {
      const before = at === 0 ? "" : lower[at - 1]!, after = lower[at + needle.length] ?? "";
      if ((!before || /\s|[(\[„"']/.test(before)) && (!after || !/[\p{L}\p{N}_-]/u.test(after))) {
        const rest = (body.slice(0, at) + body.slice(at + needle.length)).replace(/^[\s,:]+/, "").replace(/\s{2,}/g, " ").trim();
        return { agent: a, rest };
      }
      at = lower.indexOf(needle, at + 1);
    }
  }
  return undefined;
}

/**
 * Kurzer Titel für einen Vorschlag aus der Zusammenfassung des Modells: erster Satz, ohne Klammern, bis zum ersten
 * Komma oder Gedankenstrich (wenn davor genug steht), höchstens `max` Zeichen an einer Wortgrenze.
 */
export function shortTitle(text: string, max = 60): string {
  let t = (text.split(/(?<=[.!?])\s/)[0] ?? "").replace(/\s*\([^)]*\)/g, "").replace(/\s+/g, " ").trim().replace(/[.!?:;,]+$/, "");
  const cut = t.search(/,\s|\s[–—-]\s|;\s/);
  if (cut >= 12) t = t.slice(0, cut);
  if (t.length <= max) return t;
  const end = t.lastIndexOf(" ", max - 2);
  return `${t.slice(0, end > max / 2 ? end : max - 2).replace(/[\s,;:–—-]+$/, "")} …`;
}

const MAX_COMMENT = 9000;
const principalOf = (u: UserRow): Principal => ({ user: { id: u.id, email: u.email, name: u.name, isAdmin: u.is_admin, disabled: u.disabled }, via: "session" });

export class AgentRunner {
  private pending = new Set<Promise<void>>();
  private running = new Set<string>();
  constructor(private readonly d: AgentRunnerDeps) {}

  /** Ereignis annehmen (kehrt sofort zurück; der Lauf geht im Hintergrund) */
  handle(event: WebhookEvent, body: { file?: { id: string } | undefined; data: unknown }) {
    if (!body.file || (event !== "comment.created" && event !== "version.created" && event !== "review.requested")) return;
    const fileId = body.file.id;
    const p: Promise<void> = this.dispatch(event, fileId, body.data as Record<string, unknown>)
      .catch((e) => this.d.log(`Agent nach ${event} nicht gestartet`, e))
      .finally(() => this.pending.delete(p));
    this.pending.add(p);
  }

  /** Wartet auf laufende Agenten (Tests, Herunterfahren) */
  async idle() { while (this.pending.size) await Promise.all([...this.pending]); }

  private async dispatch(event: WebhookEvent, fileId: string, data: Record<string, unknown>) {
    const file = await this.d.sql.one<{ org_id: string; project_id: string }>(
      "select p.org_id, f.project_id from files f join projects p on p.id = f.project_id where f.id = $1", [fileId]);
    if (!file) return;
    const where = { orgId: file.org_id, projectId: file.project_id };
    const trigger: AgentTrigger = event === "comment.created" ? "comment.mention" : event === "version.created" ? "version.created" : "review.requested";
    const agents = (await this.d.sql.query<AgentRow>(
      `select id, org_id, project_id, owner_id, scope, name, can_edit, triggers, auto_prompt from ai_agents
       where org_id = $1 and triggers @> jsonb_build_array($2::text) and (scope = 'org' or (scope = 'project' and project_id = $3) or scope = 'private')`,
      [file.org_id, trigger, file.project_id]));
    if (!agents.length) return;
    const by = (data.by ?? null) as { id: string } | null;

    if (event === "comment.created") {
      const c = data.comment as CommentLike | undefined;
      if (!c || c.agent || !by) return; // Antworten von Agenten lösen nichts aus
      const hit = agentMention(c.body, agents.filter((a) => agentVisible(a, where, by.id)));
      if (!hit) return;
      const user = await this.user(by.id);
      if (!user) return;
      const thread = c.threadId ?? c.id;
      const history = await this.threadHistory(thread, c.id);
      const prompt = hit.rest || hit.agent.auto_prompt || "Sieh dir die Stelle an und gib eine kurze Einschätzung.";
      const target = c.nodeAddress?.split(";")[0];
      const root = c.threadId ? await this.d.sql.one<{ page_id: string | null; node_address: string | null }>("select page_id, node_address from comments where id = $1", [c.threadId]) : undefined;
      const anchor = target ?? root?.node_address?.split(";")[0] ?? undefined;
      await this.run(hit.agent, fileId, trigger, user, {
        task: "chat", agentId: hit.agent.id, prompt, targets: anchor ? [anchor] : [], history,
        ...((c.pageId ?? root?.page_id) ? { pageId: (c.pageId ?? root?.page_id)! } : {}),
      }, { threadId: thread }, true);
      return;
    }

    for (const a of agents) {
      if (!a.owner_id || !a.auto_prompt.trim()) continue;
      if (a.scope === "private" && by?.id !== a.owner_id) continue; // private Agenten nur bei eigenen Versionen bzw. Anfragen
      const owner = await this.user(a.owner_id);
      if (!owner) { await this.record(a.id, fileId, trigger, "skipped", "Die Person, die den Agenten angelegt hat, gibt es nicht mehr."); continue; }
      let targets: string[] = [], extra = "";
      if (event === "version.created") {
        const frames = (data.frames ?? []) as { id: string; name: string; status: string }[];
        targets = frames.filter((f) => f.status !== "removed").map((f) => f.id).slice(0, 20);
        if (!targets.length) continue; // nichts geändert, was sich prüfen ließe
        extra = `\n\nAnlass: Version ${String(data.version ?? "")}${data.label ? ` „${String(data.label)}“` : ""} gespeichert; geänderte Bildschirme: ${frames.filter((f) => f.status !== "removed").slice(0, 20).map((f) => `„${f.name}“ (${f.status === "added" ? "neu" : "geändert"})`).join(", ")}. Die Auswahl sind diese Bildschirme.`;
      } else {
        const r = (data.review ?? {}) as { title?: string; description?: string | null; node?: { id: string; name: string } | null };
        if (r.node?.id) targets = [r.node.id];
        extra = `\n\nAnlass: Freigabe angefordert: „${r.title ?? ""}“${r.description ? ` – ${r.description}` : ""}${r.node ? ` für „${r.node.name}“ (Auswahl)` : " für die ganze Datei"}.`;
      }
      await this.run(a, fileId, trigger, owner, { task: "chat", agentId: a.id, prompt: (a.auto_prompt.trim() + extra).slice(0, 4000), targets, history: [] },
        targets[0] ? { nodeAddress: targets[0] } : await this.pageAnchor(fileId), false);
    }
  }

  private async run(a: AgentRow, fileId: string, trigger: AgentTrigger, user: UserRow, input: AiInput, anchor: Partial<CommentInput>, answerErrors: boolean) {
    const key = `${a.id}:${fileId}`;
    if (this.running.has(key)) { await this.record(a.id, fileId, trigger, "skipped", "Der Agent arbeitet in dieser Datei noch."); return; }
    const recent = await this.d.sql.one<{ n: number }>("select count(*)::int as n from ai_agent_runs where agent_id = $1 and status <> 'skipped' and created_at > now() - interval '1 hour'", [a.id]);
    if ((recent?.n ?? 0) >= (this.d.hourlyLimit ?? 30)) { await this.record(a.id, fileId, trigger, "skipped", "Stundenlimit erreicht."); return; }
    this.running.add(key);
    const p = principalOf(user);
    const agent = { id: a.id, name: a.name };
    try {
      const r = await this.d.ai.run(p, fileId, input);
      let changeSet: { id: string; title: string } | undefined, note = "";
      if (r.ops.length && a.can_edit) {
        try {
          const description = [r.reply, r.summary && r.summary !== r.reply ? r.summary : ""].filter(Boolean).join("\n\n") || undefined;
          changeSet = (await this.d.changeSets.propose(p, fileId, { title: `${a.name}: ${shortTitle(r.summary || r.reply || "") || "Vorschlag"}`, description, ops: r.ops })).changeSet;
        } catch (e) { note = `Der Vorschlag ließ sich nicht ablegen: ${(e as Error).message}`; }
      }
      const text = [r.reply || r.summary || "Erledigt.", changeSet ? `Vorschlag „${changeSet.title}“ (${r.ops.length} Änderungen) liegt unter „Vorschläge“ zur Prüfung bereit.` : "", note]
        .filter(Boolean).join("\n\n");
      const c = await this.d.comments.createComment(p, fileId, { body: text.slice(0, MAX_COMMENT), ...anchor }, agent) as { id: string } | null;
      await this.record(a.id, fileId, trigger, "ok", note || null, c?.id ?? null, changeSet?.id ?? null);
      await this.d.audit(p, { orgId: a.org_id, action: "agent.run", targetType: "file", targetId: fileId, data: { agentId: a.id, name: a.name, trigger, ops: r.ops.length, changeSet: changeSet?.id ?? null } });
    } catch (e) {
      const msg = (e as Error).message;
      await this.record(a.id, fileId, trigger, "error", msg);
      this.d.log(`Agent „${a.name}“ (${trigger}) fehlgeschlagen`, e);
      // wer den Agenten direkt anspricht, bekommt eine Antwort – auch wenn es nicht geklappt hat
      if (answerErrors) await this.d.comments.createComment(p, fileId, { body: `Das hat nicht geklappt: ${msg}`, ...anchor }, agent).catch(() => {});
    } finally {
      this.running.delete(key);
    }
  }

  private async pageAnchor(fileId: string): Promise<Partial<CommentInput>> {
    const pageId = await this.d.firstPage(fileId);
    return pageId ? { pageId, x: 0, y: 0 } : {};
  }

  private async user(id: string) {
    return this.d.sql.one<UserRow>("select id, email, name, is_admin, disabled from users where id = $1 and not disabled", [id]);
  }

  /** bisheriger Faden als Verlauf: Antworten von Agenten als Assistent, alles andere mit Namen als Nutzer */
  private async threadHistory(thread: string, current: string): Promise<NonNullable<AiInput["history"]>> {
    const rows = await this.d.sql.query<{ id: string; body: string; agent_name: string | null; name: string | null }>(
      `select c.id, c.body, c.agent_name, u.name from comments c left join users u on u.id = c.author_id
       where (c.id = $1 or c.thread_id = $1) and c.id <> $2 order by c.created_at`, [thread, current]);
    return rows.slice(-20).map((r) => r.agent_name
      ? { role: "assistant" as const, content: r.body.slice(0, 8000) }
      : { role: "user" as const, content: `${r.name ?? "Jemand"}: ${r.body}`.slice(0, 8000) });
  }

  private async record(agentId: string, fileId: string, trigger: AgentTrigger, status: "ok" | "error" | "skipped", message: string | null, commentId: string | null = null, changeSetId: string | null = null) {
    await this.d.sql.query("insert into ai_agent_runs (id, agent_id, file_id, trigger, status, message, comment_id, change_set_id) values ($1, $2, $3, $4, $5, $6, $7, $8)",
      [randomUUID(), agentId, fileId, trigger, status, message?.slice(0, 1000) ?? null, commentId, changeSetId]);
  }
}
