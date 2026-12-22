/**
 * Glocke (Welle 11.5): eigene Benachrichtigungen lesen, als gelesen markieren, live per SSE verfolgen.
 * Nur die angemeldete Person selbst; Freigabelinks ohne Anmeldung haben keine Glocke.
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { parse, requireUser, type Services } from "../services.ts";

export function notificationRoutes(app: FastifyInstance, s: Services) {
  /** ?limit=<1–200, Standard 50>&unread=1 */
  app.get("/api/me/notifications", async (req) => {
    requireUser(req);
    const q = parse(z.object({ limit: z.coerce.number().int().min(1).max(200).default(50), unread: z.enum(["0", "1"]).optional() }), req.query);
    return s.notifications.list(req.principal, { limit: q.limit, unreadOnly: q.unread === "1" });
  });

  /** { ids: […] } oder { all: true }; read: false markiert wieder als ungelesen */
  app.post("/api/me/notifications/read", async (req) => {
    requireUser(req);
    const b = parse(z.object({ ids: z.array(z.uuid()).max(500).optional(), all: z.boolean().optional(), read: z.boolean().optional() }), req.body ?? {});
    return { unread: await s.notifications.markRead(req.principal, b) };
  });

  /** Live: event hello {unread}, notification {notification, unread}, read {unread, ids|all} */
  app.get("/api/me/events", async (req, reply) => {
    const user = requireUser(req);
    const unread = await s.notifications.unread(user.id, req.principal);
    reply.hijack();
    s.notifications.connect(user.id, reply.raw, unread);
  });
}
