# language: de
@bereich:editor
Funktionalität: Editor – Inspektor in Abschnitten, Schrift, Zahlenfelder und Seite ohne Auswahl
  Als Person, die Oberflächen entwirft, möchte ich Eigenschaften im Inspektor schnell finden, Werte rechnen oder ziehen
  und ohne Auswahl die Seite selbst einstellen, damit ich präzise arbeite, ohne zu suchen.

  Grundlage:
    Angenommen ich bin als Administration angemeldet

  @MOQLI-T231 @ui
  Szenario: Inspektor in Abschnitten: Drehen um 90°, Rückgängig mit Fokus im Inspektor und Mischmodus als Menü
    Angenommen eine Datei mit den Ebenen:
      | Typ      | Name  | X | Y | B   | H   | Füllung |
      | Rechteck | Karte | 0 | 0 | 200 | 100 | #ffffff |
    Und ich die Datei öffne
    Wenn ich die Ebene "Karte" in der Ebenenliste auswähle
    Dann zeigt der Inspektor die Abschnitte "Ebene, Position, Layout, Darstellung, Füllung" in dieser Reihenfolge
    Wenn ich im Inspektor auf "Um 90° nach rechts drehen" klicke
    Dann ist die Ebene "Karte" im Dokument um 90° im Uhrzeigersinn gedreht
    Und zeigt der Inspektor im Feld "Drehung" den Wert "-90"
    Wenn ich die Tasten "⌘Z" drücke
    Dann ist die Ebene "Karte" im Dokument nicht gedreht
    Wenn ich im Inspektor den Mischmodus der Ebene auf "Multiplizieren" stelle
    Dann nennt der Inspektor als Mischmodus der Ebene "Multiplizieren"
    Und hat die Ebene "Karte" im Dokument den Mischmodus "multiply"

  @MOQLI-T232 @ui
  Szenario: Schriftwahl mit Suche und „Zuletzt verwendet“, Laufweite in px oder %
    Angenommen eine Datei mit den Ebenen:
      | Typ  | Name        | X | Y | Text        | Schriftgröße |
      | Text | Überschrift | 0 | 0 | Überschrift | 32           |
    Und ich die Datei öffne
    Wenn ich die Ebene "Überschrift" in der Ebenenliste auswähle
    Und ich im Inspektor die Schriftwahl öffne
    Dann hat in der Schriftwahl das Suchfeld "Schrift suchen" den Fokus
    Und gliedert sich die Schriftliste in "In dieser Datei, Alle Schriften"
    Wenn ich in der Schriftwahl "robo" tippe und mit ↩ bestätige
    Dann hat der Text "Überschrift" im Dokument die Schrift "Roboto"
    Wenn ich im Inspektor die Schriftwahl öffne
    Dann steht in der Schriftliste "Roboto" als erster Eintrag unter „Zuletzt verwendet“
    Wenn ich die Tasten "Esc" drücke
    Und ich im Inspektor die Einheit der Laufweite auf "px" umschalte
    Und ich im Inspektor im Feld "Laufweite in px" "2" eingebe
    Dann hat der Text "Überschrift" im Dokument die Laufweite "2 px"
    Wenn ich im Inspektor die Einheit der Laufweite auf "%" umschalte
    Dann zeigt der Inspektor im Feld "Laufweite in %" den Wert "6.25"
    Und hat der Text "Überschrift" im Dokument die Laufweite "6,25 %"

  @MOQLI-T233 @ui
  Szenario: Zahlenfelder rechnen (*2, +16 bei „Gemischt“) und lassen sich am Feldnamen ziehen
    Angenommen eine Datei mit den Ebenen:
      | Typ      | Name | X   | Y | B   | H   |
      | Rechteck | A    | 0   | 0 | 100 | 100 |
      | Rechteck | B    | 300 | 0 | 150 | 100 |
    Und ich die Datei öffne
    Wenn ich die Ebene "A" in der Ebenenliste auswähle
    Und ich im Inspektor im Feld "B" "*2" eingebe
    Dann hat die Ebene "A" die Breite 200
    Wenn ich die Ebenen "A, B" in der Ebenenliste auswähle
    Dann zeigt der Inspektor im Feld "B" den Platzhalter "Gemischt"
    Wenn ich im Inspektor im Feld "B" "+16" eingebe
    Dann hat die Ebene "A" die Breite 216
    Und hat die Ebene "B" die Breite 166
    Wenn ich die Ebene "A" in der Ebenenliste auswähle
    Und ich mir die Lage der Ebene "A" merke
    Und ich im Inspektor den Feldnamen "X" um 40 px nach rechts ziehe
    Dann liegt die Ebene "A" etwa 40 px weiter rechts als gemerkt
    Wenn ich auf der Zeichenfläche die Tasten "⌘Z" drücke
    Dann liegt die Ebene "A" wieder an der gemerkten Stelle

  @MOQLI-T234 @ui
  Szenario: Ohne Auswahl zeigt der Inspektor die Seite: Hintergrund ändern, rückgängig machen und Seite exportieren
    Angenommen eine Datei mit den Ebenen:
      | Typ   | Name  | X   | Y | B   | H   | Füllung |
      | Frame | Start | 0   | 0 | 200 | 200 | #3366ff |
      | Frame | Liste | 300 | 0 | 200 | 200 | #ff3333 |
    Und ich die Datei öffne
    Dann zeigt die rechte Leiste die Überschrift "Seite 1"
    Und zeigt der Inspektor die Abschnitte "Seite, Lokale Variablen, Lokale Stile, Export" in dieser Reihenfolge
    Wenn ich im Inspektor im Feld "Hintergrund (Hex)" "#202020" eingebe
    Dann hat die Seite im Dokument den Hintergrund "#202020"
    Und zeigt die Zeichenfläche an einer leeren Stelle die Farbe "#202020"
    Wenn ich auf der Zeichenfläche die Tasten "⌘Z" drücke
    Dann zeigt der Inspektor im Feld "Hintergrund (Hex)" den Wert "#f5f5f5"
    Und zeigt die Zeichenfläche an einer leeren Stelle die Farbe "#f5f5f5"
    Wenn ich im Inspektor auf "Export-Einstellung hinzufügen" klicke
    Und ich im Inspektor auf "Seite exportieren" klicke und den Download abwarte
    Dann ist der Download ein PNG-Bild von mindestens 500 × 200 px
