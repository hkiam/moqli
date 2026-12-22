# Import und Export

## Import

| Format | Weg |
|---|---|
| Figma (`.fig`) | Datei auf die Startseite oder in ein Projekt ziehen |
| Figma über Plugin | Plugin „Moqli Exporter“ aus `apps/figma-plugin` in Figma laden und die Auswahl oder die ganze Datei übertragen |
| Sketch (`.sketch`) | wie `.fig` |
| Penpot (`.penpot`) | wie `.fig` |
| Moqli (`.moqli`) | wie `.fig`; enthält Dokument, Bilder, Kommentare und Vorschaubild |

Der Import läuft in einem eigenen Thread mit eigenem Speicher. Auch bei großen Dateien bleibt der
Server ansprechbar. Reicht der Speicher nicht, schlägt nur der Import mit einer Meldung fehl
(`MOQLI_IMPORT_MEMORY_MB`).

Nach dem Import zeigt ein Bericht, was nicht exakt übernommen werden konnte. Häufigste Ursachen:

- **Schriften fehlen.** Moqli zeichnet dann mit einer Ersatzschrift. Eigene Schriften lädt die
  Verwaltung der Organisation hoch. Freie Schriften kann Moqli auf Wunsch von Google Fonts holen
  (`MOQLI_GOOGLE_FONTS=1`).
- **Bibliotheken fehlen.** Instanzen von Komponenten aus Figma-Bibliotheken, die nicht mitkamen,
  erscheinen leer. Abhilfe: die Bibliothek ebenfalls importieren und verknüpfen.

### Zum Treue-Prüfstand

`npm run fidelity` vergleicht Moqlis Darstellung mit Referenzbildern aus Figma für alle Dateien in
`corpus/` und `testdata/`. Diese Ordner sind nicht im Repository, da sie echte Entwürfe enthalten.

## Export

- **Bilder:** PNG, JPG, WebP, SVG und PDF für Ebenen, Frames oder ganze Seiten, mit Exporteinstellungen
  je Ebene wie in Figma.
- **PDF aus Frames:** mehrere Frames als ein Dokument, etwa als Spezifikation.
- **Code und Tokens:** siehe [Entwickeln und Code](/bedienung/entwickeln).
- **`.moqli`:** die Datei samt Bildern und Kommentaren, zum Archivieren oder Umziehen auf eine andere
  Installation. Kommentare werden dort über die E-Mail-Adresse den Personen zugeordnet.
