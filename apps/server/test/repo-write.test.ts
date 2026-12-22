/**
 * Repository schreibend (gegen nachgebildetes GitLab und GitHub): Tokens als Merge Request bzw. Pull Request,
 * unverändert ohne MR, Tag zum Projekt-Release.
 */
import { createServer, type IncomingMessage } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setup, testApp, type TestApp } from "./helpers.ts";

interface Call { method: string; url: string; body: Record<string, any> } // eslint-disable-line @typescript-eslint/no-explicit-any

const read = (req: IncomingMessage) => new Promise<string>((r) => { let s = ""; req.on("data", (c) => (s += c)); req.on("end", () => r(s)); });

describe("Repository schreibend", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let base = "";
  const calls: Call[] = [];
  /** Inhalt der Token-Datei im Standard-Branch (GitLab) */
  let remote: string | undefined;
  const srv = createServer((req, res) => {
    void read(req).then((raw) => {
      const body = raw ? JSON.parse(raw) as Record<string, unknown> : {};
      const u = req.url!, m = req.method!;
      calls.push({ method: m, url: u, body });
      const send = (o: unknown, status = 200) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
      // GitLab
      const P = "/api/v4/projects/grp%2Fapp";
      if (u.startsWith("/api/v4/")) {
        if (req.headers["private-token"] !== "glpat-test") return send({ message: "401" }, 401);
        if (u === P) return send({ default_branch: "main" });
        if (u === `${P}/repository/files/design%2Ftokens.json/raw?ref=main` && m === "GET") { if (remote === undefined) return send({ message: "404" }, 404); res.writeHead(200, { "content-type": "text/plain" }); return res.end(remote); }
        if (u === `${P}/repository/commits` && m === "POST") return send({ id: "abc" }, 201);
        if (u === `${P}/merge_requests` && m === "POST") return send({ iid: 7, web_url: `${base}/grp/app/-/merge_requests/7` }, 201);
        if (u === `${P}/repository/tags` && m === "POST") return send({ name: body["tag_name"], commit: { id: "c0ffee" } }, 201);
        return send({ message: "404" }, 404);
      }
      // GitHub Enterprise
      const R = "/api/v3/repos/org/app";
      if (req.headers.authorization !== "Bearer ghp-test") return send({ message: "401" }, 401);
      if (u === R) return send({ default_branch: "main" });
      if (u.startsWith(`${R}/contents/tokens.css?ref=main`)) return send({ message: "404" }, 404);
      if (u === `${R}/git/ref/heads/main`) return send({ object: { sha: "1234" } });
      if (u === `${R}/git/refs` && m === "POST") return send({ ref: body["ref"] }, 201);
      if (u.startsWith(`${R}/contents/tokens.css`) && m === "PUT") return send({ content: {} }, 201);
      if (u === `${R}/pulls` && m === "POST") return send({ number: 3, html_url: `${base}/org/app/pull/3` }, 201);
      send({ message: "404" }, 404);
    });
  });

  beforeAll(async () => {
    t = await testApp({ webhookAllowPrivate: ["127.0.0.1"] });
    ctx = await setup(t.app);
    for (const id of ["gitlab", "github"]) await ctx.owner.put(`/api/orgs/${ctx.orgId}/integrations/${id}`, { enabled: true });
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
  });
  afterAll(async () => { srv.close(); await t.close(); });

  /** Datei mit einer Farbvariable */
  const tokenFile = async (projectId: string) => {
    const f = (await ctx.owner.post(`/api/projects/${projectId}/files/new`, { name: "Fundament" })).json() as { id: string };
    await t.services.live.change({ via: "test" } as never, f.id, (ydoc) => {
      ydoc.getMap("variableCollections").set("c", { id: "c", name: "Farben", modes: [{ id: "m", name: "Standard" }] });
      ydoc.getMap("variables").set("v", { id: "v", name: "brand/primary", collectionId: "c", type: "color", valuesByMode: { m: { r: 0, g: 0.4, b: 1, a: 1 } } });
    });
    return f.id;
  };

  it("GitLab: Tokens als MR, unverändert ohne MR, Tag zum Release", async () => {
    expect((await ctx.owner.put(`/api/projects/${ctx.projectId}/repo`, { provider: "gitlab", url: base, repo: "grp/app", root: "design", token: "glpat-test" })).statusCode).toBe(200);
    const file = await tokenFile(ctx.projectId);

    const r = await ctx.owner.post("/api/q/create_tokens_mr", { fileId: file });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toMatchObject({ unchanged: false, path: "design/tokens.json", ref: "7", url: `${base}/grp/app/-/merge_requests/7`, count: 1 });
    const commit = calls.find((c) => c.url.endsWith("/repository/commits"))!;
    expect(commit.body).toMatchObject({ start_branch: "main", actions: [{ action: "create", file_path: "design/tokens.json" }] });
    expect(commit.body["branch"]).toMatch(/^moqli\/tokens-/);
    expect(commit.body["actions"][0].content).toContain("brand");
    const mr = calls.find((c) => c.url.endsWith("/merge_requests") && c.method === "POST")!;
    expect(mr.body).toMatchObject({ target_branch: "main", source_branch: commit.body["branch"], remove_source_branch: true });
    expect(mr.body["description"]).toContain(`/file/${file}`);
    // der MR erscheint an der Datei
    expect((await ctx.owner.get(`/api/files/${file}/repo/mentions`)).json()).toEqual([expect.objectContaining({ kind: "mr", ref: "7", state: "opened" })]);

    // gleicher Inhalt im Repository → kein neuer MR
    remote = commit.body["actions"][0].content as string;
    const before = calls.length;
    expect((await ctx.owner.post(`/api/files/${file}/repo/tokens-mr`, {})).json()).toMatchObject({ unchanged: true });
    expect(calls.slice(before).some((c) => c.method === "POST")).toBe(false);

    // Release mit Tag
    const rel = await ctx.owner.post(`/api/projects/${ctx.projectId}/releases`, { name: "2026.4", gitTag: "v2026.4.0", createTag: true });
    expect(rel.statusCode, rel.body).toBe(201);
    expect(rel.json().tag).toMatchObject({ tag: "v2026.4.0", sha: "c0ffee", url: `${base}/grp/app/-/tags/v2026.4.0` });
    const tag = calls.find((c) => c.url.endsWith("/repository/tags"))!;
    expect(tag.body).toMatchObject({ tag_name: "v2026.4.0", ref: "main" });
    expect(tag.body["message"]).toContain("Fundament v");
    // ungültiger Tag
    expect((await ctx.owner.post(`/api/projects/${ctx.projectId}/releases`, { name: "x", gitTag: "../böse", createTag: true })).json().tagError).toContain("Tag");
    // createTag ohne gitTag
    expect((await ctx.owner.post(`/api/projects/${ctx.projectId}/releases`, { name: "y", createTag: true })).statusCode).toBe(400);
    // nachträglich (Release ohne Tag-Anlage)
    const later = (await ctx.owner.post(`/api/projects/${ctx.projectId}/releases`, { name: "2026.5", gitTag: "v2026.5.0" })).json();
    expect((await ctx.owner.post(`/api/releases/${later.id}/tag`, {})).json()).toMatchObject({ tag: "v2026.5.0" });
  });

  it("GitHub: Tokens als Pull Request (CSS)", async () => {
    const proj = (await ctx.owner.post(`/api/orgs/${ctx.orgId}/projects`, { name: "GH" })).json().id as string;
    expect((await ctx.owner.put(`/api/projects/${proj}/repo`, { provider: "github", url: base, repo: "org/app", token: "ghp-test" })).statusCode).toBe(200);
    const file = await tokenFile(proj);
    const r = await ctx.owner.post("/api/q/create_tokens_mr", { fileId: file, format: "css" });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toMatchObject({ unchanged: false, path: "tokens.css", ref: "3", url: `${base}/org/app/pull/3` });
    const ref = calls.find((c) => c.url === "/api/v3/repos/org/app/git/refs")!;
    expect(ref.body).toMatchObject({ sha: "1234" });
    expect(String(ref.body["ref"])).toMatch(/^refs\/heads\/moqli\/tokens-/);
    const put = calls.find((c) => c.method === "PUT")!;
    expect(Buffer.from(String(put.body["content"]), "base64").toString()).toContain("--brand-primary");
    expect(calls.find((c) => c.url.endsWith("/pulls"))!.body).toMatchObject({ base: "main" });
  });
});
