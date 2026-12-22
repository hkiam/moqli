/**
 * REST für den Roundtrip mit der Entwicklung: Versionen, Änderungen, Dev-Status/Code-Links, Webhooks.
 * Dieselben Funktionen gibt es als MCP-Werkzeuge (queries.ts).
 */
import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { A11Y_ROLES, ANNOTATION_PROPERTIES, backdropOf, buildA11yReport, checkAccessibility, connectCodeComponents, suggestA11y, type A11yAnnotation, type ReportFrame } from "@moqli/io-code";
import { findByAddress, resolveTree, type Node } from "@moqli/model";
import { loadLiveDocument } from "../livedocument.ts";
import { httpError } from "../access.ts";
import { baseUrl, idParam, iso, parse, requireUser, type Services } from "../services.ts";
import { patchesForJson } from "../changesets.ts";
import { renderNodePng } from "../queries.ts";
import { newWebhookSecret, TRACKER_EVENTS, WEBHOOK_EVENTS } from "../webhooks.ts";

export const devStatus = z.enum(["ready", "in_progress", "done"]);
export const codeLink = z.object({
  path: z.string().max(500).optional(), component: z.string().max(200).optional(),
  repo: z.string().max(300).optional(), url: z.url().max(1000).optional(),
  /** Story in Storybook (Vorschau und Vergleich im Entwicklungs-Panel) */
  storybook: z.url().max(1000).optional(),
  /** Zuordnung Eigenschaften → Props (aus „Repo verbinden“) */
  props: z.record(z.string().max(200), z.object({
    prop: z.string().max(200), kind: z.enum(["variant", "boolean", "text", "slot", "instance"]),
    values: z.record(z.string().max(200), z.string().max(200)).optional(),
    default: z.union([z.string().max(500), z.boolean(), z.number()]).optional(), boolean: z.boolean().optional(),
  })).optional(),
  /** Code Connect je Sprache (Welle 14.2): Komponente, Import, Vorlage und Prop-Zuordnung */
  snippets: z.partialRecord(z.enum(["react", "react-native", "swiftui", "compose", "fluent"]), z.object({
    component: z.string().max(200).optional(), import: z.string().max(1000).optional(), template: z.string().max(4000).optional(),
    props: z.record(z.string().max(200), z.object({ prop: z.string().max(200), values: z.record(z.string().max(200), z.string().max(200)).optional() })).optional(),
  })).optional(),
});

const codeProp = z.object({
  name: z.string().max(200), type: z.enum(["enum", "boolean", "string", "number", "node", "function", "other"]),
  values: z.array(z.string().max(200)).max(200).optional(), optional: z.boolean(),
  default: z.union([z.string().max(500), z.boolean(), z.number()]).optional(), raw: z.string().max(2000),
});
export const codeComponents = z.array(z.object({ name: z.string().min(1).max(200), path: z.string().max(500), props: z.array(codeProp).max(300) })).max(2000);

export const a11yAnnotation = z.object({
  role: z.enum(A11Y_ROLES).optional(),
  label: z.string().max(500).optional(),
  description: z.string().max(1000).optional(),
  level: z.number().int().min(1).max(6).optional(),
  order: z.number().int().min(1).max(9999).optional(),
  decorative: z.boolean().optional(),
  note: z.string().max(2000).optional(),
});

export function devRoutes(app: FastifyInstance, s: Services) {
  // ---- Versionen ----

  app.get("/api/files/:id/versions", async (req) => {
    const { id } = parse(idParam, req.params);
    await s.access.requireFile(req.principal, id, "read");
    return s.files.versions(id);
  });

  /** Neue Version aus einer .fig (multipart, Feld „file“, optional Feld „label“). */
  app.post("/api/files/:id/versions", async (req, reply) => {
    const { id } = parse(idParam, req.params);
    await s.access.requireFile(req.principal, id, "write");
    let label: string | undefined;
    let file: { name: string; bytes: Uint8Array } | undefined;
    for await (const part of req.parts()) {
      if (part.type === "field" && part.fieldname === "label") label = String(part.value).slice(0, 200) || undefined;
      else if (part.type === "file") {
        if (!/\.fig$/i.test(part.filename)) throw httpError(415, `${part.filename}: nur .fig-Dateien`);
        file = { name: part.filename, bytes: await part.toBuffer() };
      }
    }
    if (!file) throw httpError(400, "Keine Datei");
    const r = await s.roundtrip.uploadVersion(req.principal, id, file.name, file.bytes, label);
    await s.live.reset(id); // Live-Stand beginnt bei der neuen Version
    reply.status(201);
    return r;
  });

  /** Frühere Version als neue Version wiederherstellen; der Live-Stand beginnt danach bei ihr */
  app.post<{ Params: { id: string; number: string } }>("/api/files/:id/versions/:number/restore", async (req, reply) => {
    const { id } = parse(idParam, { id: req.params.id });
    const version = parse(z.coerce.number().int().min(1), req.params.number);
    const r = await s.roundtrip.restoreVersion(req.principal, id, version);
    await s.live.reset(id);
    reply.status(201);
    return r;
  });

  /** Bild einer Ebene in einer Version (Vergleich): ?node=&scale= */
  app.get<{ Params: { id: string; number: string }; Querystring: { node?: string; scale?: string } }>("/api/files/:id/versions/:number/render.png", async (req, reply) => {
    const { id } = parse(idParam, { id: req.params.id });
    const version = parse(z.coerce.number().int().min(1), req.params.number);
    const q = parse(z.object({ node: z.string().min(1).max(200), scale: z.coerce.number().min(0.1).max(4).default(1) }), req.query);
    await s.access.requireFile(req.principal, id, "read");
    const r = await renderNodePng(await s.docs.loadVersion(id, version), q.node, q.scale, 1600);
    // Frühere Versionen ändern sich nicht mehr
    reply.header("content-type", "image/png").header("cache-control", "private, max-age=86400");
    return reply.send(Buffer.from(r.png));
  });

  /** Änderungen zwischen Versionen: ?from=&to= (Standard: vorige → aktuelle). */
  app.get<{ Querystring: { from?: string; to?: string } }>("/api/files/:id/changes", async (req) => {
    const { id } = parse(idParam, req.params);
    await s.access.requireFile(req.principal, id, "read");
    const meta = (await s.files.get(id))!;
    const num = (v: string | undefined) => (v ? Number(v) : undefined);
    return s.docs.changes(meta, num(req.query.from), num(req.query.to));
  });

  // ---- Dev-Status und Code-Links ----

  app.get<{ Querystring: { status?: string } }>("/api/files/:id/dev", async (req) => {
    const { id } = parse(idParam, req.params);
    await s.access.requireFile(req.principal, id, "read");
    const status = req.query.status ? parse(z.enum(["ready", "in_progress", "done", "changed"]), req.query.status) : undefined;
    return s.roundtrip.devItems((await s.files.get(id))!, { status });
  });

  /** Code-Links je Komponenten-ID für die Code-Erzeugung im Browser: eigene und aus eingebundenen Bibliotheken */
  app.get("/api/files/:id/code-links", async (req) => {
    const { id } = parse(idParam, req.params);
    await s.access.requireFile(req.principal, id, "read");
    // nur Komponenten und Sets aus Bibliotheken – seitenweise ohne Seiten-Docs zu laden
    const doc = await s.live.filteredDocument(id, (n) => (n.type === "component" || n.type === "component-set") && !!n.library, "library-components");
    return s.roundtrip.codeLinks((await s.files.get(id))!, doc);
  });

  app.put<{ Params: { id: string; nodeId: string } }>("/api/files/:id/dev/:nodeId", async (req) => {
    const { id } = parse(idParam, { id: req.params.id });
    const b = parse(z.object({ status: devStatus.nullable().optional(), code: codeLink.nullable().optional(), note: z.string().max(2000).nullable().optional() }), req.body);
    return s.roundtrip.setDev(req.principal, id, req.params.nodeId, b);
  });

  /**
   * Repo verbinden: eingelesene React-Komponenten (`moqli code-scan` bzw. Ordner im Browser) den Komponenten der
   * Datei zuordnen und als Code-Links mit Prop-Zuordnung speichern. Body: { components, repo?, dryRun? }.
   */
  app.post("/api/files/:id/code-components", async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ components: codeComponents, repo: z.string().max(300).optional(), dryRun: z.boolean().optional() }), req.body);
    await s.access.requireFile(req.principal, id, b.dryRun ? "read" : "develop");
    const report = connectCodeComponents((await s.docs.load(id)).document, b.components);
    if (!b.dryRun) {
      const before = new Map((await s.roundtrip.devItems((await s.files.get(id))!)).map((i) => [i.nodeId, i.code]));
      for (const c of report.connections) {
        const code = { ...(before.get(c.nodeId) ?? {}), component: c.component, path: c.path, ...(b.repo ? { repo: b.repo } : {}), props: c.props };
        await s.roundtrip.setDev(req.principal, id, c.nodeId, { code });
      }
    }
    return report;
  });

  // ---- Barrierefreiheits-Annotationen ----

  app.get("/api/files/:id/a11y", async (req) => {
    const { id } = parse(idParam, req.params);
    await s.access.requireFile(req.principal, id, "read");
    return s.roundtrip.a11y(id);
  });

  /** Body: { address, annotation } – annotation null entfernt. */
  app.put("/api/files/:id/a11y", async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ address: z.string().min(1).max(1000), annotation: a11yAnnotation.nullable() }), req.body);
    return s.roundtrip.setA11y(req.principal, id, b.address, b.annotation);
  });

  const annotationMap = async (id: string): Promise<Record<string, A11yAnnotation>> =>
    Object.fromEntries((await s.roundtrip.a11y(id)).map(({ address, updatedAt: _u, updatedBy: _b, updatedVia: _v, ...a }) => [address, a]));

  /**
   * Vorschläge für Rollen, Namen, Alternativtexte und Überschriften in einem Frame (Live-Stand). Body:
   * { nodeId, ai? } – mit ai: true verfeinert das eingerichtete Sprachmodell die Regelvorschläge.
   */
  app.post("/api/files/:id/a11y/suggest", async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ nodeId: z.string().min(1).max(1000), ai: z.boolean().default(false) }), req.body);
    const { orgId } = await s.access.requireFile(req.principal, id, "develop");
    const d = await loadLiveDocument(s.docs, s.live, id);
    const tree = b.nodeId.includes(";") ? findByAddress(d.document, b.nodeId, d.children) : resolveTree(d.document, b.nodeId, { children: d.children });
    if (!tree) throw httpError(404, `Ebene ${b.nodeId} gibt es nicht`);
    const annotations = await annotationMap(id);
    const rules = suggestA11y(d.document, tree, annotations);
    if (!b.ai) return { suggestions: rules, model: null };
    return s.ai.refineA11y(req.principal, orgId, id, d.document, tree, annotations, rules);
  });

  /**
   * Abnahmebericht Barrierefreiheit (WCAG 2.2 / EN 301 549 / BITV 2.0) über alle obersten Frames (Live-Stand);
   * ?page=<id> beschränkt auf eine Seite, ?format=json liefert die Zusammenfassung und Befunde als Daten.
   */
  app.get<{ Querystring: { page?: string; format?: string } }>("/api/files/:id/a11y-report", async (req, reply) => {
    const { id } = parse(idParam, req.params);
    await s.access.requireFile(req.principal, id, "read");
    const format = parse(z.enum(["html", "json"]), req.query.format ?? "html");
    const meta = (await s.files.get(id))!;
    const d = await loadLiveDocument(s.docs, s.live, id);
    const annotations = await annotationMap(id);
    const kids = (nid: string) => d.children.get(nid) ?? [];
    const pages = kids(d.document.rootId).filter((p) => p.type === "page" && (!req.query.page || p.id === req.query.page));
    const frames: ReportFrame[] = [];
    const tops = (p: Node) => kids(p.id).flatMap((n) => (n.type === "section" ? kids(n.id) : [n])).filter((n) => n.visible && (n.type === "frame" || n.type === "component"));
    for (const p of pages) {
      for (const f of tops(p)) {
        if (frames.length >= 300) break;
        const tree = resolveTree(d.document, f.id, { children: d.children });
        if (!tree) continue;
        const report = checkAccessibility(d.document, tree, { annotations, backdrop: backdropOf(d.document, f.id) });
        const inside = new Set<string>();
        const walk = (r: typeof tree) => { inside.add(r.address); r.children.forEach(walk); };
        walk(tree);
        frames.push({ page: p.name, name: f.name, address: f.id, report, annotated: Object.keys(annotations).filter((a) => inside.has(a)).length });
      }
    }
    const pageOf = new Map(pages.flatMap((p) => tops(p).map((f) => [f.id, p.id] as const)));
    const { html, summary } = buildA11yReport(frames, {
      title: meta.name, footer: `Version ${meta.version}`,
      link: (f, address) => `/file/${id}?page=${encodeURIComponent(pageOf.get(f.address) ?? "")}&node=${encodeURIComponent(address)}`,
    });
    if (format === "json") {
      return { file: meta.name, summary, frames: frames.map((f) => ({ page: f.page, name: f.name, address: f.address, annotated: f.annotated, issues: f.report.issues.filter((i) => i.severity !== "info").map(({ bounds: _b, ...i }) => i), focus: f.report.focus.map(({ bounds: _b, ...x }) => x) })) };
    }
    return reply.type("text/html; charset=utf-8").header("cache-control", "no-store").send(html);
  });

  // ---- Annotationen und Maße ----

  const annotationProps = z.array(z.enum(ANNOTATION_PROPERTIES)).max(ANNOTATION_PROPERTIES.length);
  /** Kategorie (Welle 14.1): ID aus den Kategorien der Datei; null = ohne */
  const annotationCategoryId = z.string().max(64).regex(/^[a-z0-9-]*$/).nullable().optional();

  app.get<{ Querystring: { address?: string } }>("/api/files/:id/annotations", async (req) => {
    const { id } = parse(idParam, req.params);
    await s.access.requireFile(req.principal, id, "read");
    return s.roundtrip.annotations(id, { address: req.query.address });
  });

  app.post("/api/files/:id/annotations", async (req, reply) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ address: z.string().min(1).max(1000), text: z.string().max(2000).optional(), properties: annotationProps.optional(), measureTo: z.string().min(1).max(1000).nullable().optional(), category: annotationCategoryId }), req.body);
    reply.status(201);
    return s.roundtrip.createAnnotation(req.principal, id, b);
  });

  app.patch("/api/annotations/:id", async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ text: z.string().max(2000).optional(), properties: annotationProps.optional(), category: annotationCategoryId }), req.body);
    return s.roundtrip.updateAnnotation(req.principal, id, b);
  });

  app.delete("/api/annotations/:id", async (req) => {
    const { id } = parse(idParam, req.params);
    return s.roundtrip.deleteAnnotation(req.principal, id);
  });

  // ---- Freigaben ----

  app.get<{ Querystring: { status?: string } }>("/api/files/:id/reviews", async (req) => {
    const { id } = parse(idParam, req.params);
    await s.access.requireFile(req.principal, id, "read");
    const status = req.query.status ? parse(z.enum(["open", "approved", "changes_requested", "cancelled"]), req.query.status) : undefined;
    return s.roundtrip.reviews(id, { status });
  });

  app.post("/api/files/:id/reviews", async (req, reply) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({
      nodeId: z.string().max(200).optional(), title: z.string().min(1).max(200), description: z.string().max(5000).optional(),
      reviewers: z.array(z.uuid()).min(1).max(50), dueAt: z.iso.datetime({ offset: true }).optional(),
    }), req.body);
    reply.status(201);
    return s.roundtrip.requestReview(req.principal, id, b);
  });

  app.post("/api/reviews/:id/decision", async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ decision: z.enum(["approved", "changes_requested"]), comment: z.string().max(5000).optional() }), req.body);
    return s.roundtrip.decideReview(req.principal, id, b.decision, b.comment);
  });

  app.post("/api/reviews/:id/cancel", async (req) => {
    const { id } = parse(idParam, req.params);
    return s.roundtrip.cancelReview(req.principal, id);
  });

  app.get("/api/me/reviews", async (req) => {
    const u = requireUser(req);
    return s.roundtrip.myOpenReviews(u.id);
  });

  // ---- Webhooks (Projekt verwalten) ----

  // Geheime Felder (z. B. Webhook-Geheimnis) nie wieder ausliefern; die Oberfläche sieht nur, dass sie gesetzt sind
  const maskConfig = (format: string, config: Record<string, unknown> | null) => {
    const secret = new Set((s.integrations.registry.get(format)?.connection?.fields ?? []).filter((f) => f.type === "secret").map((f) => f.key));
    return Object.fromEntries(Object.entries(config ?? {}).map(([k, v]) => [k, secret.has(k) && v ? "••••" : v]));
  };
  const hookOut = (r: { id: string; url: string; format: string; events: string[]; active: boolean; config: Record<string, unknown> | null; created_at: Date; last_at: Date | null; last_status: number | null; last_error: string | null }, base: string) => ({
    id: r.id, url: r.url, format: r.format, events: r.events, active: r.active, config: maskConfig(r.format, r.config),
    ...(s.integrations.registry.get(r.format)?.tests?.hook ? { incoming: `${base}/api/hooks/tests/${r.id}` } : {}),
    createdAt: iso(r.created_at),
    lastAt: iso(r.last_at), lastStatus: r.last_status, lastError: r.last_error,
  });

  app.get("/api/projects/:id/webhooks", async (req) => {
    const { id } = parse(idParam, req.params);
    await s.access.requireProject(req.principal, id, "manage");
    const rows = await s.db.query<Parameters<typeof hookOut>[0]>("select * from webhooks where project_id = $1 order by created_at", [id]);
    return rows.map((r) => hookOut(r, baseUrl(s, req)));
  });

  app.post("/api/projects/:id/webhooks", async (req, reply) => {
    const { id } = parse(idParam, req.params);
    await s.access.requireProject(req.principal, id, "manage");
    const user = requireUser(req);
    const b = parse(z.object({
      url: z.url().max(1000).refine((u) => /^https?:\/\//.test(u), "Nur http(s)"),
      /** „moqli“ (signiert) oder die ID eines aktivierten Integrations-Plugins (docs/15) */
      format: z.string().regex(/^[a-z0-9][a-z0-9._-]{1,63}$/).default("moqli"),
      events: z.array(z.enum(WEBHOOK_EVENTS)).min(1).optional(),
      /** Token bzw. Schlüssel des Fremdsystems (falls das Plugin einen verlangt) */
      token: z.string().max(1000).optional(),
      /** weitere Felder laut Schema des Plugins */
      config: z.record(z.string(), z.string().max(250)).default({}),
    }), req.body);
    const project = await s.db.one<{ org_id: string }>("select org_id from projects where id = $1", [id]);
    let config: Record<string, string> = {};
    let events: string[];
    if (b.format === "moqli") events = b.events ?? [...WEBHOOK_EVENTS];
    else {
      const plugin = await s.integrations.validateConnection(project!.org_id, { plugin: b.format, url: b.url, secret: b.token ?? "", config: b.config });
      config = s.integrations.pickConfig(plugin, b.config);
      events = b.events ?? plugin.defaultEvents ?? (plugin.reviews && !plugin.notify ? TRACKER_EVENTS : [...WEBHOOK_EVENTS]);
    }
    try { await s.webhooks.check(b.url); } catch (e) { throw httpError(400, (e as Error).message); }
    const secret = b.format === "moqli" ? newWebhookSecret() : (b.token ?? "");
    const hookId = randomUUID();
    await s.db.query("insert into webhooks (id, project_id, url, format, secret, events, config, created_by) values ($1, $2, $3, $4, $5, $6, $7, $8)",
      [hookId, id, b.url, b.format, secret, events, JSON.stringify(config), user.id]);
    await s.audit(req.principal, { orgId: project?.org_id, action: "webhook.created", targetType: "project", targetId: id, data: { url: b.url, format: b.format, events } });
    reply.status(201);
    // Das Signaturgeheimnis wird nur jetzt angezeigt
    return { id: hookId, ...(b.format === "moqli" ? { secret } : {}) };
  });

  app.patch<{ Params: { id: string } }>("/api/webhooks/:id", async (req) => {
    const { id } = parse(idParam, req.params);
    const h = await s.db.one<{ project_id: string; org_id: string; format: string; config: Record<string, string> | null }>("select w.project_id, p.org_id, w.format, w.config from webhooks w join projects p on p.id = w.project_id where w.id = $1", [id]);
    if (!h) throw httpError(404, "Webhook nicht gefunden");
    await s.access.requireProject(req.principal, h.project_id, "manage");
    const b = parse(z.object({
      active: z.boolean().optional(), events: z.array(z.enum(WEBHOOK_EVENTS)).min(1).optional(),
      /** einzelne Felder des Plugins nachtragen oder ändern (leer = entfernen), z. B. das Geheimnis eines eingehenden Webhooks */
      config: z.record(z.string(), z.string().max(250)).optional(),
    }), req.body);
    let config: Record<string, string> | null = null;
    if (b.config) {
      const plugin = s.integrations.registry.get(h.format);
      if (!plugin?.connection?.fields?.length) throw httpError(400, "Diese Verbindung hat keine Felder");
      const fields = new Map(plugin.connection.fields.map((f) => [f.key, f]));
      config = { ...(h.config ?? {}) };
      for (const [k, raw] of Object.entries(b.config)) {
        const f = fields.get(k);
        if (!f) throw httpError(400, `Unbekanntes Feld „${k}“`);
        const v = raw.trim();
        if (!v) { if (f.required) throw httpError(400, `„${f.label}“ wird gebraucht.`); delete config[k]; continue; }
        if (f.pattern && !new RegExp(f.pattern).test(v)) throw httpError(400, f.patternMessage ?? `„${f.label}“ hat nicht die erwartete Form`);
        config[k] = v;
      }
    }
    await s.db.query("update webhooks set active = coalesce($2, active), events = coalesce($3, events), config = coalesce($4, config) where id = $1", [id, b.active ?? null, b.events ?? null, config ? JSON.stringify(config) : null]);
    if (config) await s.audit(req.principal, { orgId: h.org_id, action: "webhook.updated", targetType: "project", targetId: h.project_id, data: { id, fields: Object.keys(b.config!) } });
    return { ok: true };
  });

  // Zustellungsprotokoll (Welle 15.4): „Test senden“, letzte 20 Zustellungen, erneut senden
  const manageHook = async (req: { params: unknown; principal: Parameters<typeof s.access.requireProject>[0] }) => {
    const { id } = parse(idParam, req.params);
    const h = await s.db.one<{ project_id: string; org_id: string; url: string }>("select w.project_id, p.org_id, w.url from webhooks w join projects p on p.id = w.project_id where w.id = $1", [id]);
    if (!h) throw httpError(404, "Webhook nicht gefunden");
    await s.access.requireProject(req.principal, h.project_id, "manage");
    return { id, ...h };
  };

  app.get<{ Params: { id: string } }>("/api/webhooks/:id/deliveries", async (req) => {
    const h = await manageHook(req);
    return s.webhooks.deliveries(h.id);
  });

  app.post<{ Params: { id: string } }>("/api/webhooks/:id/test", async (req) => {
    const h = await manageHook(req);
    const user = requireUser(req);
    let d;
    try { d = await s.webhooks.test(h.id, { name: user.name }); } catch (e) { throw httpError(400, (e as Error).message); }
    await s.audit(req.principal, { orgId: h.org_id, action: "webhook.tested", targetType: "project", targetId: h.project_id, data: { url: h.url, status: d.status, error: d.error } });
    return d;
  });

  app.post<{ Params: { id: string; delivery: string } }>("/api/webhooks/:id/deliveries/:delivery/redeliver", async (req) => {
    const h = await manageHook(req);
    const { delivery } = parse(z.object({ delivery: z.uuid() }), { delivery: req.params.delivery });
    let d;
    try { d = await s.webhooks.redeliver(h.id, delivery); } catch (e) { throw httpError(404, (e as Error).message); }
    await s.audit(req.principal, { orgId: h.org_id, action: "webhook.redelivered", targetType: "project", targetId: h.project_id, data: { url: h.url, delivery, status: d.status, error: d.error } });
    return d;
  });

  app.delete<{ Params: { id: string } }>("/api/webhooks/:id", async (req, reply) => {
    const { id } = parse(idParam, req.params);
    const h = await s.db.one<{ project_id: string; url: string }>("select project_id, url from webhooks where id = $1", [id]);
    if (!h) throw httpError(404, "Webhook nicht gefunden");
    await s.access.requireProject(req.principal, h.project_id, "manage");
    await s.db.query("delete from webhooks where id = $1", [id]);
    await s.audit(req.principal, { action: "webhook.deleted", targetType: "project", targetId: h.project_id, data: { url: h.url } });
    return reply.status(204).send();
  });
  // ---- Änderungssätze (Vorschläge von Agenten) ----

  const csParam = z.object({ id: z.uuid(), cs: z.uuid() });

  app.get<{ Querystring: { status?: string } }>("/api/files/:id/changesets", async (req) => {
    const { id } = parse(idParam, req.params);
    const { status } = parse(z.object({ status: z.enum(["open", "applied", "discarded"]).optional() }), req.query);
    return s.changeSets.list(req.principal, id, status);
  });

  /** Vorschau gegen den aktuellen Live-Stand: neue Ebenen, Änderungen (entfernte Felder als null), Löschungen */
  app.get("/api/files/:id/changesets/:cs/preview", async (req) => {
    const { id, cs } = parse(csParam, req.params);
    const pv = await s.changeSets.preview(req.principal, id, cs);
    return {
      changeSet: pv.changeSet, error: pv.error,
      plan: pv.plan ? { created: pv.plan.created, updated: patchesForJson(pv.plan.updated), deleted: pv.plan.deleted, paths: pv.plan.paths, refs: pv.plan.refs, direct: pv.plan.direct, ...(pv.library ? { library: pv.library } : {}) } : null,
    };
  });

  app.post("/api/files/:id/changesets/:cs/apply", async (req) => {
    const { id, cs } = parse(csParam, req.params);
    return s.changeSets.apply(req.principal, id, cs);
  });

  app.post("/api/files/:id/changesets/:cs/discard", async (req) => {
    const { id, cs } = parse(csParam, req.params);
    const b = parse(z.object({ reason: z.string().max(1000).optional() }), req.body ?? {});
    return s.changeSets.discard(req.principal, id, cs, b.reason);
  });
}
