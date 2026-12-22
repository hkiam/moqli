# language: de
@bereich:editor
Funktionalität: Editor – Ansicht, Zoom, Befehlspalette und Hauptmenü
  Als Person, die Oberflächen entwirft, möchte ich die Ansicht per Tastatur und Menü steuern, Befehle schnell finden
  und Hilfsmittel wie Lineale und Umriss-Ansicht zuschalten, damit ich mich auf großen Seiten zurechtfinde.

  Grundlage:
    Angenommen ich bin als Administration angemeldet

  @MOQLI-T15 @ui
  Szenario: Zoomen und Verschieben der Ansicht
    Angenommen eine Datei mit den Ebenen:
      | Typ      | Name   | X    | Y   | B   | H   | Füllung |
      | Rechteck | Links  | 0    | 0   | 100 | 100 | #3366ff |
      | Rechteck | Rechts | 2400 | 600 | 100 | 100 | #3366ff |
    Und ich die Datei öffne
    Wenn ich auf der Zeichenfläche die Tasten "⇧0" drücke
    Dann zeigt die Zoomanzeige "100 %"
    Wenn ich auf der Zeichenfläche die Tasten "+" drücke
    Dann ist der Zoom größer als 100 %
    Wenn ich auf der Zeichenfläche die Tasten "⇧1" drücke
    Dann zeigt die Zeichenfläche den ganzen Inhalt der Seite
    Und ist die Ebene "Links" auf der Zeichenfläche mit "#3366ff" gefüllt
    Wenn ich mir den Zoom merke
    Und ich die Zeichenfläche mit gedrückter Leertaste um 120 px nach links ziehe
    Dann liegt die Ebene "Rechts" auf der Zeichenfläche 120 px weiter links mit der Füllung "#3366ff"
    Und ist der Zoom unverändert
    Wenn ich mit der rechten Maustaste auf eine leere Stelle der Zeichenfläche klicke
    Und ich im Kontextmenü "Zoom" › "Zoom 100 %" wähle
    Dann zeigt die Zoomanzeige "100 %"

  @MOQLI-T16 @ui
  Szenario: Befehlspalette ⌘K findet und führt einen Ansicht-Befehl aus
    Angenommen eine Datei mit den Ebenen:
      | Typ      | Name   | X | Y | B   | H   |
      | Rechteck | Karte  | 0 | 0 | 100 | 100 |
    Und ich die Datei öffne
    Und die Lineale sind ausgeblendet
    Wenn ich die Befehlspalette mit ⌘K öffne
    Und ich in der Befehlspalette "Lineale" tippe
    Dann bietet die Befehlspalette als ersten Eintrag "Lineale ein/aus" mit dem Kürzel "⇧R" an
    Wenn ich die Tasten "↩" drücke
    Dann ist die Befehlspalette geschlossen
    Und sind die Lineale eingeblendet
    Wenn ich die Befehlspalette mit ⌘K öffne
    Und ich in der Befehlspalette "xyzxyz" tippe
    Dann zeigt die Befehlspalette "Kein passender Befehl"
    Wenn ich die Tasten "Esc" drücke
    Dann ist die Befehlspalette geschlossen

  @MOQLI-T17 @ui
  Szenario: Hauptmenü am Logo: Umriss-Ansicht ein- und ausschalten
    Angenommen eine Datei mit den Ebenen:
      | Typ      | Name  | X | Y | B   | H   | Füllung |
      | Rechteck | Karte | 0 | 0 | 200 | 200 | #3366ff |
    Und ich die Datei öffne
    Und die Zeichenfläche zeigt die Ebenen "Karte" groß
    Und ist die Ebene "Karte" auf der Zeichenfläche mit "#3366ff" gefüllt
    Wenn ich das Hauptmenü öffne
    Dann enthält das Hauptmenü die Einträge "Datei, Bearbeiten, Ansicht, Objekt, Anordnen, Auswahl, Komponenten, Werkzeuge, Einstellungen, Hilfe"
    Wenn ich das Menü schließe
    Und ich im Hauptmenü "Ansicht" › "Umriss-Ansicht" wähle
    Dann zeigt die Zeichenfläche in der Mitte der Ebene "Karte" den Seitenhintergrund "#f5f5f5"
    Wenn ich das Hauptmenü öffne
    Dann zeigt das Untermenü "Ansicht" den Eintrag "Umriss-Ansicht" mit dem Kürzel "⌘Y"
    Wenn ich das Menü schließe
    Und ich auf der Zeichenfläche die Tasten "⌘Y" drücke
    Dann ist die Ebene "Karte" auf der Zeichenfläche mit "#3366ff" gefüllt

  @MOQLI-T19 @ui
  Szenario: Lineale einblenden und Hilfslinie ziehen und entfernen
    Angenommen eine Datei mit den Ebenen:
      | Typ      | Name  | X | Y | B   | H   |
      | Rechteck | Karte | 0 | 0 | 200 | 200 |
    Und ich die Datei öffne
    Und die Lineale sind ausgeblendet
    Wenn ich auf der Zeichenfläche die Tasten "⇧R" drücke
    Dann sind die Lineale eingeblendet
    Wenn ich vom oberen Lineal eine Hilfslinie 150 px nach unten in die Zeichenfläche ziehe
    Dann hat die Seite eine waagerechte Hilfslinie
    Wenn ich die Hilfslinie zurück auf das obere Lineal ziehe
    Dann hat die Seite keine Hilfslinie
    Wenn ich auf der Zeichenfläche die Tasten "⇧R" drücke
    Dann sind die Lineale ausgeblendet
