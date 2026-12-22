# language: de
@bereich:komponenten
Funktionalität: Komponenten, Instanzen und Varianten
  Als Person im Designteam möchte ich wiederverwendbare Komponenten anlegen, als Instanzen einsetzen, anpassen und
  tauschen, damit Bildschirme einheitlich bleiben und Änderungen zentral wirken.
  Die Komponente „Button“ der Testdaten ist 160 × 48 groß, blau gefüllt und enthält die Textebene „Beschriftung“
  mit dem Text „Absenden“ und die Ellipse „Symbol“.

  @MOQLI-T89 @smoke @ui
  Szenario: Komponente aus einem Frame mit ⌥⌘K erstellen und rückgängig machen
    Angenommen eine Datei mit dem Frame "Button" mit Text darin
    Und ich habe die Ebene "Button" im Editor ausgewählt
    Wenn ich die Auswahl mit ⌥⌘K zur Komponente mache
    Dann erscheint die Meldung "Komponente erstellt. ⌘Z macht es rückgängig."
    Und zeigt der Inspektor den Komponenten-Abschnitt mit "Eigenschaften" und "Instanz erstellen"
    Und ist "Button" im Dokument eine Komponente
    Wenn ich den letzten Schritt mit ⌘Z zurücknehme
    Dann ist "Button" im Dokument wieder ein Frame
    Und zeigt der Inspektor keinen Komponenten-Abschnitt

  @MOQLI-T90 @smoke @ui
  Szenario: Instanz über das Assets-Panel einfügen
    Angenommen eine Datei mit der Komponente "Button"
    Und ich die Datei öffne
    Wenn ich im Panel „Datei“ den Reiter „Assets“ wähle
    Und im Assets-Panel nach "Button" suche
    Und im Assets-Panel auf die Komponente "Button" klicke
    Dann gibt es im Dokument 1 Instanz von "Button"
    Und zeigt der Inspektor den Instanz-Abschnitt mit "Hauptkomponente" und "Ablösen"

  @MOQLI-T91 @ui
  Szenario: Zwei Komponenten als Varianten zusammenfassen und an der Instanz umschalten
    Angenommen eine Datei mit den Komponenten "Primär, Sekundär"
    Und ich habe die Komponenten "Primär" und "Sekundär" gemeinsam ausgewählt
    Wenn ich im Kontextmenü der Auswahl „Komponente“ › "Als Varianten zusammenfassen" wähle
    Dann erscheint die Meldung "Als Varianten kombiniert. ⌘Z macht es rückgängig."
    Und hat das Komponentenset die Varianten "Primär, Sekundär"
    Wenn ich am Komponentenset eine Instanz der ersten Variante erstelle
    Und an der Instanz in der Variantenauswahl "Eigenschaft 1" den Wert "Sekundär" wähle
    Dann ist die Instanz im Dokument die Variante "Sekundär"

  @MOQLI-T92 @ui
  Szenario: Text-Eigenschaft anlegen und an der Instanz überschreiben
    Angenommen eine Datei mit der Komponente "Button" und einer Instanz davon
    Und ich habe die Komponente "Button" im Editor ausgewählt
    Wenn ich an der Komponente die Eigenschaft vom Typ "Text" hinzufüge
    Dann hat die Komponente die Eigenschaft "Beschriftung" mit dem Standard "Absenden"
    Wenn ich die Instanz von "Button" auswähle
    Und an der Instanz die Eigenschaft "Beschriftung" auf "Senden" setze
    Dann zeigt die Instanz im Dokument den Text "Senden"
    Und zeigt die Hauptkomponente "Button" weiterhin den Text "Absenden"
    Und bietet die Instanz für "Beschriftung" „Auf Standard zurücksetzen“ an

  @MOQLI-T93 @ui
  Szenario: Boolean-Eigenschaft an die Sichtbarkeit einer Ebene binden
    Angenommen eine Datei mit der Komponente "Button" und einer Instanz davon
    Und ich habe die Komponente "Button" im Editor ausgewählt
    Wenn ich an der Komponente die Eigenschaft vom Typ "Boolean" hinzufüge
    Und ich die Ebene "Symbol" der Komponente auswähle
    Und die Sichtbarkeit der Ebene an die Eigenschaft "Boolean" binde
    Und ich die Instanz von "Button" auswähle
    Und an der Instanz den Schalter "Boolean" ausschalte
    Dann ist "Symbol" in der Instanz ausgeblendet
    Und ist "Symbol" in der Hauptkomponente sichtbar

  @MOQLI-T94 @ui
  Szenario: Instanz gegen eine andere Komponente tauschen
    Angenommen eine Datei mit der Komponente "Button" und einer Instanz davon
    Und eine weitere Komponente "Link"
    Und ich habe die Instanz von "Button" im Editor ausgewählt
    Wenn ich die Instanz über „Tauschen“ gegen "Link" tausche
    Dann zeigt der Inspektor den Instanz-Abschnitt für "Link"
    Und ist die Instanz im Dokument eine Instanz von "Link" an unveränderter Position

  @MOQLI-T95 @ui
  Szenario: Instanz mit ⌥⌘B ablösen
    Angenommen eine Datei mit der Komponente "Button" und einer Instanz davon
    Und ich habe die Instanz von "Button" im Editor ausgewählt
    Wenn ich die Instanz mit ⌥⌘B ablöse
    Dann erscheint die Meldung "Instanz abgelöst. ⌘Z macht es rückgängig."
    Und zeigt der Inspektor keinen Instanz-Abschnitt
    Und ist die abgelöste Ebene ein Frame mit dem Text "Absenden"

  @MOQLI-T96 @ui
  Szenario: Von der Instanz zur Hauptkomponente auf einer anderen Seite springen und zurück
    Angenommen eine Datei mit der Komponente "Button" und einer Instanz davon
    Und die Hauptkomponente liegt auf der Seite "Komponenten"
    Und ich habe die Instanz von "Button" im Editor ausgewählt
    Wenn ich im Instanz-Abschnitt auf "Hauptkomponente" klicke
    Dann ist die Seite "Komponenten" offen und die Komponente "Button" ausgewählt
    Und sehe ich den Text "Hauptkomponente geöffnet."
    Wenn ich auf "Zurück zur Instanz" klicke
    Dann ist die Ausgangsseite offen und die Instanz ausgewählt

  @MOQLI-T97 @ui
  Szenario: Overrides einer Instanz in die Hauptkomponente übertragen
    Angenommen eine Datei mit der Komponente "Button" und einer Instanz davon
    Und eine weitere Instanz von "Button"
    Und ich habe in der Instanz von "Button" die Ebene "Symbol" ausgewählt
    Wenn ich die Füllung im Inspektor auf "FF0000" setze
    Und ich die Instanz von "Button" auswähle
    Und ich im Instanz-Abschnitt auf "Übertragen" klicke
    Dann erscheint die Meldung "1 Änderung in die Hauptkomponente übertragen."
    Und ist "Symbol" in der Hauptkomponente und in beiden Instanzen rot gefüllt
    Und bietet der Instanz-Abschnitt „Übertragen“ nicht mehr an

  @MOQLI-T296 @ui
  Szenario: Geänderte Füllung der Instanz selbst in die Hauptkomponente übertragen
    Angenommen eine Datei mit der Komponente "Button" und einer Instanz davon
    Und eine weitere Instanz von "Button"
    Und ich habe die Instanz von "Button" im Editor ausgewählt
    Wenn ich die Füllung im Inspektor auf "FF0000" setze
    Und ich im Instanz-Abschnitt auf "Übertragen" klicke
    Dann erscheint die Meldung "1 Änderung in die Hauptkomponente übertragen."
    Und sind die Hauptkomponente und beide Instanzen rot gefüllt

  @MOQLI-T98 @ui
  Szenario: Beschreibung und Doku-Link der Komponente an der Instanz anzeigen
    Angenommen eine Datei mit der Komponente "Button" und einer Instanz davon
    Und ich habe die Komponente "Button" im Editor ausgewählt
    Wenn ich als Beschreibung der Komponente "Primäre Aktion, einmal je Bildschirm" eintrage
    Und als Doku-Link der Komponente "https://example.org/button" eintrage
    Und ich die Instanz von "Button" auswähle
    Dann zeigt der Instanz-Abschnitt den Text "Primäre Aktion, einmal je Bildschirm"
    Und zeigt der Instanz-Abschnitt den Doku-Link "https://example.org/button"

  @MOQLI-T99 @ui
  Szenario: Spielwiese: Variante ausprobieren, ohne die Datei zu ändern
    Angenommen eine Datei mit einem Komponentenset "Knopf" mit den Varianten "Primär, Sekundär" und einer Instanz davon
    Und ich habe die Instanz von "Knopf" im Editor ausgewählt
    Wenn ich in den Arbeitsmodus „Entwickeln“ wechsle
    Und in der Spielwiese "Eigenschaft 1" auf "Sekundär" stelle
    Dann zeigt der React-Aufruf der Spielwiese "Sekundär"
    Und sehe ich den Text "Nur zum Ausprobieren – die Datei bleibt unverändert."
    Wenn ich die Spielwiese auf die Ebene zurücksetze
    Dann enthält der React-Aufruf der Spielwiese "Sekundär" nicht mehr
    Und ist die Instanz im Dokument die Variante "Primär"
