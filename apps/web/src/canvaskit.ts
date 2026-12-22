// Vollausgabe: enthält Skottie (Lottie-Animationen), sonst wie die Standardausgabe
import * as ckModule from "canvaskit-wasm/full";
import type { CanvasKit } from "canvaskit-wasm";
import wasmUrl from "canvaskit-wasm/bin/full/canvaskit.wasm?url";

type Init = (opts: { locateFile: (file: string) => string }) => Promise<CanvasKit>;
// canvaskit-wasm ist ein CommonJS/UMD-Modul; je nach Bundler liegt die Funktion auf default oder direkt am Modul.
const init = ((ckModule as unknown as { default?: Init }).default ?? (ckModule as unknown as Init));

let instance: Promise<CanvasKit> | undefined;
export function loadCanvasKitBrowser(): Promise<CanvasKit> {
  return (instance ??= init({ locateFile: () => wasmUrl }));
}
