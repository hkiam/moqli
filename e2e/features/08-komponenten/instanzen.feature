# language: de
@bereich:komponenten
Funktionalität: Instanzen bearbeiten, Varianten ergänzen und Assets anwenden
  Als Person im Designteam möchte ich Instanzen direkt auf der Fläche anpassen, Komponenten schnell zu Sets ausbauen
  und Stile, Variablen und Komponenten aus dem Assets-Panel anwenden.

  @MOQLI-T220 @ui
  Szenario: Oberste Instanz in der Größe ändern: Kinder folgen ihren Constraints
    Angenommen eine Datei mit der Komponente "Button" 120 × 40 mit mittig verankertem Text und einer Instanz davon
    Und ich habe die Instanz von "Button" im Editor ausgewählt
    Wenn ich im Inspektor die Breite auf "200" setze
    Und ich im Inspektor die Höhe auf "60" setze
    Dann ist die Instanz 200 × 60 groß und der Text steht weiter mittig
    Und ist die Hauptkomponente "Button" weiterhin 120 × 40 groß

  @MOQLI-T227 @ui
  Szenario: ⌘D am obersten Frame legt die Kopie mit Abstand daneben, im Frame an dieselbe Stelle
    Angenommen eine Datei mit dem Frame "Start" 375 breit und dem Rechteck "Karte" darin
    Und ich habe die Ebene "Start" im Editor ausgewählt
    Wenn ich die Auswahl mit ⌘D dupliziere
    Dann liegt eine Kopie von "Start" 40 px rechts neben dem Original
    Wenn ich die Ebene "Karte" im Frame auswähle
    Und ich die Auswahl mit ⌘D dupliziere
    Dann liegt die Kopie von "Karte" an derselben Stelle im Frame

  @MOQLI-T241 @ui
  Szenario: Text in einer Instanz direkt auf der Fläche bearbeiten
    Angenommen eine Datei mit der Komponente "Button" und einer Instanz davon
    Wenn ich in der Instanz von "Button" den Text auf der Fläche doppelklicke und durch "Abschicken" ersetze
    Dann zeigt die Instanz im Dokument den Text "Abschicken"
    Und zeigt die Hauptkomponente "Button" weiterhin den Text "Absenden"
    Wenn ich den letzten Schritt mit ⌘Z zurücknehme
    Dann zeigt die Instanz im Dokument den Text "Absenden"

  @MOQLI-T252 @ui
  Szenario: Variante über das Eigenschaftsmenü, „+“-Griff am Set, Mehrere Komponenten erstellen, Override zurücksetzen
    Angenommen eine Datei mit den Rechtecken "Eins, Zwei, Drei"
    Und ich habe die Ebene "Eins" im Editor ausgewählt
    Wenn ich die Auswahl mit ⌥⌘K zur Komponente mache
    Und ich an der Komponente die Eigenschaft vom Typ "Variante" hinzufüge
    Dann hat das Set "Eins" die Varianten "Standard"
    Wenn ich am Set auf den Griff „Variante hinzufügen“ klicke
    Dann hat das Set "Eins" die Varianten "Standard, Standard 2"
    Wenn ich die Ebenen "Zwei" und "Drei" gemeinsam auswähle
    Und ich im Kontextmenü der Auswahl „Komponente“ › "Mehrere Komponenten erstellen" wähle
    Dann sind "Zwei" und "Drei" eigene Komponenten
    Und bietet der Inspektor für die Auswahl „Als Varianten kombinieren“ an

  @MOQLI-T297 @ui
  Szenario: Überschriebene Kontur einer Ebene in der Instanz einzeln zurücksetzen
    Angenommen eine Datei mit der Komponente "Button" und einer Instanz davon
    Und in der Instanz von "Button" hat die Ebene "Symbol" eine eigene Kontur und einen eigenen Schatten
    Und ich habe in der Instanz von "Button" die Ebene "Symbol" ausgewählt
    Dann sind im Inspektor die Abschnitte "Kontur, Effekte" als überschrieben markiert
    Wenn ich im Inspektor den Abschnitt "Kontur" zurücksetze
    Dann hat "Symbol" in der Instanz keine Kontur mehr, aber weiterhin einen Schatten

  @MOQLI-T253 @ui
  Szenario: Assets: Farbstil und Farbvariable im Panel auf die Auswahl anwenden
    Angenommen eine Datei mit dem Rechteck "Fläche", dem Farbstil "Primär" und der Farbvariable "akzent"
    Und ich habe die Ebene "Fläche" im Editor ausgewählt
    Wenn ich im Panel „Datei“ den Reiter „Assets“ wähle
    Dann stehen im Assets-Panel unter „Diese Datei“ die Gruppen "Farbstile" und "Variablen · Farben"
    Wenn ich im Assets-Panel den Farbstil "Primär" anklicke
    Dann hat "Fläche" den Füllstil "Primär"
    Wenn ich im Assets-Panel die Variable "akzent" anklicke
    Dann ist die Füllung von "Fläche" an die Variable "akzent" gebunden
