# language: de
@bereich:versionen
Funktionalität: Branches anlegen, vergleichen, prüfen und zusammenführen
  Als Person, die eine Datei weiterentwickelt, möchte ich Änderungen in einem Branch ausprobieren, prüfen lassen
  und erst danach in die Hauptdatei übernehmen.

  Grundlage:
    Angenommen ich bin als Administration angemeldet
    Und die Datei "Branch-Test" enthält das Rechteck "Hintergrund" in "grün"
    Und der Stand ist als Version "Basis" gespeichert

  @MOQLI-T126 @smoke @ui
  Szenario: Branch anlegen und darin arbeiten
    Angenommen ich habe die Datei im Bearbeitungsmodus geöffnet
    Und ich wechsle mit ⌥4 in den Arbeitsmodus „Entwickeln“
    Wenn ich in der Werkzeugleiste links auf „Branches“ klicke
    Dann öffnet sich das Branch-Panel "Branches"
    Wenn ich als Titel des Branches "Neue Navigation" eingebe und Enter drücke
    Dann erscheint die Meldung "Branch angelegt"
    Und zeigt der Editor die Branch-Datei mit dem Kennzeichen "Branch" im Kopf
    Wenn ich im Kopf auf das Branch-Kennzeichen klicke
    Dann öffnet sich das Branch-Panel "Branch „Neue Navigation“" mit dem Status "In Arbeit"

  @MOQLI-T127 @ui
  Szenario: Änderungen im Branch gegenüber der Hauptdatei ansehen
    Angenommen es gibt den Branch "Neue Navigation", in dem das Rechteck "Hintergrund" "blau" ist
    Und ich habe den Branch im Editor geöffnet
    Wenn ich im Kopf auf das Branch-Kennzeichen klicke
    Dann zeigt der Branch-Reiter "Im Branch (1)" den Eintrag "Hintergrund" mit dem Kennzeichen "geändert" und dem Feld "Füllung"
    Und meldet der Branch-Reiter "Konflikte (0)" "Keine Konflikte – beide Seiten haben verschiedene Dinge geändert."
    Und ist die Branch-Schaltfläche "Hauptdatei einholen" deaktiviert

  @MOQLI-T128 @ui
  Szenario: Review für einen Branch anfragen
    Angenommen es gibt den Branch "Neue Navigation", in dem das Rechteck "Hintergrund" "blau" ist
    Und ich habe den Branch im Editor geöffnet
    Und ich habe über das Branch-Kennzeichen das Branch-Panel geöffnet
    Wenn ich den Branch-Reiter "Review (0)" wähle
    Und ich als Kommentar zum Review "Bitte Abstände prüfen" eingebe
    Und ich auf "Review anfragen" klicke
    Dann erscheint die Meldung "Review angefragt"
    Und lautet der Status im Branch-Panel "Im Review"
    Und zeigt der Editor die Branch-Datei mit dem Kennzeichen "im Review" im Kopf

  @MOQLI-T129 @ui
  Szenario: Branch in die Hauptdatei zusammenführen
    Angenommen es gibt den Branch "Neue Navigation", in dem das Rechteck "Hintergrund" "blau" ist
    Und ich habe den Branch im Editor geöffnet
    Und ich habe über das Branch-Kennzeichen das Branch-Panel geöffnet
    Wenn ich im Branch-Panel auf "Zusammenführen" klicke
    Dann fragt Moqli, ob der Branch in die Hauptdatei übernommen werden soll
    Wenn ich das Zusammenführen bestätige
    Dann erscheint die Meldung "Zusammengeführt"
    Und lautet der Status im Branch-Panel "Zusammengeführt" mit dem Hinweis auf die neue Version der Hauptdatei
    Wenn ich im Branch-Panel auf "Hauptdatei öffnen" klicke
    Dann ist in der Hauptdatei das Rechteck "Hintergrund" "blau"

  @MOQLI-T271 @ui
  Szenario: Branches in allen Modi, Bildvergleich vorher/nachher, Prüfende wählen mit Glocke
    Angenommen es gibt den Branch "Farbe", in dem das Rechteck "Hintergrund" "blau" ist
    Und "Anna" darf die Datei bearbeiten
    Und ich habe die Datei im Modus "Prüfen" geöffnet
    Wenn ich in der Werkzeugleiste links auf „Branches“ klicke
    Und ich in der Branch-Liste den Branch "Farbe" öffne
    Dann steht "Seite 1 / Hintergrund" unter "Im Branch" mit einem Knopf zum Bildvergleich
    Wenn ich den Bildvergleich für "Seite 1 / Hintergrund" öffne
    Dann zeigt der Bildvergleich vorher und nachher mit Schieber und Differenz
    Wenn ich den Bildvergleich schließe
    Und ich den Branch-Reiter "Review (0)" wähle
    Und ich "Anna" als Prüfende wähle und auf "Review anfragen" klicke
    Dann meldet Moqli, dass die prüfende Person die Anfrage in der Glocke sieht und keine E-Mail verschickt wurde
    Und zählt die Glocke von "Anna" eine Review-Anfrage
    Und trägt der Branch "Farbe" in der Branch-Liste von "Anna" das Kennzeichen "Dein Review"

  @MOQLI-T420 @ui
  Szenario: Nach dem Zusammenführen in eine Bibliothek führt Moqli zum Veröffentlichen
    Angenommen die Hauptdatei ist als Bibliothek veröffentlicht
    Und es gibt den Branch "Neue Farbe", in dem das Rechteck "Hintergrund" "blau" ist
    Und ich habe den Branch im Editor geöffnet
    Und ich habe über das Branch-Kennzeichen das Branch-Panel geöffnet
    Wenn ich im Branch-Panel auf "Zusammenführen" klicke
    Und ich das Zusammenführen bestätige
    Dann weist das Branch-Panel darauf hin, dass die Änderungen erst nach dem Veröffentlichen ankommen
    Wenn ich im Branch-Panel auf "Hauptdatei öffnen und veröffentlichen" klicke
    Dann ist in der Hauptdatei der Bereich „Bibliotheken“ offen
