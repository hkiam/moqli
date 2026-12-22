/** Jira Cloud und Data Center: Vorgänge zu Freigaben und Anforderungen (REST API 3) */
import { CLOSED_NAMES, DONE_NAMES, trimBase, UA } from "../shared.ts";
import type { Connection, IntegrationPlugin } from "../types.ts";

type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

function headers(c: Connection): Record<string, string> {
  const auth = c.config.email ? `Basic ${Buffer.from(`${c.config.email}:${c.secret}`).toString("base64")}` : `Bearer ${c.secret}`;
  return { authorization: auth, "content-type": "application/json", accept: "application/json", "user-agent": UA };
}
const para = (t: string, link?: string) => ({ type: "paragraph", content: [{ type: "text", text: t, ...(link ? { marks: [{ type: "link", attrs: { href: link } }] } : {}) }] });
const adf = (lines: string[], link?: { text: string; href: string }) => ({ type: "doc", version: 1, content: [...lines.map((l) => para(l)), ...(link ? [para(link.text, link.href)] : [])] });

export const jira: IntegrationPlugin = {
  api: 1, id: "jira", name: "Jira", category: "tickets",
  description: "Jira Cloud oder Data Center: Freigaben als Vorgänge (kommentiert und abgeschlossen), Vorgänge zu Anforderungen anlegen, verknüpfen und abgleichen.",
  connection: {
    url: { placeholder: "https://firma.atlassian.net" },
    token: { placeholder: "API-Token bzw. Personal Access Token", required: true },
    fields: [
      { key: "projectKey", label: "Projektschlüssel", placeholder: "Projektschlüssel, z. B. DESIGN", required: true, pattern: "^[A-Z][A-Z0-9_]{0,30}$", patternMessage: "Jira-Projektschlüssel wie „DESIGN“" },
      { key: "email", label: "E-Mail des Kontos", placeholder: "E-Mail (nur Jira Cloud)", type: "email" },
      { key: "issueType", label: "Vorgangstyp", placeholder: "Vorgangstyp (Task)" },
      { key: "doneTransition", label: "Übergang bei Freigabe", placeholder: "Übergang bei Freigabe" },
    ],
    hint: "Jira Cloud: E-Mail und API-Token (Basic); Data Center: Personal Access Token ohne E-Mail. Ohne Übergang wählt Moqli den ersten in die Kategorie „Erledigt“.",
  },
  describe: (c) => `${new URL(c.url).host} · ${c.config.projectKey ?? ""}`,
  issues: {
    parseUrl(u) {
      const path = u.pathname.replace(/\/+$/, "");
      const m = path.match(/\/browse\/([A-Z][A-Z0-9_]+-\d+)$/);
      const sel = u.searchParams.get("selectedIssue");
      if (!m && !(sel && /^[A-Z][A-Z0-9_]+-\d+$/.test(sel))) return null;
      const key = m?.[1] ?? sel!;
      const base = m ? path.slice(0, -`/browse/${key}`.length) : "";
      return { key, url: `${u.origin}${base}/browse/${key}` };
    },
    async create(ctx, c, n) {
      const description = {
        type: "doc", version: 1, content: [
          ...n.plain.map((l) => para(l)),
          ...(n.criteria.length ? [para("Abnahmekriterien:"), { type: "bulletList", content: n.criteria.map((t) => ({ type: "listItem", content: [para(t)] })) }] : []),
          para("In Moqli öffnen", n.link),
        ],
      };
      const fields = { project: { key: c.config.projectKey }, issuetype: { name: c.config.issueType || "Story" }, summary: n.title.slice(0, 250), description, labels: ["moqli", "anforderung"] };
      const j = await ctx.json(await ctx.fetch(`${trimBase(c.url)}/rest/api/3/issue`, { method: "POST", headers: headers(c), body: JSON.stringify({ fields }) }), "Jira: Vorgang anlegen");
      return { system: "jira", key: String(j.key), url: `${trimBase(c.url)}/browse/${j.key}`, title: n.title, state: "Offen", closed: false, syncedAt: new Date().toISOString() };
    },
    async fetch(ctx, c, link) {
      const j = await ctx.json(await ctx.fetch(`${trimBase(c.url)}/rest/api/3/issue/${encodeURIComponent(link.key)}?fields=summary,status`, { method: "GET", headers: headers(c) }), "Jira");
      const st = j.fields?.status;
      return { ...link, title: String(j.fields?.summary ?? link.title ?? ""), state: String(st?.name ?? ""), closed: st?.statusCategory?.key === "done" || CLOSED_NAMES.has(String(st?.name ?? "").toLowerCase()), syncedAt: new Date().toISOString(), error: undefined };
    },
  },
  reviews: {
    async create(ctx, c, p) {
      const base = trimBase(c.url);
      const due = ctx.review.due(p);
      const fields: Any = {
        project: { key: c.config.projectKey }, issuetype: { name: c.config.issueType || "Task" }, summary: ctx.review.title(p),
        description: adf(ctx.review.lines(p), { text: "In Moqli prüfen", href: ctx.review.url(p) }), labels: ["moqli", "freigabe"],
        ...(due ? { duedate: due } : {}),
      };
      const j = await ctx.json(await ctx.fetch(`${base}/rest/api/3/issue`, { method: "POST", headers: headers(c), body: JSON.stringify({ fields }) }), "Jira: Vorgang anlegen");
      return { key: String(j.key), url: `${base}/browse/${j.key}` };
    },
    async update(ctx, c, key, p) {
      const base = `${trimBase(c.url)}/rest/api/3/issue/${encodeURIComponent(key)}`;
      await ctx.json(await ctx.fetch(`${base}/comment`, { method: "POST", headers: headers(c), body: JSON.stringify({ body: adf([ctx.review.decision(p)], { text: "In Moqli öffnen", href: ctx.review.url(p) }) }) }), "Jira: Kommentar");
      const status = ctx.review.status(p);
      if (status !== "approved" && status !== "cancelled") return;
      const t = await ctx.json(await ctx.fetch(`${base}/transitions`, { method: "GET", headers: headers(c) }), "Jira: Übergänge");
      const want = (c.config.doneTransition ?? "").toLowerCase();
      const list = (t.transitions ?? []) as Any[];
      const tr = list.find((x) => want && (String(x.name).toLowerCase() === want || String(x.to?.name ?? "").toLowerCase() === want))
        ?? list.find((x) => x.to?.statusCategory?.key === "done")
        ?? list.find((x) => DONE_NAMES.has(String(x.name).toLowerCase()));
      if (!tr) throw new Error("Jira: kein Übergang zu „Erledigt“ gefunden (Übergang bei Freigabe angeben)");
      await ctx.json(await ctx.fetch(`${base}/transitions`, { method: "POST", headers: headers(c), body: JSON.stringify({ transition: { id: tr.id } }) }), "Jira: Übergang");
    },
  },
};
