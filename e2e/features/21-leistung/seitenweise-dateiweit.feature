# language: de
@bereich:leistung
Funktionalität: Große Dateien seitenweise – Funktionen über die ganze Datei
  Als Designerin möchte ich in einer seitenweise geöffneten großen Datei trotzdem alle Komponenten finden, über alle
  Seiten suchen, die ganze Datei prüfen, die Bibliotheksnutzung sehen und ältere Versionen ansehen. Was die ganze Datei
  braucht, rechnet der Server über dem gespeicherten Stand; ein Klick auf einen Treffer lädt dessen Seite nach.
  Exportieren und Ersetzen umfassen ebenfalls alle Seiten: Der Export lädt nicht geladene Seiten nur für die Dauer des
  Exports, Ersetzen läuft beim Bearbeiten auf dem Server und lässt sich mit ⌘Z zurücknehmen.
  Testdatei: „Bausteine“ (Komponenten „Knopf“ und „Unbenutzt“), „Bildschirm“ (Instanz von „Knopf“), „Archiv“ (Frame „Alt“).

  @MOQLI-T326 @ui
  Szenario: Assets-Panel zeigt Komponenten aller Seiten und springt zu einer noch nicht geladenen Seite
    Angenommen eine Datei mit den Seiten "Bausteine", "Bildschirm" und "Archiv", in der "Bildschirm" eine Instanz von "Knopf" zeigt
    Und der Stand ist als Version "Seitenweise" gespeichert
    Wenn ich die Datei seitenweise auf der Seite "Bildschirm" öffne
    Und ich im Panel „Datei“ den Reiter „Assets“ wähle
    Dann listet das Assets-Panel die Komponente "Unbenutzt" mit einem Vorschaubild vom Server
    Und zeigt das Assets-Panel keinen Hinweis auf nur geladene Seiten
    Wenn ich im Assets-Panel die Komponente "Unbenutzt" anklicke
    Dann lädt der Browser das Seitenpaket der Seite "Bausteine" nach
    Und ist die Ebene "Unbenutzt" ausgewählt

  @MOQLI-T327 @ui
  Szenario: Komponente einer anderen Seite beim Bearbeiten aus dem Assets-Panel einfügen
    Angenommen eine Datei mit den Seiten "Bausteine", "Bildschirm" und "Archiv", in der "Bildschirm" eine Instanz von "Knopf" zeigt
    Und der Stand ist als Version "Seitenweise" gespeichert
    Wenn ich die Datei seitenweise auf der Seite "Bildschirm" öffne
    Und ich das Bearbeiten in der seitenweise geladenen Datei einschalte
    Und ich im Panel „Datei“ den Reiter „Assets“ wähle
    Und ich im Assets-Panel die Komponente "Unbenutzt" anklicke
    Dann gibt es im Dokument 1 Instanz von "Unbenutzt"

  @MOQLI-T328 @ui
  Szenario: Suche über alle Seiten findet einen Treffer auf einer nicht geladenen Seite und springt hin
    Angenommen eine Datei mit den Seiten "Bausteine", "Bildschirm" und "Archiv", in der "Bildschirm" eine Instanz von "Knopf" zeigt
    Und der Stand ist als Version "Seitenweise" gespeichert
    Wenn ich die Datei seitenweise auf der Seite "Bildschirm" öffne
    Und ich auf der Zeichenfläche die Tasten "⌘F" drücke
    Und ich im Fenster „Suchen und Ersetzen“ die Option "Ebenennamen" wähle
    Und ich im Fenster „Suchen und Ersetzen“ den Bereich "Alle Seiten" wähle
    Und ich im Fenster „Suchen und Ersetzen“ im Feld "Suchen" "Alt" eingebe
    Dann sagt das Fenster „Suchen und Ersetzen“, dass die Suche über alle Seiten auf dem Server läuft
    Und listet das Fenster „Suchen und Ersetzen“ einen Treffer auf der Seite "Archiv"
    Wenn ich im Fenster „Suchen und Ersetzen“ den Treffer auf der Seite "Archiv" anklicke
    Dann lädt der Browser das Seitenpaket der Seite "Archiv" nach
    Und ist die Ebene "Alt" ausgewählt

  @MOQLI-T329 @ui
  Szenario: Versionsansicht einer seitenweise geöffneten Datei lädt die Version seitenweise
    Angenommen eine Datei mit den Seiten "Bausteine", "Bildschirm" und "Archiv", in der "Bildschirm" eine Instanz von "Knopf" zeigt
    Und der Stand ist als Version "Mit Alt" gespeichert
    Und die Ebene "Alt" wird gelöscht
    Und der Stand ist als Version "Ohne Alt" gespeichert
    Wenn ich die Datei seitenweise auf der Seite "Bildschirm" öffne
    Und ich habe den Versionsverlauf geöffnet
    Und ich im Versionsverlauf die Version "Mit Alt" ansehe
    Dann lädt der Browser die Version "Mit Alt" seitenweise mit der Seite "Bildschirm" und nicht ganz
    Wenn ich in der Seitenliste die Seite "Archiv" öffne
    Dann lädt der Browser die Seite "Archiv" der Version "Mit Alt" nach
    Und zeigt das Ebenenpanel die Ebene "Alt"

  @MOQLI-T330 @ui
  Szenario: Bibliotheken zeigen die Nutzung aller Seiten
    Angenommen eine veröffentlichte Bibliothek "Basis-Bibliothek"
    Und eine Datei "App" mit den Seiten "Start" und "Archiv" und einer Instanz von "Button" aus der Bibliothek auf "Archiv"
    Und der Stand ist als Version "Seitenweise" gespeichert
    Wenn ich die Datei seitenweise auf der Seite "Start" öffne
    Und ich den Bereich „Bibliotheken“ öffne
    Dann steht bei der Bibliothek "Basis-Bibliothek" "In dieser Datei: 1 Komponenten"
    Und zeigt „Bibliotheken“ keinen Hinweis auf nur geladene Seiten

  @MOQLI-T331 @ui
  Szenario: Prüfmodus prüft die ganze Datei und springt zum Befund auf einer anderen Seite
    Angenommen eine Datei mit den Seiten "Bausteine", "Bildschirm" und "Archiv", in der "Bildschirm" eine Instanz von "Knopf" zeigt
    Und auf der Seite "Archiv" liegt ein Rahmen "Knopf", der wie die Komponente aussieht, aber keine Instanz ist
    Und der Stand ist als Version "Seitenweise" gespeichert
    Wenn ich die Datei seitenweise auf der Seite "Bildschirm" öffne
    Und ich mit ⌥3 in den Arbeitsmodus „Prüfen“ wechsle
    Und ich in der Leiste „Befunde“ auf „Ganze Datei prüfen …“ klicke
    Dann listet „Ganze Datei prüfen“ einen Befund auf der Seite "Archiv"
    Wenn ich in „Ganze Datei prüfen“ den Befund auf der Seite "Archiv" anklicke
    Dann lädt der Browser das Seitenpaket der Seite "Archiv" nach
    Und ist die Ebene "Knopf" ausgewählt

  @MOQLI-T332 @ui
  Szenario: Inspektor nennt die Instanzen einer Komponente auf allen Seiten
    Angenommen eine Datei mit den Seiten "Bausteine", "Bildschirm" und "Archiv", in der "Bildschirm" eine Instanz von "Knopf" zeigt
    Und auf der Seite "Archiv" liegt eine weitere Instanz von "Knopf"
    Und der Stand ist als Version "Seitenweise" gespeichert
    Wenn ich die Datei seitenweise mit der ausgewählten Instanz von "Knopf" auf "Bildschirm" öffne
    Dann nennt der Inspektor unter „Verwendung“ "2 Instanzen auf 2 Seiten"

  @MOQLI-T333 @ui
  Szenario: Älterer Server ohne dateiweite Abfragen: Assets-Panel sagt, dass es nur geladene Seiten kennt
    Angenommen eine Datei mit den Seiten "Bausteine", "Bildschirm" und "Archiv", in der "Bildschirm" eine Instanz von "Knopf" zeigt
    Und der Stand ist als Version "Seitenweise" gespeichert
    Und der Server kennt keine dateiweiten Abfragen
    Wenn ich die Datei seitenweise auf der Seite "Bildschirm" öffne
    Und ich im Panel „Datei“ den Reiter „Assets“ wähle
    Dann zeigt das Assets-Panel den Hinweis auf nur geladene Seiten
    Und listet das Assets-Panel die Komponente "Knopf"

  @MOQLI-T334 @api
  Szenario: Katalog der ganzen Datei mit Seite und Vorschaubild über die Schnittstelle
    Angenommen eine Datei mit den Seiten "Bausteine", "Bildschirm" und "Archiv", in der "Bildschirm" eine Instanz von "Knopf" zeigt
    Und der Stand ist als Version "Seitenweise" gespeichert
    Wenn ich den Komponentenkatalog der Datei abrufe
    Dann nennt der Katalog "Knopf" und "Unbenutzt" auf der Seite "Bausteine"
    Und zählt der Katalog 1 Instanz von "Knopf"
    Und liefert die Vorschau von "Unbenutzt" ein PNG
    Und antwortet der Katalog beim erneuten Abruf mit demselben ETag mit 304

  @MOQLI-T335 @api
  Szenario: Suche über alle Seiten über die Schnittstelle, zu aufwendige Ausdrücke werden abgebrochen
    Angenommen eine Datei mit den Seiten "Bausteine", "Bildschirm" und "Archiv", in der "Bildschirm" eine Instanz von "Knopf" zeigt
    Und der Stand ist als Version "Seitenweise" gespeichert
    Wenn ich über die Schnittstelle in Ebenennamen nach "Alt" suche
    Dann liegt der Treffer "Alt" auf der Seite "Archiv"
    Angenommen im Bildschirm "Start" steht ein Text aus 40-mal "a" und "!" und der Stand ist als Version gespeichert
    Wenn ich über die Schnittstelle mit dem regulären Ausdruck "(a+)+$" in Texten suche
    Dann bricht der Server die Suche nach wenigen Sekunden mit dem Hinweis "einfacheren Suchausdruck" ab

  @MOQLI-T336 @api
  Szenario: Seitenpaket aus einer älteren Version über die Schnittstelle
    Angenommen eine Datei mit den Seiten "Bausteine", "Bildschirm" und "Archiv", in der "Bildschirm" eine Instanz von "Knopf" zeigt
    Und der Stand ist als Version "Mit Alt" gespeichert
    Und die Ebene "Alt" wird gelöscht
    Und der Stand ist als Version "Ohne Alt" gespeichert
    Wenn ich das Seitenpaket der Seite "Archiv" aus der Version "Mit Alt" abrufe
    Dann enthält das Versionspaket die Ebene "Alt" und nur die Seite "Archiv"
    Und enthält das aktuelle Seitenpaket der Seite "Archiv" die Ebene "Alt" nicht mehr

  # ---------- Strang M: Export und Ersetzen über nicht geladene Seiten ----------

  @MOQLI-T337 @ui
  Szenario: Datei exportieren nimmt Ebenen nicht geladener Seiten mit und lädt deren Seite nur für den Export
    Angenommen eine Datei mit den Seiten "Bausteine", "Bildschirm" und "Archiv", in der "Bildschirm" eine Instanz von "Knopf" zeigt
    Und die Ebenen "Start" und "Alt" haben die Export-Einstellung "1x PNG"
    Und der Stand ist als Version "Seitenweise" gespeichert
    Wenn ich die Datei seitenweise auf der Seite "Bildschirm" öffne
    Und ich ⇧⌘E drücke
    Dann öffnet sich der Dialog "Datei exportieren"
    Und listet er unter "Bildschirm" "Start" mit "1x PNG" und unter "Archiv" "Alt" mit "1x PNG"
    Und kennzeichnet der Dialog „Datei exportieren“ die Seite "Archiv" als nicht geladen
    Und zeigt der Dialog „Datei exportieren“ "davon 1 Seite nicht geladen"
    Wenn ich im Dialog „Datei exportieren“ auf "2 Dateien exportieren" klicke
    Dann enthält das ZIP "Bildschirm/Start.png" mit 390 × 844 und "Archiv/Alt.png" mit 390 × 844 Pixeln
    Und lädt der Browser das Seitenpaket der Seite "Archiv" nach

  @MOQLI-T338 @ui
  Szenario: Beim seitenweisen Bearbeiten exportiert „Datei exportieren“ auch Ebenen nicht geladener Seiten
    Angenommen eine Datei mit den Seiten "Bausteine", "Bildschirm" und "Archiv", in der "Bildschirm" eine Instanz von "Knopf" zeigt
    Und die Ebenen "Start" und "Alt" haben die Export-Einstellung "1x PNG"
    Und der Stand ist als Version "Seitenweise" gespeichert
    Und die Datei wird seitenweise bearbeitet
    Wenn ich die Datei seitenweise auf der Seite "Bildschirm" öffne
    Und ich das Bearbeiten in der seitenweise geladenen Datei einschalte
    Und ich ⇧⌘E drücke
    Dann kennzeichnet der Dialog „Datei exportieren“ die Seite "Archiv" als nicht geladen
    Wenn ich im Dialog „Datei exportieren“ auf "2 Dateien exportieren" klicke
    Dann enthält das ZIP "Bildschirm/Start.png" mit 390 × 844 und "Archiv/Alt.png" mit 390 × 844 Pixeln

  @MOQLI-T339 @ui
  Szenario: Beim seitenweisen Bearbeiten über alle Seiten ersetzen – auch auf nicht geladenen Seiten – und rückgängig machen
    Angenommen eine Datei mit den Seiten "Bausteine", "Bildschirm" und "Archiv", in der "Bildschirm" eine Instanz von "Knopf" zeigt
    Und der Stand ist als Version "Seitenweise" gespeichert
    Und die Datei wird seitenweise bearbeitet
    Wenn ich die Datei seitenweise auf der Seite "Bildschirm" öffne
    Und ich das Bearbeiten in der seitenweise geladenen Datei einschalte
    Und ich auf der Zeichenfläche die Tasten "⌘F" drücke
    Und ich im Fenster „Suchen und Ersetzen“ die Option "Ebenennamen" wähle
    Und ich im Fenster „Suchen und Ersetzen“ den Bereich "Alle Seiten" wähle
    Und ich im Fenster „Suchen und Ersetzen“ im Feld "Suchen" "Alt" eingebe
    Dann sagt das Fenster „Suchen und Ersetzen“, dass der Server nicht geladene Seiten im aktuellen Stand durchsucht
    Und listet das Fenster „Suchen und Ersetzen“ einen Treffer auf der Seite "Archiv"
    Wenn ich im Fenster „Suchen und Ersetzen“ im Feld "Ersetzen durch" "Archiviert" eingebe
    Und ich im Fenster „Suchen und Ersetzen“ auf "Alle ersetzen" klicke
    Dann erscheint die Meldung "1 Treffer in 1 Ebene(n) auf 1 Seite(n) ersetzt."
    Und gibt es im Dokument 1 Ebenen mit dem Namen "Archiviert"
    Und gibt es im Dokument keine Ebene "Alt"
    Wenn ich die Änderung mit Rückgängig zurücknehme
    Dann gibt es im Dokument 1 Ebenen mit dem Namen "Alt"
    Und gibt es im Dokument keine Ebene "Archiviert"

  @MOQLI-T340 @ui
  Szenario: Export- und Suchfenster großer Dateien passen in ein schmales Fenster
    Angenommen eine Datei mit den Seiten "Bausteine", "Bildschirm" und "Archiv", in der "Bildschirm" eine Instanz von "Knopf" zeigt
    Und die Ebenen "Start" und "Alt" haben die Export-Einstellung "1x PNG"
    Und der Stand ist als Version "Seitenweise" gespeichert
    Und die Datei wird seitenweise bearbeitet
    Und das Browserfenster ist 390 Pixel breit
    Wenn ich die Datei seitenweise auf der Seite "Bildschirm" öffne
    Und ich das Bearbeiten in der seitenweise geladenen Datei einschalte
    Und ich ⇧⌘E drücke
    Dann kennzeichnet der Dialog „Datei exportieren“ die Seite "Archiv" als nicht geladen
    Und passt das Fenster "Datei exportieren" ohne waagerechtes Scrollen in die Breite
    Wenn ich auf der Zeichenfläche die Tasten "⌘F" drücke
    Und ich im Fenster „Suchen und Ersetzen“ die Option "Ebenennamen" wähle
    Und ich im Fenster „Suchen und Ersetzen“ den Bereich "Alle Seiten" wähle
    Und ich im Fenster „Suchen und Ersetzen“ im Feld "Suchen" "Alt" eingebe
    Dann nennt das Fenster „Suchen und Ersetzen“ "auf 1 Seite(n)"
    Und passt das Fenster "Suchen und Ersetzen" ohne waagerechtes Scrollen in die Breite

  @MOQLI-T341 @ui
  Szenario: Frames als PDF über alle Seiten lädt nicht geladene Seiten für den Export nach
    Angenommen eine Datei mit den Seiten "Bausteine", "Bildschirm" und "Archiv", in der "Bildschirm" eine Instanz von "Knopf" zeigt
    Und der Stand ist als Version "Seitenweise" gespeichert
    Wenn ich die Datei seitenweise auf der Seite "Bildschirm" öffne
    Und ich die Befehlspalette mit ⌘K öffne
    Und ich in der Befehlspalette "Frames als PDF exportieren" suche und mit Enter ausführe
    Und ich im Dialog „Frames als PDF exportieren“ den Umfang „Alle Seiten“ wähle
    Dann sagt der Dialog „Frames als PDF exportieren“, dass 3 Seiten nicht geladen sind und beim Export geladen werden
    Wenn ich im Dialog „Frames als PDF exportieren“ alle Seiten exportiere
    Dann hat das PDF aller Seiten 4 Seiten
    Und lädt der Browser das Seitenpaket der Seite "Archiv" nach
