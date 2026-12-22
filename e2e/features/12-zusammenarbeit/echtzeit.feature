# language: de
@bereich:zusammenarbeit
Funktionalität: Gemeinsam in Echtzeit arbeiten
  Als Designerin möchte ich sehen, wer gerade in der Datei ist, was andere tun und ihnen folgen können,
  damit wir ohne Neuladen gemeinsam am selben Stand arbeiten.

  Grundlage:
    Angenommen ich bin als Administration angemeldet

  @MOQLI-T147 @ui
  Szenario: Echtzeit: Anwesenheit, Live-Cursor und Änderungen eines zweiten Kontos erscheinen ohne Neuladen
    Angenommen eine Datei mit den Frames "Start"
    Und es gibt eine Person "carla-{lauf}@moqli.test" mit der Rolle "member"
    Und die Datei ist für "carla-{lauf}@moqli.test" zum Bearbeiten freigegeben
    Und ich öffne die Datei im Editor
    Und "carla-{lauf}@moqli.test" bearbeitet die Datei in einem zweiten Fenster
    Dann zeigt der Kopf den Avatar von "carla-{lauf}@moqli.test"
    Wenn im zweiten Fenster die Maus über den Frame "Start" bewegt wird
    Dann sehe ich auf der Fläche einen Cursor mit dem Namen von "carla-{lauf}@moqli.test"
    Wenn im zweiten Fenster mit R ein Rechteck im Frame "Start" gezeichnet wird
    Dann erscheint ohne Neuladen ein Rechteck im Frame "Start" in meiner Ebenenliste

  @MOQLI-T148 @ui
  Szenario: Folgen und Spotlight: Ansicht einer anderen Person übernehmen und die eigene präsentieren
    Angenommen eine Datei mit den Frames "Start"
    Und die Datei hat eine zweite Seite "Details" mit dem Frame "Info"
    Und es gibt eine Person "dora-{lauf}@moqli.test" mit der Rolle "member"
    Und die Datei ist für "dora-{lauf}@moqli.test" zum Bearbeiten freigegeben
    Und ich öffne die Datei im Editor
    Und "dora-{lauf}@moqli.test" bearbeitet die Datei in einem zweiten Fenster
    Wenn ich im Kopf auf den Avatar von "dora-{lauf}@moqli.test" klicke
    Dann umrahmt die Fläche ein Rahmen „Du folgst“ mit dem Namen von "dora-{lauf}@moqli.test"
    Wenn im zweiten Fenster zur Seite "Details" gewechselt wird
    Dann zeigt meine Fläche ebenfalls die Seite "Details"
    Wenn ich im Folgen-Rahmen auf „Nicht mehr folgen“ klicke
    Dann ist der Folgen-Rahmen verschwunden
    Wenn ich im Kopf auf meinen eigenen Avatar klicke
    Dann zeigt meine Fläche „Spotlight – 1 Person folgt dir“
    Und zeigt das zweite Fenster den Rahmen „E2E Admin präsentiert“
    Und zeigt das zweite Fenster die Seite "Details"
    Wenn ich zur Seite "Seite 1" wechsle
    Dann zeigt das zweite Fenster die Seite "Seite 1"
    Wenn ich beim Spotlight auf „Beenden“ klicke
    Dann folgt das zweite Fenster niemandem mehr

  @MOQLI-T149 @ui
  Szenario: Cursor-Chat mit / senden und beim anderen sehen
    Angenommen eine Datei mit den Frames "Start"
    Und es gibt eine Person "emil-{lauf}@moqli.test" mit der Rolle "member"
    Und die Datei ist für "emil-{lauf}@moqli.test" zum Bearbeiten freigegeben
    Und ich öffne die Datei im Editor
    Und "emil-{lauf}@moqli.test" bearbeitet die Datei in einem zweiten Fenster
    Wenn ich die Maus über den Frame "Start" bewege und die Cursor-Chat-Taste drücke
    Dann erscheint am Zeiger das Feld „Cursor-Chat“ mit dem Platzhalter „Nachricht …“
    Wenn ich im Cursor-Chat "Schau mal hier" tippe
    Dann sieht das zweite Fenster "Schau mal hier" am Cursor von "E2E Admin"
    Wenn ich im Cursor-Chat ↩ drücke
    Dann ist das Feld „Cursor-Chat“ geschlossen
    Und verschwindet "Schau mal hier" im zweiten Fenster nach einigen Sekunden

  @MOQLI-T264 @ui
  Szenario: Glocke im Editor und auf der Startseite: Ungelesen-Zähler live, alle gelesen, Erwähnung öffnen
    Angenommen eine Datei mit den Frames "Start"
    Und es gibt eine Person "gerd-{lauf}@moqli.test" mit der Rolle "member"
    Und es gibt eine Person "fritz-{lauf}@moqli.test" mit der Rolle "member"
    Und die Datei ist für "fritz-{lauf}@moqli.test" zum Kommentieren freigegeben
    Und ich bin als "gerd-{lauf}@moqli.test" angemeldet
    Und ich öffne die Datei zum Ansehen
    Wenn "fritz-{lauf}@moqli.test" am Frame "Start" einen Kommentar "Bitte freigeben" mit Erwähnung von "gerd-{lauf}@moqli.test" schreibt
    Dann zählt die Glocke ohne Neuladen 1 ungelesene Benachrichtigung
    Wenn ich auf die Glocke klicke
    Dann steht oben in der Glocke die Erwähnung von "fritz-{lauf}@moqli.test", als ungelesen markiert
    Wenn "fritz-{lauf}@moqli.test" am Frame "Start" einen Kommentar "Noch eine Frage" mit Erwähnung von "gerd-{lauf}@moqli.test" schreibt
    Und ich die Startseite öffne
    Dann zählt die Glocke 2 ungelesene Benachrichtigung
    Wenn ich auf die Glocke klicke
    Und ich in der Glocke auf „Alle als gelesen markieren“ klicke
    Dann zählt die Glocke keine ungelesene Benachrichtigung
    Wenn "fritz-{lauf}@moqli.test" am Frame "Start" einen Kommentar "Letzte Frage" mit Erwähnung von "gerd-{lauf}@moqli.test" schreibt
    Und ich öffne die Datei zum Ansehen
    Und ich auf die Glocke klicke
    Und ich die Erwähnung in der Glocke anklicke
    Dann zeigt das Panel „Kommentare“ den Faden "Letzte Frage"
    Und zählt die Glocke keine ungelesene Benachrichtigung

  # Folgen über Dateien hinweg: Wechselt die gefolgte Person in eine andere Datei (z. B. über „Hauptkomponente“ in die
  # Bibliothek), kommen die Folgenden mit – vorher endete das Folgen dort stumm.
  @MOQLI-T413 @ui
  Szenario: Der gefolgten Person über „Hauptkomponente“ in die Bibliothek folgen
    Angenommen eine veröffentlichte Bibliothek "Basis-Bibliothek"
    Und eine Datei "App" mit einer Instanz von "Button" aus der Bibliothek
    Und es gibt eine Person "erik-{lauf}@moqli.test" mit der Rolle "member"
    Und die Datei ist für "erik-{lauf}@moqli.test" zum Bearbeiten freigegeben
    Und die Bibliothek ist für "erik-{lauf}@moqli.test" zum Ansehen freigegeben
    Und ich öffne die Datei im Editor
    Wenn "erik-{lauf}@moqli.test" die Datei in einem zweiten Fenster öffnet und mir folgt
    Und ich die Instanz "Button" wähle und im Inspektor auf „Hauptkomponente“ klicke
    Dann bin ich in der Bibliothek "Basis-Bibliothek"
    Und zeigt das zweite Fenster die Bibliothek "Basis-Bibliothek" mit dem Rahmen „Du folgst E2E Admin“

  @MOQLI-T414 @ui
  Szenario: Ohne Zugriff auf die Bibliothek endet das Folgen mit einem Hinweis
    Angenommen eine veröffentlichte Bibliothek "Basis-Bibliothek"
    Und eine Datei "App" mit einer Instanz von "Button" aus der Bibliothek
    Und es gibt eine Person "fina-{lauf}@moqli.test" mit der Rolle "member"
    Und die Datei ist für "fina-{lauf}@moqli.test" zum Bearbeiten freigegeben
    Und die Bibliothek ist nur für eingeladene Personen sichtbar
    Und ich öffne die Datei im Editor
    Wenn "fina-{lauf}@moqli.test" die Datei in einem zweiten Fenster öffnet und mir folgt
    Und ich die Instanz "Button" wähle und im Inspektor auf „Hauptkomponente“ klicke
    Dann bin ich in der Bibliothek "Basis-Bibliothek"
    Und meldet das zweite Fenster den fehlenden Zugriff und folgt niemandem mehr
