# language: de
@bereich:zusammenarbeit
Funktionalität: Seitenweise bearbeitete Datei – fremde Änderungen auf angesehenen Seiten ohne Seiten-Doc
  Als Designerin sehe ich in einer großen Datei oft nur zu, während andere eine Seite bearbeiten. Mein Browser soll
  ihre Änderungen zeigen, ohne die ganze Seite zum Bearbeiten zu laden (der Server schickt nur die geänderten Ebenen),
  und eine Seite, an der ich eine Weile nichts mehr tue, wieder abgeben. Bearbeiten muss danach wie gewohnt gehen
  (docs/19, Phase 6, Strang AH). Schalter zum Vergleich: `localStorage["moqli.zuschauer"]="0"`, Ruhezeit in Sekunden:
  `localStorage["moqli.ruhezeit"]`.

  Grundlage:
    Angenommen ich bin als Administration angemeldet
    Und eine seitenweise bearbeitete Datei mit der Komponente "Knopf" auf der Seite "Bibliothek" und Instanzen auf "Bildschirm" und "Archiv"

  @MOQLI-T393 @ui
  Szenario: Änderung einer anderen Person erscheint als geänderte Ebene, danach bearbeite ich die Seite selbst
    Wenn ich die seitenweise bearbeitete Datei auf der Seite "Bildschirm" ohne Auswahl bearbeite
    Und eine andere Person den Bildschirm "Start" in "Startseite" umbenennt
    Dann zeigt das Ebenenpanel die Ebene "Startseite"
    Und hat mein Browser die Änderung als geänderte Ebenen bekommen
    Und hat mein Browser die Seite "Bildschirm" nicht zum Bearbeiten geladen
    Wenn ich im Ebenenpanel "Startseite" auswähle
    Dann hat mein Browser die Seite "Bildschirm" zum Bearbeiten geladen
    Wenn ich die Füllung im Inspektor auf "FF0000" setze
    Dann ist der Bildschirm "Startseite" im Dokument "#ff0000" gefüllt
    Wenn ich die Änderung mit Rückgängig zurücknehme
    Dann ist der Bildschirm "Startseite" im Dokument "#ffffff" gefüllt

  @MOQLI-T394 @ui
  Szenario: Seite ohne eigene Änderungen nach der Ruhezeit abgeben; fremde und eigene Änderungen gehen weiter
    Angenommen angesehene Seiten gibt mein Browser nach 2 Sekunden Ruhe wieder ab
    Wenn ich die seitenweise bearbeitete Datei auf der Seite "Bildschirm" ohne Auswahl bearbeite
    Und ich im Ebenenpanel "Start" auswähle
    Dann hält mein Browser die Seite "Bildschirm" zum Bearbeiten
    Wenn ich die Auswahl aufhebe
    Dann gibt mein Browser die Seite "Bildschirm" nach der Ruhezeit wieder ab
    Wenn eine andere Person den Bildschirm "Start" in "Startseite" umbenennt
    Dann zeigt das Ebenenpanel die Ebene "Startseite"
    Und hält mein Browser die Seite "Bildschirm" dafür nicht wieder zum Bearbeiten
    Wenn ich im Ebenenpanel "Startseite" auswähle
    Und ich die Füllung im Inspektor auf "00FF00" setze
    Dann ist der Bildschirm "Startseite" im Dokument "#00ff00" gefüllt
    Und hält mein Browser die Seite "Bildschirm" zum Bearbeiten

  @MOQLI-T400 @ui
  Szenario: Zuschauen bei schmalem Fenster
    Angenommen das Browserfenster ist 900 Pixel breit
    Wenn ich die seitenweise bearbeitete Datei auf der Seite "Bildschirm" ohne Auswahl bearbeite
    Und eine andere Person den Bildschirm "Start" in "Startseite" umbenennt
    Dann zeigt das Ebenenpanel die Ebene "Startseite"
    Und hat mein Browser die Seite "Bildschirm" nicht zum Bearbeiten geladen

  @MOQLI-T406 @ui
  Szenario: Eine bestehende Auswahl hält die Seite zum Bearbeiten, auch über die Ruhezeit hinaus
    Angenommen angesehene Seiten gibt mein Browser nach 2 Sekunden Ruhe wieder ab
    Wenn ich die seitenweise bearbeitete Datei auf der Seite "Bildschirm" ohne Auswahl bearbeite
    Und ich im Ebenenpanel "Start" auswähle
    Dann hält mein Browser die Seite "Bildschirm" auch nach der Ruhezeit zum Bearbeiten
    Wenn ich die Füllung im Inspektor auf "0000FF" setze
    Dann ist der Bildschirm "Start" im Dokument "#0000ff" gefüllt
    Und hat mein Browser die Seite "Bildschirm" dafür nur einmal zum Bearbeiten angehängt
