# Editor-Plugins

Plugins erweitern den Editor um eigene Werkzeuge: umbenennen, prüfen, Inhalte erzeugen, Daten aus
eigenen Diensten holen. Ein Plugin besteht aus einem Manifest (`manifest.json`) und einer
JavaScript-Datei. Ein vollständiges Beispiel liegt in
[`examples/plugins/ebenen-nummerieren`](https://github.com/hkiam/moqli/tree/main/examples/plugins/ebenen-nummerieren).

Anbindungen an Fremdsysteme (Ticketsysteme, Chats, Repositories) laufen dagegen als
[Integrationen](/erweitern/integrationen) auf dem Server.

## Sicherheit

- Das Plugin läuft im Browser in einem eigenen Rahmen (`iframe` mit `sandbox="allow-scripts"`) mit
  leerer Herkunft: keine Anmeldung, keine Cookies, kein Zugriff auf Moqli oder andere Fenster.
- Netzwerkzugriff gibt es nur zu den Herkünften, die im Manifest unter `network` stehen. Ohne
  `network` ist jede Verbindung gesperrt.
- Editor und Plugin sprechen über einen eigenen `MessagePort`. Lädt sich der Rahmen neu, beendet
  Moqli das Plugin.
- Ändern darf ein Plugin die Datei nur mit dem Recht `write` und nur im Bearbeitungsmodus. Jeder
  `apply`-Aufruf ist ein Rückgängig-Schritt.
- Plugins für die ganze Organisation installieren nur Admins; die Installation steht im
  Protokoll. Entwicklungs-Plugins bleiben im eigenen Browser.
- Der Code läuft nie auf dem Server.

Eine Grenze bleibt: Ein Plugin, das seinen Rahmen auf eine fremde Adresse umlenkt, könnte dabei
einmalig Daten in der Adresse mitschicken, bevor Moqli es beendet. Installiere nur Plugins, deren
Code du kennst.

## Installieren und starten

- **Entwicklung:** Hauptmenü → Plugins → Plugins verwalten → „Entwicklungs-Plugin laden …“ und
  `manifest.json` zusammen mit der JavaScript-Datei auswählen.
- **Organisation (Admins):** im selben Dialog „Für die Organisation installieren …“. Eine neue
  Fassung mit derselben `id` ersetzt die alte.
- **Starten:** über das Hauptmenü, die Befehlspalette (`⌘K`) oder „Letztes Plugin erneut ausführen“
  (`⌥⌘P`). Es läuft immer nur ein Plugin.

## Manifest

```json
{
  "id": "de.beispiel.kontrast",
  "name": "Kontrast prüfen",
  "version": "1.2",
  "description": "Prüft Textfarben gegen ihren Hintergrund.",
  "api": 1,
  "main": "code.js",
  "permissions": ["write", "export"],
  "network": ["https://api.beispiel.de"],
  "menu": [
    { "name": "Auswahl prüfen", "command": "check" },
    { "name": "Einstellungen …", "command": "settings" }
  ]
}
```

| Feld | Bedeutung |
|---|---|
| `id` | eindeutiger Schlüssel aus Kleinbuchstaben, Ziffern, `.`, `-` und `_`, 2–64 Zeichen |
| `name` | Anzeigename, bis 60 Zeichen |
| `api` | Version der Schnittstelle, derzeit 1 |
| `main` | Name der JavaScript-Datei, nötig bei mehreren Dateien |
| `permissions` | `write` (Datei ändern), `export` (Ebenen als Bild exportieren); Lesen geht immer |
| `network` | erlaubte Herkünfte, nur `https://` (für `localhost` auch `http://`) |
| `menu` | Unterbefehle; der gewählte steht in `moqli.command` |

## Schnittstelle `moqli`

Alle Funktionen sind asynchron. Der Code läuft in einer `async`-Funktion, `await` geht also schon
auf oberster Ebene. Ein nicht abgefangener Fehler beendet das Plugin und erscheint als Meldung im
Editor.

| Aufruf | Ergebnis |
|---|---|
| `moqli.command`, `moqli.id`, `moqli.name`, `moqli.apiVersion` | Startbefehl und Angaben zum Plugin |
| `getSelection()`, `setSelection(ids)` | Auswahl lesen und setzen |
| `getNode(id)`, `getNodes(ids)` | Ebene(n) oder `null` |
| `findAll({ type?, name?, within?, limit? })` | Suche unterhalb der aktuellen Seite bzw. `within` |
| `currentPage()`, `getPages()`, `setCurrentPage(id)` | Seiten |
| `getVariables()` | Variablen mit Werten je Modus |
| `apply(ops)` | Änderungen (Recht `write`), liefert `{ refs }` mit den IDs neuer Ebenen |
| `getPluginData(id, key?)`, `setPluginData(id, key, value)` | eigene Daten an einer Ebene |
| `focus(ids)` | Ansicht auf Ebenen zoomen |
| `notify(text, { error? })` | Meldung im Editor |
| `exportNode(id, { format, scale })` | Bild als `Uint8Array` (Recht `export`) |
| `storage.get/set/delete/keys` | Speicher je Plugin und Gerät, bis 1 MB |
| `ui.show({ title, width, height })`, `ui.resize(w, h)`, `ui.hide()` | eigenes Fenster; das `document` des Rahmens ist die Oberfläche |
| `on(event, fn)`, `off(event, fn)` | `selectionchange`, `pagechange`, `documentchange` |
| `close(text?)` | Plugin beenden |

### Befehle für `apply`

Es sind dieselben Befehle wie bei MCP und beim KI-Assistenten: `create`, `update`, `move`, `delete`,
`clone`, `instance`, `page`, `component`, `variants`, `property`, `variables`. Neue Ebenen bekommen
eine `ref` und sind danach als `"$name"` ansprechbar.

```js
const [frame] = await moqli.getSelection();
const { refs } = await moqli.apply([
  { op: "create", ref: "titel", type: "text", parent: frame.id, props: { text: "Hallo", fontSize: 24, fill: "#1f1f21" } },
  { op: "update", id: frame.id, props: { autoLayout: { direction: "vertical", spacing: 12, padding: 16 } } },
]);
await moqli.setSelection([refs.titel]);
```

Alle Felder stehen in `packages/model/src/ops.ts` (`OpProps`).

## Unterschiede zu Figma

- Figma-Plugins laufen nicht unverändert. Die Schnittstelle ist asynchron und arbeitet mit
  einfachen Objekten und Befehlen statt mit lebenden Knotenobjekten. Logik und Oberfläche liegen in
  einem Rahmen statt in zwei.
- Widgets gibt es nicht. Für interaktive Inhalte auf der Fläche gibt es Code-Ebenen.
- Eine öffentliche Plugin-Sammlung gibt es nicht. Plugins gehören der Organisation oder bleiben im
  eigenen Browser.
