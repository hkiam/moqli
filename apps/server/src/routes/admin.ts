/**
 * Verwaltung der Instanz (nur Instanz-Administration): Sicherungen – Zeitplan, Wiederherstellungstest,
 * Inhalt ansehen und einzelne Dateien oder Projekte zurückholen; Speicherzähler (`GET /api/admin/memory`), Live-Stand
 * einer Datei aus dem Speicher verwerfen (`POST /api/admin/live/:id/unload`) bzw. in ein Knotenformat umstellen
 * (`POST /api/admin/live/:id/format`), nächstes Speichern anhalten (`POST /api/admin/live/:id/save-pause`, Tests).
 */
import { createReadStream } from "node:fs";
import { getHeapStatistics } from "node:v8";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { httpError } from "../access.ts";
import { backupSettingsPatch } from "../backups.ts";
import { fieldOps } from "../livefields.ts";
import { replaceStore } from "../livefind.ts";
import { parse, requireUser, type Services } from "../services.ts";

const nameParam = z.object({ name: z.string().regex(/^moqli-[\w.-]+\.moqli-backup$/, "Ungültiger Name") });
export const restoreInput = z.object({
  fileIds: z.array(z.uuid()).min(1).max(500).optional().describe("Diese Dateien zurückholen"),
  projectId: z.uuid().optional().describe("Oder: dieses ganze Projekt zurückholen"),
  targetProjectId: z.uuid().optional().describe("Zielprojekt für Dateien (Standard: ihr bisheriges)"),
}).refine((x) => !!x.fileIds?.length !== !!x.projectId, "Entweder fileIds oder projectId angeben");

export function adminRoutes(app: FastifyInstance, s: Services) {
  const requireAdmin = (req: FastifyRequest) => {
    const user = requireUser(req);
    if (!user.isAdmin) throw httpError(403, "Nur für die Administration der Instanz");
    if (req.principal.via === "token" && !req.principal.scopes?.includes("admin")) throw httpError(403, "Token ohne Verwaltungsrecht");
    return user;
  };

  /**
   * Speicherzähler für Messungen auf dem Server (docs/19, Phase 0.6): Heap des Prozesses und geschätzte Größe der
   * Merkspeicher (Live-Dokumente, geladene Volldokumente). Nur Datei-IDs, keine Inhalte oder Namen.
   */
  app.get("/api/admin/memory", async (req) => {
    requireAdmin(req);
    const m = process.memoryUsage();
    const heap = getHeapStatistics();
    return {
      at: new Date().toISOString(),
      uptimeSeconds: Math.round(process.uptime()),
      process: { rss: m.rss, heapUsed: m.heapUsed, heapTotal: m.heapTotal, heapLimit: heap.heap_size_limit, external: m.external, arrayBuffers: m.arrayBuffers },
      live: s.live.stats(),
      documents: s.docs.cacheStats(),
    };
  });

  /** Live-Stand einer Datei aus dem Speicher verwerfen (wie nach einem Neustart; Gespeichertes bleibt) */
  app.post("/api/admin/live/:id/unload", async (req) => {
    requireAdmin(req);
    const { id } = parse(z.object({ id: z.uuid() }), req.params);
    await s.live.unload(id);
    // gemerkte Server-Vorgänge (Rückgängig) wie nach einem Neustart nur noch aus dem Objektspeicher (Strang X)
    fieldOps.forgetFile(id);
    replaceStore.forgetFile(id);
    return { ok: true };
  });

  /**
   * Live-Stand einer Datei jetzt in ein Knotenformat umstellen (Strang Z; Tests und Rückfall je Datei): gilt bis zum
   * nächsten Laden, danach wieder `MOQLI_COMPACT_PAGES`. Offene Tabs bekommen `livestate { reset, format }`.
   */
  app.post("/api/admin/live/:id/format", async (req) => {
    requireAdmin(req);
    const { id } = parse(z.object({ id: z.uuid() }), req.params);
    const b = parse(z.object({ compactPages: z.boolean() }), req.body);
    return s.live.convertFormat(id, b.compactPages);
  });

  /**
   * Nächstes seitenweises „Version speichern“ dieser Datei nach dem Zusammensetzen anhalten (Tests: Änderungen anderer
   * während des Speicherns nachstellen; einmalig, höchstens 30 s).
   */
  app.post("/api/admin/live/:id/save-pause", async (req) => {
    requireAdmin(req);
    const { id } = parse(z.object({ id: z.uuid() }), req.params);
    const b = parse(z.object({ ms: z.number().int().min(0).max(30_000) }), req.body);
    s.live.pauseNextSave(id, b.ms);
    return { ok: true };
  });

  app.get("/api/admin/backups", async (req) => {
    requireAdmin(req);
    await s.backups.load();
    return { status: s.backups.status(), backups: await s.backups.list() };
  });

  app.put("/api/admin/backups/settings", async (req) => {
    requireAdmin(req);
    const settings = await s.backups.updateSettings(parse(backupSettingsPatch, req.body));
    await s.audit(req.principal, { action: "backup.settings_updated", targetType: "instance", targetId: "backup", data: settings });
    return { status: s.backups.status() };
  });

  app.post("/api/admin/backups", async (req, reply) => {
    requireAdmin(req);
    const summary = await s.backups.run();
    const name = summary.file.split(/[\\/]/).pop()!;
    await s.audit(req.principal, { action: "backup.created", targetType: "backup", targetId: name, data: { bytes: summary.bytes, blobs: summary.blobs } });
    if (s.backups.status().verify) void s.backups.verify(name).catch(() => {});
    reply.status(201);
    return summary;
  });

  app.post("/api/admin/backups/:name/verify", async (req, reply) => {
    requireAdmin(req);
    const { name } = parse(nameParam, req.params);
    const q = parse(z.object({ wait: z.enum(["1", "0"]).optional() }), req.query);
    const check = s.backups.verify(name);
    if (q.wait === "1") return check;
    check.catch(() => {});
    reply.status(202);
    return { checking: name };
  });

  app.get("/api/admin/backups/:name/contents", async (req) => {
    requireAdmin(req);
    return s.backups.contents(parse(nameParam, req.params).name);
  });

  app.post("/api/admin/backups/:name/restore", async (req) => {
    requireAdmin(req);
    const { name } = parse(nameParam, req.params);
    return s.backups.restore(req.principal, name, parse(restoreInput, req.body), (p, e) => s.audit(p, e));
  });

  app.get("/api/admin/backups/:name", async (req, reply) => {
    requireAdmin(req);
    const { name } = parse(nameParam, req.params);
    const path = s.backups.filePath(name);
    await s.audit(req.principal, { action: "backup.downloaded", targetType: "backup", targetId: name });
    return reply.type("application/x-tar").header("content-disposition", `attachment; filename="${name}"`).send(createReadStream(path));
  });
}
