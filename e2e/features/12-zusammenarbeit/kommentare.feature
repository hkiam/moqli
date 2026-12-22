# language: de
@bereich:zusammenarbeit
Funktionalität: Kommentare auf der Fläche
  Als Designerin möchte ich Kommentare direkt an Frames setzen, beantworten, erledigen und wiederfinden,
  damit Rückmeldungen dort stehen, wo gearbeitet wird.

  Grundlage:
    Angenommen ich bin als Administration angemeldet

  @MOQLI-T144 @ui @smoke
  Szenario: Kommentar mit C auf die Fläche setzen und absenden
    Angenommen eine Datei mit den Frames "Start"
    Und ich öffne die Datei im Editor
    Wenn ich auf der Fläche C drücke
    Dann zeigt die rechte Leiste das Panel „Kommentare“ mit einer Schaltfläche zum Schließen
    Wenn ich mit dem Kommentar-Werkzeug in den Frame "Start" klicke
    Dann hat das Kommentarfeld „Kommentar schreiben … (@ für Erwähnung)“ den Fokus
    Wenn ich "Abstand oben bitte 24 px" eintippe und auf „Senden“ klicke
    Dann steht im Frame "Start" ein Kommentar-Pin "Abstand oben bitte 24 px" mit meinem Avatar
    Und zählt der Kopf des Panels „Kommentare“ 1 offenen Kommentar
    Wenn ich auf „Alle Kommentare“ klicke
    Dann zeigt die Kommentarliste "Abstand oben bitte 24 px" von "E2E Admin"
    Wenn ich auf der Fläche V drücke
    Dann zeigt die rechte Leiste wieder den Inspektor

  @MOQLI-T145 @ui
  Szenario: Kommentar beantworten, als erledigt markieren und über „Erledigte zeigen“ wieder einblenden
    Angenommen eine Datei mit den Frames "Start"
    Und auf dem Frame "Start" steht der Kommentar "Farbe prüfen"
    Und ich öffne die Datei im Editor
    Wenn ich unten in der Werkzeugleiste auf „Kommentieren (C)“ klicke
    Und ich in der Kommentarliste "Farbe prüfen" öffne
    Und ich ins Feld „Antworten …“ "Ist erledigt" schreibe und ⌘↩ drücke
    Dann zeigt der Faden 2 Beiträge, der letzte ist "Ist erledigt"
    Wenn ich auf „Erledigt“ klicke
    Dann heißt die Schaltfläche im Faden „Wieder öffnen“
    Wenn ich auf „Alle Kommentare“ klicke
    Dann fehlt "Farbe prüfen" in der Kommentarliste
    Wenn ich im Kommentar-Filtermenü "Erledigte zeigen" einschalte
    Dann steht "Farbe prüfen" wieder in der Kommentarliste, als erledigt gekennzeichnet

  @MOQLI-T146 @ui
  Szenario: @Erwähnung im Kommentar: Vorschlagsliste, hervorgehobener Name und Eintrag unter „Erwähnungen“
    Angenommen eine Datei mit den Frames "Start"
    Und es gibt eine Person "anna-{lauf}@moqli.test" mit der Rolle "member"
    Und ich öffne die Datei im Editor
    Wenn ich auf der Fläche C drücke
    Und ich mit dem Kommentar-Werkzeug in den Frame "Start" klicke
    Und ich "@anna-{lauf}" eintippe
    Dann schlägt die Erwähnungsliste "anna-{lauf}@moqli.test" mit E-Mail-Adresse vor
    Wenn ich im Kommentarfeld ↩ drücke
    Dann steht im Kommentarfeld die Erwähnung von "anna-{lauf}@moqli.test"
    Wenn ich "bitte prüfen" eintippe und auf „Senden“ klicke
    Dann ist die Erwähnung von "anna-{lauf}@moqli.test" im Kommentar hervorgehoben
    Und sieht "anna-{lauf}@moqli.test" in einem zweiten Fenster unter „Erwähnungen“ den Kommentar "bitte prüfen"

  @MOQLI-T223 @ui
  Szenario: Kommentar-Pin wandert mit dem Frame mit und bleibt nach dem Löschen des Frames lesbar
    Angenommen eine Datei mit den Frames "Start, Ablage"
    Und ich öffne die Datei im Editor
    Wenn ich auf der Fläche C drücke
    Und ich mit dem Kommentar-Werkzeug oben links in den Frame "Start" klicke
    Und ich "Pin-Test" eintippe und auf „Senden“ klicke
    Und ich die Datei neu lade
    Und ich den Frame "Start" am Namen um 300 px nach rechts ziehe
    Dann liegt der Frame "Start" bei X 300
    Und steht der Kommentar-Pin "Pin-Test" weiter oben links im Frame "Start"
    Wenn ich die Datei neu lade
    Dann steht der Kommentar-Pin "Pin-Test" weiter oben links im Frame "Start"
    Wenn ich den Frame "Start" über die Ebenenliste lösche
    Dann steht der Kommentar-Pin "Pin-Test" an der letzten Lage des Frames
    Und lässt sich der Kommentar "Pin-Test" über den Pin öffnen und lesen

  @MOQLI-T272 @ui
  Szenario: Kommentare: ungelesen markieren, filtern, suchen, nach Seite sortieren, Bild und PDF anhängen
    Angenommen eine Datei mit den Frames "Start"
    Und die Datei hat eine zweite Seite "Details" mit dem Frame "Info"
    Und es gibt eine Person "ben-{lauf}@moqli.test" mit der Rolle "member"
    Und die Datei ist für "ben-{lauf}@moqli.test" zum Kommentieren freigegeben
    Und auf dem Frame "Start" steht der Kommentar "Farbe prüfen"
    Und auf dem Frame "Info" steht der Kommentar "Abstand prüfen"
    Und "ben-{lauf}@moqli.test" antwortet auf "Farbe prüfen" mit "Schrift größer"
    Und ich öffne die Datei im Editor
    Wenn ich unten in der Werkzeugleiste auf „Kommentieren (C)“ klicke
    Dann trägt der Faden "Farbe prüfen" in der Liste den Punkt „ungelesen“
    Und ist der Kommentar-Pin "Farbe prüfen" als ungelesen markiert
    Wenn ich in der Kommentarliste "Farbe prüfen" öffne
    Und ich auf „Alle Kommentare“ klicke
    Dann trägt der Faden "Farbe prüfen" keinen Punkt „ungelesen“
    Wenn ich die Datei neu lade
    Und ich unten in der Werkzeugleiste auf „Kommentieren (C)“ klicke
    Dann trägt der Faden "Farbe prüfen" keinen Punkt „ungelesen“
    Und stehen in der Kommentarliste die Fäden "Farbe prüfen, Abstand prüfen"
    Wenn ich im Kommentar-Filtermenü "Nur diese Seite" einschalte
    Dann stehen in der Kommentarliste die Fäden "Farbe prüfen"
    Und zeigt der Filterknopf 1 aktiven Filter
    Wenn ich im Kommentar-Filtermenü "Nur diese Seite" ausschalte
    Und ich in der Kommentarsuche "Schrift" eingebe
    Dann stehen in der Kommentarliste die Fäden "Farbe prüfen"
    Wenn ich die Kommentarsuche leere
    Und ich im Kommentar-Filtermenü "Nach Seite" als Sortierung wähle
    Dann stehen die Fäden unter den Seitenüberschriften "Seite 1, Details"
    Wenn ich auf der Fläche C drücke
    Und ich mit dem Kommentar-Werkzeug in den Frame "Start" klicke
    Und ich über die Büroklammer das Bild "skizze.png" und die Datei "notiz.pdf" anhänge
    Und ich "Mit Anhängen" eintippe und auf „Senden“ klicke
    Dann zeigt der Kommentar das Bild "skizze.png" als Vorschau und "notiz.pdf" zum Herunterladen
