# Prüfen

![Prüfen-Modus mit Befunden zu Kontrast und Fokusreihenfolge](/screenshots/pruefen.png)

Der Prüfen-Modus sammelt Befunde zum ausgewählten Bildschirm und markiert sie direkt auf der
Fläche. Mit den Pfeilen unten springt man von Befund zu Befund.

| Prüfung | Was sie zeigt |
|---|---|
| **Kontrast** | Kontrastverhältnis jedes Textes zu seinem Hintergrund, gemessen nach WCAG (AA, AAA) |
| **Barrierefreiheit** | Bedienelemente ohne Namen oder Rolle; Moqli kann Namen und Rollen vorschlagen |
| **Semantik** | Annotationen für Rolle, Namen und Fokusreihenfolge; der erzeugte Code übernimmt sie |
| **Fokusreihenfolge** | In welcher Reihenfolge die Tastatur durch den Bildschirm geht (die Nummern auf der Fläche) |
| **Design-Linter** | Werte ohne Variable, lokale Nachbauten von Bibliothekskomponenten, verdeckte Ebenen |
| **Übersetzung** | Fehlende Übersetzungen und Texte, die in einer anderen Sprache nicht mehr passen |

Unter **Sehen** lässt sich der Bildschirm so darstellen, wie ihn Menschen mit verschiedenen
Formen von Farbsehschwäche wahrnehmen.

Für Entwicklung und Abnahme erzeugt Moqli aus den Prüfungen einen **Abnahmebericht**.
