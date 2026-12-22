# language: de
@bereich:leistung
Funktionalität: Große Dateien seitenweise bearbeiten – angesehene Seiten ohne Seiten-Y.Doc
  Als Designerin möchte ich in einer sehr großen Datei Seiten zügig öffnen und durchsehen, auch während ich bearbeite.
  Eine Seite, die ich nur ansehe, hält der Browser als einfache Objekte (geladen im Lade-Worker); das Seiten-Doc zum
  Bearbeiten hängt er erst an, wenn ich dort etwas auswähle, ein Zeichenwerkzeug nehme oder etwas ändere. Die erste
  Änderung soll dabei nicht verzögert wirken, Rückgängig funktioniert wie gewohnt, und Änderungen anderer erscheinen
  auch auf einer nur angesehenen Seite. Schalter zurück zum bisherigen Verhalten: `localStorage["moqli.ansicht"]="ydoc"`.
  Leistung (T372): JS-Heap nach Speicherbereinigung und längste Blockade beim Öffnen der großen Seite in beiden Modi;
  30.000 Knoten, 100.000 mit E2E_BIGFILE=1 (docs/19 „Stand Strang W“). T382: Anhängen des Seiten-Docs in Abschnitten
  gegenüber am Stück (`localStorage["moqli.abschnitte"]="0"`, docs/19 „Stand Strang AA“).

  @MOQLI-T372 @ui @leistung
  Szenario: Große Seite zum Bearbeiten öffnen: als Objekte weniger Speicher als mit Seiten-Y.Doc, Messwerte im Bericht
    Angenommen ich bin als Administration angemeldet
    Und der synthetische Testkörper mit einer großen Seite ist als Datei angelegt
    Wenn ich die große Seite im Ansichtsmodus "ydoc" seitenweise bearbeite, eine Ebene wähle und Speicher und Blockaden messe
    Und ich die große Seite im Ansichtsmodus "objekte" seitenweise bearbeite, eine Ebene wähle und Speicher und Blockaden messe
    Dann hält der Browser beim Öffnen im Ansichtsmodus "objekte" weniger als im Modus "ydoc" und die Messwerte stehen im Bericht

  @MOQLI-T382 @ui @leistung
  Szenario: Große Seite zum Bearbeiten anhängen: in Abschnitten statt am Stück, Messwerte im Bericht
    Angenommen ich bin als Administration angemeldet
    Und der synthetische Testkörper mit einer großen Seite ist als Datei angelegt
    Wenn ich die große Seite im Ansichtsmodus "objekte" seitenweise bearbeite, eine Ebene wähle und Speicher und Blockaden messe
    Und ich die große Seite im Ansichtsmodus "objekte am Stück" seitenweise bearbeite, eine Ebene wähle und Speicher und Blockaden messe
    Dann hängt der Browser die große Seite in Abschnitten an, und die Messwerte stehen im Bericht

  @MOQLI-T383 @ui @leistung
  Szenario: Große Seite zum Bearbeiten öffnen: die Szene wird nur einmal ganz aufgebaut
    Angenommen ich bin als Administration angemeldet
    Und der synthetische Testkörper mit einer großen Seite ist als Datei angelegt
    Wenn ich die große Seite im Ansichtsmodus "objekte" seitenweise bearbeite, eine Ebene wähle und Speicher und Blockaden messe
    Dann hat der Browser die große Seite dabei höchstens einmal ganz aufgebaut

  @MOQLI-T373 @ui
  Szenario: Angesehene Seite – Auswahl lädt das Seiten-Doc vorab, Änderung wird gespeichert und lässt sich zurücknehmen
    Angenommen ich bin als Administration angemeldet
    Und eine seitenweise bearbeitete Datei mit der Komponente "Knopf" auf der Seite "Bibliothek" und Instanzen auf "Bildschirm" und "Archiv"
    Wenn ich die seitenweise bearbeitete Datei auf der Seite "Bildschirm" ohne Auswahl bearbeite
    Dann hat mein Browser die Seite "Bildschirm" nicht zum Bearbeiten geladen
    Wenn ich im Ebenenpanel "Start" auswähle
    Dann hat mein Browser die Seite "Bildschirm" zum Bearbeiten geladen
    Wenn ich die Füllung im Inspektor auf "FF0000" setze
    Dann ist der Bildschirm "Start" im Dokument "#ff0000" gefüllt
    Wenn ich die Änderung mit Rückgängig zurücknehme
    Dann ist der Bildschirm "Start" im Dokument "#ffffff" gefüllt

  @MOQLI-T374 @ui
  Szenario: Seiten-Doc lädt langsam – die erste Änderung erscheint sofort und wird nach dem Laden gespeichert
    Angenommen ich bin als Administration angemeldet
    Und eine seitenweise bearbeitete Datei mit der Komponente "Knopf" auf der Seite "Bibliothek" und Instanzen auf "Bildschirm" und "Archiv"
    Und das Laden einer Seite zum Bearbeiten dauert 4 Sekunden
    Wenn ich die seitenweise bearbeitete Datei auf der Seite "Bildschirm" ohne Auswahl bearbeite
    Und ich im Ebenenpanel "Start" auswähle
    Und ich die Füllung im Inspektor auf "FF0000" setze
    Dann zeigt der Inspektor sofort die Füllung "FF0000" und die Statusanzeige „Speichert …“
    Und ist der Bildschirm "Start" im Dokument "#ff0000" gefüllt
    Wenn ich die Änderung mit Rückgängig zurücknehme
    Dann ist der Bildschirm "Start" im Dokument "#ffffff" gefüllt

  @MOQLI-T375 @ui
  Szenario: Änderung einer anderen Person erscheint auf einer nur angesehenen Seite
    Angenommen ich bin als Administration angemeldet
    Und eine seitenweise bearbeitete Datei mit der Komponente "Knopf" auf der Seite "Bibliothek" und Instanzen auf "Bildschirm" und "Archiv"
    Wenn ich die seitenweise bearbeitete Datei auf der Seite "Bildschirm" ohne Auswahl bearbeite
    Und eine andere Person den Bildschirm "Start" in "Startseite" umbenennt
    Dann zeigt das Ebenenpanel die Ebene "Startseite"

  @MOQLI-T376 @ui
  Szenario: Angesehene Seite bei schmalem Fenster bearbeiten
    Angenommen ich bin als Administration angemeldet
    Und eine seitenweise bearbeitete Datei mit der Komponente "Knopf" auf der Seite "Bibliothek" und Instanzen auf "Bildschirm" und "Archiv"
    Und das Browserfenster ist 900 Pixel breit
    Wenn ich die seitenweise bearbeitete Datei auf der Seite "Bildschirm" ohne Auswahl bearbeite
    Dann hat mein Browser die Seite "Bildschirm" nicht zum Bearbeiten geladen
    Wenn ich im Ebenenpanel "Start" auswähle
    Und ich die Füllung im Inspektor auf "00FF00" setze
    Dann ist der Bildschirm "Start" im Dokument "#00ff00" gefüllt
    Und hat mein Browser die Seite "Bildschirm" zum Bearbeiten geladen
