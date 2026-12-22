/**
 * REST für abgeleitete Dateien und Projekte: ableiten, Herkunft und Abweichungen, Änderungen der Basis übernehmen.
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { idParam, parse, type Services } from "../services.ts";

const resolve = z.record(z.string().max(500), z.enum(["derived", "base"])).optional();

export function derivedRoutes(app: FastifyInstance, s: Services) {
  /** Datei ableiten (in dasselbe oder ein anderes Projekt) */
  app.post("/api/files/:id/derive", async (req, reply) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ projectId: z.uuid(), name: z.string().trim().min(1).max(200).optional() }), req.body);
    reply.status(201);
    return s.derivations.create(req.principal, id, b);
  });

  /** Herkunft (falls Ableitung) und Ableitungen dieser Datei */
  app.get("/api/files/:id/derived", async (req) => {
    const { id } = parse(idParam, req.params);
    return { derivation: await s.derivations.of(req.principal, id), derivations: await s.derivations.list(req.principal, id) };
  });

  /** Vorschau des Abgleichs mit der Basis (Entscheidungen je Konflikt optional) */
  app.post("/api/files/:id/derived/preview", async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ resolve }), req.body ?? {});
    return s.derivations.preview(req.principal, id, b.resolve ?? {});
  });

  /** Änderungen der Basis übernehmen */
  app.post("/api/files/:id/derived/sync", async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ resolve }), req.body ?? {});
    return s.derivations.sync(req.principal, id, b.resolve ?? {});
  });

  /** Verbindung zur Basis lösen */
  app.delete("/api/files/:id/derived", async (req, reply) => {
    const { id } = parse(idParam, req.params);
    await s.derivations.detach(req.principal, id);
    return reply.status(204).send();
  });

  /** Projekt ableiten */
  app.post("/api/projects/:id/derive", async (req, reply) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ name: z.string().trim().min(1).max(100), description: z.string().max(2000).optional(), inheritRepo: z.boolean().optional() }), req.body);
    reply.status(201);
    return s.derivations.deriveProject(req.principal, id, b);
  });

  /** Ableitungen in einem Projekt mit Stand der Basis */
  app.get("/api/projects/:id/derived", async (req) => {
    const { id } = parse(idParam, req.params);
    return s.derivations.ofProject(req.principal, id);
  });
}
