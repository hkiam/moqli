# ADR 0006 – Seitenweise Dokumente: Dokumentkopf, Seitenpakete und ein Y.Doc je Seite

**Status:** angenommen (28.11.2026, vorgeschlagen 26.11.2026; umgesetzt in den Strängen der Phasen 0–6) · Plan: das Messprotokoll

## Kontext

Dateien mit ≈ 100.000 Knoten (großes Designsystem) lassen sich im Browser nicht mehr öffnen und bringen den Server an seine Heap-Grenze.
Ursache: Eine Datei ist überall ein unteilbares Objekt (Speichern, Übertragen, ein Y.Doc je Datei, Rendern) und liegt
mehrfach als JS-Objektbaum vor. Messung an einem großen Designsystem: Eine typische Seite braucht mit allen Abhängigkeiten 526 von 97.977
Knoten, die größte sichtbare Seite 7.373 (Details in Messprotokoll, Abschnitt 2).

ADR 0004 hat Yjs mit flacher Knotentabelle **für eine Datei** festgelegt. Diese Entscheidung bleibt für den Inhalt einer
Seite gültig; geändert wird der Zuschnitt.

## Optionen

| Option | Bewertung |
|---|---|
| A – Monolith behalten, nur optimieren (Worker, Bilder lazy, Kopien vermeiden) | schnell, bringt Faktor 2–3; Speicher wächst weiter linear mit N und der Zahl der Nutzer – als Sofortmaßnahme (Phase 1), nicht als Lösung |
| B – Ein Y.Doc je Datei, Server filtert Updates je Seite | Yjs-Teilzustände in einem Doc sind nicht sauber verteilbar (fehlende Strukturen bleiben ausstehend, Zustandsvektoren gelten dokumentweit); hohe Komplexität im eigenen Protokoll |
| C – Yjs-Subdocs | in Yjs vorgesehen, aber an Provider-Konventionen gebunden, die wir nicht nutzen (eigenes SSE/POST-Protokoll); keine Vorteile gegenüber D |
| **D – Kopf-Y.Doc + ein Y.Doc je Seite, Seitenpakete mit serverseitig berechneter Abhängigkeitshülle** | Seiten unabhängig lad-, speicher- und verdrängbar; einfache Umsetzung im eigenen Protokoll; Vorbild Figma (Dynamic Page Loading + serverseitiger Abhängigkeitsgraph) |
| E – WASM-Kern/Binärmodell wie Figma | größter Speichergewinn, aber Neubau des Modells; erst bei Bedarf nach D |

## Entscheidung

**Option D**, eingeführt in Phasen (Messprotokoll, Abschnitt 6), mit Option A als Sofortmaßnahme vorweg:

1. Ablage je Datei als Manifest (Kopf) plus inhaltsadressierte Seitenpakete und Index; Versionen schreiben nur geänderte
   Seiten.
2. Server-Indizes: Knoten → Seite, Komponente → Instanzen, Seite → benutzte Komponenten/Pfade/Bilder/Variablen.
3. Der Browser lädt Kopf plus Seite plus Hülle; weitere Knoten bei Bedarf.
4. Live-Abgleich je `(fileId, docId)` mit einem Kopf-Y.Doc und je Seite einem Y.Doc.
5. Seitenübergreifende Vorgänge und das Nachziehen von Instanzen auf anderen Seiten sind Server-Operationen.

## Folgen

- **Positiv:** Speicher und Ladezeit im Browser skalieren mit der Seite statt mit der Datei; der Server hält nur aktive
  Seiten; Speichern und Versionen werden billig; Bibliotheksfunktionen laufen über Indizes.
- **Negativ:** Rückgängig gilt je Seite; seitenübergreifende Vorgänge brauchen eigene Server-Operationen; mehr als 20
  Funktionen im Browser und viele Server-Abfragen müssen umgestellt werden; Umstellung bestehender Dateien und Live-Stände
  nötig.
- **Absicherung:** Orakeltest (Seitenpaket rendert gleich wie Volldokument), Schalter je Datei, Format v1 bleibt bis zur
  Abnahme lesbar.
