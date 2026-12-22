# language: de
@bereich:variablen
Funktionalität: Design-Tokens und Regelwerk
  Als Person im Designteam möchte ich Design-Tokens (W3C/DTCG-JSON) als Variablen übernehmen und wieder ausgeben,
  und als Administration festlegen, wie streng Farben ohne Token geprüft werden.

  @MOQLI-T108 @ui
  Szenario: Design-Tokens (DTCG-JSON) als Variablen importieren
    Angenommen eine Datei mit dem Rechteck "Fläche" ohne Variablen
    Und eine Token-Datei "farben.tokens.json" mit der Farbe "farbe.primaer" = "#0055ff"
    Und ich die Datei öffne
    Und ich die Bearbeitung einschalte
    Wenn ich die Variablenansicht öffne
    Und ich in der Variablenansicht die Tokens aus "farben.tokens.json" importiere
    Dann fragt Moqli „„farben.tokens.json“ importieren?“ mit "1 Variablen neu"
    Wenn ich den Import bestätige
    Dann erscheint die Meldung "1 Variablen aus Tokens übernommen. ⌘Z macht es rückgängig."
    Und gibt es eine Farbvariable mit "primaer" und dem Wert "#0055ff"

  @MOQLI-T109 @ui
  Szenario: Design-Tokens als JSON (W3C) herunterladen
    Angenommen eine Datei mit den Farbvariablen "farbe-1" = "#0055ff" und "farbe-2" = "#888888", "farbe-2" an das Rechteck "Fläche" gebunden
    Und ich die Datei öffne
    Wenn ich in den Arbeitsmodus „Entwickeln“ wechsle
    Und ich unter „Design-Tokens“ das Format "JSON (W3C Design Tokens)" lade
    Dann lädt der Browser eine JSON-Datei herunter
    Und enthält die Datei die Farbvariable "farbe-1" mit "$type" "color" und "$value" "#0055ff"

  @MOQLI-T254 @ui
  Szenario: Variablentypen Timing und Easing aus Tokens im Leerzustand importieren
    Angenommen eine leere Datei "Bewegung"
    Und eine Token-Datei "bewegung.tokens.json" mit der Dauer "dauer.normal" = "300ms" und der Kurve "kurve.weich" = "0.4, 0, 0.2, 1"
    Und ich die Datei öffne
    Und ich die Bearbeitung einschalte
    Wenn ich die Variablenansicht öffne
    Und ich in der Variablenansicht die Tokens aus "bewegung.tokens.json" importiere
    Und ich den Import bestätige
    Dann gibt es eine Variable "normal" vom Typ "timing" mit dem Wert 300
    Und gibt es eine Variable "weich" vom Typ "easing"
    Und zeigt die Variablenansicht bei "normal" den Wert "300" in ms

  @MOQLI-T110 @ui
  Szenario: Regelwerk: Prüfregel „Farbe ohne Variable (Token)“ verschärfen
    Angenommen ich bin als Administration angemeldet
    Wenn ich die Startseite öffne
    Und ich in der Verwaltung den Bereich "Inhalte" und den Reiter "Regelwerk" öffne
    Und ich für die Prüfregel "Farbe ohne Variable (Token)" die Schwere "Fehler" wähle
    Und ich auf "Regelwerk speichern" klicke
    Dann erscheint die Meldung "Regelwerk gespeichert"
    Wenn ich die Verwaltungsseite neu lade
    Dann hat die Prüfregel "Farbe ohne Variable (Token)" die Schwere "Fehler"
    Wenn ich für die Prüfregel "Farbe ohne Variable (Token)" wieder den Standard wähle und speichere
    Dann erscheint die Meldung "Regelwerk gespeichert"
