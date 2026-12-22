# language: de
@bereich:plugins
Funktionalität: Integrationen – Webhook-Zustellungen
  Als Projektverantwortliche möchte ich prüfen, ob mein Webhook ankommt, die letzten Zustellungen mit Status und
  Antwort sehen und eine fehlgeschlagene Zustellung erneut senden.

  @MOQLI-T276 @ui
  Szenario: Webhook testen, Zustellungen mit Status und Antwort ansehen, Fehler erneut senden
    Angenommen ein Projekt-Webhook an einen umschaltbaren Test-Empfänger
    Und ich die Projekteinstellungen öffne
    Wenn ich beim Webhook des Test-Empfängers auf "Test senden" klicke
    Dann erscheint die Meldung "Test zugestellt (200"
    Wenn ich beim Webhook des Test-Empfängers auf "Zustellungen" klicke
    Dann steht in den Zustellungen oben "Test (ping)" mit Status "200" und Dauer
    Und zeigt die oberste Zustellung aufgeklappt die Antwort "ok vom Test-Empfänger"
    Angenommen der Test-Empfänger antwortet mit Status 500
    Wenn ich in den Zustellungen auf „Test senden“ klicke
    Dann steht in den Zustellungen oben "Test (ping)" mit Status "500" in Rot
    Angenommen der Test-Empfänger antwortet wieder mit Status 200
    Wenn ich bei der obersten Zustellung „Erneut senden“ klicke
    Dann steht in den Zustellungen oben "Test (ping)" mit Status "200" und dem Kennzeichen „erneut“
    Und hat der Test-Empfänger 3 Zustellungen erhalten
    Wenn über die Schnittstelle 20 weitere Tests an den Webhook gehen
    Dann enthält das Protokoll des Webhooks höchstens 20 Zustellungen
