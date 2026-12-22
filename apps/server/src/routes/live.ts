/**
 * Gemeinsames Bearbeiten: Abgleich des Live-Dokuments (Yjs) über HTTP, verteilt über die SSE-Ereignisse.
 *
 *   GET  /api/files/:id/sync?sv=<base64>   fehlende Updates (binär, gzip), Kopfzeilen x-moqli-sv, x-moqli-base-version
 *   POST /api/files/:id/sync                { update: base64, clientId }  → Ereignis `yupdate` an alle anderen
 *                                           oder binär (application/octet-stream, x-moqli-encoding: gzip, x-moqli-client)
 *                                           – große Änderungen (z. B. Bibliothek verknüpfen) passen so ins Limit
 *   POST /api/files/:id/versions/live       { label? }  Live-Stand als neue Version speichern
 *
 * Seitenweise (Kopf-Y.Doc + Y.Doc je Seite, docs/19a Abschnitt 12):
 *   GET  /api/files/:id/live/info           { paged, baseVersion, changed, pages[] } (wandelt bei Bedarf um)
 *   PUT  /api/files/:id/live/format         { pageDocs: true|false|null } Schalter je Datei
 *   GET  /api/files/:id/sync/:docId?sv=…    wie /sync, je Doc („head“ oder „page:<id>“)
 *   POST /api/files/:id/sync/:docId         wie /sync → Ereignis `ydoc` { docId, update, clientId } an Abonnenten
 *   POST /api/files/:id/live/subscribe      { clientId, docs[] } geladene Docs des Clients
 *   GET  /api/files/:id/closure/:pageId     Abhängigkeitshülle der Seite { nodes, paths, rev }; ?with=a,b zusätzliche
 *                                           Teilbäume anderer Seiten (Komponenten zum Einfügen, Strang F)
 *   GET  /api/files/:id/live/view/:pageId   Seite im Live-Stand als einfache Objekte { nodes, paths, rev, … } (gzip,
 *                                           Dokumentformat für den Lade-Worker; Browser zeigt angesehene Seiten ohne
 *                                           Seiten-Y.Doc, Strang W)
 *   POST /api/files/:id/live/ops            seitenübergreifender Vorgang (atomar) bzw. { op: "undo", opId };
 *                                           { op: "set-fields", nodes, paths?, pin? } Felder von Ebenen anderer Seiten direkt
 *                                           im Seiten-Doc setzen (Hülle des Browsers, Strang U, livefields.ts)
 */
import { gunzipSync, gzip as gzipCb } from "node:zlib";
import { promisify } from "node:util";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { decodeUpdate, encodeUpdate } from "@moqli/model";
import { httpError } from "../access.ts";
import { SYNC_GZIP_MIN } from "../livedoc.ts";
import { isFieldsOp, liveSetFields, liveSetFieldsUndo } from "../livefields.ts";
import { isDocId } from "../livepaged.ts";
import { idParam, parse, type Services } from "../services.ts";

/** Größe eines Updates beim Senden (JSON bzw. gzip) und entpackt */
const SYNC_LIMIT = 32 * 1024 * 1024;
const SYNC_UNPACKED_LIMIT = 256 * 1024 * 1024;

const docParams = z.object({ id: z.string().min(1).max(100), docId: z.string().min(1).max(300).refine(isDocId, "Unbekanntes Dokument") });
const pageParams = z.object({ id: z.string().min(1).max(100), pageId: z.string().min(1).max(300) });
const itemId = z.string().min(1).max(300);
const opBody = z.discriminatedUnion("op", [
  z.object({ op: z.literal("move"), from: itemId, to: itemId, items: z.array(z.object({ id: itemId, parentId: itemId.optional(), position: z.string().max(200).optional() })).min(1).max(5000) }),
  z.object({ op: z.literal("move-component"), from: itemId, to: itemId, componentId: itemId, parentId: itemId.optional(), position: z.string().max(200).optional() }),
  z.object({ op: z.literal("duplicate-page"), pageId: itemId, name: z.string().max(200).optional() }),
  z.object({ op: z.literal("delete-page"), pageId: itemId }),
  z.object({ op: z.literal("undo"), opId: z.string().min(1).max(100) }),
  z.object({
    op: z.literal("set-fields"),
    nodes: z.array(z.object({ id: itemId, set: z.record(z.string().max(100), z.unknown()).optional(), unset: z.array(z.string().max(100)).max(200).optional() })).min(1).max(2000),
    paths: z.record(z.string().max(300), z.string()).optional(),
    label: z.string().max(200).optional(),
    pin: z.array(itemId).max(50).optional(),
  }),
]);

/** Update aus binärem bzw. JSON-Körper lesen */
function readUpdate(req: { body: unknown; headers: Record<string, string | string[] | undefined> }): { update: Uint8Array; clientId?: string | undefined } {
  let update: Uint8Array;
  if (Buffer.isBuffer(req.body)) {
    try { update = req.headers["x-moqli-encoding"] === "gzip" ? gunzipSync(req.body, { maxOutputLength: SYNC_UNPACKED_LIMIT }) : req.body; }
    catch (e) { throw (e as { code?: string }).code === "ERR_BUFFER_TOO_LARGE" ? httpError(413, "Update zu groß") : httpError(400, "Update unlesbar"); }
    if (!update.length) throw httpError(400, "Update leer");
    const client = req.headers["x-moqli-client"];
    return { update, clientId: typeof client === "string" ? client.slice(0, 100) : undefined };
  }
  const b = parse(z.object({ update: z.string().min(1), clientId: z.string().max(100).optional() }), req.body);
  try { update = decodeUpdate(b.update); } catch { throw httpError(400, "Update unlesbar"); }
  return { update, clientId: b.clientId };
}

const gzipAsync = promisify(gzipCb);

/** `size`: Länge des ungepackten Updates, wenn `update` erst bei Bedarf entpackt wird (ruhende Seiten, livedormant.ts) */
type SyncResult = { update: Uint8Array; gz?: Uint8Array; size?: number; stateVector: Uint8Array; baseVersion: number; changed: boolean };
async function sendSync(reply: import("fastify").FastifyReply, r: SyncResult) {
  reply.header("content-type", "application/octet-stream").header("cache-control", "no-store")
    .header("x-moqli-sv", encodeUpdate(r.stateVector)).header("x-moqli-base-version", String(r.baseVersion)).header("x-moqli-changed", r.changed ? "1" : "0");
  if ((r.size ?? r.update.length) > SYNC_GZIP_MIN) {
    reply.header("content-encoding", "gzip");
    // noch ungepackt (Diff eines geladenen Docs): im Thread-Pool packen statt im Hauptthread (Review-Befund 6)
    const gz = r.gz ?? await gzipAsync(r.update);
    return reply.send(Buffer.from(gz.buffer, gz.byteOffset, gz.byteLength));
  }
  return reply.send(Buffer.from(r.update));
}

/** Formate, die der Browser versteht (`x-moqli-formats: compact1`); ältere Clients senden nichts */
function clientFormats(headers: Record<string, string | string[] | undefined>) {
  const h = headers["x-moqli-formats"];
  const list = (Array.isArray(h) ? h.join(",") : h ?? "").split(",").map((x) => x.trim());
  return { compact: list.includes("compact1") };
}

function readSv(q: string | undefined) {
  try { return q ? decodeUpdate(q) : undefined; } catch { throw httpError(400, "Zustandsvektor unlesbar"); }
}

export function liveRoutes(app: FastifyInstance, s: Services) {
  app.get<{ Querystring: { sv?: string } }>("/api/files/:id/sync", async (req, reply) => {
    const { id } = parse(idParam, req.params);
    return sendSync(reply, await s.live.sync(req.principal, id, readSv(req.query.sv)));
  });

  app.get<{ Querystring: { sv?: string } }>("/api/files/:id/sync/:docId", async (req, reply) => {
    const { id, docId } = parse(docParams, req.params);
    return sendSync(reply, await s.live.syncDoc(req.principal, id, docId, readSv(req.query.sv), clientFormats(req.headers)));
  });

  app.get("/api/files/:id/live/info", async (req) => {
    const { id } = parse(idParam, req.params);
    return s.live.info(req.principal, id);
  });

  app.put("/api/files/:id/live/format", async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ pageDocs: z.boolean().nullable() }), req.body);
    return s.live.setFormat(req.principal, id, b.pageDocs);
  });

  app.post("/api/files/:id/live/subscribe", async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ clientId: z.string().min(1).max(100), docs: z.array(z.string().max(300).refine(isDocId)).max(1000) }), req.body);
    return s.live.subscribe(req.principal, id, b.clientId, b.docs);
  });

  app.get<{ Querystring: { with?: string } }>("/api/files/:id/closure/:pageId", async (req) => {
    const { id, pageId } = parse(pageParams, req.params);
    const extra = parse(z.array(itemId).max(200), (req.query.with ?? "").split(",").filter(Boolean));
    return s.live.closure(req.principal, id, pageId, extra);
  });

  app.get("/api/files/:id/live/view/:pageId", async (req, reply) => {
    const { id, pageId } = parse(pageParams, req.params);
    const gz = await s.live.pageView(req.principal, id, pageId);
    return reply.header("content-type", "application/json").header("content-encoding", "gzip").header("cache-control", "no-store").send(gz);
  });

  app.post("/api/files/:id/live/ops", async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(opBody, req.body);
    if (b.op === "set-fields") return liveSetFields(s, req.principal, id, b);
    if (b.op === "undo" && (await isFieldsOp(s, id, b.opId))) return liveSetFieldsUndo(s, req.principal, id, b.opId);
    return s.live.crossPage(req.principal, id, b);
  });

  // binäre Updates (gzip): eigener Bereich, damit der Parser nur hier gilt
  void app.register(async (scope) => {
    scope.addContentTypeParser("application/octet-stream", { parseAs: "buffer", bodyLimit: SYNC_LIMIT }, (_req, body, done) => done(null, body));
    scope.post("/api/files/:id/sync", { bodyLimit: SYNC_LIMIT }, async (req) => {
      const { id } = parse(idParam, req.params);
      const u = readUpdate(req);
      return s.live.push(req.principal, id, u.update, u.clientId);
    });
    scope.post("/api/files/:id/sync/:docId", { bodyLimit: SYNC_LIMIT }, async (req) => {
      const { id, docId } = parse(docParams, req.params);
      const u = readUpdate(req);
      return s.live.pushDoc(req.principal, id, docId, u.update, u.clientId, clientFormats(req.headers));
    });
  });

  app.post("/api/files/:id/versions/live", async (req, reply) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ label: z.string().max(200).optional() }), req.body);
    const r = await s.live.commit(req.principal, id, (doc) => s.roundtrip.saveDocumentVersion(req.principal, id, doc, b.label?.trim() || undefined));
    reply.status(201);
    // `changed`: kamen während des Speicherns Änderungen dazu, bleibt der Live-Stand geändert (Befund 4a) – der Client
    // übernimmt diesen Wert statt „ungeändert“ anzunehmen
    return { file: r.file, changes: r.changes, changed: await s.live.dirty(id) };
  });
}
