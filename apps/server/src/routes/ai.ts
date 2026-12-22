/** KI im Editor: Status und Vorschläge (Befehle zur Vorschau; angewendet wird im Editor) */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { aiInput, MAX_IMAGE_CHARS, MAX_IMAGES } from "../ai.ts";
import { idParam, parse, requireUser, type Services } from "../services.ts";

export function aiRoutes(app: FastifyInstance, s: Services) {
  // Status für eine Datei (deren Organisation kann einen eigenen Anbieter haben); ohne Datei der des Servers
  app.get("/api/ai", async (req) => {
    requireUser(req);
    const q = parse(z.object({ file: z.uuid().optional() }), req.query);
    const orgId = q.file ? (await s.access.requireFile(req.principal, q.file, "read")).orgId : undefined;
    return s.ai.status(orgId);
  });

  // Bilder im Chat machen die Anfrage groß (bis zu vier Screenshots)
  const bodyLimit = MAX_IMAGES * MAX_IMAGE_CHARS + 2 * 1024 * 1024;

  app.post("/api/files/:id/ai", { bodyLimit }, async (req) => {
    const { id } = parse(idParam, req.params);
    requireUser(req);
    return s.ai.run(req.principal, id, parse(aiInput, req.body));
  });

  /**
   * Wie oben, aber als Strom (NDJSON, eine Zeile je Ereignis): {type:"delta", text} für den Antworttext, sobald er
   * entsteht, {type:"status", text}, am Ende {type:"done", result} oder {type:"error", status, message}.
   * Bricht die Verbindung ab (Person stoppt), wird auch die Anfrage beim Anbieter abgebrochen.
   */
  app.post("/api/files/:id/ai/stream", { bodyLimit }, async (req, reply) => {
    const { id } = parse(idParam, req.params);
    requireUser(req);
    const input = parse(aiInput, req.body);
    await s.access.requireFile(req.principal, id, "write");
    const abort = new AbortController();
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-cache, no-transform", "x-accel-buffering": "no" });
    res.on("close", () => { if (!res.writableEnded) abort.abort(); });
    const send = (o: unknown) => { if (!res.writableEnded && !res.destroyed) res.write(`${JSON.stringify(o)}\n`); };
    try {
      const result = await s.ai.run(req.principal, id, input, { onDelta: (text) => send({ type: "delta", text }), onStatus: (text) => send({ type: "status", text }), signal: abort.signal });
      send({ type: "done", result });
    } catch (e) {
      const status = (e as { statusCode?: number }).statusCode ?? 500;
      if (status >= 500 && status !== 502 && status !== 504) req.log.error(e); else if (status >= 502) req.log.warn({ err: (e as Error).message }, "KI-Anbieter");
      send({ type: "error", status, message: status >= 500 && ![502, 503, 504].includes(status) ? "Interner Fehler" : (e as Error).message });
    } finally {
      if (!res.writableEnded) res.end();
    }
  });
}
