---
name: designset-agent
description: Baut und prüft App-Screens in Moqli über das MCP – aus den Komponenten einer eingebundenen Bibliothek statt aus nachgebauten Rechtecken. Auslöser – „bau Screen X“, „mach daraus einen Klickprototyp“, „lies mir die Maße von X“, „stimmt die Umsetzung mit dem Entwurf überein?“. Grundsatz – fehlt ein Muster, nachfragen statt nachbauen.
---

# Designset-Agent

Dieser Skill beschreibt, wie ein KI-Agent über das Moqli-MCP mit Entwürfen arbeitet: Screens
aus einer Bibliothek zusammensetzen, Entwürfe genau lesen und eine Umsetzung im Code dagegen
messen. Der Moqli-Server bietet ihn als MCP-Prompt `designset-agent` an; das Argument
`modus` hängt die passende Referenz an.

## Drei Regeln

1. **Lesen statt raten.** Maße, Abstände, Farben und Texte kommen aus `get_node`, `measure`,
   `get_texts` und `get_variables`, nicht aus einem Bildschirmfoto und nicht aus dem
   Gedächtnis. Ein Bild (`get_screenshot`) zeigt, *ob* etwas stimmt, aber nicht, *welcher* Wert gilt.
2. **Bibliothek vor Eigenbau.** Vor jedem neuen Baustein `list_components` durchsuchen, auf
   Deutsch und Englisch (Zeile/Row, Kopf/Header, Schaltfläche/Button). Gibt es keinen
   passenden Baustein: **Fehlt ein Muster: nachfragen**, statt eine lokale Kopie zu bauen. Das
   Regelwerk der Datei (`get_design_rules`) kann Nachbauten sperren oder eine Begründung verlangen.
3. **Nach jedem Schreiben gegenlesen.** `propose_changes` legt einen Änderungssatz an. Danach
   über einen unabhängigen Weg prüfen: `get_screenshot` mit `changeSetId`, `get_node` auf die
   neuen Ebenen, bei Klickpfaden `get_prototype_graph`.

## Ablauf in Kürze

| Schritt | Werkzeuge |
|---|---|
| Orientieren | `list_projects`, `list_files`, `get_file_outline`, `list_libraries` |
| Bausteine finden | `list_components` (mit `detail: true` für Varianten und Eigenschaften), `search_symbols` |
| Bauen | `propose_changes` (Frames, Instanzen, Texte, Auto Layout, Variablenbindungen, Interaktionen) |
| Prüfen | `get_screenshot`, `get_node`, `measure`, `lint_file`, `check_contrast`, `check_accessibility` |
| Übergeben | `save_version`, `set_dev_status`, `link_code`, `add_comment` |

Mit `set_status` zeigt der Agent eine Statuszeile; wer den Entwurf im Editor offen hat, sieht
dann seinen Cursor am Frame.

## Wann nachfragen

- Ein Screen braucht ein Muster, das die Bibliothek nicht hat.
- Zwei Quellen widersprechen sich (die Annotation sagt A, der Entwurf zeigt B).
- Ein Text im Entwurf ist offensichtlich ein Platzhalter oder fehlerhaft: melden, nicht
  stillschweigend „korrigieren“.

## Referenzen

- Screens und Klickprototypen bauen: [references/sichten-bauen.md](references/sichten-bauen.md)
- Entwürfe genau lesen: [references/moqli-lesen.md](references/moqli-lesen.md)
- Umsetzung gegen den Entwurf messen: [references/umsetzung-pruefen.md](references/umsetzung-pruefen.md)
- Texte aus großen Leseergebnissen lokal auswerten: `scripts/moqli-texte.mjs`
