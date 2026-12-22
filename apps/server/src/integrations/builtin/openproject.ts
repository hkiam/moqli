/** OpenProject: Arbeitspakete zu Freigaben und Anforderungen (API v3, API-Schlüssel) */
import { CLOSED_NAMES, DONE_NAMES, trimBase, UA } from "../shared.ts";
import type { Connection, IntegrationPlugin, PluginContext } from "../types.ts";

type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const headers = (c: Connection) => ({ authorization: `Basic ${Buffer.from(`apikey:${c.secret}`).toString("base64")}`, "content-type": "application/json", accept: "application/hal+json", "user-agent": UA });
const api = (c: Connection) => `${trimBase(c.url)}/api/v3`;
const md = (raw: string) => ({ format: "markdown", raw });
const elements = (j: Any) => (j._embedded?.elements ?? []) as Any[];

/** Typ (z. B. „Task“, „User story“) zum Namen; ohne Namen der Standard des Projekts */
async function typeLink(ctx: PluginContext, c: Connection, name: string | undefined): Promise<Any> {
  if (!name) return {};
  const j = await ctx.json(await ctx.fetch(`${api(c)}/projects/${encodeURIComponent(c.config.project!)}/types`, { method: "GET", headers: headers(c) }), "OpenProject: Typen");
  const t = elements(j).find((x) => String(x.name).toLowerCase() === name.toLowerCase());
  if (!t) throw new Error(`OpenProject: Typ „${name}“ gibt es im Projekt nicht`);
  return { type: { href: `/api/v3/types/${t.id}` } };
}

async function createWp(ctx: PluginContext, c: Connection, body: Any, type: string | undefined): Promise<{ id: string; url: string; status: string }> {
  const links = await typeLink(ctx, c, type);
  const j = await ctx.json(await ctx.fetch(`${api(c)}/projects/${encodeURIComponent(c.config.project!)}/work_packages`, { method: "POST", headers: headers(c), body: JSON.stringify({ ...body, _links: links }) }), "OpenProject: Arbeitspaket anlegen");
  return { id: String(j.id), url: `${trimBase(c.url)}/work_packages/${j.id}`, status: String(j._links?.status?.title ?? "Neu") };
}

export const openproject: IntegrationPlugin = {
  api: 1, id: "openproject", name: "OpenProject", category: "tickets",
  description: "OpenProject (Cloud oder selbst betrieben): Freigaben als Arbeitspakete (Kommentar bei Entscheidung, geschlossener Status bei Freigabe), Arbeitspakete zu Anforderungen anlegen, verknüpfen und abgleichen.",
  connection: {
    url: { placeholder: "https://openproject.firma.de" },
    token: { placeholder: "API-Schlüssel", required: true },
    fields: [
      { key: "project", label: "Projektkennung", placeholder: "Projektkennung", required: true, pattern: "^[a-z0-9][a-z0-9_-]{0,99}$", patternMessage: "OpenProject-Projektkennung wie „app-client“" },
      { key: "issueType", label: "Typ für Anforderungen", placeholder: "Typ für Anforderungen" },
      { key: "workItemType", label: "Typ für Freigaben", placeholder: "Typ für Freigaben" },
      { key: "doneState", label: "Status bei Freigabe", placeholder: "Status bei Freigabe" },
    ],
    hint: "Den API-Schlüssel gibt es in OpenProject unter „Mein Konto → Zugriffstoken → API“, die Kennung in den Projekteinstellungen. Ohne Typ gilt der Standard des Projekts, ohne Status der erste geschlossene.",
  },
  describe: (c) => `${new URL(c.url).host} · ${c.config.project ?? ""}`,
  issues: {
    // /work_packages/12, /projects/<p>/work_packages/12(/activity), /wp/12
    parseUrl(u) {
      const path = u.pathname.replace(/\/+$/, "");
      const m = path.match(/^(.*?)(?:\/projects\/[^/]+)?\/(?:work_packages(?:\/details)?|wp)\/(\d+)(?:\/[a-z]+)?$/);
      return m ? { key: m[2]!, url: `${u.origin}${m[1]}/work_packages/${m[2]}` } : null;
    },
    matches: (c, url) => { const b = new URL(c.url); return b.host === url.host && url.pathname.startsWith(trimBase(b.pathname)); },
    async create(ctx, c, n) {
      const wp = await createWp(ctx, c, { subject: n.title.slice(0, 250), description: md(n.markdown) }, c.config.issueType || undefined);
      return { system: "openproject", key: wp.id, url: wp.url, title: n.title, state: wp.status, closed: false, syncedAt: new Date().toISOString() };
    },
    async fetch(ctx, c, link) {
      const j = await ctx.json(await ctx.fetch(`${api(c)}/work_packages/${encodeURIComponent(link.key)}`, { method: "GET", headers: headers(c) }), "OpenProject");
      const name = String(j._embedded?.status?.name ?? j._links?.status?.title ?? "");
      return { ...link, title: String(j.subject ?? link.title ?? ""), state: name, closed: j._embedded?.status?.isClosed === true || CLOSED_NAMES.has(name.toLowerCase()), syncedAt: new Date().toISOString(), error: undefined };
    },
  },
  reviews: {
    async create(ctx, c, p) {
      const due = ctx.review.due(p);
      const raw = [...ctx.review.lines(p), `[In Moqli prüfen](${ctx.review.url(p)})`].join("\n\n");
      const wp = await createWp(ctx, c, { subject: ctx.review.title(p), description: md(raw), ...(due ? { dueDate: due } : {}) }, c.config.workItemType || undefined);
      return { key: wp.id, url: wp.url };
    },
    async update(ctx, c, key, p) {
      const wpUrl = `${api(c)}/work_packages/${encodeURIComponent(key)}`;
      await ctx.json(await ctx.fetch(`${wpUrl}/activities`, { method: "POST", headers: headers(c), body: JSON.stringify({ comment: md(`${ctx.review.decision(p)}\n\n[In Moqli öffnen](${ctx.review.url(p)})`) }) }), "OpenProject: Kommentar");
      const status = ctx.review.status(p);
      if (status !== "approved" && status !== "cancelled") return;
      const list = elements(await ctx.json(await ctx.fetch(`${api(c)}/statuses`, { method: "GET", headers: headers(c) }), "OpenProject: Status"));
      const want = (c.config.doneState ?? "").toLowerCase();
      const st = list.find((x) => want && String(x.name).toLowerCase() === want) ?? list.find((x) => x.isClosed && DONE_NAMES.has(String(x.name).toLowerCase())) ?? list.find((x) => x.isClosed);
      if (!st) throw new Error("OpenProject: kein geschlossener Status gefunden (Status bei Freigabe angeben)");
      // Änderungen brauchen die aktuelle lockVersion
      const wp = await ctx.json(await ctx.fetch(wpUrl, { method: "GET", headers: headers(c) }), "OpenProject");
      await ctx.json(await ctx.fetch(wpUrl, { method: "PATCH", headers: headers(c), body: JSON.stringify({ lockVersion: wp.lockVersion, _links: { status: { href: `/api/v3/statuses/${st.id}` } } }) }), "OpenProject: Status setzen");
    },
  },
};
