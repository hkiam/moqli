/**
 * Anforderungen am Frame über REST (/api/q/<name>) und MCP: User Stories mit Abnahmekriterien lesen und pflegen,
 * Tickets in GitHub, GitLab, Jira, Azure DevOps und Redmine verknüpfen, anlegen und abgleichen.
 * Für Agenten: vor generate_code die Anforderungen des Frames lesen; nach der Umsetzung Kriterien abhaken.
 */
import { z } from "zod";
import type { Query } from "./queries.ts";

const define = <S extends z.ZodRawShape>(q: Query<S>): Query<S> => q;
const fileId = z.uuid().describe("Datei-ID");
const requirementId = z.uuid().describe("ID der Anforderung (aus list_requirements)");
const system = z.string().regex(/^[a-z0-9][a-z0-9._-]{1,63}$/, "Plugin-ID eines Ticketsystems (siehe list_requirements → systems)");
const criteria = z.array(z.object({
  id: z.string().max(40).optional().describe("ID eines bestehenden Kriteriums (behält den Haken)"),
  text: z.string().max(1000), done: z.boolean().optional(),
})).max(100);

export const requirementQueries = [
  define({
    name: "list_requirements",
    title: "Anforderungen",
    description: "Anforderungen (User Stories mit Abnahmekriterien, Status open/in_progress/done, verknüpften Tickets und Testfällen mit letztem Ergebnis passed/failed/blocked/open) einer Datei oder eines Frames (nodeId). Dazu die Ticket-Verbindungen des Projekts (systems) für create_issue und die Verbindungen zum Testmanagement (testSystems) für create_test.",
    input: { fileId, nodeId: z.string().max(200).optional() },
    async run(ctx, { fileId, nodeId }) {
      return { json: { requirements: await ctx.requirements.list(ctx.principal, fileId, nodeId), systems: await ctx.requirements.systems(ctx.principal, fileId), testSystems: await ctx.requirements.testSystems(ctx.principal, fileId) } };
    },
  }),
  define({
    name: "save_requirement",
    title: "Anforderung anlegen oder ändern",
    description: "Ohne requirementId: neue Anforderung am Frame nodeId (title Pflicht). Mit requirementId: nur die angegebenen Felder ändern. criteria ersetzt die Liste (ids bestehender Kriterien mitgeben, sonst gehen Haken verloren). Text und Kriterien ändern braucht Bearbeitungsrecht; nur Haken (done) und status setzen reicht die Rolle Entwickeln.",
    input: {
      fileId, requirementId: requirementId.optional(), nodeId: z.string().max(200).optional(),
      title: z.string().trim().min(1).max(300).optional(), story: z.string().max(8000).optional().describe("z. B. „Als … möchte ich …, damit …“"),
      criteria: criteria.optional(), status: z.enum(["open", "in_progress", "done"]).optional(),
    },
    action: "develop",
    async run(ctx, { fileId, requirementId, ...b }) {
      return { json: await ctx.requirements.save(ctx.principal, fileId, requirementId, b) };
    },
  }),
  define({
    name: "delete_requirement",
    title: "Anforderung löschen",
    description: "Löscht eine Anforderung (Tickets bleiben im Ticketsystem bestehen).",
    input: { fileId, requirementId },
    action: "write",
    async run(ctx, { requirementId }) {
      await ctx.requirements.remove(ctx.principal, requirementId);
      return { json: { deleted: true } };
    },
  }),
  define({
    name: "link_issue",
    title: "Ticket verknüpfen",
    description: "Verknüpft ein vorhandenes Ticket über seine Adresse: GitHub-Issue/Pull-Request, GitLab-Issue/Merge-Request, Jira-Vorgang (…/browse/KEY-1), Azure-DevOps-Work-Item (…/_workitems/edit/1), Redmine-Ticket (…/issues/1), OpenProject-Arbeitspaket (…/work_packages/1) oder ein Ticket eines aktiven externen Ticket-Plugins. Passt eine Verbindung des Projekts, werden Titel und Stand abgefragt. remove=true löst die Verknüpfung (url oder Schlüssel).",
    input: { fileId, requirementId, url: z.string().max(1000), remove: z.boolean().default(false) },
    action: "develop",
    async run(ctx, { requirementId, url, remove }) {
      return { json: remove ? await ctx.requirements.unlinkIssue(ctx.principal, requirementId, url) : await ctx.requirements.linkIssue(ctx.principal, requirementId, url) };
    },
  }),
  define({
    name: "create_issue",
    title: "Ticket anlegen",
    description: "Legt aus der Anforderung ein Ticket an (Titel, Story, Abnahmekriterien als Checkliste, Link auf den Frame) und verknüpft es. system wählt die Verbindung (Plugin-ID, siehe list_requirements → systems), sonst die erste des Projekts (Verbindungen: Projekt → Webhooks mit dem Format eines aktiven Ticket-Plugins, eingebaut github, gitlab, jira, azure-devops, redmine oder openproject).",
    input: { fileId, requirementId, system: system.optional() },
    action: "develop",
    async run(ctx, { requirementId, system }) {
      return { json: await ctx.requirements.createIssue(ctx.principal, requirementId, system) };
    },
  }),
  define({
    name: "link_test",
    title: "Testfall verknüpfen",
    description: "Verknüpft einen vorhandenen Testfall über seine Adresse (eines aktiven Test-Plugins). Passt eine Verbindung des Projekts, werden Titel und letztes Ergebnis abgefragt. remove=true löst die Verknüpfung (url oder Schlüssel).",
    input: { fileId, requirementId, url: z.string().max(1000), remove: z.boolean().default(false) },
    action: "develop",
    async run(ctx, { requirementId, url, remove }) {
      return { json: remove ? await ctx.requirements.unlinkTest(ctx.principal, requirementId, url) : await ctx.requirements.linkTest(ctx.principal, requirementId, url) };
    },
  }),
  define({
    name: "create_test",
    title: "Testfall anlegen",
    description: "Legt aus der Anforderung einen Testfall im Testmanagement an (Abnahmekriterien als Schritte, Story und Link auf den Frame als Ziel, Soll-Bild des Frames als Anhang) und verknüpft ihn; Ergebnisse kommen per Webhook oder mit sync_issues. system wählt die Verbindung (Plugin-ID, siehe list_requirements → testSystems), sonst die erste des Projekts.",
    input: { fileId, requirementId, system: system.optional() },
    action: "develop",
    async run(ctx, { requirementId, system }) {
      return { json: await ctx.requirements.createTest(ctx.principal, requirementId, system) };
    },
  }),
  define({
    name: "sync_issues",
    title: "Tickets und Testfälle abgleichen",
    description: "Fragt Titel und Stand (offen/geschlossen) der verknüpften Tickets und das letzte Ergebnis der verknüpften Testfälle neu ab – einer Anforderung oder aller einer Datei.",
    input: { fileId, requirementId: requirementId.optional() },
    async run(ctx, { fileId, requirementId }) {
      return { json: await ctx.requirements.sync(ctx.principal, fileId, requirementId) };
    },
  }),
];
