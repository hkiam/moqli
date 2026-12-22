/**
 * REST für die Repository-Verbindung je Projekt (lesend): Einstellungen, Link-Prüfung, Quelltext, Verweise aus
 * MRs/Commits und der eingehende Webhook von GitLab/GitHub (ohne Anmeldung, mit Geheimnis bzw. Signatur).
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { httpError } from "../access.ts";
import { RepoError } from "../integrations/types.ts";
import { idParam, parse, type Services } from "../services.ts";

export function repoRoutes(app: FastifyInstance, s: Services) {
  app.get("/api/projects/:id/repo", async (req) => {
    const { id } = parse(idParam, req.params);
    return { repo: await s.repos.get(req.principal, id) };
  });

  app.put("/api/projects/:id/repo", async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({
      provider: z.string().regex(/^[a-z0-9][a-z0-9._-]{1,63}$/), url: z.string().min(8).max(300), repo: z.string().min(3).max(300),
      branch: z.string().max(200).optional(), root: z.string().max(300).optional(), token: z.string().max(500).nullable().optional(),
    }), req.body);
    const r = await s.repos.set(req.principal, id, b);
    await s.audit(req.principal, { action: "project.repo_connected", targetType: "project", targetId: id, data: { provider: r.provider, url: r.url, repo: r.repo, branch: r.branch, token: b.token === undefined ? "unverändert" : b.token ? "gesetzt" : "entfernt" } });
    return { repo: r };
  });

  app.delete("/api/projects/:id/repo", async (req, reply) => {
    const { id } = parse(idParam, req.params);
    await s.repos.remove(req.principal, id);
    await s.audit(req.principal, { action: "project.repo_removed", targetType: "project", targetId: id });
    return reply.status(204).send();
  });

  app.post("/api/projects/:id/repo/sync", async (req) => {
    const { id } = parse(idParam, req.params);
    return s.repos.sync(req.principal, id);
  });

  /** Tokens der Datei als Merge Request bzw. Pull Request */
  app.post("/api/files/:id/repo/tokens-mr", async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ format: z.enum(["json", "css", "tailwind"]).optional(), path: z.string().max(500).optional(), title: z.string().max(200).optional() }), req.body ?? {});
    return s.repos.tokensMr(req.principal, id, b);
  });

  app.get("/api/files/:id/repo/links", async (req) => {
    const { id } = parse(idParam, req.params);
    return s.repos.checkLinks(req.principal, id);
  });

  app.get("/api/files/:id/repo/code", async (req) => {
    const { id } = parse(idParam, req.params);
    const q = parse(z.object({ nodeId: z.string().max(200).optional(), path: z.string().max(500).optional(), ref: z.string().max(200).optional() }), req.query);
    return s.repos.code(req.principal, id, q);
  });

  app.get("/api/files/:id/repo/mentions", async (req) => {
    const { id } = parse(idParam, req.params);
    const q = parse(z.object({ nodeId: z.string().max(200).optional() }), req.query);
    return s.repos.mentions(req.principal, id, q.nodeId);
  });

  // eingehender Webhook: Rohkörper für die GitHub-Signatur
  void app.register(async (hooks) => {
    hooks.addContentTypeParser("application/json", { parseAs: "buffer", bodyLimit: 5_000_000 }, (_req, body, done) => done(null, body));
    hooks.post("/api/hooks/git/:id", async (req) => {
      const { id } = parse(idParam, req.params);
      return s.repos.hook(id, req.headers, Buffer.isBuffer(req.body) ? req.body : Buffer.from(JSON.stringify(req.body ?? {})));
    });
    // Testmanagement (Plugin-Fähigkeit tests): Ergebnisse an die verknüpften Testfälle der Anforderungen
    hooks.post("/api/hooks/tests/:id", async (req) => {
      const { id } = parse(idParam, req.params);
      const found = await s.integrations.testHookConnection(id);
      if (!found) throw httpError(404, "Nicht gefunden");
      const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from(JSON.stringify(req.body ?? {}));
      const h = (k: string) => { const v = req.headers[k]; return Array.isArray(v) ? v[0] : v; };
      let results;
      try { results = s.integrations.registry.get(found.conn.plugin)!.tests!.hook!(found.conn, h, raw); }
      catch (e) { if (e instanceof RepoError) throw httpError(e.status === 401 ? 401 : 400, e.message); throw httpError(400, "Ungültiger Webhook"); }
      return { results: results.length, updated: await s.requirements.applyTestResults(found.projectId, found.conn.plugin, results) };
    });
  });
}
