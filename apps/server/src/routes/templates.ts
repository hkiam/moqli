/**
 * Vorlagen über HTTP: Katalog, neue Datei aus einem App-Starter, Muster-Bildschirm in eine Seite einfügen.
 * Angewendet wird über Änderungssätze (sichtbar in der Liste, rückgängig im Editor).
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { liveDocument } from "../livedocument.ts";
import { httpError } from "../access.ts";
import { idParam, parse, requireUser, type Services } from "../services.ts";
import { PATTERNS, patternOps, STARTERS, starterOps, templateCatalog, uiKitOps, type PatternKind, type StarterKind } from "../templates/index.ts";

export function templateRoutes(app: FastifyInstance, s: Services) {
  app.get("/api/templates", async (req) => { requireUser(req); return templateCatalog(); });

  /** Neue Datei aus einem App-Starter */
  app.post("/api/projects/:id/files/template", async (req, reply) => {
    const { id: projectId } = parse(idParam, req.params);
    const b = parse(z.object({ name: z.string().trim().min(1).max(200).optional(), template: z.enum(STARTERS.map((t) => t.id) as [StarterKind, ...StarterKind[]]) }), req.body ?? {});
    await s.access.requireProject(req.principal, projectId, "write");
    const user = requireUser(req);
    const def = STARTERS.find((t) => t.id === b.template)!;
    const project = await s.db.one<{ org_id: string }>("select org_id from projects where id = $1", [projectId]);
    const f = await s.docs.createBlank(projectId, user.id, b.name ?? def.name, "Bildschirme");
    const { ops } = starterOps(b.template, f.pages[0]!.id);
    const r = await s.changeSets.propose(req.principal, f.id, { title: `Vorlage: ${def.name}`, ops });
    await s.changeSets.apply(req.principal, f.id, r.changeSet.id);
    await s.audit(req.principal, { orgId: project?.org_id, action: "file.created", targetType: "file", targetId: f.id, data: { name: f.name, template: b.template } });
    reply.status(201);
    // gleich als Version sichern: Startseite, Seitenliste und Editor sehen den fertigen Stand
    const saved = await s.live.commit(req.principal, f.id, (doc) => s.roundtrip.saveDocumentVersion(req.principal, f.id, doc, `Vorlage: ${def.name}`));
    const meta = saved.file;
    return { ...meta, template: b.template };
  });

  /** UI-Kit einer Plattform einfügen bzw. um fehlende Bausteine ergänzen (älteres Kit) */
  app.post("/api/files/:id/ui-kit", async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ platform: z.enum(["ios", "tablet", "android", "desktop"]) }), req.body ?? {});
    await s.access.requireFile(req.principal, id, "write");
    const doc = await liveDocument(s.live, id);
    const { ops, added } = uiKitOps(doc, b.platform);
    if (!ops.length) return { added: null, created: 0 };
    const label = { ios: "iOS", tablet: "iOS", android: "Material", desktop: "Desktop" }[b.platform];
    const r = await s.changeSets.propose(req.principal, id, { title: added === "extras" ? `UI-Kit ${label}: Ergänzungen` : added === "kit" ? `UI-Kit ${label}` : `Thema ${label}`, ops });
    const done = await s.changeSets.apply(req.principal, id, r.changeSet.id);
    return { added, changeSet: done.id, created: done.summary.created };
  });

  /** Muster-Bildschirm einfügen (rechts neben dem vorhandenen Inhalt oder an x/y) */
  app.post("/api/files/:id/patterns", async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({
      pattern: z.enum(PATTERNS.map((p) => p.id) as [PatternKind, ...PatternKind[]]),
      platform: z.enum(["ios", "tablet", "android", "desktop"]), pageId: z.string().min(1).max(200),
      x: z.number().optional(), y: z.number().optional(),
      /** nur die Befehle liefern (der Editor wendet sie selbst an, mit Rückgängig) */
      opsOnly: z.boolean().optional(),
    }), req.body ?? {});
    await s.access.requireFile(req.principal, id, "write");
    const doc = await liveDocument(s.live, id);
    if (doc.nodes[b.pageId]?.type !== "page") throw httpError(404, "Seite nicht gefunden");
    const { ops, screen } = patternOps(doc, b.pattern, b.platform, b.pageId, b.x !== undefined ? { x: b.x, y: b.y ?? 0 } : undefined);
    if (b.opsOnly) return { ops, screen };
    const name = PATTERNS.find((p) => p.id === b.pattern)!.name;
    const r = await s.changeSets.propose(req.principal, id, { title: `Muster: ${name}`, ops });
    const done = await s.changeSets.apply(req.principal, id, r.changeSet.id);
    return { changeSet: done.id, screen: done.summary.refs[screen], created: done.summary.created };
  });
}
