/**
 * Plugins der Organisation: Admins installieren geprüfte Plugins (Manifest + JavaScript), alle Mitglieder können
 * sie im Editor starten. Der Code läuft nur im Browser in einem abgeschotteten Rahmen, nie auf dem Server.
 *
 *   GET    /api/orgs/:orgId/plugins              Liste ohne Code (Mitglieder)
 *   GET    /api/orgs/:orgId/plugins/:id/code     JavaScript (Mitglieder)
 *   POST   /api/orgs/:orgId/plugins              installieren oder aktualisieren (gleiche Manifest-ID; Admins)
 *   DELETE /api/orgs/:orgId/plugins/:id          entfernen (Admins)
 */
import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { parseManifest, type PluginManifest } from "@moqli/model";
import { httpError } from "../access.ts";
import { iso, parse, requireUser, type Services } from "../services.ts";

export interface OrgPlugin { id: string; manifest: PluginManifest; bytes: number; createdAt: string | null; createdBy: string | null }

/** Höchstgröße des Plugin-Codes */
export const PLUGIN_CODE_LIMIT = 2_000_000;

const orgParam = z.object({ orgId: z.uuid() });
const pluginParam = z.object({ orgId: z.uuid(), id: z.uuid() });

export function pluginRoutes(app: FastifyInstance, s: Services) {
  app.get("/api/orgs/:orgId/plugins", async (req) => {
    const { orgId } = parse(orgParam, req.params);
    await s.access.requireOrg(req.principal, orgId, "member");
    const rows = await s.db.query<{ id: string; manifest: PluginManifest; bytes: number; created_at: Date; name: string | null }>(
      "select p.id, p.manifest, length(p.code) as bytes, p.created_at, u.name from plugins p left join users u on u.id = p.created_by where p.org_id = $1 order by p.manifest->>'name'", [orgId]);
    return rows.map((r): OrgPlugin => ({ id: r.id, manifest: r.manifest, bytes: Number(r.bytes), createdAt: iso(r.created_at), createdBy: r.name }));
  });

  app.get("/api/orgs/:orgId/plugins/:id/code", async (req, reply) => {
    const { orgId, id } = parse(pluginParam, req.params);
    await s.access.requireOrg(req.principal, orgId, "member");
    const row = await s.db.one<{ code: string }>("select code from plugins where id = $1 and org_id = $2", [id, orgId]);
    if (!row) throw httpError(404, "Plugin nicht gefunden");
    return reply.type("text/javascript; charset=utf-8").header("cache-control", "private, no-cache").send(row.code);
  });

  app.post("/api/orgs/:orgId/plugins", { bodyLimit: PLUGIN_CODE_LIMIT + 100_000 }, async (req, reply) => {
    const { orgId } = parse(orgParam, req.params);
    await s.access.requireOrg(req.principal, orgId, "admin");
    const user = requireUser(req);
    const body = parse(z.object({ manifest: z.unknown(), code: z.string().min(1).max(PLUGIN_CODE_LIMIT) }), req.body);
    const { manifest, errors } = parseManifest(body.manifest);
    if (!manifest) throw httpError(422, `Manifest ungültig: ${errors.join("; ")}`);
    const old = await s.db.one<{ id: string }>("select id from plugins where org_id = $1 and plugin_key = $2", [orgId, manifest.id]);
    const id = old?.id ?? randomUUID();
    if (old) await s.db.query("update plugins set manifest = $2, code = $3, created_by = $4, created_at = now() where id = $1", [id, JSON.stringify(manifest), body.code, user.id]);
    else await s.db.query("insert into plugins (id, org_id, plugin_key, manifest, code, created_by) values ($1, $2, $3, $4, $5, $6)", [id, orgId, manifest.id, JSON.stringify(manifest), body.code, user.id]);
    await s.audit(req.principal, { orgId, action: old ? "plugin.updated" : "plugin.installed", targetType: "plugin", targetId: id, data: { key: manifest.id, name: manifest.name, version: manifest.version ?? null, permissions: manifest.permissions ?? [], network: manifest.network ?? [] } });
    reply.status(old ? 200 : 201);
    return { id, manifest, bytes: body.code.length, createdAt: new Date().toISOString(), createdBy: user.name } satisfies OrgPlugin;
  });

  app.delete("/api/orgs/:orgId/plugins/:id", async (req) => {
    const { orgId, id } = parse(pluginParam, req.params);
    await s.access.requireOrg(req.principal, orgId, "admin");
    const r = await s.db.query<{ plugin_key: string }>("delete from plugins where id = $1 and org_id = $2 returning plugin_key", [id, orgId]);
    if (!r.length) throw httpError(404, "Plugin nicht gefunden");
    await s.audit(req.principal, { orgId, action: "plugin.removed", targetType: "plugin", targetId: id, data: { key: r[0]!.plugin_key } });
    return { ok: true };
  });
}
