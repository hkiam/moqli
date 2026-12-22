/**
 * Kommentare, Ergänzungen aus Welle 13.3: Gelesen-Status je Person und Faden, Anhänge (Bilder und Dateien).
 *
 * - Gelesen: je Faden (erster Kommentar) und Person der Zeitpunkt des letzten Lesens. Ungelesen ist ein Faden, wenn
 *   jemand anderes danach geschrieben hat; Kommentare von vor der Einführung (Migration 51) gelten als gelesen.
 * - Anhänge: erst hochladen (ohne Kommentar), beim Absenden mit `attachments: [id]` zuordnen. Ablage in der
 *   Blob-Ablage unter files/<Datei>/comments/<Anhang> – fällt mit der Datei weg und ist in Sicherungen enthalten.
 *   Bilder (PNG, JPEG, GIF, WebP) werden eingebettet gezeigt, alles andere nur zum Herunterladen ausgeliefert.
 */
import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { httpError } from "../access.ts";
import { sniffImage } from "../datafetch.ts";
import { idParam, iso, parse, requireUser, type Services } from "../services.ts";

export interface CommentAttachment { id: string; name: string; mime: string; size: number }

/** Größenlimit je Anhang und Höchstzahl je Kommentar */
export const ATTACHMENT_LIMIT = 10 * 1024 * 1024;
export const MAX_ATTACHMENTS = 10;
/** Bildformate, die eingebettet angezeigt werden dürfen (kein SVG: könnte Skripte enthalten) */
const INLINE_IMAGES = ["image/png", "image/jpeg", "image/gif", "image/webp"];

export const ATTACHMENTS_SELECT = `(select json_agg(json_build_object('id', a.id, 'name', a.name, 'mime', a.mime, 'size', a.size) order by a.created_at)
    from comment_attachments a where a.comment_id = c.id) as attachments`;

const blobKey = (fileId: string, id: string) => `files/${fileId}/comments/${id}`;

export async function removeAttachmentBlobs(s: Services, fileId: string, ids: string[]) {
  for (const id of ids) await s.blobs.removePrefix(blobKey(fileId, id)).catch(() => {});
}

/** Dateiname für Ablage und Kopfzeilen: ohne Pfad und Steuerzeichen, höchstens 200 Zeichen */
export function cleanFileName(name: string | undefined): string {
  const base = (name ?? "").split(/[\\/]/).pop() ?? "";
  const clean = base.replace(/[\u0000-\u001f\u007f"]/g, "").trim().slice(0, 200);
  return clean || "Anhang";
}

export function commentRoutes(app: FastifyInstance, s: Services) {
  /** Gelesen-Stand der angemeldeten Person: Stichtag und Zeitpunkt je Faden (ohne Konto: nichts ist ungelesen) */
  app.get("/api/files/:id/comment-reads", async (req) => {
    const { id } = parse(idParam, req.params);
    await s.access.requireFile(req.principal, id, "read");
    const user = req.principal.user;
    if (!user) return { since: null, reads: {} };
    const since = await s.db.one<{ applied_at: Date }>("select applied_at from schema_migrations where version = 51");
    const rows = await s.db.query<{ thread_id: string; read_at: Date }>(
      "select r.thread_id, r.read_at from comment_reads r join comments c on c.id = r.thread_id where c.file_id = $1 and r.user_id = $2", [id, user.id]);
    return { since: iso(since?.applied_at ?? null), reads: Object.fromEntries(rows.map((r) => [r.thread_id, iso(r.read_at)])) };
  });

  /** Fäden als gelesen markieren: einzelne (`threadIds`) oder alle der Datei (`all`) */
  app.post("/api/files/:id/comment-reads", async (req) => {
    const { id } = parse(idParam, req.params);
    await s.access.requireFile(req.principal, id, "read");
    const user = requireUser(req);
    const b = parse(z.object({ threadIds: z.array(z.uuid()).max(1000).default([]), all: z.boolean().default(false) }), req.body);
    const rows = await s.db.query<{ thread_id: string; read_at: Date }>(
      `insert into comment_reads (thread_id, user_id, read_at)
       select c.id, $2, now() from comments c where c.file_id = $1 and c.thread_id is null and ($3 or c.id = any($4::uuid[]))
       on conflict (thread_id, user_id) do update set read_at = excluded.read_at
       returning thread_id, read_at`, [id, user.id, b.all, b.threadIds]);
    return { reads: Object.fromEntries(rows.map((r) => [r.thread_id, iso(r.read_at)])) };
  });

  app.register(async (scope) => {
    // beliebige Dateien als rohe Bytes annehmen (nur in diesem Bereich, auch JSON)
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser("*", { parseAs: "buffer", bodyLimit: ATTACHMENT_LIMIT }, (_req, body, done) => done(null, body));

    /** Anhang hochladen: `?name=` Dateiname, Inhalt als Rumpf. Gehört bis zum Absenden niemandem sonst. */
    scope.post("/api/files/:id/comment-attachments", { bodyLimit: ATTACHMENT_LIMIT }, async (req, reply) => {
      const { id } = parse(idParam, req.params);
      await s.access.requireFile(req.principal, id, "comment");
      const user = requireUser(req);
      const { name } = parse(z.object({ name: z.string().max(500).optional() }), req.query);
      const bytes = req.body instanceof Buffer ? new Uint8Array(req.body) : new Uint8Array();
      if (!bytes.length) throw httpError(400, "Leere Datei");
      if (bytes.length > ATTACHMENT_LIMIT) throw httpError(413, `Anhang zu groß (höchstens ${ATTACHMENT_LIMIT / 1024 / 1024} MB)`);
      // Bilder am Inhalt erkennen; alles andere gilt als Datei zum Herunterladen
      const sniffed = sniffImage(bytes);
      const mime = sniffed && INLINE_IMAGES.includes(sniffed) ? sniffed : "application/octet-stream";
      const att: CommentAttachment = { id: randomUUID(), name: cleanFileName(name), mime, size: bytes.length };
      await s.blobs.put(blobKey(id, att.id), bytes, mime);
      await s.db.query("insert into comment_attachments (id, file_id, uploaded_by, name, mime, size) values ($1, $2, $3, $4, $5, $6)", [att.id, id, user.id, att.name, att.mime, att.size]);
      reply.status(201);
      return att;
    });
  });

  /** Anhang ausliefern: Leserecht an der Datei genügt (wie die Kommentare selbst) */
  app.get("/api/comment-attachments/:id", async (req, reply) => {
    const { id } = parse(idParam, req.params);
    const a = await s.db.one<{ file_id: string; name: string; mime: string; comment_id: string | null; uploaded_by: string | null }>(
      "select file_id, name, mime, comment_id, uploaded_by from comment_attachments where id = $1", [id]);
    if (!a) throw httpError(404, "Anhang nicht gefunden");
    await s.access.requireFile(req.principal, a.file_id, "read");
    // noch nicht abgeschickt: nur für die hochladende Person
    if (!a.comment_id && a.uploaded_by !== req.principal.user?.id) throw httpError(404, "Anhang nicht gefunden");
    const bytes = await s.blobs.get(blobKey(a.file_id, id));
    if (!bytes) throw httpError(404, "Anhang nicht gefunden");
    const inline = INLINE_IMAGES.includes(a.mime) && (req.query as { download?: string }).download !== "1";
    reply.header("content-type", inline ? a.mime : "application/octet-stream")
      .header("x-content-type-options", "nosniff")
      .header("content-security-policy", "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox")
      .header("content-disposition", `${inline ? "inline" : "attachment"}; filename="${a.name.replace(/[^\x20-\x7e]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(a.name)}`)
      .header("cache-control", "private, max-age=3600");
    return reply.send(Buffer.from(bytes));
  });

  /** Noch nicht abgeschickten Anhang verwerfen (nur die hochladende Person) */
  app.delete("/api/comment-attachments/:id", async (req, reply) => {
    const { id } = parse(idParam, req.params);
    const user = requireUser(req);
    const a = await s.db.one<{ file_id: string; comment_id: string | null; uploaded_by: string | null }>("select file_id, comment_id, uploaded_by from comment_attachments where id = $1", [id]);
    if (!a || a.uploaded_by !== user.id) throw httpError(404, "Anhang nicht gefunden");
    if (a.comment_id) throw httpError(409, "Der Anhang gehört schon zu einem Kommentar.");
    await s.db.query("delete from comment_attachments where id = $1", [id]);
    await removeAttachmentBlobs(s, a.file_id, [id]);
    reply.status(204);
  });
}
