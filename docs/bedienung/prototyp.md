# Prototyp

![Prototyp-Modus mit den Klickwegen zwischen den Bildschirmen](/screenshots/prototyp.png)

Im Prototyp-Modus verbindet man Bildschirme zu einem klickbaren Ablauf. Die Pfeile zeigen, welches
Element wohin führt.

## Interaktionen

Eine Interaktion besteht aus einem **Auslöser** (Klick, Hover, Drücken, Ziehen, Maus darüber,
Taste, Zeitablauf) und einer oder mehreren **Aktionen**: zu einem Bildschirm navigieren, zurück,
Overlay öffnen, tauschen oder schließen, Variante wechseln, scrollen, Link öffnen, Variable setzen,
Modus wechseln oder nach einer Bedingung verzweigen. Als Übergänge gibt es Sofort, Einblenden,
Smart Animate, Hinein- und Herausschieben, Push und Gleiten, jeweils mit einstellbarer Kurve.

Interaktionen an einer Komponente gelten für alle Instanzen. Einzelne Instanzen können sie
überschreiben. So muss man etwa eine Tab-Leiste nur einmal verdrahten.

## Abläufe

Ein **Ablauf** ist ein benannter Einstiegspunkt, etwa „App“ (ab Start) und „Erster Start“ (ab
Onboarding). Im Präsentationsmodus wählt man den Ablauf und klickt sich durch.

## Den Klickpfad prüfen

Moqli wertet die Verdrahtung aus und meldet:

- Sackgassen (Bildschirme ohne Weg zurück oder weiter),
- Bildschirme, die von keinem Ablauf aus erreichbar sind,
- widersprüchliche Ziele (dasselbe Element führt auf verschiedenen Bildschirmen woandershin),
- Stellen, an denen eine Navigation besser an die Komponente gehört als an jede Instanz.

## Weitere Bereiche

In der linken Leiste gibt es im Prototyp-Modus außerdem:

- **Geräte** – Gerätegröße und Rahmen für die Vorführung,
- **Motion** – Animationen und Übergänge,
- **Breiten** – Breakpoints für responsive Entwürfe,
- **Daten** – Datenquellen (JSON, CSV, Excel, REST-Adressen, SharePoint und OneDrive), mit denen sich Listen und Texte füllen lassen,
- **Tests** – einfache Usability-Tests mit Aufgaben, deren Ergebnisse Moqli sammelt,
- **Sprache** – Texte in weiteren Sprachen, um Übersetzungen im Prototyp zu sehen.
