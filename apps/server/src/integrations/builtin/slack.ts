/** Slack und Mattermost: Ereignisse als Nachricht an einen eingehenden Webhook */
import { eventSummary } from "../shared.ts";
import type { EventPayload, IntegrationPlugin } from "../types.ts";

export function slackMessage(p: EventPayload) {
  const { title, text, facts } = eventSummary(p);
  const lines = [`*${title}*  ·  ${p.project.name}`, text, ...facts.map(([k, v]) => `• ${k}: ${v}`), ...(p.file ? [`<${p.file.url}|In Moqli öffnen>`] : [])];
  return { text: lines.join("\n") };
}

export const slack: IntegrationPlugin = {
  api: 1, id: "slack", name: "Slack und Mattermost", category: "chat",
  description: "Meldet Versionen, Dev-Status, Kommentare und Freigaben als Nachricht in einem Slack- oder Mattermost-Kanal (eingehender Webhook).",
  connection: {
    url: { placeholder: "https://hooks.slack.com/services/… bzw. https://mattermost.firma.de/hooks/…" },
    hint: "In Slack eine App mit „Incoming Webhooks“ anlegen, in Mattermost unter Integrationen einen eingehenden Webhook; die Adresse trägt die Berechtigung selbst.",
  },
  notify: { message: (_c, p) => ({ body: slackMessage(p) }) },
};
