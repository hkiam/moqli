/**
 * Schriften für die Textengine: mitgelieferte freie Schriften (Inter, Roboto) und je Organisation
 * hochgeladene Schriften (TTF, OTF, WOFF). Der Browser lädt nur die Schnitte, die er zum Setzen braucht.
 *
 *   GET    /api/orgs/:orgId/fonts            Liste (Mitglieder)
 *   GET    /api/orgs/:orgId/fonts/:fontId    Schriftdatei (Mitglieder; mitgelieferte für alle)
 *   POST   /api/orgs/:orgId/fonts            hochladen (Admins), ersetzt gleichen Schnitt
 *   DELETE /api/orgs/:orgId/fonts/:fontId    entfernen (Admins)
 *   POST   /api/orgs/:orgId/fonts/google     Familie von Google Fonts holen (Admins, nur mit MOQLI_GOOGLE_FONTS=1)
 *   GET    /api/files/:id/fonts               genutzte und fehlende Schriften einer Datei (Lesen)
 */
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { readFont, styleName } from "@moqli/text";
import { httpError } from "../access.ts";
import { iso, parse, requireUser, type Services } from "../services.ts";
import { storedAllPages } from "../wholefileindex.ts";
import { fontReport, mergeUsedFonts, usedFonts, type GoogleFonts, type FontReport, type UsedFonts } from "../fontreport.ts";

export interface FontEntry { id: string; family: string; style: string; weight: number; italic: boolean; builtin: boolean; bytes: number; fileName?: string; createdAt?: string | null }

const require = createRequire(import.meta.url);
const WEIGHT_OF: Record<string, number> = { Thin: 100, ExtraLight: 200, Light: 300, Regular: 400, Medium: 500, SemiBold: 600, Bold: 700, ExtraBold: 800, Black: 900 };

/** Mitgelieferte Schriften aus den @expo-google-fonts-Paketen (OFL), z. B. Inter_600SemiBold_Italic.ttf */
export function builtinFonts(): (FontEntry & { path: string })[] {
  const out: (FontEntry & { path: string })[] = [];
  for (const [pkg, family] of [["@expo-google-fonts/inter", "Inter"], ["@expo-google-fonts/roboto", "Roboto"]] as const) {
    let dir: string;
    try { dir = dirname(require.resolve(`${pkg}/package.json`)); } catch { continue; }
    for (const sub of readdirSync(dir)) {
      const m = /^(\d00)([A-Za-z]+)(_Italic)?$/.exec(sub);
      if (!m) continue;
      const file = readdirSync(join(dir, sub)).find((f) => f.endsWith(".ttf"));
      if (!file) continue;
      const weight = WEIGHT_OF[m[2]!] ?? Number(m[1]);
      const italic = !!m[3];
      const path = join(dir, sub, file);
      out.push({ id: `${family.toLowerCase()}-${weight}${italic ? "-italic" : ""}`, family, style: styleName(weight, italic), weight, italic, builtin: true, bytes: 0, path });
    }
  }
  return out.sort((a, b) => a.family.localeCompare(b.family) || a.weight - b.weight || Number(a.italic) - Number(b.italic));
}

const orgParam = z.object({ orgId: z.uuid() });
const fileParam = z.object({ id: z.uuid() });

/**
 * Schriften im Live-Stand: seitenweise Seite für Seite (ohne Seiten-Docs zu laden, unveränderte Seiten je Version
 * gemerkt), sonst aus dem Live-Dokument.
 */
async function liveUsedFonts(s: Services, fileId: string): Promise<UsedFonts> {
  // ohne Änderungen seit der Version: aus dem gespeicherten Stand (öffnet keinen Live-Stand, Strang AE)
  if (!(await s.live.dirty(fileId))) {
    const st = await storedAllPages(s, fileId, "fonts", (_id, nodes) => usedFonts({ nodes })).catch(() => undefined);
    if (st && !(await s.live.dirty(fileId))) return mergeUsedFonts(st.pages);
  }
  const r = await s.live.mapPages(fileId, "fonts", (p) => usedFonts(p));
  if (r) return mergeUsedFonts([usedFonts(r.head), ...r.pages]);
  return usedFonts((await s.live.document(fileId)).doc);
}

/** Bericht für eine Datei; prüft fehlende Familien bei Google Fonts, wenn das Nachladen eingeschaltet ist */
export async function fileFontReport(s: Services, google: GoogleFonts | undefined, orgId: string, fileId: string): Promise<FontReport> {
  const [rows, used] = await Promise.all([
    s.db.query<{ family: string; weight: number; italic: boolean }>("select family, weight, italic from fonts where org_id = $1", [orgId]),
    liveUsedFonts(s, fileId),
  ]);
  const report = fontReport(used, [...rows.map((r) => ({ ...r, builtin: false })), ...builtinFonts()], { googleFonts: !!google });
  if (google) await Promise.all(report.families.filter((f) => f.status !== "available" && f.source !== "builtin").map(async (f) => { f.google = await google.has(f.family); }));
  return report;
}
const fontParam = z.object({ orgId: z.uuid(), fontId: z.string().regex(/^[a-z0-9-]{1,64}$/) });

export function fontRoutes(app: FastifyInstance, s: Services) {
  const builtin = builtinFonts();
  const cache = new Map<string, Uint8Array>();
  const key = (orgId: string, id: string) => `fonts/${orgId}/${id}`;
  const google = s.googleFonts;

  /** Schrift prüfen und ablegen; ersetzt denselben Schnitt derselben Familie */
  const store = async (orgId: string, userId: string, fileName: string, bytes: Uint8Array, as?: { family: string; weight: number; italic: boolean }): Promise<FontEntry> => {
    let info;
    try { info = readFont(bytes).info; } catch (e) { throw httpError(422, `${fileName}: keine lesbare Schrift – ${(e as Error).message}`); }
    if (as) info = { family: as.family, weight: as.weight, italic: as.italic, style: styleName(as.weight, as.italic) };
    const id = randomUUID();
    await s.blobs.put(key(orgId, id), bytes, "font/sfnt");
    const old = await s.db.query<{ id: string }>("delete from fonts where org_id = $1 and family = $2 and weight = $3 and italic = $4 returning id", [orgId, info.family, info.weight, info.italic]);
    for (const o of old) await s.blobs.removePrefix(key(orgId, o.id));
    await s.db.query("insert into fonts (id, org_id, family, style, weight, italic, file_name, bytes, created_by) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
      [id, orgId, info.family, info.style, info.weight, info.italic, fileName, bytes.byteLength, userId]);
    s.fonts.invalidate(orgId);
    return { id, ...info, builtin: false, bytes: bytes.byteLength, fileName };
  };

  app.get("/api/files/:id/fonts", async (req) => {
    const { id } = parse(fileParam, req.params);
    const { orgId } = await s.access.requireFile(req.principal, id, "read");
    return fileFontReport(s, google, orgId, id);
  });

  app.post("/api/orgs/:orgId/fonts/google", async (req, reply) => {
    const { orgId } = parse(orgParam, req.params);
    await s.access.requireOrg(req.principal, orgId, "admin");
    const user = requireUser(req);
    if (!google) throw httpError(403, "Google Fonts ist auf diesem Server nicht eingeschaltet (MOQLI_GOOGLE_FONTS=1)");
    const { family } = parse(z.object({ family: z.string().trim().min(1).max(80).regex(/^[\p{L}\p{N} ._-]+$/u, "Ungültiger Name") }), req.body);
    const faces = await google.download(family);
    const created: FontEntry[] = [];
    for (const f of faces) created.push(await store(orgId, user.id, `${f.family.replace(/\s+/g, "")}-${f.weight}${f.italic ? "-italic" : ""}.ttf (Google Fonts)`, f.bytes, f));
    await s.audit(req.principal, { orgId, action: "font.google", targetType: "font", targetId: created[0]?.id ?? family, data: { family, styles: created.map((c) => c.style) } });
    reply.status(201);
    return created;
  });

  app.get("/api/orgs/:orgId/fonts", async (req) => {
    const { orgId } = parse(orgParam, req.params);
    await s.access.requireOrg(req.principal, orgId, "member");
    const rows = await s.db.query<{ id: string; family: string; style: string; weight: number; italic: boolean; bytes: number; file_name: string; created_at: Date }>(
      "select id, family, style, weight, italic, bytes, file_name, created_at from fonts where org_id = $1 order by family, weight, italic", [orgId]);
    const uploaded: FontEntry[] = rows.map((r) => ({ id: r.id, family: r.family, style: r.style, weight: r.weight, italic: r.italic, builtin: false, bytes: r.bytes, fileName: r.file_name, createdAt: iso(r.created_at) }));
    return [...uploaded, ...builtin.map(({ path: _p, ...f }) => f)];
  });

  app.get("/api/orgs/:orgId/fonts/:fontId", async (req, reply) => {
    const { orgId, fontId } = parse(fontParam, req.params);
    const b = builtin.find((f) => f.id === fontId);
    let bytes: Uint8Array | undefined;
    if (b) {
      bytes = cache.get(b.id) ?? new Uint8Array(readFileSync(b.path));
      cache.set(b.id, bytes);
    } else {
      await s.access.requireOrg(req.principal, orgId, "member");
      const row = await s.db.one("select 1 from fonts where id = $1 and org_id = $2", [fontId, orgId]);
      if (!row) throw httpError(404, "Schrift nicht gefunden");
      bytes = await s.blobs.get(key(orgId, fontId));
      if (!bytes) throw httpError(404, "Schriftdatei fehlt");
    }
    return reply.type("font/sfnt").header("cache-control", b ? "public, max-age=86400" : "private, max-age=3600").send(Buffer.from(bytes));
  });

  app.post("/api/orgs/:orgId/fonts", async (req, reply) => {
    const { orgId } = parse(orgParam, req.params);
    await s.access.requireOrg(req.principal, orgId, "admin");
    const user = requireUser(req);
    const created: FontEntry[] = [];
    for await (const part of req.files()) {
      if (!/\.(ttf|otf|woff)$/i.test(part.filename)) throw httpError(415, `${part.filename}: nur TTF, OTF oder WOFF (WOFF2 bitte vorher umwandeln)`);
      const bytes = new Uint8Array(await part.toBuffer());
      const entry = await store(orgId, user.id, part.filename, bytes);
      created.push(entry);
      await s.audit(req.principal, { orgId, action: "font.uploaded", targetType: "font", targetId: entry.id, data: { family: entry.family, style: entry.style, file: part.filename } });
    }
    reply.status(201);
    return created;
  });

  app.delete("/api/orgs/:orgId/fonts/:fontId", async (req) => {
    const { orgId, fontId } = parse(fontParam, req.params);
    await s.access.requireOrg(req.principal, orgId, "admin");
    const r = await s.db.query<{ family: string; style: string }>("delete from fonts where id = $1 and org_id = $2 returning family, style", [fontId, orgId]);
    if (!r.length) throw httpError(404, "Schrift nicht gefunden");
    await s.blobs.removePrefix(key(orgId, fontId));
    s.fonts.invalidate(orgId);
    await s.audit(req.principal, { orgId, action: "font.deleted", targetType: "font", targetId: fontId, data: r[0] });
    return { ok: true };
  });
}
