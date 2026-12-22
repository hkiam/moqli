# language: de
@bereich:verwaltung
Funktionalität: Verwaltung – Mitglieder, Sitzungen, Gruppen und Anmeldedienste
  Als Eigentümer der Organisation möchte ich Mitglieder schnell finden, folgenreiche Änderungen bestätigen,
  fremde Sitzungen beenden und die Anmeldedienste einsehen, ohne versehentlich etwas zu verstellen.

  @MOQLI-T275 @ui
  Szenario: Mitglieder suchen, Rollenwechsel und Deaktivieren bestätigen, andere Sitzungen abmelden
    Angenommen das Mitglied "Jörg Kühn" mit der Adresse "j.kuehn@moqli.test" gehört zur Organisation
    Und das Mitglied "Anna Berg" gehört zur Organisation
    Und ich habe in der Seitenleiste „Verwaltung“ geöffnet
    Wenn ich in der Mitgliedersuche "jorg" eingebe
    Dann steht nur "Jörg Kühn" in der Mitgliedertabelle und daneben "1 von"
    Wenn ich die Mitgliedersuche leere
    Und ich bei "Anna Berg" die Rolle "Administration" wähle
    Dann fragt die Verwaltung "Rolle von Anna Berg ändern?" mit dem Hinweis "Mitglied → Administration."
    Wenn ich die Rückfrage der Verwaltung abbreche
    Dann hat "Anna Berg" in der Mitgliedertabelle die Rolle "Mitglied"
    Wenn ich in der Zeile von "Anna Berg" auf "Deaktivieren" klicke
    Dann fragt die Verwaltung "Anna Berg deaktivieren?" mit dem Hinweis "auf allen Geräten abgemeldet"
    Wenn ich die Rückfrage der Verwaltung bestätige
    Dann steht bei "Anna Berg" in der Spalte „Zuletzt angemeldet“ "deaktiviert"
    Und ist die Zeile von "Anna Berg" abgeblendet
    Angenommen es gibt eine Person "sitzung.{lauf}@moqli.test" mit der Rolle "member"
    Und ich bin als "sitzung.{lauf}@moqli.test" angemeldet
    Und "sitzung.{lauf}@moqli.test" ist zusätzlich in einem zweiten Browser angemeldet
    Wenn ich in den Kontoeinstellungen „Sitzungen und Geräte“ öffne
    Dann ist unter „Sitzungen und Geräte“ eine Sitzung als „Diese Sitzung“ markiert und die IP-Adresse nur gekürzt angezeigt
    Wenn ich unter „Sitzungen und Geräte“ „Alle anderen abmelden“ klicke und bestätige
    Dann erscheint die Meldung "1 Sitzung abgemeldet"
    Und ist der zweite Browser abgemeldet

  @MOQLI-T280 @ui
  Szenario: Verwaltung in Gruppen, alte Adressen gültig, Anmeldedienste nur zur Ansicht
    Angenommen ich habe in der Seitenleiste „Verwaltung“ geöffnet
    Dann gibt es in der Verwaltung die Bereiche "Mitglieder & Zugriff, Organisation, Sicherheit, Inhalte, Integrationen, KI, Instanz"
    Und gibt es im Bereich „Mitglieder & Zugriff“ die Reiter "Mitglieder, Teams, Plätze, Bereitstellung"
    Wenn ich die Richtlinien über ihre alte Direktadresse aufrufe
    Dann ist in der Verwaltung der Reiter "Sicherheit" › "Richtlinien" gewählt
    Wenn ich in der Verwaltung den Reiter "Sicherheit" › "Anmeldedienste" öffne
    Dann erklärt der Reiter „Anmeldedienste“, dass Änderungen über die Umgebungsvariablen des Servers laufen
    Und enthält der Reiter „Anmeldedienste“ keine Eingabefelder
    Und zeigt der Reiter „Anmeldedienste“ "Kein Anmeldedienst (OIDC) eingerichtet"

  @MOQLI-T423 @ui
  Szenario: Zugriff nur aus bestimmten Netzen – Speichern schützt vor dem Aussperren
    Angenommen ich habe in der Seitenleiste „Verwaltung“ geöffnet
    Und in der Verwaltung ist der Reiter "Sicherheit" › "Richtlinien" geöffnet
    Dann sehe ich den Text "Deine aktuelle Adresse:"
    Wenn ich im Feld "Zugriff nur aus diesen Netzen" "203.0.113.0/24" eingebe
    Und ich die Richtlinien speichere
    Dann sehe ich den Text "damit würdest du dich aussperren"
    Wenn ich auf "Meine Adresse hinzufügen" klicke
    Und ich die Richtlinien speichere
    Dann erscheint die Meldung "Richtlinien gespeichert."
    Und enthält die Netzliste der Organisation die eigene Adresse
    Wenn die Netzliste der Organisation wieder leer ist

  @MOQLI-T424 @ui
  Szenario: Von außerhalb der erlaubten Netze erklärt Moqli die Sperre und bietet das Abmelden an
    Angenommen der Server meldet für meine Adresse "203.0.113.9" eine IP-Sperre der Organisation "Testorg"
    Dann sehe ich die Überschrift "Zugriff nur aus dem Firmennetz"
    Und sehe ich den Text "Deine Adresse 203.0.113.9 gehört nicht dazu."
    Und sehe ich den Text "Verbinde dich über das Firmennetz oder VPN"
