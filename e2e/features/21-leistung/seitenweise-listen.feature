# language: de
@bereich:leistung
Funktionalität: Große Dateien seitenweise – Listen und Abgleich über alle Seiten
  Als Designerin möchte ich in einer seitenweise geöffneten großen Datei auch Assets, Prototyp-Ziele, Bildschirme für
  Usability-Tests und Musterquellen aller Seiten wählen können, und gebundene Variablenwerte sollen auf allen Seiten
  stimmen. Die Listen nicht geladener Seiten nennt der Server (in der Ansicht aus der gespeicherten Version, beim
  Bearbeiten aus dem Live-Stand); geänderte Variablen gleicht der Server auf den nicht geladenen Seiten ab.
  Testdatei: „Bausteine“ (Komponenten „Knopf“ und „Unbenutzt“), „Bildschirm“ (Frame „Start“), „Archiv“ (Frame „Alt“).

  @MOQLI-T345 @ui
  Szenario: Dev Mode listet Assets nicht geladener Seiten und lädt sie für den ZIP-Download
    Angenommen eine Datei mit den Seiten "Bausteine", "Bildschirm" und "Archiv", in der "Bildschirm" eine Instanz von "Knopf" zeigt
    Und die Ebenen "Start" und "Alt" haben die Export-Einstellung "1x PNG"
    Und der Stand ist als Version "Seitenweise" gespeichert
    Wenn ich die Datei seitenweise auf der Seite "Bildschirm" öffne
    Und ich in den Arbeitsmodus "Entwickeln" wechsle
    Und ich in der Entwickeln-Übersicht „Assets“ aufklappe
    Dann nennt die Asset-Liste "Alt" von der nicht geladenen Seite "Archiv"
    Wenn ich in der Asset-Liste auf „Alle (ZIP)“ klicke
    Dann enthält das ZIP "Bildschirm/Start.png" mit 390 × 844 und "Archiv/Alt.png" mit 390 × 844 Pixeln
    Und lädt der Browser das Seitenpaket der Seite "Archiv" nach

  @MOQLI-T346 @ui
  Szenario: Älterer Server ohne Asset-Liste: Dev Mode sagt, dass er nur geladene Seiten kennt
    Angenommen eine Datei mit den Seiten "Bausteine", "Bildschirm" und "Archiv", in der "Bildschirm" eine Instanz von "Knopf" zeigt
    Und die Ebenen "Start" und "Alt" haben die Export-Einstellung "1x PNG"
    Und der Stand ist als Version "Seitenweise" gespeichert
    Und der Server kennt keine dateiweiten Abfragen
    Wenn ich die Datei seitenweise auf der Seite "Bildschirm" öffne
    Und ich in den Arbeitsmodus "Entwickeln" wechsle
    Und ich in der Entwickeln-Übersicht „Assets“ aufklappe
    Dann sagt die Asset-Liste, dass sie nur Assets der geladenen Seiten kennt

  @MOQLI-T347 @ui
  Szenario: Prototyp-Ziel auf einer nicht geladenen Seite wählen
    Angenommen eine Datei mit den Seiten "Bausteine", "Bildschirm" und "Archiv", in der "Bildschirm" eine Instanz von "Knopf" zeigt
    Und der Stand ist als Version "Seitenweise" gespeichert
    Und die Datei wird seitenweise bearbeitet
    Wenn ich die Datei seitenweise auf der Seite "Bildschirm" öffne
    Und ich das Bearbeiten in der seitenweise geladenen Datei einschalte
    Und ich im Ebenenpanel "Start" auswähle
    Und ich in den Arbeitsmodus "Prototyp" wechsle
    Und ich eine Interaktion hinzufüge
    Dann bietet der Prototyp-Inspektor als Ziel "Alt" unter "Archiv (nicht geladen)" an
    Wenn ich als Ziel "Alt" wähle
    Dann sagt der Prototyp-Inspektor, dass das Ziel auf der nicht geladenen Seite "Archiv" liegt
    Und navigiert "Start" laut Server bei Klick zum Bildschirm "Alt"

  @MOQLI-T348 @ui
  Szenario: Älterer Server ohne Bildschirmliste: Prototyp-Inspektor nennt nur Ziele geladener Seiten
    Angenommen eine Datei mit den Seiten "Bausteine", "Bildschirm" und "Archiv", in der "Bildschirm" eine Instanz von "Knopf" zeigt
    Und der Stand ist als Version "Seitenweise" gespeichert
    Und die Datei wird seitenweise bearbeitet
    Und der Server kennt keine dateiweiten Abfragen
    Wenn ich die Datei seitenweise auf der Seite "Bildschirm" öffne
    Und ich das Bearbeiten in der seitenweise geladenen Datei einschalte
    Und ich im Ebenenpanel "Start" auswähle
    Und ich in den Arbeitsmodus "Prototyp" wechsle
    Und ich eine Interaktion hinzufüge
    Dann sagt der Prototyp-Inspektor, dass nur Ziele der geladenen Seiten zur Wahl stehen

  @MOQLI-T349 @ui
  Szenario: Usability-Test mit einem Ziel-Bildschirm auf einer nicht geladenen Seite anlegen
    Angenommen eine Datei mit den Seiten "Bausteine", "Bildschirm" und "Archiv", in der "Bildschirm" eine Instanz von "Knopf" zeigt
    Und der Stand ist als Version "Seitenweise" gespeichert
    Wenn ich die Datei seitenweise auf der Seite "Bildschirm" öffne
    Und ich in den Arbeitsmodus "Prototyp" wechsle
    Und ich in der Werkzeugleiste links "Tests" öffne
    Und ich im Fenster "Usability-Tests" die Schaltfläche "Neuer Test" anklicke
    Dann bietet der neue Usability-Test "Alt" unter "Archiv (nicht geladen)" als Bildschirm an
    Wenn ich im Test als Titel "Archiv finden" eintrage
    Und ich im Test als Aufgabe "Öffne das Archiv" eintrage
    Und ich im Test als Start-Bildschirm "Start" wähle
    Und ich im Test den Ziel-Bildschirm "Alt" hinzufüge
    Und ich im Fenster "Neuer Usability-Test" die Schaltfläche "Speichern und freigeben" anklicke
    Dann steht der Test "Archiv finden" mit dem Status "Offen" und "1 Aufgabe" in der Liste
    Und hat der gespeicherte Usability-Test "Archiv finden" den Start "Start" und das Ziel "Alt"

  @MOQLI-T350 @ui
  Szenario: Musterquelle von einer nicht geladenen Seite wählen und beim Löschen der Quelle gewarnt werden
    Angenommen eine Datei mit den Seiten "Bausteine", "Bildschirm" und "Archiv", in der "Bildschirm" eine Instanz von "Knopf" zeigt
    Und auf der Seite "Archiv" liegt das graue Rechteck "Kachelfläche"
    Und der Stand ist als Version "Seitenweise" gespeichert
    Und die Datei wird seitenweise bearbeitet
    Wenn ich die Datei seitenweise auf der Seite "Archiv" öffne
    Und ich das Bearbeiten in der seitenweise geladenen Datei einschalte
    Und ich im Ebenenpanel "Kachelfläche" auswähle
    Und ich im Menü der Füllung 1 die Art "Muster" wähle
    Und ich im Abschnitt "Füllung" die Auswahl "Quelle" auf den Eintrag stelle, der mit "Unbenutzt" beginnt
    Dann sagt die Füllung, dass die Musterquelle auf der nicht geladenen Seite "Bausteine" liegt
    Und füllt laut Server ein Muster aus "Unbenutzt" die Ebene "Kachelfläche"
    # erneut öffnen: jetzt ist „Archiv“ nicht geladen, die Verwendung kennt nur der Server
    Angenommen der Stand ist als Version "Mit Muster" gespeichert
    Wenn ich die Datei seitenweise auf der Seite "Bausteine" öffne
    Und ich das Bearbeiten in der seitenweise geladenen Datei einschalte
    Und ich im Ebenenpanel "Unbenutzt" auswähle
    Und ich im Editor die Tasten "Entf" drücke
    Dann erscheint die Meldung "„Unbenutzt“ war Quelle von Musterfüllungen (1 Ebene – auf der Seite „Archiv“). Diese Füllungen bleiben leer, bis eine andere Quelle gewählt wird."

  @MOQLI-T351 @ui
  Szenario: Geänderte Farbvariable gilt auch auf nicht geladenen Seiten
    Angenommen eine Datei mit den Seiten "Bausteine", "Bildschirm" und "Archiv", in der "Bildschirm" eine Instanz von "Knopf" zeigt
    Und auf der Seite "Archiv" liegt das Rechteck "Markenfläche", gebunden an die Farbvariable "marke" = "#ff0000"
    Und der Stand ist als Version "Seitenweise" gespeichert
    Und die Datei wird seitenweise bearbeitet
    Wenn ich die Datei seitenweise auf der Seite "Bildschirm" öffne
    Und ich das Bearbeiten in der seitenweise geladenen Datei einschalte
    Und ich die Variablenansicht öffne
    Und ich in der Variablenansicht den Wert von "marke" auf "00AA00" setze
    Dann hat laut Server die Ebene "Markenfläche" die Füllfarbe "#00aa00"

  @MOQLI-T352 @api
  Szenario: Bildschirme und Musterquellen aller Seiten über die Schnittstelle
    Angenommen eine Datei mit den Seiten "Bausteine", "Bildschirm" und "Archiv", in der "Bildschirm" eine Instanz von "Knopf" zeigt
    Und der Stand ist als Version "Seitenweise" gespeichert
    Wenn ich die Bildschirme aller Seiten über die Schnittstelle abrufe
    Dann nennt die Bildschirmliste "Alt" auf der Seite "Archiv"
    Und nennt die Bildschirmliste "Start" auf der Seite "Bildschirm"
    Wenn ich die Musterquellen aller Seiten über die Schnittstelle abrufe
    Dann nennt die Musterliste "Unbenutzt" als Quelle auf der Seite "Bausteine"
