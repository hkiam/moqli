# language: de
@bereich:formen
Funktionalität: Formen, Vektoren und Bilder
  Als Person, die App-Screens gestaltet, möchte ich Grundformen zeichnen, Pfade bearbeiten, Formen verknüpfen und
  Bilder einsetzen, damit ich Oberflächen ohne Umweg über andere Werkzeuge aufbauen kann.

  Grundlage:
    Angenommen eine leere Datei "Formen"

  @MOQLI-T45 @smoke @ui
  Szenario: Rechteck per Kürzel aufziehen
    Wenn ich die Datei zum Gestalten öffne
    Und ich im Editor die Tasten "R" drücke
    Und ich auf der Fläche eine Form von 200 × 100 px aufziehe
    Dann ist im Ebenenpanel die Ebene "Rechteck 1" ausgewählt
    Und ist in der schwebenden Werkzeugleiste das Werkzeug "Verschieben" gewählt
    Und zeigt im Abschnitt "Layout" das Feld "B" etwa den Wert 200
    Und zeigt im Abschnitt "Layout" das Feld "H" etwa den Wert 100
    Und zeigt im Abschnitt "Füllung" das Feld "Füllung (Hex)" den Wert "#d9d9d9"
    Und hat die Ebene "Rechteck 1" etwa die Größe 200 × 100 px

  @MOQLI-T46 @ui
  Szenario: Halbring aus einer Ellipse
    Wenn ich die Datei zum Gestalten öffne
    Und ich im Editor die Tasten "O" drücke
    Und ich auf der Fläche eine Form von 200 × 200 px aufziehe
    Dann ist im Ebenenpanel die Ebene "Ellipse 1" ausgewählt
    Wenn ich im Abschnitt "Darstellung" in das Feld "Bogen" "50" eingebe
    Und ich im Abschnitt "Darstellung" in das Feld "Innen" "50" eingebe
    Dann zeigt im Abschnitt "Darstellung" das Feld "Bogen" den Wert "50"
    Und zeigt im Abschnitt "Darstellung" das Feld "Innen" den Wert "50"
    Und ist die Ellipse "Ellipse 1" ein Bogen über die Hälfte mit einem Loch von halbem Radius

  @MOQLI-T47 @ui
  Szenariogrundriss: Strecke mit Linien- bzw. Pfeilwerkzeug zeichnen
    Wenn ich die Datei zum Gestalten öffne
    Und ich im Editor die Tasten "<Kürzel>" drücke
    Und ich auf der Fläche waagerecht eine Strecke von 200 px ziehe
    Dann ist im Ebenenpanel die Ebene "<Ebene>" ausgewählt
    Und zeigt im Abschnitt "Layout" das Feld "Länge" etwa den Wert 200
    Und zeigt im Abschnitt "Kontur" das Feld "Stärke" den Wert "<Stärke>"
    Und zeigt im Abschnitt "Kontur" die Auswahl "Ende" den Eintrag "<Ende>"
    Und endet die Kontur der Ebene "<Ebene>" mit "<Ende>"

    Beispiele:
      | Kürzel | Ebene   | Stärke | Ende  |
      | L      | Linie 1 | 1      | Ohne  |
      | ⇧L     | Pfeil 1 | 2      | Pfeil |

  @MOQLI-T48 @ui
  Szenariogrundriss: Form aus dem Formenmenü zeichnen und Ecken ändern
    Wenn ich die Datei zum Gestalten öffne
    Und ich in der schwebenden Werkzeugleiste im Menü "Formen" "<Form>" wähle
    Und ich auf der Fläche eine Form von 200 × 200 px aufziehe
    Dann ist im Ebenenpanel die Ebene "<Form> 1" ausgewählt
    Und zeigt im Abschnitt "Darstellung" das Feld "<Feld>" den Wert "<Standard>"
    Wenn ich im Abschnitt "Darstellung" in das Feld "<Feld>" "8" eingebe
    Dann hat die Form "<Form> 1" 8 Ecken

    Beispiele:
      | Form    | Feld   | Standard |
      | Polygon | Ecken  | 3        |
      | Stern   | Zacken | 5        |

  @MOQLI-T49 @ui
  Szenario: Dreieck mit dem Stift zeichnen
    Wenn ich die Datei zum Gestalten öffne
    Und ich im Editor die Tasten "P" drücke
    Und ich mit dem Stift auf der Fläche drei Punkte eines Dreiecks setze und am ersten Punkt schließe
    Dann ist im Ebenenpanel die Ebene "Vektor 1" ausgewählt
    Und zeigt im Abschnitt "Kontur" das Feld "Stärke" den Wert "1"
    Und ist "Vektor 1" ein geschlossener Pfad mit 3 Ankerpunkten

  @MOQLI-T50 @ui
  Szenario: Rechteck verflachen und einen Ankerpunkt löschen
    Angenommen auf der Seite liegen die Ebenen
      | Ebene      | Art      | X   | Y   | B   | H   | Füllung |
      | Rechteck 1 | Rechteck | 100 | 100 | 200 | 200 | #d9d9d9 |
    Wenn ich die Datei zum Gestalten öffne
    Und ich im Ebenenpanel "Rechteck 1" auswähle
    Und ich mit ⇧2 auf die Ebene "Rechteck 1" zoome
    Und ich im Editor die Tasten "⌘E" drücke
    Dann zeigt der Inspektor kein Feld "Radius"
    Und ist die Ebene "Rechteck 1" vom Typ "vector"
    Wenn ich im Editor die Tasten "Enter" drücke
    Und ich in der Punktbearbeitung von "Rechteck 1" den Ankerpunkt oben rechts lösche
    Und ich im Editor die Tasten "Esc" drücke
    Dann ist "Rechteck 1" ein geschlossener Pfad mit 3 Ankerpunkten

  @MOQLI-T51 @ui
  Szenariogrundriss: Zwei Formen boolesch verknüpfen
    Angenommen auf der Seite liegen die Ebenen
      | Ebene      | Art      | X   | Y   | B   | H   | Füllung |
      | Rechteck 1 | Rechteck | 100 | 100 | 200 | 200 | #ff0000 |
      | Rechteck 2 | Rechteck | 200 | 200 | 200 | 200 | #0000ff |
    Wenn ich die Datei zum Gestalten öffne
    Und ich im Ebenenpanel "Rechteck 1" auswähle
    Und ich im Ebenenpanel zusätzlich "Rechteck 2" auswähle
    Und ich im Editor die Tasten "<Kürzel>" drücke
    Dann gibt es im Ebenenpanel die Ebene "<Ebene>"
    Und zeigt im Abschnitt "Ebene" die Auswahl "Verknüpfung" den Eintrag "<Verknüpfung>"
    Und ist "<Ebene>" eine boolesche Verknüpfung "<Verknüpfung>" aus "Rechteck 1" und "Rechteck 2"
    Wenn ich im Editor die Tasten "⌘Z" drücke
    Dann gibt es im Ebenenpanel keine Ebene "<Ebene>"
    Und liegen "Rechteck 1" und "Rechteck 2" wieder direkt auf der Seite

    Beispiele:
      | Kürzel | Ebene        | Verknüpfung  |
      | ⌥⇧U    | Vereinigung  | Vereinigen   |
      | ⌥⇧S    | Subtraktion  | Subtrahieren |
      | ⌥⇧I    | Schnittmenge | Schnittmenge |
      | ⌥⇧E    | Ausschluss   | Ausschließen |

  @MOQLI-T52 @ui
  Szenario: Maske über das Kürzel anlegen
    Angenommen auf der Seite liegen die Ebenen
      | Ebene      | Art      | X   | Y   | B   | H   | Füllung |
      | Ellipse 1  | Ellipse  | 150 | 150 | 200 | 200 | #00aa00 |
      | Rechteck 1 | Rechteck | 100 | 100 | 300 | 300 | #ff0000 |
    Wenn ich die Datei zum Gestalten öffne
    Und ich im Ebenenpanel "Ellipse 1" auswähle
    Und ich im Ebenenpanel zusätzlich "Rechteck 1" auswähle
    Und ich im Editor die Tasten "⌃⌘M" drücke
    Dann erscheint die Meldung "Maskengruppe angelegt. ⌘Z macht es rückgängig."
    Und gibt es im Ebenenpanel die Ebene "Maskengruppe"
    Und ist "Ellipse 1" die Maske einer Gruppe "Maskengruppe" mit "Rechteck 1"
    Wenn ich im Ebenenpanel "Ellipse 1" auswähle
    Dann ist im Inspektor das Kontrollkästchen "Als Maske" angehakt

  @MOQLI-T53 @ui
  Szenario: Unterschiedliche Eckenradien und Glättung
    Angenommen auf der Seite liegen die Ebenen
      | Ebene      | Art      | X   | Y   | B   | H   | Füllung |
      | Rechteck 1 | Rechteck | 100 | 100 | 200 | 200 | #d9d9d9 |
    Wenn ich die Datei zum Gestalten öffne
    Und ich im Ebenenpanel "Rechteck 1" auswähle
    Und ich im Abschnitt "Darstellung" in das Feld "Radius" "16" eingebe
    Dann zeigt im Abschnitt "Darstellung" das Feld "Glättung" den Wert "0"
    Wenn ich im Abschnitt "Darstellung" in das Feld "Glättung" "60" eingebe
    Dann zeigt im Abschnitt "Darstellung" das Feld "Glättung" den Wert "60"
    Wenn ich im Abschnitt "Darstellung" auf "Eckenradius je Ecke" klicke
    Dann zeigt im Abschnitt "Darstellung" das Feld "↖" den Wert "16"
    Und zeigt im Abschnitt "Darstellung" das Feld "↘" den Wert "16"
    Wenn ich im Abschnitt "Darstellung" in das Feld "↖" "0" eingebe
    Und ich im Abschnitt "Darstellung" in das Feld "↘" "48" eingebe
    Dann zeigt im Abschnitt "Darstellung" das Feld "↗" den Wert "16"
    Und zeigt im Abschnitt "Darstellung" das Feld "↙" den Wert "16"
    Und hat "Rechteck 1" die Eckenradien "0, 16, 48, 16" und die Glättung 60 %

  @MOQLI-T54 @ui
  Szenario: Bild einfügen und kacheln
    Wenn ich die Datei zum Gestalten öffne
    Und ich ein Testbild "testbild.png" über das Formenmenü einfüge
    Dann ist im Ebenenpanel die Ebene "testbild" ausgewählt
    Und zeigt im Abschnitt "Füllung" die Auswahl "Skalierung" den Eintrag "Füllen"
    Und hat "testbild" eine Bildfüllung im Modus "Füllen"
    Wenn ich im Abschnitt "Füllung" die Auswahl "Skalierung" auf "Kacheln" stelle
    Und ich im Abschnitt "Füllung" in das Feld "Kachelgröße" "25" eingebe
    Dann hat "testbild" eine Bildfüllung im Modus "Kacheln"
    Und zeigt der Abschnitt "Füllung" die Schaltfläche "Auf der Fläche zuschneiden"

  @MOQLI-T55 @ui
  Szenario: Rechteck proportional auf 200 % skalieren
    Angenommen auf der Seite liegen die Ebenen
      | Ebene      | Art      | X   | Y   | B   | H  | Füllung | Kontur |
      | Rechteck 1 | Rechteck | 100 | 100 | 100 | 50 | #d9d9d9 | 2 px   |
    Wenn ich die Datei zum Gestalten öffne
    Und ich im Ebenenpanel "Rechteck 1" auswähle
    Und ich im Editor die Tasten "K" drücke
    Dann ist in der schwebenden Werkzeugleiste das Werkzeug "Skalieren" gewählt
    Wenn ich im Kontextmenü der Ebene "Rechteck 1" unter "Anordnen" "Proportional skalieren …" wähle
    Dann öffnet sich der Dialog "Proportional skalieren" mit dem Wert "200"
    Wenn ich auf "Skalieren" klicke
    Dann erscheint die Meldung "Auf 200 % skaliert. ⌘Z macht es rückgängig."
    Und zeigt im Abschnitt "Layout" das Feld "B" den Wert "200"
    Und zeigt im Abschnitt "Layout" das Feld "H" den Wert "100"
    Und zeigt im Abschnitt "Kontur" das Feld "Stärke" den Wert "4"
    Und hat die Ebene "Rechteck 1" die Größe 200 × 100 px
    Und hat die Kontur der Ebene "Rechteck 1" die Stärke 4

  @MOQLI-T293 @ui
  Szenario: Kontur eines Rechtecks in eine Fläche umwandeln
    Angenommen auf der Seite liegen die Ebenen
      | Ebene  | Art      | X   | Y   | B   | H   | Füllung | Kontur       |
      | Rahmen | Rechteck | 100 | 100 | 200 | 100 | keine   | 4 px #0000ff |
    Wenn ich die Datei zum Gestalten öffne
    Und ich im Ebenenpanel "Rahmen" auswähle
    Und ich im Editor die Tasten "⌥⌘O" drücke
    Dann ist die Ebene "Rahmen" vom Typ "vector"
    Und hat die Ebene "Rahmen" die Füllung "#0000ff"
    Und hat "Rahmen" keine Kontur
    Und zeigt die Kopfzeile des Abschnitts "Kontur" "keine"
    Wenn ich im Editor die Tasten "⌘Z" drücke
    Dann ist die Ebene "Rahmen" vom Typ "rectangle"
    Und hat die Kontur der Ebene "Rahmen" die Stärke 4
