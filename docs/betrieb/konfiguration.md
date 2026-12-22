# Konfiguration

Moqli wird über Umgebungsvariablen eingestellt. Für Docker Compose gehören sie in `.env` oder in
`docker-compose.yml`, für `npm start` vor den Befehl oder in die Umgebung des Dienstes.

| Variable | Standard | Bedeutung |
|---|---|---|
| `HOST`, `PORT` | `127.0.0.1`, `4800` | Adresse des Servers (im Container `0.0.0.0`) |
| `MOQLI_DATA_DIR` | `data` | Datenverzeichnis (eingebettete Datenbank, Dateien ohne S3) |
| `DATABASE_URL` | – | `postgres://…`; ohne Angabe eingebettetes PostgreSQL unter `<data>/pg` |
| `MOQLI_S3_BUCKET` | – | S3 einschalten; dazu `MOQLI_S3_ENDPOINT`, `_REGION`, `_ACCESS_KEY`, `_SECRET_KEY`, `_PATH_STYLE` (Standard `true`) |
| `MOQLI_PUBLIC_URL` | – | Öffentliche Adresse; nötig für SSO, sichere Cookies und Links hinter einem Proxy |
| `MOQLI_LOCAL_LOGIN` | `true` | Anmeldung mit Passwort erlauben |
| `MOQLI_OIDC` | – | Kommagetrennte IDs der OIDC-Anbieter |
| `MOQLI_OIDC_<ID>_ISSUER`, `_CLIENT_ID`, `_CLIENT_SECRET` | – | Anbieterdaten |
| `MOQLI_OIDC_<ID>_NAME` | „Microsoft“ bei Entra | Beschriftung des Anmeldeknopfs |
| `MOQLI_OIDC_<ID>_AUTO_CREATE` | `true` | Unbekannte Personen automatisch anlegen |
| `MOQLI_OIDC_<ID>_DEFAULT_ROLE` | `member` | Rolle neuer Personen: `member` oder `guest` |
| `MOQLI_OIDC_<ID>_GROUPS_CLAIM` | `groups` | Claim mit Gruppen-IDs für Teams |
| `MOQLI_OIDC_<ID>_SCOPES` | `openid profile email` | Angeforderte Scopes |
| `MOQLI_OIDC_<ID>_AUTH_PARAMS` | – | Zusätzliche Parameter der Anmeldeseite, z. B. `kc_idp_hint=firma` |
| `MOQLI_OIDC_<ID>_DISCOVERY_URL` | – | Interne Adresse für Discovery, Token und Schlüssel (z. B. `http://keycloak:8080/realms/moqli`); der Issuer bleibt die öffentliche Adresse |
| `MOQLI_OIDC_<ID>_LOGOUT` | `true` | Beim Abmelden auch die Sitzung beim Anbieter beenden |
| `MOQLI_OIDC_ALLOW_INSECURE` | `false` | Anbieter über http erlauben (nur lokal zum Ausprobieren) |
| `MOQLI_SESSION_DAYS` | `14` | Gültigkeit einer Sitzung |
| `MOQLI_MAX_UPLOAD_MB` | `500` | Größte `.fig`-Datei |
| `MOQLI_BACKUP_AT` | `03:00` | Uhrzeit der täglichen Sicherung (Ortszeit des Servers); `off` schaltet ab |
| `MOQLI_BACKUP_KEEP` | `7` | Anzahl aufbewahrter Sicherungen |
| `MOQLI_AUTOSAVE_IDLE_MINUTES` | `10` | Automatischer Stand nach so vielen Minuten ohne Änderung (`aus` = keine automatischen Stände) |
| `MOQLI_AUTOSAVE_MAX_MINUTES` | `30` | Spätestens nach so vielen Minuten Dauerbearbeitung |
| `MOQLI_LIVE_CACHE_MB` | `2048` | Speicherbudget (MB, geschätzt) der Live-Dokumente zum gemeinsamen Bearbeiten; darüber werden am längsten unbenutzte ohne offene Verbindung verdrängt und bei Bedarf neu geladen. Messung: `GET /api/admin/memory` |
| `MOQLI_PAGE_IDLE_S` | `60` | Ruhezeit der Seiten-Docs großer Dateien (Sekunden): ohne Zugriff so lange → verdichten und nur noch kodiert halten; `0` = nie |
| `MOQLI_DOC_CACHE_MB` | `2048` | Speicherbudget (MB, geschätzt) der geladenen Volldokumente (Rendern, Export, Abfragen) |
| `MOQLI_IMPORT_MEMORY_MB` | `6144` | Arbeitsspeicher (MB) für den Import-Worker: .fig-Dateien werden in einem eigenen Thread importiert; große Dateien brauchen beim Dekodieren kurzzeitig rund 3 GB. Reicht er nicht, schlägt nur der Import mit einer Meldung fehl, der Server läuft weiter |
| `MOQLI_AI_MODEL` | – | KI im Editor: Modell bzw. Azure-Deployment; ohne Angabe ist die KI aus |
| `MOQLI_AI_BASE_URL` | `https://api.openai.com/v1` | OpenAI-kompatible API, z. B. `https://<name>.openai.azure.com/openai/v1` (Azure, Schlüssel als `api-key`) oder `http://localhost:11434/v1` (Ollama) |
| `MOQLI_AI_API_KEY` | – | Schlüssel des Anbieters (für lokale Modelle meist nicht nötig) |
| `MOQLI_AI_TIMEOUT_SECONDS` | `90` | Höchstdauer einer KI-Anfrage |
| `MOQLI_AI_MAX_LAYERS` | `400` | Ebenen, die eine KI-Anfrage höchstens sieht (für kleine lokale Modelle verringern) |
| `MOQLI_AI_ORG_PROVIDERS` | `true` | Organisationen dürfen in der Verwaltung einen eigenen KI-Anbieter eintragen |
| `MOQLI_SECRET_KEY` | – | Schlüssel, mit dem Geheimnisse in der Datenbank (API-Schlüssel der KI-Anbieter je Organisation) verschlüsselt werden; ohne ihn im Klartext |
| `MOQLI_WEBHOOK_ALLOW_PRIVATE` | – | Webhook- und Datenquellen-Ziele in internen Netzen, die erlaubt sind: Hostnamen, IPs oder CIDR, kommagetrennt (`*` = alle). Ohne Eintrag lehnt Moqli Loopback-, private und Link-local-Ziele ab. |
| `MOQLI_GOOGLE_FONTS` | aus | `1` erlaubt der Verwaltung, fehlende freie Schriften per Knopf („Schriften dieser Datei“) von Google Fonts zu holen. Nur der Server lädt sie (TTF) und legt sie als Schriften der Organisation ab; Browser fragen Google nie an. `MOQLI_GOOGLE_FONTS_BASE` für einen Spiegel. |
| `MOQLI_GRAPH_TENANT_ID`, `MOQLI_GRAPH_CLIENT_ID`, `MOQLI_GRAPH_CLIENT_SECRET` | – | App-Registrierung in Entra ID für Datenquellen aus SharePoint und OneDrive (Microsoft Graph, Anwendungsrechte Sites.Read.All bzw. Files.Read.All). Ohne Angabe sind nur Dateien und REST-Adressen möglich. |
| `MOQLI_BACKUP_DIR` | `<data>/backups` | Ziel der Sicherungen |
| `MOQLI_SMTP_URL` | – | E-Mail-Benachrichtigungen (Erwähnungen, Antworten, Freigaben): `smtp://benutzer:passwort@host:587` oder `smtps://…:465`; ohne Eintrag kein Versand. Personen können Mails im Konto abschalten. |
| `MOQLI_MAIL_FROM` | `Moqli <moqli@localhost>` | Absender der Benachrichtigungen |

## Seltener gebraucht

| Variable | Standard | Bedeutung |
|---|---|---|
| `MOQLI_WEB_DIST` | `apps/web/dist` | Ordner der gebauten Web-App |
| `MOQLI_PLUGIN_DIR` | – | Verzeichnis mit externen [Integrations-Plugins](/erweitern/integrationen) |
| `MOQLI_CODING_AGENT_URL`, `_TOKEN`, `_NAME`, `_TIMEOUT_SECONDS` | – | Externer Coding-Agent, an den Code-Ebenen mit angebundenem Repository ihre Aufträge schicken |
| `MOQLI_COMPACT_PAGES` | an | Kompaktes Speicherformat für Seiten großer Dateien (`0` = bisheriges Format), siehe [ADR 0007](/adr/0007-kompaktes-knotenformat) |
