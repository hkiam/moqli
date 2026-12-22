/**
 * REST für Projekt-Releases: anlegen (optional mit Sichern der Live-Stände), auflisten, Stand seither, Git-Tag.
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { idParam, parse, type Services } from "../services.ts";

export function releaseRoutes(app: FastifyInstance, s: Services) {
  app.get("/api/projects/:id/releases", async (req) => {
    const { id } = parse(idParam, req.params);
    return s.releases.list(req.principal, id);
  });

  app.post("/api/projects/:id/releases", async (req, reply) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({
      name: z.string().trim().min(1).max(100), description: z.string().max(5000).optional(), gitTag: z.string().max(200).optional(),
      fileIds: z.array(z.uuid()).max(500).optional(), saveLive: z.boolean().optional(), createTag: z.boolean().optional(),
    }), req.body);
    reply.status(201);
    return s.releases.create(req.principal, id, b);
  });

  app.get("/api/releases/:id", async (req) => {
    const { id } = parse(idParam, req.params);
    return s.releases.get(req.principal, id);
  });

  app.patch("/api/releases/:id", async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ description: z.string().max(5000).nullable().optional(), gitTag: z.string().max(200).nullable().optional() }), req.body);
    return s.releases.update(req.principal, id, b);
  });

  /** Git-Tag des Releases im verbundenen Repository anlegen */
  app.post("/api/releases/:id/tag", async (req) => {
    const { id } = parse(idParam, req.params);
    return s.releases.createTag(req.principal, id);
  });

  app.delete("/api/releases/:id", async (req, reply) => {
    const { id } = parse(idParam, req.params);
    await s.releases.remove(req.principal, id);
    return reply.status(204).send();
  });
}
