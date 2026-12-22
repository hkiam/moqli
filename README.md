<p align="center"><img src="docs/public/logo.png" width="112" alt="Moqli-Logo"></p>

<h1 align="center">Moqli</h1>

<p align="center">
  <strong>App-Design auf dem eigenen Server – mit Figma-Dateien, echtem Code und KI-Agenten als Mitarbeitenden.</strong>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/Lizenz-Apache--2.0-blue" alt="Lizenz: Apache-2.0"></a>
  <img src="https://img.shields.io/badge/Node.js-%E2%89%A5%2022-5fa04e" alt="Node.js 22 oder neuer">
  <img src="https://img.shields.io/badge/Docker-Compose-2496ed" alt="Docker Compose">
  <img src="https://img.shields.io/badge/MCP-%E2%89%88160%20Werkzeuge-7c3aed" alt="MCP mit rund 160 Werkzeugen">
</p>

<p align="center">
  <a href="https://hkiam.github.io/moqli/">Dokumentation</a> ·
  <a href="https://hkiam.github.io/moqli/erste-schritte">In fünf Minuten starten</a> ·
  <a href="https://hkiam.github.io/moqli/ki/mcp">KI und MCP</a>
</p>

![Der Moqli-Editor mit den Bildschirmen einer iPhone-App](docs/public/screenshots/editor.png)

Moqli ist ein vollwertiges Design-Werkzeug für Anwendungsoberflächen, das man selbst betreibt.
Man zieht eine Figma-Datei hinein und arbeitet weiter, als wäre nichts gewesen: Komponenten,
Varianten, Variablen, Auto Layout, Prototypen, gemeinsames Bearbeiten in Echtzeit. Dazu kommt, was
Figma so nicht bietet: Branches mit echtem Zusammenführen, Barrierefreiheitsprüfung im Kern, Code
für vier Plattformen bis hin zum lauffähigen Projekt und eine MCP-Schnittstelle, über die
KI-Agenten alles können, was ein Mensch mit denselben Rechten auch kann.

Alles läuft auf dem eigenen Rechner oder Server. Zum Ausprobieren reicht `npm start`.

## Was Moqli besonders macht

### Figma-Dateien öffnen, ohne Figma
`.fig`-Dateien lassen sich direkt importieren, samt Komponenten, Varianten, Variablen und Auto
Layout. Gezeichnet wird mit Skia, derselben Grafikbibliothek, auf der auch Chrome aufbaut. Zu jedem
Import gibt es einen Bericht, was nicht exakt übernommen werden konnte. Wer laufend aus Figma
übernimmt, nutzt das mitgelieferte Figma-Plugin. Sketch und Penpot werden ebenfalls gelesen.

### KI-Agenten als Kollegen, nicht als Blackbox
Der eingebaute MCP-Server bietet rund 160 Werkzeuge: lesen, messen, Screenshots, Bildschirme bauen,
Bibliotheken pflegen, Code erzeugen, sogar die Organisation verwalten. Claude Code, Cursor oder
Copilot verbinden sich per OAuth und arbeiten mit den Rechten der Person, für die sie handeln. Ihre
Änderungen kommen als **Änderungssatz** an, den ein Mensch annimmt oder verwirft. Während ein Agent
arbeitet, sieht man im Editor seinen Cursor und was er gerade tut.

### Ein Befehlssystem für alles
Oberfläche, KI-Assistent, MCP, REST, CLI und Plugins ändern Dokumente mit denselben Befehlen. Deshalb
ist jede Änderung rückgängig zu machen, steht im Protokoll und unterliegt denselben Rechten, egal
ob sie von einer Maus, einem Skript oder einem Sprachmodell kommt. Jede neue Funktion steht damit
automatisch auch Agenten und Plugins zur Verfügung.

### Vom Entwurf zum lauffähigen Projekt
Der Entwickeln-Modus zeigt zu jeder Ebene Maße, Box-Modell und Code für **CSS, React (Tailwind oder
Fluent UI), React Native, SwiftUI und Jetpack Compose**. Auf Knopfdruck entsteht ein komplettes
Vite-Projekt mit allen Bildschirmen und den Klickwegen des Prototyps. Komponenten, die es im Code
schon gibt, werden über Code-Links importiert statt nachgebaut. Tokens und Übersetzungen gleicht die
Kommandozeile mit dem Repository ab, eine VS-Code-Erweiterung bringt die Übergabe in den Editor.

### Arbeiten wie in der Softwareentwicklung
Versionen mit Vergleich je Frame, **Branches mit Drei-Wege-Merge** je Ebene und Eigenschaft,
Durchsichten wie bei einem Merge Request, Freigaben, Dev-Status mit Änderungserkennung, Webhooks und
Anbindungen an GitLab, GitHub, Jira, Azure DevOps, OpenProject, Redmine, Teams und Slack.

### Barrierefreiheit von Anfang an
Kontrast nach WCAG, Fokusreihenfolge, Rollen und Namen für Bedienelemente, Simulation von
Farbsehschwächen, Prüfung von Übersetzungen auf zu lange Texte, ein Design-Linter und ein
Assistent, der Texte in Leichte Sprache überträgt. Annotationen zur Semantik landen im erzeugten Code.

### Läuft bei dir
Ein Node-Prozess mit eingebetteter Datenbank für den Laptop, Docker Compose mit PostgreSQL und S3
für das Team. Anmeldung über OIDC (Entra ID, Keycloak …), SAML über Keycloak, SCIM, Passkeys und
zweiter Faktor. Tägliche Sicherungen, ein Protokoll für jede Änderung und, wenn gewünscht, ein
lokales Sprachmodell: Dann verlässt kein Entwurf den eigenen Server.

<table>
<tr>
<td width="50%"><img src="docs/public/screenshots/entwickeln.png" alt="Entwickeln-Modus mit erzeugtem React-Code"><br><sub><b>Entwickeln:</b> React-Code und Box-Modell zum ausgewählten Bildschirm</sub></td>
<td width="50%"><img src="docs/public/screenshots/prototyp.png" alt="Prototyp-Modus mit eingezeichneten Klickwegen"><br><sub><b>Prototyp:</b> Klickwege zwischen den Bildschirmen und benannte Abläufe</sub></td>
</tr>
<tr>
<td width="50%"><img src="docs/public/screenshots/pruefen.png" alt="Prüfen-Modus mit Kontrast- und Fokusbefunden"><br><sub><b>Prüfen:</b> Kontrast, Fokusreihenfolge und Barrierefreiheit direkt auf der Fläche</sub></td>
<td width="50%"><img src="docs/public/screenshots/desktop-dunkel.png" alt="Dunkle Oberfläche mit einem Dashboard-Entwurf"><br><sub><b>Entwerfen:</b> Desktop-Dashboard in der dunklen Darstellung</sub></td>
</tr>
</table>

## Auf Augenhöhe: Moqli neben Figma und Penpot

Figma ist der Maßstab, Penpot die bekannteste offene Alternative. So ordnet sich Moqli ein:

| | Figma | Penpot | Moqli |
|---|---|---|---|
| Selbst betreiben | – | ✔ | ✔ |
| Open Source | – | ✔ MPL-2.0 | ✔ Apache-2.0 |
| Figma-Dateien (`.fig`) öffnen | ✔ | über Plugin | ✔ direkt und über Plugin |
| Komponenten, Varianten, Variablen mit Modi | ✔ | ✔ | ✔ |
| Gemeinsam bearbeiten in Echtzeit | ✔ | ✔ | ✔ |
| Branches und Zusammenführen | ✔ ab Organization-Tarif | – | ✔ |
| Prototyp mit Variablen und Bedingungen | ✔ | einfache Interaktionen | ✔ |
| Code für die Entwicklung | CSS, SwiftUI, Compose; React über Code Connect und Plugins | CSS, HTML, SVG | CSS, React, React Native, SwiftUI, Compose, auch als ganzes Projekt |
| MCP-Server für KI-Agenten | ✔ | ✔ | ✔ lesend und schreibend, inkl. Verwaltung |
| KI-Assistent mit eigenem oder lokalem Modell | – | – | ✔ |
| Barrierefreiheitsprüfung eingebaut | über Plugins | über Plugins | ✔ |
| Anmeldung per SSO | ✔ ab Organization-Tarif | ✔ | ✔ OIDC, SAML über Keycloak, SCIM |
| Kosten | je Platz und Monat | kostenlos (selbst betrieben) | kostenlos |

<sub>Stand Ende 2026 nach öffentlich zugänglichen Angaben der Hersteller. Korrekturen gern als Issue.</sub>

**Wo die anderen vorn liegen**, gehört genauso dazu: Figma hat ein riesiges Plugin- und
Community-Ökosystem, FigJam, Slides und eine ausgereifte Desktop-App. Penpot hat ein Team und eine
Gemeinschaft dahinter, eine mehrsprachige Oberfläche und Jahre an Betriebserfahrung. Moqli ist ein
junges Projekt einer einzelnen Person, nur auf Deutsch und auf einen Zweck zugeschnitten:
Anwendungsoberflächen entwerfen und an die Entwicklung übergeben. Whiteboards, Präsentationen und
Illustration gehören bewusst nicht dazu.

## Ausprobieren

Voraussetzung ist Node.js 22 oder neuer.

```bash
git clone https://github.com/hkiam/moqli.git
cd moqli
npm ci
npm start
```

<http://127.0.0.1:4800> öffnen, Organisation und erstes Konto anlegen, dann unter **Neue Datei**
eine Vorlage wählen (iPhone, iPad, Android, Desktop, Website) oder eine `.fig`-Datei ins Fenster
ziehen. Eine Datenbank muss man nicht einrichten: Moqli bringt ein eingebettetes PostgreSQL (PGlite)
mit und legt alles im Ordner `data/` ab.

Für den Team-Betrieb mit PostgreSQL und S3-Speicher:

```bash
docker compose up -d --build
```

## Einen KI-Agenten anbinden

```bash
claude mcp add --transport http moqli http://127.0.0.1:4800/mcp
```

Die Anmeldung läuft per OAuth im Browser. Danach zum Beispiel:

> Leg in „Stadtrad App“ einen Bildschirm „Fahrt beenden“ an, nimm nur Komponenten aus der
> Bibliothek und verdrahte ihn vom Detail aus. Danach erzeug mir den Bildschirm als React-Komponente
> mit Tailwind.

Mehr dazu unter [MCP-Server für Agenten](https://hkiam.github.io/moqli/ki/mcp).

## Unter der Haube

TypeScript von vorn bis hinten: React 19 und Fluent UI 2 im Browser, Fastify auf dem Server,
CanvasKit (Skia als WebAssembly) zum Zeichnen in Browser und Node, Yjs für das gemeinsame
Bearbeiten, PostgreSQL oder PGlite für die Daten, das Dateisystem oder S3 für Dateien. Große Dateien
mit rund 100.000 Ebenen lädt Moqli seitenweise. Abgesichert ist das Ganze durch rund 2.400 Unit-
und Integrationstests sowie Ende-zu-Ende-Szenarien in Gherkin mit Playwright.

| Pfad | Inhalt |
|---|---|
| `apps/web` | Web-App: Startseite, Editor, Prototyp, Prüfen, Entwickeln, Verwaltung |
| `apps/server` | REST-API, Echtzeit-Abgleich, MCP-Server, Anmeldung, Rechte, Sicherung |
| `apps/figma-plugin`, `apps/vscode` | Figma-Plugin für den Export, Erweiterung für VS Code |
| `packages/model` | Dokumentmodell und das gemeinsame Befehlssystem |
| `packages/render`, `packages/text` | Renderer und Textsatz |
| `packages/io-figma`, `packages/io-formats` | Import von Figma, Sketch und Penpot |
| `packages/io-code` | Code-Erzeugung, Tokens, Linter, Barrierefreiheitsprüfungen |
| `e2e` | Ende-zu-Ende-Tests |
| `docs` | Dokumentation (VitePress) |

Architektur und Entscheidungen: [Dokumentation › Architektur](https://hkiam.github.io/moqli/architektur/).
Mitentwickeln: [Dokumentation › Mitentwickeln](https://hkiam.github.io/moqli/entwicklung/).

## Stand

Moqli ist jung und in aktiver Entwicklung. Der Funktionsumfang ist groß und gut getestet, trotzdem
gibt es Ecken, die noch nicht rund sind. Die Oberfläche ist derzeit nur auf Deutsch. Fehler,
Fragen und Ideen sind als [Issue](https://github.com/hkiam/moqli/issues) willkommen.

## Lizenz

Moqli steht unter der [Apache License 2.0](LICENSE). Man darf es frei nutzen, verändern, weitergeben
und in eigene Produkte einbauen, auch kommerziell und ohne den eigenen Code offenlegen zu müssen.
Bedingung ist nur, den Lizenztext und die Hinweise in [NOTICE](NOTICE) mitzugeben.

Mitgelieferte Fremdbestandteile behalten ihre eigenen Lizenzen, unter anderem die Symbole von
[Lucide](https://lucide.dev) (ISC) sowie die Schriften Inter und Roboto (SIL Open Font License).
