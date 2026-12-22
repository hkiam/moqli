# Screens bauen

Ein Screen in Moqli ist ein Frame auf der Arbeitsfläche, dessen Inhalt möglichst aus Instanzen
der eingebundenen Bibliothek besteht. Instanzen bleiben mit dem Original verbunden: Ändert sich
die Bibliothek, ziehen die Screens nach. Nachgebaute Rechtecke tun das nicht.

## Vorbereitung

1. `get_file_outline` der Zieldatei lesen: Welche Seiten und Frames gibt es, wo ist Platz?
2. `list_libraries` und `list_components` – welche Bausteine stehen zur Verfügung, welche
   Varianten und Eigenschaften haben sie (`detail: true`)?
3. Für neue Apps: `list_templates` und `create_file` mit `template` (iphone, ipad, android,
   desktop, web) liefern Geräterahmen und ein UI-Kit; `insert_pattern` fügt fertige
   Bildschirme ein (Anmelden, Liste, Detail, Einstellungen …).

## Bauen mit propose_changes

- Einen Satz zusammenhängender Änderungen in **einen** Aufruf packen. Neue Ebenen bekommen eine
  `ref`; spätere Befehle im selben Satz verweisen mit `"$ref"` darauf (etwa als `parent`).
- Instanzen mit `op: "instance"` und dem Komponentennamen aus `list_components`; Texte,
  Sichtbarkeit und Symbole darin über `props.layers` setzen, Varianten über `props.properties`.
- Abstände und Ausrichtung über Auto Layout (`autoLayout`), nicht über absolute Positionen.
- Farben, Abstände und Radien an Variablen binden (`props.bindVariables`), wenn die Bibliothek
  welche anbietet.
- Mit `apply: true` wird der Satz sofort angewendet, sonst wartet er im Editor auf Annahme.

## Viele ähnliche Screens

Einen Screen als Vorlage bauen, dann mit `clone` und eigener `ref` vervielfältigen. Kinder der
Kopie heißen im selben Satz `$<ref>/<alte ID>` und lassen sich dort ändern. Wiederkehrende
Zeilen, Karten oder Reiter als eigene Komponente mit Text-Eigenschaften anlegen statt zu kopieren.

## Ordnung auf der Fläche

- Screens in einer Zeile ab y = 0, in der Reihenfolge des Ablaufs.
- Hilfsbausteine darunter, mit mindestens 300 px Abstand, in einer Section.
- Neue oberste Ebenen ohne Position landen automatisch rechts neben allem Vorhandenen.

## Klickprototyp

Interaktionen hängen an Ebenen (`interactions` in `propose_changes` oder `set_interactions`).
Navigation, die in allen Instanzen gleich sein soll, gehört an die Komponente, nicht an jede
Instanz. `get_prototype_graph` zeigt danach Sackgassen, unerreichbare Screens und
widersprüchliche Ziele.

## Abschluss

1. `get_screenshot` jedes neuen Screens ansehen.
2. `lint_file` und bei Bedarf `check_contrast` laufen lassen.
3. `save_version` mit einer kurzen Beschreibung, was entstanden ist.
