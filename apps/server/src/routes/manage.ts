/** Verwaltung der Organisation: Plätze, KI-Anbieter und -Budgets mit Verbrauch, Speicherübersicht */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { orgAiPatch } from "../ai.ts";
import { seatReport } from "../orgadmin.ts";
import { parse, type Services } from "../services.ts";

const orgParam = z.object({ orgId: z.uuid() });

export function manageRoutes(app: FastifyInstance, s: Services) {
  app.get("/api/orgs/:orgId/seats", async (req) => {
    const { orgId } = parse(orgParam, req.params);
    await s.access.requireOrg(req.principal, orgId, "admin");
    const q = parse(z.object({ inactiveDays: z.coerce.number().int().min(1).max(3650).default(90) }), req.query);
    return seatReport(s.db, orgId, q.inactiveDays);
  });

  app.get("/api/orgs/:orgId/ai", async (req) => {
    const { orgId } = parse(orgParam, req.params);
    await s.access.requireOrg(req.principal, orgId, "admin");
    const [settings, status] = await Promise.all([s.ai.orgSettings(orgId), s.ai.status()]);
    return { ...settings, serverModel: status.model, orgProviders: s.config.ai.orgProviders, keyEncrypted: !!s.config.secretKey };
  });

  app.put("/api/orgs/:orgId/ai", async (req) => {
    const { orgId } = parse(orgParam, req.params);
    await s.access.requireOrg(req.principal, orgId, "admin");
    return s.ai.saveOrgSettings(req.principal, orgId, parse(orgAiPatch, req.body));
  });

  app.get("/api/orgs/:orgId/ai/usage", async (req) => {
    const { orgId } = parse(orgParam, req.params);
    await s.access.requireOrg(req.principal, orgId, "admin");
    const q = parse(z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional() }), req.query);
    return s.ai.usage(orgId, q.month);
  });

  app.get("/api/orgs/:orgId/storage", async (req) => {
    const { orgId } = parse(orgParam, req.params);
    await s.access.requireOrg(req.principal, orgId, "admin");
    const q = parse(z.object({ fresh: z.enum(["1", "0"]).optional() }), req.query);
    return s.storage.get(orgId, q.fresh === "1");
  });
}
