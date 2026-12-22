# language: de
@bereich:variablen
Funktionalität: Variablen-Modes über die Agenten-Schnittstelle (MCP) zuweisen
  Als Agent möchte ich einem Frame einen Variablen-Mode zuweisen (z. B. „Dunkel“) und ihn beim Lesen wieder erhalten,
  damit Screens für Hell und Dunkel ohne Handarbeit entstehen.

  @MOQLI-T301 @api
  Szenario: Mode eines Frames setzen, lesen und wieder auf Erben stellen
    Angenommen eine Datei mit der Collection "Thema" mit den Modes "Hell, Dunkel" und dem Frame "Karte", dessen Füllung an "grund" (Hell "#ffffff", Dunkel "#000000") gebunden ist
    Wenn ein Agent dem Frame "Karte" für "Thema" den Mode "Dunkel" zuweist
    Dann liefert get_node für "Karte" die Modes "Thema=Dunkel"
    Wenn ein Agent den Mode von "Karte" für "Thema" wieder erben lässt
    Dann liefert get_node für "Karte" keine Modes mehr
