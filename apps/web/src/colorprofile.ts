/**
 * Farbprofil der Datei auf der Zeichenfläche: Bei Display P3 bekommt der WebGL-Puffer den Farbraum
 * „display-p3“. Die Farbwerte der Datei werden dann unverändert als P3-Werte angezeigt (wie in Figma: #FF0000 ist
 * das kräftigere P3-Rot). Bilder liegen in sRGB vor und wirken dadurch etwas gesättigter – dieselbe Näherung wie
 * bei Figmas „unverwalteten“ Bildern.
 */
import type { ColorProfile } from "@moqli/model";

/** Kann der Bildschirm (ungefähr) P3 darstellen? */
export function displaySupportsP3(): boolean {
  return typeof matchMedia === "function" && matchMedia("(color-gamut: p3)").matches;
}

/** Farbraum des WebGL-Puffers einer Zeichenfläche setzen; liefert false ohne WebGL oder ohne Unterstützung */
export function applyCanvasProfile(canvas: HTMLCanvasElement, profile: ColorProfile | undefined): boolean {
  const gl = (canvas.getContext("webgl2") ?? canvas.getContext("webgl")) as (WebGLRenderingContextBase & { drawingBufferColorSpace?: PredefinedColorSpace }) | null;
  if (!gl || !("drawingBufferColorSpace" in gl)) return false;
  const want: PredefinedColorSpace = profile === "display-p3" ? "display-p3" : "srgb";
  if (gl.drawingBufferColorSpace !== want) gl.drawingBufferColorSpace = want;
  return true;
}

export const PROFILE_LABEL: Record<ColorProfile, string> = { srgb: "sRGB", "display-p3": "Display P3" };
