<p align="center"><img src="docs/public/logo.png" width="96" alt="Moqli-Logo"></p>

# Moqli

Moqli ist ein Werkzeug für App-Design, das man selbst betreibt. Man öffnet darin Figma-Dateien,
bearbeitet sie zu mehreren gleichzeitig, baut Klickprototypen und holt sich für jeden Bildschirm
Code für React, SwiftUI oder Jetpack Compose. KI-Agenten wie Claude Code oder Cursor arbeiten über
eine MCP-Schnittstelle mit denselben Dateien. Ihre Änderungen kommen als Vorschlag an, und ein
Mensch nimmt sie an oder verwirft sie.

Die Oberfläche ist auf Deutsch.

![Der Editor mit einer iPhone-App: links Seiten und Ebenen, in der Mitte die Bildschirme, rechts die Eigenschaften](docs/public/screenshots/editor.png)

**Dokumentation:** <https://hkiam.github.io/moqli/>

## Warum es das gibt

Figma ist gut, aber die Dateien liegen in einer fremden Cloud, und an die Schnittstellen
kommt man nur mit Einschränkungen heran. Für viele Teams ist beides ein Problem: wenn Entwürfe
vertrauliche Abläufe zeigen, wenn Daten den eigenen Server nicht verlassen dürfen oder wenn
Entwicklung und KI-Agenten direkt mit den Entwürfen arbeiten sollen.

Moqli beschränkt sich deshalb bewusst auf einen Fall: **Oberflächen von Anwendungen entwerfen
und an die Entwicklung übergeben.** Whiteboards, Präsentationen und Marketing-Grafik gehören
nicht dazu.

## Was Moqli kann

**Entwerfen**
- Frames, Formen, Text, Vektorpfade, Bilder, Auto Layout, Constraints, Raster
- Komponenten mit Varianten und Eigenschaften, Instanzen mit Overrides
- Variablen mit Modi (zum Beispiel hell und dunkel), Farb-, Text- und Effektstile
- Bibliotheken, die mehrere Dateien und Projekte gemeinsam nutzen, auch in Ketten
  (Basis-Designsystem → Fachbausteine → Anwendung)
- Vorlagen für iPhone, iPad, Android, Desktop und responsive Websites

**Zusammenarbeiten**
- Gleichzeitiges Bearbeiten in Echtzeit, Kommentare und Erwähnungen
- Versionen, Branches mit Zusammenführen und Freigaben
- Rechte je Organisation, Team, Projekt und Datei; Anmeldung lokal, per OIDC (z. B. Entra ID,
  Keycloak) und mit Passkeys

**Prototypen**
- Interaktionen, Übergänge, Abläufe, Präsentationsmodus
- Eine Übersicht des Klickpfads, die Sackgassen und unerreichbare Bildschirme zeigt

**Übergabe an die Entwicklung**
- Ein Entwickeln-Modus mit Maßen, Abständen, Box-Modell und Code je Ebene
- Code-Erzeugung für CSS, React (mit Tailwind oder Fluent UI), React Native, SwiftUI und Compose,
  auch als ganzes Projekt
- Prüfungen für Kontrast, Barrierefreiheit, Textlängen und Übersetzungen
- Dev-Status je Frame, Verknüpfung mit Code im Repository, Webhooks und Anbindungen an
  GitLab, GitHub, Jira, OpenProject, Redmine, Teams und Slack

**KI**
- Ein MCP-Server mit gut 150 Werkzeugen: lesen, messen, Screenshots, Änderungen vorschlagen,
  Bibliotheken pflegen, Code erzeugen
- Ein eingebauter Assistent im Editor, der mit jeder OpenAI-kompatiblen Schnittstelle
  funktioniert, auch mit lokalen Modellen über Ollama oder LM Studio

**Import und Export**
- Import von `.fig` (Figma), Sketch und Penpot; ein Figma-Plugin für den Export aus Figma heraus
- Export als PNG, JPG, SVG, PDF und im eigenen Format `.moqli`

<table>
<tr>
<td width="50%"><img src="docs/public/screenshots/entwickeln.png" alt="Entwickeln-Modus mit erzeugtem React-Code"><br><sub>Entwickeln-Modus: React-Code und Box-Modell zum ausgewählten Bildschirm</sub></td>
<td width="50%"><img src="docs/public/screenshots/prototyp.png" alt="Prototyp-Modus mit eingezeichneten Klickwegen"><br><sub>Prototyp-Modus: Klickwege zwischen den Bildschirmen und Abläufe</sub></td>
</tr>
<tr>
<td width="50%"><img src="docs/public/screenshots/home.png" alt="Startseite mit zuletzt bearbeiteten Dateien"><br><sub>Startseite mit Projekten und Dateien</sub></td>
<td width="50%"><img src="docs/public/screenshots/desktop-dunkel.png" alt="Dunkle Oberfläche mit einem Dashboard-Entwurf"><br><sub>Dunkle Darstellung mit einem Desktop-Entwurf</sub></td>
</tr>
</table>

## Was Moqli nicht ist

- **Kein fertiges Produkt.** Moqli ist ein privates Projekt in aktiver Entwicklung. Vieles
  funktioniert und ist durch Tests abgesichert, aber es gibt Lücken und Ecken.
- **Kein vollständiger Figma-Klon.** Figma-Dateien werden gelesen und treu dargestellt, aber nicht
  jede Figma-Funktion hat eine Entsprechung. Figma-Plugins laufen nicht unverändert.
- **Nicht mehrsprachig.** Die Oberfläche gibt es derzeit nur auf Deutsch.

## Ausprobieren

Voraussetzung ist Node.js 22 oder neuer.

```bash
git clone https://github.com/hkiam/moqli.git
cd moqli
npm ci
npm start
```

Dann <http://127.0.0.1:4800> öffnen und die erste Organisation samt Konto anlegen. Danach unter
„Neue Datei“ eine Vorlage wählen oder eine `.fig`-Datei in das Fenster ziehen.

Eine Datenbank muss man nicht einrichten: Ohne weitere Angaben nutzt Moqli ein eingebettetes
PostgreSQL (PGlite) und legt alles im Ordner `data/` ab.

**Mit Docker** (Moqli, PostgreSQL und ein S3-kompatibler Speicher):

```bash
docker compose up -d --build
```

## Mit einem KI-Agenten verbinden

```bash
claude mcp add --transport http moqli http://127.0.0.1:4800/mcp
```

Die Anmeldung läuft per OAuth im Browser. Danach kann der Agent zum Beispiel gefragt werden:
„Zeig mir die Bildschirme der Datei ‚Stadtrad App‘ und bau den Bildschirm ‚Start‘ als
React-Komponente mit Tailwind nach.“ Wie das im Detail geht, steht in der
[Dokumentation](https://hkiam.github.io/moqli/ki/mcp).

## Aufbau

| Pfad | Inhalt |
|---|---|
| `apps/web` | Web-App: Startseite, Editor, Prototyp, Entwickeln-Modus, Verwaltung (React, Fluent UI) |
| `apps/server` | REST-API, Echtzeit-Synchronisation, MCP-Server, Anmeldung, Rechte (Fastify, PostgreSQL) |
| `apps/figma-plugin` | Figma-Plugin für den Export nach Moqli |
| `apps/vscode` | Erweiterung für VS Code |
| `packages/model` | Dokumentmodell und Befehle, die alle Wege teilen (Oberfläche, KI, MCP, Plugins) |
| `packages/render` | Renderer auf Basis von Skia (CanvasKit), im Browser und in Node |
| `packages/io-figma`, `packages/io-formats` | Import von Figma, Sketch und Penpot |
| `packages/io-code` | Code-Erzeugung und Prüfungen |
| `packages/text` | Textsatz |
| `e2e` | Ende-zu-Ende-Tests (Gherkin und Playwright) |
| `docs` | Diese Dokumentation als VitePress-Seite |

## Entwickeln

```bash
npm test                          # Unit-Tests (Vitest)
npm run typecheck                 # TypeScript
npm run dev:server                # Server mit Neustart bei Änderungen
npm run dev -w @moqli/web         # Web-App mit Hot Reload auf http://localhost:5173
```

Mehr dazu unter [Mitentwickeln](https://hkiam.github.io/moqli/entwicklung/).

## Lizenz

Moqli steht unter der [GNU Affero General Public License 3.0](LICENSE) (AGPL-3.0-or-later).

Das heißt: Moqli darf jeder kostenlos nutzen, verändern und betreiben, auch im Unternehmen.
Wer eine veränderte Fassung anderen als Dienst über das Netz anbietet, muss den geänderten
Quellcode den Nutzerinnen und Nutzern dieses Dienstes zugänglich machen.

Mitgelieferte Fremdbestandteile behalten ihre eigenen Lizenzen, unter anderem die Symbole von
[Lucide](https://lucide.dev) (ISC) sowie die Schriften Inter und Roboto (SIL Open Font License).
