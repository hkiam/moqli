/**
 * Repository-Verbindung je Projekt über ein Integrations-Plugin mit der Fähigkeit `repository` (docs/15; eingebaut:
 * GitLab, auch selbst gehostet, und GitHub). Der Kern hält Rechte, Ablage, Verweise und Protokoll; das Plugin spricht mit
 * dem Anbieter. Stufe 1 – nur lesend:
 * - Code-Links prüfen (gibt es den Pfad im Standard-Branch?) und als Deep-Link öffnen,
 * - Quelltext verknüpfter Dateien lesen (`get_code` für Agenten),
 * - Merge Requests und Commits, die Moqli-Links (`…/file/<id>?node=<id>` oder `moqli:<id>#<node>`) nennen,
 *   am Frame zeigen; eingehender Webhook (GitLab/GitHub) oder Abgleich auf Knopfdruck,
 * - gemergte MRs setzen genannte Dev-Items auf „umgesetzt“.
 * Stufe 2 – schreibend, nie direkt auf den Standard-Branch:
 * - Tokens einer Datei als Merge Request bzw. Pull Request (neuer Branch `moqli/tokens-…`),
 * - Tag für ein Projekt-Release.
 * Das Token liegt verschlüsselt (Secrets) in der Datenbank und verlässt den Server nie.
 */
import { randomBytes } from "node:crypto";
import { httpError, roleAllows, type Access, type Principal } from "./access.ts";
import type { Sql } from "./db.ts";
import type { Integrations } from "./integrations/service.ts";
import { RepoError, type Fetch, type RepoChange, type RepoConnection, type RepositoryCapability } from "./integrations/types.ts";
import type { Roundtrip } from "./roundtrip.ts";
import type { Secrets } from "./secrets.ts";
import type { MoqliDocument } from "@moqli/model";
import { exportTokens } from "@moqli/io-code";

/** Plugin-ID des Anbieters (gitlab, github oder ein externes Plugin mit repository) */
export type RepoProvider = string;
export interface RepoConfig {
  provider: RepoProvider;
  /** Web-Adresse des Servers, z. B. https://gitlab.example.org oder https://github.com */
  url: string;
  /** Pfad des Repositorys: gruppe/untergruppe/projekt bzw. besitzer/name */
  repo: string;
  branch: string;
  /** Wurzelpfad im Repository, vor Code-Link-Pfade gesetzt (z. B. apps/web) */
  root: string;
  hasToken: boolean;
  /** Adresse und Geheimnis für den eingehenden Webhook (nur für Projekt-Admins) */
  webhookUrl: string;
  webhookSecret?: string;
  updatedAt: string;
}
export interface RepoMention {
  kind: "mr" | "commit"; ref: string; title: string; url: string; state: string; pipeline: string | null; author: string | null;
  fileId: string; nodeId: string | null; updatedAt: string;
}
export type TokenMrFormat = "json" | "css" | "tailwind";
export interface TokenMr { unchanged: boolean; path: string; branch?: string; url?: string; ref?: string; count: number }
export interface LinkCheck { nodeId: string; path: string; ok: boolean | null; url: string | null; error?: string }

interface Row { project_id: string; provider: RepoProvider; url: string; repo: string; branch: string; root: string; token: string | null; webhook_secret: string; updated_at: Date }

export interface ReposDeps {
  sql: Sql; access: Access; secrets: Secrets; roundtrip: Roundtrip; baseUrl(): string;
  /** aktueller Stand einer Datei (Live-Stand) und ihre Metadaten */
  loadDoc(fileId: string): Promise<{ document: MoqliDocument; name: string; version: number }>;
  /** fetch mit Prüfung des Ziels (wie bei Webhooks) */
  fetch: Fetch;
  integrations: Integrations;
  audit(p: Principal, e: { orgId?: string; action: string; targetType: string; targetId: string; data?: Record<string, unknown> }): Promise<void>;
}

const MAX_CODE = 300_000;
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

/** Moqli-Verweise in Texten: …/file/<id>[?…node=<id>] oder moqli:<id>[#<node>] */
export function moqliRefs(text: string): { fileId: string; nodeId: string | null }[] {
  const out = new Map<string, { fileId: string; nodeId: string | null }>();
  const re = new RegExp(`(?:/file/|moqli:)(${UUID})([^\\s)\\]"'<>]*)`, "gi");
  for (const m of text.matchAll(re)) {
    const rest = m[2] ?? "";
    const q = rest.match(/[?&]node=([\w:;%-]+)/);
    const h = rest.match(/^#([\w:;-]+)/);
    let nodeId: string | null = null;
    try { nodeId = q ? decodeURIComponent(q[1]!) : h ? h[1]! : null; } catch { nodeId = null; }
    if (nodeId && !/^[\w:;-]{1,200}$/.test(nodeId)) nodeId = null;
    const fileId = m[1]!.toLowerCase();
    out.set(`${fileId}#${nodeId ?? ""}`, { fileId, nodeId });
  }
  return [...out.values()];
}

/** Pfad im Repository: Wurzel + Link-Pfad, ohne „..“ */
export function repoPath(root: string, path: string): string {
  const parts = [...root.split("/"), ...path.split("/")].filter((s) => s && s !== ".");
  if (parts.some((s) => s === "..")) throw httpError(400, "Pfad darf kein „..“ enthalten");
  return parts.join("/");
}

/** Fehler des Plugins als HTTP-Fehler (Rechte/Fehlendes → 502 mit Meldung des Plugins) */
function upstream(e: unknown, status = 502): never {
  if (e instanceof RepoError) throw httpError(status, e.message);
  if ((e as { statusCode?: number }).statusCode) throw e;
  throw httpError(status, `Repository: ${(e as Error).message}`);
}

export class Repos {
  private checks = new Map<string, { at: number; ok: boolean }>();
  constructor(private readonly d: ReposDeps) {}

  private async row(projectId: string) {
    return this.d.sql.one<Row>("select * from project_repos where project_id = $1", [projectId]);
  }

  private toConfig(r: Row, manage: boolean): RepoConfig {
    return {
      provider: r.provider, url: r.url, repo: r.repo, branch: r.branch, root: r.root, hasToken: !!r.token,
      webhookUrl: `${this.d.baseUrl()}/api/hooks/git/${r.project_id}`, ...(manage ? { webhookSecret: r.webhook_secret } : {}),
      updatedAt: new Date(r.updated_at).toISOString(),
    };
  }

  /** Plugin des Anbieters; wirft, wenn es fehlt oder in der Organisation deaktiviert ist */
  private async plugin(r: Pick<Row, "provider" | "project_id">, orgId?: string): Promise<RepositoryCapability> {
    const p = this.d.integrations.registry.get(r.provider);
    if (!p?.repository) throw httpError(409, `Repository-Anbieter „${r.provider}“ ist nicht installiert`);
    const org = orgId ?? (await this.d.sql.one<{ org_id: string }>("select org_id from projects where id = $1", [r.project_id]))!.org_id;
    if (!(await this.d.integrations.enabled(org)).has(p.id)) throw httpError(409, `${p.name} ist in der Organisation deaktiviert (Verwaltung → Integrationen).`);
    return p.repository;
  }

  private ctx() { return this.d.integrations.registry.context(this.d.fetch); }

  private conn(r: Pick<Row, "url" | "repo" | "branch" | "token">, branch = r.branch): RepoConnection {
    return { url: r.url, repo: r.repo, branch, ...(r.token ? { token: this.d.secrets.open(r.token) } : {}) };
  }

  /** Deep-Link auf eine Datei im Standard-Branch (optional Zeile) */
  private webUrl(cap: RepositoryCapability, r: Row, path: string, ref = r.branch, line?: number) {
    return cap.webUrl(this.conn(r), repoPath(r.root, path), ref, line);
  }

  async get(p: Principal, projectId: string): Promise<RepoConfig | null> {
    const role = await this.d.access.requireProject(p, projectId, "read");
    const r = await this.row(projectId);
    return r ? this.toConfig(r, roleAllows(role, "manage")) : null;
  }

  /** Verbindung anlegen oder ändern; prüft sie gleich (Standard-Branch wird übernommen, wenn leer) */
  async set(p: Principal, projectId: string, b: { provider: RepoProvider; url: string; repo: string; branch?: string | undefined; root?: string | undefined; token?: string | null | undefined }) {
    await this.d.access.requireProject(p, projectId, "manage");
    const plugin = this.d.integrations.registry.get(b.provider);
    if (!plugin?.repository) throw httpError(400, `Unbekannter Repository-Anbieter „${b.provider}“`);
    const org = (await this.d.sql.one<{ org_id: string }>("select org_id from projects where id = $1", [projectId]))!.org_id;
    if (!(await this.d.integrations.enabled(org)).has(plugin.id)) throw httpError(400, `${plugin.name} ist in der Organisation nicht aktiviert (Verwaltung → Integrationen).`);
    const url = b.url.trim().replace(/\/+$/, "");
    if (!/^https?:\/\/[^/]+$/i.test(url)) throw httpError(400, "Adresse des Servers ohne Pfad angeben, z. B. https://gitlab.example.org");
    const repo = b.repo.trim().replace(/^\/+|\/+$/g, "").replace(/\.git$/, "");
    if (!/^[\w.-]+(\/[\w.-]+)+$/.test(repo)) throw httpError(400, "Repository als Pfad angeben, z. B. gruppe/projekt");
    const old = await this.row(projectId);
    const token = b.token === undefined ? old?.token ?? null : b.token ? this.d.secrets.seal(b.token) : null;
    let info: { defaultBranch?: string };
    try { info = await plugin.repository.probe(this.ctx(), this.conn({ url, repo, branch: b.branch?.trim() || "main", token })); }
    catch (e) { throw httpError(400, `Verbindung fehlgeschlagen: ${(e as Error).message}`); }
    const branch = b.branch?.trim() || info.defaultBranch || "main";
    const root = (b.root ?? "").trim().replace(/^\/+|\/+$/g, "");
    await this.d.sql.query(
      `insert into project_repos (project_id, provider, url, repo, branch, root, token, webhook_secret, updated_by, updated_at) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, now())
       on conflict (project_id) do update set provider = $2, url = $3, repo = $4, branch = $5, root = $6, token = $7, updated_by = $9, updated_at = now()`,
      [projectId, b.provider, url, repo, branch, root, token, old?.webhook_secret ?? randomBytes(24).toString("hex"), p.user?.id ?? null]);
    this.checks.clear();
    return this.toConfig((await this.row(projectId))!, true);
  }

  async remove(p: Principal, projectId: string) {
    await this.d.access.requireProject(p, projectId, "manage");
    await this.d.sql.query("delete from project_repos where project_id = $1", [projectId]);
  }

  /** Verbindung des Projekts einer Datei (mit Leserecht an der Datei) */
  private async forFile(p: Principal, fileId: string) {
    const f = await this.d.access.requireFile(p, fileId, "read");
    const r = await this.row(f.projectId);
    if (!r) throw Object.assign(httpError(404, "Für dieses Projekt ist kein Repository verbunden (Projekt-Einstellungen › Repository)."), { code: "no-repo" });
    return { ...f, repo: r, cap: await this.plugin(r, f.orgId) };
  }

  private async exists(cap: RepositoryCapability, r: Row, path: string): Promise<boolean> {
    const full = repoPath(r.root, path);
    const key = `${r.project_id}:${r.branch}:${full}`;
    const hit = this.checks.get(key);
    if (hit && Date.now() - hit.at < 5 * 60_000) return hit.ok;
    const ok = await cap.exists(this.ctx(), this.conn(r), full);
    this.checks.set(key, { at: Date.now(), ok });
    return ok;
  }

  /** Code-Links einer Datei prüfen (Pfade aus den Dev-Items, die zu diesem Repository gehören) */
  async checkLinks(p: Principal, fileId: string): Promise<LinkCheck[]> {
    const { repo: r, cap } = await this.forFile(p, fileId);
    const items = await this.d.sql.query<{ node_id: string; code: { path?: string; repo?: string } | null }>("select node_id, code from dev_items where file_id = $1 and code ? 'path'", [fileId]);
    const out: LinkCheck[] = [];
    const list = items.filter((i) => i.code?.path && (!i.code.repo || i.code.repo === r.repo || r.repo.endsWith(`/${i.code.repo}`))).slice(0, 200);
    for (let i = 0; i < list.length; i += 5) {
      out.push(...await Promise.all(list.slice(i, i + 5).map(async (it): Promise<LinkCheck> => {
        const path = it.code!.path!;
        try { return { nodeId: it.node_id, path, ok: await this.exists(cap, r, path), url: this.webUrl(cap, r, path) }; }
        catch (e) { return { nodeId: it.node_id, path, ok: null, url: null, error: (e as Error).message }; }
      })));
    }
    return out;
  }

  /** Quelltext lesen: Pfad direkt oder aus dem Code-Link eines Knotens */
  async code(p: Principal, fileId: string, q: { nodeId?: string | undefined; path?: string | undefined; ref?: string | undefined }) {
    const { repo: r, cap } = await this.forFile(p, fileId);
    let path = q.path;
    if (!path && q.nodeId) {
      const it = await this.d.sql.one<{ code: { path?: string } | null }>("select code from dev_items where file_id = $1 and node_id = $2", [fileId, q.nodeId]);
      path = it?.code?.path;
      if (!path) throw httpError(404, `Knoten ${q.nodeId} hat keinen Code-Link mit Pfad (link_code)`);
    }
    if (!path) throw httpError(400, "nodeId oder path angeben");
    const full = repoPath(r.root, path);
    const ref = q.ref || r.branch;
    let file: { text: string } | undefined;
    try { file = await cap.read(this.ctx(), this.conn(r), full, ref); } catch (e) { upstream(e); }
    if (!file) throw httpError(404, `${full} gibt es in ${ref} nicht`);
    const text = file.text;
    return { path: full, ref, url: this.webUrl(cap, r, path, ref), size: text.length, truncated: text.length > MAX_CODE, content: text.slice(0, MAX_CODE) };
  }

  /** Merge Requests und Commits, die die Datei (oder einen Knoten darin) nennen */
  async mentions(p: Principal, fileId: string, nodeId?: string): Promise<RepoMention[]> {
    await this.d.access.requireFile(p, fileId, "read");
    const rows = await this.d.sql.query<{ kind: "mr" | "commit"; ref: string; title: string; url: string; state: string; pipeline: string | null; author: string | null; file_id: string; node_id: string; updated_at: Date }>(
      `select * from repo_mentions where file_id = $1 and ($2::text is null or node_id = $2 or node_id = '') order by updated_at desc limit 100`, [fileId, nodeId ?? null]);
    return rows.map((r) => ({ kind: r.kind, ref: r.ref, title: r.title, url: r.url, state: r.state, pipeline: r.pipeline, author: r.author, fileId: r.file_id, nodeId: r.node_id || null, updatedAt: new Date(r.updated_at).toISOString() }));
  }

  // ---- eingehend: Webhook und Abgleich ----

  /** Projekte, deren Dateien ein Repository nennen darf: alle derselben Organisation mit demselben Repository */
  private async scope(r: Row): Promise<Set<string>> {
    const rows = await this.d.sql.query<{ project_id: string }>(
      `select pr.project_id from project_repos pr join projects p on p.id = pr.project_id and p.deleted_at is null
       where p.org_id = (select org_id from projects where id = $1) and pr.provider = $2 and lower(pr.url) = lower($3) and lower(pr.repo) = lower($4)`, [r.project_id, r.provider, r.url, r.repo]);
    return new Set(rows.map((x) => x.project_id));
  }

  /** Verweise speichern; gemergte MRs setzen genannte Dev-Items (ready/in_progress) auf „umgesetzt“ */
  private async ingest(r: Row, m: RepoChange) {
    const refs = moqliRefs(`${m.title}\n${m.text}`);
    if (!refs.length) return { mentions: 0, done: 0 };
    const scope = await this.scope(r);
    const files = await this.d.sql.query<{ id: string; project_id: string }>("select id, project_id from files where id = any($1::uuid[]) and deleted_at is null", [[...new Set(refs.map((x) => x.fileId))]]);
    const ok = new Set(files.filter((f) => scope.has(f.project_id)).map((f) => f.id));
    let mentions = 0, done = 0;
    for (const x of refs) {
      if (!ok.has(x.fileId)) continue;
      await this.d.sql.query(
        `insert into repo_mentions (project_id, kind, ref, file_id, node_id, title, url, state, pipeline, author, updated_at) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, now())
         on conflict (project_id, kind, ref, file_id, node_id) do update set title = $6, url = $7, state = $8, pipeline = coalesce($9, repo_mentions.pipeline), author = coalesce($10, repo_mentions.author), updated_at = now()`,
        [r.project_id, m.kind, m.ref, x.fileId, x.nodeId ?? "", m.title.slice(0, 500), m.url, m.state, m.pipeline ?? null, m.author]);
      mentions++;
      if (m.kind === "mr" && m.state === "merged" && x.nodeId) {
        const it = await this.d.sql.one<{ status: string | null }>("select status from dev_items where file_id = $1 and node_id = $2", [x.fileId, x.nodeId]);
        if (it?.status === "ready" || it?.status === "in_progress") {
          try {
            await this.d.roundtrip.setDev({ user: undefined, via: "system" }, x.fileId, x.nodeId, { status: "done", note: `Umgesetzt mit ${m.url}` }, { system: true });
            done++;
          } catch { /* Knoten nicht mehr vorhanden */ }
        }
      }
    }
    return { mentions, done };
  }

  /** Eingehender Webhook; Prüfung von Geheimnis bzw. Signatur und Auswertung übernimmt das Plugin */
  async hook(projectId: string, headers: Record<string, string | string[] | undefined>, raw: Buffer) {
    const r = await this.row(projectId);
    if (!r) throw httpError(404, "Nicht gefunden");
    const cap = await this.plugin(r);
    if (!cap.hook) throw httpError(404, "Dieser Anbieter liefert keine Webhooks");
    const h = (k: string) => { const v = headers[k]; return Array.isArray(v) ? v[0] : v; };
    let parsed: ReturnType<NonNullable<RepositoryCapability["hook"]>>;
    try { parsed = cap.hook(r.webhook_secret, h, raw); }
    catch (e) { if (e instanceof RepoError) throw httpError(e.status === 401 ? 401 : 400, e.message); throw httpError(400, "Ungültiger Webhook"); }
    let mentions = 0, done = 0;
    if (parsed.pipeline) await this.d.sql.query("update repo_mentions set pipeline = $3, updated_at = now() where project_id = $1 and kind = 'mr' and ref = $2", [projectId, parsed.pipeline.mr, parsed.pipeline.status]);
    for (const c of parsed.changes) { const x = await this.ingest(r, c); mentions += x.mentions; done += x.done; }
    return { event: parsed.event, mentions, done };
  }

  /** Abgleich ohne Webhook: MRs/PRs suchen, die Dateien des Projekts nennen */
  async sync(p: Principal, projectId: string) {
    await this.d.access.requireProject(p, projectId, "write");
    const r = await this.row(projectId);
    if (!r) throw httpError(404, "Kein Repository verbunden");
    const cap = await this.plugin(r);
    if (!cap.search) throw httpError(400, "Dieser Anbieter kann Merge Requests nicht durchsuchen");
    const files = await this.d.sql.query<{ id: string }>("select id from files where project_id = $1 and deleted_at is null order by updated_at desc limit 50", [projectId]);
    let mentions = 0, done = 0;
    for (const f of files) {
      let list: RepoChange[] = [];
      try { list = await cap.search(this.ctx(), this.conn(r), f.id); } catch (e) { upstream(e); }
      for (const m of list) { const x = await this.ingest(r, m); mentions += x.mentions; done += x.done; }
    }
    return { files: files.length, mentions, done };
  }

  // ---------- Stufe 2: schreibend ----------

  /**
   * Tokens (Variablen) einer Datei als Merge Request bzw. Pull Request: neuer Branch vom Standard-Branch, ein Commit
   * mit der Token-Datei (Format wie `tokens pull`), MR mit Moqli-Link in der Beschreibung. Unverändert → kein MR.
   */
  async tokensMr(p: Principal, fileId: string, o: { format?: TokenMrFormat | undefined; path?: string | undefined; title?: string | undefined } = {}): Promise<TokenMr> {
    const { repo: r, orgId, cap } = await this.forFile(p, fileId);
    await this.d.access.requireFile(p, fileId, "write");
    if (!cap.proposeFile) throw httpError(400, "Dieser Anbieter kann keine Merge Requests anlegen.");
    if (!r.token) throw httpError(400, "Für Merge Requests braucht die Repository-Verbindung ein Token mit Schreibrechten.");
    const format = o.format ?? "json";
    const loaded = await this.d.loadDoc(fileId);
    const out = exportTokens(loaded.document, format);
    if (!out.count) throw httpError(400, "Die Datei hat keine Variablen.");
    const path = repoPath(r.root, o.path?.trim() || (format === "json" ? "tokens.json" : "tokens.css"));
    let old: { text: string; sha?: string } | undefined;
    try { old = await cap.read(this.ctx(), this.conn(r), path, r.branch); } catch (e) { upstream(e); }
    if (old?.text === out.text) return { unchanged: true, path, count: out.count };
    const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 12);
    const branch = `moqli/tokens-${fileId.slice(0, 8)}-v${loaded.version}-${stamp}`;
    const link = `${this.d.baseUrl()}/file/${fileId}`;
    const title = o.title?.trim() || `Design-Tokens aus „${loaded.name}“ (v${loaded.version})`;
    const description = `${out.count} Tokens aus Moqli: ${link}\n\nErzeugt von Moqli${p.user ? ` für ${p.user.name}` : ""}. Format: ${format}.${out.warnings.length ? `\n\nWarnungen:\n- ${out.warnings.slice(0, 20).join("\n- ")}` : ""}`;
    const message = `Design-Tokens aus Moqli (${loaded.name} v${loaded.version})`;
    let mr: { ref: string; url: string };
    try { mr = await cap.proposeFile(this.ctx(), this.conn(r), { branch, path, content: out.text, previous: old, message, title, description }); } catch (e) { upstream(e); }
    await this.ingest(r, { kind: "mr", ref: mr.ref, title, text: description, url: mr.url, state: "opened", author: p.user?.name ?? null });
    await this.d.audit(p, { orgId, action: "repo.tokens_mr", targetType: "file", targetId: fileId, data: { branch, path, url: mr.url, count: out.count } });
    return { unchanged: false, path, branch, url: mr.url, ref: mr.ref, count: out.count };
  }

  /** Tag im Repository anlegen (Standard-Branch bzw. `ref`), z. B. für ein Projekt-Release */
  async createTag(p: Principal, projectId: string, tag: string, o: { ref?: string | undefined; message?: string | undefined } = {}): Promise<{ tag: string; url: string; sha: string | null }> {
    await this.d.access.requireProject(p, projectId, "write");
    const r = await this.row(projectId);
    if (!r) throw Object.assign(httpError(404, "Für dieses Projekt ist kein Repository verbunden."), { code: "no-repo" });
    const cap = await this.plugin(r);
    if (!cap.createTag) throw httpError(400, "Dieser Anbieter kann keine Tags anlegen.");
    if (!r.token) throw httpError(400, "Für Tags braucht die Repository-Verbindung ein Token mit Schreibrechten.");
    const name = tag.trim();
    if (!/^[\w][\w.\/-]{0,199}$/.test(name) || name.includes("..")) throw httpError(400, "Ungültiger Tag-Name");
    const ref = o.ref?.trim() || r.branch;
    let sha: string | null = null;
    try { sha = (await cap.createTag(this.ctx(), this.conn(r), { name, ref, message: o.message })).sha; } catch (e) { upstream(e); }
    const url = cap.tagUrl(this.conn(r), name);
    await this.d.audit(p, { action: "repo.tag_created", targetType: "project", targetId: projectId, data: { tag: name, ref, sha } });
    return { tag: name, url, sha };
  }
}
