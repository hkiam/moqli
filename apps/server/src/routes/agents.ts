/**
 * KI-Agenten (wie in Figma): gespeicherte Assistenten für wiederkehrende Aufgaben – eigene Anweisungen, Startaufgaben
 * und die Wahl, ob sie das Design ändern dürfen. Sichtbar nur für die Person selbst, im Projekt oder in der ganzen
 * Organisation. Im Chat setzt `agentId` die Anweisungen zusätzlich zum Systemtext ein (siehe AiService.converse).
 *
 *   GET    /api/files/:id/agents   Agenten, die für diese Datei gelten (eigene, des Projekts, der Organisation)
 *   POST   /api/agents             anlegen (privat: Mitglieder; Projekt: Bearbeiten im Projekt; Organisation: Admins)
 *   PATCH  /api/agents/:id         ändern (wer ihn angelegt hat oder verwalten darf)
 *   DELETE /api/agents/:id         löschen (ebenso)
 *   GET    /api/agents/:id/runs    letzte automatische Läufe (wer verwalten darf)
 *
 * Automatisch (`triggers`, siehe agentrunner.ts): bei „@Name“ in einem Kommentar, nach einer gespeicherten Version
 * oder bei einer Review-Anfrage. Die Antwort kommt als Kommentar des Agenten, Änderungen als Vorschlag zur Prüfung.
 */
import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { httpError, roleAllows, type Principal } from "../access.ts";
import { iso, parse, requireUser, type Services } from "../services.ts";
import { AGENT_TRIGGERS, type AgentTrigger } from "../agentrunner.ts";

export type AgentScope = "private" | "project" | "org";
export interface Agent {
  id: string; scope: AgentScope; projectId: string | null; name: string; icon: string; description: string; instructions: string;
  starters: string[]; canEdit: boolean; triggers: AgentTrigger[]; autoPrompt: string;
  owner: string | null; mine: boolean; canManage: boolean; updatedAt: string | null;
}
export interface AgentRow {
  id: string; org_id: string; project_id: string | null; owner_id: string | null; scope: AgentScope; name: string; icon: string; description: string;
  instructions: string; starters: string[]; can_edit: boolean; triggers: AgentTrigger[]; auto_prompt: string; updated_at: Date; owner_name?: string | null;
}

const fields = {
  name: z.string().trim().min(1).max(60),
  icon: z.string().trim().max(8),
  description: z.string().trim().max(300),
  instructions: z.string().trim().max(8000),
  starters: z.array(z.string().trim().min(1).max(200)).max(6),
  canEdit: z.boolean(),
  triggers: z.array(z.enum(AGENT_TRIGGERS)).max(AGENT_TRIGGERS.length),
  autoPrompt: z.string().trim().max(4000),
};
const createBody = z.object({ fileId: z.uuid(), scope: z.enum(["private", "project", "org"]), ...fields }).partial({ icon: true, description: true, starters: true, canEdit: true, triggers: true, autoPrompt: true });
const patchBody = z.object({ scope: z.enum(["private", "project", "org"]), ...fields }).partial();
const idParam = z.object({ id: z.uuid() });

/** Darf die Person Agenten mit diesem Geltungsbereich anlegen bzw. verwalten? */
async function mayManage(s: Services, p: Principal, a: { scope: AgentScope; org_id: string; project_id: string | null; owner_id: string | null }): Promise<boolean> {
  if (!p.user) return false;
  const org = await s.access.orgRole(p.user, a.org_id);
  if (!org || org === "guest") return false;
  if (org === "owner" || org === "admin") return true;
  if (a.scope === "org") return false;
  if (a.scope === "private") return a.owner_id === p.user.id;
  // Projekt: wer ihn angelegt hat und noch bearbeiten darf, oder wer das Projekt verwaltet
  const role = a.project_id ? await s.access.projectRole(p.user, a.project_id) : undefined;
  return roleAllows(role, "manage") || (a.owner_id === p.user.id && roleAllows(role, "write"));
}

export function agentRoutes(app: FastifyInstance, s: Services) {
  const toAgent = async (p: Principal, r: AgentRow): Promise<Agent> => ({
    id: r.id, scope: r.scope, projectId: r.project_id, name: r.name, icon: r.icon, description: r.description, instructions: r.instructions,
    starters: r.starters ?? [], canEdit: r.can_edit, triggers: r.triggers ?? [], autoPrompt: r.auto_prompt ?? "", owner: r.owner_name ?? null, mine: !!p.user && r.owner_id === p.user.id,
    canManage: await mayManage(s, p, r), updatedAt: iso(r.updated_at),
  });

  app.get("/api/files/:id/agents", async (req) => {
    const { id } = parse(idParam, req.params);
    const user = requireUser(req);
    const f = await s.access.requireFile(req.principal, id, "read");
    const rows = await s.db.query<AgentRow>(
      `select a.*, u.name as owner_name from ai_agents a left join users u on u.id = a.owner_id
       where a.org_id = $1 and (a.scope = 'org' or (a.scope = 'project' and a.project_id = $2) or (a.scope = 'private' and a.owner_id = $3))
       order by lower(a.name)`, [f.orgId, f.projectId, user.id]);
    return Promise.all(rows.map((r) => toAgent(req.principal, r)));
  });

  app.post("/api/agents", async (req, reply) => {
    const user = requireUser(req);
    const b = parse(createBody, req.body);
    const f = await s.access.requireFile(req.principal, b.fileId, "read");
    const row = { scope: b.scope, org_id: f.orgId, project_id: b.scope === "project" ? f.projectId : null, owner_id: user.id };
    if (!(await mayManage(s, req.principal, row))) {
      throw httpError(403, b.scope === "org" ? "Agenten für die ganze Organisation legt die Administration an." : b.scope === "project" ? "Agenten für das Projekt darf anlegen, wer im Projekt bearbeiten darf." : "Gäste können keine Agenten anlegen.");
    }
    const id = randomUUID();
    await s.db.query(
      `insert into ai_agents (id, org_id, project_id, owner_id, scope, name, icon, description, instructions, starters, can_edit, triggers, auto_prompt)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
      [id, row.org_id, row.project_id, user.id, b.scope, b.name, b.icon ?? "", b.description ?? "", b.instructions, JSON.stringify(b.starters ?? []), b.canEdit ?? true,
        JSON.stringify([...new Set(b.triggers ?? [])]), b.autoPrompt ?? ""]);
    await s.audit(req.principal, { orgId: f.orgId, action: "agent.created", targetType: "agent", targetId: id, data: { name: b.name, scope: b.scope, canEdit: b.canEdit ?? true, triggers: b.triggers ?? [] } });
    const r = (await s.db.one<AgentRow>("select a.*, u.name as owner_name from ai_agents a left join users u on u.id = a.owner_id where a.id = $1", [id]))!;
    reply.status(201);
    return toAgent(req.principal, r);
  });

  app.patch("/api/agents/:id", async (req) => {
    const { id } = parse(idParam, req.params);
    requireUser(req);
    const b = parse(patchBody, req.body);
    const old = await s.db.one<AgentRow>("select * from ai_agents where id = $1", [id]);
    if (!old || !(await mayManage(s, req.principal, old))) throw httpError(404, "Agent nicht gefunden");
    let projectId = old.project_id;
    if (b.scope && b.scope !== old.scope) {
      // ein anderer Geltungsbereich muss ebenfalls erlaubt sein; für „Projekt“ bleibt das bisherige Projekt
      if (b.scope === "project" && !projectId) throw httpError(400, "Für ein Projekt den Agenten aus einer Datei des Projekts anlegen");
      if (b.scope !== "project") projectId = b.scope === "private" ? old.project_id : null;
      if (!(await mayManage(s, req.principal, { ...old, scope: b.scope, project_id: projectId }))) throw httpError(403, "Diesen Geltungsbereich darfst du nicht setzen");
    }
    await s.db.query(
      `update ai_agents set scope = $2, project_id = $3, name = $4, icon = $5, description = $6, instructions = $7, starters = $8, can_edit = $9,
       triggers = $10, auto_prompt = $11, updated_at = now() where id = $1`,
      [id, b.scope ?? old.scope, projectId, b.name ?? old.name, b.icon ?? old.icon, b.description ?? old.description, b.instructions ?? old.instructions,
        JSON.stringify(b.starters ?? old.starters), b.canEdit ?? old.can_edit, JSON.stringify(b.triggers ? [...new Set(b.triggers)] : old.triggers), b.autoPrompt ?? old.auto_prompt]);
    await s.audit(req.principal, { orgId: old.org_id, action: "agent.updated", targetType: "agent", targetId: id, data: { name: b.name ?? old.name, fields: Object.keys(b) } });
    const r = (await s.db.one<AgentRow>("select a.*, u.name as owner_name from ai_agents a left join users u on u.id = a.owner_id where a.id = $1", [id]))!;
    return toAgent(req.principal, r);
  });

  app.get("/api/agents/:id/runs", async (req) => {
    const { id } = parse(idParam, req.params);
    requireUser(req);
    const a = await s.db.one<AgentRow>("select * from ai_agents where id = $1", [id]);
    if (!a || !(await mayManage(s, req.principal, a))) throw httpError(404, "Agent nicht gefunden");
    const rows = await s.db.query<{ id: string; file_id: string; file_name: string; trigger: string; status: string; message: string | null; comment_id: string | null; change_set_id: string | null; created_at: Date }>(
      `select r.*, f.name as file_name from ai_agent_runs r join files f on f.id = r.file_id where r.agent_id = $1 order by r.created_at desc limit 20`, [id]);
    return rows.map((r) => ({ id: r.id, fileId: r.file_id, fileName: r.file_name, trigger: r.trigger, status: r.status, message: r.message, commentId: r.comment_id, changeSetId: r.change_set_id, at: iso(r.created_at) }));
  });

  app.delete("/api/agents/:id", async (req) => {
    const { id } = parse(idParam, req.params);
    requireUser(req);
    const old = await s.db.one<AgentRow>("select * from ai_agents where id = $1", [id]);
    if (!old || !(await mayManage(s, req.principal, old))) throw httpError(404, "Agent nicht gefunden");
    await s.db.query("delete from ai_agents where id = $1", [id]);
    await s.audit(req.principal, { orgId: old.org_id, action: "agent.deleted", targetType: "agent", targetId: id, data: { name: old.name, scope: old.scope } });
    return { ok: true };
  });
}
