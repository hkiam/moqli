# language: de
@bereich:export
Funktionalität: Export
  Als Person mit Exportrecht möchte ich Ebenen und ganze Dateien in gängigen Formaten und Größen exportieren und als
  Bild kopieren, damit Entwicklung, Dokumentation und andere Werkzeuge mit den Entwürfen arbeiten können.

  Grundlage:
    Angenommen ich bin als Administration angemeldet

  @MOQLI-T163 @smoke @ui
  Szenario: Frame als PNG in 2x aus dem Inspektor exportieren
    Angenommen eine Datei mit dem Frame "Startseite" von 375 × 812 Pixeln
    Wenn ich die Datei öffne
    Und ich in der Ebenenliste "Startseite" anklicke
    Und ich mit ⌥4 in den Arbeitsmodus "Entwickeln" wechsle
    Und ich im Abschnitt „Export“ eine Export-Einstellung hinzufüge
    Und ich im Abschnitt „Export“ die Größe "2x" eintrage
    Dann steht im Abschnitt „Export“ eine Einstellung mit Größe "2x" und Format "PNG"
    Wenn ich im Abschnitt „Export“ die Ebene exportiere
    Dann lädt der Browser die exportierte Datei "Startseite.png" herunter
    Und ist das Bild 750 × 1624 Pixel groß

  @MOQLI-T229 @ui
  Szenario: Export-Abschnitt im Modus Entwerfen startet leer und legt mit „+“ eine PNG-Einstellung an
    Angenommen eine Datei mit dem Frame "Startseite" von 375 × 812 Pixeln
    Wenn ich die Datei öffne
    Und ich in den Arbeitsmodus "Entwerfen" wechsle
    Und ich in der Ebenenliste "Startseite" anklicke
    Dann ist der Abschnitt „Export“ leer und bietet „Export-Einstellung hinzufügen“ an
    Wenn ich im Abschnitt „Export“ eine Export-Einstellung hinzufüge
    Dann steht im Abschnitt „Export“ eine Einstellung mit Größe "1x" und Format "PNG"
    Wenn ich im Abschnitt „Export“ die Ebene exportiere
    Dann lädt der Browser die exportierte Datei "Startseite.png" herunter
    Und ist das Bild 375 × 812 Pixel groß

  @MOQLI-T164 @ui
  Szenariogrundriss: Export mit Format <format> und Größe <groesse>
    Angenommen eine Datei mit dem Frame "Logo" von 200 × 100 Pixeln
    Wenn ich die Datei öffne
    Und ich in der Ebenenliste "Logo" anklicke
    Und ich mit ⌥4 in den Arbeitsmodus "Entwickeln" wechsle
    Und ich im Abschnitt „Export“ eine Export-Einstellung hinzufüge
    Und ich im Abschnitt „Export“ die Größe "<groesse>" eintrage
    Und ich im Abschnitt „Export“ das Format "<format>" wähle
    Und ich im Abschnitt „Export“ die Ebene exportiere
    Dann lädt der Browser die exportierte Datei "<datei>" herunter
    Und ist die Datei im Format "<format>" <breite> × <hoehe> groß

    Beispiele:
      | format | groesse | datei     | breite | hoehe |
      | PNG    | 1x      | Logo.png  | 200    | 100   |
      | PNG    | 2x      | Logo.png  | 400    | 200   |
      | JPG    | 3x      | Logo.jpg  | 600    | 300   |
      | WebP   | 1x      | Logo.webp | 200    | 100   |
      | PNG    | 512w    | Logo.png  | 512    | 256   |
      | PNG    | 50h     | Logo.png  | 100    | 50    |
      | SVG    | 1x      | Logo.svg  | 200    | 100   |
      | PDF    | 1x      | Logo.pdf  | 200    | 100   |

  @MOQLI-T165 @ui
  Szenario: Mehrere Export-Einstellungen mit Suffix ergeben ein ZIP
    Angenommen eine Datei mit dem Frame "Icon" von 24 × 24 Pixeln
    Wenn ich die Datei öffne
    Und ich in der Ebenenliste "Icon" anklicke
    Und ich mit ⌥4 in den Arbeitsmodus "Entwickeln" wechsle
    Und ich im Abschnitt „Export“ eine Export-Einstellung hinzufüge
    Und ich im Abschnitt „Export“ eine Export-Einstellung hinzufüge
    Dann steht im Abschnitt „Export“ eine zweite Zeile mit Größe "2x" und Suffix "@2x"
    Wenn ich im Abschnitt „Export“ die Ebene exportiere
    Dann lädt der Browser eine ZIP-Datei herunter, deren Name auf "– Icon.zip" endet
    Und enthält das ZIP "Icon.png" mit 24 × 24 und "Icon@2x.png" mit 48 × 48 Pixeln
    Und steht im Abschnitt „Export“ der Hinweis "2 Dateien als ZIP exportiert."

  @MOQLI-T166 @ui
  Szenario: Export-Einstellungen bleiben beim Bearbeiten an der Ebene gespeichert
    Angenommen eine Datei mit den Frames "Banner, Fußzeile"
    Wenn ich die Datei im Bearbeiten-Modus öffne
    Und ich in der Ebenenliste "Banner" anklicke
    Und ich mit ⌥4 in den Arbeitsmodus "Entwickeln" wechsle
    Und ich im Abschnitt „Export“ eine Export-Einstellung hinzufüge
    Und ich im Abschnitt „Export“ das Format "JPG" wähle
    Dann lautet die Zusammenfassung des Abschnitts „Export“ "1 an der Ebene"
    Und hat der Frame "Banner" die gespeicherte Export-Einstellung "1x JPG"
    Wenn ich in der Ebenenliste "Fußzeile" anklicke
    Und ich in der Ebenenliste "Banner" anklicke
    Dann steht im Abschnitt „Export“ eine Einstellung mit Größe "1x" und Format "JPG"

  @MOQLI-T167 @ui @tastatur
  Szenario: Dateiweiter Export mit ⇧⌘E über alle Seiten
    Angenommen eine Datei mit der Seite "Seite 1" und dem Frame "Hero" mit Export "2x PNG"
    Und in der Datei die Seite "Seite 2" mit dem Frame "Footer" mit Export "1x SVG"
    Wenn ich die Datei öffne
    Und ich ⇧⌘E drücke
    Dann öffnet sich der Dialog "Datei exportieren"
    Und listet er unter "Seite 1" "Hero" mit "2x PNG" und unter "Seite 2" "Footer" mit "1x SVG"
    Und heißt die Schaltfläche im Dialog "2 Dateien exportieren"
    Wenn ich im Dialog „Datei exportieren“ das Kästchen bei "Footer" abwähle
    Dann heißt die Schaltfläche im Dialog "1 Datei exportieren"
    Wenn ich im Dialog „Datei exportieren“ das Kästchen bei "Footer" wieder anwähle
    Und ich im Dialog „Datei exportieren“ auf "2 Dateien exportieren" klicke
    Dann lädt der Browser ein ZIP mit je einem Ordner pro Seite herunter
    Und zeigt der Dialog „Datei exportieren“ "2 Dateien exportiert."

  @MOQLI-T303 @ui
  Szenario: Dateiweiter Export ohne Export-Einstellungen erklärt den nächsten Schritt
    Angenommen eine Datei mit den Frames "Start"
    Wenn ich die Datei öffne
    Und ich im Hauptmenü unter "Datei" den Eintrag "Datei exportieren" wähle
    Dann zeigt der Dialog „Datei exportieren“ "Keine Ebene hat Export-Einstellungen"

  @MOQLI-T168 @ui @tastatur
  Szenario: Auswahl mit ⇧⌘C als PNG und über das Kontextmenü als SVG kopieren
    Angenommen eine Datei mit dem Frame "Karte" von 200 × 120 Pixeln
    Wenn ich die Datei öffne
    Und ich in der Ebenenliste "Karte" anklicke
    Und ich ⇧⌘C drücke
    Dann erscheint die Meldung "Als PNG kopiert."
    Und liegt in der Zwischenablage ein PNG der Karte in doppelter Auflösung
    Wenn ich in der Ebenenliste mit rechts auf "Karte" klicke und "Kopieren als" › "Als SVG kopieren" wähle
    Dann erscheint die Meldung "Als SVG kopiert"
    Und enthält die Zwischenablage Text, der mit "<svg" beginnt

  @MOQLI-T169 @ui
  Szenario: PDF-Export eines Frames mit Schatten wird als Bild-PDF mit Hinweis ausgegeben
    Angenommen eine Datei mit dem Frame "Kachel" mit Schlagschatten
    Wenn ich die Datei öffne
    Und ich in der Ebenenliste "Kachel" anklicke
    Und ich mit ⌥4 in den Arbeitsmodus "Entwickeln" wechsle
    Und ich im Abschnitt „Export“ eine Export-Einstellung hinzufüge
    Und ich im Abschnitt „Export“ das Format "PDF" wähle
    Und ich im Abschnitt „Export“ die Ebene exportiere
    Dann lädt der Browser die exportierte Datei "Kachel.pdf" herunter
    Und steht im Abschnitt „Export“ ein Hinweis, der mit "Hinweise: Kachel: PDF als Bild" beginnt

  @MOQLI-T170 @ui
  Szenario: Datei im Dateibrowser als .moqli exportieren und wieder importieren
    Angenommen eine Datei mit den Frames "Start, Profil"
    Und die Datei ist als Version gespeichert
    Und ich habe das Projekt der Datei im Dateibrowser geöffnet
    Wenn ich mit rechts auf die Dateikarte der Datei klicke und "Exportieren" › "Als .moqli-Datei" wähle
    Dann lädt der Browser eine Datei mit der Endung ".moqli" herunter
    Wenn ich die heruntergeladene Datei über „Importieren“ in das Projekt hochlade
    Dann entsteht eine neue Datei mit denselben Seiten und Ebenen wie die exportierte

  @MOQLI-T171 @ui
  Szenario: Exportsperre für Betrachter: Export und Kopieren als Bild nicht möglich
    Angenommen eine Datei mit den Frames "Karte"
    Und die Datei ist als Version gespeichert
    Und die Person "betrachtung-{lauf}@moqli.test" hat auf die Datei das Recht „Ansehen“
    Wenn ich die Datei öffne
    Und ich den Teilen-Dialog öffne
    Und ich den Schalter "Betrachter und Kommentierende dürfen exportieren, als Bild kopieren und Prototypen aufnehmen" ausschalte
    Dann erscheint die Meldung "Export für Betrachter gesperrt"
    Wenn "betrachtung-{lauf}@moqli.test" die Datei öffnet und "Karte" auswählt
    Dann ist für "betrachtung-{lauf}@moqli.test" im Hauptmenü unter "Datei" der Eintrag "Datei exportieren" gesperrt
    Und erzeugt ⇧⌘C für "betrachtung-{lauf}@moqli.test" keine Meldung "Als PNG kopiert."
    Und verweigert der Server "betrachtung-{lauf}@moqli.test" den Export der Design-Tokens
    Wenn ich den Schalter "Betrachter und Kommentierende dürfen exportieren, als Bild kopieren und Prototypen aufnehmen" wieder einschalte
    Dann erscheint die Meldung "Export für Betrachter erlaubt"
