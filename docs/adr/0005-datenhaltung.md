# ADR 0005 – Datenhaltung: PostgreSQL (auch eingebettet) und Objektspeicher

**Status:** angenommen (Phase 1, Iteration 2)

## Kontext

Ab Iteration 2 braucht Moqli Personen, Rollen, Projekte, Kommentare, Tokens und ein Protokoll. Zwei Betriebsarten sollen gleich gut funktionieren:

- **Einzelcontainer** zum Ausprobieren und für kleine Teams – ohne externe Dienste.
- **Betrieb mit PostgreSQL und S3** für Teams, Backups und spätere Hochverfügbarkeit.

Doku 04 sah Drizzle ORM vor.

## Entscheidung

- **Eine Datenbank-Sprache, zwei Treiber:** `DATABASE_URL=postgres://…` nutzt `pg`. Ohne Angabe läuft **PGlite** (PostgreSQL 17 als WASM) eingebettet im Datenverzeichnis. Die Tests nutzen PGlite im Speicher. Schema und SQL sind identisch, Unterschiede gibt es keine.
- **Schlankes SQL statt ORM:** Die Schnittstelle `Sql` hat `query`, `one` und `tx`. Migrationen werden fortlaufend in `schema.ts` angehängt und beim Start ausgeführt. Drizzle wäre für die rund 15 Tabellen mehr Abhängigkeit als Nutzen. Die Entscheidung kann später ohne Schemaänderung fallen.
- **Große Daten im Objektspeicher:** Quelldatei, Import-Bericht, Browser-Dokument und Vorschaubild liegen unter `files/<id>/…`, entweder im Dateisystem (`<dataDir>/blobs`) oder in S3 (SeaweedFS, MinIO, Garage, AWS). In PostgreSQL stehen nur Metadaten.
- **Geheimnisse nur als Hash:** Sitzungen, Zugriffstokens und Freigabelinks werden als SHA-256 gespeichert, Passwörter mit scrypt.

## Folgen

- `docker run` mit einem Volume genügt für den Start. Der Umstieg auf externes PostgreSQL geht über `moqli backup` und `moqli restore` (logisches Format, Iteration 3).
- PGlite verträgt nur einen Prozess. Mehrere Instanzen brauchen externes PostgreSQL und Valkey für Präsenz und Ereignisse.
- Dateien aus Iteration 1 (`data/files/<id>`) werden bei der Ersteinrichtung in das Projekt „Allgemein“ übernommen.
