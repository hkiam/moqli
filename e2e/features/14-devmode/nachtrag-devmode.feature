# language: de
@bereich:devmode
Funktionalität: Dev Mode – Box-Modell, Einheiten, Annotationen, Code Connect und Assets
  Als Entwicklerin möchte ich Abstände in meiner Einheit ablesen, Hinweise der Gestaltung direkt beim Code sehen,
  Komponenten meinem Code zuordnen und alle Assets auf einmal laden.

  @MOQLI-T277 @ui
  Szenario: Box-Modell mit Einheiten px und rem, Annotationen mit Kategorie und Filter, eigene Kategorie
    Angenommen eine Datei mit dem Auto-Layout-Frame "Karte" von 400 × 300 mit Innenabstand 24 und darin dem Rechteck "Bild" von 352 × 160
    Und die Datei ist als Version gespeichert
    Wenn ich die Datei im Bearbeiten-Modus öffne
    Und ich in der Ebenenliste "Bild" anklicke
    Und ich mit ⌥4 in den Arbeitsmodus "Entwickeln" wechsle
    Dann zeigt das Box-Modell den Abstand zu „Karte“ mit "24, 24, 116, 24" (oben, rechts, unten, links) und innen "352 × 160"
    Wenn ich im Entwickeln-Modus die Einheit "rem" wähle
    Dann zeigt das Box-Modell den Abstand zu „Karte“ mit "1.5, 1.5, 7.25, 1.5" (oben, rechts, unten, links) und innen "22 × 10"
    Und enthält der angezeigte Code "width: 22rem"
    Wenn ich die rem-Basis auf 8 stelle
    Dann enthält der angezeigte Code "width: 44rem"
    Und bricht im Box-Modell kein Wert mitten in der Zahl um
    Wenn ich im Abschnitt „Annotationen“ die Notiz "Bild lädt verzögert" mit der Kategorie "Entwicklung" anhefte
    Und ich im Abschnitt „Annotationen“ die Notiz "Alternativtext fehlt" mit der Kategorie "Barrierefreiheit" anhefte
    Dann steht im Abschnitt „Annotationen“ die Notiz "Bild lädt verzögert" mit dem farbigen Kategorie-Chip "Entwicklung"
    Und enthält der angezeigte Code "Bild lädt verzögert"
    Wenn ich im Kategorie-Filter der Annotationen nur "Barrierefreiheit" zeige
    Dann steht im Abschnitt „Annotationen“ nur noch die Notiz "Alternativtext fehlt"
    Wenn ich in den Kategorien der Datei die Kategorie "Recht" in Orange anlege
    Dann bietet die Kategorie-Auswahl neuer Notizen "Recht" an
    Wenn ich auf der Zeichenfläche die Tasten "⌘Z, ⌘Z" drücke
    Dann bietet die Kategorie-Auswahl neuer Notizen "Recht" nicht mehr an

  @MOQLI-T278 @ui
  Szenario: Code Connect je Sprache zuordnen und alle Assets als ZIP laden
    Angenommen eine Datei mit dem Komponentenset "Button" mit den Varianten "Art=Primär, Art=Sekundär", einer Instanz "Mein Button" in der Variante "Art=Sekundär" und den Frames "Teaser, Banner" mit PNG-Export
    Und die Datei ist als Version gespeichert
    Wenn ich die Datei im Bearbeiten-Modus öffne
    Und ich in der Ebenenliste "Mein Button" anklicke
    Und ich mit ⌥4 in den Arbeitsmodus "Entwickeln" wechsle
    Und ich bei „Code Connect“ die Sprache "SwiftUI" wähle
    Dann zeigt „Code Connect“ für SwiftUI einen Vorschlag
    Wenn ich die Code-Connect-Zuordnung bearbeite, als Komponente "DSButton" eintrage und "Art = Sekundär" auf Prop "style" mit Wert ".secondary" abbilde
    Und ich die Code-Connect-Zuordnung speichere
    Dann erscheint die Meldung "Code Connect für SwiftUI gespeichert"
    Und zeigt „Code Connect“ „verbunden“ mit dem Code "DSButton(style: .secondary)"
    Wenn ich bei „Code Connect“ die Sprache "React" wähle
    Dann zeigt „Code Connect“ für React weiter einen Vorschlag ohne "DSButton"
    Wenn ich die Auswahl aufhebe
    Und ich in der Entwickeln-Übersicht „Assets“ aufklappe
    Dann stehen "Teaser" und "Banner" mit "1x PNG" und Vorschau in der Asset-Liste
    Wenn ich in der Asset-Liste auf „Alle (ZIP)“ klicke
    Dann lädt der Browser eine ZIP-Datei herunter, deren Name auf "– Assets.zip" endet
    Und enthält das ZIP "Teaser.png" mit 400 × 300 und "Banner.png" mit 400 × 300 Pixeln
