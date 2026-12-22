# Editor

![Der Editor im Bearbeitungsmodus mit ausgewähltem Bildschirm](/screenshots/bearbeiten.png)

## Aufbau

- **Oben** stehen der Pfad (Projekt / Datei / Seite), die vier Arbeitsweisen *Entwerfen*,
  *Prototyp*, *Prüfen* und *Entwickeln*, der Zoom und **Teilen**.
- **Links** liegt eine Leiste mit Bereichen: Datei (Seiten und Ebenen), KI, Variablen, Stile, Farben,
  Bibliotheken, Geräte, Branches, Modes und Plugins. Welche Bereiche erscheinen, hängt von der
  Arbeitsweise ab.
- **Rechts** stehen die Eigenschaften der Auswahl: Ebene, Position, Layout, Darstellung,
  Füllung, Kontur, Effekte, Export.
- **Unten** erscheint im Bearbeitungsmodus die Werkzeugleiste: Auswahl, Rahmen, Formen,
  Zeichenstift, Text, Komponenten und Bilder einfügen, Kommentar und **Aktionen**.

## Ansehen und bearbeiten

Eine Datei öffnet sich zunächst zum Ansehen. Mit dem Stift oben rechts wechselt man in den
Bearbeitungsmodus. Wer dort arbeitet, arbeitet live mit allen anderen, die die Datei gerade
bearbeiten. Änderungen sieht jeder sofort.

Moqli legt im Hintergrund automatisch Stände an, wenn eine Weile nichts passiert. Eine benannte
Version speichert man über das Diskettensymbol.

## Ebenen

Die Ebenen unterscheiden sich nicht von denen in Figma:

- **Frames** mit Auto Layout (vertikal, horizontal, umbrechend oder als Raster), Innenabstand,
  Abstand, Ausrichtung und Größenregeln *Fest*, *Umschließen* (Hug) und *Füllen*.
- **Formen** (Rechteck, Ellipse, Polygon, Stern, Linie, Pfeil) und **Vektorpfade** mit Boolean-
  Operationen.
- **Text** mit Textstilen, gemischten Formatierungen innerhalb eines Textes, automatischer Größe und
  Kürzung.
- **Bilder**, **Masken**, **Gruppen** und **Sections**.
- **Code-Ebenen** für interaktive Inhalte, die sich mit Zeichnen nicht darstellen lassen.

Ein Frame kann an ein Gerät gebunden werden (zum Beispiel „iPhone 16 – 393 × 852“). Er bekommt
dann Gerätegröße, Statusleiste und Safe Area. Die Safe Area lässt sich als Innenabstand nutzen,
sodass Inhalte nicht unter der Kamera-Aussparung landen.

## Befehle finden

`⌘K` (unter Windows und Linux `Strg+K`) öffnet die Befehlspalette. Dort findet man Befehle, Ebenen,
Plugins und Dateien über ihren Namen. Die Tastenkürzel folgen weitgehend denen von Figma.

## Seiten

Eine Datei hat eine oder mehrere Seiten. Üblich ist eine Seite für die Bildschirme und eine für
die eigenen Komponenten. Seiten lassen sich anlegen, umbenennen, verschieben und löschen. Bei sehr
großen Dateien lädt Moqli nur die Seiten, die gerade angesehen werden.
