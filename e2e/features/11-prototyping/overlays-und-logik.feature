# language: de
@bereich:prototyping
Funktionalität: Overlays, Sheets und Prototyp-Logik
  Als Designerin möchte ich Menüs als Overlay oder Sheet öffnen und mit Variablen rechnen,
  damit sich der Prototyp wie die spätere App verhält.

  Grundlage:
    Angenommen ich bin als Administration angemeldet

  @MOQLI-T135 @ui
  Szenario: Overlay öffnen mit Lage, Hintergrund und Schließen bei Klick außerhalb
    Angenommen eine Datei mit den Frames "Liste, Menü-Overlay"
    Und der Frame "Menü-Overlay" ist 300 × 120 groß
    Und im Frame "Liste" liegt die Schaltfläche "Menü"
    Und ich bearbeite die Datei im Arbeitsmodus Prototyp
    Wenn ich die Ebene "Menü-Overlay" auswähle
    Und ich den Bereich "Als Overlay" aufklappe
    Und ich als Lage "Unten mittig" wähle
    Dann ist das Kästchen "Hintergrund" aktiviert
    Und ist das Kästchen "Schließen bei Klick außerhalb" aktiviert
    Und erscheint "Menü-Overlay" als Overlay mit der Lage "bottom-center"
    Wenn ich die Ebene "Menü" auswähle
    Und ich eine Interaktion hinzufüge
    Und ich als Aktion "Overlay öffnen" wähle
    Und ich als Ziel "Menü-Overlay" wähle
    Dann löst "Menü" bei "click" die Aktion "overlay" mit Ziel "Menü-Overlay" aus
    Wenn ich ab dem Bildschirm "Liste" präsentiere
    Und ich im Player auf "Menü" klicke
    Dann ist im Player das Overlay "Menü-Overlay" geöffnet
    Wenn ich im Player unten mittig in den Bildschirm klicke
    Dann ist im Player das Overlay "Menü-Overlay" geöffnet
    Wenn ich im Player außerhalb des Overlays klicke
    Dann ist im Player kein Overlay geöffnet
    Und zeigt der Player den Bildschirm "Liste"

  @MOQLI-T139 @ui
  Szenario: Bottom-Sheet: Overlay als Sheet von unten mit Rastpunkten und Wegwischen
    Angenommen eine Datei mit den Frames "Karte, Filter-Sheet"
    Und im Frame "Karte" liegt die Schaltfläche "Filter"
    Und "Filter" öffnet bei Klick das Overlay "Filter-Sheet"
    Und ich bearbeite die Datei im Arbeitsmodus Prototyp
    Wenn ich die Ebene "Filter" auswähle
    Und ich das Kästchen "Als Sheet von unten" aktiviere
    Dann sehe ich im Inspektor das Feld "Rastpunkte"
    Und ist das Kästchen "Wegwischen" aktiviert
    Und zeigt der Inspektor den Übergang "Hineinbewegen"
    Und öffnet "Filter" das Overlay "Filter-Sheet" als Sheet von unten
    Wenn ich ab dem Bildschirm "Karte" präsentiere
    Und ich im Player auf "Filter" klicke
    Dann ist im Player das Overlay "Filter-Sheet" geöffnet
    Wenn ich das Sheet im Player nach unten aus dem Bild ziehe
    Dann ist im Player kein Overlay geöffnet
    Und zeigt der Player den Bildschirm "Karte"

  @MOQLI-T138 @ui
  Szenario: Variable setzen und Text aus Variable: Zähler erhöht sich bei jedem Klick
    Angenommen eine Datei mit den Frames "Warenkorb, Fertig"
    Und die Datei hat die Zahlenvariable "zaehler" mit dem Wert 0
    Und im Frame "Warenkorb" liegt die Textebene "Anzahl"
    Und im Frame "Warenkorb" liegt die Schaltfläche "Plus"
    Und im Frame "Warenkorb" liegt die Schaltfläche "Prüfen"
    Und "Prüfen" führt zu "Fertig", wenn "{zaehler} == 3" gilt
    Und ich bearbeite die Datei im Arbeitsmodus Prototyp
    Wenn ich die Ebene "Anzahl" auswähle
    Und ich im Feld "Text aus Variable" die Variable "zaehler" wähle
    Und ich die Ebene "Plus" auswähle
    Und ich eine Interaktion hinzufüge
    Und ich als Aktion "Variable setzen" wähle
    Und ich als Variable "zaehler" wähle
    Und ich als Wert "{zaehler} + 1" eintrage
    Dann ist die Textebene "Anzahl" an die Variable "zaehler" gebunden
    Und setzt "Plus" bei Klick die Variable "zaehler" auf "{zaehler} + 1"
    Wenn ich ab dem Bildschirm "Warenkorb" präsentiere
    Und ich im Player 3-mal auf "Plus" klicke
    Und ich im Player auf "Prüfen" klicke
    Dann zeigt der Player den Bildschirm "Fertig"
