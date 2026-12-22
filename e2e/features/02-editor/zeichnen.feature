# language: de
@bereich:editor
Funktionalität: Editor – Zeichnen, Duplizieren und Rückgängig
  Als Person, die Oberflächen entwirft, möchte ich Formen mit Werkzeugen und Tastenkürzeln anlegen, verschieben,
  duplizieren und Schritte zurücknehmen, damit ich schnell und ohne Angst vor Fehlern arbeiten kann.

  Grundlage:
    Angenommen ich bin als Administration angemeldet

  @MOQLI-T12 @smoke @ui
  Szenario: Rechteck zeichnen, verschieben und mit ⌘Z rückgängig machen
    Angenommen eine leere Datei "Zeichnen"
    Und ich die Datei öffne
    Und der Bearbeitungsmodus ist eingeschaltet
    Wenn ich die Tasten "R" drücke
    Und ich auf der Zeichenfläche eine Form von 200 × 120 px aufziehe
    Dann steht in der Ebenenliste die Ebene "Rechteck 1"
    Und ist in der Ebenenliste die Ebene "Rechteck 1" ausgewählt
    Und zeigt der Inspektor im Feld "B" etwa den Wert 200
    Und zeigt der Inspektor im Feld "H" etwa den Wert 120
    Wenn ich mir die Lage der Ebene "Rechteck 1" merke
    Und ich die Ebene "Rechteck 1" auf der Zeichenfläche um 100 px nach rechts ziehe
    Dann liegt die Ebene "Rechteck 1" etwa 100 px weiter rechts als gemerkt
    Wenn ich auf der Zeichenfläche die Tasten "⌘Z" drücke
    Dann liegt die Ebene "Rechteck 1" wieder an der gemerkten Stelle
    Wenn ich auf der Zeichenfläche die Tasten "⌘Z" drücke
    Dann steht in der Ebenenliste keine Ebene "Rechteck 1"
    Und gibt es im Dokument keine Ebene "Rechteck 1"
    Wenn ich auf der Zeichenfläche die Tasten "⇧⌘Z" drücke
    Dann steht in der Ebenenliste die Ebene "Rechteck 1"

  @MOQLI-T13 @ui
  Szenariogrundriss: Zeichenwerkzeuge per Tastenkürzel wählen
    Angenommen eine leere Datei "Werkzeuge"
    Und ich die Datei öffne
    Und der Bearbeitungsmodus ist eingeschaltet
    Wenn ich die Tasten "<Taste>" drücke
    Dann ist in der Leiste „Zeichenwerkzeuge“ das Werkzeug "<Werkzeug>" aktiv
    Wenn ich mit dem Werkzeug "<Werkzeug>" auf der Zeichenfläche eine Form von 160 × 100 px aufziehe
    Dann steht in der Ebenenliste die Ebene "<Ebenenname>"
    Und ist in der Leiste „Zeichenwerkzeuge“ das Werkzeug "Verschieben" aktiv

    Beispiele:
      | Taste | Werkzeug | Ebenenname |
      | R     | Rechteck | Rechteck 1 |
      | O     | Ellipse  | Ellipse 1  |
      | F     | Frame    | Frame 1    |
      | L     | Linie    | Linie 1    |

  @MOQLI-T14 @ui
  Szenario: Duplizieren mit ⌘D übernimmt den Versatz der letzten Kopie
    Angenommen eine Datei mit den Ebenen:
      | Typ      | Name       | X | Y | B   | H   |
      | Rechteck | Rechteck 1 | 0 | 0 | 100 | 100 |
    Und ich die Datei öffne
    Und die Ebenen "Rechteck 1" sind in der Ebenenliste ausgewählt
    Wenn ich auf der Zeichenfläche die Tasten "⌘D" drücke
    Dann steht in der Ebenenliste 2-mal die Ebene "Rechteck 1"
    Und gibt es im Dokument 2 Ebenen mit dem Namen "Rechteck 1"
    Und zeigt der Inspektor im Feld "X" den Wert "0"
    Wenn ich im Inspektor im Feld "X" "150" eingebe
    Und ich auf der Zeichenfläche die Tasten "⌘D" drücke
    Dann steht in der Ebenenliste 3-mal die Ebene "Rechteck 1"
    Und zeigt der Inspektor im Feld "X" den Wert "300"

  @MOQLI-T242 @ui
  Szenario: Werkzeugleiste mit Gruppenmenü und Section um zwei Frames aufziehen
    Angenommen eine Datei mit den Ebenen:
      | Typ   | Name | X   | Y | B   | H   |
      | Frame | A    | 0   | 0 | 200 | 200 |
      | Frame | B    | 300 | 0 | 200 | 200 |
    Und ich die Datei öffne
    Wenn ich in der Leiste „Zeichenwerkzeuge“ das Menü "Frame, Section, Slice" öffne
    Dann enthält das geöffnete Menü die Einträge "Frame F, Section ⇧S, Slice S"
    Und steht neben den Zeichenwerkzeugen die Schaltfläche "Aktionen"
    Wenn ich das Menü schließe
    Und ich auf der Zeichenfläche die Tasten "⇧1" drücke
    Dann zeigt die Zeichenfläche den ganzen Inhalt der Seite
    Wenn ich auf der Zeichenfläche die Tasten "⇧S" drücke
    Und ich auf der Zeichenfläche einen Rahmen um die Ebenen "A, B" aufziehe
    Dann ist in der Ebenenliste die Ebene "Section 1" aufgeklappt mit den Kindern "A, B"
    Und liegen "A, B" im Dokument in der Ebene "Section 1" vom Typ "Section"
    Wenn ich auf der Zeichenfläche die Tasten "⌘Z" drücke
    Dann liegen "A, B" im Dokument direkt auf der Seite
