# language: de
@bereich:devmode
Funktionalität: Dev Mode und Code-Export
  Als entwickelnde Person möchte ich im Arbeitsmodus „Entwickeln“ Maße, Code, Status, Annotationen, Tokens und
  Code-Verknüpfungen eines Designs sehen und pflegen, damit ich es ohne Rückfragen umsetzen kann.

  Grundlage:
    Angenommen ich bin als Administration angemeldet

  @MOQLI-T154 @smoke @ui
  Szenario: Maße und Abstände im Modus Entwickeln ablesen
    Angenommen eine Datei mit dem Frame "Karte" von 375 × 600 Pixeln
    Und im Frame "Karte" das Rechteck "Bild" von 120 × 80 Pixeln an der Stelle 16, 24
    Wenn ich die Datei öffne
    Und ich mit ⌥4 in den Arbeitsmodus "Entwickeln" wechsle
    Und ich in der Ebenenliste "Bild" anklicke
    Dann zeigt das Box-Modell im Inspektor die Größe "120 × 80"
    Und nennt das Box-Modell den Abstand zu "Karte" mit 24 oben und 16 links
    Und enthält der Code im Format "CSS" die Angaben "width: 120px" und "height: 80px"

  @MOQLI-T155 @ui
  Szenario: Code-Ausschnitte in CSS, React, SwiftUI und Compose umschalten und kopieren
    Angenommen eine Datei mit dem Auto-Layout-Frame "Button" und dem Text "Senden"
    Wenn ich die Datei öffne
    Und ich mit ⌥4 in den Arbeitsmodus "Entwickeln" wechsle
    Und ich in der Ebenenliste "Button" anklicke
    Und ich im Abschnitt „Code“ den Reiter "React" wähle
    Dann zeigt der Code eine React-Komponente und das Feld „Styling“ steht auf "Tailwind"
    Wenn ich im Abschnitt „Code“ das Styling "CSS-Module" wähle
    Dann verwendet der Code CSS-Module statt Tailwind-Klassen
    Wenn ich im Abschnitt „Code“ den Reiter "SwiftUI" wähle
    Dann enthält der angezeigte Code ".frame("
    Wenn ich im Abschnitt „Code“ den Reiter "Compose" wähle
    Dann enthält der angezeigte Code "Modifier"
    Wenn ich im Abschnitt „Code“ auf „Kopieren“ klicke
    Dann liegt der angezeigte Code in der Zwischenablage

  @MOQLI-T156 @ui
  Szenario: Frame als „Bereit für Entwicklung“ markieren und in der Übersicht „Für Entwicklung“ finden
    Angenommen eine Datei mit den Frames "Profil"
    Und die Datei ist als Version gespeichert
    Wenn ich die Datei öffne
    Und ich mit ⌥4 in den Arbeitsmodus "Entwickeln" wechsle
    Und ich in der Ebenenliste "Profil" anklicke
    Und ich in der Entwickeln-Übersicht den Status "Bereit" setze
    Dann erscheint die Meldung "Status: Bereit für Entwicklung"
    Und ist in der Entwickeln-Übersicht der Status "Bereit" gedrückt
    Wenn ich die Übersicht „Für Entwicklung“ öffne
    Dann listet die Übersicht unter „Bereit“ den Frame "Profil" mit dem Text "Bereit für Entwicklung seit v"

  @MOQLI-T157 @ui
  Szenario: Geänderter Frame nach Markierung: Hinweis und „Änderungen ansehen“
    Angenommen eine Datei mit dem Frame "Profil" von 375 × 600 Pixeln
    Und im Frame "Profil" das Rechteck "Avatar" von 80 × 80 Pixeln an der Stelle 16, 16
    Und der Frame "Profil" ist als „Bereit für Entwicklung“ markiert
    Und danach wurde die Füllung von "Avatar" geändert und eine neue Version gespeichert
    Wenn ich die Datei öffne
    Und ich mit ⌥4 in den Arbeitsmodus "Entwickeln" wechsle
    Und ich in der Ebenenliste "Profil" anklicke
    Dann steht in der Entwickeln-Übersicht, dass sich das Design seit der Markierung geändert hat
    Wenn ich auf "Änderungen ansehen" klicke
    Dann öffnet sich der Vergleich der markierten mit der neuen Version für "Profil"

  @MOQLI-T158 @ui
  Szenario: Fokusansicht: nur markierte Ebene zeigen und mit Vor/Zurück durchgehen
    Angenommen eine Datei mit den Frames "Profil, Einstellungen"
    Und die Frames "Profil, Einstellungen" sind als „Bereit für Entwicklung“ markiert
    Wenn ich die Datei öffne
    Und ich mit ⌥4 in den Arbeitsmodus "Entwickeln" wechsle
    Und ich in der Ebenenliste "Einstellungen" anklicke
    Und ich in der Entwickeln-Übersicht auf „Fokusansicht“ klicke
    Dann zeigt die Leiste der Fokusansicht "Einstellungen" mit "Bereit für Entwicklung seit v" und "1 / 2"
    Wenn ich in der Fokusansicht auf „Nächste Ebene“ klicke
    Dann zeigt die Leiste der Fokusansicht "Profil" mit "Bereit für Entwicklung seit v" und "2 / 2"
    Wenn ich Esc drücke
    Dann ist die Fokusansicht beendet

  @MOQLI-T159 @ui
  Szenario: Annotation: Notiz mit angehefteten Eigenschaften und Maß zu einer anderen Ebene
    Angenommen eine Datei mit dem Frame "Karte" von 375 × 600 Pixeln
    Und im Frame "Karte" der Text "Titel" an der Stelle 16, 16
    Und im Frame "Karte" das Rechteck "Bild" von 120 × 80 Pixeln an der Stelle 16, 60
    Und die Datei ist als Version gespeichert
    Wenn ich die Datei öffne
    Und ich in der Ebenenliste "Titel" anklicke
    Und ich im Abschnitt „Annotationen“ die Notiz "Zwei Zeilen, dann abschneiden" mit der Eigenschaft "Breite" anhefte
    Dann zeigt der Abschnitt „Annotationen“ die Notiz "Zwei Zeilen, dann abschneiden" mit dem Wert für "Breite" und dem Namen der Administration
    Wenn ich im Abschnitt „Annotationen“ auf „Maß zu …“ klicke
    Dann erscheint die Meldung "Zweite Ebene wählen, um das Maß anzuheften (Esc bricht ab)."
    Wenn ich für das Maß in der Ebenenliste "Bild" anklicke
    Dann zeigt der Abschnitt „Annotationen“ ein Maß "px senkrecht" zu "Bild"
    Und sind an "Titel" eine Notiz und ein Maß als Annotationen gespeichert

  @MOQLI-T160 @ui
  Szenario: Design-Tokens der Datei als CSS-Variablen laden und kopieren
    Angenommen eine Datei mit den Frames "Start"
    Und die Datei hat die Farbvariable "primary" mit dem Wert "#0066cc"
    Wenn ich die Datei öffne
    Und ich mit ⌥4 in den Arbeitsmodus "Entwickeln" wechsle
    Dann zeigt der Abschnitt „Design-Tokens“ die Anzahl der Tokens
    Wenn ich bei den Design-Tokens das Format "CSS-Variablen" wähle und auf „Laden“ klicke
    Dann lädt der Browser eine CSS-Datei mit der Variablen "--primary" herunter
    Wenn ich bei den Design-Tokens auf „Kopieren“ klicke
    Dann erscheint die Meldung "Tokens kopiert"

  @MOQLI-T161 @ui
  Szenario: Ebene in Code-Ebene umwandeln, Code bearbeiten und ausprobieren
    Angenommen eine Datei mit dem Auto-Layout-Frame "Zähler" und dem Text "0"
    Wenn ich die Datei im Bearbeiten-Modus öffne
    Und ich mit ⌥4 in den Arbeitsmodus "Entwickeln" wechsle
    Und ich in der Ebenenliste "Zähler" anklicke
    Und ich im Abschnitt „Code-Ebene“ auf „In Code-Ebene umwandeln“ klicke
    Dann öffnet sich der Dialog "Code-Ebene „Zähler“" mit den Reitern "Komponente (TSX), CSS-Modul"
    Und meldet die Vorschau im Dialog "läuft"
    Wenn ich im Dialog der Code-Ebene auf „Übernehmen“ klicke
    Dann zeigt der Abschnitt „Code-Ebene“ die Schaltflächen "Code bearbeiten, Ausprobieren, Entfernen"
    Und ist "Zähler" als Code-Ebene gespeichert
    Wenn ich im Abschnitt „Code-Ebene“ auf „Ausprobieren“ klicke
    Dann heißt die Schaltfläche im Abschnitt „Code-Ebene“ jetzt "Fertig"

  @MOQLI-T162 @ui
  Szenario: Code mit Komponente im Repository verknüpfen
    Angenommen eine Datei, die nur die Komponente "Button" enthält
    Und die Datei ist als Version gespeichert
    Wenn ich die Datei öffne
    Und ich mit ⌥4 in den Arbeitsmodus "Entwickeln" wechsle
    Und ich in der Ebenenliste "Button" anklicke
    Dann steht in der Entwickeln-Übersicht unter „Code“ der Hinweis "Noch nicht verknüpft."
    Wenn ich auf "Mit Code verknüpfen" klicke
    Und ich im Formular „Mit Code verknüpfen“ die Komponente "Button" und den Pfad "src/components/Button.tsx" eintrage
    Und ich auf "Speichern" klicke
    Dann erscheint die Meldung "Gespeichert"
    Und steht in der Entwickeln-Übersicht unter „Code“ "<Button />" mit dem Pfad "src/components/Button.tsx"
