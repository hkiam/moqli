# ADR 0007 – Kompaktes Knotenformat für Seiten-Y.Docs

**Status:** **Angenommen** (27.11.2026, freigegeben; umgesetzt als Standard in Strang Z) · vorgeschlagen
27.11.2026 (Strang R) · Schalter `MOQLI_COMPACT_PAGES` (Standard **an**, `0` = bisheriges Format, wandelt beim Laden
zurück) · Plan und Messwerte: das Messprotokoll Phase 5 („Stand Strang R“, „Stand Strang Z“) · baut auf
[ADR 0004](0004-crdt-offen.md) (Yjs, flache Knotentabelle) und [ADR 0006](0006-seitenweise-dokumente.md) (Seiten-Y.Docs) auf

## Kontext

Seit ADR 0006 hält der Server nur noch die Seiten-Docs, an denen gearbeitet wird. Teuer bleiben große Seiten: Wer die
interne Bibliotheksseite (≈ 70 % der Knoten) bearbeitet, lässt den Server ≈ 0,9 GB für ein einziges Seiten-Doc halten,
der Browser hält dieselbe Seite als Seiten-Doc plus Arbeits-Doc plus Spiegel (≈ 1,4 GB in Node).

Messung am synthetischen Testkörper (100.118 Knoten, `tools/bigfile/ydoc-speicher.ts`, jede Zahl in eigenem Prozess,
Node ohne Pointer Compression – im Browser etwa 0,5–0,6×):

| Bibliotheksseite (70.002 Knoten) | Heap | Anmerkung |
|---|---:|---|
| dieselben Knoten als JS-Objekte | 175 MB | JSON 75 MB |
| Seiten-Y.Doc heute | **915 MB** | 1,35 Mio. Yjs-Einträge (≈ 19 je Knoten) |
| ohne `derived.instance` | 722 MB | größtes Feld (41 % des JSON) |
| ohne `derived` insgesamt | 680 MB | |
| ohne Pfade | 901 MB | Pfade fallen kaum ins Gewicht |

**Befund:** Nicht die Werte, sondern die Yjs-Einträge sind der Hauptposten. Jedes Feld eines Knotens ist ein eigener
Eintrag (Item mit drei IDs, Inhalt, Schlüssel-String, Map-Eintrag) – ≈ 500 Byte je Feld, bevor der Wert selbst zählt.
Dazu kommen die Werte als dekodierte Objektbäume (≈ 2–3× ihr JSON). `ext.figma` liegt im Live-Stand gar nicht
(Client-Form), ein Auslagern brächte dort nichts.

## Optionen

| Option | Gewinn (gemessen, Seiten-Doc im Server) | Risiko | Aufwand |
|---|---|---|---|
| **A** `id` (steht im Schlüssel) und Felder mit Standardwert (`visible`, `locked`, `opacity`, `blendMode`, `clipsContent`, `isMask`, `fills`, `effects`) nicht speichern | −30 % Bibliothek, −17 % Spielwiese (42 % weniger Einträge) | gering: Feldgranularität bleibt; „auf Standard setzen“ wird zu Löschen | klein |
| **B** Objekt- und Listenwerte als JSON-Text (Präfix U+0001) statt Objektbaum | −25 % Bibliothek, −45 % Spielwiese | gering für die CRDT-Semantik (ein Feldwert ist schon heute unteilbar); Lesen 10–16× teurer (`JSON.parse`) | klein |
| **A+B kompakt** (umgesetzt hinter Schalter) | **−52 % Bibliothek (915 → 444 MB), −59 % Spielwiese (147 → 60 MB), −54 % ganze Datei** | wie A und B; ältere Clients müssen geschützt werden; Umwandlung bestehender Live-Stände | ≈ 1 Tag (erledigt), Rest siehe unten |
| C Knoten als **ein** JSON-Wert | −85 % (915 → 138 MB) | **hoch**: gleichzeitige Änderungen verschiedener Felder desselben Knotens überschreiben sich (A färbt, B verschiebt → eines geht verloren) – bricht die Zusage von ADR 0004 | klein |
| D `derived.*` außerhalb des Y.Doc (inhaltsadressiert, auf Anforderung) | −21 % Bibliothek, −42 % Spielwiese (nur `derived.instance`) | hoch: `derived.instance` wird bei jedem Nachziehen von Instanzen geschrieben, ist also nicht „selten bearbeitet“; zweiter Abgleichkanal, Zeichnen wartet auf Nachladen | groß (2–3 Wochen) |
| E `ext.figma` nur auf Anforderung | 0 im Live-Stand (liegt dort nicht); in der Ablage v2 schon getrennt (`v2/ext`) | – | entfällt |
| F Bibliotheksseite ohne Y.Doc, bis jemand sie bearbeitet | Server: schon seit Strang K so (unveränderte Seiten aus Ablage v2); Browser: **umgesetzt (Strang F)** – Hülle als einfache Objekte, Seite erst beim Bearbeiten, verlassene Seiten frei; 100k (Node): Einfügen aus der Bibliothek 1.569 → 18 MB, zurück von der Spielwiese 231 → 23 MB | mittel: Umschalten beim ersten Bearbeiten (gemessen 3,1 s für 70k Ebenen) | erledigt (Messprotokoll Phase 5, „Stand Strang F“) |
| **G** Server hält ruhende Seiten-Docs nur kodiert und baut das Y.Doc erst für einen Push (**umgesetzt, Strang G**, `MOQLI_PAGE_IDLE_S`, Standard 60 s) | gemessen: Bibliotheksseite bearbeitet, dann Ruhe **1.013 → 118 MB** Heap; nach `update_library` −936 MB; Neustart + Abgleich 1.951 → 148 MB | gering: Verdichten, Zustandsvektor und Diff im Worker, Aufwachen in Abschnitten – längste Blockade der Ereignisschleife ≤ 75 ms (vorher bis 3,4 s); Aufwachen dauert 1–3 s (ohne zu blockieren) | erledigt (`livedormant.ts`) |
| H Binärformat (CBOR/MessagePack) für Seitenpakete | klein: Übertragung ist gzip schon 2–14 MB, `JSON.parse` in V8 schnell | gering | mittel |

## Entscheidung

**A+B als kompaktes Knotenformat der Seiten-Docs** – bester Gewinn bei unveränderter Konfliktgranularität:

1. Jeder Knoten bleibt eine Y.Map, jedes Feld ein eigener Schlüssel mit „letzter Schreiber gewinnt“ je Feld.
   Gespeichert wird `id` nicht, Standardwerte nicht (Setzen auf Standard = Schlüssel löschen), Objekte/Listen als
   JSON-Text mit Präfix U+0001 (Texte, die selbst damit beginnen, werden als JSON-Text abgelegt – verlustfrei).
2. Ein Seiten-Doc beschreibt sich selbst (`meta.compact = 1`), der Kopf trägt `meta.compactPages = 1` (neue Seiten
   folgen). Der Kopf und das Arbeits-Doc im Browser bleiben im bisherigen Format; die `PageDocBridge` übersetzt
   feldweise. Gemischte Formate (z. B. Verschieben zwischen Seiten verschiedener Formate) sind erlaubt.
3. Lesen und Schreiben laufen über die gemeinsamen Funktionen (`readYNode`, `setNodeFields`, `insertNodes`,
   `upsertNodes`, Brücke, seitenübergreifende Vorgänge, Weiterleiten), die das Format des Docs erkennen
   (`packages/model/src/compactnodes.ts`). Ohne Markierung ist der Codepfad unverändert.
4. **Ältere Clients** schickt der Server für kompakte Seiten-Docs mit 409 „bitte neu laden“ weg (Kopfzeile
   `x-moqli-formats: compact1` fehlt); der Kopf bleibt lesbar. Neu geladen holen sie die aktuelle Oberfläche.
5. Danach F (Browser) und G (Server) als eigene Schritte; C und D nicht. **F ist umgesetzt** (Strang F, 27.11.2026,
   ohne Formatwechsel und ohne Schalter auf dem Server; im Browser zurückschaltbar mit `localStorage["moqli.huelle"]="ydoc"`).
   Die Bibliotheksseite liegt im Browser nur noch als Y.Doc vor, wenn dort tatsächlich bearbeitet wird – dann hilft A+B
   weiter (Seiten-Doc ≈ halbiert). **G ist umgesetzt** (27.11.2026, unabhängig vom Knotenformat und ohne Formatwechsel
   – siehe unten).

**Standardwechsel:** freigegeben am 27.11.2026, umgesetzt in Strang Z (Schalter Standard an; Umstellung bestehender
Live-Stände, alte Tabs und Messung siehe „Entscheidungen zur Umstellung“ und Messprotokoll „Stand Strang Z“).

## Semantik und Konflikte

- Gleich wie heute für alle Felder, mit **einer Abweichung**: Setzt A ein Feld auf den Standardwert (z. B. Deckkraft
  100 %) und B gleichzeitig auf einen anderen Wert, gewinnt immer B (heute: der Client mit der höheren Yjs-ID). Beide
  Ergebnisse sind konvergent; das neue ist sogar vorhersagbarer. Getestet in `compactnodes.test.ts`.
  **Entschieden (Strang Z): so lassen.** Begründung: (1) Ergebnis ist konvergent und hängt nicht mehr vom Zufall der
  Client-IDs ab – „eine konkrete Änderung schlägt ein gleichzeitiges Zurücksetzen“ ist für Nutzer erklärbar und
  entspricht dem, was beide sehen wollten (der eine hat nur aufgeräumt). (2) Die Alternative – beim Zurücksetzen den
  Standardwert ausdrücklich zu speichern, solange der Schlüssel existiert – brächte die alte Zufallsregel zurück und
  ließe zurückgesetzte Felder als Einträge stehen (der Gewinn von A schrumpft mit jeder Bearbeitung). (3) Betroffen sind
  nur die acht Felder in `STANDARD`, die Kollision braucht dasselbe Feld derselben Ebene im selben Augenblick;
  Rückgängig eines „auf 100 %“ setzt den alten Wert wieder (eigener Schritt, gewinnt danach normal).
- Konvergenz dreier Clients mit je 400 zufälligen gleichzeitigen Änderungen (Standardwerte, Löschen, Objekte) in
  wechselnder Abgleichreihenfolge: identisch (Test). Seitenübergreifendes Verschieben, Weiterleiten später Änderungen,
  Seite duplizieren, Nachziehen über Seiten, Rückgängig je Seite und Server-Brücke laufen unverändert (alle bisherigen
  Server-Tests der Seiten-Docs zusätzlich mit `MOQLI_COMPACT_PAGES=1` grün, E2E T321–T325 ebenso; 03-ebenen,
  12-zusammenarbeit und 13-versionen mit allen Dateien seitenweise und kompakt grün).

## Migration und Rückfall

- **Hin:** Schalter an (seit Strang Z Standard) → beim nächsten Laden eines seitenweisen Live-Stands im anderen Format
  setzt der Server Kopf und Seiten zusammen (samt ungespeicherter Änderungen) und teilt im Worker neu auf – derselbe Weg
  wie beim Anheben der Modellversion (`loadPaged` → `storeSplit`, Quelle `paged`). Erst alle Blobs, dann in einer
  DB-Transaktion umschalten; verbundene Clients bekommen `livestate { reset: true, format }`. Neue Live-Stände entstehen
  gleich kompakt. Eigener Seed je Wechsel (`…@k1@<Kennwert des bisherigen Kopfs>`): Zustandsvektoren alter Clients passen
  nicht mehr – auch nach mehrfachem Hin und Her ohne neue Version (vorher „bekannte Grenze“, behoben in Strang Z).
- **Zurück:** Schalter aus → derselbe Weg in die andere Richtung (getestet: hin und zurück mit ungespeicherten
  Änderungen, Festschreiben aus dem kompakten Stand ergibt dieselbe Version).
- **Ablage:** Versionen, Ablage v2, `.moqli` und Sicherungen sind nicht betroffen (sie speichern Dokumente, keine
  Y.Docs). Ein älterer Server-Stand kann einen kompakten Live-Stand **nicht** lesen – vor einem Rückschritt der
  Server-Version erst einmal mit `MOQLI_COMPACT_PAGES=0` starten und die seitenweisen Dateien laden lassen (wandelt
  zurück). Festschreiben allein reicht nicht: Der Live-Stand bleibt danach kompakt.
- Einzelne Datei: `POST /api/admin/live/:id/format { compactPages }` stellt jetzt um (Tests, Rückfall je Datei; gilt
  bis zum nächsten Laden, danach wieder der Schalter).

## Entscheidungen zur Umstellung (Strang Z, 27.11.2026)

- **Zeitpunkt:** Umgestellt wird **beim Laden** des Live-Stands (erster Zugriff nach dem Neustart mit dem neuen Server
  bzw. nach dem Verdrängen). Ein eigener Weg „beim nächsten Festschreiben“ ist nicht nötig: Der Schalter ändert sich nur
  mit einem Neustart, danach lädt jede Datei ohnehin neu. Dateien ohne seitenweisen Live-Stand (unter 20.000 Ebenen,
  ohne Schalter je Datei) betrifft der Wechsel nicht.
- **Keine Datenverluste durch offene Tabs:** Beim Wechsel hebt der Server den **Vorstand** auf (Basisstand und Updates
  jedes Docs, `live/vorher/`, 14 Tage, `liveformat.ts`). Ein Update, das Einträge des alten Stands braucht
  (`isStaleUpdate`: Verweise auf unbekannte Clients bzw. Lücken), wird auf den Vorstand angewendet; die geänderten
  Knoten-Felder und Tabelleneinträge schreibt der Server feldweise in den neuen Stand (`applyTranslated`, wie eine
  Änderung dieses Clients, „letzter Schreiber gewinnt“ je Feld) und hängt das Update an den Vorstand an (weitere
  Updates desselben Tabs passen, auch nach einem Neustart). Das gilt für aktuelle **und** ältere Editoren (ohne
  Formatkennung) – wer vor dem Wechsel etwas geändert, aber noch nicht gesendet hat, verliert es nicht.
- **Alte Tabs bekommen eine Meldung statt einer stummen Sperre:** Abgleich mit einem Stand von vor dem Wechsel
  (Zustandsvektor kennt keinen Client des neuen Docs) bzw. ohne Formatkennung auf ein kompaktes Doc → 409 mit Code
  `format-changed` und „Diese Datei wurde auf ein neues Speicherformat umgestellt – bitte die Seite neu laden.“ Der
  aktuelle Editor zeigt die Meldung des Servers; beim Ereignis `livestate { reset, format }` sendet er erst alles
  Ausstehende (`LiveSession.drain`), startet das Bearbeiten neu und meldet „… Bearbeiten wurde neu gestartet, deine
  Änderungen sind gespeichert.“ Ältere Editoren zeigen ihren eigenen Text „Die Datei wird inzwischen anders bearbeitet
  – bitte neu laden“ (ebenfalls mit klarem nächsten Schritt); ihre Änderungen von vor dem Wechsel übernimmt der Server.
- **VS-Code-Erweiterung und Plugin-API:** nicht betroffen – die Erweiterung spricht nur MCP (Server-seitig, kein
  Y.Doc), Plugins arbeiten im Browser auf dem Dokumentmodell hinter der Brücke (Arbeits-Doc bleibt im bisherigen Format).
- **Lesen großer Seiten:** Gemessen statt vermutet: Das Lesen geänderter großer Seiten ist kompakt schon schneller als
  bisher (zweite Änderung + Nachziehen der Bibliotheksseite 100k: 11,3 → 4,0 s), weil das Y.Doc halb so groß ist. Ein
  Merkspeicher gelesener Knoten (`rememberCompactReads`, gültig solange die Yjs-Einträge gleich sind) beschleunigt
  wiederholtes Lesen im Kleinen (`readPageNodes` 70k ≈ 1 s → 0,18 s), kostet aber ≈ 55 MB je großer Seite und war im
  Gesamtablauf langsamer (4,4 s statt 4,0 s, Heap +54 MB, nach dem Speichern +290 MB). Er bleibt daher **aus** und ist
  nur zum Messen mit `MOQLI_READ_MEMO=1` einschaltbar. Werte siehe Messprotokoll „Stand Strang Z“.

## Option G (umgesetzt, Strang G)

Unabhängig von A+B und ohne Formatwechsel: Seiten-Docs ohne Zugriff seit der Ruhezeit (`MOQLI_PAGE_IDLE_S`, Standard
60 s, `0` = aus) werden verdichtet (keine ausstehenden Updates) und als Y.Doc freigegeben; gemerkt bleiben
Zustandsvektor, Löschmenge und bis zum Speicherdruck der gepackte Basisstand (`apps/server/src/livedormant.ts`).
Abgleich-Anfragen kommen ohne Y.Doc aus (voller Stand = abgelegter Basisstand, aktueller Client = Löschmenge, sonst
`Y.diffUpdate`); jeder Schreibzugriff baut das Y.Doc über den bisherigen Ladeweg wieder auf. Semantik und Konflikte
unverändert; die ruhende Form ist immer gleich dem abgelegten Stand. Messwerte und offene Punkte: Messprotokoll Phase 5,
Stand Strang G.

Nachbesserung (27.11.2026): Alles, was mit der Seitengröße wächst – Verdichten (`Y.mergeUpdates` aus Basisstand und
Updates statt `encodeStateAsUpdate`), Packen, Entpacken, Zustandsvektor aus dem Update, Löschmenge, `Y.diffUpdate`,
voller Abgleich geladener Seiten – läuft in einem Worker-Thread (`livedormantworker.ts`, tsx-Vererbung wie
`pagesplit.ts`); das Aufwachen baut das Y.Doc in Abschnitten von 512 KB (`updatechunks.ts`). Längste Blockade der
Ereignisschleife bei der Bibliotheksseite 100k: Einschlafen 1.329 → 11 ms, Aufwachen 3.422 → 75 ms, voller Abgleich
3.132 → 11 ms, Nachholen 2.316 → 11 ms (kompakt ≤ 32 ms). Speicherschätzung je Knotenformat (9,5 bzw. 5 je Byte statt
16): Bibliothek geschätzt 957 MB bei gemessen ≈ 920 MB.

## Folgen

- **Positiv:** Server-Heap je Seiten-Doc ≈ halbiert (Bearbeiten der Bibliotheksseite 100k: 1.195 → 638 MB, Push mit
  Laden der Seite 5,3 → 2,8 s); Laden eines Seiten-Docs schneller (Spielwiese 452 → 250 ms im Browser); gzip-Größe
  etwas kleiner (Bibliothek 13,8 → 11,6 MB).
- **Negativ:** Alle Knoten lesen kostet mehr (Bibliothek 80 ms → 1,3 s, `JSON.parse`): betrifft `readPageNodes`
  (Zusammensetzen geänderter Seiten, Festschreiben) und das Anhängen einer Seite an die Brücke (Browser 0,7 → 1,0 s).
  Im Browser ist der Gewinn kleiner (−20 bis −23 %), weil Arbeits-Doc und Spiegel unverändert bleiben und die Werte
  nicht mehr mit dem Seiten-Doc teilen. Code, der Felder kompakter Seiten-Docs direkt mit `Y.Map.get` liest, muss
  `nodeField` benutzen (heute nur Textfelder wie `parentId`, `type`, `name`, die unverändert gespeichert werden).
- ~~Offen vor dem Einschalten: Messung im echten Browser, E2E-Volllauf, Merkspeicher für `readPageNodes`~~ – erledigt in
  Strang Z (Messprotokoll „Stand Strang Z“).
