# language: de
@bereich:verwaltung
Funktionalität: Teilen einer Datei – Rechte, allgemeiner Zugriff und Exportsperre
  Als Person mit Verwaltungsrecht an einer Datei möchte ich festlegen, wer die Datei sieht und was Betrachter
  damit tun dürfen, damit vertrauliche Entwürfe nicht ungewollt weitergegeben werden.

  Grundlage:
    Angenommen ich bin als Administration angemeldet
    Und eine leere Datei "Freigabe-Test"

  @MOQLI-T41 @ui
  Szenario: Exportsperre für Betrachter je Datei im Teilen-Dialog
    Angenommen ich habe die Datei geöffnet und auf „Teilen“ geklickt
    Dann zeigt der Teilen-Dialog den Abschnitt "Betrachter"
    Und ist der Schalter „Betrachter und Kommentierende dürfen exportieren“ eingeschaltet
    Wenn ich den Schalter „Betrachter und Kommentierende dürfen exportieren“ ausschalte
    Dann erscheint die Meldung "Export für Betrachter gesperrt"
    Wenn ich den Teilen-Dialog schließe, die Seite neu lade und den Teilen-Dialog wieder öffne
    Dann ist der Schalter „Betrachter und Kommentierende dürfen exportieren“ ausgeschaltet
    Wenn ich den Schalter „Betrachter und Kommentierende dürfen exportieren“ einschalte
    Dann erscheint die Meldung "Export für Betrachter erlaubt"

  @MOQLI-T42 @ui
  Szenario: Datei für eine Person mit Recht Kommentieren freigeben
    Angenommen das Mitglied "Test Mitglied" gehört zur Organisation
    Und ich habe die Datei geöffnet und auf „Teilen“ geklickt
    Wenn ich im Personenfeld den Namen von "Test Mitglied" tippe und die Person aus der Vorschlagsliste wähle
    Und ich als Recht für die Einladung "Kommentieren" wähle
    Und ich auf "Einladen" klicke
    Dann erscheint die Meldung, dass die Datei für "Test Mitglied" freigegeben ist
    Und steht unter „Wer hat Zugriff“ "Test Mitglied" mit dem Vermerk „direkt eingeladen“ und dem Recht "Kommentieren"
    Wenn ich bei "Test Mitglied" auf „Zugriff entfernen“ klicke
    Dann steht "Test Mitglied" nicht mehr unter „Wer hat Zugriff“

  @MOQLI-T43 @ui
  Szenario: Allgemeinen Zugriff einer Datei auf eingeladene Personen beschränken
    Angenommen ich habe die Datei geöffnet und auf „Teilen“ geklickt
    Dann ist unter „Allgemeiner Zugriff“ "Alle mit Zugriff auf das Projekt" gewählt
    Wenn ich unter „Allgemeiner Zugriff“ "Nur eingeladene Personen" wähle
    Dann erscheint die Meldung "Nur noch eingeladene Personen haben Zugriff"
    Und darf ein anderes Mitglied der Organisation die Datei nicht mehr öffnen
    Wenn ich unter „Allgemeiner Zugriff“ "Alle mit Zugriff auf das Projekt" wähle
    Dann erscheint die Meldung "Alle mit Zugriff auf das Projekt haben Zugriff"
    Und darf ein anderes Mitglied der Organisation die Datei wieder öffnen
