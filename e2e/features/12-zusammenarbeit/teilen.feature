# language: de
@bereich:zusammenarbeit
Funktionalität: Dateien teilen und Freigabelinks
  Als Designerin möchte ich Personen gezielt einladen, den allgemeinen Zugriff steuern und Freigabelinks mit Passwort
  vergeben und widerrufen, damit genau die Richtigen die Datei sehen.

  Grundlage:
    Angenommen ich bin als Administration angemeldet

  @MOQLI-T150 @ui @smoke
  Szenario: Datei teilen: Person mit dem Recht „Kommentieren“ einladen und Link kopieren
    Angenommen eine Datei mit den Frames "Start"
    Und es gibt eine Person "anna-{lauf}@moqli.test" mit der Rolle "member"
    Und ich öffne die Datei im Editor
    Wenn ich oben rechts auf „Teilen“ klicke
    Dann öffnet sich der Teilen-Dialog mit dem Dateinamen und „teilen“ im Titel
    Wenn ich im Personenfeld "anna-{lauf}" eintippe und "anna-{lauf}@moqli.test" aus den Vorschlägen wähle
    Und ich im Feld „Recht für die Einladung“ den Eintrag "Kommentieren" wähle
    Und ich im Teilen-Dialog auf „Einladen“ klicke
    Dann erscheint der Hinweis, dass für "anna-{lauf}@moqli.test" freigegeben ist
    Und steht "anna-{lauf}@moqli.test" in der Liste „Wer hat Zugriff“ mit dem Recht "Kommentieren"
    Wenn ich unter „Link kopieren“ auf „Kopieren“ klicke
    Dann erscheint die Meldung "Link kopiert"
    Und enthält die Zwischenablage den Link zur Datei

  @MOQLI-T151 @ui
  Szenario: Allgemeinen Zugriff auf „Nur eingeladene Personen“ beschränken und wieder öffnen
    Angenommen eine Datei mit den Frames "Start"
    Und es gibt eine Person "bert-{lauf}@moqli.test" mit der Rolle "member"
    Und ich öffne die Datei im Editor
    Und ich habe den Teilen-Dialog über „Teilen“ geöffnet
    Dann darf "bert-{lauf}@moqli.test" die Datei ansehen
    Wenn ich als allgemeinen Zugriff "Nur eingeladene Personen" wähle
    Dann erscheint die Meldung "Nur noch eingeladene Personen haben Zugriff"
    Und hat "bert-{lauf}@moqli.test" keinen Zugriff auf die Datei
    Wenn ich als allgemeinen Zugriff "Alle mit Zugriff auf das Projekt" wähle
    Dann erscheint die Meldung "Alle mit Zugriff auf das Projekt haben Zugriff"
    Und darf "bert-{lauf}@moqli.test" die Datei ansehen

  @MOQLI-T152 @ui
  Szenario: Freigabelink mit Passwort erstellen und in einem privaten Fenster öffnen
    Angenommen eine Datei mit den Frames "Start"
    Und ich öffne die Datei im Editor
    Und ich habe den Teilen-Dialog über „Teilen“ geöffnet
    Wenn ich beim Freigabelink das Recht "Ansehen" und die Gültigkeit "7 Tage gültig" wähle
    Und ich als Passwort für den Link "geheim123" eintrage
    Und ich auf „Link erstellen“ klicke
    Dann zeigt der Teilen-Dialog die Felder „Neuer Freigabelink“ und „Einbettungscode“
    Und enthält die Tabelle „Freigabelinks“ eine Zeile "Ansehen · mit Passwort"
    Wenn ich den Freigabelink in einem privaten Fenster öffne
    Dann fragt das private Fenster unter „Passwort für diesen Link“ nach dem Passwort
    Wenn ich im privaten Fenster das Passwort "falsch12" eingebe und auf „Öffnen“ klicke
    Dann zeigt das private Fenster die Fehlermeldung "Das Passwort stimmt nicht." und nicht die Datei
    Wenn ich im privaten Fenster das Passwort "geheim123" eingebe und auf „Öffnen“ klicke
    Dann öffnet das private Fenster die Datei nur zum Ansehen

  @MOQLI-T153 @ui
  Szenario: Freigabelink widerrufen sperrt den Zugriff
    Angenommen eine Datei mit den Frames "Start"
    Und die Datei hat einen Freigabelink ohne Passwort
    Und ich öffne die Datei im Editor
    Und ich habe den Teilen-Dialog über „Teilen“ geöffnet
    Wenn ich in der Tabelle „Freigabelinks“ auf „Widerrufen“ klicke
    Dann fragt ein Dialog „Freigabelink widerrufen?“
    Wenn ich im Dialog mit „Widerrufen“ bestätige
    Dann erscheint die Meldung "Link widerrufen"
    Und ist die Tabelle „Freigabelinks“ verschwunden
    Wenn ich den Freigabelink in einem privaten Fenster öffne
    Dann zeigt das private Fenster „Link nicht verfügbar“

  @MOQLI-T273 @ui
  Szenario: Teilen: allgemeiner Zugriff „Alle in der Organisation“, Link und Einbettungscode wieder kopieren, Avatar-Überlauf
    Angenommen ein Projekt "Intern" ohne Standardzugriff für Mitglieder
    Und eine Datei mit den Frames "Start"
    Und es gibt eine Person "mia-{lauf}@moqli.test" mit der Rolle "member"
    Und es gibt eine Person "gast-{lauf}@moqli.test" mit der Rolle "guest"
    Und ich öffne die Datei im Editor
    Dann hat "mia-{lauf}@moqli.test" keinen Zugriff auf die Datei
    Wenn ich oben rechts auf „Teilen“ klicke
    Und ich als allgemeinen Zugriff "Alle in E2E Organisation" mit dem Recht "Ansehen" wähle
    Dann erscheint die Meldung "Alle in E2E Organisation können ansehen"
    Und darf "mia-{lauf}@moqli.test" die Datei ansehen, aber nicht bearbeiten
    Und hat "gast-{lauf}@moqli.test" keinen Zugriff auf die Datei
    Wenn ich auf „Link erstellen“ klicke
    Und ich den Teilen-Dialog schließe und über „Teilen“ wieder öffne
    Dann kopiert in der Tabelle „Freigabelinks“ die Schaltfläche „Link kopieren“ den Freigabelink
    Und kopiert in der Tabelle „Freigabelinks“ die Schaltfläche „Einbettungscode kopieren“ den Einbettungscode
    Wenn ich den Teilen-Dialog schließe
    Und 7 weitere Personen die Datei gleichzeitig geöffnet haben
    Dann stehen im Kopf 4 Avatare anderer Personen und "+3"
    Wenn ich im Kopf auf "+3" klicke
    Dann listet ein Menü die übrigen 3 Personen
