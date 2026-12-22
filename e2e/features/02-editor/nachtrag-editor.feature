# language: de
@bereich:editor
Funktionalität: Editor – Tastaturlayout und Restpunkte
  Als Gestalterin mit deutscher Tastatur möchte ich Kürzel auf den Tasten meines Layouts drücken und sehen;
  beim ersten Wechsel auf eine Seite will ich deren ganzen Inhalt sehen.

  @MOQLI-T286 @ui
  Szenario: Tastaturlayout wird erkannt, deutsche Kürzel werden angezeigt und wirken, festes Layout umstellbar
    Angenommen der Browser meldet ein deutsches Tastaturlayout
    Und eine Datei mit den Ebenen:
      | Typ      | Name   | X   | Y   | B   | H   | Füllung |
      | Rechteck | Hinten | 0   | 0   | 200 | 200 | #ff0000 |
      | Rechteck | Vorn   | 100 | 100 | 200 | 200 | #0000ff |
    Wenn ich meine Kontoeinstellungen öffne
    Dann steht unter „Tastaturkürzel“ beim Tastaturlayout "Automatisch erkennen: Deutsch (QWERTZ)"
    Und zeigt die Kürzelübersicht bei "Vergrößern" "⌘+" und nicht "⌘="
    Und zeigt die Kürzelübersicht bei "Eine Ebene nach vorn" "⌘Ä" und nicht "⌘]"
    Wenn ich die Datei öffne
    Und der Bearbeitungsmodus ist eingeschaltet
    Und ich mir den Zoom merke
    Und ich auf der deutschen Tastatur "⌘+" drücke
    Dann ist der Zoom größer als gemerkt
    Wenn ich die Ebene "Hinten" in der Ebenenliste auswähle
    Und ich auf der deutschen Tastatur "⌘Ä" drücke
    Dann liegt im Dokument "Hinten" vor "Vorn"
    Wenn ich meine Kontoeinstellungen öffne
    Und ich unter „Tastaturkürzel“ das Tastaturlayout "Englisch (US)" wähle
    Dann zeigt die Kürzelübersicht bei "Vergrößern" "⌘=" und nicht "⌘Ä"
    Und zeigt die Kürzelübersicht bei "Eine Ebene nach vorn" "⌘]" und nicht "⌘Ä"

  @MOQLI-T283 @ui
  Szenario: Beim ersten Wechsel auf eine Seite zeigt die Ansicht den ganzen Inhalt
    Angenommen eine Datei mit den Ebenen:
      | Typ      | Name  | X    | Y    | B   | H   | Seite   |
      | Rechteck | Start | 0    | 0    | 100 | 100 | Seite 1 |
      | Rechteck | Links | 0    | 0    | 400 | 300 | Seite 2 |
      | Rechteck | Fern  | 5000 | 3000 | 400 | 300 | Seite 2 |
    Wenn ich die Datei öffne
    Und ich in der Seitenliste zum ersten Mal auf "Seite 2" wechsle
    Dann zeigt die Zeichenfläche den ganzen Inhalt der Seite
