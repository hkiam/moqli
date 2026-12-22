# language: de
@bereich:ki
Funktionalität: Agenten arbeiten über die Moqli-Schnittstelle (MCP)
  Als Team möchte ich, dass KI-Agenten über MCP Screens bauen und prüfen, ihre Arbeit sichtbar machen und
  Änderungen als Vorschlag einreichen, damit Menschen sie geprüft annehmen. Die Agenten-Aufrufe laufen in den
  Tests über dieselben Werkzeuge wie beim MCP-Client (propose_changes, lint_file, set_status, update_spec …).

  @MOQLI-T200 @ui
  Szenario: Agenten-Vorschlag mit Regelprüfung in „Entwickeln“ › „Vorschläge“ ansehen und annehmen
    Angenommen eine Datei mit den Frames "Startseite"
    Und ein Agent den Vorschlag "Startseite umbenennen" einreicht, der "Startseite" in "Home" umbenennt
    Und ich die Datei im gemeinsamen Bearbeiten öffne
    Wenn ich oben auf den Arbeitsmodus "Entwickeln" umschalte
    Dann steht im Abschnitt „Vorschläge“ der Vorschlag "Startseite umbenennen" mit "E2E Admin"
    Wenn ich beim Vorschlag "Startseite umbenennen" auf "Vorschau" klicke
    Dann steht unter dem Vorschlag "Passt zum Regelwerk"
    Und zeigt das Ebenenpanel "Home"
    Wenn ich beim Vorschlag "Startseite umbenennen" auf "Annehmen" klicke
    Dann heißt der Frame "Startseite" jetzt "Home"
    Wenn ich im Abschnitt „Vorschläge“ die erledigten Vorschläge zeige
    Dann hat der Vorschlag "Startseite umbenennen" den Status "angenommen"

  @MOQLI-T259 @ui
  Szenario: MCP-Agent arbeitet sichtbar: Statuszeile und Avatar, Vorschlag bleibt im Review
    Angenommen eine Datei mit den Frames "Dashboard"
    Und ich die Datei im gemeinsamen Bearbeiten öffne
    Wenn ein Agent als "Planer" den Status "baut Dashboard" am Frame "Dashboard" meldet
    Dann steht auf der Fläche die Statuszeile "Planer baut Dashboard"
    Und erscheint im Kopf der Avatar "Agent Planer baut Dashboard"
    Wenn ein Agent den Vorschlag "Dashboard umbenennen" einreicht, der "Dashboard" in "Übersicht" umbenennt
    Dann liegt der Vorschlag offen zur Prüfung vor und "Dashboard" heißt unverändert "Dashboard"
    Wenn der Agent "Planer" seine Arbeit als erledigt meldet
    Dann verschwinden Statuszeile und Avatar "Planer baut Dashboard"

  @MOQLI-T255 @api
  Szenario: Spec per MCP anlegen, lesen und als Vorschlag ändern
    Angenommen eine Datei mit den Frames "Login"
    Wenn ein Agent eine Spec "Anmeldung" mit einem Verweis auf den Frame "Login" anlegt
    Dann listet die Schnittstelle die Spec "Anmeldung" mit 1 Verweis und 1 offenen Aufgabe
    Und liefert die Schnittstelle den Markdown-Text der Spec mit dem aufgelösten Verweis "Login"
    Wenn ein Agent den Text der Spec mit der Zeile "- [ ] Passwort vergessen" ändert
    Dann liegt die Änderung als offener Vorschlag vor und die Spec enthält "- [ ] Passwort vergessen" noch nicht

  @MOQLI-T288 @api
  Szenario: Überlappungen: Warnung beim Anlegen, freier Platz ohne Position und Korrekturvorschlag der Regelprüfung
    Angenommen eine Datei mit den Frames "Start"
    Wenn ein Agent über die Schnittstelle den Frame "Detail" an Position 100, 100 mit 400 × 300 anlegt
    Dann warnt die Antwort vor einer Überlappung von "Detail" mit "Start"
    Und meldet die Regelprüfung der Datei "frame-overlap" für "Detail" mit Korrekturvorschlag
    Wenn ein Agent "Detail" nach dem ersten Korrekturvorschlag der Regelprüfung verschiebt
    Dann meldet die Regelprüfung der Datei keinen Befund "frame-overlap"
    Wenn ein Agent über die Schnittstelle den Frame "Einstellungen" ohne Position mit 300 × 300 anlegt
    Dann enthält die Antwort keine Warnungen
    Und liegt "Einstellungen" auf freiem Platz ohne Überlappung mit "Start, Detail"

  @MOQLI-T289 @api
  Szenario: Ebenen nach Position sortieren und Frames in eine Section legen
    Angenommen eine Datei mit den Frames "Drei, Zwei, Eins"
    Wenn ein Agent über die Schnittstelle den Frame "Vier" an Position 2000, 0 mit 400 × 300 anlegt
    Und ein Agent die Ebenen der Seite nach Position sortiert
    Dann zeigt das Ebenenpanel die Frames von oben nach unten in der Reihenfolge "Drei, Zwei, Eins, Vier"
    Wenn ein Agent eine Section "Archiv" anlegt und "Vier" hineinlegt
    Dann liegt "Vier" in der Section "Archiv"
