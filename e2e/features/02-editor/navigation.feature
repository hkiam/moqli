# language: de
@bereich:editor
Funktionalität: Editor – Arbeitsmodus, Frame-Vorlagen, Navigation und Kontextmenü der Zeichenfläche
  Als Person, die Oberflächen entwirft, möchte ich zwischen Arbeitsmodi wechseln, Frames aus Gerätevorlagen anlegen,
  mich per Tastatur durch Frames und Seiten bewegen und Ebenen über das Kontextmenü gezielt erreichen.

  Grundlage:
    Angenommen ich bin als Administration angemeldet

  @MOQLI-T230 @smoke @ui
  Szenario: Rechte Leiste folgt dem Arbeitsmodus, Kommentare als eigenes Panel
    Angenommen eine Datei mit den Ebenen:
      | Typ   | Name  | X | Y | B   | H   |
      | Frame | Start | 0 | 0 | 390 | 844 |
    Und ich die Datei öffne
    Und ich die Ebene "Start" in der Ebenenliste auswähle
    Wenn ich auf der Zeichenfläche die Tasten "⇧D" drücke
    Dann ist der Arbeitsmodus "Entwickeln" aktiv
    Und zeigt die rechte Leiste die Überschrift "Aufgaben"
    Wenn ich auf der Zeichenfläche die Tasten "⌥1" drücke
    Dann ist der Arbeitsmodus "Entwerfen" aktiv
    Und zeigt der Inspektor im Feld "Name der Ebene" den Wert "Start"
    Wenn ich auf der Zeichenfläche die Tasten "C" drücke
    Dann zeigt die rechte Leiste das Panel "Kommentare" mit Schließen-Knopf
    Wenn ich auf der Zeichenfläche die Tasten "V" drücke
    Dann zeigt die rechte Leiste kein Panel "Kommentare"
    Und zeigt der Inspektor im Feld "Name der Ebene" den Wert "Start"

  @MOQLI-T235 @ui
  Szenario: Frame aus einer Vorlage im Querformat anlegen
    Angenommen eine Datei mit den Ebenen:
      | Typ   | Name  | X | Y | B   | H   |
      | Frame | Start | 0 | 0 | 390 | 844 |
    Und ich die Datei öffne
    Wenn ich auf der Zeichenfläche die Tasten "F" drücke
    Dann zeigt die rechte Leiste die Überschrift "Frame-Vorlagen"
    Wenn ich in den Frame-Vorlagen nach "pro max" suche
    Dann bieten die Frame-Vorlagen genau "iPhone 17 Pro Max 440 × 956, iPhone 16 Pro Max 440 × 956" an
    Wenn ich in den Frame-Vorlagen die Ausrichtung "Quer" wähle
    Und ich in den Frame-Vorlagen auf "iPhone 17 Pro Max" klicke
    Dann ist in der Ebenenliste die Ebene "iPhone 17 Pro Max" ausgewählt
    Und hat die Ebene "iPhone 17 Pro Max" die Größe 956 × 440
    Wenn ich auf der Zeichenfläche die Tasten "⌘Z" drücke
    Dann gibt es im Dokument keine Ebene "iPhone 17 Pro Max"
    Und steht in der Ebenenliste die Ebene "Start"

  @MOQLI-T244 @ui
  Szenario: Zoom-Menü mit Eingabe, N/⇧N durch Frames, Seitenwechsel und Auswahl beim Rückgängig
    Angenommen eine Datei mit den Ebenen:
      | Typ      | Name   | X    | Y | B   | H   | Seite   | Füllung |
      | Frame    | Start  | 0    | 0 | 390 | 844 |         | #3366ff |
      | Frame    | Liste  | 500  | 0 | 390 | 844 |         | #ff3333 |
      | Frame    | Detail | 1000 | 0 | 390 | 844 |         | #33aa33 |
      | Rechteck | Notiz  | 0    | 0 | 100 | 100 | Seite 2 |         |
    Und ich die Datei öffne
    Wenn ich auf die Zoomanzeige klicke
    Dann enthält das Zoom-Menü die Einträge "Vergrößern, Verkleinern, Alles zeigen, Zoom 50 %, Zoom 100 %, Zoom 200 %, Nächster Frame, Voriger Frame, Vorige Seite, Nächste Seite"
    Wenn ich im Zoom-Menü "125" eingebe und mit ↩ bestätige
    Dann zeigt die Zoomanzeige "125 %"
    Wenn ich die Ebene "Start" in der Ebenenliste auswähle
    Und ich auf der Zeichenfläche die Tasten "N" drücke
    Dann zeigt die Zeichenfläche in der Mitte die Farbe "#ff3333"
    Wenn ich die Auswahl aufhebe
    Und ich auf der Zeichenfläche die Tasten "N" drücke
    Dann zeigt die Zeichenfläche in der Mitte die Farbe "#33aa33"
    Wenn ich auf der Zeichenfläche die Tasten "⇧N" drücke
    Dann zeigt die Zeichenfläche in der Mitte die Farbe "#ff3333"
    Wenn ich die Ebene "Liste" in der Ebenenliste auswähle
    Und ich im Inspektor im Feld "X" "600" eingebe
    Und ich die Auswahl aufhebe
    Und ich auf der Zeichenfläche die Tasten "⌘Z" drücke
    Dann hat die Ebene "Liste" den X-Wert 500
    Und ist in der Ebenenliste die Ebene "Liste" ausgewählt
    Wenn ich auf der Zeichenfläche die Tasten "Bild ↓" drücke
    Dann ist in der Seitenliste die Seite "Seite 2" geöffnet
    Wenn ich auf der Zeichenfläche die Tasten "Bild ↑" drücke
    Dann ist in der Seitenliste die Seite "Seite 1" geöffnet

  @MOQLI-T245 @ui
  Szenario: Kontextmenü der Zeichenfläche: Ebene wählen und auf eine andere Seite verschieben
    Angenommen eine Datei mit den Ebenen:
      | Typ      | Name   | X  | Y  | B   | H   | in    | Seite   | Text  |
      | Frame    | Karte  | 0  | 0  | 300 | 200 |       |         |       |
      | Rechteck | Fläche | 10 | 10 | 200 | 100 | Karte |         |       |
      | Text     | Titel  | 20 | 40 |     |     | Karte |         | Titel |
      | Rechteck | Notiz  | 0  | 0  | 100 | 100 |       | Seite 2 |       |
    Und ich die Datei öffne
    Und die Zeichenfläche zeigt die Ebenen "Karte" groß
    Wenn ich mit der rechten Maustaste auf der Zeichenfläche auf die Ebene "Titel" klicke
    Dann listet das Untermenü "Ebene wählen" die Ebenen "Titel, Fläche, Karte"
    Wenn ich im geöffneten Untermenü "Fläche" wähle
    Dann sind in der Ebenenliste genau die Ebenen "Fläche" ausgewählt
    Wenn ich die Ebene "Karte" in der Ebenenliste auswähle
    Und ich mit der rechten Maustaste auf die Ebene "Karte" in der Ebenenliste klicke
    Und ich im Kontextmenü "Auf Seite verschieben" › "Seite 2" wähle
    Dann erscheint im Editor die Meldung "Ebene auf „Seite 2“ verschoben."
    Und bietet die Meldung im Editor die Schaltfläche "Zur Seite" an
    Und liegt auf der Seite "Seite 2" die Ebene "Karte"
    Und liegt auf der Seite "Seite 1" keine Ebene "Karte"
    Wenn ich auf der Zeichenfläche die Tasten "⌘Z" drücke
    Dann liegt auf der Seite "Seite 1" die Ebene "Karte"

  @MOQLI-T236 @ui
  Szenario: Ebenenleiste: ⌥L klappt alle Ebenen zu, die Suche zeigt Treffer mit Pfad
    Angenommen eine Datei mit den Ebenen:
      | Typ      | Name   | X  | Y  | B   | H   | in    |
      | Frame    | Karte  | 0  | 0  | 300 | 200 |       |
      | Rechteck | Fläche | 10 | 10 | 100 | 100 | Karte |
    Und ich die Datei öffne
    Wenn ich die Ebene "Karte" in der Ebenenliste auswähle
    Und ich auf der Zeichenfläche die Tasten "↩" drücke
    Dann sind in der Ebenenliste genau die Ebenen "Fläche" ausgewählt
    Und ist in der Ebenenliste die Ebene "Karte" aufgeklappt
    Wenn ich auf der Zeichenfläche die Tasten "⌥L" drücke
    Dann ist in der Ebenenliste keine Ebene aufgeklappt
    Wenn ich in der Ebenenleiste nach "Fläche" suche
    Dann zeigt die Ebenenleiste den Treffer "Fläche" mit dem Pfad "Karte"
