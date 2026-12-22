/**
 * Integrations-Plugins (docs/15):
 *   GET /api/orgs/:id/integrations            Katalog mit Aktivierung und Nutzung (Mitglieder)
 *   PUT /api/orgs/:id/integrations/:plugin    { enabled } aktivieren bzw. deaktivieren (Admins, Protokoll)
 *   GET /api/projects/:id/integrations        aktivierte Plugins samt Formularschema (Projekt verwalten)
 *   GET /api/files/:id/code-targets           aktive Code-Ziele (codeExport) für den Prüfen-Tab
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { parse, type Services } from "../services.ts";

const idParam = z.object({ id: z.uuid() });
const pluginParam = z.object({ id: z.uuid(), plugin: z.string().regex(/^[a-z0-9][a-z0-9._-]{1,63}$/) });

export function integrationRoutes(app: FastifyInstance, s: Services) {
  app.get("/api/orgs/:id/integrations", async (req) => {
    const { id } = parse(idParam, req.params);
    return s.integrations.catalog(req.principal, id);
  });

  app.put("/api/orgs/:id/integrations/:plugin", async (req) => {
    const { id, plugin } = parse(pluginParam, req.params);
    const { enabled } = parse(z.object({ enabled: z.boolean() }), req.body);
    return s.integrations.setEnabled(req.principal, id, plugin, enabled);
  });

  /** Code-Ziele (Plugins mit codeExport), die für eine Datei aktiv sind – für den Prüfen-Tab */
  app.get("/api/files/:id/code-targets", async (req) => {
    const { id } = parse(idParam, req.params);
    const { orgId } = await s.access.requireFile(req.principal, id, "read");
    return (await s.integrations.codeTargets(orgId)).map((p) => ({ id: p.id, name: p.name, label: p.codeExport!.label, language: p.codeExport!.language, options: p.codeExport!.options ?? [], project: !!p.codeExport!.project, builtin: s.integrations.registry.list().find((r) => r.plugin.id === p.id)?.source === "builtin" }));
  });

  app.get("/api/projects/:id/integrations", async (req) => {
    const { id } = parse(idParam, req.params);
    return s.integrations.forProject(req.principal, id);
  });
}
