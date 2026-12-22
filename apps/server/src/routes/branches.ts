/**
 * Branch-Vergleich mit Bildern (Welle 13.2): eine Ebene als PNG im Stand der Abzweigung, in der Hauptdatei oder im
 * Branch (jeweils live) – für „vorher/nachher“ im Vergleichsdialog.
 *
 *   GET /api/files/:id/branch/render.png?side=base|main|branch&node=&scale=
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { renderNodePng } from "../queries.ts";
import { idParam, parse, type Services } from "../services.ts";

export function branchRoutes(app: FastifyInstance, s: Services) {
  app.get("/api/files/:id/branch/render.png", async (req, reply) => {
    const { id } = parse(idParam, req.params);
    const q = parse(z.object({ side: z.enum(["base", "main", "branch"]), node: z.string().min(1).max(200), scale: z.coerce.number().min(0.1).max(4).default(1) }), req.query);
    const doc = await s.branches.sideDocument(req.principal, id, q.side);
    const r = await renderNodePng(doc, q.node, q.scale, 1600);
    // Live-Stände ändern sich: nicht im Browser merken
    reply.header("content-type", "image/png").header("cache-control", "private, no-cache");
    return reply.send(Buffer.from(r.png));
  });
}
