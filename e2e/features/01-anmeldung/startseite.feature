# language: de
@bereich:start
Funktionalität: Startseite – Darstellung, Suche, Ablage, Ansicht und Vorlagen
  Als Person in einer Organisation möchte ich auf der Startseite schnell finden, ordnen und wiederverwenden,
  was ich brauche, in der Darstellung, die zu mir passt.

  Grundlage:
    Angenommen ich bin als Administration angemeldet

  @MOQLI-T11 @ui
  Szenario: Darstellung zwischen Hell, Dunkel und Wie System umschalten
    Angenommen die Darstellung des Betriebssystems ist hell
    Wenn ich die Startseite öffne
    Dann zeigt der Seitenleisten-Eintrag „Darstellung“ "Wie System"
    Wenn ich auf den Seitenleisten-Eintrag „Darstellung“ klicke
    Dann zeigt der Seitenleisten-Eintrag „Darstellung“ "Hell"
    Und ist die Oberfläche hell
    Wenn ich auf den Seitenleisten-Eintrag „Darstellung“ klicke
    Dann zeigt der Seitenleisten-Eintrag „Darstellung“ "Dunkel"
    Und ist die Oberfläche dunkel
    Wenn ich über meinen Namen in der Seitenleiste die Kontoeinstellungen öffne
    Dann ist in den Kontoeinstellungen unter „Darstellung“ die Option "Dunkel" gewählt
    Wenn ich in den Kontoeinstellungen unter „Darstellung“ "Wie System" wähle
    Dann folgt die Oberfläche wieder der Einstellung des Betriebssystems

  @MOQLI-T260 @ui
  Szenario: Suche über Dateien und Projekte auf der Startseite und im Aktionen-Panel
    Angenommen im Projekt "Allgemeines" liegt die Datei "Ärzte-Portal"
    Wenn ich die Startseite öffne
    Und ich oben im Suchfeld "Arzte" tippe
    Dann zeigt die Trefferliste unter „Dateien“ "Ärzte-Portal"
    Wenn ich den Treffer "Ärzte-Portal" anklicke
    Dann öffnet sich die Datei "Ärzte-Portal" im Editor
    Wenn ich im Editor ⌘K drücke und den Anfang des Projektnamens "Allgemeines" tippe
    Dann erscheint im Reiter „Alle“ das Projekt "Allgemeines"

  @MOQLI-T261 @ui
  Szenario: Ablage: Favorit, Entwurf, Duplizieren, Link kopieren und Papierkorb je Projekt
    Angenommen im Projekt "Ablage" liegt die Datei "Ablage-Test"
    Und "Kollegin" ist als weiteres Mitglied angemeldet
    Und ich habe das Projekt "Ablage" im Dateibrowser geöffnet
    Wenn ich an der Datei "Ablage-Test" auf den Stern klicke
    Dann steht die Datei "Ablage-Test" unter „Favoriten“
    Wenn ich „Entwürfe“ öffne und dort eine neue leere Datei "Mein Entwurf" anlege
    Dann liegt die Datei "Mein Entwurf" in meinen Entwürfen und ist für "Kollegin" nicht sichtbar
    Wenn ich in der Seitenleiste das Projekt "Ablage" öffne
    Und ich das Aktionsmenü der Datei "Ablage-Test" öffne
    Und ich im Dateimenü "Duplizieren" wähle
    Dann erscheint die Kopie "Ablage-Test (Kopie)" im selben Projekt
    Wenn ich das Aktionsmenü der Datei "Ablage-Test" öffne
    Und ich im Dateimenü "Link kopieren" wähle
    Dann liegt der Link zur Datei "Ablage-Test" in der Zwischenablage
    Wenn ich das Aktionsmenü der Datei "Ablage-Test (Kopie)" öffne
    Und ich im Dateimenü "Löschen …" wähle
    Und ich die Rückfrage mit „In den Papierkorb“ bestätige
    Und ich im Projektmenü „Mehr“ "Papierkorb des Projekts" wähle
    Dann steht "Ablage-Test (Kopie)" im Papierkorb des Projekts
    Wenn ich im Papierkorb des Projekts bei "Ablage-Test (Kopie)" „Wiederherstellen“ wähle
    Dann erscheint die Meldung "„Ablage-Test (Kopie)“ wiederhergestellt"
    Wenn ich in der Seitenleiste das Projekt "Ablage" öffne
    Dann sehe ich die Dateikarte "Ablage-Test (Kopie)"

  @MOQLI-T262 @ui
  Szenario: Listenansicht mit Sortierung und Typfilter, Mehrfachauswahl, Verschieben per Ziehen und Ersatzbild
    Angenommen im Projekt "Allgemeines" liegen die Dateien "Cäsar, Anton, Berta"
    Und die Datei "Berta" ist eine Bibliothek
    Und ein Projekt "Ziel"
    Und ich habe das Projekt "Allgemeines" im Dateibrowser geöffnet
    Wenn ich auf die Listenansicht umschalte
    Dann stehen die Dateien als Zeilen mit den Spalten "Name, Geändert, Erstellt"
    Wenn ich auf den Spaltenkopf "Name" klicke
    Dann sind die Dateien nach Namen sortiert
    Wenn ich im Typfilter "Bibliotheken" wähle
    Dann zeigt der Dateibrowser 1 Dateien
    Wenn ich im Typfilter "Alle Dateien" wähle
    Dann zeigt die leere Datei "Anton" statt einer Vorschau den Namen ihrer ersten Seite
    Wenn ich die Datei "Anton" anklicke und die Datei "Berta" mit ⇧ dazu anklicke
    Dann sind 2 Dateien gewählt und keine hat sich geöffnet
    Wenn ich die gewählten Dateien auf das Projekt "Ziel" in der Seitenleiste ziehe
    Dann liegen die Dateien "Anton, Berta" im Projekt "Ziel"
    Und zählt die Seitenleiste beim Projekt "Ziel" 2 Dateien
    Und zählt die Seitenleiste beim Projekt "Allgemeines" 1 Dateien

  @MOQLI-T263 @ui
  Szenario: Eigene Datei als Vorlage für die Organisation, neue Datei aus der Vorlage, auch ohne Zugriff auf das Original
    Angenommen im Projekt "Formulare" liegt die Datei "Antragsformular" mit den Frames "Antragskopf, Antragsfuß"
    Und das Projekt "Formulare" ist nur für freigegebene Personen sichtbar
    Und "Kollegin" ist als weiteres Mitglied angemeldet
    Und ich habe das Projekt "Formulare" im Dateibrowser geöffnet
    Wenn ich das Aktionsmenü der Datei "Antragsformular" öffne
    Und ich im Dateimenü "Als Vorlage anbieten" › "Für die ganze Organisation" wähle
    Dann ist die Datei "Antragsformular" eine Vorlage der Organisation
    Wenn ich im Projekt auf „Neue Datei“ klicke und die Vorlage "Antragsformular" wähle
    Dann entsteht eine neue Datei mit demselben Inhalt wie "Antragsformular"
    Wenn "Kollegin" über die Schnittstelle eine neue Datei aus der Vorlage "Antragsformular" anlegt
    Dann gelingt das, obwohl "Kollegin" die Datei "Antragsformular" selbst nicht öffnen darf
