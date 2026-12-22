# language: de
@bereich:variablen
Funktionalität: Variablen anlegen, binden und ableiten
  Als Person im Designteam möchte ich Farben, Zahlen und Wahrheitswerte als Variablen pflegen und an Ebenen binden,
  damit Änderungen an einer Stelle überall wirken und Modes wie Hell/Dunkel möglich sind.

  @MOQLI-T100 @smoke @ui
  Szenario: Farbvariable anlegen, an die Füllung binden und Wert ändern
    Angenommen eine Datei mit dem Rechteck "Fläche" ohne Variablen
    Und ich habe die Ebene "Fläche" im Editor ausgewählt
    Wenn ich die Variablenansicht öffne
    Und ich in der Variablenansicht eine Variable vom Typ "Farbe" anlege
    Dann gibt es die Collection "Collection 1" mit der Farbvariable "farbe-1"
    Wenn ich in der Variablenansicht den Wert von "farbe-1" auf "0055FF" setze
    Und ich die Variablenansicht schließe
    Und ich im Inspektor beim Feld "Füllung" die Variable "farbe" binde
    Dann ist die Füllung von "Fläche" an die Variable "farbe-1" gebunden
    Und hat "Fläche" die Füllfarbe "#0055ff"
    Wenn ich die Variablenansicht öffne
    Und ich in der Variablenansicht den Wert von "farbe-1" auf "FF0000" setze
    Dann hat "Fläche" die Füllfarbe "#ff0000"

  @MOQLI-T248 @ui
  Szenario: Variablenansicht: erste Variable ohne Collection, Wert mit Enter übernehmen und rückgängig machen
    Angenommen eine leere Datei "Variablen"
    Und ich die Datei öffne
    Und ich die Bearbeitung einschalte
    Wenn ich die Variablenansicht öffne
    Dann zeigt die Variablenansicht den Leerzustand mit "Variable anlegen" und "Tokens importieren"
    Wenn ich in der Variablenansicht eine Variable vom Typ "Zahl" anlege
    Dann gibt es die Collection "Collection 1" mit der Zahlvariable "zahl-1"
    Wenn ich in der Variablenansicht den Wert von "zahl-1" auf "30" setze
    Dann hat die Variable "zahl-1" den Wert 30
    Wenn ich den letzten Schritt mit ⌘Z zurücknehme
    Dann hat die Variable "zahl-1" den Wert 0

  @MOQLI-T101 @ui
  Szenario: Mode hinzufügen und einem Frame zuweisen
    Angenommen eine Datei mit dem Frame "Karte" und dem Rechteck "Fläche" darin, gebunden an die Farbvariable "farbe-1" = "#0055ff"
    Und ich habe die Ebene "Karte" im Editor ausgewählt
    Wenn ich die Variablenansicht öffne
    Und ich in der Variablenansicht einen Mode hinzufüge
    Dann hat die Collection "Farben" die Modes "Mode 1, Mode 2"
    Wenn ich in der Variablenansicht den Wert von "farbe-1" im Mode "Mode 2" auf "000000" setze
    Und ich die Variablenansicht schließe
    Und ich im Inspektor für die Collection "Farben" den Mode "Mode 2" wähle
    Dann nutzt "Karte" für die Collection "Farben" den Mode "Mode 2"
    Wenn ich im Inspektor für die Collection "Farben" den automatischen Mode wähle
    Dann nutzt "Karte" für die Collection "Farben" keinen festen Mode mehr

  @MOQLI-T102 @ui
  Szenario: Variable als Alias auf eine andere Variable setzen
    Angenommen eine Datei mit den Farbvariablen "farbe-1" = "#0055ff" und "farbe-2" = "#888888", "farbe-2" an das Rechteck "Fläche" gebunden
    Und ich die Datei öffne
    Wenn ich die Variablenansicht öffne
    Und ich in der Variablenansicht "farbe-2" als Alias auf "farbe-1" setze
    Dann verweist "farbe-2" auf "farbe-1"
    Und hat "Fläche" die Füllfarbe "#0055ff"
    Wenn ich in der Variablenansicht den Wert von "farbe-1" auf "00AA00" setze
    Dann hat "Fläche" die Füllfarbe "#00aa00"
    Wenn ich in der Variablenansicht den Alias von "farbe-2" entferne
    Dann hat "farbe-2" wieder einen eigenen Farbwert

  @MOQLI-T103 @ui
  Szenario: Berechneter Wert: Zahlenvariable per Formel aus einer anderen ableiten
    Angenommen eine Datei mit den Zahlvariablen "basis" = 8 und "doppelt" = 1
    Und ich die Datei öffne
    Wenn ich die Variablenansicht öffne
    Und ich in der Variablenansicht bei "doppelt" die Formel "= {basis} * 2" eingebe
    Dann zeigt die Variablenansicht bei "doppelt" das Ergebnis "= 16"
    Wenn ich in der Variablenansicht den Wert von "basis" auf "10" setze
    Dann zeigt die Variablenansicht bei "doppelt" das Ergebnis "= 20"
    Wenn ich in der Variablenansicht bei "basis" die Formel "= {doppelt} + 1" eingebe
    Dann erscheint die Meldung "Die Formel verweist auf sich selbst (Zirkelbezug)."
    Und hat die Variable "basis" den Wert 10

  @MOQLI-T104 @ui
  Szenario: Zahlenvariable an den Auto-Layout-Abstand binden und wieder lösen
    Angenommen eine Datei mit dem Auto-Layout-Frame "Liste" mit zwei Kindern und der Zahlvariable "zahl-1" = 24
    Und ich habe die Ebene "Liste" im Editor ausgewählt
    Wenn ich im Inspektor beim Feld "Abstand" die Variable "zahl-1" binde
    Dann ist "spacing" von "Liste" an die Variable "zahl-1" gebunden
    Und haben die Kinder von "Liste" 24 px Abstand
    Wenn ich im Inspektor die Bindung am Feld "Abstand" löse
    Dann ist "spacing" von "Liste" nicht mehr gebunden
    Wenn ich den letzten Schritt mit ⌘Z zurücknehme
    Dann ist "spacing" von "Liste" an die Variable "zahl-1" gebunden

  @MOQLI-T105 @ui
  Szenario: Sichtbarkeit einer Ebene an eine Wahrheitswert-Variable binden und wieder lösen
    Angenommen eine Datei mit dem Frame "Karte" mit dem Rechteck "Hinweis" und der Wahrheitswert-Variable "zeigen" = wahr
    Und ich habe die Ebene "Hinweis" im Editor ausgewählt
    Dann steht im Inspektor bei „Sichtbar, wenn“ "Immer"
    Wenn ich im Inspektor beim Feld "Sichtbar, wenn" die Variable "zeigen" binde
    Dann steht im Inspektor bei „Sichtbar, wenn“ "zeigen"
    Und ist "visible" von "Hinweis" an die Variable "zeigen" gebunden
    Wenn ich im Inspektor die Bindung am Feld "Sichtbar, wenn" löse
    Dann steht im Inspektor bei „Sichtbar, wenn“ "Immer"
    Und ist "visible" von "Hinweis" nicht mehr gebunden
    Wenn ich in den Arbeitsmodus „Prototyp“ wechsle
    Dann gibt es im Inspektor kein Feld „Sichtbar, wenn“

  @MOQLI-T298 @ui
  Szenario: Über eine falsche Wahrheitswert-Variable ausgeblendete Ebene bleibt in der Ebenenliste auswählbar
    Angenommen eine Datei mit dem Frame "Karte" mit dem Rechteck "Hinweis" und der Wahrheitswert-Variable "zeigen" = falsch
    Und ich habe die Ebene "Hinweis" im Editor ausgewählt
    Wenn ich im Inspektor beim Feld "Sichtbar, wenn" die Variable "zeigen" binde
    Dann ist "Hinweis" ausgeblendet und an "zeigen" gebunden
    Wenn ich die ausgeblendete Ebene "Hinweis" in der Ebenenliste auswähle
    Dann steht im Inspektor bei „Sichtbar, wenn“ "zeigen"

  @MOQLI-T239 @ui
  Szenario: Bindungs-Popover am Radius zeigt nur Zahlenvariablen und bindet mit Enter
    Angenommen eine Datei mit dem Frame "Karte", der Zahlvariable "zahl-1" = 24 und der Farbvariable "farbe-1" = "#0055ff"
    Und ich habe die Ebene "Karte" im Editor ausgewählt
    Wenn ich im Inspektor am Feld "Radius" das Bindungs-Popover öffne
    Dann zeigt das Bindungs-Popover "zahl-1" mit dem Wert "24" und nicht "farbe-1"
    Wenn ich im Bindungs-Popover Enter drücke
    Dann ist "radius" von "Karte" an die Variable "zahl-1" gebunden
    Und hat "Karte" den Eckenradius 24
