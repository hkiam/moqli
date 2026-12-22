/**
 * REST für Bibliotheken: veröffentlichen, auflisten, für eine Datei aktivieren, Schnappschuss laden.
 */
import { gzipSync } from "node:zlib";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { idParam, parse, type Services } from "../services.ts";

const libParams = z.object({ id: z.uuid(), libId: z.uuid() });

export function libraryRoutes(app: FastifyInstance, s: Services) {
  app.get("/api/files/:id/library", async (req) => {
    const { id } = parse(idParam, req.params);
    const rights = await s.libraries.rights(req.principal, id);
    const open = (await s.libraries.requests(req.principal, id)).find((r) => r.status === "open") ?? null;
    return { published: (await s.libraries.info(id)) ?? null, ...rights, openRequest: open };
  });

  /** Zur Freigabe einreichen (Projektregel „review“) */
  app.post("/api/files/:id/library/requests", async (req) => {
    const { id } = parse(idParam, req.params);
    const { description } = parse(z.object({ description: z.string().max(2000).optional() }), req.body ?? {});
    const r = await s.libraries.requestPublish(req.principal, id, description || undefined);
    await s.audit(req.principal, { action: "library.publish_requested", targetType: "file", targetId: id, data: { request: r.id } });
    return r;
  });

  app.get("/api/files/:id/library/requests", async (req) => {
    const { id } = parse(idParam, req.params);
    return s.libraries.requests(req.principal, id);
  });

  app.post("/api/library-requests/:id/decide", async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ approve: z.boolean(), note: z.string().max(2000).optional() }), req.body);
    const r = await s.libraries.decide(req.principal, id, b.approve, b.note || undefined);
    await s.audit(req.principal, { action: b.approve ? "library.publish_approved" : "library.publish_rejected", targetType: "file", targetId: r.request.fileId, data: { request: id, ...(r.published ? { version: r.published.version } : {}) } });
    return r;
  });

  app.delete("/api/library-requests/:id", async (req, reply) => {
    const { id } = parse(idParam, req.params);
    await s.libraries.withdraw(req.principal, id);
    return reply.status(204).send();
  });

  /** Offene Freigabeanträge in Projekten, die die Person verwaltet */
  app.get("/api/orgs/:id/library-requests", async (req) => {
    const { id } = parse(idParam, req.params);
    await s.access.requireOrg(req.principal, id, "member");
    return s.libraries.openRequests(req.principal, id);
  });

  /** Wer die Bibliothek ohne Leserecht verwenden darf */
  app.get("/api/files/:id/library/grants", async (req) => {
    const { id } = parse(idParam, req.params);
    return s.libraries.grants(req.principal, id);
  });

  app.put("/api/files/:id/library/grants", async (req) => {
    const { id } = parse(idParam, req.params);
    const { grants } = parse(z.object({ grants: z.array(z.object({ subjectType: z.enum(["org", "team", "project"]), subjectId: z.uuid() })).max(200) }), req.body);
    const r = await s.libraries.setGrants(req.principal, id, grants);
    await s.audit(req.principal, { action: "library.grants_updated", targetType: "file", targetId: id, data: { grants: r.map((g) => `${g.subjectType}:${g.name}`) } });
    return r;
  });

  app.post("/api/files/:id/library", async (req) => {
    const { id } = parse(idParam, req.params);
    const { description } = parse(z.object({ description: z.string().max(2000).optional() }), req.body);
    const info = await s.libraries.publish(req.principal, id, description || undefined);
    await s.audit(req.principal, { action: "library.publish", targetType: "file", targetId: id, data: { version: info.version } });
    return info;
  });

  app.delete("/api/files/:id/library", async (req, reply) => {
    const { id } = parse(idParam, req.params);
    await s.libraries.unpublish(req.principal, id);
    await s.audit(req.principal, { action: "library.unpublish", targetType: "file", targetId: id });
    return reply.status(204).send();
  });

  /** Nutzungsanalyse: welche Dateien welche Komponenten wie oft verwenden */
  app.get<{ Querystring: { refresh?: string } }>("/api/files/:id/library/usage", async (req) => {
    const { id } = parse(idParam, req.params);
    return s.libraries.usage(req.principal, id, { refresh: req.query.refresh === "1" });
  });

  /** Alle sichtbaren Bibliotheken; mit ?fileId= samt „aktiviert“ für diese Datei */
  app.get<{ Querystring: { fileId?: string } }>("/api/libraries", async (req) => {
    const fileId = req.query.fileId ? parse(z.uuid(), req.query.fileId) : undefined;
    if (fileId) await s.access.requireFile(req.principal, fileId, "read");
    return s.libraries.list(req.principal, fileId);
  });

  /** Einbinden; mit {pinned: n} auf Version n festhalten, {pinned: null} löst das Festhalten */
  app.put("/api/files/:id/libraries/:libId", async (req, reply) => {
    const { id, libId } = parse(libParams, req.params);
    const body = parse(z.object({ pinned: z.number().int().min(1).nullable().optional() }).optional(), req.body ?? undefined);
    if (body && body.pinned !== undefined) {
      await s.libraries.setPin(req.principal, id, libId, body.pinned);
      await s.audit(req.principal, { action: "library.pin", targetType: "file", targetId: id, data: { library: libId, version: body.pinned } });
    } else await s.libraries.setEnabled(req.principal, id, libId, true);
    return reply.status(204).send();
  });

  /** Übernommene Inhalte serverseitig aktualisieren (ohne version: festgehaltene bzw. neueste) */
  app.post("/api/files/:id/libraries/:libId/update", async (req) => {
    const { id, libId } = parse(libParams, req.params);
    const { version } = parse(z.object({ version: z.number().int().min(1).optional() }), req.body ?? {});
    const r = await s.libraries.update(req.principal, id, libId, version);
    await s.audit(req.principal, { action: "library.update", targetType: "file", targetId: id, data: { library: libId, version: r.version } });
    return r;
  });

  /** Versionsverlauf mit Hinweisen */
  app.get("/api/files/:id/library/versions", async (req) => {
    const { id } = parse(idParam, req.params);
    return s.libraries.versions(req.principal, id);
  });

  /** Wirkungsanalyse: was das nächste Veröffentlichen ändert und wen es trifft */
  app.get("/api/files/:id/library/impact", async (req) => {
    const { id } = parse(idParam, req.params);
    return s.libraries.impact(req.principal, id);
  });

  /**
   * Bibliotheksanalyse über alle Bibliotheken der Organisation (Verwaltung, Welle 9.4); Werte aus dem Zwischenspeicher,
   * ?refresh=1 („Neu berechnen“) verwirft ihn – was nicht sofort fertig wird, rechnet der Hintergrund (Welle 17.2)
   */
  app.get<{ Querystring: { refresh?: string } }>("/api/orgs/:id/library-analytics", async (req) => {
    const { id } = parse(idParam, req.params);
    await s.access.requireOrg(req.principal, id, "admin");
    return s.libraries.orgAnalytics(req.principal, id, { refresh: req.query.refresh === "1" });
  });

  /** Abhängigkeitsgraph der Organisation */
  app.get("/api/orgs/:id/library-graph", async (req) => {
    const { id } = parse(idParam, req.params);
    await s.access.requireOrg(req.principal, id, "member");
    return s.libraries.graph(req.principal, id);
  });

  app.delete("/api/files/:id/libraries/:libId", async (req, reply) => {
    const { id, libId } = parse(libParams, req.params);
    await s.libraries.setEnabled(req.principal, id, libId, false);
    return reply.status(204).send();
  });

  app.get<{ Querystring: { version?: string } }>("/api/libraries/:id/snapshot", async (req, reply) => {
    const { id } = parse(idParam, req.params);
    const version = req.query.version ? parse(z.coerce.number().int().min(1), req.query.version) : undefined;
    const snap = await s.libraries.snapshot(req.principal, id, version);
    reply.header("content-type", "application/json").header("content-encoding", "gzip").header("cache-control", version ? "private, max-age=31536000, immutable" : "private, no-cache");
    return reply.send(gzipSync(Buffer.from(JSON.stringify(snap))));
  });
}
