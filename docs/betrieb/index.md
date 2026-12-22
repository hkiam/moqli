# Installation und Sicherung

Moqli ist ein einzelner Node-Prozess: REST-API, Echtzeit-Abgleich, MCP-Server und Web-App laufen
zusammen. Für den Betrieb braucht es außerdem eine Datenbank und einen Ort für Dateien.

| Einsatz | Datenbank | Dateien |
|---|---|---|
| Ausprobieren, Einzelplatz | eingebettetes PostgreSQL (PGlite) in `data/pg` | Ordner `data/` |
| Team-Server | PostgreSQL 17 | S3-kompatibler Speicher (SeaweedFS, Garage, AWS S3 …) |

## Mit Docker Compose

```bash
git clone https://github.com/hkiam/moqli.git
cd moqli
docker compose up -d --build
```

Das startet Moqli, PostgreSQL und SeaweedFS als S3-Speicher. Moqli ist danach unter
<http://127.0.0.1:4800> erreichbar und fragt beim ersten Aufruf nach Organisation und erstem Konto.

Optionale Profile:

| Profil | Startet | Aufruf |
|---|---|---|
| `sso` | Keycloak als Identitätsanbieter, auch als Brücke zu SAML | `docker compose --profile sso up -d` |
| `ai` | Ollama für den KI-Assistenten mit lokalem Modell | `docker compose --profile ai up -d` |

## Ein einzelner Container

Ohne externe Dienste, mit eingebetteter Datenbank und Dateien im Volume:

```bash
docker build -t moqli .
docker run -d -p 127.0.0.1:4800:4800 -v moqli-data:/data moqli
```

## Im Netz betreiben

- Einen Reverse-Proxy mit TLS davorsetzen (Caddy, Traefik, nginx). Moqli nutzt Server-Sent Events;
  der Proxy darf Antworten daher nicht puffern.
- `MOQLI_PUBLIC_URL` auf die öffentliche Adresse setzen. Ohne sie funktionieren SSO, sichere Cookies
  und Links in E-Mails nicht.
- Für Benachrichtigungen per E-Mail `MOQLI_SMTP_URL` setzen.
- Für verschlüsselte Geheimnisse in der Datenbank (API-Schlüssel der KI-Anbieter, Tokens von
  Integrationen) `MOQLI_SECRET_KEY` setzen.

Alle Einstellungen: [Konfiguration](/betrieb/konfiguration).

## Sicherung und Wiederherstellung

Moqli sichert täglich um 3 Uhr Datenbank und Dateien in ein Archiv (`MOQLI_BACKUP_AT`) und behält
die letzten sieben (`MOQLI_BACKUP_KEEP`). Von Hand:

```bash
npm run moqli -- backup                       # nach data/backups
npm run moqli -- restore <datei> --force      # Server vorher stoppen

docker compose exec moqli moqli backup        # im Container, landet in /data/backups
docker compose stop moqli
docker compose run --rm moqli moqli restore /data/backups/<datei> --force
docker compose start moqli
```

Das Format der Sicherung hängt nicht von der Datenbank ab. Eine Sicherung aus der eingebetteten
Datenbank lässt sich in PostgreSQL wiederherstellen und umgekehrt. So zieht man vom Einzelplatz auf
einen Server um.

::: warning Sicherungen woanders hinlegen
Die Sicherungen liegen standardmäßig im selben Volume wie die Daten. Für den Ernstfall gehören sie
regelmäßig an einen anderen Ort (`MOQLI_BACKUP_DIR` oder ein eigener Kopierjob).
:::

## Kommandozeile

`npm run moqli -- <befehl>` bzw. im Container `moqli <befehl>`:

| Befehl | Zweck |
|---|---|
| `backup`, `restore`, `backups` | Sicherung anlegen, einspielen, auflisten |
| `export`, `import` | einzelne Dateien als `.moqli` ausgeben bzw. `.moqli` und `.fig` einlesen |
| `lint` | Design-Linter ohne Server, etwa in einer CI-Pipeline |
| `tokens pull`, `tokens push` | Design-Tokens zwischen Datei und Repository abgleichen |
| `i18n pull`, `i18n push`, `i18n check` | Übersetzungen zwischen Datei und Repository abgleichen und prüfen |
| `code-scan` | React-Komponenten eines Repositorys einlesen und mit Komponenten der Datei verbinden |

Ohne Befehl zeigt `npm run moqli` alle Optionen.

## Aktualisieren

```bash
git pull
npm ci
npm run build -w @moqli/web
# Server neu starten
```

Datenbankänderungen spielt der Server beim Start selbst ein. Vorher eine Sicherung anzulegen schadet
nie. Ist im Browser noch eine ältere Fassung der Web-App geöffnet, bietet Moqli das Neuladen an.
