# language: de
@bereich:versionen
Funktionalität: Freigaben, Vorschläge von Agenten und Ableitungen
  Als Person, die für eine Datei verantwortlich ist, möchte ich Stände freigeben lassen, Vorschläge von Agenten
  vor der Übernahme prüfen und Projekte als Ableitung weiterführen.

  Grundlage:
    Angenommen ich bin als Administration angemeldet

  @MOQLI-T130 @ui
  Szenario: Freigabe für eine Auswahl anfordern
    Angenommen die Datei "Freigabe-Test" enthält den Frame "Startseite"
    Und "Prüferin" darf die Datei bearbeiten
    Und ich habe die Datei im Bearbeitungsmodus geöffnet
    Und ich habe in der Ebenenliste den Frame "Startseite" ausgewählt
    Und ich wechsle mit ⌥4 in den Arbeitsmodus „Entwickeln“
    Wenn ich im Abschnitt „Freigaben“ auf "Freigabe für Auswahl anfordern" klicke
    Dann öffnet sich der Dialog „Freigabe anfordern“ mit dem Titel "Startseite freigeben"
    Wenn ich unter „Prüfende Personen“ "Prüferin" anhake
    Und ich die Freigabe anfordere
    Dann erscheint die Meldung "Freigabe angefordert"
    Und steht im Abschnitt „Freigaben“ "Startseite freigeben" mit dem Status "offen"

  @MOQLI-T131 @ui
  Szenario: Vorschlag eines Agenten in der Vorschau prüfen und annehmen
    Angenommen die Datei "Vorschlag-Test" enthält das Rechteck "Button" in "blau"
    Und ein Agent hat über MCP den Vorschlag "Button umbenennen" eingereicht, der "Button" in "Primärknopf" umbenennt
    Und ich habe die Datei im Bearbeitungsmodus geöffnet
    Und ich wechsle mit ⌥4 in den Arbeitsmodus „Entwickeln“
    Dann zeigt der Abschnitt „Vorschläge“ den Eintrag "Button umbenennen"
    Und heißt die Ebene in der Datei weiterhin "Button"
    Wenn ich in der Entwickeln-Übersicht beim Vorschlag "Button umbenennen" auf "Vorschau" klicke
    Dann zeigt die Ebenenliste die vorgeschlagene Ebene "Primärknopf"
    Und heißt die Schaltfläche beim Vorschlag "Button umbenennen" jetzt "Vorschau beenden"
    Wenn ich in der Entwickeln-Übersicht beim Vorschlag "Button umbenennen" auf "Annehmen" klicke
    Dann erscheint die Meldung "„Button umbenennen“ angenommen – als Version speichern, wenn es so bleiben soll."
    Und ist der Vorschlag "Button umbenennen" nicht mehr unter den offenen Vorschlägen
    Und heißt die Ebene in der Datei jetzt "Primärknopf"

  @MOQLI-T132 @ui
  Szenario: Projekt ableiten und Ableitung einer Datei ansehen
    Angenommen im Projekt "Baukasten" liegt die Datei "Grundlayout" mit den Frames "Kopf"
    Und ich habe das Projekt "Baukasten" im Dateibrowser geöffnet
    Wenn ich im Projektmenü „Mehr“ "Ableiten …" wähle
    Und ich den vorgeschlagenen Namen "Baukasten – Ableitung" mit „Ableiten“ bestätige
    Dann erscheint eine Meldung mit "Baukasten – Ableitung" und "angelegt"
    Und ist die Projektansicht von "Baukasten – Ableitung" geöffnet
    Wenn ich darin die Datei "Grundlayout" öffne
    Und ich in der Werkzeugleiste links auf „Ableitung“ klicke
    Dann öffnet sich der Dialog „Ableitung“ mit "Abgeleitet von" und den Abschnitten "Eigene Abweichungen, Änderungen der Basis seither"
