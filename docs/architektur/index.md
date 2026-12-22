# Architektur

## Leitgedanken

1. **Ein Befehlssystem für alles.** Jede Änderung, ob per Maus, KI-Assistent, MCP, REST oder Plugin,
   ist ein typisierter Befehl aus `packages/model`. Rechteprüfung, Rückgängig und Protokoll hängen an
   diesen Befehlen. Eine neue Funktion steht damit automatisch auch Agenten zur Verfügung.
2. **Figma-Modell als Untergrenze.** Das Dokumentmodell kann abbilden, was Figma-Dateien enthalten.
   Unbekanntes aus dem Import bleibt erhalten, statt verloren zu gehen.
3. **Gleicher Code im Browser und auf dem Server.** Dokumentlogik, Layout und Renderer laufen auch
   in Node: für Vorschaubilder, Exporte, Screenshots für Agenten und Tests.
4. **Selbst betreiben als Normalfall.** Standardschnittstellen für alles Austauschbare: PostgreSQL,
   S3, OIDC, SMTP, OpenAI-kompatible KI.

## Überblick

```
 Browser (React, CanvasKit)          KI-Agenten (MCP)        Figma-Plugin, VS Code, CLI
          │  REST, SSE, Yjs-Abgleich         │                         │
          └──────────────────────────────────┼─────────────────────────┘
                                             ▼
                          Moqli-Server (Node, Fastify)
             Befehle · Rechte · Live-Dokumente · MCP · Import-Worker · Sicherung
                    │                         │                     │
             PostgreSQL / PGlite        S3 / Dateisystem      Identitätsanbieter, KI
```

## Bausteine

| Paket | Aufgabe |
|---|---|
| `packages/model` | Dokumentmodell, Befehle (`ops.ts`), Komponenten und Overrides, Auto Layout, Variablen, Migrationen |
| `packages/render` | Renderer auf CanvasKit (Skia als WebAssembly), im Browser über WebGL, in Node für Bilder |
| `packages/text` | Textsatz mit Schriftmetriken, Zeilenumbruch und Kürzung |
| `packages/io-figma` | Decoder für `.fig` und Abbildung auf das Moqli-Modell |
| `packages/io-formats` | Import von Sketch und Penpot |
| `packages/io-code` | Code-Erzeugung, Tokens, Linter, Prüfungen für Kontrast und Barrierefreiheit |
| `apps/server` | REST-API, Live-Dokumente, MCP-Server, Anmeldung, Rechte, Sicherung, Integrationen |
| `apps/web` | Web-App mit React 19 und Fluent UI 2 |

## Gemeinsames Bearbeiten

Der Live-Stand einer Datei ist ein Yjs-Dokument mit einer flachen Knotentabelle. Browser holen
fehlende Änderungen per HTTP und schicken eigene per HTTP zurück; der Server verteilt sie über
Server-Sent Events an alle anderen. Präsenz (Cursor, Auswahl, Beobachten) läuft über denselben
Kanal, wird aber nicht gespeichert.

Große Dateien teilt Moqli in ein Kopfdokument und ein Dokument je Seite. Der Browser lädt nur die
Seiten, die angesehen werden, und dazu die Komponenten, von denen sie abhängen. Warum das so gebaut
ist und was es misst, steht in [ADR 0006](/adr/0006-seitenweise-dokumente) und
[ADR 0007](/adr/0007-kompaktes-knotenformat).

Versionen sind unveränderliche Stände in der Ablage. Der Live-Stand verweist auf die Version, von der
er ausgeht. Branches sind eigene Dateien mit gemeinsamer Herkunft; beim Zusammenführen vergleicht
Moqli Knoten für Knoten und Eigenschaft für Eigenschaft.

## Rendern

Moqli zeichnet mit CanvasKit, also derselben Grafikbibliothek (Skia), die auch Chrome nutzt. Pfade,
Verläufe, Unschärfe, Mischmodi und Boolean-Operationen kommen damit aus einer Hand. Für importierte
Figma-Dateien nutzt der Renderer die Geometrie, die Figma in der Datei mitliefert, statt sie neu zu
berechnen ([ADR 0003](/adr/0003-viewer-nutzt-figma-geometrie)). Große Frames werden in Teilbilder
zerlegt und zwischengespeichert, damit Zoomen und Verschieben flüssig bleiben.

## Sicherheit

- Rechte werden auf dem Server bei jedem Befehl geprüft, nicht nur in der Oberfläche.
- Agenten und Tokens haben nie mehr Rechte als die Person, der sie gehören.
- Ausgehende Verbindungen (Webhooks, Datenquellen, Integrationen) sperren interne Netze, sofern sie
  nicht ausdrücklich freigegeben sind.
- Editor-Plugins laufen in einem abgeschotteten `iframe` ohne Zugriff auf die Sitzung.
- Geheimnisse in der Datenbank werden mit `MOQLI_SECRET_KEY` verschlüsselt.

## Architekturentscheidungen

| Nr. | Entscheidung |
|---|---|
| [0001](/adr/0001-monorepo-typescript) | Monorepo mit TypeScript |
| [0002](/adr/0002-renderer-canvaskit) | Renderer auf CanvasKit |
| [0003](/adr/0003-viewer-nutzt-figma-geometrie) | Der Viewer nutzt Figmas Geometrie |
| [0004](/adr/0004-crdt-offen) | Yjs als CRDT |
| [0005](/adr/0005-datenhaltung) | Datenhaltung in PostgreSQL und S3 |
| [0006](/adr/0006-seitenweise-dokumente) | Seitenweise Dokumente für große Dateien |
| [0007](/adr/0007-kompaktes-knotenformat) | Kompaktes Knotenformat |
