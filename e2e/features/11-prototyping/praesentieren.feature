# language: de
@bereich:prototyping
Funktionalität: Präsentieren, Abläufe, Geräte und Usability-Tests
  Als Designerin möchte ich Prototypen präsentieren, teilen, aufnehmen und mit Testpersonen prüfen,
  damit Entscheidungen auf einem klickbaren Stand beruhen.

  Grundlage:
    Angenommen ich bin als Administration angemeldet

  @MOQLI-T141 @ui
  Szenario: Ablaufkarte zeigt Bildschirme mit Übergängen und kopiert sie als Mermaid
    Angenommen eine Datei mit den Frames "Start, Details, Fertig"
    Und im Frame "Start" liegt die Schaltfläche "Weiter"
    Und im Frame "Details" liegt die Schaltfläche "Abschließen"
    Und "Weiter" navigiert bei Klick zu "Details"
    Und "Abschließen" navigiert bei Klick zu "Fertig"
    Und der Bildschirm "Start" ist Startpunkt des Ablaufs "Kauf"
    Und ich bearbeite die Datei im Arbeitsmodus Prototyp
    Wenn ich in der Werkzeugleiste links "Ablauf" öffne
    Dann zeigt die Ablaufkarte "3 Bildschirme · 2 Übergänge"
    Und ist in der Ablaufkarte der Bildschirm "Start" als Start markiert
    Und ist in der Ablaufkarte das Kästchen "Auslöser zeigen" aktiviert
    Und tragen die Pfeile der Ablaufkarte die Beschriftung "Tippen"
    Wenn ich in der Ablaufkarte auf "Als Mermaid kopieren" klicke
    Dann erscheint die Meldung "Ablauf als Mermaid kopiert – passt in Tickets, Pull Requests und Markdown."
    Und enthält die Zwischenablage "mermaid"

  @MOQLI-T142 @ui
  Szenario: Prototyp-Link kopieren und Präsentation als GIF aufnehmen
    Angenommen eine Datei mit den Frames "Start, Details"
    Und im Frame "Start" liegt die Schaltfläche "Weiter"
    Und "Weiter" navigiert bei Klick zu "Details"
    Und die Datei hat eine gesicherte Version
    Und ich bearbeite die Datei im Arbeitsmodus Prototyp
    Wenn ich ab dem Bildschirm "Start" präsentiere
    Und ich in der Player-Leiste auf "Prototyp-Link kopieren" klicke
    Dann erscheint die Meldung "Prototyp-Link kopiert – öffnet direkt die Präsentation ab diesem Bildschirm."
    Wenn ich den kopierten Link in einem neuen Tab öffne
    Dann zeigt der Player im neuen Tab den Bildschirm "Start"
    Wenn ich in der Player-Leiste die Aufnahme "GIF aufnehmen" starte
    Dann zeigt die Player-Leiste eine laufende Zeitanzeige
    Wenn ich die Aufnahme über die Zeitanzeige beende
    Dann lädt der Browser die Datei "Start.gif" herunter
    Und erscheint die Meldung "Aufnahme gespeichert (GIF"

  @MOQLI-T140 @ui
  Szenario: Gerät je Bildschirm setzen und im Player mit Geräterahmen zeigen
    Angenommen eine Datei mit den Frames "Login"
    Und ich bearbeite die Datei im Arbeitsmodus Prototyp
    Wenn ich mit ⌥⇧D das Panel "Geräte & Breakpoints" öffne
    Und ich beim Bildschirm "Login" das Gerät "iPhone 16 · 393×852" wähle
    Dann zeigt die Geräteliste für "Login" die Größe "393 × 852"
    Und ist beim Bildschirm "Login" das Gerät "iPhone 16 · 393×852" gewählt
    Und ist der Frame "Login" 393 × 852 groß
    Wenn ich ab dem Bildschirm "Login" präsentiere
    Dann zeigt der Player den Bildschirm "Login"
    Und zeigt die Player-Leiste "Passend · Gerät automatisch"
    Wenn ich im Player-Menü "Größe und Gerät" den Eintrag "Ohne Rahmen" wähle
    Dann zeigt die Player-Leiste "Passend · Ohne Rahmen"

  @MOQLI-T143 @ui
  Szenario: Usability-Test anlegen, freigeben und Testlink kopieren
    Angenommen eine Datei mit den Frames "Start, Urlaub"
    Und im Frame "Start" liegt die Schaltfläche "Urlaub beantragen"
    Und "Urlaub beantragen" navigiert bei Klick zu "Urlaub"
    Und die Datei hat eine gesicherte Version
    Und ich bearbeite die Datei im Arbeitsmodus Prototyp
    Wenn ich in der Werkzeugleiste links "Tests" öffne
    Dann ist das Fenster "Usability-Tests" offen
    Wenn ich im Fenster "Usability-Tests" die Schaltfläche "Neuer Test" anklicke
    Und ich im Test als Titel "Urlaub beantragen" eintrage
    Und ich im Test als Aufgabe "Finde den Urlaubsantrag" eintrage
    Und ich im Test als Start-Bildschirm "Start" wähle
    Und ich im Test den Ziel-Bildschirm "Urlaub" hinzufüge
    Und ich im Fenster "Neuer Usability-Test" die Schaltfläche "Speichern und freigeben" anklicke
    Dann steht der Test "Urlaub beantragen" mit dem Status "Offen" und "1 Aufgabe" in der Liste
    Wenn ich im Fenster "Usability-Tests" die Schaltfläche "Link kopieren" anklicke
    Dann erscheint die Meldung "Testlink kopiert"
    Und enthält die Zwischenablage "http"
