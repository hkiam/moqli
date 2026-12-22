# language: de
@bereich:text
Funktionalität: Text auf Pfad
  Als Gestalterin möchte ich Text an einer Form entlang laufen lassen, Seite und Richtung umstellen, ihn wieder lösen
  und als echten SVG-Text exportieren.

  @MOQLI-T287 @ui
  Szenario: Text auf eine Ellipse setzen, Seite und Spiegeln wählen, als SVG-textPath exportieren und vom Pfad lösen
    Angenommen eine Datei mit den Ebenen:
      | Typ     | Name  | X | Y | B   | H   |
      | Ellipse | Kreis | 0 | 0 | 200 | 200 |
    Wenn ich die Datei öffne
    Und der Bearbeitungsmodus ist eingeschaltet
    Und ich mit dem Textwerkzeug auf den Rand von "Kreis" klicke und "Moqli Text auf Pfad" tippe
    Dann läuft ein Text "Moqli Text auf Pfad" am Pfad von "Kreis" entlang und "Kreis" bleibt erhalten
    Und zeigt der Inspektor den Abschnitt „Text auf Pfad“ mit Start und Pfadlänge
    Wenn ich im Abschnitt „Text auf Pfad“ die Seite "Darunter" wähle und „Spiegeln“ einschalte
    Dann liegt der Text im Dokument unter dem Pfad und gespiegelt
    Wenn ich den Text als SVG mit abgeschaltetem „Text als Pfade“ exportiere
    Dann enthält die exportierte SVG-Datei ein textPath-Element
    Wenn ich im Abschnitt „Text auf Pfad“ auf „Vom Pfad lösen“ klicke
    Dann ist "Moqli Text auf Pfad" im Dokument wieder ein gerader Text
