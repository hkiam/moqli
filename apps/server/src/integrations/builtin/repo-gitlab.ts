/** GitLab als Code-Repository eines Projekts (auch selbst gehostet) */
import { timingSafeEqual } from "node:crypto";
import { UA } from "../shared.ts";
import { RepoError, type PluginContext, type RepoChange, type RepoConnection, type RepositoryCapability } from "../types.ts";

const api = (c: RepoConnection) => `${c.url}/api/v4/projects/${encodeURIComponent(c.repo)}`;
const headers = (c: RepoConnection, json = false) => ({ "user-agent": UA, ...(c.token ? { "private-token": c.token } : {}), ...(json ? { "content-type": "application/json" } : {}) });
const fileApi = (c: RepoConnection, path: string, ref: string, raw = false) => `${api(c)}/repository/files/${encodeURIComponent(path)}${raw ? "/raw" : ""}?ref=${encodeURIComponent(ref)}`;
const eq = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

async function call(ctx: PluginContext, c: RepoConnection, method: string, url: string, body?: unknown): Promise<Record<string, any>> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const res = await ctx.fetch(url, { method, headers: headers(c, !!body), ...(body ? { body: JSON.stringify(body) } : {}) });
  if (res.status === 401 || res.status === 403) throw new RepoError("GitLab verweigert das Schreiben – das Token braucht den Scope api bzw. write_repository", res.status);
  if (!res.ok) throw new RepoError(`GitLab: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`, res.status);
  return res.status === 204 ? {} : await res.json() as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
}

const mr = (m: Record<string, any>, url: string, author: string | null): RepoChange => // eslint-disable-line @typescript-eslint/no-explicit-any
  ({ kind: "mr", ref: String(m.iid), title: String(m.title ?? ""), text: String(m.description ?? ""), url, state: String(m.state ?? "opened"), author });

export const gitlabRepository: RepositoryCapability = {
  form: {
    urlPlaceholder: "https://gitlab.example.org", repoPlaceholder: "gruppe/projekt", tokenPlaceholder: "Zugriffstoken (read_api)",
    hint: "Webhook in GitLab: Merge Request, Push und Pipeline Events; Secret Token = Geheimnis.",
  },
  async probe(ctx, c) {
    const res = await ctx.fetch(api(c), { method: "GET", headers: headers(c) });
    if (res.status === 401 || res.status === 403) throw new RepoError("Zugriff verweigert – Token prüfen (Scope read_api bzw. read_repository)", res.status);
    if (res.status === 404) throw new RepoError("Repository nicht gefunden (Pfad oder Rechte des Tokens prüfen)", 404);
    if (!res.ok) throw new RepoError(`HTTP ${res.status}`, res.status);
    const j = await res.json() as { default_branch?: string };
    return j.default_branch ? { defaultBranch: j.default_branch } : {};
  },
  async exists(ctx, c, path) {
    const res = await ctx.fetch(fileApi(c, path, c.branch), { method: "HEAD", headers: headers(c) });
    if (res.status !== 404 && !res.ok) throw new RepoError(`HTTP ${res.status}`, res.status);
    return res.ok;
  },
  async read(ctx, c, path, ref) {
    const res = await ctx.fetch(fileApi(c, path, ref, true), { method: "GET", headers: headers(c) });
    if (res.status === 404) return undefined;
    if (!res.ok) throw new RepoError(`HTTP ${res.status}`, res.status);
    return { text: await res.text() };
  },
  webUrl: (c, path, ref, line) => `${c.url}/${c.repo}/-/blob/${encodeURIComponent(ref)}/${path.split("/").map(encodeURIComponent).join("/")}${line ? `#L${line}` : ""}`,
  tagUrl: (c, tag) => `${c.url}/${c.repo}/-/tags/${encodeURIComponent(tag)}`,
  hook(secret, h, raw) {
    if (!eq(h("x-gitlab-token") ?? "", secret)) throw new RepoError("Falsches Geheimnis", 401);
    const body = JSON.parse(raw.toString("utf8") || "{}") as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    const event = h("x-gitlab-event") ?? "";
    if (event === "Merge Request Hook") {
      const a = body.object_attributes ?? {};
      return { event, changes: [mr(a, String(a.url ?? ""), body.user?.name ?? null)] };
    }
    if (event === "Pipeline Hook" && body.merge_request?.iid) return { event, changes: [], pipeline: { mr: String(body.merge_request.iid), status: String(body.object_attributes?.status ?? "") } };
    if (event === "Push Hook") {
      return { event, changes: ((body.commits ?? []) as { id: string; message: string; url: string; author?: { name?: string } }[]).map((x) => ({
        kind: "commit" as const, ref: String(x.id).slice(0, 12), title: String(x.message ?? "").split("\n")[0]!, text: String(x.message ?? ""), url: String(x.url ?? ""), state: "pushed", author: x.author?.name ?? null,
      })) };
    }
    return { event, changes: [] };
  },
  async search(ctx, c, text) {
    const res = await ctx.fetch(`${api(c)}/merge_requests?search=${encodeURIComponent(text)}&in=title,description&state=all&per_page=20`, { method: "GET", headers: headers(c) });
    if (!res.ok) throw new RepoError(`HTTP ${res.status}`, res.status);
    return ((await res.json()) as Record<string, any>[]).map((m) => ({ ...mr(m, String(m.web_url ?? ""), m.author?.name ?? null), pipeline: m.head_pipeline?.status ?? null })); // eslint-disable-line @typescript-eslint/no-explicit-any
  },
  async proposeFile(ctx, c, f) {
    await call(ctx, c, "POST", `${api(c)}/repository/commits`, {
      branch: f.branch, start_branch: c.branch, commit_message: f.message,
      actions: [{ action: f.previous ? "update" : "create", file_path: f.path, content: f.content }],
    });
    const m = await call(ctx, c, "POST", `${api(c)}/merge_requests`, { source_branch: f.branch, target_branch: c.branch, title: f.title, description: f.description, remove_source_branch: true });
    return { ref: String(m["iid"]), url: String(m["web_url"] ?? "") };
  },
  async createTag(ctx, c, t) {
    const r = await call(ctx, c, "POST", `${api(c)}/repository/tags`, { tag_name: t.name, ref: t.ref, ...(t.message ? { message: t.message } : {}) });
    return { sha: r["commit"]?.id ?? null };
  },
};
