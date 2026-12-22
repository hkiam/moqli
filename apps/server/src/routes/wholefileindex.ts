/**
 * Dateiweite Abfragen aus Strang Q (docs/19): Dev-Mode-Assets, Bildschirme und Musterquellen über alle Seiten
 * (wholefileindex.ts) sowie der Abgleich gebundener Werte auf nicht geladenen Seiten (livebindings.ts).
 * Rechte wie `/document` (lesen) bzw. Bearbeiten für den Abgleich.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { liveBindings } from "../livebindings.ts";
import { devAssetIndex, frameIndex, patternIndex } from "../wholefileindex.ts";
import { idParam, parse, type Services } from "../services.ts";

const liveQuery = z.object({ live: z.enum(["0", "1"]).optional() });

/** gespeicherter Stand: ETag je Version (304); Live-Stand: nicht zwischenspeichern */
function send<T extends { version: number; live?: boolean }>(req: FastifyRequest, reply: FastifyReply, fileId: string, what: string, r: T) {
  if (r.live) { reply.header("cache-control", "no-store"); return r; }
  const etag = `"idx-${fileId}-${r.version}-${what}"`;
  reply.header("etag", etag).header("cache-control", "private, no-cache").header("vary", "Origin");
  if (req.headers["if-none-match"] === etag) return reply.status(304).send();
  return r;
}

export function wholeFileIndexRoutes(app: FastifyInstance, s: Services) {
  app.get("/api/files/:id/index/devassets", async (req, reply) => {
    const { id } = parse(idParam, req.params);
    await s.access.requireFile(req.principal, id, "read");
    return send(req, reply, id, "devassets", await devAssetIndex(s, id));
  });

  app.get("/api/files/:id/index/frames", async (req, reply) => {
    const { id } = parse(idParam, req.params);
    const q = parse(liveQuery, req.query ?? {});
    await s.access.requireFile(req.principal, id, "read");
    return send(req, reply, id, "frames", await frameIndex(s, id, q.live === "1"));
  });

  app.get("/api/files/:id/index/patterns", async (req, reply) => {
    const { id } = parse(idParam, req.params);
    const q = parse(liveQuery, req.query ?? {});
    await s.access.requireFile(req.principal, id, "read");
    return send(req, reply, id, "patterns", await patternIndex(s, id, q.live === "1"));
  });

  app.post("/api/files/:id/live/bindings", async (req) => {
    const { id } = parse(idParam, req.params);
    const ids = z.array(z.string().min(1).max(300)).max(10_000).optional();
    const b = parse(z.object({ skip: z.array(z.string().min(1).max(300)).max(1000).optional(), variables: ids, collections: ids, all: z.boolean().optional() }), req.body ?? {});
    return liveBindings(s, req.principal, id, b);
  });
}
