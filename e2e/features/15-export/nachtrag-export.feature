# language: de
@bereich:export
Funktionalität: Export – Vorschau, SVG-Optionen, mehrere Ebenen, PDF und Motion
  Als Gestalterin möchte ich vor dem Export sehen, was herauskommt, mehrere Ebenen und Frames auf einmal exportieren
  und Animationen als Code und Lottie weitergeben.

  @MOQLI-T274 @ui
  Szenario: Export-Vorschau, SVG-Optionen, mehrere Ebenen als ZIP, Slices, Frames als PDF und „Als CSS kopieren“
    Angenommen eine Datei mit den Frames "A, B" mit PNG-Export und dem um 90° gedrehten Frame "C" von 600 × 200 mit einem Text
    Wenn ich die Datei im Bearbeiten-Modus öffne
    Und ich in der Ebenenliste "C" anklicke
    Und ich im Abschnitt „Export“ eine Export-Einstellung hinzufüge
    Und ich die Export-Vorschau aufklappe
    Dann zeigt die Export-Vorschau "PNG · 200 × 600 px"
    Wenn ich im Abschnitt „Export“ das Format "SVG" wähle
    Und ich in den SVG-Optionen „Text als Pfade“ abschalte
    Dann nennt die Export-Vorschau die Dateigröße der SVG
    Wenn ich im Abschnitt „Export“ die Ebene exportiere
    Dann enthält die exportierte SVG-Datei auswählbaren Text
    Wenn ich auf der Zeichenfläche die Tasten "⌘Z, ⌘Z" drücke
    Dann steht im Abschnitt „Export“ eine Einstellung mit Größe "1x" und Format "PNG"
    Wenn ich die Ebenen "A, B" in der Ebenenliste auswähle
    Und ich im Abschnitt „Export“ auf „2 Ebenen exportieren“ klicke
    Dann lädt der Browser eine ZIP-Datei herunter, deren Name auf "– 2 Ebenen.zip" endet
    Und enthält das ZIP "A.png" mit 400 × 300 und "B.png" mit 400 × 300 Pixeln
    Wenn ich auf der Zeichenfläche die Tasten "S" drücke
    Und ich auf der Zeichenfläche eine Form von 120 × 80 px aufziehe
    Und ich ⇧⌘E drücke
    Dann listet „Datei exportieren“ den Slice mit dem Kennzeichen „Slice“ und „1x PNG“
    Wenn ich die Befehlspalette mit ⌘K öffne
    Und ich in der Befehlspalette "Frames als PDF exportieren" suche und mit Enter ausführe
    Und ich im Dialog „Frames als PDF exportieren“ den Umfang „Aktuelle Seite“ wähle und exportiere
    Dann enthält das heruntergeladene PDF 3 Seiten, zuletzt eine hochkant
    Wenn ich in der Ebenenliste mit rechts auf "A" klicke und "Kopieren als" › "Als CSS kopieren" wähle
    Dann erscheint die Meldung "Als CSS kopiert."
    Und enthält die Zwischenablage CSS mit "width: 400px"

  @MOQLI-T282 @ui
  Szenario: Animation als CSS-Keyframes im Code und als Lottie-JSON exportieren
    Angenommen eine Datei mit dem Bildschirm "Start" und darin dem Rechteck "Karte"
    Wenn ich die Datei im Bearbeiten-Modus öffne
    Und ich in der Ebenenliste "Karte" anklicke
    Und ich mit ⌥2 in den Arbeitsmodus "Prototyp" wechsle
    Und ich im Abschnitt „Animation“ die Vorlage "Gleiten" anwende
    Und ich in den Arbeitsmodus "Entwickeln" wechsle
    Und ich im Abschnitt „Code“ den Reiter "CSS" wähle
    Dann enthält der angezeigte Code "@keyframes karte-"
    Und enthält der angezeigte Code "animation: karte-"
    Wenn ich im Abschnitt „Code“ den Reiter "React" wähle
    Dann enthält der angezeigte Code "@keyframes karte-"
    Wenn ich in der Ebenenliste "Start" anklicke
    Und ich im Abschnitt „Export“ unter „Animation“ das Format "Lottie (JSON)" wähle und exportiere
    Dann lädt der Browser eine Lottie-Datei "Start.json" mit einer animierten Ebene "Karte" herunter
