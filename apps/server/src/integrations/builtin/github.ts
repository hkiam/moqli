/** GitHub: repository_dispatch für Workflows (z. B. Coding-Agenten) und Issues zu Anforderungen */
import { githubRepository } from "./repo-github.ts";
import { UA } from "../shared.ts";
import type { Connection, IntegrationPlugin } from "../types.ts";

/** API-Basis und Repository aus der Adresse (…/repos/<owner>/<repo>/…) */
export function githubRepo(url: string): { api: string; repo: string } {
  const u = new URL(url);
  const m = u.pathname.match(/^(.*)\/repos\/([^/]+)\/([^/]+)/);
  if (!m) throw new Error("GitHub: Adresse der Verbindung muss …/repos/<owner>/<repo>/… sein");
  return { api: `${u.origin}${m[1]}`, repo: `${m[2]}/${m[3]}` };
}
const headers = (c: Connection) => ({ authorization: `Bearer ${c.secret}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "content-type": "application/json", "user-agent": UA });

export const github: IntegrationPlugin = {
  repository: githubRepository,
  api: 1, id: "github", name: "GitHub", category: "automation",
  description: "GitHub: Design-Ereignisse starten Workflows per repository_dispatch (etwa einen Coding-Agenten in GitHub Actions); Issues zu Anforderungen anlegen, Issues und Pull Requests verknüpfen; als Code-Repository eines Projekts Code-Links, Quelltext, Pull Requests am Frame, Tokens-PR und Release-Tags.",
  connection: {
    url: { placeholder: "https://api.github.com/repos/<owner>/<repo>/dispatches", pattern: "/repos/[^/]+/[^/]+", patternMessage: "Für GitHub die Adresse …/repos/<owner>/<repo>/dispatches angeben" },
    token: { placeholder: "GitHub-Token (Contents: write; für Anforderungen Issues: write)", required: true },
  },
  describe: (c) => new URL(c.url).pathname.match(/\/repos\/([^/]+\/[^/]+)/)?.[1] ?? c.url,
  notify: {
    message: (c, p) => ({ body: { event_type: `moqli.${p.event}`, client_payload: p }, headers: headers(c) }),
  },
  issues: {
    parseUrl(u) {
      const path = u.pathname.replace(/\/+$/, "");
      const m = path.match(/^\/([^/]+)\/([^/]+)\/(issues|pull)\/(\d+)$/);
      return m ? { key: `${m[1]}/${m[2]}#${m[4]}`, url: `${u.origin}${path}` } : null;
    },
    matches: (c, url) => new URL(c.url).host === (url.host === "github.com" ? "api.github.com" : url.host),
    async create(ctx, c, n) {
      const { api, repo } = githubRepo(c.url);
      const j = await ctx.json(await ctx.fetch(`${api}/repos/${repo}/issues`, { method: "POST", headers: headers(c), body: JSON.stringify({ title: n.title, body: n.markdown }) }), "GitHub: Issue anlegen");
      return { system: "github", key: `${repo}#${j.number}`, url: String(j.html_url), title: n.title, state: "open", closed: false, syncedAt: new Date().toISOString() };
    },
    async fetch(ctx, c, link) {
      const { api } = githubRepo(c.url);
      const m = link.key.match(/^(.+)#(\d+)$/)!;
      const j = await ctx.json(await ctx.fetch(`${api}/repos/${m[1]}/issues/${m[2]}`, { method: "GET", headers: headers(c) }), "GitHub");
      const merged = !!j.pull_request?.merged_at;
      return { ...link, title: String(j.title), state: merged ? "merged" : String(j.state), closed: j.state === "closed", syncedAt: new Date().toISOString(), error: undefined };
    },
  },
};
