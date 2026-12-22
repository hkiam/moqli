# Moqli für VS Code

Zeigt die Frames und Komponenten aus Moqli, die für die Entwicklung markiert sind, direkt in VS Code. Die Erweiterung spricht den MCP-Server von Moqli an und nutzt dieselben Werkzeuge wie KI-Agenten (`list_dev_items`, `get_changes`, `list_annotations`, `generate_code`, `set_dev_status`, `link_code`, `inspect_node`, `export_asset`).

- **Für Entwicklung** (Aktivitätsleiste): Dateien mit ihren Einträgen. Geänderte Einträge stehen oben und haben ein Warnsymbol. Filtern lässt sich nach Bereit, Geändert seit Status, In Arbeit, Umgesetzt oder Alle.
- **Ebene untersuchen** (Lupe oben im Baum, am Eintrag oder `Moqli: Ebene untersuchen …`): einen Link zur Ebene einfügen (in Moqli: Rechtsklick → Kopieren als → Link zur Ebene, oder die Adresszeile mit `?node=…`; ein kopierter Link wird vorgeschlagen). Daneben öffnet sich eine Ansicht wie der Dev Mode: Vorschau, Maße (auch zur Seite), Text, Stile als CSS, Code Connect je Sprache (React, React Native, SwiftUI, Jetpack Compose, Fluent UI v9) zum Kopieren und die Assets darin. „Herunterladen“ speichert ein einzelnes Asset, „Alle herunterladen“ alle in einen Ordner (Vorschlag: `moqli.assetFolder`, Standard `assets`). SVG bleibt SVG, Rasterformate kommen als PNG im eingestellten Maßstab.
- **Details und Änderungen**: Status, Code-Link, Notiz, was sich seit dem Status geändert hat, Anforderungen mit Abnahmekriterien und Tickets sowie Annotationen und Maße. Die Ausgabe ist Markdown.
- **Code erzeugen**: React (TSX) mit Tailwind oder CSS-Modulen. Komponenten mit Code-Link werden importiert.
- **Status setzen**: In Arbeit oder Umgesetzt, auch mit einer Notiz wie einem PR-Link. Einen geänderten Eintrag bestätigst du, indem du den Status erneut setzt.
- **Mit geöffneter Datei verknüpfen** und **Verknüpften Code öffnen**.
- In der Statusleiste steht die Zahl der bereiten und der geänderten Einträge.

## Einrichten

1. In Moqli unter *Konto → Zugriffstokens* ein Token anlegen. Fürs Lesen reicht der Bereich „lesen“, für Status und Code-Links braucht es „schreiben“ und die Rolle „Entwickeln“.
2. In VS Code `Moqli: Zugriffstoken setzen` ausführen. Das Token liegt danach im Geheimnisspeicher von VS Code.
3. Unter `moqli.serverUrl` die Adresse des Servers eintragen, so wie sie im Browser steht.

## Installieren ohne Marketplace

```bash
npx @vscode/vsce package --no-dependencies
code --install-extension moqli-vscode-0.1.0.vsix
```

Zum Ausprobieren reicht auch: den Ordner in VS Code öffnen und mit F5 einen Erweiterungs-Host starten.
