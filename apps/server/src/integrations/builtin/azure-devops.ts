/** Azure DevOps Boards: Work Items zu Freigaben und Anforderungen */
import { CLOSED_NAMES, esc, trimBase, UA } from "../shared.ts";
import type { Connection, IntegrationPlugin } from "../types.ts";

type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const headers = (c: Connection, patch = false): Record<string, string> => ({
  authorization: `Basic ${Buffer.from(`:${c.secret}`).toString("base64")}`, "content-type": patch ? "application/json-patch+json" : "application/json", accept: "application/json", "user-agent": UA,
});
const html = (lines: string[], link?: string) => lines.map((l) => `<p>${esc(l)}</p>`).join("") + (link ? `<p><a href="${esc(link)}">In Moqli öffnen</a></p>` : "");
/** Organisation aus einer Adresse (dev.azure.com/<org>/… oder <org>.visualstudio.com) */
const org = (u: URL) => (u.host.endsWith(".visualstudio.com") ? u.host.split(".")[0] : u.pathname.split("/").filter(Boolean)[0])?.toLowerCase();

export const azureDevops: IntegrationPlugin = {
  api: 1, id: "azure-devops", name: "Azure DevOps", category: "tickets",
  description: "Azure DevOps Boards: Freigaben als Work Items (kommentiert, Zustand bei Freigabe), Work Items zu Anforderungen mit Abnahmekriterien.",
  connection: {
    url: { placeholder: "https://dev.azure.com/<organisation>/<projekt>" },
    token: { placeholder: "Personal Access Token (Work Items: Read & write)", required: true },
    fields: [
      { key: "workItemType", label: "Work-Item-Typ", placeholder: "Work-Item-Typ (Task)" },
      { key: "doneState", label: "Zustand bei Freigabe", placeholder: "Zustand bei Freigabe (Done)" },
      { key: "areaPath", label: "Bereichspfad", placeholder: "Bereichspfad (optional)" },
    ],
  },
  validate: (c) => (new URL(c.url).pathname.split("/").filter(Boolean).length < 2 ? "Für Azure DevOps die Adresse des Projekts angeben, z. B. https://dev.azure.com/<organisation>/<projekt>" : undefined),
  describe: (c) => new URL(c.url).pathname.split("/").filter(Boolean).join("/"),
  issues: {
    parseUrl(u) {
      const path = u.pathname.replace(/\/+$/, "");
      const m = path.match(/^\/(.+?)\/_workitems\/edit\/(\d+)$/);
      return m ? { key: m[2]!, url: `${u.origin}${path}` } : null;
    },
    matches: (c, url) => org(new URL(c.url)) === org(url),
    async create(ctx, c, n) {
      const base = trimBase(c.url);
      const type = c.config.workItemType || "User Story";
      const crit = n.criteria.length ? `<ul>${n.criteria.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>` : "";
      const ops: Any[] = [
        { op: "add", path: "/fields/System.Title", value: n.title.slice(0, 250) },
        { op: "add", path: "/fields/System.Description", value: n.html },
        { op: "add", path: "/fields/System.Tags", value: "Moqli; Anforderung" },
        ...(crit && /user story|product backlog item|requirement/i.test(type) ? [{ op: "add", path: "/fields/Microsoft.VSTS.Common.AcceptanceCriteria", value: crit }] : []),
        ...(c.config.areaPath ? [{ op: "add", path: "/fields/System.AreaPath", value: c.config.areaPath }] : []),
        { op: "add", path: "/relations/-", value: { rel: "Hyperlink", url: n.link, attributes: { comment: "Moqli" } } },
      ];
      const j = await ctx.json(await ctx.fetch(`${base}/_apis/wit/workitems/$${encodeURIComponent(type)}?api-version=7.1`, { method: "POST", headers: headers(c, true), body: JSON.stringify(ops) }), "Azure DevOps: Work Item anlegen");
      return { system: "azure-devops", key: String(j.id), url: String(j._links?.html?.href ?? `${base}/_workitems/edit/${j.id}`), title: n.title, state: String(j.fields?.["System.State"] ?? "New"), closed: false, syncedAt: new Date().toISOString() };
    },
    async fetch(ctx, c, link) {
      const j = await ctx.json(await ctx.fetch(`${trimBase(c.url)}/_apis/wit/workitems/${encodeURIComponent(link.key)}?fields=System.Title,System.State&api-version=7.1`, { method: "GET", headers: headers(c) }), "Azure DevOps");
      const state = String(j.fields?.["System.State"] ?? "");
      return { ...link, title: String(j.fields?.["System.Title"] ?? link.title ?? ""), state, closed: CLOSED_NAMES.has(state.toLowerCase()), syncedAt: new Date().toISOString(), error: undefined };
    },
  },
  reviews: {
    async create(ctx, c, p) {
      const base = trimBase(c.url);
      const type = c.config.workItemType || "Task";
      const url = ctx.review.url(p);
      const ops: Any[] = [
        { op: "add", path: "/fields/System.Title", value: ctx.review.title(p) },
        { op: "add", path: "/fields/System.Description", value: html(ctx.review.lines(p), url) },
        { op: "add", path: "/fields/System.Tags", value: "Moqli; Freigabe" },
        ...(c.config.areaPath ? [{ op: "add", path: "/fields/System.AreaPath", value: c.config.areaPath }] : []),
        ...(url ? [{ op: "add", path: "/relations/-", value: { rel: "Hyperlink", url, attributes: { comment: "Moqli-Freigabe" } } }] : []),
      ];
      const j = await ctx.json(await ctx.fetch(`${base}/_apis/wit/workitems/$${encodeURIComponent(type)}?api-version=7.1`, { method: "POST", headers: headers(c, true), body: JSON.stringify(ops) }), "Azure DevOps: Work Item anlegen");
      return { key: String(j.id), url: String(j._links?.html?.href ?? `${base}/_workitems/edit/${j.id}`) };
    },
    async update(ctx, c, key, p) {
      const base = trimBase(c.url);
      await ctx.json(await ctx.fetch(`${base}/_apis/wit/workItems/${encodeURIComponent(key)}/comments?api-version=7.1-preview.4`, { method: "POST", headers: headers(c), body: JSON.stringify({ text: html([ctx.review.decision(p)], ctx.review.url(p)) }) }), "Azure DevOps: Kommentar");
      const status = ctx.review.status(p);
      if (status !== "approved" && status !== "cancelled") return;
      const state = status === "cancelled" ? (c.config.doneState || "Removed") : (c.config.doneState || "Done");
      await ctx.json(await ctx.fetch(`${base}/_apis/wit/workitems/${encodeURIComponent(key)}?api-version=7.1`, { method: "PATCH", headers: headers(c, true), body: JSON.stringify([{ op: "add", path: "/fields/System.State", value: state }]) }), `Azure DevOps: Zustand „${state}“`);
    },
  },
};
