/**
 * Chat je Code-Ebene (Welle 10.4): Status (lokales KI-Modell, Coding-Agent) und Aufträge.
 *
 *   GET  /api/files/:id/code-chat   { enabled, local: { enabled, model }, agent: { enabled, name } }
 *   POST /api/files/:id/code-chat   { nodeId, prompt, history? } → { reply, proposal?, by, via, notice? }
 */
import type { FastifyInstance } from "fastify";
import { codeChatInput } from "../codeagent.ts";
import { idParam, parse, requireUser, type Services } from "../services.ts";

export function codeAgentRoutes(app: FastifyInstance, s: Services) {
  app.get("/api/files/:id/code-chat", async (req) => {
    const { id } = parse(idParam, req.params);
    requireUser(req);
    const { orgId } = await s.access.requireFile(req.principal, id, "read");
    return s.codeAgent.status(orgId);
  });

  app.post("/api/files/:id/code-chat", async (req) => {
    const { id } = parse(idParam, req.params);
    requireUser(req);
    return s.codeAgent.run(req.principal, id, parse(codeChatInput, req.body));
  });
}
