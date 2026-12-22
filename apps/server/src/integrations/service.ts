/**
 * Aktivierung der Integrations-Plugins je Organisation und Zugriff des Kerns auf Verbindungen (docs/15).
 *
 *  - orgs.integrations = { enabled: [plugin-id, …] }; Admins schalten, jede Änderung steht im Protokoll
 *  - Verbindungen liegen in webhooks (format = Plugin-ID); solche deaktivierter Plugins bleiben, werden aber nicht genutzt
 *  - Freigaben: Ticket anlegen bzw. fortschreiben (review_issues merkt die Zuordnung)
 */
import { httpError, type Access, type Principal } from "../access.ts";
import type { AuditEntry } from "../services.ts";
import type { Sql } from "../db.ts";
import type { IntegrationRegistry } from "./registry.ts";
import type { CodeExportCapability, Connection, ConnectionSchema, RepositoryCapability, EventPayload, Fetch, IntegrationPlugin, IssueLink, NewIssue, NewTestCase, TestLink } from "./types.ts";

type RepositoryForm = RepositoryCapability["form"];

export interface IntegrationInfo {
  id: string; name: string; description: string; category: IntegrationPlugin["category"]; version: string | null;
  source: "builtin" | "extern";
  /** Fähigkeiten: issues, reviews, notify, repository, codeExport, tests */
  capabilities: string[];
  connection: ConnectionSchema | null;
  enabled: boolean;
  /** Anzahl Verbindungen (Webhooks und Repositorys) in Projekten der Organisation */
  inUse: number;
  /** Beschriftungen des Repository-Formulars (nur mit Fähigkeit repository) */
  repository?: RepositoryForm;
  /** Code-Ziel (nur mit Fähigkeit codeExport) */
  codeExport?: { label: string; language: string; options: NonNullable<CodeExportCapability["options"]>; project: boolean };
}

/** Ereignisse rund um Freigaben (Standard für Ticketsysteme) */
export const REVIEW_EVENTS = ["review.requested", "review.decided", "review.cancelled"] as const;

export class Integrations {
  constructor(private readonly d: { sql: Sql; access: Access; registry: IntegrationRegistry; fetch: Fetch; audit(p: Principal, e: AuditEntry): Promise<void> }) {}

  get registry() { return this.d.registry; }

  async enabled(orgId: string): Promise<Set<string>> {
    const row = await this.d.sql.one<{ integrations: { enabled?: string[] } | null }>("select integrations from orgs where id = $1", [orgId]);
    return new Set((row?.integrations?.enabled ?? []).filter((id) => this.d.registry.has(id)));
  }

  info(p: IntegrationPlugin, enabled: Set<string>, inUse: Map<string, number>): IntegrationInfo {
    const reg = this.d.registry.list().find((r) => r.plugin.id === p.id)!;
    return {
      id: p.id, name: p.name, description: p.description, category: p.category, version: p.version ?? null, source: reg.source,
      capabilities: [p.issues && "issues", p.reviews && "reviews", p.notify && "notify", p.repository && "repository", p.codeExport && "codeExport", p.tests && "tests"].filter((x): x is string => !!x),
      connection: p.connection ?? null, enabled: enabled.has(p.id), inUse: inUse.get(p.id) ?? 0,
      ...(p.repository ? { repository: p.repository.form } : {}),
      ...(p.codeExport ? { codeExport: { label: p.codeExport.label, language: p.codeExport.language, options: p.codeExport.options ?? [], project: !!p.codeExport.project } } : {}),
    };
  }

  /** Katalog für die Verwaltung (alle Plugins, mit Aktivierung und Nutzung) */
  async catalog(principal: Principal, orgId: string): Promise<IntegrationInfo[]> {
    await this.d.access.requireOrg(principal, orgId, "member");
    const enabled = await this.enabled(orgId);
    const rows = await this.d.sql.query<{ format: string; n: string }>(
      `select format, count(*) as n from (
         select w.format from webhooks w join projects p on p.id = w.project_id where p.org_id = $1
         union all select pr.provider from project_repos pr join projects p on p.id = pr.project_id where p.org_id = $1 and p.deleted_at is null
       ) t group by format`, [orgId]);
    const inUse = new Map(rows.map((r) => [r.format, Number(r.n)]));
    return this.d.registry.list().map((r) => this.info(r.plugin, enabled, inUse));
  }

  /** Aktivierte Plugins für das Formular eines Projekts */
  async forProject(principal: Principal, projectId: string): Promise<IntegrationInfo[]> {
    await this.d.access.requireProject(principal, projectId, "manage");
    const org = await this.d.sql.one<{ org_id: string }>("select org_id from projects where id = $1", [projectId]);
    const enabled = await this.enabled(org!.org_id);
    return this.d.registry.list().filter((r) => enabled.has(r.plugin.id)).map((r) => this.info(r.plugin, enabled, new Map()));
  }

  async setEnabled(principal: Principal, orgId: string, id: string, on: boolean): Promise<IntegrationInfo[]> {
    await this.d.access.requireOrg(principal, orgId, "admin");
    if (!this.d.registry.has(id)) throw httpError(404, `Integration „${id}“ gibt es nicht`);
    const set = await this.enabled(orgId);
    if (set.has(id) === on) return this.catalog(principal, orgId);
    if (on) set.add(id); else set.delete(id);
    await this.d.sql.query("update orgs set integrations = jsonb_set(coalesce(integrations, '{}'), '{enabled}', $2::jsonb) where id = $1", [orgId, JSON.stringify([...set])]);
    await this.d.audit(principal, { orgId, action: on ? "integration.enabled" : "integration.disabled", targetType: "org", targetId: orgId, data: { plugin: id } });
    return this.catalog(principal, orgId);
  }

  /** Prüft eine neue Verbindung gegen das Schema des Plugins; wirft 400 mit verständlicher Meldung */
  async validateConnection(orgId: string, c: Omit<Connection, "id">): Promise<IntegrationPlugin> {
    const p = this.d.registry.get(c.plugin);
    if (!p) throw httpError(400, `Unbekanntes Format „${c.plugin}“`);
    if (!(await this.enabled(orgId)).has(p.id)) throw httpError(400, `${p.name} ist in der Organisation nicht aktiviert (Verwaltung → Integrationen).`);
    const s = p.connection;
    if (!s) throw httpError(400, `${p.name} braucht keine Verbindung im Projekt.`);
    if (s.url.pattern && !new RegExp(s.url.pattern).test(new URL(c.url).pathname)) throw httpError(400, s.url.patternMessage ?? `Adresse passt nicht zu ${p.name}`);
    if (s.token?.required && !c.secret) throw httpError(400, `Für ${p.name} wird ein ${s.token.label ?? "Token"} gebraucht.`);
    for (const f of s.fields ?? []) {
      const v = c.config[f.key];
      if (f.required && !v) throw httpError(400, `Für ${p.name} wird „${f.label}“ gebraucht.`);
      if (v && f.pattern && !new RegExp(f.pattern).test(v)) throw httpError(400, f.patternMessage ?? `„${f.label}“ hat nicht die erwartete Form`);
      if (v && f.type === "email" && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) throw httpError(400, `„${f.label}“ ist keine E-Mail-Adresse`);
    }
    const extra = p.validate?.(c);
    if (extra) throw httpError(400, extra);
    return p;
  }

  /** Nur die Felder übernehmen, die das Plugin kennt */
  pickConfig(p: IntegrationPlugin, raw: Record<string, unknown>): Record<string, string> {
    const out: Record<string, string> = {};
    for (const f of p.connection?.fields ?? []) { const v = raw[f.key]; if (typeof v === "string" && v.trim()) out[f.key] = v.trim().slice(0, 250); }
    return out;
  }

  /** Aktive Verbindungen eines Projekts mit Ticket-Fähigkeit */
  async issueConnections(projectId: string): Promise<Connection[]> { return this.connectionsWith(projectId, "issues"); }
  /** Aktive Verbindungen eines Projekts mit Testmanagement */
  async testConnections(projectId: string): Promise<Connection[]> { return this.connectionsWith(projectId, "tests"); }

  private async connectionsWith(projectId: string, cap: "issues" | "tests"): Promise<Connection[]> {
    const rows = await this.d.sql.query<{ id: string; url: string; secret: string; format: string; config: Record<string, string> | null; integrations: { enabled?: string[] } | null }>(
      "select w.id, w.url, w.secret, w.format, w.config, o.integrations from webhooks w join projects p on p.id = w.project_id join orgs o on o.id = p.org_id where w.project_id = $1 and w.active order by w.created_at", [projectId]);
    return rows.filter((r) => (r.integrations?.enabled ?? []).includes(r.format) && this.d.registry.get(r.format)?.[cap])
      .map((r) => ({ id: r.id, plugin: r.format, url: r.url, secret: r.secret, config: r.config ?? {} }));
  }

  /** Code-Ziele, die in der Organisation einer Datei aktiv sind */
  async codeTargets(orgId: string): Promise<IntegrationPlugin[]> {
    const enabled = await this.enabled(orgId);
    return this.d.registry.list().map((r) => r.plugin).filter((p) => p.codeExport && enabled.has(p.id));
  }

  createIssue(c: Connection, n: NewIssue): Promise<IssueLink> {
    return this.d.registry.get(c.plugin)!.issues!.create(this.d.registry.context(this.d.fetch), c, n);
  }
  fetchIssue(c: Connection, link: IssueLink): Promise<IssueLink> {
    return this.d.registry.get(c.plugin)!.issues!.fetch(this.d.registry.context(this.d.fetch), c, link);
  }
  createTest(c: Connection, t: NewTestCase): Promise<TestLink> {
    return this.d.registry.get(c.plugin)!.tests!.create(this.d.registry.context(this.d.fetch), c, t);
  }
  fetchTest(c: Connection, link: TestLink): Promise<TestLink> {
    return this.d.registry.get(c.plugin)!.tests!.fetch(this.d.registry.context(this.d.fetch), c, link);
  }

  /** Verbindung für einen eingehenden Test-Webhook (aktiv, Plugin aktiviert, mit tests.hook) samt Projekt */
  async testHookConnection(id: string): Promise<{ conn: Connection; projectId: string } | undefined> {
    const r = await this.d.sql.one<{ id: string; project_id: string; url: string; secret: string; format: string; config: Record<string, string> | null; integrations: { enabled?: string[] } | null }>(
      "select w.id, w.project_id, w.url, w.secret, w.format, w.config, o.integrations from webhooks w join projects p on p.id = w.project_id join orgs o on o.id = p.org_id where w.id = $1 and w.active", [id]);
    if (!r || !(r.integrations?.enabled ?? []).includes(r.format) || !this.d.registry.get(r.format)?.tests?.hook) return undefined;
    return { conn: { id: r.id, plugin: r.format, url: r.url, secret: r.secret, config: r.config ?? {} }, projectId: r.project_id };
  }
}

/**
 * Freigabe an ein Ticketsystem: angefordert → Ticket anlegen, Entscheidung/Rückzug → fortschreiben. Wirft bei Fehlern
 * (der Aufrufer protokolliert und wiederholt).
 */
export async function deliverReview(sql: Sql, registry: IntegrationRegistry, fetch: Fetch, c: Connection, p: EventPayload): Promise<void> {
  const plugin = registry.get(c.plugin);
  const review = (p.data as { review?: { id?: string } } | undefined)?.review;
  if (!plugin?.reviews || !review?.id) return;
  const ctx = registry.context(fetch);
  if (p.event === "review.requested") {
    // nicht doppelt anlegen (Wiederholung nach Zeitüberschreitung)
    if (await sql.one("select 1 from review_issues where review_id = $1 and webhook_id = $2", [review.id, c.id])) return;
    const ref = await plugin.reviews.create(ctx, c, p);
    await sql.query("insert into review_issues (review_id, webhook_id, system, external_key, url) values ($1, $2, $3, $4, $5) on conflict do nothing", [review.id, c.id, plugin.id, ref.key, ref.url]);
    return;
  }
  if (p.event !== "review.decided" && p.event !== "review.cancelled") return;
  const link = await sql.one<{ external_key: string }>("select external_key from review_issues where review_id = $1 and webhook_id = $2", [review.id, c.id]);
  if (link) await plugin.reviews.update(ctx, c, link.external_key, p);
}

export interface IssueRef { system: string; key: string; url: string }

/** Verknüpfte Tickets je Freigabe */
export async function reviewIssues(sql: Sql, reviewIds: string[]): Promise<Map<string, IssueRef[]>> {
  const out = new Map<string, IssueRef[]>();
  if (!reviewIds.length) return out;
  const rows = await sql.query<{ review_id: string; system: string; external_key: string; url: string }>(
    "select review_id, system, external_key, url from review_issues where review_id = any($1::uuid[]) order by created_at", [reviewIds]);
  for (const r of rows) {
    if (!out.has(r.review_id)) out.set(r.review_id, []);
    out.get(r.review_id)!.push({ system: r.system, key: r.external_key, url: r.url });
  }
  return out;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Ticketinhalt aus einer Anforderung */
export function issueContent(r: { title: string; story: string; criteria: { text: string; done: boolean }[] }, frame: { name: string; file: string }, link: string): NewIssue {
  const plain = [...(r.story ? r.story.split(/\n+/) : []), `Frame: „${frame.name}“ in „${frame.file}“`];
  const criteria = r.criteria.map((c) => c.text);
  const markdown = [
    ...(r.story ? [r.story, ""] : []),
    ...(criteria.length ? ["**Abnahmekriterien**", "", ...r.criteria.map((c) => `- [${c.done ? "x" : " "}] ${c.text}`), ""] : []),
    `Frame: [${frame.name}](${link}) in „${frame.file}“ (Moqli)`,
  ].join("\n");
  const html = [
    ...(r.story ? r.story.split(/\n+/).map((l) => `<p>${esc(l)}</p>`) : []),
    ...(criteria.length ? [`<p><b>Abnahmekriterien</b></p><ul>${criteria.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>`] : []),
    `<p>Frame: <a href="${esc(link)}">${esc(frame.name)}</a> in „${esc(frame.file)}“ (Moqli)</p>`,
  ].join("");
  return { title: r.title, markdown, html, plain, criteria, link };
}
