/**
 * Redmine als Ticketsystem (AI Factory): Adressen erkennen, Freigaben als Tickets, Anforderungen anlegen, verknüpfen
 * und abgleichen – gegen eine nachgebildete Redmine-REST-Schnittstelle.
 */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { IntegrationRegistry } from "../src/integrations/registry.ts";
import { deliverReview } from "../src/integrations/service.ts";
import type { Connection } from "../src/integrations/types.ts";
import { setup, testApp, type TestApp } from "./helpers.ts";

type Call = { method: string; url: string; key: string; body: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
const STATUSES = { issue_statuses: [{ id: 1, name: "Neu", is_closed: false }, { id: 3, name: "Gelöst", is_closed: false }, { id: 5, name: "Erledigt", is_closed: true }, { id: 6, name: "Abgewiesen", is_closed: true }] };
const TRACKERS = { trackers: [{ id: 1, name: "Bug" }, { id: 2, name: "Feature" }] };

const reg = new IntegrationRegistry();
const parseIssueUrl = (u: string) => reg.parseIssueUrl(u);
const connectionFor = (c: Connection[], l: { system: string; url: string }) => reg.connectionFor(c, l);

describe("Redmine-Adressen", () => {
  it("erkennt Tickets auch unter einem Unterpfad, ohne GitHub zu verdrängen", () => {
    expect(parseIssueUrl("https://redmine.firma.de/issues/4711")).toEqual({ system: "redmine", key: "4711", url: "https://redmine.firma.de/issues/4711" });
    expect(parseIssueUrl("https://intra.firma.de/redmine/issues/12/")).toMatchObject({ system: "redmine", key: "12" });
    expect(parseIssueUrl("https://github.com/firma/app/issues/12")?.system).toBe("github");
    const c = (url: string): Connection => ({ id: url, plugin: "redmine", url, secret: "k", config: { project: "web" } });
    const conns = [c("https://intra.firma.de/redmine"), c("https://redmine.firma.de/")];
    expect(connectionFor(conns, { system: "redmine", url: "https://intra.firma.de/redmine/issues/12" })?.id).toBe(conns[0]!.id);
    expect(connectionFor(conns, { system: "redmine", url: "https://redmine.firma.de/issues/1" })?.id).toBe(conns[1]!.id);
    expect(connectionFor(conns, { system: "redmine", url: "https://intra.firma.de/anders/issues/1" })).toBeUndefined();
  });

  it("Freigabe: Ticket mit Tracker und Frist, Entscheidung als Notiz, Abschluss mit geschlossenem Status", async () => {
    const calls: Call[] = [];
    const f = async (url: string, init: RequestInit) => {
      calls.push({ url, method: String(init.method), key: (init.headers as Record<string, string>)["x-redmine-api-key"]!, body: init.body ? JSON.parse(String(init.body)) : undefined });
      const body = url.endsWith("/trackers.json") ? TRACKERS : url.endsWith("/issue_statuses.json") ? STATUSES : url.endsWith("/issues.json") ? { issue: { id: 815 } } : undefined;
      return new Response(body ? JSON.stringify(body) : null, { status: body ? (url.endsWith("/issues.json") ? 201 : 200) : 204 });
    };
    const links = new Map<string, string>();
    const sql = {
      one: async (q: string, a: unknown[]) => (q.includes("external_key") ? (links.has(String(a[0])) ? { external_key: links.get(String(a[0])) } : undefined) : links.has(String(a[0])) ? {} : undefined),
      query: async (_q: string, a: unknown[]) => { links.set(String(a[0]), String(a[3])); return []; },
    } as never;
    const h = { id: "h1", url: "https://intra.firma.de/redmine/", secret: "api-key", plugin: "redmine", config: { project: "app-client", tracker: "Feature" } };
    const review = { id: "r1", title: "Startseite", version: 3, reviewers: [{ name: "Ida" }], status: "open", dueAt: "2026-12-01T00:00:00Z" };
    const base = { id: "e", at: "", project: { id: "p", name: "P" }, file: { id: "f", name: "App", version: 3, url: "https://moqli/file/f" } };
    await deliverReview(sql, reg, f, h, { ...base, event: "review.requested", data: { review, by: { name: "Olga" } } } as never);
    const created = calls.find((c) => c.url.endsWith("/issues.json"))!;
    expect(created).toMatchObject({ url: "https://intra.firma.de/redmine/issues.json", method: "POST", key: "api-key" });
    expect(created.body.issue).toMatchObject({ project_id: "app-client", subject: "Freigabe: Startseite", tracker_id: 2, due_date: "2026-12-01" });
    expect(created.body.issue.description).toContain("review=r1");
    expect(links.get("r1")).toBe("815");

    calls.length = 0;
    await deliverReview(sql, reg, f, h, { ...base, event: "review.decided", data: { review: { ...review, status: "approved" }, decision: "approved", comment: "passt", by: { name: "Ida" } } } as never);
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual(["GET https://intra.firma.de/redmine/issue_statuses.json", "PUT https://intra.firma.de/redmine/issues/815.json"]);
    expect(calls[1]!.body.issue).toMatchObject({ status_id: 5 });
    expect(calls[1]!.body.issue.notes).toContain("„passt“");

    // Änderungswunsch: nur Notiz, Status bleibt
    calls.length = 0;
    await deliverReview(sql, reg, f, h, { ...base, event: "review.decided", data: { review: { ...review, status: "changes_requested" }, decision: "changes_requested", by: { name: "Ida" } } } as never);
    expect(calls.map((c) => c.method)).toEqual(["PUT"]);
    expect(calls[0]!.body.issue.status_id).toBeUndefined();
  });
});

describe("Redmine-Verbindung im Projekt", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  const calls: Call[] = [];
  const api = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c)).on("end", () => {
      calls.push({ method: req.method!, url: req.url!, key: String(req.headers["x-redmine-api-key"]), body: raw ? JSON.parse(raw) : undefined });
      const send = (o: unknown, status = 200) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
      const u = req.url!.split("?")[0]!;
      if (u === "/rm/trackers.json") return send(TRACKERS);
      if (u === "/rm/issues.json" && req.method === "POST") return send({ issue: { id: 101, status: { id: 1, name: "Neu" } } }, 201);
      if (u === "/rm/issues/101.json") return send({ issue: { id: 101, subject: "Anmeldung", status: { id: 5, name: "Erledigt", is_closed: true } } });
      if (u === "/rm/issues/77.json") return send({ issue: { id: 77, subject: "Login-Maske", status: { id: 2, name: "In Bearbeitung" } } });
      send({ errors: ["unbekannt"] }, 404);
    });
  });
  beforeAll(async () => {
    t = await testApp({ webhookAllowPrivate: ["127.0.0.1"] });
    ctx = await setup(t.app);
    await new Promise<void>((r) => api.listen(0, "127.0.0.1", r));
  });
  afterAll(async () => { api.close(); await t.close(); });

  it("prüft die Angaben, legt Tickets zu Anforderungen an, verknüpft und gleicht ab", async () => {
    const base = `http://127.0.0.1:${(api.address() as AddressInfo).port}/rm`;
    const hooks = `/api/projects/${ctx.projectId}/webhooks`;
    await ctx.owner.put(`/api/orgs/${ctx.orgId}/integrations/redmine`, { enabled: true });
    expect((await ctx.owner.post(hooks, { url: base, format: "redmine", token: "k" })).json().error).toContain("Projektkennung");
    expect((await ctx.owner.post(hooks, { url: base, format: "redmine", token: "k", config: { project: "Mit Leerzeichen" } })).statusCode).toBe(400);
    const hook = await ctx.owner.post(hooks, { url: base, format: "redmine", token: "rm-key", config: { project: "app-client", tracker: "Feature" } });
    expect(hook.statusCode, hook.body).toBe(201);
    expect((await ctx.owner.get(hooks)).json()[0]).toMatchObject({ format: "redmine", events: ["review.requested", "review.decided", "review.cancelled"], config: { project: "app-client" } });

    const file = (await ctx.owner.post(`/api/projects/${ctx.projectId}/files/new`, { name: "App" })).json() as { id: string; pages: { id: string }[] };
    const made = (await ctx.owner.post("/api/q/propose_changes", { fileId: file.id, title: "Frame", apply: true, screenshot: false, ops: [
      { op: "create", ref: "f", type: "frame", parent: file.pages[0]!.id, props: { name: "Anmelden", width: 390, height: 844 } },
    ] })).json();
    const q = (name: string, input: Record<string, unknown>) => ctx.owner.post(`/api/q/${name}`, { fileId: file.id, ...input });
    const r = (await q("save_requirement", { nodeId: made.refs.f, title: "Anmeldung", story: "Als Sachbearbeiterin melde ich mich an.", criteria: [{ text: "Fehler bei falschem Passwort" }] })).json();
    const systems = (await q("list_requirements", {})).json().systems;
    expect(systems).toEqual([expect.objectContaining({ system: "redmine", target: expect.stringMatching(/^127\.0\.0\.1:\d+ · app-client$/) })]);

    const created = await q("create_issue", { requirementId: r.id, system: "redmine" });
    expect(created.statusCode, created.body).toBe(200);
    expect(created.json().issues[0]).toMatchObject({ system: "redmine", key: "101", url: `${base}/issues/101`, state: "Neu", closed: false });
    const post = calls.find((c) => c.url === "/rm/issues.json")!;
    expect(post.key).toBe("rm-key");
    expect(post.body.issue).toMatchObject({ project_id: "app-client", subject: "Anmeldung", tracker_id: 2 });
    expect(post.body.issue.description).toContain("- Fehler bei falschem Passwort");
    expect(post.body.issue.description).toContain(`/file/${file.id}?node=`);

    const linked = (await q("link_issue", { requirementId: r.id, url: `${base}/issues/77` })).json();
    expect(linked.issues.at(-1)).toMatchObject({ system: "redmine", key: "77", title: "Login-Maske", state: "In Bearbeitung", closed: false });

    const synced = (await q("sync_issues", {})).json();
    expect(synced).toMatchObject({ updated: 2, failed: 0 });
    expect(synced.requirements[0].issues.find((i: { key: string }) => i.key === "101")).toMatchObject({ state: "Erledigt", closed: true });
  });
});
