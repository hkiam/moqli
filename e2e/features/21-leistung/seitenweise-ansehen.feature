# language: de
@bereich:leistung
Funktionalität: Große Dateien seitenweise ansehen
  Als Designerin möchte ich auch sehr große Dateien zügig ansehen. Dafür lädt der Browser nur die gerade gezeigte Seite
  samt der Komponenten, die sie braucht, und weitere Seiten erst, wenn ich sie öffne. Bilder erscheinen, sobald sie da
  sind. Kleine Dateien lassen sich mit „?partial=1“ in der Adresse genauso öffnen (zum Prüfen).

  @MOQLI-T307 @ui @smoke
  Szenario: Seitenweise öffnen zeichnet eine Instanz, deren Hauptkomponente auf einer anderen Seite liegt
    Angenommen eine Datei mit den Seiten "Bausteine", "Bildschirm" und "Archiv", in der "Bildschirm" eine Instanz von "Knopf" zeigt
    Und der Stand ist als Version "Seitenweise" gespeichert
    Wenn ich die Datei seitenweise auf der Seite "Bildschirm" öffne
    Dann hat der Browser nur das Seitenpaket der Seite "Bildschirm" geladen und nicht das ganze Dokument
    Und zeigt die Fläche die Instanz von "Knopf" in ihrer Farbe
    Und sehe ich den Hinweis, dass die Datei seitenweise geladen ist

  @MOQLI-T308 @ui
  Szenario: Seitenwechsel lädt die neue Seite nach, zurück zur ersten Seite ohne neue Anfrage
    Angenommen eine Datei mit den Seiten "Bausteine", "Bildschirm" und "Archiv", in der "Bildschirm" eine Instanz von "Knopf" zeigt
    Und der Stand ist als Version "Seitenweise" gespeichert
    Wenn ich die Datei seitenweise auf der Seite "Bildschirm" öffne
    Und ich in der Seitenliste die Seite "Archiv" öffne
    Dann lädt der Browser das Seitenpaket der Seite "Archiv" nach
    Und zeigt das Ebenenpanel die Ebene "Alt"
    Wenn ich in der Seitenliste die Seite "Bildschirm" öffne
    Dann zeigt das Ebenenpanel die Ebene "Start"
    Und wurde das Seitenpaket der Seite "Bildschirm" nur einmal geladen

  @MOQLI-T309 @ui
  Szenario: Player springt auf einen Bildschirm einer Seite, die noch nicht geladen war
    Angenommen eine Datei mit dem Bildschirm "Start" auf der Seite "Ablauf" und dem Bildschirm "Ziel" auf der Seite "Weiteres"
    Und im Bildschirm "Start" führt die Schaltfläche "Weiter" bei Klick zu "Ziel"
    Und der Stand ist als Version "Seitenweise" gespeichert
    Wenn ich die Datei seitenweise ab dem Bildschirm "Start" präsentiere
    Und ich im seitenweise geladenen Player auf "Weiter" klicke
    Dann zeigt der Player den Bildschirm "Ziel" der anderen Seite

  @MOQLI-T310 @ui
  Szenario: Größere Datei: Seiten wechseln, Instanzen auf allen Seiten richtig gezeichnet
    Angenommen eine Datei mit 3 Seiten zu je 30 Bildschirmen mit je 12 Ebenen und Instanzen einer Komponente von einer eigenen Seite
    Und der Stand ist als Version "Groß" gespeichert
    Wenn ich die Datei seitenweise auf der Seite "Teil 1" öffne
    Dann zeigt die Fläche die Instanz von "Kachel" in ihrer Farbe
    Wenn ich in der Seitenliste die Seite "Teil 3" öffne
    Dann lädt der Browser das Seitenpaket der Seite "Teil 3" nach
    Und zeigt das Ebenenpanel die Ebene "T3 Bildschirm 30"
    Und zeigt die Fläche die Instanz von "Kachel" in ihrer Farbe
    Und zeigt die Browser-Konsole beim seitenweisen Laden keine Fehler

  @MOQLI-T311 @ui
  Szenario: Älterer Server ohne Seitenpakete: die Datei öffnet trotzdem
    Angenommen eine Datei mit den Seiten "Bausteine", "Bildschirm" und "Archiv", in der "Bildschirm" eine Instanz von "Knopf" zeigt
    Und der Stand ist als Version "Seitenweise" gespeichert
    Und der Server kennt keine Seitenpakete
    Wenn ich die Datei seitenweise auf der Seite "Bildschirm" öffne
    Dann zeigt die Fläche die Instanz von "Knopf" in ihrer Farbe
    Und sehe ich den Hinweis, dass die Datei seitenweise geladen ist

  @MOQLI-T312 @ui
  Szenario: Ladefehler zeigt eine verständliche Meldung statt einer weißen Seite
    Angenommen eine Datei mit den Seiten "Bausteine", "Bildschirm" und "Archiv", in der "Bildschirm" eine Instanz von "Knopf" zeigt
    Und der Stand ist als Version "Seitenweise" gespeichert
    Und die Verbindung bricht beim Laden der Seite ab
    Wenn ich die Datei seitenweise auf der Seite "Bildschirm" öffnen will
    Dann erscheint die Meldung "Keine Verbindung zum Server. Bitte Netzwerk prüfen und neu laden."
    Und sehe ich die Schaltfläche „Zur Übersicht“

  @MOQLI-T313 @ui
  Szenario: Bearbeiten in einer seitenweise geladenen Datei und zurück zum seitenweisen Ansehen
    Angenommen eine Datei mit den Seiten "Bausteine", "Bildschirm" und "Archiv", in der "Bildschirm" eine Instanz von "Knopf" zeigt
    Und der Stand ist als Version "Seitenweise" gespeichert
    Wenn ich die Datei seitenweise auf der Seite "Bildschirm" öffne
    Und ich das Bearbeiten in der seitenweise geladenen Datei einschalte
    Und ich in der Seitenliste die Seite "Archiv" öffne
    Dann zeigt das Ebenenpanel die Ebene "Alt"
    Und wurde das Seitenpaket der Seite "Archiv" nicht geladen
    Wenn ich das Bearbeiten beende
    Und ich in der Seitenliste die Seite "Bausteine" öffne
    Dann lädt der Browser das Seitenpaket der Seite "Bausteine" nach
    Und sehe ich den Hinweis, dass die Datei seitenweise geladen ist

  @MOQLI-T314 @ui @leistung
  Szenario: Datei mit mehr als 20.000 Ebenen öffnet automatisch seitenweise
    Angenommen eine Datei mit 2 Seiten zu je 400 Bildschirmen mit je 25 Ebenen und Instanzen einer Komponente von einer eigenen Seite
    Und der Stand ist als Version "Sehr groß" gespeichert
    Wenn ich die Datei ohne Zusatz auf der Seite "Teil 2" öffne
    Dann hat der Browser nur das Seitenpaket der Seite "Teil 2" geladen und nicht das ganze Dokument
    Und zeigt das Ebenenpanel die Ebene "T2 Bildschirm 1"
    Und sehe ich den Hinweis, dass die Datei seitenweise geladen ist
