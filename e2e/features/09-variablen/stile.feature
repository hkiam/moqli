# language: de
@bereich:variablen
Funktionalität: Stile anlegen, anwenden und zentral ändern
  Als Person im Designteam möchte ich Farb-, Text-, Effekt- und Rasterstile pflegen, damit gleiche Gestaltung an
  einer Stelle geändert werden kann und verknüpfte Ebenen nachziehen.

  @MOQLI-T106 @ui
  Szenario: Farbstil aus einer Ebene anlegen, auf eine zweite Ebene anwenden, zentral ändern und wieder lösen
    Angenommen eine Datei mit den blauen Rechtecken "Eins, Zwei"
    Und ich habe die Ebene "Eins" im Editor ausgewählt
    Wenn ich im Inspektor über „Stil für Füllung“ "Neuer Stil aus dieser Ebene …" wähle
    Dann zeigt die Füllung den verknüpften Stil "Füllung/Eins 1"
    Wenn ich die Ebene "Zwei" im Frame auswähle
    Und ich im Inspektor über „Stil für Füllung“ "Füllung/Eins 1" wähle
    Und ich die Stile öffne und die Farbe des Stils "Füllung/Eins 1" auf "FF8800" setze
    Dann hat "Eins" die Füllfarbe "#ff8800"
    Und hat "Zwei" die Füllfarbe "#ff8800"
    Und sehe ich den Text "2 Ebenen verwenden diesen Stil."
    Wenn ich die Stile schließe
    Und ich an der Füllung im Inspektor den Stil löse
    Dann hat "Zwei" keinen Füllstil mehr
    Und hat "Zwei" die Füllfarbe "#ff8800"

  @MOQLI-T107 @ui
  Szenariogrundriss: Stile jeder Art in den Stilen anlegen
    Angenommen eine leere Datei "Stile"
    Und ich die Datei öffne
    Und ich die Bearbeitung einschalte
    Wenn ich die Stile öffne
    Und ich in den Stilen die Art "<Art>" wähle und einen Stil anlege
    Dann steht in den Stilen der Stil "<Name>"
    Und zeigt die Art "<Art>" in den Stilen die Anzahl 1
    Und gibt es in der Datei einen Stil "<Name>" vom Typ "<Typ>"

    Beispiele:
      | Art     | Name           | Typ    |
      | Farben  | Farben/Stil 1  | paint  |
      | Text    | Text/Stil 1    | text   |
      | Effekte | Effekte/Stil 1 | effect |
      | Raster  | Raster/Stil 1  | grid   |

  @MOQLI-T249 @ui
  Szenario: Stile: Ordnerbaum aus Namen, Ordner umbenennen und mit ⌘Z zurücknehmen
    Angenommen eine Datei mit den Farbstilen "Marke/Primär, Marke/Sekundär, Grau/100"
    Und ich die Datei öffne
    Wenn ich die Stile öffne
    Dann zeigen die Stile die Ordner "Marke, Grau"
    Wenn ich in den Stilen den Ordner "Marke" in "Brand" umbenenne
    Dann gibt es in der Datei die Farbstile "Brand/Primär, Brand/Sekundär, Grau/100"
    Wenn ich den letzten Schritt mit ⌘Z zurücknehme
    Dann gibt es in der Datei die Farbstile "Marke/Primär, Marke/Sekundär, Grau/100"
