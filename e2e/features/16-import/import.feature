# language: de
@bereich:import
Funktionalität: Import von Figma-Dateien
  Als Person, die von Figma umsteigt, möchte ich .fig-Dateien in ein Projekt importieren und später neue Fassungen
  nachladen, damit ich ohne Nacharbeit in Moqli weiterarbeiten kann und erfahre, was beim Import nicht übernommen wurde.
  Die Testdateien erzeugt der Test selbst (zwei Seiten, ein Frame mit Rechteck, ein Notizzettel und ein Widget).

  Grundlage:
    Angenommen ich bin als Administration angemeldet

  @MOQLI-T172 @smoke @ui
  Szenario: Einzelne .fig über „Importieren“ hochladen – Fortschritt sichtbar, Datei öffnet sich selbst
    Angenommen ein leeres Projekt ist im Dateibrowser geöffnet
    Und die Verbindung lädt höchstens 1 MB pro Sekunde hoch
    Und die Antwort des Servers auf Importe trifft erst nach 2 Sekunden ein
    Wenn ich über „Importieren“ die Figma-Datei "Startseiten.fig" mit 3 MB wähle
    Dann zeigt die Statuszeile "„Startseiten.fig“: Hochladen" mit einer Prozentangabe
    Und danach zeigt die Statuszeile "„Startseiten.fig“: Verarbeiten …"
    Und öffnet sich die importierte Datei von selbst im Editor
    Und stehen in der Seitenliste die Seiten "Start, Details"
    Und enthält die Ebenenliste "Startseite"

  @MOQLI-T173 @ui
  Szenario: Mehrere .fig-Dateien gleichzeitig per Ziehen in das Projekt importieren
    Angenommen ein leeres Projekt ist im Dateibrowser geöffnet
    Und die Verbindung lädt höchstens 1 MB pro Sekunde hoch
    Wenn ich die Figma-Dateien "Alpha.fig, Beta.fig" mit je 1 MB gemeinsam in den Dateibereich ziehe
    Dann zeigt die Statuszeile "2 Dateien: Hochladen" mit einer Prozentangabe
    Und erscheint nach dem Import die Meldung "2 Dateien importiert"
    Und bleibt der Dateibrowser des Projekts geöffnet
    Und zeigt das Projekt die Dateikarten "Alpha, Beta" mit "2 Seiten"

  @MOQLI-T174 @ui @leistung
  Szenario: Große .fig importieren: Hinweis zur Verarbeitungsdauer, Sekundenzähler, Server bleibt ansprechbar
    Angenommen eine Datei mit den Frames "Bestand"
    Und ich habe das Projekt der Datei im Dateibrowser geöffnet
    Und die Antwort des Servers auf Importe trifft erst nach 5 Sekunden ein
    Wenn ich über „Importieren“ die Figma-Datei "Gross.fig" mit 11 MB wähle
    Dann zeigt die Statuszeile "„Gross.fig“: Verarbeiten …" mit einer mitlaufenden Sekundenangabe
    Und steht unter der Statuszeile "Große Dateien (11 MB) werden auf dem Server zerlegt und aufbereitet; das kann eine Minute dauern. Die Datei öffnet sich danach von selbst."
    Wenn ich während der Verarbeitung in einem zweiten Tab die Datei mit dem Frame "Bestand" öffne
    Dann zeigt der zweite Tab die Ebene "Bestand" innerhalb von 5 Sekunden
    Und öffnet sich die importierte Datei von selbst im Editor
    Und stehen in der Seitenliste die Seiten "Start, Details"

  @MOQLI-T178 @ui
  Szenario: Fehlende Schriften: Hinweis in der Kopfleiste und Dialog „Schriften dieser Datei“
    Angenommen eine Datei mit dem Frame "Karte" von 375 × 600 Pixeln
    Und im Frame "Karte" ein Text "Willkommen" in der Schrift "Segoe UI"
    Wenn ich die Datei öffne
    Dann zeigt die Kopfleiste die Schaltfläche "1 Schrift fehlt"
    Und lautet ihr Tooltip "Fehlende Schriften: Segoe UI – geänderte Texte werden mit Ersatzschrift gesetzt"
    Wenn ich in der Kopfleiste auf die Schaltfläche "1 Schrift fehlt" klicke
    Dann öffnet sich der Dialog "Schriften dieser Datei"
    Und trägt im Schriftendialog die Familie "Segoe UI" den Status "fehlt"
    Und erklärt der Schriftendialog "Unveränderte Texte aus Figma behalten ihre Form."

  @MOQLI-T180 @ui
  Szenario: Neue Fassung derselben .fig als Version hochladen
    Angenommen eine aus Figma importierte Datei
    Wenn ich die Datei öffne
    Und ich mit ⌥4 in den Arbeitsmodus "Entwickeln" wechsle
    Und ich in der Entwickeln-Übersicht auf „Versionsverlauf“ klicke
    Und ich unter „Neue Fassung aus Figma“ die Bezeichnung "Figma-Stand KW 48" eintrage
    Und ich auf „Hochladen“ klicke und die geänderte Figma-Datei wähle
    Dann erscheint die Meldung "Version 2 hochgeladen"
    Und enthält der Versionsverlauf die Version mit der Bezeichnung "Figma-Stand KW 48"

  @MOQLI-T181 @ui
  Szenario: Rückweg nach Figma: Datei über „Exportieren“ › „Für Figma (Plugin)“ herunterladen
    Angenommen eine Datei mit den Frames "Start, Profil"
    Und die Datei ist als Version gespeichert
    Und ich habe das Projekt der Datei im Dateibrowser geöffnet
    Wenn ich mit rechts auf die Dateikarte der Datei klicke und "Exportieren" › "Für Figma (Plugin)" wähle
    Dann lädt der Browser eine Datei mit der Endung ".moqli-figma.json" herunter
    Und ist die heruntergeladene Datei gültiges JSON mit den Frames "Start, Profil"
    Und bietet das Menü „…“ der Dateikarte denselben Eintrag "Exportieren" › "Für Figma (Plugin)"

  @MOQLI-T224 @ui
  Szenario: Importbericht nach dem .fig-Import und über Hauptmenü › Datei › Importbericht
    Angenommen ein leeres Projekt ist im Dateibrowser geöffnet
    Wenn ich über „Importieren“ die Figma-Datei "Bericht.fig" wähle
    Dann öffnet sich die importierte Datei von selbst im Editor
    Und erscheint ein Hinweis "Import mit 3 Hinweisen" mit der Aktion „Bericht ansehen“
    Wenn ich im Hauptmenü unter "Datei" den Eintrag "Importbericht" wähle
    Dann öffnet sich der Dialog "Importbericht"
    Und nennt der Importbericht die übersprungenen Ebenentypen "Notizzettel (FigJam), Widget"
    Wenn ich im Importbericht auf das Beispiel "Kachel" klicke
    Dann ist die Ebene "Kachel" ausgewählt
    Angenommen eine Datei mit den Frames "Eigen"
    Wenn ich die Datei öffne
    Dann ist im Hauptmenü unter "Datei" kein Importbericht anwählbar

  @MOQLI-T304 @api
  Szenario: Figma-Annotationen werden mit dem Import übernommen
    Angenommen ein Projekt "Annotationen"
    Wenn ich die Figma-Datei "Annotiert.fig" über die Schnittstelle importiere
    Dann hat die importierte Datei an "Startseite" die Annotation "Kopf bleibt beim Scrollen stehen" aus Figma
    Und zeigt die Annotation die angeheftete Eigenschaft "width" mit dem Wert "375"
