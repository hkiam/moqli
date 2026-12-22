/** GitLab: Issues zu Freigaben und Anforderungen, Issues und Merge Requests verknüpfen */
import { gitlabRepository } from "./repo-gitlab.ts";
import { UA } from "../shared.ts";
import type { Connection, IntegrationPlugin } from "../types.ts";

/** API-Basis und Projekt aus der Adresse (…/api/v4/projects/<id oder Pfad>) */
export function gitlabProject(url: string): { api: string; project: string } {
  const u = new URL(url);
  const m = u.pathname.match(/^(.*\/api\/v4)\/projects\/(.+?)\/?$/);
  if (!m) throw new Error("GitLab: Adresse der Verbindung muss …/api/v4/projects/<id oder Pfad> sein");
  return { api: `${u.origin}${m[1]}`, project: decodeURIComponent(m[2]!) };
}
const headers = (c: Connection) => ({ "private-token": c.secret, "content-type": "application/json", accept: "application/json", "user-agent": UA });
const projectBase = (c: Connection) => { const { api, project } = gitlabProject(c.url); return `${api}/projects/${encodeURIComponent(project)}`; };

export const gitlab: IntegrationPlugin = {
  repository: gitlabRepository,
  api: 1, id: "gitlab", name: "GitLab", category: "tickets",
  description: "GitLab (auch selbst gehostet): Freigaben als Issues (kommentiert, bei Freigabe geschlossen), Issues zu Anforderungen, Issues und Merge Requests verknüpfen; als Code-Repository eines Projekts Code-Links, Quelltext, Merge Requests am Frame, Tokens-MR und Release-Tags.",
  connection: {
    url: { placeholder: "https://gitlab.firma.de/api/v4/projects/<gruppe%2Fprojekt>", pattern: "/api/v4/projects/[^/]+", patternMessage: "Für GitLab die API-Adresse des Projekts angeben, z. B. https://gitlab.example.org/api/v4/projects/gruppe%2Fprojekt" },
    token: { placeholder: "Access Token (Scope api)", required: true },
  },
  describe: (c) => decodeURIComponent(new URL(c.url).pathname.split("/projects/")[1] ?? c.url),
  issues: {
    parseUrl(u) {
      const path = u.pathname.replace(/\/+$/, "");
      const m = path.match(/^\/(.+?)\/-\/(issues|merge_requests|work_items)\/(\d+)$/);
      return m ? { key: `${m[1]}${m[2] === "merge_requests" ? "!" : "#"}${m[3]}`, url: `${u.origin}${path}` } : null;
    },
    async create(ctx, c, n) {
      const { project } = gitlabProject(c.url);
      const j = await ctx.json(await ctx.fetch(`${projectBase(c)}/issues`, { method: "POST", headers: headers(c), body: JSON.stringify({ title: n.title, description: n.markdown, labels: "moqli" }) }), "GitLab: Issue anlegen");
      return { system: "gitlab", key: `${j.references?.full ?? `${project}#${j.iid}`}`, url: String(j.web_url), title: n.title, state: "opened", closed: false, syncedAt: new Date().toISOString() };
    },
    async fetch(ctx, c, link) {
      const { api } = gitlabProject(c.url);
      const m = link.key.match(/^(.+)([#!])(\d+)$/)!;
      const kind = m[2] === "!" ? "merge_requests" : "issues";
      const j = await ctx.json(await ctx.fetch(`${api}/projects/${encodeURIComponent(m[1]!)}/${kind}/${m[3]}`, { method: "GET", headers: headers(c) }), "GitLab");
      return { ...link, title: String(j.title), state: String(j.state), closed: j.state === "closed" || j.state === "merged", syncedAt: new Date().toISOString(), error: undefined };
    },
  },
  reviews: {
    async create(ctx, c, p) {
      const description = [...ctx.review.lines(p), "", `[In Moqli prüfen](${ctx.review.url(p)})`].join("\n\n");
      const due = ctx.review.due(p);
      const body = { title: ctx.review.title(p), description, labels: "moqli,freigabe", ...(due ? { due_date: due } : {}) };
      const j = await ctx.json(await ctx.fetch(`${projectBase(c)}/issues`, { method: "POST", headers: headers(c), body: JSON.stringify(body) }), "GitLab: Issue anlegen");
      return { key: String(j.iid), url: String(j.web_url) };
    },
    async update(ctx, c, key, p) {
      const base = `${projectBase(c)}/issues/${encodeURIComponent(key)}`;
      await ctx.json(await ctx.fetch(`${base}/notes`, { method: "POST", headers: headers(c), body: JSON.stringify({ body: `${ctx.review.decision(p)}\n\n[In Moqli öffnen](${ctx.review.url(p)})` }) }), "GitLab: Kommentar");
      const status = ctx.review.status(p);
      if (status !== "approved" && status !== "cancelled") return;
      await ctx.json(await ctx.fetch(base, { method: "PUT", headers: headers(c), body: JSON.stringify({ state_event: "close" }) }), "GitLab: schließen");
    },
  },
};
