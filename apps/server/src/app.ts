/**
 * HTTP-Anwendung: REST-API, MCP-Endpunkt und (im Betrieb) die Web-App.
 */
import { watchLoopLag } from "./looplag.ts";
import { liveDocument, loadLiveDocument } from "./livedocument.ts";
import { loadForNodes, packageForNodes, savedForNodes } from "./scopedread.ts";
import { Autosave } from "./autosave.ts";
import { LiveDocs } from "./livedoc.ts";
import { ChangeSets } from "./changesets.ts";
import { ServerFonts } from "./textfonts.ts";
import { liveRoutes } from "./routes/live.ts";
import { existsSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { join, resolve } from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import cookie from "@fastify/cookie";
import multipart from "@fastify/multipart";
import fastifyStatic from "@fastify/static";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import { runMaintenance } from "./policies.ts";
import { Access, ANONYMOUS, httpError, maxRole, viaProject, type Principal } from "./access.ts";
import { Auth } from "./auth.ts";
import { BackupService } from "./backups.ts";
import { openBlobStore } from "./blobs.ts";
import { loadConfig, type Config } from "./config.ts";
import { openDatabase } from "./db.ts";
import { DocumentService, IMPORT_MEMORY_MB } from "./documents.ts";
import { EventHub } from "./events.ts";
import { createMcpServer } from "./mcp.ts";
import { queries, runQuery, type QueryContext } from "./queries.ts";
import { Mailer } from "./mailer.ts";
import { Notifications } from "./notifications.ts";
import { notificationRoutes } from "./routes/notifications.ts";
import { adminRoutes } from "./routes/admin.ts";
import { fileFontReport, fontRoutes } from "./routes/fonts.ts";
import { pluginRoutes } from "./routes/plugins.ts";
import { agentRoutes } from "./routes/agents.ts";
import { AgentRunner } from "./agentrunner.ts";
import { GoogleFonts } from "./fontreport.ts";
import { devRoutes } from "./routes/dev.ts";
import { versionRoutes } from "./routes/versions.ts";
import { fileIndexRoutes } from "./routes/fileindex.ts";
import { wholeFileRoutes } from "./routes/wholefile.ts";
import { wholeFileIndexRoutes } from "./routes/wholefileindex.ts";
import { branchRoutes } from "./routes/branches.ts";
import { designRuleRoutes } from "./routes/designrules.ts";
import { integrationRoutes } from "./routes/integrations.ts";
import { IntegrationRegistry } from "./integrations/registry.ts";
import { Integrations } from "./integrations/service.ts";
import { DesignRulesService } from "./designrules.ts";
import { scimRoutes } from "./routes/scim.ts";
import { aiRoutes } from "./routes/ai.ts";
import { AiService } from "./ai.ts";
import { CodeAgentService } from "./codeagent.ts";
import { codeAgentRoutes } from "./routes/codeagent.ts";
import { dumpRoutes } from "./dumpqueries.ts";
import { Secrets } from "./secrets.ts";
import { Mfa } from "./mfa.ts";
import { mfaRoutes } from "./routes/mfa.ts";
import { authConfigRoutes } from "./routes/authconfig.ts";
import { StorageReports } from "./orgadmin.ts";
import { manageRoutes } from "./routes/manage.ts";
import { fileRoutes, loadComment } from "./routes/files.ts";
import { commentRoutes } from "./routes/comments.ts";
import { libraryRoutes } from "./routes/libraries.ts";
import { templateRoutes } from "./routes/templates.ts";
import { browserRoutes } from "./routes/browser.ts";
import { feedbackRoutes } from "./routes/feedback.ts";
import { l10nRoutes } from "./routes/l10n.ts";
import { usabilityRoutes } from "./routes/usability.ts";
import { UsabilityTests } from "./usability.ts";
import { Branches } from "./branches.ts";
import { Requirements } from "./requirements.ts";
import { Feedback } from "./feedback.ts";
import { Libraries } from "./libraries.ts";
import { Trash } from "./trash.ts";
import { Repos } from "./repos.ts";
import { Releases } from "./releases.ts";
import { releaseRoutes } from "./routes/releases.ts";
import { Derivations } from "./derived.ts";
import { derivedRoutes } from "./routes/derived.ts";
import { repoRoutes } from "./routes/repos.ts";
import { Roundtrip } from "./roundtrip.ts";
import { Webhooks } from "./webhooks.ts";
import { DataFetcher, type DataFetchOptions } from "./datafetch.ts";
import { authRoutes } from "./routes/auth.ts";
import { oauthRoutes } from "./routes/oauth.ts";
import { orgRoutes } from "./routes/org.ts";
import { parse, requireUser, type Services } from "./services.ts";
import { buildInfo } from "./buildinfo.ts";
import { FileStore, type FileMeta } from "./storage.ts";

/** Bei „2FA erzwingen“ vor der Einrichtung erlaubt: Anmeldung, eigenes Konto (ohne Tokens), 2FA-Einrichtung */
/** Bei IP-Sperre erlaubt: eigenes Konto lesen, Anmelden/Abmelden, Stand */
const IP_BLOCKED_ALLOWED = /^\/api\/(me(\?.*)?$|auth\/|version$|health$)/;
const MFA_SETUP_ALLOWED = /^\/api\/(me(\/2fa(\/[^?]*)?|\/password)?(\?.*)?$|auth\/|version$|health$)/;

export interface AppOptions {
  config?: Partial<Config>; env?: NodeJS.ProcessEnv; logger?: boolean;
  /** für Tests: Endpunkte und fetch für Datenquellen */
  dataFetch?: Partial<DataFetchOptions>;
  /** für Tests: fetch für Google Fonts */
  fontFetch?: typeof fetch;
  /** Zeitgesteuerte Aufgaben (Sicherungen) starten – nur im Serverbetrieb. */
  background?: boolean;
  /** .fig-Importe in einem Worker-Thread mit eigenem Heap (Serverbetrieb; Tests importieren direkt) */
  isolateImports?: boolean;
  /** Aufteilen großer Dateien in Seiten-Y.Docs im Worker-Thread (Standard wie `isolateImports`; pagesplit.ts) */
  splitWorker?: boolean;
  /** Version aus dem Live-Stand im Worker-Thread rechnen (Standard wie `isolateImports`; savecompute.ts, Strang AF) */
  saveWorker?: boolean;
}

export async function buildApp(opts: AppOptions = {}): Promise<{ app: FastifyInstance; services: Services }> {
  const base = loadConfig(opts.env ?? process.env);
  const config: Config = { ...base, ...opts.config };
  // Eigenes Datenverzeichnis ohne eigene Datenbankangabe → eingebettete Datenbank darin
  const env = opts.env ?? process.env;
  if (opts.config?.dataDir && !opts.config.database && !env["DATABASE_URL"]) config.database = join(config.dataDir, "pg");
  if (opts.config?.dataDir && !opts.config.backup && !env["MOQLI_BACKUP_DIR"]) config.backup = { ...config.backup, dir: join(config.dataDir, "backups") };

  const app = Fastify({ logger: opts.logger ?? false, bodyLimit: 10 * 1024 * 1024, forceCloseConnections: true, trustProxy: !!config.publicUrl });
  const db = await openDatabase(config.database);
  const blobs = await openBlobStore(config.s3, config.dataDir);
  const files = new FileStore(db, blobs);
  const docs = new DocumentService(files, 4, { isolateImports: !!opts.isolateImports, saveWorker: opts.saveWorker ?? !!opts.isolateImports, budgetBytes: config.memory.docCacheMb * 1024 * 1024, log: (msg, err) => app.log.warn({ err }, msg) });
  const access = new Access(db);
  const auth = new Auth(db, config);
  const hub = new EventHub();
  const webhooks = new Webhooks(db, (msg, err) => app.log.warn({ err }, msg), undefined, undefined, config.webhookAllowPrivate);
  const services = {} as Services;
  const baseUrl = () => config.publicUrl ?? "http://localhost:4800";
  const mailer = new Mailer(db, { url: config.smtpUrl, from: config.mailFrom, baseUrl, log: (msg, err) => app.log.warn({ err }, msg) });
  const notifications = new Notifications({ sql: db, access, log: (msg, err) => app.log.warn({ err }, msg) });
  const roundtrip = new Roundtrip({
    sql: db, files, docs, access, hub, webhooks, mailer, notifications,
    audit: (p, e) => services.audit(p, e),
    baseUrl,
    loadComment: (id) => loadComment(db, id),
    loadLive: (id) => loadLiveDocument(docs, live, id),
    savedFor: (id, nodeIds) => savedForNodes({ docs, live, files }, id, nodeIds),
    saveLive: async (p, id, label): Promise<FileMeta | undefined> => {
      if (!(await live.dirty(id))) return undefined;
      const r: { file: FileMeta; version: number } | undefined = await live.commitIfChanged(p, id, (doc) => roundtrip.saveDocumentVersion(p, id, doc, label));
      return r?.file;
    },
  });
  const live = new LiveDocs({
    sql: db, blobs, files, access, hub, budgetBytes: config.memory.liveCacheMb * 1024 * 1024, fullDocument: (id) => docs.fullDocument(id),
    pageDocs: config.memory.pageDocs ?? "auto", compactPages: config.memory.compactPages,
    ...(config.memory.pageIdleSeconds !== undefined ? { pageIdleMs: config.memory.pageIdleSeconds * 1000 } : {}), log: (msg, err) => app.log.warn({ err }, msg),
    splitWorker: opts.splitWorker ?? !!opts.isolateImports, splitMemoryMb: IMPORT_MEMORY_MB,
    savedDocument: async (id, load) => {
      const l = load ? await docs.load(id) : docs.peekSettled(id);
      return l && { version: l.meta.version, document: l.document, children: l.children };
    },
  });
  const fonts = new ServerFonts({ sql: db, blobs });
  const googleFonts = config.googleFonts ? new GoogleFonts(config.googleFontsBase, opts.fontFetch) : undefined;
  const libraries = new Libraries({ sql: db, blobs, files, live, docs, access, hub, notifications });
  const changeSets = new ChangeSets({ sql: db, live, access, hub, fonts, libraries, audit: (p, e) => services.audit(p, e) });
  const secrets = new Secrets(config.secretKey);
  const mfa = new Mfa(db, secrets);
  const ai = new AiService({ config: config.ai, live, access, fonts, audit: (p, e) => services.audit(p, e), sql: db, secrets, allowPrivate: config.webhookAllowPrivate });
  const codeAgent = new CodeAgentService({ config: config.codingAgent, ai, access, live, audit: (p, e) => services.audit(p, e) });
  const backups = new BackupService(db, blobs, config.backup, (msg, err) => (err ? app.log.error({ err }, msg) : app.log.info(msg)));
  const feedback = new Feedback({ sql: db, blobs, access });
  const data = new DataFetcher({ allowPrivate: config.webhookAllowPrivate, graph: config.graph, ...(opts.dataFetch ?? {}) });
  const usability = new UsabilityTests({ sql: db, access, docs, audit: (p, e) => services.audit(p, e) });
  // Integrations-Plugins: eingebaute und externe aus MOQLI_PLUGIN_DIR
  const registry = new IntegrationRegistry();
  if (config.pluginDir) {
    const loaded = await registry.loadDir(config.pluginDir, (msg, err) => app.log.warn({ err }, msg));
    if (loaded.length) app.log.info(`Integrations-Plugins geladen: ${loaded.join(", ")}`);
  }
  webhooks.registry = registry;
  const integrations = new Integrations({ sql: db, access, registry, fetch: webhooks.safeFetch, audit: (p, e) => services.audit(p, e) });
  const requirements = new Requirements({ sql: db, files, access, hub, audit: (p, e) => services.audit(p, e), baseUrl, loadLive: async (id, nodeIds) => (await packageForNodes({ docs, live, files }, id, nodeIds)) ?? loadLiveDocument(docs, live, id), integrations });
  const designRules = new DesignRulesService({ sql: db, access, docs, audit: (p, e) => services.audit(p, e) });
  roundtrip.readyCheck = (fileId, projectId, nodeId) => designRules.checkReady(fileId, projectId, nodeId);
  const branches = new Branches({ sql: db, files, docs, live, access, hub, roundtrip, mailer, notifications, audit: (p, e) => services.audit(p, e) });
  const trash = new Trash({ sql: db, files, docs, hub, access, audit: (p, e) => services.audit(p, e) });
  const releases = new Releases({ sql: db, access, live, roundtrip, audit: (p, e) => services.audit(p, e), tag: (p, projectId, tag, message) => repos.createTag(p, projectId, tag, { message }) });
  const derivations = new Derivations({ sql: db, files, docs, live, access, hub, audit: (p, e) => services.audit(p, e) });
  const repos = new Repos({
    sql: db, access, secrets, roundtrip, baseUrl, fetch: webhooks.safeFetch, integrations, audit: (p, e) => services.audit(p, e),
    loadDoc: async (id) => { const meta = await files.get(id); return { document: await liveDocument(live, id), name: meta?.name ?? "", version: meta?.version ?? 0 }; },
  });
  const autosave = new Autosave({ live, roundtrip, auth }, config.autosave, (msg, err) => app.log.warn({ err }, msg));

  // automatisch ausgelöste KI-Agenten hören auf dieselben Ereignisse wie Webhooks
  const agentRunner = new AgentRunner({ sql: db, ai, comments: roundtrip, changeSets, audit: (p, e) => services.audit(p, e), log: (msg, err) => app.log.warn({ err }, msg),
    firstPage: async (id) => { const d = (await docs.load(id)).document; return (d.nodes[d.rootId] && Object.values(d.nodes).find((n) => n.type === "page" && n.parentId === d.rootId))?.id; } });
  webhooks.listen((event, body) => agentRunner.handle(event, body));
  docs.librariesOf = (id) => libraries.enabledFor(id);
  Object.assign(services, {
    config, db, blobs, secrets, mfa, files, docs, access, auth, hub, backups, webhooks, mailer, notifications, roundtrip, live, changeSets, autosave, ai, codeAgent, agentRunner, storage: new StorageReports({ sql: db, blobs }), libraries, feedback, data, usability, branches, requirements, integrations, designRules, fonts, googleFonts, trash, repos, releases, derivations,
    async audit(p, e) {
      await db.query("insert into audit_log (org_id, actor_id, actor_via, action, target_type, target_id, data) values ($1, $2, $3, $4, $5, $6, $7)",
        [e.orgId ?? null, p.user?.id ?? null, p.via, e.action, e.targetType ?? null, e.targetId ?? null, e.data === undefined ? null : JSON.stringify(e.data)]);
    },
    queryContext(principal: Principal, host?: string, mcp?: boolean): QueryContext {
      return {
        ...(mcp ? { mcp } : {}),
        baseUrl: config.publicUrl ?? (host ? `http://${host}` : baseUrl()),
        files, docs, access, principal, roundtrip, changeSets, feedback, live, fonts, data, usability, branches, requirements, backups, libraries, integrations,
        agents: hub,
        audit: (p, e) => services.audit(p, e),
        loadDoc: (id) => docs.loadCurrent(id, live),
        loadDocFor: (id, nodeIds, opts) => loadForNodes({ docs, live, files }, id, nodeIds, opts),
        async api<T>(method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", path: string, body?: unknown): Promise<T> {
          if (!path.startsWith("/api/")) throw new Error("Nur /api/…");
          const key = randomBytes(24).toString("base64url");
          internalCalls.set(key, principal);
          try {
            const res = await app.inject({ method, url: path, headers: { "x-moqli-internal": key, ...(host ? { host } : {}) }, ...(body !== undefined ? { payload: body as object } : {}) });
            if (res.statusCode === 204) return null as T;
            const json = res.body ? JSON.parse(res.body) as unknown : null;
            if (res.statusCode >= 400) throw httpError(res.statusCode, (json as { error?: string } | null)?.error ?? `HTTP ${res.statusCode}`);
            return json as T;
          } finally {
            internalCalls.delete(key);
          }
        },
        async fileFonts(fileId) {
          const { orgId } = await access.requireFile(principal, fileId, "read");
          return fileFontReport(services, googleFonts, orgId, fileId);
        },
        async visibleFiles() {
          if (!principal.user) return [];
          const projects = await db.query<{ id: string; name: string }>(
            // Entwürfe anderer (Welle 11.2) zählen nicht dazu, auch nicht für Admins; einzeln freigegebene Dateien schon
            "select p.id, p.name from projects p join org_members m on m.org_id = p.org_id and m.user_id = $1 where p.draft_of is null or p.draft_of = $1", [principal.user.id]);
          const roles = await access.projectRoles(principal.user, projects.map((p) => p.id));
          const names = new Map(projects.map((p) => [p.id, p.name]));
          const grants = await access.fileGrantRoles(principal.user);
          const listed = (await files.list([...roles.keys()]))
            .map((f) => ({ ...f, project: names.get(f.projectId) ?? "", role: maxRole(viaProject(roles.get(f.projectId), f.restricted), grants.get(f.id))! }))
            .filter((f) => f.role);
          // einzeln freigegebene Dateien aus Projekten ohne eigenes Recht (z. B. für Gäste)
          const seen = new Set(listed.map((f) => f.id));
          for (const [id, role] of grants) {
            if (seen.has(id)) continue;
            const f = await files.get(id);
            if (f) listed.push({ ...f, project: names.get(f.projectId) ?? "", role });
          }
          return listed;
        },
      };
    },
  } satisfies Services);

  // Erinnerungen an Freigaben mit Frist (stündlich)
  let reminders: NodeJS.Timeout | undefined;
  if (opts.background) {
    void backups.schedule(); autosave.schedule();
    // Live-Stände im falschen Knotenformat (nach einem Deploy) im Hintergrund umstellen (Strang AF)
    live.prepareAfterStart();
    // stündlich: Erinnerungen an Freigaben mit Frist; Wartung (abgelaufene Gastzugänge, Aufbewahrung des Protokolls)
    const hourly = () => {
      void roundtrip.remindDueReviews().catch((err) => app.log.warn({ err }, "Freigabe-Erinnerungen fehlgeschlagen"));
      void notifications.prune().catch((err) => app.log.warn({ err }, "Benachrichtigungen aufräumen fehlgeschlagen"));
      void trash.purgeExpired().then((r) => { if (r.files || r.projects) app.log.info(r, "Papierkorb geleert"); }, (err) => app.log.warn({ err }, "Papierkorb leeren fehlgeschlagen"));
      void runMaintenance(db, (p, e) => services.audit(p, e)).then((r) => { if (r.expired || r.auditDeleted) app.log.info(r, "Wartung"); }, (err) => app.log.warn({ err }, "Wartung fehlgeschlagen"));
    };
    reminders = setInterval(hourly, 3_600_000);
    setTimeout(hourly, 60_000).unref();
    reminders.unref();
  }
  app.addHook("onClose", async () => { live.close(); await agentRunner.idle(); await libraries.stats.stop(); backups.stop(); autosave.stop(); if (reminders) clearInterval(reminders); hub.close(); notifications.close(); await db.close(); });

  await app.register(cookie);
  await app.register(multipart, { limits: { fileSize: config.maxUploadMb * 1024 * 1024, files: 20 } });

  app.decorateRequest("principal", null as unknown as Principal);
  // Interne Aufrufe aus Abfragen/MCP (ctx.api): einmaliger Schlüssel → Principal des Aufrufers
  const internalCalls = new Map<string, Principal>();
  // Nicht in fremde Seiten einbetten (u. a. Schutz der OAuth-Zustimmung vor Clickjacking)
  // Ausnahme: Einbettung eines Prototyps (`?embed=1` an Freigabelink bzw. Datei) – zeigt nur den Player, ohne Sitzung
  // (Sitzungs-Cookies sind SameSite=Lax und gehen in fremden iframes nicht mit)
  // Blockaden des Eventloops mit den laufenden Anfragen ins Log (Lastbefund 29.11.2026)
  watchLoopLag(app, app.log);
  app.addHook("onSend", async (req, reply) => {
    const embed = !req.url.startsWith("/api/") && /^\/(s|file)\/[\w-]+(\?|$)/.test(req.url) && /[?&]embed=1(&|$)/.test(req.url);
    if (embed) reply.header("content-security-policy", "frame-ancestors *");
    else reply.header("x-frame-options", "DENY").header("content-security-policy", "frame-ancestors 'none'");
  });
  app.addHook("onRequest", async (req) => {
    req.principal = ANONYMOUS;
    if (!req.url.startsWith("/api/") && !req.url.startsWith("/mcp")) return;
    const internal = req.headers["x-moqli-internal"];
    if (internal !== undefined) {
      const p = typeof internal === "string" ? internalCalls.get(internal) : undefined;
      if (!p) throw httpError(403, "Ungültiger interner Aufruf");
      req.principal = p;
      return;
    }
    const p = await auth.principal({ authorization: req.headers.authorization }, req.cookies);
    req.principal = p;
    // Richtlinie „2FA erzwingen“: bis zur Einrichtung nur Anmeldung, eigenes Konto und 2FA-Einrichtung
    // Richtlinie „Zugriff nur aus diesen Netzen“ (Sitzungen und Tokens): außerhalb nur Konto, Abmelden und Stand
    if (p.user && p.via !== "system") {
      const org = await auth.ipBlockedBy(p.user.id, req.ip);
      if (org) {
        req.principal = { ...p, ipBlocked: org };
        if (!IP_BLOCKED_ALLOWED.test(req.url)) throw Object.assign(httpError(403, `Die Organisation „${org}“ erlaubt den Zugriff nur aus bestimmten Netzen. Deine Adresse ${req.ip} gehört nicht dazu – bitte über das Firmennetz bzw. VPN verbinden.`), { code: "IP_BLOCKED" });
      }
    }
    if (p.mfaSetup && !MFA_SETUP_ALLOWED.test(req.url)) throw Object.assign(httpError(403, "Deine Organisation verlangt die Zwei-Faktor-Anmeldung. Bitte zuerst einrichten."), { code: "MFA_SETUP_REQUIRED" });
    // Schutz gegen Cross-Site-Anfragen mit Cookie (zusätzlich zu SameSite=Lax)
    if (p.via === "session" && !["GET", "HEAD", "OPTIONS"].includes(req.method) && req.headers.origin) {
      const allowed = new Set([`${req.protocol}://${req.host}`, config.publicUrl].filter(Boolean));
      if (!allowed.has(req.headers.origin)) throw httpError(403, "Anfrage von fremder Herkunft abgelehnt");
    }
  });

  app.setErrorHandler((err: Error & { statusCode?: number; bearer?: boolean; code?: string }, req, reply) => {
    let status = err.statusCode && err.statusCode >= 400 ? err.statusCode : 500;
    if (err.code === "FST_REQ_FILE_TOO_LARGE") status = 413;
    if (status >= 500) req.log.error(err);
    if (status === 401 && (req.url.startsWith("/mcp") || err.bearer)) {
      // MCP-Clients finden darüber die OAuth-Anmeldung (RFC 9728)
      reply.header("www-authenticate", `Bearer realm="moqli", resource_metadata="${config.publicUrl ?? `${req.protocol}://${req.host}`}/.well-known/oauth-protected-resource/mcp"`);
    }
    // 502–504 sind Meldungen über Dienste dahinter (KI-Anbieter, Speicher) und für die Person verständlich
    const code = status < 500 && err.code && !err.code.startsWith("FST_") ? { code: err.code } : {};
    reply.status(status).send({ error: status >= 500 && ![502, 503, 504].includes(status) && process.env["NODE_ENV"] === "production" ? "Interner Fehler" : err.message, ...code });
  });

  app.get("/api/health", async () => ({ ok: true, db: db.kind, blobs: blobs.kind, version: buildInfo().commit }));
  /** Stand des Servers (Commit, Schema) für die Versionsanzeige – für angemeldete Personen */
  app.get("/api/version", async (req) => { requireUser(req); return buildInfo(); });

  authRoutes(app, services);
  mfaRoutes(app, services);
  authConfigRoutes(app, services);
  orgRoutes(app, services);
  fileRoutes(app, services);
  commentRoutes(app, services);
  libraryRoutes(app, services);
  repoRoutes(app, services);
  releaseRoutes(app, services);
  derivedRoutes(app, services);
  templateRoutes(app, services);
  browserRoutes(app, services);
  notificationRoutes(app, services);
  adminRoutes(app, services);
  fontRoutes(app, services);
  pluginRoutes(app, services);
  agentRoutes(app, services);
  devRoutes(app, services);
  versionRoutes(app, services);
  fileIndexRoutes(app, services);
  wholeFileRoutes(app, services);
  wholeFileIndexRoutes(app, services);
  branchRoutes(app, services);
  designRuleRoutes(app, services);
  integrationRoutes(app, services);
  liveRoutes(app, services);
  oauthRoutes(app, services);
  aiRoutes(app, services);
  codeAgentRoutes(app, services);
  dumpRoutes(app, services);
  scimRoutes(app, services);
  manageRoutes(app, services);
  feedbackRoutes(app, services);
  l10nRoutes(app, services);
  usabilityRoutes(app, services);

  // ---- Abfragen (gleiche Definition wie MCP) ----
  app.get("/api/q", async () => queries.map((q) => ({ name: q.name, title: q.title, description: q.description, action: q.action ?? "read" })));
  for (const q of queries) {
    const schema = z.object(q.input);
    app.post(`/api/q/${q.name}`, async (req, reply) => {
      const input = parse(schema, req.body) as Record<string, unknown>;
      const result = await runQuery(services.queryContext(req.principal, req.host), q, input);
      if ("image" in result) return reply.header("content-type", result.image.mimeType).send(Buffer.from(result.image.data, "base64"));
      if ("text" in result) return reply.header("content-type", "text/plain; charset=utf-8").send(result.text);
      return result.json;
    });
  }

  // ---- MCP (Streamable HTTP, zustandslos, Zugriffstoken) ----
  app.post("/mcp", async (req, reply) => {
    if (!req.principal.user) throw httpError(401, "MCP braucht ein Zugriffstoken: Authorization: Bearer mqk_… (anlegen unter Konto → Zugriffstokens)");
    const server = createMcpServer(services.queryContext(req.principal, req.host, true));
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    reply.raw.on("close", () => { void transport.close(); void server.close(); });
    await server.connect(transport);
    reply.hijack();
    await transport.handleRequest(req.raw, reply.raw, req.body);
  });
  const methodNotAllowed = async (_req: unknown, reply: { status(c: number): { send(b: unknown): unknown } }) =>
    reply.status(405).send({ jsonrpc: "2.0", error: { code: -32000, message: "Nur POST (zustandsloser Modus)" }, id: null });
  app.get("/mcp", methodNotAllowed);
  app.delete("/mcp", methodNotAllowed);

  // ---- Web-App (Produktion) ----
  const web = config.webDist ? resolve(config.webDist) : undefined;
  if (web && existsSync(web)) {
    await app.register(fastifyStatic, { root: web, wildcard: false });
    app.setNotFoundHandler((req, reply) => (req.url.startsWith("/api/") || req.url.startsWith("/mcp") ? reply.status(404).send({ error: "Nicht gefunden" }) : reply.sendFile("index.html")));
  }

  // Fastify-Instanzen sind "thenable" – deshalb als Objekt zurückgeben, nicht direkt.
  return { app, services };
}
