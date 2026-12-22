# language: de
@bereich:leistung
Funktionalität: Große Dateien seitenweise laden (Seiten-API)
  Als Designerin möchte ich auch sehr große Dateien öffnen können. Dafür lädt der Browser nur den Dateikopf und die
  gerade gezeigte Seite samt der Komponenten, die sie braucht („Seitenpaket“), statt des ganzen Dokuments.

  @MOQLI-T306 @api
  Szenario: Seitenpaket laden: Seite mit Hauptkomponente, ohne fremde Seiten, mit ETag
    Angenommen eine Datei mit den Seiten "Bausteine", "Bildschirm" und "Archiv", in der "Bildschirm" eine Instanz von "Knopf" zeigt
    Und der Stand ist als Version "Seitenpaket" gespeichert
    Wenn ich das Seitenpaket der Seite "Bildschirm" lade
    Dann enthält das Seitenpaket die Ebenen "Start" und "Knopf"
    Und enthält das Seitenpaket keine Ebene der Seite "Archiv"
    Und nennt das Seitenpaket alle Seiten der Datei mit ihrer Ebenenzahl
    Wenn ich dasselbe Seitenpaket mit seinem ETag erneut anfrage
    Dann meldet der Server, dass sich das Seitenpaket nicht geändert hat
