# Erste Schritte

## Starten

Voraussetzung ist [Node.js](https://nodejs.org) 22 oder neuer. Weitere Dienste braucht man zum
Ausprobieren nicht.

```bash
git clone https://github.com/hkiam/moqli.git
cd moqli
npm ci
npm start
```

`npm start` baut beim ersten Mal die Web-App (etwa eine halbe Minute) und startet dann den Server
auf <http://127.0.0.1:4800>. Datenbank und Dateien landen im Ordner `data/`. Moqli nutzt dafür ein
eingebettetes PostgreSQL ([PGlite](https://pglite.dev)), das in Node läuft.

Einen anderen Port oder Ordner wählt man über Umgebungsvariablen:

```bash
PORT=4900 MOQLI_DATA_DIR=~/moqli-daten npm start
```

### Alternative: Docker

```bash
docker compose up -d --build
```

Das startet Moqli zusammen mit PostgreSQL und einem S3-kompatiblen Speicher (SeaweedFS). Details
unter [Betrieb](/betrieb/).

## Einrichten

Beim ersten Aufruf fragt Moqli nach dem Namen der Organisation und legt das erste Konto an. Diese
Person ist Eigentümerin der Organisation und Administratorin der Installation. Weitere Personen
lädt man unter **Verwaltung → Mitglieder** ein oder lässt sie sich über SSO anmelden.

![Startseite mit Projekten und Dateien](/screenshots/home.png)

## Die erste Datei

Unter **Neue Datei** gibt es Vorlagen:

| Vorlage | Inhalt |
|---|---|
| iPhone-App | Tab-Leiste mit vier Bereichen, Listen, Detail, Einstellungen mit hell und dunkel |
| iPad-App | Seitenleiste und Inhalt im Querformat, Detail, Formular |
| Android-App | Material 3 mit Navigationsleiste, FAB, Listen und Karten |
| Desktop-App | Dashboard mit Seitenleiste, Kennzahlen, Diagramm, Tabelle |
| Responsive Website | Startseite für Mobil, Tablet und Desktop mit Breakpoints |

Jede Vorlage bringt Gerätegröße, ein passendes UI-Kit als Komponenten und verlinkte Bildschirme
mit. Weitere fertige Bildschirme (Anmelden, Liste, Detail, Einstellungen, Leerzustand, Formular,
Dashboard, Onboarding) lassen sich später einfügen.

## Eine Figma-Datei öffnen

1. In Figma **Datei → Lokale Kopie speichern** wählen. Es entsteht eine `.fig`-Datei.
2. Die Datei in Moqli auf die Startseite oder in ein Projekt ziehen.
3. Moqli importiert sie im Hintergrund und zeigt danach einen Bericht: was übernommen wurde und wo
   es Abweichungen gibt (etwa fehlende Schriften oder Komponenten aus nicht vorhandenen
   Bibliotheken).

Wer regelmäßig aus Figma übernimmt, kann stattdessen das Figma-Plugin aus `apps/figma-plugin`
nutzen. Mehr dazu unter [Import und Export](/bedienung/import-export).

## Einen KI-Agenten anbinden

```bash
claude mcp add --transport http moqli http://127.0.0.1:4800/mcp
```

Beim ersten Aufruf öffnet sich Moqli im Browser und fragt, ob der Agent zugreifen darf. Wie es
weitergeht, steht unter [MCP-Server für Agenten](/ki/mcp).
