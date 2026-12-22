/** Redmine: Tickets zu Freigaben und Anforderungen (REST, API-Schlüssel) */
import { CLOSED_NAMES, DONE_NAMES, trimBase, UA } from "../shared.ts";
import type { Connection, IntegrationPlugin, PluginContext } from "../types.ts";

type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const headers = (c: Connection) => ({ "x-redmine-api-key": c.secret, "content-type": "application/json", accept: "application/json", "user-agent": UA });

/** Tracker-ID zum Namen (ohne Namen: Standard des Projekts) */
async function trackerId(ctx: PluginContext, c: Connection): Promise<number | undefined> {
  const name = c.config.tracker;
  if (!name) return undefined;
  const j = await ctx.json(await ctx.fetch(`${trimBase(c.url)}/trackers.json`, { method: "GET", headers: headers(c) }), "Redmine: Tracker");
  const t = ((j.trackers ?? []) as Any[]).find((x) => String(x.name).toLowerCase() === name.toLowerCase());
  if (!t) throw new Error(`Redmine: Tracker „${name}“ gibt es nicht`);
  return Number(t.id);
}

async function newIssue(ctx: PluginContext, c: Connection, issue: Any): Promise<Any> {
  const tid = await trackerId(ctx, c);
  return ctx.json(await ctx.fetch(`${trimBase(c.url)}/issues.json`, { method: "POST", headers: headers(c), body: JSON.stringify({ issue: { project_id: c.config.project, ...issue, ...(tid ? { tracker_id: tid } : {}) } }) }), "Redmine: Ticket anlegen");
}

export const redmine: IntegrationPlugin = {
  api: 1, id: "redmine", name: "Redmine", category: "tickets",
  description: "Redmine: Freigaben als Tickets (Notiz bei Entscheidung, geschlossener Status bei Freigabe), Tickets zu Anforderungen anlegen, verknüpfen und abgleichen.",
  connection: {
    url: { placeholder: "https://redmine.firma.de" },
    token: { placeholder: "API-Schlüssel", required: true },
    fields: [
      { key: "project", label: "Projektkennung", placeholder: "Projektkennung", required: true, pattern: "^[a-z0-9][a-z0-9_-]{0,99}$", patternMessage: "Redmine-Projektkennung wie „app-client“" },
      { key: "tracker", label: "Tracker", placeholder: "Tracker (optional)" },
      { key: "doneState", label: "Status bei Freigabe", placeholder: "Status bei Freigabe" },
    ],
    hint: "Den API-Schlüssel gibt es in Redmine unter „Meine Kontoeinstellungen → API-Zugriffsschlüssel“ (die REST-Schnittstelle muss in der Administration aktiv sein), die Kennung unter Projekt → Einstellungen. Ohne Tracker gilt der Standard des Projekts, ohne Status der erste geschlossene.",
  },
  describe: (c) => `${new URL(c.url).host} · ${c.config.project ?? ""}`,
  issues: {
    // /issues/12, auch unter einem Unterpfad (/redmine/issues/12); GitHub braucht zwei Pfadteile davor
    parseUrl(u) {
      const path = u.pathname.replace(/\/+$/, "");
      const m = path.match(/^((?:\/[^/]+)?)\/issues\/(\d+)$/);
      return m ? { key: m[2]!, url: `${u.origin}${path}` } : null;
    },
    matches: (c, url) => { const b = new URL(c.url); return b.host === url.host && url.pathname.startsWith(`${trimBase(b.pathname)}/issues/`); },
    async create(ctx, c, n) {
      const description = [...n.plain, ...(n.criteria.length ? ["Abnahmekriterien:", n.criteria.map((t) => `- ${t}`).join("\n")] : []), `In Moqli öffnen: ${n.link}`].join("\n\n");
      const j = await newIssue(ctx, c, { subject: n.title.slice(0, 250), description });
      const id = String(j.issue?.id);
      return { system: "redmine", key: id, url: `${trimBase(c.url)}/issues/${id}`, title: n.title, state: String(j.issue?.status?.name ?? "Neu"), closed: false, syncedAt: new Date().toISOString() };
    },
    async fetch(ctx, c, link) {
      const j = await ctx.json(await ctx.fetch(`${trimBase(c.url)}/issues/${encodeURIComponent(link.key)}.json`, { method: "GET", headers: headers(c) }), "Redmine");
      const st = j.issue?.status ?? {};
      return { ...link, title: String(j.issue?.subject ?? link.title ?? ""), state: String(st.name ?? ""), closed: st.is_closed === true || CLOSED_NAMES.has(String(st.name ?? "").toLowerCase()), syncedAt: new Date().toISOString(), error: undefined };
    },
  },
  reviews: {
    async create(ctx, c, p) {
      const due = ctx.review.due(p);
      const j = await newIssue(ctx, c, { subject: ctx.review.title(p), description: [...ctx.review.lines(p), `In Moqli prüfen: ${ctx.review.url(p)}`].join("\n\n"), ...(due ? { due_date: due } : {}) });
      const id = String(j.issue?.id);
      return { key: id, url: `${trimBase(c.url)}/issues/${id}` };
    },
    async update(ctx, c, key, p) {
      const base = trimBase(c.url);
      const status = ctx.review.status(p);
      const issue: Any = { notes: `${ctx.review.decision(p)}\n\nIn Moqli öffnen: ${ctx.review.url(p)}` };
      if (status === "approved" || status === "cancelled") {
        const j = await ctx.json(await ctx.fetch(`${base}/issue_statuses.json`, { method: "GET", headers: headers(c) }), "Redmine: Status");
        const list = (j.issue_statuses ?? []) as Any[];
        const want = (c.config.doneState ?? "").toLowerCase();
        const st = list.find((x) => want && String(x.name).toLowerCase() === want) ?? list.find((x) => x.is_closed) ?? list.find((x) => DONE_NAMES.has(String(x.name).toLowerCase()));
        if (!st) throw new Error("Redmine: kein geschlossener Status gefunden (Status bei Freigabe angeben)");
        issue.status_id = Number(st.id);
      }
      await ctx.json(await ctx.fetch(`${base}/issues/${encodeURIComponent(key)}.json`, { method: "PUT", headers: headers(c), body: JSON.stringify({ issue }) }), "Redmine: Notiz");
    },
  },
};
