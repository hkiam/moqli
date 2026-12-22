# language: de
@bereich:anmeldung
Funktionalität: Anmeldung und Sitzung
  Als Person mit Konto möchte ich mich mit E-Mail-Adresse und Passwort an- und abmelden,
  damit nur berechtigte Personen an Entwürfen arbeiten.

  Grundlage:
    Angenommen ich bin nicht angemeldet

  @MOQLI-T1 @smoke @ui
  Szenario: Anmelden mit E-Mail-Adresse und Passwort führt zur Startseite
    Wenn ich mich mit der E-Mail-Adresse der Administration und dem Passwort "<richtig>" anmelde
    Dann sehe ich die Überschrift "Zuletzt bearbeitet"
    Und enthält die Seitenleiste "Erwähnungen, Papierkorb, Abmelden"
    Und steht in der Seitenleiste der Name der Administration

  @MOQLI-T2 @ui
  Szenario: Anmeldung mit falschem Passwort wird abgelehnt
    Wenn ich mich mit der E-Mail-Adresse der Administration und dem Passwort "falsch-falsch-123" anmelde
    Dann sehe ich den Text "E-Mail-Adresse oder Passwort ist falsch."
    Und sehe ich die Überschrift "Anmelden"
    Und sehe ich den Text "Zuletzt bearbeitet" nicht

  @MOQLI-T3 @ui
  Szenario: Abmelden über die Seitenleiste beendet die Sitzung
    Wenn ich mich mit der E-Mail-Adresse der Administration und dem Passwort "<richtig>" anmelde
    Und ich auf "Abmelden" klicke
    Dann sehe ich die Überschrift "Anmelden"
    Wenn ich die Startseite öffne
    Dann bin ich auf der Seite "/login"
    Und sehe ich die Überschrift "Anmelden"
