/**
 * Integrations-Plugins (docs/15): Katalog, Aktivierung je Organisation, Formular-Prüfung aus dem Schema, externe
 * Plugins aus MOQLI_PLUGIN_DIR, Zustellung nur bei aktivem Plugin; OpenProject und Slack als eingebaute Plugins.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { slackMessage } from "../src/integrations/builtin/slack.ts";
import { checkPlugin, IntegrationRegistry } from "../src/integrations/registry.ts";
import { deliverReview } from "../src/integrations/service.ts";
import { member, setup, testApp, type TestApp } from "./helpers.ts";

type Call = { method: string; url: string; headers: Record<string, string>; body: any }; // eslint-disable-line @typescript-eslint/no-explicit-any

describe("Registry", () => {
  it("prüft die Form von Plugins", () => {
    expect(checkPlugin(undefined)).toMatch(/kein Objekt/);
    expect(checkPlugin({ api: 2 })).toMatch(/API-Version/);
    expect(checkPlugin({ api: 1, id: "moqli", name: "x", category: "chat", connection: { url: { placeholder: "x" } } })).toMatch(/ID/);
    expect(checkPlugin({ api: 1, id: "de.firma.x", name: "X", category: "chat", connection: { url: { placeholder: "x" } } })).toMatch(/Fähigkeit/);
    expect(checkPlugin({ api: 1, id: "de.firma.x", name: "X", category: "chat", connection: { url: { placeholder: "x" } }, notify: { message: () => ({ body: {} }) } })).toBeUndefined();
  });

  it("erkennt OpenProject-Adressen und ordnet Verbindungen zu", () => {
    const reg = new IntegrationRegistry();
    expect(reg.parseIssueUrl("https://op.firma.de/projects/app/work_packages/42/activity")).toEqual({ system: "openproject", key: "42", url: "https://op.firma.de/work_packages/42" });
    expect(reg.parseIssueUrl("https://op.firma.de/wp/7")).toMatchObject({ system: "openproject", key: "7" });
    expect(reg.parseIssueUrl("https://redmine.firma.de/issues/1")?.system).toBe("redmine");
    const c = { id: "c", plugin: "openproject", url: "https://op.firma.de", secret: "k", config: { project: "app" } };
    expect(reg.connectionFor([c], { system: "openproject", url: "https://op.firma.de/work_packages/42" })?.id).toBe("c");
    expect(reg.connectionFor([c], { system: "openproject", url: "https://anders.de/work_packages/42" })).toBeUndefined();
  });

  it("Slack-Nachricht mit Titel, Projekt und Link", () => {
    const m = slackMessage({ id: "1", event: "dev_status.changed", at: "", project: { id: "p", name: "App" }, file: { id: "f", name: "Login", version: 2, url: "https://moqli/file/f" }, data: { by: { name: "Ida" }, node: { name: "Start" }, status: "ready" } });
    expect(m.text).toContain("*Dev-Status geändert · Login*  ·  App");
    expect(m.text).toContain("„Start“ ist jetzt Bereit für Entwicklung");
    expect(m.text).toContain("<https://moqli/file/f|In Moqli öffnen>");
  });

  it("OpenProject: Arbeitspaket zur Freigabe, Kommentar und geschlossener Status mit lockVersion", async () => {
    const calls: Call[] = [];
    const f = async (url: string, init: RequestInit) => {
      calls.push({ url, method: String(init.method), headers: init.headers as Record<string, string>, body: init.body ? JSON.parse(String(init.body)) : undefined });
      const path = new URL(url).pathname;
      const body = path.endsWith("/types") ? { _embedded: { elements: [{ id: 1, name: "Task" }, { id: 6, name: "User story" }] } }
        : path.endsWith("/statuses") ? { _embedded: { elements: [{ id: 1, name: "New", isClosed: false }, { id: 12, name: "Rejected", isClosed: true }, { id: 13, name: "Closed", isClosed: true }] } }
        : path.endsWith("/work_packages") ? { id: 501, _links: { status: { title: "New" } } }
        : path.endsWith("/work_packages/501") ? { id: 501, lockVersion: 3 } : {};
      return new Response(JSON.stringify(body), { status: 200 });
    };
    const links = new Map<string, string>();
    const sql = {
      one: async (q: string, a: unknown[]) => (q.includes("external_key") ? (links.has(String(a[0])) ? { external_key: links.get(String(a[0])) } : undefined) : links.has(String(a[0])) ? {} : undefined),
      query: async (_q: string, a: unknown[]) => { links.set(String(a[0]), String(a[3])); return []; },
    } as never;
    const c = { id: "h", plugin: "openproject", url: "https://op.firma.de/", secret: "op-key", config: { project: "app", workItemType: "Task" } };
    const review = { id: "r1", title: "Startseite", version: 3, reviewers: [{ name: "Ida" }], status: "open", dueAt: "2026-12-01T00:00:00Z" };
    const base = { id: "e", at: "", project: { id: "p", name: "P" }, file: { id: "f", name: "App", version: 3, url: "https://moqli/file/f" } };
    const reg = new IntegrationRegistry();
    await deliverReview(sql, reg, f, c, { ...base, event: "review.requested", data: { review, by: { name: "Olga" } } } as never);
    const post = calls.find((x) => x.method === "POST")!;
    expect(post.url).toBe("https://op.firma.de/api/v3/projects/app/work_packages");
    expect(post.headers.authorization).toBe(`Basic ${Buffer.from("apikey:op-key").toString("base64")}`);
    expect(post.body).toMatchObject({ subject: "Freigabe: Startseite", dueDate: "2026-12-01", description: { format: "markdown" }, _links: { type: { href: "/api/v3/types/1" } } });
    expect(links.get("r1")).toBe("501");
    calls.length = 0;
    await deliverReview(sql, reg, f, c, { ...base, event: "review.decided", data: { review: { ...review, status: "approved" }, decision: "approved", by: { name: "Ida" } } } as never);
    expect(calls.map((x) => `${x.method} ${new URL(x.url).pathname}`)).toEqual([
      "POST /api/v3/work_packages/501/activities", "GET /api/v3/statuses", "GET /api/v3/work_packages/501", "PATCH /api/v3/work_packages/501",
    ]);
    expect(calls[3]!.body).toEqual({ lockVersion: 3, _links: { status: { href: "/api/v3/statuses/13" } } });
  });
});

describe("Integrationen in der Organisation", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  const pluginDir = mkdtempSync(join(tmpdir(), "moqli-plugins-"));
  const calls: Call[] = [];
  const api = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c)).on("end", () => {
      calls.push({ method: req.method!, url: req.url!, headers: req.headers as Record<string, string>, body: raw ? JSON.parse(raw) : undefined });
      res.writeHead(200, { "content-type": "application/json" }); res.end("{}");
    });
  });

  beforeAll(async () => {
    // externes Plugin: ein Ordner mit index.mjs und eine fehlerhafte Datei, die übersprungen wird
    mkdirSync(join(pluginDir, "rocket"));
    writeFileSync(join(pluginDir, "rocket", "index.mjs"), `export default {
      api: 1, id: "de.firma.rocket", name: "Rocket.Chat", description: "Meldungen nach Rocket.Chat", category: "chat", version: "1.0",
      connection: { url: { placeholder: "https://chat.firma.de/hooks/…" }, fields: [{ key: "channel", label: "Kanal", required: true, pattern: "^#", patternMessage: "Kanal mit # angeben" }] },
      notify: { message: (c, p) => ({ body: { channel: c.config.channel, text: p.event }, headers: { "x-rocket": "1" } }) },
    };`);
    // externer Repository-Anbieter (etwa Gitea): nur die Pflichtfunktionen
    writeFileSync(join(pluginDir, "gitea.mjs"), `export default {
      api: 1, id: "de.firma.gitea", name: "Gitea", description: "Gitea als Repository", category: "automation",
      connection: { url: { placeholder: "https://git.firma.de" } },
      repository: {
        form: { urlPlaceholder: "https://git.firma.de", repoPlaceholder: "org/app", tokenPlaceholder: "Token" },
        async probe(ctx, c) { await ctx.json(await ctx.fetch(c.url + "/api/v1/repos/" + c.repo, { method: "GET", headers: { authorization: "token " + c.token } }), "Gitea"); return { defaultBranch: "trunk" }; },
        async exists() { return true; },
        async read(ctx, c, path, ref) { return { text: "// " + path + "@" + ref }; },
        webUrl: (c, path, ref) => c.url + "/" + c.repo + "/src/branch/" + ref + "/" + path,
        tagUrl: (c, tag) => c.url + "/" + c.repo + "/releases/tag/" + tag,
      },
    };`);
    // eigenes Code-Ziel ohne Verbindung
    writeFileSync(join(pluginDir, "kern.mjs"), `export default {
      api: 1, id: "de.firma.kern", name: "Basis-Code", description: "Eigenes Designsystem", category: "export",
      codeExport: { label: "Basis", language: "tsx", snippet: (input, io) => ({ code: "// " + input.tree.node.name + " " + io.componentIdent(input.tree.node.name) + " " + (input.options.stil ?? "-"), warnings: ["Test"] }) },
    };`);
    writeFileSync(join(pluginDir, "kaputt.mjs"), "export default { api: 1, id: 'kaputt' };");
    t = await testApp({ webhookAllowPrivate: ["127.0.0.1"], pluginDir });
    ctx = await setup(t.app);
    await new Promise<void>((r) => api.listen(0, "127.0.0.1", r));
  });
  afterAll(async () => { api.close(); await t.close(); rmSync(pluginDir, { recursive: true, force: true }); });

  it("Katalog, Aktivierung mit Rechten und Protokoll, Verbindung nach Schema, Zustellung nur wenn aktiv", async () => {
    const cat = (await ctx.owner.get(`/api/orgs/${ctx.orgId}/integrations`)).json() as { id: string; source: string; enabled: boolean; capabilities: string[] }[];
    expect(cat.map((p) => p.id)).toEqual(["gitlab", "azure-devops", "jira", "openproject", "redmine", "github", "teams", "slack", "fluent-ui", "de.firma.gitea", "de.firma.kern", "de.firma.rocket"]);
    expect(cat.every((p) => !p.enabled)).toBe(true);
    expect(cat.find((p) => p.id === "de.firma.rocket")).toMatchObject({ source: "extern", capabilities: ["notify"] });
    expect(cat.find((p) => p.id === "jira")!.capabilities).toEqual(["issues", "reviews"]);

    const hooks = `/api/projects/${ctx.projectId}/webhooks`;
    const url = `http://127.0.0.1:${(api.address() as AddressInfo).port}/hook`;
    expect((await ctx.owner.post(hooks, { url, format: "de.firma.rocket", config: { channel: "#design" } })).json().error).toContain("nicht aktiviert");
    expect((await ctx.owner.post(hooks, { url, format: "gibt-es-nicht" })).statusCode).toBe(400);

    const m = await member(t.app, ctx.owner, ctx.orgId, "mia@example.org");
    expect((await m.client.put(`/api/orgs/${ctx.orgId}/integrations/slack`, { enabled: true })).statusCode).toBe(403);
    expect((await m.client.get(`/api/orgs/${ctx.orgId}/integrations`)).statusCode).toBe(200);
    expect((await ctx.owner.put(`/api/orgs/${ctx.orgId}/integrations/nix`, { enabled: true })).statusCode).toBe(404);
    const on = await ctx.owner.post("/api/q/set_integration", { orgId: ctx.orgId, plugin: "de.firma.rocket", enabled: true });
    expect(on.statusCode, on.body).toBe(200);
    expect(on.json().find((p: { id: string }) => p.id === "de.firma.rocket").enabled).toBe(true);
    expect((await ctx.owner.get(`/api/projects/${ctx.projectId}/integrations`)).json().map((p: { id: string }) => p.id)).toEqual(["de.firma.rocket"]);

    // Felder aus dem Schema: Pflicht und Muster; unbekannte Felder werden verworfen
    expect((await ctx.owner.post(hooks, { url, format: "de.firma.rocket" })).json().error).toContain("Kanal");
    expect((await ctx.owner.post(hooks, { url, format: "de.firma.rocket", config: { channel: "design" } })).json().error).toBe("Kanal mit # angeben");
    const ok = await ctx.owner.post(hooks, { url, format: "de.firma.rocket", config: { channel: "#design", fremd: "x" } });
    expect(ok.statusCode, ok.body).toBe(201);
    const listed = (await ctx.owner.get(hooks)).json()[0];
    expect(listed).toMatchObject({ format: "de.firma.rocket", config: { channel: "#design" } });
    expect(listed.config.fremd).toBeUndefined();
    expect(listed.events).toContain("version.created");

    // Zustellung mit Nachricht des Plugins
    await t.services.webhooks.emit(ctx.projectId, "comment.created", { data: { by: { name: "Ida" }, comment: { body: "Hallo" } } });
    await t.services.webhooks.idle();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.body).toEqual({ channel: "#design", text: "comment.created" });
    expect(calls[0]!.headers["x-rocket"]).toBe("1");

    // deaktiviert: Verbindung bleibt, wird aber nicht beliefert
    await ctx.owner.put(`/api/orgs/${ctx.orgId}/integrations/de.firma.rocket`, { enabled: false });
    await t.services.webhooks.emit(ctx.projectId, "comment.created", { data: { by: { name: "Ida" }, comment: { body: "Noch mal" } } });
    await t.services.webhooks.idle();
    expect(calls).toHaveLength(1);
    const after = (await ctx.owner.get(hooks)).json()[0];
    expect(after.lastError).toContain("deaktiviert");
    expect((await ctx.owner.get(`/api/orgs/${ctx.orgId}/integrations`)).json().find((p: { id: string }) => p.id === "de.firma.rocket").inUse).toBe(1);

    const audit = JSON.stringify((await ctx.owner.get(`/api/orgs/${ctx.orgId}/audit`)).json());
    expect(audit).toContain("integration.enabled");
    expect(audit).toContain("integration.disabled");
  });

  it("Repository-Anbieter als Plugin: nur aktiviert verbindbar, Quelltext über das Plugin, gesperrt nach Deaktivieren", async () => {
    const base = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
    const cat = (await ctx.owner.get(`/api/orgs/${ctx.orgId}/integrations`)).json() as { id: string; capabilities: string[]; repository?: { repoPlaceholder: string } }[];
    expect(cat.find((p) => p.id === "gitlab")!.capabilities).toContain("repository");
    expect(cat.find((p) => p.id === "de.firma.gitea")).toMatchObject({ capabilities: ["repository"], repository: { repoPlaceholder: "org/app" } });
    const repo = `/api/projects/${ctx.projectId}/repo`;
    const body = { provider: "de.firma.gitea", url: base, repo: "org/app", token: "t0k" };
    expect((await ctx.owner.put(repo, body)).json().error).toContain("nicht aktiviert");
    expect((await ctx.owner.put(repo, { ...body, provider: "de.firma.rocket" })).json().error).toContain("Unbekannter Repository-Anbieter");
    await ctx.owner.put(`/api/orgs/${ctx.orgId}/integrations/de.firma.gitea`, { enabled: true });
    const n = calls.length;
    const r = await ctx.owner.put(repo, body);
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().repo).toMatchObject({ provider: "de.firma.gitea", branch: "trunk" });
    expect(calls[n]).toMatchObject({ url: "/api/v1/repos/org/app", headers: { authorization: "token t0k" } });
    const file = (await ctx.owner.post(`/api/projects/${ctx.projectId}/files/new`, { name: "Code" })).json().id as string;
    expect((await ctx.owner.get(`/api/files/${file}/repo/code?path=src/a.ts`)).json()).toMatchObject({ content: "// src/a.ts@trunk", url: `${base}/org/app/src/branch/trunk/src/a.ts` });
    expect((await ctx.owner.get(`/api/orgs/${ctx.orgId}/integrations`)).json().find((p: { id: string }) => p.id === "de.firma.gitea").inUse).toBe(1);
    // ohne Fähigkeit search: klare Meldung statt Absturz
    expect((await ctx.owner.post(`${repo}/sync`, {})).json().error).toContain("nicht durchsuchen");
    await ctx.owner.put(`/api/orgs/${ctx.orgId}/integrations/de.firma.gitea`, { enabled: false });
    const off = await ctx.owner.get(`/api/files/${file}/repo/code?path=src/a.ts`);
    expect(off.statusCode).toBe(409);
    expect(off.json().error).toContain("deaktiviert");
  });

  it("Code-Ziele: Fluent UI 2 und eigene Ziele nur aktiviert, über generate_code und code-targets", async () => {
    const f = (await ctx.owner.post(`/api/projects/${ctx.projectId}/files/new`, { name: "Screens" })).json();
    const made = await ctx.owner.post("/api/q/propose_changes", { fileId: f.id, title: "Frame", apply: true, screenshot: false, ops: [
      { op: "create", ref: "a", type: "frame", parent: f.pages[0].id, props: { name: "Login Seite", width: 320, height: 200 } },
      { op: "create", type: "text", parent: "$a", props: { name: "Titel", text: "Willkommen" } },
    ] });
    const frame = made.json().refs.a as string;
    const gen = (target: string, options?: Record<string, string>) => ctx.owner.post("/api/q/generate_code", { fileId: f.id, nodeId: frame, target, ...(options ? { options } : {}) });
    expect((await gen("fluent-ui")).json().error).toContain("nicht aktiviert");
    expect((await gen("slack")).json().error).toContain("Unbekanntes Code-Ziel");
    expect((await ctx.owner.get(`/api/files/${f.id}/code-targets`)).json()).toEqual([]);
    for (const id of ["fluent-ui", "de.firma.kern"]) await ctx.owner.put(`/api/orgs/${ctx.orgId}/integrations/${id}`, { enabled: true });
    const targets = (await ctx.owner.get(`/api/files/${f.id}/code-targets`)).json();
    expect(targets.map((t: { id: string }) => t.id)).toEqual(["fluent-ui", "de.firma.kern"]);
    expect(targets[0]).toMatchObject({ label: "Fluent UI", builtin: true, options: [{ key: "i18n" }] });
    const fluent = await gen("fluent-ui");
    expect(fluent.statusCode, fluent.body).toBe(200);
    expect(fluent.body).toContain('from "@fluentui/react-components"');
    expect(fluent.body).toContain("export function LoginSeite()");
    expect(fluent.body).toContain(">Willkommen</Text>");
    expect((await gen("de.firma.kern", { stil: "kompakt" })).body).toBe("// Login Seite LoginSeite kompakt\n// Hinweise:\n// - Test\n");
    // eigene Komponente aus einer Bibliothek mit Code-Link → Import statt ausgeschriebener Ebenen
    const lib = (await ctx.owner.post(`/api/projects/${ctx.projectId}/files/new`, { name: "Acme-Bausteine" })).json();
    const karte = (await ctx.owner.post("/api/q/propose_changes", { fileId: lib.id, title: "Karte", apply: true, screenshot: false, ops: [
      { op: "create", ref: "k", type: "component", parent: lib.pages[0].id, props: { name: "Acme Karte", width: 200, height: 80 } },
      { op: "create", type: "text", parent: "$k", props: { name: "Titel", text: "Akte" } },
    ] })).json().refs.k as string;
    expect((await ctx.owner.post("/api/q/save_version", { fileId: lib.id })).statusCode).toBe(200);
    const link = await ctx.owner.put(`/api/files/${lib.id}/dev/${encodeURIComponent(karte)}`, { code: { component: "AcmeKarte", path: "@acme/ui" } });
    expect(link.statusCode, link.body).toBe(200);
    expect((await ctx.owner.post(`/api/files/${lib.id}/library`, {})).statusCode).toBe(200);
    expect((await ctx.owner.put(`/api/files/${f.id}/libraries/${lib.id}`, {})).statusCode).toBe(204);
    const used = await ctx.owner.post("/api/q/propose_changes", { fileId: f.id, title: "Karte", apply: true, screenshot: false, ops: [{ op: "instance", component: "Acme Karte", parent: frame }] });
    expect(used.statusCode, used.body).toBe(200);
    const links = (await ctx.owner.get(`/api/files/${f.id}/code-links`)).json() as Record<string, { component: string }>;
    expect(Object.values(links)).toEqual([expect.objectContaining({ component: "AcmeKarte", path: "@acme/ui" })]);
    const withLink = (await gen("fluent-ui")).body;
    expect(withLink).toContain('import { AcmeKarte } from "@acme/ui";');
    expect(withLink).toContain("<AcmeKarte />");
    // ganze Seite als Fluent-Projekt (ZIP, JSON, MCP); externes Ziel ohne project
    expect(targets[0].project).toBe(true);
    expect(targets[1].project).toBe(false);
    const proj = await ctx.owner.get(`/api/files/${f.id}/export/code/fluent-ui?page=${f.pages[0].id}&format=json&i18n=off`);
    expect(proj.statusCode, proj.body).toBe(200);
    expect(Object.keys(proj.json().files)).toEqual(expect.arrayContaining(["package.json", "src/App.tsx", "src/screens/LoginSeite.tsx", "public/manifest.webmanifest"]));
    expect(proj.json().files["src/screens/LoginSeite.tsx"]).toContain("<AcmeKarte />");
    expect(proj.json().files["README.md"]).toContain("`AcmeKarte` aus `@acme/ui`");
    const zip = await ctx.owner.get(`/api/files/${f.id}/export/code/fluent-ui?page=${f.pages[0].id}`);
    expect(zip.headers["content-type"]).toBe("application/zip");
    expect((await ctx.owner.get(`/api/files/${f.id}/export/code/de.firma.kern?page=${f.pages[0].id}`)).json().error).toContain("keine Projekte");
    const mcp = (await ctx.owner.post("/api/q/export_react_project", { fileId: f.id, pageId: f.pages[0].id, target: "fluent-ui", withFiles: false })).json();
    expect(mcp.downloadUrl).toContain("/export/code/fluent-ui?");
    expect(mcp.files).toContain("src/nav.tsx");
    // Code-Ziele brauchen keine Verbindung im Projekt
    const hook = await ctx.owner.post(`/api/projects/${ctx.projectId}/webhooks`, { url: "https://example.org/x", format: "fluent-ui" });
    expect(hook.json().error).toContain("braucht keine Verbindung");
  });
});
