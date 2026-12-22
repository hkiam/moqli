# language: de
@bereich:prototyping
Funktionalität: Verbindungen bearbeiten, Aktionen und interaktive Komponenten
  Als Designerin möchte ich bestehende Verbindungen auf der Fläche umhängen, Aktionen fein einstellen und
  Komponenten mit eigenen Interaktionen bauen, damit der Prototyp ohne Umwege wartbar bleibt.

  Grundlage:
    Angenommen ich bin als Administration angemeldet

  @MOQLI-T266 @ui
  Szenario: Verbindungspfeile anklicken, Spitze umhängen, im Leeren loslassen bzw. Entf löscht die Verbindung
    Angenommen eine Datei mit den Frames "Login, Start, Hilfe"
    Und im Frame "Login" liegt die Schaltfläche "Anmelden"
    Und "Anmelden" navigiert bei Klick zu "Start"
    Und ich bearbeite die Datei im Arbeitsmodus Prototyp
    Wenn ich auf den Pfeil von "Anmelden" nach "Start" klicke
    Dann ist die Ebene "Anmelden" gewählt
    Wenn ich die Pfeilspitze von "Anmelden" nach "Start" auf den Frame "Hilfe" ziehe
    Dann navigiert "Anmelden" bei Klick zu "Hilfe"
    Wenn ich auf der Fläche ⌘Z drücke
    Dann navigiert "Anmelden" bei Klick zu "Start"
    Wenn ich die Pfeilspitze von "Anmelden" nach "Start" ins Leere ziehe
    Dann hat "Anmelden" keine Interaktion mehr
    Und gibt es die Ebene "Anmelden" weiterhin
    Wenn ich auf der Fläche ⌘Z drücke
    Dann navigiert "Anmelden" bei Klick zu "Start"
    Wenn ich auf den Pfeil von "Anmelden" nach "Start" klicke
    Und ich auf der Fläche Entf drücke
    Dann hat "Anmelden" keine Interaktion mehr
    Und gibt es die Ebene "Anmelden" weiterhin

  @MOQLI-T267 @ui
  Szenario: Aktionen: Overlay-Einstellungen an der Aktion, Aktionen umsortieren, Scrollposition beibehalten, Versatz
    Angenommen eine Datei mit den Frames "Liste, Detail, Menü"
    Und der Frame "Menü" ist 300 × 120 groß
    Und im Frame "Liste" liegt die Schaltfläche "Mehr"
    Und im Frame "Liste" liegt die Schaltfläche "Öffnen"
    Und im Frame "Liste" liegt die Schaltfläche "Ende"
    Und "Öffnen" navigiert bei Klick zu "Detail" und scrollt danach zu "Ende"
    Und ich bearbeite die Datei im Arbeitsmodus Prototyp
    Wenn ich die Ebene "Mehr" auswähle
    Und ich eine Interaktion hinzufüge
    Und ich als Aktion "Overlay öffnen" wähle
    Und ich als Ziel "Menü" wähle
    Dann zeigt die Aktion die Overlay-Einstellungen "Lage, Versatz X, Hintergrund, Schließen bei Klick außerhalb"
    Wenn ich als Lage "Unten mittig" wähle
    Dann öffnet "Mehr" das Overlay "Menü" mit der Lage "bottom-center"
    Wenn ich ab dem Bildschirm "Liste" präsentiere
    Und ich im Player auf "Mehr" klicke
    Dann ist im Player das Overlay "Menü" geöffnet
    Wenn ich im Player unten mittig in den Bildschirm klicke
    Dann ist im Player das Overlay "Menü" geöffnet
    Wenn ich den Player mit Esc schließe
    Und ich die Ebene "Öffnen" auswähle
    Und ich die Aktion 2 mit ⌥↑ nach oben schiebe
    Dann führt "Öffnen" zuerst "scroll-to" und dann "navigate" aus
    Wenn ich bei der Aktion "Scrollen zu" den Versatz Y 40 setze
    Dann hat die Aktion "scroll-to" von "Öffnen" den Versatz Y 40
    Wenn ich bei der Aktion "Navigieren zu" das Kästchen "Scrollposition beibehalten" aktiviere
    Dann behält die Aktion "navigate" von "Öffnen" die Scrollposition

  @MOQLI-T228 @ui
  Szenario: Interaktiver Schalter: „Variante wechseln“ an einer Variante im Set, „Ziehen“ löst erst nach Bewegung aus
    Angenommen eine Datei mit den Frames "Screen, Ziel"
    Und ein Komponentenset "Schalter" mit den Varianten "Ein=Ja, Ein=Nein"
    Und im Frame "Screen" liegt eine Instanz "Mein Schalter" von "Schalter" in der Variante "Ein=Nein"
    Und die Variante "Ein=Ja" wechselt bei Klick zur Variante "Ein=Nein"
    Und im Frame "Screen" liegt die Schaltfläche "Regler"
    Und "Regler" navigiert beim Ziehen zu "Ziel"
    Und ich bearbeite die Datei im Arbeitsmodus Prototyp
    Wenn ich die Ebene "Ein=Nein" auswähle
    Und ich eine Interaktion hinzufüge
    Dann bietet die Aktionsliste "Variante wechseln" an
    Wenn ich als Aktion "Variante wechseln" wähle
    Und ich als Variante "Ein=Ja" wähle
    Dann wechselt "Ein=Nein" bei Klick zur Variante "Ein=Ja"
    Wenn ich ab dem Bildschirm "Screen" präsentiere
    Und ich im Player auf "Mein Schalter" klicke
    Dann zeigt "Mein Schalter" im Player die Variante "Ein=Ja"
    Wenn ich im Player auf "Mein Schalter" klicke
    Dann zeigt "Mein Schalter" im Player die Variante "Ein=Nein"
    Wenn ich im Player auf "Regler" klicke
    Dann zeigt der Player den Bildschirm "Screen"
    Wenn ich im Player "Regler" ein Stück nach rechts ziehe
    Dann zeigt der Player den Bildschirm "Ziel"

  @MOQLI-T302 @ui
  Szenario: Verbindung von einer Ebene in einer Instanz ziehen legt eine Interaktion nur für diese Instanz an
    Angenommen eine Datei mit den Frames "Start, Details"
    Und eine Komponente "Karte" mit der Ebene "Knopf"
    Und im Frame "Start" liegt eine Instanz "Meine Karte" von "Karte"
    Und ich bearbeite die Datei im Arbeitsmodus Prototyp
    Wenn ich in der Instanz "Meine Karte" die Ebene "Knopf" auswähle
    Und ich den Verbindungsgriff von "Knopf" in "Meine Karte" auf den Frame "Details" ziehe
    Dann navigiert "Knopf" in "Meine Karte" bei Klick zu "Details" als Überschreibung der Instanz
    Und hat die Ebene "Knopf" in der Komponente "Karte" keine Interaktion
    Wenn ich ab dem Bildschirm "Start" präsentiere
    Und ich im Player auf "Meine Karte" klicke
    Dann zeigt der Player den Bildschirm "Details"
