// Beispiel für ein externes Integrations-Plugin (siehe Doku „Integrationen“): Meldungen an einen eingehenden Rocket.Chat-Webhook.
// Ablegen als Ordner in MOQLI_PLUGIN_DIR (z. B. /opt/moqli/plugins/rocketchat/index.mjs), Server neu starten,
// dann unter Verwaltung → Integrationen aktivieren und im Projekt unter Webhooks verbinden.

const TITLE = {
  "version.created": "Neue Version", "dev_status.changed": "Dev-Status geändert", "code.linked": "Code verknüpft",
  "comment.created": "Neuer Kommentar", "review.requested": "Freigabe angefordert", "review.decided": "Freigabe entschieden", "review.cancelled": "Freigabe zurückgezogen",
};

/** @type {import("../../../apps/server/src/integrations/types.ts").IntegrationPlugin} */
export default {
  api: 1,
  id: "de.firma.rocketchat",
  name: "Rocket.Chat",
  version: "1.0",
  category: "chat",
  description: "Meldet Versionen, Dev-Status, Kommentare und Freigaben in einem Rocket.Chat-Kanal.",
  connection: {
    url: { placeholder: "https://chat.firma.de/hooks/<token>" },
    fields: [{ key: "channel", label: "Kanal", placeholder: "#design", pattern: "^[#@]", patternMessage: "Kanal mit # oder Person mit @ angeben" }],
    hint: "In Rocket.Chat unter Administration → Integrationen einen eingehenden Webhook anlegen; die Adresse trägt die Berechtigung selbst.",
  },
  notify: {
    message(connection, event) {
      const title = `${TITLE[event.event] ?? event.event}${event.file ? ` · ${event.file.name}` : ""}`;
      return {
        body: {
          ...(connection.config.channel ? { channel: connection.config.channel } : {}),
          text: `**${title}** (${event.project.name})${event.file ? `\n[In Moqli öffnen](${event.file.url})` : ""}`,
        },
      };
    },
  },
};
