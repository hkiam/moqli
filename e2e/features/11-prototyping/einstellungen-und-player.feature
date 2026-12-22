# language: de
@bereich:prototyping
Funktionalität: Prototyp-Einstellungen der Seite und Bedienung des Players
  Als Designerin möchte ich Gerät, Hintergrund und Abläufe einer Seite festlegen und im Player komfortabel
  präsentieren, damit alle denselben Prototyp sehen.

  Grundlage:
    Angenommen ich bin als Administration angemeldet

  @MOQLI-T265 @ui
  Szenario: Prototyp ohne Auswahl: Gerät und Hintergrund im Dokument, Abläufe mit „▶ ab hier“, Startfähnchen ziehen
    Angenommen eine Datei mit den Frames "Login, Start"
    Und der Bildschirm "Login" ist Startpunkt des Ablaufs "Anmeldung"
    Und ich bearbeite die Datei im Arbeitsmodus Prototyp
    Wenn ich für die Seite das Gerät "Smartphone" und den Hintergrund "#2b4a7a" wähle
    Und ich die Datei in einem zweiten Fenster im Arbeitsmodus Prototyp öffne
    Dann zeigt die Seite im zweiten Fenster das Gerät "Smartphone" und den Hintergrund "#2b4a7a"
    Wenn ich im zweiten Fenster präsentiere
    Dann zeigt der Player im zweiten Fenster "Passend · Smartphone"
    Und steht in den Abläufen der Seite "Anmeldung" mit einem Beschreibungsfeld
    Wenn ich beim Ablauf "Anmeldung" auf "ab hier" klicke
    Dann zeigt der Player den Bildschirm "Login"
    Wenn ich den Player mit Esc schließe
    Und ich das Startfähnchen "Anmeldung" von "Login" auf "Start" ziehe
    Dann beginnt der Ablauf "Anmeldung" bei "Start"
    Wenn ich auf der Fläche ⌘Z drücke
    Dann beginnt der Ablauf "Anmeldung" bei "Login"

  @MOQLI-T269 @ui
  Szenario: Player: Hotspots blinken bei Fehlklick, Größenmenü, Kommentare beantworten, in neuem Tab präsentieren
    Angenommen eine Datei mit den Frames "Liste, Detail"
    Und im Frame "Liste" liegt die Schaltfläche "Zeile 1"
    Und im Frame "Liste" liegt die Schaltfläche "Zeile 2"
    Und im Frame "Liste" liegt die Schaltfläche "Zeile 3"
    Und "Zeile 1" navigiert bei Klick zu "Detail"
    Und "Zeile 2" navigiert bei Klick zu "Detail"
    Und "Zeile 3" navigiert bei Klick zu "Detail"
    Und auf dem Frame "Liste" steht der Kommentar "Bitte Abstände prüfen"
    Und die Datei hat eine gesicherte Version
    Und ich bearbeite die Datei im Arbeitsmodus Prototyp
    Wenn ich die Ebene "Liste" auswähle
    Und ich im Menü "Präsentieren: Optionen" den Eintrag "In neuem Tab präsentieren" wähle
    Dann öffnet sich ein neuer Tab mit dem Player auf dem Bildschirm "Liste"
    Wenn ich ab dem Bildschirm "Liste" präsentiere
    Und ich im Player auf eine Stelle ohne Interaktion klicke
    Dann blinken im Player 3 klickbare Stellen auf
    Wenn ich im Player-Menü "Größe und Gerät" den Eintrag "Breite füllen" wähle
    Dann zeigt die Player-Leiste "Breite füllen · Ohne Rahmen"
    Wenn ich in der Player-Leiste auf "Kommentare" klicke
    Und ich im Player den Kommentar-Pin von "E2E Admin" öffne und "Erledige ich" antworte
    Dann hat der Kommentar "Bitte Abstände prüfen" die Antwort "Erledige ich"
