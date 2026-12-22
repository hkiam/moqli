# ADR 0002 – Renderer auf CanvasKit (Skia/WASM)

**Status:** angenommen nach Spike (2026-11-16)

**Kontext:** Moqli muss Figma-Dateien treu darstellen – im Browser und kopflos (Thumbnails, Exporte, Prüfstand).

**Entscheidung:** CanvasKit 0.42 (`canvaskit-wasm`). Derselbe Renderer-Code läuft in Node (CPU-Raster) und im Browser (WebGL).

**Belege aus dem Spike:** Fluent-2-Seite mit rund 300 Knoten in rund 0,3 s, „Große Testdatei“-Seite mit 11.442 Knoten in rund 10 s (Node, CPU, inkl. PNG-Kodierung bei 3000 px). Pfade, Verläufe, Bilder, Schatten, Mischmodi, Clipping und Masken sind vorhanden.

**Folgen:** Für interaktives Arbeiten im Browser braucht es Kachel-Cache, Culling außerhalb des Sichtbereichs und Picture-Recording pro Knoten (Phase 1). CanvasKit 0.42 trennt `Path` (unveränderlich) und `PathBuilder`.
