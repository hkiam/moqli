# Moqli lesen

Struktur wird gelesen, nicht aus einem Bild erschlossen. Diese Übersicht sagt, welches Werkzeug
welche Frage beantwortet.

| Frage | Werkzeug |
|---|---|
| Welche Seiten und Frames hat die Datei? | `get_file_outline` |
| Wie ist eine Ebene aufgebaut (Größe, Position, Auto Layout, Stile, Variablenbindungen, Overrides)? | `get_node` |
| Welche CSS-Werte ergibt eine Ebene? | `inspect_node` |
| Wie weit liegen zwei Ebenen auseinander? | `measure` |
| Welche Texte stehen in einem Teilbaum, wörtlich? | `get_texts` |
| Worin unterscheiden sich zwei Varianten oder Screens? | `compare_nodes` |
| Welche Komponenten, Varianten und Eigenschaften gibt es? | `list_components` mit `detail: true` |
| Welche Variablen, Modi und Stile gibt es? | `get_variables`, `list_styles` |
| Wo wird eine Variable verwendet? | `get_variable_usage` |
| Wie ist der Klickpfad verdrahtet? | `get_prototype`, `get_prototype_graph` |
| Was hat sich seit einer Version geändert? | `get_changes`, `compare_versions` |
| Welche Annotationen und Kommentare gibt es? | `list_annotations`, `list_comments` |
| Wie sieht es aus? | `get_screenshot` |

## Große Dateien

`get_dump` liefert Roh-JSON eines Knotens, einer Seite oder der ganzen Datei, seitenweise über
`nextCursor`. Große Ergebnisse besser als Datei ablegen und lokal auswerten, zum Beispiel mit
`scripts/moqli-texte.mjs`, statt sie komplett in den Kontext zu laden.

## Fallstricke

- **Ausgeblendete Ebenen** sind im Baum, aber nicht im Bild. `get_node` meldet `visible`.
- **Instanzen** zeigen den Stand der Komponente plus Overrides. Was überschrieben ist, steht
  in `overridden`; der Rest kommt vom Original.
- **Hug und Fill** sind keine festen Maße. Die tatsächliche Größe steht in `bounds`, die Regel
  in `layout`.
- **Farben** nach Möglichkeit als Variable lesen (`bindings`), nicht als Hex-Wert. Der Hex-Wert
  ist nur der aktuelle Modus.
