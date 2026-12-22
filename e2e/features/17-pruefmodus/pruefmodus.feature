# language: de
@bereich:pruefmodus
Funktionalität: Prüfmodus und Barrierefreiheit
  Als gestaltende Person möchte ich im Arbeitsmodus „Prüfen“ Kontrast, Zielgrößen, Fokusreihenfolge, Designregeln,
  Sehschwächen, Übersetzungen und Breiten prüfen und Befunde direkt beheben, damit Entwürfe barrierefrei und
  konsistent in die Entwicklung gehen.

  Grundlage:
    Angenommen ich bin als Administration angemeldet

  @MOQLI-T182 @smoke @ui
  Szenario: Kontrast eines Textes im Prüfmodus: Verhältnis, Stufe „unter AA“ und Mindestwert
    Angenommen eine Datei mit dem Frame "Karte" von 375 × 600 Pixeln
    Und im Frame "Karte" der Text "Hinweis" in der Farbe "#999999"
    Wenn ich die Datei öffne
    Und ich mit ⌥3 in den Arbeitsmodus "Prüfen" wechsle
    Und ich in der Ebenenliste "Hinweis" anklicke
    Dann zeigt der Abschnitt „Kontrast“ das Verhältnis "2,85 : 1" mit der Stufe "unter AA"
    Und steht im Abschnitt „Kontrast“ "Mindestens 4,5 : 1 (normaler Text)" mit einem APCA-Wert
    Und nennt der Abschnitt „Kontrast“ die Farben "#999999" auf "#ffffff"

  @MOQLI-T183 @ui
  Szenario: Kontrast-Schnellkorrektur: vorgeschlagene Textfarbe anwenden, danach mindestens AA
    Angenommen eine Datei mit dem Frame "Karte" von 375 × 600 Pixeln
    Und im Frame "Karte" der Text "Hinweis" in der Farbe "#999999"
    Wenn ich die Datei im Bearbeiten-Modus öffne
    Und ich mit ⌥3 in den Arbeitsmodus "Prüfen" wechsle
    Und ich in der Ebenenliste "Hinweis" anklicke
    Dann bietet der Abschnitt „Hinweise zur Ebene“ die Korrektur "Textfarbe #757575 (4,60 : 1)" an
    Wenn ich im Abschnitt „Hinweise zur Ebene“ auf "Textfarbe #757575 (4,60 : 1)" klicke
    Dann hat "Hinweis" die Füllung "#757575"
    Und zeigt der Abschnitt „Kontrast“ das Verhältnis "4,60 : 1" mit der Stufe "AA"
    Wenn ich ⌘Z drücke
    Dann hat "Hinweis" die Füllung "#999999"

  @MOQLI-T184 @ui
  Szenariogrundriss: Sehschwäche <simulation> simulieren
    Angenommen eine Datei mit dem Frame "Ampel" von 375 × 600 Pixeln
    Und im Frame "Ampel" eine rote und eine grüne Fläche nebeneinander
    Wenn ich die Datei öffne
    Und ich mit ⌥3 in den Arbeitsmodus "Prüfen" wechsle
    Und ich in der linken Werkzeugleiste unter „Sehen“ "<simulation>" wähle
    Dann ist auf der Zeichenfläche der Filter "<filter>" aktiv
    Und ist „Sehen“ in der linken Werkzeugleiste als aktiv markiert
    Wenn ich in der linken Werkzeugleiste unter „Sehen“ "Normales Farbsehen" wähle
    Dann ist auf der Zeichenfläche kein Sehfilter aktiv

    Beispiele:
      | simulation                    | filter        |
      | Protanopie (Rot-Blindheit)    | protanopia    |
      | Deuteranopie (Grün-Blindheit) | deuteranopia  |
      | Tritanopie (Blau-Blindheit)   | tritanopia    |
      | Achromatopsie (keine Farben)  | achromatopsia |

  @MOQLI-T185 @ui
  Szenario: Befundleiste „Ebenen mit Befunden“: mit „Nächster Befund“ durch alle Befunde springen
    Angenommen eine Datei mit dem Frame "Karte" von 375 × 600 Pixeln
    Und im Frame "Karte" der Text "Hinweis" in der Farbe "#999999"
    Und im Frame "Karte" der Rahmen "Button" von 16 × 16 Pixeln
    Wenn ich die Datei öffne
    Und ich mit ⌥3 in den Arbeitsmodus "Prüfen" wechsle
    Dann zeigt die Leiste „Befunde“ die Anzahl der „Ebenen mit Befunden“
    Wenn ich in der Leiste „Befunde“ auf „Nächster Befund“ klicke
    Dann zeigt die Leiste „Befunde“ den Zähler "1/" und eine Ebene ist ausgewählt
    Und zeigt der Inspektor den Abschnitt „Befunde dieser Ebene“
    Wenn ich in der Leiste „Befunde“ auf „Nächster Befund“ klicke
    Dann zeigt die Leiste „Befunde“ den Zähler "2/" und eine andere Ebene ist ausgewählt
    Wenn ich in der Leiste „Befunde“ auf „Vorheriger Befund“ klicke
    Dann zeigt die Leiste „Befunde“ den Zähler "1/" und die erste Ebene ist wieder ausgewählt

  @MOQLI-T186 @ui
  Szenario: Zielgröße zu klein: Schnellkorrektur „Auf mindestens 24 × 24 px vergrößern“
    Angenommen eine Datei mit dem Frame "Karte" von 375 × 600 Pixeln
    Und im Frame "Karte" der Rahmen "Button" von 16 × 16 Pixeln
    Wenn ich die Datei im Bearbeiten-Modus öffne
    Und ich mit ⌥3 in den Arbeitsmodus "Prüfen" wechsle
    Und ich in der Ebenenliste "Button" anklicke
    Dann nennt der Abschnitt „Hinweise zur Ebene“ den Befund "Zielfläche 16 × 16 px – mindestens 24 × 24 px"
    Wenn ich im Abschnitt „Hinweise zur Ebene“ auf "Auf mindestens 24 × 24 px vergrößern" klicke
    Dann ist "Button" 24 × 24 Pixel groß
    Und nennt der Inspektor keinen Befund "Zielfläche" mehr

  @MOQLI-T187 @ui
  Szenario: Fokusreihenfolge eines Frames per Pfeilen ändern, Festlegung entfernen und mit „So festlegen“ speichern
    Angenommen eine Datei mit dem Frame "Formular" von 375 × 600 Pixeln
    Und im Frame "Formular" der Rahmen "Button 1" von 120 × 40 Pixeln
    Und im Frame "Formular" der Rahmen "Button 2" von 120 × 40 Pixeln
    Und im Frame "Formular" der Rahmen "Button 3" von 120 × 40 Pixeln
    Wenn ich die Datei im Bearbeiten-Modus öffne
    Und ich mit ⌥3 in den Arbeitsmodus "Prüfen" wechsle
    Und ich in der Ebenenliste "Formular" anklicke
    Und ich im Inspektor den Abschnitt „Fokusreihenfolge“ öffne
    Dann listet die Fokusreihenfolge "Button 1, Button 2, Button 3" mit dem Hinweis "Noch nicht festgelegt – angenommen wird die Lesereihenfolge."
    Wenn ich in der Fokusreihenfolge auf "Button 2 nach oben" klicke
    Dann erscheint eine Meldung, die mit "Fokusreihenfolge gespeichert" beginnt
    Und listet die Fokusreihenfolge "Button 2, Button 1, Button 3" mit dem Hinweis "3 von 3 festgelegt."
    Wenn ich in der Fokusreihenfolge auf „Festlegung entfernen“ klicke
    Dann erscheint die Meldung "Festgelegte Reihenfolge entfernt"
    Und listet die Fokusreihenfolge "Button 1, Button 2, Button 3" mit dem Hinweis "Noch nicht festgelegt – angenommen wird die Lesereihenfolge."
    Wenn ich in der Fokusreihenfolge auf „So festlegen“ klicke
    Dann erscheint die Meldung "Fokusreihenfolge gespeichert (3 geändert)"
    Und listet die Fokusreihenfolge "Button 1, Button 2, Button 3" mit dem Hinweis "3 von 3 festgelegt."

  @MOQLI-T188 @ui
  Szenario: Design-Linter: Befund „Ohne Token“ mit „Beheben“ an eine Farbvariable binden
    Angenommen eine Datei mit dem Frame "Karte" von 375 × 600 Pixeln
    Und im Frame "Karte" das Rechteck "Fläche" von 100 × 50 Pixeln an der Stelle 16, 16
    Und die Datei hat die Farbvariable "primary" mit dem Wert "#0066cc"
    Und "Fläche" hat die feste Füllung "#0066cc"
    Wenn ich die Datei im Bearbeiten-Modus öffne
    Und ich mit ⌥3 in den Arbeitsmodus "Prüfen" wechsle
    Und ich in der Ebenenliste "Karte" anklicke
    Und ich im Inspektor den Abschnitt „Design-Linter“ öffne
    Dann steht im Design-Linter unter „Ohne Token“ ein Befund für "Fläche"
    Wenn ich im Design-Linter bei "Fläche" auf „Beheben“ klicke
    Dann ist die Füllung von "Fläche" jetzt an die Variable "primary" gebunden
    Und steht im Design-Linter kein Befund mehr für "Fläche"

  @MOQLI-T189 @ui
  Szenario: Farbstudio „Kontrastmatrix“: Farbvariablen paarweise prüfen und auf Probleme filtern
    Angenommen eine Datei mit dem Frame "Karte" von 375 × 600 Pixeln
    Und die Datei hat die Farbvariable "weiss" mit dem Wert "#ffffff"
    Und die Datei hat die Farbvariable "schwarz" mit dem Wert "#000000"
    Und die Datei hat die Farbvariable "grau" mit dem Wert "#999999"
    Wenn ich die Datei öffne
    Und ich in den Arbeitsmodus "Entwerfen" wechsle
    Und ich in der linken Werkzeugleiste auf "Farben" klicke
    Dann öffnet sich der Dialog "Farbstudio"
    Wenn ich im Farbstudio den Reiter "Kontrastmatrix" wähle
    Dann zeigt die Kontrastmatrix für "grau" auf "weiss" das Verhältnis "2.8"
    Und nennt der Hinweis über der Kontrastmatrix "Paare unter 4,5:1 (AA für normalen Text)"
    Wenn ich in der Kontrastmatrix „Nur Probleme“ anhake
    Dann zeigt die Kontrastmatrix die Zeilen "grau, weiss" und nicht mehr "schwarz"

  @MOQLI-T190 @ui
  Szenario: Pseudo-Übersetzung anlegen und Platz in der „Sprachvorschau“ prüfen
    Angenommen eine Datei mit dem Frame "Karte" von 375 × 600 Pixeln
    Und im Frame "Karte" der Text "Willkommen zurück" an der Stelle 16, 16
    Wenn ich die Datei im Bearbeiten-Modus öffne
    Und ich mit ⌥3 in den Arbeitsmodus "Prüfen" wechsle
    Und ich in der Ebenenliste "Karte" anklicke
    Und ich im Abschnitt „Übersetzung“ die vorgeschlagenen Schlüssel festlege
    Und ich in der linken Werkzeugleiste unter „Sprache“ "Übersetzungen …" wähle
    Dann öffnet sich der Dialog "Übersetzungen"
    Wenn ich in den Übersetzungen die Sprache "de" hinzufüge
    Dann steht in den Übersetzungen "de" als "Quelle"
    Wenn ich in den Übersetzungen auf „Pseudo-Übersetzung“ klicke
    Dann erscheint die Meldung "1 Texte pseudo-übersetzt – prüfe den Platz in der Sprachvorschau"
    Wenn ich die Übersetzungen schließe
    Und ich in der linken Werkzeugleiste unter „Sprache“ "Sprachvorschau des Frames …" wähle
    Dann zeigt die Sprachvorschau "Karte" mit den Sprachen "de (Quelle), en-XA"

  @MOQLI-T191 @ui
  Szenario: Breakpoints: Frame in mehreren Breiten zeigen und Überläufe zählen
    Angenommen eine Datei mit dem Frame "Webseite" von 1280 × 600 Pixeln
    Wenn ich die Datei öffne
    Und ich in der Ebenenliste "Webseite" anklicke
    Und ich mit ⌥2 in den Arbeitsmodus "Prototyp" wechsle
    Und ich in der linken Werkzeugleiste auf "Breiten" klicke
    Dann öffnet sich die Leiste „Breakpoints“ für "Webseite"
    Wenn ich in der Leiste „Breakpoints“ die Breiten "375 768 1280" eintrage
    Dann zeigt die Breakpoint-Ansicht "Webseite" in den Breiten "375, 768, 1280"
    Und meldet die Leiste „Breakpoints“ die Überläufe
    Wenn ich in der Leiste „Breakpoints“ auf „Schließen“ klicke
    Dann ist die Breakpoint-Ansicht beendet

  @MOQLI-T305 @api
  Szenario: Linter meldet überlappende Frames auf oberster Ebene und ausgeblendete Ebenen
    Angenommen eine Datei mit den Frames "Start"
    Und auf derselben Seite der Frame "Profil" überlappt "Start" um 100 × 300 Pixel
    Und im Frame "Start" die ausgeblendete Ebene "Altlast"
    Wenn ich die Datei über die Schnittstelle prüfen lasse
    Dann meldet der Linter für "Profil" die Regel "frame-overlap" mit "Überlappt „Start“ auf oberster Ebene um 100 × 300 px"
    Und bietet er dafür die Korrektur "Rechts daneben auf freien Platz verschieben" an
    Und meldet der Linter für "Altlast" die Regel "hidden-layer" mit "Ausgeblendete Ebene"
