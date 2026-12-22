# Umsetzung gegen den Entwurf prüfen

„Sieht ungefähr so aus“ ist keine Prüfung. Ein Auge übersieht 4 px, eine Messung nicht.

## Sollwerte holen

- Maße, Abstände, Positionen: `get_node` (`bounds`, `layout`), `measure`, `inspect_node`.
- Farben und Schrift: `get_node` mit `bindings` – also das Token, nicht nur der Hex-Wert.
- Texte: `get_texts`, wörtlich.
- Varianten: `compare_nodes` auf zwei Varianten, wenn unklar ist, was eine Variante ändert.
- Bild: `get_screenshot` im selben Maßstab wie die Messung.

Datei, Version oder Live-Stand der Sollwerte notieren: Gemessen wird gegen einen benannten Stand.

## Ablauf

1. **Auf Entwurfsbreite messen.** Ist der Frame 1440 px breit, das Browserfenster auf 1440 px
   stellen. Bei schmalerem Fenster fallen fließende Elemente auf ihr Mindestmaß zurück; das ist
   kein Befund.
2. **Im Browser messen**, etwa mit `getBoundingClientRect()` und `getComputedStyle()`, und die
   Werte neben die Sollwerte legen.
3. **Abweichungen benennen** mit Ebene, Soll, Ist und Ursache, wenn sie erkennbar ist (falsches
   Token, fehlendes Padding, andere Schriftgröße).
4. **Erst danach korrigieren** und erneut messen.

## Abschluss

`link_code` verknüpft die Komponente im Entwurf mit der Datei im Repository,
`set_dev_status done` meldet die Umsetzung, offene Fragen gehen mit `add_comment` an den Frame.
