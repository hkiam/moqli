# Komponenten, Variablen und Bibliotheken

## Komponenten

Eine Komponente ist ein wiederverwendbarer Baustein, etwa eine Schaltfläche oder eine Listenzeile.
Jede Verwendung ist eine **Instanz**. Ändert man die Komponente, ändern sich alle Instanzen mit.

- **Varianten** fassen zusammengehörige Komponenten zu einem Set zusammen, zum Beispiel
  `Typ=Primär|Sekundär` und `Zustand=Normal|Deaktiviert`.
- **Eigenschaften** machen Teile einer Komponente einstellbar: Texte, Sichtbarkeit, austauschbare
  Unterkomponenten (Instance Swap).
- **Overrides** sind Werte, die eine Instanz selbst setzt. Sie bleiben erhalten, wenn sich die
  Komponente ändert, und lassen sich einzeln zurücksetzen.

## Variablen und Modi

Variablen speichern Farben, Zahlen, Texte und Wahrheitswerte. Sie sind in Sammlungen mit **Modi**
organisiert, etwa *Hell* und *Dunkel* oder *Kompakt* und *Normal*. Ebenen binden Füllung,
Abstände, Radien oder Sichtbarkeit an eine Variable. Welcher Modus gilt, lässt sich je Frame
umschalten.

Im Bereich **Variablen** sieht man, wo eine Variable verwendet wird. Unbenutzte Variablen lassen
sich so gezielt aufräumen.

Daneben gibt es **Stile** für Farben, Text und Effekte.

## Bibliotheken

Jede Datei kann ihre Komponenten, Variablen und Stile als Bibliothek veröffentlichen. Andere
Dateien binden die Bibliothek ein und nutzen ihre Bausteine.

- **Ketten:** Bibliotheken dürfen selbst Bibliotheken nutzen, etwa
  *Basis-Designsystem → Fachbausteine → Anwendung*. Moqli zeigt die Kette als Graph.
- **Versionen:** Eine Bibliothek wird in Versionen veröffentlicht. Dateien, die sie nutzen,
  bekommen einen Hinweis auf Updates und übernehmen sie, wenn sie wollen. Man kann eine Datei
  auch an einer Version festhalten.
- **Wirkung vorher sehen:** Vor dem Veröffentlichen zeigt Moqli, welche Dateien und Instanzen
  betroffen sind.
- **Veraltet markieren:** Komponenten lassen sich als veraltet kennzeichnen, mit Hinweis auf den
  Nachfolger. Moqli kann vorhandene Instanzen dann ersetzen.
- **Rechte:** Wer eine Bibliothek nutzen darf, legt man je Bibliothek fest.

Importierte Figma-Dateien, die auf Figma-Bibliotheken verweisen, lassen sich mit einer
Moqli-Bibliothek verknüpfen. Die Zuordnung läuft über die Figma-ID der Bibliothek oder über
den Namen.

## Regelwerk

Für eine Datei oder ein Projekt kann man Regeln festlegen, zum Beispiel, dass lokale Nachbauten von
Bibliothekskomponenten nicht erlaubt sind oder begründet werden müssen. Die Regeln gelten für
Menschen genauso wie für KI-Agenten.
