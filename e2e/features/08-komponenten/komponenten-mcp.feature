# language: de
@bereich:komponenten
Funktionalität: Komponenten über die Agenten-Schnittstelle (MCP) beschreiben
  Als Agent, der über das Moqli-MCP Screens baut, möchte ich Komponenten mit einer Beschreibung versehen und sie
  beim Lesen wieder erhalten, damit Bausteine auch für die nächste Person und den nächsten Agenten verständlich sind.

  @MOQLI-T300 @api
  Szenario: Beschreibung einer Komponente setzen, lesen und wieder entfernen
    Angenommen eine Datei mit der Komponente "Knopf"
    Wenn ein Agent der Komponente "Knopf" die Beschreibung "Primäre Aktion je Ansicht" gibt
    Dann liefert list_components für "Knopf" die Beschreibung "Primäre Aktion je Ansicht"
    Und liefert list_components mit Details für "Knopf" die volle Beschreibung "Primäre Aktion je Ansicht"
    Wenn ein Agent die Beschreibung der Komponente "Knopf" entfernt
    Dann liefert list_components für "Knopf" keine Beschreibung mehr
