# language: de
@bereich:zusammenarbeit
Funktionalität: Umstellung auf das kompakte Knotenformat
  Als Designerin möchte ich, dass große Dateien nach einem Update des Servers in einem sparsameren Format gehalten
  werden, ohne dass ich etwas tun muss oder Änderungen verliere. Bestehende seitenweise Live-Stände stellt der Server
  beim nächsten Laden um (ADR 0007, Strang Z). Ein Tab, der während der Umstellung offen ist, sendet seine Änderungen
  nach und arbeitet mit dem neuen Stand weiter; ein Tab mit einem älteren Stand des Editors bekommt eine verständliche
  Meldung statt einer stummen Sperre.

  Grundlage:
    Angenommen ich bin als Administration angemeldet
    Und eine Datei mit den Frames "Start"
    Und die Datei hat eine zweite Seite "Details" mit dem Frame "Info"
    Und die Datei wird seitenweise bearbeitet

  @MOQLI-T377 @ui
  Szenario: Eine Datei im alten Format wird beim Öffnen umgestellt und bleibt bearbeitbar
    Angenommen der Live-Stand der Datei liegt noch im anderen Knotenformat vor
    Und im Live-Stand wurde die Ebene "Start" in "Vorher" umbenannt
    Wenn der Server den Live-Stand der Datei aus dem Speicher verwirft wie bei einem Neustart
    Und ich öffne die Datei im Editor
    Dann liegt der Live-Stand der Datei im Knotenformat des Servers vor
    Und zeigt die Ebenenliste die Ebene "Vorher"
    Wenn ich in der Ebenenliste doppelt auf den Namen "Vorher" klicke
    Und ich im Namensfeld der Ebene "Nachher" eingebe und mit ↩ bestätige
    Dann gibt es im Dokument 1 Ebenen mit dem Namen "Nachher"
    Wenn ich zur Seite "Details" wechsle
    Und ich in der Ebenenliste doppelt auf den Namen "Info" klicke
    Und ich im Namensfeld der Ebene "Info neu" eingebe und mit ↩ bestätige
    Dann gibt es im Dokument 1 Ebenen mit dem Namen "Info neu"

  @MOQLI-T378 @ui
  Szenario: Ein offener Tab behält seine noch nicht gesendete Änderung, wenn die Datei umgestellt wird
    Angenommen ich öffne die Datei im Editor
    Und meine Änderungen erreichen den Server vorerst nicht
    Wenn ich in der Ebenenliste doppelt auf den Namen "Start" klicke
    Und ich im Namensfeld der Ebene "Während der Umstellung" eingebe und mit ↩ bestätige
    Und der Server den Live-Stand der Datei auf das andere Knotenformat umstellt
    Und meine Änderungen den Server wieder erreichen
    Dann erscheint die Meldung "Die Datei wurde auf ein neues Speicherformat umgestellt – Bearbeiten wurde neu gestartet, deine Änderungen sind gespeichert."
    Und gibt es im Dokument 1 Ebenen mit dem Namen "Während der Umstellung"
    Und zeigt die Ebenenliste die Ebene "Während der Umstellung"
    Wenn ich in der Ebenenliste doppelt auf den Namen "Während der Umstellung" klicke
    Und ich im Namensfeld der Ebene "Danach" eingebe und mit ↩ bestätige
    Dann gibt es im Dokument 1 Ebenen mit dem Namen "Danach"

  @MOQLI-T379 @ui
  Szenario: Ein Tab mit einem älteren Stand des Editors bekommt die Bitte, neu zu laden
    Angenommen der Live-Stand der Datei liegt im kompakten Knotenformat vor
    Und mein Browser meldet keine Formatkennung wie ein älterer Stand des Editors
    Wenn ich die Datei im Editor zu öffnen versuche
    Dann erscheint die Meldung "Diese Datei wurde auf ein neues Speicherformat umgestellt – bitte die Seite neu laden."
    Und gibt es im Dokument 1 Ebenen mit dem Namen "Start"
