# language: de
@bereich:leistung
Funktionalität: Große Dateien seitenweise – Agenten-Werkzeuge ohne das ganze Dokument
  Als Agentin möchte ich auch in sehr großen Dateien Bildschirme bauen, Code erzeugen, Daten und Übersetzungen
  einsetzen und den Rohdump lesen, ohne dass der Server dafür jedes Mal die ganze Datei in den Speicher holt. Der Server
  rechnet dafür auf dem Seitenpaket der betroffenen Seite samt Komponentenkatalog; das Ergebnis ist dasselbe wie über
  die ganze Datei. Die Testdatei ist klein und wird über den Schalter je Datei seitenweise bearbeitet.
  Testdatei: „Bausteine“ (Komponenten „Knopf“ und „Unbenutzt“), „Bildschirm“ (Rahmen „Start“ mit Instanz von „Knopf“),
  „Archiv“ (Frame „Alt“).

  @MOQLI-T358 @api
  Szenario: Agent baut einen Bildschirm mit einer Komponente von einer anderen Seite
    Angenommen eine Datei mit den Seiten "Bausteine", "Bildschirm" und "Archiv", in der "Bildschirm" eine Instanz von "Knopf" zeigt
    Und die Datei wird seitenweise bearbeitet
    Wenn ein Agent auf der Seite "Archiv" einen Rahmen "Neu" mit dem Text "Hallo" und einer Instanz von "Knopf" anlegt
    Dann zeigt die Instanz im Rahmen "Neu" auf die Komponente "Knopf" der Seite "Bausteine"
    Und liegt der Text "Hallo" im Rahmen "Neu" auf der Seite "Archiv"
    Und meldet der Agent für die Komponente "Gibt es nicht" einen Fehler, ohne etwas zu ändern

  @MOQLI-T359 @api
  Szenario: Code und Dev Mode eines Bildschirms in einer seitenweise bearbeiteten Datei
    Angenommen eine Datei mit den Seiten "Bausteine", "Bildschirm" und "Archiv", in der "Bildschirm" eine Instanz von "Knopf" zeigt
    Und die Datei wird seitenweise bearbeitet
    Und der Rahmen "Start" führt beim Klick zum Rahmen "Alt"
    Wenn ich für den Rahmen "Start" React-Code erzeuge
    Dann enthält der Code die Komponente "Knopf"
    Und nennt die Dev-Mode-Ansicht des Rahmens "Start" die Interaktion zum Rahmen "Alt"
    Und nennt der Prototyp der Seite "Bildschirm" das Ziel "Alt"

  @MOQLI-T360 @api
  Szenario: Daten und Übersetzungen in einer seitenweise bearbeiteten Datei einsetzen
    Angenommen eine Datei mit den Seiten "Bausteine", "Bildschirm" und "Archiv", in der "Bildschirm" eine Instanz von "Knopf" zeigt
    Und die Datei wird seitenweise bearbeitet
    Und im Rahmen "Alt" steht ein Text "Name"
    Wenn ich eine Datenquelle "Personen" mit "Ada" und "Grace" anlege und den Text "Name" an das Feld "name" des zweiten Datensatzes binde
    Dann steht im Text "Name" "Grace"
    Und nennt die Datenquelle "Personen" 1 gebundene Ebene ohne Bindungsprobleme
    Wenn ich die Sprachen "de" und "en" anlege, dem Rahmen "Alt" Schlüssel gebe und die englische Übersetzung "Name EN" übernehme
    Dann ist für Englisch 1 Schlüssel übersetzt

  @MOQLI-T361 @api
  Szenario: Rohdump der ganzen Datei in kleinen Abschnitten ist vollständig
    Angenommen eine Datei mit den Seiten "Bausteine", "Bildschirm" und "Archiv", in der "Bildschirm" eine Instanz von "Knopf" zeigt
    Und die Datei wird seitenweise bearbeitet
    Wenn ich den Rohdump der ganzen Datei in Abschnitten zu 2 Ebenen lese
    Dann enthält der Rohdump jede Ebene der Datei genau einmal
    Und enthält der Rohdump der Seite "Bildschirm" die Ebenen "Start" und "Knopf"
