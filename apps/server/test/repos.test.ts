/**
 * Repository-Verbindung je Projekt (lesend) gegen ein nachgebildetes GitLab: Verbindung prüfen, Code-Links prüfen,
 * Quelltext lesen, MRs am Frame (Webhook und Abgleich), gemergter MR setzt den Frame auf „umgesetzt“.
 */
import { createServer } from "node:http";
import { createHmac } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { moqliRefs, repoPath } from "../src/repos.ts";
import { member, setup, testApp, type TestApp } from "./helpers.ts";

describe("Repository-Verbindung", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let base = "";
  let file = "", frame = "", second = "";
  const tokens: string[] = [];
  const gl = createServer((req, res) => {
    tokens.push(String(req.headers["private-token"]));
    const send = (o: unknown, status = 200, type = "application/json") => { res.writeHead(status, { "content-type": type }); res.end(type === "application/json" ? JSON.stringify(o) : String(o)); };
    const u = req.url!;
    const P = "/api/v4/projects/grp%2Fapp";
    if (req.headers["private-token"] !== "glpat-test") return send({ message: "401" }, 401);
    if (u === P) return send({ default_branch: "develop" });
    if (u === `${P}/repository/files/web%2Fsrc%2FButton.tsx?ref=develop`) return send({}, 200);
    if (u === `${P}/repository/files/web%2Fsrc%2FButton.tsx/raw?ref=develop`) return send("export function Button() { return <button />; }", 200, "text/plain");
    if (u.startsWith(`${P}/merge_requests?search=${file}`)) return send([{ iid: 12, title: "Knopf umsetzen", description: `Siehe http://localhost:4800/file/${file}?node=${encodeURIComponent(second)}`, web_url: `${base}/grp/app/-/merge_requests/12`, state: "merged", author: { name: "Dana" } }]);
    if (u.startsWith(`${P}/merge_requests?`)) return send([]);
    send({ message: "404" }, 404);
  });

  beforeAll(async () => {
    t = await testApp({ webhookAllowPrivate: ["127.0.0.1"] });
    ctx = await setup(t.app);
    for (const id of ["gitlab", "github"]) await ctx.owner.put(`/api/orgs/${ctx.orgId}/integrations/${id}`, { enabled: true });
    await new Promise<void>((r) => gl.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(gl.address() as { port: number }).port}`;
    const f = (await ctx.owner.post(`/api/projects/${ctx.projectId}/files/new`, { name: "Screens" })).json();
    file = f.id;
    const r = await ctx.owner.post("/api/q/propose_changes", { fileId: file, title: "Frames", apply: true, screenshot: false, ops: [
      { op: "create", ref: "a", type: "frame", parent: f.pages[0].id, props: { name: "Login", width: 300, height: 200 } },
      { op: "create", ref: "b", type: "frame", parent: f.pages[0].id, props: { name: "Liste", width: 300, height: 200 } },
    ] });
    frame = r.json().refs.a; second = r.json().refs.b;
    await ctx.owner.post(`/api/files/${file}/versions/live`, {});
  });
  afterAll(async () => { gl.close(); await t.close(); });

  it("erkennt Moqli-Verweise und schützt Pfade", () => {
    expect(moqliRefs("Fix für https://moqli.example/file/0f8fad5b-d9cb-469f-a165-70867728950e?page=x&node=12%3A34 und moqli:0F8FAD5B-D9CB-469F-A165-70867728950E#5:6, dazu https://moqli.example/file/0f8fad5b-d9cb-469f-a165-70867728950e"))
      .toEqual([
        { fileId: "0f8fad5b-d9cb-469f-a165-70867728950e", nodeId: "12:34" },
        { fileId: "0f8fad5b-d9cb-469f-a165-70867728950e", nodeId: "5:6" },
        { fileId: "0f8fad5b-d9cb-469f-a165-70867728950e", nodeId: null },
      ]);
    expect(repoPath("apps/web/", "./src/a.ts")).toBe("apps/web/src/a.ts");
    expect(() => repoPath("", "../geheim")).toThrow();
  });

  it("verbindet, prüft Links, liest Quelltext, verarbeitet Webhook und Abgleich", async () => {
    // ohne Verbindung: klare Meldung
    expect((await ctx.owner.get(`/api/files/${file}/repo/links`)).json()).toMatchObject({ code: "no-repo" });
    // falsches Token → Verbindung schlägt fehl
    let r = await ctx.owner.put(`/api/projects/${ctx.projectId}/repo`, { provider: "gitlab", url: base, repo: "grp/app", token: "falsch" });
    expect(r.statusCode).toBe(400);
    expect(r.json().error).toContain("Token");
    r = await ctx.owner.put(`/api/projects/${ctx.projectId}/repo`, { provider: "gitlab", url: `${base}/`, repo: "/grp/app.git", root: "web", token: "glpat-test" });
    expect(r.statusCode, r.body).toBe(200);
    const cfg = r.json().repo;
    expect(cfg).toMatchObject({ provider: "gitlab", url: base, repo: "grp/app", branch: "develop", root: "web", hasToken: true, webhookUrl: `http://localhost:4800/api/hooks/git/${ctx.projectId}` });
    expect(cfg.webhookSecret).toHaveLength(48);
    // Token wird nie ausgeliefert; Mitglieder ohne Verwaltung sehen kein Geheimnis
    expect(JSON.stringify((await ctx.owner.get(`/api/projects/${ctx.projectId}/repo`)).json())).not.toContain("glpat-test");
    const mia = await member(t.app, ctx.owner, ctx.orgId, "mia@example.org");
    expect((await mia.client.get(`/api/projects/${ctx.projectId}/repo`)).json().repo.webhookSecret).toBeUndefined();
    expect((await mia.client.put(`/api/projects/${ctx.projectId}/repo`, { provider: "gitlab", url: base, repo: "grp/app" })).statusCode).toBe(403);
    // Token im Klartext nicht in der Datenbank, wenn ein Schlüssel gesetzt ist – hier ohne Schlüssel: zumindest gespeichert
    expect((await t.services.db.one<{ token: string }>("select token from project_repos where project_id = $1", [ctx.projectId]))?.token).toBeTruthy();

    // Code-Links: einer gibt es, einer nicht
    await ctx.owner.put(`/api/files/${file}/dev/${encodeURIComponent(frame)}`, { status: "ready", code: { path: "src/Button.tsx", component: "Button" } });
    await ctx.owner.put(`/api/files/${file}/dev/${encodeURIComponent(second)}`, { status: "in_progress", code: { path: "src/Fehlt.tsx" } });
    const links = (await ctx.owner.get(`/api/files/${file}/repo/links`)).json();
    expect(links).toEqual(expect.arrayContaining([
      { nodeId: frame, path: "src/Button.tsx", ok: true, url: `${base}/grp/app/-/blob/develop/web/src/Button.tsx` },
      expect.objectContaining({ nodeId: second, ok: false }),
    ]));
    // Quelltext über den Code-Link und per MCP
    expect((await ctx.owner.get(`/api/files/${file}/repo/code?nodeId=${encodeURIComponent(frame)}`)).json()).toMatchObject({ path: "web/src/Button.tsx", ref: "develop", content: expect.stringContaining("Button") });
    expect((await ctx.owner.get(`/api/files/${file}/repo/code?path=../x`)).statusCode).toBe(400);
    const mcp = (await ctx.owner.post("/api/q/get_code", { fileId: file, nodeId: frame })).body;
    expect(mcp).toContain("export function Button");

    // eingehender Webhook: falsches Geheimnis, dann MR geöffnet und gemergt
    const hook = (body: unknown, token = cfg.webhookSecret, event = "Merge Request Hook") =>
      t.app.inject({ method: "POST", url: `/api/hooks/git/${ctx.projectId}`, headers: { "content-type": "application/json", "x-gitlab-token": token, "x-gitlab-event": event }, payload: JSON.stringify(body) });
    const mr = (state: string) => ({ object_attributes: { iid: 7, title: "Login-Maske", description: `Umsetzung von moqli:${file}#${frame} und einer fremden Datei moqli:00000000-0000-4000-8000-000000000001#1:1`, url: `${base}/grp/app/-/merge_requests/7`, state }, user: { name: "Dana" } });
    expect((await hook(mr("opened"), "falsch")).statusCode).toBe(401);
    expect((await hook(mr("opened"))).json()).toMatchObject({ mentions: 1, done: 0 });
    expect((await hook({ object_attributes: { status: "running" }, merge_request: { iid: 7 } }, cfg.webhookSecret, "Pipeline Hook")).statusCode).toBe(200);
    let m = (await ctx.owner.get(`/api/files/${file}/repo/mentions?nodeId=${encodeURIComponent(frame)}`)).json();
    expect(m).toEqual([expect.objectContaining({ kind: "mr", ref: "7", state: "opened", pipeline: "running", author: "Dana", nodeId: frame })]);
    expect((await hook(mr("merged"))).json()).toMatchObject({ mentions: 1, done: 1 });
    let dev = (await ctx.owner.get(`/api/files/${file}/dev`)).json() as { nodeId: string; status: string; note: string }[];
    expect(dev.find((d) => d.nodeId === frame)).toMatchObject({ status: "done", note: expect.stringContaining("merge_requests/7") });
    // Abgleich ohne Webhook findet MR 12 für den zweiten Frame
    expect((await ctx.owner.post(`/api/projects/${ctx.projectId}/repo/sync`, {})).json()).toMatchObject({ mentions: 1, done: 1 });
    dev = (await ctx.owner.get(`/api/files/${file}/dev`)).json();
    expect(dev.find((d) => d.nodeId === second)?.status).toBe("done");
    m = (await ctx.owner.post("/api/q/list_merge_requests", { fileId: file })).json();
    expect(m.map((x: { ref: string }) => x.ref).sort()).toEqual(["12", "7"]);
    expect(tokens.every((x) => x === "glpat-test" || x === "falsch")).toBe(true);

    // Verbindung entfernen
    expect((await ctx.owner.del(`/api/projects/${ctx.projectId}/repo`)).statusCode).toBe(204);
    expect((await ctx.owner.get(`/api/projects/${ctx.projectId}/repo`)).json().repo).toBeNull();
  });

  it("GitHub-Webhook mit Signatur", async () => {
    await t.services.db.query(
      "insert into project_repos (project_id, provider, url, repo, branch, root, token, webhook_secret) values ($1, 'github', 'https://github.com', 'firma/app', 'main', '', null, 'geheim')", [ctx.projectId]);
    const body = JSON.stringify({ action: "closed", pull_request: { number: 3, title: "Liste", body: `moqli:${file}#${second}`, html_url: "https://github.com/firma/app/pull/3", state: "closed", merged: true, user: { login: "dana" } } });
    const sig = (s: string) => `sha256=${createHmac("sha256", s).update(body).digest("hex")}`;
    const send = (s: string) => t.app.inject({ method: "POST", url: `/api/hooks/git/${ctx.projectId}`, headers: { "content-type": "application/json", "x-github-event": "pull_request", "x-hub-signature-256": sig(s) }, payload: body });
    expect((await send("falsch")).statusCode).toBe(401);
    expect((await send("geheim")).json()).toMatchObject({ event: "pull_request", mentions: 1 });
  });
});
