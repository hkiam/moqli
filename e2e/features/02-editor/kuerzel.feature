# language: de
@bereich:editor
Funktionalität: Editor – Tastenkürzel wie in Figma und Einstellungen der Arbeitsfläche
  Als Person, die von Figma kommt, möchte ich die gewohnten Kürzel für Zoom, Auswahl, Text und Gestaltung nutzen und
  die Arbeitsfläche an meine Arbeitsweise anpassen, damit ich ohne Umlernen schnell arbeite.

  Grundlage:
    Angenommen ich bin als Administration angemeldet

  @MOQLI-T226 @ui
  Szenario: Figma-Kürzel für Zoom, Kinder wählen, Verteilen, Bild platzieren und KI-Chat
    Angenommen eine Datei mit den Ebenen:
      | Typ      | Name  | X   | Y  | B   | H   | in    |
      | Frame    | Karte | 0   | 0  | 600 | 200 |       |
      | Rechteck | A     | 10  | 50 | 100 | 100 | Karte |
      | Rechteck | B     | 150 | 50 | 100 | 100 | Karte |
      | Rechteck | C     | 400 | 50 | 100 | 100 | Karte |
    Und ich die Datei öffne
    Wenn ich auf der Zeichenfläche die Tasten "⇧0" drücke
    Und ich auf der Zeichenfläche die Tasten "⌘+" drücke
    Dann ist der Zoom größer als 100 %
    Wenn ich auf der Zeichenfläche die Tasten "⌘−" drücke
    Und ich auf der Zeichenfläche die Tasten "⌘0" drücke
    Dann zeigt die Zoomanzeige "100 %"
    Wenn ich die Ebene "Karte" in der Ebenenliste auswähle
    Und ich auf der Zeichenfläche die Tasten "↩" drücke
    Dann sind in der Ebenenliste genau die Ebenen "A, B, C" ausgewählt
    Wenn ich auf der Zeichenfläche die Tasten "⌃⌥H" drücke
    Dann haben die Ebenen "A, B, C" gleiche waagerechte Abstände
    Wenn ich auf der Zeichenfläche die Tasten "⇧⌘K" drücke und die Dateiauswahl abbreche
    Dann hat sich die Dateiauswahl für Bilder geöffnet
    Und erscheint im Editor die Meldung "⇧⌘K platziert jetzt ein Bild (wie in Figma). Der KI-Chat liegt auf ⌃⌥K."
    Wenn ich auf der Zeichenfläche die Tasten "⌃⌥K" drücke
    Dann zeigt die linke Leiste den "KI-Assistent"

  @MOQLI-T246 @ui
  Szenario: Kürzel für Textausrichtung, Liste, Schriftgröße, Deckkraft per Ziffer, Füllung/Kontur tauschen und Tab
    Angenommen eine Datei mit den Ebenen:
      | Typ      | Name  | X   | Y   | B   | H   | Text       | Füllung | Kontur  |
      | Text     | Titel | 0   | 300 |     |     | Hallo Welt |         |         |
      | Rechteck | A     | 0   | 0   | 100 | 100 |            | #ff0000 | #000000 |
      | Rechteck | B     | 150 | 0   | 100 | 100 |            |         |         |
      | Rechteck | C     | 300 | 0   | 100 | 100 |            |         |         |
    Und ich die Datei öffne
    Wenn ich die Ebene "Titel" in der Ebenenliste auswähle
    Und ich auf der Zeichenfläche die Tasten "⌥⌘T" drücke
    Dann ist der Text "Titel" im Dokument "zentriert" ausgerichtet
    Wenn ich auf der Zeichenfläche die Tasten "⇧⌘8" drücke
    Dann ist der Text "Titel" im Dokument eine Aufzählungsliste
    Wenn ich auf der Zeichenfläche die Tasten "⌘>" drücke
    Dann hat der Text "Titel" im Dokument die Schriftgröße 17
    Wenn ich die Ebene "A" in der Ebenenliste auswähle
    Und ich auf der Zeichenfläche die Tasten "5 und 5" drücke
    Dann hat die Ebene "A" im Dokument die Deckkraft 55 %
    Wenn ich auf der Zeichenfläche die Tasten "3" drücke
    Dann hat die Ebene "A" im Dokument die Deckkraft 30 %
    Wenn ich auf der Zeichenfläche die Tasten "⇧X" drücke
    Dann hat die Ebene "A" im Dokument die Füllfarbe "#000000" und die Konturfarbe "#ff0000"
    Wenn ich die Ebene "B" in der Ebenenliste auswähle
    Und ich auf der Zeichenfläche die Tasten "Tab" drücke
    Dann sind in der Ebenenliste genau die Ebenen "A" ausgewählt

  @MOQLI-T247 @ui
  Szenario: Einstellungen der Arbeitsfläche: Schrittweite, Werkzeug aktiv lassen und Zoom mit dem Mausrad
    Angenommen eine Datei mit den Ebenen:
      | Typ      | Name | X | Y | B   | H   |
      | Rechteck | A    | 0 | 0 | 100 | 100 |
    Und ich die Datei öffne
    Wenn ich im Hauptmenü "Einstellungen" › "Schrittweite der Pfeiltasten" wähle
    Und ich auf der Kontoseite unter „Arbeitsfläche“ im Feld "⇧ + Pfeiltaste (px)" "8" eingebe
    Und ich auf der Kontoseite unter „Arbeitsfläche“ "Werkzeug nach dem Zeichnen aktiv lassen" einschalte
    Und ich auf der Kontoseite unter „Arbeitsfläche“ "Mausrad zoomt (⇧ + Rad verschiebt)" einschalte
    Und ich die Datei öffne
    Und ich die Ebene "A" in der Ebenenliste auswähle
    Und ich auf der Zeichenfläche die Tasten "⇧→" drücke
    Dann hat die Ebene "A" den X-Wert 8
    Wenn ich auf der Zeichenfläche die Tasten "R" drücke
    Und ich auf der Zeichenfläche eine Form von 100 × 60 px aufziehe
    Dann ist in der Leiste „Zeichenwerkzeuge“ das Werkzeug "Rechteck" aktiv
    Und steht in der Ebenenliste die Ebene "Rechteck 1"
    Wenn ich mir den Zoom merke
    Und ich mit dem Mausrad über der Zeichenfläche nach oben drehe
    Dann ist der Zoom größer als gemerkt
