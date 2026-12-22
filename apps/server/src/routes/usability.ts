/**
 * Usability-Tests: anlegen und auswerten (Team), durchführen über den öffentlichen Testlink /t/<token> (ohne Anmeldung).
 */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { resultInput, sessionInput, testInput, testPatch, type UsabilityTest } from "../usability.ts";
import { baseUrl, idParam, parse, type Services } from "../services.ts";
import { sendAsset, sendClientDocument } from "./files.ts";

const tokenParam = z.object({ token: z.string().regex(/^[\w-]{10,64}$/) });
const sessionParam = tokenParam.extend({ sid: z.uuid() });

export function usabilityRoutes(app: FastifyInstance, s: Services) {
  const withUrl = (req: FastifyRequest, t: UsabilityTest) => ({ ...t, url: `${baseUrl(s, req)}${t.path}` });

  app.get("/api/files/:id/usability-tests", async (req) => {
    const { id } = parse(idParam, req.params);
    return (await s.usability.list(req.principal, id)).map((t) => withUrl(req, t));
  });
  app.post("/api/files/:id/usability-tests", async (req, reply) => {
    const { id } = parse(idParam, req.params);
    const t = await s.usability.create(req.principal, id, parse(testInput, req.body));
    reply.status(201);
    return withUrl(req, t);
  });
  app.get("/api/usability-tests/:id", async (req) => withUrl(req, await s.usability.get(req.principal, parse(idParam, req.params).id)));
  app.patch("/api/usability-tests/:id", async (req) => {
    const { id } = parse(idParam, req.params);
    return withUrl(req, await s.usability.update(req.principal, id, parse(testPatch, req.body)));
  });
  app.delete("/api/usability-tests/:id", async (req, reply) => {
    await s.usability.remove(req.principal, parse(idParam, req.params).id);
    return reply.status(204).send();
  });
  app.post("/api/usability-tests/:id/token", async (req) => withUrl(req, await s.usability.rotateToken(req.principal, parse(idParam, req.params).id)));
  app.get("/api/usability-tests/:id/results", async (req) => {
    const r = await s.usability.results(req.principal, parse(idParam, req.params).id);
    return { ...r, test: withUrl(req, r.test) };
  });
  app.get("/api/usability-tests/:id/results.csv", async (req, reply) => {
    const { id } = parse(idParam, req.params);
    const csv = await s.usability.csv(req.principal, id);
    return reply.header("content-type", "text/csv; charset=utf-8").header("content-disposition", `attachment; filename="usability-${id.slice(0, 8)}.csv"`).send(csv);
  });

  // ---- öffentlich über den Testlink ----
  const noIndex = { "x-robots-tag": "noindex", "referrer-policy": "no-referrer" };
  app.get("/api/ut/:token", async (req, reply) => {
    reply.headers(noIndex).header("cache-control", "no-store");
    return s.usability.publicTest(parse(tokenParam, req.params).token);
  });
  app.get("/api/ut/:token/document", async (req, reply) => {
    const t = await s.usability.byToken(parse(tokenParam, req.params).token);
    reply.headers(noIndex);
    return sendClientDocument(s, t.file_id, req, reply);
  });
  app.get<{ Params: { token: string; hash: string } }>("/api/ut/:token/assets/:hash", async (req, reply) => {
    const t = await s.usability.byToken(parse(tokenParam, { token: req.params.token }).token);
    if (!/^[0-9a-f]{20,64}$/i.test(req.params.hash)) return reply.status(404).send({ error: "Bild nicht gefunden" });
    reply.headers(noIndex);
    return sendAsset(s, t.file_id, req.params.hash, reply);
  });
  app.post("/api/ut/:token/sessions", async (req, reply) => {
    const { token } = parse(tokenParam, req.params);
    reply.status(201);
    return s.usability.startSession(token, parse(sessionInput, req.body), req.headers["user-agent"]);
  });
  app.post("/api/ut/:token/sessions/:sid/results", async (req) => {
    const { token, sid } = parse(sessionParam, req.params);
    return s.usability.submit(token, sid, parse(resultInput, req.body));
  });
  app.post("/api/ut/:token/sessions/:sid/finish", async (req) => {
    const { token, sid } = parse(sessionParam, req.params);
    return s.usability.finish(token, sid);
  });
}
