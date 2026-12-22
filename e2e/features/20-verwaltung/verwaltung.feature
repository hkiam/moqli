# language: de
@bereich:verwaltung
Funktionalität: Verwaltung der Organisation
  Als Administration möchte ich Mitglieder, Gäste, Teams, das Protokoll und die Sicherungen verwalten,
  damit nur berechtigte Personen Zugang haben und nachvollziehbar bleibt, wer was getan hat.

  Grundlage:
    Angenommen ich bin als Administration angemeldet
    Und ich habe in der Seitenleiste „Verwaltung“ geöffnet

  @MOQLI-T34 @smoke @ui
  Szenario: Verwaltung öffnen und Bereiche sehen
    Dann sehe ich die Überschrift "Verwaltung"
    Und gibt es in der Verwaltung die Bereiche "Mitglieder & Zugriff, Organisation, Sicherheit, Inhalte, Integrationen, KI, Instanz"
    Und gibt es im Bereich „Mitglieder & Zugriff“ die Reiter "Mitglieder, Teams, Plätze, Bereitstellung"
    Und zeigt der Reiter „Mitglieder“ eine Tabelle mit den Spalten "Name, Rolle, Anmeldung, Zuletzt angemeldet"
    Und steht die Administration in der Mitgliedertabelle
    Wenn ich in der Verwaltung den Reiter "Mitglieder & Zugriff" › "Plätze" öffne
    Dann zeigt die Kachel „Belegte Plätze“ eine Zahl von mindestens 1

  @MOQLI-T35 @ui
  Szenario: Person als Mitglied mit Start-Passwort hinzufügen
    Angenommen in der Verwaltung ist der Reiter "Mitglieder & Zugriff" › "Mitglieder" geöffnet
    Wenn ich auf "Person hinzufügen" klicke
    Dann öffnet sich in der Verwaltung der Dialog "Person hinzufügen"
    Wenn ich im Dialog „Person hinzufügen“ die E-Mail-Adresse "test.mitglied@moqli.test" und den Namen "Test Mitglied" eingebe
    Und ich im Dialog „Person hinzufügen“ die Rolle "Mitglied" wähle
    Und ich im Dialog „Person hinzufügen“ das Start-Passwort "Start-Passwort-2026" eingebe
    Und ich die Person hinzufüge
    Dann steht "Test Mitglied" mit "test.mitglied@moqli.test" in der Mitgliedertabelle
    Und hat "Test Mitglied" in der Mitgliedertabelle die Rolle "Mitglied"
    Und steht bei "Test Mitglied" in der Spalte „Anmeldung“ "Passwort"
    Und kann sich "test.mitglied@moqli.test" mit dem Start-Passwort "Start-Passwort-2026" anmelden

  @MOQLI-T36 @ui
  Szenario: Gast mit befristetem Zugang anlegen
    Angenommen in der Verwaltung ist der Reiter "Mitglieder & Zugriff" › "Mitglieder" geöffnet
    Wenn ich auf "Person hinzufügen" klicke
    Und ich im Dialog „Person hinzufügen“ die E-Mail-Adresse "test.gast@moqli.test" und den Namen "Test Gast" eingebe
    Und ich im Dialog „Person hinzufügen“ die Rolle "Gast" wähle
    Und ich im Dialog „Person hinzufügen“ den Zugang auf 7 Tage befriste
    Und ich im Dialog „Person hinzufügen“ das Start-Passwort "Gast-Passwort-2026" eingebe
    Und ich die Person hinzufüge
    Dann hat "Test Gast" in der Mitgliedertabelle die Rolle "Gast"
    Und steht bei "Test Gast" unter der Rolle „befristet bis“ mit dem Datum in 7 Tagen
    Und gibt es in der Zeile von "Test Gast" die Schaltfläche "Befristung"

  @MOQLI-T37 @ui
  Szenario: Mitglied deaktivieren und wieder aktivieren
    Angenommen das Mitglied "Test Mitglied" gehört zur Organisation
    Und in der Verwaltung ist der Reiter "Mitglieder & Zugriff" › "Mitglieder" geöffnet
    Wenn ich in der Zeile von "Test Mitglied" auf "Deaktivieren" klicke
    Und ich die Rückfrage der Verwaltung bestätige
    Dann steht bei "Test Mitglied" in der Spalte „Zuletzt angemeldet“ "deaktiviert"
    Und ist die Zeile von "Test Mitglied" abgeblendet
    Und gibt es in der Zeile von "Test Mitglied" die Schaltfläche "Aktivieren"
    Und kann sich "test.mitglied@moqli.test" nicht mehr anmelden
    Wenn ich in der Zeile von "Test Mitglied" auf "Aktivieren" klicke
    Dann ist die Zeile von "Test Mitglied" nicht mehr abgeblendet
    Und gibt es in der Zeile von "Test Mitglied" die Schaltfläche "Deaktivieren"

  @MOQLI-T38 @ui
  Szenario: Team mit Mitglied anlegen
    Angenommen das Mitglied "Test Mitglied" gehört zur Organisation
    Und in der Verwaltung ist der Reiter "Mitglieder & Zugriff" › "Teams" geöffnet
    Wenn ich auf "Team anlegen" klicke
    Dann öffnet sich in der Verwaltung der Dialog "Neues Team"
    Wenn ich im Dialog „Neues Team“ den Namen "Team Test" eingebe und "Test Mitglied" ankreuze
    Und ich das Team speichere
    Dann steht das Team "Team Test" mit 1 Mitglied in der Teamtabelle

  @MOQLI-T39 @ui
  Szenario: Protokoll nach Aktion filtern und als CSV exportieren
    Angenommen das Team "Team Test" wurde angelegt
    Und in der Verwaltung ist der Reiter "Organisation" › "Protokoll" geöffnet
    Wenn ich im Protokoll im Filter „Aktion“ "Teams" wähle
    Dann zeigt das Protokoll nur Einträge zu Teams
    Und steht im Protokoll ein Eintrag „Team angelegt“ für "Team Test" mit der Administration in der Spalte „Wer“
    Wenn ich das Protokoll als CSV herunterlade
    Dann enthält die CSV-Datei den Eintrag zum Anlegen von "Team Test"

  @MOQLI-T44 @ui
  Szenario: Sicherung jetzt erstellen und Wiederherstellungstest prüfen
    Angenommen in der Verwaltung ist der Reiter "Instanz" › "Sicherung" geöffnet
    Wenn ich in der Verwaltung „Jetzt sichern“ klicke
    Dann steht in der Sicherungstabelle eine neue Zeile mit dem heutigen Datum und einer Größe
    Wenn ich in der neuen Sicherungszeile auf "Prüfen" klicke
    Dann steht in der Spalte „Wiederherstellungstest“ der neuen Sicherung „bestanden“ mit der Zahl der Dateien
    Und gibt es in der neuen Sicherungszeile "Herunterladen" und "Wiederherstellen …"
