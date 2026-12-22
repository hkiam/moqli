# language: de
@bereich:leistung @leistung
Funktionalität: Einzeländerungen auf großen Seiten
  Als Designerin möchte ich auch auf einer Seite mit zehntausenden Ebenen (z. B. der Bibliotheksseite einer
  Unternehmensbibliothek) eine Ebene umbenennen, umfärben, verschieben oder ausblenden, ohne dass der Browser-Tab
  hängt. Eine Einzeländerung darf den Hauptthread nicht länger als 200 ms blockieren und muss sofort an den Server
  gehen. Testkörper wie in grosse-bibliothek.feature, die Bibliotheksseite ist sichtbar (30k: ≈ 21.000 Ebenen,
  mit E2E_BIGFILE=1: ≈ 70.000 Ebenen). Messwerte stehen in docs/19 („Stand Einzeländerungen auf großen Seiten“).

  # Der Grenzwert der längsten Aufgabe gilt genau mit Grafikkarte (E2E_GPU=1) oder E2E_EINZEL_HART=1; im Standardlauf
  # (Software-WebGL, parallele Suite) mit fünffacher Reserve. „Gesendet“ heißt: Antwort des Servers auf die Sendung ist da.
  @MOQLI-T381 @ui
  Szenario: Auf einer Seite mit über 20.000 Ebenen umbenennen, umfärben, verschieben und ausblenden – ohne Blockade
    Angenommen der synthetische Testkörper mit sichtbarer großer Bibliotheksseite ist als Datei angelegt
    Wenn ich die große Bibliotheksseite im gemeinsamen Bearbeiten öffne
    Und ich dort eine Ebene umbenenne, ihre Füllung, Position und Sichtbarkeit ändere und die Blockaden je Änderung messe
    Dann kommt jede Einzeländerung mit höchstens 200 ms längster Blockade an und wird gesendet

  # Strang AI: Ein Bildschirm aus 8.000 Ebenen wurde bei jeder Änderung darin ganz neu aufgezeichnet (≈ 1 s je Änderung,
  # Ziehen ruckelte). Jetzt besteht sein Bild aus Teilbildern; neu aufgezeichnet wird nur, was die geänderte Ebene enthält.
  @MOQLI-T402 @ui
  Szenario: Im Bildschirm mit 8.000 Ebenen eine Ebene umfärben, verschieben und ziehen – nur das Betroffene wird neu aufgezeichnet
    Angenommen der synthetische Testkörper mit einem Bildschirm aus 8.000 Ebenen ist als Datei angelegt
    Wenn ich den großen Bildschirm im gemeinsamen Bearbeiten öffne
    Und ich eine Ebene darin umfärbe, verschiebe und mit der Maus ziehe und die Blockaden je Änderung messe
    Dann kommt jede Änderung im großen Bildschirm mit höchstens 200 ms längster Blockade an und wird gesendet
    Und hat die Szene dabei nur Teilbilder des großen Bildschirms neu aufgezeichnet

  # Strang AL: In der Prüfansicht rechnete die Barrierefreiheitsprüfung des Bildschirms (≈ 100 ms) bei jeder Änderung am
  # Stück. Jetzt nach der letzten Änderung in Scheiben (je ≤ 8 ms); bis dahin stehen die vorigen Befunde.
  @MOQLI-T410 @ui
  Szenario: In der Prüfansicht eine Ebene im Bildschirm mit 8.000 Ebenen verschieben – Befunde bleiben, keine Blockade
    Angenommen der synthetische Testkörper mit einem Bildschirm aus 8.000 Ebenen ist als Datei angelegt
    Wenn ich den großen Bildschirm im gemeinsamen Bearbeiten öffne
    Und ich mit ⌥3 in den Arbeitsmodus „Prüfen“ wechsle
    Und ich die gewählte Ebene in der Prüfansicht zweimal mit der Pfeiltaste verschiebe und die Blockaden messe
    Dann kommt jede Änderung in der Prüfansicht mit höchstens 200 ms längster Blockade an und wird gesendet
    Und zeigt die Befundleiste danach weiter Befunde des großen Bildschirms

  # Strang AM: Bei kleinem Zoom zeichnet die Fläche eine vereinfachte Fassung des Bildschirms. Nach jeder Änderung wurde
  # sie ganz neu aufgezeichnet (≈ 0,5 s in Schritten, solange unscharf); jetzt aus den Gruppen der Teilbilder, neu ist
  # nur die Gruppe mit der geänderten Ebene.
  @MOQLI-T411 @ui
  Szenario: Bei kleinem Zoom eine Ebene im Bildschirm mit 8.000 Ebenen umfärben – die vereinfachte Fassung entsteht aus übernommenen Gruppen
    Angenommen der synthetische Testkörper mit einem Bildschirm aus 8.000 Ebenen ist als Datei angelegt
    Wenn ich den großen Bildschirm im gemeinsamen Bearbeiten öffne
    Und ich die Seite so weit verkleinere, dass die vereinfachte Fassung gezeichnet wird, und die gewählte Ebene umfärbe
    Dann setzt sich die vereinfachte Fassung danach aus übernommenen Gruppen zusammen, neu sind nur wenige

  # Strang AN: Liegt der ganze Inhalt eines Bildschirms in einem Container (Bildschirm → Inhalt → alles), wurden nach
  # jeder Änderung alle Treffer des Containers neu eingesammelt (≈ 100 ms bei 48.000 Treffern). Jetzt wird er in seine
  # Kinder aufgeteilt; neu eingesammelt wird nur der Pfad zur geänderten Ebene.
  @MOQLI-T412 @ui
  Szenario: Im Bildschirm mit 8.000 Ebenen in einem einzigen Container eine Ebene umfärben, verschieben und ziehen – ohne Blockade
    Angenommen der synthetische Testkörper mit einem Bildschirm aus 8.000 Ebenen in einem einzigen Container ist als Datei angelegt
    Wenn ich den großen Bildschirm im gemeinsamen Bearbeiten öffne
    Und ich eine Ebene darin umfärbe, verschiebe und mit der Maus ziehe und die Blockaden je Änderung messe
    Dann kommt jede Änderung im großen Bildschirm mit höchstens 200 ms längster Blockade an und wird gesendet
    Und hat die Szene dabei nur Teilbilder des großen Bildschirms neu aufgezeichnet
    Und hat die Szene die Treffer des Containers aufgeteilt, statt sie ganz neu einzusammeln
