/**
 * Rückmeldungen: senden (alle Angemeldeten), eigene ansehen; abholen und bearbeiten (Instanz-Administration).
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { FEEDBACK_KINDS, FEEDBACK_STATUS, feedbackInput } from "../feedback.ts";
import { idParam, parse, requireUser, type Services } from "../services.ts";

export function feedbackRoutes(app: FastifyInstance, s: Services) {
  app.post("/api/feedback", async (req, reply) => {
    const input = parse(feedbackInput, req.body);
    const r = await s.feedback.create(req.principal, input);
    await s.audit(req.principal, { action: "feedback.created", targetType: "feedback", targetId: r.id, data: { kind: input.kind } });
    reply.status(201);
    return r;
  });

  /** Eigene Rückmeldungen mit Stand */
  app.get("/api/feedback/mine", async (req) => {
    const u = requireUser(req);
    return s.feedback.list({ userId: u.id, limit: 50 });
  });

  app.get("/api/feedback", async (req) => {
    s.feedback.requireHandler(req.principal);
    const q = parse(z.object({
      status: z.enum([...FEEDBACK_STATUS, "open"]).optional(),
      kind: z.enum(FEEDBACK_KINDS).optional(),
      limit: z.coerce.number().int().min(1).max(500).optional(),
    }), req.query);
    return s.feedback.list(q);
  });

  app.get("/api/feedback/:id", async (req) => {
    const { id } = parse(idParam, req.params);
    const item = await s.feedback.get(id);
    // Autorinnen und Autoren sehen ihre eigene Rückmeldung
    if (item.author?.id !== req.principal.user?.id) s.feedback.requireHandler(req.principal);
    return item;
  });

  app.get("/api/feedback/:id/screenshot", async (req, reply) => {
    const { id } = parse(idParam, req.params);
    const item = await s.feedback.get(id);
    if (item.author?.id !== req.principal.user?.id) s.feedback.requireHandler(req.principal);
    const shot = await s.feedback.screenshot(id);
    if (!shot) return reply.status(404).send({ error: "Kein Bildschirmfoto" });
    return reply.header("content-type", shot.type).header("cache-control", "private, max-age=3600").send(Buffer.from(shot.bytes));
  });

  app.patch("/api/feedback/:id", async (req) => {
    const by = s.feedback.requireHandler(req.principal, true);
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ status: z.enum(FEEDBACK_STATUS).optional(), resolution: z.string().max(20_000).nullable().optional() }), req.body);
    const item = await s.feedback.update(id, by, b);
    await s.audit(req.principal, { action: "feedback.updated", targetType: "feedback", targetId: id, data: b.status ? { status: b.status } : undefined });
    return item;
  });

  app.delete("/api/feedback/:id", async (req, reply) => {
    s.feedback.requireHandler(req.principal, true);
    const { id } = parse(idParam, req.params);
    await s.feedback.remove(id);
    await s.audit(req.principal, { action: "feedback.deleted", targetType: "feedback", targetId: id });
    return reply.status(204).send();
  });
}
