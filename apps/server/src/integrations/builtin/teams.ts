/** Microsoft Teams: Ereignisse als Adaptive Card an einen Teams-Workflow */
import { eventSummary } from "../shared.ts";
import type { EventPayload, IntegrationPlugin } from "../types.ts";

export function teamsMessage(p: EventPayload) {
  const { title, text, facts } = eventSummary(p);
  return {
    type: "message",
    attachments: [{
      contentType: "application/vnd.microsoft.card.adaptive",
      contentUrl: null,
      content: {
        $schema: "http://adaptivecards.io/schemas/adaptive-card.json", type: "AdaptiveCard", version: "1.4",
        body: [
          { type: "TextBlock", text: title, weight: "Bolder", size: "Medium", wrap: true },
          { type: "TextBlock", text: p.project.name, isSubtle: true, spacing: "None", wrap: true },
          { type: "TextBlock", text, wrap: true },
          ...(facts.length ? [{ type: "FactSet", facts: facts.map(([title, value]) => ({ title, value })) }] : []),
        ],
        ...(p.file ? { actions: [{ type: "Action.OpenUrl", title: "In Moqli öffnen", url: p.file.url }] } : {}),
      },
    }],
  };
}

export const teams: IntegrationPlugin = {
  api: 1, id: "teams", name: "Microsoft Teams", category: "chat",
  description: "Meldet Versionen, Dev-Status, Kommentare und Freigaben als Karte in einem Teams-Kanal.",
  connection: {
    url: { placeholder: "URL des Teams-Workflows (…logic.azure.com/… oder …powerplatform.com/…)" },
    hint: "In Teams einen Workflow „Beim Empfang einer Teams-Webhookanforderung in einem Kanal posten“ anlegen und dessen Adresse eintragen; sie trägt die Berechtigung selbst.",
  },
  notify: { message: (_c, p) => ({ body: teamsMessage(p) }) },
};
