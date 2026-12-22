/**
 * Anforderungen am Frame: User Story mit Abnahmekriterien, Status und verknüpften Tickets (Ticketsysteme als
 * Integrations-Plugins, docs/15). Inhalte bearbeiten braucht Bearbeitungsrecht, Kriterien abhaken, Status setzen und Tickets
 * verknüpfen die Rolle Entwickeln. Tickets werden über die Verbindungen (Webhooks) des Projekts angelegt und abgeglichen.
 */
import { randomUUID } from "node:crypto";
import { httpError, type Access, type Principal } from "./access.ts";
import type { Sql } from "./db.ts";
import type { LoadedDocument } from "./documents.ts";
import type { EventHub } from "./events.ts";
import { issueContent, type Integrations } from "./integrations/service.ts";
import type { Connection, IssueLink, TestLink, TestResultEvent } from "./integrations/types.ts";
import type { AuditEntry } from "./services.ts";
import type { FileStore } from "./storage.ts";

export type RequirementStatus = "open" | "in_progress" | "done";
export interface Criterion { id: string; text: string; done: boolean }
export interface Requirement {
  id: string; fileId: string; nodeId: string; nodeName: string; title: string; story: string; criteria: Criterion[];
  status: RequirementStatus; issues: IssueLink[];
  /** Testfälle im Testmanagement (Plugin-Fähigkeit tests) mit letztem Ergebnis */
  tests: TestLink[]; position: number;
  createdBy: { id: string; name: string } | null; createdVia: string; createdAt: string;
  updatedBy: { id: string; name: string } | null; updatedAt: string;
}
export interface RequirementInput {
  nodeId?: string | undefined; title?: string | undefined; story?: string | undefined;
  criteria?: ({ id?: string | undefined; text: string; done?: boolean | undefined })[] | undefined; status?: RequirementStatus | undefined;
}

interface Row {
  id: string; file_id: string; node_id: string; node_name: string; title: string; story: string; criteria: Criterion[]; status: RequirementStatus;
  issues: IssueLink[]; tests: TestLink[] | null; position: number; created_by: string | null; created_via: string; created_at: Date; updated_by: string | null; updated_at: Date;
  creator: string | null; updater: string | null;
}
const SELECT = `select r.*, c.name as creator, u.name as updater from requirements r
  left join users c on c.id = r.created_by left join users u on u.id = r.updated_by`;

export interface RequirementDeps {
  sql: Sql; files: FileStore; access: Access; hub: EventHub;
  audit(p: Principal, e: AuditEntry): Promise<void>;
  baseUrl(): string;
  /**
   * Aktueller Stand mit den Seiten der Knoten `nodeIds` (große Dateien: Seitenpaket, sonst das ganze Dokument wie
   * `loadLiveDocument`) – Anforderungen brauchen nur Name und Bild ihres Frames (Strang AK).
   */
  loadLive(fileId: string, nodeIds: string[]): Promise<LoadedDocument>;
  integrations: Integrations;
}

export class Requirements {
  constructor(private readonly d: RequirementDeps) {}

  private map(r: Row): Requirement {
    return {
      id: r.id, fileId: r.file_id, nodeId: r.node_id, nodeName: r.node_name, title: r.title, story: r.story, criteria: r.criteria, status: r.status,
      issues: r.issues, tests: r.tests ?? [], position: r.position,
      createdBy: r.created_by ? { id: r.created_by, name: r.creator ?? "" } : null, createdVia: r.created_via, createdAt: r.created_at.toISOString(),
      updatedBy: r.updated_by ? { id: r.updated_by, name: r.updater ?? "" } : null, updatedAt: r.updated_at.toISOString(),
    };
  }

  private async row(id: string): Promise<Row> {
    const r = await this.d.sql.one<Row>(`${SELECT} where r.id = $1`, [id]);
    if (!r) throw httpError(404, "Anforderung nicht gefunden");
    return r;
  }

  /** Anforderungen einer Datei (optional nur eines Frames), Namen aus dem Live-Stand */
  async list(p: Principal, fileId: string, nodeId?: string): Promise<Requirement[]> {
    await this.d.access.requireFile(p, fileId, "read");
    const rows = await this.d.sql.query<Row>(`${SELECT} where r.file_id = $1 ${nodeId ? "and r.node_id = $2" : ""} order by r.node_id, r.position, r.created_at`, nodeId ? [fileId, nodeId] : [fileId]);
    if (!rows.length) return [];
    const doc = (await this.d.loadLive(fileId, [...new Set(rows.map((r) => r.node_id))]).catch(() => undefined))?.document;
    return rows.map((r) => this.map({ ...r, node_name: doc?.nodes[r.node_id]?.name ?? r.node_name }));
  }

  async get(p: Principal, id: string): Promise<Requirement> {
    const r = await this.row(id);
    await this.d.access.requireFile(p, r.file_id, "read");
    return this.map(r);
  }

  private criteria(input: RequirementInput["criteria"], old: Criterion[] = []): Criterion[] {
    if (!input) return old;
    const prev = new Map(old.map((c) => [c.id, c]));
    return input.map((c) => ({ id: c.id && prev.has(c.id) ? c.id : randomUUID().slice(0, 8), text: c.text.trim(), done: c.done ?? prev.get(c.id ?? "")?.done ?? false })).filter((c) => c.text);
  }

  /** Neu anlegen (ohne id) oder ändern. Nur Status/Häkchen ändern geht mit der Rolle Entwickeln. */
  async save(p: Principal, fileId: string, id: string | undefined, b: RequirementInput): Promise<Requirement> {
    const old = id ? await this.row(id) : undefined;
    if (old && old.file_id !== fileId) throw httpError(404, "Anforderung nicht gefunden");
    // Häkchen und Status: Entwickeln; Text, Kriterien, Frame: Bearbeiten
    const onlyProgress = !!old && b.title === undefined && b.story === undefined && b.nodeId === undefined
      && (b.criteria === undefined || (b.criteria.length === old.criteria.length && b.criteria.every((c, i) => c.text.trim() === old.criteria[i]!.text && (c.id === undefined || c.id === old.criteria[i]!.id))));
    const { orgId } = await this.d.access.requireFile(p, fileId, onlyProgress ? "develop" : "write");
    const nodeId = b.nodeId ?? old?.node_id;
    if (!nodeId) throw httpError(400, "nodeId fehlt (Frame der Anforderung)");
    const doc = (await this.d.loadLive(fileId, [nodeId])).document;
    const node = doc.nodes[nodeId];
    if (!node) throw httpError(404, `Ebene ${nodeId} gibt es nicht`);
    const title = (b.title ?? old?.title ?? "").trim();
    if (!title) throw httpError(400, "Titel fehlt");
    const criteria = this.criteria(b.criteria, old?.criteria);
    const status = b.status ?? old?.status ?? "open";
    const story = b.story ?? old?.story ?? "";
    const rid = old?.id ?? randomUUID();
    if (old) {
      await this.d.sql.query("update requirements set node_id = $2, node_name = $3, title = $4, story = $5, criteria = $6, status = $7, updated_by = $8, updated_at = now() where id = $1",
        [rid, nodeId, node.name, title, story, JSON.stringify(criteria), status, p.user?.id ?? null]);
    } else {
      const pos = await this.d.sql.one<{ n: number }>("select coalesce(max(position), -1) + 1 as n from requirements where file_id = $1 and node_id = $2", [fileId, nodeId]);
      await this.d.sql.query(`insert into requirements (id, file_id, node_id, node_name, title, story, criteria, status, position, created_by, created_via, updated_by)
        values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $10)`,
        [rid, fileId, nodeId, node.name, title, story, JSON.stringify(criteria), status, pos?.n ?? 0, p.user?.id ?? null, p.via]);
    }
    await this.changed(p, orgId, fileId, old ? "requirement.updated" : "requirement.created", { id: rid, nodeId, title, status });
    return this.map(await this.row(rid));
  }

  async remove(p: Principal, id: string) {
    const r = await this.row(id);
    const { orgId } = await this.d.access.requireFile(p, r.file_id, "write");
    await this.d.sql.query("delete from requirements where id = $1", [id]);
    await this.changed(p, orgId, r.file_id, "requirement.deleted", { id, nodeId: r.node_id, title: r.title });
  }

  private async changed(p: Principal, orgId: string, fileId: string, action: string, data: Record<string, unknown>) {
    this.d.hub.emit(fileId, "roundtrip", { event: "requirement.changed", ...data });
    await this.d.audit(p, { orgId, action, targetType: "file", targetId: fileId, data });
  }

  /** Ticket-Verbindungen des Projekts (aus den Webhooks) */
  connections(projectId: string): Promise<Connection[]> { return this.d.integrations.issueConnections(projectId); }
  private get reg() { return this.d.integrations.registry; }

  /** Welche Systeme können Tickets anlegen (für die Oberfläche, ohne Geheimnisse) */
  async systems(p: Principal, fileId: string): Promise<{ system: string; label: string; target: string }[]> {
    const { projectId } = await this.d.access.requireFile(p, fileId, "read");
    return (await this.connections(projectId)).map((c) => ({ system: c.plugin, label: this.reg.get(c.plugin)?.name ?? c.plugin, target: this.reg.describe(c) }));
  }

  private async setIssues(p: Principal, r: Row, orgId: string, issues: IssueLink[], action: string, data: Record<string, unknown>) {
    await this.d.sql.query("update requirements set issues = $2, updated_by = $3, updated_at = now() where id = $1", [r.id, JSON.stringify(issues), p.user?.id ?? null]);
    await this.changed(p, orgId, r.file_id, action, { id: r.id, nodeId: r.node_id, ...data });
    return this.map(await this.row(r.id));
  }

  /** Vorhandenes Ticket über seine Adresse verknüpfen (Titel und Stand werden abgefragt, wenn eine Verbindung passt) */
  async linkIssue(p: Principal, id: string, url: string): Promise<Requirement> {
    const r = await this.row(id);
    const { orgId, projectId } = await this.d.access.requireFile(p, r.file_id, "develop");
    const parsed = this.reg.parseIssueUrl(url);
    if (!parsed) throw httpError(400, "Adresse nicht erkannt – erwartet wird die Adresse eines Tickets, etwa ein Issue in GitHub oder GitLab, ein Jira-Vorgang (…/browse/KEY-1), ein Work Item oder ein Arbeitspaket");
    if (r.issues.some((i) => i.system === parsed.system && i.key === parsed.key)) return this.map(r);
    let link: IssueLink = parsed;
    const conn = this.reg.connectionFor(await this.connections(projectId), parsed);
    if (conn) link = await this.d.integrations.fetchIssue(conn, parsed).catch((e: Error) => ({ ...parsed, error: e.message }));
    return this.setIssues(p, r, orgId, [...r.issues, link], "requirement.issue_linked", { issue: { system: link.system, key: link.key, url: link.url } });
  }

  async unlinkIssue(p: Principal, id: string, key: string): Promise<Requirement> {
    const r = await this.row(id);
    const { orgId } = await this.d.access.requireFile(p, r.file_id, "develop");
    const issues = r.issues.filter((i) => i.key !== key && i.url !== key);
    if (issues.length === r.issues.length) throw httpError(404, "Ticket ist nicht verknüpft");
    return this.setIssues(p, r, orgId, issues, "requirement.issue_unlinked", { key });
  }

  /** Ticket aus der Anforderung anlegen (System wählen, wenn das Projekt mehrere Verbindungen hat) */
  async createIssue(p: Principal, id: string, system?: string): Promise<Requirement> {
    const r = await this.row(id);
    const { orgId, projectId } = await this.d.access.requireFile(p, r.file_id, "develop");
    const conns = await this.connections(projectId);
    const conn = system ? conns.find((c) => c.plugin === system) : conns[0];
    if (!conn) {
      throw httpError(400, system
        ? `Keine Verbindung zu ${this.reg.get(system)?.name ?? system} im Projekt – unter Projekteinstellungen → Webhooks anlegen`
        : "Das Projekt hat keine Verbindung zu einem Ticketsystem – unter Projekteinstellungen → Webhooks anlegen (aktivierte Integrationen der Organisation)");
    }
    const meta = (await this.d.files.get(r.file_id))!;
    const link = `${this.d.baseUrl()}/file/${r.file_id}?node=${encodeURIComponent(r.node_id)}`;
    const name = (await this.d.loadLive(r.file_id, [r.node_id]).catch(() => undefined))?.document.nodes[r.node_id]?.name ?? r.node_name;
    let issue: IssueLink;
    try { issue = await this.d.integrations.createIssue(conn, issueContent(r, { name, file: meta.name }, link)); }
    catch (e) { throw httpError(502, (e as Error).message); }
    return this.setIssues(p, r, orgId, [...r.issues, issue], "requirement.issue_created", { issue: { system: issue.system, key: issue.key, url: issue.url } });
  }

  // ---- Testfälle (Testmanagement als Plugin mit der Fähigkeit tests) ----

  /** Verbindungen des Projekts zu einem Testmanagement */
  testConnections(projectId: string): Promise<Connection[]> { return this.d.integrations.testConnections(projectId); }

  /** Welche Testmanagement-Systeme können Testfälle anlegen (für die Oberfläche) */
  async testSystems(p: Principal, fileId: string): Promise<{ system: string; label: string; target: string; hook: boolean }[]> {
    const { projectId } = await this.d.access.requireFile(p, fileId, "read");
    return (await this.testConnections(projectId)).map((c) => ({ system: c.plugin, label: this.reg.get(c.plugin)?.name ?? c.plugin, target: this.reg.describe(c), hook: !!c.config.hookSecret }));
  }

  private async setTests(p: Principal, r: Row, orgId: string, tests: TestLink[], action: string, data: Record<string, unknown>) {
    await this.d.sql.query("update requirements set tests = $2, updated_by = $3, updated_at = now() where id = $1", [r.id, JSON.stringify(tests), p.user?.id ?? null]);
    await this.changed(p, orgId, r.file_id, action, { id: r.id, nodeId: r.node_id, ...data });
    return this.map(await this.row(r.id));
  }

  /** Vorhandenen Testfall über seine Adresse verknüpfen (Titel und Ergebnis werden abgefragt, wenn eine Verbindung passt) */
  async linkTest(p: Principal, id: string, url: string): Promise<Requirement> {
    const r = await this.row(id);
    const { orgId, projectId } = await this.d.access.requireFile(p, r.file_id, "develop");
    const parsed = this.reg.parseTestUrl(url);
    if (!parsed) throw httpError(400, "Adresse nicht erkannt – erwartet wird die Adresse eines Testfalls, die ein aktives Test-Plugin kennt");
    const tests = r.tests ?? [];
    if (tests.some((t) => t.system === parsed.system && t.key === parsed.key)) return this.map(r);
    let link: TestLink = parsed;
    const conn = this.reg.testConnectionFor(await this.testConnections(projectId), parsed);
    if (conn) link = await this.d.integrations.fetchTest(conn, parsed).catch((e: Error) => ({ ...parsed, error: e.message }));
    return this.setTests(p, r, orgId, [...tests, link], "requirement.test_linked", { test: { system: link.system, key: link.key, url: link.url } });
  }

  async unlinkTest(p: Principal, id: string, key: string): Promise<Requirement> {
    const r = await this.row(id);
    const { orgId } = await this.d.access.requireFile(p, r.file_id, "develop");
    const tests = (r.tests ?? []).filter((t) => t.key !== key && t.url !== key);
    if (tests.length === (r.tests ?? []).length) throw httpError(404, "Testfall ist nicht verknüpft");
    return this.setTests(p, r, orgId, tests, "requirement.test_unlinked", { key });
  }

  /** Testfall aus der Anforderung anlegen: Abnahmekriterien als Schritte, Soll-Bild des Frames als Anhang */
  async createTest(p: Principal, id: string, system?: string): Promise<Requirement> {
    const r = await this.row(id);
    const { orgId, projectId } = await this.d.access.requireFile(p, r.file_id, "develop");
    const conns = await this.testConnections(projectId);
    const conn = system ? conns.find((c) => c.plugin === system) : conns[0];
    if (!conn) {
      throw httpError(400, system
        ? `Keine Verbindung zu ${this.reg.get(system)?.name ?? system} im Projekt – unter Projekteinstellungen → Webhooks anlegen`
        : "Das Projekt hat keine Verbindung zu einem Testmanagement – unter Projekteinstellungen → Webhooks anlegen (aktivierte Test-Plugins der Organisation)");
    }
    const meta = (await this.d.files.get(r.file_id))!;
    const link = `${this.d.baseUrl()}/file/${r.file_id}?node=${encodeURIComponent(r.node_id)}`;
    const live = await this.d.loadLive(r.file_id, [r.node_id]).catch(() => undefined);
    const name = live?.document.nodes[r.node_id]?.name ?? r.node_name;
    // Soll-Bild: Frame im Live-Stand (ohne Bild geht es auch)
    let image: { name: string; png: Uint8Array } | undefined;
    if (live?.document.nodes[r.node_id]) {
      try {
        const { renderNodePng } = await import("./queries.ts");
        image = { name: `${name.replace(/[\/:*?"<>|]+/g, "_").slice(0, 80) || "frame"}.png`, png: (await renderNodePng(live, r.node_id, 2, 2000)).png };
      } catch { /* Rendern fehlgeschlagen: ohne Bild */ }
    }
    let test: TestLink;
    try { test = await this.d.integrations.createTest(conn, { ...issueContent(r, { name, file: meta.name }, link), image }); }
    catch (e) { throw httpError(502, (e as Error).message); }
    return this.setTests(p, r, orgId, [...(r.tests ?? []), test], "requirement.test_created", { test: { system: test.system, key: test.key, url: test.url } });
  }

  /**
   * Ergebnisse aus einem eingehenden Webhook übernehmen: alle Anforderungen des Projekts, die den Testfall des Systems
   * verknüpfen. Liefert die Zahl geänderter Verknüpfungen.
   */
  async applyTestResults(projectId: string, system: string, results: TestResultEvent[]): Promise<number> {
    if (!results.length) return 0;
    const keys = [...new Set(results.map((x) => x.key))];
    const rows = await this.d.sql.query<Row>(`${SELECT} join files f on f.id = r.file_id where f.project_id = $1 and f.deleted_at is null
      and exists (select 1 from jsonb_array_elements(r.tests) t where t->>'system' = $2 and t->>'key' = any($3::text[]))`, [projectId, system, keys]);
    let changed = 0;
    const files = new Set<string>();
    for (const r of rows) {
      const next = (r.tests ?? []).map((t) => {
        const hit = t.system === system ? results.filter((x) => x.key === t.key).at(-1) : undefined;
        if (!hit) return t;
        changed++;
        return { ...t, result: hit.result, status: hit.status, ...(hit.at ? { executedAt: hit.at } : {}), syncedAt: new Date().toISOString(), error: undefined };
      });
      await this.d.sql.query("update requirements set tests = $2 where id = $1", [r.id, JSON.stringify(next)]);
      files.add(r.file_id);
    }
    for (const f of files) this.d.hub.emit(f, "roundtrip", { event: "requirement.changed", synced: true });
    return changed;
  }

  /** Titel und Stand der verknüpften Tickets abfragen (einer Anforderung oder aller einer Datei) */
  async sync(p: Principal, fileId: string, id?: string): Promise<{ requirements: Requirement[]; updated: number; failed: number }> {
    const { projectId } = await this.d.access.requireFile(p, fileId, "read");
    const conns = await this.connections(projectId);
    const testConns = await this.testConnections(projectId);
    const rows = await this.d.sql.query<Row>(`${SELECT} where r.file_id = $1 ${id ? "and r.id = $2" : ""} and (jsonb_array_length(r.issues) > 0 or jsonb_array_length(r.tests) > 0)`, id ? [fileId, id] : [fileId]);
    let updated = 0, failed = 0;
    for (const r of rows) {
      const tests = await Promise.all((r.tests ?? []).map(async (t) => {
        const c = this.reg.testConnectionFor(testConns, t);
        if (!c) return t;
        try { const n = await this.d.integrations.fetchTest(c, t); updated++; return n; }
        catch (e) { failed++; return { ...t, error: (e as Error).message, syncedAt: new Date().toISOString() }; }
      }));
      if (tests.length) await this.d.sql.query("update requirements set tests = $2 where id = $1", [r.id, JSON.stringify(tests)]);
      const next = await Promise.all(r.issues.map(async (i) => {
        const c = this.reg.connectionFor(conns, i);
        if (!c) return i;
        try { const n = await this.d.integrations.fetchIssue(c, i); updated++; return n; }
        catch (e) { failed++; return { ...i, error: (e as Error).message, syncedAt: new Date().toISOString() }; }
      }));
      await this.d.sql.query("update requirements set issues = $2 where id = $1", [r.id, JSON.stringify(next)]);
    }
    if (rows.length) this.d.hub.emit(fileId, "roundtrip", { event: "requirement.changed", synced: true });
    return { requirements: await this.list(p, fileId), updated, failed };
  }
}

