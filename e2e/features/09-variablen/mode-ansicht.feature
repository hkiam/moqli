# language: de
@bereich:variablen
Funktionalität: Ansicht in einem anderen Variablen-Mode bzw. einer anderen Sprache
  Als Designerin möchte ich eine Datei in einem anderen Mode (z. B. hell/dunkel) oder mit den Texten einer Übersetzung
  ansehen, ohne die Datei zu ändern, und dabei weiterarbeiten können. Der Browser legt dafür keine Kopie des Dokuments
  an, sondern zeigt Farben bzw. Texte als Überlagerung (docs/19 „Stand Strang AA“) – auch in großen Dateien ohne
  doppelten Speicher.

  @MOQLI-T384 @ui
  Szenario: Mode-Ansicht wechseln, Ebene verschieben, zurück zu „Wie in der Datei“
    Angenommen eine Datei mit dem Frame "Karte" und dem Rechteck "Fläche", dessen Farbvariable "farbe-1" im Mode "Hell" "#0055ff" und im Mode "Dunkel" "#c50f1f" ist
    Wenn ich die Datei im Bearbeiten-Modus öffne
    Dann zeigt die Zeichenfläche Flächen in "#0055ff"
    Wenn ich in der linken Werkzeugleiste unter „Modes“ "Dunkel" wähle
    Dann zeigt die Zeichenfläche Flächen in "#c50f1f"
    Und zeigt die Zeichenfläche keine Flächen in "#0055ff"
    Und ist die Modes-Schaltfläche in der linken Werkzeugleiste als aktiv markiert
    Wenn ich in der Ebenenliste "Fläche" anklicke
    Und ich die Ebene "Fläche" auf der Zeichenfläche um 40 px nach rechts ziehe
    Dann liegt "Fläche" im Dokument weiter rechts als X 40
    Und zeigt die Zeichenfläche Flächen in "#c50f1f"
    Und nutzt "Karte" für die Collection "Farben" keinen festen Mode mehr
    Wenn ich in der linken Werkzeugleiste unter „Modes“ "Wie in der Datei" wähle
    Dann zeigt die Zeichenfläche Flächen in "#0055ff"

  @MOQLI-T385 @ui
  Szenario: Mode-Ansicht bei schmalem Fenster
    Angenommen eine Datei mit dem Frame "Karte" und dem Rechteck "Fläche", dessen Farbvariable "farbe-1" im Mode "Hell" "#0055ff" und im Mode "Dunkel" "#c50f1f" ist
    Und das Browserfenster ist 900 Pixel breit
    Wenn ich die Datei im Bearbeiten-Modus öffne
    Und ich in der linken Werkzeugleiste unter „Modes“ "Dunkel" wähle
    Dann zeigt die Zeichenfläche Flächen in "#c50f1f"
    Und ist die Modes-Schaltfläche in der linken Werkzeugleiste als aktiv markiert

  @MOQLI-T386 @ui
  Szenario: Texte in einer Übersetzung zeigen und zurück zum Entwurf
    Angenommen eine Datei mit dem Frame "Karte" von 375 × 600 Pixeln
    Und im Frame "Karte" der Text "Willkommen zurück" an der Stelle 16, 16
    Wenn ich die Datei im Bearbeiten-Modus öffne
    Und ich mit ⌥3 in den Arbeitsmodus "Prüfen" wechsle
    Und ich in der Ebenenliste "Karte" anklicke
    Und ich im Abschnitt „Übersetzung“ die vorgeschlagenen Schlüssel festlege
    Und ich in der linken Werkzeugleiste unter „Sprache“ "Übersetzungen …" wähle
    Und ich in den Übersetzungen die Sprache "de" hinzufüge
    Und ich in den Übersetzungen auf „Pseudo-Übersetzung“ klicke
    Und ich die Übersetzungen schließe
    Und ich Esc drücke
    Und ich mir die Zeichenfläche merke
    Und ich in der linken Werkzeugleiste unter „Sprache“ die Texte in "en-XA" zeige
    Dann sieht die Zeichenfläche anders aus als vorher
    Und zeigt die linke Werkzeugleiste die Sprache "EN-XA"
    Wenn ich in der linken Werkzeugleiste unter „Sprache“ die Texte in "" zeige
    Dann sieht die Zeichenfläche wieder aus wie vorher
