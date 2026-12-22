# ADR 0004 – CRDT für Zusammenarbeit: Yjs mit flacher Knotentabelle

**Status:** angenommen (Beginn Phase 2, 16.11.2026)

## Kontext

Phase 2 braucht gleichzeitiges Bearbeiten in Echtzeit. Kandidaten waren Loro (verschiebbarer Baum, Verlauf) und Yjs (ausgereift). Vereinbart war ein Prototyp mit dem importierten Dokument „Große Testdatei“ (36.628 Knoten): Ladezeit, Speicher, Snapshot, Zusammenführen von 2 × 1.000 gleichzeitigen Änderungen, Verschieben über Kreuz.

Messung: `tools/crdt-spike` (`npm run bench -w @moqli/crdt-spike -- <datei.fig>`), loro-crdt 1.17.1, yjs 13.6.33, Node 22, Apple Silicon. Loro als `LoroTree` mit Bruchindex und Eigenschaften im Daten-Map je Knoten; Yjs als `Y.Map` von Knoten-`Y.Map`s mit `parentId` und `position`. Änderungen: 70 % Eigenschaften, 20 % Verschieben, 10 % neue Knoten.

| | Loro | Yjs |
|---|---|---|
| Aufbau aus dem Dokument | 9,1 s | 0,6 s |
| Snapshot (roh / gzip) | 38 MB / 18 MB | 71 MB / 6,3 MB |
| Snapshot schreiben / laden | 1,0 s / 0,03 s | 0,5 s / 1,1 s |
| Ganzes Dokument lesen | 9,8 s | 0,05 s |
| Zusammenführen 2 × 1.000 Änderungen | **180 s** | **7 ms** |
| … ohne Verschieben | 313 s | 7 ms |
| … ohne vorberechnete Glyphen | 123 s | 7 ms |
| Konvergenz | ja | ja |
| Verschieben über Kreuz (A unter B, B unter A) | sauber aufgelöst | Zyklus, Anwendung muss reparieren |

## Entscheidung

**Yjs** mit **flacher Knotentabelle** (`nodes: Y.Map<id, Y.Map>`, `parentId` und Bruchindex `position` als Felder) – so, wie das Modell schon heute aufgebaut ist.

Loro scheidet aus, weil das Einspielen gleichzeitiger Änderungen bei dieser Dokumentgröße Minuten dauert – unabhängig vom Verschieben und von der Größe der Werte. Das ist für Echtzeit unbrauchbar. Sein Vorteil (zyklenfreies Verschieben) lässt sich in der Anwendung nachbilden.

## Folgen

- **Zyklen** nach gleichzeitigem Verschieben repariert Moqli deterministisch: Nach jedem eingespielten Update wird der betroffene Teilbaum geprüft; liegt ein Zyklus vor, kommt der Knoten mit der kleinsten ID wieder unter den nächsten Vorfahren außerhalb des Zyklus (sonst die Seite). Alle Replikate kommen so zum selben Ergebnis. Lokal verhindert der Editor Zyklen vorher.
- **Geschwisterreihenfolge** über Bruchindex (`position`); bei gleichem Index entscheidet die Knoten-ID.
- **Speicherung:** Yjs-Updates fortlaufend in PostgreSQL, regelmäßig zu einem Snapshot verdichtet (gzip, ca. 6 MB für „Große Testdatei“). Abgeleitete Daten (Glyphen, Pfade) gehören nicht ins CRDT, sondern werden bei Bedarf neu berechnet bzw. als Cache im Objektspeicher gehalten.
- **Verlauf und Versionen:** benannte Versionen bleiben Snapshots im Objektspeicher (wie heute); Undo über `Y.UndoManager` je Person.
- Das CRDT bleibt hinter einer eigenen Schnittstelle in `packages/model`, damit ein späterer Wechsel möglich bleibt; die Messung lässt sich mit neuen Loro-Versionen jederzeit wiederholen.
