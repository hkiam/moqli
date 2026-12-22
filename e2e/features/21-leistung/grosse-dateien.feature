# language: de
@bereich:leistung @leistung
Funktionalität: Leistung bei großen Dateien und vielen Personen
  Als Designerin möchte ich auch in großen Dateien (tausende Ebenen) ohne Wartezeiten arbeiten. Die Tests bauen
  synthetische Dateien über die Agenten-Schnittstelle auf und messen mit großzügigen Grenzwerten, damit grobe
  Rückschritte auffallen; die echten Großdateien (z. B. Fluent 2 Web) und das Gefühl beim Zoomen prüft ein Mensch.

  @MOQLI-T211 @smoke @ui
  Szenario: Große Datei öffnen ist nach wenigen Sekunden bedienbar
    Angenommen eine große Datei mit 400 Frames zu je 24 Ebenen
    Wenn ich die große Datei im Editor öffne und die Zeit bis zur Bedienbarkeit messe
    Dann ist die Datei nach höchstens 15 Sekunden bedienbar
    Wenn ich im Ebenenpanel "Screen 7" anklicke und die Reaktionszeit messe
    Dann reagiert der Editor darauf innerhalb von 1000 ms
    Und zeigt die Browser-Konsole keine Fehler

  @MOQLI-T213 @ui
  Szenario: Ebenenpanel bei großen Rahmen: Aufklappen, Scrollen und „Ebenen suchen …“ reagieren zügig
    Angenommen eine große Datei mit 400 Frames zu je 24 Ebenen
    Und ich die große Datei im gemeinsamen Bearbeiten öffne
    Wenn ich im Ebenenpanel "Screen 3" aufklappe und die Zeit bis zur letzten Unterebene messe
    Dann reagiert der Editor darauf innerhalb von 1000 ms
    Wenn ich im Ebenenpanel bis ans Ende scrolle
    Dann reagiert der Editor darauf innerhalb von 1000 ms
    Wenn ich im Ebenenpanel nach "Element 350.24" suche und die Zeit bis zum Treffer messe
    Dann reagiert der Editor darauf innerhalb von 2000 ms

  @MOQLI-T214 @ui
  Szenario: Viele Ebenen auswählen und gemeinsam verschieben ohne Hänger
    Angenommen eine große Datei mit 400 Frames zu je 24 Ebenen
    Und ich die große Datei im gemeinsamen Bearbeiten öffne
    Wenn ich mit dem Tastenkürzel alles auswähle
    Dann reagiert der Editor darauf innerhalb von 2000 ms
    Wenn ich die Auswahl mit ⇧→ um 10 Pixel nach rechts verschiebe
    Dann reagiert der Editor darauf innerhalb von 5000 ms
    Und sind der erste und der letzte Frame um 10 Pixel nach rechts gewandert

  @MOQLI-T215 @ui
  Szenario: Große Änderung rückgängig machen: alle Frames löschen und wiederherstellen
    Angenommen eine große Datei mit 400 Frames zu je 24 Ebenen
    Und ich die große Datei im gemeinsamen Bearbeiten öffne
    Wenn ich mit dem Tastenkürzel alles auswähle
    Und ich die Auswahl lösche
    Dann reagiert der Editor darauf innerhalb von 5000 ms
    Wenn ich das Löschen mit Rückgängig zurücknehme
    Dann reagiert der Editor darauf innerhalb von 5000 ms
    Und liegen wieder alle Frames mit ihren Ebenen auf der Seite

  @MOQLI-T216 @ui
  Szenario: Wechsel in den Prüfmodus auf einer großen Seite dauert unter einer Sekunde
    Angenommen eine große Datei mit 400 Frames zu je 24 Ebenen
    Und ich die große Datei im gemeinsamen Bearbeiten öffne
    Wenn ich mit ⌥3 in den Arbeitsmodus „Prüfen“ wechsle
    Dann reagiert der Editor darauf innerhalb von 1000 ms
    Wenn ich mit ⌥1 in den Arbeitsmodus „Entwerfen“ zurückwechsle
    Dann reagiert der Editor darauf innerhalb von 1000 ms

  @MOQLI-T218 @ui
  Szenario: Zwei Personen bearbeiten dieselbe große Datei: Änderungen erscheinen zügig bei allen
    Angenommen eine große Datei mit 400 Frames zu je 24 Ebenen
    Und ich die große Datei im gemeinsamen Bearbeiten öffne
    Wenn eine zweite Person dieselbe große Datei gemeinsam bearbeitet
    Und die zweite Person den Frame "Screen 2" im Ebenenpanel in "Startseite" umbenennt
    Dann sehe ich "Startseite" im eigenen Ebenenpanel nach höchstens 5 Sekunden

  @MOQLI-T219 @ui
  Szenario: „Zur Hauptkomponente“ in einer Datei mit vielen Komponenten springt ohne Wartezeit
    Angenommen eine Datei mit 1000 Komponenten und je einer Instanz
    Und ich die Datei im gemeinsamen Bearbeiten öffne
    Und ich die Instanz von "Baustein 977" im Ebenenpanel auswähle
    Wenn ich über die Befehlspalette „Zur Hauptkomponente“ springe und die Zeit messe
    Dann reagiert der Editor darauf innerhalb von 2000 ms
