# language: de
@bereich:leistung
Funktionalität: Große Dateien seitenweise bearbeiten – Browser hält nur bearbeitete Seiten als Y.Doc
  Als Designerin möchte ich in einer sehr großen Datei zwischen Seiten wechseln, ohne dass der Speicher des Browsers
  mit jeder besuchten Seite wächst. Komponenten anderer Seiten hält der Browser nur zum Ansehen („Hülle“), verlassene
  Seiten ohne eigene Änderungen gibt er wieder frei. Gemessen wird der JS-Heap nach Speicherbereinigung (CDP) im
  bisherigen Verhalten (Schalter `moqli.huelle=ydoc`) und im neuen; Werte stehen im Bericht und in leistung.jsonl.
  Größe wie die übrigen Leistungsszenarien: 30.000 Knoten, 100.000 mit E2E_BIGFILE=1.

  Grundlage:
    Angenommen ich bin als Administration angemeldet

  @MOQLI-T357 @ui @leistung
  Szenario: Speicher beim seitenweisen Bearbeiten: große Seite öffnen und wieder verlassen
    Angenommen der synthetische Testkörper einer großen Bibliothek ist als Datei angelegt
    Wenn ich den Testkörper im Modus "bisher" seitenweise bearbeite, zur Seite "Spielwiese" und zurück wechsle und den Speicher messe
    Und ich den Testkörper im Modus "neu" seitenweise bearbeite, zur Seite "Spielwiese" und zurück wechsle und den Speicher messe
    Dann hält der Browser im Modus "neu" nach dem Zurückwechseln weniger als im Modus "bisher" und der Speicher steht im Bericht
