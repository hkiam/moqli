# language: de
@bereich:autolayout
Funktionalität: Auto Layout und Constraints
  Als Person, die App-Screens gestaltet, möchte ich Inhalte mit Auto Layout, Grids und Constraints anordnen,
  damit Screens sich bei anderen Inhalten und Größen wie im Code verhalten.

  Grundlage:
    Angenommen eine leere Datei "Auto Layout"

  @MOQLI-T78 @smoke @ui
  Szenario: Auto Layout aus nebeneinander liegenden Kindern
    Angenommen auf der Seite liegen die Ebenen
      | Ebene   | Art      | In      | X   | Y  | B   | H   | Füllung |
      | Frame 1 | Frame    |         | 0   | 0  | 380 | 140 | #ffffff |
      | A       | Rechteck | Frame 1 | 20  | 20 | 100 | 100 | #ff0000 |
      | B       | Rechteck | Frame 1 | 140 | 20 | 100 | 100 | #00aa00 |
      | C       | Rechteck | Frame 1 | 260 | 20 | 100 | 100 | #0000ff |
    Wenn ich die Datei zum Gestalten öffne
    Und ich im Ebenenpanel "Frame 1" auswähle
    Und ich im Abschnitt "Layout" auf "Auto Layout hinzufügen" klicke
    Dann ist im Abschnitt "Layout" der Schalter "Nebeneinander" gedrückt
    Und zeigt im Abschnitt "Layout" das Feld "Abstand" den Wert "20"
    Und zeigt die Kopfzeile des Abschnitts "Layout" "Auto Layout →"
    Und hat "Frame 1" ein Auto Layout "nebeneinander" mit Abstand 20
    Und liegen die Kinder "A, B, C" bei X "20, 140, 260" und Y "20, 20, 20"

  @MOQLI-T79 @ui
  Szenario: ⇧A auf Frame und auf Rechteck
    Angenommen auf der Seite liegen die Ebenen
      | Ebene    | Art      | In      | X   | Y   | B   | H   | Füllung |
      | Frame 1  | Frame    |         | 0   | 0   | 200 | 260 | #ffffff |
      | Oben     | Rechteck | Frame 1 | 20  | 20  | 160 | 100 | #ff0000 |
      | Unten    | Rechteck | Frame 1 | 20  | 140 | 160 | 100 | #0000ff |
      | Einzelne | Rechteck |         | 400 | 0   | 100 | 100 | #d9d9d9 |
    Wenn ich die Datei zum Gestalten öffne
    Und ich im Ebenenpanel "Frame 1" auswähle
    Und ich im Editor die Tasten "⇧A" drücke
    Dann erscheint die Meldung "Auto Layout angewendet – ⌘Z macht es rückgängig."
    Und zeigt im Abschnitt "Layout" das Feld "Abstand" den Wert "20"
    Und hat "Frame 1" ein Auto Layout "untereinander" mit Abstand 20
    Wenn ich im Ebenenpanel "Einzelne" auswähle
    Und ich im Editor die Tasten "⇧A" drücke
    Dann erscheint die Meldung "Auto Layout geht nur für Frames und Komponenten."
    Und hat "Einzelne" kein Auto Layout

  @MOQLI-T80 @ui
  Szenario: Untereinander mit größerem Abstand und Innenabstand oben
    Angenommen auf der Seite liegen die Ebenen
      | Ebene   | Art      | In      | B   | H   | Füllung | Auto Layout                      |
      | Frame 1 | Frame    |         | 400 | 200 | #ffffff | nebeneinander, Abstand 20        |
      | A       | Rechteck | Frame 1 | 60  | 60  | #ff0000 |                                  |
      | B       | Rechteck | Frame 1 | 60  | 60  | #00aa00 |                                  |
      | C       | Rechteck | Frame 1 | 60  | 60  | #0000ff |                                  |
    Wenn ich die Datei zum Gestalten öffne
    Und ich im Ebenenpanel "Frame 1" auswähle
    Und ich im Abschnitt "Layout" auf "Untereinander" klicke
    Und ich im Abschnitt "Layout" in das Feld "Abstand" "32" eingebe
    Dann hat "Frame 1" ein Auto Layout "untereinander" mit Abstand 32
    Und liegen die Kinder "A, B, C" bei X "0, 0, 0" und Y "0, 92, 184"
    Wenn ich im Abschnitt "Layout" auf "Innenabstand je Seite" klicke
    Dann zeigt der Abschnitt "Layout" die Felder "L, O, R, U"
    Wenn ich im Abschnitt "Layout" in das Feld "O" "40" eingebe
    Dann liegen die Kinder "A, B, C" bei X "0, 0, 0" und Y "40, 132, 224"
    Und zeigt die Kopfzeile des Abschnitts "Layout" "Auto Layout ↓"

  @MOQLI-T81 @ui
  Szenario: Kinder unten rechts und dann verteilt
    Angenommen auf der Seite liegen die Ebenen
      | Ebene   | Art      | In      | B   | H   | Füllung | Auto Layout                      |
      | Frame 1 | Frame    |         | 400 | 200 | #ffffff | nebeneinander, Abstand 20, fest  |
      | A       | Rechteck | Frame 1 | 60  | 60  | #ff0000 |                                  |
      | B       | Rechteck | Frame 1 | 60  | 60  | #00aa00 |                                  |
      | C       | Rechteck | Frame 1 | 60  | 60  | #0000ff |                                  |
    Wenn ich die Datei zum Gestalten öffne
    Und ich im Ebenenpanel "Frame 1" auswähle
    Und ich im Abschnitt "Layout" auf "Unten rechts" klicke
    Dann ist im Abschnitt "Layout" der Schalter "Unten rechts" gedrückt
    Und liegen die Kinder "A, B, C" bei X "180, 260, 340" und Y "140, 140, 140"
    Wenn ich im Abschnitt "Layout" im Menü "Abstand: Auto oder fester Wert" "Auto (gleichmäßig verteilen)" wähle
    Dann zeigt im Abschnitt "Layout" das Feld "Abstand" den Wert "Auto"
    Und liegen die Kinder "A, B, C" bei X "0, 170, 340" und Y "140, 140, 140"

  @MOQLI-T82 @ui
  Szenario: Kinder brechen in die nächste Zeile um
    Angenommen auf der Seite liegen die Ebenen
      | Ebene   | Art      | In      | B   | H   | Füllung | Auto Layout                      |
      | Frame 1 | Frame    |         | 300 | 200 | #ffffff | nebeneinander, Abstand 0, fest   |
      | A       | Rechteck | Frame 1 | 100 | 60  | #ff0000 |                                  |
      | B       | Rechteck | Frame 1 | 100 | 60  | #00aa00 |                                  |
      | C       | Rechteck | Frame 1 | 100 | 60  | #0000ff |                                  |
      | D       | Rechteck | Frame 1 | 100 | 60  | #ffaa00 |                                  |
    Wenn ich die Datei zum Gestalten öffne
    Und ich im Ebenenpanel "Frame 1" auswähle
    Und ich im Abschnitt "Layout" auf "Nebeneinander mit Umbruch" klicke
    Dann liegen die Kinder "A, B, C, D" bei X "0, 100, 200, 0" und Y "0, 0, 0, 60"
    Und zeigt der Abschnitt "Layout" die Felder "Zeilen"
    Wenn ich im Abschnitt "Layout" in das Feld "Zeilen" "24" eingebe
    Dann liegen die Kinder "A, B, C, D" bei X "0, 100, 200, 0" und Y "0, 0, 0, 84"

  @MOQLI-T83 @ui
  Szenario: Auto Layout als Grid
    Angenommen auf der Seite liegen die Ebenen
      | Ebene   | Art      | In      | B   | H   | Füllung | Auto Layout                      |
      | Frame 1 | Frame    |         | 400 | 200 | #ffffff | nebeneinander, Abstand 20, fest  |
      | A       | Rechteck | Frame 1 | 60  | 60  | #ff0000 |                                  |
      | B       | Rechteck | Frame 1 | 60  | 60  | #00aa00 |                                  |
      | C       | Rechteck | Frame 1 | 60  | 60  | #0000ff |                                  |
    Wenn ich die Datei zum Gestalten öffne
    Und ich im Ebenenpanel "Frame 1" auswähle
    Und ich im Abschnitt "Layout" auf "Grid" klicke
    Dann zeigt der Abschnitt "Layout" die Felder "Spalten, Zeilen, Abstand Spalten, Abstand Zeilen"
    Und steht im Abschnitt "Layout" der Hinweis "3 × 1"
    Und zeigt die Kopfzeile des Abschnitts "Layout" "Grid"
    Wenn ich im Ebenenpanel "C" auswähle
    Dann steht im Abschnitt "Layout" die Überschrift "Zelle im Grid"
    Und zeigt im Abschnitt "Layout" das Feld "Zeile" den Wert "1"
    Und zeigt im Abschnitt "Layout" das Feld "Spalte" den Wert "3"

  @MOQLI-T84 @ui
  Szenario: Kind auf Füllen mit Höchstbreite
    Angenommen auf der Seite liegen die Ebenen
      | Ebene   | Art      | In      | B   | H   | Füllung | Auto Layout                      |
      | Frame 1 | Frame    |         | 400 | 120 | #ffffff | nebeneinander, Abstand 20, fest  |
      | Erstes  | Rechteck | Frame 1 | 80  | 80  | #ff0000 |                                  |
      | Zweites | Rechteck | Frame 1 | 80  | 80  | #0000ff |                                  |
    Wenn ich die Datei zum Gestalten öffne
    Und ich im Ebenenpanel "Zweites" auswähle
    Und ich im Abschnitt "Layout" die Auswahl "Breite: Größenverhalten" auf "Füllen" stelle
    Dann hat die Ebene "Zweites" die Größe 300 × 80 px
    Wenn ich im Abschnitt "Layout" die Auswahl "Breite: Größenverhalten" auf "Max. Breite hinzufügen" stelle
    Dann zeigt im Abschnitt "Layout" das Feld "Max. B" den Wert "300"
    Wenn ich im Abschnitt "Layout" in das Feld "Max. B" "150" eingebe
    Dann hat die Ebene "Zweites" die Größe 150 × 80 px
    Und zeigt im Abschnitt "Layout" die Auswahl "Breite: Größenverhalten" den Eintrag "Füllen"

  @MOQLI-T85 @ui
  Szenario: Mittleres Kind absolut setzen
    Angenommen auf der Seite liegen die Ebenen
      | Ebene   | Art      | In      | B   | H   | Füllung | Auto Layout                      |
      | Frame 1 | Frame    |         | 400 | 200 | #ffffff | nebeneinander, Abstand 20, fest  |
      | A       | Rechteck | Frame 1 | 60  | 60  | #ff0000 |                                  |
      | B       | Rechteck | Frame 1 | 60  | 60  | #00aa00 |                                  |
      | C       | Rechteck | Frame 1 | 60  | 60  | #0000ff |                                  |
    Wenn ich die Datei zum Gestalten öffne
    Und ich im Ebenenpanel "B" auswähle
    Und ich im Inspektor das Kontrollkästchen "Absolut positioniert (außerhalb des Auto Layouts)" anhake
    Dann liegen die Kinder "A, C" bei X "0, 80" und Y "0, 0"
    Wenn ich im Abschnitt "Position" in das Feld "Y" "150" eingebe
    Dann liegen die Kinder "A, B, C" bei X "0, 80, 80" und Y "0, 150, 0"

  @MOQLI-T86 @ui
  Szenario: Kind dehnt sich mit dem Frame
    Angenommen auf der Seite liegen die Ebenen
      | Ebene   | Art      | In      | X   | Y  | B   | H   | Füllung |
      | Frame 1 | Frame    |         | 0   | 0  | 400 | 300 | #ffffff |
      | Balken  | Rechteck | Frame 1 | 100 | 20 | 200 | 100 | #0000ff |
    Wenn ich die Datei zum Gestalten öffne
    Und ich im Ebenenpanel "Balken" auswähle
    Und ich im Abschnitt "Layout" die Auswahl "Horizontal" auf "Links und rechts" stelle
    Und ich im Ebenenpanel "Frame 1" auswähle
    Und ich im Abschnitt "Layout" in das Feld "B" "600" eingebe
    Und ich im Ebenenpanel "Balken" auswähle
    Dann zeigt im Abschnitt "Layout" das Feld "B" den Wert "400"
    Und zeigt im Abschnitt "Position" das Feld "X" den Wert "100"
    Und hat die Ebene "Balken" die Größe 400 × 100 px

  @MOQLI-T87 @ui
  Szenario: Zwölfspaltiges Raster
    Angenommen auf der Seite liegen die Ebenen
      | Ebene   | Art   | X | Y | B    | H   | Füllung |
      | Frame 1 | Frame | 0 | 0 | 1200 | 800 | #ffffff |
    Wenn ich die Datei zum Gestalten öffne
    Und ich im Ebenenpanel "Frame 1" auswähle
    Und ich im Abschnitt "Layout" auf "Layout-Raster hinzufügen" klicke
    Dann zeigt im Abschnitt "Layout" die Auswahl "Art des Rasters" den Eintrag "Spalten"
    Und steht im Abschnitt "Layout" der Hinweis "12×"
    Und hat "Frame 1" ein Layout-Raster mit 12 Spalten
    Und sind die Layout-Raster laut Werkzeugleiste "eingeblendet"
    Wenn ich im Editor die Tasten "⌃G" drücke
    Dann sind die Layout-Raster laut Werkzeugleiste "ausgeblendet"
    Wenn ich im Editor die Tasten "⌃G" drücke
    Dann sind die Layout-Raster laut Werkzeugleiste "eingeblendet"

  @MOQLI-T88 @ui
  Szenario: Frame auf Inhalt verkleinern
    Angenommen auf der Seite liegen die Ebenen
      | Ebene   | Art      | In      | X   | Y   | B   | H   | Füllung |
      | Frame 1 | Frame    |         | 0   | 0   | 600 | 600 | #ffffff |
      | Links   | Rechteck | Frame 1 | 150 | 250 | 100 | 100 | #ff0000 |
      | Rechts  | Rechteck | Frame 1 | 350 | 250 | 100 | 100 | #0000ff |
    Wenn ich die Datei zum Gestalten öffne
    Und ich im Ebenenpanel "Frame 1" auswähle
    Und ich im Editor die Tasten "⌥⇧⌘R" drücke
    Dann zeigt im Abschnitt "Layout" das Feld "B" den Wert "300"
    Und zeigt im Abschnitt "Layout" das Feld "H" den Wert "100"
    Und liegen "Links" und "Rechts" auf der Seite weiterhin bei X "150, 350" und Y "250, 250"
    Und enthält das Kontextmenü der Ebene "Frame 1" unter "Anordnen" den Eintrag "Größe an Inhalt anpassen"

  @MOQLI-T225 @ui
  Szenario: Neues Auto Layout passt sich dem Inhalt an, Gerätescreens behalten ihre Größe
    Angenommen auf der Seite liegen die Ebenen
      | Ebene  | Art   | X   | Y | B   | H   | Füllung | Gerät     |
      | Leer   | Frame | 0   | 0 | 300 | 300 | #ffffff |           |
      | iPhone | Frame | 600 | 0 |     |     | #ffffff | iphone-16 |
    Wenn ich die Datei zum Gestalten öffne
    Und ich im Ebenenpanel "Leer" auswähle
    Und ich mit ⇧2 auf die Ebene "Leer" zoome
    Und ich im Editor die Tasten "⇧A" drücke
    Dann zeigt im Abschnitt "Layout" die Auswahl "Breite: Größenverhalten" den Eintrag "Inhalt"
    Und zeigt im Abschnitt "Layout" die Auswahl "Höhe: Größenverhalten" den Eintrag "Inhalt"
    Wenn ich mit dem Textwerkzeug "Hallo" in den Frame "Leer" schreibe
    Dann umschließt "Leer" genau den Text "Hallo" samt Innenabstand
    Wenn ich im Ebenenpanel "iPhone" auswähle
    Und ich im Editor die Tasten "⇧A" drücke
    Dann zeigt im Abschnitt "Layout" die Auswahl "Breite: Größenverhalten" den Eintrag "Fest"
    Und zeigt im Abschnitt "Layout" die Auswahl "Höhe: Größenverhalten" den Eintrag "Fest"
    Und behält "iPhone" seine Breite und Höhe

  @MOQLI-T237 @ui
  Szenario: Auto-Layout-Block mit Abstand, Grenzen und erweiterten Einstellungen
    Angenommen auf der Seite liegen die Ebenen
      | Ebene   | Art      | In      | X   | Y  | B   | H   | Füllung |
      | Leiste  | Frame    |         | 0   | 0  | 300 | 140 | #ffffff |
      | Links   | Rechteck | Leiste  | 20  | 20 | 100 | 100 | #ff0000 |
      | Rechts  | Rechteck | Leiste  | 140 | 20 | 100 | 100 | #0000ff |
    Wenn ich die Datei zum Gestalten öffne
    Und ich im Ebenenpanel "Leiste" auswähle
    Und ich im Editor die Tasten "⇧A" drücke
    Dann folgen im Abschnitt "Layout" aufeinander "Nebeneinander, Breite: Größenverhalten, Höhe: Größenverhalten, Oben links, Abstand, Erweitert"
    Und zeigt der Inspektor kein Feld "Min. B"
    Und zeigt der Inspektor kein Feld "Max. B"
    Wenn ich im Abschnitt "Layout" im Menü "Abstand: Auto oder fester Wert" "Auto (gleichmäßig verteilen)" wähle
    Dann zeigt im Abschnitt "Layout" das Feld "Abstand" den Wert "Auto"
    Wenn ich im Abschnitt "Layout" in das Feld "Abstand" "24" eingebe
    Dann hat "Leiste" ein Auto Layout "nebeneinander" mit festem Abstand 24
    Wenn ich im Abschnitt "Layout" im Größenverhalten "Breite" die Grenze "Max. Breite" hinzufüge
    Dann zeigt im Abschnitt "Layout" das Feld "Max. B" die aktuelle Breite von "Leiste"
    Und zeigt der Abschnitt "Layout" einen Knopf zum Entfernen von "Max. B"
    Und bleibt die Größe von "Leiste" dabei unverändert
    Wenn ich im Abschnitt "Layout" auf "Erweitert" klicke
    Dann zeigt der Abschnitt "Layout" die Einstellungen "Text an Basislinie, Konturen zählen, Stapeln, Rasterstil"
    Wenn ich im Abschnitt "Layout" die Einstellung "Konturen zählen" einschalte
    Dann nennt der Knopf "Erweitert" die abweichende Einstellung "Konturen zählen"

  @MOQLI-T240 @ui
  Szenario: Abstand und Innenabstand auf der Fläche ziehen und Kinder umsortieren
    Angenommen auf der Seite liegen die Ebenen
      | Ebene  | Art      | In     | B   | H   | Füllung | Auto Layout                         |
      | Leiste | Frame    |        |     |     | #ffffff | nebeneinander, Abstand 20, Innen 16 |
      | A      | Rechteck | Leiste | 100 | 100 | #ff0000 |                                     |
      | B      | Rechteck | Leiste | 100 | 100 | #00aa00 |                                     |
      | C      | Rechteck | Leiste | 100 | 100 | #0000ff |                                     |
    Wenn ich die Datei zum Gestalten öffne
    Und ich im Ebenenpanel "Leiste" auswähle
    Und ich mit ⇧2 auf die Ebene "Leiste" zoome und mit ⇧0 auf 100 % stelle
    Und ich auf der Fläche die Lücke zwischen "A" und "B" um 30 px nach rechts ziehe
    Dann zeigt im Abschnitt "Layout" das Feld "Abstand" den Wert "50"
    Wenn ich im Editor die Tasten "⌘Z" drücke
    Dann zeigt im Abschnitt "Layout" das Feld "Abstand" den Wert "20"
    Wenn ich auf der Fläche mit gedrückter ⌥-Taste den linken Innenabstand von "Leiste" um 10 px nach rechts ziehe
    Dann hat "Leiste" links und rechts den Innenabstand 26
    Wenn ich auf der Fläche "A" hinter "C" ziehe
    Dann ist die Reihenfolge in "Leiste" "B, C, A"
    Wenn ich im Ebenenpanel "A" auswähle
    Und ich im Editor die Tasten "←" drücke
    Dann ist die Reihenfolge in "Leiste" "B, A, C"
