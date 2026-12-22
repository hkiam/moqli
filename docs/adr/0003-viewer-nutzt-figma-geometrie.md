# ADR 0003 – Viewer nutzt Figmas vorberechnete Geometrie

**Status:** angenommen (2026-11-16)

**Kontext:** `.fig`-Dateien enthalten neben dem semantischen Modell auch fertige Geometrie: `fillGeometry`/`strokeGeometry` (Pfad-Blobs), Glyphen-Umrisse jedes Textes (`derivedTextData`) und für Instanzen die aufgelösten Größen, Positionen und Geometrien aller inneren Knoten (`derivedSymbolData`).

**Entscheidung:** Für Phase 1 (Viewer, Dev Mode, MCP lesend) rendert Moqli aus dieser Geometrie. Das Modell speichert sie unter `node.derived` als Cache. Die semantischen Eigenschaften (Auto Layout, Textstil, Overrides, Variablen) werden parallel übernommen.

**Folgen:**
- Sehr hohe Treue sofort, ohne Layout-Engine und ohne installierte Schriften.
- Sobald bearbeitet wird (Phase 2), muss Moqli diese Werte selbst berechnen (Layout-Engine, Textsatz, Boolesche Operationen). `derived` wird dann neu erzeugt und ist nie die Quelle der Wahrheit.
- Overrides adressieren Knoten über `overrideKey` (nicht über die GUID); das ist im Import und im Renderer abgebildet.
