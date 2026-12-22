# language: de
@bereich:bibliotheken
Funktionalität: Bibliotheken im Überblick: Updates gezielt übernehmen, Nutzung, Abhängigkeiten, Releases und Abdeckung
  Als Person im Designteam möchte ich sehen, wer meine Bibliotheken wie nutzt, Updates gezielt übernehmen und den Stand
  eines Projekts als Release festhalten.
  Die Bibliothek der Testdaten enthält die Komponente „Button“ (blau), die Farbstile „Marke/Primär“ und
  „Marke/Sekundär“ und die Farbvariablen „primär“, „sekundär“ und „akzent“.

  @MOQLI-T250 @ui
  Szenario: Bibliotheks-Update gezielt übernehmen und mit ⌘Z zurücknehmen
    Angenommen eine veröffentlichte Bibliothek "Basis-Bibliothek"
    Und eine Datei "App" mit einer Instanz von "Button" und einer Fläche in der Farbe "primär" aus der Bibliothek
    Und in der Bibliothek sind "Button" und die Variable "primär" rot gefärbt und als v2 veröffentlicht
    Wenn ich die Datei "App" öffne
    Und ich die Bearbeitung einschalte
    Und ich im Hinweis auf "Prüfen" klicke
    Dann listet das Update-Review "Button" und "primär" jeweils mit Häkchen
    Wenn ich im Update-Review das Häkchen bei "Button" entferne
    Und ich im Update-Review auf "Ausgewählte übernehmen" klicke
    Dann hat die Variable "primär" in "App" den Wert "#ff0000"
    Und ist die Instanz von "Button" in "App" weiterhin blau gefüllt
    Und zeigt der Editor weiterhin einen Hinweis auf Updates aus „Basis-Bibliothek“
    Wenn ich den letzten Schritt mit ⌘Z zurücknehme
    Dann hat die Variable "primär" in "App" den Wert "#3366ff"

  @MOQLI-T250 @ui
  Szenario: Bibliotheks-Update auf später verschieben
    Angenommen eine veröffentlichte Bibliothek "Basis-Bibliothek"
    Und eine Datei "App" mit einer Instanz von "Button" aus der Bibliothek
    Und in der Bibliothek ist "Button" rot gefärbt und als v2 veröffentlicht
    Wenn ich die Datei "App" öffne
    Und ich die Bearbeitung einschalte
    Und ich im Hinweis auf "Später" klicke
    Und ich die Datei "App" öffne
    Dann zeigt der Editor keinen Hinweis auf Updates aus „Basis-Bibliothek“

  @MOQLI-T251 @ui
  Szenario: Nutzungsanalyse der Bibliothek zählt eine Abkopplung, auch in der Verwaltung
    Angenommen eine veröffentlichte Bibliothek "Basis-Bibliothek"
    Und eine Datei "App" mit einer Instanz von "Button" aus der Bibliothek
    Und eine weitere Instanz von "Button" aus der Bibliothek in "App"
    Und ich habe die Instanz von "Button" im Editor ausgewählt
    Wenn ich die Instanz mit ⌥⌘B ablöse
    Und ich die Datei "Basis-Bibliothek" öffne
    Und ich den Bereich „Bibliotheken“ öffne
    Und ich in „Bibliotheken“ den Reiter "Diese Datei veröffentlichen" wähle
    Dann zeigt die Analyse die Reiter "Komponenten (1), Stile (0), Variablen (0), Abkopplungen (1), Dateien (1)"
    Wenn ich die Startseite öffne
    Und ich in der Verwaltung den Bereich "Inhalte" und den Reiter "Bibliotheken" öffne
    Dann zeigt die Verwaltung für "Basis-Bibliothek" 1 Datei, 1 Instanz und 1 Abkopplung

  @MOQLI-T119 @ui
  Szenario: Abhängigkeitsgraph der Bibliotheken ansehen und eine Bibliothek öffnen
    Angenommen eine veröffentlichte Bibliothek "Basis-Bibliothek"
    Und eine Datei "App" mit einer Instanz von "Button" aus der Bibliothek
    Wenn ich die Startseite öffne
    Und ich in der Seitenleiste „Bibliotheken“ wähle
    Dann zeigt der Abhängigkeitsgraph den Knoten "Basis-Bibliothek" als Bibliothek v1
    Wenn ich im Abhängigkeitsgraphen den Knoten "Basis-Bibliothek" öffne
    Dann ist die Datei "Basis-Bibliothek" im Editor geöffnet

  @MOQLI-T120 @ui
  Szenario: Projekt-Release anlegen
    Angenommen eine leere Datei "App"
    Wenn ich die Projektansicht öffne
    Und ich im Projekt über „Mehr“ den Eintrag "Releases" wähle
    Und ich auf "Release anlegen" klicke
    Und ich als Name des Release "2026.4" eingebe
    Und ich auf "Anlegen" klicke
    Dann erscheint die Meldung "Release „2026.4“ angelegt"
    Und zeigt das Release "2026.4" die Spalten "Datei, Im Release, Heute"

  @MOQLI-T121 @ui
  Szenario: Designset-Abdeckung des Projekts anzeigen
    Angenommen eine Datei mit der Komponente "Knopf" und einer Instanz davon
    Wenn ich die Projektansicht öffne
    Und ich im Projekt über „Mehr“ den Eintrag "Designset-Abdeckung" wähle
    Dann öffnet sich der Dialog „Designset-Abdeckung“ mit dem Projektnamen im Titel
    Und hat die Abdeckungstabelle die Spalten "Datei, Gesamt, Komponenten, Farben, Typografie"
    Und steht für die Datei "Komponenten" ein Prozentwert unter „Gesamt“
