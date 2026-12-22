# language: de
@bereich:versionen
Funktionalität: Versionen speichern, ansehen, vergleichen und wiederherstellen
  Als Person, die eine Datei gestaltet, möchte ich Zwischenstände als benannte Versionen festhalten, ältere Stände
  ansehen, vergleichen und zurückholen, ohne den Verlauf zu verlieren.

  Grundlage:
    Angenommen ich bin als Administration angemeldet

  @MOQLI-T122 @smoke @ui
  Szenario: Version mit Bezeichnung über ⌘S speichern
    Angenommen die Datei "Versionen-Test" enthält das Rechteck "Kasten" in "rot"
    Und ich habe die Datei im Bearbeitungsmodus geöffnet
    Wenn ich im Editor ⌘S drücke
    Dann öffnet sich das Feld „Version speichern“ mit dem Platzhalter "Bezeichnung (optional)"
    Wenn ich als Bezeichnung der Version "Freigabestand Navigation" eingebe und speichere
    Dann erscheint eine Meldung, die mit "Version" beginnt und "gespeichert –" enthält
    Und ist die Versionsnummer der Datei um 1 gestiegen und steht im Kopf
    Und ist „Version speichern“ deaktiviert mit dem Hinweis "Keine Änderungen seit der letzten Version"

  @MOQLI-T403 @ui
  Szenario: Version speichern, während eine andere Person weiter bearbeitet: danach ist „Version speichern“ wieder möglich und die spätere Änderung bleibt
    Angenommen die Datei "Versionen-Test" enthält das Rechteck "Kasten" in "rot"
    Und die Datei wird seitenweise bearbeitet
    Und ich habe die Datei im Bearbeitungsmodus geöffnet
    Wenn ich eine Version speichere, während eine andere Person die Ebene "Kasten" in "Kasten später" umbenennt
    Dann erscheint eine Meldung, die mit "Version" beginnt und "gespeichert –" enthält
    Und ist „Version speichern“ wieder möglich
    Und heißt die Ebene "Kasten" in der neuen Version noch "Kasten" und im aktuellen Stand "Kasten später"

  @MOQLI-T123 @ui
  Szenario: Versionsverlauf öffnen und benannte Version finden
    Angenommen die Datei "Versionen-Test" enthält das Rechteck "Kasten" in "rot"
    Und der Stand ist als Version "Freigabestand Navigation" gespeichert
    Und ich habe die Datei im Bearbeitungsmodus geöffnet
    Wenn ich den Versionsverlauf über das Hauptmenü „Datei“ › „Versionsverlauf“ öffne
    Dann öffnet sich rechts das Panel „Versionsverlauf“
    Und trägt die neueste Version das Kennzeichen „aktuell“
    Und zeigt ein Eintrag im Versionsverlauf die Bezeichnung "Freigabestand Navigation"
    Wenn ich das Panel „Versionsverlauf“ schließe
    Und ich im Kopf auf die Versionsnummer klicke
    Dann öffnet sich rechts das Panel „Versionsverlauf“

  @MOQLI-T124 @ui
  Szenario: Ältere Version wiederherstellen
    Angenommen die Datei "Versionen-Test" enthält den Frame "Startseite"
    Und der Stand ist als Version "Mit Startseite" gespeichert
    Und der Frame "Startseite" wird gelöscht
    Und der Stand ist als Version "Ohne Startseite" gespeichert
    Und ich habe die Datei im Bearbeitungsmodus geöffnet
    Und ich habe den Versionsverlauf geöffnet
    Wenn ich im Versionsverlauf im Menü von "v2" "Diese Version wiederherstellen" wähle
    Dann fragt Moqli "v2 – Mit Startseite wiederherstellen?"
    Wenn ich die Wiederherstellung bestätige
    Dann erscheint die Meldung "v2 als Version 4 wiederhergestellt"
    Und ist der Frame "Startseite" wieder in der Datei
    Und stehen die Versionen "v1, v2, v3, v4" im Versionsverlauf

  @MOQLI-T125 @ui
  Szenario: Zwei Versionen vergleichen
    Angenommen die Datei "Versionen-Test" enthält das Rechteck "Kasten" in "rot"
    Und der Stand ist als Version "Rot" gespeichert
    Und das Rechteck "Kasten" ist jetzt "blau"
    Und der Stand ist als Version "Blau" gespeichert
    Und ich habe die Datei im Bearbeitungsmodus geöffnet
    Und ich habe den Versionsverlauf geöffnet
    Wenn ich auf "Zwei Versionen vergleichen" klicke
    Und ich als ältere Version "v1" und als neuere Version "v3" wähle
    Dann listet der Versionsvergleich die Ebene "Kasten"
    Wenn ich als ältere Version "v3" und als neuere Version "v3" wähle
    Dann zeigt der Versionsvergleich den Hinweis "Zwei verschiedene Versionen wählen."
    Wenn ich den Versionsvergleich schließe
    Dann ist der Versionsvergleich ausgeblendet

  @MOQLI-T270 @ui
  Szenario: Versionsverlauf als eigenes Panel: Version schreibgeschützt ansehen, umbenennen, als Kopie, wiederherstellen
    Angenommen die Datei "Versionen-Test" enthält das Rechteck "Kasten" in "rot"
    Und der Stand ist als Version "Rot" gespeichert
    Und das Rechteck "Kasten" ist jetzt "blau"
    Und der Stand ist als Version "Blau" gespeichert
    Und ich habe die Datei im Modus "Prototyp" geöffnet
    Wenn ich im Kopf auf die Versionsnummer klicke
    Dann öffnet sich rechts das Panel „Versionsverlauf“ mit Einträgen nach Tag
    Wenn ich im Versionsverlauf auf "v2" klicke
    Dann zeigt die Fläche "v2" schreibgeschützt mit der Leiste "Zurück zum aktuellen Stand, Wiederherstellen, Als Kopie"
    Wenn ich die Ansicht der Version mit Esc verlasse
    Dann ist wieder der aktuelle Stand zu sehen
    Wenn ich im Versionsverlauf im Menü von "v2" "Umbenennen" wähle und "Entwurf rot" eingebe
    Dann heißt der Eintrag "v2" im Versionsverlauf "Entwurf rot"
    Wenn ich im Versionsverlauf im Menü von "v2" "Als Kopie" wähle
    Dann entsteht im selben Projekt eine neue Datei, deren Rechteck "Kasten" "rot" ist
    Wenn ich im Versionsverlauf im Menü von "v2" "Diese Version wiederherstellen" wähle
    Und ich die Wiederherstellung bestätige
    Dann ist das Rechteck "Kasten" wieder "rot"
    Und steht die Version "v4" im Versionsverlauf
