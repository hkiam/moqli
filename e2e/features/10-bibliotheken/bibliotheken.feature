# language: de
@bereich:bibliotheken
Funktionalität: Bibliotheken veröffentlichen, verwenden und aktualisieren
  Als Person im Designteam möchte ich Komponenten, Stile und Variablen einer Datei als Bibliothek veröffentlichen und
  in anderen Dateien verwenden, damit Änderungen kontrolliert bei allen Nutzern ankommen.
  Die Bibliothek der Testdaten enthält die Komponente „Button“ (blau), die Farbstile „Marke/Primär“ und
  „Marke/Sekundär“ und die Farbvariablen „primär“, „sekundär“ und „akzent“.

  @MOQLI-T111 @smoke @ui
  Szenario: Datei als Bibliothek veröffentlichen
    Angenommen eine noch nicht veröffentlichte Bibliotheksdatei "Basis-Bibliothek"
    Und ich die Datei öffne
    Und ich die Bearbeitung einschalte
    Wenn ich den Bereich „Bibliotheken“ öffne
    Und ich in „Bibliotheken“ den Reiter "Diese Datei veröffentlichen" wähle
    Und ich als Beschreibung der Veröffentlichung "Erste Fassung" eingebe
    Und ich auf "Veröffentlichen" klicke
    Dann erscheint die Meldung "Als Bibliothek veröffentlicht"
    Und zeigt „Bibliotheken“ den Text "Veröffentlicht als v1"
    Und bietet „Bibliotheken“ "Neue Version v2 veröffentlichen" an

  @MOQLI-T112 @smoke @ui
  Szenario: Bibliothek aktivieren und Komponente daraus einfügen
    Angenommen eine veröffentlichte Bibliothek "Basis-Bibliothek"
    Und eine leere Datei "App"
    Und ich die Datei öffne
    Und ich die Bearbeitung einschalte
    Wenn ich den Bereich „Bibliotheken“ öffne
    Und ich die Bibliothek "Basis-Bibliothek" aktiviere
    Und ich in der Bibliothek "Basis-Bibliothek" bei "Button" auf „Einfügen“ klicke
    Dann gibt es im Dokument 1 Instanz von "Button"
    Und steht bei der Bibliothek "Basis-Bibliothek" "In dieser Datei: 1 Komponenten"

  @MOQLI-T113 @ui
  Szenario: Bibliothekskomponente über das Assets-Panel einfügen
    Angenommen eine veröffentlichte Bibliothek "Basis-Bibliothek"
    Und eine leere Datei "App"
    Und die Bibliothek "Basis-Bibliothek" ist in der Datei aktiviert
    Und ich die Datei öffne
    Und ich die Bearbeitung einschalte
    Wenn ich im Panel „Datei“ den Reiter „Assets“ wähle
    Und ich im Assets-Panel die Quelle "Basis-Bibliothek" aufklappe
    Und im Assets-Panel auf die Komponente "Button" klicke
    Dann gibt es im Dokument 1 Instanz von "Button"
    Und zeigt der Inspektor den Instanz-Abschnitt mit "Hauptkomponente" und "Ablösen"

  @MOQLI-T114 @ui
  Szenario: Neue Bibliotheksversion mit Wirkungsanalyse veröffentlichen
    Angenommen eine veröffentlichte Bibliothek "Basis-Bibliothek"
    Und in der Bibliothek ist "Button" seitdem rot gefärbt
    Und ich die Datei öffne
    Und ich die Bearbeitung einschalte
    Wenn ich den Bereich „Bibliotheken“ öffne
    Und ich in „Bibliotheken“ den Reiter "Diese Datei veröffentlichen" wähle
    Dann zeigt „Bibliotheken“ den Text "Was sich gegenüber v1 ändert"
    Und nennt die Wirkungsanalyse "Button" als "geändert"
    Und zeigt „Bibliotheken“ den Text "Betroffen"
    Wenn ich auf "Neue Version v2 veröffentlichen" klicke
    Dann erscheint die Meldung "v2 veröffentlicht"
    Und steht unter „Versionen“ der Eintrag "v2"

  @MOQLI-T115 @ui
  Szenario: Bibliotheks-Update in einer verwendenden Datei übernehmen
    Angenommen eine veröffentlichte Bibliothek "Basis-Bibliothek"
    Und eine Datei "App" mit einer Instanz von "Button" aus der Bibliothek
    Und in der Bibliothek ist "Button" rot gefärbt und als v2 veröffentlicht
    Wenn ich die Datei "App" öffne
    Und ich die Bearbeitung einschalte
    Dann zeigt der Editor den Hinweis „Bibliothek „Basis-Bibliothek“: Updates verfügbar (Version 2).“
    Wenn ich im Hinweis auf "Prüfen" klicke
    Und ich im Update-Review auf "Alle übernehmen" klicke
    Dann erscheint die Meldung "auf v2 gebracht"
    Und ist die Instanz von "Button" in "App" rot gefüllt

  @MOQLI-T116 @ui
  Szenario: Bibliotheksversion festhalten und wieder lösen
    Angenommen eine veröffentlichte Bibliothek "Basis-Bibliothek"
    Und in der Bibliothek ist "Button" rot gefärbt und als v2 veröffentlicht
    Und eine leere Datei "App"
    Und die Bibliothek "Basis-Bibliothek" ist in der Datei aktiviert
    Und ich die Datei öffne
    Und ich die Bearbeitung einschalte
    Wenn ich den Bereich „Bibliotheken“ öffne
    Und ich bei der Bibliothek "Basis-Bibliothek" die Version "v1 festhalten" wähle
    Dann zeigt die Bibliothek "Basis-Bibliothek" das Kennzeichen "festgehalten auf v1"
    Wenn ich bei der Bibliothek "Basis-Bibliothek" die Version "Immer neueste Version" wähle
    Dann zeigt die Bibliothek "Basis-Bibliothek" kein Kennzeichen "festgehalten auf v1"

  @MOQLI-T117 @ui
  Szenario: Stile und Variablen aus einer Bibliothek übernehmen
    Angenommen eine veröffentlichte Bibliothek "Basis-Bibliothek"
    Und eine leere Datei "App"
    Und die Bibliothek "Basis-Bibliothek" ist in der Datei aktiviert
    Und ich die Datei öffne
    Und ich die Bearbeitung einschalte
    Wenn ich den Bereich „Bibliotheken“ öffne
    Und ich die Bibliothek "Basis-Bibliothek" durchsuche
    Und ich in der durchsuchten Bibliothek auf "2 Stile übernehmen" klicke
    Dann meldet Moqli "2 Stile aus „Basis-Bibliothek“ übernommen."
    Wenn ich in der durchsuchten Bibliothek auf "3 Variablen übernehmen" klicke
    Dann meldet Moqli "3 Variablen aus „Basis-Bibliothek“ übernommen."
    Und hat die Datei 2 Stile und 3 Variablen aus der Bibliothek

  @MOQLI-T118 @ui
  Szenario: Verwendete Bibliothek deaktivieren mit Rückfrage
    Angenommen eine veröffentlichte Bibliothek "Basis-Bibliothek"
    Und eine Datei "App" mit einer Instanz von "Button" aus der Bibliothek
    Wenn ich die Datei "App" öffne
    Und ich die Bearbeitung einschalte
    Und ich den Bereich „Bibliotheken“ öffne
    Und ich die Bibliothek "Basis-Bibliothek" deaktiviere
    Dann fragt Moqli, ob „Basis-Bibliothek“ deaktiviert werden soll
    Wenn ich das Deaktivieren mit "Deaktivieren" bestätige
    Dann ist die Bibliothek "Basis-Bibliothek" ausgeschaltet und nicht mehr durchsuchbar
    Und gibt es im Dokument 1 Instanz von "Button"

  @MOQLI-T415 @ui
  Szenario: Instanz zeigt ihre Bibliothek samt Update, von der Hauptkomponente führt der Rückweg zurück
    Angenommen eine veröffentlichte Bibliothek "Basis-Bibliothek"
    Und eine Datei "App" mit einer Instanz von "Button" aus der Bibliothek
    Und in der Bibliothek ist "Button" rot gefärbt und als v2 veröffentlicht
    Wenn ich die Datei "App" öffne
    Und ich die Bearbeitung einschalte
    Und ich die Ebene "Button" in den Ebenen wähle
    Dann zeigt der Instanz-Abschnitt die Herkunft „Basis-Bibliothek“ in Version 1
    Wenn ich auf "v2 verfügbar · Prüfen" klicke
    Dann öffnet sich die Update-Prüfung für „Basis-Bibliothek“
    Wenn ich die Update-Prüfung schließe
    Und ich die Instanz "Button" wähle und im Inspektor auf „Hauptkomponente“ klicke
    Dann bin ich in der Bibliothek "Basis-Bibliothek"
    Und sehe ich den Text "Änderungen hier kommen erst nach dem Veröffentlichen der Bibliothek in den verwendenden Dateien an."
    Wenn ich auf "Zurück zur Instanz" klicke
    Dann bin ich wieder in der Datei "App"

  @MOQLI-T416 @ui
  Szenario: Bibliotheksinstanz in eine andere Datei kopieren bleibt mit der Bibliothek verknüpft
    Angenommen eine veröffentlichte Bibliothek "Basis-Bibliothek"
    Und eine Datei "App" mit einer Instanz von "Button" aus der Bibliothek
    Und eine leere Datei "Neu"
    Wenn ich die Datei "App" öffne
    Und ich die Bearbeitung einschalte
    Und ich die Ebene "Button" in den Ebenen wähle
    Und ich die Auswahl mit ⌘C kopiere
    Und ich die Datei "Neu" öffne
    Und ich die Bearbeitung einschalte
    Und ich mit ⌘V einfüge
    Dann meldet Moqli, dass die Bibliothek „Basis-Bibliothek“ eingebunden wurde
    Und zeigt der Instanz-Abschnitt die Herkunft „Basis-Bibliothek“ in Version 1

  @MOQLI-T417 @ui
  Szenario: Alle Instanzen einer Bibliothekskomponente auf der Seite auswählen
    Angenommen eine veröffentlichte Bibliothek "Basis-Bibliothek"
    Und eine Datei "App" mit 3 Instanzen von "Button" aus der Bibliothek
    Wenn ich die Datei "App" öffne
    Und ich die Ebene "Button" in den Ebenen wähle
    Und ich unter „Verwendung“ auf „Alle 3 auf dieser Seite auswählen“ klicke
    Dann sind 3 Ebenen ausgewählt

  @MOQLI-T418 @ui
  Szenario: Instanz im Inspektor gegen eine noch nicht übernommene Bibliothekskomponente tauschen
    Angenommen eine veröffentlichte Bibliothek "Basis-Bibliothek"
    Und eine Datei mit der Komponente "Karte" und einer Instanz davon
    Und die Bibliothek "Basis-Bibliothek" ist in der Datei aktiviert
    Und ich habe die Instanz von "Karte" im Editor ausgewählt
    Wenn ich die Bearbeitung einschalte
    Und ich unter „Tauschen“ die Komponente "Button" aus der Bibliothek wähle
    Dann meldet Moqli die ersetzte Instanz „Button“
    Und zeigt der Instanz-Abschnitt die Herkunft „Basis-Bibliothek“ in Version 1

  @MOQLI-T419 @ui
  Szenario: Aus der Bibliotheksanalyse in eine verwendende Datei springen, die Instanzen sind ausgewählt
    Angenommen eine veröffentlichte Bibliothek "Basis-Bibliothek"
    Und eine Datei "App" mit 2 Instanzen von "Button" aus der Bibliothek
    Wenn ich in der Bibliotheksanalyse bei „Button“ die Datei "App" öffne
    Dann meldet Moqli, dass 2 Instanzen von „Button“ ausgewählt sind
    Und sind 2 Ebenen ausgewählt
