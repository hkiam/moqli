# language: de
@bereich:ki @mode:serial @aendert-org-ki
Funktionalität: KI-Befehle, KI-Chat und Agenten im Editor
  Als Designerin möchte ich wiederkehrende Arbeiten an die KI geben und ihre Vorschläge erst als Vorschau sehen,
  damit nichts ungeprüft in der Datei landet. In der Testumgebung antwortet ein Test-Modell mit festen Antworten.

  @MOQLI-T197 @ui
  Szenario: Ohne eingerichtete KI bietet die Palette nur Befehle ohne KI an
    Angenommen auf dem Server ist kein KI-Modell eingerichtet
    Und eine Datei mit den Frames "Start"
    Und ich die Datei im gemeinsamen Bearbeiten öffne
    Und ich im Ebenenpanel die Ebenen "Start" markiere
    Wenn ich die Befehlspalette mit dem Tastenkürzel öffne
    Dann zeigt die Befehlspalette den Platzhalter "Befehl, Datei, Projekt oder Person suchen …"
    Und sehe ich den Text "KI ist auf diesem Server nicht eingerichtet – nur Befehle ohne KI."
    Und ist der KI-Befehl "Ebenen benennen" in der Befehlspalette gesperrt
    Wenn ich in der Befehlspalette "Auto Layout hinzufügen" suche und mit Enter ausführe
    Dann hat "Start" Auto Layout
    Wenn ich den KI-Chat mit dem Tastenkürzel öffne
    Dann ist das Eingabefeld des KI-Assistenten gesperrt mit dem Hinweis "KI ist nicht eingerichtet (Verwaltung › KI)"

  @MOQLI-T192 @smoke @ui
  Szenario: Standardnamen per KI ersetzen, anwenden und rückgängig machen
    Angenommen in der Verwaltung ist unter „KI“ ein Test-Modell eingerichtet
    Und ein Frame "Frame 1" mit den unbenannten Ebenen "Rectangle 12, Frame 3"
    Und ich die Datei im gemeinsamen Bearbeiten öffne
    Und ich im Ebenenpanel die Ebenen "Frame 1" markiere
    Wenn ich die Befehlspalette mit dem Tastenkürzel öffne
    Dann zeigt die Befehlspalette den Platzhalter "Befehl, Datei, Projekt oder Person suchen – oder der KI sagen, was sie tun soll …"
    Wenn ich in der Befehlspalette "Ebenen benennen" suche und mit Enter ausführe
    Dann erscheint der KI-Vorschlag "Ebenen benennen" mit "3 geändert"
    Wenn ich den KI-Vorschlag anwende
    Dann erscheint die Meldung "KI-Vorschlag angewendet – ⌘Z macht ihn rückgängig."
    Und zeigt das Ebenenpanel "Bereich 1"
    Und heißen die Ebenen im Frame "Frame 1" "Element 2, Bereich 3"
    Wenn ich die Änderung mit Rückgängig zurücknehme
    Dann heißen die Ebenen im Frame "Frame 1" "Rectangle 12, Frame 3"
    Und heißen die Ebenen auf der Seite "Frame 1"

  @MOQLI-T193 @ui
  Szenario: Freie Anweisung als „KI: …“ an die Auswahl geben
    Angenommen in der Verwaltung ist unter „KI“ ein Test-Modell eingerichtet
    Und eine Datei mit den Frames "Karte"
    Und ich die Datei im gemeinsamen Bearbeiten öffne
    Und ich im Ebenenpanel die Ebenen "Karte" markiere
    Wenn ich die Befehlspalette mit dem Tastenkürzel öffne
    Und ich in der Befehlspalette die Anweisung "Mach das rot" eingebe
    Dann bietet die Befehlspalette den Eintrag "KI: „Mach das rot“" an
    Wenn ich den Eintrag "KI: „Mach das rot“" der Befehlspalette wähle
    Dann erscheint der KI-Vorschlag "Mach das rot" mit "1 geändert"
    Wenn ich den KI-Vorschlag anwende
    Dann ist die Ebene "Karte" rot gefüllt

  @MOQLI-T194 @ui
  Szenario: „Texte umschreiben …“ mit Vorgabe als Vorschau prüfen und verwerfen
    Angenommen in der Verwaltung ist unter „KI“ ein Test-Modell eingerichtet
    Und eine Datei mit den Texten "Bitte geben Sie hier Ihre E-Mail-Adresse ein" im Frame "Formular"
    Und ich die Datei im gemeinsamen Bearbeiten öffne
    Und ich im Ebenenpanel die Ebenen "Formular" markiere
    Wenn ich die Befehlspalette mit dem Tastenkürzel öffne
    Und ich in der Befehlspalette "Texte umschreiben" suche und mit Enter ausführe
    Und ich in der Befehlspalette die Anweisung "kürzer" eingebe
    Und ich den Eintrag "kürzer" der Befehlspalette wähle
    Dann erscheint der KI-Vorschlag "Texte umschreiben: kürzer" mit "1 geändert"
    Wenn ich den KI-Vorschlag verwerfe
    Dann lauten die Texte im Frame "Formular" "Bitte geben Sie hier Ihre E-Mail-Adresse ein"

  @MOQLI-T195 @ui
  Szenario: „Übersetzen …“ nach Englisch anwenden und mit Rückgängig zurücknehmen
    Angenommen in der Verwaltung ist unter „KI“ ein Test-Modell eingerichtet
    Und eine Datei mit den Texten "Anmelden, Passwort" im Frame "Login"
    Und ich die Datei im gemeinsamen Bearbeiten öffne
    Und ich im Ebenenpanel die Ebenen "Login" markiere
    Wenn ich die Befehlspalette mit dem Tastenkürzel öffne
    Und ich in der Befehlspalette "Übersetzen" suche und mit Enter ausführe
    Und ich in der Befehlspalette als Vorgabe "Englisch" wähle
    Dann erscheint der KI-Vorschlag "Übersetzen nach Englisch" mit "2 geändert"
    Wenn ich den KI-Vorschlag anwende
    Dann lauten die Texte im Frame "Login" "Sign in, Password"
    Wenn ich die Änderung mit Rückgängig zurücknehme
    Dann lauten die Texte im Frame "Login" "Anmelden, Passwort"

  @MOQLI-T196 @ui
  Szenario: „Oberfläche aus Komponenten bauen …“ ohne Auswahl legt einen neuen Frame aus Instanzen an
    Angenommen in der Verwaltung ist unter „KI“ ein Test-Modell eingerichtet
    Und eine Datei, deren Design-System die Komponenten "Button, Eingabefeld" enthält
    Und ich die Datei im gemeinsamen Bearbeiten öffne
    Wenn ich die Befehlspalette mit dem Tastenkürzel öffne
    Dann sehe ich den Text "Ohne Auswahl legt „Oberfläche aus Komponenten bauen …“ einen neuen Frame an; für die übrigen KI-Befehle zuerst Ebenen auswählen."
    Wenn ich in der Befehlspalette "Oberfläche aus Komponenten bauen" suche und mit Enter ausführe
    Und ich in der Befehlspalette als Vorgabe "Login-Formular" wähle
    Dann erscheint der KI-Vorschlag "Oberfläche: Login-Formular" mit "2 neu"
    Wenn ich den KI-Vorschlag anwende
    Dann enthält der neue Frame "Login-Formular" Instanzen von "Button, Eingabefeld"

  @MOQLI-T198 @ui
  Szenario: KI-Chat: Vorschlag aus dem Chat in der Vorschau ansehen und anwenden
    Angenommen in der Verwaltung ist unter „KI“ ein Test-Modell eingerichtet
    Und eine Datei mit den Frames "Start"
    Und ich die Datei im gemeinsamen Bearbeiten öffne
    Wenn ich den KI-Chat mit dem Tastenkürzel öffne
    Und ich im KI-Chat "Bau mir einen Anmeldebildschirm" sende
    Dann antwortet der KI-Chat mit "Test-KI: Ich habe einen Entwurf angelegt."
    Und zeigt der KI-Chat beim Vorschlag "Frame „KI-Entwurf“ angelegt"
    Und liegt auf der Seite kein Frame "KI-Entwurf"
    Wenn ich im KI-Chat beim Vorschlag "Anwenden" klicke
    Dann erscheint die Meldung "KI-Vorschlag angewendet – ⌘Z macht ihn rückgängig."
    Und zeigt der KI-Chat beim Vorschlag "✓ angewendet"
    Und liegt auf der Seite ein Frame "KI-Entwurf"

  @MOQLI-T199 @ui
  Szenario: Eigenen Agenten mit Anweisungen und Startaufgabe anlegen und im Chat nutzen
    Angenommen in der Verwaltung ist unter „KI“ ein Test-Modell eingerichtet
    Und eine Datei mit den Frames "Start"
    Und ich die Datei im gemeinsamen Bearbeiten öffne
    Wenn ich den KI-Chat mit dem Tastenkürzel öffne
    Und ich im KI-Chat über die Agentenauswahl "Neuer Agent …" wähle
    Und ich im Dialog "Neuer Agent" den Agenten "Barrierefreiheit prüfen" mit den Anweisungen "Prüfe Kontraste und fehlende Beschriftungen, antworte knapp." und der Startaufgabe "Prüf die Auswahl" für "Nur mich" anlege
    Dann erscheint die Meldung "Agent „Barrierefreiheit prüfen“ angelegt"
    Und zeigt die Agentenauswahl im KI-Chat "Barrierefreiheit prüfen"
    Und steht im leeren KI-Chat die Startaufgabe "Prüf die Auswahl" als Schaltfläche
    Wenn ich im KI-Chat die Startaufgabe "Prüf die Auswahl" wähle
    Dann antwortet der KI-Chat mit "Test-KI (Barrierefreiheit prüfen):"

  @MOQLI-T201 @api
  Szenario: Agent mit „@Name“ in einem Kommentar automatisch starten – Antwort als Kommentar
    Angenommen in der Verwaltung ist unter „KI“ ein Test-Modell eingerichtet
    Und eine Datei mit den Frames "Dashboard"
    Und ein Agent "Kontrastprüfer", der bei „@Name“ in einem Kommentar automatisch startet
    Wenn ich am Frame "Dashboard" den Kommentar "@Kontrastprüfer Sind die Kontraste ausreichend?" schreibe
    Dann antwortet der Agent "Kontrastprüfer" im selben Kommentarfaden
    Und liegt der Änderungsvorschlag des Agenten offen zur Prüfung vor und die Datei ist unverändert

  @MOQLI-T256 @ui
  Szenario: KI-Aktionen im Kontextmenü, Lauf abbrechen und KI für die Organisation abschalten
    Angenommen in der Verwaltung ist unter „KI“ ein Test-Modell eingerichtet
    Und eine Datei mit den Texten "Ihre Anmeldung war leider nicht erfolgreich, Bitte warten" im Frame "Hinweis"
    Und ich die Datei im gemeinsamen Bearbeiten öffne
    Und ich im Ebenenpanel "Hinweis" aufklappe
    Wenn ich im Kontextmenü der Ebene "Ihre Anmeldung war leider nicht erfolgreich" "KI › Kürzen" wähle
    Dann erscheint der KI-Vorschlag "Texte kürzen" mit "1 geändert"
    Wenn ich den KI-Vorschlag anwende
    Dann lauten die Texte im Frame "Hinweis" "Ihre Anmeldung, Bitte warten"
    Wenn ich die Änderung mit Rückgängig zurücknehme
    Dann lauten die Texte im Frame "Hinweis" "Ihre Anmeldung war leider nicht erfolgreich, Bitte warten"
    Wenn ich im Kontextmenü der Ebene "Bitte warten" "KI › Übersetzen › Englisch" wähle
    Dann läuft eine Laufanzeige "Übersetze nach Englisch …" mit „Abbrechen“
    Wenn ich den laufenden KI-Auftrag abbreche
    Dann erscheint die Meldung "KI-Auftrag abgebrochen."
    Und lauten die Texte im Frame "Hinweis" "Ihre Anmeldung war leider nicht erfolgreich, Bitte warten"
    Wenn ich in der Verwaltung unter „KI“ den Schalter "KI in dieser Organisation erlaubt" ausschalte
    Und ich die Datei im gemeinsamen Bearbeiten öffne
    Dann fehlt im Kontextmenü der Ebene "Hinweis" das Untermenü „KI“
    Und lehnt der Server einen KI-Auftrag für die Datei mit "KI ist in dieser Organisation abgeschaltet" ab
    Und nimmt der Server nach dem Wiedereinschalten in der Verwaltung KI-Aufträge wieder an
