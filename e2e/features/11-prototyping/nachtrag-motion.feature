# language: de
@bereich:prototyping
Funktionalität: Prototyp – Motion
  Als Gestalterin möchte ich Ebenen mit Vorlagen animieren, die Animation in der Zeitleiste ansehen und mit
  Keyframes und Verläufen feinjustieren – jeder Schritt lässt sich in einem Zug rückgängig machen.

  @MOQLI-T281 @ui
  Szenario: Vorlage „Gleiten“ anwenden, Abspielkopf ziehen, Keyframe verschieben und Verlauf wählen
    Angenommen eine Datei mit dem Bildschirm "Start" und darin dem Rechteck "Karte"
    Wenn ich die Datei im Bearbeiten-Modus öffne
    Und ich in der Ebenenliste "Karte" anklicke
    Und ich mit ⌥2 in den Arbeitsmodus "Prototyp" wechsle
    Und ich im Abschnitt „Animation“ die Vorlage "Gleiten" anwende
    Dann hat "Karte" im Dokument eine Animation mit den Spuren "Position Y, Deckkraft" und je 2 Keyframes
    Wenn ich die Zeitleiste öffne
    Dann zeigt die Zeitleiste die Keyframes "Position Y, Deckkraft" von "Karte"
    Wenn ich den Abspielkopf der Zeitleiste in die Mitte der Animation ziehe
    Dann zeigt der Abschnitt „Animation“ eine Deckkraft zwischen 0 und 100 %
    Und hat "Karte" im Dokument weiterhin die Deckkraft 100 %
    Wenn ich auf der Zeichenfläche die Tasten "⌘Z" drücke
    Dann hat "Karte" im Dokument keine Animation mehr
    Wenn ich im Abschnitt „Animation“ die Vorlage "Gleiten" anwende
    Und ich mir die Dauer der Animation von "Karte" merke
    Und ich in der Zeitleiste den letzten Keyframe "Deckkraft" nach rechts ziehe
    Dann dauert die Animation von "Karte" im Dokument länger als gemerkt
    Wenn ich auf der Zeichenfläche die Tasten "⌘Z" drücke
    Dann dauert die Animation von "Karte" im Dokument wieder so lange wie gemerkt
    Wenn ich in der Zeitleiste das Segment "Deckkraft" anklicke und als Verlauf "Überschwingen" wähle
    Dann beginnt das Segment "Deckkraft" von "Karte" im Dokument mit dem Verlauf "Überschwingen"
