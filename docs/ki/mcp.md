# MCP-Server für Agenten

Moqli bringt einen [MCP-Server](https://modelcontextprotocol.io) mit. Darüber lesen und ändern
KI-Agenten wie Claude Code, Cursor oder VS Code mit Copilot die Entwürfe. Der Endpunkt ist
`/mcp` auf demselben Server wie die Web-App.

## Verbinden

**Mit OAuth (empfohlen).** Beim ersten Aufruf öffnet sich Moqli im Browser und fragt, ob der Agent
im Namen der angemeldeten Person zugreifen darf.

```bash
claude mcp add --transport http moqli http://127.0.0.1:4800/mcp
```

**Mit Zugriffstoken** (für Skripte und CI): unter **Konto → Zugriffstokens** ein Token anlegen und als
Kopfzeile mitgeben.

```bash
claude mcp add --transport http moqli http://127.0.0.1:4800/mcp \
  --header "Authorization: Bearer mqk_…"
```

Tokens gibt es in drei Stufen: *Lesen*, *Lesen und Schreiben* sowie *Lesen, Schreiben und
Verwaltung*. Die letzte Stufe können nur Admins vergeben; OAuth-Verbindungen bekommen sie nie.

## Was ein Agent kann

Der Server bietet gut 150 Werkzeuge. Die wichtigsten Gruppen:

| Zweck | Werkzeuge (Auswahl) |
|---|---|
| Orientieren | `list_projects`, `list_files`, `get_file_outline`, `search_nodes` |
| Genau lesen | `get_node`, `inspect_node`, `measure`, `get_texts`, `compare_nodes`, `get_variables` |
| Sehen | `get_screenshot` (Ebene, Frame oder Änderungssatz als Bild) |
| Ändern | `propose_changes`, `apply_change_set`, `discard_change_set`, `set_interactions` |
| Neu anlegen | `create_file` mit Vorlage, `insert_pattern`, `list_components`, `search_symbols` |
| Bibliotheken | `list_libraries`, `publish_library`, `library_impact`, `deprecate`, `get_variable_usage` |
| Prüfen | `lint_file`, `check_contrast`, `check_accessibility`, `check_translations`, `get_prototype_graph` |
| Code | `generate_code`, `export_react_project`, `export_native_project`, `export_tokens` |
| Übergabe | `list_dev_items`, `get_changes`, `set_dev_status`, `link_code`, `add_comment` |
| Versionen | `save_version`, `list_versions`, `compare_versions`, `create_branch`, `merge_branch` |
| Verwaltung | `get_org_overview`, Mitglieder, Teams, Richtlinien, Protokoll (nur mit Verwaltungs-Token) |

Ein Agent hat nie mehr Rechte als die Person, für die er arbeitet. Werkzeuge, für die das Token
nicht reicht, liefern eine verständliche Meldung statt eines Fehlers.

## Änderungen als Vorschlag

`propose_changes` nimmt eine Liste von Befehlen entgegen (anlegen, ändern, verschieben, löschen,
Instanz einfügen, Varianten, Variablen …) und legt daraus einen **Änderungssatz** an. Im Editor
erscheint er als Vorschlag. Ein Mensch sieht die Änderung, nimmt sie an oder verwirft sie. Mit
`apply: true` wendet der Agent den Satz direkt an, sofern die Person Bearbeitungsrechte hat. Auch
dann lässt sich jede Änderung rückgängig machen.

Während ein Agent arbeitet, kann er mit `set_status` eine Statuszeile setzen. Wer die Datei offen hat,
sieht seinen Cursor und was er gerade tut.

## Der Skill „designset-agent“

Der Server bietet zusätzlich einen MCP-Prompt `designset-agent` an. Er beschreibt in wenigen
Regeln, wie ein Agent Screens aus einer Bibliothek baut, Entwürfe genau liest und eine Umsetzung
gegen den Entwurf misst. Die Dateien liegen in `skills/designset-agent/` und sind auch als
MCP-Resources (`skill://designset-agent/…`) lesbar.

## Beispielaufträge

- „Zeig mir die Bildschirme der Datei ‚Stadtrad App‘ und bau ‚Start‘ als React-Komponente mit
  Tailwind nach. Nutze die Variablen als CSS-Variablen.“
- „Leg in ‚Stadtrad App‘ einen Bildschirm ‚Fahrt beenden‘ an. Nimm nur Komponenten aus der
  Bibliothek und verdrahte ihn vom Detail aus.“
- „Welche Frames sind für die Entwicklung bereit, und was hat sich seit gestern geändert?“
- „Prüf die Kontraste aller Bildschirme und schlag Korrekturen über Variablen vor.“
