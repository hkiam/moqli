# language: de
@bereich:text
Funktionalität: Text
  Als Person, die App-Screens gestaltet, möchte ich Texte direkt auf der Fläche schreiben und typografisch im
  Inspektor einstellen, damit Beschriftungen so aussehen wie im Designsystem vorgesehen.

  Grundlage:
    Angenommen eine leere Datei "Text"

  @MOQLI-T67 @smoke @ui
  Szenario: Neue Textebene mit Inhalt
    Wenn ich die Datei zum Gestalten öffne
    Und ich im Editor die Tasten "T" drücke
    Und ich auf eine freie Stelle der Fläche klicke
    Und ich auf der Tastatur "Hallo Moqli" tippe
    Und ich im Editor die Tasten "Esc" drücke
    Dann ist im Ebenenpanel die Ebene "Hallo Moqli" ausgewählt
    Und hat die Textebene "Hallo Moqli" den Inhalt "Hallo Moqli"
    Und zeigt der Abschnitt "Text" die Schrift "Inter"
    Und zeigt im Abschnitt "Text" das Feld "Größe" den Wert "16"
    Und zeigt im Abschnitt "Ebene" das Feld "Textinhalt" den Wert "Hallo Moqli"

  @MOQLI-T68 @ui
  Szenario: Ganze Bearbeitung mit einem ⌘Z zurücknehmen
    Angenommen auf der Seite liegen die Ebenen
      | Ebene       | Art  | X   | Y   | Text        |
      | Hallo Moqli | Text | 100 | 100 | Hallo Moqli |
    Wenn ich die Datei zum Gestalten öffne
    Und ich im Ebenenpanel "Hallo Moqli" auswähle
    Und ich im Editor die Tasten "Enter" drücke
    Dann ist der ganze Text im Bearbeitungsfeld markiert
    Wenn ich auf der Tastatur "Neuer Titel" tippe
    Und ich kurz innehalte und danach " für die Startseite" tippe
    Und ich im Editor die Tasten "Esc" drücke
    Dann hat die Textebene "Neuer Titel für die Startseite" den Inhalt "Neuer Titel für die Startseite"
    Wenn ich im Editor die Tasten "⌘Z" drücke
    Dann hat die Textebene "Hallo Moqli" den Inhalt "Hallo Moqli"
    Und gibt es im Ebenenpanel die Ebene "Hallo Moqli"

  @MOQLI-T421 @ui
  Szenario: ⌘Z und ⌘⇧Z während der Bearbeitung nehmen Tippschritte zurück und wieder her
    Angenommen auf der Seite liegen die Ebenen
      | Ebene       | Art  | X   | Y   | Text        |
      | Hallo Moqli | Text | 100 | 100 | Hallo Moqli |
    Wenn ich die Datei zum Gestalten öffne
    Und ich im Ebenenpanel "Hallo Moqli" auswähle
    Und ich mit ⇧2 auf die Ebene "Hallo Moqli" zoome
    Und ich auf der Fläche auf den Text "Hallo Moqli" doppelklicke
    Und ich im Bearbeitungsfeld den ganzen Text durch "Erster Teil" ersetze
    Und ich kurz innehalte und danach " und zweiter" tippe
    Und ich im Editor die Tasten "⌘Z" drücke
    Dann ist das Bearbeitungsfeld noch offen und zeigt "Erster Teil"
    Wenn ich im Editor die Tasten "⌘⇧Z" drücke
    Dann ist das Bearbeitungsfeld noch offen und zeigt "Erster Teil und zweiter"
    Wenn ich im Editor die Tasten "Esc" drücke
    Dann hat die Textebene "Erster Teil und zweiter" den Inhalt "Erster Teil und zweiter"

  @MOQLI-T69 @ui
  Szenario: Eingabe mit ⇧Esc verwerfen
    Angenommen auf der Seite liegen die Ebenen
      | Ebene       | Art  | X   | Y   | Text        |
      | Hallo Moqli | Text | 100 | 100 | Hallo Moqli |
    Wenn ich die Datei zum Gestalten öffne
    Und ich im Ebenenpanel "Hallo Moqli" auswähle
    Und ich mit ⇧2 auf die Ebene "Hallo Moqli" zoome
    Und ich auf der Fläche auf den Text "Hallo Moqli" doppelklicke
    Und ich im Bearbeitungsfeld den ganzen Text durch "Verworfen" ersetze
    Und ich im Editor die Tasten "⇧Esc" drücke
    Dann ist das Bearbeitungsfeld auf der Fläche geschlossen
    Und hat die Textebene "Hallo Moqli" den Inhalt "Hallo Moqli"
    Und gibt es im Ebenenpanel die Ebene "Hallo Moqli"

  @MOQLI-T70 @ui
  Szenario: Einzelnes Wort fett
    Angenommen auf der Seite liegen die Ebenen
      | Ebene       | Art  | X   | Y   | Text        |
      | Hallo Moqli | Text | 100 | 100 | Hallo Moqli |
    Wenn ich die Datei zum Gestalten öffne
    Und ich im Ebenenpanel "Hallo Moqli" auswähle
    Und ich mit ⇧2 auf die Ebene "Hallo Moqli" zoome
    Und ich auf der Fläche auf den Text "Hallo Moqli" doppelklicke
    Und ich im Bearbeitungsfeld nur das Wort "Moqli" markiere
    Und ich im Editor die Tasten "⌘B" drücke
    Dann zeigt im Abschnitt "Text" die Auswahl "Schnitt" den Eintrag "Bold"
    Wenn ich im Bearbeitungsfeld nur das Wort "Hallo" markiere
    Dann zeigt im Abschnitt "Text" die Auswahl "Schnitt" den Eintrag "Regular"
    Wenn ich im Editor die Tasten "Esc" drücke
    Dann ist in der Textebene "Hallo Moqli" nur "Moqli" im Schnitt "Bold"

  @MOQLI-T71 @ui
  Szenario: Größe, Zeile und Laufweite ändern
    Angenommen auf der Seite liegen die Ebenen
      | Ebene      | Art  | X   | Y   | Text                         |
      | Zweizeiler | Text | 100 | 100 | Erste Zeile\nZweite Zeile    |
    Wenn ich die Datei zum Gestalten öffne
    Und ich im Ebenenpanel "Zweizeiler" auswähle
    Und ich im Abschnitt "Text" in das Feld "Größe" "24" eingebe
    Und ich im Abschnitt "Text" in das Feld "Zeile" "150%" eingebe
    Und ich im Abschnitt "Text" in das Feld "Laufweite" "10" eingebe
    Dann zeigt im Abschnitt "Text" das Feld "Zeile" den Wert "150%"
    Und zeigt die Kopfzeile des Abschnitts "Text" "24"
    Und hat die Textebene "Zweizeiler" die Größe 24, die Zeilenhöhe 150 % und die Laufweite 10 %

  @MOQLI-T72 @ui
  Szenario: Großbuchstaben und unterstrichen
    Angenommen auf der Seite liegen die Ebenen
      | Ebene       | Art  | X   | Y   | Text        |
      | Hallo Moqli | Text | 100 | 100 | Hallo Moqli |
    Wenn ich die Datei zum Gestalten öffne
    Und ich im Ebenenpanel "Hallo Moqli" auswähle
    Und ich im Abschnitt "Text" auf "GROSSBUCHSTABEN" klicke
    Und ich im Abschnitt "Text" auf "Unterstrichen" klicke
    Dann ist im Abschnitt "Text" der Schalter "GROSSBUCHSTABEN" gedrückt
    Und ist im Abschnitt "Text" der Schalter "Unterstrichen" gedrückt
    Und wird die Textebene "Hallo Moqli" in Großbuchstaben und unterstrichen dargestellt
    Und zeigt im Abschnitt "Ebene" das Feld "Textinhalt" den Wert "Hallo Moqli"
    Wenn ich im Abschnitt "Text" auf "GROSSBUCHSTABEN" klicke
    Dann ist im Abschnitt "Text" der Schalter "GROSSBUCHSTABEN" nicht gedrückt
    Und wird die Textebene "Hallo Moqli" normal geschrieben und unterstrichen dargestellt

  @MOQLI-T73 @ui
  Szenario: Unten ausgerichteter Blocksatz
    Angenommen auf der Seite liegen die Ebenen
      | Ebene      | Art  | X   | Y   | Text                                                                       |
      | Drei Sätze | Text | 100 | 100 | Das ist der erste Satz. Hier folgt der zweite Satz. Und das ist der dritte. |
    Wenn ich die Datei zum Gestalten öffne
    Und ich im Ebenenpanel "Drei Sätze" auswähle
    Und ich im Abschnitt "Text" die Auswahl "Größenmodus" auf "Feste Größe" stelle
    Und ich im Abschnitt "Layout" in das Feld "B" "200" eingebe
    Und ich im Abschnitt "Layout" in das Feld "H" "300" eingebe
    Und ich im Abschnitt "Text" auf "Unten ausrichten" klicke
    Und ich im Abschnitt "Text" auf "Blocksatz" klicke
    Dann ist im Abschnitt "Text" der Schalter "Unten ausrichten" gedrückt
    Und ist im Abschnitt "Text" der Schalter "Blocksatz" gedrückt
    Und hat die Textebene "Drei Sätze" feste Größe 200 × 300, Blocksatz und steht unten

  @MOQLI-T74 @ui
  Szenario: Text auf zwei Zeilen kürzen
    Angenommen auf der Seite liegen die Ebenen
      | Ebene  | Art  | X   | Y   | B   | H   | Größenmodus | Text                                                                                                                                                  |
      | Absatz | Text | 100 | 100 | 160 | 200 | Feste Größe | Ein langer Absatz, der sicher über mehr als fünf Zeilen läuft, wenn das Textfeld nur schmal ist. Er soll nach zwei Zeilen mit Auslassungszeichen enden. |
    Wenn ich die Datei zum Gestalten öffne
    Und ich im Ebenenpanel "Absatz" auswähle
    Und ich im Inspektor das Kontrollkästchen "Kürzen" anhake
    Dann zeigt der Abschnitt "Text" die Felder "Max. Zeilen"
    Wenn ich im Abschnitt "Text" in das Feld "Max. Zeilen" "2" eingebe
    Dann wird die Textebene "Absatz" nach 2 Zeilen mit Auslassungszeichen gekürzt
    Und zeigt im Abschnitt "Ebene" das Feld "Textinhalt" den ganzen Absatz von "Absatz"

  @MOQLI-T75 @ui
  Szenario: Aufzählung und Nummerierung
    Angenommen auf der Seite liegen die Ebenen
      | Ebene | Art  | X   | Y   | Text              |
      | Liste | Text | 100 | 100 | Eins\nZwei\nDrei  |
    Wenn ich die Datei zum Gestalten öffne
    Und ich im Ebenenpanel "Liste" auswähle
    Und ich im Abschnitt "Text" auf "Aufzählung" klicke
    Dann ist im Abschnitt "Text" der Schalter "Aufzählung" gedrückt
    Und ist die Textebene "Liste" eine Aufzählung
    Wenn ich im Abschnitt "Text" auf "Nummerierung" klicke
    Dann ist im Abschnitt "Text" der Schalter "Nummerierung" gedrückt
    Und ist im Abschnitt "Text" der Schalter "Aufzählung" nicht gedrückt
    Und ist die Textebene "Liste" eine Nummerierung

  @MOQLI-T76 @ui
  Szenario: Link für ein Textfeld setzen
    Angenommen auf der Seite liegen die Ebenen
      | Ebene       | Art  | X   | Y   | Text        |
      | Hallo Moqli | Text | 100 | 100 | Hallo Moqli |
    Wenn ich die Datei zum Gestalten öffne
    Und ich im Ebenenpanel "Hallo Moqli" auswähle
    Und ich im Abschnitt "Text" auf "Link" klicke
    Dann öffnet sich der Dialog "Link" mit dem Feld "Adresse (https://…), leer = Link entfernen"
    Wenn ich im Dialog "example.org" eingebe und auf "Übernehmen" klicke
    Dann ist im Abschnitt "Text" der Schalter "Link" gedrückt
    Und hat die Textebene "Hallo Moqli" den Link "https://example.org"

  @MOQLI-T77 @ui
  Szenario: Schriftenbericht der Datei
    Angenommen auf der Seite liegen die Ebenen
      | Ebene       | Art  | X   | Y   | Text        |
      | Hallo Moqli | Text | 100 | 100 | Hallo Moqli |
    Wenn ich die Datei zum Gestalten öffne
    Und ich über das Hauptmenü "Datei" › "Schriften …" aufrufe
    Dann erscheint der Dialog "Schriften dieser Datei"
    Und steht im Dialog "Alle Schriften dieser Datei sind in der Organisation vorhanden."
    Und steht im Dialog "Vorhanden:" mit "Inter"
    Wenn ich im Dialog auf "Schließen" klicke
    Dann ist kein Dialog mehr offen
