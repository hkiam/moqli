# language: de
@bereich:leistung
Funktionalität: Große Dateien seitenweise – Rückgängig nach Neustart, Branches und Prototyp-Ziele ohne das ganze Dokument
  Als Designerin möchte ich auch in sehr großen Dateien „Ersetzen auf allen Seiten“ zurücknehmen können, nachdem der
  Server neu gestartet wurde, einen Branch anlegen, ohne dass der Server die ganze Datei lädt, und in der Detailansicht
  sehen, wohin eine Interaktion auf eine andere Seite führt. Die Testdatei ist klein und wird über den Schalter je Datei
  seitenweise bearbeitet.
  Testdatei: „Bausteine“ (Komponenten „Knopf“ und „Unbenutzt“), „Bildschirm“ (Rahmen „Start“ mit Instanz von „Knopf“),
  „Archiv“ (Frame „Alt“).

  @MOQLI-T365 @api
  Szenario: „Ersetzen auf allen Seiten“ nach einem Neustart des Servers zurücknehmen
    Angenommen eine Datei mit den Seiten "Bausteine", "Bildschirm" und "Archiv", in der "Bildschirm" eine Instanz von "Knopf" zeigt
    Und die Datei wird seitenweise bearbeitet
    Und im Rahmen "Alt" stehen die Texte "Antrag stellen" und "Antrag prüfen"
    Wenn ich auf allen Seiten "Antrag" durch "Vorgang" ersetze
    Dann gibt es im Dokument die Texte "Vorgang stellen" und "Vorgang prüfen"
    Wenn der Server den Live-Stand der Datei aus dem Speicher verwirft wie bei einem Neustart
    Und ich das Ersetzen rückgängig mache
    Dann gibt es im Dokument die Texte "Antrag stellen" und "Antrag prüfen"
    Und lässt sich das Ersetzen kein zweites Mal rückgängig machen

  @MOQLI-T367 @api
  Szenario: Branch einer seitenweise bearbeiteten Datei anlegen und vergleichen
    Angenommen eine Datei mit den Seiten "Bausteine", "Bildschirm" und "Archiv", in der "Bildschirm" eine Instanz von "Knopf" zeigt
    Und die Datei wird seitenweise bearbeitet
    Wenn ein Agent auf der Seite "Archiv" einen Rahmen "Neu" mit dem Text "Hallo" und einer Instanz von "Knopf" anlegt
    Und ich von der Datei einen Branch "Seitenweise" anlege
    Dann enthält der Branch die Rahmen "Neu", "Start" und "Alt" auf ihren Seiten
    Und zeigt der Vergleich des Branches keine Änderungen und keine Konflikte
    Wenn ich im Branch den Rahmen "Alt" in "Alt (Branch)" umbenenne
    Dann nennt der Vergleich des Branches die geänderte Ebene "Alt (Branch)"

  @MOQLI-T368 @api
  Szenario: Detailansicht nennt das Ziel einer Interaktion auf einer anderen Seite
    Angenommen eine Datei mit den Seiten "Bausteine", "Bildschirm" und "Archiv", in der "Bildschirm" eine Instanz von "Knopf" zeigt
    Und die Datei wird seitenweise bearbeitet
    Und der Rahmen "Start" führt beim Klick zum Rahmen "Alt"
    Dann nennt die Detailansicht des Rahmens "Start" das Ziel "Alt" auf der anderen Seite
