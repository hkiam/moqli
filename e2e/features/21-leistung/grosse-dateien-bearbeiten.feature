# language: de
@bereich:leistung
Funktionalität: Bearbeiten großer Dateien bewusst starten
  Als Designerin möchte ich große Dateien mit ungespeicherten Live-Änderungen ansehen können, ohne dass der Browser
  sofort den ganzen Live-Stand zum Bearbeiten lädt. Ab 20 000 Ebenen startet das Bearbeiten deshalb nicht mehr von
  selbst; ein Hinweis erklärt das und bietet „Bearbeiten starten“ an. Kleine Dateien verhalten sich wie bisher.

  @MOQLI-T315 @ui
  Szenario: Große Datei mit Live-Änderungen startet das Bearbeiten nicht von selbst
    Angenommen eine große Datei mit 820 Frames zu je 24 Ebenen als gespeicherte Version
    Und die große Datei hat ungespeicherte Live-Änderungen
    Wenn ich die große Datei im Editor öffne, ohne das Bearbeiten zu starten
    Dann zeigt der Editor den Hinweis „Große Datei“ mit dem Knopf „Bearbeiten starten“
    Und ist das Bearbeiten nicht gestartet
    Wenn ich im Hinweis auf „Bearbeiten starten“ klicke
    Dann ist das Bearbeiten gestartet

  @MOQLI-T316 @ui
  Szenario: In einer großen Datei eine Ebene umbenennen und rückgängig machen
    Angenommen eine große Datei mit 820 Frames zu je 24 Ebenen als gespeicherte Version
    Und die große Datei hat ungespeicherte Live-Änderungen
    Wenn ich die große Datei im Editor öffne, ohne das Bearbeiten zu starten
    Und ich im Hinweis auf „Bearbeiten starten“ klicke
    Dann ist das Bearbeiten gestartet
    Wenn ich in der Ebenenliste doppelt auf den Namen "Screen 2" klicke
    Und ich im Namensfeld der Ebene "Startseite" eingebe und mit ↩ bestätige
    Dann gibt es im Dokument 1 Ebenen mit dem Namen "Startseite"
    Wenn ich die Änderung mit Rückgängig zurücknehme
    Dann gibt es im Dokument keine Ebene "Startseite"
    Und gibt es im Dokument 1 Ebenen mit dem Namen "Screen 2"

  @MOQLI-T317 @ui
  Szenario: Kleine Datei mit Live-Änderungen startet das Bearbeiten weiterhin von selbst
    Angenommen eine große Datei mit 4 Frames zu je 2 Ebenen
    Und die große Datei hat ungespeicherte Live-Änderungen
    Wenn ich die große Datei im Editor öffne, ohne das Bearbeiten zu starten
    Dann ist das Bearbeiten gestartet
    Und zeigt der Editor keinen Hinweis „Große Datei“

  @MOQLI-T318 @ui
  Szenario: Nach dem Beenden zeigt eine große Datei wieder die gespeicherte Version
    Angenommen eine große Datei mit 820 Frames zu je 24 Ebenen als gespeicherte Version
    Und die große Datei hat ungespeicherte Live-Änderungen
    Wenn ich die große Datei im Editor öffne, ohne das Bearbeiten zu starten
    Und ich im Hinweis auf „Bearbeiten starten“ klicke
    Dann ist das Bearbeiten gestartet
    Wenn ich in der Ebenenliste doppelt auf den Namen "Screen 2" klicke
    Und ich im Namensfeld der Ebene "Startseite" eingebe und mit ↩ bestätige
    Dann gibt es im Dokument 1 Ebenen mit dem Namen "Startseite"
    Wenn ich das Bearbeiten der großen Datei beende
    Dann zeigt der Editor den Hinweis „Große Datei“ mit dem Knopf „Bearbeiten starten“
    Und zeigt die Ebenenliste der gespeicherten Version "Screen 2" statt "Startseite"
