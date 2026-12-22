/**
 * Rückmeldungen aus der Anwendung: Fehler, Funktionswünsche und Fragen mit dem Kontext, in dem sie entstanden sind
 * (Datei, Seite, Auswahl, Ansicht, Protokoll) und optional einem Bildschirmfoto. Gesammelt in der Datenbank, damit
 * Administration oder ein KI-Agent sie über REST oder MCP abholen und abarbeiten kann.
 */
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { httpError, type Access, type Principal, type User } from "./access.ts";
import type { BlobStore } from "./blobs.ts";
import type { Sql } from "./db.ts";
import { iso } from "./services.ts";

export const FEEDBACK_KINDS = ["bug", "feature", "question"] as const;
export const FEEDBACK_STATUS = ["new", "in_progress", "done", "rejected"] as const;
export type FeedbackKind = (typeof FEEDBACK_KINDS)[number];
export type FeedbackStatus = (typeof FEEDBACK_STATUS)[number];

const MAX_CONTEXT = 200_000;
const MAX_SHOT = 6 * 1024 * 1024;

export const feedbackInput = z.object({
  kind: z.enum(FEEDBACK_KINDS),
  title: z.string().trim().min(1, "Titel fehlt").max(200),
  description: z.string().max(20_000).default(""),
  context: z.record(z.string(), z.unknown()).default({}),
  log: z.array(z.object({ at: z.string().max(40), level: z.string().max(10), message: z.string().max(4000) })).max(200).optional(),
  /** Bildschirmfoto als data:-URL (PNG oder JPEG) */
  screenshot: z.string().max(Math.ceil(MAX_SHOT * 4 / 3) + 100).optional(),
});
export type FeedbackInput = z.infer<typeof feedbackInput>;

export interface FeedbackSummary {
  id: string; kind: FeedbackKind; title: string; status: FeedbackStatus;
  author: { id: string; name: string; email: string } | null;
  file: { id: string; name: string } | null;
  hasScreenshot: boolean; createdAt: string | null; updatedAt: string | null; resolution: string | null;
}
export interface FeedbackItem extends FeedbackSummary {
  description: string; context: Record<string, unknown>; log: FeedbackInput["log"] | null;
  handledBy: { id: string; name: string } | null;
}

interface Row {
  id: string; kind: FeedbackKind; title: string; description: string; context: Record<string, unknown>; log: FeedbackInput["log"] | null;
  screenshot: string | null; status: FeedbackStatus; resolution: string | null; user_id: string | null; user_name: string | null; user_email: string | null;
  file_id: string | null; file_name: string | null; created_at: Date; updated_at: Date; handled_by: string | null; handler_name: string | null;
}

const SELECT = `select f.*, u.name as user_name, u.email as user_email, fi.name as file_name, h.name as handler_name
  from feedback f left join users u on u.id = f.user_id left join files fi on fi.id = f.file_id left join users h on h.id = f.handled_by`;

const summary = (r: Row): FeedbackSummary => ({
  id: r.id, kind: r.kind, title: r.title, status: r.status,
  author: r.user_id ? { id: r.user_id, name: r.user_name ?? "", email: r.user_email ?? "" } : null,
  file: r.file_id ? { id: r.file_id, name: r.file_name ?? "" } : null,
  hasScreenshot: !!r.screenshot, createdAt: iso(r.created_at), updatedAt: iso(r.updated_at), resolution: r.resolution,
});

/** data:-URL → Bytes und Typ; nur PNG und JPEG (geprüft an den ersten Bytes) */
export function decodeScreenshot(url: string): { bytes: Uint8Array; type: "image/png" | "image/jpeg" } {
  const m = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/=]+)$/.exec(url);
  if (!m) throw httpError(400, "Bildschirmfoto muss PNG oder JPEG als data:-URL sein");
  const bytes = new Uint8Array(Buffer.from(m[2]!, "base64"));
  if (bytes.length > MAX_SHOT) throw httpError(413, "Bildschirmfoto zu groß");
  const png = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8;
  if (!png && !jpeg) throw httpError(400, "Bildschirmfoto ist kein PNG oder JPEG");
  return { bytes, type: png ? "image/png" : "image/jpeg" };
}

export class Feedback {
  constructor(private readonly d: { sql: Sql; blobs: BlobStore; access: Access }) {}

  /** Wer Rückmeldungen sehen und bearbeiten darf: Instanz-Administration (Tokens: Lesen genügt zum Abholen) */
  requireHandler(p: Principal, write = false): User {
    const u = p.user;
    if (!u) throw httpError(401, "Anmeldung erforderlich");
    if (!u.isAdmin) throw httpError(403, "Rückmeldungen sieht nur die Administration der Instanz");
    if (write && p.scopes && !p.scopes.includes("write") && !p.scopes.includes("admin")) throw httpError(403, "Token ist nur zum Lesen berechtigt");
    return u;
  }

  async create(p: Principal, input: FeedbackInput): Promise<{ id: string }> {
    const u = p.user;
    if (!u) throw httpError(401, "Anmeldung erforderlich");
    const context = JSON.stringify(input.context);
    if (context.length > MAX_CONTEXT) throw httpError(413, "Kontext zu groß");
    const shot = input.screenshot ? decodeScreenshot(input.screenshot) : undefined;
    // Datei nur verknüpfen, wenn die Person sie sehen darf
    let fileId: string | null = null;
    let orgId: string | null = null;
    const f = input.context["fileId"];
    if (typeof f === "string" && /^[0-9a-f-]{36}$/.test(f)) {
      try {
        await this.d.access.requireFile(p, f, "read");
        fileId = f;
        orgId = (await this.d.sql.one<{ org_id: string }>("select p.org_id from files f join projects p on p.id = f.project_id where f.id = $1", [f]))?.org_id ?? null;
      } catch { /* ohne Verknüpfung */ }
    }
    const id = randomUUID();
    let key: string | null = null;
    if (shot) {
      key = `feedback/${id}.${shot.type === "image/png" ? "png" : "jpg"}`;
      await this.d.blobs.put(key, shot.bytes, shot.type);
    }
    await this.d.sql.query(
      "insert into feedback (id, kind, title, description, context, log, screenshot, user_id, org_id, file_id) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)",
      [id, input.kind, input.title, input.description, context, input.log ? JSON.stringify(input.log) : null, key, u.id, orgId, fileId]);
    return { id };
  }

  async list(o: { status?: FeedbackStatus | "open" | undefined; kind?: FeedbackKind | undefined; userId?: string | undefined; limit?: number | undefined } = {}): Promise<FeedbackSummary[]> {
    const where: string[] = [], params: unknown[] = [];
    if (o.status === "open") where.push("f.status in ('new', 'in_progress')");
    else if (o.status) { params.push(o.status); where.push(`f.status = $${params.length}`); }
    if (o.kind) { params.push(o.kind); where.push(`f.kind = $${params.length}`); }
    if (o.userId) { params.push(o.userId); where.push(`f.user_id = $${params.length}`); }
    params.push(Math.min(Math.max(o.limit ?? 100, 1), 500));
    const rows = await this.d.sql.query<Row>(`${SELECT} ${where.length ? `where ${where.join(" and ")}` : ""} order by f.created_at desc limit $${params.length}`, params);
    return rows.map(summary);
  }

  async get(id: string): Promise<FeedbackItem> {
    const r = await this.d.sql.one<Row>(`${SELECT} where f.id = $1`, [id]);
    if (!r) throw httpError(404, "Rückmeldung nicht gefunden");
    return {
      ...summary(r), description: r.description, context: r.context, log: r.log,
      handledBy: r.handled_by ? { id: r.handled_by, name: r.handler_name ?? "" } : null,
    };
  }

  async screenshot(id: string): Promise<{ bytes: Uint8Array; type: string } | undefined> {
    const r = await this.d.sql.one<{ screenshot: string | null }>("select screenshot from feedback where id = $1", [id]);
    if (!r) throw httpError(404, "Rückmeldung nicht gefunden");
    if (!r.screenshot) return undefined;
    const bytes = await this.d.blobs.get(r.screenshot);
    return bytes ? { bytes, type: r.screenshot.endsWith(".png") ? "image/png" : "image/jpeg" } : undefined;
  }

  async remove(id: string): Promise<void> {
    const r = await this.d.sql.one<{ screenshot: string | null }>("delete from feedback where id = $1 returning screenshot", [id]);
    if (!r) throw httpError(404, "Rückmeldung nicht gefunden");
    if (r.screenshot) await this.d.blobs.removePrefix(r.screenshot);
  }

  async update(id: string, by: User, patch: { status?: FeedbackStatus | undefined; resolution?: string | null | undefined }): Promise<FeedbackItem> {
    const r = await this.d.sql.one<{ id: string }>(
      `update feedback set status = coalesce($2, status), resolution = case when $3::boolean then $4 else resolution end, handled_by = $5, updated_at = now()
       where id = $1 returning id`,
      [id, patch.status ?? null, patch.resolution !== undefined, patch.resolution ?? null, by.id]);
    if (!r) throw httpError(404, "Rückmeldung nicht gefunden");
    return this.get(id);
  }
}
