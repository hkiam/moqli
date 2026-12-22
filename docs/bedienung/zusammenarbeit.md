# Zusammenarbeit und Versionen

## Gemeinsam bearbeiten

Im Bearbeitungsmodus arbeiten alle Beteiligten am selben Live-Stand. Cursor, Auswahl und Namen der
anderen sind sichtbar. Mit einem Klick auf einen Avatar folgt man der Ansicht dieser Person.
Technisch steckt dahinter ein CRDT (Yjs), das gleichzeitige Änderungen zusammenführt, auch nach
einer kurzen Unterbrechung der Verbindung.

Rückgängig und Wiederholen gelten je Person: Wer `⌘Z` drückt, nimmt nur die eigenen Änderungen
zurück.

## Kommentare

Kommentare hängen an einer Stelle der Fläche oder an einer Ebene und wandern mit ihr. Es gibt
Antworten, Erwähnungen mit `@`, Reaktionen und den Status *erledigt*. Wer erwähnt wird, bekommt eine
Benachrichtigung in Moqli und, wenn ein Mailserver eingerichtet ist, eine E-Mail.

## Versionen

- **Automatische Stände** entstehen nach einigen Minuten ohne Änderung und spätestens nach einer
  halben Stunde Dauerbearbeitung.
- **Benannte Versionen** legt man selbst an, mit Titel und Beschreibung.
- Zwei Versionen lassen sich **vergleichen**: Moqli zeigt je Frame, was hinzugekommen, entfallen
  oder geändert ist.
- Jede Version lässt sich wiederherstellen oder als neue Datei abzweigen.

## Branches

Ein Branch ist eine Arbeitskopie einer Datei, in der man etwas ausprobiert, ohne den Hauptstand zu
stören. Beim Zusammenführen vergleicht Moqli Ebene für Ebene und Eigenschaft für Eigenschaft und
zeigt Konflikte zur Entscheidung an. Vorher kann man eine Durchsicht anfordern, ähnlich einem
Merge Request.

## Freigaben

Ein Frame oder eine Datei lässt sich zur **Freigabe** vorlegen. Die angefragten Personen geben frei
oder fordern Änderungen an. Ist ein Ticketsystem angebunden, entsteht dort auf Wunsch ein Ticket je
Freigabe.

## Rechte

| Ebene | Rollen |
|---|---|
| Organisation | Eigentümer, Admin, Mitglied, Gast |
| Projekt und Datei | Ansehen, Kommentieren, Entwickeln, Bearbeiten, Verwalten |

Rechte lassen sich an Personen und Teams vergeben. Teams können aus Gruppen des
Identitätsanbieters gefüllt werden. Moqli erklärt auf Nachfrage, warum eine Person ein bestimmtes
Recht hat. Über **Teilen** entstehen außerdem Links für Personen ohne Konto, auf Wunsch mit
Passwort und Ablaufdatum.

Jede Änderung an Rechten, Mitgliedern und Einstellungen steht im Protokoll der Organisation.
