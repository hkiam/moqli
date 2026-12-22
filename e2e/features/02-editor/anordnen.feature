# language: de
@bereich:editor
Funktionalität: Editor – Ausrichten, Aufräumen, Auswählen und Suchen
  Als Person, die Oberflächen entwirft, möchte ich mehrere Ebenen ausrichten, gleichmäßig verteilen, gezielt
  auswählen und Texte suchen und ersetzen, damit Ordnung im Entwurf wenig Handarbeit kostet.

  Grundlage:
    Angenommen ich bin als Administration angemeldet

  @MOQLI-T18 @ui
  Szenario: Ausrichten links und Aufräumen als Reihe
    Angenommen eine Datei mit den Ebenen:
      | Typ      | Name | X   | Y  | B   | H   |
      | Rechteck | A    | 0   | 30 | 100 | 100 |
      | Rechteck | B    | 170 | 0  | 100 | 100 |
      | Rechteck | C    | 390 | 50 | 100 | 100 |
    Und ich die Datei öffne
    Und ich mir die Lage der Ebenen "A, B, C" merke
    Und die Ebenen "A, B, C" sind in der Ebenenliste ausgewählt
    Wenn ich im Inspektor auf "Links ausrichten" klicke
    Dann haben die Ebenen "A, B, C" im Dokument denselben X-Wert
    Wenn ich auf der Zeichenfläche die Tasten "⌘Z" drücke
    Dann liegen die Ebenen "A, B, C" wieder an den gemerkten Stellen
    Wenn ich auf der Zeichenfläche die Tasten "⌃⌥T" drücke
    Dann erscheint im Editor eine Meldung, die mit "Aufgeräumt als" beginnt
    Und erscheint im Editor eine Meldung mit "px"
    Und stehen die Ebenen "A, B, C" mit gleichen Abständen in einer Reihe oder Spalte

  @MOQLI-T422 @ui
  Szenario: Nach dem Aufräumen eines Rasters mit ungleichen Ebenen zeigt die intelligente Auswahl Abstandsgriffe
    Angenommen eine Datei mit den Ebenen:
      | Typ      | Name | X   | Y  | B  | H  |
      | Rechteck | A    | 0   | 0  | 40 | 20 |
      | Rechteck | B    | 120 | 5  | 20 | 20 |
      | Rechteck | C    | 0   | 80 | 25 | 40 |
      | Rechteck | D    | 110 | 90 | 40 | 15 |
    Und ich die Datei öffne
    Und ich die Bearbeitung einschalte
    Und die Ebenen "A, B, C, D" sind in der Ebenenliste ausgewählt
    Wenn ich auf der Zeichenfläche die Tasten "⌃⌥T" drücke
    Dann erscheint im Editor eine Meldung, die mit "Aufgeräumt als" beginnt
    Und zeigt die Fläche bei der Auswahl "A, B, C, D" in der Lücke zwischen "C" und "D" einen Abstandsgriff
    Wenn ich mir die Lage der Ebenen "A, B, C, D" merke
    Und ich den Abstandsgriff um 20 px nach rechts ziehe
    Dann liegen die Ebenen "B, D" um 20 px weiter rechts als gemerkt
    Und liegen die Ebenen "A, C" wieder an den gemerkten Stellen

  @MOQLI-T20 @ui
  Szenario: Suchen und Ersetzen ersetzt Text auf der Seite
    Angenommen eine Datei mit den Ebenen:
      | Typ  | Name   | X | Y | Text       |
      | Text | Gruß   | 0 | 0 | Hallo Welt |
    Und ich die Datei öffne
    Wenn ich auf der Zeichenfläche die Tasten "⌘F" drücke
    Dann ist das Fenster "Suchen und Ersetzen" geöffnet
    Und ist im Fenster "Suchen und Ersetzen" die Option "Texte" gewählt
    Wenn ich im Fenster „Suchen und Ersetzen“ im Feld "Suchen" "Welt" eingebe
    Dann zeigt das Fenster „Suchen und Ersetzen“ "1 Treffer in 1 Ebene(n)"
    Und listet das Fenster „Suchen und Ersetzen“ den Treffer "Hallo Welt" mit hervorgehobenem "Welt"
    Wenn ich im Fenster „Suchen und Ersetzen“ im Feld "Ersetzen durch" "Moqli" eingebe
    Und ich im Fenster „Suchen und Ersetzen“ auf "Alle ersetzen" klicke
    Dann steht im Dokument der Text "Hallo Moqli"
    Und erscheint im Editor eine Meldung mit "1 Treffer in 1 Ebene(n) ersetzt."

  @MOQLI-T21 @ui
  Szenario: Gleiche auswählen: alle Ebenen desselben Typs
    Angenommen eine Datei mit den Ebenen:
      | Typ      | Name    | X   | Y | B   | H   |
      | Rechteck | Karte 1 | 0   | 0 | 100 | 100 |
      | Rechteck | Karte 2 | 200 | 0 | 100 | 100 |
      | Ellipse  | Kreis   | 400 | 0 | 100 | 100 |
    Und ich die Datei öffne
    Wenn ich die Ebene "Karte 1" in der Ebenenliste auswähle
    Und ich mit der rechten Maustaste auf die Ebene "Karte 1" in der Ebenenliste klicke
    Und ich im Kontextmenü "Gleiche auswählen" › "Gleicher Ebenentyp" wähle
    Dann erscheint im Editor die Meldung "2 Ebene(n) ausgewählt."
    Und sind in der Ebenenliste genau die Ebenen "Karte 1, Karte 2" ausgewählt
    Und ist in der Ebenenliste die Ebene "Kreis" nicht ausgewählt
    Und zeigt der Inspektor im Kopf "2 Ebenen ausgewählt"

  @MOQLI-T22 @ui @tastatur-us
  Szenario: Eigenes Tastenkürzel im Kürzel-Dialog hinzufügen und zurücksetzen
    Angenommen eine Datei mit den Ebenen:
      | Typ      | Name  | X | Y | B   | H   |
      | Rechteck | Karte | 0 | 0 | 100 | 100 |
    Und ich die Datei öffne
    Wenn ich auf der Zeichenfläche die Tasten "⌘/" drücke
    Dann ist das Fenster "Tastaturkürzel" geöffnet
    Wenn ich im Fenster "Tastaturkürzel" im Feld "Kürzel suchen" "Lineale" eingebe
    Und ich im Fenster „Tastaturkürzel“ in der Zeile "Lineale ein/aus" auf „Kürzel hinzufügen“ klicke
    Dann zeigt im Fenster „Tastaturkürzel“ die Zeile "Lineale ein/aus" den Hinweis "Taste drücken … (Esc bricht ab)"
    Wenn ich die Tasten "⌥⇧R" drücke
    Dann zeigt im Fenster „Tastaturkürzel“ die Zeile "Lineale ein/aus" genau die Kürzel "⇧R, ⌥⇧R"
    Und zeigt das Fenster "Tastaturkürzel" die Schaltfläche "Alle zurücksetzen"
    Wenn ich im Fenster "Tastaturkürzel" auf "Fertig" klicke
    Und ich auf der Zeichenfläche die Tasten "⌥⇧R" drücke
    Dann sind die Lineale eingeblendet
    Wenn ich auf der Zeichenfläche die Tasten "⌘/" drücke
    Und ich im Fenster "Tastaturkürzel" auf "Alle zurücksetzen" klicke
    Und ich im Fenster "Tastaturkürzel" im Feld "Kürzel suchen" "Lineale" eingebe
    Dann zeigt im Fenster „Tastaturkürzel“ die Zeile "Lineale ein/aus" genau die Kürzel "⇧R"

  @MOQLI-T221 @ui
  Szenario: Auswahlrahmen auf dem Hintergrund eines Frames wählt die berührten Kinder
    Angenommen eine Datei mit den Ebenen:
      | Typ      | Name    | X   | Y   | B   | H   | in    |
      | Frame    | Start   | 0   | 0   | 600 | 400 |       |
      | Rechteck | Karte 1 | 40  | 200 | 120 | 120 | Start |
      | Rechteck | Karte 2 | 240 | 200 | 120 | 120 | Start |
      | Rechteck | Karte 3 | 440 | 200 | 120 | 120 | Start |
    Und ich die Datei öffne
    Und die Zeichenfläche zeigt die Ebenen "Start" groß
    Und ich mir die Lage der Ebene "Start" merke
    Wenn ich auf der Zeichenfläche von 20, 40 nach 580, 260 ziehe
    Dann sind in der Ebenenliste genau die Ebenen "Karte 1, Karte 2, Karte 3" ausgewählt
    Und liegt die Ebene "Start" wieder an der gemerkten Stelle
    Wenn ich die Auswahl aufhebe
    Und ich auf der Zeichenfläche bei 20, 40 klicke
    Dann sind in der Ebenenliste genau die Ebenen "Start" ausgewählt
    Wenn ich auf der Zeichenfläche von 20, 40 nach 60, 40 ziehe
    Dann liegt die Ebene "Start" etwa 40 px weiter rechts als gemerkt
