/**
 * Dateiweite Abfragen für seitenweise geöffnete große Dateien (docs/19, Phase 2.5) – Beschreibung in fileindex.ts.
 * Rechte wie `/document` (Lesen der Datei); Quelle ist der gespeicherte Stand, ETag je Version.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { lintConfigFromRules } from "@moqli/io-code";
import { componentIndex, componentPreview, instanceList, libraryIndex, lintIndex, searchIndex, textIndex } from "../fileindex.ts";
import { idParam, parse, type Services } from "../services.ts";

const nodeParams = z.object({ id: z.uuid(), nodeId: z.string().min(1).max(200) });

/** JSON mit ETag je Datei, Version und Abfrage (der Browser fragt bei jedem Öffnen neu, 304 spart die Übertragung) */
async function sendIndexed<T extends { version: number }>(req: FastifyRequest, reply: FastifyReply, fileId: string, what: string, load: () => Promise<T>) {
  const r = await load();
  const etag = `"idx-${fileId}-${r.version}-${what}"`;
  reply.header("etag", etag).header("cache-control", "private, no-cache").header("vary", "Origin");
  if (req.headers["if-none-match"] === etag) return reply.status(304).send();
  return r;
}

export function fileIndexRoutes(app: FastifyInstance, s: Services) {
  app.get("/api/files/:id/index/components", async (req, reply) => {
    const { id } = parse(idParam, req.params);
    await s.access.requireFile(req.principal, id, "read");
    return sendIndexed(req, reply, id, "components", () => componentIndex(s, id));
  });

  app.get("/api/files/:id/index/components/:nodeId/preview.png", async (req, reply) => {
    const { id, nodeId } = parse(nodeParams, req.params);
    await s.access.requireFile(req.principal, id, "read");
    const { png, version } = await componentPreview(s, id, nodeId);
    // Adresse trägt die Version (?v=…): je Stand unveränderlich
    reply.header("content-type", "image/png").header("cache-control", "private, max-age=86400").header("etag", `"prev-${id}-${version}-${nodeId}"`);
    return reply.send(Buffer.from(png));
  });

  app.get("/api/files/:id/index/instances/:nodeId", async (req, reply) => {
    const { id, nodeId } = parse(nodeParams, req.params);
    await s.access.requireFile(req.principal, id, "read");
    return sendIndexed(req, reply, id, `inst-${nodeId}`, () => instanceList(s, id, nodeId));
  });

  app.get("/api/files/:id/index/libraries", async (req, reply) => {
    const { id } = parse(idParam, req.params);
    await s.access.requireFile(req.principal, id, "read");
    return sendIndexed(req, reply, id, "libraries", () => libraryIndex(s, id));
  });

  app.get("/api/files/:id/index/texts", async (req, reply) => {
    const { id } = parse(idParam, req.params);
    await s.access.requireFile(req.principal, id, "read");
    return sendIndexed(req, reply, id, "texts", () => textIndex(s, id));
  });

  app.get("/api/files/:id/index/search", async (req) => {
    const { id } = parse(idParam, req.params);
    const q = parse(z.object({
      q: z.string().min(1).max(200), target: z.enum(["text", "names"]).default("text"),
      case: z.string().optional(), word: z.string().optional(), regex: z.string().optional(),
      limit: z.coerce.number().int().min(1).max(500).optional(),
    }), req.query ?? {});
    await s.access.requireFile(req.principal, id, "read");
    return searchIndex(s, id, { query: q.q, target: q.target, caseSensitive: q.case === "1", wholeWord: q.word === "1", regex: q.regex === "1" }, q.limit);
  });

  app.get("/api/files/:id/index/lint", async (req, reply) => {
    const { id } = parse(idParam, req.params);
    // wirksames Regelwerk der Datei wie im Prüfmodus (prüft auch das Leserecht)
    const v = await s.designRules.forFile(req.principal, id);
    const config = lintConfigFromRules(v.effective, v.fileId);
    const r = await lintIndex(s, id, config);
    reply.header("cache-control", "private, no-cache");
    return r;
  });
}
