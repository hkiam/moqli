/** GitHub (auch GitHub Enterprise Server) als Code-Repository eines Projekts */
import { createHmac, timingSafeEqual } from "node:crypto";
import { UA } from "../shared.ts";
import { RepoError, type PluginContext, type RepoConnection, type RepositoryCapability } from "../types.ts";

const base = (c: RepoConnection) => /^https:\/\/(www\.)?github\.com$/i.test(c.url) ? "https://api.github.com" : `${c.url}/api/v3`;
const api = (c: RepoConnection) => `${base(c)}/repos/${c.repo}`;
const headers = (c: RepoConnection, o: { raw?: boolean; json?: boolean } = {}) => ({
  "user-agent": UA, accept: o.raw ? "application/vnd.github.raw+json" : "application/vnd.github+json", "x-github-api-version": "2022-11-28",
  ...(c.token ? { authorization: `Bearer ${c.token}` } : {}), ...(o.json ? { "content-type": "application/json" } : {}),
});
const contents = (c: RepoConnection, path: string) => `${api(c)}/contents/${path.split("/").map(encodeURIComponent).join("/")}`;
const eq = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

async function call(ctx: PluginContext, c: RepoConnection, method: string, url: string, body?: unknown): Promise<Record<string, any>> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const res = await ctx.fetch(url, { method, headers: headers(c, { json: !!body }), ...(body ? { body: JSON.stringify(body) } : {}) });
  if (res.status === 401 || res.status === 403) throw new RepoError("GitHub verweigert das Schreiben – das Token braucht Contents und Pull requests: write", res.status);
  if (!res.ok) throw new RepoError(`GitHub: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`, res.status);
  return res.status === 204 ? {} : await res.json() as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
}

const prState = (merged: unknown, state: unknown) => merged ? "merged" : state === "open" ? "opened" : "closed";

export const githubRepository: RepositoryCapability = {
  form: {
    urlPlaceholder: "https://github.com", repoPlaceholder: "besitzer/name", tokenPlaceholder: "Zugriffstoken (Contents lesen)",
    hint: "Webhook in GitHub: Pull requests und Pushes, Content type application/json; Secret = Geheimnis.",
  },
  async probe(ctx, c) {
    const res = await ctx.fetch(api(c), { method: "GET", headers: headers(c) });
    if (res.status === 401 || res.status === 403) throw new RepoError("Zugriff verweigert – Token prüfen (Contents: read)", res.status);
    if (res.status === 404) throw new RepoError("Repository nicht gefunden (Pfad oder Rechte des Tokens prüfen)", 404);
    if (!res.ok) throw new RepoError(`HTTP ${res.status}`, res.status);
    const j = await res.json() as { default_branch?: string };
    return j.default_branch ? { defaultBranch: j.default_branch } : {};
  },
  async exists(ctx, c, path) {
    const res = await ctx.fetch(`${contents(c, path)}?ref=${encodeURIComponent(c.branch)}`, { method: "GET", headers: headers(c) });
    if (res.status !== 404 && !res.ok) throw new RepoError(`HTTP ${res.status}`, res.status);
    return res.ok;
  },
  async read(ctx, c, path, ref) {
    // JSON-Antwort liefert Inhalt (base64) und SHA, die für Änderungen gebraucht wird
    const res = await ctx.fetch(`${contents(c, path)}?ref=${encodeURIComponent(ref)}`, { method: "GET", headers: headers(c) });
    if (res.status === 404) return undefined;
    if (!res.ok) throw new RepoError(`HTTP ${res.status}`, res.status);
    const j = await res.json() as { content?: string; encoding?: string; sha?: string };
    const text = j.encoding === "base64" ? Buffer.from(j.content ?? "", "base64").toString("utf8") : j.content ?? "";
    return { text, ...(j.sha ? { sha: j.sha } : {}) };
  },
  webUrl: (c, path, ref, line) => `${c.url}/${c.repo}/blob/${encodeURIComponent(ref)}/${path.split("/").map(encodeURIComponent).join("/")}${line ? `#L${line}` : ""}`,
  tagUrl: (c, tag) => `${c.url}/${c.repo}/releases/tag/${encodeURIComponent(tag)}`,
  hook(secret, h, raw) {
    const sig = `sha256=${createHmac("sha256", secret).update(raw).digest("hex")}`;
    if (!eq(h("x-hub-signature-256") ?? "", sig)) throw new RepoError("Falsche Signatur", 401);
    const body = JSON.parse(raw.toString("utf8") || "{}") as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    const event = h("x-github-event") ?? "";
    if (event === "pull_request") {
      const pr = body.pull_request ?? {};
      return { event, changes: [{ kind: "mr", ref: String(pr.number), title: String(pr.title ?? ""), text: String(pr.body ?? ""), url: String(pr.html_url ?? ""), state: prState(pr.merged, pr.state), author: pr.user?.login ?? null }] };
    }
    if (event === "push") {
      return { event, changes: ((body.commits ?? []) as { id: string; message: string; url: string; author?: { name?: string } }[]).map((x) => ({
        kind: "commit" as const, ref: String(x.id).slice(0, 12), title: String(x.message ?? "").split("\n")[0]!, text: String(x.message ?? ""), url: String(x.url ?? ""), state: "pushed", author: x.author?.name ?? null,
      })) };
    }
    return { event, changes: [] };
  },
  async search(ctx, c, text) {
    const res = await ctx.fetch(`${base(c)}/search/issues?q=${encodeURIComponent(`${text} repo:${c.repo} is:pr`)}&per_page=20`, { method: "GET", headers: headers(c) });
    if (!res.ok) throw new RepoError(`HTTP ${res.status}`, res.status);
    return (((await res.json()) as { items?: Record<string, any>[] }).items ?? []).map((m) => ({ // eslint-disable-line @typescript-eslint/no-explicit-any
      kind: "mr" as const, ref: String(m.number), title: String(m.title ?? ""), text: String(m.body ?? ""), url: String(m.html_url ?? ""), state: prState(m.pull_request?.merged_at, m.state), author: m.user?.login ?? null,
    }));
  },
  async proposeFile(ctx, c, f) {
    const head = await call(ctx, c, "GET", `${api(c)}/git/ref/heads/${encodeURIComponent(c.branch)}`);
    await call(ctx, c, "POST", `${api(c)}/git/refs`, { ref: `refs/heads/${f.branch}`, sha: head["object"]?.sha });
    await call(ctx, c, "PUT", contents(c, f.path), { message: f.message, branch: f.branch, content: Buffer.from(f.content, "utf8").toString("base64"), ...(f.previous?.sha ? { sha: f.previous.sha } : {}) });
    const m = await call(ctx, c, "POST", `${api(c)}/pulls`, { title: f.title, head: f.branch, base: c.branch, body: f.description });
    return { ref: String(m["number"]), url: String(m["html_url"] ?? "") };
  },
  async createTag(ctx, c, t) {
    const head = await call(ctx, c, "GET", `${api(c)}/git/ref/heads/${encodeURIComponent(t.ref)}`);
    const sha = head["object"]?.sha ?? null;
    await call(ctx, c, "POST", `${api(c)}/git/refs`, { ref: `refs/tags/${t.name}`, sha });
    return { sha };
  },
};
