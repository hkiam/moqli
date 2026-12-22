/**
 * Dateien, Inhalte, Freigabelinks, Live-Ereignisse und Kommentare.
 */
import { createHash, randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { checkDomain, linkExpiryDays, loadPolicy, membershipExpiry, type OrgPolicy } from "../policies.ts";
import { APP_ICON_FILES, buildComposeProject, buildReactNativeProject, buildSwiftUIProject, buildDocsPage, buildFigmaBundle, buildReactProject, findAppIcon, docComponents, docsAnchor, exportStyleDictionary, exportTokens, generateStories, importTokens } from "@moqli/io-code";
import { renderNodePng, renderNodesPng, tokenDocument } from "../queries.ts";
import { refreshThumbnail } from "../thumbnail.ts";
import { nativeProjectFiles } from "../nativeexport.ts";
import { loadLiveDocument } from "../livedocument.ts";
import { loadForNodes } from "../scopedread.ts";
import { colorBound } from "../bindingscope.ts";
import { buildCodeProject } from "../codeproject.ts";
import { strToU8, zipSync } from "fflate";
import { constants as zlibConstants, gunzipSync, gzipSync } from "node:zlib";
import { affectedFilter, buildChildIndex, changedVariableEntries, colorBindingChanges, assetExt, packGlyphs, unpackGlyphs, type MoqliDocument, isMotionMime, LOTTIE_MIME, lottieInfo, setTableEntries, sniffVideo, updateNodes } from "@moqli/model";
import { readFigArchive } from "@moqli/io-figma";
import { exportAllowed, httpError, roleAllows, type Role } from "../access.ts";
import { normalizeEmail, SHARE_COOKIE, toUser } from "../auth.ts";
import { exportMoqli, importMoqli, isMoqliFile } from "../moqli-file.ts";
import { uploadFormat } from "../documents.ts";
import { packageRequest, sendPackage } from "../pagepackage.ts";
import { sniffImage } from "../datafetch.ts";
import type { Sql } from "../db.ts";
import { baseUrl, idParam, iso, parse, requireUser, type Services } from "../services.ts";
import { ATTACHMENTS_SELECT, MAX_ATTACHMENTS, removeAttachmentBlobs, type CommentAttachment } from "./comments.ts";

interface CommentRow {
  id: string; file_id: string; thread_id: string | null; author_id: string | null; author_name: string | null; body: string;
  page_id: string | null; node_address: string | null; x: number | null; y: number | null; offset_x: number | null; offset_y: number | null;
  resolved_at: Date | null; resolved_by: string | null; created_at: Date; edited_at: Date | null; mentions: string[]; via: string | null; agent_id: string | null; agent_name: string | null;
  reactions: { emoji: string; user: string; name: string }[] | null;
  attachments: CommentAttachment[] | string | null;
}

/** Erlaubte Reaktionen (bewusst klein gehalten, damit die Leiste ruhig bleibt). */

const NATIVE_PLATFORMS = ["expo", "swiftui", "compose"] as const;
const NATIVE_BUILDERS = { expo: buildReactNativeProject, swiftui: buildSwiftUIProject, compose: buildComposeProject } satisfies Record<(typeof NATIVE_PLATFORMS)[number], unknown>;
export const REACTIONS = ["👍", "❤️", "🎉", "😄", "👀", "✅", "🤔", "🚀"];

const COMMENT_SELECT = `select c.*, u.name as author_name,
  coalesce((select array_agg(user_id) from comment_mentions m where m.comment_id = c.id), '{}') as mentions,
  (select json_agg(json_build_object('emoji', r.emoji, 'user', r.user_id, 'name', ru.name) order by r.created_at) from comment_reactions r join users ru on ru.id = r.user_id where r.comment_id = c.id) as reactions,
  ${ATTACHMENTS_SELECT}
  from comments c left join users u on u.id = c.author_id`;

const toComment = (r: CommentRow) => ({
  id: r.id, threadId: r.thread_id, author: r.author_id ? { id: r.author_id, name: r.author_name ?? "" } : null,
  body: r.body, pageId: r.page_id, nodeAddress: r.node_address, x: r.x, y: r.y, offsetX: r.offset_x ?? null, offsetY: r.offset_y ?? null,
  resolved: !!r.resolved_at, resolvedAt: iso(r.resolved_at), createdAt: iso(r.created_at), editedAt: iso(r.edited_at), mentions: r.mentions, via: r.via,
  agent: r.agent_name ? { id: r.agent_id, name: r.agent_name } : null,
  reactions: groupReactions(typeof r.reactions === "string" ? JSON.parse(r.reactions) : r.reactions ?? []),
  attachments: (typeof r.attachments === "string" ? JSON.parse(r.attachments) as CommentAttachment[] : r.attachments) ?? [],
});

function groupReactions(list: { emoji: string; user: string; name: string }[]) {
  const m = new Map<string, { emoji: string; users: { id: string; name: string }[] }>();
  for (const x of list) {
    const g = m.get(x.emoji) ?? { emoji: x.emoji, users: [] };
    g.users.push({ id: x.user, name: x.name });
    m.set(x.emoji, g);
  }
  return [...m.values()];
}

/** Kommentar als API-Objekt (auch für den Roundtrip-Dienst). */
export async function loadComment(sql: Sql, id: string) {
  const r = await sql.one<CommentRow>(`${COMMENT_SELECT} where c.id = $1`, [id]);
  return r && toComment(r);
}

const IMAGE_LIMIT = 10 * 1024 * 1024, LOTTIE_LIMIT = 10 * 1024 * 1024, MEDIA_LIMIT = 100 * 1024 * 1024;

/** Art eines Assets: Rasterbild, Video oder Lottie-JSON */
export function sniffAsset(b: Uint8Array): string {
  const v = sniffVideo(b);
  if (v) return v;
  let i = 0;
  while (i < b.length && i < 8 && (b[i] === 0x20 || b[i] === 0x0a || b[i] === 0x0d || b[i] === 0x09 || b[i] === 0xef || b[i] === 0xbb || b[i] === 0xbf)) i++;
  if (b[i] === 0x7b) return LOTTIE_MIME;
  return sniffImage(b);
}

/** Bild einer Datei senden (auch aus Datenquellen und eingebundenen Bibliotheken) – Zugriff vorher prüfen */
export async function sendAsset(s: Services, fileId: string, hash: string, reply: FastifyReply) {
  // Bilder aus dem .fig-Archiv ohne vollen Import (große Dateien brauchen dafür Sekunden und Gigabytes)
  const quick = await s.docs.archiveImage(fileId, hash);
  if (quick) return reply.header("content-type", sniffAsset(quick)).header("cache-control", "private, max-age=31536000, immutable").send(Buffer.from(quick));
  const d = await s.docs.load(fileId);
  let bytes = d.images.get(hash);
  // in Moqli hinzugekommen (Datenquellen), seit dem Laden der Datei
  // Videos und Lottie werden nicht im Speicher gehalten
  if (!bytes) { bytes = await s.files.readAsset(fileId, hash); if (bytes && !isMotionMime(sniffAsset(bytes))) d.images.set(hash, bytes); }
  // Bilder aus Bibliotheks-Kopien liegen in der Bibliothek
  if (!bytes) for (const lib of await s.libraries.enabledFor(fileId)) {
    try { bytes = (await s.docs.load(lib)).images.get(hash); } catch { /* Bibliothek gelöscht */ }
    if (bytes) break;
  }
  if (!bytes) throw httpError(404, "Bild nicht gefunden");
  reply.header("content-type", d.document.assets[hash]?.mime ?? sniffAsset(bytes)).header("cache-control", "private, max-age=31536000, immutable");
  return reply.send(Buffer.from(bytes));
}

/** Gespeicherte Version als Client-Dokument (gzip, ETag je Version) – Zugriff vorher prüfen */
export async function sendClientDocument(s: Services, fileId: string, req: FastifyRequest, reply: FastifyReply) {
  const meta = await s.files.get(fileId);
  const etag = `"doc-${fileId}-${meta?.version ?? 0}"`;
  reply.header("etag", etag).header("cache-control", "private, no-cache");
  if (req.headers["if-none-match"] === etag) return reply.status(304).send();
  let gz = await s.files.readClientDocument(fileId);
  if (!gz) throw httpError(500, "Dokument fehlt im Speicher");
  // Der Editor fragt mit ?packed=1 nach gepackten Glyphen (glyphpack.ts); alle anderen bekommen das bisherige Format
  const wantPacked = (req.query as { packed?: string } | undefined)?.packed === "1";
  // nur den Anfang entpacken: gepackte Dokumente beginnen mit "glyphRuns"
  const head = gunzipSync(gz.subarray(0, 256), { finishFlush: zlibConstants.Z_SYNC_FLUSH });
  const packed = head.subarray(0, PACKED_MARK.length).equals(PACKED_MARK);
  if (wantPacked && !packed) {
    // vor der Umstellung gespeichert: einmal packen und für die nächsten Abrufe so ablegen
    const doc = JSON.parse(gunzipSync(gz).toString("utf8")) as MoqliDocument;
    const out = packGlyphs(doc);
    if (out !== doc) {
      gz = gzipSync(JSON.stringify(out));
      await s.files.rewriteClientDocument(fileId, meta?.version ?? 0, gz);
    }
  } else if (!wantPacked && packed) {
    gz = gzipSync(JSON.stringify(unpackGlyphs(JSON.parse(gunzipSync(gz).toString("utf8")) as MoqliDocument)));
  }
  reply.header("vary", "Origin").header("content-type", "application/json").header("content-encoding", "gzip");
  return reply.send(Buffer.from(gz));
}
const PACKED_MARK = Buffer.from('{"glyphRuns":');

const GRANT_ROLE = z.enum(["viewer", "commenter", "developer", "editor"]);
const ACTION_OF = { viewer: "read", commenter: "comment", developer: "inspect", editor: "write" } as const;
const ROLE_TEXT: Record<z.infer<typeof GRANT_ROLE>, string> = { viewer: "ansehen", commenter: "ansehen und kommentieren", developer: "ansehen, kommentieren und im Dev Mode prüfen", editor: "bearbeiten" };
/** Freigaben gehen höchstens bis zur eigenen Rolle; Admins vergeben auf Dateien bis „Bearbeiten“ */
const capOf = (role: Role): Role => (roleAllows(role, "manage") ? "editor" : role);

export function fileRoutes(app: FastifyInstance, s: Services) {
  // ---- Dateien ----

  /** Alle lesbaren Dateien, optional eines Projekts; `favorite` je Person, ?favorites=1 nur Favoriten (Welle 11.2), `library` (11.3) */
  app.get<{ Querystring: { projectId?: string; favorites?: string } }>("/api/files", async (req) => {
    const user = requireUser(req);
    const all = await s.queryContext(req.principal).visibleFiles();
    const stars = new Set((await s.db.query<{ file_id: string }>("select file_id from file_favorites where user_id = $1", [user.id])).map((r) => r.file_id));
    const list = all.filter((f) => (!req.query.projectId || f.projectId === req.query.projectId) && (req.query.favorites !== "1" || stars.has(f.id)));
    // veröffentlichte Bibliotheken (Filter „Typ“ im Dateibrowser, Welle 11.3)
    const libs = list.length ? new Set((await s.db.query<{ file_id: string }>("select file_id from libraries where file_id = any($1::uuid[])", [list.map((f) => f.id)])).map((r) => r.file_id)) : new Set<string>();
    // eigene Vorlagen (Welle 11.4)
    const tpl = list.length ? new Map((await s.db.query<{ file_id: string; scope: string }>("select file_id, scope from file_templates where file_id = any($1::uuid[])", [list.map((f) => f.id)])).map((r) => [r.file_id, r.scope])) : new Map<string, string>();
    return list.map((f) => ({ ...f, favorite: stars.has(f.id), ...(libs.has(f.id) ? { library: true } : {}), ...(tpl.has(f.id) ? { template: tpl.get(f.id) } : {}) }));
  });

  /** Neue, leere Datei im Projekt */
  app.post("/api/projects/:id/files/new", async (req, reply) => {
    const { id: projectId } = parse(idParam, req.params);
    const { name } = parse(z.object({ name: z.string().trim().min(1).max(200).default("Unbenannt") }), req.body ?? {});
    await s.access.requireProject(req.principal, projectId, "write");
    const user = requireUser(req);
    const project = await s.db.one<{ org_id: string }>("select org_id from projects where id = $1", [projectId]);
    const f = await s.docs.createBlank(projectId, user.id, name);
    await s.audit(req.principal, { orgId: project?.org_id, action: "file.created", targetType: "file", targetId: f.id, data: { name: f.name } });
    reply.status(201);
    return f;
  });

  app.post("/api/projects/:id/files", async (req, reply) => {
    const { id: projectId } = parse(idParam, req.params);
    await s.access.requireProject(req.principal, projectId, "write");
    const user = requireUser(req);
    const project = await s.db.one<{ org_id: string }>("select org_id from projects where id = $1", [projectId]);
    const created = [];
    for await (const part of req.files()) {
      if (!/\.(fig|moqli|sketch|penpot)$/i.test(part.filename)) throw httpError(415, `${part.filename}: nur .fig-, .sketch-, .penpot- und .moqli-Dateien werden unterstützt`);
      const bytes = await part.toBuffer();
      const format = uploadFormat(part.filename, bytes);
      if (!format) throw httpError(422, `${part.filename}: Dateiformat nicht erkannt`);
      try {
        created.push(isMoqliFile(bytes)
          ? await importMoqli(s.db, s.files, projectId, user.id, bytes)
          : format === "sketch" || format === "penpot"
            ? await s.docs.importForeign(projectId, user.id, part.filename, bytes, format, (families) => s.fonts.importLayouter(project!.org_id, families))
            : await s.docs.importFig(projectId, user.id, part.filename, bytes));
      } catch (e) {
        throw httpError(422, `${part.filename}: Import fehlgeschlagen – ${(e as Error).message}`);
      }
    }
    for (const f of created) await s.audit(req.principal, { orgId: project?.org_id, action: "file.imported", targetType: "file", targetId: f.id, data: { name: f.name, bytes: f.source.bytes } });
    for (const f of created) s.live.prepareLater(f.id); // große Dateien im Hintergrund aufteilen (Strang AE)
    reply.status(201);
    return created;
  });

  /** Datei als .moqli (mit Kommentaren) zum Weitergeben an eine andere Moqli-Instanz. */
  app.get("/api/files/:id/export", async (req, reply) => {
    const { id } = parse(idParam, req.params);
    const { orgId } = await s.access.requireFile(req.principal, id, "write");
    const out = await exportMoqli(s.db, s.files, id);
    await s.audit(req.principal, { orgId, action: "file.exported", targetType: "file", targetId: id, data: { name: out.name } });
    return reply.type("application/zip").header("content-disposition", `attachment; filename*=UTF-8''${encodeURIComponent(out.name)}`).send(Buffer.from(out.bytes));
  });

  /**
   * Design-Tokens: ?format=css|tailwind|json|style-dictionary (Standard css); Warnungen in X-Moqli-Warnings (Anzahl).
   * style-dictionary liefert ein ZIP-Paket (Tokens je Collection und Mode, config.mjs, package.json).
   * ?breakpoints=media|container: Collections mit Breakpoints als Media bzw. Container Queries.
   */
  app.get<{ Querystring: { format?: string; breakpoints?: string } }>("/api/files/:id/tokens", async (req, reply) => {
    const { id } = parse(idParam, req.params);
    const { role } = await s.access.requireFile(req.principal, id, "read");
    const format = parse(z.enum(["css", "tailwind", "json", "style-dictionary"]), req.query.format ?? "css");
    const meta = (await s.files.get(id))!;
    if (!exportAllowed(role, meta.viewerExport)) throw httpError(403, "Export ist für diese Datei gesperrt.");
    if (format === "style-dictionary") {
      // große Dateien: nur Kopf und Ebenen mit Sichtbarkeitsvariable, Seite für Seite (Strang AK)
      const sd = exportStyleDictionary((await tokenDocument({ ...s, loadDoc: loadLive }, id)).document, meta.name);
      const base = meta.name.replace(/[\\/:*?"<>|]+/g, "-");
      const zip = zipSync(Object.fromEntries(Object.entries(sd.files).map(([p, t]) => [`${base}-tokens/${p}`, strToU8(t)])), { level: 6 });
      return reply.type("application/zip").header("x-moqli-token-count", String(sd.count)).header("x-moqli-warnings", String(sd.warnings.length))
        .header("content-disposition", `attachment; filename*=UTF-8''${encodeURIComponent(`${base}-style-dictionary.zip`)}`).send(Buffer.from(zip));
    }
    const r = exportTokens((await tokenDocument({ ...s, loadDoc: loadLive }, id)).document, format, { breakpoints: parse(z.enum(["media", "container"]), req.query.breakpoints ?? "media") });
    const name = `${meta.name.replace(/[\\/:*?"<>|]+/g, "-")}.${r.ext}`;
    return reply.type(`${r.mime}; charset=utf-8`).header("x-moqli-token-count", String(r.count)).header("x-moqli-warnings", String(r.warnings.length))
      .header("content-disposition", `attachment; filename*=UTF-8''${encodeURIComponent(name)}`).send(r.text);
  });

  const loadLive = (id: string) => loadLiveDocument(s.docs, s.live, id);

  /** Bild einer Ebene im Live-Stand (Doku-Seite): ?node=&scale= */
  app.get<{ Querystring: { node?: string; scale?: string } }>("/api/files/:id/render.png", async (req, reply) => {
    const { id } = parse(idParam, req.params);
    const q = parse(z.object({ node: z.string().min(1).max(200), scale: z.coerce.number().min(0.1).max(4).default(1) }), req.query);
    await s.access.requireFile(req.principal, id, "read");
    // große Dateien: nur die Seite der Ebene samt Hülle (Strang AK, wie `get_screenshot`)
    const r = await renderNodePng(await loadForNodes(s, id, [q.node]), q.node, q.scale, 1600);
    return reply.header("content-type", "image/png").header("cache-control", "private, max-age=60").send(Buffer.from(r.png));
  });

  /**
   * Doku-Seite der Datei (Bibliothek): Komponenten mit Bild, Varianten, Eigenschaften, Code-Nutzung und Tokens.
   * ?format=zip liefert ein statisches Paket (index.html, Bilder, Storybook-Stories der verbundenen Komponenten).
   */
  app.get<{ Querystring: { format?: string } }>("/api/files/:id/docs", async (req, reply) => {
    const { id } = parse(idParam, req.params);
    await s.access.requireFile(req.principal, id, "read");
    const format = parse(z.enum(["html", "zip"]), req.query.format ?? "html");
    const meta = (await s.files.get(id))!;
    const loaded = await loadLive(id);
    const codeLinks = Object.fromEntries((await s.roundtrip.devItems(meta)).filter((i) => i.code?.component).map((i) => [i.nodeId, i.code!]));
    const footer = `Version ${meta.version} · ${new Date().toLocaleDateString("de-DE")}`;
    if (format === "html") {
      const { html } = buildDocsPage(loaded.document, { title: meta.name, codeLinks, footer, image: (n) => `/api/files/${id}/render.png?node=${encodeURIComponent(n)}&scale=2` });
      return reply.type("text/html; charset=utf-8").header("cache-control", "no-store").send(html);
    }
    const comps = docComponents(loaded.document, codeLinks).slice(0, 1500);
    const images = await renderNodesPng(loaded, comps.map((c) => c.node.id), 2, 1200);
    const base = meta.name.replace(/[\\/:*?"<>|]+/g, "-");
    const files: Record<string, Uint8Array> = {};
    for (const [nid, png] of images) files[`${base}-doku/bilder/${docsAnchor(nid)}.png`] = png;
    const { html } = buildDocsPage(loaded.document, { title: meta.name, codeLinks, footer, image: (n) => (images.has(n) ? `bilder/${docsAnchor(n)}.png` : undefined) });
    files[`${base}-doku/index.html`] = strToU8(html);
    for (const c of comps) { const st = generateStories(loaded.document, c, meta.name); if (st) files[`${base}-doku/stories/${st.path}`] = strToU8(st.text); }
    const zip = zipSync(files, { level: 6 });
    return reply.type("application/zip").header("content-disposition", `attachment; filename*=UTF-8''${encodeURIComponent(`${base}-doku.zip`)}`).send(Buffer.from(zip));
  });

  /**
   * Prototyp-Seite als React-Projekt (Vite, TypeScript, CSS-Module) im ZIP: ?page=<Seiten-ID>, ?start=<Frame-ID>.
   * Bildschirme = oberste Frames der Seite, Interaktionen als Daten mit kleiner Laufzeit, Bilder in public/assets.
   */
  /** Paket für das Figma-Plugin („Aus Moqli importieren“): Live-Stand mit Bildern, Variablen und Stilen */
  app.get<{ Querystring: { page?: string } }>("/api/files/:id/export/figma", async (req, reply) => {
    const { id } = parse(idParam, req.params);
    await s.access.requireFile(req.principal, id, "inspect");
    const q = parse(z.object({ page: z.string().min(1).max(200).optional() }), req.query);
    const meta = (await s.files.get(id))!;
    const loaded = await loadLive(id);
    const doc = loaded.document;
    if (q.page && doc.nodes[q.page]?.type !== "page") throw httpError(404, "Seite nicht gefunden");
    const images = new Map(loaded.images);
    for (const h of Object.keys(doc.assets)) if (!images.has(h) && !isMotionMime(doc.assets[h]?.mime)) { const b = await s.files.readAsset(id, h); if (b) images.set(h, b); }
    const bundle = buildFigmaBundle({ ...doc, name: meta.name }, images, q.page ? { pageIds: [q.page] } : {});
    const name = `${meta.name.replace(/[\\/:*?"<>|]+/g, "_")}.moqli-figma.json`;
    return reply.type("application/json").header("x-moqli-warnings", String(bundle.warnings.length))
      .header("content-disposition", `attachment; filename*=UTF-8''${encodeURIComponent(name)}`).send(JSON.stringify(bundle));
  });

  // Native Apps: Expo (React Native), SwiftUI (iOS/iPadOS), Jetpack Compose (Android)
  app.get<{ Querystring: { page?: string; start?: string; format?: string; platform?: string } }>("/api/files/:id/export/native", async (req, reply) => {
    const { id } = parse(idParam, req.params);
    await s.access.requireFile(req.principal, id, "inspect");
    const q = parse(z.object({ page: z.string().min(1).max(200), start: z.string().max(200).optional(), platform: z.enum(NATIVE_PLATFORMS), format: z.enum(["zip", "json"]).default("zip") }), req.query);
    const meta = (await s.files.get(id))!;
    const loaded = await loadLive(id);
    const doc = loaded.document;
    const extOf = assetExt;
    let project;
    try {
      project = NATIVE_BUILDERS[q.platform](doc, { pageId: q.page, ...(q.start ? { start: q.start } : {}), name: meta.name, imageExt: (h) => extOf(doc.assets[h]?.mime), icon: !!findAppIcon(doc) });
    } catch (e) { throw httpError(400, (e as Error).message); }
    const bytes = await nativeProjectFiles(loaded, project, async (hash) => loaded.images.get(hash) ?? await s.files.readAsset(id, hash));
    if (q.format === "json") {
      return { base: project.base, screens: project.screens, warnings: project.warnings, files: project.files, binary: Object.keys(bytes).filter((p) => !(p in project.files)) };
    }
    const files: Record<string, Uint8Array> = {};
    for (const [p, b] of Object.entries(bytes)) files[`${project.base}/${p}`] = b;
    const zip = zipSync(files, { level: 6 });
    return reply.type("application/zip").header("x-moqli-screens", String(project.screens.length)).header("x-moqli-warnings", String(project.warnings.length))
      .header("content-disposition", `attachment; filename*=UTF-8''${encodeURIComponent(`${project.base}-${q.platform}.zip`)}`).send(Buffer.from(zip));
  });

  /** Seite als Projekt eines Code-Ziels (z. B. Fluent UI 2 als PWA): ZIP oder ?format=json; Optionen des Ziels als Parameter */
  app.get<{ Params: { id: string; target: string }; Querystring: Record<string, string> }>("/api/files/:id/export/code/:target", async (req, reply) => {
    const { id } = parse(idParam, { id: req.params.id });
    const target = parse(z.string().regex(/^[a-z0-9][a-z0-9._-]{1,63}$/), req.params.target);
    const { orgId } = await s.access.requireFile(req.principal, id, "inspect");
    const q = parse(z.object({ page: z.string().min(1).max(200), start: z.string().max(200).optional(), format: z.enum(["zip", "json"]).default("zip") }).passthrough(), req.query);
    const meta = (await s.files.get(id))!;
    const doc = (await loadLive(id)).document;
    const options = Object.fromEntries(Object.entries(req.query).filter(([k, v]) => !["page", "start", "format"].includes(k) && typeof v === "string" && v.length <= 100));
    const p = await buildCodeProject(s, orgId, meta, doc, { target, pageId: q.page, start: q.start, options });
    if (q.format === "json") return { base: p.base, files: p.files, warnings: p.warnings };
    const zip = zipSync(Object.fromEntries(Object.entries(p.files).map(([f, t]) => [`${p.base}/${f}`, strToU8(t)])), { level: 6 });
    return reply.type("application/zip").header("x-moqli-warnings", String(p.warnings.length))
      .header("content-disposition", `attachment; filename*=UTF-8''${encodeURIComponent(`${p.base}-${target}.zip`)}`).send(Buffer.from(zip));
  });

  app.get<{ Querystring: { page?: string; start?: string; format?: string } }>("/api/files/:id/export/react", async (req, reply) => {
    const { id } = parse(idParam, req.params);
    const { orgId } = await s.access.requireFile(req.principal, id, "inspect");
    const q = parse(z.object({ page: z.string().min(1).max(200), start: z.string().max(200).optional(), format: z.enum(["zip", "json"]).default("zip") }), req.query);
    const fonts = await s.fonts.files(orgId);
    const meta = (await s.files.get(id))!;
    const loaded = await loadLive(id);
    const doc = loaded.document;
    const extOf = assetExt;
    const bytesOf = async (hash: string) => loaded.images.get(hash) ?? await s.files.readAsset(id, hash);
    // App-Icon (Rahmen „App-Icon“): als PNG in den Größen für Manifest und Home-Bildschirm
    const iconNode = findAppIcon(doc);
    const icons: { path: string; bytes: Uint8Array }[] = [];
    if (iconNode) for (const f of APP_ICON_FILES) {
      try { icons.push({ path: f.path, bytes: (await renderNodePng(loaded, iconNode.id, f.size / Math.max(iconNode.size.x, iconNode.size.y, 1), f.size)).png }); } catch { /* ohne Icon */ }
    }
    let project;
    try {
      project = buildReactProject(doc, { pageId: q.page, ...(q.start ? { start: q.start } : {}), name: `${meta.name} – ${doc.nodes[q.page]?.name ?? ""}`, imageExt: (h) => extOf(doc.assets[h]?.mime), fonts, source: { server: baseUrl(s, req), fileId: id }, appIconPng: icons.length === APP_ICON_FILES.length });
    } catch (e) { throw httpError(400, (e as Error).message); }
    // für npm run moqli:sync im Projekt: Textdateien, Liste der erzeugten Dateien, Bilder und Schriften als Adressen
    if (q.format === "json") return {
      files: project.files, generated: project.generated, warnings: project.warnings,
      assets: Object.entries(project.assets).map(([hash, path]) => ({ path, url: `/api/files/${id}/assets/${hash}` })),
      fonts: Object.entries(project.fontFiles).map(([fontId, path]) => ({ path, url: `/api/orgs/${orgId}/fonts/${fontId}` })),
      binary: icons.map((i) => ({ path: i.path, base64: Buffer.from(i.bytes).toString("base64") })),
    };
    const base = (project.files["package.json"]!.match(/"name": "([^"]+)"/)?.[1]) ?? "prototyp";
    const files: Record<string, Uint8Array> = {};
    for (const [p, text] of Object.entries(project.files)) files[`${base}/${p}`] = strToU8(text);
    for (const [hash, p] of Object.entries(project.assets)) {
      const b = await bytesOf(hash);
      if (b) files[`${base}/${p}`] = b;
    }
    for (const i of icons) files[`${base}/${i.path}`] = i.bytes;
    for (const [fontId, p] of Object.entries(project.fontFiles)) {
      const b = await s.fonts.bytes(orgId, fontId);
      if (b) files[`${base}/${p}`] = b;
    }
    const zip = zipSync(files, { level: 6 });
    return reply.type("application/zip").header("x-moqli-screens", String(project.screens.length)).header("x-moqli-warnings", String(project.warnings.length))
      .header("content-disposition", `attachment; filename*=UTF-8''${encodeURIComponent(`${base}.zip`)}`).send(Buffer.from(zip));
  });

  /**
   * Design-Tokens (DTCG-JSON, Tokens Studio) in den Live-Stand übernehmen – z. B. aus einer CI nach Änderungen im
   * Repo. ?mode= (Mode-Name, wird angelegt), ?collection= (für Tokens ohne eigene Angabe), ?dryRun=1 nur prüfen.
   * Vorhandene Variablen gleichen Namens werden aktualisiert, an geänderte Variablen gebundene Farben ziehen nach;
   * gelöscht wird nichts.
   */
  app.post<{ Querystring: { mode?: string; collection?: string; dryRun?: string } }>("/api/files/:id/tokens", async (req) => {
    const { id } = parse(idParam, req.params);
    const { orgId } = await s.access.requireFile(req.principal, id, "write");
    const q = parse(z.object({ mode: z.string().trim().min(1).max(100).optional(), collection: z.string().trim().min(1).max(100).optional(), dryRun: z.enum(["1", "true", "0", "false"]).optional() }), req.query);
    if (!req.body || typeof req.body !== "object") throw httpError(400, "Erwartet: Token-JSON im Body");
    const dry = q.dryRun === "1" || q.dryRun === "true";
    // seitenweise: planen gegen das ganze Dokument, schreiben nur Kopf und die Seiten nachgezogener Farben (docs/19 Phase 4)
    const result = await s.live.changeScoped(req.principal, id, (doc) => {
      const r = importTokens(doc, req.body, { newId: () => randomUUID().slice(0, 13), ...(q.mode ? { mode: q.mode } : {}), ...(q.collection ? { collection: q.collection } : {}) });
      const write = !dry && (r.created || r.updated);
      // nur Bindungen an tatsächlich geänderte Variablen nachziehen (Strang Y)
      const after = { ...doc, variables: { ...doc.variables, ...r.variables }, variableCollections: { ...doc.variableCollections, ...r.collections } };
      const changes = write ? colorBindingChanges(after, affectedFilter(after, changedVariableEntries(doc, after, { variables: Object.keys(r.variables), collections: Object.keys(r.collections) }))) : {};
      const out = { created: r.created, updated: r.updated, skipped: r.skipped, collections: Object.keys(r.collections).filter((c) => !doc.variableCollections[c]).length, warnings: r.warnings, dryRun: dry };
      return { state: { r, write, changes, out }, nodes: Object.keys(changes) };
    }, (ydoc, _doc, { r, write, changes, out }) => {
      if (write) {
        ydoc.transact(() => {
          if (Object.keys(r.collections).length) setTableEntries(ydoc, "variableCollections", r.collections, "server");
          setTableEntries(ydoc, "variables", r.variables, "server");
          if (Object.keys(changes).length) updateNodes(ydoc, changes, "server");
        }, "server");
      }
      return out;
    }, { read: { keep: colorBound } });
    if (!dry && (result.created || result.updated)) await s.audit(req.principal, { orgId, action: "file.tokens_imported", targetType: "file", targetId: id, data: { created: result.created, updated: result.updated } });
    return result;
  });

  app.get("/api/files/:id/tokens/warnings", async (req) => {
    const { id } = parse(idParam, req.params);
    await s.access.requireFile(req.principal, id, "read");
    // nur Kopf (Variablen, Stile) und Ebenen mit Sichtbarkeitsvariable – seitenweise ohne Seiten-Docs zu laden
    const r = exportTokens(await s.live.filteredDocument(id, (n) => !!n.visibleVariable, "visible-variable"), "css");
    return { count: r.count, warnings: r.warnings };
  });

  app.get("/api/files/:id", async (req) => {
    const { id } = parse(idParam, req.params);
    const { role, projectId, orgId, protectedMain, baseRole } = await s.access.requireFile(req.principal, id, "read");
    const meta = await s.files.get(id);
    // wer bearbeiten darf, findet große Dateien beim Klick auf „Bearbeiten“ meist schon aufgeteilt vor (Strang AE)
    if (roleAllows(role, "write")) s.live.prepareLater(id);
    // geschützter Hauptstand: Bearbeitende arbeiten in Branches
    const guard = protectedMain ? { protectedMain: true, canBranch: roleAllows(baseRole, "write") } : {};
    // Projektname nur für Personen mit Projektzugang (nicht über Freigabelink)
    const project = req.principal.user && (await s.access.projectRole(req.principal.user, projectId))
      ? await s.db.one<{ id: string; name: string }>("select id, name from projects where id = $1", [projectId]) : null;
    // Live-Stand mit Änderungen, die noch keine Version sind (die Ansicht zeigt sonst die letzte Version)
    const live = await s.db.one<{ changed: boolean }>("select changed from live_docs where file_id = $1", [id]);
    // offene Zugriffsanfragen für alle, die Freigaben verwalten können (Hinweis am Teilen-Knopf)
    const requests = req.principal.user && roleAllows(role, "write")
      ? (await s.db.one<{ n: number }>("select count(*)::int as n from access_requests where file_id = $1 and status = 'open'", [id]))?.n ?? 0 : 0;
    return { ...meta, role, orgId, project, liveChanged: !!live?.changed, canExport: exportAllowed(role, meta?.viewerExport ?? true), ...guard, ...(requests ? { accessRequests: requests } : {}) };
  });

  app.patch("/api/files/:id", async (req) => {
    const { id } = parse(idParam, req.params);
    const { orgId } = await s.access.requireFile(req.principal, id, "write");
    const { protected: prot, cover, ...b } = parse(z.object({
      name: z.string().trim().min(1).max(200).optional(), projectId: z.uuid().optional(), viewerExport: z.boolean().optional(), restricted: z.boolean().optional(), protected: z.boolean().optional(),
      // allgemeiner Zugriff „Organisation“ (Welle 13.4); gesetzt hebt er „nur eingeladene“ auf, „nur eingeladene“ löscht ihn
      orgRole: GRANT_ROLE.nullable().optional(),
      cover: z.object({ pageId: z.string().min(1).max(200), nodeId: z.string().min(1).max(200).optional() }).nullable().optional(),
    }), req.body);
    if (cover !== undefined) {
      if (cover) {
        // große Dateien: Seitenpaket der Seite bzw. Ebene (alle Seitenknoten flach) statt des ganzen Dokuments
        const d = await loadForNodes(s, id, [cover.pageId, ...(cover.nodeId ? [cover.nodeId] : [])]);
        const page = d.document.nodes[cover.pageId];
        if (page?.type !== "page") throw httpError(400, "Seite nicht gefunden");
        if (cover.nodeId && !d.document.nodes[cover.nodeId]) throw httpError(400, "Ebene nicht gefunden");
      }
      await s.files.setCover(id, cover);
    }
    if (prot !== undefined) await s.trash.protectFile(req.principal, id, prot);
    if (b.projectId) {
      const cur = await s.files.get(id);
      if (cur?.protected && prot !== false && cur.projectId !== b.projectId) throw httpError(409, `„${cur.name}“ ist geschützt und kann nicht in ein anderes Projekt verschoben werden.`);
    }
    if (b.orgRole !== undefined) {
      const sh = await sharingRole(req, id);
      if (!sh.allowed) throw httpError(403, "Keine Berechtigung, den Zugriff auf diese Datei zu ändern.");
      if (b.orgRole) { checkCap(sh.role, b.orgRole); b.restricted = false; }
    }
    if (b.restricted) b.orgRole = null;
    if (b.restricted !== undefined) {
      const sh = await sharingRole(req, id);
      if (!sh.allowed) throw httpError(403, "Keine Berechtigung, den Zugriff auf diese Datei zu ändern.");
      // wer einschränkt, behält den eigenen Zugriff (außer Admins, die ohnehin bleiben)
      if (b.restricted && req.principal.user && !roleAllows(sh.role, "manage")) {
        await s.db.query(`insert into file_grants (file_id, subject_type, subject_id, role, created_by) values ($1, 'user', $2, $3, $2)
          on conflict (file_id, subject_type, subject_id) do update set role = case when file_grants.role = 'editor' then file_grants.role else excluded.role end`, [id, req.principal.user.id, capOf(sh.role)]);
      }
    }
    if (b.projectId) {
      await s.access.requireProject(req.principal, b.projectId, "write");
      const target = await s.db.one<{ org_id: string }>("select org_id from projects where id = $1", [b.projectId]);
      if (target?.org_id !== orgId) throw httpError(400, "Dateien können nur innerhalb der Organisation verschoben werden.");
    }
    const meta = await s.files.update(id, b);
    s.docs.evict(id);
    await s.audit(req.principal, { orgId, action: "file.updated", targetType: "file", targetId: id, data: b });
    return meta;
  });

  // Löschen = in den Papierkorb; ?inUse=1 bestätigt das Löschen einer verwendeten Bibliothek
  app.delete("/api/files/:id", async (req) => {
    const { id } = parse(idParam, req.params);
    return s.trash.trashFile(req.principal, id, { inUse: (req.query as { inUse?: string }).inUse === "1" });
  });

  app.post("/api/files/:id/restore", async (req) => {
    const { id } = parse(idParam, req.params);
    return s.trash.restoreFile(req.principal, id);
  });

  // endgültig löschen (nur aus dem Papierkorb)
  app.delete("/api/files/:id/purge", async (req, reply) => {
    const { id } = parse(idParam, req.params);
    await s.trash.purgeFile(req.principal, id);
    reply.status(204);
  });

  // Importbericht (Figma, Sketch, Penpot): nur mit Leserecht; Dateien ohne Import liefern `{}`
  app.get("/api/files/:id/report", async (req) => {
    const { id } = parse(idParam, req.params);
    await s.access.requireFile(req.principal, id, "read");
    return (await s.files.readReport(id)) ?? {};
  });

  app.get("/api/files/:id/document", async (req, reply) => {
    const { id } = parse(idParam, req.params);
    await s.access.requireFile(req.principal, id, "read");
    return sendClientDocument(s, id, req, reply);
  });

  // Seitenpaket (ADR 0006, docs/19 Phase 2.3): Kopf plus Seiten samt Abhängigkeitshülle; ohne `pages` nur der Kopf
  app.get("/api/files/:id/package", async (req, reply) => {
    const { id } = parse(idParam, req.params);
    const q = parse(z.object({ pages: z.string().max(200_000).optional(), packed: z.string().optional() }), req.query ?? {});
    await s.access.requireFile(req.principal, id, "read");
    return sendPackage(s, id, packageRequest(q.pages?.split(",").map((x) => x.trim()), [], q.packed === "1"), req, reply);
  });

  // dasselbe mit nachzuladenden Teilbäumen (`nodes`: Variantensets, Link- und Prototyp-Ziele)
  app.post("/api/files/:id/package", async (req, reply) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({
      pages: z.array(z.string().max(200)).optional(), nodes: z.array(z.string().max(200)).optional(), packed: z.boolean().optional(),
    }), req.body ?? {});
    await s.access.requireFile(req.principal, id, "read");
    return sendPackage(s, id, packageRequest(b.pages, b.nodes, !!b.packed), req, reply);
  });

  app.get<{ Params: { id: string; hash: string } }>("/api/files/:id/assets/:hash", async (req, reply) => {
    await s.access.requireFile(req.principal, req.params.id, "read");
    return sendAsset(s, req.params.id, req.params.hash, reply);
  });

  // Bild, Video oder Lottie hochladen (Ziehen, Einfügen, Bildfüllung): Bytes ablegen und im Dokument als Asset eintragen
  app.register(async (scope) => {
    // Lottie kommt als JSON: hier als Bytes annehmen (nur in diesem Bereich)
    scope.removeContentTypeParser("application/json");
    scope.addContentTypeParser(/^(image\/.+|video\/.+|application\/json|application\/octet-stream)$/, { parseAs: "buffer", bodyLimit: MEDIA_LIMIT }, (_req, body, done) => done(null, body));
    scope.post("/api/files/:id/assets", { bodyLimit: MEDIA_LIMIT }, async (req) => {
      const { id } = parse(idParam, req.params);
      await s.access.requireFile(req.principal, id, "write");
      const bytes = new Uint8Array(req.body as Buffer);
      if (!bytes.length) throw httpError(400, "Keine Datei");
      const mime = sniffAsset(bytes);
      if (mime === LOTTIE_MIME) {
        if (bytes.length > LOTTIE_LIMIT) throw httpError(413, `Lottie-Datei zu groß (höchstens ${LOTTIE_LIMIT / 1024 / 1024} MB)`);
        const { error } = lottieInfo(new TextDecoder().decode(bytes));
        if (error) throw httpError(415, error);
      } else if (mime.startsWith("video/")) {
        // Videos dürfen größer sein
      } else if (!["image/png", "image/jpeg", "image/gif", "image/webp"].includes(mime)) {
        throw httpError(415, "Kein unterstütztes Format (PNG, JPEG, GIF, WebP, MP4, WebM oder Lottie-JSON)");
      } else if (bytes.length > IMAGE_LIMIT) throw httpError(413, `Bild zu groß (höchstens ${IMAGE_LIMIT / 1024 / 1024} MB)`);
      const hash = createHash("sha1").update(bytes).digest("hex");
      // gleiche Datei, gleicher Hash: erneutes Ablegen schadet nicht
      await s.files.writeAsset(id, hash, bytes, mime);
      // nur die Tabelle „assets“: seitenweise genügt der Kopf (keine Gesamtsicht für ein Bild)
      await s.live.changeScoped(req.principal, id, () => ({ state: null, nodes: [] }), (ydoc) => { setTableEntries(ydoc, "assets", { [hash]: { hash, mime, bytes: bytes.length } }, "server"); }, { read: "head" });
      return { hash, mime, bytes: bytes.length };
    });
  });

  // Vorschaubild: beim Import gespeichert, sonst aus dem Archiv, sonst erste Seite rendern (und merken)
  app.get("/api/files/:id/thumbnail.png", async (req, reply) => {
    const { id } = parse(idParam, req.params);
    await s.access.requireFile(req.principal, id, "read");
    let png = await s.files.readThumbnail(id);
    let stale = false;
    if (png) {
      // nach dem Speichern: bisheriges Bild sofort zeigen, neues im Hintergrund rendern (große Dateien blockierten sonst)
      const rev = await s.files.readThumbnailRev(id);
      if (rev !== undefined && rev !== String((await s.files.get(id))?.version)) {
        stale = true;
        refreshThumbnail(s, id).catch((e: unknown) => req.log.warn({ err: e, fileId: id }, "Vorschaubild nicht erneuert"));
      }
    } else {
      // In Moqli bearbeitet: das Vorschaubild der .fig ist veraltet
      if (!(await s.files.hasDocument(id))) png = readFigArchive(await s.files.readSource(id)).thumbnail;
      if (png) await s.files.writeThumbnail(id, png);
      // gewählter Frame, sonst gewählte Seite, sonst erste Seite mit Inhalt – nur dieses Seitenpaket wird geladen
      else png = await refreshThumbnail(s, id);
    }
    // veraltetes Bild nicht zwischenspeichern, damit der nächste Abruf das erneuerte holt
    reply.header("content-type", "image/png").header("cache-control", stale ? "private, no-cache" : "private, max-age=3600");
    return reply.send(Buffer.from(png));
  });

  // ---- Freigaben einzelner Dateien (Personen und Teams, auch Gäste) ----

  /** Darf diese Person Freigaben der Datei ändern? Richtlinie „fileSharing“; Rolle höchstens die eigene */
  const sharingRole = async (req: FastifyRequest, fileId: string) => {
    const r = await s.access.requireFile(req.principal, fileId, "read");
    const policy = await loadPolicy(s.db, r.orgId);
    const isManager = roleAllows(r.role, "manage");
    const allowed = policy.fileSharing === "off" ? false : policy.fileSharing === "admins" ? isManager : roleAllows(r.role, "write");
    return { ...r, policy, allowed };
  };
  const isOrgAdmin = async (req: FastifyRequest, orgId: string) => {
    const r = await s.access.orgRole(req.principal.user, orgId);
    return r === "owner" || r === "admin";
  };
  /** Höchstens die eigene Rolle freigeben (Admins bis „Bearbeiten“) */
  const checkCap = (role: Role, grant: z.infer<typeof GRANT_ROLE>) => {
    const cap = capOf(role);
    if (!roleAllows(cap, ACTION_OF[grant])) throw httpError(403, `Höchstens die eigene Rolle (${cap}) freigeben`);
  };
  const upsertGrant = (sql: Sql, fileId: string, type: "user" | "team", subjectId: string, role: Role, by: string | undefined) =>
    sql.query(`insert into file_grants (file_id, subject_type, subject_id, role, created_by) values ($1, $2, $3, $4, $5)
      on conflict (file_id, subject_type, subject_id) do update set role = excluded.role`, [fileId, type, subjectId, role, by ?? null]);
  /**
   * Person für eine Freigabe: aktives Mitglied (Gäste nur, wenn Gast-Freigaben erlaubt sind) oder – wenn die
   * Richtlinie es erlaubt bzw. eine Admin teilt – neu als Gast der Organisation eingeladen.
   */
  const memberForShare = async (sql: Sql, isOrgAdmin: boolean, policy: OrgPolicy, orgId: string, email: string): Promise<{ userId: string; invited: boolean }> => {
    const mail = normalizeEmail(email);
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(mail)) throw httpError(400, "Ungültige E-Mail-Adresse");
    const u = await sql.one<{ id: string; disabled: boolean }>("select id, disabled from users where email = $1", [mail]);
    if (u?.disabled) throw httpError(403, "Dieses Konto ist deaktiviert.");
    const m = u ? await sql.one<{ role: string }>("select role from org_members where org_id = $1 and user_id = $2 and (expires_at is null or expires_at > now())", [orgId, u.id]) : null;
    if (m) {
      if (m.role === "guest" && !policy.guestFileSharing) throw httpError(403, "Dateien dürfen in dieser Organisation nicht an Gäste freigegeben werden.");
      return { userId: u!.id, invited: false };
    }
    if (!isOrgAdmin && !policy.guestInvites) throw httpError(403, "Die Person gehört nicht zur Organisation. Neue Personen lädt die Administration ein (oder erlaubt es unter Verwaltung › Richtlinien).");
    if (!policy.guestFileSharing) throw httpError(403, "Dateien dürfen in dieser Organisation nicht an Gäste freigegeben werden.");
    checkDomain(policy, mail, "guest");
    const id = u?.id ?? (await s.auth.createUser(sql, { email: mail, name: "" })).id;
    await sql.query("delete from org_members where org_id = $1 and user_id = $2 and expires_at is not null and expires_at <= now()", [orgId, id]);
    await sql.query("insert into org_members (org_id, user_id, role, expires_at) values ($1, $2, 'guest', $3) on conflict do nothing", [orgId, id, membershipExpiry(policy, "guest")]);
    return { userId: id, invited: true };
  };

  /**
   * Wer hat Zugriff? Freigaben der Datei (änderbar) und, was aus Organisation und Projekt kommt (mit Herkunft;
   * bei „nur eingeladene Personen“ als nicht wirksam markiert), dazu offene Anfragen und Anzahl der Links.
   */
  app.get("/api/files/:id/grants", async (req) => {
    const { id } = parse(idParam, req.params);
    const { allowed, policy, role, orgId, projectId } = await sharingRole(req, id);
    const meta = await s.files.get(id);
    const restricted = meta?.restricted ?? false;
    const rows = await s.db.query<{ subject_type: "user" | "team"; subject_id: string; role: Role; user_name: string | null; email: string | null; team_name: string | null; org_role: string | null; expires_at: Date | null }>(
      `select g.subject_type, g.subject_id, g.role, u.name as user_name, u.email, t.name as team_name, m.role as org_role, m.expires_at
       from file_grants g
       join files f on f.id = g.file_id join projects p on p.id = f.project_id
       left join users u on g.subject_type = 'user' and u.id = g.subject_id
       left join org_members m on g.subject_type = 'user' and m.user_id = g.subject_id and m.org_id = p.org_id
       left join teams t on g.subject_type = 'team' and t.id = g.subject_id
       where g.file_id = $1 order by coalesce(u.name, t.name)`, [id]);
    const admins = await s.db.query<{ id: string; name: string; email: string; role: "owner" | "admin" }>(
      `select u.id, u.name, u.email, m.role from org_members m join users u on u.id = m.user_id
       where m.org_id = $1 and m.role in ('owner', 'admin') and not u.disabled and (m.expires_at is null or m.expires_at > now()) order by m.role desc, u.name`, [orgId]);
    const viaProjectRows = await s.db.query<{ subject_type: "user" | "team"; subject_id: string; role: Role; name: string | null; email: string | null; members: number | null }>(
      `select g.subject_type, g.subject_id, g.role, coalesce(u.name, t.name) as name, u.email,
              (select count(*)::int from team_members tm where g.subject_type = 'team' and tm.team_id = g.subject_id) as members
       from project_grants g
       left join users u on g.subject_type = 'user' and u.id = g.subject_id
       left join teams t on g.subject_type = 'team' and t.id = g.subject_id
       where g.project_id = $1 order by g.role desc, name`, [projectId]);
    const project = await s.db.one<{ name: string; default_role: Role | null; org_name: string }>(
      "select p.name, p.default_role, o.name as org_name from projects p join orgs o on o.id = p.org_id where p.id = $1", [projectId]);
    const links = (await s.db.one<{ n: number }>("select count(*)::int as n from share_links where file_id = $1 and revoked_at is null and (expires_at is null or expires_at > now())", [id]))?.n ?? 0;
    const requests = allowed ? await s.db.query<{ id: string; user_id: string; name: string; email: string; role: Role; message: string; created_at: Date }>(
      `select r.id, r.user_id, u.name, u.email, r.role, r.message, r.created_at from access_requests r join users u on u.id = r.user_id
       where r.file_id = $1 and r.status = 'open' order by r.created_at`, [id]) : [];
    const orgRole = await s.access.orgRole(req.principal.user, orgId);
    const isOrgAdmin = orgRole === "owner" || orgRole === "admin";
    const inherited = [
      ...admins.map((a) => ({ kind: "user" as const, id: a.id, name: a.name, email: a.email, role: a.role as Role, source: "org" as const, active: true })),
      ...viaProjectRows.map((g) => ({
        kind: g.subject_type, id: g.subject_id, name: g.name ?? "?", ...(g.email ? { email: g.email } : {}), ...(g.subject_type === "team" ? { members: g.members ?? 0 } : {}),
        role: g.role, source: "project" as const, active: !restricted || g.role === "admin",
      })),
      ...(project?.default_role ? [{ kind: "org" as const, id: orgId, name: `Alle Mitglieder von ${project.org_name}`, role: project.default_role, source: "default" as const, active: !restricted }] : []),
    ];
    return {
      canEdit: allowed, maxRole: allowed ? capOf(role) : null, guests: policy.guestFileSharing,
      canInvite: allowed && policy.guestFileSharing && (isOrgAdmin || policy.guestInvites),
      restricted, orgRole: meta?.orgRole ?? null, orgName: project?.org_name ?? "", projectName: project?.name ?? "", links, myRole: role,
      grants: rows.map((r) => ({ subjectType: r.subject_type, subjectId: r.subject_id, role: r.role, name: r.user_name ?? r.team_name ?? "?", ...(r.email ? { email: r.email } : {}), ...(r.org_role ? { orgRole: r.org_role } : {}), ...(r.expires_at ? { expiresAt: iso(r.expires_at) } : {}) })),
      inherited,
      requests: requests.map((r) => ({ id: r.id, userId: r.user_id, name: r.name, email: r.email, role: r.role, message: r.message, createdAt: iso(r.created_at) })),
    };
  });

  /** Person per E-Mail freigeben: Mitglied der Organisation direkt, sonst (wenn erlaubt) als Gast eingeladen */
  app.post("/api/files/:id/invite", async (req, reply) => {
    const { id } = parse(idParam, req.params);
    const { allowed, policy, role, orgId } = await sharingRole(req, id);
    if (!allowed) throw httpError(403, policy.fileSharing === "off" ? "Einzelne Dateien freizugeben ist in dieser Organisation abgeschaltet." : "Keine Berechtigung, diese Datei freizugeben.");
    s.access.check(req.principal, role, "write");
    const b = parse(z.object({ email: z.string().trim().min(3).max(320), role: GRANT_ROLE }), req.body);
    checkCap(role, b.role);
    const admin = await isOrgAdmin(req, orgId);
    const r = await s.db.tx(async (sql) => {
      const m = await memberForShare(sql, admin, policy, orgId, b.email);
      await upsertGrant(sql, id, "user", m.userId, b.role, req.principal.user?.id);
      await sql.query("update access_requests set status = 'approved', decided_by = $3, decided_at = now() where file_id = $1 and user_id = $2 and status = 'open'", [id, m.userId, req.principal.user?.id ?? null]);
      return m;
    });
    const meta = await s.files.get(id);
    s.mailer.notify([r.userId], req.principal.user?.id, `${req.principal.user?.name ?? "Jemand"} hat „${meta?.name ?? "eine Datei"}“ mit dir geteilt`,
      [`Du kannst die Datei jetzt ${ROLE_TEXT[b.role]}.`, ...(r.invited ? ["Du bist als Gast eingeladen. Melde dich mit dieser E-Mail-Adresse an (bei Single Sign-on mit deinem Firmenkonto)."] : [])], `/file/${id}`, "Datei öffnen");
    await s.audit(req.principal, { orgId, action: "file.grants_updated", targetType: "file", targetId: id, data: { invite: normalizeEmail(b.email), role: b.role, guest: r.invited } });
    reply.status(201);
    return { userId: r.userId, invited: r.invited };
  });

  // ---- Zugriff anfragen (wie in Figma) ----

  /** Eigene Anfrage (für die Seite „Kein Zugriff“); ohne Datei oder ohne Anfrage null */
  app.get("/api/files/:id/access-request", async (req) => {
    const { id } = parse(idParam, req.params);
    const u = requireUser(req);
    const r = await s.db.one<{ status: string; role: Role; created_at: Date }>(
      "select status, role, created_at from access_requests where file_id = $1 and user_id = $2 order by created_at desc limit 1", [id, u.id]);
    return r ? { status: r.status, role: r.role, createdAt: iso(r.created_at) } : null;
  });

  app.post("/api/files/:id/access-requests", async (req, reply) => {
    const { id } = parse(idParam, req.params);
    const u = requireUser(req);
    const b = parse(z.object({ role: GRANT_ROLE.default("viewer"), message: z.string().trim().max(1000).default("") }), req.body ?? {});
    const f = await s.db.one<{ org_id: string; name: string }>("select p.org_id, f.name from files f join projects p on p.id = f.project_id where f.id = $1", [id]);
    // unbekannte Datei: wie angenommen antworten, damit sich nicht erraten lässt, welche Dateien es gibt
    if (!f) { reply.status(202); return { ok: true }; }
    const current = await s.access.fileRole(req.principal, id);
    if (current?.role && roleAllows(current.role, ACTION_OF[b.role])) throw httpError(409, "Du hast bereits diesen Zugriff.");
    const policy = await loadPolicy(s.db, f.org_id);
    if (policy.fileSharing === "off") throw httpError(403, "Freigaben einzelner Dateien sind in dieser Organisation abgeschaltet – wende dich an die Administration.");
    await s.db.query(`insert into access_requests (id, file_id, user_id, role, message) values ($1, $2, $3, $4, $5)
      on conflict (file_id, user_id) where status = 'open' do update set role = excluded.role, message = excluded.message, created_at = now()`, [randomUUID(), id, u.id, b.role, b.message]);
    const approvers = await s.db.query<{ uid: string }>(`
      select distinct uid from (
        select f.created_by as uid from files f where f.id = $1
        union select m.user_id from org_members m join projects p on p.org_id = m.org_id join files f on f.project_id = p.id
          where f.id = $1 and m.role in ('owner', 'admin') and (m.expires_at is null or m.expires_at > now())
        union select g.subject_id from project_grants g join files f on f.project_id = g.project_id
          where f.id = $1 and g.subject_type = 'user' and g.role in ('admin', $2::text)
        union select g.subject_id from file_grants g where g.file_id = $1 and g.subject_type = 'user' and g.role = $2::text
      ) x where uid is not null`, [id, policy.fileSharing === "admins" ? "admin" : "editor"]);
    s.mailer.notify(approvers.map((a) => a.uid), u.id, `${u.name} bittet um Zugriff auf „${f.name}“`,
      [`${u.name} (${u.email}) möchte die Datei ${ROLE_TEXT[b.role]}.`, ...(b.message ? [`Nachricht: ${b.message}`] : []), "Im Teilen-Dialog der Datei kannst du die Anfrage annehmen oder ablehnen."], `/file/${id}?share=1`, "Anfrage ansehen");
    await s.audit(req.principal, { orgId: f.org_id, action: "file.access_requested", targetType: "file", targetId: id, data: { role: b.role } });
    reply.status(202);
    return { ok: true };
  });

  app.post("/api/files/:id/access-requests/:requestId", async (req) => {
    const { id, requestId } = parse(z.object({ id: z.uuid(), requestId: z.uuid() }), req.params);
    const { allowed, policy, role, orgId } = await sharingRole(req, id);
    if (!allowed) throw httpError(403, "Keine Berechtigung, diese Datei freizugeben.");
    s.access.check(req.principal, role, "write");
    const b = parse(z.object({ decision: z.enum(["approve", "decline"]), role: GRANT_ROLE.optional() }), req.body);
    const r = await s.db.one<{ user_id: string; role: Role; email: string }>(
      "select r.user_id, r.role, u.email from access_requests r join users u on u.id = r.user_id where r.id = $1 and r.file_id = $2 and r.status = 'open'", [requestId, id]);
    if (!r) throw httpError(404, "Anfrage nicht gefunden oder schon erledigt");
    const grant = (b.role ?? r.role) as z.infer<typeof GRANT_ROLE>;
    if (b.decision === "approve") checkCap(role, grant);
    const admin = await isOrgAdmin(req, orgId);
    await s.db.tx(async (sql) => {
      if (b.decision === "approve") {
        const m = await memberForShare(sql, admin, policy, orgId, r.email);
        await upsertGrant(sql, id, "user", m.userId, grant, req.principal.user?.id);
      }
      await sql.query("update access_requests set status = $2, decided_by = $3, decided_at = now() where id = $1", [requestId, b.decision === "approve" ? "approved" : "declined", req.principal.user?.id ?? null]);
    });
    const meta = await s.files.get(id);
    s.mailer.notify([r.user_id], req.principal.user?.id, b.decision === "approve" ? `Zugriff auf „${meta?.name ?? "Datei"}“ erhalten` : `Anfrage für „${meta?.name ?? "Datei"}“ abgelehnt`,
      [b.decision === "approve" ? `Du kannst die Datei jetzt ${ROLE_TEXT[grant]}.` : "Deine Anfrage wurde abgelehnt. Bei Fragen wende dich an die Person, die dir den Link geschickt hat."], `/file/${id}`, "Datei öffnen");
    await s.audit(req.principal, { orgId, action: b.decision === "approve" ? "file.access_approved" : "file.access_declined", targetType: "file", targetId: id, data: { user: r.user_id, role: grant } });
    return { ok: true };
  });

  app.put("/api/files/:id/grants", async (req) => {
    const { id } = parse(idParam, req.params);
    const { allowed, policy, role, orgId } = await sharingRole(req, id);
    if (!allowed) throw httpError(403, policy.fileSharing === "off" ? "Einzelne Dateien freizugeben ist in dieser Organisation abgeschaltet." : "Keine Berechtigung, diese Datei freizugeben.");
    s.access.check(req.principal, role, "write");
    const b = parse(z.object({ grants: z.array(z.object({ subjectType: z.enum(["user", "team"]), subjectId: z.uuid(), role: z.enum(["viewer", "commenter", "developer", "editor"]) })).max(500) }), req.body);
    const cap = roleAllows(role, "manage") ? "editor" : role;
    for (const g of b.grants) if (!roleAllows(cap, (({ viewer: "read", commenter: "comment", developer: "inspect", editor: "write" }) as const)[g.role])) throw httpError(403, `Höchstens die eigene Rolle (${cap}) freigeben`);
    await s.db.tx(async (sql) => {
      for (const g of b.grants) {
        if (g.subjectType === "user") {
          const m = await sql.one<{ role: string }>("select role from org_members where org_id = $1 and user_id = $2 and (expires_at is null or expires_at > now())", [orgId, g.subjectId]);
          if (!m) throw httpError(400, "Die Person ist nicht Mitglied der Organisation (zuerst als Gast einladen)");
          if (m.role === "guest" && !policy.guestFileSharing) throw httpError(403, "Dateien dürfen in dieser Organisation nicht an Gäste freigegeben werden.");
        } else if (!(await sql.one("select 1 from teams where id = $1 and org_id = $2", [g.subjectId, orgId]))) throw httpError(400, "Team nicht gefunden");
      }
      // Entfernte löschen, bestehende behalten (wer wann geteilt hat – „Mit mir geteilt“, Welle 17.2)
      await sql.query("delete from file_grants where file_id = $1 and not (subject_type || ':' || subject_id::text = any($2::text[]))", [id, b.grants.map((g) => `${g.subjectType}:${g.subjectId}`)]);
      for (const g of b.grants) {
        await sql.query("insert into file_grants (file_id, subject_type, subject_id, role, created_by) values ($1, $2, $3, $4, $5) on conflict (file_id, subject_type, subject_id) do update set role = excluded.role",
          [id, g.subjectType, g.subjectId, g.role, req.principal.user?.id ?? null]);
      }
    });
    await s.audit(req.principal, { orgId, action: "file.grants_updated", targetType: "file", targetId: id, data: b.grants });
    return { ok: true };
  });

  // ---- Freigabelinks ----

  app.get("/api/files/:id/links", async (req) => {
    const { id } = parse(idParam, req.params);
    await s.access.requireFile(req.principal, id, "write");
    const rows = await s.db.query<{ id: string; role: string; created_at: Date; expires_at: Date | null; creator: string | null; protected: boolean; token_sealed: string | null }>(
      `select l.id, l.role, l.created_at, l.expires_at, u.name as creator, l.password_hash is not null as protected, l.token_sealed from share_links l left join users u on u.id = l.created_by
       where l.file_id = $1 and l.revoked_at is null and (l.expires_at is null or l.expires_at > now()) order by l.created_at desc`, [id]);
    // Adresse wieder kopierbar (Welle 13.4); fehlt bei Links von vorher oder wenn der Schlüssel nicht mehr passt
    const open = (sealed: string | null) => { try { return sealed ? s.secrets.open(sealed) : undefined; } catch { return undefined; } };
    return rows.map((r) => {
      const token = open(r.token_sealed);
      return { id: r.id, role: r.role, createdAt: iso(r.created_at), expiresAt: iso(r.expires_at), createdBy: r.creator, ...(r.protected ? { protected: true } : {}), ...(token ? { url: `${baseUrl(s, req)}/s/${token}` } : {}) };
    });
  });

  app.post("/api/files/:id/links", async (req, reply) => {
    const { id } = parse(idParam, req.params);
    const { orgId } = await s.access.requireFile(req.principal, id, "write");
    const policy = await loadPolicy(s.db, orgId);
    if (!policy.allowPublicLinks) throw httpError(403, "Freigabelinks sind in dieser Organisation abgeschaltet.");
    const b = parse(z.object({ role: z.enum(["viewer", "commenter"]).default("viewer"), expiresDays: z.number().int().min(1).max(365).optional(), password: z.string().min(6, "Das Passwort braucht mindestens 6 Zeichen.").max(200).optional() }), req.body);
    b.expiresDays = linkExpiryDays(policy, b.expiresDays);
    const link = await s.auth.createShareLink(id, b.role, requireUser(req).id, b.expiresDays, b.password);
    await s.db.query("update share_links set token_sealed = $2 where id = $1", [link.id, s.secrets.seal(link.token)]);
    await s.audit(req.principal, { orgId, action: "link.created", targetType: "file", targetId: id, data: { linkId: link.id, role: b.role, expiresDays: b.expiresDays, protected: !!b.password } });
    reply.status(201);
    return { id: link.id, url: `${baseUrl(s, req)}/s/${link.token}` };
  });

  app.delete("/api/links/:id", async (req, reply) => {
    const { id } = parse(idParam, req.params);
    const l = await s.db.one<{ file_id: string }>("select file_id from share_links where id = $1", [id]);
    if (!l) throw httpError(404, "Link nicht gefunden");
    const { orgId } = await s.access.requireFile(req.principal, l.file_id, "write");
    await s.db.query("update share_links set revoked_at = now() where id = $1", [id]);
    await s.audit(req.principal, { orgId, action: "link.revoked", targetType: "file", targetId: l.file_id, data: { linkId: id } });
    reply.status(204);
  });

  /** Öffnet einen Freigabelink: merkt ihn im Browser und nennt die Datei. */
  app.post<{ Params: { token: string } }>("/api/share/:token", async (req, reply) => {
    const { password, embed } = parse(z.object({ password: z.string().max(200).optional(), embed: z.boolean().optional() }), req.body ?? {});
    const share = await s.auth.openShare(req.params.token, password, req.ip);
    if (share === "missing") throw httpError(404, "Dieser Link ist ungültig oder abgelaufen.");
    if (share === "password") throw httpError(401, "Dieser Link ist mit einem Passwort geschützt.");
    if (share === "wrong") throw httpError(401, "Das Passwort stimmt nicht.");
    const https = s.config.publicUrl?.startsWith("https://") ?? false;
    // Eingebettet (iframe auf fremder Seite): nur mit SameSite=None über HTTPS, getrennt je einbettender Seite (CHIPS)
    if (embed && https) reply.setCookie(SHARE_COOKIE, share.cookie, { path: "/", httpOnly: true, sameSite: "none", secure: true, partitioned: true, maxAge: 30 * 86400 });
    else reply.setCookie(SHARE_COOKIE, share.cookie, { path: "/", httpOnly: true, sameSite: "lax", secure: https, maxAge: 30 * 86400 });
    return { fileId: share.fileId, role: share.role };
  });

  // ---- Live: Präsenz und Ereignisse ----

  /** `?bell=1`: Glocken-Ereignisse der angemeldeten Person mit über diese Verbindung (`bell.*`, Strang AB) */
  app.get<{ Querystring: { clientId?: string; bell?: string } }>("/api/files/:id/live", async (req, reply) => {
    const { id } = parse(idParam, req.params);
    await s.access.requireFile(req.principal, id, "read");
    const clientId = /^[\w-]{8,64}$/.test(req.query.clientId ?? "") ? req.query.clientId! : randomUUID();
    const u = req.principal.user;
    const bell = u && req.query.bell === "1" ? await s.notifications.unread(u.id, req.principal) : undefined;
    reply.hijack();
    s.hub.connect(id, clientId, u ? { id: u.id, name: u.name } : null, reply.raw);
    if (u && bell !== undefined) s.notifications.attach(u.id, reply.raw, bell);
  });

  app.post("/api/files/:id/presence", async (req) => {
    const { id } = parse(idParam, req.params);
    await s.access.requireFile(req.principal, id, "read");
    const b = parse(z.object({ clientId: z.string().min(8).max(64), pageId: z.string().max(64).optional(), selection: z.string().max(500).optional(), following: z.string().min(8).max(64).optional(), spotlight: z.boolean().optional(), mirror: z.boolean().optional() }), req.body);
    const ok = s.hub.updatePresence(id, b.clientId, { pageId: b.pageId, selection: b.selection, following: b.following, spotlight: b.spotlight || undefined, mirror: b.mirror || undefined }, req.principal.user?.id);
    return { ok };
  });

  /** Live-Cursor: häufig (bis 20 × pro Sekunde), daher ohne Datenbankzugriff – geprüft wird die SSE-Verbindung */
  app.post("/api/files/:id/cursor", { logLevel: "warn" }, async (req) => {
    const { id } = parse(idParam, req.params);
    // `chat`: Cursor-Chat (kurzer Text am Zeiger, wird nicht gespeichert)
    const b = parse(z.object({ clientId: z.string().min(8).max(64), pageId: z.string().max(64).optional(), x: z.number().finite().optional(), y: z.number().finite().optional(), chat: z.string().max(160).optional() }), req.body);
    const chat = b.chat?.replace(/[\u0000-\u001f]/g, " ").trim();
    const pos = b.pageId !== undefined && b.x !== undefined && b.y !== undefined ? { pageId: b.pageId, x: Math.round(b.x * 10) / 10, y: Math.round(b.y * 10) / 10, ...(chat ? { chat } : {}) } : null;
    return { ok: s.hub.cursor(id, b.clientId, req.principal.user?.id, pos) };
  });

  /** Beobachtungsmodus: sichtbarer Bereich an die Folgenden; wie der Cursor ohne Datenbankzugriff */
  app.post("/api/files/:id/view", { logLevel: "warn" }, async (req) => {
    const { id } = parse(idParam, req.params);
    const n = z.number().finite();
    const b = parse(z.object({ clientId: z.string().min(8).max(64), pageId: z.string().min(1).max(64), x: n, y: n, w: n.positive(), h: n.positive() }), req.body);
    const r = (v: number) => Math.round(v * 10) / 10;
    return { ok: s.hub.view(id, b.clientId, req.principal.user?.id, { pageId: b.pageId, x: r(b.x), y: r(b.y), w: r(b.w), h: r(b.h) }) };
  });

  /**
   * Beobachtungsmodus über Dateien hinweg: Die gefolgte Person wechselt in eine andere Datei (z. B. „Hauptkomponente“
   * in einer Bibliothek); die Folgenden prüfen ihren Zugriff auf das Ziel selbst und kommen mit
   */
  app.post("/api/files/:id/handoff", { logLevel: "warn" }, async (req) => {
    const { id } = parse(idParam, req.params);
    const cid = z.string().regex(/^[\w-]{8,64}$/);
    const b = parse(z.object({ clientId: cid, fileId: z.string().min(1).max(64), pageId: z.string().max(64).optional(), nodeId: z.string().max(500).optional(), next: cid, spotlight: z.boolean().optional() }), req.body);
    return { ok: s.hub.handoff(id, b.clientId, req.principal.user?.id, { fileId: b.fileId, pageId: b.pageId, nodeId: b.nodeId, next: b.next, spotlight: b.spotlight || undefined }) };
  });

  // ---- Kommentare ----

  app.get("/api/files/:id/comments", async (req) => {
    const { id } = parse(idParam, req.params);
    await s.access.requireFile(req.principal, id, "read");
    const rows = await s.db.query<CommentRow>(`${COMMENT_SELECT} where c.file_id = $1 order by c.created_at`, [id]);
    return rows.map(toComment);
  });

  /** Personen, die man in dieser Datei erwähnen kann (haben Lesezugriff). */
  app.get("/api/files/:id/people", async (req) => {
    const { id } = parse(idParam, req.params);
    const { orgId } = await s.access.requireFile(req.principal, id, "comment");
    const members = await s.db.query<{ id: string; email: string; name: string; is_admin: boolean; disabled: boolean; password_hash: null }>(
      "select u.id, u.email, u.name, u.is_admin, u.disabled, null as password_hash from org_members m join users u on u.id = m.user_id where m.org_id = $1 and not u.disabled order by u.name", [orgId]);
    const out = [];
    for (const m of members) {
      const r = await s.access.fileRole({ user: toUser(m), via: "session" }, id);
      if (roleAllows(r?.role, "read")) out.push({ id: m.id, name: m.name, email: m.email });
    }
    return out;
  });

  app.post("/api/files/:id/comments", async (req, reply) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({
      // ohne Text nur mit Anhängen (Welle 13.3)
      body: z.string().trim().max(10_000),
      attachments: z.array(z.uuid()).max(MAX_ATTACHMENTS).default([]),
      threadId: z.uuid().optional(),
      pageId: z.string().max(64).optional(), nodeAddress: z.string().max(500).optional(),
      x: z.number().finite().optional(), y: z.number().finite().optional(),
      // Versatz zur Ebene nodeAddress (beide oder keiner); fehlt er, berechnet der Server ihn aus x/y
      offsetX: z.number().finite().optional(), offsetY: z.number().finite().optional(),
      mentions: z.array(z.uuid()).max(50).default([]),
    }).refine((v) => (v.offsetX === undefined) === (v.offsetY === undefined), { message: "offsetX und offsetY nur zusammen angeben" })
      .refine((v) => v.body.length > 0 || v.attachments.length > 0, { message: "Der Kommentar braucht Text oder einen Anhang" }), req.body);
    const c = await s.roundtrip.createComment(req.principal, id, b);
    reply.status(201);
    return c;
  });

  async function commentContext(commentId: string) {
    const c = await s.db.one<CommentRow>(`${COMMENT_SELECT} where c.id = $1`, [commentId]);
    if (!c) throw httpError(404, "Kommentar nicht gefunden");
    return c;
  }

  app.patch("/api/comments/:id", async (req) => {
    const { id } = parse(idParam, req.params);
    const c = await commentContext(id);
    const { role } = await s.access.requireFile(req.principal, c.file_id, "comment");
    const user = requireUser(req);
    const b = parse(z.object({ body: z.string().trim().min(1).max(10_000).optional(), resolved: z.boolean().optional() }), req.body);
    if (b.body !== undefined) {
      if (c.author_id !== user.id) throw httpError(403, "Nur die Verfasserin oder der Verfasser kann den Text ändern.");
      await s.db.query("update comments set body = $2, edited_at = now() where id = $1", [id, b.body]);
    }
    if (b.resolved !== undefined) {
      if (c.thread_id) throw httpError(400, "Nur ganze Fäden können erledigt werden.");
      if (c.author_id !== user.id && !roleAllows(role, "comment")) throw httpError(403, "Keine Berechtigung");
      await s.db.query("update comments set resolved_at = case when $2 then now() else null end, resolved_by = case when $2 then $3::uuid else null end where id = $1", [id, b.resolved, user.id]);
    }
    const updated = toComment(await commentContext(id));
    s.hub.emit(c.file_id, "comment", { type: "updated", comment: updated });
    return updated;
  });

  /** Reaktion umschalten (setzen bzw. entfernen). */
  app.post("/api/comments/:id/reactions", async (req) => {
    const { id } = parse(idParam, req.params);
    const c = await commentContext(id);
    await s.access.requireFile(req.principal, c.file_id, "comment");
    const user = requireUser(req);
    const b = parse(z.object({ emoji: z.enum(REACTIONS as [string, ...string[]]) }), req.body);
    const del = await s.db.query<{ emoji: string }>("delete from comment_reactions where comment_id = $1 and user_id = $2 and emoji = $3 returning emoji", [id, user.id, b.emoji]);
    if (!del.length) await s.db.query("insert into comment_reactions (comment_id, user_id, emoji) values ($1, $2, $3) on conflict do nothing", [id, user.id, b.emoji]);
    const updated = toComment(await commentContext(id));
    s.hub.emit(c.file_id, "comment", { type: "updated", comment: updated });
    return updated;
  });

  app.delete("/api/comments/:id", async (req, reply) => {
    const { id } = parse(idParam, req.params);
    const c = await commentContext(id);
    const { role, orgId } = await s.access.requireFile(req.principal, c.file_id, "comment");
    const user = requireUser(req);
    if (c.author_id !== user.id && !roleAllows(role, "write")) throw httpError(403, "Nur eigene Kommentare können gelöscht werden.");
    // Anhänge des Kommentars und seiner Antworten: Zeilen fallen mit weg, die Objekte in der Blob-Ablage danach
    const atts = await s.db.query<{ id: string }>("select a.id from comment_attachments a join comments x on x.id = a.comment_id where x.id = $1 or x.thread_id = $1", [id]);
    await s.db.query("delete from comments where id = $1", [id]); // Antworten fallen mit weg
    await removeAttachmentBlobs(s, c.file_id, atts.map((a) => a.id));
    s.hub.emit(c.file_id, "comment", { type: "deleted", comment: { id, threadId: c.thread_id } });
    await s.audit(req.principal, { orgId, action: "comment.deleted", targetType: "file", targetId: c.file_id, data: { commentId: id } });
    reply.status(204);
  });
}
