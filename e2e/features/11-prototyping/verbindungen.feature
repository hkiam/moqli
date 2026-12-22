# language: de
@bereich:prototyping
Funktionalität: Prototyp-Verbindungen, Auslöser und Übergänge
  Als Designerin möchte ich Bildschirme über Interaktionen verknüpfen und den Ablauf präsentieren,
  damit ich Klickpfade ohne Code zeigen und prüfen kann.

  Grundlage:
    Angenommen ich bin als Administration angemeldet

  @MOQLI-T133 @smoke @ui
  Szenario: Verbindung auf der Fläche ziehen und im Präsentationsmodus durchklicken
    Angenommen eine Datei mit den Frames "Start, Details"
    Und im Frame "Start" liegt die Schaltfläche "Weiter"
    Und ich bearbeite die Datei im Arbeitsmodus Prototyp
    Wenn ich die Ebene "Weiter" auswähle
    Und ich den Verbindungsgriff von "Weiter" auf den Frame "Details" ziehe
    Dann navigiert "Weiter" bei Klick zu "Details"
    Und zeigt der Inspektor die Interaktion "Klick" mit der Aktion "Navigieren zu" und dem Ziel "Details"
    Wenn ich ab dem Bildschirm "Start" präsentiere
    Dann zeigt der Player den Bildschirm "Start"
    Wenn ich im Player auf "Weiter" klicke
    Dann zeigt der Player den Bildschirm "Details"
    Wenn ich den Player mit Esc schließe
    Dann ist der Player geschlossen

  @MOQLI-T134 @ui
  Szenario: Interaktion im Inspektor anlegen: Übergang Smart Animate mit Feder-Verlauf
    Angenommen eine Datei mit den Frames "Karte zu, Karte offen"
    Und ich bearbeite die Datei im Arbeitsmodus Prototyp
    Wenn ich die Ebene "Karte zu" auswähle
    Und ich eine Interaktion hinzufüge
    Und ich als Ziel "Karte offen" wähle
    Und ich als Übergang "Smart Animate" wähle
    Und ich als Verlauf "Feder: federnd" wähle
    Dann zeigt der Inspektor die Interaktion "Klick" mit der Aktion "Navigieren zu" und dem Ziel "Karte offen"
    Und zeigt der Inspektor den Übergang "Smart Animate" mit dem Verlauf "Feder: federnd"
    Und hat die Verbindung von "Karte zu" den Übergang "smart-animate" mit Federverlauf
    Wenn ich ab dem Bildschirm "Karte zu" präsentiere
    Und ich im Player auf "Karte zu" klicke
    Dann zeigt der Player den Bildschirm "Karte offen"

  @MOQLI-T136 @ui
  Szenario: Tasten-Auslöser: Pfeiltaste rechts navigiert im Player zum nächsten Bildschirm
    Angenommen eine Datei mit den Frames "Folie 1, Folie 2"
    Und ich bearbeite die Datei im Arbeitsmodus Prototyp
    Wenn ich die Ebene "Folie 1" auswähle
    Und ich eine Interaktion hinzufüge
    Und ich als Auslöser "Taste" wähle
    Und ich ins Tastenfeld klicke und die Taste "ArrowRight" drücke
    Und ich als Ziel "Folie 2" wähle
    Dann zeigt das Tastenfeld "→"
    Und löst "Folie 1" bei "key" die Aktion "navigate" mit Ziel "Folie 2" aus
    Wenn ich ab dem Bildschirm "Folie 1" präsentiere
    Und ich im Player die Taste "ArrowRight" drücke
    Dann zeigt der Player den Bildschirm "Folie 2"

  @MOQLI-T137 @ui
  Szenario: Geste: Wischen nach links wechselt im Player den Bildschirm
    Angenommen eine Datei mit den Frames "Karte 1, Karte 2"
    Und ich bearbeite die Datei im Arbeitsmodus Prototyp
    Wenn ich die Ebene "Karte 1" auswähle
    Und ich eine Interaktion hinzufüge
    Und ich als Auslöser "Wischen nach links" wähle
    Und ich als Ziel "Karte 2" wähle
    Und ich als Übergang "Schieben" wähle
    Und ich als Richtung "von rechts" wähle
    Dann löst "Karte 1" bei "swipe-left" die Aktion "navigate" mit Ziel "Karte 2" aus
    Wenn ich ab dem Bildschirm "Karte 1" präsentiere
    Und ich im Player von rechts nach links über den Bildschirm wische
    Dann zeigt der Player den Bildschirm "Karte 2"
