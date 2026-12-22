# Was ist Moqli?

Moqli ist ein Werkzeug, mit dem man Oberflächen von Anwendungen entwirft: Bildschirme für
Smartphone-Apps, Desktop-Programme und Webanwendungen. Es läuft im Browser, wird aber auf dem
eigenen Server betrieben. Wer Figma kennt, findet sich schnell zurecht. Figma-Dateien lassen sich
direkt öffnen.

![Der Editor mit den Bildschirmen einer iPhone-App](/screenshots/editor.png)

## Wofür es gedacht ist

Moqli deckt den Weg von der ersten Skizze bis zur Übergabe an die Entwicklung ab:

1. **Entwerfen** – Bildschirme aus Komponenten einer Bibliothek zusammensetzen, mit Auto Layout,
   Variablen und Stilen.
2. **Prototyp** – Bildschirme zu einem klickbaren Ablauf verbinden und im Präsentationsmodus zeigen.
3. **Prüfen** – Kontrast, Barrierefreiheit, Textlängen und Übersetzungen kontrollieren.
4. **Entwickeln** – Maße und Code ablesen, den Umsetzungsstand je Bildschirm verfolgen und mit dem
   Repository verknüpfen.

Diese vier Arbeitsweisen sind im Editor oben als Reiter angeordnet.

Nicht dazu gehören Whiteboards, Präsentationsfolien, Illustrationen und Marketing-Grafik. Das ist
eine bewusste Entscheidung: Moqli soll einen Anwendungsfall gut abdecken, statt viele halb.

## Was es von Figma unterscheidet

- **Eigener Betrieb.** Dateien, Kommentare und Versionen liegen in der eigenen Datenbank. Die
  Anmeldung läuft über den Identitätsanbieter der Organisation (OIDC, zum Beispiel Entra ID oder
  Keycloak).
- **Schnittstellen ohne Bremse.** REST-API und MCP-Server sind vollständig und nicht künstlich
  begrenzt. Alles, was ein Mensch in der Oberfläche darf, darf auch ein Agent mit demselben Recht.
- **Ein Befehlssystem für alle.** Oberfläche, KI-Assistent, MCP, REST und Plugins ändern
  Dokumente mit denselben Befehlen. Jede Änderung lässt sich rückgängig machen und steht im
  Protokoll.
- **Änderungen von Agenten als Vorschlag.** Ein Agent legt einen Änderungssatz an. Im Editor
  sieht man, was er ändern will, und nimmt ihn an oder verwirft ihn.
- **Code ist kein Anhängsel.** Der Entwickeln-Modus erzeugt Code für CSS, React (Tailwind oder
  Fluent UI), React Native, SwiftUI und Jetpack Compose, auf Wunsch als ganzes lauffähiges Projekt.

## Im Vergleich mit Figma und Penpot

Figma ist der Maßstab, Penpot die bekannteste offene Alternative. So ordnet sich Moqli ein:

| | Figma | Penpot | Moqli |
|---|---|---|---|
| Selbst betreiben | – | ✔ | ✔ |
| Open Source | – | ✔ MPL-2.0 | ✔ Apache-2.0 |
| Figma-Dateien (`.fig`) öffnen | ✔ | über Plugin | ✔ direkt und über Plugin |
| Komponenten, Varianten, Variablen mit Modi | ✔ | ✔ | ✔ |
| Gemeinsam bearbeiten in Echtzeit | ✔ | ✔ | ✔ |
| Branches und Zusammenführen | ✔ ab Organization-Tarif | – | ✔ |
| Prototyp mit Variablen und Bedingungen | ✔ | einfache Interaktionen | ✔ |
| Code für die Entwicklung | CSS, SwiftUI, Compose; React über Code Connect und Plugins | CSS, HTML, SVG | CSS, React, React Native, SwiftUI, Compose, auch als ganzes Projekt |
| MCP-Server für KI-Agenten | ✔ | ✔ | ✔ lesend und schreibend, inkl. Verwaltung |
| KI-Assistent mit eigenem oder lokalem Modell | – | – | ✔ |
| Barrierefreiheitsprüfung eingebaut | über Plugins | über Plugins | ✔ |
| Anmeldung per SSO | ✔ ab Organization-Tarif | ✔ | ✔ OIDC, SAML über Keycloak, SCIM |
| Kosten | je Platz und Monat | kostenlos (selbst betrieben) | kostenlos |

<sub>Stand Ende 2026 nach öffentlich zugänglichen Angaben der Hersteller. Korrekturen gern als Issue.</sub>

**Wo die anderen vorn liegen**, gehört genauso dazu: Figma hat ein riesiges Plugin- und
Community-Ökosystem, FigJam, Slides und eine ausgereifte Desktop-App. Penpot hat ein Team und eine
Gemeinschaft dahinter, eine mehrsprachige Oberfläche und Jahre an Betriebserfahrung. Moqli ist ein
junges Projekt einer einzelnen Person, nur auf Deutsch und auf einen Zweck zugeschnitten:
Anwendungsoberflächen entwerfen und an die Entwicklung übergeben. Whiteboards, Präsentationen und
Illustration gehören bewusst nicht dazu.

## Begriffe

| Begriff | Bedeutung |
|---|---|
| **Organisation** | Oberste Ebene: Mitglieder, Teams, Richtlinien, Integrationen. Eine Installation kann mehrere Organisationen haben. |
| **Projekt** | Ordner für zusammengehörige Dateien, mit eigenen Rechten. |
| **Datei** | Ein Entwurf mit einer oder mehreren Seiten. |
| **Seite** | Eine Arbeitsfläche innerhalb einer Datei, etwa „Bildschirme“ und „Komponenten“. |
| **Frame** | Ein Rahmen auf der Fläche, meist ein Bildschirm. |
| **Komponente / Instanz** | Wiederverwendbarer Baustein und seine Verwendung. Instanzen folgen dem Original und können einzelne Werte überschreiben. |
| **Bibliothek** | Eine Datei, deren Komponenten, Variablen und Stile andere Dateien nutzen. Bibliotheken können aufeinander aufbauen. |
| **Version** | Ein gespeicherter Stand einer Datei. Moqli legt auch automatisch Stände an. |
| **Branch** | Eine abgezweigte Arbeitskopie, die später zusammengeführt wird. |
| **Änderungssatz** | Eine Gruppe von Änderungen, die ein Agent oder Plugin vorschlägt. |

## Stand des Projekts

Moqli ist ein privates Ein-Personen-Projekt. Der Funktionsumfang ist groß
und durch rund 2.400 Unit-Tests und eine Gherkin-Suite für die Oberfläche abgesichert, trotzdem gilt:

- Die Oberfläche gibt es nur auf Deutsch.
- Nicht jede Figma-Funktion hat eine Entsprechung. Figma-Plugins laufen nicht unverändert.
- Für sehr große Dateien (um 100.000 Ebenen) gibt es seitenweises Laden. Es funktioniert, ist aber
  der Teil, an dem sich noch am meisten bewegt.
- Mehrere Server-Instanzen hinter einem Lastverteiler werden noch nicht unterstützt; ein Server
  bedient aber problemlos ein Team.

Moqli ist Open Source unter der Apache License 2.0. Fehler und Fragen gerne als
[Issue auf GitHub](https://github.com/hkiam/moqli/issues).
