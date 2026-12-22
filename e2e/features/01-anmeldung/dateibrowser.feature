# language: de
@bereich:start
Funktionalität: Startseite und Dateibrowser
  Als Person in einer Organisation möchte ich Projekte und Dateien anlegen, umbenennen, verschieben, löschen,
  wiederherstellen und schützen, damit meine Entwürfe geordnet und sicher abgelegt sind.

  Grundlage:
    Angenommen ich bin als Administration angemeldet

  @MOQLI-T4 @smoke @ui
  Szenario: Leere Datei im Projekt anlegen und im Editor öffnen
    Angenommen ich habe das Projekt "Ablage" im Dateibrowser geöffnet
    Wenn ich auf "Neue Datei" klicke
    Dann öffnet sich im Dateibrowser der Dialog "Neue Datei"
    Wenn ich im Dialog „Neue Datei“ den Namen "Smoke-Datei" eingebe und die Vorlage "Leere Datei" wähle
    Dann zeigt der Editor die Datei "Smoke-Datei" im Kopf
    Und ist im Editor die Leiste „Zeichenwerkzeuge“ sichtbar
    Und hat die Datei im Editor genau eine Seite
    Wenn ich über das Hauptmenü zurück zum Projekt gehe
    Dann sehe ich die Dateikarte "Smoke-Datei"

  @MOQLI-T5 @ui
  Szenario: Neues Projekt anlegen erscheint in der Projektliste
    Wenn ich die Startseite öffne
    Wenn ich in der Seitenleiste auf „Neues Projekt“ klicke
    Dann öffnet sich im Dateibrowser der Dialog "Neues Projekt"
    Wenn ich im Dialog „Neues Projekt“ den Namen "Testprojekt A" und die Beschreibung "Angelegt im Test" eingebe
    Und ich das Anlegen des Projekts bestätige
    Dann erscheint die Meldung, dass das Projekt "Testprojekt A" angelegt wurde
    Und ist die Projektseite "Testprojekt A" mit der Beschreibung "Angelegt im Test" geöffnet
    Und steht in der Seitenleiste unter „Projekte“ das Projekt "Testprojekt A"

  @MOQLI-T6 @ui
  Szenario: Neue Datei aus dem App-Starter für iPhone anlegen
    Angenommen ich habe das Projekt "Ablage" im Dateibrowser geöffnet
    Wenn ich auf "Neue Datei" klicke
    Und ich im Dialog „Neue Datei“ den Namen "Starter iPhone" eingebe und die Vorlage "iPhone-App" wähle
    Dann zeigt der Editor die Datei "Starter iPhone" im Kopf
    Und hat die Datei im Editor mehrere Bildschirm-Frames nebeneinander
    Und gibt es unter „Seiten“ zusätzlich eine Seite mit den Komponenten des UI-Kits
    Und listet das Ebenenpanel die Bildschirm-Frames

  @MOQLI-T7 @ui
  Szenario: Datei über das Kartenmenü umbenennen
    Angenommen im Projekt "Ablage" liegt die Datei "Smoke-Datei"
    Und ich habe das Projekt "Ablage" im Dateibrowser geöffnet
    Wenn ich das Aktionsmenü der Datei "Smoke-Datei" öffne
    Und ich im Dateimenü "Umbenennen …" wähle
    Dann öffnet sich im Dateibrowser der Dialog "Datei umbenennen"
    Wenn ich im Dialog „Datei umbenennen“ den Namen durch "Smoke-Datei umbenannt" ersetze und speichere
    Dann sehe ich die Dateikarte "Smoke-Datei umbenannt"
    Wenn ich die Ansicht neu lade
    Dann sehe ich die Dateikarte "Smoke-Datei umbenannt"
    Und ist die Dateikarte "Smoke-Datei" verschwunden

  @MOQLI-T8 @ui
  Szenario: Datei in ein anderes Projekt verschieben
    Angenommen im Projekt "Quelle" liegt die Datei "Wanderdatei"
    Und ein Projekt "Testprojekt A"
    Und ich habe das Projekt "Quelle" im Dateibrowser geöffnet
    Wenn ich mit der rechten Maustaste auf die Datei "Wanderdatei" klicke
    Und ich im Dateimenü "Verschieben …" wähle
    Und ich als Ziel-Projekt "Testprojekt A" wähle und verschiebe
    Dann ist die Dateikarte "Wanderdatei" verschwunden
    Wenn ich in der Seitenleiste das Projekt "Testprojekt A" öffne
    Dann sehe ich die Dateikarte "Wanderdatei"

  @MOQLI-T9 @ui
  Szenario: Datei in den Papierkorb legen und wiederherstellen
    Angenommen im Projekt "Ablage" liegt die Datei "Papierkorb-Test"
    Und ich habe das Projekt "Ablage" im Dateibrowser geöffnet
    Wenn ich das Aktionsmenü der Datei "Papierkorb-Test" öffne
    Und ich im Dateimenü "Löschen …" wähle
    Und ich die Rückfrage mit „In den Papierkorb“ bestätige
    Dann ist die Dateikarte "Papierkorb-Test" verschwunden
    Wenn ich in der Seitenleiste den Eintrag "Papierkorb" öffne
    Dann steht "Papierkorb-Test" im Papierkorb unter „Dateien“ mit dem Datum der endgültigen Löschung
    Wenn ich im Papierkorb bei "Papierkorb-Test" auf „Wiederherstellen“ klicke
    Dann erscheint die Meldung "„Papierkorb-Test“ wiederhergestellt"
    Wenn ich in der Seitenleiste das Projekt "Ablage" öffne
    Dann sehe ich die Dateikarte "Papierkorb-Test"

  @MOQLI-T10 @ui
  Szenario: Datei vor Löschen schützen sperrt das Löschen
    Angenommen im Projekt "Ablage" liegt die Datei "Schutz-Test"
    Und ich habe das Projekt "Ablage" im Dateibrowser geöffnet
    Wenn ich das Aktionsmenü der Datei "Schutz-Test" öffne
    Und ich im Dateimenü "Vor Löschen schützen" wähle
    Dann erscheint die Meldung "„Schutz-Test“ ist geschützt"
    Und trägt die Dateikarte "Schutz-Test" das Schloss-Symbol „Geschützt“
    Wenn ich das Aktionsmenü der Datei "Schutz-Test" öffne
    Dann bietet das Dateimenü kein "Löschen …" an
    Und lehnt der Server das Löschen der Datei "Schutz-Test" ab
    Wenn ich im Dateimenü "Schutz aufheben" wähle
    Dann trägt die Dateikarte "Schutz-Test" kein Schloss-Symbol
    Wenn ich das Aktionsmenü der Datei "Schutz-Test" öffne
    Dann bietet das Dateimenü "Löschen …" an
