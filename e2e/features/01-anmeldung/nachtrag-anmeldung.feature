# language: de
@bereich:anmeldung
Funktionalität: Anmeldung – Zwei-Faktor und „Mit mir geteilt“
  Als Person mit Konto möchte ich mein Konto mit einem zweiten Faktor schützen und auf einen Blick sehen,
  was andere ausdrücklich mit mir geteilt haben.

  @MOQLI-T279 @ui
  Szenario: Authenticator-App einrichten, mit Code und mit Wiederherstellungscode anmelden
    Angenommen es gibt eine Person "zweifaktor.{lauf}@moqli.test" mit der Rolle "member"
    Und ich bin als "zweifaktor.{lauf}@moqli.test" angemeldet
    Wenn ich meine Kontoeinstellungen öffne
    Und ich unter „Passkeys und Zwei-Faktor-Anmeldung“ die Authenticator-App einrichte
    Dann zeigt der Dialog „Authenticator-App einrichten“ einen QR-Code und den Schlüssel zum Abtippen
    Wenn ich im Dialog den aktuellen Code der Authenticator-App eingebe und bestätige
    Dann zeigt Moqli einmalig 10 Wiederherstellungscodes
    Wenn ich bestätige, dass ich die Wiederherstellungscodes aufbewahrt habe
    Dann steht die Zwei-Faktor-Anmeldung auf „Aktiv“
    Wenn ich mich abmelde und als "zweifaktor.{lauf}@moqli.test" mit Passwort anmelde
    Dann fragt die Anmeldung nach dem „Code aus der Authenticator-App“
    Wenn ich bei der Anmeldung den nächsten Code der Authenticator-App eingebe
    Dann bin ich angemeldet und sehe die Startseite
    Und nimmt die Anmeldung denselben Code kein zweites Mal an
    Wenn ich mich abmelde und als "zweifaktor.{lauf}@moqli.test" mit Passwort anmelde
    Und ich „Wiederherstellungscode verwenden“ wähle und den ersten Wiederherstellungscode eingebe
    Dann bin ich angemeldet und sehe die Startseite
    Und nimmt die Anmeldung den ersten Wiederherstellungscode kein zweites Mal an
    Und sind laut Kontoeinstellungen noch "9 von 10" Wiederherstellungscodes übrig

  @MOQLI-T284 @ui
  Szenario: „Mit mir geteilt“ zeigt nur ausdrückliche Einladungen, die Bibliotheksanalyse nennt ihren Stand
    Angenommen es gibt eine Person "mia.{lauf}@moqli.test" mit der Rolle "member"
    Und die Datei "Design A" ist direkt für "mia.{lauf}@moqli.test" freigegeben
    Und das Projekt "Teamprojekt" ist über ein Team für "mia.{lauf}@moqli.test" freigegeben
    Und die Datei "Organisationsdatei" ist für alle in der Organisation sichtbar
    Und ich bin als "mia.{lauf}@moqli.test" angemeldet
    Wenn ich die Startseite öffne
    Und ich in der Seitenleiste den Eintrag "Mit mir geteilt" öffne
    Dann stehen in „Mit mir geteilt“ die Datei "Design A" und das Projekt "Teamprojekt" mit „Geteilt von“, „Geteilt am“ und Rolle
    Und steht "Organisationsdatei" nicht in „Mit mir geteilt“
    Wenn ich in „Mit mir geteilt“ nach "design" suche und nach „Geteilt am“ sortiere
    Dann bleibt in „Mit mir geteilt“ nur "Design A"
    Wenn ich in „Mit mir geteilt“ doppelt auf "Design A" klicke
    Dann öffnet sich die geteilte Datei "Design A" im Editor
    Angenommen es gibt eine Person "leo.{lauf}@moqli.test" mit der Rolle "member"
    Und ich bin als "leo.{lauf}@moqli.test" angemeldet
    Wenn ich die Startseite öffne
    Und ich in der Seitenleiste den Eintrag "Mit mir geteilt" öffne
    Dann zeigt „Mit mir geteilt“ "Noch nichts mit dir geteilt" mit einer Erklärung
    Angenommen eine veröffentlichte Bibliothek "Analyse-Bibliothek"
    Und ich bin wieder als Administration angemeldet
    Und ich habe in der Seitenleiste „Verwaltung“ geöffnet
    Wenn ich in der Verwaltung den Reiter "Inhalte" › "Bibliotheken" öffne
    Dann nennt die Bibliotheksanalyse ihren Stand
    Wenn ich in der Bibliotheksanalyse auf „Neu berechnen“ klicke
    Dann listet die Bibliotheksanalyse "Analyse-Bibliothek" mit ihrer Version
