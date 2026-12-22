import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { realFigFiles } from "../../../packages/io-figma/test/helpers.ts";
import { dueDateEvent } from "../src/mailer.ts";
import { mcp, member, multipartBody, setup, testApp, type TestApp } from "./helpers.ts";

const figs = realFigFiles();
const pick = figs.find((f) => f.includes("HR Dashboard")) ?? figs[0];

describe.skipIf(!pick)("Freigaben in Jira, Azure DevOps und Outlook", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let file: string;
  const calls: { method: string; url: string; auth: string; type: string; body: any }[] = []; // eslint-disable-line @typescript-eslint/no-explicit-any
  // nachgebildete Schnittstellen von Jira Cloud und Azure DevOps
  const api = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c)).on("end", () => {
      const body = raw ? JSON.parse(raw) : undefined;
      calls.push({ method: req.method!, url: req.url!, auth: String(req.headers.authorization), type: String(req.headers["content-type"]), body });
      const send = (o: unknown, status = 200) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
      const u = req.url!;
      if (u === "/jira/rest/api/3/issue") return send({ id: "10001", key: "DES-7" }, 201);
      if (u.endsWith("/transitions") && req.method === "GET") return send({ transitions: [{ id: "11", name: "In Arbeit", to: { statusCategory: { key: "indeterminate" } } }, { id: "31", name: "Fertig", to: { statusCategory: { key: "done" } } }] });
      if (u.startsWith("/jira/")) return send({}, 201);
      if (u.startsWith("/org/proj/_apis/wit/workitems/$")) return send({ id: 42, _links: { html: { href: "https://dev.azure.com/org/proj/_workitems/edit/42" } } });
      if (u.startsWith("/org/proj/_apis/wit/")) return send({ id: 1 });
      send({ message: "unbekannt" }, 404);
    });
  });

  beforeAll(async () => {
    t = await testApp({ webhookAllowPrivate: ["127.0.0.1"], smtpUrl: "json:" });
    ctx = await setup(t.app);
    await new Promise<void>((r) => api.listen(0, "127.0.0.1", r));
    const body = multipartBody("App.fig", readFileSync(pick!));
    const r = await t.app.inject({ method: "POST", url: `/api/projects/${ctx.projectId}/files`, headers: { cookie: ctx.owner.cookie, ...body.headers }, payload: body.payload });
    file = r.json()[0].id;
  }, 120_000);
  afterAll(async () => { api.close(); await t.close(); });

  it("legt Tickets an, kommentiert Entscheidungen, schließt ab und erinnert an Fristen", async () => {
    const port = (api.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;
    const hooks = `/api/projects/${ctx.projectId}/webhooks`;
    for (const id of ["jira", "azure-devops"]) await ctx.owner.put(`/api/orgs/${ctx.orgId}/integrations/${id}`, { enabled: true });
    // Pflichtangaben
    expect((await ctx.owner.post(hooks, { url: `${base}/jira`, format: "jira", token: "t" })).statusCode).toBe(400);
    expect((await ctx.owner.post(hooks, { url: `${base}/jira`, format: "jira", config: { projectKey: "DES" } })).statusCode).toBe(400);
    expect((await ctx.owner.post(hooks, { url: `${base}/org`, format: "azure-devops", token: "pat" })).statusCode).toBe(400);
    const jira = await ctx.owner.post(hooks, { url: `${base}/jira`, format: "jira", token: "jira-token", config: { projectKey: "DES", email: "design@example.org" } });
    expect(jira.statusCode, jira.body).toBe(201);
    expect(jira.json().secret).toBeUndefined();
    expect((await ctx.owner.post(hooks, { url: `${base}/org/proj`, format: "azure-devops", token: "ado-pat" })).statusCode).toBe(201);
    const listed = (await ctx.owner.get(hooks)).json();
    expect(listed.map((h: { format: string; events: string[] }) => [h.format, h.events])).toEqual([
      ["jira", ["review.requested", "review.decided", "review.cancelled"]], ["azure-devops", ["review.requested", "review.decided", "review.cancelled"]],
    ]);
    expect(listed[0].config).toMatchObject({ projectKey: "DES" });
    expect(JSON.stringify(listed)).not.toContain("jira-token");

    const dev = await member(t.app, ctx.owner, ctx.orgId, "pruefer@example.org");
    const req = await ctx.owner.post(`/api/files/${file}/reviews`, { title: "Startseite", description: "Bitte Farben prüfen", reviewers: [dev.id], dueAt: "2031-03-04T10:00:00Z" });
    expect(req.statusCode, req.body).toBe(201);
    const reviewId = req.json().id as string;
    await t.services.webhooks.idle();
    await t.services.mailer.idle();

    // Jira: Vorgang mit Basic-Auth (E-Mail + Token), ADF-Beschreibung, Fälligkeit
    const jc = calls.find((c) => c.url === "/jira/rest/api/3/issue")!;
    expect(jc.auth).toBe(`Basic ${Buffer.from("design@example.org:jira-token").toString("base64")}`);
    expect(jc.body.fields).toMatchObject({ project: { key: "DES" }, issuetype: { name: "Task" }, summary: "Freigabe: Startseite", duedate: "2031-03-04", labels: ["moqli", "freigabe"] });
    expect(JSON.stringify(jc.body.fields.description)).toContain("Bitte Farben prüfen");
    expect(JSON.stringify(jc.body.fields.description)).toContain(`review=${reviewId}`);
    // Azure DevOps: Work Item als JSON-Patch mit PAT
    const ac = calls.find((c) => c.url.startsWith("/org/proj/_apis/wit/workitems/$Task"))!;
    expect(ac.type).toBe("application/json-patch+json");
    expect(ac.auth).toBe(`Basic ${Buffer.from(":ado-pat").toString("base64")}`);
    expect(ac.body.find((o: { path: string }) => o.path === "/fields/System.Title").value).toBe("Freigabe: Startseite");
    // Verknüpfung an der Freigabe
    const r1 = (await ctx.owner.get(`/api/files/${file}/reviews`)).json()[0];
    expect(r1.issues).toEqual([
      { system: "jira", key: "DES-7", url: `${base}/jira/browse/DES-7` },
      { system: "azure-devops", key: "42", url: "https://dev.azure.com/org/proj/_workitems/edit/42" },
    ]);
    // Outlook: Kalendereintrag für die Frist in der Mail an die prüfende Person
    const mail = t.services.mailer.sent.find((m) => m.to === "pruefer@example.org" && m.subject.startsWith("Freigabe angefordert"))!;
    expect(mail.ics).toContain("DTSTART;VALUE=DATE:20310304");
    expect(mail.ics).toContain(`UID:review-${reviewId}@moqli`);

    // Entscheidung: Kommentar und Abschluss
    calls.length = 0;
    expect((await dev.client.post(`/api/reviews/${reviewId}/decision`, { decision: "approved", comment: "passt so" })).statusCode).toBe(200);
    await t.services.webhooks.idle();
    expect(calls.map((c) => `${c.method} ${c.url.replace(/\?.*/, "")}`).sort()).toEqual([
      "GET /jira/rest/api/3/issue/DES-7/transitions", "PATCH /org/proj/_apis/wit/workitems/42",
      "POST /jira/rest/api/3/issue/DES-7/comment", "POST /jira/rest/api/3/issue/DES-7/transitions", "POST /org/proj/_apis/wit/workItems/42/comments",
    ]);
    expect(calls.find((c) => c.url.endsWith("/transitions") && c.method === "POST")!.body).toEqual({ transition: { id: "31" } });
    expect(calls.find((c) => c.method === "PATCH")!.body).toEqual([{ op: "add", path: "/fields/System.State", value: "Done" }]);
    expect(JSON.stringify(calls.find((c) => c.url.includes("/comment"))!.body)).toContain("passt so");

    // Erinnerung vor der Frist (einmal) und Rückzug
    const soon = new Date(Date.now() + 3_600_000).toISOString();
    const r2 = (await ctx.owner.post(`/api/files/${file}/reviews`, { title: "Dialog", reviewers: [dev.id], dueAt: soon })).json();
    await t.services.webhooks.idle();
    expect(await t.services.roundtrip.remindDueReviews()).toBe(1);
    expect(await t.services.roundtrip.remindDueReviews()).toBe(0);
    await t.services.mailer.idle();
    expect(t.services.mailer.sent.some((m) => m.to === "pruefer@example.org" && m.subject === "Erinnerung: Freigabe „Dialog“")).toBe(true);
    calls.length = 0;
    expect((await ctx.owner.post(`/api/reviews/${r2.id}/cancel`, {})).json().status).toBe("cancelled");
    await t.services.webhooks.idle();
    expect(calls.find((c) => c.method === "PATCH")!.body[0].value).toBe("Removed");
    await t.services.mailer.idle();
    expect(t.services.mailer.sent.some((m) => m.subject === "Freigabe zurückgezogen: Dialog")).toBe(true);

    // Agent fordert per MCP eine Freigabe an (Prüfende per E-Mail)
    const tok = (await ctx.owner.post("/api/me/tokens", { name: "agent", scopes: ["read", "write"] })).json().token as string;
    const res = (await mcp(t.app, tok, "tools/call", { name: "request_review", arguments: { fileId: file, title: "Umsetzung prüfen", reviewers: ["Pruefer@example.org"] } })).json().result;
    expect(res.isError, res.content[0].text).toBeFalsy();
    expect(JSON.parse(res.content[0].text)).toMatchObject({ title: "Umsetzung prüfen", requestedVia: "token", reviewers: [{ id: dev.id }] });
    const bad = (await mcp(t.app, tok, "tools/call", { name: "request_review", arguments: { fileId: file, title: "x", reviewers: ["niemand@example.org"] } })).json().result;
    expect(bad.isError).toBe(true);
    await t.services.webhooks.idle();
  }, 120_000);

  it("Kalendereintrag: ganztägig, maskiert, gefaltet", () => {
    const ics = dueDateEvent({ uid: "x", title: "Freigabe fällig: A, B; C", due: "2030-12-31T23:00:00Z", url: "https://moqli.example/file/" + "x".repeat(100) }, new Date("2030-01-01T00:00:00Z"));
    expect(ics).toContain("DTSTART;VALUE=DATE:20301231\r\nDTEND;VALUE=DATE:20310101");
    expect(ics).toContain(String.raw`SUMMARY:Freigabe fällig: A\, B\; C`);
    expect(ics.split("\r\n").every((l) => Buffer.byteLength(l) <= 75)).toBe(true);
  });
});
