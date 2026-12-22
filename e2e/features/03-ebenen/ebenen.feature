# language: de
@bereich:ebenen
Funktionalität: Ebenen – benennen, ausblenden, sperren, ordnen und gruppieren
  Als Person, die Oberflächen entwirft, möchte ich Ebenen in der Ebenenliste benennen, ausblenden, sperren,
  umsortieren und zusammenfassen, damit auch große Entwürfe übersichtlich und sicher bearbeitbar bleiben.

  Grundlage:
    Angenommen ich bin als Administration angemeldet

  @MOQLI-T27 @smoke @ui
  Szenario: Ebene per Doppelklick im Ebenenpanel umbenennen
    Angenommen eine Datei mit den Ebenen:
      | Typ      | Name       | X | Y | B   | H   |
      | Rechteck | Rechteck 1 | 0 | 0 | 100 | 100 |
    Und ich die Datei öffne
    Wenn ich die Ebene "Rechteck 1" in der Ebenenliste auswähle
    Und ich in der Ebenenliste doppelt auf den Namen "Rechteck 1" klicke
    Dann erscheint in der Ebenenliste ein Namensfeld mit dem markierten Namen "Rechteck 1"
    Wenn ich im Namensfeld der Ebene "Karte Hintergrund" eingebe und mit ↩ bestätige
    Dann steht in der Ebenenliste die Ebene "Karte Hintergrund"
    Und steht im Inspektor im Feld „Name der Ebene“ "Karte Hintergrund"
    Und gibt es im Dokument 1 Ebenen mit dem Namen "Karte Hintergrund"
    Wenn ich auf der Zeichenfläche die Tasten "⌘Z" drücke
    Dann steht in der Ebenenliste die Ebene "Rechteck 1"
    Und gibt es im Dokument 1 Ebenen mit dem Namen "Rechteck 1"

  @MOQLI-T28 @ui
  Szenario: Ebene im Ebenenpanel aus- und einblenden
    Angenommen eine Datei mit den Ebenen:
      | Typ      | Name  | X | Y | B   | H   | Füllung |
      | Rechteck | Karte | 0 | 0 | 200 | 200 | #3366ff |
    Und ich die Datei öffne
    Und die Zeichenfläche zeigt die Ebenen "Karte" groß
    Wenn ich in der Ebenenliste in der Zeile "Karte" auf "Ausblenden" klicke
    Dann zeigt die Zeichenfläche in der Mitte der Ebene "Karte" den Seitenhintergrund "#f5f5f5"
    Und bietet die Zeile "Karte" in der Ebenenliste "Einblenden" an
    Und ist die Ebene "Karte" im Dokument ausgeblendet
    Wenn ich die Ebene "Karte" in der Ebenenliste auswähle
    Und ich auf der Zeichenfläche die Tasten "⇧⌘H" drücke
    Dann ist die Ebene "Karte" auf der Zeichenfläche mit "#3366ff" gefüllt
    Und ist die Ebene "Karte" im Dokument sichtbar

  @MOQLI-T29 @ui
  Szenario: Gesperrte Ebene lässt sich auf der Fläche nicht verschieben
    Angenommen eine Datei mit den Ebenen:
      | Typ      | Name  | X | Y | B   | H   |
      | Rechteck | Karte | 0 | 0 | 200 | 200 |
    Und ich die Datei öffne
    Und ich mir die Bildschirmlage der Ebene "Karte" merke
    Und ich mir die Lage der Ebene "Karte" merke
    Wenn ich in der Ebenenliste in der Zeile "Karte" auf "Sperren" klicke
    Dann bietet die Zeile "Karte" in der Ebenenliste "Entsperren" an
    Und ist die Ebene "Karte" im Dokument gesperrt
    Wenn ich die Ebene "Karte" an der gemerkten Bildschirmlage um 80 px nach rechts ziehe
    Dann liegt die Ebene "Karte" wieder an der gemerkten Stelle
    Wenn ich in der Ebenenliste in der Zeile "Karte" auf "Entsperren" klicke
    Und ich die Ebene "Karte" an der gemerkten Bildschirmlage um 80 px nach rechts ziehe
    Dann liegt die Ebene "Karte" etwa 80 px weiter rechts als gemerkt

  @MOQLI-T30 @ui
  Szenario: Ebenen im Ebenenpanel per Ziehen umsortieren
    Angenommen eine Datei mit den Ebenen:
      | Typ      | Name    | X   | Y   | B   | H   | Füllung |
      | Rechteck | Karte   | 0   | 0   | 200 | 200 | #3366ff |
      | Ellipse  | Ellipse | 100 | 100 | 200 | 200 | #ff3333 |
    Und ich die Datei öffne
    Und die Zeichenfläche zeigt die Ebenen "Karte, Ellipse" groß
    Und steht in der Ebenenliste "Ellipse" vor "Karte"
    Wenn ich in der Ebenenliste die Zeile "Karte" auf die obere Hälfte der Zeile "Ellipse" ziehe
    Dann steht in der Ebenenliste "Karte" vor "Ellipse"
    Und liegt im Dokument "Karte" vor "Ellipse"
    Und zeigt die Zeichenfläche im überlappenden Bereich von "Karte" und "Ellipse" die Farbe "#3366ff"
    Wenn ich auf der Zeichenfläche die Tasten "⌘Z" drücke
    Dann steht in der Ebenenliste "Ellipse" vor "Karte"
    Und liegt im Dokument "Ellipse" vor "Karte"

  @MOQLI-T31 @ui
  Szenario: Auswahl mit ⌘G gruppieren und mit ⇧⌘G auflösen
    Angenommen eine Datei mit den Ebenen:
      | Typ      | Name | X   | Y | B   | H   |
      | Rechteck | A    | 0   | 0 | 100 | 100 |
      | Rechteck | B    | 200 | 0 | 100 | 100 |
    Und ich die Datei öffne
    Und die Ebenen "A, B" sind in der Ebenenliste ausgewählt
    Wenn ich auf der Zeichenfläche die Tasten "⌘G" drücke
    Dann ist in der Ebenenliste die Ebene "Gruppe 1" ausgewählt
    Und ist in der Ebenenliste die Ebene "Gruppe 1" aufgeklappt mit den Kindern "A, B"
    Und liegen "A, B" im Dokument in der Ebene "Gruppe 1" vom Typ "Gruppe"
    Wenn ich auf der Zeichenfläche die Tasten "⇧⌘G" drücke
    Dann steht in der Ebenenliste keine Ebene "Gruppe 1"
    Und liegen "A, B" im Dokument direkt auf der Seite
    Und hat die Ebene "A" die Lage 0, 0 und die Größe 100 × 100
    Und hat die Ebene "B" die Lage 200, 0 und die Größe 100 × 100

  @MOQLI-T32 @ui
  Szenariogrundriss: Frame um Auswahl und Section um Auswahl anlegen
    Angenommen eine Datei mit den Ebenen:
      | Typ      | Name | X   | Y  | B   | H   |
      | Rechteck | A    | 0   | 0  | 100 | 100 |
      | Rechteck | B    | 200 | 50 | 100 | 100 |
    Und ich die Datei öffne
    Und die Ebenen "A, B" sind in der Ebenenliste ausgewählt
    Wenn ich auf der Zeichenfläche die Tasten "<Kürzel>" drücke
    Dann ist in der Ebenenliste die Ebene "<Name>" aufgeklappt mit den Kindern "A, B"
    Und liegen "A, B" im Dokument in der Ebene "<Name>" vom Typ "<Typ>"
    Und umschließt die Ebene "<Name>" die Ebenen "A, B" <Umriss>
    Wenn ich auf der Zeichenfläche die Tasten "⌘Z" drücke
    Dann steht in der Ebenenliste keine Ebene "<Name>"
    Und liegen "A, B" im Dokument direkt auf der Seite

    Beispiele:
      | Kürzel | Name      | Typ     | Umriss    |
      | ⌥⌘G    | Frame 1   | Frame   | genau     |
      | ⌥⌘S    | Section 1 | Section | mit Rand  |

  @MOQLI-T33 @ui
  Szenario: Stapel-Umbenennen der Auswahl mit Muster
    Angenommen eine Datei mit den Ebenen:
      | Typ      | Name | X   | Y | B   | H   |
      | Rechteck | A    | 0   | 0 | 100 | 100 |
      | Rechteck | B    | 200 | 0 | 100 | 100 |
      | Rechteck | C    | 400 | 0 | 100 | 100 |
    Und ich die Datei öffne
    Und die Ebenen "A, B, C" sind in der Ebenenliste ausgewählt
    Wenn ich auf der Zeichenfläche die Tasten "⌘F" drücke
    Und ich im Fenster „Suchen und Ersetzen“ die Option "Ebenennamen" wähle
    Dann zeigt das Fenster „Suchen und Ersetzen“ "3 gewählte Ebene(n) umbenennen"
    Wenn ich im Fenster „Suchen und Ersetzen“ im Feld "Ersetzen durch" "Karte/{nn}" eingebe
    Und ich im Fenster „Suchen und Ersetzen“ auf "Umbenennen" klicke
    Dann erscheint im Editor die Meldung "3 Ebene(n) umbenannt."
    Und steht in der Ebenenliste die Ebene "Karte/01"
    Und steht in der Ebenenliste die Ebene "Karte/02"
    Und steht in der Ebenenliste die Ebene "Karte/03"
    Und gibt es im Dokument 1 Ebenen mit dem Namen "Karte/03"

  # Rückmeldungen vom 23.11.2026 („Komponenten nicht einsehbar“, „Markierung im Baum bei Doppelklick in der Vorschau“)
  @MOQLI-T404 @ui
  Szenario: Doppelklick auf der Fläche geht in eine Instanz hinein und die Ebenenliste zeigt ihren Inhalt
    Angenommen eine Datei mit dem Bildschirm "Start", darin eine Instanz "Karte im Start" mit Kopf und Titel, und 60 weiteren Ebenen
    Und ich die Datei im Bearbeiten-Modus öffne
    Und ich den Bildschirm "Start" auf der Fläche einpasse
    Und ich die Ebenenliste nach oben scrolle
    Wenn ich auf der Fläche auf den Kopf der Karte doppelklicke
    Dann ist in der Ebenenliste "Karte im Start" gewählt, sichtbar und auf Ebene 3
    Wenn ich die Ebenenliste nach oben scrolle
    Und ich auf der Fläche auf den Kopf der Karte doppelklicke
    Dann ist in der Ebenenliste "Kopf" gewählt, sichtbar und auf Ebene 4
    Und ist in der Ebenenliste die Instanz "Karte im Start" aufgeklappt mit "Kopf" und "Fläche"
    Wenn ich die Ebenenliste nach oben scrolle
    Und ich auf der Fläche auf den Kopf der Karte doppelklicke
    Dann ist in der Ebenenliste "Knopf" gewählt, sichtbar und auf Ebene 5
    Wenn ich die Ebenenliste nach oben scrolle
    Und ich auf der Fläche auf den Kopf der Karte doppelklicke
    Dann ist in der Ebenenliste "Grund" gewählt, sichtbar und auf Ebene 6

  @MOQLI-T405 @ui
  Szenario: Doppelklick auf ein Element einer Mehrfachauswahl geht in dieses hinein
    Angenommen eine Datei mit dem Bildschirm "Start", darin eine Instanz "Karte im Start" mit Kopf und Titel, und 60 weiteren Ebenen
    Und ich die Datei im Bearbeiten-Modus öffne
    Und ich den Bildschirm "Start" auf der Fläche einpasse
    Und ich in der Ebenenliste "Inhalt" und dazu "Seitenleiste" wähle
    Wenn ich die Ebenenliste nach oben scrolle
    Und ich auf der Fläche auf den Kopf der Karte doppelklicke
    Dann ist in der Ebenenliste "Karte im Start" gewählt, sichtbar und auf Ebene 3
