/**
 * Versionsverlauf (Welle 13.1): eine gespeicherte Version schreibgeschützt ansehen (Dokument und Bilder), umbenennen
 * und als neue Datei kopieren. Wiederherstellen und Vergleichen liegen in dev.ts.
 *
 *   GET   /api/files/:id/versions/:n/document        Client-Dokument der Version (gzip, gepackte Glyphen)
 *   GET   /api/files/:id/versions/:n/package?pages=…  Seitenpaket aus der Version (docs/19, 2.5: große Dateien seitenweise)
 *   POST  /api/files/:id/versions/:n/package         { pages?, nodes?, packed? }  dasselbe mit nachzuladenden Teilbäumen
 *   GET   /api/files/:id/versions/:n/assets/:hash    Bild aus der Version (ältere .fig), sonst wie /assets/:hash
 *   PATCH /api/files/:id/versions/:n                 { label }  Bezeichnung ändern (Bearbeitungsrecht)
 *   POST  /api/files/:id/versions/:n/copy            { name? }  neue Datei aus der Version im selben Projekt
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { httpError } from "../access.ts";
import { clientDocumentGz } from "../documents.ts";
import { packageRequest } from "../pagepackage.ts";
import { sendVersionPackage } from "../versionpackage.ts";
import { parse, requireUser, type Services } from "../services.ts";
import { sendAsset } from "./files.ts";

const versionParams = z.object({ id: z.uuid(), number: z.coerce.number().int().min(1) });

/** Name der Kopie: „Datei (v3 – Bezeichnung)“ */
export function versionCopyName(file: string, version: number, label: string | null | undefined): string {
  return `${file} (v${version}${label ? ` – ${label}` : ""})`.slice(0, 200);
}

export function versionRoutes(app: FastifyInstance, s: Services) {
  app.get<{ Params: { id: string; number: string } }>("/api/files/:id/versions/:number/document", async (req, reply) => {
    const { id, number } = parse(versionParams, req.params);
    await s.access.requireFile(req.principal, id, "read");
    const v = await s.docs.loadVersion(id, number);
    // gespeicherte Versionen ändern sich nicht mehr
    reply.header("cache-control", "private, max-age=86400").header("vary", "Origin")
      .header("content-type", "application/json").header("content-encoding", "gzip");
    return reply.send(Buffer.from(clientDocumentGz(v.document)));
  });

  // Seitenpaket aus einer Version: wie /package, Quelle ist die gespeicherte Version (unveränderlich)
  app.get<{ Params: { id: string; number: string } }>("/api/files/:id/versions/:number/package", async (req, reply) => {
    const { id, number } = parse(versionParams, req.params);
    const q = parse(z.object({ pages: z.string().max(200_000).optional(), packed: z.string().optional() }), req.query ?? {});
    await s.access.requireFile(req.principal, id, "read");
    return sendVersionPackage(s, id, number, packageRequest(q.pages?.split(",").map((x) => x.trim()), [], q.packed === "1"), req, reply);
  });
  app.post<{ Params: { id: string; number: string } }>("/api/files/:id/versions/:number/package", async (req, reply) => {
    const { id, number } = parse(versionParams, req.params);
    const b = parse(z.object({ pages: z.array(z.string().max(200)).optional(), nodes: z.array(z.string().max(200)).optional(), packed: z.boolean().optional() }), req.body ?? {});
    await s.access.requireFile(req.principal, id, "read");
    return sendVersionPackage(s, id, number, packageRequest(b.pages, b.nodes, !!b.packed), req, reply);
  });

  app.get<{ Params: { id: string; number: string; hash: string } }>("/api/files/:id/versions/:number/assets/:hash", async (req, reply) => {
    const { id, number } = parse(versionParams, { id: req.params.id, number: req.params.number });
    await s.access.requireFile(req.principal, id, "read");
    const v = await s.docs.loadVersion(id, number);
    const bytes = v.images.get(req.params.hash);
    if (!bytes) return sendAsset(s, id, req.params.hash, reply);
    reply.header("content-type", v.document.assets[req.params.hash]?.mime ?? "application/octet-stream").header("cache-control", "private, max-age=31536000, immutable");
    return reply.send(Buffer.from(bytes));
  });

  app.patch<{ Params: { id: string; number: string } }>("/api/files/:id/versions/:number", async (req) => {
    const { id, number } = parse(versionParams, req.params);
    const { label } = parse(z.object({ label: z.string().trim().max(200).nullable() }), req.body);
    const { orgId } = await s.access.requireFile(req.principal, id, "write");
    if (!(await s.files.renameVersion(id, number, label || null))) throw httpError(404, `Version ${number} gibt es nicht`);
    await s.audit(req.principal, { orgId, action: "file.version_renamed", targetType: "file", targetId: id, data: { version: number, label: label || null } });
    s.hub.emit(id, "versions", { version: number });
    return { number, label: label || null };
  });

  app.post<{ Params: { id: string; number: string } }>("/api/files/:id/versions/:number/copy", async (req, reply) => {
    const { id, number } = parse(versionParams, req.params);
    const body = parse(z.object({ name: z.string().trim().min(1).max(200).optional() }), req.body ?? {});
    const user = requireUser(req);
    // Lesen genügt an der Datei; die Kopie entsteht im selben Projekt, dafür braucht es dort Bearbeitungsrecht
    const { projectId, orgId } = await s.access.requireFile(req.principal, id, "read");
    await s.access.requireProject(req.principal, projectId, "write");
    const meta = await s.files.get(id);
    if (!meta) throw httpError(404, "Datei nicht gefunden");
    const label = (await s.files.versions(id)).find((v) => v.number === number)?.label;
    const v = await s.docs.loadVersion(id, number);
    const f = await s.docs.createFromDocument(id, projectId, user.id, body.name ?? versionCopyName(meta.name, number, label), v.document);
    // Bilder der Version (ältere .fig) als eigene Assets – die Kopie trägt die aktuelle Quelle
    for (const [h, bytes] of v.images) {
      if (!(await s.files.readAsset(f.id, h))) await s.files.writeAsset(f.id, h, bytes, v.document.assets[h]?.mime ?? "application/octet-stream");
    }
    // eingebundene Bibliotheken übernehmen, sonst fehlen Bibliothekskomponenten
    await s.db.query("insert into file_libraries (file_id, library_id, pinned) select $1, library_id, pinned from file_libraries where file_id = $2 on conflict do nothing", [f.id, id]);
    await s.audit(req.principal, { orgId, action: "file.created", targetType: "file", targetId: f.id, data: { name: f.name, fromFile: id, fromVersion: number } });
    reply.status(201);
    return f;
  });
}
