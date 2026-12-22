# language: de
@bereich:zusammenarbeit
Funktionalität: Große Dateien seitenweise gemeinsam bearbeiten
  Als Designerin möchte ich in sehr großen Dateien mit anderen gleichzeitig arbeiten, ohne dass jeder Browser die
  ganze Datei laden muss. Der Live-Stand besteht dann aus einem Kopf und einem Stand je Seite; geöffnet wird nur die
  Seite, an der ich arbeite. Ebenen wandern über „Auf Seite verschieben“ zwischen Seiten, Instanzen folgen ihren
  Komponenten auch auf Seiten, die gerade niemand offen hat, und Rückgängig gilt je Seite.

  Grundlage:
    Angenommen ich bin als Administration angemeldet

  @MOQLI-T321 @ui
  Szenario: Zwei Personen arbeiten gleichzeitig auf verschiedenen Seiten
    Angenommen eine Datei mit den Frames "Start"
    Und die Datei hat eine zweite Seite "Details" mit dem Frame "Info"
    Und die Datei wird seitenweise bearbeitet
    Und es gibt eine Person "ida-{lauf}@moqli.test" mit der Rolle "member"
    Und die Datei ist für "ida-{lauf}@moqli.test" zum Bearbeiten freigegeben
    Und ich öffne die Datei im Editor
    Und "ida-{lauf}@moqli.test" bearbeitet die Datei in einem zweiten Fenster
    Dann hält der Server die Datei seitenweise und ohne Gesamtsicht
    Wenn ich zur Seite "Details" wechsle
    Und im zweiten Fenster mit R ein Rechteck im Frame "Start" gezeichnet wird
    Und ich in der Ebenenliste doppelt auf den Namen "Info" klicke
    Und ich im Namensfeld der Ebene "Info neu" eingebe und mit ↩ bestätige
    Dann gibt es im Dokument 1 Ebenen mit dem Namen "Info neu"
    Und liegt im Frame "Start" im Dokument ein Rechteck
    Wenn ich zur Seite "Seite 1" wechsle
    Dann erscheint ohne Neuladen ein Rechteck im Frame "Start" in meiner Ebenenliste

  @MOQLI-T387 @ui
  Szenario: Schneller Seitenwechsel, während die Seite zum Bearbeiten lädt – fremde Änderungen kommen weiter an
    Angenommen eine Datei mit den Frames "Start"
    Und die Datei hat eine zweite Seite "Details" mit dem Frame "Info"
    Und die Datei wird seitenweise bearbeitet
    Und es gibt eine Person "ida-{lauf}@moqli.test" mit der Rolle "member"
    Und die Datei ist für "ida-{lauf}@moqli.test" zum Bearbeiten freigegeben
    Und bei mir werden verlassene Seiten sofort freigegeben
    Und ich öffne die Datei im Editor
    Und "ida-{lauf}@moqli.test" bearbeitet die Datei in einem zweiten Fenster
    Wenn ich die Ebene "Start" in der Ebenenliste auswähle
    Und ich zur Seite "Details" wechsle
    Und im zweiten Fenster mit R ein Rechteck im Frame "Start" gezeichnet wird
    Und ich zur Seite "Seite 1" wechsle
    Dann erscheint ohne Neuladen ein Rechteck im Frame "Start" in meiner Ebenenliste

  @MOQLI-T322 @ui
  Szenario: Ebene auf eine andere Seite verschieben und rückgängig machen
    Angenommen eine Datei mit den Frames "Start, Karte"
    Und die Datei hat eine zweite Seite "Details" mit dem Frame "Info"
    Und die Datei wird seitenweise bearbeitet
    Und ich öffne die Datei im Editor
    Wenn ich mit der rechten Maustaste auf die Ebene "Karte" in der Ebenenliste klicke
    Und ich im Kontextmenü "Auf Seite verschieben" › "Details" wähle
    Dann liegt die Ebene "Karte" im Dokument auf der Seite "Details"
    Und erscheint die Meldung "Ebene auf „Details“ verschoben."
    Wenn ich die Änderung mit Rückgängig zurücknehme
    Dann liegt die Ebene "Karte" im Dokument auf der Seite "Seite 1"

  @MOQLI-T323 @ui
  Szenario: Komponente ändern – die Instanz auf einer anderen Seite folgt
    Angenommen eine Datei mit der Komponente "Knopf"
    Und die Seite "Bildschirme" enthält eine Instanz von "Knopf"
    Und die Datei wird seitenweise bearbeitet
    Und ich öffne die Datei im Editor
    Wenn ich die Ebene "Knopf" in der Ebenenliste auswähle
    Und ich auf der Zeichenfläche die Tasten "5" drücke
    Dann hat die Ebene "Knopf" im Dokument die Deckkraft 50 %
    Und hat die Instanz von "Knopf" auf der Seite "Bildschirme" im Dokument die Deckkraft 50 %

  @MOQLI-T324 @ui
  Szenario: Rückgängig je Seite: jede Seite nimmt ihre eigenen Schritte zurück
    Angenommen eine Datei mit den Frames "Start"
    Und die Datei hat eine zweite Seite "Details" mit dem Frame "Info"
    Und die Datei wird seitenweise bearbeitet
    Und ich öffne die Datei im Editor
    Wenn ich in der Ebenenliste doppelt auf den Namen "Start" klicke
    Und ich im Namensfeld der Ebene "Start neu" eingebe und mit ↩ bestätige
    Und ich zur Seite "Details" wechsle
    Und ich in der Ebenenliste doppelt auf den Namen "Info" klicke
    Und ich im Namensfeld der Ebene "Info neu" eingebe und mit ↩ bestätige
    Dann gibt es im Dokument 1 Ebenen mit dem Namen "Info neu"
    Wenn ich die Änderung mit Rückgängig zurücknehme
    Dann gibt es im Dokument 1 Ebenen mit dem Namen "Info"
    Und gibt es im Dokument 1 Ebenen mit dem Namen "Start neu"
    Wenn ich die Änderung mit Rückgängig zurücknehme
    Dann gibt es im Dokument 1 Ebenen mit dem Namen "Start"
    Und gibt es im Dokument keine Ebene "Start neu"

  @MOQLI-T325 @ui
  Szenario: Nach einem Neustart des Servers ist der Live-Stand vollständig da
    Angenommen eine Datei mit den Frames "Start"
    Und die Datei hat eine zweite Seite "Details" mit dem Frame "Info"
    Und die Datei wird seitenweise bearbeitet
    Und ich öffne die Datei im Editor
    Wenn ich in der Ebenenliste doppelt auf den Namen "Start" klicke
    Und ich im Namensfeld der Ebene "Vor dem Neustart" eingebe und mit ↩ bestätige
    Dann gibt es im Dokument 1 Ebenen mit dem Namen "Vor dem Neustart"
    Wenn der Server den Live-Stand der Datei aus dem Speicher verwirft wie bei einem Neustart
    Und ich die Datei neu lade
    Dann zeigt die Ebenenliste die Ebene "Vor dem Neustart"
    Und gibt es im Dokument 1 Ebenen mit dem Namen "Vor dem Neustart"
