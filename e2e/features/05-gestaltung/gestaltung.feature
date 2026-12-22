# language: de
@bereich:gestaltung
Funktionalität: Gestaltung mit Füllung, Kontur und Effekten
  Als Person, die App-Screens gestaltet, möchte ich Füllungen, Konturen und Effekte im Inspektor einstellen,
  damit Ebenen genau so aussehen wie im Designsystem vorgesehen.

  Grundlage:
    Angenommen eine leere Datei "Gestaltung"

  @MOQLI-T56 @smoke @ui
  Szenario: Füllfarbe per Hex setzen
    Angenommen auf der Seite liegen die Ebenen
      | Ebene      | Art      | X   | Y   | B   | H   | Füllung |
      | Rechteck 1 | Rechteck | 100 | 100 | 200 | 200 | #d9d9d9 |
    Wenn ich die Datei zum Gestalten öffne
    Und ich im Ebenenpanel "Rechteck 1" auswähle
    Und ich im Abschnitt "Füllung" in das Feld "Füllung (Hex)" "ff0000" eingebe
    Dann hat die Ebene "Rechteck 1" die Füllung "#ff0000"
    Und zeigt im Abschnitt "Füllung" das Feld "Füllung (Hex)" den Wert "#ff0000"
    Und zeigt die Kopfzeile des Abschnitts "Füllung" "#ff0000"
    Wenn ich im Editor die Tasten "⌘Z" drücke
    Dann hat die Ebene "Rechteck 1" die Füllung "#d9d9d9"
    Und zeigt im Abschnitt "Füllung" das Feld "Füllung (Hex)" den Wert "#d9d9d9"

  @MOQLI-T57 @ui
  Szenario: Farbe über RGB-Felder setzen
    Angenommen auf der Seite liegen die Ebenen
      | Ebene      | Art      | X   | Y   | B   | H   | Füllung |
      | Rechteck 1 | Rechteck | 100 | 100 | 200 | 200 | #d9d9d9 |
    Wenn ich die Datei zum Gestalten öffne
    Und ich im Ebenenpanel "Rechteck 1" auswähle
    Und ich im Abschnitt "Füllung" auf das Farbfeld klicke
    Dann öffnet sich der Farbwähler "Füllung" mit "Sättigung und Helligkeit" und "Farbton"
    Wenn ich im Farbwähler das Format "RGB" wähle
    Und ich im Farbwähler die Werte R "0", G "128" und B "255" eingebe
    Dann hat die Ebene "Rechteck 1" die Füllung "#0080ff"
    Wenn ich den Farbwähler schließe
    Dann zeigt im Abschnitt "Füllung" das Feld "Füllung (Hex)" den Wert "#0080ff"

  @MOQLI-T58 @ui
  Szenario: Zweite Füllung mit Mischmodus
    Angenommen auf der Seite liegen die Ebenen
      | Ebene      | Art      | X   | Y   | B   | H   | Füllung |
      | Rechteck 1 | Rechteck | 100 | 100 | 200 | 200 | #ff0000 |
    Wenn ich die Datei zum Gestalten öffne
    Und ich im Ebenenpanel "Rechteck 1" auswähle
    Und ich im Abschnitt "Füllung" eine weitere Füllung hinzufüge
    Dann zeigt der Abschnitt "Füllung" 2 Füllungen, oben die neue mit "#000000" und Deckkraft "20"
    Und zeigt die Kopfzeile des Abschnitts "Füllung" "+1"
    Wenn ich im Menü der Füllung 1 unter "Mischmodus" "Multiplizieren" wähle
    Dann zeigt das Menü der Füllung 1 den Mischmodus "Multiplizieren"
    Und zeigt das Menü der Füllung 2 den Mischmodus "Normal"
    Und hat "Rechteck 1" die Füllungen "#000000 Multiplizieren, #ff0000 Normal" von oben nach unten

  @MOQLI-T59 @ui
  Szenario: Linearen Verlauf anlegen und bearbeiten
    Angenommen auf der Seite liegen die Ebenen
      | Ebene      | Art      | X   | Y   | B   | H   | Füllung |
      | Rechteck 1 | Rechteck | 100 | 100 | 200 | 200 | #ff0000 |
    Wenn ich die Datei zum Gestalten öffne
    Und ich im Ebenenpanel "Rechteck 1" auswähle
    Und ich im Menü der Füllung 1 die Art "Linear" wähle
    Dann zeigt der Abschnitt "Füllung" 2 Farbstopps
    Wenn ich im Abschnitt "Füllung" auf "Farbstopp" klicke
    Dann zeigt der Abschnitt "Füllung" 3 Farbstopps
    Wenn ich im Abschnitt "Füllung" in das Feld "Winkel" "90" eingebe
    Dann zeigt im Abschnitt "Füllung" das Feld "Winkel" den Wert "90"
    Und hat "Rechteck 1" einen linearen Verlauf mit 3 Farbstopps
    Und ist im Abschnitt "Füllung" der Schalter "Füllung: Verlaufsgriffe auf der Fläche" gedrückt
    Wenn ich im Editor die Tasten "Esc" drücke
    Dann ist im Abschnitt "Füllung" der Schalter "Füllung: Verlaufsgriffe auf der Fläche" nicht gedrückt

  @MOQLI-T60 @smoke @ui
  Szenario: Gestrichelte Außenkontur
    Angenommen auf der Seite liegen die Ebenen
      | Ebene      | Art      | X   | Y   | B   | H   | Füllung |
      | Rechteck 1 | Rechteck | 100 | 100 | 200 | 200 | #d9d9d9 |
    Wenn ich die Datei zum Gestalten öffne
    Und ich im Ebenenpanel "Rechteck 1" auswähle
    Dann zeigt die Kopfzeile des Abschnitts "Kontur" "keine"
    Wenn ich im Abschnitt "Kontur" auf "Kontur" klicke
    Dann zeigt im Abschnitt "Kontur" das Feld "Stärke" den Wert "1"
    Und zeigt im Abschnitt "Kontur" die Auswahl "Lage" den Eintrag "Innen"
    Wenn ich im Abschnitt "Kontur" in das Feld "Stärke" "4" eingebe
    Und ich im Abschnitt "Kontur" die Auswahl "Lage" auf "Außen" stelle
    Und ich im Abschnitt "Kontur" die Auswahl "Strich" auf "Gestrichelt" stelle
    Dann zeigt im Abschnitt "Kontur" das Feld "Strich" den Wert "16"
    Und zeigt im Abschnitt "Kontur" das Feld "Lücke" den Wert "16"
    Und zeigt die Kopfzeile des Abschnitts "Kontur" "4 px"
    Und hat "Rechteck 1" eine Kontur von 4 px "außen" mit dem Strichmuster "16, 16"

  @MOQLI-T61 @ui
  Szenario: Runde Enden und Kreis am Anfang
    Wenn ich die Datei zum Gestalten öffne
    Und ich im Editor die Tasten "L" drücke
    Und ich auf der Fläche waagerecht eine Strecke von 300 px ziehe
    Und ich im Abschnitt "Kontur" in das Feld "Stärke" "8" eingebe
    Und ich im Abschnitt "Kontur" die Auswahl "Enden" auf "Rund" stelle
    Dann hat "Linie 1" die Linienenden "Rund"
    Wenn ich im Abschnitt "Kontur" die Auswahl "Anfang" auf "Kreis" stelle
    Dann hat "Linie 1" am Anfang die Markierung "Kreis" und am Ende "Rund"
    Und zeigt im Abschnitt "Kontur" die Auswahl "Ende" den Eintrag "Ohne"

  @MOQLI-T62 @ui
  Szenario: Kontur nur unten und individuell
    Angenommen auf der Seite liegen die Ebenen
      | Ebene      | Art      | X   | Y   | B   | H   | Füllung | Kontur |
      | Rechteck 1 | Rechteck | 100 | 100 | 200 | 200 | #d9d9d9 | 2 px   |
    Wenn ich die Datei zum Gestalten öffne
    Und ich im Ebenenpanel "Rechteck 1" auswähle
    Und ich im Abschnitt "Kontur" die Auswahl "Seiten" auf "Unten" stelle
    Dann hat "Rechteck 1" die Konturstärken oben 0, rechts 0, unten 2, links 0
    Wenn ich im Abschnitt "Kontur" die Auswahl "Seiten" auf "Individuell" stelle
    Dann zeigt der Abschnitt "Kontur" die Felder "Oben, Unten, Links, Rechts"
    Wenn ich im Abschnitt "Kontur" in das Feld "Links" "6" eingebe
    Dann hat "Rechteck 1" die Konturstärken oben 0, rechts 0, unten 2, links 6

  @MOQLI-T63 @ui
  Szenario: Schatten und Unschärfe
    Angenommen auf der Seite liegen die Ebenen
      | Ebene      | Art      | X   | Y   | B   | H   | Füllung |
      | Rechteck 1 | Rechteck | 100 | 100 | 200 | 200 | #d9d9d9 |
    Wenn ich die Datei zum Gestalten öffne
    Und ich im Ebenenpanel "Rechteck 1" auswähle
    Und ich im Abschnitt "Effekte" auf "Effekt" klicke
    Dann zeigt im Abschnitt "Effekte" die Auswahl "Effekt: Art" den Eintrag "Schlagschatten"
    Und zeigt im Abschnitt "Effekte" das Feld "X" den Wert "0"
    Und zeigt im Abschnitt "Effekte" das Feld "Y" den Wert "4"
    Und zeigt im Abschnitt "Effekte" das Feld "Unschärfe" den Wert "4"
    Und zeigt im Abschnitt "Effekte" das Feld "Ausbreitung" den Wert "0"
    Und zeigt die Kopfzeile des Abschnitts "Effekte" "Schatten"
    Und hat "Rechteck 1" den Effekt "Schlagschatten"
    Wenn ich im Abschnitt "Effekte" die Auswahl "Effekt: Art" auf "Ebenenunschärfe" stelle
    Dann zeigt die Kopfzeile des Abschnitts "Effekte" "Unschärfe"
    Und hat "Rechteck 1" den Effekt "Ebenenunschärfe"

  @MOQLI-T64 @ui
  Szenario: Ellipse als Muster in einem Rechteck
    Angenommen auf der Seite liegen die Ebenen
      | Ebene      | Art      | X   | Y   | B   | H   | Füllung |
      | Rechteck 1 | Rechteck | 100 | 100 | 300 | 300 | #d9d9d9 |
      | Ellipse 1  | Ellipse  | 500 | 100 | 20  | 20  | #0000ff |
    Wenn ich die Datei zum Gestalten öffne
    Und ich im Ebenenpanel "Rechteck 1" auswähle
    Und ich im Menü der Füllung 1 die Art "Muster" wähle
    Und ich im Abschnitt "Füllung" die Auswahl "Quelle" auf den Eintrag stelle, der mit "Ellipse 1" beginnt
    Und ich im Abschnitt "Füllung" die Auswahl "Anordnung" auf "Sechseck waagerecht" stelle
    Dann zeigt die Kopfzeile des Abschnitts "Füllung" "Muster"
    Und hat "Rechteck 1" eine Musterfüllung aus "Ellipse 1" im Sechseck-Raster

  @MOQLI-T65 @ui
  Szenario: Rot in allen Unterebenen ersetzen
    Angenommen auf der Seite liegen die Ebenen
      | Ebene | Art      | In    | X   | Y  | B   | H   | Füllung |
      | Karte | Frame    |       | 0   | 0  | 400 | 200 | #ffffff |
      | Rot 1 | Rechteck | Karte | 20  | 20 | 100 | 100 | #ff0000 |
      | Rot 2 | Rechteck | Karte | 140 | 20 | 100 | 100 | #ff0000 |
      | Blau  | Rechteck | Karte | 260 | 20 | 100 | 100 | #0000ff |
    Wenn ich die Datei zum Gestalten öffne
    Und ich im Ebenenpanel "Karte" auswähle
    Dann steht im Abschnitt "Farben der Auswahl" die Farbe "#ff0000" mit der Anzahl 2
    Wenn ich im Abschnitt "Farben der Auswahl" die Farbe "#ff0000" durch "00aa00" ersetze
    Dann hat die Ebene "Rot 1" die Füllung "#00aa00"
    Und hat die Ebene "Rot 2" die Füllung "#00aa00"
    Und hat die Ebene "Blau" die Füllung "#0000ff"
    Wenn ich im Editor die Tasten "⌘Z" drücke
    Dann hat die Ebene "Rot 1" die Füllung "#ff0000"
    Und hat die Ebene "Rot 2" die Füllung "#ff0000"

  @MOQLI-T66 @ui
  Szenario: Gestaltung von A auf B übertragen
    Angenommen auf der Seite liegen die Ebenen
      | Ebene      | Art      | X   | Y   | B   | H   | Füllung | Schatten |
      | Rechteck 1 | Rechteck | 100 | 100 | 200 | 200 | #ff0000 | ja       |
      | Rechteck 2 | Rechteck | 400 | 100 | 200 | 200 | #d9d9d9 |          |
    Wenn ich die Datei zum Gestalten öffne
    Und ich im Ebenenpanel "Rechteck 1" auswähle
    Und ich im Editor die Tasten "⌥⌘C" drücke
    Dann erscheint die Meldung "Eigenschaften kopiert."
    Wenn ich im Ebenenpanel "Rechteck 2" auswähle
    Und ich im Editor die Tasten "⌥⌘V" drücke
    Dann hat die Ebene "Rechteck 2" die Füllung "#ff0000"
    Und hat "Rechteck 2" den Effekt "Schlagschatten"
    Und zeigt die Kopfzeile des Abschnitts "Effekte" "Schatten"
    Und liegt "Rechteck 2" weiterhin bei X 400 und Y 100

  @MOQLI-T294 @ui
  Szenario: Deckkraft und Mischmodus der ganzen Ebene
    Angenommen auf der Seite liegen die Ebenen
      | Ebene      | Art      | X   | Y   | B   | H   | Füllung |
      | Rechteck 1 | Rechteck | 100 | 100 | 200 | 200 | #ff0000 |
    Wenn ich die Datei zum Gestalten öffne
    Und ich im Ebenenpanel "Rechteck 1" auswähle
    Und ich im Abschnitt "Darstellung" in das Feld "Deckkraft" "50" eingebe
    Und ich im Inspektor im Menü "Mischmodus der Ebene: Normal" "Multiplizieren" wähle
    Dann zeigt die Kopfzeile des Abschnitts "Darstellung" "50 %"
    Und zeigt die Kopfzeile des Abschnitts "Darstellung" "Multiplizieren"
    Und hat "Rechteck 1" die Deckkraft 50 % und den Mischmodus "Multiplizieren"
    Und hat die Ebene "Rechteck 1" die Füllung "#ff0000"

  @MOQLI-T295 @ui
  Szenario: Füllung ausblenden, wieder einblenden und entfernen
    Angenommen auf der Seite liegen die Ebenen
      | Ebene      | Art      | X   | Y   | B   | H   | Füllung |
      | Rechteck 1 | Rechteck | 100 | 100 | 200 | 200 | #ff0000 |
    Wenn ich die Datei zum Gestalten öffne
    Und ich im Ebenenpanel "Rechteck 1" auswähle
    Und ich im Abschnitt "Füllung" auf "Füllung ausblenden" klicke
    Dann ist die Füllung von "Rechteck 1" ausgeblendet
    Wenn ich im Abschnitt "Füllung" auf "Füllung einblenden" klicke
    Dann hat die Ebene "Rechteck 1" die Füllung "#ff0000"
    Wenn ich im Abschnitt "Füllung" auf "Füllung entfernen" klicke
    Dann hat "Rechteck 1" keine Füllung
    Und zeigt die Kopfzeile des Abschnitts "Füllung" "keine"
