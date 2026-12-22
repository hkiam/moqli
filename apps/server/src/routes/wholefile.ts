/**
 * Dateiweite Funktionen für seitenweise geöffnete große Dateien (docs/19, Strang M): Export-Liste aller Seiten
 * (exportindex.ts) sowie Suchen und Ersetzen über alle Seiten des Live-Stands (livefind.ts).
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { exportIndex } from "../exportindex.ts";
import { liveFind, liveReplace, liveReplaceUndo } from "../livefind.ts";
import { idParam, parse, type Services } from "../services.ts";

const findBody = z.object({
  query: z.string().min(1).max(200),
  target: z.enum(["text", "names"]).default("text"),
  caseSensitive: z.boolean().optional(),
  wholeWord: z.boolean().optional(),
  regex: z.boolean().optional(),
});
const opts = (b: z.infer<typeof findBody>) => ({ query: b.query, target: b.target, caseSensitive: !!b.caseSensitive, wholeWord: !!b.wholeWord, regex: !!b.regex });

export function wholeFileRoutes(app: FastifyInstance, s: Services) {
  app.get("/api/files/:id/index/exports", async (req, reply) => {
    const { id } = parse(idParam, req.params);
    await s.access.requireFile(req.principal, id, "read");
    const r = await exportIndex(s, id);
    const etag = `"idx-${id}-${r.version}-exports"`;
    reply.header("etag", etag).header("cache-control", "private, no-cache").header("vary", "Origin");
    if (req.headers["if-none-match"] === etag) return reply.status(304).send();
    return r;
  });

  app.post("/api/files/:id/live/find", async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(findBody.extend({ skip: z.array(z.string().min(1).max(300)).max(1000).optional(), limit: z.number().int().min(1).max(500).optional() }), req.body);
    return liveFind(s, req.principal, id, opts(b), b.skip, b.limit);
  });

  app.post("/api/files/:id/live/replace", async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(findBody.extend({ replacement: z.string().max(2000) }), req.body);
    return liveReplace(s, req.principal, id, opts(b), b.replacement);
  });

  app.post("/api/files/:id/live/replace/undo", async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ opId: z.string().min(1).max(100) }), req.body);
    return liveReplaceUndo(s, req.principal, id, b.opId);
  });
}
