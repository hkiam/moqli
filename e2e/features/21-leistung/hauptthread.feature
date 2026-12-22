# language: de
@bereich:leistung @leistung
Funktionalität: Große Dateien laden, ohne dass der Browser-Tab einfriert
  Als Designerin möchte ich, dass der Browser-Tab beim Öffnen großer Dateien bedienbar bleibt und große Seiten schnell
  erscheinen. Abrufen, Einlesen und Umwandeln des Dokuments laufen dafür in einem Web Worker (docs/19, Phase 1.2), der
  Hauptthread bekommt das Dokument in Portionen; die Szene einer Seite entsteht in Portionen, und ankommende Bilder
  zeichnen nur ihre Frames neu auf (Phase 1.5). Die Szenarien messen die Zeit bis zur ersten Darstellung und die längste
  Blockade des Hauptthreads (lange Aufgaben über 50 ms, „longtask“) und schreiben beides in den Bericht (Anhang
  „Leistung“). Testkörper wie in grosse-bibliothek.feature (Standard 30.000 Knoten).

  # Grenzwerte vorerst weich (nur protokolliert); das Szenario scheitert, wenn die Seite nicht erscheint, der Tab abstürzt
  # oder der falsche Ladeweg benutzt wurde. Messwerte vorher/nachher stehen in docs/19 („Stand 1.2/1.5“). Für
  # aussagekräftige Zeichenzeiten mit E2E_GPU=1 laufen lassen (sonst Software-WebGL).

  @MOQLI-T342 @ui
  Szenario: Ganze große Datei ansehen: die Startseite erscheint, längste Blockade des Hauptthreads steht im Bericht
    Angenommen der synthetische Testkörper einer großen Bibliothek ist als Datei angelegt
    Wenn ich den Testkörper ganz geladen im Viewer öffne und die Blockaden des Hauptthreads messe
    Dann erscheint die erste Seite des Testkörpers ohne Absturz des Tabs
    Und stehen Zeit bis zur ersten Darstellung und längste Blockade des Hauptthreads im Bericht
    Und hat der Lade-Worker das Dokument geladen

  @MOQLI-T343 @ui
  Szenario: Große Seite seitenweise ansehen: die Seite mit über 10.000 Ebenen erscheint, Blockaden stehen im Bericht
    Angenommen der synthetische Testkörper mit einer großen Seite ist als Datei angelegt
    Wenn ich die große Seite des Testkörpers seitenweise öffne und die Blockaden des Hauptthreads messe
    Dann erscheint die erste Seite des Testkörpers ohne Absturz des Tabs
    Und stehen Zeit bis zur ersten Darstellung und längste Blockade des Hauptthreads im Bericht
    Und hat der Lade-Worker das Dokument geladen

  @MOQLI-T353 @ui
  Szenario: Große Seite zoomen, verschieben und neu zeichnen: Blockaden stehen im Bericht, der Inhalt bleibt sichtbar
    Angenommen der synthetische Testkörper mit einer großen Seite ist als Datei angelegt
    Wenn ich die große Seite des Testkörpers seitenweise öffne und die Blockaden des Hauptthreads messe
    Und ich die große Seite verkleinere, vergrößere, verschiebe und neu zeichnen lasse und die Blockaden dabei messe
    Dann stehen die Blockaden beim Zoomen, Verschieben und Neuzeichnen im Bericht
    Und zeigt die Zeichenfläche den Inhalt der großen Seite

  @MOQLI-T392 @ui
  Szenario: Bildschirm mit 8.000 Ebenen bei kleinem Zoom: die vereinfachte Fassung entsteht schrittweise, ohne den Tab anzuhalten
    Angenommen der synthetische Testkörper mit einem Bildschirm aus 8.000 Ebenen ist als Datei angelegt
    Wenn ich die große Seite des Testkörpers seitenweise öffne und die Blockaden des Hauptthreads messe
    Und ich die große Seite verkleinere, vergrößere, verschiebe und neu zeichnen lasse und die Blockaden dabei messe
    Dann stehen die Blockaden beim Zoomen, Verschieben und Neuzeichnen im Bericht
    Und wurde die vereinfachte Fassung des großen Bildschirms schrittweise aufgezeichnet, ohne lange Blockade
    Und zeigt die Zeichenfläche den Inhalt der großen Seite

  @MOQLI-T344 @ui
  Szenario: Ohne Web Worker lädt der Browser die große Datei wie bisher im Hauptthread
    Angenommen der synthetische Testkörper einer großen Bibliothek ist als Datei angelegt
    Wenn ich den Testkörper ohne Web Worker ganz geladen im Viewer öffne und die Blockaden des Hauptthreads messe
    Dann erscheint die erste Seite des Testkörpers ohne Absturz des Tabs
    Und stehen Zeit bis zur ersten Darstellung und längste Blockade des Hauptthreads im Bericht
    Und hat der Hauptthread das Dokument ohne Worker geladen
