# language: de
@bereich:ebenen
Funktionalität: Ebenen – Ordnung auf der Seite: nach Position sortieren und Überlappungen bemerken
  Als Person, die Oberflächen entwirft, möchte ich die Ebenenliste in Leserichtung ordnen und erfahren, wenn ein Frame
  einen Nachbarn überdeckt, damit Seiten auch für Agenten und Entwickler nachvollziehbar aufgebaut bleiben.

  Grundlage:
    Angenommen ich bin als Administration angemeldet

  @MOQLI-T291 @ui
  Szenario: Ebenen der Seite über das Seitenmenü nach Position sortieren
    Angenommen eine Datei mit den Ebenen:
      | Typ   | Name | X   | Y   | B   | H   |
      | Frame | C    | 0   | 300 | 200 | 200 |
      | Frame | A    | 0   | 0   | 200 | 200 |
      | Frame | B    | 300 | 0   | 200 | 200 |
    Und ich die Datei öffne
    Und zeigt die Ebenenliste oben die Ebenen "B, A, C"
    Wenn ich mit der rechten Maustaste auf die Seite "Seite 1" klicke
    Und ich im Kontextmenü "Ebenen nach Position sortieren" wähle
    Dann erscheint im Editor die Meldung "3 Ebenen nach Position sortiert. ⌘Z macht es rückgängig."
    Und zeigt die Ebenenliste oben die Ebenen "A, B, C"
    Und liegt im Dokument "A" vor "B"
    Und hat die Ebene "C" die Lage 0, 300 und die Größe 200 × 200
    Wenn ich auf der Zeichenfläche die Tasten "⌘Z" drücke
    Dann zeigt die Ebenenliste oben die Ebenen "B, A, C"

  @MOQLI-T292 @ui
  Szenario: Hinweis, wenn ein verschobener Frame einen Nachbarn überdeckt
    Angenommen eine Datei mit den Ebenen:
      | Typ   | Name  | X   | Y | B   | H   |
      | Frame | Start | 0   | 0 | 200 | 200 |
      | Frame | Liste | 400 | 0 | 200 | 200 |
    Und ich die Datei öffne
    Wenn ich die Ebene "Start" in der Ebenenliste auswähle
    Und ich im Inspektor im Feld "X" "300" eingebe
    Dann erscheint im Editor die Meldung "„Start“ überdeckt jetzt „Liste“ um 100 × 200 px – verschieben oder in eine eigene Section legen."
