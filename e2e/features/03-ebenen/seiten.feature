# language: de
@bereich:ebenen
Funktionalität: Seiten – anlegen, umbenennen, sortieren, duplizieren und löschen
  Als Person, die Oberflächen entwirft, möchte ich die Seiten einer Datei in der Seitenliste verwalten,
  damit Entwürfe, Komponenten und Archiv sauber getrennt bleiben.

  Grundlage:
    Angenommen ich bin als Administration angemeldet

  @MOQLI-T23 @smoke @ui
  Szenario: Neue Seite über die Seitenliste anlegen
    Angenommen eine Datei mit den Ebenen:
      | Typ      | Name  | X | Y | B   | H   |
      | Rechteck | Karte | 0 | 0 | 100 | 100 |
    Und ich die Datei öffne
    Wenn ich in der Seitenliste auf „Neue Seite“ klicke
    Dann erscheint in der Seitenliste ein Namensfeld mit dem markierten Vorschlag "Seite 2"
    Wenn ich im Namensfeld der Seite "Entwürfe" eingebe und mit ↩ bestätige
    Dann lauten die Seiten in der Seitenliste "Seite 1, Entwürfe"
    Und ist in der Seitenliste die Seite "Entwürfe" geöffnet
    Und ist die Seite leer
    Und heißen die Seiten der Datei "Seite 1, Entwürfe"

  @MOQLI-T24 @ui
  Szenario: Seite per Doppelklick umbenennen
    Angenommen eine Datei mit den Seiten "Seite 1, Entwürfe"
    Und ich die Datei öffne
    Und der Bearbeitungsmodus ist eingeschaltet
    Wenn ich in der Seitenliste doppelt auf "Entwürfe" klicke
    Dann erscheint in der Seitenliste ein Namensfeld mit dem markierten Vorschlag "Entwürfe"
    Wenn ich im Namensfeld der Seite "Skizzen" eingebe und mit ↩ bestätige
    Dann lauten die Seiten in der Seitenliste "Seite 1, Skizzen"
    Wenn ich in der Seitenliste doppelt auf "Skizzen" klicke
    Und ich im Namensfeld der Seite "Verworfen" eingebe und mit Esc abbreche
    Dann lauten die Seiten in der Seitenliste "Seite 1, Skizzen"
    Und heißen die Seiten der Datei "Seite 1, Skizzen"

  @MOQLI-T25 @ui
  Szenario: Seiten per Ziehen und per Kontextmenü umsortieren
    Angenommen eine Datei mit den Seiten "Seite 1, Skizzen, Archiv"
    Und ich die Datei öffne
    Und der Bearbeitungsmodus ist eingeschaltet
    Wenn ich die Seite "Archiv" in der Seitenliste über die erste Seite ziehe
    Dann lauten die Seiten in der Seitenliste "Archiv, Seite 1, Skizzen"
    Wenn ich mit der rechten Maustaste auf die Seite "Archiv" klicke
    Dann ist im Kontextmenü "Nach oben" gesperrt
    Wenn ich im Kontextmenü "Nach unten" wähle
    Dann lauten die Seiten in der Seitenliste "Seite 1, Archiv, Skizzen"
    Und heißen die Seiten der Datei "Seite 1, Archiv, Skizzen"

  @MOQLI-T26 @ui
  Szenario: Seite duplizieren und löschen
    Angenommen eine Datei mit den Ebenen:
      | Typ      | Name  | X | Y | B   | H   | Seite   |
      | Rechteck | Karte | 0 | 0 | 100 | 100 | Skizzen |
    Und ich die Datei öffne
    Wenn ich mit der rechten Maustaste auf die Seite "Skizzen" klicke
    Und ich im Kontextmenü "Duplizieren" wähle
    Dann lauten die Seiten in der Seitenliste "Seite 1, Skizzen, Skizzen (Kopie)"
    Und ist in der Seitenliste die Seite "Skizzen (Kopie)" geöffnet
    Und steht in der Ebenenliste die Ebene "Karte"
    Und liegt auf der Seite "Skizzen (Kopie)" die Ebene "Karte"
    Wenn ich mit der rechten Maustaste auf die Seite "Skizzen (Kopie)" klicke
    Und ich im Kontextmenü "Seite löschen …" wähle
    Und ich die Rückfrage mit "Löschen" bestätige
    Dann lauten die Seiten in der Seitenliste "Seite 1, Skizzen"
    Und ist in der Seitenliste eine andere Seite als "Skizzen (Kopie)" geöffnet
    Und heißen die Seiten der Datei "Seite 1, Skizzen"
