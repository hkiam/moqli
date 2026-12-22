import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { realFigFiles } from "../../../packages/io-figma/test/helpers.ts";
import { IntegrationRegistry } from "../src/integrations/registry.ts";
import { deliverReview } from "../src/integrations/service.ts";
import type { Connection } from "../src/integrations/types.ts";
import { member, multipartBody, setup, testApp, type TestApp } from "./helpers.ts";

const reg = new IntegrationRegistry();
const parseIssueUrl = (u: string) => reg.parseIssueUrl(u);
const connectionFor = (c: Connection[], l: { system: string; url: string }) => reg.connectionFor(c, l);

describe("Ticketadressen erkennen", () => {
  it("GitHub, GitLab, Jira, Azure DevOps", () => {
    expect(parseIssueUrl("https://github.com/firma/app/issues/12")).toEqual({ system: "github", key: "firma/app#12", url: "https://github.com/firma/app/issues/12" });
    expect(parseIssueUrl("https://github.com/firma/app/pull/3/")?.key).toBe("firma/app#3");
    expect(parseIssueUrl("https://gitlab.example.org/gruppe/sub/app/-/issues/7")).toMatchObject({ system: "gitlab", key: "gruppe/sub/app#7" });
    expect(parseIssueUrl("https://gitlab.example.org/gruppe/app/-/merge_requests/5")?.key).toBe("gruppe/app!5");
    expect(parseIssueUrl("https://firma.atlassian.net/browse/DES-42")).toEqual({ system: "jira", key: "DES-42", url: "https://firma.atlassian.net/browse/DES-42" });
    expect(parseIssueUrl("https://jira.firma.de/jira/browse/WEB-1")?.url).toBe("https://jira.firma.de/jira/browse/WEB-1");
    expect(parseIssueUrl("https://firma.atlassian.net/jira/software/projects/DES/boards/1?selectedIssue=DES-9")).toMatchObject({ system: "jira", key: "DES-9", url: "https://firma.atlassian.net/browse/DES-9" });
    expect(parseIssueUrl("https://dev.azure.com/org/Web/_workitems/edit/123")).toMatchObject({ system: "azure-devops", key: "123" });
    expect(parseIssueUrl("https://org.visualstudio.com/Web/_workitems/edit/9/")?.key).toBe("9");
    expect(parseIssueUrl("https://example.org/irgendwas")).toBeNull();
    expect(parseIssueUrl("kein link")).toBeNull();
  });

  it("passende Verbindung", () => {
    const c = (plugin: string, url: string): Connection => ({ id: url, plugin, url, secret: "s", config: {} });
    const conns = [c("github", "https://api.github.com/repos/firma/app/dispatches"), c("azure-devops", "https://dev.azure.com/org/Web"), c("gitlab", "https://gitlab.example.org/api/v4/projects/1")];
    expect(connectionFor(conns, { system: "github", url: "https://github.com/andere/x/issues/1" })?.id).toBe(conns[0]!.id);
    expect(connectionFor(conns, { system: "azure-devops", url: "https://dev.azure.com/ORG/Other/_workitems/edit/1" })?.id).toBe(conns[1]!.id);
    expect(connectionFor(conns, { system: "azure-devops", url: "https://dev.azure.com/fremd/Web/_workitems/edit/1" })).toBeUndefined();
    expect(connectionFor(conns, { system: "gitlab", url: "https://gitlab.com/a/b/-/issues/1" })).toBeUndefined();
  });
});

describe("Freigaben als GitLab-Issues", () => {
  it("anlegen, kommentieren, schließen", async () => {
    const calls: { url: string; method: string; body: any; token: string }[] = []; // eslint-disable-line @typescript-eslint/no-explicit-any
    const f = async (url: string, init: RequestInit) => {
      calls.push({ url, method: String(init.method), body: init.body ? JSON.parse(String(init.body)) : undefined, token: (init.headers as Record<string, string>)["private-token"]! });
      return new Response(JSON.stringify(url.endsWith("/issues") ? { iid: 9, web_url: "https://gitlab.example.org/g/app/-/issues/9" } : {}), { status: 201 });
    };
    const links = new Map<string, string>();
    const sql = {
      one: async (q: string, a: unknown[]) => (q.includes("external_key") ? (links.has(String(a[0])) ? { external_key: links.get(String(a[0])) } : undefined) : links.has(String(a[0])) ? {} : undefined),
      query: async (_q: string, a: unknown[]) => { links.set(String(a[0]), String(a[3])); return []; },
    } as never;
    const h = { id: "h1", url: "https://gitlab.example.org/api/v4/projects/g%2Fapp", secret: "gl", plugin: "gitlab", config: {} };
    const review = { id: "r1", title: "Startseite", version: 3, reviewers: [{ name: "Ida" }], status: "open", dueAt: "2026-12-01T00:00:00Z" };
    const base = { id: "e", at: "", project: { id: "p", name: "P" }, file: { id: "f", name: "App", version: 3, url: "https://moqli/file/f" } };
    await deliverReview(sql, reg, f, h, { ...base, event: "review.requested", data: { review, by: { name: "Olga" } } } as never);
    expect(calls[0]).toMatchObject({ url: "https://gitlab.example.org/api/v4/projects/g%2Fapp/issues", method: "POST", token: "gl" });
    expect(calls[0]!.body).toMatchObject({ title: "Freigabe: Startseite", labels: "moqli,freigabe", due_date: "2026-12-01" });
    expect(links.get("r1")).toBe("9");
    await deliverReview(sql, reg, f, h, { ...base, event: "review.decided", data: { review: { ...review, status: "approved" }, decision: "approved", by: { name: "Ida" } } } as never);
    expect(calls.slice(1).map((c) => [c.method, c.url.replace("https://gitlab.example.org/api/v4/projects/g%2Fapp", "")])).toEqual([["POST", "/issues/9/notes"], ["PUT", "/issues/9"]]);
    expect(calls[2]!.body).toEqual({ state_event: "close" });
  });
});

const figs = realFigFiles();
const pick = figs.find((f) => f.includes("HR Dashboard")) ?? figs[0];

describe.skipIf(!pick)("Anforderungen am Frame", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let file: string;
  let frame: string;
  const calls: { method: string; url: string; auth: string; token: string; body: any }[] = []; // eslint-disable-line @typescript-eslint/no-explicit-any
  // nachgebildete Schnittstellen
  const api = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c)).on("end", () => {
      const body = raw ? JSON.parse(raw) : undefined;
      calls.push({ method: req.method!, url: req.url!, auth: String(req.headers.authorization), token: String(req.headers["private-token"]), body });
      const send = (o: unknown, status = 200) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
      const u = req.url!.split("?")[0]!;
      if (u === "/gh/repos/firma/app/issues" && req.method === "POST") return send({ number: 31, html_url: "https://github.com/firma/app/issues/31" }, 201);
      if (u === "/gh/repos/firma/app/issues/31") return send({ title: "Login", state: "closed" });
      if (u === "/gl/api/v4/projects/gruppe%2Fapp/issues" && req.method === "POST") return send({ iid: 4, web_url: "https://GLHOST/gruppe/app/-/issues/4", references: { full: "gruppe/app#4" } }, 201);
      if (u === "/gl/api/v4/projects/gruppe%2Fapp/issues/4") return send({ title: "Login (GitLab)", state: "opened" });
      if (u === "/jira/rest/api/3/issue/DES-5") return send({ fields: { summary: "Anmeldung", status: { name: "In Arbeit", statusCategory: { key: "indeterminate" } } } });
      if (u === "/jira/rest/api/3/issue" && req.method === "POST") return send({ key: "DES-6" }, 201);
      if (u.startsWith("/org/proj/_apis/wit/workitems/$")) return send({ id: 77, fields: { "System.State": "New" }, _links: { html: { href: "https://dev.azure.com/org/proj/_workitems/edit/77" } } });
      if (u === "/org/proj/_apis/wit/workitems/77") return send({ fields: { "System.Title": "Anmeldung", "System.State": "Closed" } });
      send({ message: "unbekannt" }, 404);
    });
  });

  beforeAll(async () => {
    t = await testApp({ webhookAllowPrivate: ["127.0.0.1"] });
    ctx = await setup(t.app);
    await new Promise<void>((r) => api.listen(0, "127.0.0.1", r));
    const body = multipartBody("App.fig", readFileSync(pick!));
    file = (await t.app.inject({ method: "POST", url: `/api/projects/${ctx.projectId}/files`, headers: { cookie: ctx.owner.cookie, ...body.headers }, payload: body.payload })).json()[0].id;
    const outline = (await ctx.owner.post("/api/q/get_file_outline", { fileId: file, depth: 1 })).json();
    frame = (outline.pages ?? outline)[0]?.children?.find((c: { type: string }) => c.type === "frame")?.id;
    expect(frame).toBeTruthy();
  }, 120_000);
  afterAll(async () => { api.close(); await t.close(); });

  it("anlegen, abhaken, Rechte, Tickets verknüpfen, anlegen und abgleichen", async () => {
    const q = (name: string, input: Record<string, unknown>, c = ctx.owner) => c.post(`/api/q/${name}`, { fileId: file, ...input });
    const base = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;

    const created = await q("save_requirement", {
      nodeId: frame, title: "Anmeldung", story: "Als Nutzerin möchte ich mich anmelden, damit ich meine Daten sehe.",
      criteria: [{ text: "Fehlermeldung bei falschem Passwort" }, { text: "Passwort-vergessen-Link" }, { text: "  " }],
    });
    expect(created.statusCode, created.body).toBe(200);
    const r = created.json();
    expect(r).toMatchObject({ nodeId: frame, title: "Anmeldung", status: "open", issues: [] });
    expect(r.criteria.map((c: { text: string; done: boolean }) => [c.text, c.done])).toEqual([["Fehlermeldung bei falschem Passwort", false], ["Passwort-vergessen-Link", false]]);
    expect((await q("save_requirement", { nodeId: "gibt-es-nicht", title: "x" })).statusCode).toBe(404);
    expect((await q("save_requirement", { nodeId: frame })).statusCode).toBe(400);

    // Entwickeln-Rolle darf abhaken, aber nicht umformulieren
    const dev = await member(t.app, ctx.owner, ctx.orgId, "dev@example.org", "guest");
    expect((await ctx.owner.put(`/api/projects/${ctx.projectId}/grants`, { grants: [{ subjectType: "user", subjectId: dev.id, role: "developer" }] })).statusCode).toBe(200);
    expect((await q("save_requirement", { requirementId: r.id, title: "Umbenannt" }, dev.client)).statusCode).toBe(403);
    const tick = [{ id: r.criteria[0].id, text: r.criteria[0].text, done: true }, { id: r.criteria[1].id, text: r.criteria[1].text }];
    const ticked = await q("save_requirement", { requirementId: r.id, criteria: tick, status: "in_progress" }, dev.client);
    expect(ticked.statusCode, ticked.body).toBe(200);
    expect(ticked.json().criteria.map((c: { done: boolean }) => c.done)).toEqual([true, false]);
    expect(ticked.json().status).toBe("in_progress");

    // Verbindungen: GitHub (repository_dispatch-Adresse), GitLab, Jira, Azure DevOps
    const hooks = `/api/projects/${ctx.projectId}/webhooks`;
    expect((await ctx.owner.post(hooks, { url: `${base}/jira`, format: "jira", token: "t", config: { projectKey: "DES" } })).json().error).toContain("nicht aktiviert");
    for (const id of ["github", "gitlab", "jira", "azure-devops"]) expect((await ctx.owner.put(`/api/orgs/${ctx.orgId}/integrations/${id}`, { enabled: true })).statusCode).toBe(200);
    expect((await ctx.owner.post(hooks, { url: `${base}/gl/projects/1`, format: "gitlab", token: "gl" })).statusCode).toBe(400);
    for (const h of [
      { url: `${base}/gh/repos/firma/app/dispatches`, format: "github", token: "gh-token" },
      { url: `${base}/gl/api/v4/projects/gruppe%2Fapp`, format: "gitlab", token: "gl-token" },
      { url: `${base}/jira`, format: "jira", token: "jira-token", config: { projectKey: "DES", email: "design@example.org" } },
      { url: `${base}/org/proj`, format: "azure-devops", token: "ado-pat", config: { workItemType: "User Story" } },
    ]) expect((await ctx.owner.post(hooks, h)).statusCode).toBe(201);
    const list = (await q("list_requirements", { nodeId: frame })).json();
    expect(list.requirements).toHaveLength(1);
    expect(list.systems.map((s: { system: string }) => s.system)).toEqual(["github", "gitlab", "jira", "azure-devops"]);
    expect(list.systems[0].target).toBe("firma/app");

    // Ticket anlegen in jedem System
    const gh = (await q("create_issue", { requirementId: r.id, system: "github" })).json();
    expect(gh.issues[0]).toMatchObject({ system: "github", key: "firma/app#31", url: "https://github.com/firma/app/issues/31" });
    const ghCall = calls.find((c) => c.url === "/gh/repos/firma/app/issues")!;
    expect(ghCall.auth).toBe("Bearer gh-token");
    expect(ghCall.body.title).toBe("Anmeldung");
    expect(ghCall.body.body).toContain("- [x] Fehlermeldung bei falschem Passwort");
    expect(ghCall.body.body).toContain("- [ ] Passwort-vergessen-Link");
    expect(ghCall.body.body).toContain(`/file/${file}?node=`);

    const gl = (await q("create_issue", { requirementId: r.id, system: "gitlab" })).json();
    expect(gl.issues[1]).toMatchObject({ system: "gitlab", key: "gruppe/app#4" });
    expect(calls.find((c) => c.url.startsWith("/gl/") && c.method === "POST")!.token).toBe("gl-token");

    const jira = (await q("create_issue", { requirementId: r.id, system: "jira" })).json();
    expect(jira.issues[2]).toMatchObject({ system: "jira", key: "DES-6" });
    const jc = calls.find((c) => c.url === "/jira/rest/api/3/issue")!;
    expect(jc.body.fields).toMatchObject({ project: { key: "DES" }, issuetype: { name: "Story" }, summary: "Anmeldung", labels: ["moqli", "anforderung"] });
    expect(JSON.stringify(jc.body.fields.description)).toContain("bulletList");

    const ado = (await q("create_issue", { requirementId: r.id, system: "azure-devops" })).json();
    expect(ado.issues[3]).toMatchObject({ system: "azure-devops", key: "77" });
    const ac = calls.find((c) => c.url.startsWith("/org/proj/_apis/wit/workitems/$"))!;
    expect(ac.url).toContain("$User%20Story");
    expect(ac.body.find((o: { path: string }) => o.path === "/fields/Microsoft.VSTS.Common.AcceptanceCriteria").value).toContain("<li>Passwort-vergessen-Link</li>");

    // Vorhandenes Ticket verknüpfen: Jira-Adresse passt zur Verbindung (Rechner) → Titel und Stand abgefragt
    const jiraUrl = `${base}/jira/browse/DES-5`;
    const linked = (await q("link_issue", { requirementId: r.id, url: jiraUrl }, dev.client)).json();
    expect(linked.issues.at(-1)).toMatchObject({ system: "jira", key: "DES-5", title: "Anmeldung", state: "In Arbeit", closed: false });
    expect((await q("link_issue", { requirementId: r.id, url: "https://example.org/nix" })).statusCode).toBe(400);
    // Unbekannter Rechner: nur verknüpft, ohne Abfrage
    const plain = (await q("link_issue", { requirementId: r.id, url: "https://github.example.com/a/b/issues/2" })).json();
    expect(plain.issues.at(-1)).toEqual({ system: "github", key: "a/b#2", url: "https://github.example.com/a/b/issues/2" });

    // Abgleich: GitHub- und GitLab-Adressen zeigen auf github.com bzw. GLHOST und passen nicht zu den Testverbindungen
    // (bleiben unverändert); Azure DevOps passt über die Organisation, die Jira-Vorgänge liegen auf dem Testrechner
    calls.length = 0;
    const synced = (await q("sync_issues", {})).json();
    expect(synced.updated).toBe(2);
    expect(synced.failed).toBe(1); // DES-6 gibt es in der Nachbildung nicht zum Abfragen
    const issues = synced.requirements[0].issues as { key: string; closed?: boolean; state?: string; error?: string; syncedAt?: string }[];
    expect(issues.find((i) => i.key === "DES-5")?.state).toBe("In Arbeit");
    expect(issues.find((i) => i.key === "77")).toMatchObject({ state: "Closed", closed: true });
    expect(issues.find((i) => i.key === "firma/app#31")?.syncedAt).toBe(gh.issues[0].syncedAt);
    expect(issues.find((i) => i.key === "DES-6")?.error).toMatch(/HTTP 404/);
    expect(calls.map((c) => c.url.split("?")[0]).sort()).toEqual(["/jira/rest/api/3/issue/DES-5", "/jira/rest/api/3/issue/DES-6", "/org/proj/_apis/wit/workitems/77"]);

    // Lösen, Code-Erzeugung enthält die Anforderung, Löschen braucht Bearbeitungsrecht
    const un = (await q("link_issue", { requirementId: r.id, url: "a/b#2", remove: true })).json();
    expect(un.issues.some((i: { key: string }) => i.key === "a/b#2")).toBe(false);
    const code = (await q("generate_code", { nodeId: frame })).body;
    expect(code).toContain("Anforderung: Anmeldung");
    expect(code).toContain("   *   [x] Fehlermeldung bei falschem Passwort");
    expect(code).toContain("   * Hinweis: Anforderung: Anmeldung\n   *   Als Nutzerin");
    expect((await q("delete_requirement", { requirementId: r.id }, dev.client)).statusCode).toBe(403);
    expect((await q("delete_requirement", { requirementId: r.id })).statusCode).toBe(200);
    expect((await q("list_requirements", {})).json().requirements).toEqual([]);
  }, 120_000);
});
