# Mitentwickeln

## Lokal entwickeln

```bash
npm ci
npm run dev:server              # Server auf Port 4800, startet bei Änderungen neu
npm run dev -w @moqli/web       # Web-App mit Hot Reload auf http://localhost:5173
```

Die Web-App leitet `/api` und `/mcp` an den Server weiter. Für Änderungen an `apps/server` und den
Paketen, die der Server nutzt, startet `dev:server` neu; die Web-App lädt Module im laufenden Betrieb.

## Prüfungen

Vor jedem Commit sollten diese Befehle im Hauptordner fehlerfrei durchlaufen:

```bash
npx vitest run                    # Unit- und Integrationstests (rund 2.400)
npm run -s typecheck              # TypeScript für Pakete und Server
npx tsc -p apps/web --noEmit      # TypeScript für die Web-App
npm run -s plugin:typecheck       # Figma-Plugin
npm run -s build -w @moqli/web    # Build der Web-App
```

Vitest bitte immer aus dem Hauptordner starten. Einige Tests lesen Dateien aus `testdata/` über
relative Pfade und werden sonst still übersprungen.

## Ende-zu-Ende-Tests

Die Oberfläche ist mit deutschen Gherkin-Szenarien und Playwright abgedeckt (`e2e/`). Jeder Lauf
startet eine eigene, leere Moqli-Instanz auf einem eigenen Port.

```bash
npx playwright install chromium   # einmalig
npm run e2e                       # alle Szenarien
npm run e2e:smoke                 # nur die schnellen
```

Details, Konventionen und Teilläufe: [`e2e/README.md`](https://github.com/hkiam/moqli/blob/main/e2e/README.md).

## Wo was liegt

| Aufgabe | Ort |
|---|---|
| Neuer Befehl für das Dokument | `packages/model/src/ops.ts`, dann ist er in Oberfläche, MCP und Plugins nutzbar |
| Neues MCP-Werkzeug | `apps/server/src/*queries.ts` (Name, Beschreibung, Eingabeschema mit zod, Ausführung) |
| Neue Code-Ausgabe | `packages/io-code/src` |
| Neue Integration | `apps/server/src/integrations/builtin`, Typen in `types.ts` |
| Oberfläche | `apps/web/src` |

## Diese Dokumentation

Die Seite liegt in `docs/` und wird mit [VitePress](https://vitepress.dev) gebaut:

```bash
npm run docs:dev      # Vorschau mit Neuladen
npm run docs:build    # statische Seite nach docs/.vitepress/dist
```

Beim ersten Mal vorher `npm ci --prefix docs` ausführen. Ein Push auf `main` veröffentlicht die Seite
über GitHub Pages.

## Beiträge

Moqli steht unter der GNU AGPL 3.0 (AGPL-3.0-or-later). Beiträge werden unter derselben Lizenz
aufgenommen.

Fehlerberichte und Vorschläge sind als Issue willkommen. Bei größeren Änderungen bitte vorher ein
Issue aufmachen, damit wir die Richtung abstimmen können. Code, Kommentare, Commit-Texte und
Oberfläche sind auf Deutsch.
