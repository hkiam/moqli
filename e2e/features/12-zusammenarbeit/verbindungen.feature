# language: de
@bereich:zusammenarbeit
Funktionalität: Verbindungen zum Server bei vielen offenen Tabs
  Als Designerin arbeite ich oft mit mehreren Moqli-Tabs gleichzeitig. Der Browser erlaubt je Server nur wenige
  Verbindungen; Moqli soll deshalb sparsam damit umgehen und mir sagen, wenn das Laden auf eine freie Verbindung wartet,
  statt still zu hängen (docs/19, Phase 6, Strang AB). Strang AH: Bilder zählen dazu (ohne Fehlalarm bei langsamen
  Bildern); friert der Browser den Tab mit der Glocken-Verbindung ein, übernimmt ein anderer.

  Grundlage:
    Angenommen ich bin als Administration angemeldet

  @MOQLI-T388 @ui
  Szenario: Mehrere Tabs teilen sich eine Verbindung für die Glocke; schließt der haltende Tab, übernimmt ein anderer
    Angenommen eine Datei mit den Frames "Start"
    Und es gibt eine Person "hanna-{lauf}@moqli.test" mit der Rolle "member"
    Und es gibt eine Person "ida-{lauf}@moqli.test" mit der Rolle "member"
    Und die Datei ist für "ida-{lauf}@moqli.test" zum Kommentieren freigegeben
    Und die Datei ist für "hanna-{lauf}@moqli.test" zum Kommentieren freigegeben
    Und ich bin als "hanna-{lauf}@moqli.test" angemeldet
    Und ich habe die Startseite in 3 Tabs geöffnet
    Dann hält genau ein Tab eine Verbindung für die Glocke
    Wenn "ida-{lauf}@moqli.test" am Frame "Start" einen Kommentar "Erste Frage" mit Erwähnung von "hanna-{lauf}@moqli.test" schreibt
    Dann zählt die Glocke in allen offenen Tabs ohne Neuladen 1 ungelesene Benachrichtigung
    Wenn ich den Tab schließe, der die Verbindung für die Glocke hält
    Dann hält genau ein Tab eine Verbindung für die Glocke
    Wenn "ida-{lauf}@moqli.test" am Frame "Start" einen Kommentar "Zweite Frage" mit Erwähnung von "hanna-{lauf}@moqli.test" schreibt
    Dann zählt die Glocke in allen offenen Tabs ohne Neuladen 2 ungelesene Benachrichtigung

  @MOQLI-T389 @ui
  Szenario: Ein Editor-Tab bekommt die Glocke über die Live-Verbindung der Datei und braucht keine zweite Verbindung
    Angenommen eine Datei mit den Frames "Start"
    Und es gibt eine Person "jana-{lauf}@moqli.test" mit der Rolle "member"
    Und es gibt eine Person "kai-{lauf}@moqli.test" mit der Rolle "member"
    Und die Datei ist für "kai-{lauf}@moqli.test" zum Kommentieren freigegeben
    Und die Datei ist für "jana-{lauf}@moqli.test" zum Kommentieren freigegeben
    Und ich bin als "jana-{lauf}@moqli.test" angemeldet
    Und ich öffne die Datei zum Ansehen
    Und ich öffne zusätzlich die Startseite in einem zweiten Tab
    Dann hält kein Tab eine eigene Verbindung für die Glocke
    Wenn "kai-{lauf}@moqli.test" am Frame "Start" einen Kommentar "Bitte ansehen" mit Erwähnung von "jana-{lauf}@moqli.test" schreibt
    Dann zählt die Glocke in allen offenen Tabs ohne Neuladen 1 ungelesene Benachrichtigung
    Wenn ich den Tab mit der Datei schließe
    Dann hält genau ein Tab eine Verbindung für die Glocke
    Wenn "kai-{lauf}@moqli.test" am Frame "Start" einen Kommentar "Noch etwas" mit Erwähnung von "jana-{lauf}@moqli.test" schreibt
    Dann zählt die Glocke in allen offenen Tabs ohne Neuladen 2 ungelesene Benachrichtigung

  @MOQLI-T390 @ui
  Szenario: Wartet das Laden einer Datei auf eine freie Verbindung, zeigt der Editor einen Hinweis mit nächstem Schritt
    Angenommen eine Datei mit den Frames "Start"
    Und Anfragen an den Server bekommen keine freie Verbindung
    Wenn ich die Datei aufrufe
    Dann zeigt der Editor nach einigen Sekunden den Hinweis „Das Laden wartet auf eine freie Verbindung“
    Und der Hinweis bietet „Erneut versuchen“ an
    Wenn wieder Verbindungen frei sind
    Dann verschwindet der Hinweis
    Und die Datei ist geöffnet

  @MOQLI-T391 @ui
  Szenario: Rechnet der Server beim Öffnen nur lange, erscheint kein Hinweis auf zu viele Tabs
    Angenommen eine Datei mit den Frames "Start"
    Und der Server braucht 12 Sekunden, bis er das Dokument schickt, antwortet aber sonst sofort
    Wenn ich die Datei aufrufe
    Dann ist die Datei nach spätestens 30 Sekunden geöffnet, ohne dass ein Hinweis auf eine freie Verbindung erschien

  @MOQLI-T396 @ui
  Szenario: Liegt der Tab mit der Glocken-Verbindung im Hintergrund, kommen Benachrichtigungen trotzdem in allen Tabs an
    Angenommen eine Datei mit den Frames "Start"
    Und es gibt eine Person "lea-{lauf}@moqli.test" mit der Rolle "member"
    Und es gibt eine Person "max-{lauf}@moqli.test" mit der Rolle "member"
    Und die Datei ist für "max-{lauf}@moqli.test" zum Kommentieren freigegeben
    Und die Datei ist für "lea-{lauf}@moqli.test" zum Kommentieren freigegeben
    Und ich bin als "lea-{lauf}@moqli.test" angemeldet
    Und ich habe die Startseite in 2 Tabs geöffnet
    Wenn ich einen anderen Tab in den Vordergrund hole, sodass der führende Tab im Hintergrund liegt
    Und "max-{lauf}@moqli.test" am Frame "Start" einen Kommentar "Im Hintergrund?" mit Erwähnung von "lea-{lauf}@moqli.test" schreibt
    Dann bekommen alle offenen Tabs die Benachrichtigung über den Tab im Hintergrund, der weiter führt

  @MOQLI-T397 @ui
  Szenario: Friert der Browser den Tab mit der Glocken-Verbindung ein, übernimmt ein anderer; beim Fortsetzen folgt er wieder
    Angenommen eine Datei mit den Frames "Start"
    Und es gibt eine Person "nina-{lauf}@moqli.test" mit der Rolle "member"
    Und es gibt eine Person "olaf-{lauf}@moqli.test" mit der Rolle "member"
    Und die Datei ist für "olaf-{lauf}@moqli.test" zum Kommentieren freigegeben
    Und die Datei ist für "nina-{lauf}@moqli.test" zum Kommentieren freigegeben
    Und ich bin als "nina-{lauf}@moqli.test" angemeldet
    Und ich habe die Startseite in 3 Tabs geöffnet
    Wenn der führende Tab vom Browser eingefroren wird
    Dann führt ein wacher Tab die Glocke, und es bleibt eine Verbindung
    Wenn "olaf-{lauf}@moqli.test" am Frame "Start" einen Kommentar "Eingefroren?" mit Erwähnung von "nina-{lauf}@moqli.test" schreibt
    Dann zählt die Glocke in allen wachen Tabs ohne Neuladen 1 ungelesene Benachrichtigung
    Wenn der eingefrorene Tab fortgesetzt wird
    Dann zählt die Glocke in allen offenen Tabs ohne Neuladen 1 ungelesene Benachrichtigung
    Und hält genau ein Tab eine Verbindung für die Glocke

  @MOQLI-T398 @ui
  Szenario: Warten Bilder auf eine freie Verbindung, zeigt der Editor den Hinweis ebenso
    Angenommen eine Datei mit dem Frame "Start" und 4 Bildern
    Und Bilder und die Erreichbarkeitsprobe bekommen keine freie Verbindung
    Wenn ich die Datei aufrufe
    Dann zeigt der Editor nach einigen Sekunden den Hinweis „Das Laden wartet auf eine freie Verbindung“
    Wenn wieder Verbindungen frei sind
    Dann verschwindet der Hinweis
    Und die Datei ist geöffnet

  @MOQLI-T399 @ui
  Szenario: Kommen Bilder nur langsam, erscheint kein Hinweis auf zu viele Tabs
    Angenommen eine Datei mit dem Frame "Start" und 4 Bildern
    Und Bilder kommen erst nach 15 Sekunden, der Server antwortet aber sonst sofort
    Wenn ich die Datei aufrufe
    Dann erscheint in den ersten 20 Sekunden kein Hinweis auf eine freie Verbindung

  @MOQLI-T401 @ui
  Szenario: Hinweis auf eine freie Verbindung bei schmalem Fenster
    Angenommen eine Datei mit dem Frame "Start" und 2 Bildern
    Und das Browserfenster ist 375 Pixel breit
    Und Bilder und die Erreichbarkeitsprobe bekommen keine freie Verbindung
    Wenn ich die Datei aufrufe
    Dann zeigt der Editor nach einigen Sekunden den Hinweis „Das Laden wartet auf eine freie Verbindung“
    Und der Hinweis bietet „Erneut versuchen“ an
    Wenn wieder Verbindungen frei sind
    Dann verschwindet der Hinweis

  @MOQLI-T407 @ui
  Szenario: Wartet das Laden auf eine Verbindung, während eine eigene Änderung noch nicht gespeichert ist, geht sie nicht verloren
    Angenommen eine Datei mit dem Frame "Start" und 2 Bildern
    Und Bilder und die Erreichbarkeitsprobe bekommen keine freie Verbindung
    Und Speichern bekommt ebenfalls keine freie Verbindung
    Wenn ich die Datei zum Gestalten öffne
    Und ich im Ebenenpanel "Start" auswähle
    Und ich die Füllung im Inspektor auf "FF0000" setze
    Dann zeigt der Editor nach einigen Sekunden den Hinweis „Das Laden wartet auf eine freie Verbindung“
    Und nennt der Hinweis die ungespeicherten Änderungen und bietet „Erneut senden“ statt Neuladen an
    Und fragt der Browser beim Verlassen der Seite nach, solange die Änderung nicht gespeichert ist
    Wenn ich im Hinweis auf „Erneut senden“ klicke
    Dann wurde die Seite nicht neu geladen
    Wenn Speichern wieder eine Verbindung bekommt
    Und wieder Verbindungen frei sind
    Dann verschwindet der Hinweis
    Und ist der Bildschirm "Start" im Dokument "#ff0000" gefüllt
    Und fragt der Browser beim Verlassen der Seite nicht mehr nach

  @MOQLI-T408 @ui
  Szenario: Bereitet der Server die Datei noch für das Bearbeiten vor, sagt der Editor das, ohne Verbindungshinweis
    Angenommen eine Datei mit den Frames "Start"
    Und der Server bereitet die Datei 5 Sekunden lang für das Bearbeiten vor
    Wenn ich die Datei zum Bearbeiten aufrufe
    Dann zeigt der Editor die Statusmeldung „Datei wird für das Bearbeiten vorbereitet …“
    Und verschwindet die Statusmeldung, und ich bearbeite die Datei

  @MOQLI-T409 @ui
  Szenario: Statusmeldung „wird vorbereitet“ bei schmalem Fenster
    Angenommen eine Datei mit den Frames "Start"
    Und das Browserfenster ist 375 Pixel breit
    Und der Server bereitet die Datei 5 Sekunden lang für das Bearbeiten vor
    Wenn ich die Datei zum Bearbeiten aufrufe
    Dann zeigt der Editor die Statusmeldung „Datei wird für das Bearbeiten vorbereitet …“
    Und verschwindet die Statusmeldung, und ich bearbeite die Datei
