# language: de
@bereich:plugins
Funktionalität: Plugins im Editor
  Als Designerin möchte ich eigene Plugins laden und ausführen und als Administration Plugins für alle bereitstellen,
  damit wiederkehrende Arbeiten automatisiert werden – abgeschottet und nur mit den Rechten aus dem Manifest.
  Grundlage ist das Beispiel-Plugin „Ebenen nummerieren“ (examples/plugins/ebenen-nummerieren).

  @MOQLI-T202 @ui
  Szenario: Entwicklungs-Plugin „Ebenen nummerieren“ laden – erscheint mit seinen Rechten im Dialog „Plugins“
    Angenommen eine leere Datei "Plugins"
    Und ich die Datei im gemeinsamen Bearbeiten öffne
    Wenn ich in der Werkzeugleiste auf „Plugins“ klicke
    Dann hat der Dialog „Plugins“ die Gruppen "Organisation, Entwicklung (nur dieser Browser)"
    Wenn ich über „Entwicklungs-Plugin laden …“ das Beispiel-Plugin „Ebenen nummerieren“ lade
    Dann erscheint die Meldung "Entwicklungs-Plugin „Ebenen nummerieren“ geladen"
    Und steht in der Gruppe "Entwicklung (nur dieser Browser)" das Plugin "Ebenen nummerieren" mit Version "1.0"
    Und trägt das Plugin "Ebenen nummerieren" in der Gruppe "Entwicklung (nur dieser Browser)" das Abzeichen "Datei ändern"
    Und bietet das Plugin "Ebenen nummerieren" in der Gruppe "Entwicklung (nur dieser Browser)" die Schaltflächen "Nummerieren …, Auswahl zählen"

  @MOQLI-T203 @smoke @ui
  Szenario: Plugin ausführen: „Nummerieren …“ benennt die Auswahl um, ein Rückgängig-Schritt
    Angenommen eine Datei mit den Rechtecken "Oben, Mitte, Unten" untereinander
    Und ich die Datei im gemeinsamen Bearbeiten öffne
    Und das Beispiel-Plugin „Ebenen nummerieren“ ist als Entwicklungs-Plugin geladen
    Und ich im Ebenenpanel die Ebenen "Oben, Mitte, Unten" markiere
    Wenn ich in der Werkzeugleiste auf „Plugins“ klicke
    Und ich im Dialog „Plugins“ bei "Ebenen nummerieren" in der Gruppe "Entwicklung (nur dieser Browser)" auf "Nummerieren …" klicke
    Dann öffnet sich das Plugin-Fenster "Ebenen nummerieren" mit dem Feld "Muster" und dem Text "3 ausgewählt"
    Wenn ich im Plugin-Fenster "Ebenen nummerieren" als Muster "Karte {n}" eintrage und auf "Nummerieren" klicke
    Dann erscheint die Meldung "Ebenen nummerieren: 3 Ebenen umbenannt"
    Und heißen die Rechtecke von oben nach unten "Karte 1, Karte 2, Karte 3"
    Wenn ich die Änderung mit Rückgängig zurücknehme
    Dann heißen die Rechtecke von oben nach unten "Oben, Mitte, Unten"

  @MOQLI-T204 @ui
  Szenario: Lesender Plugin-Befehl „Auswahl zählen“ und Wiederholen mit dem Tastenkürzel
    Angenommen eine Datei mit den Rechtecken "Eins, Zwei, Drei" untereinander
    Und ich die Datei im gemeinsamen Bearbeiten öffne
    Und das Beispiel-Plugin „Ebenen nummerieren“ ist als Entwicklungs-Plugin geladen
    Und ich im Ebenenpanel die Ebenen "Eins, Zwei" markiere
    Wenn ich im Hauptmenü "Plugins › Ebenen nummerieren › Auswahl zählen" wähle
    Dann erscheint die Meldung "Ebenen nummerieren: 2 Ebenen ausgewählt"
    Und ist kein Plugin-Fenster sichtbar
    Wenn ich im Ebenenpanel die Ebenen "Eins, Zwei, Drei" markiere
    Und ich das letzte Plugin mit dem Tastenkürzel erneut ausführe
    Dann erscheint die Meldung "Ebenen nummerieren: 3 Ebenen ausgewählt"
    Und steht im Hauptmenü unter „Plugins“ der Eintrag "Letztes Plugin erneut ausführen" mit dem Kürzel "⌥⌘P"

  @MOQLI-T205 @ui
  Szenario: Plugin ohne Recht „write“ darf die Datei nicht ändern – Fehlermeldung
    Angenommen eine Datei mit den Rechtecken "Links, Rechts" untereinander
    Und ich die Datei im gemeinsamen Bearbeiten öffne
    Und ich im Ebenenpanel die Ebenen "Links, Rechts" markiere
    Wenn ich in der Werkzeugleiste auf „Plugins“ klicke
    Und ich über „Entwicklungs-Plugin laden …“ die Kopie ohne Recht „write“ lade
    Dann trägt das Plugin "Ebenen nummerieren (nur lesen)" in der Gruppe "Entwicklung (nur dieser Browser)" das Abzeichen "nur lesen"
    Wenn ich im Dialog „Plugins“ bei "Ebenen nummerieren (nur lesen)" in der Gruppe "Entwicklung (nur dieser Browser)" auf "Nummerieren …" klicke
    Und ich im Plugin-Fenster "Ebenen nummerieren" als Muster "Karte {n}" eintrage und auf "Nummerieren" klicke
    Dann erscheint die Meldung "Das Plugin hat kein Recht „write“ im Manifest"
    Und heißen die Rechtecke von oben nach unten "Links, Rechts"

  @MOQLI-T206 @ui
  Szenario: Plugin für die Organisation installieren und wieder entfernen (Administration)
    Angenommen eine leere Datei "Org-Plugin"
    Und ich die Datei im gemeinsamen Bearbeiten öffne
    Wenn ich in der Werkzeugleiste auf „Plugins“ klicke
    Und ich über „Für die Organisation installieren …“ das Beispiel-Plugin wähle
    Dann fragt eine Sicherheitsabfrage "„Ebenen nummerieren“ für alle in der Organisation installieren?" mit dem Hinweis "Es darf Dateien ändern."
    Wenn ich die Sicherheitsabfrage mit "Installieren" bestätige
    Dann erscheint die Meldung "„Ebenen nummerieren“ ist für die Organisation installiert"
    Und steht in der Gruppe "Organisation" das Plugin "Ebenen nummerieren" mit Version "1.0"
    Und ist das Plugin "Ebenen nummerieren" für die Organisation installiert
    Wenn ich das Plugin "Ebenen nummerieren" für die Organisation entferne
    Und ich die Sicherheitsabfrage mit "Entfernen" bestätige
    Dann ist die Gruppe "Organisation" leer mit dem Hinweis "Noch keine Plugins installiert."
