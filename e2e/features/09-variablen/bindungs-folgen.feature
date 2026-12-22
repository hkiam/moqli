# language: de
@bereich:variablen
Funktionalität: Gebundene Werte folgen nur geänderten Variablen
  Als Person im Designteam möchte ich, dass eine Variablenänderung genau die Ebenen nachzieht, die an diese Variable
  gebunden sind – wie in Figma –, und nicht nebenbei andere Ebenen der Datei umschreibt. Gebundene Werte aus einem
  älteren Stand, die nicht mehr zur Variable passen, zeigt die Prüfung als Befund „Wert veraltet“; abgeglichen wird
  ausdrücklich mit „Beheben“ bzw. über die Schnittstelle (sync_bindings).

  @MOQLI-T369 @ui
  Szenario: Variable ändern zieht nur die daran gebundenen Ebenen nach
    Angenommen eine Datei mit „Knopf“ an der Farbvariable „marke“ und der Altlast „Altlast“, deren gebundener Wert nicht zu „akzent“ passt
    Wenn ich die Datei im Bearbeiten-Modus öffne
    Und ich die Variablenansicht öffne
    Und ich in der Variablenansicht den Wert von "marke" auf "0000CC" setze
    Dann hat "Knopf" die Füllfarbe "#0000cc"
    Und hat "Altlast" die Füllfarbe "#0000ff"

  @MOQLI-T370 @ui
  Szenario: Prüfen meldet einen veralteten gebundenen Wert und gleicht ihn mit „Beheben“ ab
    Angenommen eine Datei mit „Knopf“ an der Farbvariable „marke“ und der Altlast „Altlast“, deren gebundener Wert nicht zu „akzent“ passt
    Wenn ich die Datei im Bearbeiten-Modus öffne
    Und ich mit ⌥3 in den Arbeitsmodus "Prüfen" wechsle
    Und ich in der Ebenenliste "Karte" anklicke
    Und ich im Inspektor den Abschnitt „Design-Linter“ öffne
    Dann steht im Design-Linter unter "Wert veraltet" ein Befund für "Altlast" mit "„akzent“"
    Und steht im Design-Linter unter "Wert veraltet" kein Befund mehr für "Knopf"
    Wenn ich im Design-Linter unter "Wert veraltet" bei "Altlast" auf „Beheben“ klicke
    Dann hat "Altlast" die Füllfarbe "#00aa00"
    Und steht im Design-Linter unter "Wert veraltet" kein Befund mehr für "Altlast"

  @MOQLI-T371 @api
  Szenario: Agent ändert eine Variable – gebundene Ebenen ziehen nach, die Altlast gleicht sync_bindings ab
    Angenommen eine Datei mit „Knopf“ an der Farbvariable „marke“ und der Altlast „Altlast“, deren gebundener Wert nicht zu „akzent“ passt
    Wenn ein Agent die Farbvariable "marke" über propose_changes auf "#0000cc" setzt
    Dann meldet die Antwort 1 nachgezogene Ebene
    Und hat "Knopf" die Füllfarbe "#0000cc"
    Und hat "Altlast" die Füllfarbe "#0000ff"
    Wenn ich die Datei über die Schnittstelle prüfen lasse
    Dann meldet der Linter für "Altlast" die Regel "stale-binding" mit "„akzent“"
    Und bietet er dafür die Korrektur "Mit den Variablen abgleichen" an
    Wenn ein Agent die gebundenen Werte über sync_bindings abgleicht
    Dann meldet der Abgleich 1 geänderte Ebene
    Und hat "Altlast" die Füllfarbe "#00aa00"
