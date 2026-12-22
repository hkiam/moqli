# language: de
@bereich:plugins
Funktionalität: Integrationen, Webhooks und Zugriffstokens
  Als Administration möchte ich Moqli an Ticketsysteme, CI-Dienste und KI-Agenten anbinden: Integrationen
  ein- und ausschalten, Projekt-Webhooks signiert zustellen lassen und Zugriffstokens für MCP und REST vergeben.

  @MOQLI-T207 @ui
  Szenario: Integration in „Verwaltung“ › „Integrationen“ aktivieren und deaktivieren
    Angenommen ein Projekt "Integrationen"
    Wenn ich in der Verwaltung den Reiter „Integrationen“ öffne
    Dann listet die Seite die Integration "Jira" mit Beschreibung
    Wenn ich die Integration "Jira" einschalte
    Dann ist der Schalter der Integration "Jira" "an"
    Und erscheint die Meldung "Jira aktiviert"
    Wenn ich die Projekteinstellungen öffne
    Dann bietet das Feld „Format“ der Projekteinstellungen "Jira" "wieder" an
    Wenn ich in der Verwaltung den Reiter „Integrationen“ öffne
    Und ich die Integration "Jira" ausschalte
    Dann erscheint die Meldung "Jira deaktiviert"
    Wenn ich die Projekteinstellungen öffne
    Dann bietet das Feld „Format“ der Projekteinstellungen "Jira" "nicht mehr" an

  @MOQLI-T208 @ui
  Szenario: Projekt-Webhook „Moqli (signiert)“ anlegen, Geheimnis sehen, pausieren und löschen
    Angenommen ein Projekt "Webhooks"
    Wenn ich die Projekteinstellungen öffne
    Dann enthält der Dialog den Abschnitt "Webhooks und Anbindungen"
    Wenn ich einen Webhook im Format "Moqli (signiert)" an einen Test-Empfänger hinzufüge
    Dann erscheint das Signaturgeheimnis zum Kopieren
    Und zeigt die Webhook-Tabelle den Test-Empfänger mit "noch nicht ausgelöst"
    Wenn ich beim Webhook des Test-Empfängers auf "Pausieren" klicke
    Dann bietet die Zeile des Test-Empfängers "Aktivieren" an
    Wenn ich beim Webhook des Test-Empfängers auf "Webhook löschen" klicke
    Und ich die Sicherheitsabfrage mit "Löschen" bestätige
    Dann ist der Webhook des Test-Empfängers aus der Tabelle verschwunden

  @MOQLI-T290 @api
  Szenario: Projekt-Webhook stellt Ereignisse signiert zu und schweigt, solange er pausiert ist
    Angenommen ein Projekt "Zustellung"
    Und eine Datei mit den Frames "Start"
    Und ein Projekt-Webhook im Format "moqli" an einen Test-Empfänger
    Wenn ich am Frame "Start" den Kommentar "Bitte prüfen" schreibe
    Dann erhält der Test-Empfänger das Ereignis "comment.created" mit gültiger Signatur
    Wenn ich den Webhook des Test-Empfängers pausiere
    Und ich am Frame "Start" den Kommentar "Noch einmal" schreibe
    Dann erhält der Test-Empfänger keine Zustellung mehr

  @MOQLI-T209 @ui
  Szenario: Zugriffstoken für MCP und REST erstellen, einmalig anzeigen, nutzen und widerrufen
    Wenn ich meine Kontoeinstellungen öffne
    Dann steht dort der Abschnitt "Zugriffstokens für KI-Agenten (MCP) und Skripte" mit dem Befehl "claude mcp add --transport http moqli"
    Wenn ich ein Zugriffstoken "Testagent" mit "Lesen" und "30 Tage gültig" erstelle
    Dann erscheint das neue Token einmalig mit "Token kopieren"
    Und enthält die Token-Tabelle eine Zeile für das Token mit Ablaufdatum
    Und kann ein MCP-Client mit dem Token die Dateien lesen
    Wenn ich das Token widerrufe und die Rückfrage bestätige
    Dann ist die Zeile des Tokens aus der Tabelle entfernt
    Und lehnt die Schnittstelle das widerrufene Token ab
