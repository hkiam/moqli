# language: de
@bereich:zusammenarbeit
Funktionalität: Seitenweise bearbeiten – Komponenten anderer Seiten ändern, ohne deren Seite zu laden
  Als Designerin möchte ich in großen Dateien Änderungen einer Instanz in ihre Hauptkomponente übertragen, auch wenn die
  Komponente auf einer anderen, sehr großen Seite liegt (z. B. der internen Bibliotheksseite mit zehntausenden Ebenen).
  Mein Browser soll diese Seite dafür nicht laden: Der Server setzt die geänderten Felder direkt, ich sehe das Ergebnis
  sofort, und ein einziges Rückgängig nimmt Instanz und Hauptkomponente gemeinsam zurück. Musterfüllungen mit einer
  Quelle auf einer anderen Seite zeigt der Browser ebenfalls, ohne die Seite der Quelle zu laden.
  Testdatei: „Bibliothek“ (Komponenten „Knopf“ und „Unbenutzt“), „Bildschirm“ und „Archiv“ (je eine Instanz von „Knopf“).

  @MOQLI-T362 @ui
  Szenario: Übertragen in die Hauptkomponente einer nicht geladenen Seite – ein Rückgängig-Schritt, Seite bleibt ungeladen
    Angenommen ich bin als Administration angemeldet
    Und eine seitenweise bearbeitete Datei mit der Komponente "Knopf" auf der Seite "Bibliothek" und Instanzen auf "Bildschirm" und "Archiv"
    Wenn ich die Datei mit ausgewählter Instanz von "Knopf" auf der Seite "Bildschirm" bearbeite
    Und ich die Füllung im Inspektor auf "FF0000" setze
    Und ich im Instanz-Abschnitt auf "Übertragen" klicke
    Dann erscheint die Meldung "1 Änderung in die Hauptkomponente übertragen. ⌘Z macht es rückgängig."
    Und ist die Hauptkomponente "Knopf" im Dokument "#ff0000" gefüllt
    Und ist die Instanz von "Knopf" auf der Seite "Archiv" im Dokument "#ff0000" gefüllt
    Und bietet der Instanz-Abschnitt "Übertragen" nicht mehr an
    Und hat mein Browser die Seite "Bibliothek" nicht zum Bearbeiten geladen
    Wenn ich die Änderung mit Rückgängig zurücknehme
    Dann ist die Hauptkomponente "Knopf" im Dokument "#0f6cbd" gefüllt
    Und ist die Instanz von "Knopf" auf der Seite "Archiv" im Dokument "#0f6cbd" gefüllt
    Und bietet der Instanz-Abschnitt wieder "Übertragen" an
    Wenn ich die Änderung mit Wiederholen erneut ausführe
    Dann ist die Hauptkomponente "Knopf" im Dokument "#ff0000" gefüllt
    Und bietet der Instanz-Abschnitt "Übertragen" nicht mehr an
    Und hat mein Browser die Seite "Bibliothek" nicht zum Bearbeiten geladen

  @MOQLI-T363 @ui
  Szenario: Übertragen bei schmalem Fenster – kurze Meldung, Seite bleibt ungeladen
    Angenommen ich bin als Administration angemeldet
    Und eine seitenweise bearbeitete Datei mit der Komponente "Knopf" auf der Seite "Bibliothek" und Instanzen auf "Bildschirm" und "Archiv"
    Und das Browserfenster ist 900 Pixel breit
    Wenn ich die Datei mit ausgewählter Instanz von "Knopf" auf der Seite "Bildschirm" bearbeite
    Und ich die Füllung im Inspektor auf "FF0000" setze
    Und ich im Instanz-Abschnitt auf "Übertragen" klicke
    Dann erscheint die Meldung "1 Änderung in die Hauptkomponente übertragen. ⌘Z macht es rückgängig."
    Und ist die Instanz von "Knopf" auf der Seite "Archiv" im Dokument "#ff0000" gefüllt
    Und hat mein Browser die Seite "Bibliothek" nicht zum Bearbeiten geladen

  @MOQLI-T364 @ui
  Szenario: Musterquelle auf einer anderen Seite – das Muster erscheint, ohne die Seite der Quelle zu laden
    Angenommen ich bin als Administration angemeldet
    Und eine Datei mit den Seiten "Bausteine", "Bildschirm" und "Archiv", in der "Bildschirm" eine Instanz von "Knopf" zeigt
    Und auf der Seite "Archiv" liegt das graue Rechteck "Kachelfläche"
    Und der Stand ist als Version "Seitenweise" gespeichert
    Und die Datei wird seitenweise bearbeitet
    Wenn ich die Datei seitenweise auf der Seite "Archiv" öffne
    Und ich das Bearbeiten in der seitenweise geladenen Datei einschalte
    Und ich im Ebenenpanel "Kachelfläche" auswähle
    Und ich im Menü der Füllung 1 die Art "Muster" wähle
    Und ich im Abschnitt "Füllung" die Auswahl "Quelle" auf den Eintrag stelle, der mit "Knopf" beginnt
    Dann zeigt die Füllung das Muster der Quelle von der nicht geladenen Seite "Bausteine"
    Und hat mein Browser die Seite "Bausteine" nicht zum Bearbeiten geladen
    # neu geöffnet: die Hülle der Seite bringt die Quelle gleich mit
    Angenommen der Stand ist als Version "Mit Muster" gespeichert
    Wenn ich die Datei seitenweise auf der Seite "Archiv" öffne
    Und ich das Bearbeiten in der seitenweise geladenen Datei einschalte
    Und ich im Ebenenpanel "Kachelfläche" auswähle
    Dann zeigt die Füllung das Muster der Quelle von der nicht geladenen Seite "Bausteine"
    Und hat mein Browser die Seite "Bausteine" nicht zum Bearbeiten geladen

  @MOQLI-T366 @ui
  Szenario: Übertragen nach einem Neustart des Servers mit Rückgängig zurücknehmen
    Angenommen ich bin als Administration angemeldet
    Und eine seitenweise bearbeitete Datei mit der Komponente "Knopf" auf der Seite "Bibliothek" und Instanzen auf "Bildschirm" und "Archiv"
    Wenn ich die Datei mit ausgewählter Instanz von "Knopf" auf der Seite "Bildschirm" bearbeite
    Und ich die Füllung im Inspektor auf "FF0000" setze
    Und ich im Instanz-Abschnitt auf "Übertragen" klicke
    Dann ist die Hauptkomponente "Knopf" im Dokument "#ff0000" gefüllt
    Wenn der Server den Live-Stand der Datei aus dem Speicher verwirft wie bei einem Neustart
    Und ich die Änderung mit Rückgängig zurücknehme
    Dann ist die Hauptkomponente "Knopf" im Dokument "#0f6cbd" gefüllt
    Und ist die Instanz von "Knopf" auf der Seite "Archiv" im Dokument "#0f6cbd" gefüllt
    Und bietet der Instanz-Abschnitt wieder "Übertragen" an
    Und hat mein Browser die Seite "Bibliothek" nicht zum Bearbeiten geladen
