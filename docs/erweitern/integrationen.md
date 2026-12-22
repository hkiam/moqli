# Integrationen

Integrationen verbinden Moqli mit anderen Systemen. Sie sind Plugins, die auf dem Server laufen, und
werden je Organisation unter **Verwaltung → Integrationen** eingeschaltet. Ein Projekt verbindet sich
dann in seinen Einstellungen mit einem konkreten Ziel, etwa einem GitLab-Projekt oder einem
Teams-Kanal.

## Eingebaut

| Integration | Fähigkeit |
|---|---|
| GitLab | Tickets, Freigaben als Ticket, Repository je Projekt (Code-Links prüfen, Tokens als Merge Request) |
| GitHub | Tickets, Repository je Projekt, Nachrichten an einen Webhook |
| Azure DevOps, Jira, OpenProject, Redmine | Tickets anlegen und Stand abfragen, Freigaben als Ticket |
| Microsoft Teams, Slack | Nachrichten bei neuen Versionen, Dev-Status, Code-Links, Kommentaren und Freigaben |
| Fluent UI | Code-Ziel für React mit Fluent UI 2 |

Unabhängig davon gibt es **Webhooks** im Moqli-eigenen Format: signiert mit HMAC, mit Wiederholung bei
Fehlern. Damit lassen sich eigene Dienste anbinden, etwa ein Coding-Agent, der auf neue Versionen
reagiert.

## Ein eigenes Plugin schreiben

Ein Integrations-Plugin ist ein ES-Modul mit `export default { … }`. Die Typen stehen in
`apps/server/src/integrations/types.ts`; ein vollständiges Beispiel für Rocket.Chat liegt in
[`examples/plugins/integration-rocketchat`](https://github.com/hkiam/moqli/tree/main/examples/plugins/integration-rocketchat).

```js
export default {
  api: 1,
  id: "de.beispiel.chat",
  name: "Unser Chat",
  category: "chat",
  description: "Meldet neue Versionen im Teamkanal.",
  connection: { url: { placeholder: "https://chat.beispiel.de/hooks/<token>" } },
  notify: {
    message: (connection, event) => ({ body: JSON.stringify({ text: `${event.event}: ${event.file?.name ?? event.project.name}` }) }),
  },
};
```

Fähigkeiten, die ein Plugin anbieten kann:

| Fähigkeit | Was das Plugin liefert |
|---|---|
| `notify` | `message(connection, event)` → `{ body, headers? }`; Moqli sendet per POST. Ereignisse: `version.created`, `dev_status.changed`, `code.linked`, `comment.created`, `review.requested`, `review.decided`, `review.cancelled` |
| `issues` | `parseUrl`, `create`, `fetch`, optional `matches` – Tickets zu Anforderungen |
| `reviews` | `create`, `update` – ein Ticket je Freigabe |
| `tests` | `parseUrl`, `create`, `fetch`, optional `hook` – Testfälle zu Anforderungen in einem Testmanagement |
| `repository` | `probe`, `exists`, `read`, `webUrl`, optional `search`, `proposeFile`, `createTag` |
| `codeExport` | `label`, `language`, `snippet(input, io)` – ein eigenes Code-Ziel im Entwickeln-Modus |

Regeln:

- Netzwerkaufrufe nur über `ctx.fetch`. Es sperrt interne Netze (außer denen in
  `MOQLI_WEBHOOK_ALLOW_PRIVATE`), folgt keinen Weiterleitungen und hat ein Zeitlimit.
- Ein Plugin sieht nur seine eigene Verbindung, keine Datenbank und keine Geheimnisse anderer
  Verbindungen.
- Externe Plugins laufen im Serverprozess. Deshalb legt sie nur der Betrieb ab, nie die Oberfläche:
  Datei oder Ordner in das Verzeichnis `MOQLI_PLUGIN_DIR` legen und den Server neu starten. Das
  Startprotokoll nennt geladene und abgelehnte Plugins.

REST: `GET /api/orgs/:id/integrations`, `PUT /api/orgs/:id/integrations/:plugin`.
MCP: `list_integrations`, `set_integration`.
