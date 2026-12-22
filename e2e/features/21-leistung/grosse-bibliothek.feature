# language: de
@bereich:leistung @leistung
Funktionalität: Große Bibliothek öffnen (synthetischer Testkörper)
  Als Designerin möchte ich eine Unternehmensbibliothek mit rund 100.000 Ebenen öffnen und bearbeiten, ohne dass der
  Browser-Tab hängt oder abstürzt. Die Szenarien legen den synthetischen Testkörper aus tools/bigfile (interne
  Bibliotheksseite mit ≈ 70 % der Knoten, Musterseiten mit Instanzen und Überschreibungen, ≈ 2.500 Variablen) als Datei
  an, öffnen ihn und schreiben Zeit bis zur ersten Darstellung und JS-Heap in den Bericht (Anhang „Leistung“).
  Standardlauf mit 30.000 Knoten, mit E2E_BIGFILE=1 in voller Größe (100.000 Knoten).

  # Grenzwerte sind vorerst weich (nur protokolliert): das Szenario besteht, solange der Tab nicht abstürzt und die erste
  # Seite erscheint. Mit dem seitenweisen Laden (docs/19, Phase 1/2) werden sie verschärft auf die Ziele aus
  # docs/19 Abschnitt 4:
  #   Zeit bis zur ersten Darstellung, typische Seite: < 4 s kalt / < 2 s warm
  #   JS-Heap nach dem Öffnen: < 300 MB typische Seite / < 800 MB größte sichtbare Seite („Spielwiese“)

  @MOQLI-T319 @ui
  Szenario: Große Bibliothek ansehen: die erste Seite erscheint, Ladezeit und Speicher stehen im Bericht
    Angenommen der synthetische Testkörper einer großen Bibliothek ist als Datei angelegt
    Wenn ich den Testkörper im Viewer öffne und die Zeit bis zur ersten Darstellung messe
    Dann erscheint die erste Seite des Testkörpers ohne Absturz des Tabs
    Und stehen Zeit bis zur ersten Darstellung und JS-Heap im Bericht

  @MOQLI-T320 @ui
  Szenario: Große Bibliothek gemeinsam bearbeiten: der Editor startet, Ladezeit und Speicher stehen im Bericht
    Angenommen der synthetische Testkörper einer großen Bibliothek ist als Datei angelegt
    Wenn ich den Testkörper im gemeinsamen Bearbeiten öffne und die Zeit bis zur ersten Darstellung messe
    Dann erscheint die erste Seite des Testkörpers ohne Absturz des Tabs
    Und stehen Zeit bis zur ersten Darstellung und JS-Heap im Bericht

  # Strang Z (ADR 0007): Messung des kompakten Knotenformats im echten Browser. Für den Vergleich je einmal mit dem
  # Standard (kompakt) und mit MOQLI_COMPACT_PAGES=0 laufen lassen; E2E_RUHE_S=<n> zusammen mit MOQLI_PAGE_IDLE_S=<n>
  # misst den Server zusätzlich nach der Ruhezeit.
  @MOQLI-T380 @ui @leistung
  Szenario: Große Bibliothek: die Bibliotheksseite selbst bearbeiten, Speicher in Browser und Server stehen im Bericht
    Angenommen der synthetische Testkörper einer großen Bibliothek ist mit sichtbarer Bibliotheksseite als Datei angelegt
    Wenn ich den Testkörper im gemeinsamen Bearbeiten öffne und die Zeit bis zur ersten Darstellung messe
    Und ich zur Bibliotheksseite wechsle, dort eine Ebene umbenenne und den Speicher messe
    Dann erscheint die erste Seite des Testkörpers ohne Absturz des Tabs
    Und stehen Zeit bis zur ersten Darstellung und JS-Heap im Bericht
