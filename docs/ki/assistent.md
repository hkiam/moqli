# Assistent im Editor

Im Bereich **KI** der linken Leiste und unter **Aktionen** in der Werkzeugleiste arbeitet ein
Assistent direkt an der Auswahl. Er nutzt dieselben Befehle wie MCP und Plugins. Jede Änderung ist
ein normaler Rückgängig-Schritt.

## Was er kann

| Aktion | Wirkung |
|---|---|
| Ebenen benennen | Vergibt sprechende Namen für die ausgewählten Ebenen |
| Umschreiben | Formuliert Texte um |
| Kürzen | Macht Texte kürzer, etwa wenn sie nicht in eine Schaltfläche passen |
| Leichte Sprache | Überträgt Texte in Leichte Sprache |
| Übersetzen | Übersetzt alle Texte der Auswahl |
| Freie Anweisung | „Kopfzeile dunkel, Texte weiß“, „Abmelden-Schaltfläche ergänzen“ |

Für Übersetzen und Umformulieren schickt Moqli nur die Texte, nicht den ganzen Ebenenbaum. Das
spart Zeit und hält kleine Modelle bei der Sache.

## Einrichten

Der Assistent spricht jede OpenAI-kompatible Schnittstelle an:

```bash
MOQLI_AI_BASE_URL=https://api.openai.com/v1
MOQLI_AI_MODEL=<modell>
MOQLI_AI_API_KEY=<schlüssel>
```

Ohne `MOQLI_AI_MODEL` ist der Assistent aus. Organisationen dürfen in der Verwaltung zusätzlich
einen eigenen Anbieter hinterlegen (abschaltbar mit `MOQLI_AI_ORG_PROVIDERS=false`). Damit die
Schlüssel dort nicht im Klartext liegen, sollte `MOQLI_SECRET_KEY` gesetzt sein.

### Lokales Modell

Wenn keine Daten den Rechner verlassen sollen:

- **Docker:** `docker compose --profile ai up -d` startet Ollama. Ein Modell holen mit
  `docker compose exec ollama ollama pull <modell>`, dann `MOQLI_AI_BASE_URL=http://ollama:11434/v1`
  und `MOQLI_AI_MODEL=<modell>` setzen.
- **Mac mit Apple Silicon:** LM Studio oder ein anderer lokaler Server mit OpenAI-Schnittstelle,
  zum Beispiel `MOQLI_AI_BASE_URL=http://localhost:1234/v1`.

Lokale Modelle sind langsamer. Dann hilft es, `MOQLI_AI_TIMEOUT_SECONDS` auf 180 bis 240 zu setzen
und das Kontextfenster des Modells auf mindestens 16k. Bei kleinen Modellen begrenzt
`MOQLI_AI_MAX_LAYERS`, wie viele Ebenen eine Anfrage sieht.

Ein Richtwert mit einem 27B-Modell auf einem Mac: Ebenen umbenennen dauert rund 10 Sekunden,
57 Texte übersetzen rund 20 Sekunden. Anweisungen, die neue Bausteine anlegen, gelingen kleinen
Modellen oft nur halb. Das Ergebnis lässt sich mit Rückgängig verwerfen.
