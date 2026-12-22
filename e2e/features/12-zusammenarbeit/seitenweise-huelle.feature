# language: de
@bereich:zusammenarbeit
Funktionalität: Seitenweise bearbeiten – Komponenten anderer Seiten ohne deren Seite im Browser
  Als Designerin möchte ich in großen Dateien Instanzen von Komponenten anderer Seiten (z. B. einer Bibliotheksseite
  mit zehntausenden Ebenen) sehen, einfügen und ändern, ohne dass mein Browser diese Seiten ganz laden muss. Der
  Browser hält von dort nur die gebrauchten Komponenten als „Hülle“ zum Ansehen; Änderungen an deren Feldern setzt der
  Server direkt (seit Strang U, siehe seitenweise-huelle-felder.feature), nur zum Umhängen oder Anordnen lädt der
  Browser ihre Seite nach, und Rückgängig nimmt die Änderung wie gewohnt zurück.
  Testdatei: „Bibliothek“ (Komponenten „Knopf“ und „Unbenutzt“), „Bildschirm“ und „Archiv“ (je eine Instanz von „Knopf“).

  Grundlage:
    Angenommen ich bin als Administration angemeldet
    Und eine seitenweise bearbeitete Datei mit der Komponente "Knopf" auf der Seite "Bibliothek" und Instanzen auf "Bildschirm" und "Archiv"

  @MOQLI-T354 @ui
  Szenario: Instanz-Änderung in die Hauptkomponente einer nicht geladenen Seite übertragen – Instanzen auf anderen Seiten folgen
    Wenn ich die Datei mit ausgewählter Instanz von "Knopf" auf der Seite "Bildschirm" bearbeite
    Dann nennt der Instanz-Abschnitt die Hauptkomponente "Knopf"
    Und hat mein Browser die Seite "Bibliothek" nicht zum Bearbeiten geladen
    Wenn ich die Füllung im Inspektor auf "FF0000" setze
    Und ich im Instanz-Abschnitt auf "Übertragen" klicke
    Dann erscheint die Meldung "1 Änderung in die Hauptkomponente übertragen. ⌘Z macht es rückgängig."
    Und hat mein Browser die Seite "Bibliothek" nicht zum Bearbeiten geladen
    Und ist die Hauptkomponente "Knopf" im Dokument "#ff0000" gefüllt
    Und ist die Instanz von "Knopf" auf der Seite "Archiv" im Dokument "#ff0000" gefüllt
    Wenn ich die Änderung mit Rückgängig zurücknehme
    Dann ist die Hauptkomponente "Knopf" im Dokument "#0f6cbd" gefüllt
    Und ist die Instanz von "Knopf" auf der Seite "Archiv" im Dokument "#0f6cbd" gefüllt

  @MOQLI-T355 @ui
  Szenario: Komponente einer nicht geladenen Seite aus dem Assets-Panel einfügen, ohne die Seite zu laden
    Angenommen der Stand ist als Version "Hülle" gespeichert
    Wenn ich die Datei mit ausgewählter Instanz von "Knopf" auf der Seite "Bildschirm" bearbeite
    Und ich im Panel „Datei“ den Reiter „Assets“ wähle
    Und ich im Assets-Panel die Komponente "Unbenutzt" anklicke
    Dann gibt es im Dokument 1 Instanz von "Unbenutzt"
    Und nennt der Instanz-Abschnitt die Hauptkomponente "Unbenutzt"
    Und hat mein Browser die Seite "Bibliothek" nicht zum Bearbeiten geladen

  @MOQLI-T356 @ui
  Szenario: Eine zweite Person benennt die Komponente auf der Bibliotheksseite um – meine Instanz zeigt es ohne Neuladen
    Wenn ich die Datei mit ausgewählter Instanz von "Knopf" auf der Seite "Bildschirm" bearbeite
    Und eine zweite Person die Komponente "Knopf" in einem zweiten Fenster in "Knopf neu" umbenennt
    Dann nennt der Instanz-Abschnitt die Hauptkomponente "Knopf neu"
    Und hat mein Browser die Seite "Bibliothek" nicht zum Bearbeiten geladen
    Wenn ich die Füllung im Inspektor auf "FF0000" setze
    Und ich im Instanz-Abschnitt auf "Übertragen" klicke
    Dann ist die Hauptkomponente "Knopf" im Dokument "#ff0000" gefüllt
    Und sieht die zweite Person die Hauptkomponente "Knopf neu" rot gefüllt
