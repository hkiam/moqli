# language: de
@bereich:bibliotheken
Funktionalität: Bibliotheken über die Agenten-Schnittstelle (MCP) veröffentlichen und aktualisieren
  Als Agent möchte ich eine Bibliothek veröffentlichen und eine verwendende Datei auf die neue Version bringen,
  damit Änderungen am Designset ohne Klickarbeit in den Anwendungen ankommen.

  @MOQLI-T299 @api
  Szenario: Neue Bibliotheksversion per Agent in einer anderen Datei übernehmen
    Angenommen eine veröffentlichte Bibliothek "Basis-Bibliothek"
    Und eine Datei "App" mit einer Instanz von "Button" aus der Bibliothek
    Und in der Bibliothek ist "Button" rot gefärbt und als v2 veröffentlicht
    Dann ist die Instanz von "Button" in "App" weiterhin blau gefüllt
    Wenn ein Agent "App" mit update_library auf die neue Version bringt
    Dann meldet update_library die Version 2 mit 1 aktualisierten Komponente
    Und ist die Hauptkomponente von "Button" in "App" rot gefüllt
    Und ist die Instanz von "Button" in "App" rot gefüllt
