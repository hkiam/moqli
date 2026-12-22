# Moqli E2E-Tests (Gherkin + Playwright)

Ende-zu-Ende-Tests als **deutsche Gherkin-Features**, ausgeführt mit [Playwright](https://playwright.dev) über
[playwright-bdd](https://vitalets.github.io/playwright-bdd). Jedes Szenario trägt eine feste Testfallnummer
(`@MOQLI-T…`); die Ergebnisse stehen zusätzlich als Cucumber-JSON bereit, etwa für ein Testmanagement.

## Schnellstart

```bash
npm install                     # im Repo-Root (Workspace e2e)
npx playwright install chromium # einmalig
npm run e2e                     # alle Szenarien
npm run e2e:smoke               # nur @smoke
npm run -w @moqli/e2e report    # HTML-Bericht öffnen
```

Der Lauf startet automatisch eine **isolierte Moqli-Instanz** (Port `E2E_PORT`, Standard 4810) mit leerer Datenbank in
`e2e/.data/<port>` und baut bei Bedarf die Web-App (`E2E_BUILD=1` erzwingt den Bau). Die Administration
(`support/konto.ts`) wird beim ersten Start angelegt – reine Testdaten, keine echten Zugangsdaten. Die Dev-Instanz
(4800/5173) wird nie berührt.

## Aufbau

```
e2e/
  features/<nn-bereich>/*.feature   Gherkin je Bereich (01 Anmeldung … 21 Leistung)
  steps/fixtures.ts                 Fixtures: moqli (REST/MCP-Client der Admin-Sitzung), welt (Szenario-Merkzettel)
  steps/allgemein.steps.ts          bereichsübergreifender Schrittkatalog
  steps/<bereich>.steps.ts          bereichsspezifische Schritte
  support/                          Server-Start, globale Einrichtung, Testkonto
  reports/                          cucumber.json, junit.xml, html/ (nicht eingecheckt)
```

## Konventionen

| Tag | Bedeutung |
|---|---|
| `@MOQLI-T<n>` | Testfallnummer (genau eine je Szenario) |
| `@bereich:<name>` | Bereich (Feature-Ebene) |
| `@ui` / `@api` | Browser-Test bzw. reiner REST-/MCP-Test |
| `@smoke` | schnelle Prüfung nach jedem Deploy |
| `@leistung` | Leistungsmessung mit Grenzwerten |
| `@bekannter-fehler` | bekannter Produktfehler (mit `@fehler:<Ticket>` verknüpfbar) |

- Szenarien sind **deklarativ** („Wenn ich die Ebene „Karte“ ausblende“), ohne URLs, CSS oder Wartezeiten.
- Lokatoren über Rollen und zugängliche Namen (`getByRole`, `getByLabel`). Fehlt ein zugänglicher Name, ist das ein
  UX-/Barrierefreiheitsbefund und wird in der App behoben, nicht im Test umgangen.
- Jedes Szenario legt seine Daten selbst an (Namen mit `welt.lauf`) – Szenarien laufen parallel.
- Testdaten bevorzugt über die REST-/MCP-Schnittstelle aufbauen (`moqli.aendern(datei, ops)` = `propose_changes`), den
  Zustand nach UI-Aktionen über `moqli.q("get_node", …)` prüfen.
- Schritttexte sind projektweit eindeutig; vor neuen Schritten in `steps/` suchen.

## Teilläufe

```bash
cd e2e
E2E_PORT=4811 E2E_FEATURES="features/13-versionen/**/*.feature" E2E_STEPS="steps/versionen.steps.ts" npx bddgen
E2E_PORT=4811 E2E_FEATURES=… E2E_STEPS=… npx playwright test -g "Branch"
```

Leistung großer Dateien (`features/21-leistung/grosse-bibliothek.feature`, synthetischer Testkörper aus
`tools/bigfile`): Standard 30.000 Knoten, `E2E_BIGFILE=1` 100.000, `E2E_BIGFILE_KNOTEN=<n>` beliebig;
`E2E_BIGFILE_DATEI=<pfad.moqli>` misst eine echte Datei (nur lokal, nie einchecken). Messwerte stehen im Anhang
„Leistung“ des Berichts; für echte Großdateien den Server mit `NODE_OPTIONS=--max-old-space-size=8192` starten.

Blockaden des Hauptthreads (`features/21-leistung/hauptthread.feature`): lange Aufgaben
(„longtask“), Zeit bis zur ersten Darstellung und Messpunkte der Ladeschicht. Zusatzschalter:
`E2E_GPU=1` (neuer Headless-Modus mit Grafikkarte; ohne ihn blockiert Software-WebGL jedes Zeichnen großer Seiten beim
„Commit“ und verfälscht die Messung), `E2E_PROFIL=<pfad>` (CPU-Profil, `.cpuprofile`), `E2E_SPUR=<pfad>` (Chrome-Trace,
in DevTools „Load profile“), `E2E_DOCWORKER=0|clone` (Lade-Worker aus bzw. Portionen strukturiert geklont),
`E2E_RASTER=0|1` (Übersichtsraster der Zeichenfläche aus bzw. unter 100 % immer an – gilt für alle Szenarien, z. B. um
den Rasterweg mit `02-editor` zu prüfen) und `E2E_BILDER=<ordner>` (`@MOQLI-T353`: Zeichenfläche nach jedem
Bedienschritt sofort und nach dem Nachzeichnen als PNG, zum Vergleich mit `E2E_RASTER=0`; dazu `aufzeichnen-<n>.png`,
während eine Detailstufe schrittweise entsteht), `E2E_DETAIL=0`
(Übersichtsraster ohne Detailstufen; `E2E_DETAIL=ganz`: Detailstufen am Stück statt schrittweise aufzeichnen, Vergleich
für Strang AG), `E2E_BIGFILE_GROSSER_FRAME=<n>` (erster Bildschirm der Spielwiese mit `n` Ebenen,
z. B. 8000 – dort greifen die Detailstufen) `E2E_SZENE_NEU=1` (Szene bei neuer Grundlage immer ganz neu aufbauen,
Vergleich für T383), `E2E_PORTIONEN=0` (angesehene Seite am Stück statt in Portionen anhängen, Vergleich für T381/T382)
`E2E_ZUSCHAUER=0` (fremde Änderungen an angesehenen Seiten über das Seiten-Doc statt als Knoten-Updates, Vergleich
für T393–T395) und `E2E_TEILBILDER=0` (große Frames ohne Teilbilder am Stück aufzeichnen; Einzeländerungen zeichnen den
ganzen Frame neu – Vergleich für T402, Strang AI) bzw. `E2E_RTREE=0` (Frame-Bilder ohne räumlichen Index aufzeichnen,
Abspielen spielt alle Ebenen ab – Vergleich für T402).

Ein anderer Port bekommt eigene Daten, eigene erzeugte Tests (`.features-gen/<port>`) und eigene Berichte
(`reports/<port>`), sodass mehrere Läufe parallel möglich sind. Chrome sperrt einige Ports (`net::ERR_UNSAFE_PORT`,
z. B. 5060/5061 für SIP, 6000, 6665–6669) – dann scheitern alle `@ui`-Szenarien sofort; einen anderen Port wählen.
Parallele Läufe im selben Checkout erst starten, wenn `apps/web/dist` gebaut ist (sonst bauen beide zugleich).
