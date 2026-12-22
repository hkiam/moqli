/**
 * Dateibrowser (Welle 11): Suche über Dateien, Projekte und Personen (11.1); Ablage mit Favoriten, Entwürfen,
 * Duplizieren und Papierkorb je Projekt (11.2); eigene Dateien als Vorlage für sich oder die Organisation (11.4).
 * Alles nur im Rahmen der eigenen Rechte: Dateien wie in der Dateiliste, Projekte mit Leserecht,
 * Personen aus Organisationen, in denen man Mitglied (nicht Gast) ist.
 */
import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { liveDocument } from "../livedocument.ts";
import { ACTIVE_MEMBER, exportAllowed, httpError, roleAllows, type Principal } from "../access.ts";
import { rankMatches } from "../search.ts";
import { idParam, parse, requireUser, type Services } from "../services.ts";
import { sharedWithMe } from "../sharedwithme.ts";

/** Name der Kopie wie in Figma: „Name (Kopie)“ */
export const copyName = (name: string) => `${name} (Kopie)`.slice(0, 200);

/**
 * Entwürfe einer Person in einer Organisation: ein privates, geschütztes Projekt (nur die Person als Admin,
 * keine Standardrolle). Wird beim ersten Zugriff angelegt; Gäste haben keine Entwürfe.
 */
export async function ensureDrafts(s: Services, p: Principal, orgId: string): Promise<string> {
  const user = p.user;
  if (!user) throw httpError(401, "Anmeldung erforderlich");
  const role = await s.access.requireOrg(p, orgId, "member");
  if (role === "guest") throw httpError(403, "Gäste haben keine Entwürfe.");
  const cur = await s.db.one<{ id: string; deleted_at: Date | null }>("select id, deleted_at from projects where org_id = $1 and draft_of = $2", [orgId, user.id]);
  if (cur) {
    if (cur.deleted_at) await s.db.query("update projects set deleted_at = null, deleted_by = null where id = $1", [cur.id]);
    return cur.id;
  }
  const id = randomUUID();
  await s.db.tx(async (sql) => {
    await sql.query("insert into projects (id, org_id, name, description, default_role, created_by, draft_of, protected) values ($1, $2, 'Entwürfe', '', null, $3, $3, true) on conflict do nothing", [id, orgId, user.id]);
    await sql.query("insert into project_grants (project_id, subject_type, subject_id, role) select $1, 'user', $2, 'admin' where exists (select 1 from projects where id = $1)", [id, user.id]);
  });
  // gleichzeitige Anfrage hat schon angelegt
  return (await s.db.one<{ id: string }>("select id from projects where org_id = $1 and draft_of = $2", [orgId, user.id]))!.id;
}

export interface SearchResult {
  files: { id: string; name: string; projectId: string; project: string; updatedAt: string; version: number; cover?: unknown }[];
  projects: { id: string; name: string; orgId: string; fileCount: number }[];
  people: { id: string; name: string; email: string }[];
}

export function browserRoutes(app: FastifyInstance, s: Services) {
  /** Suche: ?q=<Text>&limit=<je Art, Standard 8> */
  app.get("/api/search", async (req): Promise<SearchResult> => {
    const user = requireUser(req);
    const { q, limit } = parse(z.object({ q: z.string().trim().min(1).max(100), limit: z.coerce.number().int().min(1).max(50).default(8) }), req.query);
    const orgs = await s.db.query<{ org_id: string; role: string }>(`select org_id, role from org_members where user_id = $1 and ${ACTIVE_MEMBER}`, [user.id]);

    const visible = await s.queryContext(req.principal).visibleFiles();
    const files = rankMatches(visible, q, (f) => [f.name], limit, (a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map((f) => ({ id: f.id, name: f.name, projectId: f.projectId, project: f.project, updatedAt: f.updatedAt, version: f.version, ...(f.cover ? { cover: f.cover } : {}) }));

    const rows = orgs.length ? await s.db.query<{ id: string; name: string; org_id: string; file_count: number }>(
      `select p.id, p.name, p.org_id, (select count(*)::int from files f where f.project_id = p.id and f.deleted_at is null) as file_count
       from projects p where p.org_id = any($1::uuid[]) and p.deleted_at is null and (p.draft_of is null or p.draft_of = $2)`, [orgs.map((o) => o.org_id), user.id]) : [];
    const roles = await s.access.projectRoles(user, rows.map((r) => r.id));
    const projects = rankMatches(rows.filter((r) => roles.has(r.id)), q, (p) => [p.name], limit)
      .map((p) => ({ id: p.id, name: p.name, orgId: p.org_id, fileCount: p.file_count }));

    // Gäste sehen keine Personenliste der Organisation (wie in der Mitgliederverwaltung nur mit Mitgliedschaft)
    const memberOrgs = orgs.filter((o) => o.role !== "guest").map((o) => o.org_id);
    const people = memberOrgs.length ? rankMatches(await s.db.query<{ id: string; name: string; email: string }>(
      `select distinct u.id, u.name, u.email from org_members m join users u on u.id = m.user_id
       where m.org_id = any($1::uuid[]) and not u.disabled and (m.expires_at is null or m.expires_at > now())`, [memberOrgs]), q, (u) => [u.name, u.email], limit) : [];

    return { files, projects, people };
  });

  /**
   * „Mit mir geteilt“ (Welle 17.2): ausdrücklich an die Person (oder ihre Teams) freigegebene Dateien und Projekte,
   * ohne Zugriff über die Organisation. Dateien mit Vorschau-Angaben und Favorit wie in der Dateiliste.
   */
  app.get("/api/shared-with-me", async (req) => {
    const user = requireUser(req);
    const items = await sharedWithMe(s.db, user.id);
    const stars = new Set((await s.db.query<{ file_id: string }>("select file_id from file_favorites where user_id = $1", [user.id])).map((r) => r.file_id));
    const out = [];
    for (const it of items) {
      if (it.kind === "project") { out.push(it); continue; }
      const f = await s.files.get(it.id);
      if (!f) continue;
      out.push({ ...it, file: { ...f, role: it.role, project: it.project, favorite: stars.has(f.id) } });
    }
    return { items: out };
  });

  // ---- Ablage (Welle 11.2) ----

  /** Favorit setzen bzw. entfernen (Stern); nur für Dateien, die man sehen darf */
  app.put("/api/files/:id/favorite", async (req) => {
    const user = requireUser(req);
    const { id } = parse(idParam, req.params);
    await s.access.requireFile(req.principal, id, "read");
    await s.db.query("insert into file_favorites (user_id, file_id) values ($1, $2) on conflict do nothing", [user.id, id]);
    return { id, favorite: true };
  });
  app.delete("/api/files/:id/favorite", async (req) => {
    const user = requireUser(req);
    const { id } = parse(idParam, req.params);
    await s.db.query("delete from file_favorites where user_id = $1 and file_id = $2", [user.id, id]);
    return { id, favorite: false };
  });

  /** Eigene Entwürfe (privates Projekt) der Organisation; legt sie beim ersten Mal an */
  app.post("/api/orgs/:orgId/drafts", async (req) => {
    const { orgId } = parse(z.object({ orgId: z.uuid() }), req.params);
    return { id: await ensureDrafts(s, req.principal, orgId) };
  });

  /**
   * Datei duplizieren (mit dem Live-Stand, ohne Kommentare und Freigaben). Braucht Leserecht und Exporterlaubnis
   * an der Quelle und Bearbeitungsrecht im Ziel. Ohne `projectId`: dasselbe Projekt, wenn man dort bearbeiten darf,
   * sonst die eigenen Entwürfe (wie in Figma).
   */
  app.post("/api/files/:id/duplicate", async (req, reply) => {
    const user = requireUser(req);
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ projectId: z.uuid().optional(), name: z.string().trim().min(1).max(200).optional() }), req.body ?? {});
    const src = await s.access.requireFile(req.principal, id, "read");
    const meta = await s.files.get(id);
    if (!meta) throw httpError(404, "Datei nicht gefunden");
    if (!exportAllowed(src.role, meta.viewerExport)) throw httpError(403, "Für diese Datei ist das Kopieren und Exportieren gesperrt.");
    let target = b.projectId;
    if (!target) target = roleAllows(await s.access.projectRole(user, src.projectId), "write") ? src.projectId : await ensureDrafts(s, req.principal, src.orgId);
    await s.access.requireProject(req.principal, target, "write");
    const project = await s.db.one<{ org_id: string }>("select org_id from projects where id = $1", [target]);
    if (project?.org_id !== src.orgId) throw httpError(400, "Kopien bleiben in derselben Organisation.");
    const doc = await liveDocument(s.live, id);
    const copy = await s.docs.createFromDocument(id, target, user.id, b.name ?? copyName(meta.name), doc);
    if (meta.cover) await s.files.setCover(copy.id, meta.cover);
    await s.audit(req.principal, { orgId: src.orgId, action: "file.duplicated", targetType: "file", targetId: copy.id, data: { from: id, name: copy.name } });
    reply.status(201);
    return (await s.files.get(copy.id)) ?? copy;
  });

  /** Papierkorb eines Projekts (wie der Papierkorb der Organisation, nur dieses Projekt) */
  app.get("/api/projects/:id/trash", async (req) => {
    const { id } = parse(idParam, req.params);
    await s.access.requireProject(req.principal, id, "read");
    const p = await s.db.one<{ org_id: string }>("select org_id from projects where id = $1", [id]);
    const all = await s.trash.list(req.principal, p!.org_id);
    return { days: all.days, files: all.files.filter((f) => f.projectId === id), projects: [] };
  });

  // ---- Eigene Vorlagen (Welle 11.4) ----

  interface TemplateRow { file_id: string; scope: "user" | "org"; description: string; created_by: string | null; creator: string | null; name: string; project_id: string; org_id: string; version: number; updated_at: Date; cover: unknown; meta: { pages: { internal: boolean }[] } }
  const TEMPLATE_SELECT = `select t.file_id, t.scope, t.description, t.created_by, u.name as creator, f.name, f.project_id, p.org_id, f.version, f.updated_at, f.cover, f.meta
    from file_templates t join files f on f.id = t.file_id and f.deleted_at is null join projects p on p.id = f.project_id and p.deleted_at is null
    left join users u on u.id = t.created_by`;

  /**
   * Vorlagen, die eine Person verwenden darf: eigene (angelegt von ihr, Datei noch lesbar) und die der Organisationen,
   * in denen sie Mitglied ist (nicht Gast) – Organisationsvorlagen auch ohne Zugriff auf die Datei selbst.
   */
  async function usableTemplates(p: Principal): Promise<TemplateRow[]> {
    const user = p.user;
    if (!user) return [];
    const orgs = (await s.db.query<{ org_id: string }>(`select org_id from org_members where user_id = $1 and role <> 'guest' and ${ACTIVE_MEMBER}`, [user.id])).map((r) => r.org_id);
    const rows = await s.db.query<TemplateRow>(`${TEMPLATE_SELECT} where (t.scope = 'org' and p.org_id = any($1::uuid[])) or (t.scope = 'user' and t.created_by = $2) order by f.name`, [orgs, user.id]);
    const out: TemplateRow[] = [];
    for (const r of rows) {
      if (r.scope === "org") { out.push(r); continue; }
      if (roleAllows((await s.access.fileRole(p, r.file_id))?.role, "read")) out.push(r);
    }
    return out;
  }
  async function usableTemplate(p: Principal, fileId: string): Promise<TemplateRow> {
    const t = (await usableTemplates(p)).find((r) => r.file_id === fileId);
    if (!t) throw httpError(p.user ? 404 : 401, p.user ? "Vorlage nicht gefunden" : "Anmeldung erforderlich");
    return t;
  }

  app.get("/api/templates/files", async (req) => {
    const user = requireUser(req);
    return (await usableTemplates(req.principal)).map((r) => ({
      fileId: r.file_id, name: r.name, description: r.description, scope: r.scope, orgId: r.org_id, version: r.version, updatedAt: new Date(r.updated_at).toISOString(),
      createdBy: r.created_by ? { id: r.created_by, name: r.creator ?? "" } : null, mine: r.created_by === user.id,
      pages: r.meta.pages.filter((x) => !x.internal).length,
    }));
  });

  /** Datei als Vorlage anbieten: für sich (Bearbeitungsrecht) oder für die Organisation (Projekt-Admin bzw. Admin der Organisation) */
  app.put("/api/files/:id/template", async (req) => {
    const user = requireUser(req);
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ scope: z.enum(["user", "org"]), description: z.string().trim().max(500).default("") }), req.body ?? {});
    const f = await s.access.requireFile(req.principal, id, "write");
    if (b.scope === "org" && !roleAllows(f.role, "manage")) {
      const orgRole = await s.access.orgRole(user, f.orgId);
      if (orgRole !== "owner" && orgRole !== "admin") throw httpError(403, "Vorlagen für die ganze Organisation veröffentlichen Projekt-Admins und die Administration.");
    }
    if ((await s.db.one<{ draft_of: string | null }>("select draft_of from projects where id = $1", [f.projectId]))?.draft_of && b.scope === "org") throw httpError(400, "Dateien aus den Entwürfen bitte zuerst in ein Projekt verschieben.");
    await s.db.query(`insert into file_templates (file_id, scope, description, created_by) values ($1, $2, $3, $4)
      on conflict (file_id) do update set scope = excluded.scope, description = excluded.description`, [id, b.scope, b.description, user.id]);
    await s.audit(req.principal, { orgId: f.orgId, action: "file.template", targetType: "file", targetId: id, data: { scope: b.scope } });
    return { fileId: id, scope: b.scope, description: b.description };
  });

  /** Vorlage zurückziehen: wer sie angelegt hat (mit Bearbeitungsrecht) oder wer das Projekt verwaltet */
  app.delete("/api/files/:id/template", async (req, reply) => {
    const user = requireUser(req);
    const { id } = parse(idParam, req.params);
    const f = await s.access.requireFile(req.principal, id, "write");
    const t = await s.db.one<{ created_by: string | null; scope: string }>("select created_by, scope from file_templates where file_id = $1", [id]);
    if (!t) throw httpError(404, "Keine Vorlage");
    if (t.created_by !== user.id && !roleAllows(f.role, "manage")) throw httpError(403, "Nur wer die Vorlage angelegt hat oder das Projekt verwaltet, kann sie zurückziehen.");
    await s.db.query("delete from file_templates where file_id = $1", [id]);
    await s.audit(req.principal, { orgId: f.orgId, action: "file.template_removed", targetType: "file", targetId: id, data: { scope: t.scope } });
    reply.status(204);
  });

  /** Vorschaubild einer verwendbaren Vorlage (Organisationsvorlagen auch ohne Zugriff auf die Datei) */
  app.get("/api/templates/files/:id/thumbnail.png", async (req, reply) => {
    const { id } = parse(idParam, req.params);
    await usableTemplate(req.principal, id);
    const png = await s.files.readThumbnail(id);
    if (!png) throw httpError(404, "Kein Vorschaubild");
    reply.header("content-type", "image/png").header("cache-control", "private, max-age=600");
    return reply.send(Buffer.from(png));
  });

  /** Neue Datei aus einer eigenen bzw. Organisationsvorlage (Live-Stand, ohne Kommentare) */
  app.post("/api/projects/:id/files/from-template", async (req, reply) => {
    const user = requireUser(req);
    const { id: projectId } = parse(idParam, req.params);
    const b = parse(z.object({ fileId: z.uuid(), name: z.string().trim().min(1).max(200).optional() }), req.body ?? {});
    await s.access.requireProject(req.principal, projectId, "write");
    const t = await usableTemplate(req.principal, b.fileId);
    const project = await s.db.one<{ org_id: string }>("select org_id from projects where id = $1", [projectId]);
    if (project?.org_id !== t.org_id) throw httpError(400, "Vorlagen gelten nur in ihrer Organisation.");
    const doc = await liveDocument(s.live, b.fileId);
    const f = await s.docs.createFromDocument(b.fileId, projectId, user.id, b.name ?? t.name, doc);
    await s.audit(req.principal, { orgId: t.org_id, action: "file.created", targetType: "file", targetId: f.id, data: { name: f.name, fromTemplate: b.fileId } });
    reply.status(201);
    return f;
  });
}
