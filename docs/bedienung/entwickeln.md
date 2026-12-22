# Entwickeln und Code

![Entwickeln-Modus mit React-Code zum ausgewählten Bildschirm](/screenshots/entwickeln.png)

Der Entwickeln-Modus ist für die Menschen gedacht, die einen Entwurf umsetzen. Er zeigt zu jeder
Ebene Maße, Abstände zu anderen Ebenen (mit gedrückter Wahltaste), das Box-Modell und Code.

## Code

Für jede Ebene gibt es Code in mehreren Sprachen:

| Ziel | Ausgabe |
|---|---|
| CSS | Eigenschaften der Ebene, Variablen als CSS-Variablen |
| React | JSX mit Tailwind-Klassen oder Inline-Styles; Komponenten als eigene Komponenten |
| SwiftUI | Views mit Modifiern |
| Compose | Composables für Jetpack Compose |

Komponenten, die schon im Code existieren, verknüpft man über **Code-Link** mit Datei und
Komponentenname im Repository. Der erzeugte Code importiert sie dann, statt sie Ebene für Ebene
auszuschreiben.

## Ganze Projekte

Aus einer Datei lässt sich ein lauffähiges Projekt erzeugen:

- **React** mit Vite und TypeScript, mit Routen für die Bildschirme und den Klickwegen des
  Prototyps; wahlweise mit Fluent UI als Komponentenbibliothek,
- **React Native**,
- **SwiftUI** und **Jetpack Compose** als Ausgangspunkt für native Apps.

Design-Tokens (Variablen und Stile) gibt es zusätzlich als CSS, JSON oder Tailwind-Konfiguration.

## Übergabe

- **Dev-Status:** Jeder Frame kann als *bereit*, *in Arbeit* oder *erledigt* markiert werden. Ändert
  sich ein Frame nach *bereit*, markiert Moqli ihn als geändert und zeigt den Unterschied.
- **Für Entwicklung:** Auf der Startseite listet dieser Bereich alles, was zur Umsetzung bereitsteht.
- **Annotationen:** Notizen mit angehefteten Werten und Maße zu anderen Ebenen.
- **Repository:** Ein Projekt kann mit einem Repository bei GitLab oder GitHub verbunden werden. Moqli prüft dann Code-Links und kann Tokens als Merge Request
  vorschlagen.
- **Webhooks:** Neue Versionen, Dev-Status, Kommentare und Freigaben gehen auf Wunsch an eigene
  Dienste, Chats oder Ticketsysteme. Siehe [Integrationen](/erweitern/integrationen).

## VS Code

Die Erweiterung in `apps/vscode` zeigt Frames und Code-Links im Editor und springt zwischen
Entwurf und Quelltext.
